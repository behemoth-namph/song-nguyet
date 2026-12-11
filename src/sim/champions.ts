// 10 tướng nguyên bản của Song Nguyệt. Mỗi tướng có 4 chiêu (Q W E R).
// Chiêu được mô tả bằng dữ liệu + một hàm cast dùng các khối dựng sẵn của World
// (projectile, area, dash, buff...) nên thêm tướng mới chỉ cần thêm một mục vào đây.

import { Vec, Element } from './types';
import { hypot, sin, cos, atan2 } from './dmath';
import type { World, ProjVis } from './world';
import type { Unit } from './unit';
import type { BuildKind } from './items';

export interface CastTarget {
  point: Vec;
  dir: Vec;
  unit?: Unit;
}

export type AiHint =
  | 'nuke' // gây sát thương lên kẻ địch trong tầm
  | 'ult' // chiêu cuối gây sát thương, dùng khi có cơ hội
  | 'self_aoe' // nổ quanh bản thân
  | 'steroid' // tự cường hoá khi giao tranh
  | 'shield' // tự bảo vệ khi bị đánh
  | 'heal' // hồi máu đồng minh
  | 'ally_shield' // che chắn đồng minh
  | 'gapclose' // áp sát mục tiêu
  | 'escape'; // chỉ dùng để rút lui

export interface AbilityDef {
  name: string;
  icon: string;
  desc: string;
  target: 'dir' | 'point' | 'unit' | 'ally' | 'self';
  range: number;
  width?: number;
  radius?: number;
  cd: number[];
  cost: number[];
  champOnly?: boolean;
  mobility?: boolean;
  /** Chiêu có hồi máu cho đồng minh: máy còn dùng nó để cứu đồng đội chứ không chỉ để gây sát thương. */
  heals?: boolean;
  ai: AiHint;
  cast(w: World, c: Unit, rank: number, t: CastTarget): void;
}

/**
 * Nội tại của tướng: luôn có hiệu lực, không cần bấm. World gọi các hàm dưới đây ở đúng thời điểm;
 * tướng nào không cần hàm nào thì bỏ trống hàm đó.
 */
export interface PassiveDef {
  name: string;
  desc: string;
  /** Mỗi nhịp mô phỏng khi tướng còn sống. */
  tick?(w: World, c: Unit, dt: number): void;
  /** Hệ số nhân sát thương tướng gây lên `t`. */
  amp?(w: World, c: Unit, t: Unit): number;
  /** Chiêu thức trúng mục tiêu (không tính đòn đánh thường và sát thương rỉ theo thời gian). */
  onSpellHit?(w: World, c: Unit, t: Unit): void;
  /** Đòn đánh thường trúng đích. */
  onBasicHit?(w: World, c: Unit, t: Unit): void;
  /** Vừa dùng xong một chiêu. */
  onCast?(w: World, c: Unit, slot: number): void;
  /** Vừa mất máu. */
  onHurt?(w: World, c: Unit): void;
  /** Vừa hạ gục hoặc góp công hạ gục một tướng. */
  onTakedown?(w: World, c: Unit): void;
}

export interface ChampionDef {
  id: string;
  name: string;
  title: string;
  role: string;
  /** Hệ của tướng: quyết định kiểu hiệu ứng hình ảnh của đòn đánh và chiêu thức. */
  element: Element;
  lore: string;
  build: BuildKind;
  color: number;
  accent: number;
  weapon: 'hammer' | 'staff' | 'daggers' | 'bow' | 'moon' | 'gauntlet' | 'crystal' | 'claw' | 'branch' | 'sword';
  ranged: boolean;
  attackShape: ProjVis['shape'];
  hp: [number, number];
  mp: [number, number];
  ad: [number, number];
  armor: [number, number];
  mr: [number, number];
  as: [number, number];
  range: number;
  ms: number;
  hpRegen: number;
  mpRegen: number;
  skillOrder: number[];
  passive: PassiveDef;
  abilities: AbilityDef[];
}

const v = (a: number[], r: number) => a[Math.min(a.length, r) - 1];
const ahead = (c: Unit, dir: Vec, d: number): Vec => ({ x: c.pos.x + dir.x * d, y: c.pos.y + dir.y * d });
const isEpic = (u: Unit) => u.kind === 'monster' && u.radius > 1.5;

// ============================================================ 1. Bàn Sơn — đỡ đòn
const BAN_SON: ChampionDef = {
  id: 'ban_son', name: 'Bàn Sơn', title: 'Vệ Binh Núi Đá', role: 'Đỡ đòn', element: 'earth',
  lore: 'Tảng đá cổ thức giấc để canh giữ thung lũng. Chậm rãi, lì đòn và mở giao tranh bằng những cú va rung chuyển mặt đất.',
  build: 'tank', color: 0x9a8566, accent: 0xffc46b, weapon: 'hammer', ranged: false, attackShape: 'orb',
  hp: [650, 108], mp: [300, 40], ad: [60, 3.4], armor: [38, 4.6], mr: [32, 2.0], as: [0.63, 0.02],
  range: 1.9, ms: 5.4, hpRegen: 2.0, mpRegen: 1.6, skillOrder: [0, 2, 1],
  passive: {
    name: 'Thạch Tâm',
    desc: 'Sau 6 giây không bị tướng địch gây sát thương, Bàn Sơn hồi 1% máu tối đa mỗi giây.',
    tick(w, c, dt) {
      if (w.time - c.champ!.hurtAt >= 6 && c.hp < c.stats.maxHp) c.hp = Math.min(c.stats.maxHp, c.hp + c.stats.maxHp * 0.01 * dt);
    },
  },
  abilities: [
    {
      name: 'Nện Đất', icon: '🪨', target: 'dir', range: 9, width: 1.5, ai: 'nuke',
      desc: 'Tạo sóng chấn động theo đường thẳng, gây sát thương vật lý và làm chậm 35% trong 1.5 giây lên mọi kẻ địch trúng phải.',
      cd: [8, 7.5, 7, 6.5, 6], cost: [45, 50, 55, 60, 65],
      cast(w, c, r, t) {
        const dmg = v([70, 110, 150, 190, 230], r) + c.stats.ad * 0.4 + c.stats.maxHp * 0.04;
        w.projectile({
          owner: c, dir: t.dir, speed: 22, range: 9, radius: 0.75, pierce: true,
          vis: { shape: 'blade', color: 0xd9b36c, size: 0.9, ground: true },
          onHit: (u) => {
            w.damage(c, u, dmg, 'physical');
            w.addBuff(u, { id: 'ban_q', src: c, dur: 1.5, slow: 0.35, fx: 'slow' });
          },
        });
      },
    },
    {
      name: 'Da Đá', icon: '🛡️', target: 'self', range: 0, ai: 'shield',
      desc: 'Hoá da thành đá, nhận lá chắn (theo máu tối đa) trong 4 giây.',
      cd: [14, 13, 12, 11, 10], cost: [60, 60, 60, 60, 60],
      cast(w, c, r) {
        w.addBuff(c, { id: 'ban_w', src: c, dur: 4, shield: v([70, 105, 140, 175, 210], r) + c.stats.maxHp * 0.1, fx: 'shield' });
      },
    },
    {
      name: 'Lăn Đá', icon: '💨', target: 'dir', range: 7, width: 1.6, mobility: true, ai: 'gapclose',
      desc: 'Lao tới theo hướng chỉ định, dừng lại khi va phải kẻ địch đầu tiên, gây sát thương và làm choáng 1 giây.',
      cd: [13, 12, 11, 10, 9], cost: [55, 55, 55, 55, 55],
      cast(w, c, r, t) {
        const dmg = v([60, 95, 130, 165, 200], r) + c.stats.ad * 0.5;
        w.dash(c, ahead(c, t.dir, 7), 20, {
          hitRadius: 0.9,
          onHit: (u) => {
            w.damage(c, u, dmg, 'physical');
            w.addBuff(u, { id: 'ban_e', src: c, dur: 1, stun: true, fx: 'stun' });
            w.burst(c, { ...u.pos }, 1.6, 0xd9b36c);
            return true;
          },
        });
      },
    },
    {
      name: 'Sơn Băng', icon: '🌋', target: 'self', range: 0, radius: 5.5, ai: 'self_aoe',
      desc: 'Sau 0.6 giây, làm sụp mặt đất quanh mình: gây sát thương phép lớn và làm choáng mọi kẻ địch trong vùng.',
      cd: [110, 95, 80], cost: [100, 100, 100],
      cast(w, c, r) {
        const dmg = v([200, 325, 450], r) + c.stats.maxHp * 0.06;
        const stun = v([1.25, 1.5, 1.75], r);
        w.area({
          owner: c, pos: c.pos, follow: c, radius: 5.5, delay: 0.6, vis: { color: 0xe0a94f, style: 'blast', power: 2 },
          onTick: (list) => {
            for (const u of list) {
              w.damage(c, u, dmg, 'magic');
              w.addBuff(u, { id: 'ban_r', src: c, dur: stun, stun: true, fx: 'stun' });
            }
          },
        });
      },
    },
  ],
};

// ============================================================ 2. Hỏa Ly — pháp sư lửa
const HOA_LY: ChampionDef = {
  id: 'hoa_ly', name: 'Hỏa Ly', title: 'Hồ Ly Tro Tàn', role: 'Pháp sư', element: 'fire',
  lore: 'Hồ ly sinh ra từ đống tro của một ngôi đền cháy. Dồn sát thương cực mạnh từ xa nhưng mỏng manh khi bị áp sát.',
  build: 'mage', color: 0xe2572b, accent: 0xffd166, weapon: 'staff', ranged: true, attackShape: 'orb',
  hp: [540, 92], mp: [420, 30], ad: [52, 3], armor: [21, 4], mr: [30, 1.3], as: [0.63, 0.015],
  range: 6.4, ms: 5.3, hpRegen: 1.2, mpRegen: 2.4, skillOrder: [0, 1, 2],
  passive: {
    name: 'Tàn Tro',
    desc: 'Chiêu thức của Hỏa Ly thiêu đốt mục tiêu trong 3 giây: tướng địch mất thêm 3% máu tối đa, lính và quái mất thêm một lượng nhỏ theo cấp.',
    onSpellHit(w, c, t) {
      const total = t.champ ? t.stats.maxHp * 0.03 : 8 + 3 * c.champ!.level;
      w.addBuff(t, { id: 'hoa_p', src: c, dur: 3, dot: { dps: total / 3, type: 'magic' }, fx: 'burn' });
    },
  },
  abilities: [
    {
      name: 'Hỏa Cầu', icon: '🔥', target: 'dir', range: 12, width: 1.0, ai: 'nuke',
      desc: 'Ném cầu lửa, phát nổ khi chạm kẻ địch đầu tiên và gây sát thương phép lên vùng nhỏ xung quanh.',
      cd: [7, 6.5, 6, 5.5, 5], cost: [50, 55, 60, 65, 70],
      cast(w, c, r, t) {
        const dmg = v([75, 115, 155, 195, 235], r) + c.stats.ap * 0.7;
        w.projectile({
          owner: c, dir: t.dir, speed: 20, range: 12, radius: 0.5, vis: { shape: 'orb', color: 0xff7a2f, size: 0.5 },
          onHit: (_u, p) => {
            w.burst(c, { ...p.pos }, 2.5, 0xff7a2f);
            for (const e of w.enemiesIn(c.team, p.pos, 2.5)) w.damage(c, e, dmg, 'magic');
          },
        });
      },
    },
    {
      name: 'Trụ Lửa', icon: '☄️', target: 'point', range: 10, radius: 2.6, ai: 'nuke',
      desc: 'Sau 0.65 giây, một cột lửa phun lên tại vị trí chỉ định, gây sát thương phép.',
      cd: [10, 9.5, 9, 8.5, 8], cost: [70, 75, 80, 85, 90],
      cast(w, c, r, t) {
        const dmg = v([90, 140, 190, 240, 290], r) + c.stats.ap * 0.8;
        w.area({
          owner: c, pos: t.point, radius: 2.6, delay: 0.65, vis: { color: 0xff5a1f, style: 'blast' },
          onTick: (list) => list.forEach((u) => w.damage(c, u, dmg, 'magic')),
        });
      },
    },
    {
      name: 'Bước Tro', icon: '🦊', target: 'point', range: 5.5, mobility: true, ai: 'escape',
      desc: 'Dịch chuyển tức thời tới vị trí chỉ định, để lại đám tro cháy ở chỗ cũ gây sát thương phép theo thời gian.',
      cd: [18, 16.5, 15, 13.5, 12], cost: [60, 60, 60, 60, 60],
      cast(w, c, r, t) {
        const dmg = v([20, 30, 40, 50, 60], r) + c.stats.ap * 0.15;
        w.area({
          owner: c, pos: c.pos, radius: 2.5, duration: 2.5, interval: 0.5, vis: { color: 0xff7a2f, style: 'field' },
          onTick: (list) => list.forEach((u) => w.damage(c, u, dmg, 'magic')),
        });
        w.blink(c, t.point, 0xff9a4f);
      },
    },
    {
      name: 'Thiên Thạch', icon: '🌠', target: 'point', range: 11, radius: 4.5, ai: 'ult',
      desc: 'Gọi thiên thạch rơi xuống sau 1.1 giây, gây sát thương phép cực lớn và để lại mặt đất cháy trong 3 giây.',
      cd: [100, 85, 70], cost: [100, 100, 100],
      cast(w, c, r, t) {
        const dmg = v([250, 400, 550], r) + c.stats.ap * 0.9;
        const burn = v([30, 45, 60], r) + c.stats.ap * 0.1;
        const pos = { ...t.point };
        w.area({
          owner: c, pos, radius: 4.5, delay: 1.1, vis: { color: 0xff3d00, style: 'blast', power: 2 },
          onTick: (list) => {
            list.forEach((u) => w.damage(c, u, dmg, 'magic'));
            w.area({
              owner: c, pos, radius: 4.5, duration: 3, interval: 0.5, vis: { color: 0xff5a1f, style: 'field' },
              onTick: (l2) => l2.forEach((u) => w.damage(c, u, burn, 'magic')),
            });
          },
        });
      },
    },
  ],
};

// ============================================================ 3. Vô Ảnh — sát thủ
const VO_ANH: ChampionDef = {
  id: 'vo_anh', name: 'Vô Ảnh', title: 'Lưỡi Dao Không Bóng', role: 'Sát thủ', element: 'shadow',
  lore: 'Kẻ săn tiền thưởng không ai nhớ mặt. Lướt vào, kết liễu mục tiêu yếu máu rồi biến mất.',
  build: 'assassin', color: 0x5b4b8a, accent: 0xc77dff, weapon: 'daggers', ranged: false, attackShape: 'blade',
  hp: [605, 102], mp: [320, 35], ad: [67, 3.7], armor: [31, 4.2], mr: [32, 2], as: [0.69, 0.03],
  range: 1.8, ms: 5.7, hpRegen: 1.6, mpRegen: 1.8, skillOrder: [0, 2, 1],
  passive: {
    name: 'Kết Liễu',
    desc: 'Vô Ảnh gây thêm 15% sát thương lên tướng còn dưới 40% máu.',
    amp: (_w, _c, t) => (t.champ && t.hp < t.stats.maxHp * 0.4 ? 1.15 : 1),
  },
  abilities: [
    {
      name: 'Tam Tiêu', icon: '🗡️', target: 'dir', range: 9, width: 3.2, ai: 'nuke',
      desc: 'Phóng 3 phi tiêu xoè hình quạt. Mỗi phi tiêu gây sát thương vật lý; phi tiêu thứ hai trở đi trúng cùng mục tiêu chỉ gây 35%.',
      cd: [7, 6.5, 6, 5.5, 5], cost: [40, 45, 50, 55, 60],
      cast(w, c, r, t) {
        const dmg = v([55, 80, 105, 130, 155], r) + c.stats.ad * 0.45;
        const seen = new Set<number>();
        const base = atan2(t.dir.y, t.dir.x);
        for (const off of [-0.2, 0, 0.2]) {
          const a = base + off;
          w.projectile({
            owner: c, dir: { x: cos(a), y: sin(a) }, speed: 26, range: 9, radius: 0.4,
            vis: { shape: 'blade', color: 0xc77dff, size: 0.45 },
            onHit: (u) => {
              w.damage(c, u, seen.has(u.id) ? dmg * 0.35 : dmg, 'physical');
              seen.add(u.id);
            },
          });
        }
      },
    },
    {
      name: 'Ẩn Bộ', icon: '👣', target: 'self', range: 0, ai: 'steroid',
      desc: 'Tăng tốc chạy và tốc đánh trong 4 giây. Đòn đánh kế tiếp trong 4 giây gây thêm sát thương vật lý.',
      cd: [14, 13, 12, 11, 10], cost: [50, 50, 50, 50, 50],
      cast(w, c, r) {
        const bonus = v([40, 65, 90, 115, 140], r) + c.stats.ad * 0.4;
        w.addBuff(c, { id: 'vo_w', src: c, dur: 4, mods: { msPct: v([0.3, 0.35, 0.4, 0.45, 0.5], r), asPct: v([0.2, 0.25, 0.3, 0.35, 0.4], r) }, fx: 'haste' });
        c.empower = { until: w.time + 4, fn: (u) => w.damage(c, u, bonus, 'physical') };
      },
    },
    {
      name: 'Ảnh Bộ', icon: '🌀', target: 'point', range: 6, radius: 2, mobility: true, ai: 'gapclose',
      desc: 'Dịch chuyển tức thời tới vị trí chỉ định và chém mọi kẻ địch xung quanh điểm đến.',
      cd: [16, 14.5, 13, 11.5, 10], cost: [50, 50, 50, 50, 50],
      cast(w, c, r, t) {
        const dmg = v([50, 80, 110, 140, 170], r) + c.stats.ad * 0.4;
        w.blink(c, t.point, 0xc77dff);
        w.burst(c, { ...c.pos }, 2, 0xc77dff);
        for (const u of w.enemiesIn(c.team, c.pos, 2)) w.damage(c, u, dmg, 'physical');
      },
    },
    {
      name: 'Đoạt Mệnh', icon: '💀', target: 'unit', range: 7, champOnly: true, mobility: true, ai: 'ult',
      desc: 'Lao tới một tướng địch và ra đòn kết liễu: sát thương vật lý cộng 25% máu đã mất của mục tiêu. Nếu hạ gục, hoàn 60% thời gian hồi.',
      cd: [90, 75, 60], cost: [100, 100, 100],
      cast(w, c, r, t) {
        const u = t.unit!;
        const base = v([150, 250, 350], r) + c.stats.ad * 0.8;
        w.dash(c, { x: u.pos.x - t.dir.x * 1.3, y: u.pos.y - t.dir.y * 1.3 }, 40, {
          onEnd: () => {
            if (!u.alive || hypot(u.pos.x - c.pos.x, u.pos.y - c.pos.y) > 5) return;
            w.burst(c, { ...u.pos }, 1.8, 0xc77dff);
            w.damage(c, u, base + (u.stats.maxHp - u.hp) * 0.25, 'physical');
            if (!u.alive) c.champ!.cds[3] *= 0.4;
            else w.orderAttack(c, u);
          },
        });
      },
    },
  ],
};

// ============================================================ 4. Phong Linh — xạ thủ
const PHONG_LINH: ChampionDef = {
  id: 'phong_linh', name: 'Phong Linh', title: 'Cung Thủ Gió Ngàn', role: 'Xạ thủ', element: 'wind',
  lore: 'Cô gái chăn gió vùng cao nguyên. Sát thương đòn đánh thường tăng dần và trở thành mối đe doạ lớn nhất cuối trận.',
  build: 'marksman', color: 0x3fb68b, accent: 0xd8ffe9, weapon: 'bow', ranged: true, attackShape: 'arrow',
  hp: [560, 95], mp: [300, 35], ad: [61, 3.2], armor: [24, 4.2], mr: [30, 1.3], as: [0.68, 0.035],
  range: 7.0, ms: 5.4, hpRegen: 1.3, mpRegen: 1.7, skillOrder: [0, 1, 2],
  passive: {
    name: 'Gió Dồn',
    desc: 'Mỗi đòn đánh thường trúng đích tăng 4% tốc đánh trong 3 giây, cộng dồn tối đa 5 lần.',
    onBasicHit(w, c) {
      const old = c.buffs.find((b) => b.id === 'phong_p');
      const stacks = Math.min(5, (old?.stacks ?? 0) + 1);
      w.addBuff(c, { id: 'phong_p', src: c, dur: 3, stacks, mods: { asPct: 0.04 * stacks } });
    },
  },
  abilities: [
    {
      name: 'Xuyên Phong Tiễn', icon: '🏹', target: 'dir', range: 14, width: 0.9, ai: 'nuke',
      desc: 'Bắn mũi tên xuyên qua mọi kẻ địch trên đường bay. Sát thương giảm 15% sau mỗi mục tiêu (tối thiểu 40%).',
      cd: [8, 7.5, 7, 6.5, 6], cost: [50, 55, 60, 65, 70],
      cast(w, c, r, t) {
        const dmg = v([60, 100, 140, 180, 220], r) + c.stats.ad * 1.0;
        let n = 0;
        w.projectile({
          owner: c, dir: t.dir, speed: 28, range: 14, radius: 0.45, pierce: true,
          vis: { shape: 'arrow', color: 0x8dffc8, size: 0.6 },
          onHit: (u) => w.damage(c, u, dmg * Math.max(0.4, 1 - 0.15 * n++), 'physical'),
        });
      },
    },
    {
      name: 'Thuận Phong', icon: '🍃', target: 'self', range: 0, ai: 'steroid',
      desc: 'Trong 5 giây, tăng mạnh tốc độ đánh và 15% tốc chạy.',
      cd: [16, 15, 14, 13, 12], cost: [50, 50, 50, 50, 50],
      cast(w, c, r) {
        w.addBuff(c, { id: 'phong_w', src: c, dur: 5, mods: { asPct: v([0.3, 0.4, 0.5, 0.6, 0.7], r), msPct: 0.15 }, fx: 'haste' });
      },
    },
    {
      name: 'Lộn Gió', icon: '🌬️', target: 'dir', range: 4.5, mobility: true, ai: 'escape',
      desc: 'Lướt một đoạn ngắn theo hướng chỉ định. Đòn đánh kế tiếp gây thêm sát thương.',
      cd: [14, 12.5, 11, 9.5, 8], cost: [40, 40, 40, 40, 40],
      cast(w, c, r, t) {
        const bonus = v([30, 50, 70, 90, 110], r) + c.stats.ad * 0.3;
        w.dash(c, ahead(c, t.dir, 4.5), 22);
        c.empower = { until: w.time + 4, fn: (u) => w.damage(c, u, bonus, 'physical') };
        c.attackCd = 0;
      },
    },
    {
      name: 'Bão Tiễn', icon: '🌪️', target: 'point', range: 11, radius: 4.5, ai: 'ult',
      desc: 'Trút mưa tên xuống một vùng trong 3 giây, liên tục gây sát thương vật lý và làm chậm 30%.',
      cd: [90, 80, 70], cost: [100, 100, 100],
      cast(w, c, r, t) {
        const dmg = v([35, 55, 75], r) + c.stats.ad * 0.25;
        w.area({
          owner: c, pos: t.point, radius: 4.5, duration: 3, interval: 0.5, vis: { color: 0x8dffc8, style: 'storm' },
          onTick: (list) => {
            for (const u of list) {
              w.damage(c, u, dmg, 'physical');
              w.addBuff(u, { id: 'phong_r', src: c, dur: 0.8, slow: 0.3, fx: 'slow' });
            }
          },
        });
      },
    },
  ],
};

// ============================================================ 5. Nguyệt Tâm — hỗ trợ
const NGUYET_TAM: ChampionDef = {
  id: 'nguyet_tam', name: 'Nguyệt Tâm', title: 'Nữ Tu Ánh Trăng', role: 'Hỗ trợ', element: 'moon',
  lore: 'Người giữ ngọn đèn của đền Song Nguyệt. Hồi máu, che chắn đồng đội và trói chân kẻ địch lao vào.',
  build: 'support', color: 0x8fb8ff, accent: 0xfdf6c9, weapon: 'moon', ranged: true, attackShape: 'orb',
  hp: [545, 90], mp: [400, 45], ad: [54, 3.2], armor: [23, 4.2], mr: [30, 1.3], as: [0.65, 0.024],
  range: 6.3, ms: 5.4, hpRegen: 1.3, mpRegen: 2.8, skillOrder: [0, 2, 1],
  passive: {
    name: 'Trăng Chở Che',
    desc: 'Tướng đồng minh đứng trong tầm 8 quanh Nguyệt Tâm hồi 0.8% máu tối đa mỗi giây; bản thân cô hồi một nửa mức đó.',
    tick(w, c, dt) {
      for (const a of w.champions) {
        if (!a.alive || a.team !== c.team || a.hp >= a.stats.maxHp) continue;
        if (a !== c && hypot(a.pos.x - c.pos.x, a.pos.y - c.pos.y) > 8) continue;
        a.hp = Math.min(a.stats.maxHp, a.hp + a.stats.maxHp * (a === c ? 0.004 : 0.008) * dt);
      }
    },
  },
  abilities: [
    {
      name: 'Ánh Trăng', icon: '🌙', target: 'ally', range: 9, ai: 'heal',
      desc: 'Hồi máu cho một tướng đồng minh (hoặc bản thân nếu không chọn ai). Ánh trăng phản chiếu sang kẻ địch gần người được hồi nhất (ưu tiên tướng, trong tầm 6), gây sát thương phép bằng 70% lượng hồi.',
      cd: [8, 7.5, 7, 6.5, 6], cost: [60, 65, 70, 75, 80],
      cast(w, c, r, t) {
        const u = t.unit ?? c;
        const amount = v([80, 125, 170, 215, 260], r) + c.stats.ap * 0.55;
        w.heal(c, u, amount);
        w.ringFx(c, { ...u.pos }, 1.8, 0xfdf6c9);
        if (u !== c) w.bolt(c, { ...c.pos }, { ...u.pos }, 0xfdf6c9);
        // Phản chiếu: kẻ địch gần người được hồi nhất, tướng trước rồi mới tới lính / quái
        let foe: Unit | null = null;
        let best = Infinity;
        for (const e of w.enemiesIn(c.team, u.pos, 6)) {
          const d = hypot(e.pos.x - u.pos.x, e.pos.y - u.pos.y) + (e.kind === 'champion' ? 0 : 100);
          if (d < best) {
            best = d;
            foe = e;
          }
        }
        if (foe) {
          w.bolt(c, { ...u.pos }, { ...foe.pos }, 0xbcd4ff);
          w.damage(c, foe, amount * 0.7, 'magic');
        }
      },
    },
    {
      name: 'Xích Nguyệt', icon: '⛓️', target: 'dir', range: 11, width: 1.2, ai: 'nuke',
      desc: 'Phóng một dải sáng, gây sát thương phép và trói chân kẻ địch đầu tiên trúng phải.',
      cd: [10, 9.5, 9, 8.5, 8], cost: [60, 60, 60, 60, 60],
      cast(w, c, r, t) {
        const dmg = v([80, 125, 170, 215, 260], r) + c.stats.ap * 0.7;
        const root = v([1.2, 1.4, 1.6, 1.8, 2.0], r);
        w.projectile({
          owner: c, dir: t.dir, speed: 20, range: 11, radius: 0.6, vis: { shape: 'shard', color: 0xbcd4ff, size: 0.55 },
          onHit: (u) => {
            w.damage(c, u, dmg, 'magic');
            w.addBuff(u, { id: 'nguyet_w', src: c, dur: root, root: true, fx: 'root' });
          },
        });
      },
    },
    {
      name: 'Hộ Nguyệt', icon: '✨', target: 'ally', range: 9, ai: 'ally_shield',
      desc: 'Tạo lá chắn cho một tướng đồng minh trong 3 giây và tăng 25% tốc chạy trong 2 giây.',
      cd: [11, 10, 9, 8, 7], cost: [60, 60, 60, 60, 60],
      cast(w, c, r, t) {
        const u = t.unit ?? c;
        w.addBuff(u, { id: 'nguyet_e', src: c, dur: 3, shield: v([80, 120, 160, 200, 240], r) + c.stats.ap * 0.45, fx: 'shield' });
        w.addBuff(u, { id: 'nguyet_e_ms', src: c, dur: 2, mods: { msPct: 0.25 }, fx: 'haste' });
      },
    },
    {
      name: 'Trăng Tròn', icon: '🌕', target: 'self', range: 0, radius: 7, ai: 'self_aoe', heals: true,
      desc: 'Toả ánh trăng quanh mình: hồi máu mạnh cho mọi tướng đồng minh, gây sát thương phép và làm chậm 40% kẻ địch trong vùng.',
      cd: [100, 85, 70], cost: [100, 100, 100],
      cast(w, c, r) {
        const heal = v([150, 250, 350], r) + c.stats.ap * 0.6;
        const dmg = v([150, 225, 300], r) + c.stats.ap * 0.6;
        w.burst(c, { ...c.pos }, 7, 0xfdf6c9);
        for (const a of w.alliesIn(c.team, c.pos, 7, true)) w.heal(c, a, heal);
        for (const e of w.enemiesIn(c.team, c.pos, 7)) {
          w.damage(c, e, dmg, 'magic');
          w.addBuff(e, { id: 'nguyet_r', src: c, dur: 1.5, slow: 0.4, fx: 'slow' });
        }
      },
    },
  ],
};

// ============================================================ 6. Lôi Chấn — đấu sĩ
const LOI_CHAN: ChampionDef = {
  id: 'loi_chan', name: 'Lôi Chấn', title: 'Quyền Sư Sấm Sét', role: 'Đấu sĩ', element: 'storm',
  lore: 'Võ sư tu luyện trên đỉnh núi bão. Bám đuổi dai dẳng và càng đánh lâu càng nguy hiểm.',
  build: 'fighter', color: 0x2f6fd6, accent: 0xfff06a, weapon: 'gauntlet', ranged: false, attackShape: 'bolt',
  hp: [660, 112], mp: [300, 40], ad: [64, 3.5], armor: [37, 4.6], mr: [33, 2.1], as: [0.67, 0.028],
  range: 1.9, ms: 5.6, hpRegen: 1.8, mpRegen: 1.7, skillOrder: [0, 2, 1],
  passive: {
    name: 'Tĩnh Điện',
    desc: 'Cứ mỗi đòn đánh thường thứ ba, Lôi Chấn phóng điện gây thêm 25 (+7 mỗi cấp) (+30% SMPT) sát thương phép và hồi cho bản thân đúng bằng lượng đó.',
    onBasicHit(w, c, t) {
      const s = c.champ!;
      if (++s.pCount < 3) return;
      s.pCount = 0;
      const amount = 25 + 7 * s.level + c.stats.ap * 0.3;
      w.bolt(c, { ...c.pos }, { ...t.pos }, 0xfff06a);
      w.damage(c, t, amount, 'magic');
      w.heal(c, c, amount);
    },
  },
  abilities: [
    {
      name: 'Lôi Quyền', icon: '⚡', target: 'self', range: 0, ai: 'steroid',
      desc: 'Cường hoá đòn đánh kế tiếp: gây thêm sát thương và phóng sét lan sang 2 kẻ địch gần đó. Làm mới đòn đánh.',
      cd: [6, 5.5, 5, 4.5, 4], cost: [30, 30, 30, 30, 30],
      cast(w, c, r) {
        const bonus = v([30, 55, 80, 105, 130], r) + c.stats.ad * 0.5;
        const chain = v([30, 50, 70, 90, 110], r) + c.stats.ad * 0.3;
        c.attackCd = 0;
        c.empower = {
          until: w.time + 5,
          fn: (u) => {
            w.damage(c, u, bonus, 'physical');
            const others = w.enemiesIn(c.team, u.pos, 4).filter((e) => e !== u).slice(0, 2);
            for (const e of others) {
              w.bolt(c, { ...u.pos }, { ...e.pos }, 0xfff06a);
              w.damage(c, e, chain, 'magic');
            }
          },
        };
      },
    },
    {
      name: 'Sấm Rền', icon: '🌩️', target: 'self', range: 0, radius: 4, ai: 'self_aoe',
      desc: 'Dậm đất tạo sấm nổ quanh mình, gây sát thương phép và làm chậm kẻ địch trong 2 giây. Điện trường còn che cho Lôi Chấn một lá chắn trong 3 giây.',
      cd: [9, 8.5, 8, 7.5, 7], cost: [50, 50, 50, 50, 50],
      cast(w, c, r) {
        const dmg = v([60, 95, 130, 165, 200], r) + c.stats.ad * 0.5;
        const slow = v([0.3, 0.35, 0.4, 0.45, 0.5], r);
        w.burst(c, { ...c.pos }, 4, 0xfff06a);
        w.addBuff(c, { id: 'loi_w_shield', src: c, dur: 3, shield: v([60, 90, 120, 150, 180], r) + c.stats.maxHp * 0.08, fx: 'shield' });
        for (const u of w.enemiesIn(c.team, c.pos, 4)) {
          w.damage(c, u, dmg, 'magic');
          w.addBuff(u, { id: 'loi_w', src: c, dur: 2, slow, fx: 'slow' });
        }
      },
    },
    {
      name: 'Lôi Bộ', icon: '🥊', target: 'unit', range: 6.5, mobility: true, ai: 'gapclose',
      desc: 'Phóng tới một kẻ địch và gây sát thương vật lý.',
      cd: [12, 11, 10, 9, 8], cost: [45, 45, 45, 45, 45],
      cast(w, c, r, t) {
        const u = t.unit!;
        const dmg = v([50, 80, 110, 140, 170], r) + c.stats.ad * 0.5;
        const gap = u.radius + c.radius + 0.2;
        w.dash(c, { x: u.pos.x - t.dir.x * gap, y: u.pos.y - t.dir.y * gap }, 26, {
          onEnd: () => {
            if (!u.alive || hypot(u.pos.x - c.pos.x, u.pos.y - c.pos.y) > 4.5) return;
            w.burst(c, { ...u.pos }, 1.4, 0xfff06a);
            w.damage(c, u, dmg, 'physical');
            if (u.alive) w.orderAttack(c, u);
          },
        });
      },
    },
    {
      name: 'Lôi Thần Giáng', icon: '🌀', target: 'self', range: 0, radius: 5, ai: 'steroid',
      desc: 'Hoá thân lôi thần trong 8 giây: tăng công vật lý, giáp, kháng phép và hút máu, mỗi giây sét đánh ngẫu nhiên một kẻ địch gần đó.',
      cd: [100, 90, 80], cost: [100, 100, 100],
      cast(w, c, r) {
        const dmg = v([40, 65, 90], r) + c.stats.ad * 0.25;
        w.addBuff(c, {
          id: 'loi_r', src: c, dur: 8, fx: 'rage',
          mods: { ad: v([30, 50, 70], r), lifesteal: v([0.15, 0.2, 0.25], r), armor: v([20, 35, 50], r), mr: v([20, 35, 50], r) },
        });
        w.area({
          owner: c, pos: c.pos, follow: c, radius: 5, duration: 8, interval: 1, vis: { color: 0xfff06a, style: 'storm' },
          onTick: (list) => {
            if (list.length === 0) return;
            const champs = list.filter((u) => u.kind === 'champion');
            const u = w.rng.pick(champs.length ? champs : list);
            w.bolt(c, { ...c.pos }, { ...u.pos }, 0xfff06a);
            w.damage(c, u, dmg, 'magic');
          },
        });
      },
    },
  ],
};

// ============================================================ 7. Tuyết Cơ — pháp sư khống chế
const TUYET_CO: ChampionDef = {
  id: 'tuyet_co', name: 'Tuyết Cơ', title: 'Nữ Chúa Sương Giá', role: 'Pháp sư khống chế', element: 'ice',
  lore: 'Nàng công chúa bị lưu đày lên vùng băng vĩnh cửu. Kiểm soát giao tranh bằng làm chậm, trói chân và một cơn bão tuyết.',
  build: 'mage', color: 0x69c9e8, accent: 0xffffff, weapon: 'crystal', ranged: true, attackShape: 'shard',
  hp: [545, 90], mp: [430, 30], ad: [53, 3], armor: [21, 4], mr: [30, 1.3], as: [0.63, 0.015],
  range: 6.5, ms: 5.3, hpRegen: 1.2, mpRegen: 2.4, skillOrder: [0, 2, 1],
  passive: {
    name: 'Giá Buốt',
    desc: 'Tuyết Cơ gây thêm 15% sát thương lên mục tiêu đang bị làm chậm, trói chân hoặc choáng.',
    amp: (_w, _c, t) => (t.buffs.some((b) => b.slow || b.root || b.stun) ? 1.15 : 1),
  },
  abilities: [
    {
      name: 'Băng Tiễn', icon: '❄️', target: 'dir', range: 12, width: 1.0, ai: 'nuke',
      desc: 'Bắn mảnh băng gây sát thương phép và làm chậm kẻ địch đầu tiên trúng phải trong 2 giây.',
      cd: [7, 6.5, 6, 5.5, 5], cost: [50, 55, 60, 65, 70],
      cast(w, c, r, t) {
        const dmg = v([85, 130, 175, 220, 265], r) + c.stats.ap * 0.75;
        const slow = v([0.3, 0.35, 0.4, 0.45, 0.5], r);
        w.projectile({
          owner: c, dir: t.dir, speed: 19, range: 12, radius: 0.5, vis: { shape: 'shard', color: 0xa8ecff, size: 0.55 },
          onHit: (u) => {
            w.damage(c, u, dmg, 'magic');
            w.addBuff(u, { id: 'tuyet_q', src: c, dur: 2, slow, fx: 'slow' });
          },
        });
      },
    },
    {
      name: 'Băng Địa', icon: '🧊', target: 'point', range: 10, radius: 3.2, ai: 'nuke',
      desc: 'Đóng băng một vùng đất trong 3 giây, liên tục gây sát thương phép và làm chậm 30%.',
      cd: [13, 12, 11, 10, 9], cost: [70, 70, 70, 70, 70],
      cast(w, c, r, t) {
        const dmg = v([24, 36, 48, 60, 72], r) + c.stats.ap * 0.14;
        w.area({
          owner: c, pos: t.point, radius: 3.2, duration: 3, interval: 0.5, vis: { color: 0xa8ecff, style: 'field' },
          onTick: (list) => {
            for (const u of list) {
              w.damage(c, u, dmg, 'magic');
              w.addBuff(u, { id: 'tuyet_w', src: c, dur: 0.75, slow: 0.3, fx: 'slow' });
            }
          },
        });
      },
    },
    {
      name: 'Phong Ấn Băng', icon: '🔒', target: 'unit', range: 8, ai: 'nuke',
      desc: 'Đóng băng chân một kẻ địch: gây sát thương phép và trói chân.',
      cd: [14, 13, 12, 11, 10], cost: [65, 65, 65, 65, 65],
      cast(w, c, r, t) {
        const u = t.unit!;
        w.bolt(c, { ...c.pos }, { ...u.pos }, 0xa8ecff);
        w.damage(c, u, v([60, 95, 130, 165, 200], r) + c.stats.ap * 0.5, 'magic');
        w.addBuff(u, { id: 'tuyet_e', src: c, dur: v([1.0, 1.2, 1.4, 1.6, 1.8], r), root: true, fx: 'root' });
      },
    },
    {
      name: 'Bão Tuyết', icon: '🌨️', target: 'point', range: 10, radius: 5, ai: 'ult',
      desc: 'Gọi bão tuyết trong 4 giây: gây sát thương phép và làm chậm 40%. Khi bão tan, kẻ địch còn trong vùng bị đóng băng (choáng) 1.25 giây.',
      cd: [110, 95, 80], cost: [100, 100, 100],
      cast(w, c, r, t) {
        const dmg = v([40, 60, 80], r) + c.stats.ap * 0.15;
        const end = v([100, 150, 200], r) + c.stats.ap * 0.4;
        w.area({
          owner: c, pos: t.point, radius: 5, duration: 4, interval: 0.5, vis: { color: 0xd6f6ff, style: 'storm' },
          onTick: (list) => {
            for (const u of list) {
              w.damage(c, u, dmg, 'magic');
              w.addBuff(u, { id: 'tuyet_r', src: c, dur: 0.75, slow: 0.4, fx: 'slow' });
            }
          },
          onEnd: (list, a) => {
            w.burst(c, { ...a.pos }, 5, 0xd6f6ff);
            for (const u of list) {
              w.damage(c, u, end, 'magic');
              w.addBuff(u, { id: 'tuyet_r_stun', src: c, dur: 1.25, stun: true, fx: 'stun' });
            }
          },
        });
      },
    },
  ],
};

// ============================================================ 8. Cơ Giáp — tiên phong
const CO_GIAP: ChampionDef = {
  id: 'co_giap', name: 'Cơ Giáp', title: 'Cỗ Máy Canh Cổng', role: 'Tiên phong', element: 'tech',
  lore: 'Cỗ máy hơi nước bị bỏ quên dưới hầm mỏ. Kéo kẻ địch ra khỏi vị trí và gom cả đội hình lại cho đồng đội dứt điểm.',
  build: 'tank', color: 0xb5722f, accent: 0x6ff7e8, weapon: 'claw', ranged: false, attackShape: 'orb',
  hp: [640, 106], mp: [290, 40], ad: [61, 3.5], armor: [40, 4.6], mr: [32, 2], as: [0.62, 0.02],
  range: 1.9, ms: 5.4, hpRegen: 2.0, mpRegen: 1.6, skillOrder: [0, 2, 1],
  passive: {
    name: 'Lõi Dự Phòng',
    desc: 'Khi máu tụt dưới 30%, Cơ Giáp bật lá chắn bằng 20% máu tối đa trong 5 giây. Hồi lại sau 60 giây.',
    onHurt(w, c) {
      const s = c.champ!;
      if (c.hp >= c.stats.maxHp * 0.3 || w.time < s.pReady) return;
      s.pReady = w.time + 60;
      w.addBuff(c, { id: 'co_p', src: c, dur: 5, shield: c.stats.maxHp * 0.2, fx: 'shield' });
      w.ringFx(c, { ...c.pos }, 2.2, 0x6ff7e8);
    },
  },
  abilities: [
    {
      name: 'Móc Xích', icon: '🪝', target: 'dir', range: 11, width: 1.2, ai: 'nuke',
      desc: 'Bắn móc xích, kéo kẻ địch đầu tiên trúng phải về phía mình, gây sát thương phép và làm choáng nhẹ.',
      cd: [16, 15, 14, 13, 12], cost: [70, 70, 70, 70, 70],
      cast(w, c, r, t) {
        const dmg = v([70, 115, 160, 205, 250], r) + c.stats.ad * 0.5 + c.stats.maxHp * 0.03;
        w.projectile({
          owner: c, dir: t.dir, speed: 24, range: 11, radius: 0.6, vis: { shape: 'hook', color: 0x6ff7e8, size: 0.55 },
          onHit: (u) => {
            w.damage(c, u, dmg, 'magic');
            if (!u.alive) return;
            w.bolt(c, { ...c.pos }, { ...u.pos }, 0x6ff7e8);
            if (!isEpic(u)) {
              w.dash(u, ahead(c, t.dir, 1.6), 30, { forced: true });
              w.addBuff(u, { id: 'co_q', src: c, dur: 0.6, stun: true, fx: 'stun' });
            }
          },
        });
      },
    },
    {
      name: 'Giáp Năng Lượng', icon: '🔋', target: 'self', range: 0, ai: 'shield',
      desc: 'Kích hoạt lớp giáp năng lượng: tăng giáp và kháng phép trong 4 giây, tăng 20% tốc chạy.',
      cd: [14, 13, 12, 11, 10], cost: [50, 50, 50, 50, 50],
      cast(w, c, r) {
        const amt = v([25, 35, 45, 55, 65], r);
        w.addBuff(c, { id: 'co_w', src: c, dur: 4, mods: { armor: amt, mr: amt, msPct: 0.2 }, fx: 'guard' });
      },
    },
    {
      name: 'Pháo Chấn', icon: '💣', target: 'point', range: 8, radius: 2.5, ai: 'nuke',
      desc: 'Bắn một quả pháo rơi sau 0.5 giây, gây sát thương vật lý và làm choáng 0.75 giây.',
      cd: [11, 10.5, 10, 9.5, 9], cost: [55, 55, 55, 55, 55],
      cast(w, c, r, t) {
        const dmg = v([70, 105, 140, 175, 210], r) + c.stats.ad * 0.5;
        w.area({
          owner: c, pos: t.point, radius: 2.5, delay: 0.5, vis: { color: 0x6ff7e8, style: 'blast' },
          onTick: (list) => {
            for (const u of list) {
              w.damage(c, u, dmg, 'physical');
              w.addBuff(u, { id: 'co_e', src: c, dur: 0.75, stun: true, fx: 'stun' });
            }
          },
        });
      },
    },
    {
      name: 'Hố Trọng Lực', icon: '🕳️', target: 'point', range: 7, radius: 5, ai: 'ult',
      desc: 'Mở một hố trọng lực sau 0.4 giây: hút mọi kẻ địch trong vùng vào tâm, gây sát thương phép và làm chậm 40%.',
      cd: [120, 105, 90], cost: [100, 100, 100],
      cast(w, c, r, t) {
        const dmg = v([150, 250, 350], r) + c.stats.maxHp * 0.05;
        w.area({
          owner: c, pos: t.point, radius: 5, delay: 0.4, vis: { color: 0x8a6fff, style: 'blast', el: 'void', power: 2 },
          onTick: (list, a) => {
            for (const u of list) {
              w.damage(c, u, dmg, 'magic');
              if (!u.alive) continue;
              w.addBuff(u, { id: 'co_r', src: c, dur: 1.5, slow: 0.4, fx: 'slow' });
              if (!isEpic(u)) {
                const ang = w.rng.range(0, Math.PI * 2);
                w.dash(u, { x: a.pos.x + cos(ang) * 0.8, y: a.pos.y + sin(ang) * 0.8 }, 16, { forced: true });
              }
            }
          },
        });
      },
    },
  ],
};

// ============================================================ 9. Mộc Linh — hỗ trợ / pháp sư
const MOC_LINH: ChampionDef = {
  id: 'moc_linh', name: 'Mộc Linh', title: 'Tinh Linh Rừng Già', role: 'Hỗ trợ phép', element: 'nature',
  lore: 'Mầm cây biết đi sinh ra từ gốc cổ thụ nghìn năm. Nuôi dưỡng đồng đội và biến mặt đất thành rừng gai với kẻ thù.',
  build: 'support', color: 0x5fa83a, accent: 0xf5e663, weapon: 'branch', ranged: true, attackShape: 'orb',
  hp: [540, 90], mp: [410, 40], ad: [51, 3], armor: [23, 4.1], mr: [30, 1.3], as: [0.63, 0.02],
  range: 6.3, ms: 5.4, hpRegen: 1.4, mpRegen: 2.6, skillOrder: [0, 1, 2],
  passive: {
    name: 'Mầm Sống',
    desc: 'Mỗi lần dùng chiêu, tướng đồng minh thấp máu nhất trong tầm 9 (kể cả Mộc Linh) được hồi 15 (+4 mỗi cấp) (+12% SMPT) máu.',
    onCast(w, c) {
      let best: Unit | null = null;
      for (const a of w.alliesIn(c.team, c.pos, 9, true)) {
        if (a.hp < a.stats.maxHp && (!best || a.hpPct() < best.hpPct())) best = a;
      }
      if (best) w.heal(c, best, 15 + 4 * c.champ!.level + c.stats.ap * 0.12);
    },
  },
  abilities: [
    {
      name: 'Gai Rễ', icon: '🌿', target: 'dir', range: 11, width: 1.3, ai: 'nuke',
      desc: 'Rễ gai trồi lên theo đường thẳng, gây sát thương phép lên mọi kẻ địch trúng phải.',
      cd: [7, 6.5, 6, 5.5, 5], cost: [50, 55, 60, 65, 70],
      cast(w, c, r, t) {
        const dmg = v([65, 105, 145, 185, 225], r) + c.stats.ap * 0.65;
        w.projectile({
          owner: c, dir: t.dir, speed: 18, range: 11, radius: 0.65, pierce: true,
          vis: { shape: 'shard', color: 0x9be36a, size: 0.6, ground: true },
          onHit: (u) => w.damage(c, u, dmg, 'magic'),
        });
      },
    },
    {
      name: 'Vườn Sinh Mệnh', icon: '🌸', target: 'point', range: 9, radius: 3.5, ai: 'heal',
      desc: 'Gieo một khu vườn trong 4 giây, mỗi giây hồi máu cho đồng minh đứng bên trong.',
      cd: [16, 15, 14, 13, 12], cost: [80, 80, 80, 80, 80],
      cast(w, c, r, t) {
        const heal = v([25, 35, 45, 55, 65], r) + c.stats.ap * 0.15;
        w.area({
          owner: c, pos: t.point, radius: 3.5, duration: 4, interval: 1, affects: 'allies', vis: { color: 0x9be36a, style: 'heal' },
          onTick: (list) => list.forEach((u) => w.heal(c, u, u.kind === 'champion' ? heal : heal * 0.5)),
        });
      },
    },
    {
      name: 'Dây Leo', icon: '🪴', target: 'unit', range: 8, ai: 'nuke',
      desc: 'Quấn dây leo độc vào một kẻ địch: gây sát thương phép trong 4 giây và làm chậm 30% trong 2 giây.',
      cd: [9, 8.5, 8, 7.5, 7], cost: [55, 55, 55, 55, 55],
      cast(w, c, r, t) {
        const u = t.unit!;
        const total = v([80, 120, 160, 200, 240], r) + c.stats.ap * 0.6;
        w.bolt(c, { ...c.pos }, { ...u.pos }, 0x9be36a);
        w.addBuff(u, { id: 'moc_e', src: c, dur: 4, dot: { dps: total / 4, type: 'magic' }, fx: 'poison' });
        w.addBuff(u, { id: 'moc_e_slow', src: c, dur: 2, slow: 0.3, fx: 'slow' });
      },
    },
    {
      name: 'Rừng Phẫn Nộ', icon: '🌳', target: 'point', range: 10, radius: 5, ai: 'ult',
      desc: 'Sau 0.8 giây, rừng gai mọc lên trên một vùng rộng: gây sát thương phép và trói chân mọi kẻ địch.',
      cd: [120, 105, 90], cost: [100, 100, 100],
      cast(w, c, r, t) {
        const dmg = v([150, 250, 350], r) + c.stats.ap * 0.7;
        const root = v([1.5, 1.75, 2.0], r);
        w.area({
          owner: c, pos: t.point, radius: 5, delay: 0.8, vis: { color: 0x6fcf3f, style: 'blast', power: 2 },
          onTick: (list) => {
            for (const u of list) {
              w.damage(c, u, dmg, 'magic');
              w.addBuff(u, { id: 'moc_r', src: c, dur: root, root: true, fx: 'root' });
            }
          },
        });
      },
    },
  ],
};

// ============================================================ 10. Xích Vũ — kiếm sĩ
const XICH_VU: ChampionDef = {
  id: 'xich_vu', name: 'Xích Vũ', title: 'Kiếm Khách Lông Đỏ', role: 'Kiếm sĩ', element: 'steel',
  lore: 'Kiếm khách lang thang đội chiếc mũ cắm lông chim đỏ. Đấu tay đôi xuất sắc nhờ chém liên hoàn và thế thủ đúng lúc.',
  build: 'fighter', color: 0xc0303c, accent: 0xf2f2f2, weapon: 'sword', ranged: false, attackShape: 'blade',
  hp: [600, 100], mp: [280, 35], ad: [64, 3.5], armor: [32, 4.4], mr: [32, 2], as: [0.7, 0.03],
  range: 1.9, ms: 5.6, hpRegen: 1.8, mpRegen: 1.7, skillOrder: [0, 2, 1],
  passive: {
    name: 'Khát Máu',
    desc: 'Mỗi lần hạ gục hoặc góp công hạ gục một tướng, Xích Vũ hồi 15% lượng máu đã mất.',
    onTakedown(w, c) {
      w.heal(c, c, (c.stats.maxHp - c.hp) * 0.15);
    },
  },
  abilities: [
    {
      name: 'Trảm', icon: '⚔️', target: 'dir', range: 3.6, width: 3.4, ai: 'nuke',
      desc: 'Chém một đường rộng phía trước, gây sát thương vật lý lên mọi kẻ địch. Hồi chiêu rất ngắn.',
      cd: [5, 4.5, 4, 3.5, 3], cost: [25, 25, 25, 25, 25],
      cast(w, c, r, t) {
        const dmg = v([55, 85, 115, 145, 175], r) + c.stats.ad * 0.9;
        const pos = ahead(c, t.dir, 2.0);
        w.burst(c, pos, 2.3, 0xff6b78);
        for (const u of w.enemiesIn(c.team, pos, 2.3)) w.damage(c, u, dmg, 'physical');
      },
    },
    {
      name: 'Thế Thủ', icon: '🤺', target: 'self', range: 0, radius: 3, ai: 'shield',
      desc: 'Vào thế thủ 1.5 giây, giảm 50% sát thương nhận vào. Khi kết thúc, phản đòn gây sát thương vật lý quanh mình.',
      cd: [16, 15, 14, 13, 12], cost: [50, 50, 50, 50, 50],
      cast(w, c, r) {
        const dmg = v([60, 90, 120, 150, 180], r) + c.stats.ad * 0.5;
        w.addBuff(c, {
          id: 'xich_w', src: c, dur: 1.5, dmgReduce: 0.5, fx: 'guard',
          onExpire: () => {
            if (!c.alive) return;
            w.burst(c, { ...c.pos }, 3, 0xff6b78);
            for (const u of w.enemiesIn(c.team, c.pos, 3)) w.damage(c, u, dmg, 'physical');
          },
        });
      },
    },
    {
      name: 'Lướt Kiếm', icon: '💫', target: 'dir', range: 6, width: 2.0, mobility: true, ai: 'gapclose',
      desc: 'Lướt xuyên qua kẻ địch theo hướng chỉ định, gây sát thương vật lý lên mọi mục tiêu trên đường.',
      cd: [12, 11, 10, 9, 8], cost: [45, 45, 45, 45, 45],
      cast(w, c, r, t) {
        const dmg = v([60, 90, 120, 150, 180], r) + c.stats.ad * 0.6;
        w.dash(c, ahead(c, t.dir, 6), 26, { hitRadius: 1.1, onHit: (u) => void w.damage(c, u, dmg, 'physical') });
      },
    },
    {
      name: 'Huyết Vũ', icon: '🩸', target: 'self', range: 0, ai: 'steroid',
      desc: 'Bước vào vũ điệu kiếm trong 7 giây: tăng mạnh tốc độ đánh, hút máu và 20% tốc chạy.',
      cd: [90, 80, 70], cost: [80, 80, 80],
      cast(w, c, r) {
        w.addBuff(c, {
          id: 'xich_r', src: c, dur: 7, fx: 'rage',
          mods: { asPct: v([0.4, 0.6, 0.8], r), lifesteal: v([0.12, 0.16, 0.2], r), msPct: 0.2 },
        });
      },
    },
  ],
};

export const CHAMPIONS: ChampionDef[] = [BAN_SON, HOA_LY, VO_ANH, PHONG_LINH, NGUYET_TAM, LOI_CHAN, TUYET_CO, CO_GIAP, MOC_LINH, XICH_VU];
export const CHAMPION_BY_ID: Record<string, ChampionDef> = Object.fromEntries(CHAMPIONS.map((c) => [c.id, c]));
export const ABILITY_KEYS = ['Q', 'W', 'E', 'R'];
