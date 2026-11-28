import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import {
  isValidAvatarId,
  type AIDifficulty,
  type AvatarId,
  type ChatMessage,
  type OnlineLobbyPlayer,
  type OnlineRoomSnapshot,
  type SoundCue,
} from './src/types/game.ts';
import {
  AVATAR_COLORS,
  createGameFromPlayers,
  performBank,
  performLockSelected,
  performRoll,
  performSelectBest,
  performToggleDie,
  performTurnTimeout,
  performZeroTurn,
} from './src/engine/gameTransitions.ts';
import { decideAIMove } from './src/engine/ai.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

const DATA_DIR = path.join(__dirname, '.data');
const ROOMS_STORE_PATH = path.join(DATA_DIR, 'rooms.json');
const ROOM_TTL_MS = 3 * 60 * 60 * 1000;
const TURN_TIMEOUT_MS = 45_000;
const HOST_FAILOVER_GRACE_MS = 10_000;

interface PersistedRoomData {
  roomCode: string;
  hostClientId: string;
  status: 'LOBBY' | 'PLAYING' | 'GAME_OVER';
  aiDifficulty: AIDifficulty;
  includeLars: boolean;
  lobbyPlayers: OnlineLobbyPlayer[];
  chatMessages: ChatMessage[];
  game: ReturnType<typeof createGameFromPlayers> | null;
  lastActivity: number;
}

interface ServerRoom extends PersistedRoomData {
  clients: Map<string, WebSocket>;
  timerId: ReturnType<typeof setTimeout> | null;
  hostFailoverTimerId: ReturnType<typeof setTimeout> | null;
  lastChatByClient: Map<string, number>;
}

const rooms = new Map<string, ServerRoom>();
const socketMeta = new Map<WebSocket, { clientId: string; roomCode: string | null }>();

let persistTimer: ReturnType<typeof setTimeout> | null = null;

function serializeRoomsToDiskSync() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const list: PersistedRoomData[] = [];
    for (const room of rooms.values()) {
      list.push({
        roomCode: room.roomCode,
        hostClientId: room.hostClientId,
        status: room.status,
        aiDifficulty: room.aiDifficulty,
        includeLars: room.includeLars,
        lobbyPlayers: room.lobbyPlayers,
        chatMessages: room.chatMessages,
        game: room.game,
        lastActivity: room.lastActivity,
      });
    }
    const tmpPath = `${ROOMS_STORE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(list), 'utf8');
    fs.renameSync(tmpPath, ROOMS_STORE_PATH);
  } catch (err) {
    console.error('Failed to persist rooms:', err);
  }
}

function schedulePersistRooms(immediate = false) {
  if (immediate) {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    serializeRoomsToDiskSync();
    return;
  }
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    serializeRoomsToDiskSync();
  }, 180);
}

function restoreRoomsFromDisk() {
  try {
    if (!fs.existsSync(ROOMS_STORE_PATH)) return;
    const raw = fs.readFileSync(ROOMS_STORE_PATH, 'utf8');
    if (!raw) return;
    const parsed = JSON.parse(raw) as PersistedRoomData[];
    if (!Array.isArray(parsed)) return;
    const cutoff = Date.now() - ROOM_TTL_MS;

    for (const item of parsed) {
      if (!item || !item.roomCode || item.lastActivity < cutoff) continue;
      const lobbyPlayers = (item.lobbyPlayers ?? []).map((p) => ({
        ...p,
        connected: false,
      }));
      const game = item.game
        ? {
            ...item.game,
            players: item.game.players.map((p) =>
              p.type === 'human' ? { ...p, connected: false } : p
            ),
          }
        : null;

      const room: ServerRoom = {
        roomCode: item.roomCode,
        hostClientId: item.hostClientId,
        status: item.status,
        aiDifficulty: item.aiDifficulty ?? 'taktisk',
        includeLars: Boolean(item.includeLars),
        lobbyPlayers,
        chatMessages: Array.isArray(item.chatMessages) ? item.chatMessages.slice(-60) : [],
        game,
        lastActivity: item.lastActivity,
        clients: new Map(),
        timerId: null,
        hostFailoverTimerId: null,
        lastChatByClient: new Map(),
      };
      rooms.set(room.roomCode, room);
    }
    if (rooms.size > 0) {
      console.log(`Restored ${rooms.size} room(s) from persistent storage.`);
    }
  } catch (err) {
    console.error('Failed to restore rooms from disk:', err);
  }
}

function generateRoomCode(): string {
  for (let i = 0; i < 40; i++) {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    if (!rooms.has(code)) return code;
  }
  return String(Math.floor(10000 + Math.random() * 90000));
}

function toSnapshot(room: ServerRoom): OnlineRoomSnapshot {
  return {
    roomCode: room.roomCode,
    hostClientId: room.hostClientId,
    status: room.status,
    aiDifficulty: room.aiDifficulty,
    includeLars: room.includeLars,
    lobbyPlayers: room.lobbyPlayers,
    chatMessages: room.chatMessages,
    game: room.game,
  };
}

function sendJson(ws: WebSocket, payload: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastRoom(room: ServerRoom, sound: SoundCue | null = null) {
  room.lastActivity = Date.now();
  schedulePersistRooms();
  const payload = {
    type: 'room:state',
    room: toSnapshot(room),
    sound,
  };
  for (const ws of room.clients.values()) {
    sendJson(ws, payload);
  }
}

function appendSystemMessage(room: ServerRoom, text: string) {
  const msg: ChatMessage = {
    id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    senderClientId: 'system',
    senderName: 'Spilvært',
    avatarColor: '#0284c7',
    text,
    timestamp: Date.now(),
    isSystem: true,
  };
  room.chatMessages = [...room.chatMessages, msg].slice(-60);
  const payload = { type: 'room:chat_message', message: msg };
  for (const ws of room.clients.values()) {
    sendJson(ws, payload);
  }
}

function clearRoomTimer(room: ServerRoom) {
  if (room.timerId) {
    clearTimeout(room.timerId);
    room.timerId = null;
  }
}

function clearHostFailoverTimer(room: ServerRoom) {
  if (room.hostFailoverTimerId) {
    clearTimeout(room.hostFailoverTimerId);
    room.hostFailoverTimerId = null;
  }
}

function promoteNextHost(room: ServerRoom, announce = true): boolean {
  const nextHost =
    room.lobbyPlayers.find((p) => p.clientId !== room.hostClientId && p.connected) ??
    room.lobbyPlayers.find((p) => p.clientId !== room.hostClientId);

  if (!nextHost) return false;

  room.hostClientId = nextHost.clientId;
  room.lobbyPlayers = room.lobbyPlayers.map((p) => ({
    ...p,
    isHost: p.clientId === nextHost.clientId,
  }));

  if (announce) {
    appendSystemMessage(room, `${nextHost.name} er nu vært i rummet.`);
  }
  return true;
}

function refreshHumanTurnDeadline(room: ServerRoom, reset = true) {
  if (!room.game || room.status !== 'PLAYING') return;
  const activePlayer = room.game.players[room.game.turn.playerIndex];
  if (
    activePlayer.type === 'human' &&
    room.game.turn.subPhase !== 'FARKLE_PAUSE'
  ) {
    if (reset || !room.game.turn.turnDeadline) {
      room.game = {
        ...room.game,
        turn: {
          ...room.game.turn,
          turnDeadline: Date.now() + TURN_TIMEOUT_MS,
        },
      };
    }
  } else if (room.game.turn.turnDeadline) {
    room.game = {
      ...room.game,
      turn: {
        ...room.game.turn,
        turnDeadline: null,
      },
    };
  }
}

function scheduleRoomAutomation(room: ServerRoom) {
  clearRoomTimer(room);
  if (room.status !== 'PLAYING' || !room.game) return;

  const game = room.game;
  const activePlayer = game.players[game.turn.playerIndex];

  if (game.turn.subPhase === 'FARKLE_PAUSE') {
    room.timerId = setTimeout(() => {
      if (!room.game || room.status !== 'PLAYING') return;
      const res = performZeroTurn(room.game);
      room.game = res.game;
      if (res.gameOver) {
        room.status = 'GAME_OVER';
      } else {
        refreshHumanTurnDeadline(room, true);
      }
      broadcastRoom(room, res.sound);
      scheduleRoomAutomation(room);
    }, 2000);
    return;
  }

  if (activePlayer.type === 'ai') {
    const { turn } = game;
    if (turn.subPhase === 'AWAITING_ROLL' || turn.subPhase === 'HOT_DICE_CHOICE') {
      room.timerId = setTimeout(() => {
        if (!room.game || room.status !== 'PLAYING') return;
        const res = performRoll(room.game);
        room.game = res.game;
        broadcastRoom(room, res.sound);
        scheduleRoomAutomation(room);
      }, 850);
    } else if (turn.subPhase === 'SELECTING_DICE') {
      const selected = turn.dice.filter((d) => d.status === 'selected');
      const available = turn.dice.filter(
        (d) => d.status === 'available' || d.status === 'selected'
      );

      const decision = decideAIMove({
        availableDice: available.map((d) => ({ id: d.id, value: d.value })),
        isFirstRollOfTurn: turn.isFirstRollOfTurn,
        lockedCycleTriples: turn.lockedCycleTriples,
        currentTurnScore: turn.turnScore,
        aiPlayer: activePlayer,
        allPlayers: game.players,
        finalRoundTriggered: game.finalRoundTriggered,
        difficulty: game.aiDifficulty,
      });

      if (!decision) return;

      if (selected.length === 0) {
        room.timerId = setTimeout(() => {
          if (!room.game || room.status !== 'PLAYING') return;
          const chosenSet = new Set(decision.diceIdsToLock);
          room.game = {
            ...room.game,
            turn: {
              ...room.game.turn,
              dice: room.game.turn.dice.map((d) =>
                chosenSet.has(d.id) ? { ...d, status: 'selected' } : d
              ),
              statusMessage: decision.thoughtText,
            },
          };
          broadcastRoom(room, 'select');
          scheduleRoomAutomation(room);
        }, 1050);
      } else {
        room.timerId = setTimeout(() => {
          if (!room.game || room.status !== 'PLAYING') return;
          if (decision.shouldBankAfterLock) {
            const res = performBank(room.game);
            room.game = res.game;
            if (res.gameOver) {
              room.status = 'GAME_OVER';
            } else {
              refreshHumanTurnDeadline(room, true);
            }
            broadcastRoom(room, res.sound);
          } else {
            const res = performRoll(room.game);
            room.game = res.game;
            broadcastRoom(room, res.sound);
          }
          scheduleRoomAutomation(room);
        }, 1150);
      }
    }
    return;
  }

  // Human turn time limit enforcement
  refreshHumanTurnDeadline(room, false);
  const deadline = room.game.turn.turnDeadline;
  if (deadline) {
    const remainingMs = Math.max(200, deadline - Date.now());
    room.timerId = setTimeout(() => {
      if (!room.game || room.status !== 'PLAYING') return;
      const currentActive = room.game.players[room.game.turn.playerIndex];
      if (currentActive.type !== 'human') return;

      const res = performTurnTimeout(room.game);
      room.game = res.game;
      if (res.gameOver) {
        room.status = 'GAME_OVER';
      } else {
        refreshHumanTurnDeadline(room, true);
      }
      appendSystemMessage(
        room,
        `Tiden udløb for ${currentActive.name} — turen går videre.`
      );
      broadcastRoom(room, res.sound);
      scheduleRoomAutomation(room);
    }, remainingMs);
  }
}

function detachClientFromCurrentRoom(ws: WebSocket, removeFromLobby: boolean) {
  const meta = socketMeta.get(ws);
  if (!meta || !meta.roomCode) return;

  const room = rooms.get(meta.roomCode);
  meta.roomCode = null;
  if (!room) return;

  if (room.clients.get(meta.clientId) === ws) {
    room.clients.delete(meta.clientId);
  }

  const leavingPlayer = room.lobbyPlayers.find((p) => p.clientId === meta.clientId);

  if (room.status === 'LOBBY' && removeFromLobby) {
    room.lobbyPlayers = room.lobbyPlayers.filter((p) => p.clientId !== meta.clientId);
    if (leavingPlayer) {
      appendSystemMessage(room, `${leavingPlayer.name} forlod rummet.`);
    }
    if (room.hostClientId === meta.clientId && room.lobbyPlayers.length > 0) {
      clearHostFailoverTimer(room);
      promoteNextHost(room, true);
    }
  } else if (removeFromLobby) {
    // Explicit leave during/after game
    room.lobbyPlayers = room.lobbyPlayers.map((p) =>
      p.clientId === meta.clientId ? { ...p, connected: false } : p
    );
    if (room.game) {
      room.game = {
        ...room.game,
        players: room.game.players.map((p) =>
          p.clientId === meta.clientId ? { ...p, connected: false } : p
        ),
      };
    }
    if (leavingPlayer) {
      appendSystemMessage(room, `${leavingPlayer.name} forlod spillet.`);
    }
    if (room.hostClientId === meta.clientId) {
      clearHostFailoverTimer(room);
      promoteNextHost(room, true);
    }
  } else {
    // Socket dropped unexpectedly: mark disconnected and schedule host failover if needed
    room.lobbyPlayers = room.lobbyPlayers.map((p) =>
      p.clientId === meta.clientId ? { ...p, connected: false } : p
    );
    if (room.game) {
      room.game = {
        ...room.game,
        players: room.game.players.map((p) =>
          p.clientId === meta.clientId ? { ...p, connected: false } : p
        ),
      };
    }
    if (
      room.hostClientId === meta.clientId &&
      room.lobbyPlayers.some((p) => p.clientId !== meta.clientId && p.connected)
    ) {
      clearHostFailoverTimer(room);
      room.hostFailoverTimerId = setTimeout(() => {
        room.hostFailoverTimerId = null;
        const hostStillOffline = !room.lobbyPlayers.find(
          (p) => p.clientId === room.hostClientId
        )?.connected;
        if (hostStillOffline && promoteNextHost(room, true)) {
          broadcastRoom(room);
        }
      }, HOST_FAILOVER_GRACE_MS);
    }
  }

  if (room.lobbyPlayers.length === 0 && room.clients.size === 0) {
    clearRoomTimer(room);
    clearHostFailoverTimer(room);
    rooms.delete(room.roomCode);
    schedulePersistRooms(true);
    return;
  }

  broadcastRoom(room);
}

// Cleanup stale rooms every 15 minutes
setInterval(() => {
  const cutoff = Date.now() - ROOM_TTL_MS;
  let removed = false;
  for (const [code, room] of rooms.entries()) {
    if (room.clients.size === 0 && room.lastActivity < cutoff) {
      clearRoomTimer(room);
      clearHostFailoverTimer(room);
      rooms.delete(code);
      removed = true;
    }
  }
  if (removed) schedulePersistRooms(true);
}, 15 * 60 * 1000);

async function startServer() {
  restoreRoomsFromDisk();
  for (const room of rooms.values()) {
    if (room.status === 'PLAYING' && room.game) {
      scheduleRoomAutomation(room);
    }
  }

  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size });
  });

  app.post('/api/rooms', (req, res) => {
    const clientId = String(req.body?.clientId || '').trim();
    const cleanName =
      String(req.body?.playerName || 'Spiller 1').trim().slice(0, 18) || 'Spiller 1';
    const cleanAvatar: AvatarId = isValidAvatarId(req.body?.avatarId)
      ? req.body.avatarId
      : 'lars_classic';
    if (!clientId) {
      res.status(400).json({ ok: false, message: 'Manglende clientId.' });
      return;
    }

    const roomCode = generateRoomCode();
    const now = Date.now();
    const room: ServerRoom = {
      roomCode,
      hostClientId: clientId,
      status: 'LOBBY',
      aiDifficulty: 'taktisk',
      includeLars: false,
      lobbyPlayers: [
        { clientId, name: cleanName, avatarId: cleanAvatar, connected: false, isHost: true },
      ],
      chatMessages: [
        {
          id: `sys-${now}`,
          senderClientId: 'system',
          senderName: 'System',
          avatarColor: '#38bdf8',
          text: `${cleanName} oprettede rum ${roomCode}.`,
          timestamp: now,
        },
      ],
      game: null,
      clients: new Map(),
      timerId: null,
      hostFailoverTimerId: null,
      lastChatByClient: new Map(),
      lastActivity: now,
    };
    rooms.set(roomCode, room);
    schedulePersistRooms(true);
    res.json({ ok: true, roomCode });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    try {
      const pathname = new URL(req.url || '/', 'http://localhost').pathname;
      if (pathname === '/ws') {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (ws: WebSocket) => {
    let isAlive = true;
    ws.on('pong', () => {
      isAlive = true;
    });

    const pingInterval = setInterval(() => {
      if (!isAlive) {
        ws.terminate();
        return;
      }
      isAlive = false;
      if (ws.readyState === WebSocket.OPEN) {
        ws.ping();
      }
    }, 25000);

    ws.on('message', (raw) => {
      try {
        const rawText = raw.toString();
        if (rawText === 'ping') {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send('pong');
          }
          return;
        }
        const msg = JSON.parse(rawText);
        const clientId = typeof msg.clientId === 'string' ? msg.clientId : '';
        if (!clientId) return;

        const existingMeta = socketMeta.get(ws);
        if (!existingMeta) {
          socketMeta.set(ws, { clientId, roomCode: null });
        }

        if (msg.type === 'room:create') {
          detachClientFromCurrentRoom(ws, true);
          const cleanName =
            String(msg.playerName || 'Spiller 1').trim().slice(0, 18) || 'Spiller 1';
          const cleanAvatar: AvatarId = isValidAvatarId(msg.avatarId)
            ? msg.avatarId
            : 'lars_classic';
          const roomCode = generateRoomCode();
          const room: ServerRoom = {
            roomCode,
            hostClientId: clientId,
            status: 'LOBBY',
            aiDifficulty: 'taktisk',
            includeLars: false,
            lobbyPlayers: [
              { clientId, name: cleanName, avatarId: cleanAvatar, connected: true, isHost: true },
            ],
            chatMessages: [
              {
                id: `sys-${Date.now()}`,
                senderClientId: 'system',
                senderName: 'Spilvært',
                avatarColor: '#0284c7',
                text: `${cleanName} oprettede rum ${roomCode}.`,
                timestamp: Date.now(),
                isSystem: true,
              },
            ],
            game: null,
            clients: new Map([[clientId, ws]]),
            timerId: null,
            hostFailoverTimerId: null,
            lastChatByClient: new Map(),
            lastActivity: Date.now(),
          };
          rooms.set(roomCode, room);
          socketMeta.set(ws, { clientId, roomCode });
          broadcastRoom(room);
          return;
        }

        if (msg.type === 'room:join') {
          const roomCode = String(msg.roomCode || '').trim();
          const room = rooms.get(roomCode);
          if (!room) {
            sendJson(ws, {
              type: 'room:error',
              message: `Rummet "${roomCode}" blev ikke fundet. Tjek koden og prøv igen.`,
            });
            return;
          }

          const currentMeta = socketMeta.get(ws);
          if (currentMeta?.roomCode && currentMeta.roomCode !== roomCode) {
            detachClientFromCurrentRoom(ws, true);
          }

          const cleanName =
            String(msg.playerName || '').trim().slice(0, 18) ||
            `Spiller ${room.lobbyPlayers.length + 1}`;
          const cleanAvatar: AvatarId = isValidAvatarId(msg.avatarId)
            ? msg.avatarId
            : 'lars_classic';

          const existingLobbyPlayer = room.lobbyPlayers.find(
            (p) => p.clientId === clientId
          );

          if (!existingLobbyPlayer && room.status !== 'LOBBY') {
            sendJson(ws, {
              type: 'room:error',
              message: 'Spillet i dette rum er allerede i gang.',
            });
            return;
          }

          const maxHumans = room.includeLars ? 3 : 4;
          if (!existingLobbyPlayer && room.lobbyPlayers.length >= maxHumans) {
            sendJson(ws, {
              type: 'room:error',
              message: 'Rummet er fyldt (maks. 4 spillere).',
            });
            return;
          }

          if (existingLobbyPlayer) {
            existingLobbyPlayer.connected = true;
            if (msg.playerName && room.status === 'LOBBY') {
              existingLobbyPlayer.name = cleanName;
            }
            if (isValidAvatarId(msg.avatarId) && room.status === 'LOBBY') {
              existingLobbyPlayer.avatarId = msg.avatarId;
            }
            if (room.hostClientId === clientId) {
              clearHostFailoverTimer(room);
            }
          } else {
            room.lobbyPlayers.push({
              clientId,
              name: cleanName,
              avatarId: cleanAvatar,
              connected: true,
              isHost: room.hostClientId === clientId,
            });
            appendSystemMessage(room, `${cleanName} kom ind i rummet.`);
          }

          if (room.game) {
            room.game = {
              ...room.game,
              players: room.game.players.map((p) =>
                p.clientId === clientId ? { ...p, connected: true } : p
              ),
            };
          }

          room.clients.set(clientId, ws);
          socketMeta.set(ws, { clientId, roomCode });
          broadcastRoom(room);
          return;
        }

        const meta = socketMeta.get(ws);
        if (!meta?.roomCode) return;
        const room = rooms.get(meta.roomCode);
        if (!room) return;

        if (msg.type === 'room:leave') {
          detachClientFromCurrentRoom(ws, true);
          sendJson(ws, { type: 'room:left' });
          return;
        }

        if (msg.type === 'room:chat') {
          const text = String(msg.text || '').trim().slice(0, 240);
          if (!text) return;

          const now = Date.now();
          const lastChat = room.lastChatByClient.get(clientId) ?? 0;
          if (now - lastChat < 350) return;
          room.lastChatByClient.set(clientId, now);

          const pIdx = room.lobbyPlayers.findIndex((p) => p.clientId === clientId);
          if (pIdx === -1) return;
          const sender = room.lobbyPlayers[pIdx];

          const chatMsg: ChatMessage = {
            id: `msg-${now}-${Math.random().toString(36).slice(2, 6)}`,
            senderClientId: clientId,
            senderName: sender.name,
            avatarColor: AVATAR_COLORS[pIdx % AVATAR_COLORS.length],
            text,
            timestamp: now,
          };
          room.chatMessages = [...room.chatMessages, chatMsg].slice(-60);
          room.lastActivity = now;
          schedulePersistRooms();

          const payload = { type: 'room:chat_message', message: chatMsg };
          for (const clientWs of room.clients.values()) {
            sendJson(clientWs, payload);
          }
          return;
        }

        if (msg.type === 'room:config') {
          if (room.hostClientId !== clientId || room.status !== 'LOBBY') return;
          if (typeof msg.includeLars === 'boolean') {
            if (msg.includeLars && room.lobbyPlayers.length <= 3) {
              room.includeLars = true;
            } else if (!msg.includeLars) {
              room.includeLars = false;
            }
          }
          if (
            msg.aiDifficulty === 'afslappet' ||
            msg.aiDifficulty === 'taktisk' ||
            msg.aiDifficulty === 'mester'
          ) {
            room.aiDifficulty = msg.aiDifficulty;
          }
          broadcastRoom(room);
          return;
        }

        if (msg.type === 'room:start') {
          if (room.hostClientId !== clientId) return;
          const totalCount = room.lobbyPlayers.length + (room.includeLars ? 1 : 0);
          if (totalCount < 2) {
            sendJson(ws, {
              type: 'room:error',
              message: 'Der skal være mindst 2 spillere (eller Lars) for at starte.',
            });
            return;
          }

          const playersList: Array<{
            name: string;
            type: 'human' | 'ai';
            isLars?: boolean;
            avatarId?: AvatarId;
            clientId?: string;
            connected?: boolean;
          }> = room.lobbyPlayers.map((p) => ({
            name: p.name,
            type: 'human',
            avatarId: p.avatarId,
            clientId: p.clientId,
            connected: p.connected,
          }));
          if (room.includeLars) {
            playersList.push({
              name: 'Lars',
              type: 'ai',
              isLars: true,
              connected: true,
            });
          }

          room.game = createGameFromPlayers({
            mode: 'online_multiplayer',
            aiDifficulty: room.aiDifficulty,
            roomCode: room.roomCode,
            players: playersList,
          });
          room.status = 'PLAYING';
          refreshHumanTurnDeadline(room, true);
          broadcastRoom(room);
          scheduleRoomAutomation(room);
          return;
        }

        if (msg.type === 'room:return_lobby') {
          if (room.hostClientId !== clientId) return;
          clearRoomTimer(room);
          room.status = 'LOBBY';
          room.game = null;
          broadcastRoom(room);
          return;
        }

        if (msg.type === 'game:action') {
          if (room.status !== 'PLAYING' || !room.game) return;
          const activePlayer = room.game.players[room.game.turn.playerIndex];
          if (activePlayer.type !== 'human' || activePlayer.clientId !== clientId) {
            return;
          }

          let sound: SoundCue | null = null;
          let gameOver = false;
          let resetTimer = false;

          if (msg.action === 'toggle_die' && typeof msg.dieId === 'number') {
            const res = performToggleDie(room.game, msg.dieId);
            room.game = res.game;
            sound = res.sound;
          } else if (msg.action === 'select_best') {
            const res = performSelectBest(room.game);
            room.game = res.game;
            sound = res.sound;
          } else if (msg.action === 'lock_selected') {
            const res = performLockSelected(room.game);
            room.game = res.game;
            sound = res.sound;
            resetTimer = true;
          } else if (msg.action === 'roll') {
            const res = performRoll(room.game);
            room.game = res.game;
            sound = res.sound;
            resetTimer = true;
          } else if (msg.action === 'bank') {
            const res = performBank(room.game);
            room.game = res.game;
            gameOver = res.gameOver;
            sound = res.sound;
            resetTimer = true;
          } else {
            return;
          }

          if (gameOver) {
            room.status = 'GAME_OVER';
          } else if (resetTimer) {
            refreshHumanTurnDeadline(room, true);
          }

          broadcastRoom(room, sound);
          if (resetTimer || gameOver) {
            scheduleRoomAutomation(room);
          }
        }
      } catch (err) {
        console.error('WebSocket message error:', err);
      }
    });

    ws.on('close', () => {
      clearInterval(pingInterval);
      detachClientFromCurrentRoom(ws, false);
      socketMeta.delete(ws);
    });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server, path: '/__vite_hmr' },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    const distAssetsDir = path.join(distDir, 'assets');

    // Long immutable cache for hashed JS/CSS/font bundles and static assets
    app.use(
      '/assets',
      express.static(distAssetsDir, {
        maxAge: '365d',
        immutable: true,
        setHeaders(res, filePath) {
          if (filePath.endsWith('.webp') || filePath.endsWith('.pdf')) {
            res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );

    app.use(
      express.static(distDir, {
        maxAge: '1h',
        setHeaders(res, filePath) {
          if (
            filePath.endsWith('index.html') ||
            filePath.endsWith('sw.js') ||
            filePath.endsWith('manifest.webmanifest')
          ) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );

    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const flushAndExit = () => {
    serializeRoomsToDiskSync();
    process.exit(0);
  };
  process.on('SIGINT', flushAndExit);
  process.on('SIGTERM', flushAndExit);

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`LARS:10000 server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
