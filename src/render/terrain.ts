// Địa hình 3D của bản đồ: một lưới độ cao thật (gò đá, nền rừng nhấp nhô, lòng sông trũng) thay cho mặt phẳng dán ảnh.
// Màu mặt đất không vẽ sẵn thành một tấm ảnh lớn mà trộn ngay trong shader từ bốn chất liệu lặp lại được
// (cỏ, đất, đá vách, đá lát) theo một tấm mặt nạ nhỏ — nhìn gần vẫn nét, có gồ ghề bắt sáng và nhận bóng đổ.
//
// Chỉ là hình ảnh: mô phỏng vẫn coi bản đồ là mặt phẳng. Vùng đi được luôn có độ cao 0, trừ lòng sông (tướng lội nước,
// xem `unitY`).

import * as THREE from 'three';
import { NavGrid, CELL_ROCK } from '../sim/navgrid';
import { MAP_W, MAP_H, LANES, CORE_POS, SPAWN_POS, CAMP_SPOTS, CX, RIVER_HALF_WIDTH, FOUNTAIN_RADIUS, laneDistance } from '../sim/map';
import { Rng, Vec } from '../sim/types';
import { riverLeft, riverRight } from './ground';

/** Cao độ mặt nước sông. */
export const WATER_Y = -0.17;
/** Địa hình trải rộng ra ngoài mép bản đồ chừng này để camera không bao giờ thấy mép. */
export const TERRAIN_PAD = 16;
/** Nửa bề ngang mặt cầu (theo chiều vuông góc với đường đi). */
export const BRIDGE_HALF_WIDTH = 4.9;
/** Cầu vươn ra khỏi mép sông chừng này ở mỗi đầu. */
export const BRIDGE_OVERHANG = 1.7;

const GS = 2; // số điểm lấy mẫu độ cao trên mỗi đơn vị
const MS = 4; // điểm ảnh mặt nạ trên mỗi đơn vị
const X0 = -TERRAIN_PAD;
const Z0 = -TERRAIN_PAD;
const TW = MAP_W + TERRAIN_PAD * 2;
const TH = MAP_H + TERRAIN_PAD * 2;
const H_MIN = -1.2;
const H_RANGE = 4.8;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const sstep = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// ------------------------------------------------------------------ nhiễu

const ihash = (x: number, y: number, seed: number) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Nhiễu giá trị mượt trên mặt phẳng (không lặp), 0..1. */
function vnoise(x: number, y: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const tx = fx * fx * (3 - 2 * fx);
  const ty = fy * fy * (3 - 2 * fy);
  const a = ihash(x0, y0, seed);
  const b = ihash(x0 + 1, y0, seed);
  const c = ihash(x0, y0 + 1, seed);
  const d = ihash(x0 + 1, y0 + 1, seed);
  return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
}

/** Nhiễu nhiều tầng theo toạ độ thế giới, 0..1 (dùng cho độ cao và để rải cỏ, hoa thành từng đám). */
export function worldNoise(x: number, z: number, freq: number, octaves = 3, seed = 7): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += vnoise(x * freq, z * freq, seed + o * 31) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

/** Nhiễu lặp lại được trên ô [0,1)² để làm texture xếp kề nhau không lộ mép. */
class TileNoise {
  private lat = new Map<string, Float32Array>();
  constructor(private seed: number) {}

  private grid(nx: number, ny: number, salt: number) {
    const key = `${nx}x${ny}:${salt}`;
    let l = this.lat.get(key);
    if (!l) {
      const rng = new Rng(this.seed * 7919 + nx * 131 + ny * 17 + salt * 977);
      l = new Float32Array(nx * ny);
      for (let i = 0; i < l.length; i++) l[i] = rng.next();
      this.lat.set(key, l);
    }
    return l;
  }

  /** Nhiễu giá trị trên lưới nx × ny ô, lặp theo cả hai chiều. */
  value(u: number, v: number, nx: number, ny = nx, salt = 0): number {
    const l = this.grid(nx, ny, salt);
    const fx = (((u % 1) + 1) % 1) * nx;
    const fy = (((v % 1) + 1) % 1) * ny;
    const x0 = Math.floor(fx) % nx;
    const y0 = Math.floor(fy) % ny;
    const x1 = (x0 + 1) % nx;
    const y1 = (y0 + 1) % ny;
    let tx = fx - Math.floor(fx);
    let ty = fy - Math.floor(fy);
    tx = tx * tx * (3 - 2 * tx);
    ty = ty * ty * (3 - 2 * ty);
    const a = l[y0 * nx + x0];
    const b = l[y0 * nx + x1];
    const c = l[y1 * nx + x0];
    const d = l[y1 * nx + x1];
    return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
  }

  fbm(u: number, v: number, base: number, octaves: number, salt = 0): number {
    let sum = 0;
    let amp = 0.5;
    let norm = 0;
    let n = base;
    for (let o = 0; o < octaves; o++) {
      sum += this.value(u, v, n, n, salt + o) * amp;
      norm += amp;
      amp *= 0.5;
      n *= 2;
    }
    return sum / norm;
  }

  /** Nhiễu tế bào lặp lại được: khoảng cách tới hai điểm gần nhất (đơn vị: cạnh ô) và số ngẫu nhiên của ô gần nhất. */
  cells(u: number, v: number, n: number, salt = 0): { f1: number; f2: number; rnd: number; rnd2: number } {
    const px = this.grid(n, n, 100 + salt);
    const py = this.grid(n, n, 200 + salt);
    const pr = this.grid(n, n, 300 + salt);
    const pq = this.grid(n, n, 400 + salt);
    const fx = (((u % 1) + 1) % 1) * n;
    const fy = (((v % 1) + 1) % 1) * n;
    const cx = Math.floor(fx);
    const cy = Math.floor(fy);
    let f1 = 9;
    let f2 = 9;
    let rnd = 0;
    let rnd2 = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const gx = (((cx + dx) % n) + n) % n;
        const gy = (((cy + dy) % n) + n) % n;
        const i = gy * n + gx;
        const ox = cx + dx + 0.15 + px[i] * 0.7 - fx;
        const oy = cy + dy + 0.15 + py[i] * 0.7 - fy;
        const d = Math.hypot(ox, oy);
        if (d < f1) {
          f2 = f1;
          f1 = d;
          rnd = pr[i];
          rnd2 = pq[i];
        } else if (d < f2) f2 = d;
      }
    }
    return { f1, f2, rnd, rnd2 };
  }
}

// ------------------------------------------------------------------ chất liệu lặp lại được

type RGB = [number, number, number];
const mix3 = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Dựng một texture RGBA: màu (sRGB) + độ gồ ghề 0..1 ở kênh alpha (để tính pháp tuyến và trộn theo độ cao). */
function tileTexture(size: number, anisotropy: number, shade: (u: number, v: number) => { c: RGB; h: number }): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const s = shade((x + 0.5) / size, (y + 0.5) / size);
      const i = (y * size + x) * 4;
      data[i] = Math.max(0, Math.min(255, s.c[0]));
      data[i + 1] = Math.max(0, Math.min(255, s.c[1]));
      data[i + 2] = Math.max(0, Math.min(255, s.c[2]));
      data[i + 3] = Math.round(clamp01(s.h) * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function grassTexture(size: number, aniso: number) {
  const n = new TileNoise(11);
  const dark: RGB = [34, 76, 24];
  const mid: RGB = [62, 112, 28];
  const light: RGB = [112, 152, 44];
  const dry: RGB = [146, 144, 64];
  return tileTexture(size, aniso, (u, v) => {
    const n1 = n.fbm(u, v, 3, 3);
    const n2 = n.fbm(u, v, 11, 3, 5);
    const w = (n2 - 0.5) * 0.05;
    // Hai lớp vệt mảnh theo hai hướng: nhìn từ trên xuống giống các ngọn cỏ nằm lộn xộn.
    const s1 = n.value(u + w, v, 150, 26, 1);
    const s2 = n.value(u, v + w, 24, 140, 2);
    const pick = n.fbm(u, v, 7, 2, 9);
    const st = pick > 0.5 ? s1 : s2;
    const blade = sstep(0.5, 0.86, st);
    const fine = n.value(u, v, 200, 200, 3);
    let c = mix3(dark, mid, sstep(0.25, 0.75, 0.55 * n1 + 0.45 * n2));
    c = mix3(c, light, blade * 0.75);
    const shadeK = 0.86 + 0.2 * fine - 0.22 * sstep(0.45, 0.1, st);
    c = [c[0] * shadeK, c[1] * shadeK, c[2] * shadeK];
    const d = sstep(0.68, 0.8, n.fbm(u, v, 22, 2, 13));
    c = mix3(c, dry, d * 0.3 * blade);
    return { c, h: 0.18 * n1 + 0.22 * n2 + 0.6 * sstep(0.3, 0.9, st) };
  });
}

function dirtTexture(size: number, aniso: number) {
  const n = new TileNoise(23);
  const dark: RGB = [108, 82, 54];
  const light: RGB = [168, 136, 94];
  return tileTexture(size, aniso, (u, v) => {
    // Chỉ dùng nhiễu tần số vừa và cao trong ô: mảng sáng tối cỡ lớn do shader thêm theo toạ độ thế giới, nên không lộ ô lặp.
    const n1 = n.fbm(u, v, 9, 3);
    const n2 = n.fbm(u, v, 17, 3, 4);
    const fine = n.fbm(u, v, 56, 2, 8);
    let c = mix3(dark, light, sstep(0.3, 0.72, 0.4 * n1 + 0.6 * n2));
    const k = 0.88 + 0.24 * fine;
    c = [c[0] * k, c[1] * k, c[2] * k];
    let h = 0.18 + 0.3 * n2 + 0.12 * fine;
    // Vệt lún, rãnh nứt
    const ridge = 1 - Math.abs(2 * n.fbm(u, v, 6, 3, 17) - 1);
    const rut = sstep(0.94, 0.99, ridge);
    c = [c[0] * (1 - 0.1 * rut), c[1] * (1 - 0.11 * rut), c[2] * (1 - 0.12 * rut)];
    h -= 0.1 * rut;
    // Sỏi, đá dăm
    for (const [cells, salt, big] of [[9, 0, 1], [22, 1, 0]] as [number, number, number][]) {
      const w = n.cells(u, v, cells, salt);
      if (w.rnd2 < (big ? 0.8 : 0.9)) continue;
      const rr = big ? 0.14 + 0.2 * w.rnd : 0.12 + 0.16 * w.rnd;
      const t = 1 - w.f1 / rr;
      if (t <= 0) continue;
      const tone = 0.72 + 0.45 * Math.sqrt(t);
      const peb = mix3([110, 98, 82], [146, 134, 114], w.rnd);
      c = mix3(c, [peb[0] * tone, peb[1] * tone, peb[2] * tone], sstep(0, 0.22, t) * 0.8);
      h = Math.max(h, 0.45 + 0.5 * Math.sqrt(t));
    }
    return { c, h };
  });
}

function rockTexture(size: number, aniso: number) {
  const n = new TileNoise(37);
  return tileTexture(size, aniso, (u, v) => {
    const warp = n.fbm(u, v, 5, 3, 3) - 0.5;
    const warp2 = n.fbm(u, v, 13, 2, 31) - 0.5;
    const w = n.cells(u + warp * 0.14 + warp2 * 0.04, v - warp * 0.14 + warp2 * 0.04, 5);
    const edge = w.f2 - w.f1;
    const grain = n.fbm(u, v, 40, 3, 6);
    const strata = 0.5 + 0.5 * Math.sin((v * 13 + warp * 3.5) * Math.PI * 2);
    const tone = (0.78 + 0.32 * w.rnd) * (0.84 + 0.3 * grain) * (0.94 + 0.1 * strata);
    let c: RGB = [124 * tone, 121 * tone, 128 * tone];
    c = mix3(c, [c[0] * 1.08, c[1] * 1.0, c[2] * 0.84], w.rnd2 * 0.6); // vài mảng ngả ấm
    const lichen = sstep(0.6, 0.72, n.fbm(u, v, 6, 3, 21));
    c = mix3(c, [120 * tone, 126 * tone, 84 * tone], lichen * 0.45);
    const crack = 1 - sstep(0, 0.045, edge);
    c = [c[0] * (1 - 0.45 * crack), c[1] * (1 - 0.45 * crack), c[2] * (1 - 0.4 * crack)];
    return { c, h: sstep(0, 0.3, edge) * 0.6 + 0.25 * grain + 0.15 * w.rnd };
  });
}

function pavingTexture(size: number, aniso: number) {
  const n = new TileNoise(53);
  return tileTexture(size, aniso, (u, v) => {
    const w = n.cells(u, v, 7);
    const edge = w.f2 - w.f1;
    const grain = n.fbm(u, v, 48, 3, 2);
    const wear = n.fbm(u, v, 5, 3, 11);
    const tone = (0.88 + 0.17 * w.rnd) * (0.9 + 0.2 * grain) * (0.9 + 0.2 * wear);
    let c: RGB = [156 * tone + (w.rnd2 - 0.5) * 9, 150 * tone, 142 * tone - (w.rnd2 - 0.5) * 8];
    const gap = 1 - sstep(0.025, 0.075, edge);
    c = mix3(c, mix3([62, 58, 48], [70, 92, 44], sstep(0.45, 0.7, wear)), gap);
    return { c, h: (1 - gap) * (0.62 + 0.25 * grain + 0.13 * w.rnd) * sstep(0.03, 0.2, edge) };
  });
}

/** Ba kênh nhiễu lặp lại được (thô, vừa, mịn) dùng để làm lệch mép các mảng và đổi sắc độ theo vùng. */
function noiseTexture(size: number) {
  const n = new TileNoise(71);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const i = (y * size + x) * 4;
      data[i] = Math.round(sstep(0.28, 0.72, n.fbm(u, v, 4, 4)) * 255);
      data[i + 1] = Math.round(sstep(0.28, 0.72, n.fbm(u, v, 6, 4, 9)) * 255);
      data[i + 2] = Math.round(sstep(0.25, 0.75, n.fbm(u, v, 24, 3, 17)) * 255);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// ------------------------------------------------------------------ lưới độ cao

function boxBlur(src: Float32Array, w: number, h: number, r: number, passes: number): Float32Array {
  let a = src;
  let b = new Float32Array(src.length);
  for (let p = 0; p < passes; p++) {
    // ngang
    for (let y = 0; y < h; y++) {
      let acc = 0;
      const row = y * w;
      for (let x = -r; x <= r; x++) acc += a[row + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        b[row + x] = acc / (2 * r + 1);
        acc += a[row + Math.min(w - 1, x + r + 1)] - a[row + Math.max(0, x - r)];
      }
    }
    // dọc
    const c = a === src ? new Float32Array(src.length) : a;
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += b[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        c[y * w + x] = acc / (2 * r + 1);
        acc += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x];
      }
    }
    a = c;
  }
  return a;
}

export interface Terrain {
  group: THREE.Group;
  /** Cao độ mặt đất tại (x, z). */
  heightAt(x: number, z: number): number;
  /** Cao độ đặt chân của đơn vị: 0 trên đất và trên cầu, âm khi lội qua sông. */
  unitY(x: number, z: number): number;
  /** Mặt nạ chất liệu đã làm mềm tại (x, z), mỗi kênh 0..1. */
  maskAt(x: number, z: number): { dirt: number; stone: number; forest: number };
  /** Điểm có nằm trên mặt cầu của một trong ba đường không. */
  onBridge(x: number, z: number): boolean;
  /** Độ cao mã hoá vào kênh đỏ (0..1 ↔ heightMin..heightMin+heightRange), cho shader nước. */
  heightTex: THREE.DataTexture;
  heightMin: number;
  heightRange: number;
  /** (x0, z0, 1/rộng, 1/dài) của vùng địa hình, để đổi toạ độ thế giới sang uv. */
  rect: THREE.Vector4;
  /** Tung độ nơi ba đường băng qua sông. */
  bridges: Vec[];
}

export function buildTerrain(nav: NavGrid, maxAnisotropy: number): Terrain {
  const NX = TW * GS + 1;
  const NZ = TH * GS + 1;
  const lanes = LANES[0].map((lane) => [CORE_POS[0], ...lane]);
  const bridges = lanes.map((lane) => {
    // Đường băng qua sông gần như nằm ngang: lấy tung độ tại x = CX.
    for (let i = 1; i < lane.length; i++) {
      const a = lane[i - 1];
      const b = lane[i];
      if ((a.x - CX) * (b.x - CX) <= 0 && a.x !== b.x) return { x: CX, y: a.y + ((b.y - a.y) * (CX - a.x)) / (b.x - a.x) };
    }
    return { x: CX, y: MAP_H / 2 };
  });

  const cellAt = (x: number, z: number) => {
    const cx = Math.floor(x);
    const cz = Math.floor(z);
    if (cx < 0 || cz < 0 || cx >= nav.w || cz >= nav.h) return 1;
    return nav.terrain[cz * nav.w + cx];
  };

  const rockI = new Float32Array(NX * NZ);
  const treeI = new Float32Array(NX * NZ);
  const obstI = new Float32Array(NX * NZ);
  for (let j = 0; j < NZ; j++) {
    for (let i = 0; i < NX; i++) {
      // Lấy mẫu lệch một chút khỏi ranh giới ô để điểm nằm đúng trên vạch không bị gán ngẫu nhiên.
      const t = cellAt(X0 + i / GS + 0.01, Z0 + j / GS + 0.01);
      const k = j * NX + i;
      if (t === CELL_ROCK) rockI[k] = 1;
      else if (t !== 0) treeI[k] = 1;
      if (t !== 0) obstI[k] = 1;
    }
  }
  const rockB = boxBlur(rockI, NX, NZ, 2, 2);
  const treeB = boxBlur(treeI, NX, NZ, 2, 2);
  const obstW = boxBlur(obstI, NX, NZ, 5, 2);

  const height = new Float32Array(NX * NZ);
  const epic = CAMP_SPOTS.filter((c) => c.type === 'moon_dragon' || c.type === 'star_tortoise');
  for (let j = 0; j < NZ; j++) {
    const z = Z0 + j / GS;
    const left = riverLeft(z, RIVER_HALF_WIDTH);
    const right = riverRight(z, RIVER_HALF_WIDTH);
    for (let i = 0; i < NX; i++) {
      const x = X0 + i / GS;
      const k = j * NX + i;
      // Lòng sông: thoải ở mép, sâu dần vào giữa
      const inside = Math.min(x - left, right - x) + (worldNoise(x, z, 0.35, 2, 3) - 0.5) * 0.9;
      let bed = -0.62 * sstep(-0.7, 2.6, inside);
      if (bed < -0.01) bed -= (worldNoise(x, z, 0.9, 2, 5) - 0.5) * 0.14 * sstep(0, 1.5, inside);
      for (const c of epic) bed *= sstep(5.4, 7.6, Math.hypot(x - c.pos.x, z - c.pos.y));
      // Gò đá: dốc đứng ở mép, đỉnh gồ ghề
      const rock = sstep(0.5, 0.9, rockB[k]) * (0.5 + 0.45 * worldNoise(x, z, 0.22, 3, 11));
      // Nền rừng: nhô nhẹ và lượn sóng, càng vào sâu càng cao
      const forest = sstep(0.5, 1.0, treeB[k]) * (0.3 + 0.95 * worldNoise(x, z, 0.09, 3, 17));
      const mound = Math.max(rock, forest);
      height[k] = mound > 0.001 ? mound + bed * (1 - sstep(0, 0.3, mound)) : bed;
    }
  }

  const hAt = (i: number, j: number) => height[Math.min(NZ - 1, Math.max(0, j)) * NX + Math.min(NX - 1, Math.max(0, i))];
  const heightAt = (x: number, z: number) => {
    const fx = (x - X0) * GS;
    const fz = (z - Z0) * GS;
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    return (hAt(i, j) * (1 - tx) + hAt(i + 1, j) * tx) * (1 - tz) + (hAt(i, j + 1) * (1 - tx) + hAt(i + 1, j + 1) * tx) * tz;
  };
  const onBridge = (x: number, z: number) => {
    if (Math.abs(x - CX) > RIVER_HALF_WIDTH + BRIDGE_OVERHANG + 0.6) return false;
    for (const b of bridges) if (Math.abs(z - b.y) < BRIDGE_HALF_WIDTH) return true;
    return false;
  };
  const unitY = (x: number, z: number) => {
    if (Math.abs(x - CX) > RIVER_HALF_WIDTH + 3) return 0;
    if (onBridge(x, z)) return 0;
    const h = heightAt(x, z);
    return h < 0 ? Math.max(-0.5, h * 0.8) : 0;
  };

  // ---- mặt nạ chất liệu: đỏ = đất (đường, bãi quái), lục = đá lát (căn cứ), lam = nền rừng
  const MW = TW * MS;
  const MH = TH * MS;
  const cv = document.createElement('canvas');
  cv.width = MW;
  cv.height = MH;
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  const px = (x: number) => (x - X0) * MS;
  const pz = (z: number) => (z - Z0) * MS;
  g.fillStyle = '#0000ff';
  g.fillRect(0, 0, MW, MH);
  g.fillStyle = '#000';
  g.fillRect(px(0), pz(0), MAP_W * MS, MAP_H * MS);
  g.fillStyle = '#0000ff';
  for (let y = 0; y < nav.h; y++) {
    for (let x = 0; x < nav.w; x++) {
      if (nav.terrain[y * nav.w + x] !== 1) continue;
      g.fillRect(px(x) - 1, pz(y) - 1, MS + 2, MS + 2);
    }
  }
  g.globalCompositeOperation = 'lighter';
  g.lineCap = 'round';
  g.lineJoin = 'round';
  // Vài mảng đất trống rải rác giữa thảm cỏ
  const rng = new Rng(4242);
  for (let i = 0; i < 90; i++) {
    const x = rng.range(4, MAP_W - 4);
    const z = rng.range(4, MAP_H - 4);
    const r = rng.range(0.8, 2.6);
    g.fillStyle = `rgba(255,0,0,${rng.range(0.3, 0.55).toFixed(2)})`;
    g.beginPath();
    g.ellipse(px(x), pz(z), r * MS, r * rng.range(0.5, 1) * MS, rng.next() * 3, 0, Math.PI * 2);
    g.fill();
  }
  g.strokeStyle = '#ff0000';
  g.lineWidth = 8.7 * MS;
  for (const lane of lanes) {
    g.beginPath();
    lane.forEach((p, i) => (i === 0 ? g.moveTo(px(p.x), pz(p.y)) : g.lineTo(px(p.x), pz(p.y))));
    g.stroke();
  }
  for (const camp of CAMP_SPOTS) {
    const big = camp.type === 'moon_dragon' || camp.type === 'star_tortoise';
    g.fillStyle = big ? '#ff0000' : 'rgba(255,0,0,0.8)';
    g.beginPath();
    g.arc(px(camp.pos.x), pz(camp.pos.y), (big ? 6.6 : 3.5) * MS, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = '#00ff00';
  for (const team of [0, 1]) {
    g.beginPath();
    g.arc(px(CORE_POS[team].x), pz(CORE_POS[team].y), 18.5 * MS, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.arc(px(SPAWN_POS[team].x), pz(SPAWN_POS[team].y), (FOUNTAIN_RADIUS + 1.2) * MS, 0, Math.PI * 2);
    g.fill();
  }
  g.globalCompositeOperation = 'source-over';
  const img = g.getImageData(0, 0, MW, MH).data;
  const chan = [0, 1, 2].map((c) => {
    const f = new Float32Array(MW * MH);
    for (let i = 0; i < f.length; i++) f[i] = img[i * 4 + c] / 255;
    return boxBlur(f, MW, MH, 3, 2);
  });
  const maskData = new Uint8Array(MW * MH * 4);
  for (let i = 0; i < MW * MH; i++) {
    maskData[i * 4] = Math.round(chan[0][i] * 255);
    maskData[i * 4 + 1] = Math.round(chan[1][i] * 255);
    maskData[i * 4 + 2] = Math.round(chan[2][i] * 255);
    maskData[i * 4 + 3] = 255;
  }
  const maskTex = new THREE.DataTexture(maskData, MW, MH, THREE.RGBAFormat);
  maskTex.magFilter = THREE.LinearFilter;
  maskTex.minFilter = THREE.LinearFilter;
  maskTex.needsUpdate = true;
  const maskAt = (x: number, z: number) => {
    const ix = Math.min(MW - 1, Math.max(0, Math.round(px(x))));
    const iz = Math.min(MH - 1, Math.max(0, Math.round(pz(z))));
    const i = iz * MW + ix;
    return { dirt: chan[0][i], stone: chan[1][i], forest: chan[2][i] };
  };

  // ---- texture độ cao cho shader nước
  const hData = new Uint8Array(NX * NZ * 4);
  for (let i = 0; i < NX * NZ; i++) {
    hData[i * 4] = Math.round(clamp01((height[i] - H_MIN) / H_RANGE) * 255);
    hData[i * 4 + 3] = 255;
  }
  const heightTex = new THREE.DataTexture(hData, NX, NZ, THREE.RGBAFormat);
  heightTex.magFilter = heightTex.minFilter = THREE.LinearFilter;
  heightTex.needsUpdate = true;

  // ---- vật liệu
  const aniso = Math.min(8, maxAnisotropy);
  const uniforms = {
    uMask: { value: maskTex },
    uGrass: { value: grassTexture(512, aniso) },
    uDirt: { value: dirtTexture(512, aniso) },
    uRock: { value: rockTexture(512, aniso) },
    uStone: { value: pavingTexture(512, aniso) },
    uNoise: { value: noiseTexture(256) },
    uRect: { value: new THREE.Vector4(X0, Z0, 1 / TW, 1 / TH) },
  };
  const material = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aTerrain;\nvarying vec3 vTPos;\nvarying vec3 vTNrm;\nvarying vec2 vTAttr;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTPos = position;\nvTNrm = normal;\nvTAttr = aTerrain;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + TERRAIN_PARS)
      .replace('#include <map_fragment>', TERRAIN_COLOR)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = tRough;')
      .replace('#include <normal_fragment_maps>', 'normal = tPerturb(-vViewPosition, normal, tDH, faceDirection);');
  };
  material.customProgramCacheKey = () => 'terrain-v1';

  // ---- lưới, chia ô để phần ngoài khung nhìn không phải vẽ
  const group = new THREE.Group();
  const CH = 32 * GS;
  for (let cj = 0; cj < NZ - 1; cj += CH) {
    for (let ci = 0; ci < NX - 1; ci += CH) {
      const nx = Math.min(CH, NX - 1 - ci) + 1;
      const nz = Math.min(CH, NZ - 1 - cj) + 1;
      const pos = new Float32Array(nx * nz * 3);
      const nrm = new Float32Array(nx * nz * 3);
      const att = new Float32Array(nx * nz * 2);
      for (let j = 0; j < nz; j++) {
        for (let i = 0; i < nx; i++) {
          const gi = ci + i;
          const gj = cj + j;
          const k = j * nx + i;
          const h = hAt(gi, gj);
          pos[k * 3] = X0 + gi / GS;
          pos[k * 3 + 1] = h;
          pos[k * 3 + 2] = Z0 + gj / GS;
          const dx = (hAt(gi + 1, gj) - hAt(gi - 1, gj)) * GS * 0.5;
          const dz = (hAt(gi, gj + 1) - hAt(gi, gj - 1)) * GS * 0.5;
          const l = Math.hypot(dx, 1, dz);
          nrm[k * 3] = -dx / l;
          nrm[k * 3 + 1] = 1 / l;
          nrm[k * 3 + 2] = -dz / l;
          const gk = gj * NX + gi;
          // Tối dần quanh chân vật cản (giả bóng che khuất của ánh sáng môi trường)
          att[k * 2] = 1 - 0.42 * sstep(0.12, 0.75, obstW[gk]);
          att[k * 2 + 1] = sstep(0.3, 0.8, rockB[gk]);
        }
      }
      const idx = new Uint16Array((nx - 1) * (nz - 1) * 6);
      let o = 0;
      for (let j = 0; j < nz - 1; j++) {
        for (let i = 0; i < nx - 1; i++) {
          const a = j * nx + i;
          const b = a + 1;
          const c = a + nx;
          const d = c + 1;
          idx[o++] = a;
          idx[o++] = c;
          idx[o++] = b;
          idx[o++] = b;
          idx[o++] = c;
          idx[o++] = d;
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
      geo.setAttribute('aTerrain', new THREE.BufferAttribute(att, 2));
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
      geo.computeBoundingSphere();
      geo.computeBoundingBox();
      const mesh = new THREE.Mesh(geo, material);
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
  }

  return {
    group, heightAt, unitY, maskAt, onBridge, heightTex, heightMin: H_MIN, heightRange: H_RANGE,
    rect: uniforms.uRect.value, bridges,
  };
}

const TERRAIN_PARS = /* glsl */ `
uniform sampler2D uMask;
uniform sampler2D uGrass;
uniform sampler2D uDirt;
uniform sampler2D uRock;
uniform sampler2D uStone;
uniform sampler2D uNoise;
uniform vec4 uRect;
varying vec3 vTPos;
varying vec3 vTNrm;
varying vec2 vTAttr;

// Trộn bốn chất liệu tại điểm p. Kênh alpha là độ gồ ghề, vừa để tính pháp tuyến vừa để mép các mảng ăn theo
// chỗ lồi lõm (cỏ mọc vào kẽ đá, sỏi nhô lên giữa cỏ) thay vì mờ đều.
vec4 tLayer(vec2 p, vec3 m, float cliff, float bed, float rockTop, vec3 nz) {
  vec4 g = texture2D(uGrass, p * 0.21);
  vec4 d = texture2D(uDirt, p * 0.15);
  vec4 r = texture2D(uRock, p * 0.19);
  vec4 s = texture2D(uStone, p * 0.125);
  // Thảm cỏ đổi sắc theo từng vùng: chỗ xanh thẫm, chỗ ngả vàng nắng
  g.rgb *= mix(vec3(0.74, 0.84, 0.80), vec3(1.20, 1.12, 0.88), nz.x);
  // Nền rừng: đất mùn ẩm, cỏ thưa và sẫm
  vec3 soil = d.rgb * vec3(0.40, 0.43, 0.30);
  g.rgb = mix(g.rgb, mix(g.rgb * vec3(0.52, 0.66, 0.50), soil, 0.5), m.b);
  vec4 c = g;
  float wd = smoothstep(0.38, 0.6, m.r + (d.a - g.a) * 0.28 + (nz.y - 0.5) * 0.4);
  d.rgb *= mix(vec3(0.86, 0.84, 0.82), vec3(1.10, 1.06, 1.0), nz.x);
  c = mix(c, d, wd);
  float ws = smoothstep(0.42, 0.58, m.g + (s.a - 0.55) * 0.22 + (nz.y - 0.5) * 0.12);
  c = mix(c, s, ws);
  // Đỉnh gò đá: cỏ rêu, đá trồi lên ở chỗ gồ cao
  float wr = smoothstep(0.5, 0.7, rockTop * 0.46 + (r.a - g.a) * 0.4 + (nz.z - 0.5) * 0.36);
  c.rgb = mix(c.rgb, c.rgb * vec3(0.72, 0.84, 0.66), rockTop * (1.0 - wr));
  c = mix(c, r, max(cliff, wr));
  // Lòng sông: cát sỏi ướt
  vec4 b = vec4(d.rgb * vec3(0.78, 0.84, 0.76) + vec3(0.03, 0.05, 0.04), d.a);
  c = mix(c, b, bed);
  return c;
}

vec3 tPerturb(vec3 surfPos, vec3 surfNorm, vec2 dHdxy, float faceDir) {
  vec3 sx = normalize(dFdx(surfPos));
  vec3 sy = normalize(dFdy(surfPos));
  vec3 r1 = cross(sy, surfNorm);
  vec3 r2 = cross(surfNorm, sx);
  float det = dot(sx, r1) * faceDir;
  vec3 grad = sign(det) * (dHdxy.x * r1 + dHdxy.y * r2);
  return normalize(abs(det) * surfNorm - grad);
}
`;

const TERRAIN_COLOR = /* glsl */ `
vec2 tp = vTPos.xz;
vec3 tnA = texture2D(uNoise, tp * 0.0117).rgb;
vec3 tnB = texture2D(uNoise, tp * 0.073 + 0.31).rgb;
vec2 tWarp = (tnB.xy - 0.5) * 1.5;
vec3 tm = texture2D(uMask, (tp + tWarp - uRect.xy) * uRect.zw).rgb;
float tNy = normalize(vTNrm).y;
float tCliff = smoothstep(0.88, 0.7, tNy) * smoothstep(0.03, 0.22, vTPos.y);
float tBed = smoothstep(-0.03, -0.15, vTPos.y);
vec3 tnz = vec3(tnA.r * 0.7 + tnB.b * 0.3, tnB.g, tnA.g);
vec2 tdx = dFdx(tp);
vec2 tdy = dFdy(tp);
vec4 tc = tLayer(tp, tm, tCliff, tBed, vTAttr.y, tnz);
float thx = tLayer(tp + tdx, tm, tCliff, tBed, vTAttr.y, tnz).a;
float thy = tLayer(tp + tdy, tm, tCliff, tBed, vTAttr.y, tnz).a;
vec2 tDH = (vec2(thx, thy) - tc.a) * 0.11;
diffuseColor.rgb = tc.rgb * vTAttr.x;
float tRough = mix(0.94, 0.5, tBed);
`;
