// Kiểu dữ liệu dùng chung cho phần mô phỏng (sim). Phần sim không phụ thuộc Three.js
// nên có thể chạy không cần giao diện (tools/headless.ts) hoặc chuyển lên server sau này.

import { hypot } from './dmath';

export interface Vec {
  x: number;
  y: number;
}

export type Team = 0 | 1 | 2; // 0 = Bình Minh (xanh), 1 = Hoàng Hôn (đỏ), 2 = trung lập
export const BLUE: Team = 0;
export const RED: Team = 1;
export const NEUTRAL: Team = 2;

export type UnitKind = 'champion' | 'minion' | 'tower' | 'core' | 'monster';
export type DamageType = 'physical' | 'magic' | 'true';
export type LaneId = 0 | 1 | 2; // 0 = đường trên, 1 = giữa, 2 = dưới
export const LANE_NAMES = ['Đường trên', 'Đường giữa', 'Đường dưới'];

/**
 * Hệ của một chiêu thức. Chỉ dùng cho phần hiển thị (chọn kiểu hạt, tia, vụ nổ): không ảnh hưởng tới mô phỏng.
 * `light` là hệ chung cho hiệu ứng không thuộc tướng nào (lên cấp, biến về, trụ đổ).
 */
export type Element = 'fire' | 'ice' | 'earth' | 'nature' | 'storm' | 'moon' | 'shadow' | 'wind' | 'steel' | 'tech' | 'void' | 'light';

export interface Stats {
  maxHp: number;
  maxMp: number;
  ad: number;
  ap: number;
  armor: number;
  mr: number;
  as: number; // đòn đánh / giây
  range: number;
  ms: number;
  hpRegen: number; // mỗi giây
  mpRegen: number;
  lifesteal: number; // 0..1
  haste: number; // điểm hồi chiêu
}

export const dist = (a: Vec, b: Vec) => hypot(a.x - b.x, a.y - b.y);
export const dist2 = (a: Vec, b: Vec) => {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
};
export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function norm(x: number, y: number): Vec {
  const l = hypot(x, y);
  return l < 1e-6 ? { x: 1, y: 0 } : { x: x / l, y: y / l };
}

/** Khoảng cách từ điểm p tới đoạn thẳng a-b. */
export function distToSegment(p: Vec, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 < 1e-9 ? 0 : ((p.x - ax) * dx + (p.y - ay) * dy) / l2;
  t = clamp(t, 0, 1);
  return hypot(p.x - (ax + dx * t), p.y - (ay + dy * t));
}

/** Bộ sinh số ngẫu nhiên có hạt giống, để trận đấu tái lập được. */
export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0 || 1;
  }
  /** Trạng thái hiện tại (dùng để so khớp giữa các máy khi chơi mạng). */
  get state(): number {
    return this.s;
  }
  next(): number {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number) {
    return a + (b - a) * this.next();
  }
  pick<T>(arr: T[]): T {
    return arr[Math.floor(this.next() * arr.length)];
  }
  shuffle<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
}
