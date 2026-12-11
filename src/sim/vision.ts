// Tầm nhìn (sương mù chiến tranh). Mỗi đội chỉ thấy những gì nằm trong tầm nhìn của tướng, lính, công trình và mắt
// của đội mình. Cây và đá chắn tầm nhìn; đơn vị đứng trong bụi cỏ chỉ lộ ra với kẻ đứng cùng bụi (hoặc mắt cắm trong bụi).
//
// Cách tính: bản đồ chia ô 1×1. Với mỗi nguồn nhìn, lấy danh sách ô trong tầm mà đường thẳng tới đó không bị chắn
// (danh sách này chỉ phụ thuộc ô đang đứng và tầm nhìn nên được nhớ lại), rồi gộp vào lưới của đội.
// Thuộc phần mô phỏng: chỉ dùng phép tính số học thường nên mọi máy cho cùng một kết quả.

import { MAP_W, MAP_H } from './map';
import type { NavGrid } from './navgrid';
import type { Vec } from './types';

/** Tầm nhìn theo loại đơn vị (đơn vị bản đồ). */
export const SIGHT = { champion: 14, minion: 10, tower: 14, core: 16, ward: 10 } as const;

const W = MAP_W;
const H = MAP_H;

export class Vision {
  /** lit[đội][ô] = 1: đội này thấy được đơn vị đứng ở ô đó. */
  readonly lit: Uint8Array[] = [new Uint8Array(W * H), new Uint8Array(W * H)];
  /** reach[đội][ô] = 1: ô nằm trong tầm và không bị tường che, kể cả khi là bụi cỏ (dùng cho kẻ vừa ra đòn từ trong bụi). */
  readonly reach: Uint8Array[] = [new Uint8Array(W * H), new Uint8Array(W * H)];
  /** Tăng mỗi lần tính lại, để lớp hiển thị biết khi nào cần vẽ lại sương mù. */
  version = 0;
  private cache = new Map<number, Int32Array>();

  constructor(private nav: NavGrid) {}

  /** Bắt đầu một lượt tính mới: xoá lưới của cả hai đội. */
  begin() {
    for (let t = 0; t < 2; t++) {
      this.lit[t].fill(0);
      this.reach[t].fill(0);
    }
    this.version++;
  }

  /** Thêm một nguồn nhìn. `pierce` = nhìn được vào trong bụi cỏ (mắt). */
  add(team: number, pos: Vec, radius: number, pierce = false) {
    if (team !== 0 && team !== 1) return;
    const cx = Math.max(0, Math.min(W - 1, Math.floor(pos.x)));
    const cy = Math.max(0, Math.min(H - 1, Math.floor(pos.y)));
    const at = cy * W + cx;
    const cells = this.cells(at, radius);
    const brush = this.nav.brush;
    const mine = brush[at];
    const lit = this.lit[team];
    const reach = this.reach[team];
    for (let k = 0; k < cells.length; k++) {
      const c = cells[k];
      reach[c] = 1;
      const b = brush[c];
      if (b === 0 || pierce || b === mine) lit[c] = 1;
    }
  }

  static cell(pos: Vec): number {
    const cx = Math.max(0, Math.min(W - 1, Math.floor(pos.x)));
    const cy = Math.max(0, Math.min(H - 1, Math.floor(pos.y)));
    return cy * W + cx;
  }

  /** Các ô nhìn thấy được từ ô `at` với tầm `radius` (không tính bụi cỏ). */
  private cells(at: number, radius: number): Int32Array {
    const key = at * 64 + radius;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const cx = at % W;
    const cy = (at - cx) / W;
    const out: number[] = [];
    const r2 = radius * radius + radius;
    for (let dy = -radius; dy <= radius; dy++) {
      const y = cy + dy;
      if (y < 0 || y >= H) continue;
      for (let dx = -radius; dx <= radius; dx++) {
        const x = cx + dx;
        if (x < 0 || x >= W || dx * dx + dy * dy > r2) continue;
        if (this.clear(cx, cy, x, y)) out.push(y * W + x);
      }
    }
    const list = Int32Array.from(out);
    if (this.cache.size > 6000) this.cache.clear();
    this.cache.set(key, list);
    return list;
  }

  /** Từ ô (ax, ay) có nhìn thẳng tới ô (bx, by) được không. Ô đích là tường vẫn tính là thấy (thấy mặt tường). */
  private clear(ax: number, ay: number, bx: number, by: number): boolean {
    const dx = bx - ax;
    const dy = by - ay;
    const n = Math.max(Math.abs(dx), Math.abs(dy)) * 2;
    const terrain = this.nav.terrain;
    for (let k = 1; k < n; k++) {
      const x = Math.floor(ax + 0.5 + (dx * k) / n);
      const y = Math.floor(ay + 0.5 + (dy * k) / n);
      if (x === bx && y === by) return true;
      if (x === ax && y === ay) continue;
      if (terrain[y * W + x] !== 0) return false;
    }
    return true;
  }
}
