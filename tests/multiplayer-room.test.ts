import { beforeAll, describe, expect, mock, test } from 'bun:test';
import type { OnlineRoomSnapshot } from '../src/types/game.ts';

// GameRoom kører i Cloudflare-runtime; her stubbes kun basisklassen og WebSocket-parret.
mock.module('cloudflare:workers', () => ({
  DurableObject: class {
    ctx: unknown;
    env: unknown;
    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));

type Msg = Record<string, unknown> & { type?: string };

class FakeSocket {
  readyState = 1;
  sent: Msg[] = [];
  attachment: unknown = {};
  closed: { code?: number; reason?: string } | null = null;
  send(data: string) {
    this.sent.push(JSON.parse(data) as Msg);
  }
  serializeAttachment(a: unknown) {
    this.attachment = a;
  }
  deserializeAttachment() {
    return this.attachment;
  }
  close(code?: number, reason?: string) {
    this.closed = { code, reason };
  }
  lastState(): OnlineRoomSnapshot | null {
    for (let i = this.sent.length - 1; i >= 0; i--) {
      if (this.sent[i].type === 'room:state') return this.sent[i].room as OnlineRoomSnapshot;
    }
    return null;
  }
  errors(): string[] {
    return this.sent.filter((m) => m.type === 'room:error').map((m) => String(m.message));
  }
}

function fakeCtx() {
  const store = new Map<string, unknown>();
  const sockets: FakeSocket[] = [];
  return {
    sockets,
    storage: {
      async get<T>(k: string) {
        return store.get(k) as T | undefined;
      },
      async put(k: string, v: unknown) {
        store.set(k, structuredClone(v));
      },
      async deleteAll() {
        store.clear();
      },
      async setAlarm() {},
      async deleteAlarm() {},
      async getAlarm() {
        return null;
      },
    },
    getWebSockets() {
      return sockets as unknown as WebSocket[];
    },
    acceptWebSocket(ws: FakeSocket) {
      sockets.push(ws);
    },
    setWebSocketAutoResponse() {},
  };
}

let GameRoom: new (ctx: unknown, env: unknown) => {
  fetch(r: Request): Promise<Response>;
  webSocketMessage(ws: unknown, m: string): Promise<void>;
  webSocketClose(ws: unknown, c: number, r: string): Promise<void>;
};

beforeAll(async () => {
  (globalThis as Record<string, unknown>).WebSocketRequestResponsePair = class {
    constructor(public req: string, public res: string) {}
  };
  (globalThis as Record<string, unknown>).WebSocketPair = class {
    0 = new FakeSocket();
    1 = new FakeSocket();
  };
  ({ GameRoom } = (await import('../worker/roomDO.ts')) as unknown as { GameRoom: typeof GameRoom });
});

async function createRoom(code = '4242') {
  const ctx = fakeCtx();
  const room = new GameRoom(ctx, {});
  const res = await room.fetch(
    new Request('https://do.internal/init', {
      method: 'POST',
      body: JSON.stringify({ roomCode: code, clientId: 'host', playerName: 'Vært' }),
    })
  );
  return { ctx, room, res };
}

async function connect(ctx: ReturnType<typeof fakeCtx>, room: InstanceType<typeof GameRoom>) {
  const ws = new FakeSocket();
  ctx.sockets.push(ws);
  return { ws, send: (m: Msg) => room.webSocketMessage(ws, JSON.stringify(m)) };
}

describe('multiplayer: GameRoom', () => {
  test('rum oprettes i lobby; samme kode kan ikke oprettes igen', async () => {
    const { room, res } = await createRoom();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, roomCode: '4242' });
    const again = await room.fetch(
      new Request('https://do.internal/init', {
        method: 'POST',
        body: JSON.stringify({ roomCode: '4242', clientId: 'x', playerName: 'X' }),
      })
    );
    expect(again.status).toBe(409);
  });

  test('join i ukendt rum giver fejl', async () => {
    const ctx = fakeCtx();
    const room = new GameRoom(ctx, {});
    const c = await connect(ctx, room);
    await c.send({ type: 'room:join', clientId: 'a', roomCode: '9999', playerName: 'A' });
    expect(c.ws.errors()[0]).toContain('9999');
  });

  test('spiller joiner, kun vært kan starte, start kræver 2 spillere', async () => {
    const { ctx, room } = await createRoom();
    const host = await connect(ctx, room);
    await host.send({ type: 'room:join', clientId: 'host', playerName: 'Vært' });
    expect(host.ws.lastState()).toMatchObject({ status: 'LOBBY', hostClientId: 'host' });

    await host.send({ type: 'room:start', clientId: 'host' });
    expect(host.ws.errors().some((e) => e.includes('mindst 2 spillere'))).toBe(true);
    expect(host.ws.lastState()?.status).toBe('LOBBY');

    const guest = await connect(ctx, room);
    await guest.send({ type: 'room:join', clientId: 'guest', playerName: 'Gæst' });
    const lobby = host.ws.lastState()!;
    expect(lobby.lobbyPlayers.map((p) => [p.clientId, p.connected])).toEqual([
      ['host', true],
      ['guest', true],
    ]);

    await guest.send({ type: 'room:start', clientId: 'guest' });
    expect(host.ws.lastState()?.status).toBe('LOBBY');

    await host.send({ type: 'room:start', clientId: 'host' });
    const playing = guest.ws.lastState()!;
    expect(playing.status).toBe('PLAYING');
    expect(playing.game?.players.map((p) => p.clientId)).toEqual(['host', 'guest']);
    expect(playing.game?.turn.playerIndex).toBe(0);
  });

  test('rul, vælg og gem: kun spilleren i tur kan handle, turen går videre', async () => {
    const { ctx, room } = await createRoom();
    const host = await connect(ctx, room);
    const guest = await connect(ctx, room);
    await host.send({ type: 'room:join', clientId: 'host', playerName: 'Vært' });
    await guest.send({ type: 'room:join', clientId: 'guest', playerName: 'Gæst' });
    await host.send({ type: 'room:start', clientId: 'host' });

    const orig = Math.random;
    Math.random = (() => 0) as typeof Math.random; // alle 1'ere
    try {
      // Gæsten er ikke i tur: ignoreres
      await guest.send({ type: 'game:action', clientId: 'guest', action: 'roll' });
      expect(host.ws.lastState()?.game?.turn.rollCountInTurn).toBe(0);

      await host.send({ type: 'game:action', clientId: 'host', action: 'roll' });
      let st = guest.ws.lastState()!;
      expect(st.game?.turn.subPhase).toBe('SELECTING_DICE');
      expect(st.game?.turn.dice.every((d) => d.value === 1)).toBe(true);

      for (const dieId of [0, 1, 2]) {
        await host.send({ type: 'game:action', clientId: 'host', action: 'toggle_die', dieId });
      }
      st = guest.ws.lastState()!;
      expect(st.game?.turn.dice.filter((d) => d.status === 'selected')).toHaveLength(3);

      await host.send({ type: 'game:action', clientId: 'host', action: 'bank' });
      st = guest.ws.lastState()!;
      expect(st.game?.players[0]).toMatchObject({ totalScore: 1000, isOnBoard: true });
      expect(st.game?.turn.playerIndex).toBe(1);
      expect(st.game?.turn.subPhase).toBe('AWAITING_ROLL');

      // Nu er det gæstens tur; værten afvises
      await host.send({ type: 'game:action', clientId: 'host', action: 'roll' });
      expect(guest.ws.lastState()?.game?.turn.rollCountInTurn).toBe(0);
      await guest.send({ type: 'game:action', clientId: 'guest', action: 'roll' });
      expect(host.ws.lastState()?.game?.turn.rollCountInTurn).toBe(1);
    } finally {
      Math.random = orig;
    }
  });

  test('disconnect markerer spilleren offline, rejoin gør den online igen', async () => {
    const { ctx, room } = await createRoom();
    const host = await connect(ctx, room);
    const guest = await connect(ctx, room);
    await host.send({ type: 'room:join', clientId: 'host', playerName: 'Vært' });
    await guest.send({ type: 'room:join', clientId: 'guest', playerName: 'Gæst' });
    await host.send({ type: 'room:start', clientId: 'host' });

    ctx.sockets.splice(ctx.sockets.indexOf(guest.ws), 1);
    await room.webSocketClose(guest.ws, 1006, 'lost');
    let st = host.ws.lastState()!;
    expect(st.lobbyPlayers.find((p) => p.clientId === 'guest')?.connected).toBe(false);
    expect(st.game?.players.find((p) => p.clientId === 'guest')?.connected).toBe(false);

    const back = await connect(ctx, room);
    await back.send({ type: 'room:join', clientId: 'guest', playerName: 'Gæst' });
    st = host.ws.lastState()!;
    expect(st.lobbyPlayers.find((p) => p.clientId === 'guest')?.connected).toBe(true);
    expect(st.game?.players.find((p) => p.clientId === 'guest')?.connected).toBe(true);
    expect(st.status).toBe('PLAYING');

    // Ny spiller kan ikke joine et startet spil
    const late = await connect(ctx, room);
    await late.send({ type: 'room:join', clientId: 'late', playerName: 'Sen' });
    expect(late.ws.errors()).toContain('Spillet i rummet er allerede startet.');
  });

  test('chat sendes til rummet', async () => {
    const { ctx, room } = await createRoom();
    const host = await connect(ctx, room);
    const guest = await connect(ctx, room);
    await host.send({ type: 'room:join', clientId: 'host', playerName: 'Vært' });
    await guest.send({ type: 'room:join', clientId: 'guest', playerName: 'Gæst' });
    await guest.send({ type: 'room:chat', clientId: 'guest', text: 'Hej Lars' });
    const chat = host.ws.sent.filter((m) => m.type === 'room:chat_message');
    expect(chat).toHaveLength(1);
    expect((chat[0].message as { text: string }).text).toBe('Hej Lars');
  });
});
