import { describe, expect, it } from 'vitest';
import { FX, IN_DOWN, IN_UP, IN_K1, IN_K2, IN_P2, IN_LEFT, IN_P1, IN_RIGHT, INTRO_FRAMES, MAX_HP } from '../src/sim/constants';
import { createGame, hashGame, step, type Game } from '../src/sim/sim';

function run(g: Game, frames: number, inputs: [number, number] = [0, 0]): void {
  for (let i = 0; i < frames; i++) step(g, inputs);
}

/** 인트로를 넘기고 두 캐릭터를 붙여 놓은 상태 */
function closeFight(): Game {
  const g = createGame();
  run(g, INTRO_FRAMES + 1);
  g.players[0].x = 440 * FX;
  g.players[1].x = 510 * FX;
  return g;
}

/** 버튼을 한 번 눌렀다 떼고 n프레임 진행 */
function tap(g: Game, p0: number, p1: number, frames: number, hold: [number, number] = [0, 0]): void {
  step(g, [p0 | hold[0], p1 | hold[1]]);
  run(g, frames, hold);
}

describe('sim', () => {
  it('같은 입력이면 항상 같은 결과가 나온다', () => {
    const script = (f: number): [number, number] => [
      (f * 7) % 5 === 0 ? IN_P1 : f % 40 < 20 ? IN_RIGHT : IN_LEFT,
      (f * 3) % 11 === 0 ? IN_K2 : f % 30 < 15 ? IN_LEFT : IN_DOWN,
    ];
    const a = createGame();
    const b = createGame();
    for (let f = 0; f < 3000; f++) {
      step(a, script(f));
      step(b, script(f));
    }
    expect(hashGame(a)).toBe(hashGame(b));
  });

  it('복사한 상태에서 다시 돌려도 결과가 같다 (롤백 준비)', () => {
    const g = closeFight();
    run(g, 10, [IN_RIGHT, 0]);
    const snap = structuredClone(g);
    tap(g, IN_P1, 0, 30);
    tap(snap, IN_P1, 0, 30);
    expect(hashGame(snap)).toBe(hashGame(g));
  });

  it('잽이 맞으면 체력이 줄고 상대가 경직된다', () => {
    const g = closeFight();
    tap(g, IN_P1, 0, 5);
    expect(g.players[1].hp).toBeLessThan(MAX_HP);
    expect(g.players[1].state).toBe('hitstun');
    expect(g.effects.some((e) => e.kind === 'hit')).toBe(true);
  });

  it('뒤로 누르고 있으면 서서 막는다', () => {
    const g = closeFight();
    tap(g, IN_P1, 0, 6, [0, IN_RIGHT]);
    expect(g.players[1].hp).toBe(MAX_HP);
    expect(g.players[1].state).toBe('blockstun');
  });

  it('앉아 발 공격은 서서 막을 수 없다', () => {
    const g = closeFight();
    tap(g, IN_K2, 0, 14, [IN_DOWN, IN_RIGHT]);
    expect(g.players[1].hp).toBeLessThan(MAX_HP);
  });

  it('앉아 발 공격은 앉아서 막을 수 있다', () => {
    const g = closeFight();
    tap(g, IN_K2, 0, 14, [IN_DOWN, IN_RIGHT | IN_DOWN]);
    expect(g.players[1].hp).toBe(MAX_HP);
  });

  it('체력이 0이 되면 라운드가 끝나고 2승하면 경기가 끝난다', () => {
    const g = closeFight();
    g.players[1].hp = 10;
    tap(g, IN_P1, 0, 5);
    expect(g.phase).toBe('roundEnd');
    expect(g.wins).toEqual([1, 0]);
    run(g, 400);
    expect(g.round).toBe(2);
    g.players[0].x = 440 * FX;
    g.players[1].x = 510 * FX;
    g.players[1].hp = 10;
    tap(g, IN_P1, 0, 5);
    run(g, 400);
    expect(g.phase).toBe('matchEnd');
  });

  it('두 캐릭터는 서로 겹치지 않는다', () => {
    const g = closeFight();
    run(g, 120, [IN_RIGHT, IN_LEFT]);
    expect(Math.abs(g.players[1].x - g.players[0].x)).toBeGreaterThanOrEqual(52 * FX);
  });

  it('앞+손2 내려치기는 앉아서 막을 수 없다', () => {
    const g = closeFight();
    tap(g, IN_P2 | IN_RIGHT, 0, 22, [0, IN_RIGHT | IN_DOWN]);
    expect(g.players[0].state).toBe('attack');
    expect(g.players[0].atkStance).toBe('fwd');
    expect(g.players[1].hp).toBeLessThan(MAX_HP);
  });

  it('앞+손2 내려치기는 서서 막을 수 있다', () => {
    const g = closeFight();
    tap(g, IN_P2 | IN_RIGHT, 0, 22, [0, IN_RIGHT]);
    expect(g.players[1].hp).toBe(MAX_HP);
  });

  it('앞+발1 슬라이딩은 앞으로 미끄러져 나간다', () => {
    const g = createGame();
    run(g, INTRO_FRAMES + 1);
    const x0 = g.players[0].x;
    tap(g, IN_K1 | IN_RIGHT, 0, 16);
    expect(g.players[0].atkStance).toBe('fwd');
    expect(g.players[0].x - x0).toBeGreaterThan(60 * FX);
  });

  it('뒤+발2 띄워차기에 맞으면 상대가 뜬다', () => {
    const g = closeFight();
    tap(g, IN_K2 | IN_LEFT, 0, 32);
    expect(g.players[0].atkStance).toBe('back');
    expect(g.players[1].hp).toBeLessThan(MAX_HP);
    expect(g.players[1].y).toBeGreaterThan(0);
  });

  it('공중에서 ↓+발1은 급강하한다', () => {
    const g = createGame();
    run(g, INTRO_FRAMES + 1);
    step(g, [IN_UP, 0]);
    run(g, 8);
    tap(g, IN_K1 | IN_DOWN, 0, 9);
    const p = g.players[0];
    expect(p.atkStance).toBe('airDown');
    expect(p.vy).toBeLessThan(-1000);
  });

  it('공중 연속 히트는 제한된다', () => {
    const g = closeFight();
    const d = g.players[1];
    d.y = 100 * FX;
    d.vy = 0;
    d.state = 'hitstun';
    d.stunLeft = 30;
    d.juggle = 3;
    g.players[0].y = 60 * FX;
    tap(g, IN_P1, 0, 5);
    expect(d.hp).toBe(MAX_HP);
  });
});
