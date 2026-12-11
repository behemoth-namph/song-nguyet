// Chạy một trận với lệnh "người chơi" sinh từ hạt giống rồi in mã băm trạng thái theo từng mốc.
// Cùng một bản build chạy trên hai bộ máy JavaScript khác nhau (V8 của Chrome / Node, JavaScriptCore của Safari)
// phải in ra y hệt nhau; nếu không thì chơi mạng giữa hai trình duyệt đó sẽ lệch trận.
// Không dùng API riêng của Node để chạy được bằng `jsc`. Xem tools/cross-engine.mjs.

import { World, TICK } from '../src/sim/world';
import { attachBots } from '../src/sim/ai';
import { CHAMPIONS } from '../src/sim/champions';
import { ITEMS } from '../src/sim/items';
import { MAP_W, MAP_H } from '../src/sim/map';
import { Rng } from '../src/sim/types';
import { Command, applyCommand, sanitizeCommand } from '../src/sim/commands';
import { sin, cos, atan2, hypot } from '../src/sim/dmath';

declare const print: ((s: string) => void) | undefined;
const out = (s: string) => (typeof print === 'function' ? print(s) : console.log(s));

// Hàm toán: vét một dải giá trị rồi băm kết quả
{
  const dv = new DataView(new ArrayBuffer(8));
  let h = 0x811c9dc5;
  const mix = (v: number) => {
    dv.setFloat64(0, v, true);
    h = Math.imul(h ^ dv.getUint32(0, true), 0x01000193);
    h = Math.imul(h ^ dv.getUint32(4, true), 0x01000193);
  };
  const r = new Rng(99);
  for (let i = 0; i < 200000; i++) {
    const a = r.range(-50, 50);
    const b = r.range(-300, 300);
    mix(sin(a));
    mix(cos(a));
    mix(atan2(a, b));
    mix(hypot(a, b));
  }
  out(`dmath ${h >>> 0}`);
}

for (const seed of [7, 2026]) {
  const ids = new Rng(seed).shuffle(CHAMPIONS.map((c) => c.id));
  const humans = [{ team: 0 as const, slot: 0, name: 'A' }, { team: 0 as const, slot: 2, name: 'B' }, { team: 1 as const, slot: 1, name: 'C' }];
  const w = new World({ seed, picks: [ids.slice(0, 5), ids.slice(5, 10)], humans, local: null });
  attachBots(w);
  const rng = new Rng(seed * 31 + 5);
  const units = humans.map((h) => w.champions[h.team * 5 + h.slot]);
  const minutes = 12;
  while (w.winner === null && w.tickNo < minutes * 60 * 30) {
    for (const me of units) {
      if (rng.next() > 0.12) continue;
      const near = () => ({ x: me.pos.x + rng.range(-9, 9), y: me.pos.y + rng.range(-9, 9) });
      const r = rng.next();
      let c: Command;
      if (r < 0.3) c = { t: 'move', x: rng.range(8, MAP_W - 8), y: rng.range(8, MAP_H - 8) };
      else if (r < 0.45) c = { t: 'amove', x: rng.range(8, MAP_W - 8), y: rng.range(8, MAP_H - 8) };
      else if (r < 0.62) {
        const foes = w.units.filter((u) => u.alive && u.team !== me.team);
        c = foes.length ? { t: 'attack', id: rng.pick(foes).id } : { t: 'stop' };
      } else if (r < 0.84) {
        const foes = w.units.filter((u) => u.alive && u.team !== me.team && !u.isStructure);
        const slot = Math.floor(rng.next() * 4);
        c = rng.next() < 0.5 && foes.length ? { t: 'cast', slot, ...near(), id: rng.pick(foes).id } : { t: 'cast', slot, ...near() };
      } else if (r < 0.9) c = { t: 'level', slot: Math.floor(rng.next() * 4) };
      else if (r < 0.93) c = { t: 'sum', idx: Math.floor(rng.next() * 2), ...near() };
      else if (r < 0.97) c = { t: 'buy', item: rng.pick(ITEMS).id };
      else c = { t: 'recall' };
      // Đi qua JSON như khi truyền trên mạng
      const wire = sanitizeCommand(JSON.parse(JSON.stringify(c)));
      if (wire) applyCommand(w, me, wire);
    }
    w.tick(TICK);
    w.fx.length = 0;
    if (w.tickNo % 900 === 0) out(`seed ${seed} tick ${w.tickNo} hash ${w.hash()} units ${w.units.length} kills ${w.teamKills[0]}-${w.teamKills[1]}`);
  }
  out(`seed ${seed} end tick ${w.tickNo} hash ${w.hash()} winner ${w.winner}`);
}
