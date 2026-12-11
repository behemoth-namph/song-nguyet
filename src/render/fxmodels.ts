/**
 * Model 3D của vật thể chiêu thức: cầu lửa / thiên thạch, mảnh băng, phi tiêu, mũi tên, gai đá, gai rừng, móc, trăng khuyết, hạt giống.
 *
 * File nằm ở public/models/fx/<tên>.glb, đã được tools/optimize-models.mjs dựng thẳng theo trục dài nhất (+Y) và co về dài 1 đơn vị
 * (gai mọc từ gốc toạ độ; các vật khác có tâm ở gốc toạ độ). Model được tải nền lúc mở trận; khi chưa tải xong hoặc thiếu file,
 * các hàm ở đây trả về null và nơi gọi vẽ hình khối đơn giản như trước.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export type FxName = 'fireball' | 'ice_shard' | 'shuriken' | 'arrow' | 'rock_spike' | 'thorn' | 'hook' | 'crescent' | 'seed';

const NAMES: FxName[] = ['fireball', 'ice_shard', 'shuriken', 'arrow', 'rock_spike', 'thorn', 'hook', 'crescent', 'seed'];

interface FxAsset {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
}

const assets = new Map<FxName, FxAsset>();
let started = false;

/** Bắt đầu tải các model (gọi nhiều lần cũng chỉ tải một lần). */
export function loadFxModels(): void {
  if (started) return;
  started = true;
  const loader = new GLTFLoader();
  for (const name of NAMES) {
    loader.load(
      `${import.meta.env.BASE_URL}models/fx/${name}.glb`,
      (gltf) => {
        gltf.scene.updateMatrixWorld(true);
        const parts: THREE.BufferGeometry[] = [];
        let material: THREE.MeshStandardMaterial | null = null;
        gltf.scene.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          const g = m.geometry.clone().applyMatrix4(m.matrixWorld);
          for (const key of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(key)) g.deleteAttribute(key);
          parts.push(g);
          material ??= (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
        });
        if (!parts.length || !material) return;
        const geometry = parts.length === 1 ? parts[0] : mergeGeometries(parts, false);
        if (!geometry) return;
        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();
        assets.set(name, { geometry, material });
      },
      undefined,
      () => {
        /* thiếu file: giữ hình khối đơn giản */
      },
    );
  }
}

/** Vật liệu riêng cho một lần dùng: giữ texture của model, tự phát sáng theo `glow` để nổi trong bóng tối và bắt hiệu ứng toả sáng. */
function litMaterial(a: FxAsset, glow: THREE.ColorRepresentation, intensity: number): THREE.MeshStandardMaterial {
  const m = a.material.clone();
  m.emissive = new THREE.Color(glow);
  m.emissiveMap = m.map;
  m.emissiveIntensity = intensity;
  m.envMapIntensity = 0.6;
  return m;
}

function mesh(name: FxName, glow: THREE.ColorRepresentation, intensity: number): THREE.Mesh | null {
  const a = assets.get(name);
  if (!a) return null;
  const m = new THREE.Mesh(a.geometry, litMaterial(a, glow, intensity));
  m.userData.shared = true; // lưới dùng chung: nơi huỷ vật thể không được giải phóng
  return m;
}

// Xoay model (trục dài +Y) về hướng bay +Z
const Y_TO_Z = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
// Trăng khuyết: hai mũi (trục Y của model) nằm ngang sang hai bên, phần lưng cong (phía -X của model) hướng về phía trước
const CRESCENT = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0)),
);

/** Tự xoay đều quanh một trục, không phụ thuộc số khung hình. */
function tumble(m: THREE.Object3D, axis: THREE.Vector3, speed: number) {
  let last = performance.now();
  m.onBeforeRender = () => {
    const now = performance.now();
    m.rotateOnAxis(axis, Math.min(0.1, (now - last) / 1000) * speed);
    last = now;
  };
}

const whiten = (color: number, k: number) => new THREE.Color(0xffffff).lerp(new THREE.Color(color), k);

/**
 * Model cho viên đạn / vật bay của chiêu thức, mặt trước hướng +Z. Trả về null nếu loại đạn này không có model
 * (hoặc model chưa tải xong). Vật trả về là một nhóm: xoay nhóm quanh trục Y để làm vật quay tròn trên mặt phẳng ngang.
 */
export function projectileModel(shape: string, el: string, color: number, size: number): THREE.Group | null {
  let m: THREE.Mesh | null = null;
  switch (shape) {
    case 'arrow':
      m = mesh('arrow', whiten(color, 0.45), 0.9);
      m?.quaternion.copy(Y_TO_Z);
      m?.scale.setScalar(size * 3.6);
      break;
    case 'blade':
      m = mesh('shuriken', whiten(color, 0.6), 1.1);
      m?.quaternion.copy(Y_TO_Z); // đĩa đang dựng đứng → nằm ngang
      m?.scale.setScalar(size * 3.2);
      break;
    case 'shard':
      if (el === 'moon') {
        m = mesh('crescent', whiten(color, 0.4), 1.5);
        m?.quaternion.copy(CRESCENT);
        m?.scale.setScalar(size * 3.2);
      } else {
        m = mesh('ice_shard', whiten(color, 0.5), 1.25);
        m?.quaternion.copy(Y_TO_Z);
        m?.scale.setScalar(size * 3.8);
      }
      break;
    case 'hook':
      m = mesh('hook', whiten(color, 0.5), 0.8);
      m?.quaternion.copy(Y_TO_Z);
      m?.scale.setScalar(size * 2.6);
      break;
    case 'orb':
      if (el === 'fire') {
        m = mesh('fireball', 0xffb070, 1.9);
        if (m) {
          m.scale.setScalar(size * 2.3);
          tumble(m, new THREE.Vector3(0.8, 0.3, 0.5).normalize(), 7);
        }
      } else if (el === 'moon') {
        m = mesh('crescent', whiten(color, 0.4), 1.5);
        m?.quaternion.copy(CRESCENT);
        m?.scale.setScalar(size * 3);
      } else if (el === 'nature') {
        m = mesh('seed', whiten(color, 0.5), 1.0);
        if (m) {
          m.quaternion.copy(Y_TO_Z);
          m.scale.setScalar(size * 2.6);
          tumble(m, new THREE.Vector3(0, 1, 0), 9);
        }
      }
      break;
  }
  if (!m) return null;
  m.castShadow = true;
  const g = new THREE.Group();
  g.add(m);
  return g;
}

/** Thiên thạch rơi (chiêu lửa có thời gian báo trước); đường kính 1 đơn vị trước khi co giãn. */
export function meteorModel(): THREE.Mesh | null {
  const m = mesh('fireball', 0xffa860, 2.1);
  if (m) tumble(m, new THREE.Vector3(0.6, 0.2, 0.75).normalize(), 5);
  return m;
}

const spikeGeo = new Map<string, THREE.BufferGeometry>();

/**
 * Gai trồi lên từ mặt đất: cao 1 đơn vị, gốc ở y = 0. Trả về lưới dùng chung và một vật liệu mới (nơi gọi tự huỷ vật liệu).
 * `aspect` = bề ngang của model so với chiều cao, để nơi gọi giữ đúng dáng khi co giãn.
 */
export function spikeModel(kind: 'rock' | 'ice' | 'thorn'): { geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial; aspect: number } | null {
  const name: FxName = kind === 'rock' ? 'rock_spike' : kind === 'thorn' ? 'thorn' : 'ice_shard';
  const a = assets.get(name);
  if (!a) return null;
  let geometry = spikeGeo.get(kind);
  if (!geometry) {
    geometry = a.geometry;
    if (kind === 'ice') {
      // Mảnh băng có tâm ở giữa: nâng lên để phần dưới cắm vào đất
      geometry = a.geometry.clone().translate(0, 0.36, 0);
      geometry.computeBoundingBox();
    }
    spikeGeo.set(kind, geometry);
  }
  const box = geometry.boundingBox!;
  const aspect = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / Math.max(1e-3, box.max.y);
  const material =
    kind === 'ice' ? litMaterial(a, 0x9fdcff, 1.2) : kind === 'thorn' ? litMaterial(a, 0x9fd070, 0.35) : litMaterial(a, 0xffffff, 0.12);
  return { geometry, material, aspect };
}
