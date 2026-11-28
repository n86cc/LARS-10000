import { GameRoom } from './roomDO';

export { GameRoom };

interface Env {
  ASSETS: Fetcher;
  GAME_ROOM: DurableObjectNamespace;
}

function randomRoomCode(): string {
  return String(Math.floor(1000 + Math.random() * 9000));
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return Response.json({ ok: true, runtime: 'cloudflare-workers' });
    }

    if (url.pathname === '/api/rooms' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        clientId?: string;
        playerName?: string;
        avatarId?: string;
      };
      const clientId = String(body.clientId || '').trim();
      const playerName =
        String(body.playerName || 'Spiller 1').trim().slice(0, 18) || 'Spiller 1';
      const avatarId = typeof body.avatarId === 'string' ? body.avatarId : undefined;

      if (!clientId) {
        return Response.json(
          { ok: false, message: 'Manglende clientId.' },
          { status: 400 }
        );
      }

      for (let attempt = 0; attempt < 12; attempt++) {
        const roomCode = randomRoomCode();
        const stub = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(roomCode));
        const res = await stub.fetch('https://do.internal/init', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ roomCode, clientId, playerName, avatarId }),
        });

        if (res.status === 200) {
          return Response.json({ ok: true, roomCode });
        }
        if (res.status !== 409) {
          return res;
        }
      }

      return Response.json(
        { ok: false, message: 'Kunne ikke finde et ledigt rumnummer. Prøv igen.' },
        { status: 503 }
      );
    }

    if (url.pathname === '/ws') {
      const roomCode = (url.searchParams.get('room') || '')
        .replace(/\D/g, '')
        .slice(0, 6);

      if (roomCode.length < 4) {
        return new Response('Manglende eller ugyldig rumkode.', { status: 400 });
      }

      const stub = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(roomCode));
      return stub.fetch(request);
    }

    return env.ASSETS.fetch(request);
  },
};
