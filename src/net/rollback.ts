import { createGame, hashGame, step, type Game } from '../sim/sim';

/*
 * 롤백 넷코드.
 *
 * 두 기기가 같은 게임 로직을 각자 돌리고, 서로 입력만 주고받는다.
 * 상대 입력이 아직 안 왔으면 "마지막 입력을 그대로 누르고 있다"고 예측해서 진행하고,
 * 나중에 실제 입력이 예측과 다르면 그 프레임으로 되감아 다시 계산한다.
 * 그래서 내 조작은 지연 없이 바로 반응하고, 네트워크 지연은 가끔 상대가 살짝 순간이동하는 정도로만 보인다.
 */

export type NetMsg =
  /** inputs[i]는 from+i 프레임의 입력. ack는 상대 입력을 어디까지 받았는지, frame은 보낸 쪽 현재 프레임 */
  | { t: 'input'; from: number; inputs: number[]; ack: number; frame: number }
  | { t: 'hash'; frame: number; hash: number }
  | { t: 'ping'; ts: number }
  | { t: 'pong'; ts: number }
  | { t: 'bye' };

export interface RollbackOptions {
  /** 내 입력을 몇 프레임 늦게 적용할지. 작은 지연을 주면 되감기가 줄어든다 */
  inputDelay: number;
  /** 상대보다 이만큼 앞서면 기다린다 */
  maxRollback: number;
}

const DEFAULTS: RollbackOptions = { inputDelay: 2, maxRollback: 8 };
const HASH_EVERY = 120;
const MAX_SEND = 40;

export class RollbackSession {
  game: Game = createGame();
  /** 지금까지 진행한 프레임 수 (다음에 계산할 프레임 번호) */
  frame = 0;
  readonly opts: RollbackOptions;

  private local: number[] = [];
  private remote: number[] = [];
  private predicted: number[] = [];
  private snapshots = new Map<number, Game>();
  /** 상대 입력을 빠짐없이 받은 마지막 프레임 */
  private remoteConfirmed = -1;
  /** 상대가 내 입력을 어디까지 받았는지 */
  private remoteAck = -1;
  private remoteFrame = 0;
  private rollbackFrom = Infinity;
  private myHashes = new Map<number, number>();
  private theirHashes = new Map<number, number>();
  private nextHashCheck = HASH_EVERY;

  /** 이번 프레임에 되감아 다시 계산한 프레임 수 (화면 표시와 테스트용) */
  lastRollback = 0;
  desynced = false;
  rttMs = 0;
  stalled = false;

  constructor(
    readonly localIndex: 0 | 1,
    private send: (m: NetMsg) => void,
    opts: Partial<RollbackOptions> = {},
  ) {
    this.opts = { ...DEFAULTS, ...opts };
    for (let f = 0; f < this.opts.inputDelay; f++) this.local[f] = 0;
  }

  /** 한 프레임 진행을 시도한다. 상대를 너무 앞서 있으면 false를 돌려주고 기다린다. */
  tick(localInput: number): boolean {
    this.applyRollback();
    this.stalled = this.frame - this.remoteConfirmed > this.opts.maxRollback;
    if (this.stalled) {
      this.sendInputs();
      return false;
    }
    const target = this.frame + this.opts.inputDelay;
    if (this.local[target] === undefined) this.local[target] = localInput;
    this.advance();
    this.sendInputs();
    this.checkHashes();
    this.prune();
    return true;
  }

  /** 상대보다 몇 프레임 앞서 있는지. 양수면 내가 너무 빠른 것 */
  get frameAdvantage(): number {
    return this.frame - this.remoteFrame;
  }

  receive(m: NetMsg): void {
    switch (m.t) {
      case 'input': {
        this.remoteFrame = Math.max(this.remoteFrame, m.frame);
        this.remoteAck = Math.max(this.remoteAck, m.ack);
        m.inputs.forEach((input, i) => {
          const f = m.from + i;
          if (this.remote[f] !== undefined) return;
          this.remote[f] = input;
          if (f < this.frame && this.predicted[f] !== input) this.rollbackFrom = Math.min(this.rollbackFrom, f);
        });
        while (this.remote[this.remoteConfirmed + 1] !== undefined) this.remoteConfirmed++;
        break;
      }
      case 'hash':
        this.theirHashes.set(m.frame, m.hash);
        this.compareHash(m.frame);
        break;
      case 'ping':
        this.send({ t: 'pong', ts: m.ts });
        break;
      case 'pong':
        this.rttMs = this.rttMs === 0 ? performance.now() - m.ts : this.rttMs * 0.8 + (performance.now() - m.ts) * 0.2;
        break;
    }
  }

  ping(): void {
    this.send({ t: 'ping', ts: performance.now() });
  }

  private predict(f: number): number {
    if (this.remote[f] !== undefined) return this.remote[f];
    const last = Math.min(this.remoteConfirmed, f - 1);
    return last >= 0 ? this.remote[last] : 0;
  }

  private stepOnce(): void {
    const f = this.frame;
    this.snapshots.set(f, structuredClone(this.game));
    const r = this.predict(f);
    this.predicted[f] = r;
    const l = this.local[f];
    step(this.game, this.localIndex === 0 ? [l, r] : [r, l]);
    this.frame++;
  }

  private advance(): void {
    this.stepOnce();
  }

  private applyRollback(): void {
    this.lastRollback = 0;
    if (this.rollbackFrom === Infinity) return;
    const from = this.rollbackFrom;
    this.rollbackFrom = Infinity;
    const snap = this.snapshots.get(from);
    if (!snap) {
      // 되감을 기록이 없으면 결과가 어긋난다. 정상이라면 일어나지 않는다.
      this.desynced = true;
      return;
    }
    const end = this.frame;
    this.game = structuredClone(snap);
    this.frame = from;
    while (this.frame < end) this.stepOnce();
    this.lastRollback = end - from;
  }

  private sendInputs(): void {
    const from = this.remoteAck + 1;
    const to = Math.min(this.local.length, from + MAX_SEND);
    const inputs: number[] = [];
    for (let f = from; f < to; f++) inputs.push(this.local[f]);
    this.send({ t: 'input', from, inputs, ack: this.remoteConfirmed, frame: this.frame });
  }

  /** 양쪽 입력이 모두 확정된 프레임의 상태 해시를 주고받아 어긋남을 찾는다. */
  private checkHashes(): void {
    while (this.nextHashCheck < this.frame && this.nextHashCheck <= this.remoteConfirmed + 1) {
      const f = this.nextHashCheck;
      const snap = this.snapshots.get(f);
      if (snap) {
        const h = hashGame(snap);
        this.myHashes.set(f, h);
        this.send({ t: 'hash', frame: f, hash: h });
        this.compareHash(f);
      }
      this.nextHashCheck += HASH_EVERY;
    }
  }

  private compareHash(f: number): void {
    const a = this.myHashes.get(f);
    const b = this.theirHashes.get(f);
    if (a === undefined || b === undefined) return;
    if (a !== b) this.desynced = true;
    this.myHashes.delete(f);
    this.theirHashes.delete(f);
  }

  private prune(): void {
    // 확정된 프레임보다 오래된 기록은 더 이상 되감을 일이 없다.
    const keepFrom = Math.min(this.remoteConfirmed, this.nextHashCheck) - 1;
    for (const f of this.snapshots.keys()) if (f < keepFrom) this.snapshots.delete(f);
  }
}
