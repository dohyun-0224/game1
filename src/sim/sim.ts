import { ATTACKS, attackTotal, type AttackDef, type Button, type Stance } from './attacks';
import {
  AIR_HIT_POP, BODY_HALF_W, BUTTON_BITS, CROUCH_H, EFFECT_LIFE, FX, GRAVITY, IN_DOWN, IN_LEFT,
  IN_RIGHT, IN_UP, INPUT_BUFFER, INTRO_FRAMES, JUMP_VX, JUMP_VY, KO_HITSTOP, MATCH_END_MIN_FRAMES,
  MAX_HP, ROUND_END_FRAMES, ROUND_FRAMES, ROUNDS_TO_WIN, STAND_H, START_X, WALK_BACK, WALK_FWD,
  WALL_L, WALL_R,
} from './constants';

/*
 * 결정적(deterministic) 게임 로직.
 * - 정수 연산만 사용하고, 랜덤이나 시간에 의존하지 않는다.
 * - 상태는 순수 데이터라 structuredClone으로 복사할 수 있다.
 * 같은 입력을 넣으면 어느 기기에서든 같은 결과가 나오므로, 3단계 롤백 넷코드의 바탕이 된다.
 */

export type PState =
  | 'idle' | 'walk' | 'crouch' | 'jump' | 'attack' | 'hitstun' | 'blockstun' | 'ko';

export interface Player {
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  hp: number;
  state: PState;
  stateFrame: number;
  /** 지금 하고 있는 공격 */
  atkStance: Stance;
  atkButton: Button;
  atkHit: boolean;
  airAttackUsed: boolean;
  /** 앉은 자세 여부 (판정 높이와 앉아 막기에 사용) */
  crouching: boolean;
  stunLeft: number;
  input: number;
  prevInput: number;
  /** 버튼별 선입력 남은 프레임 */
  buffer: [number, number, number, number];
  combo: number;
  /** 공중에서 연속으로 맞은 횟수 (무한 띄우기 방지) */
  juggle: number;
}

export type Phase = 'intro' | 'fight' | 'roundEnd' | 'matchEnd';

export interface Effect {
  kind: 'hit' | 'block' | 'ko';
  x: number;
  y: number;
  frame: number;
  dir: 1 | -1;
  strength: number;
}

export interface Game {
  frame: number;
  phase: Phase;
  phaseFrame: number;
  round: number;
  wins: [number, number];
  timer: number;
  hitstop: number;
  /** 라운드 승자: 0, 1, 무승부는 -1 */
  roundWinner: -1 | 0 | 1;
  roundEndReason: 'ko' | 'time' | null;
  players: [Player, Player];
  effects: Effect[];
}

function newPlayer(i: 0 | 1): Player {
  return {
    x: START_X[i], y: 0, vx: 0, vy: 0, facing: i === 0 ? 1 : -1, hp: MAX_HP,
    state: 'idle', stateFrame: 0, atkStance: 'stand', atkButton: 0, atkHit: false,
    airAttackUsed: false, crouching: false, stunLeft: 0, input: 0, prevInput: 0,
    buffer: [0, 0, 0, 0], combo: 0, juggle: 0,
  };
}

export function createGame(): Game {
  return {
    frame: 0, phase: 'intro', phaseFrame: 0, round: 1, wins: [0, 0], timer: ROUND_FRAMES,
    hitstop: 0, roundWinner: -1, roundEndReason: null,
    players: [newPlayer(0), newPlayer(1)], effects: [],
  };
}

function resetRound(g: Game): void {
  g.players = [newPlayer(0), newPlayer(1)];
  g.phase = 'intro';
  g.phaseFrame = 0;
  g.timer = ROUND_FRAMES;
  g.hitstop = 0;
  g.roundWinner = -1;
  g.roundEndReason = null;
  g.effects = [];
}

export function currentAttack(p: Player): AttackDef {
  return ATTACKS[p.atkStance][p.atkButton];
}

function setState(p: Player, s: PState): void {
  p.state = s;
  p.stateFrame = 0;
}

function dirX(input: number): number {
  return (input & IN_RIGHT ? 1 : 0) - (input & IN_LEFT ? 1 : 0);
}

function readButtons(p: Player): void {
  for (let b = 0; b < 4; b++) {
    const bit = BUTTON_BITS[b];
    if (p.input & bit && !(p.prevInput & bit)) p.buffer[b] = INPUT_BUFFER;
    else if (p.buffer[b] > 0) p.buffer[b]--;
  }
}

/** 선입력된 버튼 중 가장 강한 것. minRank보다 높아야 한다. */
function takeButton(p: Player, stance: Stance, minRank = -1): Button | -1 {
  let best: Button | -1 = -1;
  let bestRank = minRank;
  for (let b = 0 as Button; b < 4; b = (b + 1) as Button) {
    if (p.buffer[b] > 0 && ATTACKS[stance][b].rank > bestRank) {
      best = b;
      bestRank = ATTACKS[stance][b].rank;
    }
  }
  if (best !== -1) p.buffer = [0, 0, 0, 0];
  return best;
}

function startAttack(p: Player, stance: Stance, b: Button): void {
  setState(p, 'attack');
  p.atkStance = stance;
  p.atkButton = b;
  p.atkHit = false;
  p.crouching = stance === 'crouch';
  if (isAir(stance)) p.airAttackUsed = true;
  else p.vx = 0;
}

/** 누르고 있는 방향에 따라 어떤 지상 기술이 나갈지 정한다. */
function groundStance(p: Player, dx: number, down: boolean): Stance {
  if (down) return 'crouch';
  if (dx === p.facing) return 'fwd';
  if (dx === -p.facing) return 'back';
  return 'stand';
}

export const isAir = (s: Stance) => s === 'air' || s === 'airDown';

const isGrounded = (p: Player) => p.y === 0 && p.vy === 0;

function control(p: Player, canAct: boolean): void {
  const dx = dirX(p.input);
  const down = (p.input & IN_DOWN) !== 0;
  const up = (p.input & IN_UP) !== 0;

  if (p.state === 'attack') {
    p.stateFrame++;
    const a = currentAttack(p);
    // 맞혔다면 더 강한 공격으로 끊고 이어갈 수 있다 (지상 공격만).
    if (canAct && p.atkHit && !isAir(p.atkStance) && p.stateFrame >= a.startup) {
      const stance = groundStance(p, dx, down);
      const b = takeButton(p, stance, a.rank);
      if (b !== -1) {
        startAttack(p, stance, b);
        return;
      }
    }
    if (p.stateFrame >= attackTotal(a)) {
      if (isAir(p.atkStance)) setState(p, 'jump');
      else {
        setState(p, 'idle');
        p.crouching = false;
      }
    } else if (isAir(p.atkStance)) {
      // 급강하 기술: 판정이 나오는 순간 내리꽂는다
      if (a.drop && p.stateFrame === a.startup) {
        p.vy = -a.drop;
        p.vx = p.facing * (a.move ?? 0);
      }
    } else {
      if (a.move && p.stateFrame < a.startup + a.active && !p.atkHit) p.vx = p.facing * a.move;
      else p.vx = Math.trunc((p.vx * 4) / 5);
    }
    if (p.state === 'attack') return;
  }

  if (p.state === 'hitstun' || p.state === 'blockstun') {
    p.stateFrame++;
    if (p.stunLeft > 0) p.stunLeft--;
    if (isGrounded(p)) p.vx = Math.trunc((p.vx * 85) / 100);
    if (p.stunLeft > 0 || !isGrounded(p)) return;
    setState(p, 'idle');
    p.combo = 0;
    p.juggle = 0;
  }

  if (p.state === 'ko') {
    p.stateFrame++;
    if (isGrounded(p)) p.vx = Math.trunc((p.vx * 85) / 100);
    return;
  }

  if (p.state === 'jump') {
    p.stateFrame++;
    if (canAct && !p.airAttackUsed) {
      const stance: Stance = down ? 'airDown' : 'air';
      const b = takeButton(p, stance);
      if (b !== -1) startAttack(p, stance, b);
    }
    return;
  }

  // 지상에서 자유롭게 움직일 수 있는 상태: idle, walk, crouch
  if (!canAct) {
    if (p.state !== 'idle') setState(p, 'idle');
    p.vx = 0;
    p.crouching = false;
    return;
  }
  const stance = groundStance(p, dx, down);
  const b = takeButton(p, stance);
  if (b !== -1) {
    startAttack(p, stance, b);
    return;
  }
  if (up) {
    setState(p, 'jump');
    p.vy = JUMP_VY;
    p.vx = dx * JUMP_VX;
    p.crouching = false;
    p.airAttackUsed = false;
    return;
  }
  if (down) {
    if (p.state !== 'crouch') setState(p, 'crouch');
    else p.stateFrame++;
    p.crouching = true;
    p.vx = 0;
    return;
  }
  p.crouching = false;
  if (dx !== 0) {
    if (p.state !== 'walk') setState(p, 'walk');
    else p.stateFrame++;
    p.vx = dx === p.facing ? dx * WALK_FWD : dx * WALK_BACK;
  } else {
    if (p.state !== 'idle') setState(p, 'idle');
    else p.stateFrame++;
    p.vx = 0;
  }
}

function physics(p: Player): void {
  p.x += p.vx;
  if (p.y > 0 || p.vy !== 0) {
    p.y += p.vy;
    p.vy -= GRAVITY;
    if (p.y <= 0) {
      p.y = 0;
      p.vy = 0;
      // 착지
      if (p.state === 'jump' || (p.state === 'attack' && isAir(p.atkStance))) {
        setState(p, 'idle');
        p.vx = 0;
      }
    }
  }
}

function clampWalls(p: Player): void {
  if (p.x < WALL_L + BODY_HALF_W) p.x = WALL_L + BODY_HALF_W;
  if (p.x > WALL_R - BODY_HALF_W) p.x = WALL_R - BODY_HALF_W;
}

function height(p: Player): number {
  return p.crouching ? CROUCH_H : STAND_H;
}

/** 두 캐릭터가 겹치지 않게 밀어낸다. */
function pushApart(a: Player, b: Player): void {
  const overlapY = a.y < b.y + height(b) && b.y < a.y + height(a);
  if (!overlapY) return;
  const dist = b.x - a.x;
  const minDist = BODY_HALF_W * 2;
  if (Math.abs(dist) >= minDist) return;
  const dir = dist !== 0 ? Math.sign(dist) : a.facing;
  const overlap = minDist - Math.abs(dist);
  const half = Math.trunc(overlap / 2);
  a.x -= dir * half;
  b.x += dir * (overlap - half);
  clampWalls(a);
  clampWalls(b);
  // 벽에 막혀 덜 밀렸다면 반대쪽이 마저 물러난다.
  const remain = minDist - Math.abs(b.x - a.x);
  if (remain > 0) {
    if (a.x <= WALL_L + BODY_HALF_W || a.x >= WALL_R - BODY_HALF_W) b.x += dir * remain;
    else a.x -= dir * remain;
  }
}

export interface Rect { x0: number; x1: number; y0: number; y1: number }

export function hitbox(p: Player): Rect | null {
  if (p.state !== 'attack') return null;
  const a = currentAttack(p);
  if (p.stateFrame < a.startup || p.stateFrame >= a.startup + a.active) return null;
  const bx0 = p.x + p.facing * a.box.x0 * FX;
  const bx1 = p.x + p.facing * a.box.x1 * FX;
  return {
    x0: Math.min(bx0, bx1), x1: Math.max(bx0, bx1),
    y0: p.y + a.box.y0 * FX, y1: p.y + a.box.y1 * FX,
  };
}

export function hurtbox(p: Player): Rect {
  return { x0: p.x - BODY_HALF_W, x1: p.x + BODY_HALF_W, y0: p.y, y1: p.y + height(p) };
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

function canBlock(d: Player, attacker: Player, a: AttackDef): boolean {
  if (!isGrounded(d)) return false;
  if (!['idle', 'walk', 'crouch', 'blockstun'].includes(d.state)) return false;
  const away = d.x < attacker.x ? -1 : 1;
  if (dirX(d.input) !== away) return false;
  const crouchBlock = (d.input & IN_DOWN) !== 0;
  if (a.level === 'low') return crouchBlock;
  if (a.level === 'high') return !crouchBlock;
  return true;
}

interface PendingHit { ai: 0 | 1; contact: { x: number; y: number } }

function resolveHits(g: Game): void {
  const pending: PendingHit[] = [];
  for (const ai of [0, 1] as const) {
    const a = g.players[ai];
    const d = g.players[1 - ai];
    if (a.atkHit || d.state === 'ko') continue;
    // 공중에서 3번 넘게 맞으면 더는 맞지 않는다
    if (d.juggle >= 3 && d.state === 'hitstun' && !isGrounded(d)) continue;
    const hb = hitbox(a);
    if (!hb) continue;
    const hu = hurtbox(d);
    if (!overlaps(hb, hu)) continue;
    pending.push({
      ai,
      contact: {
        x: Math.trunc((Math.max(hb.x0, hu.x0) + Math.min(hb.x1, hu.x1)) / 2),
        y: Math.trunc((Math.max(hb.y0, hu.y0) + Math.min(hb.y1, hu.y1)) / 2),
      },
    });
  }
  // 동시에 맞으면 둘 다 적용된다 (상쇄).
  for (const { ai, contact } of pending) {
    const a = g.players[ai];
    const d = g.players[1 - ai];
    const atk = currentAttack(a);
    a.atkHit = true;
    const dir: 1 | -1 = d.x >= a.x ? 1 : -1;
    const atWall = d.x <= WALL_L + BODY_HALF_W + FX || d.x >= WALL_R - BODY_HALF_W - FX;

    if (canBlock(d, a, atk)) {
      setState(d, 'blockstun');
      d.stunLeft = atk.blockstun;
      d.crouching = (d.input & IN_DOWN) !== 0;
      d.vx = dir * atk.push;
      if (atWall && isGrounded(a)) a.vx = -dir * Math.trunc(atk.push / 2);
      g.hitstop = Math.max(g.hitstop, atk.hitstop - 2);
      g.effects.push({ kind: 'block', ...contact, frame: g.frame, dir, strength: atk.rank % 10 });
      continue;
    }

    // 연속기는 맞을수록 데미지가 줄어든다.
    const scale = 10 - Math.min(d.combo, 5);
    const dmg = Math.trunc((atk.damage * scale) / 10);
    d.hp = Math.max(0, d.hp - dmg);
    d.combo++;
    d.vx = dir * atk.push;
    if (atWall && isGrounded(a)) a.vx = -dir * Math.trunc(atk.push / 2);
    if (!isGrounded(d)) {
      d.juggle++;
      d.vy = Math.max(d.vy, AIR_HIT_POP);
    } else if (atk.launch) {
      d.juggle = 1;
      d.vy = atk.launch;
    }
    if (d.hp === 0) {
      setState(d, 'ko');
      d.vy = Math.max(d.vy, AIR_HIT_POP + 300);
      d.vx = dir * (atk.push + 300);
      d.crouching = false;
      g.hitstop = KO_HITSTOP;
      g.effects.push({ kind: 'ko', ...contact, frame: g.frame, dir, strength: 3 });
    } else {
      setState(d, 'hitstun');
      d.stunLeft = atk.hitstun;
      d.crouching = d.crouching && isGrounded(d);
      g.hitstop = Math.max(g.hitstop, atk.hitstop);
      g.effects.push({ kind: 'hit', ...contact, frame: g.frame, dir, strength: atk.rank % 10 });
    }
  }
}

function faceOpponent(p: Player, o: Player): void {
  if (!isGrounded(p)) return;
  if (p.state !== 'idle' && p.state !== 'walk' && p.state !== 'crouch') return;
  if (o.x > p.x) p.facing = 1;
  else if (o.x < p.x) p.facing = -1;
}

function endRound(g: Game, reason: 'ko' | 'time'): void {
  const [a, b] = g.players;
  const winner: -1 | 0 | 1 = a.hp === b.hp ? -1 : a.hp > b.hp ? 0 : 1;
  g.roundWinner = winner;
  g.roundEndReason = reason;
  if (winner !== -1) g.wins[winner]++;
  g.phase = 'roundEnd';
  g.phaseFrame = 0;
}

export function matchWinner(g: Game): -1 | 0 | 1 {
  if (g.wins[0] >= ROUNDS_TO_WIN) return 0;
  if (g.wins[1] >= ROUNDS_TO_WIN) return 1;
  return -1;
}

/** 한 프레임 진행. inputs는 두 플레이어의 입력 비트. */
export function step(g: Game, inputs: readonly [number, number]): void {
  g.frame++;
  for (const i of [0, 1] as const) {
    const p = g.players[i];
    p.prevInput = p.input;
    p.input = inputs[i];
  }

  if (g.phase === 'matchEnd') {
    g.phaseFrame++;
    if (g.phaseFrame >= MATCH_END_MIN_FRAMES) {
      const pressed = g.players.some((p) => BUTTON_BITS.some((bit) => p.input & bit && !(p.prevInput & bit)));
      if (pressed) {
        const next = createGame();
        Object.assign(g, next, { frame: g.frame });
      }
    }
    return;
  }

  for (const p of g.players) readButtons(p);

  if (g.hitstop > 0) {
    g.hitstop--;
    return;
  }

  g.phaseFrame++;
  if (g.phase === 'intro' && g.phaseFrame >= INTRO_FRAMES) {
    g.phase = 'fight';
    g.phaseFrame = 0;
  }
  if (g.phase === 'roundEnd' && g.phaseFrame >= ROUND_END_FRAMES) {
    if (matchWinner(g) !== -1) {
      g.phase = 'matchEnd';
      g.phaseFrame = 0;
      return;
    }
    g.round++;
    resetRound(g);
    return;
  }

  const canAct = g.phase === 'fight';
  const [p0, p1] = g.players;
  control(p0, canAct);
  control(p1, canAct);
  physics(p0);
  physics(p1);
  clampWalls(p0);
  clampWalls(p1);
  pushApart(p0, p1);
  faceOpponent(p0, p1);
  faceOpponent(p1, p0);

  if (g.phase === 'fight') {
    resolveHits(g);
    if (p0.hp === 0 || p1.hp === 0) endRound(g, 'ko');
    else if (--g.timer <= 0) endRound(g, 'time');
  }

  g.effects = g.effects.filter((e) => g.frame - e.frame < EFFECT_LIFE);
}

/** 상태 비교용 해시 (테스트와 3단계의 동기화 검사에 사용). */
export function hashGame(g: Game): number {
  const s = JSON.stringify(g);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// 입력 상수 다시 내보내기
export { IN_DOWN, IN_LEFT, IN_RIGHT, IN_UP };
