import { Sound } from './audio';
import { Keyboard, LOCAL_P2_KEYS, MAIN_KEYS } from './input';
import { hostRoom, joinRoom, normalizeCode, CODE_LEN, type Connection } from './net/peer';
import { hostRoomRelay, joinRoomRelay, relayUrl } from './net/relay';
import { RollbackSession, type NetMsg } from './net/rollback';
import { Renderer } from './render';
import { ATTACKS, type Stance } from './sim/attacks';
import { IN_DOWN, IN_LEFT, IN_RIGHT } from './sim/constants';
import { createGame, step, type Game } from './sim/sim';

type PlayMode = 'practice' | 'local' | 'online';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('game');
const menu = $('menu');
const moves = $('moves');
const online = $('online');
const hint = $('hint');
const resumeBtn = $<HTMLButtonElement>('resume');
const soundBtn = $<HTMLButtonElement>('sound');
const leaveBtn = $<HTMLButtonElement>('leave');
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

// ---- 화면 전환 ----

function hideAll(): void {
  menu.hidden = true;
  moves.hidden = true;
  online.hidden = true;
}

function showMenu(): void {
  // 온라인 대전은 멈출 수 없다. 메뉴가 떠 있는 동안 내 입력만 끊긴다.
  paused = true;
  hideAll();
  menu.hidden = false;
  if (!playing) renderer.notice = '';
  resumeBtn.hidden = playing === null;
  leaveBtn.hidden = playing !== 'online';
  updateHint();
}

function hideOverlays(): void {
  paused = false;
  hideAll();
  updateHint();
}

function start(m: Exclude<PlayMode, 'online'>): void {
  leaveOnline();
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
  hideAll();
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
  const esc = playing === 'online' ? 'Esc: 메뉴' : 'Esc: 일시정지';
  const extra = playing === 'practice' ? ` · G: 허수아비 ${GUARD_LABEL[dummyGuard]}` : '';
  hint.textContent = `${esc} · H: 판정 박스 · M: 소리${extra}`;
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
    if (!online.hidden) {
      if (code === 'Escape') cancelOnline();
      continue;
    }
    if (code === 'KeyM') toggleSound();
    if (paused) {
      if (!moves.hidden) {
        if (code === 'Escape' || code === 'KeyT') showMenu();
        continue;
      }
      if (code === 'Digit1' || code === 'Numpad1') start('practice');
      else if (code === 'Digit2' || code === 'Numpad2') start('local');
      else if (code === 'Digit3' || code === 'Numpad3') openOnline();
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

// ---- 온라인 대전 ----

const onStatus = $('online-status');
const onCode = $('online-code');
const onCodeBox = $('online-code-box');
const onChoose = $('online-choose');
const joinInput = $<HTMLInputElement>('join-code');

let session: RollbackSession | null = null;
let conn: Connection | null = null;
let cancelPending: (() => void) | null = null;
let lastPing = 0;
let skipCounter = 0;

function setStatus(text: string, error = false): void {
  onStatus.textContent = text;
  onStatus.classList.toggle('error', error);
}

function openOnline(): void {
  sound.menuTick();
  hideAll();
  online.hidden = false;
  onChoose.hidden = false;
  onCodeBox.hidden = true;
  setStatus('');
}

function cancelOnline(): void {
  cancelPending?.();
  cancelPending = null;
  showMenu();
}

function createRoom(): void {
  sound.menuTick();
  onChoose.hidden = true;
  onCodeBox.hidden = false;
  onCode.textContent = '·····';
  setStatus('방을 만드는 중…');
  const h = (relayUrl() ? hostRoomRelay : hostRoom)(
    (code) => {
      onCode.textContent = code;
      setStatus('친구에게 코드나 링크를 보내고 기다려 주세요.');
    },
    (text) => setStatus(text),
  );
  cancelPending = h.cancel;
  h.guest.then(
    (c) => beginOnline(c, 0),
    (e: Error) => setStatus(e.message, true),
  );
}

function joinByCode(raw: string): void {
  const code = normalizeCode(raw);
  if (code.length !== CODE_LEN) {
    setStatus(`코드는 ${CODE_LEN}글자예요.`, true);
    return;
  }
  sound.menuTick();
  const j = (relayUrl() ? joinRoomRelay : joinRoom)(code, (text) => setStatus(text));
  cancelPending = j.cancel;
  j.conn.then(
    (c) => beginOnline(c, 1),
    (e: Error) => setStatus(e.message, true),
  );
}

function beginOnline(c: Connection, index: 0 | 1): void {
  cancelPending = null;
  conn = c;
  session = new RollbackSession(index, (m) => c.send(m));
  c.onMessage = (m) => {
    const msg = m as NetMsg;
    if (msg.t === 'bye') endOnline('상대가 나갔어요.');
    else session?.receive(msg);
  };
  c.onClose = (reason) => endOnline(reason);
  playing = 'online';
  renderer.youIndex = index;
  renderer.notice = '';
  const url = new URL(location.href);
  url.searchParams.delete('room');
  history.replaceState(null, '', url);
  sound.unlock();
  hideOverlays();
}

/** 온라인 대전이 끝났을 때 (상대가 나가거나 끊김) */
function endOnline(reason: string): void {
  if (playing !== 'online') return;
  conn = null;
  if (session) game = session.game;
  session = null;
  renderer.notice = `${reason}  Esc를 눌러 메뉴로`;
  renderer.netInfo = '';
  renderer.youIndex = null;
  playing = null;
  updateHint();
}

function leaveOnline(): void {
  if (conn) {
    conn.send({ t: 'bye' } satisfies NetMsg);
    const c = conn;
    setTimeout(() => c.close(), 200);
  }
  conn = null;
  session = null;
  renderer.youIndex = null;
  renderer.netInfo = '';
  renderer.notice = '';
  if (playing === 'online') playing = null;
}

function inviteLink(): string {
  const url = new URL(location.href);
  url.searchParams.set('room', onCode.textContent ?? '');
  return url.toString();
}

$('btn-online').addEventListener('click', openOnline);
$('btn-create').addEventListener('click', createRoom);
$('btn-join').addEventListener('click', () => joinByCode(joinInput.value));
joinInput.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter') joinByCode(joinInput.value);
});
joinInput.addEventListener('input', () => (joinInput.value = normalizeCode(joinInput.value)));
$('btn-online-back').addEventListener('click', cancelOnline);
$('btn-copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(inviteLink());
    setStatus('초대 링크를 복사했어요. 친구에게 보내주세요.');
  } catch {
    setStatus(`이 링크를 친구에게 보내주세요: ${inviteLink()}`);
  }
});
leaveBtn.addEventListener('click', () => {
  leaveOnline();
  showMenu();
});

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
  const list = $('move-list');
  list.replaceChildren();
  const el = (tag: string, cls: string, text = '') => {
    const e = document.createElement(tag);
    e.className = cls;
    e.textContent = text;
    return e;
  };
  for (const row of STANCE_ROWS) {
    list.appendChild(el('h3', '', row.label));
    ATTACKS[row.stance].forEach((a, b) => {
      const div = el('div', 'move');
      const cmd = el('span', 'cmd', row.dir);
      cmd.appendChild(el('kbd', '', KEY_NAMES[b]));
      div.append(cmd, el('span', 'name', a.name));
      for (const t of [LEVEL_TAG[a.level], a.launch ? '띄우기' : '', a.drop ? '급강하' : '']) {
        if (t) div.appendChild(el('span', 'tag', t));
      }
      list.appendChild(div);
    });
  }
}
buildMoveList();

document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) =>
  b.addEventListener('click', () => start(b.dataset.mode as 'practice' | 'local')),
);
resumeBtn.addEventListener('click', resume);
soundBtn.addEventListener('click', toggleSound);
soundBtn.textContent = sound.muted ? '소리 켜기 (M)' : '소리 끄기 (M)';
$('show-moves').addEventListener('click', showMoves);
$('close-moves').addEventListener('click', showMenu);
window.addEventListener('blur', () => {
  if (playing && playing !== 'online' && !paused) showMenu();
});
window.addEventListener('beforeunload', () => conn?.send({ t: 'bye' } satisfies NetMsg));

// ---- 게임 루프 ----

// 화면 주사율과 상관없이 게임은 항상 초당 60프레임으로 진행한다.
const STEP_MS = 1000 / 60;
let last = performance.now();
let acc = 0;

function tickOnline(now: number): void {
  const s = session!;
  const input = paused ? 0 : keys.bits(MAIN_KEYS);
  // 내가 상대보다 많이 앞서 있으면 가끔 한 프레임 쉬어서 속도를 맞춘다.
  const rttFrames = s.rttMs / STEP_MS;
  if (s.frameAdvantage - rttFrames / 2 > 1.5 && ++skipCounter % 3 === 0) return;
  if (s.tick(input)) {
    keys.endStep();
    sound.onStep(s.game);
    renderer.onStep(s.game);
  }
  if (now - lastPing > 1000) {
    lastPing = now;
    s.ping();
    renderer.netInfo = `핑 ${Math.round(s.rttMs)}ms${s.desynced ? ' · 동기화 어긋남!' : ''}`;
  }
}

function frame(now: number): void {
  acc += Math.min(now - last, 250);
  last = now;
  handleKeys();
  while (acc >= STEP_MS) {
    acc -= STEP_MS;
    if (playing === 'online' && session) {
      tickOnline(now);
    } else if (playing && !paused) {
      const p1 = keys.bits(MAIN_KEYS);
      const p2 = playing === 'local' ? keys.bits(LOCAL_P2_KEYS) : dummyInput();
      step(game, [p1, p2]);
      keys.endStep();
      sound.onStep(game);
      renderer.onStep(game);
    }
  }
  renderer.draw(session ? session.game : game);
  requestAnimationFrame(frame);
}

// 브라우저 테스트용 상태 조회
(window as unknown as { __debug: () => unknown }).__debug = () => {
  const g = session ? session.game : game;
  return {
    playing, frame: session?.frame ?? g.frame, desynced: session?.desynced ?? false,
    hp: g.players.map((p) => p.hp), x: g.players.map((p) => p.x), phase: g.phase,
  };
};

showMenu();
// 초대 링크로 들어왔으면 바로 참가
const roomParam = new URLSearchParams(location.search).get('room');
if (roomParam) {
  openOnline();
  joinInput.value = normalizeCode(roomParam);
  joinByCode(roomParam);
}
requestAnimationFrame(frame);
