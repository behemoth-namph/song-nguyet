// Kiểm thử chơi mạng không cần trình duyệt: dựng máy chủ phòng với các kết nối giả, cho vài "người chơi"
// vào phòng, chọn tướng, đánh một đoạn trận với lệnh ngẫu nhiên, rớt mạng rồi vào lại, và kiểm tra rằng
// mọi máy luôn ra cùng một trạng thái trận.
// Dùng: npm run test:net -- [số phút trận, mặc định 4]

import { RoomServer, Conn } from '../server/rooms';
import { Lockstep } from '../src/net/lockstep';
import { ClientMsg, ServerMsg, RoomInfo, MatchStart, TICK_MS } from '../src/net/protocol';
import { Command } from '../src/sim/commands';
import { CHAMPIONS } from '../src/sim/champions';
import { ITEMS } from '../src/sim/items';
import { MAP_W, MAP_H } from '../src/sim/map';
import { Rng } from '../src/sim/types';

let clock = 0;
const logs: string[] = [];
const server = new RoomServer({ now: () => clock, log: (m) => logs.push(m) });
const rng = new Rng(4242);
let failed = 0;

function check(cond: boolean, what: string) {
  if (cond) console.log('  ✓ ' + what);
  else {
    failed++;
    console.log('  ✗ ' + what);
  }
}

class Client {
  conn: Conn;
  room: RoomInfo | null = null;
  you = 0;
  token = '';
  errors: string[] = [];
  left: string | null = null;
  desync = false;
  game: Lockstep | null = null;
  hashes = new Map<number, number>();
  open = true;

  constructor(readonly name: string) {
    this.conn = { send: (data) => this.open && this.onMessage(JSON.parse(data)), close: () => (this.open = false) };
    server.connect(this.conn, false);
  }

  send(m: ClientMsg) {
    server.message(this.conn, JSON.stringify(m));
  }

  private onMessage(m: ServerMsg) {
    switch (m.t) {
      case 'room':
        this.room = m.room;
        this.you = m.you;
        this.token = m.token;
        break;
      case 'err':
        this.errors.push(m.msg);
        break;
      case 'left':
        this.left = m.reason;
        this.room = null;
        break;
      case 'start':
        if (this.game && this.game.seed === m.match.seed) this.game.resync(m.match);
        else this.begin(m.match);
        break;
      case 'T':
        this.game?.receive(m.n, m.at, m.c);
        break;
      case 'desync':
        this.desync = true;
        break;
    }
  }

  private begin(match: MatchStart) {
    this.game = new Lockstep(match, this.you);
    this.game.onHash = (n, h) => {
      this.hashes.set(n, h);
      this.send({ t: 'h', n, h });
    };
  }

  /** Mô phỏng hết các bước máy chủ đã cho phép. */
  run() {
    const g = this.game;
    if (!g) return;
    while (g.step()) g.world.fx.length = 0;
  }

  drop() {
    this.open = false;
    server.disconnect(this.conn);
  }

  /** Mở kết nối mới (như khi tải lại trang hoặc mạng có lại). */
  reconnect(keepWorld: boolean) {
    if (!keepWorld) this.game = null;
    this.open = true;
    this.conn = { send: (data) => this.open && this.onMessage(JSON.parse(data)), close: () => (this.open = false) };
    server.connect(this.conn, false);
  }

  randomCommand(): Command | null {
    const w = this.game!.world;
    const me = w.human!;
    const pt = () => ({ x: rng.range(8, MAP_W - 8), y: rng.range(8, MAP_H - 8) });
    const near = () => ({ x: me.pos.x + rng.range(-9, 9), y: me.pos.y + rng.range(-9, 9) });
    const r = rng.next();
    if (r < 0.3) return { t: 'move', ...pt() };
    if (r < 0.45) return { t: 'amove', ...pt() };
    if (r < 0.6) {
      const foes = w.units.filter((u) => u.alive && u.team !== me.team);
      return foes.length ? { t: 'attack', id: rng.pick(foes).id } : null;
    }
    if (r < 0.8) {
      const foes = w.units.filter((u) => u.alive && u.team !== me.team && !u.isStructure);
      const slot = Math.floor(rng.next() * 4);
      return rng.next() < 0.5 && foes.length ? { t: 'cast', slot, ...near(), id: rng.pick(foes).id } : { t: 'cast', slot, ...near() };
    }
    if (r < 0.86) return { t: 'level', slot: Math.floor(rng.next() * 4) };
    if (r < 0.9) return { t: 'sum', idx: Math.floor(rng.next() * 2), ...near() };
    if (r < 0.94) return { t: 'buy', item: rng.pick(ITEMS).id };
    if (r < 0.96) return { t: 'sell', idx: Math.floor(rng.next() * 6) };
    if (r < 0.98) return { t: 'recall' };
    return { t: 'stop' };
  }
}

/** Cho thời gian trôi `seconds` giây: máy chủ phát nhịp, các máy mô phỏng và gửi lệnh ngẫu nhiên. */
function play(clients: Client[], seconds: number, cmdsPerSecond = 3) {
  const frames = Math.round(seconds * 60);
  for (let f = 0; f < frames; f++) {
    clock += 1000 / 60;
    server.pump();
    for (const c of clients) {
      if (!c.open || !c.game) continue;
      c.run();
      if (rng.next() < cmdsPerSecond / 60) {
        const cmd = c.randomCommand();
        if (cmd) c.send({ t: 'c', c: cmd });
      }
    }
  }
}

function sameState(clients: Client[]): boolean {
  const live = clients.filter((c) => c.game);
  const t = live[0].game!.world.tickNo;
  const h = live[0].game!.world.hash();
  return live.every((c) => c.game!.world.tickNo === t && c.game!.world.hash() === h);
}

const minutes = Number(process.argv[2] ?? 4);
const ids = CHAMPIONS.map((c) => c.id);

console.log('Phòng chờ');
const a = new Client('An');
const b = new Client('Bình');
const c = new Client('Chi');
a.send({ t: 'create', name: ' An ' });
const code = a.room!.code;
check(!!code && a.room!.hostId === a.you, `An tạo phòng ${code} và là chủ phòng`);
b.send({ t: 'join', code: code.toLowerCase(), name: 'Bình' });
c.send({ t: 'join', code, name: '<b>Chi</b>' });
check(a.room!.players.length === 3, 'ba người ở trong phòng');
check(c.room!.players.find((p) => p.id === c.you)!.name === 'bChib', 'tên được lọc ký tự lạ');
check(b.room!.players.find((p) => p.id === b.you)!.team === 1, 'người vào sau được xếp sang đội còn ít người');
const d = new Client('An');
d.send({ t: 'join', code, name: 'An' });
check(d.room!.players.find((p) => p.id === d.you)!.name === 'An 2', 'tên trùng được đánh số');
d.send({ t: 'join', code: 'ZZZZZ', name: 'An' });
check(d.errors.length === 1, 'mã trận sai thì báo lỗi');
a.send({ t: 'kick', id: d.you });
check(d.left === 'kicked' && a.room!.players.length === 3, 'chủ phòng mời một người ra');

c.send({ t: 'slot', team: 0, slot: 3 });
check(a.room!.players.find((p) => p.id === c.you)!.slot === 3, 'đổi vị trí trong đội');
b.send({ t: 'slot', team: 0, slot: 3 });
check(a.room!.players.find((p) => p.id === b.you)!.team === 1, 'không vào được chỗ đã có người');
a.send({ t: 'champ', id: ids[0] });
b.send({ t: 'champ', id: ids[0] });
check(b.errors.length === 1, 'không chọn được tướng người khác đã chọn');
b.send({ t: 'champ', id: ids[1] });
a.send({ t: 'start' });
check(a.errors.length === 1 && !a.game, 'chưa bắt đầu được khi còn người chưa chọn tướng');
b.send({ t: 'start' });
check(!b.game, 'người không phải chủ phòng không bắt đầu được trận');
c.send({ t: 'champ', id: ids[2] });
a.send({ t: 'start' });
check(!!a.game && !!b.game && !!c.game, 'trận bắt đầu ở cả ba máy');
check(a.game!.world.human !== b.game!.world.human && a.game!.world.human!.champ!.player === 'An', 'mỗi máy điều khiển tướng của mình');
const late = new Client('Dũng');
late.send({ t: 'join', code, name: 'Dũng' });
check(late.errors.length === 1, 'không vào được trận đang diễn ra');

console.log(`Trận đấu (${minutes} phút, lệnh ngẫu nhiên)`);
const all = [a, b, c];
const third = (minutes * 60) / 3;
play(all, third);
check(a.game!.world.tickNo > 100 && sameState(all), `ba máy trùng trạng thái ở bước ${a.game!.world.tickNo}`);

c.drop();
play(all, 5);
const cUnit = a.game!.world.champions[0 * 5 + 3];
check(cUnit.champ!.isBot, 'người rớt mạng được máy điều khiển thay');
b.drop();
play(all, third / 2);
c.reconnect(false);
c.send({ t: 'join', code, name: 'Chi', token: c.token });
check(!!c.game && c.game.behind > 100, `Chi tải lại trang và vào lại, cần tua ${c.game?.behind} bước`);
b.reconnect(true);
let errs = b.errors.length;
b.send({ t: 'join', code, name: 'Bình', token: 'sai-ma' });
check(b.errors.length === errs + 1, 'mã bí mật sai thì không vào lại được');
b.send({ t: 'join', code, name: 'Bình', token: b.token });
play(all, third / 2);
check(!cUnit.champ!.isBot, 'người vào lại nhận lại quyền điều khiển');
check(sameState(all), `sau khi vào lại, ba máy trùng trạng thái ở bước ${a.game!.world.tickNo}`);
let common = 0;
let equal = true;
for (const [n, h] of a.hashes) {
  for (const o of [b, c]) {
    const v = o.hashes.get(n);
    if (v === undefined) continue;
    common++;
    if (v !== h) equal = false;
  }
}
check(common > 5 && equal, `${common} mã băm định kỳ đều khớp`);
check(!a.desync && !b.desync && !c.desync, 'máy chủ không báo lệch trận');

console.log('Mở trận ở tab khác');
const tab = new Client('Chi');
errs = tab.errors.length;
tab.send({ t: 'join', code, name: 'Chi', alt: [c.token] });
check(tab.errors.length === errs + 1 && c.left === null, 'mã nhớ từ tab cũ không giành chỗ của người đang chơi');
tab.send({ t: 'join', code, name: 'Chi', token: c.token });
check(c.left === 'replaced' && !!tab.game, 'vào lại bằng mã của chính mình ở kết nối khác thì kết nối cũ được báo "replaced"');
c.left = null;
c.reconnect(false);
c.send({ t: 'join', code, name: 'Chi', token: c.token });
check(tab.left === 'replaced' && !!c.game, 'và ngược lại');
c.drop();
play(all, 1);
c.reconnect(false);
c.send({ t: 'join', code, name: 'Chi', alt: ['khong-phai', c.token] });
check(!!c.game, 'đóng tab rồi mở lại: vào lại được bằng mã trình duyệt còn nhớ');
play(all, 3);
check(sameState(all) && !a.desync, `sau khi đổi tab, ba máy vẫn trùng trạng thái ở bước ${a.game!.world.tickNo}`);

console.log('Phiên bản game');
{
  const vs = new RoomServer({ now: () => clock, log: () => {}, version: 'b2' });
  const got: ServerMsg[] = [];
  const conn: Conn = { send: (d) => got.push(JSON.parse(d)), close: () => {} };
  vs.connect(conn, false);
  const hello = got[0];
  check(hello.t === 'hello' && hello.v === 'b2', 'máy chủ báo phiên bản khi kết nối');
  vs.message(conn, JSON.stringify({ t: 'create', name: 'An', v: 'b1' }));
  check(got[got.length - 1].t === 'err' && vs.roomCount === 0, 'trang bản cũ không tạo được phòng');
  vs.message(conn, JSON.stringify({ t: 'create', name: 'An', v: 'b2' }));
  check(got[got.length - 1].t === 'room' && vs.roomCount === 1, 'trang đúng bản thì tạo được');
}

console.log('Rời trận và kết thúc');
b.send({ t: 'leave' });
play(all, 2);
check(b.left === 'leave' && a.game!.world.champions[5].champ!.isBot, 'người chủ động rời trận được máy thay');
b.reconnect(false);
errs = b.errors.length;
b.send({ t: 'join', code, name: 'Bình', token: b.token });
check(b.errors.length === errs + 1, 'đã rời hẳn thì không vào lại được');
a.send({ t: 'over', w: 0 });
check(a.room!.state === 'playing', 'chưa đủ người báo kết quả thì trận chưa đóng');
c.send({ t: 'over', w: 0 });
check(a.room!.state === 'lobby' && a.room!.players.length === 2, 'mọi người báo kết quả thì phòng về lại phòng chờ');
a.send({ t: 'start' });
check(a.game!.world.tickNo === 0 && c.game!.world.tickNo === 0, 'bắt đầu được trận mới trong cùng phòng');
a.drop();
c.drop();
check(server.roomCount === 1, 'phòng còn được giữ khi mọi người rớt mạng giữa trận');
clock += 130_000;
server.pump();
check(server.roomCount === 0, 'phòng bỏ hoang được dọn sau 2 phút');

console.log(failed === 0 ? '\nTất cả đều đạt.' : `\n${failed} mục KHÔNG đạt.`);
if (failed) {
  console.log(logs.slice(-12).join('\n'));
  console.log('lỗi:', a.errors, b.errors, c.errors);
}
process.exit(failed ? 1 : 0);
