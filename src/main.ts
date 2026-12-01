import { Keyboard, LOCAL_P2_KEYS, MAIN_KEYS } from './input';
import { Renderer } from './render';
import { IN_DOWN, IN_LEFT, IN_RIGHT } from './sim/constants';
import { createGame, step, type Game } from './sim/sim';

type Mode = 'menu' | 'practice' | 'local';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const menu = document.getElementById('menu')!;
const hint = document.getElementById('hint')!;
const renderer = new Renderer(canvas);
const keys = new Keyboard();

let mode: Mode = 'menu';
let game: Game = createGame();
/** 연습 모드에서 허수아비의 가드: 0 안 함, 1 서서, 2 앉아서 */
let dummyGuard = 0;
const GUARD_LABEL = ['가드 안 함', '서서 가드', '앉아 가드'];

function start(m: Exclude<Mode, 'menu'>): void {
  mode = m;
  game = createGame();
  menu.hidden = true;
  updateHint();
}

function updateHint(): void {
  if (mode === 'menu') {
    hint.textContent = '';
    return;
  }
  const extra = mode === 'practice' ? ` · G: 허수아비 ${GUARD_LABEL[dummyGuard]}` : '';
  hint.textContent = `Esc: 메뉴 · H: 판정 박스${extra}`;
}

function dummyInput(): number {
  if (dummyGuard === 0) return 0;
  const [me, dummy] = game.players;
  const back = dummy.x >= me.x ? IN_RIGHT : IN_LEFT;
  return back | (dummyGuard === 2 ? IN_DOWN : 0);
}

function handleKeys(): void {
  for (const code of keys.takePressed()) {
    if (mode === 'menu') {
      if (code === 'Digit1' || code === 'Numpad1') start('practice');
      if (code === 'Digit2' || code === 'Numpad2') start('local');
      continue;
    }
    if (code === 'Escape') {
      mode = 'menu';
      menu.hidden = false;
      updateHint();
    }
    if (code === 'KeyH') renderer.showBoxes = !renderer.showBoxes;
    if (code === 'KeyG' && mode === 'practice') {
      dummyGuard = (dummyGuard + 1) % 3;
      updateHint();
    }
  }
}

document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) =>
  b.addEventListener('click', () => start(b.dataset.mode as 'practice' | 'local')),
);

// 화면 주사율과 상관없이 게임은 항상 초당 60프레임으로 진행한다.
const STEP_MS = 1000 / 60;
let last = performance.now();
let acc = 0;

function frame(now: number): void {
  acc += Math.min(now - last, 250);
  last = now;
  handleKeys();
  while (acc >= STEP_MS) {
    acc -= STEP_MS;
    if (mode !== 'menu') {
      const p1 = keys.bits(MAIN_KEYS);
      const p2 = mode === 'local' ? keys.bits(LOCAL_P2_KEYS) : dummyInput();
      step(game, [p1, p2]);
      keys.endStep();
    }
  }
  renderer.draw(game);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
