// Mô hình của mọi đơn vị.
// - Mặc định: mô hình tạm dựng từ khối cơ bản (để chơi được ngay khi chưa có model).
// - Nếu public/models/manifest.json khai báo file .glb cho một đơn vị thì dùng file đó thay thế.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CHAMPION_BY_ID, type ChampionDef } from '../sim/champions';
import { buildProceduralClips, locateHands, type HoldKind, type HoldSpec, type MotionOptions, type Side } from './procanim';
import type { Team } from '../sim/types';

export const TEAM_COLOR = [0x3d8bff, 0xff4d4d, 0xd9a441];
export const TEAM_COLOR_CSS = ['#4a9bff', '#ff5a52', '#e0ad4a'];

/** Ảnh chân dung (data URL) chụp từ model, theo id tướng. Tướng chưa có model thì không có mục nào. */
export const PORTRAITS: Record<string, string> = {};

/** Nội dung ô mặt tướng trong giao diện: ảnh chân dung nếu có model, không thì chữ viết tắt của tên. */
export function faceHtml(def: ChampionDef): string {
  const src = PORTRAITS[def.id];
  if (src) return `<img class="pic" src="${src}" alt="" draggable="false">`;
  return def.name.split(' ').map((s) => s[0]).join('');
}

export type AnimName = 'idle' | 'run' | 'attack' | 'cast' | 'death';

export interface ModelEntry {
  file: string;
  /** Chiều cao mong muốn trong game (đơn vị thế giới). Tướng mặc định 2.3. */
  height?: number;
  /** Xoay quanh trục đứng (độ) nếu model không quay mặt về +Z. */
  rotY?: number;
  /** Nâng / hạ model (đơn vị thế giới). */
  offsetY?: number;
  /** Tên clip hoạt ảnh trong file ứng với từng trạng thái. Bỏ trống để tự dò theo tên. */
  anims?: Partial<Record<AnimName, string>>;
  /**
   * Tuỳ chỉnh hoạt ảnh tự tạo cho model có xương nhưng không kèm clip (xem procanim.ts).
   * `style`: 'melee' | 'ranged' (mặc định theo tướng); `armDown`: góc hạ tay khi đứng (độ); `off`: tắt hẳn.
   */
  motion?: MotionOptions & { off?: boolean };
  /** Vũ khí gắn vào tay (chỉ với model dáng người). */
  weapons?: WeaponEntry[];
  /** Nhuộm nhẹ màu đội lên model để phân biệt hai phe. Mặc định bật cho lính, tắt cho đơn vị khác. */
  tint?: boolean;
}

export interface WeaponEntry {
  /** File vũ khí đã chuẩn hoá (dựng theo +Y, gốc toạ độ tại chỗ cầm, dài 1 đơn vị) — xem tools/optimize-models.mjs. */
  file: string;
  /** Tay cầm: 'R' (mặc định) hoặc 'L'. */
  hand?: Side;
  /**
   * Kiểu cầm, quyết định hướng vũ khí trong từng động tác: 'blade' (mặc định), 'staff', 'bow', 'gun'.
   * 'fist': găng bọc lấy bàn tay — nằm dọc theo cẳng tay, gốc toạ độ đặt tại cổ tay, không ảnh hưởng tới động tác.
   */
  hold?: HoldKind | 'fist';
  /** Chiều dài vũ khí so với chiều cao model. Mặc định 0.6. */
  length?: number;
  /** Xoay vũ khí quanh trục dọc của nó (độ), ví dụ để lưỡi rìu quay ra trước. */
  roll?: number;
}

export interface Manifest {
  champions?: Record<string, ModelEntry>;
  /** Một đơn vị có thể khai báo nhiều model (mảng): mỗi bãi quái sẽ dùng một model trong số đó. */
  units?: Record<string, ModelEntry | ModelEntry[]>;
}

export interface InstantiateOptions {
  /** Đội của đơn vị, để nhuộm màu đội nếu model bật `tint`. */
  team?: Team;
  /** Chọn biến thể khi đơn vị khai báo nhiều model. */
  variant?: number;
}

interface Mount {
  bone: string;
  /** Vị trí của vũ khí trong hệ của xương bàn tay. */
  matrix: THREE.Matrix4;
  weapon: THREE.Object3D;
}

interface Template {
  scene: THREE.Object3D;
  clips: THREE.AnimationClip[];
  /** Clip tự tạo từ bộ xương, dùng cho trạng thái nào file không có clip. */
  proc: Partial<Record<AnimName, THREE.AnimationClip>>;
  /** Hộp bao ở tư thế gốc, đo một lần lúc tải. */
  box: THREE.Box3;
  entry: ModelEntry;
  mounts: Mount[];
  tint: boolean;
  /** Vật liệu đã nhuộm màu đội, tạo dần khi cần. */
  tinted: Map<number, Map<THREE.Material, THREE.Material>>;
}

/** Màu nhân và màu phát sáng dùng để nhuộm model theo đội. */
const TEAM_TINT: Record<number, { mul: THREE.Color; glow: THREE.Color }> = {
  0: { mul: new THREE.Color(0.8, 0.92, 1.18), glow: new THREE.Color(0x1a48c8) },
  1: { mul: new THREE.Color(1.2, 0.86, 0.8), glow: new THREE.Color(0xc02418) },
};

/**
 * Nén phần sáng gắt trên model. Đèn của trận đấu đủ mạnh để cỏ và đất lên màu, nên áo trắng, tóc bạc, da sáng
 * của tướng bị cháy thành một mảng trắng (và còn toả quầng vì vượt ngưỡng của lớp hậu kỳ). Ở đây phần sáng hơn
 * 0.3 được uốn dần về tối đa 0.68: tông trung giữ nguyên, chỗ sáng vẫn còn chi tiết.
 */
export function softLight(m: THREE.Material) {
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `{
        float peak = max(outgoingLight.r, max(outgoingLight.g, outgoingLight.b));
        if (peak > 0.3) outgoingLight *= (0.3 + 0.38 * (1.0 - exp(-(peak - 0.3) / 0.45))) / peak;
      }
      #include <opaque_fragment>`,
    );
  };
  m.customProgramCacheKey = () => 'softlight';
}

function softLightAll(root: THREE.Object3D) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) softLight(m);
  });
}

function tintedMaterial(t: Template, team: number, m: THREE.Material): THREE.Material {
  const tint = TEAM_TINT[team];
  if (!tint) return m;
  let cache = t.tinted.get(team);
  if (!cache) t.tinted.set(team, (cache = new Map()));
  let out = cache.get(m);
  if (!out) {
    out = m.clone();
    softLight(out);
    const std = out as THREE.MeshStandardMaterial;
    if (std.color) std.color.multiply(tint.mul);
    if (std.emissive && !std.emissiveMap) {
      std.emissive.copy(tint.glow);
      std.emissiveIntensity = 0.06;
    }
    cache.set(m, out);
  }
  return out;
}

/**
 * Tính chỗ gắn từng vũ khí vào bàn tay (ở tư thế nghỉ) và kiểu cầm tương ứng để dựng hoạt ảnh.
 * Vũ khí được đặt vuông góc với cẳng tay, mũi hướng ra trước; khi chuyển động, cổ tay sẽ xoay nó về đúng hướng.
 */
function planWeapons(scene: THREE.Object3D, box: THREE.Box3, entry: ModelEntry, weapons: Map<string, THREE.Object3D>, key: string) {
  const mounts: Mount[] = [];
  const hold: Partial<Record<Side, HoldSpec>> = {};
  const used = new Set<Side>();
  const list = (entry.weapons ?? []).filter((w) => weapons.has(w.file));
  if (list.length === 0) return { mounts, hold };
  const hands = locateHands(scene);
  if (!hands) {
    console.warn(`[models] ${key}: không tìm thấy bàn tay để gắn vũ khí`);
    return { mounts, hold };
  }
  const height = box.getSize(new THREE.Vector3()).y;
  for (const w of list) {
    const side: Side = w.hand ?? 'R';
    const hand = hands[side];
    if (!hand || used.has(side)) continue;
    used.add(side);
    const f = hand.forearm;
    const len = (w.length ?? 0.6) * height;
    if (w.hold === 'fist') {
      // Mặt lưng găng quay lên trên (ở tư thế nghỉ lòng bàn tay úp xuống), rồi xoay thêm `roll` quanh cẳng tay.
      const back = new THREE.Vector3(0, 1, 0).addScaledVector(f, -f.y);
      if (back.lengthSq() < 0.04) back.set(0, 0, 1).addScaledVector(f, -f.z);
      back.normalize().applyAxisAngle(f, THREE.MathUtils.degToRad(w.roll ?? 0));
      const side3 = new THREE.Vector3().crossVectors(f, back);
      const wrist = hand.bone.getWorldPosition(new THREE.Vector3());
      const world = new THREE.Matrix4().makeBasis(side3.multiplyScalar(len), f.clone().multiplyScalar(len), back.multiplyScalar(len)).setPosition(wrist);
      mounts.push({ bone: hand.bone.name, matrix: hand.bone.matrixWorld.clone().invert().multiply(world), weapon: weapons.get(w.file)! });
      continue;
    }
    const aim = new THREE.Vector3(0, 0, 1).addScaledVector(f, -f.z);
    if (aim.lengthSq() < 0.04) aim.set(0, 1, 0).addScaledVector(f, -f.y);
    aim.normalize();
    // Trục ngang của vũ khí (phía lưỡi rìu, cánh cung…) quay xuống dưới, rồi xoay thêm `roll` quanh trục dọc.
    const edge = new THREE.Vector3(0, -1, 0).addScaledVector(aim, aim.y);
    if (edge.lengthSq() < 0.04) edge.copy(f).addScaledVector(aim, -f.dot(aim));
    edge.normalize().applyAxisAngle(aim, THREE.MathUtils.degToRad(w.roll ?? 0));
    const depth = new THREE.Vector3().crossVectors(edge, aim);
    const world = new THREE.Matrix4().makeBasis(edge.multiplyScalar(len), aim.clone().multiplyScalar(len), depth.multiplyScalar(len)).setPosition(hand.grip);
    mounts.push({ bone: hand.bone.name, matrix: hand.bone.matrixWorld.clone().invert().multiply(world), weapon: weapons.get(w.file)! });
    hold[side] = { kind: w.hold ?? 'blade', aim: [aim.x, aim.y, aim.z] };
  }
  return { mounts, hold };
}

/** Hộp bao thật của model, tính cả biến dạng theo xương (lưới của model có xương thường nằm lệch trục). */
function measure(scene: THREE.Object3D): THREE.Box3 {
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3();
  scene.traverse((o) => {
    const sk = o as THREE.SkinnedMesh;
    const m = o as THREE.Mesh;
    if (sk.isSkinnedMesh) {
      sk.computeBoundingBox();
      box.union(sk.boundingBox!.clone().applyMatrix4(sk.matrixWorld));
    } else if (m.isMesh) {
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      box.union(m.geometry.boundingBox!.clone().applyMatrix4(m.matrixWorld));
    }
  });
  return box;
}

export interface LoadedModel {
  object: THREE.Group;
  clips: Partial<Record<AnimName, THREE.AnimationClip>>;
  /** Chiều cao model sau khi chỉnh cỡ (đơn vị thế giới). */
  height: number;
}

const ANIM_HINTS: Record<AnimName, string[]> = {
  idle: ['idle', 'stand', 'breath'],
  run: ['run', 'walk', 'move', 'jog'],
  attack: ['attack', 'slash', 'punch', 'shoot', 'hit'],
  cast: ['cast', 'spell', 'skill', 'ability'],
  death: ['death', 'die', 'dead', 'dying'],
};

function findClip(clips: THREE.AnimationClip[], entry: ModelEntry, name: AnimName): THREE.AnimationClip | undefined {
  const explicit = entry.anims?.[name];
  return (
    (explicit ? clips.find((c) => c.name === explicit) : undefined) ??
    clips.find((c) => ANIM_HINTS[name].some((h) => c.name.toLowerCase().includes(h)))
  );
}

const DEFAULT_HEIGHT: Record<string, number> = {
  minion_melee: 1.2, minion_ranged: 1.2, minion_siege: 1.5, tower: 6, core: 6, tower_ruin: 1.4, fountain: 3.4, shop: 3.2,
  wolves: 1.1, golems: 1.8, spirit: 2.2, moon_dragon: 4.2, star_tortoise: 3.2,
};

export class ModelLibrary {
  /** Mỗi khoá có thể có nhiều biến thể model. */
  private templates = new Map<string, Template[]>();
  readonly errors: string[] = [];

  /** Đọc manifest và tải mọi file được khai báo. Không có manifest hoặc file lỗi thì dùng mô hình tạm. */
  async load(onProgress?: (done: number, total: number) => void, base = './models/') {
    let manifest: Manifest;
    try {
      const res = await fetch(base + 'manifest.json', { cache: 'no-cache' });
      if (!res.ok) return;
      manifest = await res.json();
    } catch {
      return;
    }
    const jobs: [string, ModelEntry, number][] = [];
    for (const [key, value] of [...Object.entries(manifest.champions ?? {}), ...Object.entries(manifest.units ?? {})]) {
      (Array.isArray(value) ? value : [value]).forEach((e, i) => {
        if (e && typeof e.file === 'string' && e.file.length > 0) jobs.push([key, e, i]);
      });
    }
    if (jobs.length === 0) return;
    const loader = new GLTFLoader();
    const weaponFiles = [...new Set(jobs.flatMap(([, e]) => (e.weapons ?? []).map((w) => w.file)))];
    const total = jobs.length + weaponFiles.length;
    let done = 0;

    // Vũ khí tải trước vì cách cầm ảnh hưởng tới hoạt ảnh của model cầm nó.
    const weapons = new Map<string, THREE.Object3D>();
    await Promise.all(
      weaponFiles.map(async (file) => {
        try {
          const gltf = await loader.loadAsync(base + file);
          gltf.scene.traverse((o) => {
            if ((o as THREE.Mesh).isMesh) o.castShadow = true;
          });
          softLightAll(gltf.scene);
          weapons.set(file, gltf.scene);
        } catch (e) {
          console.warn(`[models] vũ khí ${file}`, e);
          this.errors.push(`Vũ khí: không tìm thấy hoặc không đọc được file public/models/${file} — bỏ qua vũ khí này.`);
        }
        onProgress?.(++done, total);
      }),
    );

    const loaded: (Template | null)[] = await Promise.all(
      jobs.map(async ([key, entry]) => {
        let template: Template | null = null;
        try {
          const gltf = await loader.loadAsync(base + entry.file);
          softLightAll(gltf.scene);
          const box = measure(gltf.scene);
          const { mounts, hold } = planWeapons(gltf.scene, box, entry, weapons, key);
          let proc: Template['proc'] = {};
          const hasAll = (Object.keys(ANIM_HINTS) as AnimName[]).every((n) => findClip(gltf.animations, entry, n));
          if (!hasAll && !entry.motion?.off) {
            const def = CHAMPION_BY_ID[key];
            const bow = Object.values(hold).some((h) => h.kind === 'bow');
            proc = buildProceduralClips(gltf.scene, { style: bow ? 'bow' : def?.ranged ? 'ranged' : 'melee', ...entry.motion, hold }) ?? {};
          }
          template = { scene: gltf.scene, clips: gltf.animations, proc, box, entry, mounts, tint: entry.tint ?? key.startsWith('minion_'), tinted: new Map() };
        } catch (e) {
          console.warn(`[models] ${key}: ${entry.file}`, e);
          this.errors.push(`Model "${key}": không tìm thấy hoặc không đọc được file public/models/${entry.file} — đang dùng mô hình tạm.`);
        }
        onProgress?.(++done, total);
        return template;
      }),
    );
    jobs.forEach(([key], i) => {
      const t = loaded[i];
      if (!t) return;
      const list = this.templates.get(key);
      if (list) list.push(t);
      else this.templates.set(key, [t]);
    });
    try {
      this.renderPortraits();
    } catch (e) {
      console.warn('[models] không chụp được ảnh chân dung', e);
    }
  }

  /** Chụp cận mặt từng model tướng để làm ảnh chân dung cho menu và HUD. */
  private renderPortraits() {
    const ids = [...this.templates.keys()].filter((k) => CHAMPION_BY_ID[k]);
    if (ids.length === 0) return;
    const size = 192;
    const gl = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    gl.setPixelRatio(1);
    gl.setSize(size, size);
    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(gl);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = env.texture;
    scene.environmentIntensity = 0.8;
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(1.5, 2, 3);
    scene.add(sun, new THREE.HemisphereLight(0xffffff, 0x556070, 0.9));
    const cam = new THREE.PerspectiveCamera(24, 1, 0.01, 100);
    for (const id of ids) {
      const t = this.templates.get(id)![0];
      const h = t.box.getSize(new THREE.Vector3()).y;
      const mid = t.box.getCenter(new THREE.Vector3());
      let head: THREE.Object3D | null = null;
      t.scene.traverse((o) => {
        if (!head && !(o as THREE.Mesh).isMesh && /head$/i.test(o.name)) head = o;
      });
      const focus = head ? (head as THREE.Object3D).getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(mid.x, t.box.max.y - h * 0.12, mid.z);
      focus.y += h * 0.035;
      const dist = (h * 0.36) / 2 / Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
      const yaw = THREE.MathUtils.degToRad(-(t.entry.rotY ?? 0)) + 0.3;
      cam.position.set(focus.x + Math.sin(yaw) * dist, focus.y + dist * 0.05, focus.z + Math.cos(yaw) * dist);
      cam.lookAt(focus);
      scene.add(t.scene);
      gl.render(scene, cam);
      PORTRAITS[id] = gl.domElement.toDataURL('image/webp', 0.9);
      scene.remove(t.scene);
    }
    env.dispose();
    pmrem.dispose();
    gl.dispose();
    gl.forceContextLoss();
  }

  has(key: string) {
    return this.templates.has(key);
  }

  /** Tạo một bản sao của model đã tải, đã chỉnh cỡ và đặt chân xuống mặt đất. */
  instantiate(key: string, opt: InstantiateOptions = {}, fallbackHeight = 2.3): LoadedModel | null {
    const variants = this.templates.get(key);
    if (!variants) return null;
    const t = variants[Math.abs(opt.variant ?? 0) % variants.length];
    const inner = cloneSkinned(t.scene);
    const tint = t.tint && opt.team !== undefined && TEAM_TINT[opt.team] !== undefined;
    inner.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.frustumCulled = false;
        if (tint) m.material = Array.isArray(m.material) ? m.material.map((x) => tintedMaterial(t, opt.team!, x)) : tintedMaterial(t, opt.team!, m.material);
      }
    });
    for (const mount of t.mounts) {
      const bone = inner.getObjectByName(mount.bone);
      if (!bone) continue;
      const holder = new THREE.Group();
      holder.name = 'weapon_' + mount.bone;
      holder.add(mount.weapon.clone(true));
      mount.matrix.decompose(holder.position, holder.quaternion, holder.scale);
      bone.add(holder);
    }
    const box = t.box;
    const size = box.getSize(new THREE.Vector3());
    const want = t.entry.height ?? DEFAULT_HEIGHT[key] ?? fallbackHeight;
    const s = size.y > 1e-4 ? want / size.y : 1;
    inner.scale.multiplyScalar(s);
    const center = box.getCenter(new THREE.Vector3());
    inner.position.x -= center.x * s;
    inner.position.z -= center.z * s;
    inner.position.y -= box.min.y * s;
    const object = new THREE.Group();
    object.add(inner);
    object.rotation.y = THREE.MathUtils.degToRad(t.entry.rotY ?? 0);
    object.position.y = t.entry.offsetY ?? 0;

    const clips: LoadedModel['clips'] = {};
    for (const name of Object.keys(ANIM_HINTS) as AnimName[]) {
      const clip = findClip(t.clips, t.entry, name) ?? t.proc[name];
      if (clip) clips[name] = clip;
    }
    return { object, clips, height: want + (t.entry.offsetY ?? 0) };
  }
}

// ============================================================ mô hình tạm

const geoCache = new Map<string, THREE.BufferGeometry>();
function geo<T extends THREE.BufferGeometry>(key: string, make: () => T): T {
  let g = geoCache.get(key);
  if (!g) {
    g = make();
    geoCache.set(key, g);
  }
  return g as T;
}
const matCache = new Map<string, THREE.MeshLambertMaterial>();
export function lambert(color: number, emissive = 0, emissiveIntensity = 1): THREE.MeshLambertMaterial {
  const key = `${color}_${emissive}_${emissiveIntensity}`;
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshLambertMaterial({ color, flatShading: true, emissive, emissiveIntensity });
    matCache.set(key, m);
  }
  return m;
}

const G = {
  box: () => geo('box', () => new THREE.BoxGeometry(1, 1, 1)),
  sphere: () => geo('sphere', () => new THREE.IcosahedronGeometry(1, 1)),
  cyl: () => geo('cyl', () => new THREE.CylinderGeometry(1, 1, 1, 8)),
  cyl6: () => geo('cyl6', () => new THREE.CylinderGeometry(1, 1, 1, 6)),
  cone: () => geo('cone', () => new THREE.ConeGeometry(1, 1, 6)),
  cone4: () => geo('cone4', () => new THREE.ConeGeometry(1, 1, 4)),
  octa: () => geo('octa', () => new THREE.OctahedronGeometry(1, 0)),
  dodeca: () => geo('dodeca', () => new THREE.DodecahedronGeometry(1, 0)),
  capsule: () => geo('capsule', () => new THREE.CapsuleGeometry(0.5, 1, 3, 8)),
  torus: () => geo('torus', () => new THREE.TorusGeometry(1, 0.12, 5, 14)),
  arc: () => geo('arc', () => new THREE.TorusGeometry(1, 0.07, 5, 10, Math.PI)),
};

function part(
  parent: THREE.Object3D, g: THREE.BufferGeometry, m: THREE.Material,
  pos: [number, number, number], scale: [number, number, number] | number = 1, rot?: [number, number, number],
): THREE.Mesh {
  const mesh = new THREE.Mesh(g, m);
  mesh.position.set(pos[0], pos[1], pos[2]);
  if (typeof scale === 'number') mesh.scale.setScalar(scale);
  else mesh.scale.set(scale[0], scale[1], scale[2]);
  if (rot) mesh.rotation.set(rot[0], rot[1], rot[2]);
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

/**
 * Mô hình tạm trả về một Group có:
 *  - userData.body: phần thân để nhún / nghiêng khi chạy và đánh
 *  - userData.weapon: phần vũ khí để vung khi đánh (có thể không có)
 * Mô hình quay mặt về +Z.
 */
export function buildChampion(def: ChampionDef): THREE.Group {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const main = lambert(def.color);
  const dark = lambert(new THREE.Color(def.color).multiplyScalar(0.55).getHex());
  const acc = lambert(def.accent, def.accent, 0.35);
  const skin = lambert(0xf0c9a0);
  const weapon = new THREE.Group();
  weapon.position.set(0.62, 1.25, 0.15);
  body.add(weapon);

  // Chân
  part(body, G.box(), dark, [-0.2, 0.3, 0], [0.24, 0.6, 0.28]);
  part(body, G.box(), dark, [0.2, 0.3, 0], [0.24, 0.6, 0.28]);

  switch (def.id) {
    case 'ban_son': {
      part(body, G.dodeca(), main, [0, 1.25, 0], [0.85, 0.8, 0.7]);
      part(body, G.dodeca(), dark, [0, 2.05, 0.05], 0.36);
      part(body, G.dodeca(), main, [-0.85, 1.55, 0], 0.42);
      part(body, G.dodeca(), main, [0.85, 1.55, 0], 0.42);
      part(body, G.octa(), acc, [0, 1.35, 0.6], [0.22, 0.3, 0.12]);
      part(weapon, G.cyl(), dark, [0.25, 0.1, 0.2], [0.07, 1.5, 0.07], [0.5, 0, 0]);
      part(weapon, G.box(), acc, [0.25, 0.7, 0.55], [0.5, 0.42, 0.42], [0.5, 0, 0]);
      root.scale.setScalar(1.12);
      break;
    }
    case 'hoa_ly': {
      part(body, G.cone(), main, [0, 1.05, 0], [0.62, 1.3, 0.62]);
      part(body, G.sphere(), skin, [0, 1.95, 0], 0.32);
      part(body, G.cone4(), main, [-0.2, 2.35, 0], [0.13, 0.36, 0.13]);
      part(body, G.cone4(), main, [0.2, 2.35, 0], [0.13, 0.36, 0.13]);
      part(body, G.cone(), acc, [0, 0.9, -0.62], [0.24, 1.0, 0.24], [-1.0, 0, 0]);
      part(weapon, G.cyl(), dark, [0, 0, 0], [0.05, 2.0, 0.05]);
      part(weapon, G.sphere(), lambert(0xffa23a, 0xff6a00, 1), [0, 1.1, 0], 0.22);
      break;
    }
    case 'vo_anh': {
      part(body, G.capsule(), main, [0, 1.2, 0], [0.78, 0.72, 0.62]);
      part(body, G.sphere(), dark, [0, 1.95, 0], 0.3);
      part(body, G.cone(), dark, [0, 2.2, -0.05], [0.36, 0.5, 0.36]);
      part(body, G.box(), acc, [0, 1.72, -0.25], [0.5, 0.14, 0.7], [0.5, 0, 0]);
      part(weapon, G.cone4(), acc, [0, 0, 0.35], [0.08, 0.8, 0.05], [Math.PI / 2, 0, 0]);
      part(body, G.cone4(), acc, [-0.62, 1.25, 0.45], [0.08, 0.8, 0.05], [Math.PI / 2, 0, 0]);
      break;
    }
    case 'phong_linh': {
      part(body, G.capsule(), main, [0, 1.2, 0], [0.7, 0.72, 0.55]);
      part(body, G.sphere(), skin, [0, 1.95, 0], 0.3);
      part(body, G.cone(), acc, [0, 1.9, -0.42], [0.14, 0.8, 0.14], [-2.2, 0, 0]);
      part(body, G.box(), dark, [0, 1.3, -0.36], [0.6, 1.0, 0.08], [0.15, 0, 0]);
      part(weapon, G.arc(), acc, [0, 0, 0.3], [0.85, 0.85, 0.85], [0, Math.PI / 2, Math.PI / 2]);
      part(weapon, G.cyl(), lambert(0xffffff), [0, 0, 0.3], [0.012, 1.7, 0.012]);
      break;
    }
    case 'nguyet_tam': {
      part(body, G.cone(), main, [0, 1.05, 0], [0.6, 1.35, 0.6]);
      part(body, G.sphere(), skin, [0, 1.98, 0], 0.3);
      part(body, G.torus(), acc, [0, 2.5, 0], 0.3, [Math.PI / 2, 0, 0]);
      part(body, G.box(), lambert(0xffffff), [0, 1.45, 0.3], [0.2, 0.9, 0.05]);
      part(weapon, G.cyl(), acc, [0, 0, 0], [0.04, 1.9, 0.04]);
      part(weapon, G.arc(), lambert(0xfff5b8, 0xfff0a0, 0.9), [0, 1.1, 0], 0.28, [0, 0, -0.6]);
      break;
    }
    case 'loi_chan': {
      part(body, G.capsule(), main, [0, 1.22, 0], [0.86, 0.72, 0.66]);
      part(body, G.sphere(), skin, [0, 1.98, 0], 0.31);
      for (const [x, z] of [[-0.14, 0], [0.14, 0], [0, -0.15], [0, 0.12]]) part(body, G.cone4(), acc, [x, 2.36, z], [0.1, 0.36, 0.1]);
      part(body, G.box(), acc, [0, 1.0, 0.33], [0.6, 0.12, 0.08]);
      part(weapon, G.sphere(), lambert(0xfff06a, 0xffd000, 0.8), [0.05, -0.1, 0.25], 0.3);
      part(body, G.sphere(), lambert(0xfff06a, 0xffd000, 0.8), [-0.67, 1.15, 0.4], 0.3);
      break;
    }
    case 'tuyet_co': {
      part(body, G.cone(), main, [0, 1.05, 0], [0.66, 1.35, 0.66]);
      part(body, G.sphere(), lambert(0xf4f8ff), [0, 1.98, 0], 0.3);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        part(body, G.cone4(), acc, [Math.cos(a) * 0.22, 2.36, Math.sin(a) * 0.22], [0.06, 0.3, 0.06]);
      }
      part(body, G.cone(), lambert(0xdff6ff), [0, 0.55, 0], [0.82, 0.5, 0.82]);
      part(weapon, G.octa(), lambert(0xbff1ff, 0x66d9ff, 0.9), [0.1, 0.5, 0.2], [0.2, 0.42, 0.2]);
      break;
    }
    case 'co_giap': {
      part(body, G.box(), main, [0, 1.25, 0], [1.15, 1.05, 0.8]);
      part(body, G.cyl(), dark, [0, 2.05, 0], [0.3, 0.42, 0.3]);
      part(body, G.box(), acc, [0, 2.08, 0.27], [0.4, 0.1, 0.08]);
      part(body, G.cyl(), dark, [0.2, 2.5, 0], [0.02, 0.5, 0.02]);
      part(body, G.sphere(), acc, [0.2, 2.78, 0], 0.07);
      part(body, G.cyl(), dark, [0, 1.3, -0.5], [0.22, 0.8, 0.22]);
      part(body, G.box(), dark, [-0.78, 1.25, 0.1], [0.34, 0.8, 0.4]);
      part(weapon, G.box(), dark, [0.18, 0, 0.2], [0.42, 0.5, 0.9]);
      part(weapon, G.cone4(), acc, [0.18, 0, 0.85], [0.2, 0.5, 0.2], [Math.PI / 2, 0, 0]);
      root.scale.setScalar(1.1);
      break;
    }
    case 'moc_linh': {
      part(body, G.cyl6(), lambert(0x7a5a36), [0, 1.1, 0], [0.42, 1.3, 0.42]);
      part(body, G.sphere(), main, [0, 2.05, 0], 0.5);
      part(body, G.sphere(), main, [-0.35, 2.3, 0.1], 0.3);
      part(body, G.sphere(), main, [0.32, 2.35, -0.1], 0.32);
      part(body, G.sphere(), acc, [-0.15, 1.95, 0.42], 0.07);
      part(body, G.sphere(), acc, [0.15, 1.95, 0.42], 0.07);
      part(weapon, G.cyl6(), lambert(0x7a5a36), [0, 0.1, 0.1], [0.05, 1.7, 0.05], [0.2, 0, 0.1]);
      part(weapon, G.octa(), acc, [0.08, 1.0, 0.28], 0.16);
      break;
    }
    default: {
      // xich_vu và mọi tướng thêm sau này
      part(body, G.capsule(), main, [0, 1.2, 0], [0.76, 0.72, 0.6]);
      part(body, G.sphere(), skin, [0, 1.95, 0], 0.3);
      part(body, G.cyl(), dark, [0, 2.2, 0], [0.5, 0.06, 0.5]);
      part(body, G.cone(), dark, [0, 2.36, 0], [0.26, 0.3, 0.26]);
      part(body, G.cone4(), lambert(0xff2a3a, 0xff2a3a, 0.4), [0.24, 2.62, -0.1], [0.07, 0.7, 0.14], [0.5, 0, -0.3]);
      part(body, G.box(), acc, [0, 1.35, -0.32], [0.62, 0.9, 0.06], [0.2, 0, 0]);
      part(weapon, G.box(), lambert(0xe9eef5), [0, 0.1, 0.75], [0.06, 0.12, 1.5]);
      part(weapon, G.box(), dark, [0, 0.1, 0.02], [0.34, 0.1, 0.08]);
      break;
    }
  }
  root.userData.body = body;
  root.userData.weapon = weapon;
  return root;
}

export function buildMinion(sub: string, team: Team): THREE.Group {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const col = lambert(TEAM_COLOR[team]);
  const dark = lambert(new THREE.Color(TEAM_COLOR[team]).multiplyScalar(0.5).getHex());
  if (sub === 'melee') {
    part(body, G.cyl6(), col, [0, 0.5, 0], [0.34, 0.7, 0.34]);
    part(body, G.sphere(), dark, [0, 1.02, 0], 0.24);
    const w = new THREE.Group();
    w.position.set(0.38, 0.6, 0.1);
    body.add(w);
    part(w, G.box(), lambert(0xd8dde6), [0, 0, 0.35], [0.06, 0.1, 0.7]);
    part(body, G.cyl(), dark, [-0.36, 0.6, 0.15], [0.26, 0.06, 0.26], [Math.PI / 2, 0, 0]);
    root.userData.weapon = w;
  } else if (sub === 'ranged') {
    part(body, G.cone(), col, [0, 0.55, 0], [0.36, 1.0, 0.36]);
    part(body, G.sphere(), dark, [0, 1.08, 0], 0.2);
    part(body, G.cone(), dark, [0, 1.38, 0], [0.24, 0.42, 0.24]);
    const w = new THREE.Group();
    w.position.set(0.34, 0.7, 0.1);
    body.add(w);
    part(w, G.cyl(), dark, [0, 0, 0], [0.03, 1.0, 0.03]);
    part(w, G.sphere(), lambert(TEAM_COLOR[team], TEAM_COLOR[team], 1), [0, 0.55, 0], 0.11);
    root.userData.weapon = w;
  } else {
    part(body, G.box(), col, [0, 0.6, 0], [1.0, 0.6, 1.4]);
    for (const [x, z] of [[-0.55, 0.45], [0.55, 0.45], [-0.55, -0.45], [0.55, -0.45]]) {
      part(body, G.cyl(), dark, [x, 0.32, z], [0.32, 0.16, 0.32], [0, 0, Math.PI / 2]);
    }
    part(body, G.cyl(), dark, [0, 1.05, 0.35], [0.17, 1.2, 0.17], [1.15, 0, 0]);
  }
  root.userData.body = body;
  return root;
}

export function buildTower(team: Team): THREE.Group {
  const root = new THREE.Group();
  const stone = lambert(0x8d8f9c);
  const stoneDark = lambert(0x5d5f6e);
  const glow = lambert(TEAM_COLOR[team], TEAM_COLOR[team], 1.2);
  part(root, G.cyl(), stoneDark, [0, 0.3, 0], [1.6, 0.6, 1.6]);
  part(root, G.cyl6(), stone, [0, 2.2, 0], [1.0, 3.4, 1.0]);
  part(root, G.cyl(), stoneDark, [0, 4.05, 0], [1.3, 0.35, 1.3]);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    part(root, G.box(), stone, [Math.cos(a) * 1.05, 4.5, Math.sin(a) * 1.05], [0.34, 0.6, 0.34]);
  }
  part(root, G.box(), lambert(TEAM_COLOR[team]), [0, 2.4, 1.0], [0.5, 1.6, 0.08]);
  const crystal = part(root, G.octa(), glow, [0, 5.5, 0], [0.55, 0.95, 0.55]);
  crystal.name = 'crystal';
  root.userData.crystal = crystal;
  return root;
}

export function buildCore(team: Team): THREE.Group {
  const root = new THREE.Group();
  const stone = lambert(0x74768a);
  const glow = lambert(TEAM_COLOR[team], TEAM_COLOR[team], 1.4);
  part(root, G.cyl(), stone, [0, 0.35, 0], [2.7, 0.7, 2.7]);
  part(root, G.cyl(), lambert(0x55576a), [0, 0.9, 0], [2.0, 0.4, 2.0]);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    part(root, G.cone4(), stone, [Math.cos(a) * 2.2, 1.6, Math.sin(a) * 2.2], [0.35, 2.2, 0.35]);
  }
  const crystal = part(root, G.octa(), glow, [0, 3.6, 0], [1.3, 2.1, 1.3]);
  const ring = part(root, G.torus(), glow, [0, 3.6, 0], 2.0, [Math.PI / 2, 0, 0]);
  root.userData.crystal = crystal;
  root.userData.ring = ring;
  return root;
}

export function buildMonster(type: string): THREE.Group {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  switch (type) {
    case 'wolves': {
      const fur = lambert(0x7d8590);
      part(body, G.box(), fur, [0, 0.55, 0], [0.42, 0.42, 1.0]);
      part(body, G.box(), lambert(0x5a616b), [0, 0.8, 0.6], [0.36, 0.36, 0.42]);
      part(body, G.cone4(), fur, [-0.12, 1.08, 0.6], [0.08, 0.22, 0.08]);
      part(body, G.cone4(), fur, [0.12, 1.08, 0.6], [0.08, 0.22, 0.08]);
      part(body, G.cone(), fur, [0, 0.75, -0.62], [0.1, 0.5, 0.1], [-1.2, 0, 0]);
      for (const [x, z] of [[-0.16, 0.35], [0.16, 0.35], [-0.16, -0.35], [0.16, -0.35]]) part(body, G.box(), fur, [x, 0.18, z], [0.12, 0.36, 0.12]);
      break;
    }
    case 'golems': {
      const rock = lambert(0x8a7f72);
      part(body, G.dodeca(), rock, [0, 0.75, 0], [0.75, 0.75, 0.65]);
      part(body, G.dodeca(), lambert(0x6d645a), [0, 1.55, 0.05], 0.36);
      part(body, G.dodeca(), rock, [-0.75, 0.9, 0], 0.34);
      part(body, G.dodeca(), rock, [0.75, 0.9, 0], 0.34);
      part(body, G.sphere(), lambert(0xffb84a, 0xff9a1a, 1), [0, 1.58, 0.36], 0.08);
      break;
    }
    case 'spirit': {
      const g = lambert(0x7af0c9, 0x2fd6a0, 0.6);
      part(body, G.sphere(), g, [0, 1.1, 0], [0.7, 0.8, 0.9]);
      part(body, G.sphere(), g, [0, 1.75, 0.6], 0.36);
      part(body, G.cone4(), lambert(0xf6f2d0), [-0.22, 2.35, 0.55], [0.06, 0.8, 0.06], [0, 0, 0.4]);
      part(body, G.cone4(), lambert(0xf6f2d0), [0.22, 2.35, 0.55], [0.06, 0.8, 0.06], [0, 0, -0.4]);
      for (const [x, z] of [[-0.3, 0.4], [0.3, 0.4], [-0.3, -0.4], [0.3, -0.4]]) part(body, G.cyl(), g, [x, 0.3, z], [0.08, 0.6, 0.08]);
      break;
    }
    case 'moon_dragon': {
      const scale = lambert(0x6a4fc4);
      const glow = lambert(0xe9dcff, 0xb89cff, 1);
      part(body, G.sphere(), scale, [0, 1.6, 0], [1.3, 1.2, 2.0]);
      part(body, G.sphere(), scale, [0, 2.7, 1.9], [0.7, 0.65, 0.95]);
      part(body, G.cone(), scale, [0, 1.3, -2.4], [0.5, 2.4, 0.5], [-1.4, 0, 0]);
      part(body, G.cone4(), glow, [-0.4, 3.5, 1.7], [0.12, 1.0, 0.12], [-0.4, 0, 0.3]);
      part(body, G.cone4(), glow, [0.4, 3.5, 1.7], [0.12, 1.0, 0.12], [-0.4, 0, -0.3]);
      part(body, G.cone4(), lambert(0x4a3594), [-1.9, 2.6, 0], [1.6, 0.12, 1.1], [0, 0, 0.5]);
      part(body, G.cone4(), lambert(0x4a3594), [1.9, 2.6, 0], [1.6, 0.12, 1.1], [0, 0, -0.5]);
      part(body, G.sphere(), glow, [-0.3, 2.9, 2.7], 0.1);
      part(body, G.sphere(), glow, [0.3, 2.9, 2.7], 0.1);
      break;
    }
    default: {
      // star_tortoise
      const shell = lambert(0x2f8f86);
      const glow = lambert(0xfff3a8, 0xffe066, 1);
      part(body, G.sphere(), shell, [0, 1.2, 0], [2.0, 1.4, 2.2]);
      part(body, G.sphere(), lambert(0x6fbf8a), [0, 1.0, 2.2], [0.6, 0.55, 0.8]);
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        part(body, G.cone4(), glow, [Math.cos(a) * 1.1, 2.4, Math.sin(a) * 1.2], [0.16, 0.7, 0.16]);
      }
      part(body, G.cone4(), glow, [0, 2.9, 0], [0.22, 0.9, 0.22]);
      for (const [x, z] of [[-1.5, 1.3], [1.5, 1.3], [-1.5, -1.3], [1.5, -1.3]]) part(body, G.cyl(), lambert(0x6fbf8a), [x, 0.35, z], [0.38, 0.7, 0.38]);
      break;
    }
  }
  root.userData.body = body;
  return root;
}
