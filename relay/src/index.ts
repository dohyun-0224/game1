import { DurableObject } from 'cloudflare:workers';

/*
 * 온라인 대전 중계 서버.
 *
 * 학교·회사 와이파이는 기기끼리 직접 연결(WebRTC)을 막는 경우가 많지만, 일반 웹 연결(웹소켓, 443 포트)은 통한다.
 * 그래서 두 사람이 이 서버에 웹소켓으로 붙고, 서버는 한쪽이 보낸 메시지를 그대로 다른 쪽에 넘겨준다.
 * 방 하나가 Durable Object 하나라서, 같은 방 코드로 들어온 두 사람은 항상 같은 곳에서 만난다.
 *
 * 주소: wss://<배포 주소>/room/<방 코드>?role=host|guest
 * 서버가 보내는 안내 메시지는 이름이 _로 시작한다: _joined(둘 다 들어옴), _left(상대가 나감), _error(reason)
 */

interface Env {
  ROOMS: DurableObjectNamespace<Room>;
}

type Role = 'host' | 'guest';
const CODE_RE = /^[A-Z0-9]{4,8}$/;

export class Room extends DurableObject<Env> {
  async fetch(req: Request): Promise<Response> {
    const role = new URL(req.url).searchParams.get('role');
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];

    const reject = (reason: string) => {
      server.accept();
      server.send(JSON.stringify({ t: '_error', reason }));
      server.close(4000, reason);
      return new Response(null, { status: 101, webSocket: client });
    };

    if (role !== 'host' && role !== 'guest') return reject('bad-role');
    const hosts = this.ctx.getWebSockets('host');
    const guests = this.ctx.getWebSockets('guest');
    if (role === 'host' && hosts.length > 0) return reject('room-taken');
    if (role === 'guest' && hosts.length === 0) return reject('no-room');
    if (role === 'guest' && guests.length > 0) return reject('room-full');

    this.ctx.acceptWebSocket(server, [role]);
    if (role === 'guest') {
      const hello = JSON.stringify({ t: '_joined' });
      server.send(hello);
      for (const h of hosts) h.send(hello);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  private other(ws: WebSocket): WebSocket[] {
    const [role] = this.ctx.getTags(ws) as Role[];
    return this.ctx.getWebSockets(role === 'host' ? 'guest' : 'host');
  }

  async webSocketMessage(ws: WebSocket, msg: string | ArrayBuffer): Promise<void> {
    // 연결 유지용 신호는 넘기지 않는다
    if (msg === 'ping') return;
    for (const o of this.other(ws)) {
      try {
        o.send(msg);
      } catch {
        /* 상대가 막 끊긴 경우 */
      }
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    for (const o of this.other(ws)) {
      try {
        o.send(JSON.stringify({ t: '_left' }));
      } catch {
        /* 무시 */
      }
    }
    try {
      ws.close(code === 1005 ? 1000 : code, reason);
    } catch {
      /* 이미 닫힘 */
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws, 1011, 'error');
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const m = url.pathname.match(/^\/room\/([^/]+)$/);
    if (!m) return new Response('game1 relay ok', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
    const code = m[1].toUpperCase();
    if (!CODE_RE.test(code)) return new Response('bad code', { status: 400 });
    const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
    return stub.fetch(req);
  },
} satisfies ExportedHandler<Env>;
