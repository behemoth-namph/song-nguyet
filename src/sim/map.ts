// Bản đồ "Thung Lũng Song Nguyệt": hai căn cứ ở phía tây và phía đông, ba đường,
// một con sông chạy bắc–nam ở giữa, rừng nằm giữa các đường.
// Bố cục chỉ định nghĩa cho một góc phần tư rồi lấy đối xứng sang 4 phía.

import { Vec, Team, LaneId, BLUE, RED } from './types';
import { hypot } from './dmath';

export const MAP_W = 220;
export const MAP_H = 140;
export const CX = MAP_W / 2;
export const CY = MAP_H / 2;

export interface Obstacle {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  r: number;
  kind: 'tree' | 'rock';
}

const mx = (x: number) => MAP_W - x;
const my = (y: number) => MAP_H - y;

// ---- Vật cản của góc tây-bắc (x <= 110, y <= 70) ----
const QUAD: Obstacle[] = [
  // Rìa rừng phía bắc đường trên
  { ax: 40, ay: 5, bx: 110, by: 5, r: 4.5, kind: 'tree' },
  // Khối rừng góc tây-bắc (bên ngoài khúc cua đường trên)
  { ax: 18, ay: 46, bx: 33, by: 10, r: 8, kind: 'tree' },
  { ax: 6, ay: 44, bx: 6, by: 8, r: 7, kind: 'tree' },
  { ax: 6, ay: 8, bx: 32, by: 5, r: 7, kind: 'tree' },
  { ax: 12, ay: 30, bx: 22, by: 14, r: 9, kind: 'tree' },
  // Vách đá dọc mép nam đường trên
  { ax: 54, ay: 27, bx: 70, by: 26.5, r: 2.5, kind: 'rock' },
  { ax: 82, ay: 25.5, bx: 100, by: 25, r: 2.5, kind: 'rock' },
  // Vách đá dọc mép bắc đường giữa
  { ax: 56, ay: 62, bx: 74, by: 62, r: 2.5, kind: 'rock' },
  { ax: 86, ay: 62, bx: 100, by: 62, r: 2.5, kind: 'rock' },
  // Vách ngăn rừng với đoạn chéo của đường trên
  { ax: 44, ay: 56, bx: 51, by: 38, r: 2.5, kind: 'tree' },
  // Các khối đá trong rừng
  { ax: 64, ay: 36, bx: 64, by: 51, r: 2.5, kind: 'rock' },
  { ax: 73, ay: 42, bx: 90, by: 42, r: 2.5, kind: 'tree' },
  { ax: 82, ay: 53, bx: 94, by: 53, r: 2.2, kind: 'rock' },
  // Vách hang quái lớn (mở về hai phía bắc/nam)
  { ax: 101.5, ay: 38, bx: 101.5, by: 50, r: 2.2, kind: 'rock' },
];

function mirrorAll(list: Obstacle[]): Obstacle[] {
  const out: Obstacle[] = [];
  for (const o of list) {
    out.push(o);
    out.push({ ...o, ax: mx(o.ax), bx: mx(o.bx) });
    out.push({ ...o, ay: my(o.ay), by: my(o.by) });
    out.push({ ...o, ax: mx(o.ax), bx: mx(o.bx), ay: my(o.ay), by: my(o.by) });
  }
  return out;
}

export const OBSTACLES: Obstacle[] = mirrorAll(QUAD);

/** Một bụi cỏ cao: dải bo tròn từ (ax, ay) tới (bx, by), nửa bề rộng r. Đi qua được, nhưng che người đứng trong. */
export interface Brush {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  r: number;
}

// ---- Bụi cỏ của góc tây-bắc; lấy đối xứng như vật cản. Hai bụi chạm nhau qua trục đối xứng thì nhập làm một. ----
const QUAD_BRUSH: Brush[] = [
  // Mép nam đường trên, trước hai vách đá
  { ax: 57, ay: 22.6, bx: 67, by: 22.3, r: 1.4 },
  { ax: 85, ay: 21.6, bx: 97, by: 21.4, r: 1.4 },
  // Cửa rừng nhìn ra đường giữa
  { ax: 77, ay: 61, bx: 83, by: 61, r: 1.7 },
  // Lau sậy giữa sông: phía bắc hang quái lớn và giữa hang với đường giữa
  { ax: 108.5, ay: 27, bx: 110, by: 27, r: 1.8 },
  { ax: 108.5, ay: 58.5, bx: 110, by: 58.5, r: 1.8 },
  // Trong rừng
  { ax: 69, ay: 33.5, bx: 76, by: 33.5, r: 1.7 },
  { ax: 96, ay: 46, bx: 96, by: 49, r: 1.7 },
  // Lối từ căn cứ lên đường trên
  { ax: 41, ay: 33, bx: 43.5, by: 28.5, r: 1.4 },
];

export const BRUSHES: Brush[] = QUAD_BRUSH.flatMap((b) => [
  b,
  { ...b, ax: mx(b.ax), bx: mx(b.bx) },
  { ...b, ay: my(b.ay), by: my(b.by) },
  { ...b, ax: mx(b.ax), bx: mx(b.bx), ay: my(b.ay), by: my(b.by) },
]);

// ---- Căn cứ ----
export const CORE_POS: Vec[] = [
  { x: 26, y: 70 },
  { x: mx(26), y: 70 },
];
export const SPAWN_POS: Vec[] = [
  { x: 9, y: 70 },
  { x: mx(9), y: 70 },
];
export const FOUNTAIN_RADIUS = 8;

// ---- Đường đi của lính (tính từ căn cứ xanh sang căn cứ đỏ) ----
const TOP: Vec[] = [
  { x: 30, y: 60 },
  { x: 36, y: 40 },
  { x: 46, y: 23 },
  { x: 62, y: 17 },
  { x: 110, y: 15 },
  { x: 158, y: 17 },
  { x: 174, y: 23 },
  { x: 184, y: 40 },
  { x: 190, y: 60 },
  { x: 194, y: 70 },
];
const MID: Vec[] = [
  { x: 34, y: 70 },
  { x: 110, y: 70 },
  { x: 186, y: 70 },
  { x: 194, y: 70 },
];
const BOT: Vec[] = TOP.map((p) => ({ x: p.x, y: my(p.y) }));
const BLUE_LANES = [TOP, MID, BOT];

/** LANES[team][lane] = danh sách điểm đi từ căn cứ của đội đó tới lõi đối phương. */
export const LANES: Vec[][][] = [
  BLUE_LANES,
  BLUE_LANES.map((lane) => lane.map((p) => ({ x: mx(p.x), y: p.y }))),
];

// ---- Trụ ----
export interface TowerSpot {
  team: Team;
  lane: LaneId;
  tier: 1 | 2; // 1 = trụ ngoài, 2 = trụ trong
  pos: Vec;
}

const BLUE_TOWERS: Omit<TowerSpot, 'team'>[] = [
  { lane: 0, tier: 1, pos: { x: 78, y: 20.8 } },
  { lane: 0, tier: 2, pos: { x: 38.5, y: 48 } },
  { lane: 1, tier: 1, pos: { x: 80, y: 74.3 } },
  { lane: 1, tier: 2, pos: { x: 50, y: 65.7 } },
  { lane: 2, tier: 1, pos: { x: 78, y: my(20.8) } },
  { lane: 2, tier: 2, pos: { x: 38.5, y: my(48) } },
];

export const TOWER_SPOTS: TowerSpot[] = [
  ...BLUE_TOWERS.map((t) => ({ ...t, team: BLUE })),
  ...BLUE_TOWERS.map((t) => ({ ...t, team: RED, pos: { x: mx(t.pos.x), y: t.pos.y } })),
];

// ---- Quái rừng ----
export type CampType = 'wolves' | 'golems' | 'spirit' | 'moon_dragon' | 'star_tortoise';
export interface CampSpot {
  type: CampType;
  pos: Vec;
}

const QUAD_CAMPS: CampSpot[] = [
  { type: 'wolves', pos: { x: 57.5, y: 46 } },
  { type: 'spirit', pos: { x: 90, y: 33.5 } },
  { type: 'golems', pos: { x: 73, y: 52 } },
];

export const CAMP_SPOTS: CampSpot[] = [
  ...QUAD_CAMPS.flatMap((c) => [
    c,
    { type: c.type, pos: { x: mx(c.pos.x), y: c.pos.y } },
    { type: c.type, pos: { x: c.pos.x, y: my(c.pos.y) } },
    { type: c.type, pos: { x: mx(c.pos.x), y: my(c.pos.y) } },
  ]),
  { type: 'moon_dragon', pos: { x: CX, y: 44 } },
  { type: 'star_tortoise', pos: { x: CX, y: my(44) } },
];

export const RIVER_HALF_WIDTH = 5.5;

// ---- Tiện ích hình học cho đường ----
export function laneLength(pts: Vec[]): number {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return s;
}

/** Chiếu một điểm lên đường, trả về quãng đường đã đi tính từ đầu đường. */
export function laneProgress(pts: Vec[], p: Vec): number {
  let best = Infinity;
  let bestS = 0;
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l = hypot(dx, dy);
    let t = l < 1e-6 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / (l * l);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
    if (d < best) {
      best = d;
      bestS = acc + l * t;
    }
    acc += l;
  }
  return bestS;
}

/** Điểm trên đường tại quãng đường s. */
export function lanePoint(pts: Vec[], s: number): Vec {
  if (s <= 0) return { ...pts[0] };
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const l = hypot(b.x - a.x, b.y - a.y);
    if (s <= l) {
      const t = l < 1e-6 ? 0 : s / l;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    s -= l;
  }
  return { ...pts[pts.length - 1] };
}

/** Khoảng cách từ một điểm tới đường (đường gấp khúc). */
export function laneDistance(pts: Vec[], p: Vec): number {
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    let t = l2 < 1e-9 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
    if (d < best) best = d;
  }
  return best;
}
