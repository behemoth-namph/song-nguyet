// Thực vật và đạo cụ dựng bằng mã (không cần file model): cây tán rậm, bụi cây, cỏ, hoa, lá súng, cầu gỗ.
// Mỗi loại là một lưới nhỏ được dựng hàng trăm đến hàng chục nghìn bản (InstancedMesh), chia theo ô của bản đồ
// để phần nằm ngoài khung nhìn không phải vẽ. Tán lá và cỏ đung đưa theo gió ngay trong shader.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Rng } from '../sim/types';

/** Đồng hồ gió dùng chung cho mọi vật liệu thực vật; scene cập nhật mỗi khung hình. */
export const wind = { uTime: { value: 0 } };

const srgb = (r: number, g: number, b: number) => new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);

export interface Spot {
  x: number;
  y: number;
  z: number;
  /** Tỉ lệ phóng. */
  s: number;
  rot: number;
  /** Màu nhân riêng của từng bản. */
  tint?: THREE.Color;
  /** Tỉ lệ phóng theo chiều cao so với `s` (mặc định 1). */
  sy?: number;
}

const CHUNK = 28;

/** Dựng các bản của một lưới, gom theo ô vuông CHUNK×CHUNK. */
export function scatter(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  list: Spot[],
  opts: { cast?: boolean; receive?: boolean; depth?: THREE.Material } = {},
): THREE.Group {
  const group = new THREE.Group();
  const chunks = new Map<number, Spot[]>();
  for (const p of list) {
    const k = Math.floor((p.x + 64) / CHUNK) * 256 + Math.floor((p.z + 64) / CHUNK);
    const arr = chunks.get(k);
    if (arr) arr.push(p);
    else chunks.set(k, [p]);
  }
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const white = new THREE.Color(1, 1, 1);
  const tinted = list.some((p) => p.tint);
  for (const arr of chunks.values()) {
    const im = new THREE.InstancedMesh(geometry, material, arr.length);
    arr.forEach((p, i) => {
      q.setFromAxisAngle(up, p.rot);
      m.compose(new THREE.Vector3(p.x, p.y, p.z), q, new THREE.Vector3(p.s, p.s * (p.sy ?? 1), p.s));
      im.setMatrixAt(i, m);
      if (tinted) im.setColorAt(i, p.tint ?? white);
    });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.castShadow = !!opts.cast;
    im.receiveShadow = opts.receive ?? true;
    if (opts.depth) im.customDepthMaterial = opts.depth;
    im.computeBoundingSphere();
    im.computeBoundingBox();
    group.add(im);
  }
  return group;
}

// ------------------------------------------------------------------ gió

/** Thêm đung đưa theo gió vào một vật liệu: đỉnh càng cao (trong hệ toạ độ của lưới) lắc càng mạnh. */
function addWind(material: THREE.Material, sway: number, flutter: number, extra?: (shader: THREE.WebGLProgramParametersWithUniforms) => void) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = wind.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWindTime;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        {
          #ifdef USE_INSTANCING
            vec3 wOrigin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          #else
            vec3 wOrigin = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          #endif
          float wPhase = wOrigin.x * 0.31 + wOrigin.z * 0.23;
          float wLift = max(position.y, 0.0);
          float wGust = sin(uWindTime * 1.25 + wPhase) + 0.45 * sin(uWindTime * 2.3 + wPhase * 1.7);
          transformed.x += wGust * ${sway.toFixed(4)} * wLift;
          transformed.z += wGust * ${(sway * 0.55).toFixed(4)} * wLift;
          transformed.xz += ${flutter.toFixed(4)} * wLift * vec2(sin(uWindTime * 3.4 + position.x * 7.0 + wPhase), cos(uWindTime * 2.9 + position.z * 7.0 + wPhase));
        }`,
      );
    extra?.(shader);
  };
}

// ------------------------------------------------------------------ tán lá

let leafTex: THREE.DataTexture | null = null;

/** Một chùm lá vẽ tay trên nền trong suốt; mỗi mảnh của tán cây dán một chùm như vậy. */
function leafTexture(): THREE.DataTexture {
  if (leafTex) return leafTex;
  const S = 256;
  const mk = () => {
    const c = document.createElement('canvas');
    c.width = c.height = S;
    return c;
  };
  const colour = mk();
  const alpha = mk();
  const gc = colour.getContext('2d', { willReadFrequently: true })!;
  const ga = alpha.getContext('2d', { willReadFrequently: true })!;
  gc.fillStyle = 'rgb(150,178,104)';
  gc.fillRect(0, 0, S, S);
  ga.fillStyle = '#000';
  ga.fillRect(0, 0, S, S);
  const rng = new Rng(909);
  const leaf = (g: CanvasRenderingContext2D, x: number, y: number, ang: number, len: number, wid: number, fill: string | CanvasGradient) => {
    g.save();
    g.translate(x, y);
    g.rotate(ang);
    g.fillStyle = fill;
    g.beginPath();
    g.moveTo(0, 0);
    g.quadraticCurveTo(len * 0.35, -wid, len, 0);
    g.quadraticCurveTo(len * 0.35, wid, 0, 0);
    g.fill();
    g.restore();
  };
  // Lá xếp thành nhiều vòng quanh tâm, vòng ngoài vẽ trước để lá trong đè lên
  for (let ring = 3; ring >= 0; ring--) {
    const count = [7, 11, 14, 16][ring];
    const dist = [10, 38, 66, 90][ring];
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rng.range(-0.25, 0.25) + ring * 0.4;
      const d = dist + rng.range(-9, 9);
      const x = S / 2 + Math.cos(a) * d * 0.55;
      const y = S / 2 + Math.sin(a) * d * 0.55;
      const len = rng.range(46, 64) * (ring === 3 ? 0.8 : 1);
      const wid = len * rng.range(0.26, 0.36);
      const ang = a + rng.range(-0.5, 0.5);
      const tone = rng.range(0.78, 1.0) - ring * 0.035;
      const grad = gc.createLinearGradient(0, 0, len, 0);
      grad.addColorStop(0, `rgb(${Math.round(150 * tone)},${Math.round(184 * tone)},${Math.round(108 * tone)})`);
      grad.addColorStop(1, `rgb(${Math.round(236 * tone)},${Math.round(248 * tone)},${Math.round(190 * tone)})`);
      leaf(gc, x, y, ang, len, wid, grad);
      // Gân lá
      gc.save();
      gc.translate(x, y);
      gc.rotate(ang);
      gc.strokeStyle = 'rgba(96,128,70,0.55)';
      gc.lineWidth = 1.2;
      gc.beginPath();
      gc.moveTo(2, 0);
      gc.lineTo(len * 0.92, 0);
      gc.stroke();
      gc.restore();
      leaf(ga, x, y, ang, len, wid, '#fff');
    }
  }
  const cd = gc.getImageData(0, 0, S, S).data;
  const ad = ga.getImageData(0, 0, S, S).data;
  const data = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    data[i * 4] = cd[i * 4];
    data[i * 4 + 1] = cd[i * 4 + 1];
    data[i * 4 + 2] = cd[i * 4 + 2];
    data[i * 4 + 3] = ad[i * 4];
  }
  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  leafTex = tex;
  return tex;
}

interface Blob {
  c: THREE.Vector3;
  r: number;
  quads: number;
}

/**
 * Tán lá: mỗi "cụm" là một quả cầu phủ bằng các mảnh phẳng dán chùm lá. Pháp tuyến của mọi đỉnh hướng ra từ tâm tán
 * (không theo mặt phẳng của mảnh) nên cả tán bắt sáng như một khối tròn mềm, không lộ từng mảnh.
 */
function canopyGeometry(blobs: Blob[], centre: THREE.Vector3, palette: { shade: THREE.Color; mid: THREE.Color; sun: THREE.Color }, rng: Rng): THREE.BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const dir = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const bitangent = new THREE.Vector3();
  const quadN = new THREE.Vector3();
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const c = new THREE.Color();
  let minY = Infinity;
  let maxY = -Infinity;
  for (const b of blobs) {
    minY = Math.min(minY, b.c.y - b.r);
    maxY = Math.max(maxY, b.c.y + b.r);
  }
  for (const b of blobs) {
    for (let k = 0; k < b.quads; k++) {
      // Hướng ngẫu nhiên, ưu tiên nửa trên (mặt dưới tán gần như không ai thấy)
      do {
        dir.set(rng.range(-1, 1), rng.range(-0.45, 1), rng.range(-1, 1));
      } while (dir.lengthSq() > 1 || dir.lengthSq() < 0.05);
      dir.normalize();
      const centreQ = v.copy(b.c).addScaledVector(dir, b.r * rng.range(0.62, 0.9)).clone();
      quadN.copy(dir).add(new THREE.Vector3(rng.range(-0.55, 0.55), rng.range(-0.2, 0.6), rng.range(-0.55, 0.55))).normalize();
      tangent.set(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).cross(quadN).normalize();
      bitangent.copy(quadN).cross(tangent);
      const size = b.r * rng.range(0.85, 1.2);
      const base = pos.length / 3;
      const tone = rng.range(0.86, 1.12);
      const sunny = rng.next() < 0.3;
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        v.copy(centreQ).addScaledVector(tangent, sx * size * 0.5).addScaledVector(bitangent, sy * size * 0.5);
        pos.push(v.x, v.y, v.z);
        n.copy(v).sub(centre).normalize().multiplyScalar(0.7).addScaledVector(dir, 0.3);
        n.y += 0.25;
        n.normalize();
        nrm.push(n.x, n.y, n.z);
        // Dưới tán và trong lòng tán tối, đỉnh tán sáng và ngả vàng
        const hgt = (v.y - minY) / (maxY - minY);
        const lit = THREE.MathUtils.clamp(hgt * 0.75 + (dir.y * 0.5 + 0.5) * 0.35, 0, 1);
        c.copy(palette.shade).lerp(palette.mid, THREE.MathUtils.smoothstep(lit, 0.1, 0.7));
        if (sunny) c.lerp(palette.sun, THREE.MathUtils.smoothstep(lit, 0.45, 0.95) * 0.8);
        c.multiplyScalar(tone);
        col.push(c.r, c.g, c.b);
        uv.push(sx * 0.5 + 0.5, sy * 0.5 + 0.5);
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  return geo;
}

let foliage: { material: THREE.Material; depth: THREE.Material } | null = null;

function foliageMaterial() {
  if (foliage) return foliage;
  const map = leafTexture();
  const material = new THREE.MeshLambertMaterial({ map, vertexColors: true, alphaTest: 0.42, side: THREE.DoubleSide });
  addWind(material, 0.02, 0.012, (shader) => {
    // Mặt sau của mảnh lá không lật pháp tuyến: cả tán chiếu sáng theo pháp tuyến hình cầu đã tính sẵn.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\n#ifdef DOUBLE_SIDED\n  normal *= faceDirection;\n#endif',
    );
  });
  const depth = new THREE.MeshDepthMaterial({ map, alphaTest: 0.42, side: THREE.DoubleSide });
  foliage = { material, depth };
  return foliage;
}

function cylinder(a: THREE.Vector3, b: THREE.Vector3, ra: number, rb: number, sides: number, ca: THREE.Color, cb: THREE.Color): THREE.BufferGeometry {
  const len = a.distanceTo(b);
  const geo = new THREE.CylinderGeometry(rb, ra, len, sides, 1, true);
  geo.translate(0, len / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  geo.applyQuaternion(q);
  geo.translate(a.x, a.y, a.z);
  const p = geo.getAttribute('position');
  const col = new Float32Array(p.count * 3);
  const c = new THREE.Color();
  const ab = b.clone().sub(a);
  for (let i = 0; i < p.count; i++) {
    const t = THREE.MathUtils.clamp(new THREE.Vector3(p.getX(i), p.getY(i), p.getZ(i)).sub(a).dot(ab) / ab.lengthSq(), 0, 1);
    c.copy(ca).lerp(cb, t);
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.deleteAttribute('uv');
  return geo;
}

export interface TreeKind {
  canopy: THREE.BufferGeometry;
  trunk: THREE.BufferGeometry;
  /** Chiều cao của cây khi bán kính tán = 1. */
  height: number;
}

const PALETTES = [
  { shade: srgb(26, 62, 22), mid: srgb(62, 116, 30), sun: srgb(150, 176, 50) },
  { shade: srgb(34, 70, 20), mid: srgb(86, 132, 32), sun: srgb(178, 190, 56) },
  { shade: srgb(20, 56, 30), mid: srgb(48, 104, 40), sun: srgb(120, 164, 60) },
];

/** Ba dáng cây lá rộng, tán có bán kính ngang ≈ 1 và gốc tại y = 0. */
export function treeKinds(): TreeKind[] {
  const bark0 = srgb(52, 36, 24);
  const bark1 = srgb(104, 78, 50);
  return PALETTES.map((palette, i) => {
    const rng = new Rng(300 + i * 17);
    const trunkH = 0.95 + i * 0.12;
    const top = new THREE.Vector3(rng.range(-0.08, 0.08), trunkH, rng.range(-0.08, 0.08));
    const blobs: Blob[] = [{ c: new THREE.Vector3(top.x, trunkH + 0.42, top.z), r: 0.6, quads: 34 }];
    const parts: THREE.BufferGeometry[] = [
      cylinder(new THREE.Vector3(0, -0.15, 0), new THREE.Vector3(top.x * 0.5, 0.22, top.z * 0.5), 0.3, 0.17, 8, bark0, bark0),
      cylinder(new THREE.Vector3(top.x * 0.5, 0.22, top.z * 0.5), top, 0.17, 0.11, 8, bark0, bark1),
    ];
    const arms = 5 + (i % 2);
    for (let k = 0; k < arms; k++) {
      const a = (k / arms) * Math.PI * 2 + rng.range(-0.3, 0.3);
      const d = rng.range(0.46, 0.6);
      const c = new THREE.Vector3(Math.cos(a) * d, trunkH + rng.range(-0.08, 0.2), Math.sin(a) * d);
      blobs.push({ c, r: rng.range(0.42, 0.52), quads: 26 });
      if (k % 2 === 0) parts.push(cylinder(new THREE.Vector3(top.x * 0.7, trunkH * 0.62, top.z * 0.7), c.clone().multiplyScalar(0.8), 0.08, 0.035, 5, bark1, bark1));
    }
    const canopy = canopyGeometry(blobs, new THREE.Vector3(0, trunkH + 0.05, 0), palette, rng);
    const trunk = mergeGeometries(parts)!;
    return { canopy, trunk, height: trunkH + 1.0 };
  });
}

/** Bụi cây thấp (cùng kiểu tán lá, không có thân), bán kính ngang ≈ 1. */
export function bushGeometry(): THREE.BufferGeometry {
  const rng = new Rng(555);
  const blobs: Blob[] = [
    { c: new THREE.Vector3(0, 0.38, 0), r: 0.62, quads: 22 },
    { c: new THREE.Vector3(0.48, 0.26, 0.1), r: 0.44, quads: 14 },
    { c: new THREE.Vector3(-0.42, 0.24, -0.2), r: 0.42, quads: 14 },
    { c: new THREE.Vector3(0.05, 0.22, 0.46), r: 0.4, quads: 12 },
  ];
  return canopyGeometry(blobs, new THREE.Vector3(0, -0.1, 0), PALETTES[1], rng);
}

export function buildTrees(kinds: TreeKind[], lists: Spot[][]): THREE.Group {
  const group = new THREE.Group();
  const { material, depth } = foliageMaterial();
  const bark = new THREE.MeshLambertMaterial({ vertexColors: true });
  kinds.forEach((k, i) => {
    if (!lists[i] || lists[i].length === 0) return;
    group.add(scatter(k.canopy, material, lists[i], { cast: true, receive: false, depth }));
    group.add(scatter(k.trunk, bark, lists[i], { cast: true, receive: true }));
  });
  return group;
}

export function buildBushes(list: Spot[]): THREE.Group {
  const { material, depth } = foliageMaterial();
  return scatter(bushGeometry(), material, list, { cast: true, receive: false, depth });
}

// ------------------------------------------------------------------ cỏ và hoa

function pushTri(pos: number[], col: number[], nrm: number[], a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, ca: THREE.Color, cb: THREE.Color, cc: THREE.Color, n: THREE.Vector3) {
  pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  col.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
  for (let i = 0; i < 3; i++) nrm.push(n.x, n.y, n.z);
}

function finish(pos: number[], col: number[], nrm: number[]): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  return geo;
}

/** Một ngọn lá cỏ: dải thuôn nhọn hai đốt, ngả ra ngoài. Pháp tuyến gần thẳng đứng để cỏ sáng như mặt đất bên dưới. */
function blade(pos: number[], col: number[], nrm: number[], x: number, z: number, ang: number, h: number, w: number, lean: number, base: THREE.Color, tip: THREE.Color) {
  const dx = Math.cos(ang);
  const dz = Math.sin(ang);
  const px = -dz;
  const pz = dx;
  const mid = base.clone().lerp(tip, 0.55);
  const n = new THREE.Vector3(dx * 0.35, 1, dz * 0.35).normalize();
  const b0 = new THREE.Vector3(x - px * w, 0, z - pz * w);
  const b1 = new THREE.Vector3(x + px * w, 0, z + pz * w);
  const m0 = new THREE.Vector3(x + dx * lean * 0.35 - px * w * 0.7, h * 0.55, z + dz * lean * 0.35 - pz * w * 0.7);
  const m1 = new THREE.Vector3(x + dx * lean * 0.35 + px * w * 0.7, h * 0.55, z + dz * lean * 0.35 + pz * w * 0.7);
  const t = new THREE.Vector3(x + dx * lean, h, z + dz * lean);
  pushTri(pos, col, nrm, b0, b1, m1, base, base, mid, n);
  pushTri(pos, col, nrm, b0, m1, m0, base, mid, mid, n);
  pushTri(pos, col, nrm, m0, m1, t, mid, mid, tip, n);
}

/** Một khóm cỏ (cao ≈ 0.35 khi tỉ lệ = 1). */
export function tuftGeometry(seed: number, blades = 7): THREE.BufferGeometry {
  const rng = new Rng(seed);
  const pos: number[] = [];
  const col: number[] = [];
  const nrm: number[] = [];
  const base = srgb(44, 92, 26);
  const tipA = srgb(122, 164, 50);
  const tipB = srgb(160, 180, 70);
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2 + rng.range(-0.4, 0.4);
    const r = rng.range(0.02, 0.14);
    blade(pos, col, nrm, Math.cos(a) * r, Math.sin(a) * r, a + rng.range(-0.5, 0.5), rng.range(0.22, 0.4), rng.range(0.022, 0.034), rng.range(0.06, 0.2), base, rng.next() < 0.3 ? tipB : tipA);
  }
  return finish(pos, col, nrm);
}

function disc(pos: number[], col: number[], nrm: number[], c: THREE.Vector3, r: number, sides: number, tilt: THREE.Vector3, inner: THREE.Color, outer: THREE.Color) {
  const n = tilt.clone().normalize();
  const t = new THREE.Vector3(1, 0, 0).cross(n).normalize();
  const b = n.clone().cross(t);
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const p0 = c.clone().addScaledVector(t, Math.cos(a0) * r).addScaledVector(b, Math.sin(a0) * r);
    const p1 = c.clone().addScaledVector(t, Math.cos(a1) * r).addScaledVector(b, Math.sin(a1) * r);
    pushTri(pos, col, nrm, c, p1, p0, inner, outer, outer, new THREE.Vector3(0, 1, 0));
  }
}

function cone(pos: number[], col: number[], nrm: number[], base: THREE.Vector3, r: number, h: number, sides: number, c0: THREE.Color, c1: THREE.Color) {
  const tip = base.clone().add(new THREE.Vector3(0, h, 0));
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const p0 = base.clone().add(new THREE.Vector3(Math.cos(a0) * r, 0, Math.sin(a0) * r));
    const p1 = base.clone().add(new THREE.Vector3(Math.cos(a1) * r, 0, Math.sin(a1) * r));
    const n = new THREE.Vector3(Math.cos((a0 + a1) / 2), 0.9, Math.sin((a0 + a1) / 2)).normalize();
    pushTri(pos, col, nrm, p0, tip, p1, c0, c1, c0, n);
  }
}

/** Khóm hoa. `kind`: 0 = hoa chuông tím mọc thành bông dài, 1 = cúc trắng, 2 = hoa vàng. */
export function flowerGeometry(kind: number): THREE.BufferGeometry {
  const rng = new Rng(700 + kind * 13);
  const pos: number[] = [];
  const col: number[] = [];
  const nrm: number[] = [];
  const leafBase = srgb(38, 84, 30);
  const leafTip = srgb(96, 146, 54);
  if (kind === 0) {
    const lo = srgb(92, 72, 176);
    const hi = srgb(176, 150, 232);
    for (let i = 0; i < 4; i++) {
      const a = rng.next() * 6.28;
      const r = rng.range(0, 0.2);
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const h = rng.range(0.36, 0.62);
      blade(pos, col, nrm, x, z, a, h * 0.5, 0.012, 0.01, leafBase, leafBase);
      cone(pos, col, nrm, new THREE.Vector3(x, h * 0.4, z), 0.055, h * 0.6, 6, lo, hi);
      for (let k = 0; k < 2; k++) blade(pos, col, nrm, x, z, rng.next() * 6.28, rng.range(0.16, 0.26), 0.03, 0.16, leafBase, leafTip);
    }
  } else {
    // Giữ màu cánh hoa dưới ngưỡng cháy sáng: nắng chiếu vào sẽ nhân lên hơn 1 lần.
    const petal = kind === 1 ? srgb(222, 220, 208) : srgb(226, 186, 56);
    const petalEdge = kind === 1 ? srgb(196, 198, 210) : srgb(214, 150, 34);
    const heart = kind === 1 ? srgb(220, 170, 44) : srgb(196, 100, 26);
    for (let i = 0; i < 6; i++) {
      const a = rng.next() * 6.28;
      const r = rng.range(0.02, 0.3);
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const h = rng.range(0.12, 0.26);
      blade(pos, col, nrm, x, z, a, h, 0.01, 0.0, leafBase, leafBase);
      const tilt = new THREE.Vector3(rng.range(-0.35, 0.35), 1, rng.range(-0.35, 0.35));
      disc(pos, col, nrm, new THREE.Vector3(x, h, z), rng.range(0.055, 0.08), 7, tilt, petal, petalEdge);
      disc(pos, col, nrm, new THREE.Vector3(x, h + 0.012, z), 0.024, 5, tilt, heart, heart);
    }
    for (let k = 0; k < 4; k++) blade(pos, col, nrm, rng.range(-0.2, 0.2), rng.range(-0.2, 0.2), rng.next() * 6.28, rng.range(0.12, 0.22), 0.028, 0.14, leafBase, leafTip);
  }
  return finish(pos, col, nrm);
}

let groundCover: THREE.Material | null = null;

/** Vật liệu chung cho cỏ và hoa: màu theo đỉnh, hai mặt, lắc theo gió. */
export function coverMaterial(): THREE.Material {
  if (groundCover) return groundCover;
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  addWind(m, 0.16, 0.05, (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\n#ifdef DOUBLE_SIDED\n  normal *= faceDirection;\n#endif',
    );
  });
  groundCover = m;
  return m;
}

/** Lá súng: đĩa tròn khuyết một khía, vài lá có bông hoa trắng hồng. */
export function lilyGeometry(withFlower: boolean): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const nrm: number[] = [];
  const inner = srgb(58, 128, 52);
  const outer = srgb(30, 88, 40);
  const up = new THREE.Vector3(0, 1, 0);
  const c = new THREE.Vector3(0, 0, 0);
  const sides = 12;
  for (let i = 1; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    if (i === sides - 1) break; // khía khuyết
    pushTri(pos, col, nrm, c, new THREE.Vector3(Math.cos(a1), 0, Math.sin(a1)), new THREE.Vector3(Math.cos(a0), 0, Math.sin(a0)), inner, outer, outer, up);
  }
  if (withFlower) {
    const p0 = srgb(226, 222, 218);
    const p1 = srgb(222, 156, 180);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const a2 = a + 0.5;
      const base = new THREE.Vector3(Math.cos(a) * 0.1, 0.02, Math.sin(a) * 0.1);
      const base2 = new THREE.Vector3(Math.cos(a2) * 0.1, 0.02, Math.sin(a2) * 0.1);
      const tip = new THREE.Vector3(Math.cos(a + 0.25) * 0.42, 0.3, Math.sin(a + 0.25) * 0.42);
      pushTri(pos, col, nrm, base, tip, base2, p1, p0, p1, up);
    }
    disc(pos, col, nrm, new THREE.Vector3(0, 0.08, 0), 0.1, 6, up, srgb(250, 210, 80), srgb(240, 170, 50));
  }
  return finish(pos, col, nrm);
}

// ------------------------------------------------------------------ cầu gỗ

function woodTexture(): THREE.DataTexture {
  const W = 64;
  const H = 256;
  const data = new Uint8Array(W * H * 4);
  const rng = new Rng(88);
  const streak = Array.from({ length: W }, () => rng.range(0.82, 1.05));
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const wob = Math.sin(y * 0.05 + x * 0.3) * 1.5;
      const s = streak[Math.max(0, Math.min(W - 1, Math.round(x + wob)))];
      const knot = Math.hypot((x - 40) / 9, (y - 150) / 22);
      const k = s * (0.94 + 0.1 * rng.next()) * (knot < 1 ? 0.7 + 0.3 * knot : 1);
      const i = (y * W + x) * 4;
      data[i] = Math.min(255, 236 * k);
      data[i + 1] = Math.min(255, 228 * k);
      data[i + 2] = Math.min(255, 214 * k);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function box(w: number, h: number, d: number, x: number, y: number, z: number, colour: THREE.Color, rotY = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rotY) g.rotateY(rotY);
  g.translate(x, y, z);
  const n = g.getAttribute('position').count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col[i * 3] = colour.r;
    col[i * 3 + 1] = colour.g;
    col[i * 3 + 2] = colour.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/**
 * Cầu gỗ bắc ngang sông (dọc theo trục x), mặt cầu ngang mức mặt đất (y = 0) để đơn vị bước lên không bị hẫng.
 * `length`: chiều dài theo x; `halfWidth`: nửa bề ngang theo z; `bedY`: cao độ lòng sông để cọc cắm tới.
 */
export function buildBridge(length: number, halfWidth: number, bedY: number, seed: number): THREE.Group {
  const rng = new Rng(seed);
  const parts: THREE.BufferGeometry[] = [];
  const tones = [srgb(124, 90, 58), srgb(108, 78, 50), srgb(138, 102, 66), srgb(96, 70, 46)];
  const dark = srgb(62, 44, 28);
  const step = 0.62;
  const count = Math.round(length / step);
  for (let i = 0; i < count; i++) {
    const x = -length / 2 + (i + 0.5) * (length / count);
    const c = tones[Math.floor(rng.next() * tones.length)].clone().multiplyScalar(rng.range(0.9, 1.08));
    const d = halfWidth * 2 + rng.range(-0.16, 0.16);
    parts.push(box(length / count - 0.03, 0.13, d, x, -0.075 + rng.range(-0.014, 0.004), rng.range(-0.06, 0.06), c, rng.range(-0.012, 0.012)));
  }
  // Tấm lót tối bên dưới để khe giữa các ván không lộ màu nước
  parts.push(box(length, 0.04, halfWidth * 2 - 0.3, 0, -0.17, 0, srgb(30, 22, 14)));
  // Dầm dọc hai mép và ba dầm ngang đỡ bên dưới
  for (const s of [-1, 1]) parts.push(box(length + 0.3, 0.2, 0.3, 0, 0.09, s * (halfWidth - 0.1), dark));
  for (const t of [-0.34, 0, 0.34]) {
    parts.push(box(0.36, 0.3, halfWidth * 2 - 0.3, t * length, -0.3, 0, dark));
    // Cọc cắm xuống lòng sông
    for (const s of [-0.8, 0, 0.8]) {
      const h = -0.4 - bedY + 0.5;
      parts.push(box(0.3, h, 0.3, t * length, -0.4 - h / 2, s * halfWidth, dark));
    }
  }
  // Trụ ở bốn góc và giữa cầu
  const post = srgb(92, 66, 42);
  const posts: THREE.Vector3[] = [];
  for (const s of [-1, 1]) for (const t of [-0.5, 0, 0.5]) posts.push(new THREE.Vector3(t * (length - 0.5), 0, s * (halfWidth + 0.12)));
  for (const p of posts) {
    parts.push(box(0.44, 1.7, 0.44, p.x, 0.0, p.z, post));
    parts.push(box(0.58, 0.14, 0.58, p.x, 0.86, p.z, dark));
  }
  const group = new THREE.Group();
  const wood = new THREE.Mesh(mergeGeometries(parts)!, new THREE.MeshStandardMaterial({ map: woodTexture(), vertexColors: true, roughness: 0.82, metalness: 0 }));
  wood.castShadow = true;
  wood.receiveShadow = true;
  group.add(wood);
  // Chóp đồng trên đầu trụ
  const caps = posts.map((p) => new THREE.SphereGeometry(0.24, 12, 8).translate(p.x, 1.1, p.z));
  const cap = new THREE.Mesh(mergeGeometries(caps)!, new THREE.MeshStandardMaterial({ color: srgb(214, 164, 70), roughness: 0.35, metalness: 0.85 }));
  cap.castShadow = true;
  group.add(cap);
  return group;
}
