import { DurableObject } from 'cloudflare:workers';
import {
  isValidAvatarId,
  type AIDifficulty,
  type AvatarId,
  type ChatMessage,
  type GameState,
  type OnlineLobbyPlayer,
  type OnlineRoomSnapshot,
  type SoundCue,
} from '../src/types/game';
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
} from '../src/engine/gameTransitions';
import { decideAIMove } from '../src/engine/ai';

const ROOM_TTL_MS = 3 * 60 * 60 * 1000;
const TURN_TIMEOUT_MS = 45_000;
const HOST_FAILOVER_GRACE_MS = 10_000;
const FARKLE_PAUSE_MS = 2_000;

interface StoredRoomState {
  roomCode: string;
  hostClientId: string;
  status: 'LOBBY' | 'PLAYING' | 'GAME_OVER';
  aiDifficulty: AIDifficulty;
  includeLars: boolean;
  lobbyPlayers: OnlineLobbyPlayer[];
  chatMessages: ChatMessage[];
  game: GameState | null;
  lastActivity: number;
  pendingStepAt: number | null;
  hostFailoverAt: number | null;
  expiresAt: number;
}

interface SocketAttachment {
  clientId?: string;
}

export class GameRoom extends DurableObject {
  private room: StoredRoomState | null = null;
  private lastChatByClient = new Map<string, number>();

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair('ping', 'pong')
    );
  }

  private async loadRoom(): Promise<StoredRoomState | null> {
    if (!this.room) {
      this.room = (await this.ctx.storage.get<StoredRoomState>('room')) ?? null;
    }
    if (
      this.room &&
      Date.now() > this.room.expiresAt &&
      this.ctx.getWebSockets().length === 0
    ) {
      await this.ctx.storage.deleteAll();
      await this.ctx.storage.deleteAlarm();
      this.room = null;
      return null;
    }
    return this.room;
  }

  private toSnapshot(room: StoredRoomState): OnlineRoomSnapshot {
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

  private appendSystemMessage(room: StoredRoomState, text: string) {
    const now = Date.now();
    const sysMsg: ChatMessage = {
      id: `sys-${now}-${Math.random().toString(36).slice(2, 6)}`,
      senderClientId: 'system',
      senderName: 'System',
      avatarColor: '#38bdf8',
      text,
      timestamp: now,
    };
    room.chatMessages = [...room.chatMessages, sysMsg].slice(-60);
  }

  private promoteNextHost(room: StoredRoomState, announce = true): boolean {
    if (room.lobbyPlayers.length === 0) return false;
    const candidate =
      room.lobbyPlayers.find(
        (p) => p.clientId !== room.hostClientId && p.connected
      ) || room.lobbyPlayers.find((p) => p.clientId !== room.hostClientId);
    if (!candidate) return false;

    room.hostClientId = candidate.clientId;
    room.lobbyPlayers = room.lobbyPlayers.map((p) => ({
      ...p,
      isHost: p.clientId === candidate.clientId,
    }));
    if (announce) {
      this.appendSystemMessage(
        room,
        `${candidate.name} er nu vært for rummet.`
      );
    }
    return true;
  }

  private refreshHumanTurnDeadline(room: StoredRoomState, forceReset: boolean) {
    if (room.status !== 'PLAYING' || !room.game) return;
    const activePlayer = room.game.players[room.game.turn.playerIndex];
    if (
      activePlayer.type === 'human' &&
      room.game.turn.subPhase !== 'FARKLE_PAUSE'
    ) {
      if (forceReset || !room.game.turn.turnDeadline) {
        room.game = {
          ...room.game,
          turn: {
            ...room.game.turn,
            turnDeadline: Date.now() + TURN_TIMEOUT_MS,
          },
        };
      }
    } else if (room.game.turn.turnDeadline !== null) {
      room.game = {
        ...room.game,
        turn: {
          ...room.game.turn,
          turnDeadline: null,
        },
      };
    }
  }

  private scheduleNextGameplayStep(room: StoredRoomState) {
    if (room.status !== 'PLAYING' || !room.game) {
      room.pendingStepAt = null;
      return;
    }

    const { turn } = room.game;
    const activePlayer = room.game.players[turn.playerIndex];
    const now = Date.now();

    if (turn.subPhase === 'FARKLE_PAUSE') {
      room.pendingStepAt = now + FARKLE_PAUSE_MS;
      return;
    }

    if (activePlayer.type === 'ai') {
      if (turn.subPhase === 'AWAITING_ROLL' || turn.subPhase === 'HOT_DICE_CHOICE') {
        room.pendingStepAt = now + 850;
      } else if (turn.subPhase === 'SELECTING_DICE') {
        const selectedCount = turn.dice.filter((d) => d.status === 'selected').length;
        room.pendingStepAt = now + (selectedCount === 0 ? 1050 : 1150);
      } else {
        room.pendingStepAt = null;
      }
      return;
    }

    this.refreshHumanTurnDeadline(room, false);
    room.pendingStepAt = room.game.turn.turnDeadline ?? null;
  }

  private async saveAndSyncAlarm(room: StoredRoomState) {
    this.room = room;
    await this.ctx.storage.put('room', room);

    const candidates: number[] = [room.expiresAt];
    if (room.status === 'PLAYING' && room.pendingStepAt !== null) {
      candidates.push(room.pendingStepAt);
    }
    if (room.hostFailoverAt !== null) {
      candidates.push(room.hostFailoverAt);
    }

    const nextAlarm = Math.min(...candidates);
    await this.ctx.storage.setAlarm(nextAlarm);
  }

  private sendJson(ws: WebSocket, data: unknown) {
    try {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(data));
      }
    } catch {
      // ignore closed socket
    }
  }

  private broadcastRoom(room: StoredRoomState, sound: SoundCue | null = null) {
    const payload = JSON.stringify({
      type: 'room:state',
      room: this.toSnapshot(room),
      sound,
    });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(payload);
        }
      } catch {
        // ignore closed socket
      }
    }
  }

  private broadcastChatMessage(message: ChatMessage) {
    const payload = JSON.stringify({
      type: 'room:chat_message',
      message,
    });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(payload);
        }
      } catch {
        // ignore closed socket
      }
    }
  }

  private getClientIdForSocket(ws: WebSocket): string {
    const att = ws.deserializeAttachment() as SocketAttachment | null;
    return att?.clientId ?? '';
  }

  private hasOtherSocketForClient(clientId: string, excludeWs: WebSocket): boolean {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === excludeWs) continue;
      if (this.getClientIdForSocket(ws) === clientId) {
        return true;
      }
    }
    return false;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/init' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        roomCode?: string;
        clientId?: string;
        playerName?: string;
        avatarId?: string;
      };
      const roomCode = String(body.roomCode || '').replace(/\D/g, '').slice(0, 6);
      const clientId = String(body.clientId || '').trim();
      const cleanName =
        String(body.playerName || 'Spiller 1').trim().slice(0, 18) || 'Spiller 1';
      const cleanAvatar: AvatarId = isValidAvatarId(body.avatarId)
        ? body.avatarId
        : 'lars_classic';

      if (!roomCode || !clientId) {
        return Response.json(
          { ok: false, message: 'Ugyldige rumoplysninger.' },
          { status: 400 }
        );
      }

      const existing = await this.loadRoom();
      if (existing && existing.lobbyPlayers.length > 0) {
        return Response.json(
          { ok: false, reason: 'exists' },
          { status: 409 }
        );
      }

      const now = Date.now();
      const fresh: StoredRoomState = {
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
        lastActivity: now,
        pendingStepAt: null,
        hostFailoverAt: null,
        expiresAt: now + ROOM_TTL_MS,
      };

      await this.saveAndSyncAlarm(fresh);
      return Response.json({ ok: true, roomCode });
    }

    if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response('Not found', { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, rawMessage: string | ArrayBuffer) {
    if (typeof rawMessage !== 'string') return;
    if (rawMessage === 'ping') {
      this.sendJson(ws, 'pong');
      return;
    }

    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(rawMessage) as Record<string, unknown>;
    } catch {
      return;
    }

    const msgType = typeof msg.type === 'string' ? msg.type : '';
    const clientId =
      typeof msg.clientId === 'string' && msg.clientId.trim()
        ? msg.clientId.trim()
        : this.getClientIdForSocket(ws);
    if (!clientId) return;

    const room = await this.loadRoom();

    if (msgType === 'room:join') {
      if (!room) {
        const codeHint = String(msg.roomCode || '').replace(/\D/g, '').slice(0, 6);
        this.sendJson(ws, {
          type: 'room:error',
          message: codeHint
            ? `Rummet ${codeHint} blev ikke fundet. Tjek koden.`
            : 'Rummet blev ikke fundet. Tjek koden.',
        });
        return;
      }

      const cleanName =
        String(msg.playerName || 'Spiller').trim().slice(0, 18) || 'Spiller';
      const cleanAvatar: AvatarId = isValidAvatarId(msg.avatarId)
        ? msg.avatarId
        : 'lars_classic';
      const now = Date.now();
      room.lastActivity = now;
      room.expiresAt = now + ROOM_TTL_MS;

      const existingIdx = room.lobbyPlayers.findIndex(
        (p) => p.clientId === clientId
      );

      if (existingIdx !== -1) {
        room.lobbyPlayers[existingIdx] = {
          ...room.lobbyPlayers[existingIdx],
          connected: true,
          name:
            room.status === 'LOBBY'
              ? cleanName
              : room.lobbyPlayers[existingIdx].name,
          avatarId:
            room.status === 'LOBBY' && isValidAvatarId(msg.avatarId)
              ? msg.avatarId
              : room.lobbyPlayers[existingIdx].avatarId,
        };
      } else {
        if (room.status !== 'LOBBY') {
          this.sendJson(ws, {
            type: 'room:error',
            message: 'Spillet i rummet er allerede startet.',
          });
          return;
        }
        const totalWithLars =
          room.lobbyPlayers.length + (room.includeLars ? 1 : 0);
        if (totalWithLars >= 4) {
          this.sendJson(ws, {
            type: 'room:error',
            message: 'Rummet er fyldt (maks. 4 spillere).',
          });
          return;
        }
        room.lobbyPlayers.push({
          clientId,
          name: cleanName,
          avatarId: cleanAvatar,
          connected: true,
          isHost: room.hostClientId === clientId,
        });
        this.appendSystemMessage(room, `${cleanName} deltog i rummet.`);
      }

      if (clientId === room.hostClientId) {
        room.hostFailoverAt = null;
      }

      if (room.game) {
        room.game = {
          ...room.game,
          players: room.game.players.map((p) =>
            p.clientId === clientId ? { ...p, connected: true } : p
          ),
        };
      }

      ws.serializeAttachment({ clientId });
      for (const other of this.ctx.getWebSockets()) {
        if (other !== ws && this.getClientIdForSocket(other) === clientId) {
          other.serializeAttachment({});
          try {
            other.close(1000, 'replaced');
          } catch {
            // ignore
          }
        }
      }

      await this.saveAndSyncAlarm(room);
      this.broadcastRoom(room);
      return;
    }

    if (!room) {
      this.sendJson(ws, {
        type: 'room:error',
        message: 'Rummet findes ikke længere.',
      });
      return;
    }

    const now = Date.now();
    room.lastActivity = now;
    room.expiresAt = now + ROOM_TTL_MS;

    if (msgType === 'room:leave') {
      const leavingPlayer = room.lobbyPlayers.find((p) => p.clientId === clientId);
      ws.serializeAttachment({});

      if (room.status === 'LOBBY') {
        room.lobbyPlayers = room.lobbyPlayers.filter(
          (p) => p.clientId !== clientId
        );
        if (leavingPlayer) {
          this.appendSystemMessage(room, `${leavingPlayer.name} forlod rummet.`);
        }
        if (room.hostClientId === clientId && room.lobbyPlayers.length > 0) {
          room.hostFailoverAt = null;
          this.promoteNextHost(room, true);
        }
      } else {
        room.lobbyPlayers = room.lobbyPlayers.map((p) =>
          p.clientId === clientId ? { ...p, connected: false } : p
        );
        if (room.game) {
          room.game = {
            ...room.game,
            players: room.game.players.map((p) =>
              p.clientId === clientId ? { ...p, connected: false } : p
            ),
          };
        }
        if (leavingPlayer) {
          this.appendSystemMessage(room, `${leavingPlayer.name} forlod spillet.`);
        }
        if (room.hostClientId === clientId) {
          room.hostFailoverAt = null;
          this.promoteNextHost(room, true);
        }
      }

      this.sendJson(ws, { type: 'room:left' });
      try {
        ws.close(1000, 'left');
      } catch {
        // ignore
      }

      const remainingClients = this.ctx
        .getWebSockets()
        .filter((sock) => sock !== ws && Boolean(this.getClientIdForSocket(sock)));

      if (room.lobbyPlayers.length === 0 && remainingClients.length === 0) {
        await this.ctx.storage.deleteAll();
        await this.ctx.storage.deleteAlarm();
        this.room = null;
        return;
      }

      await this.saveAndSyncAlarm(room);
      this.broadcastRoom(room);
      return;
    }

    if (msgType === 'room:chat') {
      const text = String(msg.text || '').trim().slice(0, 240);
      if (!text) return;

      const lastChat = this.lastChatByClient.get(clientId) ?? 0;
      if (now - lastChat < 350) return;
      this.lastChatByClient.set(clientId, now);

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
      await this.saveAndSyncAlarm(room);
      this.broadcastChatMessage(chatMsg);
      return;
    }

    if (msgType === 'room:config') {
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
      await this.saveAndSyncAlarm(room);
      this.broadcastRoom(room);
      return;
    }

    if (msgType === 'room:start') {
      if (room.hostClientId !== clientId) return;
      const totalCount = room.lobbyPlayers.length + (room.includeLars ? 1 : 0);
      if (totalCount < 2) {
        this.sendJson(ws, {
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
      this.refreshHumanTurnDeadline(room, true);
      this.scheduleNextGameplayStep(room);
      await this.saveAndSyncAlarm(room);
      this.broadcastRoom(room);
      return;
    }

    if (msgType === 'room:return_lobby') {
      if (room.hostClientId !== clientId) return;
      room.status = 'LOBBY';
      room.game = null;
      room.pendingStepAt = null;
      await this.saveAndSyncAlarm(room);
      this.broadcastRoom(room);
      return;
    }

    if (msgType === 'game:action') {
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
        room.pendingStepAt = null;
      } else if (resetTimer) {
        this.refreshHumanTurnDeadline(room, true);
        this.scheduleNextGameplayStep(room);
      }

      await this.saveAndSyncAlarm(room);
      this.broadcastRoom(room, sound);
    }
  }

  private async handleDisconnect(ws: WebSocket) {
    const clientId = this.getClientIdForSocket(ws);
    ws.serializeAttachment({});
    if (!clientId) return;
    if (this.hasOtherSocketForClient(clientId, ws)) return;

    const room = await this.loadRoom();
    if (!room) return;

    const now = Date.now();
    room.lastActivity = now;
    room.expiresAt = now + ROOM_TTL_MS;

    room.lobbyPlayers = room.lobbyPlayers.map((p) =>
      p.clientId === clientId ? { ...p, connected: false } : p
    );
    if (room.game) {
      room.game = {
        ...room.game,
        players: room.game.players.map((p) =>
          p.clientId === clientId ? { ...p, connected: false } : p
        ),
      };
    }

    if (
      room.hostClientId === clientId &&
      room.lobbyPlayers.some((p) => p.clientId !== clientId && p.connected)
    ) {
      room.hostFailoverAt = now + HOST_FAILOVER_GRACE_MS;
    }

    await this.saveAndSyncAlarm(room);
    this.broadcastRoom(room);
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string) {
    await this.handleDisconnect(ws);
    try {
      ws.close(code, reason);
    } catch {
      // ignore already closed socket
    }
  }

  async webSocketError(ws: WebSocket) {
    await this.handleDisconnect(ws);
  }

  async alarm() {
    const room = await this.loadRoom();
    if (!room) return;

    const now = Date.now();
    let dirty = false;
    let soundToBroadcast: SoundCue | null = null;

    if (room.hostFailoverAt !== null && now >= room.hostFailoverAt) {
      room.hostFailoverAt = null;
      const hostOnline = Boolean(
        room.lobbyPlayers.find((p) => p.clientId === room.hostClientId)?.connected
      );
      if (!hostOnline && this.promoteNextHost(room, true)) {
        dirty = true;
      }
    }

    if (
      room.status === 'PLAYING' &&
      room.game &&
      room.pendingStepAt !== null &&
      now >= room.pendingStepAt
    ) {
      room.pendingStepAt = null;
      const game = room.game;
      const activePlayer = game.players[game.turn.playerIndex];

      if (game.turn.subPhase === 'FARKLE_PAUSE') {
        const res = performZeroTurn(game);
        room.game = res.game;
        soundToBroadcast = res.sound;
        if (res.gameOver) {
          room.status = 'GAME_OVER';
        } else {
          this.refreshHumanTurnDeadline(room, true);
        }
        this.scheduleNextGameplayStep(room);
        dirty = true;
      } else if (activePlayer.type === 'ai') {
        const { turn } = game;
        if (turn.subPhase === 'AWAITING_ROLL' || turn.subPhase === 'HOT_DICE_CHOICE') {
          const res = performRoll(game);
          room.game = res.game;
          soundToBroadcast = res.sound;
          this.scheduleNextGameplayStep(room);
          dirty = true;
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

          if (decision) {
            if (selected.length === 0) {
              const chosenSet = new Set(decision.diceIdsToLock);
              room.game = {
                ...game,
                turn: {
                  ...turn,
                  dice: turn.dice.map((d) =>
                    chosenSet.has(d.id) ? { ...d, status: 'selected' } : d
                  ),
                  statusMessage: decision.thoughtText,
                },
              };
              soundToBroadcast = 'select';
            } else if (decision.shouldBankAfterLock) {
              const res = performBank(game);
              room.game = res.game;
              soundToBroadcast = res.sound;
              if (res.gameOver) {
                room.status = 'GAME_OVER';
              } else {
                this.refreshHumanTurnDeadline(room, true);
              }
            } else {
              const res = performRoll(game);
              room.game = res.game;
              soundToBroadcast = res.sound;
            }
            this.scheduleNextGameplayStep(room);
            dirty = true;
          }
        }
      } else if (activePlayer.type === 'human') {
        const res = performTurnTimeout(game);
        room.game = res.game;
        soundToBroadcast = res.sound;
        if (res.gameOver) {
          room.status = 'GAME_OVER';
        } else {
          this.refreshHumanTurnDeadline(room, true);
        }
        this.appendSystemMessage(
          room,
          `Tiden udløb for ${activePlayer.name} — turen går videre.`
        );
        this.scheduleNextGameplayStep(room);
        dirty = true;
      }
    }

    if (now >= room.expiresAt) {
      if (this.ctx.getWebSockets().length === 0) {
        await this.ctx.storage.deleteAll();
        await this.ctx.storage.deleteAlarm();
        this.room = null;
        return;
      }
      room.expiresAt = now + ROOM_TTL_MS;
      dirty = true;
    }

    if (dirty) {
      room.lastActivity = now;
      await this.saveAndSyncAlarm(room);
      this.broadcastRoom(room, soundToBroadcast);
    } else {
      await this.saveAndSyncAlarm(room);
    }
  }
}
