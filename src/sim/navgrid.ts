// Lưới điều hướng: mỗi ô 1x1 đơn vị, tìm đường bằng A* 8 hướng rồi làm mượt bằng kiểm tra tầm nhìn.

import { Vec, distToSegment } from './types';
import { hypot } from './dmath';
import { MAP_W, MAP_H, OBSTACLES, BRUSHES } from './map';

const UNIT_PAD = 0.45; // nới vật cản ra để thân tướng không lấn vào
const BORDER = 3;

export const CELL_FREE = 0;
export const CELL_TREE = 1;
export const CELL_ROCK = 2;

export class NavGrid {
  readonly w = MAP_W;
  readonly h = MAP_H;
  /** Loại địa hình tĩnh của ô (0 = trống, 1 = cây, 2 = đá). */
  readonly terrain: Uint8Array;
  /** Bụi cỏ: 0 = không có, số khác = mã của bụi (các ô liền nhau cùng một mã). Bụi cỏ đi qua được. */
  readonly brush: Uint8Array;
  /** Tâm của từng bụi cỏ (ô thuộc bụi nằm gần trọng tâm nhất), theo thứ tự mã bụi. */
  readonly brushSpots: Vec[] = [];
  /** Số công trình đang chắn ô này (trụ, lõi). */
  private structures: Uint8Array;

  private g: Float32Array;
  private parent: Int32Array;
  private stamp: Uint32Array;
  private closed: Uint32Array;
  private stampId = 0;
  private heap: number[] = [];
  private f: Float32Array;

  /** `open` = bãi trống không cây, không đá, không bụi cỏ (sân tập để xem thử chiêu). */
  constructor(open = false) {
    const n = this.w * this.h;
    this.terrain = new Uint8Array(n);
    this.structures = new Uint8Array(n);
    this.brush = new Uint8Array(n);
    this.g = new Float32Array(n);
    this.f = new Float32Array(n);
    this.parent = new Int32Array(n);
    this.stamp = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    if (open) return;
    this.rasterize();
    this.plantBrush();
  }

  /** Đánh dấu ô bụi cỏ (chỉ trên ô đi được), rồi đánh mã từng bụi theo các ô liền nhau. */
  private plantBrush() {
    const n = this.w * this.h;
    const mark = new Uint8Array(n);
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const i = y * this.w + x;
        if (this.terrain[i] !== 0) continue;
        const p = { x: x + 0.5, y: y + 0.5 };
        for (const b of BRUSHES) {
          if (distToSegment(p, b.ax, b.ay, b.bx, b.by) < b.r) {
            mark[i] = 1;
            break;
          }
        }
      }
    }
    let id = 0;
    const stack: number[] = [];
    for (let i = 0; i < n; i++) {
      if (!mark[i] || this.brush[i]) continue;
      id++;
      stack.push(i);
      this.brush[i] = id;
      while (stack.length) {
        const c = stack.pop()!;
        const x = c % this.w;
        for (const nb of [c - this.w, c + this.w, x > 0 ? c - 1 : -1, x < this.w - 1 ? c + 1 : -1]) {
          if (nb < 0 || nb >= n || !mark[nb] || this.brush[nb]) continue;
          this.brush[nb] = id;
          stack.push(nb);
        }
      }
    }
    // Tâm từng bụi: trọng tâm các ô, rồi lấy ô của bụi nằm gần trọng tâm nhất (bụi cong thì trọng tâm có thể rơi ra ngoài)
    const sx = new Float64Array(id + 1);
    const sy = new Float64Array(id + 1);
    const cnt = new Float64Array(id + 1);
    for (let i = 0; i < n; i++) {
      const b = this.brush[i];
      if (!b) continue;
      sx[b] += (i % this.w) + 0.5;
      sy[b] += Math.floor(i / this.w) + 0.5;
      cnt[b]++;
    }
    const bestD = new Float64Array(id + 1).fill(Infinity);
    for (let b = 1; b <= id; b++) this.brushSpots.push({ x: sx[b] / cnt[b], y: sy[b] / cnt[b] });
    const spots = this.brushSpots.map((p) => ({ x: p.x, y: p.y }));
    for (let i = 0; i < n; i++) {
      const b = this.brush[i];
      if (!b) continue;
      const x = (i % this.w) + 0.5;
      const y = Math.floor(i / this.w) + 0.5;
      const c = spots[b - 1];
      const d = (x - c.x) * (x - c.x) + (y - c.y) * (y - c.y);
      if (d < bestD[b]) {
        bestD[b] = d;
        this.brushSpots[b - 1] = { x, y };
      }
    }
  }

  /** Mã bụi cỏ tại một điểm (0 nếu không đứng trong bụi). */
  brushAt(px: number, py: number): number {
    const x = Math.floor(px);
    const y = Math.floor(py);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return 0;
    return this.brush[y * this.w + x];
  }

  private rasterize() {
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const i = y * this.w + x;
        if (x < BORDER || y < BORDER || x >= this.w - BORDER || y >= this.h - BORDER) {
          this.terrain[i] = CELL_TREE;
          continue;
        }
        const p = { x: x + 0.5, y: y + 0.5 };
        for (const o of OBSTACLES) {
          if (distToSegment(p, o.ax, o.ay, o.bx, o.by) < o.r + UNIT_PAD) {
            this.terrain[i] = o.kind === 'rock' ? CELL_ROCK : CELL_TREE;
            break;
          }
        }
      }
    }
  }

  /** Chặn / mở các ô quanh một công trình. */
  setStructure(pos: Vec, radius: number, on: boolean) {
    const r = radius + UNIT_PAD;
    for (let y = Math.floor(pos.y - r); y <= Math.ceil(pos.y + r); y++) {
      for (let x = Math.floor(pos.x - r); x <= Math.ceil(pos.x + r); x++) {
        if (x < 0 || y < 0 || x >= this.w || y >= this.h) continue;
        if (hypot(x + 0.5 - pos.x, y + 0.5 - pos.y) < r) {
          const i = y * this.w + x;
          if (on) this.structures[i]++;
          else if (this.structures[i] > 0) this.structures[i]--;
        }
      }
    }
  }

  blockedCell(x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return true;
    const i = y * this.w + x;
    return this.terrain[i] !== 0 || this.structures[i] !== 0;
  }

  blocked(px: number, py: number): boolean {
    return this.blockedCell(Math.floor(px), Math.floor(py));
  }

  /** Đoạn a-b có đi được thẳng không (lấy mẫu dày). */
  lineClear(a: Vec, b: Vec): boolean {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l = hypot(dx, dy);
    const steps = Math.ceil(l / 0.35);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      if (this.blocked(a.x + dx * t, a.y + dy * t)) return false;
    }
    return true;
  }

  /** Ô trống gần nhất quanh một điểm (tìm theo vòng xoáy vuông). */
  nearestFree(p: Vec, maxR = 14): Vec {
    const cx = Math.floor(p.x);
    const cy = Math.floor(p.y);
    if (!this.blockedCell(cx, cy)) return { x: p.x, y: p.y };
    let best: Vec | null = null;
    let bestD = Infinity;
    for (let r = 1; r <= maxR; r++) {
      for (let y = cy - r; y <= cy + r; y++) {
        for (let x = cx - r; x <= cx + r; x++) {
          if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== r) continue;
          if (this.blockedCell(x, y)) continue;
          const d = hypot(x + 0.5 - p.x, y + 0.5 - p.y);
          if (d < bestD) {
            bestD = d;
            best = { x: x + 0.5, y: y + 0.5 };
          }
        }
      }
      if (best) return best;
    }
    return { x: p.x, y: p.y };
  }

  /** Lùi dần từ `to` về `from` cho tới khi gặp điểm đứng được (dùng cho lướt / tốc biến). */
  clampWalkable(from: Vec, to: Vec): Vec {
    if (!this.blocked(to.x, to.y)) return { x: to.x, y: to.y };
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const l = hypot(dx, dy);
    const steps = Math.ceil(l / 0.4);
    for (let i = steps - 1; i >= 0; i--) {
      const t = i / steps;
      const x = from.x + dx * t;
      const y = from.y + dy * t;
      if (!this.blocked(x, y)) return { x, y };
    }
    return { x: from.x, y: from.y };
  }

  // ---- A* ----
  private heapPush(i: number) {
    const h = this.heap;
    const f = this.f;
    h.push(i);
    let c = h.length - 1;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (f[h[p]] <= f[h[c]]) break;
      [h[p], h[c]] = [h[c], h[p]];
      c = p;
    }
  }

  private heapPop(): number {
    const h = this.heap;
    const f = this.f;
    const top = h[0];
    const last = h.pop()!;
    if (h.length > 0) {
      h[0] = last;
      let p = 0;
      for (;;) {
        const l = p * 2 + 1;
        const r = l + 1;
        let m = p;
        if (l < h.length && f[h[l]] < f[h[m]]) m = l;
        if (r < h.length && f[h[r]] < f[h[m]]) m = r;
        if (m === p) break;
        [h[p], h[m]] = [h[m], h[p]];
        p = m;
      }
    }
    return top;
  }

  /** Trả về danh sách điểm cần đi qua (không gồm điểm xuất phát). Rỗng nếu đã ở đích. */
  findPath(from: Vec, to: Vec): Vec[] {
    const start = this.nearestFree(from);
    const goal = this.nearestFree(to);
    if (this.lineClear(start, goal)) return [goal];

    const w = this.w;
    const sx = Math.floor(start.x);
    const sy = Math.floor(start.y);
    const gx = Math.floor(goal.x);
    const gy = Math.floor(goal.y);
    const si = sy * w + sx;
    const gi = gy * w + gx;
    const id = ++this.stampId;
    this.heap.length = 0;
    this.g[si] = 0;
    this.f[si] = 0;
    this.parent[si] = -1;
    this.stamp[si] = id;
    this.heapPush(si);
    let found = false;

    while (this.heap.length > 0) {
      const cur = this.heapPop();
      if (this.closed[cur] === id) continue;
      this.closed[cur] = id;
      if (cur === gi) {
        found = true;
        break;
      }
      const cx = cur % w;
      const cy = (cur - cx) / w;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cx + dx;
          const ny = cy + dy;
          if (this.blockedCell(nx, ny)) continue;
          // Không cắt góc vật cản
          if (dx !== 0 && dy !== 0 && (this.blockedCell(cx + dx, cy) || this.blockedCell(cx, cy + dy))) continue;
          const ni = ny * w + nx;
          if (this.closed[ni] === id) continue;
          const ng = this.g[cur] + (dx !== 0 && dy !== 0 ? 1.4142 : 1);
          if (this.stamp[ni] !== id || ng < this.g[ni]) {
            this.stamp[ni] = id;
            this.g[ni] = ng;
            const hx = Math.abs(nx - gx);
            const hy = Math.abs(ny - gy);
            this.f[ni] = ng + (hx + hy - 0.5858 * Math.min(hx, hy)) * 1.001;
            this.parent[ni] = cur;
            this.heapPush(ni);
          }
        }
      }
    }
    if (!found) return [];

    const cells: Vec[] = [];
    for (let c = gi; c !== -1 && c !== si; c = this.parent[c]) {
      const x = c % w;
      cells.push({ x: x + 0.5, y: (c - x) / w + 0.5 });
    }
    cells.reverse();
    if (cells.length > 0) cells[cells.length - 1] = goal;

    // Làm mượt: bỏ các điểm trung gian nhìn thấy nhau
    const out: Vec[] = [];
    let anchor = start;
    let i = 0;
    while (i < cells.length) {
      let j = cells.length - 1;
      while (j > i && !this.lineClear(anchor, cells[j])) j--;
      out.push(cells[j]);
      anchor = cells[j];
      i = j + 1;
    }
    return out;
  }
}
