// Sương mù chiến tranh ở phía hiển thị: phủ tối những vùng đội mình không nhìn thấy, và dựng hình các con mắt của đội.
// Luật "ai thấy ai" nằm trong mô phỏng (sim/vision.ts); ở đây chỉ đọc kết quả để vẽ.

import * as THREE from 'three';
import { World, Ward } from '../sim/world';
import { Unit } from '../sim/unit';
import { Team } from '../sim/types';
import { MAP_W, MAP_H } from '../sim/map';
import { WARD } from '../sim/items';
import { SIGHT } from '../sim/vision';
import { groundY } from './environment';

const W = MAP_W;
const H = MAP_H;
/** Lề phủ thêm ra ngoài bản đồ, để rìa ngoài cũng tối theo. */
const MARGIN = 60;

const VERT = /* glsl */ `
varying vec2 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const FRAG = /* glsl */ `
uniform sampler2D uFog;
uniform vec2 uSize;
uniform float uTime;
varying vec2 vWorld;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}

void main() {
  vec2 uv = clamp(vWorld / uSize, 0.0, 1.0);
  float seen = texture2D(uFog, uv).r;
  // Mép vùng sáng gợn nhẹ như khói trôi, để ranh giới không cứng như kẻ thước
  float drift = noise(vWorld * 0.22 + vec2(uTime * 0.05, -uTime * 0.035)) - 0.5;
  float vis = smoothstep(0.34, 0.66, seen + drift * 0.14);
  float dark = 1.0 - vis;
  vec3 col = mix(vec3(0.016, 0.034, 0.058), vec3(0.03, 0.055, 0.085), noise(vWorld * 0.09 + uTime * 0.02));
  gl_FragColor = vec4(col, dark * 0.72);
}`;

interface WardView {
  group: THREE.Group;
  orb: THREE.Mesh;
  halo: THREE.Sprite;
  ring: THREE.Mesh;
  ward: Ward;
}

export class FogView {
  /** Có sương mù không: người xem (không điều khiển tướng nào) thì thấy hết. */
  readonly active: boolean;
  private target = new Float32Array(W * H);
  private cur = new Float32Array(W * H);
  private scratch = new Float32Array(W * H);
  private bytes = new Uint8Array(W * H);
  private tex: THREE.DataTexture;
  private mat: THREE.ShaderMaterial;
  private version = -1;
  private first = true;
  private wardViews = new Map<number, WardView>();
  private haloTex: THREE.Texture;

  constructor(private scene: THREE.Scene, private world: World, private team: Team, haloTex: THREE.Texture) {
    this.active = !!world.human && world.fogOn;
    this.haloTex = haloTex;
    this.tex = new THREE.DataTexture(this.bytes, W, H, THREE.RedFormat, THREE.UnsignedByteType);
    this.tex.magFilter = this.tex.minFilter = THREE.LinearFilter;
    this.tex.wrapS = this.tex.wrapT = THREE.ClampToEdgeWrapping;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uFog: { value: this.tex }, uSize: { value: new THREE.Vector2(W, H) }, uTime: { value: 0 } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(W + MARGIN * 2, H + MARGIN * 2).rotateX(-Math.PI / 2), this.mat);
    mesh.position.set(W / 2, 0, H / 2);
    // Vẽ sau cảnh và hiệu ứng, nhưng trước thanh máu / tên (renderOrder 20+) để chữ không bị phủ tối
    mesh.renderOrder = 15;
    mesh.frustumCulled = false;
    mesh.visible = this.active;
    scene.add(mesh);
  }

  /** Người chơi có nhìn thấy đơn vị này không. */
  shows(u: Unit): boolean {
    return !this.active || this.world.sees(this.team, u);
  }

  /** Điểm này có nằm trong vùng sáng của đội không (cho hiệu ứng, đường đạn). */
  showsPoint(x: number, y: number): boolean {
    return !this.active || this.world.seesPoint(this.team, { x, y });
  }

  /** Vùng tròn có chạm vào vùng sáng không: xét tâm và bốn điểm trên vành. */
  showsCircle(x: number, y: number, r: number): boolean {
    if (!this.active) return true;
    return this.showsPoint(x, y) || this.showsPoint(x + r, y) || this.showsPoint(x - r, y) || this.showsPoint(x, y + r) || this.showsPoint(x, y - r);
  }

  /** Mức sáng đã làm mượt (0..1) tại một ô, cho bản đồ nhỏ. */
  get level(): Float32Array {
    return this.cur;
  }

  update(dt: number, time: number) {
    this.syncWards(time);
    if (!this.active) return;
    this.mat.uniforms.uTime.value = time;
    const v = this.world.vision;
    if (v.version !== this.version) {
      this.version = v.version;
      this.blur(v.reach[this.team]);
    }
    // Vùng sáng mở ra / khép lại trong chừng một phần năm giây thay vì nhảy theo nhịp tính của mô phỏng
    const k = this.first ? 1 : Math.min(1, dt * 9);
    this.first = false;
    const cur = this.cur;
    const tgt = this.target;
    const out = this.bytes;
    for (let i = 0; i < cur.length; i++) {
      const c = cur[i] + (tgt[i] - cur[i]) * k;
      cur[i] = c;
      out[i] = c * 255;
    }
    this.tex.needsUpdate = true;
  }

  /** Làm nhoè lưới 0/1 của mô phỏng (hai lượt 1-2-1 theo mỗi chiều) để mép vùng sáng tròn trịa. */
  private blur(src: Uint8Array) {
    const a = this.scratch;
    const b = this.target;
    for (let y = 0; y < H; y++) {
      const row = y * W;
      for (let x = 0; x < W; x++) {
        const l = src[row + (x > 0 ? x - 1 : x)];
        const r = src[row + (x < W - 1 ? x + 1 : x)];
        a[row + x] = (l + 2 * src[row + x] + r) * 0.25;
      }
    }
    for (let y = 0; y < H; y++) {
      const up = (y > 0 ? y - 1 : y) * W;
      const dn = (y < H - 1 ? y + 1 : y) * W;
      const row = y * W;
      for (let x = 0; x < W; x++) b[row + x] = (a[up + x] + 2 * a[row + x] + a[dn + x]) * 0.25;
    }
  }

  // ------------------------------------------------------------------ mắt

  private syncWards(time: number) {
    const alive = new Set<number>();
    for (const wd of this.world.wards) {
      if (this.active && wd.team !== this.team) continue; // mắt của địch thì không thấy
      alive.add(wd.id);
      let v = this.wardViews.get(wd.id);
      if (!v) {
        v = this.makeWard(wd);
        this.wardViews.set(wd.id, v);
      }
      const age = this.world.time - wd.placedAt;
      const left = wd.until - this.world.time;
      // Cắm xuống thì trồi lên, sắp tắt thì nhấp nháy rồi lụi dần
      const grow = Math.min(1, age / 0.35);
      const fade = left < 8 ? 0.45 + 0.55 * Math.abs(Math.sin(time * 5)) : 1;
      v.group.scale.setScalar(0.4 + 0.6 * grow * (2 - grow));
      v.orb.position.y = 1.55 + Math.sin(time * 2.2 + wd.id) * 0.07;
      v.halo.position.y = v.orb.position.y;
      (v.halo.material as THREE.SpriteMaterial).opacity = 0.75 * fade;
      v.orb.scale.setScalar(fade);
      // Vòng báo tầm soi chỉ hiện một lát sau khi cắm
      const ringMat = v.ring.material as THREE.MeshBasicMaterial;
      ringMat.opacity = Math.max(0, 0.5 * (1 - age / 2.5));
      v.ring.visible = ringMat.opacity > 0.01;
      v.ring.scale.setScalar(SIGHT.ward * Math.min(1, age / 0.5));
    }
    for (const [id, v] of this.wardViews) {
      if (alive.has(id)) continue;
      v.group.removeFromParent();
      v.group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.geometry.dispose();
          (m.material as THREE.Material).dispose();
        }
      });
      (v.halo.material as THREE.Material).dispose();
      this.wardViews.delete(id);
    }
  }

  /** Một con mắt: cọc gỗ cắm xuống đất, đỡ viên ngọc phát sáng theo màu đội. */
  private makeWard(wd: Ward): WardView {
    const group = new THREE.Group();
    const tint = new THREE.Color(wd.team === 0 ? 0x7fd4ff : 0xff9a7a);
    const wood = new THREE.MeshLambertMaterial({ color: 0x5b4632 });
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.11, 1.3, 6).translate(0, 0.65, 0), wood);
    post.castShadow = true;
    const cradle = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.045, 5, 10).rotateX(Math.PI / 2).translate(0, 1.32, 0), wood);
    const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(0.2, 1), new THREE.MeshBasicMaterial({ color: tint.clone().multiplyScalar(2.2) }));
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.haloTex, color: tint, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    halo.scale.setScalar(1.7);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.985, 1, 96).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: tint, transparent: true, opacity: 0.5, depthWrite: false }),
    );
    ring.position.y = 0.08;
    group.add(post, cradle, orb, halo, ring);
    group.position.set(wd.pos.x, groundY(wd.pos.x, wd.pos.y), wd.pos.y);
    this.scene.add(group);
    return { group, orb, halo, ring, ward: wd };
  }

  dispose() {
    this.tex.dispose();
    this.mat.dispose();
  }
}

export { WARD };
