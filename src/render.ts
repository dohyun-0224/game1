import { attackTotal } from './sim/attacks';
import {
  EFFECT_LIFE, FX, IN_LEFT, IN_RIGHT, MAX_HP, ROUND_END_FRAMES, ROUNDS_TO_WIN, STAGE_W, WALL_L, WALL_R,
} from './sim/constants';
import { currentAttack, hitbox, hurtbox, matchWinner, type Effect, type Game, type Player } from './sim/sim';

export const VIEW_W = 960;
export const VIEW_H = 540;
const GROUND = 470;

export const PLAYER_COLORS = ['#3ad6ff', '#ff4d8d'] as const;
const PLAYER_NAMES = ['P1', 'P2'];

type Pt = [number, number];
interface Pose {
  head: Pt; shoulder: Pt; hip: Pt;
  frontElbow: Pt; frontHand: Pt; backElbow: Pt; backHand: Pt;
  frontKnee: Pt; frontFoot: Pt; backKnee: Pt; backFoot: Pt;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpPt = (a: Pt, b: Pt, t: number): Pt => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
/** 두 점 사이의 관절 위치 (bend만큼 위로 굽힘) */
const joint = (a: Pt, b: Pt, bend: number): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + bend];

function standPose(bob: number): Pose {
  return {
    head: [6, 141 + bob], shoulder: [4, 124 + bob], hip: [0, 74],
    frontElbow: [22, 108 + bob], frontHand: [30, 126 + bob],
    backElbow: [-4, 104 + bob], backHand: [14, 116 + bob],
    frontKnee: [16, 38], frontFoot: [18, 0], backKnee: [-10, 38], backFoot: [-16, 0],
  };
}

function crouchPose(): Pose {
  return {
    head: [16, 98], shoulder: [12, 82], hip: [0, 40],
    frontElbow: [30, 70], frontHand: [36, 86], backElbow: [6, 64], backHand: [22, 76],
    frontKnee: [28, 32], frontFoot: [22, 0], backKnee: [-6, 22], backFoot: [-22, 0],
  };
}

function jumpPose(): Pose {
  return {
    head: [6, 141], shoulder: [4, 124], hip: [0, 74],
    frontElbow: [22, 110], frontHand: [30, 128], backElbow: [-6, 106], backHand: [12, 118],
    frontKnee: [22, 56], frontFoot: [14, 30], backKnee: [-4, 50], backFoot: [-16, 30],
  };
}

function holdingBack(p: Player): boolean {
  const dx = (p.input & IN_RIGHT ? 1 : 0) - (p.input & IN_LEFT ? 1 : 0);
  return dx === -p.facing;
}

/** 팔을 앞으로 모아 막는 자세 */
function guardArms(pose: Pose): Pose {
  const [sx, sy] = pose.shoulder;
  pose.frontElbow = [sx + 20, sy - 6];
  pose.frontHand = [sx + 22, sy + 14];
  pose.backElbow = [sx + 16, sy - 20];
  pose.backHand = [sx + 24, sy - 2];
  return pose;
}

function poseFor(p: Player, t: number): Pose {
  const pose = basePose(p, t);
  if ((p.state === 'idle' || p.state === 'walk' || p.state === 'crouch') && holdingBack(p)) guardArms(pose);
  return pose;
}

function basePose(p: Player, t: number): Pose {
  switch (p.state) {
    case 'walk': {
      const s = Math.sin(p.stateFrame * 0.28);
      const pose = standPose(Math.abs(s) * -2);
      pose.frontFoot = [18 + s * 12, 0];
      pose.backFoot = [-16 - s * 12, 0];
      pose.frontKnee = [18 + s * 8, 38];
      pose.backKnee = [-10 - s * 8, 38];
      return pose;
    }
    case 'crouch':
      return crouchPose();
    case 'jump':
      return jumpPose();
    case 'attack':
      return attackPose(p);
    case 'hitstun': {
      const pose = p.crouching ? crouchPose() : p.y > 0 ? jumpPose() : standPose(0);
      const k = Math.max(0, 1 - p.stateFrame / 14);
      pose.head = [pose.head[0] - 18 * k - 4, pose.head[1] - 4 * k];
      pose.shoulder = [pose.shoulder[0] - 14 * k - 3, pose.shoulder[1] - 2 * k];
      pose.frontElbow = [pose.shoulder[0] + 6, pose.shoulder[1] - 18];
      pose.frontHand = [pose.shoulder[0] - 4, pose.shoulder[1] - 30];
      pose.backElbow = [pose.shoulder[0] - 16, pose.shoulder[1] - 10];
      pose.backHand = [pose.shoulder[0] - 26, pose.shoulder[1] - 24];
      return pose;
    }
    case 'blockstun': {
      const pose = guardArms(p.crouching ? crouchPose() : standPose(0));
      pose.head = [pose.head[0] - 3, pose.head[1] - 2];
      return pose;
    }
    case 'ko': {
      if (p.y > 0 || p.stateFrame < 10) {
        const pose = jumpPose();
        pose.head = [-30, 120];
        pose.shoulder = [-22, 106];
        pose.frontHand = [-50, 130];
        pose.backHand = [-44, 90];
        pose.frontElbow = [-36, 118];
        pose.backElbow = [-34, 96];
        return pose;
      }
      return {
        head: [-74, 12], shoulder: [-56, 10], hip: [0, 8],
        frontElbow: [-60, 26], frontHand: [-80, 30], backElbow: [-40, 4], backHand: [-30, 4],
        frontKnee: [24, 18], frontFoot: [48, 4], backKnee: [22, 8], backFoot: [52, 2],
      };
    }
    default:
      return standPose(Math.sin(t * 0.08) * 2);
  }
}

function attackPose(p: Player): Pose {
  const a = currentAttack(p);
  const f = p.stateFrame;
  let ext: number;
  if (f < a.startup) ext = Math.pow((f + 1) / (a.startup + 1), 1.6);
  else if (f < a.startup + a.active) ext = 1;
  else ext = 1 - (f - a.startup - a.active) / a.recovery;
  ext = Math.max(0, Math.min(1, ext));

  const pose = p.atkStance === 'crouch' || a.level === 'low' ? crouchPose() : p.atkStance === 'air' || p.atkStance === 'airDown' ? jumpPose() : standPose(0);
  const target: Pt = [a.box.x1 - 4, (a.box.y0 + a.box.y1) / 2];
  const lean = ext * (a.limb === 'hand' ? 10 : -6);
  pose.head = [pose.head[0] + lean, pose.head[1]];
  pose.shoulder = [pose.shoulder[0] + lean, pose.shoulder[1]];

  if (a.limb === 'hand') {
    pose.frontHand = lerpPt(pose.frontHand, target, ext);
    pose.frontElbow = lerpPt(pose.frontElbow, joint(pose.shoulder, pose.frontHand, 4), ext);
    pose.backHand = lerpPt(pose.backHand, [pose.shoulder[0] + 4, pose.shoulder[1] - 8], ext);
  } else {
    pose.frontFoot = lerpPt(pose.frontFoot, target, ext);
    pose.frontKnee = lerpPt(pose.frontKnee, joint(pose.hip, pose.frontFoot, 10), ext);
    pose.head = [pose.head[0] - 6 * ext, pose.head[1] - 4 * ext];
    pose.shoulder = [pose.shoulder[0] - 6 * ext, pose.shoulder[1] - 4 * ext];
  }
  return pose;
}

interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string }
interface TrailPt { x: number; y: number; age: number }

interface HudState { shownHp: [number, number]; lagHp: [number, number]; lagTimer: [number, number] }

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private hud: HudState = { shownHp: [MAX_HP, MAX_HP], lagHp: [MAX_HP, MAX_HP], lagTimer: [0, 0] };
  private t = 0;
  private particles: Particle[] = [];
  private trails: TrailPt[][] = [[], []];
  private prevY = [0, 0];
  showBoxes = false;
  /** 온라인 대전에서 내 캐릭터 번호 */
  youIndex: 0 | 1 | null = null;
  /** 오른쪽 아래에 보여줄 연결 정보 */
  netInfo = '';
  /** 화면 가운데에 크게 보여줄 알림 (연결 끊김 등) */
  notice = '';

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  private resize(): void {
    const dpr = window.devicePixelRatio || 1;
    const scale = Math.min(window.innerWidth / VIEW_W, window.innerHeight / VIEW_H);
    this.canvas.style.width = `${VIEW_W * scale}px`;
    this.canvas.style.height = `${VIEW_H * scale}px`;
    this.canvas.width = Math.round(VIEW_W * scale * dpr);
    this.canvas.height = Math.round(VIEW_H * scale * dpr);
    this.ctx.setTransform(this.canvas.width / VIEW_W, 0, 0, this.canvas.height / VIEW_H, 0, 0);
  }

  /** 게임 한 프레임마다 호출: 먼지 같은 화면 전용 입자를 만든다. */
  onStep(g: Game): void {
    g.players.forEach((p, i) => {
      const x = p.x / FX;
      if (this.prevY[i] > 0 && p.y === 0) this.dust(x, p.state === 'ko' ? 14 : 7, p.state === 'ko' ? 2.4 : 1.4);
      this.prevY[i] = p.y;
      const sliding = (p.state === 'hitstun' || p.state === 'blockstun' || p.state === 'ko') && p.y === 0;
      if (sliding && Math.abs(p.vx) > 250 && g.frame % 2 === 0) this.dust(x - Math.sign(p.vx) * 18, 2, 0.8);
    });
    for (const q of this.particles) {
      q.x += q.vx;
      q.y += q.vy;
      q.vy += 0.06;
      q.vx *= 0.92;
      q.life++;
    }
    this.particles = this.particles.filter((q) => q.life < q.max);
    for (const tr of this.trails) {
      for (const pt of tr) pt.age++;
      while (tr.length && tr[0].age > 6) tr.shift();
    }
  }

  private dust(x: number, n: number, power: number): void {
    for (let k = 0; k < n; k++) {
      const dir = k % 2 === 0 ? 1 : -1;
      this.particles.push({
        x: x + dir * Math.random() * 14, y: GROUND - 2,
        vx: dir * (0.6 + Math.random() * 1.6) * power, vy: -(0.3 + Math.random() * 0.9) * power,
        life: 0, max: 18 + Math.random() * 14, size: 2 + Math.random() * 3 * power, color: '255,255,255',
      });
    }
  }

  draw(g: Game): void {
    this.t++;
    const c = this.ctx;
    this.updateHud(g);
    c.fillStyle = '#000';
    c.fillRect(0, 0, VIEW_W, VIEW_H);
    this.drawStage();

    // 앞으로 공격 중인 캐릭터를 위에 그린다.
    const order = g.players[1].state === 'attack' ? [0, 1] : [1, 0];
    for (const i of order) this.drawShadow(g.players[i]);
    this.drawParticles();
    for (const i of order) this.drawTrail(i);
    for (const i of order) this.drawPlayer(g.players[i], i);
    for (const e of g.effects) this.drawEffect(e, g.frame);
    if (this.showBoxes) this.drawBoxes(g);
    this.drawHud(g);
    this.drawBanner(g);
    this.drawFade(g);
    this.drawNet(g);
  }

  private drawNet(g: Game): void {
    const c = this.ctx;
    if (this.youIndex !== null) {
      const p = g.players[this.youIndex];
      const x = p.x / FX;
      const y = GROUND - p.y / FX - (p.crouching ? 125 : 178);
      c.save();
      c.fillStyle = PLAYER_COLORS[this.youIndex];
      c.font = 'bold 13px system-ui, sans-serif';
      c.textAlign = 'center';
      c.fillText('나', x, y);
      c.beginPath();
      c.moveTo(x - 5, y + 4);
      c.lineTo(x + 5, y + 4);
      c.lineTo(x, y + 10);
      c.fill();
      c.restore();
    }
    if (this.netInfo) {
      c.fillStyle = 'rgba(255,255,255,0.45)';
      c.font = '12px ui-monospace, monospace';
      c.textAlign = 'right';
      c.fillText(this.netInfo, VIEW_W - 12, VIEW_H - 10);
      c.textAlign = 'left';
    }
    if (this.notice) {
      c.fillStyle = 'rgba(0,0,0,0.7)';
      c.fillRect(0, VIEW_H / 2 - 50, VIEW_W, 100);
      c.fillStyle = '#fff';
      c.font = 'bold 26px system-ui, sans-serif';
      c.textAlign = 'center';
      c.fillText(this.notice, VIEW_W / 2, VIEW_H / 2 + 9);
      c.textAlign = 'left';
    }
  }

  private drawFade(g: Game): void {
    let a = 0;
    if (g.phase === 'roundEnd') a = (g.phaseFrame - (ROUND_END_FRAMES - 24)) / 24;
    else if (g.phase === 'intro' && g.round > 1) a = 1 - g.phaseFrame / 24;
    a = Math.max(0, Math.min(1, a));
    if (a <= 0) return;
    this.ctx.fillStyle = `rgba(0,0,0,${a})`;
    this.ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  }

  private drawParticles(): void {
    const c = this.ctx;
    for (const q of this.particles) {
      c.fillStyle = `rgba(${q.color},${0.35 * (1 - q.life / q.max)})`;
      c.beginPath();
      c.arc(q.x, q.y, q.size, 0, Math.PI * 2);
      c.fill();
    }
  }

  /** 휘두른 팔다리 끝이 지나간 자리 */
  private drawTrail(i: number): void {
    const tr = this.trails[i];
    if (tr.length < 2) return;
    const c = this.ctx;
    c.save();
    c.lineCap = 'round';
    c.strokeStyle = PLAYER_COLORS[i];
    c.shadowColor = PLAYER_COLORS[i];
    c.shadowBlur = 16;
    for (let k = 1; k < tr.length; k++) {
      const a = tr[k - 1];
      const b = tr[k];
      const life = 1 - b.age / 7;
      c.globalAlpha = 0.45 * life;
      c.lineWidth = 3 + 9 * life;
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y);
      c.stroke();
    }
    c.restore();
  }

  private drawStage(): void {
    const c = this.ctx;
    const sx = (x: number) => (x / STAGE_W) * VIEW_W;
    const grad = c.createLinearGradient(0, GROUND, 0, VIEW_H);
    grad.addColorStop(0, 'rgba(255,255,255,0.06)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = grad;
    c.fillRect(0, GROUND, VIEW_W, VIEW_H - GROUND);
    c.strokeStyle = 'rgba(255,255,255,0.35)';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(sx(WALL_L), GROUND);
    c.lineTo(sx(WALL_R), GROUND);
    c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.08)';
    for (const x of [WALL_L, WALL_R]) {
      c.beginPath();
      c.moveTo(sx(x), GROUND);
      c.lineTo(sx(x), 90);
      c.stroke();
    }
  }

  private drawShadow(p: Player): void {
    const c = this.ctx;
    const w = Math.max(14, 34 - p.y / FX / 8);
    c.fillStyle = 'rgba(255,255,255,0.07)';
    c.beginPath();
    c.ellipse(p.x / FX, GROUND + 3, w, 5, 0, 0, Math.PI * 2);
    c.fill();
  }

  private drawPlayer(p: Player, i: number): void {
    const c = this.ctx;
    const pose = poseFor(p, this.t);
    const bx = p.x / FX;
    const by = GROUND - p.y / FX;
    const P = (pt: Pt): Pt => [bx + p.facing * pt[0], by - pt[1]];
    const flash = (p.state === 'hitstun' || p.state === 'ko') && p.stateFrame < 3;
    const color = flash ? '#ffffff' : PLAYER_COLORS[i];

    c.save();
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.strokeStyle = color;
    c.fillStyle = color;
    c.shadowColor = PLAYER_COLORS[i];
    c.shadowBlur = flash ? 24 : 14;

    const limb = (pts: Pt[], w: number, alpha = 1) => {
      c.globalAlpha = alpha;
      c.lineWidth = w;
      c.beginPath();
      const [x0, y0] = P(pts[0]);
      c.moveTo(x0, y0);
      for (const pt of pts.slice(1)) {
        const [x, y] = P(pt);
        c.lineTo(x, y);
      }
      c.stroke();
      c.globalAlpha = 1;
    };

    // 뒤쪽 팔다리는 살짝 어둡게
    limb([pose.hip, pose.backKnee, pose.backFoot], 9, 0.55);
    limb([pose.shoulder, pose.backElbow, pose.backHand], 8, 0.55);
    limb([pose.hip, pose.shoulder], 15);
    limb([pose.hip, pose.frontKnee, pose.frontFoot], 10);
    limb([pose.shoulder, pose.frontElbow, pose.frontHand], 9);
    const [hx, hy] = P(pose.head);
    c.beginPath();
    c.arc(hx, hy, 13, 0, Math.PI * 2);
    c.fill();

    // 공격이 닿는 순간 주먹/발 끝을 밝게
    if (p.state === 'attack') {
      const a = currentAttack(p);
      if (p.stateFrame >= a.startup - 2 && p.stateFrame < a.startup + a.active) {
        const tip = P(a.limb === 'hand' ? pose.frontHand : pose.frontFoot);
        const tr = this.trails[i];
        const last = tr[tr.length - 1];
        if (!last || last.x !== tip[0] || last.y !== tip[1]) tr.push({ x: tip[0], y: tip[1], age: 0 });
      }
      if (p.stateFrame >= a.startup && p.stateFrame < a.startup + a.active) {
        const tip = P(a.limb === 'hand' ? pose.frontHand : pose.frontFoot);
        c.fillStyle = '#fff';
        c.shadowColor = '#fff';
        c.shadowBlur = 18;
        c.beginPath();
        c.arc(tip[0], tip[1], 6, 0, Math.PI * 2);
        c.fill();
      }
    }

    // 가드 중이면 방패 모양 호
    if (p.state === 'blockstun') {
      const [sx, sy] = P([pose.shoulder[0] + 26, p.crouching ? 60 : 100]);
      c.strokeStyle = 'rgba(140,220,255,0.8)';
      c.shadowColor = '#8cdcff';
      c.lineWidth = 4;
      c.beginPath();
      const a0 = p.facing === 1 ? -0.9 : Math.PI - 0.9;
      c.arc(sx - p.facing * 14, sy, 46, a0, a0 + 1.8);
      c.stroke();
    }
    c.restore();
  }

  private drawEffect(e: Effect, frame: number): void {
    const c = this.ctx;
    const age = frame - e.frame;
    const life = e.kind === 'ko' ? EFFECT_LIFE : e.kind === 'hit' ? 18 : 12;
    if (age >= life) return;
    const k = age / life;
    const x = e.x / FX;
    const y = GROUND - e.y / FX;
    const s = 1 + e.strength * 0.25;
    const color = e.kind === 'block' ? '#8cdcff' : '#ffe27a';

    c.save();
    c.globalCompositeOperation = 'lighter';
    c.shadowColor = color;
    c.shadowBlur = 20;

    if (age < 3 && e.kind !== 'block') {
      c.fillStyle = '#fff';
      c.beginPath();
      c.arc(x, y, (14 + age * 6) * s, 0, Math.PI * 2);
      c.fill();
    }
    c.strokeStyle = color;
    c.globalAlpha = 1 - k;
    c.lineWidth = 4 * (1 - k) + 1;
    c.beginPath();
    c.arc(x, y, (10 + k * (e.kind === 'ko' ? 120 : 46)) * s, 0, Math.PI * 2);
    c.stroke();

    // 튀는 불꽃: 맞은 방향으로 더 길게
    const rays = e.kind === 'block' ? 5 : 9;
    c.lineCap = 'round';
    for (let r = 0; r < rays; r++) {
      const ang = (r / rays) * Math.PI * 2 + e.frame * 0.7;
      const bias = Math.cos(ang) * e.dir > 0 ? 1.6 : 0.8;
      const r0 = (8 + k * 40 * bias) * s;
      const r1 = r0 + (18 * (1 - k) * bias + 2) * s;
      c.lineWidth = 3 * (1 - k) + 1;
      c.beginPath();
      c.moveTo(x + Math.cos(ang) * r0, y + Math.sin(ang) * r0);
      c.lineTo(x + Math.cos(ang) * r1, y + Math.sin(ang) * r1);
      c.stroke();
    }
    c.restore();

    if (e.kind === 'ko' && age < 6) {
      c.fillStyle = `rgba(255,255,255,${0.35 * (1 - age / 6)})`;
      c.fillRect(0, 0, VIEW_W, VIEW_H);
    }
  }

  private drawBoxes(g: Game): void {
    const c = this.ctx;
    const rect = (r: { x0: number; x1: number; y0: number; y1: number }, color: string) => {
      c.strokeStyle = color;
      c.lineWidth = 1.5;
      c.strokeRect(r.x0 / FX, GROUND - r.y1 / FX, (r.x1 - r.x0) / FX, (r.y1 - r.y0) / FX);
    };
    for (const p of g.players) {
      rect(hurtbox(p), 'rgba(80,255,120,0.9)');
      const hb = hitbox(p);
      if (hb) rect(hb, 'rgba(255,60,60,0.95)');
    }
    c.fillStyle = 'rgba(255,255,255,0.7)';
    c.font = '12px ui-monospace, monospace';
    g.players.forEach((p, i) => {
      const info = p.state === 'attack'
        ? `${currentAttack(p).name} ${p.stateFrame}/${attackTotal(currentAttack(p))}`
        : `${p.state} ${p.stateFrame}`;
      c.fillText(info, i === 0 ? 20 : VIEW_W - 200, VIEW_H - 16);
    });
  }

  private updateHud(g: Game): void {
    const h = this.hud;
    for (const i of [0, 1] as const) {
      const hp = g.players[i].hp;
      if (hp > h.shownHp[i]) {
        h.shownHp[i] = hp;
        h.lagHp[i] = hp;
      }
      if (hp < h.shownHp[i]) {
        h.shownHp[i] = hp;
        h.lagTimer[i] = 40;
      }
      if (h.lagTimer[i] > 0) h.lagTimer[i]--;
      else if (h.lagHp[i] > h.shownHp[i]) h.lagHp[i] = Math.max(h.shownHp[i], h.lagHp[i] - 8);
    }
  }

  private drawHud(g: Game): void {
    const c = this.ctx;
    const barW = 370;
    const barH = 22;
    const top = 34;
    for (const i of [0, 1] as const) {
      const left = i === 0;
      const x = left ? 30 : VIEW_W - 30 - barW;
      const frac = this.hud.shownHp[i] / MAX_HP;
      const lag = this.hud.lagHp[i] / MAX_HP;
      c.fillStyle = 'rgba(255,255,255,0.08)';
      c.fillRect(x, top, barW, barH);
      // 체력은 가운데(타이머 쪽)에서부터 줄어든다
      const fill = (f: number, color: string) => {
        c.fillStyle = color;
        const w = barW * f;
        c.fillRect(left ? x + barW - w : x, top, w, barH);
      };
      fill(lag, '#ffffff');
      fill(frac, frac < 0.25 ? '#ff5050' : PLAYER_COLORS[i]);
      c.strokeStyle = 'rgba(255,255,255,0.5)';
      c.lineWidth = 1.5;
      c.strokeRect(x, top, barW, barH);

      c.fillStyle = PLAYER_COLORS[i];
      c.font = 'bold 16px system-ui, sans-serif';
      c.textAlign = left ? 'left' : 'right';
      c.fillText(PLAYER_NAMES[i], left ? x : x + barW, top - 8);

      // 라운드 승리 표시
      for (let r = 0; r < ROUNDS_TO_WIN; r++) {
        const cx = left ? x + barW - 10 - r * 22 : x + 10 + r * 22;
        c.beginPath();
        c.arc(cx, top + barH + 14, 6, 0, Math.PI * 2);
        if (g.wins[i] > r) {
          c.fillStyle = '#ffe27a';
          c.fill();
        } else {
          c.strokeStyle = 'rgba(255,255,255,0.35)';
          c.stroke();
        }
      }

      const combo = g.players[1 - i].combo;
      if (combo >= 2) {
        c.fillStyle = '#ffe27a';
        c.font = 'bold 30px system-ui, sans-serif';
        c.fillText(`${combo} HIT`, left ? 30 : VIEW_W - 30, 130);
      }
    }
    c.textAlign = 'center';
    c.fillStyle = '#fff';
    c.font = 'bold 34px system-ui, sans-serif';
    c.fillText(String(Math.ceil(g.timer / 60)), VIEW_W / 2, top + 22);
    c.textAlign = 'left';
  }

  private drawBanner(g: Game): void {
    let text = '';
    let sub = '';
    let color = '#fff';
    if (g.phase === 'intro') {
      text = g.phaseFrame < 60 ? `ROUND ${g.round}` : 'FIGHT!';
    } else if (g.phase === 'roundEnd') {
      text = g.roundEndReason === 'ko' ? 'K.O.' : 'TIME';
      if (g.phaseFrame > 50) {
        text = g.roundWinner === -1 ? 'DRAW' : `${PLAYER_NAMES[g.roundWinner]} WIN`;
        if (g.roundWinner !== -1) color = PLAYER_COLORS[g.roundWinner];
      }
    } else if (g.phase === 'matchEnd') {
      const w = matchWinner(g);
      text = w === -1 ? 'DRAW' : `${PLAYER_NAMES[w]} 승리!`;
      if (w !== -1) color = PLAYER_COLORS[w];
      sub = '공격 키를 누르면 다시 시작';
    }
    if (!text) return;
    const c = this.ctx;
    c.save();
    c.textAlign = 'center';
    c.fillStyle = color;
    c.shadowColor = color;
    c.shadowBlur = 24;
    c.font = 'bold 72px system-ui, sans-serif';
    c.fillText(text, VIEW_W / 2, 260);
    if (sub) {
      c.shadowBlur = 0;
      c.fillStyle = 'rgba(255,255,255,0.7)';
      c.font = '20px system-ui, sans-serif';
      c.fillText(sub, VIEW_W / 2, 310);
    }
    c.restore();
  }
}
