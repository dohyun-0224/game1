// 게임 로직은 온라인 롤백을 위해 정수만 사용한다.
// 위치와 속도는 1px = FX 단위의 정수다.
export const FX = 100;

export const FPS = 60;
export const STAGE_W = 960 * FX;
export const WALL_L = 40 * FX;
export const WALL_R = STAGE_W - 40 * FX;
export const START_X: readonly [number, number] = [330 * FX, 630 * FX];

export const BODY_HALF_W = 26 * FX;
export const STAND_H = 150 * FX;
export const CROUCH_H = 95 * FX;

export const WALK_FWD = 420;
export const WALK_BACK = 330;
export const JUMP_VY = 1650;
export const JUMP_VX = 430;
export const GRAVITY = 85;
export const AIR_HIT_POP = 900;

export const MAX_HP = 1000;
export const ROUND_FRAMES = 99 * FPS;
export const INTRO_FRAMES = 100;
export const ROUND_END_FRAMES = 150;
export const MATCH_END_MIN_FRAMES = 60;
export const ROUNDS_TO_WIN = 2;
export const KO_HITSTOP = 40;

/** 버튼을 누르고 이 프레임 수 안에는 입력이 살아 있다 (선입력). */
export const INPUT_BUFFER = 6;
export const EFFECT_LIFE = 32;

// 입력 비트
export const IN_UP = 1;
export const IN_DOWN = 2;
export const IN_LEFT = 4;
export const IN_RIGHT = 8;
export const IN_P1 = 16; // E: 손 1
export const IN_P2 = 32; // R: 손 2
export const IN_K1 = 64; // D: 발 1
export const IN_K2 = 128; // F: 발 2

export const BUTTON_BITS = [IN_P1, IN_P2, IN_K1, IN_K2] as const;
