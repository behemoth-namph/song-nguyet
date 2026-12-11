// Chạy một trận toàn máy không cần giao diện để kiểm tra lõi mô phỏng.
// Dùng: npm run sim -- [seed] [số phút tối đa] [--map]
import { World, TICK } from '../src/sim/world';
import { attachBots } from '../src/sim/ai';
import { CHAMPIONS } from '../src/sim/champions';
import { Rng } from '../src/sim/types';
import { NavGrid } from '../src/sim/navgrid';
import { LANES, TOWER_SPOTS, CAMP_SPOTS, CORE_POS } from '../src/sim/map';

const args = process.argv.slice(2);
const seed = Number(args.find((a) => /^\d+$/.test(a)) ?? 7);
const maxMin = Number(args.filter((a) => /^\d+$/.test(a))[1] ?? 45);

if (args.includes('--map')) {
  const nav = new NavGrid();
  const rows: string[][] = [];
  for (let y = 0; y < nav.h; y += 2) {
    const row: string[] = [];
    for (let x = 0; x < nav.w; x++) row.push(nav.terrain[y * nav.w + x] === 0 ? ' ' : nav.terrain[y * nav.w + x] === 1 ? '^' : '#');
    rows.push(row);
  }
  const put = (x: number, y: number, ch: string) => {
    const r = rows[Math.floor(y / 2)];
    if (r && x >= 0 && x < r.length) r[Math.floor(x)] = ch;
  };
  for (const lane of LANES[0]) for (const p of lane) put(p.x, p.y, '.');
  for (const t of TOWER_SPOTS) put(t.pos.x, t.pos.y, t.team === 0 ? 'T' : 't');
  for (const c of CAMP_SPOTS) put(c.pos.x, c.pos.y, 'm');
  put(CORE_POS[0].x, CORE_POS[0].y, 'C');
  put(CORE_POS[1].x, CORE_POS[1].y, 'c');
  console.log(rows.map((r) => r.join('')).join('\n'));
  // Mọi điểm quan trọng phải đứng được và đi tới được từ căn cứ xanh
  let bad = 0;
  for (const p of [...LANES[0].flat(), ...CAMP_SPOTS.map((c) => c.pos)]) {
    const q = nav.nearestFree(p);
    const path = nav.findPath({ x: 12, y: 70 }, q);
    if (nav.blocked(p.x, p.y) || path.length === 0) {
      bad++;
      console.log('KHÔNG TỚI ĐƯỢC', p);
    }
  }
  console.log(bad === 0 ? 'Mọi điểm trên đường và bãi quái đều tới được.' : `${bad} điểm lỗi`);
  process.exit(bad ? 1 : 0);
}

const ids = new Rng(seed).shuffle(CHAMPIONS.map((c) => c.id));
const w = new World({ seed, picks: [ids.slice(0, 5), ids.slice(5, 10)], human: null });
attachBots(w);

const t0 = Date.now();
let nextReport = 120;
let ticks = 0;
while (w.winner === null && w.time < maxMin * 60) {
  w.tick(TICK);
  w.fx.length = 0;
  ticks++;
  for (const u of w.units) {
    if (!Number.isFinite(u.pos.x) || !Number.isFinite(u.pos.y) || !Number.isFinite(u.hp)) {
      throw new Error(`Giá trị hỏng ở ${u.name} t=${w.time.toFixed(1)} pos=${u.pos.x},${u.pos.y} hp=${u.hp}`);
    }
  }
  if (w.time >= nextReport) {
    nextReport += 120;
    const towers = [0, 1].map((t) => w.towers.filter((x) => x.team === t && x.alive).length);
    const lv = [0, 1].map((t) => (w.champions.filter((c) => c.team === t).reduce((s, c) => s + c.champ!.level, 0) / 5).toFixed(1));
    console.log(
      `${(w.time / 60).toFixed(0).padStart(2)}p | hạ gục ${w.teamKills[0]}-${w.teamKills[1]} | trụ ${towers[0]}-${towers[1]} | cấp TB ${lv[0]}/${lv[1]} | đơn vị ${w.units.length} | lõi ${Math.round(w.cores[0].hp)}/${Math.round(w.cores[1].hp)}`,
    );
  }
}
const ms = Date.now() - t0;
console.log(`\nKết thúc sau ${(w.time / 60).toFixed(1)} phút — ${w.winner === null ? 'chưa phân thắng bại' : w.winner === 0 ? 'BÌNH MINH thắng' : 'HOÀNG HÔN thắng'}`);
console.log(`${ticks} bước trong ${ms} ms (${((ms / ticks) * 1000).toFixed(0)} µs/bước)\n`);
for (const c of w.champions) {
  const s = c.champ!;
  console.log(
    `${c.team === 0 ? 'X' : 'Đ'} ${c.name.padEnd(11)} đường ${s.lane} cấp ${String(s.level).padStart(2)}  ${s.kills}/${s.deaths}/${s.assists}`.padEnd(46) +
      ` lính ${String(s.cs).padStart(3)}  vàng ${String(Math.round(s.totalGold)).padStart(5)}  đồ ${s.items.length}`,
  );
}
