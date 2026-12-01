import { IN_DOWN, IN_K1, IN_K2, IN_LEFT, IN_P1, IN_P2, IN_RIGHT, IN_UP } from './sim/constants';

/** 온라인에서 쓸 기본 키: 방향키 이동, E/R 손, D/F 발 */
export const MAIN_KEYS: Record<string, number> = {
  ArrowUp: IN_UP, ArrowDown: IN_DOWN, ArrowLeft: IN_LEFT, ArrowRight: IN_RIGHT,
  KeyE: IN_P1, KeyR: IN_P2, KeyD: IN_K1, KeyF: IN_K2,
};

/** 한 키보드 2인 테스트용 두 번째 플레이어 키: IJKL 이동, O/P 손, ;/' 발 */
export const LOCAL_P2_KEYS: Record<string, number> = {
  KeyI: IN_UP, KeyK: IN_DOWN, KeyJ: IN_LEFT, KeyL: IN_RIGHT,
  KeyO: IN_P1, KeyP: IN_P2, Semicolon: IN_K1, Quote: IN_K2,
};

export class Keyboard {
  private down = new Set<string>();
  private pressed: string[] = [];
  /** 아주 짧게 눌렀다 뗀 키도 최소 한 프레임은 눌린 것으로 친다. */
  private latched = new Set<string>();

  constructor() {
    window.addEventListener('keydown', (e) => {
      if (e.code in MAIN_KEYS || e.code in LOCAL_P2_KEYS || e.code === 'Space') e.preventDefault();
      if (!e.repeat) this.pressed.push(e.code);
      this.down.add(e.code);
      this.latched.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
  }

  bits(map: Record<string, number>): number {
    let b = 0;
    for (const code of this.down) b |= map[code] ?? 0;
    for (const code of this.latched) b |= map[code] ?? 0;
    // 좌우나 상하를 동시에 누르면 둘 다 무시한다.
    if ((b & IN_LEFT) && (b & IN_RIGHT)) b &= ~(IN_LEFT | IN_RIGHT);
    if ((b & IN_UP) && (b & IN_DOWN)) b &= ~(IN_UP | IN_DOWN);
    return b;
  }

  /** 게임 한 프레임을 진행한 뒤 호출 */
  endStep(): void {
    this.latched.clear();
  }

  /** 지난 호출 이후 새로 눌린 키 목록 */
  takePressed(): string[] {
    const p = this.pressed;
    this.pressed = [];
    return p;
  }
}
