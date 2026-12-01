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

/*
 * 학교·회사 와이파이는 기기끼리 직접 연결을 막는 경우가 많다.
 * 그럴 때는 중계(TURN) 서버를 거쳐 연결한다. Metered의 Open Relay가 공개한 고정 비밀키로
 * 표준 TURN REST 방식(사용자명 = 만료시각:이름, 비밀번호 = HMAC-SHA1)의 임시 계정을 브라우저에서 만든다.
 * 443 포트 TCP/TLS도 열어 두어 웹만 허용하는 네트워크도 통과할 수 있게 한다.
 */
const RELAY_HOST = 'staticauth.openrelay.metered.ca';
const RELAY_SECRET = 'openrelayprojectsecret';

async function relayServers(): Promise<RTCIceServer[]> {
  try {
    const username = `${Math.floor(Date.now() / 1000) + 24 * 3600}:game1`;
    const key = await crypto.subtle.importKey(
      'raw', new TextEncoder().encode(RELAY_SECRET), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'],
    );
    const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(username));
    const credential = btoa(String.fromCharCode(...new Uint8Array(sig)));
    return [{
      urls: [
        `turn:${RELAY_HOST}:80`,
        `turn:${RELAY_HOST}:80?transport=tcp`,
        `turn:${RELAY_HOST}:443`,
        `turns:${RELAY_HOST}:443?transport=tcp`,
      ],
      username,
      credential,
    }];
  } catch {
    return [];
  }
}

async function peerOptions(): Promise<PeerOptions> {
  const opts: PeerOptions = {
    debug: 1,
    config: {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun.cloudflare.com:3478' },
        ...(await relayServers()),
      ],
    },
  };
  // 개발/테스트용: ?peerHost=localhost&peerPort=9000 으로 직접 띄운 서버를 쓸 수 있다.
  const q = new URLSearchParams(location.search);
  // 진단용: ?relay=1 이면 직접 연결 없이 중계 서버로만 연결한다.
  if (q.get('relay') === '1' && opts.config) opts.config.iceTransportPolicy = 'relay';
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

const BLOCKED_TEXT =
  '연결이 맞춰지지 않아요. 학교·회사 와이파이가 막고 있을 수 있어요. 휴대폰 핫스팟으로 바꿔서 다시 해보세요.';
const CONNECT_TIMEOUT_MS = 25000;

/** ICE 상태를 사람이 읽을 단계로 */
function watchIce(conn: DataConnection, onStage: (text: string) => void): void {
  conn.on('iceStateChanged', (s) => {
    if (s === 'checking') onStage('기기끼리 연결을 맞추는 중… (막히면 중계 서버로 다시 시도해요)');
    if (s === 'connected' || s === 'completed') onStage('연결됐어요. 곧 시작해요!');
  });
}

/** 방을 만들고 상대를 기다린다. */
export function hostRoom(onReady: (code: string) => void, onStage: (text: string) => void): HostHandle {
  const code = newRoomCode();
  let peer: Peer | null = null;
  let cancelled = false;
  const guest = new Promise<Connection>((resolve, reject) => {
    void peerOptions().then((opts) => {
      if (cancelled) return;
      const p = new Peer(ID_PREFIX + code, opts);
      peer = p;
      p.on('open', () => onReady(code));
      p.on('error', (e) => reject(new Error(errorText(e.type))));
      p.on('connection', (conn) => {
        onStage('친구가 들어오고 있어요…');
        watchIce(conn, onStage);
        const timer = setTimeout(() => {
          if (!conn.open) reject(new Error(BLOCKED_TEXT));
        }, CONNECT_TIMEOUT_MS);
        conn.on('open', () => {
          clearTimeout(timer);
          if (cancelled) return;
          // 한 방에는 한 명만
          p.off('connection');
          p.on('connection', (extra) => extra.on('open', () => extra.close()));
          resolve(wrap(p, conn));
        });
      });
    });
  });
  return {
    code,
    guest,
    cancel: () => {
      cancelled = true;
      peer?.destroy();
    },
  };
}

/** 코드로 방에 들어간다. */
export function joinRoom(
  code: string,
  onStage: (text: string) => void,
): { conn: Promise<Connection>; cancel(): void } {
  let peer: Peer | null = null;
  let cancelled = false;
  const conn = new Promise<Connection>((resolve, reject) => {
    let stage = 'server';
    const timer = setTimeout(() => {
      reject(new Error(stage === 'server'
        ? '연결 서버에 닿지 않아요. 인터넷 연결을 확인하거나 잠시 뒤 다시 해보세요.'
        : BLOCKED_TEXT));
    }, CONNECT_TIMEOUT_MS);
    onStage('연결 서버에 접속하는 중…');
    void peerOptions().then((opts) => {
      if (cancelled) return;
      const p = new Peer(opts);
      peer = p;
      p.on('error', (e) => {
        clearTimeout(timer);
        reject(new Error(errorText(e.type)));
      });
      p.on('open', () => {
        stage = 'room';
        onStage(`${code} 방을 찾는 중…`);
        const c = p.connect(ID_PREFIX + code, { reliable: true, serialization: 'json' });
        watchIce(c, (t) => {
          stage = 'ice';
          onStage(t);
        });
        c.on('open', () => {
          clearTimeout(timer);
          resolve(wrap(p, c));
        });
      });
    });
  });
  return {
    conn,
    cancel: () => {
      cancelled = true;
      peer?.destroy();
    },
  };
}
