import { Sound } from './audio';
import { Keyboard, LOCAL_P2_KEYS, MAIN_KEYS } from './input';
import { Renderer } from './render';
import { ATTACKS, type Stance } from './sim/attacks';
import { IN_DOWN, IN_LEFT, IN_RIGHT } from './sim/constants';
import { createGame, step, type Game } from './sim/sim';

type PlayMode = 'practice' | 'local';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const menu = document.getElementById('menu')!;
const moves = document.getElementById('moves')!;
const hint = document.getElementById('hint')!;
const resumeBtn = document.getElementById('resume') as HTMLButtonElement;
const soundBtn = document.getElementById('sound') as HTMLButtonElement;
const renderer = new Renderer(canvas);
const keys = new Keyboard();
const sound = new Sound();

/** 지금 진행 중인 경기 (없으면 null) */
let playing: PlayMode | null = null;
let paused = true;
let game: Game = createGame();
/** 연습 모드에서 허수아비의 가드: 0 안 함, 1 서서, 2 앉아서 */
let dummyGuard = 0;
const GUARD_LABEL = ['가드 안 함', '서서 가드', '앉아 가드'];

function showMenu(): void {
  paused = true;
  menu.hidden = false;
  moves.hidden = true;
  resumeBtn.hidden = playing === null;
  updateHint();
}

function hideOverlays(): void {
  paused = false;
  menu.hidden = true;
  moves.hidden = true;
  updateHint();
}

function start(m: PlayMode): void {
  sound.menuTick();
  playing = m;
  game = createGame();
  hideOverlays();
}

function resume(): void {
  if (!playing) return;
  sound.menuTick();
  hideOverlays();
}

function showMoves(): void {
  sound.menuTick();
  menu.hidden = true;
  moves.hidden = false;
}

function toggleSound(): void {
  sound.unlock();
  sound.toggleMute();
  soundBtn.textContent = sound.muted ? '소리 켜기 (M)' : '소리 끄기 (M)';
  if (!sound.muted) sound.menuTick();
}

function updateHint(): void {
  if (paused || !playing) {
    hint.textContent = '';
    return;
  }
  const extra = playing === 'practice' ? ` · G: 허수아비 ${GUARD_LABEL[dummyGuard]}` : '';
  hint.textContent = `Esc: 일시정지 · H: 판정 박스 · M: 소리${extra}`;
}

function dummyInput(): number {
  if (dummyGuard === 0) return 0;
  const [me, dummy] = game.players;
  const back = dummy.x >= me.x ? IN_RIGHT : IN_LEFT;
  return back | (dummyGuard === 2 ? IN_DOWN : 0);
}

function handleKeys(): void {
  for (const code of keys.takePressed()) {
    sound.unlock();
    if (code === 'KeyM') toggleSound();
    if (paused) {
      if (!moves.hidden) {
        if (code === 'Escape' || code === 'KeyT') showMenu();
        continue;
      }
      if (code === 'Digit1' || code === 'Numpad1') start('practice');
      else if (code === 'Digit2' || code === 'Numpad2') start('local');
      else if (code === 'KeyT') showMoves();
      else if (code === 'Escape' || code === 'KeyC') resume();
      continue;
    }
    if (code === 'Escape') showMenu();
    if (code === 'KeyH') renderer.showBoxes = !renderer.showBoxes;
    if (code === 'KeyG' && playing === 'practice') {
      dummyGuard = (dummyGuard + 1) % 3;
      updateHint();
    }
  }
}

// ---- 기술표 ----

const KEY_NAMES = ['E', 'R', 'D', 'F'];
const STANCE_ROWS: { stance: Stance; label: string; dir: string }[] = [
  { stance: 'stand', label: '서서', dir: '' },
  { stance: 'fwd', label: '앞으로', dir: '→ + ' },
  { stance: 'back', label: '뒤로', dir: '← + ' },
  { stance: 'crouch', label: '앉아서', dir: '↓ + ' },
  { stance: 'air', label: '점프 중', dir: '(점프) ' },
  { stance: 'airDown', label: '점프 중 아래', dir: '(점프) ↓ + ' },
];
const LEVEL_TAG = { high: '서서 막기', mid: '', low: '앉아 막기' };

function buildMoveList(): void {
  const list = document.getElementById('move-list')!;
  list.innerHTML = '';
  for (const row of STANCE_ROWS) {
    const h = document.createElement('h3');
    h.textContent = row.label;
    list.appendChild(h);
    ATTACKS[row.stance].forEach((a, b) => {
      const div = document.createElement('div');
      div.className = 'move';
      const extras = [LEVEL_TAG[a.level], a.launch ? '띄우기' : '', a.drop ? '급강하' : '']
        .filter(Boolean)
        .map((t) => `<span class="tag">${t}</span>`)
        .join('');
      div.innerHTML = `<span class="cmd">${row.dir}<kbd>${KEY_NAMES[b]}</kbd></span><span class="name">${a.name}</span>${extras}`;
      list.appendChild(div);
    });
  }
}
buildMoveList();

document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) =>
  b.addEventListener('click', () => start(b.dataset.mode as PlayMode)),
);
resumeBtn.addEventListener('click', resume);
soundBtn.addEventListener('click', toggleSound);
soundBtn.textContent = sound.muted ? '소리 켜기 (M)' : '소리 끄기 (M)';
document.getElementById('show-moves')!.addEventListener('click', showMoves);
document.getElementById('close-moves')!.addEventListener('click', showMenu);
window.addEventListener('blur', () => {
  if (playing && !paused) showMenu();
});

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
    if (playing && !paused) {
      const p1 = keys.bits(MAIN_KEYS);
      const p2 = playing === 'local' ? keys.bits(LOCAL_P2_KEYS) : dummyInput();
      step(game, [p1, p2]);
      keys.endStep();
      sound.onStep(game);
      renderer.onStep(game);
    }
  }
  renderer.draw(game);
  requestAnimationFrame(frame);
}
showMenu();
requestAnimationFrame(frame);
