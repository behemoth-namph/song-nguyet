// Tối ưu các model gốc (characters/, animals/, weapons/, naturals/, và generated/ do Tripo tạo) rồi ghi vào public/models/ để game dùng:
//  - giảm số tam giác (file gốc 5k–1,1 triệu tam giác)
//  - thu nhỏ texture 8K/4K xuống 2K hoặc 1K, đổi sang WebP
//  - bỏ các phần mở rộng vật liệu không cần (KHR_materials_volume…)
//  - xoay model về hướng mặt +Z nếu file gốc quay hướng khác (`rotY`)
//  - vũ khí: bỏ bộ xương thừa, dựng thẳng theo trục dài (+Y hướng về mũi), gốc toạ độ đặt tại chỗ cầm, dài đúng 1 đơn vị
//  - cảnh vật: bỏ bộ xương, chỉ giữ texture màu, đặt đáy tại y = 0 và tâm tại gốc toạ độ, cạnh dài nhất = 1
//    (mỗi model được dựng hàng trăm bản nên phải thật nhẹ)
//  - hoạt ảnh: ghép các clip trong animations/<id>/ (clip chỉ có xương, do Tripo ghép động tác lên đúng bộ xương của model)
//    vào file model, cắt lấy đoạn cần dùng và đặt tên idle / run / attack / cast / death
// File gốc không bị sửa.
// Chạy: npm run models                (tất cả)
//       node tools/optimize-models.mjs hoa_ly war_hammer   (chỉ vài mục, theo id)
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { weld, simplify, prune, dedup, textureCompress, compactPrimitive } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';
import { statSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public', 'models');

/**
 * id → file gốc. `tris`: số tam giác mong muốn; `tex`: cạnh texture màu (px), các texture khác bằng một nửa;
 * `rotY`: xoay quanh trục đứng (độ) để mặt quay về +Z.
 * `force`: cho phép giảm tam giác mạnh tay khi cách thường bị kẹt trên mức `tris`. Hình sẽ thô và texture có thể lem,
 * chỉ nên bật cho model nhỏ trên màn hình (lính); model nhiều chi tiết mảnh (bộ xương, súng) sẽ hỏng.
 * Vũ khí: `grip` = vị trí tay cầm dọc theo chiều dài (0 = chuôi, 1 = mũi); `flip` = file gốc để chuôi ở phía trên;
 * `gripSide` = dịch chỗ cầm sang ngang (theo chiều dài vũ khí), dùng cho súng / nỏ có báng lệch khỏi trục.
 * `anims`: { trạng thái: { clip, from?, to?, speed?, loop?, inPlace? } } — lấy clip animations/<id>/<clip>.glb, cắt đoạn [from, to] (giây),
 * `speed` = tua nhanh, `loop` = nối mượt cuối clip về đầu, `inPlace` = bỏ di chuyển ngang của hông (chạy tại chỗ).
 * `wield`: { hand: 'Right' | 'Left', kind: 'staff' | 'bow' } — tay cầm vũ khí dài; chỉ dùng cùng `animsFrom`: bàn tay được xoay để
 *   vũ khí dựng đứng khi đứng, chĩa tới khi ra đòn (phải khớp với tay và kiểu cầm khai trong manifest.json).
 * `clipDir`: thư mục con của animations/ chứa clip của model này (mặc định trùng id).
 * `animsFrom`: id của tướng khác — lấy clip trong animations/<id đó>/ rồi chuyển sang bộ xương của model này
 *   (dùng khi Tripo không ghép được động tác cho model; hai model phải cùng kiểu xương người Mixamo / Unreal).
 * Cảnh vật: `paint` = tự tô màu theo đỉnh cho model không có texture màu ('banyan': thân nâu, tán xanh);
 * `cutBelow` = bỏ phần lưới nằm dưới độ cao này (0..1 theo chiều cao) để bỏ đế đất; `round` = chỉ giữ phần trong bán kính này
 * (theo cạnh ngang) cho mảng cỏ vuông thành tròn; `floor` = độ cao sẽ nằm ngang mặt đất (phần thấp hơn chìm xuống đất).
 */
// Các đoạn động tác dùng chung (clip do Tripo ghép từ bộ động tác có sẵn; mốc thời gian giống nhau với mọi model).
const IDLE = { clip: 'idle', from: 0, to: 4.6, loop: true };
const RUN = { clip: 'run', inPlace: true };
const SLASH = { clip: 'slash', from: 1.2, to: 2.7 }; // giơ vũ khí qua đầu rồi bổ xuống
const PUNCH = { clip: 'box_01', from: 0.15, to: 1.2 };
const CAST = { clip: 'cast', from: 0.6, to: 2.7 };
const THROW = { clip: 'throw', from: 0.9, to: 2.3 }; // ném về phía trước: đòn đánh xa
const FALL = { clip: 'fall' };
const MELEE = { idle: IDLE, run: RUN, attack: SLASH, cast: CAST, death: FALL };
const BOXER = { ...MELEE, attack: PUNCH };
const CASTER = { ...MELEE, attack: THROW };
const ARCHER = { idle: IDLE, run: RUN, cast: CAST, death: FALL }; // đòn bắn cung do game tự dựng (kéo dây, thả tên)

export const PICKS = {
  // ---- tướng → public/models/<id>.glb
  ban_son: { src: 'characters/fantasy orc 3d model.glb', tris: 14500, anims: MELEE },
  hoa_ly: { src: 'characters/anime fox girl 3d model.glb', tris: 26000, anims: CASTER, animsFrom: 'xich_vu', wield: { hand: 'Right', kind: 'staff' } },
  vo_anh: { src: 'characters/dark elf warrior 3d model.glb', tris: 26000, anims: BOXER, animsFrom: 'xich_vu' },
  phong_linh: { src: 'characters/fairy butterfly wings 3d model.glb', tris: 26000, anims: ARCHER, animsFrom: 'xich_vu', wield: { hand: 'Left', kind: 'bow' } },
  nguyet_tam: { src: 'characters/angelic winged warrior 3d model.glb', tris: 28000, anims: CASTER, animsFrom: 'xich_vu', wield: { hand: 'Right', kind: 'staff' } },
  loi_chan: { src: 'characters/anime fighter 3d model.glb', tris: 24000, anims: BOXER },
  tuyet_co: { src: 'characters/gothic girl 3d model.glb', tris: 24000, anims: CASTER, animsFrom: 'xich_vu' },
  co_giap: { src: 'characters/futuristic robot 3d model_Clone1.glb', tris: 40000, anims: MELEE },
  moc_linh: { src: 'characters/fantasy deer warrior 3d model.glb', tris: 26000, anims: CASTER, animsFrom: 'xich_vu', wield: { hand: 'Right', kind: 'staff' } },
  xich_vu: {
    src: 'characters/fantasy knight 3d model.glb', tris: 26000,
    anims: MELEE,
  },

  // ---- lính, quái rừng, rồng → public/models/units/<id>.glb
  goblin_melee: { out: 'units', src: 'animals/fantasy goblin 3d model.glb', tris: 3600, tex: 1024, force: true },
  goblin_ranged: { out: 'units', src: 'animals/fantasy goblin 3d model (1).glb', tris: 3600, tex: 1024, force: true },
  spider: { out: 'units', src: 'animals/spider creature 3d model.glb', tris: 6000, tex: 1024, force: true },
  bone_hound: { out: 'units', src: 'animals/skeletal dog 3d model.glb', tris: 20000, tex: 1024, rotY: -90 },
  rock_beast: { out: 'units', src: 'animals/forest creature 3d model.glb', tris: 9000, tex: 1024 },
  moss_elk: { out: 'units', src: 'animals/fantasy deer 3d model.glb', tris: 10000, tex: 2048 },
  sky_beast: { out: 'units', src: 'animals/mythical dragon 3d model.glb', tris: 10000, tex: 2048 },
  moon_dragon: { out: 'units', src: 'animals/fantasy dragon 3d model.glb', tris: 22000, tex: 2048 },
  star_tortoise: { out: 'units', src: 'animals/rock turtle 3d model.glb', tris: 14000, tex: 2048 },

  // ---- vũ khí → public/models/weapons/<id>.glb
  war_hammer: { out: 'weapons', src: 'weapons/war hammer 3d model.glb', tris: 2500, tex: 1024, grip: 0.3 },
  fire_staff: { out: 'weapons', src: 'weapons/fiery hammer 3d model_Clone1.glb', tris: 3000, tex: 1024, grip: 0.42 },
  dark_blade: { out: 'weapons', src: 'weapons/dark fantasy sword 3d model_Clone1.glb', tris: 7000, tex: 1024, grip: 0.1, flip: true, force: true },
  wind_bow: { out: 'weapons', src: 'weapons/fantasy curved bow 3d model.glb', tris: 3000, tex: 1024, grip: 0.5 },
  moon_scythe: { out: 'weapons', src: 'weapons/fantasy scythe 3d model_Clone1_Clone1.glb', tris: 3500, tex: 1024, grip: 0.4 },
  ice_sword: { out: 'weapons', src: 'weapons/ice sword 3d model_Clone1.glb', tris: 3000, tex: 1024, grip: 0.1, flip: true },
  battle_axe: { out: 'weapons', src: 'weapons/battle axe 3d model.glb', tris: 2500, tex: 1024, grip: 0.28 },
  scifi_gun: { out: 'weapons', src: 'weapons/sci-fi gun 3d model.glb', tris: 3000, tex: 1024, grip: 0.25 },
  spear: { out: 'weapons', src: 'weapons/Spartan Spear_Clone1.glb', tris: 2000, tex: 1024, grip: 0.42 },
  knight_sword: { out: 'weapons', src: 'weapons/fantasy sword 3d model.glb', tris: 3000, tex: 1024, grip: 0.1, flip: true },
  goblin_axe: { out: 'weapons', src: 'weapons/viking axe 3d model_Clone1.glb', tris: 700, tex: 512, grip: 0.25, force: true },
  goblin_crossbow: { out: 'weapons', src: 'generated/weapons/crossbow.glb', tris: 900, tex: 512, grip: 0.3 },
  gauntlet: { out: 'weapons', src: 'generated/weapons/gauntlet.glb', tris: 1800, tex: 1024, grip: 0.2 },
  dagger: { out: 'weapons', src: 'generated/weapons/dagger.glb', tris: 1200, tex: 512, grip: 0.15 },
  mage_staff: { out: 'weapons', src: 'generated/weapons/mage_staff.glb', tris: 2500, tex: 1024, grip: 0.42 },

  // ---- vật thể chiêu thức → public/models/fx/<id>.glb (dựng thẳng theo trục dài, dài 1 đơn vị; `grip` = điểm đặt gốc toạ độ:
  //      0.5 = tâm vật bay, 0 = chân gai mọc từ đất). Game đọc ở src/render/fxmodels.ts.
  fireball: { out: 'fx', src: 'generated/fx/fireball.glb', tris: 1600, tex: 512, grip: 0.5 },
  ice_shard: { out: 'fx', src: 'generated/fx/ice_shard.glb', tris: 900, tex: 512, grip: 0.5 },
  shuriken: { out: 'fx', src: 'generated/fx/shuriken.glb', tris: 1000, tex: 512, grip: 0.5 },
  arrow: { out: 'fx', src: 'generated/fx/arrow.glb', tris: 2400, tex: 512, grip: 0.5, flip: true },
  rock_spike: { out: 'fx', src: 'generated/fx/rock_spike.glb', tris: 900, tex: 512, grip: 0 },
  thorn: { out: 'fx', src: 'generated/fx/thorn.glb', tris: 900, tex: 512, grip: 0 },
  hook: { out: 'fx', src: 'generated/fx/hook.glb', tris: 1400, tex: 512, grip: 0.5 },
  crescent: { out: 'fx', src: 'generated/fx/crescent.glb', tris: 900, tex: 512, grip: 0.5 },
  seed: { out: 'fx', src: 'generated/fx/seed.glb', tris: 1000, tex: 512, grip: 0.5 },

  // ---- công trình → public/models/units/<id>.glb
  // Trụ có trang trí (bản đầu, đơn giản hơn, vẫn còn ở generated/buildings/tower.glb)
  tower: { out: 'units', src: 'generated/buildings/tower_ornate.glb', tris: 11000, tex: 1024 },
  tower_ruin: { out: 'units', src: 'generated/buildings/tower_ruin.glb', tris: 5000, tex: 1024 },
  core: { out: 'units', src: 'generated/buildings/core.glb', tris: 12000, tex: 2048 },
  fountain: { out: 'units', src: 'generated/buildings/fountain.glb', tris: 7000, tex: 1024 },
  shop: { out: 'units', src: 'generated/buildings/shop.glb', tris: 8000, tex: 1024 },

  // ---- cảnh vật → public/models/scenery/<id>.glb
  banyan: { out: 'scenery', src: 'naturals/banyan tree 3d model.glb', tris: 1800, paint: 'banyan' },
  fern: { out: 'scenery', src: 'naturals/fibrous grass 3d model.glb', tris: 420, tex: 512, force: true },
  pine: { out: 'scenery', src: 'generated/scenery/tree_pine.glb', tris: 900, tex: 512, force: true },
  oak: { out: 'scenery', src: 'generated/scenery/tree_oak.glb', tris: 1800, tex: 512 },
  rock_boulders: { out: 'scenery', src: 'generated/scenery/rock_boulders.glb', tris: 1100, tex: 1024 },
  rock_spire: { out: 'scenery', src: 'generated/scenery/rock_spire.glb', tris: 1000, tex: 1024 },
  rock_slab: { out: 'scenery', src: 'generated/scenery/rock_slab.glb', tris: 1100, tex: 1024 },
  rock_crag_a: { out: 'scenery', src: 'generated/scenery/rock_crag_a.glb', tris: 2600, tex: 1024 },
  rock_crag_b: { out: 'scenery', src: 'generated/scenery/rock_crag_b.glb', tris: 2600, tex: 1024 },
  rock_crag_c: { out: 'scenery', src: 'generated/scenery/rock_crag_c.glb', tris: 2200, tex: 1024 },
  tree_round: { out: 'scenery', src: 'generated/scenery/tree_round.glb', tris: 5000, tex: 1024 },
  grass: { out: 'scenery', src: 'naturals/grass patch 3d model_Clone1.glb', tris: 1300, tex: 1024, cutBelow: 0.24, round: 0.48, floor: 0.34, force: true },
};

const DROP_EXT = ['KHR_materials_volume', 'KHR_materials_specular'];

// ------------------------------------------------------------ toán ma trận (mảng 16 số, theo cột)
const mul = (a, b) => {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
};

function countTris(doc) {
  let n = 0;
  for (const mesh of doc.getRoot().listMeshes())
    for (const p of mesh.listPrimitives()) n += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3;
  return Math.round(n);
}

/** Đặt mọi nút gốc của cảnh dưới một nút mới xoay quanh trục Y. Lưới có xương đi theo xương nên cũng xoay theo. */
function rotateScene(doc, deg) {
  const a = (deg * Math.PI) / 180;
  for (const scene of doc.getRoot().listScenes()) {
    const pivot = doc.createNode('facing').setRotation([0, Math.sin(a / 2), 0, Math.cos(a / 2)]);
    for (const child of scene.listChildren()) pivot.addChild(child);
    scene.addChild(pivot);
  }
}

/** Biến lưới có xương thành lưới tĩnh ở đúng tư thế gốc, đặt thẳng dưới cảnh; trả về mọi primitive đã xử lý. */
function bakeSkins(doc) {
  const prims = [];
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const skin = node.getSkin();
    let mats = null;
    const world = node.getWorldMatrix();
    if (skin) {
      const ibm = skin.getInverseBindMatrices();
      mats = skin.listJoints().map((j, i) => mul(j.getWorldMatrix(), ibm ? ibm.getElement(i, []) : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
    }
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      const nor = prim.getAttribute('NORMAL');
      const jn = prim.getAttribute('JOINTS_0');
      const wt = prim.getAttribute('WEIGHTS_0');
      const n = pos.getCount();
      const P = new Float32Array(n * 3);
      const N = nor ? new Float32Array(n * 3) : null;
      const p = [], q = [], j = [], w = [];
      for (let i = 0; i < n; i++) {
        let m = world;
        if (mats && jn && wt) {
          jn.getElement(i, j);
          wt.getElement(i, w);
          const sum = w[0] + w[1] + w[2] + w[3] || 1;
          m = new Array(16).fill(0);
          for (let k = 0; k < 4; k++) if (w[k] > 0) for (let e = 0; e < 16; e++) m[e] += (mats[j[k]][e] * w[k]) / sum;
        }
        pos.getElement(i, p);
        P[i * 3] = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12];
        P[i * 3 + 1] = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
        P[i * 3 + 2] = m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14];
        if (N) {
          nor.getElement(i, q);
          const x = m[0] * q[0] + m[4] * q[1] + m[8] * q[2], y = m[1] * q[0] + m[5] * q[1] + m[9] * q[2], z = m[2] * q[0] + m[6] * q[1] + m[10] * q[2];
          const l = Math.hypot(x, y, z) || 1;
          N[i * 3] = x / l; N[i * 3 + 1] = y / l; N[i * 3 + 2] = z / l;
        }
      }
      prim.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(P));
      if (N) prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(N));
      for (const name of ['JOINTS_0', 'WEIGHTS_0', 'JOINTS_1', 'WEIGHTS_1', 'TANGENT']) if (prim.getAttribute(name)) prim.setAttribute(name, null);
      prims.push(prim);
    }
    node.setSkin(null).setMatrix([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    scene.addChild(node);
  }
  for (const skin of doc.getRoot().listSkins()) skin.dispose();
  for (const node of doc.getRoot().listNodes()) if (!node.getMesh() && !node.isDisposed()) node.dispose();
  return prims;
}

/** Vectơ riêng của ma trận đối xứng 3×3 (phép quay Jacobi), xếp theo trị riêng giảm dần. */
function eigenAxes(c) {
  const a = [c.slice(0, 3), c.slice(3, 6), c.slice(6, 9)];
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 40; sweep++) {
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(a[p][q]) < 1e-14) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const cs = 1 / Math.sqrt(t * t + 1), sn = t * cs;
      for (let k = 0; k < 3; k++) {
        const akp = a[k][p], akq = a[k][q];
        a[k][p] = cs * akp - sn * akq; a[k][q] = sn * akp + cs * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p][k], aqk = a[q][k];
        a[p][k] = cs * apk - sn * aqk; a[q][k] = sn * apk + cs * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k][p], vkq = v[k][q];
        v[k][p] = cs * vkp - sn * vkq; v[k][q] = sn * vkp + cs * vkq;
      }
    }
  }
  return [0, 1, 2].sort((i, j) => a[j][j] - a[i][i]).map((i) => [v[0][i], v[1][i], v[2][i]]);
}

/** Dựng vũ khí thẳng đứng theo trục dài nhất, gốc toạ độ tại chỗ cầm, chiều dài = 1. */
function normalizeWeapon(prims, pick) {
  const pts = [];
  for (const prim of prims) {
    const arr = prim.getAttribute('POSITION').getArray();
    for (let i = 0; i < arr.length; i += 3) pts.push([arr[i], arr[i + 1], arr[i + 2]]);
  }
  const mean = [0, 1, 2].map((k) => pts.reduce((s, p) => s + p[k], 0) / pts.length);
  const cov = new Array(9).fill(0);
  for (const p of pts) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) cov[r * 3 + c] += (p[r] - mean[r]) * (p[c] - mean[c]);
  let [ey, ex] = eigenAxes(cov);
  // Chiều của trục dài: giữ giống file gốc (theo thành phần lớn nhất), rồi đảo nếu `flip`.
  const big = [0, 1, 2].sort((i, j) => Math.abs(ey[j]) - Math.abs(ey[i]))[0];
  if (ey[big] < 0) ey = ey.map((v) => -v);
  if (pick.flip) ey = ey.map((v) => -v);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // Trục ngang: phía có nhiều "khối" hơn (lưỡi rìu, cánh cung…) là +X.
  let skew = 0;
  for (const p of pts) skew += dot([p[0] - mean[0], p[1] - mean[1], p[2] - mean[2]], ex) ** 3;
  if (skew < 0) ex = ex.map((v) => -v);
  const ez = [ex[1] * ey[2] - ex[2] * ey[1], ex[2] * ey[0] - ex[0] * ey[2], ex[0] * ey[1] - ex[1] * ey[0]];
  const local = pts.map((p) => [dot(p, ex), dot(p, ey), dot(p, ez)]);
  const minY = Math.min(...local.map((p) => p[1])), maxY = Math.max(...local.map((p) => p[1]));
  const len = maxY - minY;
  const gripY = minY + len * (pick.grip ?? 0.2);
  // Tâm cán tại chỗ cầm = trung vị của các đỉnh quanh đó.
  const band = local.filter((p) => Math.abs(p[1] - gripY) < len * 0.06);
  const med = (k) => {
    const s = (band.length ? band : local).map((p) => p[k]).sort((a, b) => a - b);
    return s[s.length >> 1];
  };
  const cx = med(0) + (pick.gripSide ?? 0) * len, cz = med(2);
  let i = 0;
  for (const prim of prims) {
    const posAcc = prim.getAttribute('POSITION');
    const arr = posAcc.getArray();
    const norAcc = prim.getAttribute('NORMAL');
    const nor = norAcc?.getArray();
    for (let k = 0; k < arr.length; k += 3, i++) {
      const p = local[i];
      arr[k] = (p[0] - cx) / len; arr[k + 1] = (p[1] - gripY) / len; arr[k + 2] = (p[2] - cz) / len;
      if (nor) {
        const n = [nor[k], nor[k + 1], nor[k + 2]];
        nor[k] = dot(n, ex); nor[k + 1] = dot(n, ey); nor[k + 2] = dot(n, ez);
      }
    }
    posAcc.setArray(arr);
    norAcc?.setArray(nor);
  }
}

// ------------------------------------------------------------ hoạt ảnh

const qmul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const qinv = (q) => [-q[0], -q[1], -q[2], q[3]];
const qrot = (q, v) => {
  const r = qmul(qmul(q, [v[0], v[1], v[2], 0]), qinv(q));
  return [r[0], r[1], r[2]];
};
/** Phép quay (quaternion) của một ma trận 4×4 theo cột, bỏ qua tỉ lệ. */
function matRotation(m) {
  const col = (i) => {
    const v = [m[i * 4], m[i * 4 + 1], m[i * 4 + 2]];
    const l = Math.hypot(...v) || 1;
    return v.map((x) => x / l);
  };
  const [x, y, z] = [col(0), col(1), col(2)];
  const tr = x[0] + y[1] + z[2];
  let q;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = [(y[2] - z[1]) / s, (z[0] - x[2]) / s, (x[1] - y[0]) / s, s / 4];
  } else if (x[0] > y[1] && x[0] > z[2]) {
    const s = Math.sqrt(1 + x[0] - y[1] - z[2]) * 2;
    q = [s / 4, (y[0] + x[1]) / s, (z[0] + x[2]) / s, (y[2] - z[1]) / s];
  } else if (y[1] > z[2]) {
    const s = Math.sqrt(1 + y[1] - x[0] - z[2]) * 2;
    q = [(y[0] + x[1]) / s, s / 4, (z[1] + y[2]) / s, (z[0] - x[2]) / s];
  } else {
    const s = Math.sqrt(1 + z[2] - x[0] - y[1]) * 2;
    q = [(z[0] + x[2]) / s, (z[1] + y[2]) / s, s / 4, (x[1] - y[0]) / s];
  }
  return q;
}

const ANIM_FPS = 24;

/** Hàm lấy giá trị của một kênh hoạt ảnh tại thời điểm t (nội suy tuyến tính; quaternion được chuẩn hoá). */
function channelSampler(ch) {
  const size = ch.getTargetPath() === 'rotation' ? 4 : 3;
  const st = ch.getSampler().getInput().getArray();
  const sv = ch.getSampler().getOutput().getArray();
  return (t) => {
    let k = 0;
    while (k < st.length - 2 && st[k + 1] < t) k++;
    const a = st[k], b = st[k + 1] ?? a;
    const w = b > a ? Math.min(1, Math.max(0, (t - a) / (b - a))) : 0;
    const o = [];
    let dot = 0;
    if (size === 4) for (let e = 0; e < 4; e++) dot += sv[k * 4 + e] * sv[(k + 1) * 4 + e];
    for (let e = 0; e < size; e++) o.push(sv[k * size + e] * (1 - w) + (sv[(k + 1) * size + e] ?? sv[k * size + e]) * w * (dot < 0 ? -1 : 1));
    if (size === 4) {
      const l = Math.hypot(...o) || 1;
      for (let e = 0; e < 4; e++) o[e] /= l;
    }
    return o;
  };
}

/** Mốc thời gian của đoạn [from, to] trong clip, lấy mẫu ANIM_FPS khung/giây. */
function clipFrames(src, spec) {
  let end = 0;
  for (const ch of src.listChannels()) end = Math.max(end, ch.getSampler().getInput().getArray().at(-1));
  const from = spec.from ?? 0;
  const to = Math.min(spec.to ?? end, end);
  const count = Math.max(2, Math.round((to - from) * ANIM_FPS) + 1);
  const times = new Float32Array(count);
  for (let i = 0; i < count; i++) times[i] = ((to - from) * i) / (count - 1) / (spec.speed ?? 1);
  // Số khung cuối clip được kéo dần về khung đầu để vòng lặp không giật.
  const blend = spec.loop ? Math.min(count - 1, Math.round(0.35 * ANIM_FPS)) : 0;
  return { from, to, count, times, blend, at: (i) => from + ((to - from) * i) / (count - 1) };
}

/** Kéo dần `blend` khung cuối của dãy giá trị về khung đầu. `size` = 4 (quaternion) hoặc 3. */
function blendLoop(out, size, count, blend) {
  for (let i = count - blend; i < count; i++) {
    const w = (i - (count - 1 - blend)) / blend;
    let dot = 0;
    if (size === 4) for (let e = 0; e < 4; e++) dot += out[i * 4 + e] * out[e];
    let l = 0;
    for (let e = 0; e < size; e++) {
      out[i * size + e] = out[i * size + e] * (1 - w) + out[e] * w * (dot < 0 ? -1 : 1);
      l += out[i * size + e] ** 2;
    }
    if (size === 4) for (let e = 0; e < 4; e++) out[i * 4 + e] /= Math.sqrt(l) || 1;
  }
}

const worldRot = (node) => (node ? matRotation(node.getWorldMatrix()) : [0, 0, 0, 1]);
const worldScale = (node) => (node ? Math.hypot(...node.getWorldMatrix().slice(0, 3)) || 1 : 1);

/**
 * Độ dịch của hông theo thời gian, tính trong hệ thế giới: độ cao so với tư thế đứng, di chuyển ngang so với khung đầu
 * (bỏ hẳn nếu `inPlace`). Trả về hàm (i) → [x, y, z].
 */
function hipTravel(ch, frames, spec) {
  const node = ch.getTargetNode();
  const sample = channelSampler(ch);
  const rc = worldRot(node.getParentNode());
  const k = worldScale(node.getParentNode());
  const rest = node.getTranslation();
  const first = sample(frames.from);
  return (i) => {
    const v = sample(frames.at(i));
    const up = qrot(rc, [v[0] - rest[0], v[1] - rest[1], v[2] - rest[2]]);
    const flat = qrot(rc, [v[0] - first[0], v[1] - first[1], v[2] - first[2]]);
    return [spec.inPlace ? 0 : flat[0] * k, up[1] * k, spec.inPlace ? 0 : flat[2] * k];
  };
}

function addTrack(doc, anim, input, target, path, out) {
  const buffer = doc.getRoot().listBuffers()[0];
  const output = doc.createAccessor().setType(path === 'rotation' ? 'VEC4' : 'VEC3').setArray(out).setBuffer(buffer);
  const sampler = doc.createAnimationSampler().setInput(input).setOutput(output).setInterpolation('LINEAR');
  anim.addSampler(sampler).addChannel(doc.createAnimationChannel().setTargetNode(target).setTargetPath(path).setSampler(sampler));
}

/** Kênh dịch chuyển của hông trong model, từ độ dịch trong hệ thế giới (nhân `scale` khi hai bộ xương cao thấp khác nhau). */
function addHipTrack(doc, anim, input, target, travel, frames, scale = 1) {
  const inv = qinv(worldRot(target.getParentNode()));
  const k = scale / worldScale(target.getParentNode());
  const rest = target.getTranslation();
  const out = new Float32Array(frames.count * 3);
  for (let i = 0; i < frames.count; i++) {
    const l = qrot(inv, travel(i));
    out.set([rest[0] + l[0] * k, rest[1] + l[1] * k, rest[2] + l[2] * k], i * 3);
  }
  if (frames.blend) blendLoop(out, 3, frames.count, frames.blend);
  addTrack(doc, anim, input, target, 'translation', out);
}

/**
 * Ghép các clip chỉ-có-xương vào model. Xương được khớp theo tên. Xương gốc của clip nằm thẳng dưới cảnh,
 * còn trong model nó nằm dưới vài nút đã xoay, nên phép quay của xương gốc và độ dịch của hông được đổi sang hệ của nút cha trong model.
 */
async function mergeAnims(io, doc, id, anims, rotY = 0) {
  // Clip của Tripo quay cùng hướng với file model gốc: model bị xoay `rotY` thì hướng của clip cũng phải xoay theo.
  const ha = (rotY * Math.PI) / 360;
  const turn = [0, Math.sin(ha), 0, Math.cos(ha)];
  const nodes = new Map(doc.getRoot().listNodes().map((n) => [n.getName(), n]));
  const buffer = doc.getRoot().listBuffers()[0];
  for (const [state, spec] of Object.entries(anims)) {
    const clipDoc = await io.read(join(ROOT, 'animations', id, spec.clip + '.glb'));
    const src = clipDoc.getRoot().listAnimations()[0];
    const anim = doc.createAnimation(state);
    const frames = clipFrames(src, spec);
    const input = doc.createAccessor().setType('SCALAR').setArray(frames.times).setBuffer(buffer);
    for (const ch of src.listChannels()) {
      const srcNode = ch.getTargetNode();
      const target = nodes.get(srcNode.getName());
      const path = ch.getTargetPath();
      if (!target || path === 'scale') continue;
      if (path === 'translation') {
        const travel = hipTravel(ch, frames, spec);
        addHipTrack(doc, anim, input, target, (i) => qrot(turn, travel(i)), frames);
        continue;
      }
      const sample = channelSampler(ch);
      const fix = srcNode.getParentNode() ? null : qinv(worldRot(target.getParentNode()));
      const out = new Float32Array(frames.count * 4);
      for (let i = 0; i < frames.count; i++) {
        const v = sample(frames.at(i));
        out.set(fix ? qmul(fix, qmul(turn, v)) : v, i * 4);
      }
      if (frames.blend) blendLoop(out, 4, frames.count, frames.blend);
      addTrack(doc, anim, input, target, 'rotation', out);
    }
  }
}

// ---- chuyển động tác sang bộ xương khác

const UE_CORE = { pelvis: 'Hips', spine_01: 'Spine', spine_02: 'Spine1', spine_03: 'Spine2', neck_01: 'Neck', head: 'Head' };
const UE_LIMB = { clavicle: 'Shoulder', upperarm: 'Arm', lowerarm: 'ForeArm', hand: 'Hand', thigh: 'UpLeg', calf: 'Leg', foot: 'Foot', ball: 'ToeBase' };
const UE_FINGER = { thumb: 'Thumb', index: 'Index', middle: 'Middle', ring: 'Ring', pinky: 'Pinky' };

/** Vai trò của xương theo tên (kiểu Mixamo hoặc Unreal), quy về tên Mixamo không tiền tố: Hips, LeftArm, RightHandIndex1… */
function boneRole(name) {
  if (name.startsWith('mixamorig:')) return name.slice(10);
  const n = name.toLowerCase();
  if (UE_CORE[n]) return UE_CORE[n];
  let m = /^(clavicle|upperarm|lowerarm|hand|thigh|calf|foot|ball)_([lr])$/.exec(n);
  if (m) return (m[2] === 'l' ? 'Left' : 'Right') + UE_LIMB[m[1]];
  m = /^(thumb|index|middle|ring|pinky)_0([123])_([lr])$/.exec(n);
  if (m) return (m[3] === 'l' ? 'Left' : 'Right') + 'Hand' + UE_FINGER[m[1]] + m[2];
  return null;
}

/** Tư thế nghỉ của bộ xương: vai trò → { node, rot, pos } trong hệ thế giới. */
function restPose(doc) {
  const rest = new Map();
  for (const node of doc.getRoot().listNodes()) {
    const role = boneRole(node.getName());
    if (!role || rest.has(role)) continue;
    const m = node.getWorldMatrix();
    rest.set(role, { node, rot: matRotation(m), pos: [m[12], m[13], m[14]] });
  }
  return rest;
}

/** Phép quay ngắn nhất đưa hướng a về hướng b. */
function arc(a, b) {
  const n = (v) => {
    const l = Math.hypot(...v) || 1;
    return v.map((x) => x / l);
  };
  [a, b] = [n(a), n(b)];
  const q = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0], 1 + a[0] * b[0] + a[1] * b[1] + a[2] * b[2]];
  const l = Math.hypot(...q);
  return l < 1e-6 ? [0, 0, 0, 1] : q.map((x) => x / l);
}

// Xương có hướng được nắn cho trùng với bộ xương nguồn (hướng tới xương con), và xương ăn theo phép nắn của xương khác.
// Nhờ đó model đứng chữ A vẫn nhận đúng động tác của model nguồn đứng chữ T.
const ALIGN_TO = { Arm: 'ForeArm', ForeArm: 'Hand', Hand: 'HandMiddle1', UpLeg: 'Leg', Leg: 'Foot' };
const ALIGN_LIKE = { Hand: 'ForeArm', Foot: 'Leg', ToeBase: 'Leg' };

const rigCache = new Map();

// Hướng của vũ khí dài (trong hệ của model, mặt quay về +Z) theo từng trạng thái; đòn đánh đi qua 3 mốc: lấy đà, ra đòn, thu về.
// Cùng các hướng mà hoạt ảnh tự tạo trong game dùng (src/render/procanim.ts, bảng HOLD).
const WIELD = {
  staff: { idle: [0, 1, 0.08], run: [0, 0.93, 0.36], cast: [0, 1, 0], attack: [[0, 0.95, -0.3], [0, 0.5, 0.87], [0, 0.7, 0.71]] },
  bow: { idle: [0, 0.88, 0.47], run: [0, 0.8, 0.6], cast: [0, 1, 0.1], attack: [[0, 1, 0], [0, 1, 0], [0, 1, 0]] },
};
const unit = (v) => {
  const l = Math.hypot(...v) || 1;
  return v.map((x) => x / l);
};
const mix = (a, b, w) => a.map((x, e) => x * (1 - w) + b[e] * w);
const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/** Hướng vũ khí mong muốn tại pha u (0..1) của một trạng thái, kèm mức áp dụng (0 = để tay tự nhiên). */
function wieldAim(kind, state, u) {
  const k = WIELD[kind];
  if (state === 'death') return { dir: unit(k.idle), weight: 1 - smooth(u / 0.25) };
  if (state !== 'attack') return { dir: unit(k[state] ?? k.idle), weight: 1 };
  const [windup, strike, follow] = k.attack;
  const dir = u < 0.6 ? mix(windup, strike, smooth((u - 0.3) / 0.3)) : mix(strike, follow, smooth((u - 0.6) / 0.4));
  return { dir: unit(dir), weight: 1 };
}

/**
 * Chuyển clip của model `fromId` (bộ xương khác) sang model này: mỗi xương nhận đúng phép quay trong hệ thế giới
 * mà xương cùng vai trò của model nguồn đã quay so với tư thế nghỉ. Xương không có vai trò (cánh, tóc, xương xoắn) giữ nguyên.
 */
async function retargetAnims(io, doc, id, pick) {
  const { anims, animsFrom: fromId } = pick;
  // Model nguồn bị xoay `rotY` thì tư thế nghỉ và clip của nó cũng phải xoay theo, để hai bộ xương cùng nhìn về +Z.
  const fromRotY = PICKS[fromId].rotY ?? 0;
  if (!rigCache.has(fromId)) {
    const fromDoc = await readLenient(io, join(ROOT, PICKS[fromId].src));
    if (fromRotY) rotateScene(fromDoc, fromRotY);
    rigCache.set(fromId, restPose(fromDoc));
  }
  const fromTurn = [0, Math.sin((fromRotY * Math.PI) / 360), 0, Math.cos((fromRotY * Math.PI) / 360)];
  const srcRest = rigCache.get(fromId);
  const rest = restPose(doc);
  const buffer = doc.getRoot().listBuffers()[0];

  // Hằng số của từng xương: Wđích(t) = Wnguồn(t) · fix
  const align = new Map();
  const sideRole = (role) => /^(Left|Right)(.+)$/.exec(role);
  const alignOf = (role) => {
    if (align.has(role)) return align.get(role);
    const m = sideRole(role);
    let q = [0, 0, 0, 1];
    if (m) {
      const part = m[2].startsWith('Hand') && m[2] !== 'Hand' ? 'Finger' : m[2];
      const child = ALIGN_TO[part] && m[1] + ALIGN_TO[part];
      if (child && rest.has(child) && srcRest.has(child) && srcRest.has(role)) {
        const dir = (r) => r.get(child).pos.map((x, e) => x - r.get(role).pos[e]);
        q = arc(dir(rest), dir(srcRest));
      } else if (part === 'Finger') q = alignOf(m[1] + 'Hand');
      else if (ALIGN_LIKE[part]) q = alignOf(m[1] + ALIGN_LIKE[part]);
    }
    align.set(role, q);
    return q;
  };
  const fix = new Map();
  for (const [role, r] of rest) if (srcRest.has(role)) fix.set(role, qmul(qinv(srcRest.get(role).rot), qmul(alignOf(role), r.rot)));
  const roleOf = new Map([...rest].map(([role, r]) => [r.node, role]));

  // Tay cầm vũ khí dài: bàn tay được xoay thêm để vũ khí luôn chỉ đúng hướng (dựng đứng khi đứng yên, chĩa tới khi ra đòn),
  // vì động tác gốc là của người tay không. Trục vũ khí trong hệ bàn tay tính như lúc game gắn vũ khí (vuông góc cẳng tay, hướng ra trước).
  let wield = null;
  if (pick.wield && rest.has(pick.wield.hand + 'Hand') && rest.has(pick.wield.hand + 'ForeArm')) {
    const hand = rest.get(pick.wield.hand + 'Hand');
    const f = unit(hand.pos.map((x, e) => x - rest.get(pick.wield.hand + 'ForeArm').pos[e]));
    let aim = [-f[0] * f[2], -f[1] * f[2], 1 - f[2] * f[2]];
    if (Math.hypot(...aim) < 0.2) aim = [-f[0] * f[1], 1 - f[1] * f[1], -f[2] * f[1]];
    wield = { role: pick.wield.hand + 'Hand', kind: pick.wield.kind, axis: qrot(qinv(hand.rot), unit(aim)) };
  }

  const legs = (r) => r.get('Hips').pos[1] - Math.min(r.get('LeftFoot').pos[1], r.get('RightFoot').pos[1]);
  const scale = legs(rest) / legs(srcRest);
  const roots = doc.getRoot().listScenes()[0].listChildren();

  for (const [state, spec] of Object.entries(anims)) {
    const clipDoc = await io.read(join(ROOT, 'animations', PICKS[fromId].clipDir ?? fromId, spec.clip + '.glb'));
    const src = clipDoc.getRoot().listAnimations()[0];
    const anim = doc.createAnimation(state);
    const frames = clipFrames(src, spec);
    const input = doc.createAccessor().setType('SCALAR').setArray(frames.times).setBuffer(buffer);
    const samplers = new Map();
    for (const ch of src.listChannels()) {
      if (ch.getTargetPath() === 'rotation') samplers.set(ch.getTargetNode(), channelSampler(ch));
      else if (ch.getTargetPath() === 'translation' && rest.has('Hips')) {
        const travel = hipTravel(ch, frames, spec);
        addHipTrack(doc, anim, input, rest.get('Hips').node, (i) => qrot(fromTurn, travel(i)), frames, scale);
      }
    }
    const clipRoots = clipDoc.getRoot().listNodes().filter((n) => !n.getParentNode());
    const tracks = new Map([...fix.keys()].map((role) => [role, new Float32Array(frames.count * 4)]));
    for (let i = 0; i < frames.count; i++) {
      const t = frames.at(i);
      // Phép quay thế giới của từng xương nguồn tại thời điểm t
      const srcWorld = new Map();
      const walkSrc = (node, parent) => {
        const w = qmul(parent, samplers.get(node)?.(t) ?? node.getRotation());
        const role = boneRole(node.getName());
        if (role) srcWorld.set(role, w);
        for (const c of node.listChildren()) walkSrc(c, w);
      };
      for (const n of clipRoots) walkSrc(n, fromTurn);
      const walk = (node, parent) => {
        const role = roleOf.get(node);
        let w;
        if (role && fix.has(role) && srcWorld.has(role)) {
          w = qmul(srcWorld.get(role), fix.get(role));
          if (wield && role === wield.role) {
            const want = wieldAim(wield.kind, state, i / (frames.count - 1));
            const turn = arc(qrot(w, wield.axis), want.dir);
            w = qmul(unit(mix([0, 0, 0, 1], turn, want.weight)), w);
          }
          tracks.get(role).set(qmul(qinv(parent), w), i * 4);
        } else w = qmul(parent, node.getRotation());
        for (const c of node.listChildren()) walk(c, w);
      };
      for (const n of roots) walk(n, [0, 0, 0, 1]);
    }
    for (const [role, out] of tracks) {
      if (out.every((x) => x === 0)) continue;
      // Giữ dấu quaternion liên tục giữa các khung để nội suy không quay vòng xa.
      for (let i = 1; i < frames.count; i++) {
        let dot = 0;
        for (let e = 0; e < 4; e++) dot += out[i * 4 + e] * out[(i - 1) * 4 + e];
        if (dot < 0) for (let e = 0; e < 4; e++) out[i * 4 + e] *= -1;
      }
      if (frames.blend) blendLoop(out, 4, frames.count, frames.blend);
      addTrack(doc, anim, input, rest.get(role).node, 'rotation', out);
    }
  }
}

// ------------------------------------------------------------ cảnh vật

/** Nhóm các tam giác thành từng mảnh liền nhau (đỉnh trùng vị trí coi là một). Trả về mã mảnh của từng đỉnh. */
function components(pos, idx) {
  const n = pos.length / 3;
  const seen = new Map();
  const par = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const k = `${Math.round(pos[i * 3] * 4000)},${Math.round(pos[i * 3 + 1] * 4000)},${Math.round(pos[i * 3 + 2] * 4000)}`;
    if (!seen.has(k)) seen.set(k, i);
    par[i] = seen.get(k);
  }
  const find = (a) => {
    while (par[a] !== a) a = par[a] = par[par[a]];
    return a;
  };
  for (let i = 0; i < idx.length; i += 3) {
    const a = find(idx[i]);
    par[find(idx[i + 1])] = a;
    par[find(idx[i + 2])] = a;
  }
  return Int32Array.from({ length: n }, (_, i) => find(i));
}

/** Tô màu theo đỉnh cho cây đa (file gốc không có texture màu): thân, cành, rễ phụ màu nâu; các cụm lá màu xanh. */
function paintBanyan(doc, prims) {
  for (const prim of prims) {
    const pos = prim.getAttribute('POSITION').getArray();
    const nor = prim.getAttribute('NORMAL')?.getArray();
    const idx = prim.getIndices().getArray();
    const n = pos.length / 3;
    const comp = components(pos, idx);
    const box = new Map();
    let minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      let b = box.get(comp[i]);
      if (!b) box.set(comp[i], (b = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], count: 0 }));
      b.count++;
      for (let k = 0; k < 3; k++) {
        b.min[k] = Math.min(b.min[k], pos[i * 3 + k]);
        b.max[k] = Math.max(b.max[k], pos[i * 3 + k]);
      }
      minY = Math.min(minY, pos[i * 3 + 1]);
      maxY = Math.max(maxY, pos[i * 3 + 1]);
    }
    const H = maxY - minY;
    const trunk = [...box.entries()].sort((a, b) => b[1].count - a[1].count)[0][0];
    const col = new Float32Array(n * 4);
    const grown = new Float32Array(pos);
    for (let i = 0; i < n; i++) {
      const b = box.get(comp[i]);
      const y = (pos[i * 3 + 1] - minY) / H;
      const r = Math.hypot(pos[i * 3], pos[i * 3 + 2]) / H;
      const wide = Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]);
      const tall = b.max[1] - b.min[1];
      let leaf;
      if (comp[i] === trunk) {
        // Mảnh lớn nhất gồm thân, cành và cả vài cụm lá dính liền: phần cao, xa trục và có mặt hướng lên là lá.
        const up = nor ? nor[i * 3 + 1] : 0;
        const a = Math.min(1, Math.max(0, (y - 0.5) / 0.14)) * Math.min(1, Math.max(0, (r - 0.1) / 0.1));
        leaf = a * Math.min(1, Math.max(0, (up + 0.15) / 0.5));
      } else {
        // Mảnh rời: cụm lá thì bè ngang, rễ phụ thì dài và mảnh.
        leaf = tall < wide * 1.2 && (b.min[1] - minY) / H > 0.22 ? 1 : 0;
      }
      const tone = 0.5 + 0.5 * Math.sin(comp[i] * 12.9898); // mỗi cụm lá một sắc hơi khác
      // Màu ở hệ tuyến tính (không phải sRGB).
      const bark = [0.1 + 0.05 * y, 0.06 + 0.03 * y, 0.032 + 0.015 * y];
      const green = [0.05 + 0.05 * tone + 0.05 * y, 0.19 + 0.1 * tone + 0.1 * y, 0.04 + 0.03 * tone];
      for (let k = 0; k < 3; k++) col[i * 4 + k] = bark[k] + (green[k] - bark[k]) * leaf;
      col[i * 4 + 3] = 1;
      if (leaf === 1 && comp[i] !== trunk) {
        // Phóng to từng cụm lá quanh tâm của nó để tán dày hơn (sau khi giảm tam giác các cụm lá bị teo lại).
        const c = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
        grown[i * 3] = c[0] + (pos[i * 3] - c[0]) * 1.75;
        grown[i * 3 + 1] = c[1] + (pos[i * 3 + 1] - c[1]) * 1.3;
        grown[i * 3 + 2] = c[2] + (pos[i * 3 + 2] - c[2]) * 1.75;
      }
    }
    prim.getAttribute('POSITION').setArray(grown);
    prim.setAttribute('COLOR_0', doc.createAccessor().setType('VEC4').setArray(col));
  }
}

/**
 * Bỏ các tam giác nằm hẳn dưới độ cao `frac` (0..1 theo chiều cao model) và, nếu có `round`, nằm ngoài bán kính đó
 * (tính theo cạnh ngang của model) — để một tấm vuông thành mảng tròn. Trả về độ cao ứng với `floorFrac`.
 */
function cutBelow(doc, prims, frac, round, floorFrac) {
  let minY = Infinity, maxY = -Infinity;
  for (const prim of prims) {
    const pos = prim.getAttribute('POSITION').getArray();
    for (let i = 1; i < pos.length; i += 3) {
      minY = Math.min(minY, pos[i]);
      maxY = Math.max(maxY, pos[i]);
    }
  }
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const prim of prims) {
    const pos = prim.getAttribute('POSITION').getArray();
    for (let i = 0; i < pos.length; i += 3) {
      minX = Math.min(minX, pos[i]);
      maxX = Math.max(maxX, pos[i]);
      minZ = Math.min(minZ, pos[i + 2]);
      maxZ = Math.max(maxZ, pos[i + 2]);
    }
  }
  const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
  const radius = round ? round * Math.max(maxX - minX, maxZ - minZ) : Infinity;
  const level = minY + (maxY - minY) * frac;
  for (const prim of prims) {
    const pos = prim.getAttribute('POSITION').getArray();
    const idx = prim.getIndices().getArray();
    const keep = [];
    for (let i = 0; i < idx.length; i += 3) {
      const [a, b, c] = [idx[i] * 3, idx[i + 1] * 3, idx[i + 2] * 3];
      if (Math.max(pos[a + 1], pos[b + 1], pos[c + 1]) <= level) continue;
      if (Math.hypot((pos[a] + pos[b] + pos[c]) / 3 - cx, (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3 - cz) > radius) continue;
      keep.push(idx[i], idx[i + 1], idx[i + 2]);
    }
    prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(keep)));
    compactPrimitive(prim);
  }
  return minY + (maxY - minY) * (floorFrac ?? frac);
}

/** Đặt đáy model tại y = `floor` (mặc định điểm thấp nhất), tâm tại gốc toạ độ, cạnh dài nhất = 1. */
function normalizeScenery(prims, floor) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const prim of prims) {
    const pos = prim.getAttribute('POSITION').getArray();
    for (let i = 0; i < pos.length; i++) {
      min[i % 3] = Math.min(min[i % 3], pos[i]);
      max[i % 3] = Math.max(max[i % 3], pos[i]);
    }
  }
  const base = floor ?? min[1];
  const size = Math.max(max[0] - min[0], max[1] - base, max[2] - min[2]);
  const off = [(min[0] + max[0]) / 2, base, (min[2] + max[2]) / 2];
  for (const prim of prims) {
    const acc = prim.getAttribute('POSITION');
    const pos = acc.getArray();
    for (let i = 0; i < pos.length; i++) pos[i] = (pos[i] - off[i % 3]) / size;
    acc.setArray(pos);
  }
}

/** Cảnh vật chỉ cần màu: bỏ normal map, ảnh nhám / kim loại để file nhẹ và vẽ nhanh. */
function flattenMaterials(doc, painted) {
  for (const mat of doc.getRoot().listMaterials()) {
    mat.setNormalTexture(null).setMetallicRoughnessTexture(null).setOcclusionTexture(null).setEmissiveTexture(null);
    mat.setMetallicFactor(0).setRoughnessFactor(0.9).setDoubleSided(true);
    if (painted) mat.setBaseColorTexture(null).setBaseColorFactor([1, 1, 1, 1]);
  }
}

/**
 * Giảm tam giác mạnh tay khi cách thường bị kẹt (lưới nhiều mảnh rời, nhiều đường nối UV):
 * cho phép gộp qua đường nối và bỏ các mảnh vụn. Chỉ dùng khi còn xa số tam giác mong muốn.
 */
function forceSimplify(doc, targetTris) {
  const total = countTris(doc);
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      if (!idx) continue;
      const indices = new Uint32Array(idx.getArray());
      const positions = new Float32Array(prim.getAttribute('POSITION').getArray());
      const target = Math.max(3, Math.floor((indices.length * targetTris) / total / 3) * 3);
      const [out] = MeshoptSimplifier.simplify(indices, positions, 3, target, 0.15, ['Permissive', 'Prune']);
      prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(out));
      compactPrimitive(prim);
    }
  }
}

/** Đọc .glb, bỏ qua các texture trỏ ra file ngoài không tồn tại (có file Tripo xuất thiếu ảnh nhám / normal). */
async function readLenient(io, src) {
  const buf = readFileSync(src);
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const missing = new Set();
  (json.images ?? []).forEach((im, i) => {
    if (im.uri && !im.uri.startsWith('data:') && !existsSync(join(dirname(src), decodeURIComponent(im.uri)))) missing.add(i);
  });
  if (missing.size === 0) return io.read(src);
  const badTex = new Set((json.textures ?? []).map((t, i) => (missing.has(t.source) ? i : -1)).filter((i) => i >= 0));
  for (const m of json.materials ?? []) {
    for (const holder of [m, m.pbrMetallicRoughness ?? {}])
      for (const key of Object.keys(holder)) if (/Texture$/.test(key) && badTex.has(holder[key].index)) delete holder[key];
  }
  // Ảnh 1×1 thay chỗ để chỉ số không lệch; prune() sẽ bỏ vì không còn vật liệu nào dùng.
  const dot = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  for (const i of missing) json.images[i] = { uri: dot };
  console.warn(`${src.split('/').pop()}: thiếu ${missing.size} file texture ngoài, bỏ qua các lớp đó.`);
  let text = JSON.stringify(json);
  while (Buffer.byteLength(text) % 4) text += ' ';
  const jsonBuf = Buffer.from(text);
  const rest = buf.subarray(20 + jsonLen);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + jsonBuf.length + rest.length, 8);
  head.writeUInt32LE(jsonBuf.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  return io.readBinary(new Uint8Array(Buffer.concat([head, jsonBuf, rest])));
}

async function optimize(id, pick) {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const src = join(ROOT, pick.src);
  const doc = await readLenient(io, src);
  // File Tripo xuất ra được nén meshopt; file ghi ra thì không nén để game đọc thẳng.
  for (const ext of doc.getRoot().listExtensionsUsed()) if (ext.extensionName === 'EXT_meshopt_compression') ext.dispose();
  doc.setLogger({ debug() {}, info() {}, warn() {}, error: console.error });

  for (const mat of doc.getRoot().listMaterials()) for (const name of DROP_EXT) mat.setExtension(name, null);
  for (const ext of doc.getRoot().listExtensionsUsed()) if (DROP_EXT.includes(ext.extensionName)) ext.dispose();

  const before = countTris(doc);
  await MeshoptSimplifier.ready;
  if (pick.rotY) rotateScene(doc, pick.rotY);
  if (pick.out === 'weapons' || pick.out === 'fx') normalizeWeapon(bakeSkins(doc), pick);
  if (pick.out === 'scenery') {
    const prims = bakeSkins(doc);
    if (pick.paint === 'banyan') paintBanyan(doc, prims);
    const floor = pick.cutBelow ? cutBelow(doc, prims, pick.cutBelow, pick.round, pick.floor) : undefined;
    normalizeScenery(prims, floor);
    flattenMaterials(doc, !!pick.paint);
  }
  await doc.transform(dedup(), weld());
  if (before > pick.tris * 1.05) {
    // Lỗi cho phép tăng dần tới khi đạt số tam giác mong muốn (lưới có nhiều đường nối UV nên khó giảm).
    for (const error of [0.002, 0.005, 0.01, 0.02, 0.04, 0.08]) {
      const ratio = pick.tris / countTris(doc);
      if (ratio > 0.92) break;
      await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio, error, lockBorder: false }));
    }
    if (pick.force && countTris(doc) > pick.tris * 1.25) forceSimplify(doc, pick.tris);
  }
  const tex = pick.tex ?? 2048;
  const half = Math.max(256, tex / 2);
  await doc.transform(
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [tex, tex], quality: 88, slots: /^baseColor/ }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [half, half], quality: 90, slots: /^(?!baseColor)/ }),
    prune(),
  );
  if (pick.anims && pick.animsFrom) await retargetAnims(io, doc, id, pick);
  else if (pick.anims) await mergeAnims(io, doc, pick.clipDir ?? id, pick.anims, pick.rotY ?? 0);
  const dir = pick.out ? join(OUT, pick.out) : OUT;
  mkdirSync(dir, { recursive: true });
  const file = join(dir, id + '.glb');
  await io.write(file, doc);
  const mb = (p) => (statSync(p).size / 1048576).toFixed(1) + ' MB';
  console.log(`${id.padEnd(15)} ${pick.src.padEnd(52)} ${String(before).padStart(8)} → ${String(countTris(doc)).padStart(6)} tam giác   ${mb(src).padStart(8)} → ${mb(file)}`);
}

const only = process.argv.slice(2);
for (const [id, pick] of Object.entries(PICKS)) {
  if (only.length && !only.includes(id)) continue;
  try {
    await optimize(id, pick);
  } catch (e) {
    console.error(`${id}: LỖI`, e);
    process.exitCode = 1;
  }
}
