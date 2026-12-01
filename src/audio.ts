import { attackTotal } from './sim/attacks';
import { currentAttack, type Game } from './sim/sim';

/*
 * 효과음은 파일 없이 Web Audio로 직접 합성한다.
 * 게임 로직이 아니라 화면용이라 Math.random을 써도 된다.
 */

const STORAGE_KEY = 'game1.muted';

interface PrevPlayer { y: number; state: string; stateFrame: number }

export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private prev: PrevPlayer[] = [];
  private lastFrame = -1;
  /** 이미 소리를 낸 이펙트. 온라인에서 되감기로 다시 계산해도 두 번 울리지 않게 한다 */
  private played = new Map<string, number>();
  muted = false;

  constructor() {
    try {
      this.muted = localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      /* 저장소를 못 쓰는 환경이면 기본값 */
    }
  }

  /** 브라우저는 사용자가 키를 누르거나 클릭한 뒤에야 소리를 허락한다. */
  unlock(): void {
    if (!this.ctx) {
      const ctx = new AudioContext();
      const comp = ctx.createDynamicsCompressor();
      comp.connect(ctx.destination);
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.55;
      master.connect(comp);
      const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      this.ctx = ctx;
      this.master = master;
      this.noise = buf;
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.55;
    try {
      localStorage.setItem(STORAGE_KEY, this.muted ? '1' : '0');
    } catch {
      /* 무시 */
    }
    return this.muted;
  }

  /** 게임 한 프레임을 진행할 때마다 호출해서 새로 일어난 일에 소리를 낸다. */
  onStep(g: Game): void {
    if (g.frame === this.lastFrame) return;
    this.lastFrame = g.frame;

    for (const e of g.effects) {
      if (g.frame - e.frame > 6) continue;
      const key = `${e.frame}:${e.kind}:${e.x}:${e.y}`;
      if (this.played.has(key)) continue;
      this.played.set(key, e.frame);
      if (e.kind === 'hit') this.hit(e.strength);
      else if (e.kind === 'block') this.block(e.strength);
      else this.ko();
    }

    for (const [k, f] of this.played) if (g.frame - f > 60 || f > g.frame + 60) this.played.delete(k);

    g.players.forEach((p, i) => {
      const prev = this.prev[i];
      if (p.state === 'attack') {
        const a = currentAttack(p);
        const advanced = !prev || prev.stateFrame !== p.stateFrame || prev.state !== 'attack';
        if (advanced && p.stateFrame === Math.max(0, a.startup - 1)) {
          this.whoosh(a.limb, p.atkButton % 2, attackTotal(a));
        }
      }
      if (prev) {
        if (p.state === 'jump' && prev.state !== 'jump' && p.y > 0 && prev.y === 0) this.jump();
        if (prev.y > 0 && p.y === 0) this.land(p.state === 'ko' ? 2 : 1);
      }
      this.prev[i] = { y: p.y, state: p.state, stateFrame: p.stateFrame };
    });

    if (g.phase === 'intro' && g.phaseFrame === 1) this.roundCall();
    if (g.phase === 'intro' && g.phaseFrame === 60) this.fightCall();
    if (g.phase === 'roundEnd' && g.phaseFrame === 1 && g.roundEndReason === 'time') this.bell();
    if (g.phase === 'roundEnd' && g.phaseFrame === 51) this.winCall();
  }

  menuTick(): void {
    this.unlock();
    this.tone('square', 660, 880, 0.05, 0.12);
  }

  // ---- 합성 도구 ----

  private env(gain: GainNode, t: number, peak: number, attack: number, decay: number): void {
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  private tone(type: OscillatorType, f0: number, f1: number, dur: number, vol: number, delay = 0): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    this.env(g, t, vol, 0.004, dur);
    osc.connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  private burst(
    filter: BiquadFilterType, f0: number, f1: number, q: number, dur: number, vol: number, attack = 0.003, delay = 0,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noise) return;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const bq = ctx.createBiquadFilter();
    bq.type = filter;
    bq.Q.value = q;
    bq.frequency.setValueAtTime(f0, t);
    bq.frequency.exponentialRampToValueAtTime(f1, t + attack + dur);
    const g = ctx.createGain();
    this.env(g, t, vol, attack, dur);
    src.connect(bq).connect(g).connect(this.master);
    src.start(t, Math.random() * 0.5);
    src.stop(t + attack + dur + 0.05);
  }

  // ---- 효과음 ----

  private whoosh(limb: 'hand' | 'foot', heavy: number, total: number): void {
    const v = 0.9 + Math.random() * 0.2;
    if (limb === 'hand') this.burst('bandpass', 700 * v, 2600 * v, 1.2, 0.06 + heavy * 0.05, 0.25 + heavy * 0.1, 0.02);
    else this.burst('bandpass', 350 * v, 1400 * v, 1.0, 0.1 + Math.min(total, 40) * 0.002, 0.3 + heavy * 0.12, 0.03);
  }

  private hit(strength: number): void {
    const s = Math.min(strength, 3);
    const v = 0.92 + Math.random() * 0.16;
    this.tone('sine', (170 - s * 18) * v, 45, 0.12 + s * 0.04, 0.9);
    this.burst('lowpass', 3500, 400, 0.7, 0.06 + s * 0.03, 0.7 + s * 0.08);
    this.tone('square', 1400 * v, 700, 0.018, 0.18);
  }

  private block(strength: number): void {
    const v = 0.95 + Math.random() * 0.1;
    this.tone('triangle', 1100 * v, 650, 0.06 + strength * 0.01, 0.35);
    this.burst('highpass', 3000, 5000, 0.8, 0.04, 0.35);
  }

  private ko(): void {
    this.tone('sine', 140, 28, 0.8, 1);
    this.burst('lowpass', 2500, 120, 0.7, 0.7, 0.9);
    this.tone('square', 1500, 600, 0.03, 0.2);
    this.tone('triangle', 520, 515, 1.2, 0.18, 0.25);
    this.tone('triangle', 780, 772, 1.2, 0.12, 0.25);
  }

  private jump(): void {
    this.burst('bandpass', 600, 1300, 1.5, 0.08, 0.12, 0.01);
  }

  private land(weight: number): void {
    this.burst('lowpass', 600 * weight, 150, 0.8, 0.07 * weight, 0.25 * weight);
  }

  private roundCall(): void {
    this.tone('square', 440, 440, 0.12, 0.12);
    this.tone('square', 440, 440, 0.12, 0.12, 0.18);
  }

  private fightCall(): void {
    for (const f of [523, 659, 784]) this.tone('sawtooth', f, f, 0.35, 0.09);
    this.burst('highpass', 2000, 6000, 0.5, 0.25, 0.15, 0.01);
  }

  private bell(): void {
    this.tone('sine', 880, 870, 1.0, 0.35);
    this.tone('sine', 1320, 1300, 0.8, 0.15);
  }

  private winCall(): void {
    [523, 659, 784, 1047].forEach((f, i) => this.tone('square', f, f, 0.12, 0.08, i * 0.09));
  }
}
