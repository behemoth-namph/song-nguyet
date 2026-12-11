// Chạy nhiều trận toàn máy rồi thống kê cân bằng: tỉ lệ thắng theo đội và theo tướng, độ dài trận, sát thương.
// Dùng: npm run balance -- [số trận = 40] [hạt giống đầu = 1] [số phút tối đa = 45]
import { World, TICK } from '../src/sim/world';
import { attachBots } from '../src/sim/ai';
import { CHAMPIONS } from '../src/sim/champions';
import { Rng } from '../src/sim/types';

const nums = process.argv.slice(2).filter((a) => /^\d+$/.test(a)).map(Number);
const games = nums[0] ?? 40;
const firstSeed = nums[1] ?? 1;
const maxMin = nums[2] ?? 45;

interface Row {
  games: number;
  wins: number;
  k: number;
  d: number;
  a: number;
  gold: number;
  cs: number;
  level: number;
  dealt: number;
  taken: number;
}
const rows = new Map<string, Row>();
for (const c of CHAMPIONS) rows.set(c.id, { games: 0, wins: 0, k: 0, d: 0, a: 0, gold: 0, cs: 0, level: 0, dealt: 0, taken: 0 });

const sideWins = [0, 0];
let draws = 0;
const lengths: number[] = [];
const firstTower: number[] = [];
const kills: number[] = [];
const t0 = Date.now();

for (let g = 0; g < games; g++) {
  const seed = firstSeed + g;
  const ids = new Rng(seed).shuffle(CHAMPIONS.map((c) => c.id));
  const w = new World({ seed, picks: [ids.slice(0, 5), ids.slice(5, 10)], human: null });
  attachBots(w);
  let ft = -1;
  while (w.winner === null && w.time < maxMin * 60) {
    w.tick(TICK);
    w.fx.length = 0;
    if (ft < 0 && w.towers.some((t) => !t.alive)) ft = w.time;
  }
  if (w.winner === null) draws++;
  else sideWins[w.winner]++;
  lengths.push(w.time / 60);
  if (ft >= 0) firstTower.push(ft / 60);
  kills.push(w.teamKills[0] + w.teamKills[1]);
  for (const c of w.champions) {
    const s = c.champ!;
    const r = rows.get(s.def.id)!;
    r.games++;
    if (w.winner === c.team) r.wins++;
    r.k += s.kills;
    r.d += s.deaths;
    r.a += s.assists;
    r.gold += s.totalGold;
    r.cs += s.cs;
    r.level += s.level;
    r.dealt += s.dmgDealt;
    r.taken += s.dmgTaken;
  }
}

const avg = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const sorted = [...lengths].sort((a, b) => a - b);
console.log(`${games} trận (hạt giống ${firstSeed}..${firstSeed + games - 1}) trong ${((Date.now() - t0) / 1000).toFixed(1)} giây`);
console.log(`Bình Minh thắng ${sideWins[0]}, Hoàng Hôn thắng ${sideWins[1]}, chưa phân thắng bại ${draws}`);
console.log(
  `Độ dài trận: trung bình ${avg(lengths).toFixed(1)} phút, ngắn nhất ${sorted[0].toFixed(1)}, giữa ${sorted[Math.floor(sorted.length / 2)].toFixed(1)}, dài nhất ${sorted[sorted.length - 1].toFixed(1)}`,
);
console.log(`Trụ đầu tiên đổ: phút ${avg(firstTower).toFixed(1)}. Tổng hạ gục mỗi trận: ${avg(kills).toFixed(1)}\n`);
console.log('Tướng        trận  thắng%   K     D     A    vàng   lính  cấp   sát thương  chịu đòn');
const list = [...rows.entries()].sort((a, b) => b[1].wins / Math.max(1, b[1].games) - a[1].wins / Math.max(1, a[1].games));
for (const [id, r] of list) {
  const n = Math.max(1, r.games);
  const name = CHAMPIONS.find((c) => c.id === id)!.name;
  console.log(
    `${name.padEnd(12)} ${String(r.games).padStart(4)}  ${((r.wins / n) * 100).toFixed(0).padStart(5)}%  ${(r.k / n).toFixed(1).padStart(4)}  ${(r.d / n).toFixed(1).padStart(4)}  ${(r.a / n).toFixed(1).padStart(4)}  ${Math.round(r.gold / n)
      .toString()
      .padStart(6)}  ${Math.round(r.cs / n).toString().padStart(4)}  ${(r.level / n).toFixed(1).padStart(4)}  ${Math.round(r.dealt / n).toString().padStart(9)}  ${Math.round(r.taken / n).toString().padStart(8)}`,
  );
}
