import Peer, { type DataConnection, type PeerOptions } from 'peerjs';

/*
 * 기기끼리 직접 연결 (WebRTC).
 * 서로를 찾는 과정만 PeerJS의 무료 공개 서버를 쓰고, 연결된 뒤에는 게임 입력이 기기 사이를 바로 오간다.
 * 그래서 게임 서버를 따로 운영하지 않아도 된다.
 */

const ID_PREFIX = 'game1-fight-';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LEN = 5;

export function newRoomCode(): string {
  let s = '';
  const buf = new Uint32Array(CODE_LEN);
  crypto.getRandomValues(buf);
  for (const n of buf) s += CODE_CHARS[n % CODE_CHARS.length];
  return s;
}

export function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LEN);
}

function peerOptions(): PeerOptions {
  const opts: PeerOptions = {
    debug: 1,
    config: {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun.cloudflare.com:3478' },
      ],
    },
  };
  // 개발/테스트용: ?peerHost=localhost&peerPort=9000 으로 직접 띄운 서버를 쓸 수 있다.
  const q = new URLSearchParams(location.search);
  const host = q.get('peerHost');
  if (host) {
    opts.host = host;
    opts.port = Number(q.get('peerPort') ?? 9000);
    opts.path = q.get('peerPath') ?? '/';
    opts.secure = location.protocol === 'https:';
  }
  return opts;
}

export interface Connection {
  send(msg: unknown): void;
  onMessage: (msg: unknown) => void;
  onClose: (reason: string) => void;
  close(): void;
}

function wrap(peer: Peer, conn: DataConnection): Connection {
  let closed = false;
  const c: Connection = {
    send: (msg) => {
      if (!closed && conn.open) void conn.send(msg);
    },
    onMessage: () => {},
    onClose: () => {},
    close: () => {
      if (closed) return;
      closed = true;
      try {
        conn.close();
      } catch {
        /* 무시 */
      }
      peer.destroy();
    },
  };
  const fail = (reason: string) => {
    if (closed) return;
    closed = true;
    c.onClose(reason);
    peer.destroy();
  };
  conn.on('data', (d) => c.onMessage(d));
  conn.on('close', () => fail('상대와 연결이 끊겼어요.'));
  conn.on('error', () => fail('연결에 문제가 생겼어요.'));
  // 상대 창이 갑자기 닫히면 close 이벤트가 늦게 오므로 ICE 상태도 본다.
  conn.on('iceStateChanged', (s) => {
    if (s === 'failed' || s === 'closed') fail('상대와 연결이 끊겼어요.');
  });
  return c;
}

function errorText(type: string): string {
  switch (type) {
    case 'peer-unavailable':
      return '그 코드의 방이 없어요. 코드를 다시 확인해 주세요.';
    case 'unavailable-id':
      return '방 코드가 겹쳤어요. 다시 만들어 주세요.';
    case 'network':
    case 'server-error':
    case 'socket-error':
    case 'socket-closed':
      return '연결 서버에 닿지 않아요. 인터넷 연결을 확인해 주세요.';
    case 'browser-incompatible':
      return '이 브라우저는 온라인 대전을 지원하지 않아요.';
    default:
      return `연결에 실패했어요 (${type}).`;
  }
}

export interface HostHandle {
  code: string;
  /** 상대가 들어오면 resolve */
  guest: Promise<Connection>;
  cancel(): void;
}

/** 방을 만들고 상대를 기다린다. */
export function hostRoom(onReady: (code: string) => void): HostHandle {
  const code = newRoomCode();
  const peer = new Peer(ID_PREFIX + code, peerOptions());
  let cancelled = false;
  const guest = new Promise<Connection>((resolve, reject) => {
    peer.on('open', () => onReady(code));
    peer.on('error', (e) => reject(new Error(errorText(e.type))));
    peer.on('connection', (conn) => {
      conn.on('open', () => {
        if (cancelled) return;
        // 한 방에는 한 명만
        peer.off('connection');
        peer.on('connection', (extra) => extra.on('open', () => extra.close()));
        resolve(wrap(peer, conn));
      });
    });
  });
  return {
    code,
    guest,
    cancel: () => {
      cancelled = true;
      peer.destroy();
    },
  };
}

/** 코드로 방에 들어간다. */
export function joinRoom(code: string): { conn: Promise<Connection>; cancel(): void } {
  const peer = new Peer(peerOptions());
  const conn = new Promise<Connection>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('연결 시간이 초과됐어요. 다시 시도해 주세요.')), 20000);
    peer.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error(errorText(e.type)));
    });
    peer.on('open', () => {
      const c = peer.connect(ID_PREFIX + code, { reliable: true, serialization: 'json' });
      c.on('open', () => {
        clearTimeout(timer);
        resolve(wrap(peer, c));
      });
    });
  });
  return { conn, cancel: () => peer.destroy() };
}
