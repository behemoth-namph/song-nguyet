// Bụi cỏ cao: nơi ẩn nấp. Đơn vị đứng trong bụi chỉ lộ với kẻ đứng cùng bụi hoặc với mắt (luật nằm ở sim/vision.ts).
// Ở đây dựng hình: một lớp nền sẫm ôm theo mặt đất và hàng nghìn khóm cỏ cao đung đưa theo gió, đúng trên các ô
// mà mô phỏng coi là bụi cỏ (NavGrid.brush) để nhìn thấy đâu thì ẩn được đó.

import * as THREE from 'three';
import type { NavGrid } from '../sim/navgrid';
import { Rng } from '../sim/types';
import { MAP_W, MAP_H } from '../sim/map';
import { terrainHeight } from './environment';

const srgb = (r: number, g: number, b: number) => new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);

/** Một khóm cỏ cao (≈ 1 đơn vị khi tỉ lệ = 1): các lá thuôn nhọn ba đốt, ngả ra ngoài, vài lá có bông ở ngọn. */
function tallTuft(seed: number): THREE.BufferGeometry {
  const rng = new Rng(seed);
  const pos: number[] = [];
  const col: number[] = [];
  const nrm: number[] = [];
  const base = srgb(22, 62, 34);
  const mid = srgb(52, 112, 52);
  const tipA = srgb(128, 170, 70);
  const tipB = srgb(196, 190, 110);
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, ca: THREE.Color, cb: THREE.Color, cc: THREE.Color, n: THREE.Vector3) => {
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    col.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
    for (let i = 0; i < 3; i++) nrm.push(n.x, n.y, n.z);
  };
  const blades = 7;
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2 + rng.range(-0.5, 0.5);
    const r = rng.range(0.03, 0.2);
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const ang = a + rng.range(-0.6, 0.6);
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    const px = -dz;
    const pz = dx;
    const h = rng.range(0.7, 1.05);
    const w = rng.range(0.035, 0.055);
    const lean = rng.range(0.1, 0.34);
    const tip = rng.next() < 0.25 ? tipB : tipA;
    // Pháp tuyến gần thẳng đứng: cỏ bắt sáng như mặt đất bên dưới, không lốm đốm theo hướng từng lá
    const n = new THREE.Vector3(dx * 0.3, 1, dz * 0.3).normalize();
    const at = (t: number, side: number) => new THREE.Vector3(x + dx * lean * t * t + px * w * side * (1 - t * 0.75), h * t, z + dz * lean * t * t + pz * w * side * (1 - t * 0.75));
    const c1 = base.clone().lerp(mid, 0.8);
    const c2 = mid.clone().lerp(tip, 0.6);
    tri(at(0, -1), at(0, 1), at(0.4, 1), base, base, c1, n);
    tri(at(0, -1), at(0.4, 1), at(0.4, -1), base, c1, c1, n);
    tri(at(0.4, -1), at(0.4, 1), at(0.75, 1), c1, c1, c2, n);
    tri(at(0.4, -1), at(0.75, 1), at(0.75, -1), c1, c2, c2, n);
    tri(at(0.75, -1), at(0.75, 1), at(1, 0), c2, c2, tip, n);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  return g;
}

export interface BrushView {
  update(time: number): void;
}

/** Dựng toàn bộ bụi cỏ của bản đồ. Gọi sau khi địa hình đã dựng (để lấy đúng cao độ mặt đất). */
export function buildBrush(scene: THREE.Scene, nav: NavGrid): BrushView {
  const W = MAP_W;
  const H = MAP_H;
  const brush = nav.brush;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : brush[y * W + x]);
  const uTime = { value: 0 };

  // ---- lớp nền: mỗi ô bụi một ô vuông ôm mặt đất, độ đậm ở từng góc lấy theo số ô bụi quanh góc đó nên mép bụi mờ dần
  const pos: number[] = [];
  const col: number[] = [];
  const cornerA = (x: number, y: number) => ((at(x - 1, y - 1) ? 1 : 0) + (at(x, y - 1) ? 1 : 0) + (at(x - 1, y) ? 1 : 0) + (at(x, y) ? 1 : 0)) / 4;
  const seen = new Set<number>();
  const cells: number[] = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!at(x, y)) continue;
      cells.push(y * W + x);
      // Vẽ cả vành ô bao quanh để mép mờ lan ra ngoài bụi nửa ô
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const cx = x + ox;
          const cy = y + oy;
          const key = cy * W + cx;
          if (cx < 0 || cy < 0 || cx >= W || cy >= H || seen.has(key)) continue;
          seen.add(key);
          const quad: [number, number][] = [[cx, cy], [cx, cy + 1], [cx + 1, cy + 1], [cx, cy], [cx + 1, cy + 1], [cx + 1, cy]];
          for (const [vx, vy] of quad) {
            pos.push(vx, terrainHeight(vx, vy) + 0.045, vy);
            const a = cornerA(vx, vy);
            col.push(0.03, 0.105, 0.05, a * a * (3 - 2 * a) * 0.62);
          }
        }
      }
    }
  }
  const floorGeo = new THREE.BufferGeometry();
  floorGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  floorGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  floorGeo.computeVertexNormals();
  const floor = new THREE.Mesh(
    floorGeo,
    new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  );
  floor.receiveShadow = true;
  floor.renderOrder = 2;
  scene.add(floor);

  // ---- khóm cỏ: vài kiểu lưới, rải đều trong từng ô, mép bụi thưa và thấp hơn giữa bụi
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uBrushTime = uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uBrushTime;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        {
          vec3 bo = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          float ph = bo.x * 0.37 + bo.z * 0.29;
          float lift = position.y * position.y;
          float gust = sin(uBrushTime * 1.3 + ph) + 0.5 * sin(uBrushTime * 2.6 + ph * 1.9);
          transformed.x += gust * 0.085 * lift;
          transformed.z += gust * 0.05 * lift;
          transformed.xz += 0.03 * lift * vec2(sin(uBrushTime * 3.7 + position.x * 9.0 + ph), cos(uBrushTime * 3.1 + position.z * 9.0 + ph));
        }`,
      );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\n#ifdef DOUBLE_SIDED\n  normal *= faceDirection;\n#endif',
    );
  };
  const KINDS = 4;
  const PER_CELL = 7;
  const lists: THREE.Matrix4[][] = Array.from({ length: KINDS }, () => []);
  const rng = new Rng(90210);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  for (const c of cells) {
    const cx = c % W;
    const cy = (c - cx) / W;
    // Ô nằm giữa bụi (bốn phía đều là bụi) thì cỏ cao và dày; ô ở mép thì thấp, thưa hơn
    const inner = ((at(cx - 1, cy) ? 1 : 0) + (at(cx + 1, cy) ? 1 : 0) + (at(cx, cy - 1) ? 1 : 0) + (at(cx, cy + 1) ? 1 : 0)) / 4;
    const count = Math.round(PER_CELL * (0.6 + 0.4 * inner));
    for (let i = 0; i < count; i++) {
      const x = cx + rng.next();
      const z = cy + rng.next();
      const height = (1.15 + rng.next() * 0.55) * (0.72 + 0.28 * inner);
      const wide = 0.95 + rng.next() * 0.5;
      p.set(x, terrainHeight(x, z) - 0.03, z);
      q.setFromAxisAngle(up, rng.next() * Math.PI * 2);
      s.set(wide, height, wide);
      lists[Math.floor(rng.next() * KINDS) % KINDS].push(m.compose(p, q, s).clone());
    }
  }
  lists.forEach((list, k) => {
    if (!list.length) return;
    const im = new THREE.InstancedMesh(tallTuft(4100 + k * 17), mat, list.length);
    list.forEach((mm, i) => im.setMatrixAt(i, mm));
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = false;
    im.receiveShadow = true;
    // Bụi rải khắp bản đồ: bỏ loại khỏi khung hình theo cả khối (khối bao trùm gần hết bản đồ nên cũng chẳng loại được gì)
    im.frustumCulled = false;
    scene.add(im);
  });

  return {
    update(time: number) {
      uTime.value = time;
    },
  };
}

/** Tô các bụi cỏ lên ảnh nền của bản đồ nhỏ (`scale` điểm ảnh cho mỗi ô). */
export function paintBrushOnMap(canvas: HTMLCanvasElement, nav: NavGrid, scale: number) {
  const g = canvas.getContext('2d')!;
  g.save();
  g.fillStyle = 'rgba(18, 74, 40, 0.9)';
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      if (!nav.brush[y * MAP_W + x]) continue;
      g.beginPath();
      g.arc((x + 0.5) * scale, (y + 0.5) * scale, scale * 0.8, 0, Math.PI * 2);
      g.fill();
    }
  }
  g.fillStyle = 'rgba(120, 190, 96, 0.55)';
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      if (!nav.brush[y * MAP_W + x]) continue;
      g.fillRect((x + 0.3) * scale, (y + 0.3) * scale, scale * 0.4, scale * 0.4);
    }
  }
  g.restore();
}
