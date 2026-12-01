import { describe, expect, it } from 'vitest';
import { RollbackSession, type NetMsg } from '../src/net/rollback';
import { IN_DOWN, IN_K1, IN_K2, IN_LEFT, IN_P1, IN_P2, IN_RIGHT, IN_UP } from '../src/sim/constants';
import { hashGame } from '../src/sim/sim';

/** 결정적인 의사 난수 (테스트 재현용) */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const BITS = [IN_UP, IN_DOWN, IN_LEFT, IN_RIGHT, IN_P1, IN_P2, IN_K1, IN_K2];

/** 사람처럼 몇 프레임씩 같은 입력을 유지하는 입력 생성기 */
function player(seed: number) {
  const r = rng(seed);
  let cur = 0;
  let hold = 0;
  return () => {
    if (hold-- <= 0) {
      cur = 0;
      for (const b of BITS) if (r() < 0.18) cur |= b;
      hold = Math.floor(r() * 12);
    }
    return cur;
  };
}

interface Link { queue: { at: number; msg: NetMsg }[] }

/** 지연과 흔들림이 있는 가짜 연결 위에서 두 세션을 돌린다. */
function simulate(opts: { ticks: number; latency: number; jitter: number; seed: number; skipEvery?: number }) {
  const r = rng(opts.seed);
  let now = 0;
  const links: [Link, Link] = [{ queue: [] }, { queue: [] }];
  const sendFrom = (i: 0 | 1) => (msg: NetMsg) => {
    const delay = opts.latency + Math.floor(r() * (opts.jitter + 1));
    // 같은 연결 안에서는 순서가 유지된다 (WebRTC 신뢰 채널과 같음)
    const last = links[i].queue[links[i].queue.length - 1];
    links[i].queue.push({ at: Math.max(now + delay, last?.at ?? 0), msg: structuredClone(msg) });
  };
  const a = new RollbackSession(0, sendFrom(0));
  const b = new RollbackSession(1, sendFrom(1));
  const pa = player(opts.seed + 1);
  const pb = player(opts.seed + 2);
  let rollbacks = 0;
  let stalls = 0;

  const deliver = () => {
    for (const [i, s] of [[0, b], [1, a]] as const) {
      const q = links[i].queue;
      while (q.length && q[0].at <= now) s.receive(q.shift()!.msg);
    }
  };

  for (let t = 0; t < opts.ticks; t++) {
    now = t;
    deliver();
    if (!a.tick(pa())) stalls++;
    // b는 가끔 한 프레임씩 늦는다 (느린 기기)
    if (!(opts.skipEvery && t % opts.skipEvery === 0)) {
      if (!b.tick(pb())) stalls++;
    }
    rollbacks += a.lastRollback + b.lastRollback;
  }
  // 입력을 멈추고 남은 메시지를 모두 전달해 양쪽을 확정시킨다.
  for (let t = 0; t < 200; t++) {
    now = opts.ticks + t;
    deliver();
    if (a.frame <= b.frame) a.tick(0);
    if (b.frame <= a.frame) b.tick(0);
  }
  now += 1000;
  deliver();
  a.tick(0);
  b.tick(0);
  return { a, b, rollbacks, stalls };
}

describe('rollback', () => {
  it('지연이 없으면 두 기기 결과가 같다', () => {
    const { a, b } = simulate({ ticks: 1500, latency: 0, jitter: 0, seed: 1 });
    expect(a.desynced || b.desynced).toBe(false);
  });

  it('지연과 흔들림이 있어도 되감기로 결과가 같아진다', () => {
    for (const seed of [2, 3, 4]) {
      const { a, b, rollbacks } = simulate({ ticks: 2500, latency: 4, jitter: 3, seed });
      expect(rollbacks).toBeGreaterThan(0);
      expect(a.desynced || b.desynced).toBe(false);
    }
  });

  it('한쪽 기기가 느리면 빠른 쪽이 기다리고 결과는 같다', () => {
    const { a, b, stalls } = simulate({ ticks: 2500, latency: 6, jitter: 4, seed: 7, skipEvery: 5 });
    expect(stalls).toBeGreaterThan(0);
    expect(a.desynced || b.desynced).toBe(false);
  });

  it('입력이 끝까지 확정되면 최종 상태가 완전히 같다', () => {
    const { a, b } = simulate({ ticks: 1800, latency: 5, jitter: 2, seed: 11 });
    // 같은 프레임까지 맞춘 뒤 비교
    while (a.frame < b.frame) a.tick(0);
    while (b.frame < a.frame) b.tick(0);
    expect(a.frame).toBe(b.frame);
    expect(hashGame(a.game)).toBe(hashGame(b.game));
  });

  it('상태가 어긋나면 해시 검사로 알아챈다', () => {
    const q: NetMsg[][] = [[], []];
    const a = new RollbackSession(0, (m) => q[0].push(m));
    const b = new RollbackSession(1, (m) => q[1].push(m));
    for (let t = 0; t < 400; t++) {
      if (t === 50) b.game.players[0].hp -= 1;
      for (const m of q[0].splice(0)) b.receive(m);
      for (const m of q[1].splice(0)) a.receive(m);
      a.tick(0);
      b.tick(0);
    }
    expect(a.desynced && b.desynced).toBe(true);
  });
});
