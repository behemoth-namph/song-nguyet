// Hiệu ứng hình ảnh của trận đấu: hạt (lửa, tia lửa, khói, bụi, tuyết), sóng xung kích, cột sáng, gai đá / băng / gai rừng,
// sét, vệt chém. Mỗi chiêu thức được dựng từ vài khối cơ bản ở đây, chọn theo hệ (`Element`) của chiêu.
//
// Chỉ là hình ảnh: không đọc ngẫu nhiên của mô phỏng và không thay đổi trạng thái trận, nên dùng Math.random thoải mái.
// Màu của vật liệu cộng sáng được nhân lên trên 1 (HDR) để lớp hậu kỳ (post.ts) làm chúng toả sáng.

import * as THREE from 'three';
import type { Element } from '../sim/types';
import { spikeModel, meteorModel } from './fxmodels';

const HDR = 2.4;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const TAU = Math.PI * 2;

interface ElementLook {
  /** Màu lõi nóng (gần trắng). */
  hot: number;
  /** Màu phụ, đậm hơn màu chính. */
  alt: number;
  /** Màu khói / bụi, null nếu hệ này không có khói. */
  smoke: number | null;
}

const LOOK: Record<Element, ElementLook> = {
  fire: { hot: 0xfff0b0, alt: 0xff3a08, smoke: 0x2b1d18 },
  ice: { hot: 0xffffff, alt: 0x58c8ff, smoke: null },
  earth: { hot: 0xffe6a8, alt: 0x8a6a42, smoke: 0x75624a },
  nature: { hot: 0xf0ffb8, alt: 0x3a9a2c, smoke: null },
  storm: { hot: 0xffffff, alt: 0x6fb0ff, smoke: null },
  moon: { hot: 0xffffff, alt: 0x8fb0ff, smoke: null },
  shadow: { hot: 0xf2d6ff, alt: 0x5a2aa0, smoke: 0x1c1228 },
  wind: { hot: 0xffffff, alt: 0x6fe8b0, smoke: null },
  steel: { hot: 0xffffff, alt: 0xff4a5a, smoke: null },
  tech: { hot: 0xffffff, alt: 0x28d0c0, smoke: 0x33373d },
  void: { hot: 0xe6d0ff, alt: 0x4a28d8, smoke: 0x0d0919 },
  light: { hot: 0xffffff, alt: 0xffc860, smoke: null },
};

// ------------------------------------------------------------------ hạt

const P_VERT = /* glsl */ `
attribute float aSize;
attribute vec4 aColor;
varying vec4 vColor;
uniform float uScale;
void main() {
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = min(512.0, aSize * uScale / max(0.1, -mv.z));
  gl_Position = projectionMatrix * mv;
}`;

const P_FRAG = /* glsl */ `
varying vec4 vColor;
uniform float uSoft;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, uSoft, d);
  gl_FragColor = vec4(vColor.rgb, a * vColor.a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Một bể hạt vẽ bằng điểm. Hạt được mô phỏng trên CPU, dồn về đầu mảng để chỉ vẽ phần còn sống. */
class Particles {
  readonly points: THREE.Points;
  private n = 0;
  private pos: Float32Array;
  private col: Float32Array;
  private size: Float32Array;
  private vel: Float32Array;
  /** tuổi, tuổi tối đa, cỡ đầu, cỡ cuối, trọng lực, lực cản, độ trong ban đầu, kiểu mờ dần, màu đầu (3), màu cuối (3) */
  private misc: Float32Array;
  private mat: THREE.ShaderMaterial;
  private readonly STRIDE = 14;

  constructor(private max: number, additive: boolean) {
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 4);
    this.size = new Float32Array(max);
    this.vel = new Float32Array(max * 3);
    this.misc = new Float32Array(max * this.STRIDE);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: P_VERT,
      fragmentShader: P_FRAG,
      uniforms: { uScale: { value: 600 }, uSoft: { value: additive ? 0.0 : 0.25 } },
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 9 : 8;
  }

  setScale(v: number) {
    this.mat.uniforms.uScale.value = v;
  }

  /**
   * `fade`: 0 = sáng ngay rồi mờ dần, 1 = hiện dần rồi mờ dần (khói).
   * `c1`: màu lúc sắp tắt (lửa nguội dần từ vàng sang đỏ sẫm); bỏ trống thì giữ nguyên màu.
   */
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number, c: THREE.Color, alpha = 1, gravity = 0, drag = 0, fade = 0, c1: THREE.Color = c) {
    if (this.n >= this.max) return;
    const i = this.n++;
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.col[i * 4] = c.r;
    this.col[i * 4 + 1] = c.g;
    this.col[i * 4 + 2] = c.b;
    this.col[i * 4 + 3] = fade ? 0 : alpha;
    this.size[i] = s0;
    const m = i * this.STRIDE;
    this.misc[m] = 0;
    this.misc[m + 1] = life;
    this.misc[m + 2] = s0;
    this.misc[m + 3] = s1;
    this.misc[m + 4] = gravity;
    this.misc[m + 5] = drag;
    this.misc[m + 6] = alpha;
    this.misc[m + 7] = fade;
    this.misc[m + 8] = c.r;
    this.misc[m + 9] = c.g;
    this.misc[m + 10] = c.b;
    this.misc[m + 11] = c1.r;
    this.misc[m + 12] = c1.g;
    this.misc[m + 13] = c1.b;
  }

  update(dt: number) {
    const { pos, vel, col, size, misc, STRIDE } = this;
    let i = 0;
    while (i < this.n) {
      const m = i * STRIDE;
      const age = (misc[m] += dt);
      const life = misc[m + 1];
      if (age >= life) {
        // Hạt chết: kéo hạt cuối mảng về chỗ này
        const j = --this.n;
        if (j !== i) {
          pos.copyWithin(i * 3, j * 3, j * 3 + 3);
          vel.copyWithin(i * 3, j * 3, j * 3 + 3);
          col.copyWithin(i * 4, j * 4, j * 4 + 4);
          size[i] = size[j];
          misc.copyWithin(m, j * STRIDE, j * STRIDE + STRIDE);
        }
        continue;
      }
      const t = age / life;
      const drag = misc[m + 5];
      if (drag > 0) {
        const k = Math.max(0, 1 - drag * dt);
        vel[i * 3] *= k;
        vel[i * 3 + 1] *= k;
        vel[i * 3 + 2] *= k;
      }
      const g = misc[m + 4];
      vel[i * 3 + 1] -= g * dt;
      pos[i * 3] += vel[i * 3] * dt;
      pos[i * 3 + 1] += vel[i * 3 + 1] * dt;
      pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
      if (g > 0 && pos[i * 3 + 1] < 0.05) {
        // Chạm đất: nảy nhẹ rồi nằm lại
        pos[i * 3 + 1] = 0.05;
        vel[i * 3 + 1] *= -0.3;
        vel[i * 3] *= 0.55;
        vel[i * 3 + 2] *= 0.55;
      }
      size[i] = misc[m + 2] + (misc[m + 3] - misc[m + 2]) * t;
      if (misc[m + 8] !== misc[m + 11] || misc[m + 9] !== misc[m + 12] || misc[m + 10] !== misc[m + 13]) {
        col[i * 4] = misc[m + 8] + (misc[m + 11] - misc[m + 8]) * t;
        col[i * 4 + 1] = misc[m + 9] + (misc[m + 12] - misc[m + 9]) * t;
        col[i * 4 + 2] = misc[m + 10] + (misc[m + 13] - misc[m + 10]) * t;
      }
      const a0 = misc[m + 6];
      col[i * 4 + 3] = misc[m + 7] ? a0 * Math.min(1, t * 5) * (1 - t) : a0 * (1 - t * t);
      i++;
    }
    const geo = this.points.geometry;
    geo.setDrawRange(0, this.n);
    if (this.n > 0) {
      for (const name of ['position', 'aColor', 'aSize']) {
        const at = geo.getAttribute(name) as THREE.BufferAttribute;
        at.clearUpdateRanges();
        at.addUpdateRange(0, this.n * at.itemSize);
        at.needsUpdate = true;
      }
    }
  }
}

// ------------------------------------------------------------------ texture & hình dùng chung

function canvasTex(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  draw(cv.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function radial(stops: [number, number][]): THREE.CanvasTexture {
  return canvasTex(256, (g, s) => {
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    for (const [at, a] of stops) gr.addColorStop(at, `rgba(255,255,255,${a})`);
    g.fillStyle = gr;
    g.fillRect(0, 0, s, s);
  });
}

interface Tr {
  obj: THREE.Object3D;
  t: number;
  dur: number;
  delay: number;
  step: (p: number, dt: number) => void;
  /** Hình riêng của hiệu ứng này (không phải hình dùng chung) thì huỷ khi xong. */
  ownGeo?: THREE.BufferGeometry[];
}

/** Bảng màu của một hiệu ứng: màu chính (theo chiêu), lõi nóng và màu phụ (theo hệ). */
interface Pal {
  main: THREE.Color;
  hot: THREE.Color;
  alt: THREE.Color;
  smoke: THREE.Color | null;
}

export class Vfx {
  /** Độ lệch camera do rung màn hình, cộng vào vị trí camera mỗi khung hình. */
  readonly shakeOffset = new THREE.Vector3();
  /** Mức chi tiết: 1 = đầy đủ, 0.5 = giảm một nửa số hạt (máy yếu). */
  detail = 1;

  private glow: Particles;
  private dust: Particles;
  private trs: Tr[] = [];
  private shakeAmp = 0;
  private time = 0;
  private pals = new Map<string, Pal>();
  private focus = new THREE.Vector3();

  private tRing = radial([[0, 0], [0.62, 0], [0.86, 0.85], [0.94, 1], [1, 0]]);
  private tGlow = radial([[0, 1], [0.3, 0.5], [1, 0]]);
  private tSoft = radial([[0, 0.9], [0.55, 0.5], [1, 0]]);
  private tScorch = radial([[0, 0.75], [0.5, 0.6], [0.85, 0.2], [1, 0]]);
  private tPillar = canvasTex(64, (g, s) => {
    const gr = g.createLinearGradient(0, s, 0, 0);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.35, 'rgba(255,255,255,0.45)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, s, s);
  });

  private gDisc = new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2);
  private gPillar = new THREE.CylinderGeometry(1, 1, 1, 28, 1, true).translate(0, 0.5, 0);
  private gDome = new THREE.SphereGeometry(1, 28, 14, 0, TAU, 0, Math.PI / 2);
  private gSphere = new THREE.IcosahedronGeometry(1, 2);
  private gSpike = new THREE.ConeGeometry(0.5, 1, 5).translate(0, 0.5, 0);
  private gShard = new THREE.OctahedronGeometry(0.5, 0).scale(0.55, 1.5, 0.55).translate(0, 0.6, 0);
  private gSlash = slashGeometry();

  constructor(private scene: THREE.Scene) {
    this.glow = new Particles(7000, true);
    this.dust = new Particles(2200, false);
    scene.add(this.glow.points, this.dust.points);
  }

  /** `pxPerUnit`: số điểm ảnh của một đơn vị thế giới ở cách camera một đơn vị (để hạt giữ đúng cỡ khi đổi cửa sổ). */
  resize(pxPerUnit: number) {
    this.glow.setScale(pxPerUnit);
    this.dust.setScale(pxPerUnit);
  }

  setFocus(x: number, z: number) {
    this.focus.set(x, 0, z);
  }

  private near(x: number, z: number, r = 46): boolean {
    return Math.abs(x - this.focus.x) < r && Math.abs(z - this.focus.z) < r * 0.8;
  }

  private pal(color: number, el: Element): Pal {
    const key = color + el;
    let p = this.pals.get(key);
    if (!p) {
      const look = LOOK[el];
      p = { main: new THREE.Color(color), hot: new THREE.Color(look.hot), alt: new THREE.Color(look.alt), smoke: look.smoke === null ? null : new THREE.Color(look.smoke) };
      this.pals.set(key, p);
    }
    return p;
  }

  private n(count: number) {
    return Math.max(1, Math.round(count * this.detail));
  }

  // ---------------------------------------------------------------- khối cơ bản

  private add(obj: THREE.Object3D, dur: number, step: Tr['step'], delay = 0, ownGeo?: THREE.BufferGeometry[]) {
    obj.visible = delay <= 0;
    this.scene.add(obj);
    this.trs.push({ obj, t: 0, dur, delay, step, ownGeo });
    if (delay <= 0) step(0, 0);
  }

  private glowMat(c: THREE.Color, map: THREE.Texture | null, boost = HDR): THREE.MeshBasicMaterial {
    return new THREE.MeshBasicMaterial({
      color: c.clone().multiplyScalar(boost), map, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
  }

  /** Vòng sóng lan ra trên mặt đất. */
  shockwave(x: number, z: number, radius: number, c: THREE.Color, dur = 0.5, delay = 0, from = 0.2) {
    // Vòng càng rộng thì dải sáng càng to: giảm độ chói theo bán kính để không loá cả màn hình
    const m = new THREE.Mesh(this.gDisc, this.glowMat(c, this.tRing, HDR * Math.max(0.4, Math.min(1, 2.6 / Math.max(0.1, radius)))));
    m.position.set(x, 0.14, z);
    m.renderOrder = 6;
    this.add(m, dur, (p) => {
      const e = 1 - (1 - p) ** 3;
      m.scale.setScalar(radius * (from + (1.08 - from) * e));
      m.material.opacity = (1 - p) ** 1.5;
    }, delay);
  }

  /** Quầng sáng loé trên mặt đất. */
  flash(x: number, z: number, radius: number, c: THREE.Color, dur = 0.35, delay = 0, y = 0.13) {
    const m = new THREE.Mesh(this.gDisc, this.glowMat(c, this.tGlow));
    m.position.set(x, y, z);
    m.renderOrder = 6;
    // Quầng càng rộng càng phải nhạt, nếu không chiêu diện rộng sẽ loá trắng cả màn hình
    const k = Math.min(1, 2 / Math.max(0.1, radius)) ** 1.3;
    this.add(m, dur, (p) => {
      m.scale.setScalar(radius * (0.7 + p * 0.5));
      m.material.opacity = k * (1 - p) ** 2;
    }, delay);
  }

  /** Cột sáng dựng đứng. */
  pillar(x: number, z: number, radius: number, height: number, c: THREE.Color, dur = 0.6, delay = 0) {
    const m = new THREE.Mesh(this.gPillar, this.glowMat(c, this.tPillar, HDR * 0.9));
    m.position.set(x, 0.05, z);
    m.renderOrder = 7;
    this.add(m, dur, (p) => {
      const up = Math.min(1, p * 5);
      m.scale.set(radius * (1 - p * 0.55), height * (0.25 + 0.75 * up), radius * (1 - p * 0.55));
      m.material.opacity = (1 - p) ** 1.3;
    }, delay);
  }

  /** Vòm lửa / năng lượng phồng lên rồi tan. */
  dome(x: number, z: number, radius: number, c: THREE.Color, dur = 0.4, delay = 0, squash = 0.75) {
    const m = new THREE.Mesh(this.gDome, this.glowMat(c, null, HDR * 0.55));
    m.position.set(x, 0.05, z);
    m.renderOrder = 7;
    this.add(m, dur, (p) => {
      const e = 1 - (1 - p) ** 2.5;
      m.scale.set(radius * (0.3 + 0.7 * e), radius * squash * (0.3 + 0.7 * e), radius * (0.3 + 0.7 * e));
      m.material.opacity = 0.85 * (1 - p) ** 1.6;
    }, delay);
  }

  /** Vết cháy sém / vết nứt tối trên mặt đất, mờ dần. */
  scorch(x: number, z: number, radius: number, dur = 3.2, color = 0x120c0a, delay = 0) {
    const m = new THREE.Mesh(this.gDisc, new THREE.MeshBasicMaterial({ color, map: this.tScorch, transparent: true, depthWrite: false }));
    m.position.set(x, 0.045, z);
    m.renderOrder = 2;
    m.scale.setScalar(radius);
    this.add(m, dur, (p) => {
      m.material.opacity = 0.7 * Math.min(1, p * 12) * (1 - p) ** 0.7;
    }, delay);
  }

  /**
   * Cụm gai trồi lên từ mặt đất rồi lún xuống: đá (earth), băng (ice), gai rừng (nature).
   * `ring` = true thì gai xếp vòng quanh tâm và ngả ra ngoài, ngược lại rải ngẫu nhiên trong vùng.
   */
  spikes(x: number, z: number, radius: number, count: number, kind: 'rock' | 'ice' | 'thorn', height = 1.6, dur = 1.1, delay = 0, ring = false) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    // Có model 3D của gai (đá, băng, gai rừng) thì dùng; chưa tải xong thì dựng bằng hình nón như trước
    const fm = spikeModel(kind);
    const mat: THREE.Material = fm
      ? fm.material
      : kind === 'rock'
        ? new THREE.MeshLambertMaterial({ color: 0x6f6257, flatShading: true })
        : kind === 'ice'
          ? new THREE.MeshLambertMaterial({ color: 0xbfeeff, emissive: 0x3f9fd8, emissiveIntensity: 0.9, flatShading: true, transparent: true, opacity: 0.92 })
          : new THREE.MeshLambertMaterial({ color: 0x4f8f2c, emissive: 0x1c4a10, emissiveIntensity: 0.6, flatShading: true });
    const geo = fm ? fm.geometry : kind === 'ice' ? this.gShard : this.gSpike;
    const parts: { m: THREE.Mesh; h: number; w: number; at: number }[] = [];
    const n = this.n(count);
    for (let i = 0; i < n; i++) {
      const a = ring ? (i / n) * TAU + rnd(-0.15, 0.15) : rnd(0, TAU);
      const r = ring ? radius * rnd(0.72, 0.95) : radius * Math.sqrt(Math.random()) * 0.92;
      const m = new THREE.Mesh(geo, mat);
      m.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
      m.rotation.y = rnd(0, TAU);
      // Ngả ra xa tâm
      const lean = ring ? 0.35 : rnd(0, 0.3);
      m.rotation.z = -Math.cos(a) * lean;
      m.rotation.x = Math.sin(a) * lean;
      m.castShadow = true;
      g.add(m);
      const h = height * rnd(0.6, 1.15);
      // Model giữ dáng gốc (bề ngang theo chiều cao), model quá mảnh thì nới ra một chút
      const w = fm ? h * rnd(0.85, 1.25) * Math.min(1.7, Math.max(1, 0.4 / fm.aspect)) : rnd(0.45, 0.85) * (kind === 'thorn' ? 0.55 : 1);
      parts.push({ m, h, w, at: ring ? 0 : (r / Math.max(0.1, radius)) * 0.18 });
    }
    this.add(g, dur, (p) => {
      for (const s of parts) {
        const q = Math.max(0, p - s.at) / (1 - s.at);
        // Trồi nhanh, giữ, rồi lún xuống
        const k = q < 0.12 ? q / 0.12 : q > 0.75 ? Math.max(0, 1 - (q - 0.75) / 0.25) : 1;
        const over = q < 0.12 ? 1 : 1 + Math.max(0, 0.2 - (q - 0.12)) * 0.6;
        s.m.scale.set(s.w, Math.max(0.001, s.h * k * over), s.w);
      }
    }, delay);
  }

  /** Vệt chém hình lưỡi liềm nằm ngang, quét theo hướng `angle` (radian trong mặt phẳng bản đồ). */
  slash(x: number, z: number, angle: number, radius: number, c: THREE.Color, dur = 0.22, y = 1.1, sweep = 1, tilt = 0) {
    const m = new THREE.Mesh(this.gSlash, new THREE.MeshBasicMaterial({
      color: c.clone().multiplyScalar(HDR * 1.2), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    }));
    m.position.set(x, y, z);
    m.renderOrder = 8;
    const base = Math.PI / 2 - angle;
    m.rotation.order = 'YXZ';
    m.rotation.x = tilt;
    this.add(m, dur, (p) => {
      const e = 1 - (1 - p) ** 2;
      m.rotation.y = base + sweep * (0.9 - e * 1.5);
      m.scale.setScalar(radius * (0.85 + e * 0.25));
      m.material.opacity = p < 0.2 ? p / 0.2 : (1 - p) / 0.8;
    });
  }

  /** Tia sét / tia năng lượng gãy khúc giữa hai điểm. */
  lightning(ax: number, ay: number, az: number, bx: number, by: number, bz: number, c: THREE.Color, width = 0.09, jitter = 0.7, dur = 0.25, delay = 0) {
    const len = Math.hypot(bx - ax, by - ay, bz - az);
    const segs = Math.max(3, Math.min(14, Math.round(len / 1.1)));
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const j = i === 0 || i === segs ? 0 : jitter;
      pts.push(new THREE.Vector3(ax + (bx - ax) * t + rnd(-j, j), ay + (by - ay) * t + rnd(-j, j) * 0.6, az + (bz - az) * t + rnd(-j, j)));
    }
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.05);
    const g = new THREE.Group();
    const core = new THREE.TubeGeometry(curve, segs * 2, width * 0.45, 4, false);
    const halo = new THREE.TubeGeometry(curve, segs * 2, width * 1.6, 5, false);
    const mc = this.glowMat(new THREE.Color(0xffffff), null, HDR * 1.3);
    const mh = this.glowMat(c, null, HDR * 0.8);
    g.add(new THREE.Mesh(halo, mh), new THREE.Mesh(core, mc));
    g.renderOrder = 8;
    this.add(g, dur, (p) => {
      // Chớp tắt vài lần như sét thật
      const flick = 0.55 + 0.45 * Math.sin(p * 40);
      mc.opacity = (1 - p) * flick;
      mh.opacity = (1 - p) ** 1.5 * 0.7 * flick;
    }, delay, [core, halo]);
  }

  /** Tia sáng thẳng, mượt (tia hồi máu, tia phong ấn, vệt dịch chuyển). */
  beam(ax: number, ay: number, az: number, bx: number, by: number, bz: number, c: THREE.Color, width = 0.16, dur = 0.35) {
    const len = Math.hypot(bx - ax, by - ay, bz - az);
    if (len < 0.05) return;
    const m = new THREE.Mesh(this.gPillar, this.glowMat(c, null, HDR));
    m.position.set(ax, ay, az);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3((bx - ax) / len, (by - ay) / len, (bz - az) / len));
    m.renderOrder = 8;
    this.add(m, dur, (p) => {
      const w = width * (1 - p * 0.7);
      m.scale.set(w, len, w);
      m.material.opacity = (1 - p) ** 1.4;
    });
  }

  /** Vật rơi từ trời xuống (thiên thạch, đạn pháo) trong `dur` giây, tới đất thì tự biến mất. */
  falling(x: number, z: number, dur: number, c: THREE.Color, size: number, fromX: number, fromY: number, fromZ: number, arc = 0, el: Element = 'fire') {
    const g = new THREE.Group();
    // Chiêu lửa: thiên thạch là khối đá nóng chảy (model 3D) thay cho quả cầu sáng
    const rock = el === 'fire' ? meteorModel() : null;
    const core = rock ?? new THREE.Mesh(this.gSphere, new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffffff).lerp(c, 0.35).multiplyScalar(HDR * 1.2) }));
    core.scale.setScalar(rock ? size * 2.8 : size);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tGlow, color: c.clone().multiplyScalar(HDR), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    halo.scale.setScalar(size * 6);
    g.add(core, halo);
    const pal = this.pal(c.getHex(), el);
    this.add(g, dur, (p, dt) => {
      const e = arc > 0 ? p : p * p;
      const px = fromX + (x - fromX) * e;
      const pz = fromZ + (z - fromZ) * e;
      const py = fromY + (0.3 - fromY) * e + arc * Math.sin(p * Math.PI);
      g.position.set(px, py, pz);
      if (dt > 0 && this.near(px, pz)) {
        for (let i = 0; i < this.n(3); i++) {
          this.glow.emit(px + rnd(-0.2, 0.2) * size, py + rnd(-0.2, 0.2) * size, pz + rnd(-0.2, 0.2) * size, rnd(-0.6, 0.6), rnd(0, 1.2), rnd(-0.6, 0.6), rnd(0.25, 0.5), size * 1.5, 0.05, i ? pal.main : pal.hot, 0.9, 0, 1);
        }
        if (pal.smoke && Math.random() < 0.5) this.dust.emit(px, py, pz, rnd(-0.4, 0.4), rnd(0.2, 1), rnd(-0.4, 0.4), rnd(0.6, 1), size * 1.2, size * 3.5, pal.smoke, 0.35, 0, 0.5, 1);
      }
    });
  }

  // ---------------------------------------------------------------- hạt theo kiểu

  /** Tia lửa bắn toé ra quanh một điểm. */
  sparks(x: number, y: number, z: number, c: THREE.Color, count: number, speed: number, life = 0.45, size = 0.22, up = 0.6, gravity = 9) {
    for (let i = 0; i < this.n(count); i++) {
      const a = rnd(0, TAU);
      const s = speed * rnd(0.35, 1);
      this.glow.emit(x, y, z, Math.cos(a) * s, speed * up * rnd(0.2, 1.3), Math.sin(a) * s, life * rnd(0.6, 1.2), size * rnd(0.6, 1.3), 0.02, c, 1, gravity, 1.5);
    }
  }

  /** Hạt sáng bay lên trong một vùng tròn (tàn lửa, bụi trăng, lá). */
  rising(x: number, z: number, radius: number, c: THREE.Color, count: number, speed = 2, life = 0.9, size = 0.22, y0 = 0.1) {
    for (let i = 0; i < this.n(count); i++) {
      const a = rnd(0, TAU);
      const r = radius * Math.sqrt(Math.random());
      this.glow.emit(x + Math.cos(a) * r, y0 + rnd(0, 0.5), z + Math.sin(a) * r, rnd(-0.4, 0.4), speed * rnd(0.5, 1.3), rnd(-0.4, 0.4), life * rnd(0.7, 1.2), size * rnd(0.6, 1.3), 0.03, c, 0.9, 0, 0.6);
    }
  }

  /** Khói / bụi cuộn lên. */
  smoke(x: number, z: number, radius: number, c: THREE.Color, count: number, alpha = 0.4, rise = 1.4, life = 1.3, size = 1.3) {
    for (let i = 0; i < this.n(count); i++) {
      const a = rnd(0, TAU);
      const r = radius * Math.sqrt(Math.random());
      this.dust.emit(x + Math.cos(a) * r, rnd(0.2, 0.9), z + Math.sin(a) * r, Math.cos(a) * rnd(0.2, 1.4), rise * rnd(0.5, 1.3), Math.sin(a) * rnd(0.2, 1.4), life * rnd(0.7, 1.3), size * rnd(0.5, 0.9), size * rnd(1.8, 2.8), c, alpha, 0, 0.8, 1);
    }
  }

  /**
   * Cụm lửa / năng lượng đặc (không cộng sáng) nên vẫn rõ màu trên nền sáng như đường lính:
   * các quả cầu màu phồng lên rồi tan, cuộn từ tâm ra.
   */
  puffs(x: number, z: number, radius: number, c: THREE.Color, count: number, life = 0.45, size = 1.2, boost = 1.5, rise = 1.5, cool: THREE.Color = c) {
    const col = c.clone().multiplyScalar(boost);
    for (let i = 0; i < this.n(count); i++) {
      const a = rnd(0, TAU);
      const r = radius * Math.sqrt(Math.random()) * 0.8;
      const out = radius * rnd(0.5, 1.5);
      this.dust.emit(x + Math.cos(a) * r, rnd(0.3, 1.3), z + Math.sin(a) * r, Math.cos(a) * out, rise * rnd(0.6, 1.6), Math.sin(a) * out, life * rnd(0.7, 1.25), size * rnd(0.6, 1.0), size * rnd(1.3, 1.9), col, 0.92, 0, 2.6, 0, cool);
    }
  }

  /** Bụi toả vòng sát mặt đất (cú dậm, vụ nổ). */
  dustRing(x: number, z: number, radius: number, c: THREE.Color, count: number, alpha = 0.35) {
    for (let i = 0; i < this.n(count); i++) {
      const a = (i / count) * TAU + rnd(-0.2, 0.2);
      const s = radius * rnd(2.2, 3.4);
      this.dust.emit(x + Math.cos(a) * radius * 0.25, 0.3, z + Math.sin(a) * radius * 0.25, Math.cos(a) * s, rnd(0.3, 1.2), Math.sin(a) * s, rnd(0.5, 0.9), 0.7, rnd(1.6, 2.6), c, alpha, 0, 3.2, 1);
    }
  }

  /** Mảnh vụn nặng văng lên rồi rơi xuống (đá, băng). */
  debris(x: number, z: number, radius: number, c: THREE.Color, count: number, speed = 7, additive = false) {
    const pool = additive ? this.glow : this.dust;
    for (let i = 0; i < this.n(count); i++) {
      const a = rnd(0, TAU);
      const r = radius * Math.sqrt(Math.random()) * 0.7;
      const s = speed * rnd(0.3, 1);
      pool.emit(x + Math.cos(a) * r, 0.3, z + Math.sin(a) * r, Math.cos(a) * s, speed * rnd(0.6, 1.5), Math.sin(a) * s, rnd(0.6, 1.1), rnd(0.18, 0.4), 0.1, c, 1, 22, 0.2);
    }
  }

  /** Hạt bị hút xoáy vào tâm. */
  implode(x: number, z: number, radius: number, c: THREE.Color, count: number, life = 0.45) {
    for (let i = 0; i < this.n(count); i++) {
      const a = rnd(0, TAU);
      const r = radius * rnd(0.55, 1.05);
      const px = x + Math.cos(a) * r;
      const pz = z + Math.sin(a) * r;
      const s = r / life;
      // Vận tốc hướng tâm cộng một chút tiếp tuyến để tạo xoáy
      this.glow.emit(px, rnd(0.2, 1.6), pz, -Math.cos(a) * s - Math.sin(a) * s * 0.5, rnd(-0.3, 0.3), -Math.sin(a) * s + Math.cos(a) * s * 0.5, life * rnd(0.8, 1.05), rnd(0.2, 0.42), 0.04, c, 0.95, 0, 0);
    }
  }

  // ---------------------------------------------------------------- hiệu ứng ghép

  /**
   * Vụ nổ / đòn đánh diện rộng theo hệ. `power`: 1 = chiêu thường, 2 = chiêu cuối hoặc vụ nổ lớn (thêm cột sáng, rung màn hình).
   */
  burst(x: number, z: number, radius: number, color: number, el: Element = 'light', power = 1) {
    const pal = this.pal(color, el);
    const big = power >= 2 || radius >= 4;
    const R = radius;
    if (!this.near(x, z, 60)) return;
    this.shake((big ? 0.5 : 0.16) * Math.min(1.4, R / 3), x, z);
    switch (el) {
      case 'fire': {
        this.scorch(x, z, R * 1.0, big ? 4.5 : 3);
        this.flash(x, z, R * 0.8, FIRE_ORANGE, 0.18);
        this.shockwave(x, z, R * 1.15, FIRE_ORANGE, 0.45);
        // Thân quả cầu lửa gồm nhiều cụm nhỏ, mỗi cụm nguội dần: vàng → cam → đỏ sẫm → khói đen.
        // Cụm nhỏ và nhiều để vụ nổ có khối, không thành một mảng màu phẳng.
        const s = Math.min(1.5, 0.5 + R * 0.22);
        this.puffs(x, z, R * 0.95, FIRE_ORANGE, big ? 34 : 12, big ? 0.85 : 0.6, s, 1.25, 2.4, FIRE_SOOT);
        this.puffs(x, z, R * 0.7, FIRE_YELLOW, big ? 26 : 10, big ? 0.6 : 0.45, s * 0.8, 1.5, 3, FIRE_RED);
        this.puffs(x, z, R * 0.35, pal.hot, big ? 12 : 5, big ? 0.36 : 0.28, s * 0.65, 1.7, 3.4, FIRE_ORANGE);
        this.sparks(x, 0.5, z, FIRE_ORANGE, big ? 70 : 26, R * 3.6, 0.8, 0.3, 0.9);
        this.sparks(x, 0.5, z, pal.hot, big ? 30 : 10, R * 2.4, 0.55, 0.22, 1.3);
        this.rising(x, z, R * 0.8, FIRE_ORANGE, big ? 40 : 12, 3.4, 1.1, 0.3);
        if (pal.smoke) this.smoke(x, z, R * 0.6, pal.smoke, big ? 18 : 6, 0.45, 2.4, 1.8, R * 0.5);
        if (big) {
          this.pillar(x, z, R * 0.4, 12, FIRE_ORANGE, 0.6);
          this.shockwave(x, z, R * 1.6, FIRE_YELLOW, 0.6, 0.05);
        }
        break;
      }
      case 'ice': {
        this.flash(x, z, R * 1.1, pal.alt, 0.35);
        this.shockwave(x, z, R * 1.1, pal.main, 0.55);
        this.shockwave(x, z, R * 0.7, pal.hot, 0.4, 0.06);
        this.spikes(x, z, R, big ? 16 : 7, 'ice', big ? 2.4 : 1.5, big ? 1.6 : 1.0, 0, big);
        this.debris(x, z, R, pal.hot, big ? 40 : 16, 6, true);
        this.rising(x, z, R, pal.main, big ? 30 : 12, 1.2, 1.3, 0.2);
        this.smoke(x, z, R * 0.7, new THREE.Color(0xd8f4ff), big ? 14 : 5, 0.22, 0.6, 1.4, R * 0.55);
        break;
      }
      case 'earth': {
        this.flash(x, z, R * 1.1, pal.main, 0.3);
        this.shockwave(x, z, R * 1.1, pal.main, 0.55);
        this.scorch(x, z, R, big ? 4 : 2.6, 0x1a140e);
        this.spikes(x, z, R, big ? 18 : 6, 'rock', big ? 2.6 : 1.4, big ? 1.5 : 0.9, 0, big);
        this.debris(x, z, R, new THREE.Color(0x6b5a44), big ? 46 : 16, big ? 9 : 6);
        if (pal.smoke) this.dustRing(x, z, R, pal.smoke, big ? 26 : 12, 0.4);
        this.sparks(x, 0.4, z, pal.hot, big ? 20 : 8, R * 2.2, 0.5, 0.2);
        break;
      }
      case 'nature': {
        this.flash(x, z, R * 1.1, pal.main, 0.4);
        this.shockwave(x, z, R * 1.05, pal.main, 0.6);
        this.spikes(x, z, R, big ? 26 : 8, 'thorn', big ? 2.8 : 1.6, big ? 2.2 : 1.0);
        this.debris(x, z, R, pal.main, big ? 36 : 14, 5, true);
        this.rising(x, z, R, pal.hot, big ? 26 : 10, 1.6, 1.3, 0.2);
        break;
      }
      case 'storm': {
        this.flash(x, z, R * 1.1, pal.main, 0.25);
        this.shockwave(x, z, R * 1.1, pal.main, 0.4);
        this.shockwave(x, z, R * 0.6, pal.hot, 0.3, 0.05);
        const bolts = big ? 6 : 3;
        for (let i = 0; i < bolts; i++) {
          const a = (i / bolts) * TAU + rnd(-0.4, 0.4);
          const r = R * rnd(0.25, 0.85);
          this.lightning(x + Math.cos(a) * r + rnd(-1, 1), 13, z + Math.sin(a) * r - 2, x + Math.cos(a) * r, 0.1, z + Math.sin(a) * r, pal.main, 0.1, 0.8, 0.28, i * 0.03);
        }
        this.sparks(x, 0.5, z, pal.main, big ? 44 : 22, R * 3.2, 0.4, 0.2, 0.5, 4);
        this.sparks(x, 0.5, z, pal.hot, 10, R * 2, 0.3, 0.16, 0.8, 2);
        break;
      }
      case 'moon': {
        this.flash(x, z, R * 1.0, pal.alt, 0.5);
        this.shockwave(x, z, R * 1.05, pal.main, 0.7);
        this.shockwave(x, z, R * 1.05, pal.alt, 0.9, 0.12);
        this.pillar(x, z, Math.min(1.4, R * 0.3), big ? 10 : 6, pal.main, 0.8);
        this.rising(x, z, R, pal.hot, big ? 60 : 18, 2.4, 1.3, 0.2);
        this.rising(x, z, R, pal.alt, big ? 30 : 8, 1.4, 1.6, 0.3);
        break;
      }
      case 'shadow': {
        this.flash(x, z, R * 1.1, pal.main, 0.3);
        this.shockwave(x, z, R * 1.05, pal.main, 0.35);
        for (let i = 0; i < 3; i++) this.slash(x, z, rnd(0, TAU), R * 0.95, i ? pal.main : pal.hot, 0.24, rnd(0.6, 1.5), i % 2 ? 1 : -1, rnd(-0.5, 0.5));
        this.sparks(x, 0.8, z, pal.main, 18, R * 3, 0.4, 0.2, 0.4, 3);
        if (pal.smoke) this.smoke(x, z, R * 0.6, pal.smoke, 6, 0.5, 0.8, 0.9, R * 0.5);
        break;
      }
      case 'wind': {
        this.flash(x, z, R, pal.main, 0.3);
        this.shockwave(x, z, R * 1.1, pal.main, 0.45);
        this.shockwave(x, z, R * 0.75, pal.hot, 0.35, 0.05);
        this.sparks(x, 0.6, z, pal.hot, 20, R * 3.2, 0.4, 0.18, 0.3, 1);
        break;
      }
      case 'steel': {
        this.flash(x, z, R * 0.9, pal.main, 0.22);
        this.shockwave(x, z, R * 1.05, pal.main, 0.3);
        this.sparks(x, 0.9, z, pal.hot, 16, R * 3.4, 0.35, 0.18, 0.5, 8);
        this.sparks(x, 0.9, z, pal.main, 10, R * 2.4, 0.45, 0.22, 0.6, 8);
        break;
      }
      case 'tech': {
        this.scorch(x, z, R * 0.9, 2.6);
        this.flash(x, z, R * 1.2, pal.main, 0.22);
        this.puffs(x, z, R * 0.8, FIRE_ORANGE, 9, 0.5, Math.min(1.2, 0.45 + R * 0.2), 1.3, 2.4, FIRE_SOOT);
        this.puffs(x, z, R * 0.5, FIRE_YELLOW, 6, 0.36, Math.min(1, 0.4 + R * 0.16), 1.5, 2.8, FIRE_RED);
        this.shockwave(x, z, R * 1.15, pal.main, 0.45);
        this.sparks(x, 0.5, z, pal.main, big ? 40 : 22, R * 3.6, 0.5, 0.22, 0.8);
        this.sparks(x, 0.5, z, new THREE.Color(0xffc070), 10, R * 2.4, 0.6, 0.2, 1.2);
        if (pal.smoke) this.smoke(x, z, R * 0.5, pal.smoke, 6, 0.4, 2, 1.4, R * 0.5);
        break;
      }
      case 'void': {
        this.implode(x, z, R, pal.main, big ? 80 : 30, 0.4);
        this.implode(x, z, R * 0.8, pal.hot, big ? 30 : 10, 0.32);
        // Sóng co vào tâm thay vì lan ra
        const m = new THREE.Mesh(this.gDisc, this.glowMat(pal.alt, this.tRing));
        m.position.set(x, 0.14, z);
        this.add(m, 0.45, (p) => {
          m.scale.setScalar(R * (1.1 - p * 0.95));
          m.material.opacity = Math.min(1, p * 4) * (1 - p * 0.3);
        });
        this.dome(x, z, R * 0.5, pal.main, 0.5, 0.38, 1);
        this.flash(x, z, R * 1.2, pal.main, 0.4, 0.38);
        this.shockwave(x, z, R * 1.1, pal.hot, 0.45, 0.4);
        this.scorch(x, z, R * 0.9, 2.4, 0x0a0616);
        break;
      }
      default: {
        this.flash(x, z, R * 1.2, pal.main, 0.35);
        this.shockwave(x, z, R * 1.1, pal.main, 0.5);
        this.sparks(x, 0.6, z, pal.main, big ? 40 : 14, R * 2.8, 0.6, 0.24, 0.9, 6);
        if (big) this.pillar(x, z, R * 0.35, 11, pal.main, 0.8);
      }
    }
  }

  /** Vòng báo hiệu đơn giản (dịch chuyển, hồi máu, biến về xong). */
  ring(x: number, z: number, radius: number, color: number, el: Element = 'light') {
    if (!this.near(x, z, 60)) return;
    const pal = this.pal(color, el);
    this.shockwave(x, z, radius * 1.1, pal.main, 0.5, 0, 0.3);
    this.flash(x, z, radius * 0.9, pal.main, 0.3);
    this.rising(x, z, radius * 0.8, pal.hot, 10, 2.6, 0.8, 0.18);
  }

  /** Tia nối hai đơn vị: sét (storm), dây leo, tia băng, tia trăng... */
  bolt(ax: number, az: number, bx: number, bz: number, color: number, el: Element = 'storm') {
    if (!this.near(ax, az, 60) && !this.near(bx, bz, 60)) return;
    const pal = this.pal(color, el);
    const y = 1.3;
    if (el === 'storm') {
      this.lightning(ax, y, az, bx, y, bz, pal.main, 0.1, 0.55, 0.24);
      this.lightning(ax, y, az, bx, y, bz, pal.alt, 0.05, 0.9, 0.18, 0.03);
      this.sparks(bx, y, bz, pal.hot, 10, 5, 0.3, 0.16, 0.6, 4);
      this.flash(bx, bz, 1.1, pal.main, 0.2);
    } else if (el === 'nature') {
      this.lightning(ax, 0.5, az, bx, 0.8, bz, pal.alt, 0.12, 0.45, 0.6);
      this.rising(bx, bz, 0.9, pal.main, 10, 1.6, 0.8, 0.18);
    } else {
      this.beam(ax, y, az, bx, y, bz, pal.main, 0.2, 0.4);
      this.beam(ax, y, az, bx, y, bz, pal.hot, 0.07, 0.3);
      const len = Math.hypot(bx - ax, bz - az);
      for (let i = 0; i < this.n(Math.min(16, len * 1.5)); i++) {
        const t = Math.random();
        this.glow.emit(ax + (bx - ax) * t, y + rnd(-0.2, 0.2), az + (bz - az) * t, rnd(-0.5, 0.5), rnd(0.2, 1.2), rnd(-0.5, 0.5), rnd(0.3, 0.7), 0.2, 0.02, pal.hot, 0.9, 0, 1);
      }
      this.flash(bx, bz, 1.2, pal.main, 0.3);
    }
  }

  /** Vệt để lại khi dịch chuyển tức thời. */
  blinkTrail(ax: number, az: number, bx: number, bz: number, color: number, el: Element = 'light') {
    const pal = this.pal(color, el);
    this.beam(ax, 1.0, az, bx, 1.0, bz, pal.main, 0.3, 0.32);
    const len = Math.hypot(bx - ax, bz - az);
    for (let i = 0; i < this.n(len * 5); i++) {
      const t = Math.random();
      this.glow.emit(ax + (bx - ax) * t + rnd(-0.3, 0.3), rnd(0.2, 2), az + (bz - az) * t + rnd(-0.3, 0.3), rnd(-0.3, 0.3), rnd(0.3, 1.5), rnd(-0.3, 0.3), rnd(0.3, 0.7), 0.26, 0.02, Math.random() < 0.3 ? pal.hot : pal.main, 0.9, 0, 1);
    }
    if (pal.smoke) this.smoke(ax, az, 0.6, pal.smoke, 4, 0.45, 0.8, 0.8, 0.9);
  }

  /** Đòn đánh thường trúng đích. */
  hit(x: number, z: number, color: number, el: Element = 'light', heavy = false, y = 1.1) {
    if (!this.near(x, z)) return;
    const pal = this.pal(color, el);
    this.sparks(x, y, z, pal.hot, heavy ? 10 : 5, heavy ? 6 : 4, 0.28, heavy ? 0.2 : 0.15, 0.5, 9);
    this.sparks(x, y, z, pal.main, heavy ? 8 : 3, heavy ? 4.5 : 3, 0.35, 0.18, 0.6, 9);
    if (heavy) this.flash(x, z, 1.3, pal.main, 0.18);
  }

  /** Vệt vũ khí của tướng cận chiến khi ra đòn. */
  swing(x: number, z: number, angle: number, radius: number, color: number, el: Element = 'steel', heavy = false) {
    if (!this.near(x, z)) return;
    const pal = this.pal(color, el);
    this.slash(x, z, angle, radius, pal.main, heavy ? 0.28 : 0.2, 1.15, Math.random() < 0.5 ? 1 : -1, rnd(-0.25, 0.25));
    if (heavy) this.slash(x, z, angle, radius * 0.8, pal.hot, 0.22, 1.25, 1, rnd(-0.3, 0.3));
  }

  /** Cột sáng và vòng hạt khi lên cấp. `at` trả về vị trí hiện tại của tướng (tướng vẫn đang chạy). */
  levelUp(at: () => { x: number; z: number }) {
    const c = new THREE.Color(0xffd870);
    const hot = new THREE.Color(0xfff6d0);
    const m = new THREE.Mesh(this.gPillar, this.glowMat(c, this.tPillar, HDR * 0.8));
    const ring = new THREE.Mesh(this.gDisc, this.glowMat(c, this.tRing));
    const g = new THREE.Group();
    g.add(m, ring);
    ring.position.y = 0.12;
    this.add(g, 1.0, (p, dt) => {
      const q = at();
      g.position.set(q.x, 0, q.z);
      m.scale.set(1.3 * (1 - p * 0.5), 2 + p * 9, 1.3 * (1 - p * 0.5));
      m.material.opacity = (1 - p) ** 1.2 * 0.9;
      ring.scale.setScalar(0.6 + p * 2.6);
      ring.material.opacity = 1 - p;
      if (dt > 0 && p < 0.7) for (let i = 0; i < this.n(3); i++) {
        const a = rnd(0, TAU);
        this.glow.emit(q.x + Math.cos(a) * 1.1, 0.2, q.z + Math.sin(a) * 1.1, 0, rnd(4, 8), 0, rnd(0.4, 0.8), 0.22, 0.02, i ? c : hot, 1, 0, 0.5);
      }
    });
  }

  /** Tướng / quái gục xuống: linh khí bốc lên. */
  death(x: number, z: number, color: number, big: boolean) {
    if (!this.near(x, z, 60)) return;
    const c = new THREE.Color(color);
    const hot = new THREE.Color(0xffffff).lerp(c, 0.3);
    if (big) {
      this.shockwave(x, z, 3.2, c, 0.7);
      this.flash(x, z, 3, hot, 0.4);
      this.pillar(x, z, 0.9, 9, c, 1.1);
      this.rising(x, z, 1.2, hot, 40, 3.2, 1.6, 0.24);
      this.shake(0.3, x, z);
    } else {
      this.rising(x, z, 0.5, c, 6, 2, 0.8, 0.18);
      this.smoke(x, z, 0.3, new THREE.Color(0x5a5560), 2, 0.25, 0.8, 0.7, 0.7);
    }
  }

  /** Công trình sụp đổ. */
  collapse(x: number, z: number, color: number, core: boolean) {
    const c = new THREE.Color(color);
    const R = core ? 9 : 5;
    this.shake(core ? 1.6 : 0.9, x, z);
    this.flash(x, z, R * 1.4, new THREE.Color(0xffffff), 0.5);
    this.shockwave(x, z, R * 1.5, c, 0.9);
    this.shockwave(x, z, R, new THREE.Color(0xffffff), 0.6, 0.1);
    this.pillar(x, z, R * 0.3, core ? 22 : 14, c, 1.2);
    this.debris(x, z, R * 0.5, new THREE.Color(0x8a8794), core ? 90 : 50, 10);
    this.dustRing(x, z, R * 0.6, new THREE.Color(0x8d8578), core ? 40 : 24, 0.45);
    this.smoke(x, z, R * 0.4, new THREE.Color(0x6d6860), core ? 26 : 14, 0.5, 2.4, 2.4, 2.2);
    this.sparks(x, 2, z, c, core ? 80 : 40, R * 2, 0.9, 0.3, 1.2, 8);
    this.scorch(x, z, R * 0.8, 6, 0x14110e);
  }

  // ---------------------------------------------------------------- hiệu ứng kéo dài (gọi mỗi khung hình)

  /** Vệt sau lưng một viên đạn / chiêu định hướng. */
  projectileTrail(x: number, y: number, z: number, dirX: number, dirZ: number, color: number, el: Element, size: number, dt: number) {
    if (dt <= 0 || !this.near(x, z)) return;
    const pal = this.pal(color, el);
    const k = this.n(Math.ceil(size * 6));
    for (let i = 0; i < k; i++) {
      const back = Math.random() * 0.8;
      const px = x - dirX * back + rnd(-0.15, 0.15) * size;
      const pz = z - dirZ * back + rnd(-0.15, 0.15) * size;
      switch (el) {
        case 'fire':
          this.glow.emit(px, y + rnd(-0.1, 0.2), pz, rnd(-0.5, 0.5), rnd(0.3, 1.6), rnd(-0.5, 0.5), rnd(0.25, 0.5), size * 1.3, 0.04, i % 3 ? pal.main : pal.hot, 0.9, 0, 1);
          if (pal.smoke && Math.random() < 0.2) this.dust.emit(px, y, pz, 0, rnd(0.3, 0.9), 0, 0.7, size * 0.8, size * 2.2, pal.smoke, 0.3, 0, 0.5, 1);
          break;
        case 'ice':
          this.glow.emit(px, y + rnd(-0.1, 0.1), pz, rnd(-0.4, 0.4), rnd(-0.6, 0.2), rnd(-0.4, 0.4), rnd(0.3, 0.6), size * 0.9, 0.03, i % 2 ? pal.main : pal.hot, 0.85, 2, 1);
          break;
        case 'earth':
          this.dust.emit(px, 0.3, pz, rnd(-1, 1), rnd(0.8, 2.2), rnd(-1, 1), rnd(0.4, 0.7), 0.5, 1.5, pal.smoke ?? pal.alt, 0.35, 0, 1.5, 1);
          if (i === 0) this.dust.emit(px, 0.3, pz, rnd(-2, 2), rnd(3, 6), rnd(-2, 2), 0.6, 0.22, 0.1, new THREE.Color(0x6b5a44), 1, 20, 0.2);
          break;
        case 'nature':
          this.glow.emit(px, rnd(0.2, 1.2), pz, rnd(-0.6, 0.6), rnd(0.4, 1.6), rnd(-0.6, 0.6), rnd(0.3, 0.6), size * 0.7, 0.03, i % 2 ? pal.main : pal.hot, 0.85, 1, 1);
          break;
        default:
          this.glow.emit(px, y + rnd(-0.1, 0.1), pz, rnd(-0.3, 0.3), rnd(-0.1, 0.6), rnd(-0.3, 0.3), rnd(0.18, 0.4), size * 1.0, 0.03, i % 3 ? pal.main : pal.hot, 0.8, 0, 1);
      }
    }
  }

  /** Viên đạn / chiêu định hướng chạm đích hoặc hết tầm. */
  projectileEnd(x: number, z: number, color: number, el: Element, size: number) {
    if (!this.near(x, z)) return;
    const pal = this.pal(color, el);
    const s = Math.max(0.5, size * 2.4);
    this.flash(x, z, s * 1.4, pal.main, 0.22);
    this.sparks(x, 1.1, z, pal.hot, 6, 5 * s, 0.3, 0.16);
    this.sparks(x, 1.1, z, pal.main, 8, 3.5 * s, 0.4, 0.2);
    if (el === 'ice') this.debris(x, z, 0.4, pal.hot, 8, 4, true);
  }

  /** Hạt liên tục trong một vùng đang tồn tại (đất cháy, bão tuyết, mưa tên, vườn hồi máu...). */
  areaAmbient(x: number, z: number, radius: number, color: number, el: Element, style: string, dt: number) {
    if (dt <= 0 || !this.near(x, z, 56)) return;
    const pal = this.pal(color, el);
    // Số hạt mỗi giây tỉ lệ với diện tích
    const rate = radius * radius * dt * this.detail;
    const roll = (perSec: number) => {
      const v = rate * perSec;
      return Math.floor(v) + (Math.random() < v % 1 ? 1 : 0);
    };
    const inDisc = (): [number, number] => {
      const a = rnd(0, TAU);
      const r = radius * Math.sqrt(Math.random());
      return [x + Math.cos(a) * r, z + Math.sin(a) * r];
    };
    if (style === 'heal') {
      for (let i = roll(1.6); i > 0; i--) {
        const [px, pz] = inDisc();
        this.glow.emit(px, 0.1, pz, 0, rnd(1.2, 2.6), 0, rnd(0.8, 1.4), rnd(0.16, 0.3), 0.03, i % 3 ? pal.main : pal.hot, 0.85, 0, 0.3);
      }
      return;
    }
    switch (el) {
      case 'fire':
        for (let i = roll(2.6); i > 0; i--) {
          const [px, pz] = inDisc();
          this.glow.emit(px, 0.1, pz, rnd(-0.3, 0.3), rnd(1.5, 4), rnd(-0.3, 0.3), rnd(0.35, 0.8), rnd(0.35, 0.7), 0.05, i % 4 ? pal.main : pal.hot, 0.85, 0, 0.8);
        }
        if (pal.smoke) for (let i = roll(0.25); i > 0; i--) {
          const [px, pz] = inDisc();
          this.dust.emit(px, 0.6, pz, rnd(-0.3, 0.3), rnd(1.2, 2.4), rnd(-0.3, 0.3), rnd(1, 1.6), 0.8, 2.4, pal.smoke, 0.3, 0, 0.4, 1);
        }
        break;
      case 'ice':
        if (style === 'storm') {
          // Tuyết bị gió cuốn xiên qua vùng bão
          for (let i = roll(3.4); i > 0; i--) {
            const [px, pz] = inDisc();
            this.glow.emit(px - 2.5, rnd(3, 7), pz, rnd(4, 7), rnd(-7, -4), rnd(-1.5, 1.5), rnd(0.5, 0.9), rnd(0.12, 0.26), 0.08, i % 3 ? pal.hot : pal.main, 0.9, 0, 0);
          }
          for (let i = roll(0.3); i > 0; i--) {
            const [px, pz] = inDisc();
            this.dust.emit(px, 0.5, pz, rnd(2, 4), rnd(0.2, 0.8), rnd(-1, 1), rnd(0.8, 1.3), 1.2, 3, new THREE.Color(0xdff6ff), 0.16, 0, 0.3, 1);
          }
        } else {
          for (let i = roll(1.4); i > 0; i--) {
            const [px, pz] = inDisc();
            this.glow.emit(px, 0.1, pz, rnd(-0.2, 0.2), rnd(0.3, 1.1), rnd(-0.2, 0.2), rnd(0.6, 1.2), rnd(0.14, 0.26), 0.03, i % 2 ? pal.main : pal.hot, 0.8, 0, 0.5);
          }
          for (let i = roll(0.16); i > 0; i--) {
            const [px, pz] = inDisc();
            this.dust.emit(px, 0.3, pz, rnd(-0.4, 0.4), rnd(0.1, 0.4), rnd(-0.4, 0.4), rnd(1, 1.6), 1, 2.6, new THREE.Color(0xdff6ff), 0.14, 0, 0.3, 1);
          }
        }
        break;
      case 'wind':
        // Mưa tên: vệt sáng lao thẳng xuống rồi toé ra khi chạm đất
        for (let i = roll(2.2); i > 0; i--) {
          const [px, pz] = inDisc();
          for (let k = 0; k < 7; k++) this.glow.emit(px - 0.25 * k * 0.4, 9 - k * 0.5, pz, 2.5, -34, 0, 0.26, 0.34 - k * 0.035, 0.14, k ? pal.main : pal.hot, 1 - k * 0.12, 0, 0);
          // Điểm tên cắm xuống đất loé lên
          if (i % 2 === 0) this.glow.emit(px + 0.65, 0.2, pz, 0, 0.4, 0, 0.22, 0.2, 0.9, pal.main, 0.55, 0, 0, 1);
          this.dust.emit(px + 0.6, 0.2, pz, rnd(-0.5, 0.5), rnd(0.4, 1), rnd(-0.5, 0.5), 0.5, 0.3, 1, new THREE.Color(0xa9a08a), 0.25, 0, 1, 1);
        }
        break;
      case 'storm':
        for (let i = roll(1.2); i > 0; i--) {
          const [px, pz] = inDisc();
          this.glow.emit(px, rnd(0.2, 2.2), pz, rnd(-2, 2), rnd(-1, 3), rnd(-2, 2), rnd(0.12, 0.3), rnd(0.14, 0.3), 0.02, i % 2 ? pal.main : pal.hot, 1, 0, 0);
        }
        // Thỉnh thoảng một tia sét nhỏ đánh xuống trong vùng
        if (Math.random() < dt * 3.5) {
          const [px, pz] = inDisc();
          this.lightning(px + rnd(-1.5, 1.5), 9, pz - 1.5, px, 0.1, pz, pal.main, 0.07, 0.6, 0.2);
          this.flash(px, pz, 1.1, pal.main, 0.2);
        }
        break;
      case 'nature':
        for (let i = roll(1.4); i > 0; i--) {
          const [px, pz] = inDisc();
          this.glow.emit(px, 0.1, pz, rnd(-0.3, 0.3), rnd(0.8, 2), rnd(-0.3, 0.3), rnd(0.7, 1.3), rnd(0.14, 0.26), 0.03, i % 3 ? pal.main : pal.hot, 0.85, 0, 0.4);
        }
        break;
      default:
        for (let i = roll(1.2); i > 0; i--) {
          const [px, pz] = inDisc();
          this.glow.emit(px, 0.1, pz, rnd(-0.3, 0.3), rnd(0.8, 2.2), rnd(-0.3, 0.3), rnd(0.5, 1), rnd(0.16, 0.3), 0.03, i % 3 ? pal.main : pal.hot, 0.8, 0, 0.5);
        }
    }
  }

  /** Hạt hút dần vào tâm trong lúc một vùng đang đếm ngược trước khi nổ. */
  areaCharge(x: number, z: number, radius: number, color: number, el: Element, progress: number, dt: number) {
    if (dt <= 0 || !this.near(x, z, 56)) return;
    const pal = this.pal(color, el);
    const k = radius * radius * dt * this.detail * (0.8 + progress * 2.4);
    for (let i = Math.floor(k) + (Math.random() < k % 1 ? 1 : 0); i > 0; i--) {
      const a = rnd(0, TAU);
      const r = radius * rnd(0.5, 1);
      if (el === 'void') {
        const s = r * 2.6;
        this.glow.emit(x + Math.cos(a) * r, rnd(0.2, 1.2), z + Math.sin(a) * r, -Math.cos(a) * s - Math.sin(a) * s * 0.6, 0, -Math.sin(a) * s + Math.cos(a) * s * 0.6, 0.34, 0.26, 0.04, i % 2 ? pal.main : pal.hot, 0.9, 0, 0);
      } else {
        this.glow.emit(x + Math.cos(a) * r, 0.1, z + Math.sin(a) * r, 0, rnd(0.8, 2.4), 0, rnd(0.3, 0.6), rnd(0.14, 0.28), 0.03, i % 3 ? pal.main : pal.hot, 0.85, 0, 0.4);
      }
    }
  }

  /** Vệt sáng sau lưng đơn vị đang lướt. */
  dashTrail(x: number, z: number, color: number, el: Element, dt: number) {
    if (dt <= 0 || !this.near(x, z)) return;
    const pal = this.pal(color, el);
    for (let i = 0; i < this.n(5); i++) {
      this.glow.emit(x + rnd(-0.35, 0.35), rnd(0.2, 2.1), z + rnd(-0.35, 0.35), rnd(-0.4, 0.4), rnd(-0.2, 0.8), rnd(-0.4, 0.4), rnd(0.25, 0.5), rnd(0.3, 0.55), 0.04, i % 3 ? pal.main : pal.hot, 0.8, 0, 1.2);
    }
    if (pal.smoke || el === 'earth') this.dust.emit(x, 0.3, z, rnd(-0.8, 0.8), rnd(0.4, 1.2), rnd(-0.8, 0.8), 0.6, 0.6, 1.8, pal.smoke ?? new THREE.Color(0x75624a), 0.3, 0, 1.5, 1);
  }

  /** Hạt bốc lên quanh tướng đang niệm biến về. `progress` 0..1. */
  recall(x: number, z: number, color: number, progress: number, dt: number) {
    if (dt <= 0 || !this.near(x, z)) return;
    const c = this.pal(color, 'light');
    const k = dt * this.detail * (16 + progress * 44);
    for (let i = Math.floor(k) + (Math.random() < k % 1 ? 1 : 0); i > 0; i--) {
      const a = rnd(0, TAU);
      const r = 1.5 - progress * 0.5;
      this.glow.emit(x + Math.cos(a) * r, 0.1, z + Math.sin(a) * r, -Math.sin(a) * 2.4, rnd(2, 5 + progress * 4), Math.cos(a) * 2.4, rnd(0.5, 0.9), rnd(0.16, 0.3), 0.03, i % 3 ? c.main : c.hot, 0.9, 0, 0.3);
    }
  }

  /** Hạt nhỏ bay lên quanh tướng đang mang hiệu ứng (hồi máu, cuồng nộ, độc...). */
  aura(x: number, z: number, color: number, dt: number, rate = 10, radius = 0.9) {
    if (dt <= 0 || !this.near(x, z)) return;
    const k = dt * rate * this.detail;
    if (Math.random() >= k) return;
    const c = this.pal(color, 'light');
    const a = rnd(0, TAU);
    this.glow.emit(x + Math.cos(a) * radius, rnd(0.1, 1.4), z + Math.sin(a) * radius, 0, rnd(1, 2.2), 0, rnd(0.5, 0.9), rnd(0.14, 0.24), 0.03, c.main, 0.85, 0, 0.3);
  }

  /** Đom đóm / bụi phấn lơ lửng quanh vùng đang nhìn, cho cảnh vật bớt tĩnh. */
  ambient(dt: number) {
    if (dt <= 0) return;
    const k = dt * 9 * this.detail;
    for (let i = Math.floor(k) + (Math.random() < k % 1 ? 1 : 0); i > 0; i--) {
      const x = this.focus.x + rnd(-34, 34);
      const z = this.focus.z + rnd(-22, 18);
      this.glow.emit(x, rnd(0.4, 3), z, rnd(-0.3, 0.3), rnd(0.05, 0.4), rnd(-0.3, 0.3), rnd(2.5, 5), rnd(0.08, 0.16), 0.06, AMBIENT[i % AMBIENT.length], 0.5, 0, 0, 1);
    }
  }

  // ---------------------------------------------------------------- rung màn hình & vòng lặp

  /** Rung màn hình, yếu dần theo khoảng cách từ nguồn tới chỗ đang nhìn. */
  shake(amount: number, x?: number, z?: number) {
    let k = amount;
    if (x !== undefined && z !== undefined) {
      const d = Math.hypot(x - this.focus.x, z - this.focus.z);
      k *= Math.max(0, 1 - d / 26);
    }
    this.shakeAmp = Math.min(1.6, Math.max(this.shakeAmp, k));
  }

  update(dt: number) {
    this.time += dt;
    for (let i = this.trs.length - 1; i >= 0; i--) {
      const t = this.trs[i];
      if (t.delay > 0) {
        t.delay -= dt;
        if (t.delay > 0) continue;
        t.obj.visible = true;
      }
      t.t += dt;
      const p = Math.min(1, t.t / t.dur);
      t.step(p, dt);
      if (p >= 1) {
        t.obj.removeFromParent();
        t.obj.traverse((o) => {
          const m = (o as THREE.Mesh).material as THREE.Material | undefined;
          if (m && !Array.isArray(m)) m.dispose();
        });
        if (t.ownGeo) for (const g of t.ownGeo) g.dispose();
        this.trs.splice(i, 1);
      }
    }
    this.glow.update(dt);
    this.dust.update(dt);

    if (this.shakeAmp > 0.002) {
      const a = this.shakeAmp;
      const t = this.time * 46;
      this.shakeOffset.set(Math.sin(t) * a * 0.55 + Math.sin(t * 2.3) * a * 0.25, Math.cos(t * 1.7) * a * 0.3, Math.cos(t * 1.3) * a * 0.45);
      this.shakeAmp *= Math.max(0, 1 - dt * 7.5);
    } else {
      this.shakeAmp = 0;
      this.shakeOffset.set(0, 0, 0);
    }
  }
}

const FIRE_YELLOW = new THREE.Color(0xffd45a);
const FIRE_ORANGE = new THREE.Color(0xff7a1c);
const FIRE_RED = new THREE.Color(0xb02408);
const FIRE_SOOT = new THREE.Color(0x2a1a14);
const AMBIENT = [new THREE.Color(0xfff2b0), new THREE.Color(0xd8ffd0), new THREE.Color(0xffffff)];

/** Lưỡi liềm nằm ngang: dày ở giữa, nhọn hai đầu, trong dần về phía đuôi. */
function slashGeometry(): THREE.BufferGeometry {
  const N = 28;
  const arc = 2.3;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const a = -arc / 2 + arc * t;
    const thick = Math.sin(t * Math.PI) ** 0.8 * 0.3;
    const outer = 1;
    const inner = 1 - thick;
    // Hướng +Z là phía trước (khớp với cách quay các vật thể khác theo `facing`)
    pos.push(Math.sin(a) * outer, 0, Math.cos(a) * outer, Math.sin(a) * inner, 0, Math.cos(a) * inner);
    const alpha = t ** 1.5;
    col.push(1, 1, 1, alpha, 1, 1, 1, alpha * 0.15);
    if (i < N) {
      const k = i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  g.setIndex(idx);
  return g;
}
