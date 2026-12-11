import { audio } from './audio';
import '@fontsource/philosopher/400.css';
import '@fontsource/philosopher/700.css';
import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/500.css';
import '@fontsource/be-vietnam-pro/600.css';
import '@fontsource/be-vietnam-pro/700.css';
import './style.css';
import { World, TICK } from './sim/world';
import { attachBots } from './sim/ai';
import { CHAMPIONS } from './sim/champions';
import { Command, applyCommand } from './sim/commands';
import { Rng } from './sim/types';
import { GameRenderer } from './render/scene';
import { ModelLibrary } from './render/models';
import { Hud } from './ui/hud';
import { showMenu } from './ui/menu';
import { HomeScreen } from './ui/home';
import { LobbyScreen } from './ui/lobby';
import { Input } from './input';
import { NetClient, BUILD } from './net/client';
import { openSettings } from './ui/settings';
import { createBackdrop, moonsHtml } from './ui/backdrop';
import { Lockstep } from './net/lockstep';
import { ClientMsg, ServerMsg, RoomInfo, MatchStart, cleanCode } from './net/protocol';

const app = document.getElementById('app')!;
audio.install();
const lib = new ModelLibrary();
let libLoaded = false;

interface Session {
  world: World;
  renderer: GameRenderer;
  hud: Hud;
  input: Input;
  paused: boolean;
  stop: boolean;
  /** Trận chơi mạng (null nếu chơi một mình). */
  online: Lockstep | null;
  overSent: boolean;
  /** Máy chủ đã đóng trận và đưa phòng về phòng chờ. */
  closed: boolean;
  /** Đang mất kết nối tới máy chủ. */
  offline: boolean;
}
let session: Session | null = null;

// ---------------------------------------------------------------------- trạng thái chơi mạng

const net = new NetClient();
let home: HomeScreen | null = null;
let lobby: LobbyScreen | null = null;
let room: RoomInfo | null = null;
let you = 0;

const NAME_KEY = 'songnguyet.name';
const TOKENS_KEY = 'songnguyet.tokens';
const tokenKey = (code: string) => `songnguyet.token.${code}`;

// Bộ nhớ trình duyệt có thể bị chặn (chế độ riêng tư…): khi đó chỉ mất tiện ích nhớ tên / vào lại trận
function load(store: 'local' | 'session', key: string): string {
  try {
    return (store === 'local' ? localStorage : sessionStorage).getItem(key) ?? '';
  } catch {
    return '';
  }
}
function save(store: 'local' | 'session', key: string, value: string) {
  try {
    (store === 'local' ? localStorage : sessionStorage).setItem(key, value);
  } catch {
    // bỏ qua
  }
}

const savedName = () => load('local', NAME_KEY);

// Mã bí mật để vào lại trận được lưu ở hai nơi:
// - theo tab (sessionStorage): tải lại trang hay rớt mạng thì tab này vào lại đúng chỗ của mình;
// - lâu dài (localStorage): lỡ đóng tab giữa trận thì mở lại đường dẫn mời vẫn vào lại được. Máy chủ chỉ nhận
//   các mã này khi người chơi đó đang vắng mặt, nên mở thêm tab trên cùng máy không giành chỗ của tab đang chơi.
const savedToken = (code: string) => load('session', tokenKey(code)) || undefined;

type TokenBook = Record<string, { at: number; tokens: string[] }>;
function tokenBook(): TokenBook {
  try {
    const book = JSON.parse(load('local', TOKENS_KEY) || '{}');
    return book && typeof book === 'object' ? book : {};
  } catch {
    return {};
  }
}
const altTokens = (code: string): string[] | undefined => {
  const list = tokenBook()[code]?.tokens;
  return Array.isArray(list) && list.length ? list.filter((t) => typeof t === 'string').slice(0, 8) : undefined;
};
function rememberToken(code: string, token: string) {
  const book = tokenBook();
  const tokens = [token, ...(altTokens(code) ?? []).filter((t) => t !== token)].slice(0, 8);
  book[code] = { at: Date.now(), tokens };
  // Chỉ giữ vài phòng gần nhất
  const keep = Object.entries(book).sort((a, b) => (b[1]?.at ?? 0) - (a[1]?.at ?? 0)).slice(0, 6);
  save('local', TOKENS_KEY, JSON.stringify(Object.fromEntries(keep)));
}
/** Quên mã vào lại của một phòng đã rời. */
function forgetToken(code: string) {
  const token = load('session', tokenKey(code));
  try {
    sessionStorage.removeItem(tokenKey(code));
  } catch {
    // bỏ qua
  }
  const book = tokenBook();
  if (!token || !book[code]) return;
  book[code].tokens = (altTokens(code) ?? []).filter((t) => t !== token);
  if (book[code].tokens.length === 0) delete book[code];
  save('local', TOKENS_KEY, JSON.stringify(book));
}
const urlCode = () => cleanCode(new URLSearchParams(location.search).get('room') ?? '');

function setUrlCode(code: string | null) {
  const url = new URL(location.href);
  if (code) url.searchParams.set('room', code);
  else url.searchParams.delete('room');
  history.replaceState(null, '', url);
}

/** Đường dẫn mời người khác vào phòng. Nếu đang mở bằng localhost thì đổi sang địa chỉ mạng nội bộ của máy chủ. */
function shareUrl(code: string): string {
  const url = new URL(location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', code);
  if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && net.lan.length > 0) url.hostname = net.lan[0];
  return url.toString();
}

async function loadModels() {
  if (libLoaded) return;
  const box = document.createElement('div');
  box.className = 'loading';
  box.innerHTML = `<div class="inner">${moonsHtml()}<h1>Song Nguyệt</h1><div class="track"><i></i></div><p>Đang tải mô hình…</p></div>`;
  box.prepend(createBackdrop());
  app.appendChild(box);
  const bar = box.querySelector('.track i') as HTMLElement;
  const text = box.querySelector('p') as HTMLElement;
  await lib.load((done, total) => {
    bar.style.width = `${(done / Math.max(1, total)) * 100}%`;
    text.textContent = `Đang tải mô hình… ${done}/${total}`;
  });
  box.remove();
  libLoaded = true;
}

// ---------------------------------------------------------------------- trận đấu

function startMatch(world: World, online: Lockstep | null) {
  const stage = document.createElement('div');
  stage.className = 'stage';
  app.appendChild(stage);
  const renderer = new GameRenderer(stage, world, lib);
  audio.setScene('match');
  const s: Session = { world, renderer, hud: null!, input: null!, paused: false, stop: false, online, overSent: false, closed: false, offline: false };
  const me = world.human!;

  // Mọi lệnh điều khiển tướng đi qua đây: chơi một mình thì áp dụng ngay, chơi mạng thì gửi lên máy chủ
  // và chỉ áp dụng khi máy chủ phát lại cho cả phòng.
  const send = (c: Command) => {
    if (world.winner !== null) return;
    if (online) net.send({ t: 'c', c });
    else {
      const err = applyCommand(world, me, c);
      if (err) s.hud.toast(err);
    }
  };
  const setPaused = (p: boolean) => {
    s.paused = p;
    s.hud.setPaused(p);
  };
  s.hud = new Hud(
    stage, world, renderer,
    {
      cast: (slot) => s.input.beginAim(slot, true),
      level: (slot) => s.input.levelUp(slot),
      summoner: (i) => s.input.summoner(i),
      ward: () => s.input.ward(),
      recall: () => send({ t: 'recall' }),
      command: send,
      minimap: (pos, button) => {
        if (button === 2) {
          send({ t: 'move', x: pos.x, y: pos.y });
        } else {
          renderer.camLocked = false;
          renderer.camTarget.x = pos.x;
          renderer.camTarget.z = pos.y;
        }
      },
      restart: () => {
        endSession();
        if (online) showLobby();
        else void playSolo();
      },
      resume: () => setPaused(false),
      settings: () => void openSettings(app),
      quit: () => {
        if (online && net.connected) net.send({ t: 'leave' });
        else leaveToHome();
      },
    },
    { online: !!online },
  );
  if (online) online.onReject = (msg) => s.hud.toast(msg);
  s.input = new Input(world, renderer, s.hud, send, () => setPaused(!s.paused), () => s.paused);
  renderer.onUiFx = (fx) => s.hud.handleFx(fx);
  renderer.camTarget.set(me.pos.x, 0, me.pos.y);
  session = s;

  let last = performance.now();
  let acc = 0;
  const loop = (now: number) => {
    if (s.stop) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    let alpha = 1;
    let frozen = false;
    if (online) {
      alpha = online.advance(dt);
      if (world.winner !== null && !s.overSent) {
        s.overSent = true;
        net.send({ t: 'over', w: world.winner });
      }
      if (s.closed && world.winner === null && online.behind <= 0) {
        // Máy chủ đã đóng trận mà máy này không thấy kết quả (lệch trận hoặc quá hạn chờ)
        endSession();
        showLobby('Trận đấu đã kết thúc.');
        return;
      }
      if (s.offline) s.hud.setVeil('Mất kết nối — đang kết nối lại…');
      else if (online.catchingUp) s.hud.setVeil('Đang đồng bộ trận đấu…', online.progress);
      else s.hud.setVeil(null);
      s.hud.setNet(net.ping, room ? room.players.filter((p) => p.online).length : 1);
    } else if (!s.paused) {
      acc += dt;
      let steps = 0;
      while (acc >= TICK && steps++ < 5) {
        world.tick(TICK);
        acc -= TICK;
      }
      if (acc > TICK) acc = 0;
      alpha = acc / TICK;
    } else frozen = true;
    s.input.update(dt);
    renderer.frame(frozen ? 0 : dt, alpha);
    s.hud.update(dt, s.input.hovered, s.input.aiming);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  // Tiện gỡ lỗi từ bảng điều khiển của trình duyệt
  (window as unknown as { game: Session }).game = s;
}

function endSession() {
  if (!session) return;
  audio.setScene('menu');
  session.stop = true;
  session.input.dispose();
  session.hud.dispose();
  session.renderer.dispose();
  app.querySelector('.stage')?.remove();
  session = null;
}

// ---------------------------------------------------------------------- chơi một mình

async function playSolo(name = savedName() || 'Bạn') {
  closeScreens();
  net.close();
  room = null;
  setUrlCode(null);
  const champId = await showMenu(app, lib, name);
  if (!champId) return showHome();
  const seed = (Date.now() & 0xffffff) || 1;
  const others = new Rng(seed).shuffle(CHAMPIONS.map((c) => c.id).filter((id) => id !== champId));
  const world = new World({ seed, picks: [[champId, ...others.slice(0, 4)], others.slice(4, 9)], humans: [{ team: 0, slot: 0, name }], human: [0, 0] });
  attachBots(world);
  startMatch(world, null);
}

// ---------------------------------------------------------------------- màn hình chính & phòng chờ

function closeScreens() {
  home?.dispose();
  home = null;
  lobby?.dispose();
  lobby = null;
}

function showHome(error?: string) {
  closeScreens();
  home = new HomeScreen(
    app,
    { name: savedName(), code: urlCode(), error, notes: lib.errors, lib },
    {
      solo: (name) => {
        save('local', NAME_KEY, name);
        void playSolo(name);
      },
      create: (name) => {
        save('local', NAME_KEY, name);
        void connectAnd({ t: 'create', name, v: BUILD }, 'Đang tạo trận…');
      },
      join: (name, code) => {
        save('local', NAME_KEY, name);
        void connectAnd({ t: 'join', code, name, token: savedToken(code), alt: altTokens(code), v: BUILD }, `Đang vào trận ${code}…`);
      },
      settings: () => void openSettings(app),
    },
  );
}

async function connectAnd(msg: ClientMsg, busy: string) {
  home?.setBusy(busy);
  try {
    await net.open();
  } catch {
    home?.setBusy(null);
    home?.setError('Không kết nối được tới máy chủ trận đấu. Bạn vẫn có thể chơi một mình.');
    return;
  }
  net.send(msg);
}

function showLobby(note?: string) {
  if (!room) return showHome();
  closeScreens();
  lobby = new LobbyScreen(app, lib, room, you, shareUrl(room.code), {
    slot: (team, slot) => net.send({ t: 'slot', team, slot }),
    champ: (id) => net.send({ t: 'champ', id }),
    kick: (id) => net.send({ t: 'kick', id }),
    start: () => net.send({ t: 'start' }),
    leave: () => net.send({ t: 'leave' }),
  });
  if (note) lobby.note(note);
}

/** Bỏ phòng hiện tại và về màn hình chính. */
function leaveToHome(error?: string) {
  endSession();
  room = null;
  net.close();
  setUrlCode(null);
  showHome(error);
}

function beginOnlineMatch(match: MatchStart) {
  const s = session;
  if (s?.online && s.online.seed === match.seed) {
    // Vừa kết nối lại vào trận đang chơi dở: giữ nguyên trận, chỉ nạp các lệnh đã lỡ
    s.online.resync(match);
    s.offline = false;
    return;
  }
  endSession();
  closeScreens();
  const game = new Lockstep(match, you);
  if (!game.world.human) return leaveToHome('Bạn không có vị trí trong trận này.');
  game.onHash = (n, h) => net.send({ t: 'h', n, h });
  startMatch(game.world, game);
}

net.onMessage = (m: ServerMsg) => {
  switch (m.t) {
    case 'room': {
      const prev = room;
      room = m.room;
      you = m.you;
      if (load('session', tokenKey(m.room.code)) !== m.token) {
        save('session', tokenKey(m.room.code), m.token);
        rememberToken(m.room.code, m.token);
      }
      setUrlCode(m.room.code);
      const s = session;
      if (s?.online) {
        s.offline = false;
        if (prev) {
          for (const p of m.room.players) {
            const before = prev.players.find((x) => x.id === p.id);
            if (!before || before.online === p.online || p.id === you) continue;
            s.hud.toast(p.online ? `${p.name} đã vào lại trận` : `${p.name} đã rời trận — máy điều khiển thay`);
          }
        }
        if (m.room.state === 'lobby') s.closed = true;
        return;
      }
      if (m.room.state === 'playing' && !lobby) {
        // Đang vào lại một trận dở: thông tin trận sẽ tới ngay sau tin này
        home?.setBusy('Đang vào lại trận…');
        return;
      }
      if (lobby) lobby.update(m.room, you);
      else showLobby();
      return;
    }
    case 'start':
      beginOnlineMatch(m.match);
      return;
    case 'T':
      session?.online?.receive(m.n, m.at, m.c);
      return;
    case 'err':
      if (session?.online && session.offline) leaveToHome(m.msg);
      else if (session) session.hud.toast(m.msg);
      else if (lobby) lobby.note(m.msg);
      else {
        home?.setBusy(null);
        home?.setError(m.msg);
        if (!room) setUrlCode(null);
      }
      return;
    case 'left':
      // Bị thay bởi tab khác thì mã vẫn đang được tab kia dùng: chỉ tab này thôi dùng nó
      if (room && m.reason === 'replaced') save('session', tokenKey(room.code), '');
      else if (room) forgetToken(room.code);
      leaveToHome(
        m.reason === 'kicked' ? 'Chủ phòng đã mời bạn ra khỏi phòng.'
        : m.reason === 'replaced' ? 'Bạn đã mở trận này ở một tab hoặc thiết bị khác nên tab này đã rời trận.'
        : undefined,
      );
      return;
    case 'desync':
      session?.hud.toast('Trận đấu bị lệch giữa các máy. Kết quả ở mỗi máy có thể khác nhau.');
      return;
  }
};

net.onClose = () => {
  if (session?.online && room) void reconnect(session, room.code);
  else if (session) return;
  else if (lobby || room) leaveToHome('Mất kết nối tới máy chủ trận đấu.');
  else if (home?.busy) {
    home.setBusy(null);
    home.setError('Mất kết nối tới máy chủ trận đấu.');
  }
};

/** Rớt mạng giữa trận: thử kết nối lại trong một phút rồi xin vào lại trận bằng mã bí mật của mình. */
async function reconnect(s: Session, code: string) {
  if (s.offline) return;
  s.offline = true;
  const deadline = performance.now() + 60_000;
  while (session === s && performance.now() < deadline) {
    try {
      await net.open(4000);
      if (session !== s) return;
      net.send({ t: 'join', code, name: savedName(), token: savedToken(code), v: BUILD });
      return; // máy chủ trả lời bằng 'room' + 'start' (hoặc 'err' nếu không vào lại được)
    } catch {
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  if (session === s) leaveToHome('Không kết nối lại được với máy chủ trận đấu.');
}

async function boot() {
  await loadModels();
  const code = urlCode();
  const name = savedName();
  showHome();
  // Tải lại trang giữa chừng: tự vào lại phòng / trận đang chơi dở
  // (chỉ khi chính tab này đã ở trong phòng; mở đường dẫn mời ở tab mới thì người chơi tự bấm Tham gia)
  const token = savedToken(code);
  if (code && name && token) {
    void connectAnd({ t: 'join', code, name, token, alt: altTokens(code), v: BUILD }, `Đang vào lại trận ${code}…`);
  }
}

// Đang giữa trận mà lỡ tay đóng / tải lại tab (ví dụ Ctrl+W trên Windows): hỏi lại trước khi thoát
window.addEventListener('beforeunload', (e) => {
  if (session && session.world.winner === null && !net.reloading) e.preventDefault();
});

void boot();
