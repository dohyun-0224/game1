export type Button = 0 | 1 | 2 | 3; // 0 손1(E), 1 손2(R), 2 발1(D), 3 발2(F)
/** stand: 그냥, fwd: 앞+공격, back: 뒤+공격, crouch: 아래+공격, air: 점프 중, airDown: 점프 중 아래+공격 */
export type Stance = 'stand' | 'fwd' | 'back' | 'crouch' | 'air' | 'airDown';
/** high: 서서 막아야 함, low: 앉아서 막아야 함, mid: 둘 다 가능 */
export type Level = 'high' | 'mid' | 'low';

export interface Box {
  /** 몸 중심에서 앞쪽으로의 거리(px) */
  x0: number;
  x1: number;
  /** 발에서 위쪽으로의 높이(px) */
  y0: number;
  y1: number;
}

export interface AttackDef {
  name: string;
  limb: 'hand' | 'foot';
  startup: number;
  active: number;
  recovery: number;
  damage: number;
  hitstun: number;
  blockstun: number;
  hitstop: number;
  /** 맞은 쪽이 밀려나는 속도 (FX/프레임) */
  push: number;
  level: Level;
  box: Box;
  /** 맞히면 이 값보다 높은 rank의 공격으로 끊고 이어갈 수 있다 */
  rank: number;
  /** 공격하면서 앞으로 나가는 속도 (FX/프레임, 음수면 뒤로). 판정이 끝날 때까지 유지 */
  move?: number;
  /** 서 있는 상대를 맞히면 이 속도로 띄운다 */
  launch?: number;
  /** 공중 공격: 판정이 나오는 순간 이 속도로 내리꽂는다 */
  drop?: number;
}

const BUTTON_RANK = [0, 2, 1, 3];

function def(
  stance: Stance,
  button: Button,
  d: Omit<AttackDef, 'rank' | 'limb'>,
): AttackDef {
  return { ...d, limb: button < 2 ? 'hand' : 'foot', rank: BUTTON_RANK[button] + (stance === 'air' || stance === 'airDown' ? 10 : 0) };
}

// prettier-ignore
export const ATTACKS: Record<Stance, readonly [AttackDef, AttackDef, AttackDef, AttackDef]> = {
  stand: [
    def('stand', 0, { name: '잽',       startup: 4,  active: 3, recovery: 7,  damage: 40,  hitstun: 15, blockstun: 10, hitstop: 7,  push: 450, level: 'mid',  box: { x0: 20, x1: 82,  y0: 108, y1: 132 } }),
    def('stand', 1, { name: '스트레이트', startup: 8,  active: 4, recovery: 15, damage: 85,  hitstun: 21, blockstun: 14, hitstop: 10, push: 650, level: 'mid',  box: { x0: 20, x1: 98,  y0: 102, y1: 130 } }),
    def('stand', 2, { name: '로우킥',    startup: 6,  active: 3, recovery: 11, damage: 60,  hitstun: 17, blockstun: 11, hitstop: 8,  push: 500, level: 'mid',  box: { x0: 18, x1: 100, y0: 40,  y1: 70  } }),
    def('stand', 3, { name: '돌려차기',  startup: 11, active: 4, recovery: 20, damage: 110, hitstun: 24, blockstun: 16, hitstop: 12, push: 800, level: 'mid',  box: { x0: 20, x1: 122, y0: 92,  y1: 128 } }),
  ],
  crouch: [
    def('crouch', 0, { name: '앉아 잽',    startup: 4,  active: 3, recovery: 8,  damage: 35,  hitstun: 14, blockstun: 9,  hitstop: 7,  push: 420, level: 'mid',  box: { x0: 20, x1: 80,  y0: 62, y1: 86 } }),
    def('crouch', 1, { name: '올려치기',   startup: 7,  active: 5, recovery: 18, damage: 90,  hitstun: 22, blockstun: 14, hitstop: 10, push: 600, level: 'mid',  box: { x0: 10, x1: 70,  y0: 80, y1: 165 } }),
    def('crouch', 2, { name: '앉아 발목차기', startup: 5, active: 3, recovery: 10, damage: 45,  hitstun: 15, blockstun: 10, hitstop: 7,  push: 450, level: 'low',  box: { x0: 15, x1: 96,  y0: 0,  y1: 24 } }),
    def('crouch', 3, { name: '다리 쓸기',  startup: 10, active: 4, recovery: 22, damage: 95,  hitstun: 26, blockstun: 15, hitstop: 11, push: 750, level: 'low',  box: { x0: 15, x1: 125, y0: 0,  y1: 26 } }),
  ],
  fwd: [
    def('fwd', 0, { name: '돌진 잽',   startup: 7,  active: 3, recovery: 10, damage: 55,  hitstun: 17, blockstun: 10, hitstop: 8,  push: 500, level: 'mid',  move: 700,  box: { x0: 20, x1: 86,  y0: 106, y1: 132 } }),
    def('fwd', 1, { name: '내려치기',   startup: 17, active: 4, recovery: 16, damage: 100, hitstun: 22, blockstun: 12, hitstop: 12, push: 600, level: 'high', move: 180,  box: { x0: 15, x1: 92,  y0: 90,  y1: 170 } }),
    def('fwd', 2, { name: '슬라이딩',   startup: 9,  active: 8, recovery: 18, damage: 70,  hitstun: 20, blockstun: 12, hitstop: 9,  push: 550, level: 'low',  move: 900,  box: { x0: 10, x1: 100, y0: 0,   y1: 26  } }),
    def('fwd', 3, { name: '밀어차기',   startup: 12, active: 4, recovery: 20, damage: 95,  hitstun: 22, blockstun: 16, hitstop: 11, push: 1300, level: 'mid', move: 350,  box: { x0: 20, x1: 115, y0: 60,  y1: 100 } }),
  ],
  back: [
    def('back', 0, { name: '대공 어퍼',  startup: 6,  active: 5, recovery: 20, damage: 80,  hitstun: 22, blockstun: 12, hitstop: 10, push: 300, level: 'mid',  launch: 1300, box: { x0: 0, x1: 62,  y0: 110, y1: 200 } }),
    def('back', 1, { name: '어깨 박치기', startup: 10, active: 5, recovery: 18, damage: 85,  hitstun: 20, blockstun: 18, hitstop: 11, push: 1100, level: 'mid', move: 450, box: { x0: 0, x1: 62,  y0: 80,  y1: 140 } }),
    def('back', 2, { name: '물러서며 차기', startup: 8, active: 4, recovery: 12, damage: 60,  hitstun: 16, blockstun: 11, hitstop: 8,  push: 500, level: 'mid',  move: -450, box: { x0: 20, x1: 110, y0: 50,  y1: 85  } }),
    def('back', 3, { name: '띄워차기',   startup: 13, active: 5, recovery: 24, damage: 90,  hitstun: 24, blockstun: 15, hitstop: 12, push: 350, level: 'mid',  launch: 1600, box: { x0: 10, x1: 95,  y0: 60,  y1: 150 } }),
  ],
  air: [
    def('air', 0, { name: '공중 잽',   startup: 4, active: 6, recovery: 6,  damage: 45,  hitstun: 15, blockstun: 10, hitstop: 7,  push: 400, level: 'high', box: { x0: 15, x1: 78,  y0: 80, y1: 115 } }),
    def('air', 1, { name: '내려찍기',  startup: 7, active: 5, recovery: 10, damage: 80,  hitstun: 20, blockstun: 13, hitstop: 10, push: 550, level: 'high', box: { x0: 10, x1: 85,  y0: 40, y1: 100 } }),
    def('air', 2, { name: '공중 앞차기', startup: 5, active: 7, recovery: 8,  damage: 60,  hitstun: 17, blockstun: 11, hitstop: 8,  push: 450, level: 'high', box: { x0: 10, x1: 92,  y0: 15, y1: 50 } }),
    def('air', 3, { name: '날아차기',  startup: 8, active: 6, recovery: 12, damage: 100, hitstun: 22, blockstun: 14, hitstop: 11, push: 700, level: 'high', box: { x0: 10, x1: 110, y0: 10, y1: 55 } }),
  ],
  airDown: [
    def('airDown', 0, { name: '팔꿈치 찍기',  startup: 6,  active: 8,  recovery: 8,  damage: 55, hitstun: 16, blockstun: 10, hitstop: 8,  push: 350, level: 'high', drop: 600,  box: { x0: 0,  x1: 52, y0: -10, y1: 45 } }),
    def('airDown', 1, { name: '양손 내려찍기', startup: 10, active: 6,  recovery: 10, damage: 95, hitstun: 22, blockstun: 13, hitstop: 12, push: 500, level: 'high', drop: 400,  box: { x0: 0,  x1: 72, y0: -10, y1: 70 } }),
    def('airDown', 2, { name: '급강하 차기',  startup: 7,  active: 20, recovery: 6,  damage: 70, hitstun: 18, blockstun: 11, hitstop: 9,  push: 450, level: 'high', drop: 1500, move: 650,  box: { x0: 10, x1: 72, y0: -10, y1: 28 } }),
    def('airDown', 3, { name: '대각 급강하',  startup: 9,  active: 20, recovery: 6,  damage: 85, hitstun: 20, blockstun: 12, hitstop: 10, push: 550, level: 'high', drop: 1100, move: 1100, box: { x0: 10, x1: 88, y0: -10, y1: 32 } }),
  ],
};

export function attackTotal(a: AttackDef): number {
  return a.startup + a.active + a.recovery;
}
