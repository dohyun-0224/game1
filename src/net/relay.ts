import type { Connection, HostHandle } from './peer';
import { newRoomCode } from './peer';

/*
 * 중계 서버(relay/ 폴더, Cloudflare Workers)를 거쳐 연결.
 * 일반 웹 연결(웹소켓)만 쓰므로 학교·회사 와이파이에서도 통한다.
 */

/** 배포한 중계 서버 주소. 비어 있으면 기기끼리 직접 연결(PeerJS)을 쓴다. */
const DEFAULT_RELAY_URL = '';

export function relayUrl(): string {
  // 테스트용: ?relayUrl=ws://127.0.0.1:8787
  const q = new URLSearchParams(location.search).get('relayUrl');
  return (q ?? DEFAULT_RELAY_URL).replace(/\/$/, '');
}

const ERRORS: Record<string, string> = {
  'no-room': '그 코드의 방이 없어요. 코드를 다시 확인해 주세요.',
  'room-full': '이미 두 명이 들어가 있는 방이에요.',
  'room-taken': '방 코드가 겹쳤어요. 다시 만들어 주세요.',
};
const CONNECT_TIMEOUT_MS = 15000;

function open(code: string, role: 'host' | 'guest'): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${relayUrl()}/room/${code}?role=${role}`);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error('중계 서버에 닿지 않아요. 인터넷 연결을 확인해 주세요.'));
    }, CONNECT_TIMEOUT_MS);
    ws.onopen = () => {
      clearTimeout(timer);
      resolve(ws);
    };
    ws.onerror = () => {
      clearTimeout(timer);
      reject(new Error('중계 서버에 연결하지 못했어요.'));
    };
  });
}

/** 웹소켓 하나를 게임 연결로 감싼다. 상대가 들어온 뒤에 호출한다. */
function wrap(ws: WebSocket): Connection {
  let closed = false;
  const keepAlive = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send('ping'), 20000);
  const c: Connection = {
    send: (msg) => {
      if (!closed && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    },
    onMessage: () => {},
    onClose: () => {},
    close: () => {
      if (closed) return;
      closed = true;
      clearInterval(keepAlive);
      ws.close();
    },
  };
  const fail = (reason: string) => {
    if (closed) return;
    closed = true;
    clearInterval(keepAlive);
    c.onClose(reason);
    ws.close();
  };
  ws.onmessage = (e) => {
    const msg = JSON.parse(String(e.data));
    if (msg.t === '_left') fail('상대가 나갔어요.');
    else if (msg.t?.startsWith('_')) return;
    else c.onMessage(msg);
  };
  ws.onclose = () => fail('중계 서버와 연결이 끊겼어요.');
  return c;
}

export function hostRoomRelay(onReady: (code: string) => void, onStage: (text: string) => void): HostHandle {
  const code = newRoomCode();
  let ws: WebSocket | null = null;
  let cancelled = false;
  const guest = new Promise<Connection>((resolve, reject) => {
    onStage('중계 서버에 접속하는 중…');
    open(code, 'host').then((sock) => {
      if (cancelled) return sock.close();
      ws = sock;
      onReady(code);
      const ping = setInterval(() => sock.readyState === WebSocket.OPEN && sock.send('ping'), 20000);
      sock.onmessage = (e) => {
        const msg = JSON.parse(String(e.data));
        if (msg.t === '_joined') {
          clearInterval(ping);
          resolve(wrap(sock));
        } else if (msg.t === '_error') {
          clearInterval(ping);
          reject(new Error(ERRORS[msg.reason] ?? `연결에 실패했어요 (${msg.reason}).`));
        }
      };
      sock.onclose = () => {
        clearInterval(ping);
        if (!cancelled) reject(new Error('중계 서버와 연결이 끊겼어요. 방을 다시 만들어 주세요.'));
      };
    }, reject);
  });
  return {
    code,
    guest,
    cancel: () => {
      cancelled = true;
      ws?.close();
    },
  };
}

export function joinRoomRelay(
  code: string,
  onStage: (text: string) => void,
): { conn: Promise<Connection>; cancel(): void } {
  let ws: WebSocket | null = null;
  let cancelled = false;
  const conn = new Promise<Connection>((resolve, reject) => {
    onStage(`${code} 방을 찾는 중…`);
    open(code, 'guest').then((sock) => {
      if (cancelled) return sock.close();
      ws = sock;
      sock.onmessage = (e) => {
        const msg = JSON.parse(String(e.data));
        if (msg.t === '_joined') resolve(wrap(sock));
        else if (msg.t === '_error') reject(new Error(ERRORS[msg.reason] ?? `연결에 실패했어요 (${msg.reason}).`));
      };
      sock.onclose = () => {
        if (!cancelled) reject(new Error('중계 서버와 연결이 끊겼어요.'));
      };
    }, reject);
  });
  return {
    conn,
    cancel: () => {
      cancelled = true;
      ws?.close();
    },
  };
}
