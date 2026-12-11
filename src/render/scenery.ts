// Cảnh vật của rừng và vách đá: cây dựng bằng mã (flora.ts) thay cho cây khối nón; ba kiểu đá từ model .glb
// (public/models/scenery/) thay cho khối đá dựng sẵn; bụi lá ở bìa rừng, mảng cỏ trên nền rừng.
// Mọi thứ đặt theo cao độ của địa hình (environment.ts).
// Chỉ là hình ảnh, không ảnh hưởng tới mô phỏng: vị trí lấy từ lưới địa hình của trận nên máy nào cũng dựng giống nhau.
//
// Mỗi loại là một lưới duy nhất được dựng hàng trăm bản (InstancedMesh), chia theo từng ô vuông của bản đồ
// để những ô nằm ngoài khung nhìn không phải vẽ.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { NavGrid, CELL_TREE, CELL_ROCK } from '../sim/navgrid';
import { terrainHeight } from './environment';
import { Spot, treeKinds, buildTrees } from './flora';
import { MAP_W, MAP_H, CX, LANES, CORE_POS, SPAWN_POS, CAMP_SPOTS, FOUNTAIN_RADIUS, RIVER_HALF_WIDTH, laneDistance } from '../sim/map';

const hash = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

interface Asset {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  /** Kích thước lưới (cạnh dài nhất = 1, đáy tại y = 0). */
  size: THREE.Vector3;
}

export interface SceneryAssets {
  fern?: Asset;
  grass?: Asset;
  rockBoulders?: Asset;
  rockSpire?: Asset;
  rockSlab?: Asset;
  /** Cụm núi đá liền khối (Tripo tạo): khối bè, dải dài, khối cao. Đặt ở giữa các dải vách đá; đá nhỏ chỉ còn viền quanh. */
  rockCragA?: Asset;
  rockCragB?: Asset;
  rockCragC?: Asset;
  /** Cây tán tròn (Tripo tạo), mọc xen ở bìa rừng. */
  treeRound?: Asset;
}

const FILES: Record<keyof SceneryAssets, string> = {
  fern: 'fern.glb', grass: 'grass.glb',
  rockBoulders: 'rock_boulders.glb', rockSpire: 'rock_spire.glb', rockSlab: 'rock_slab.glb',
  rockCragA: 'rock_crag_a.glb', rockCragB: 'rock_crag_b.glb', rockCragC: 'rock_crag_c.glb',
  treeRound: 'tree_round.glb',
};

let cached: Promise<SceneryAssets> | null = null;

/** Tải các model cảnh vật (một lần cho cả phiên chơi). File nào thiếu thì bỏ qua: game giữ cảnh vật dựng sẵn bằng khối cơ bản. */
export function loadScenery(): Promise<SceneryAssets> {
  return (cached ??= fetchScenery('./models/scenery/'));
}

async function fetchScenery(base: string): Promise<SceneryAssets> {
  const loader = new GLTFLoader();
  const out: SceneryAssets = {};
  await Promise.all(
    (Object.keys(FILES) as (keyof SceneryAssets)[]).map(async (key) => {
      try {
        const gltf = await loader.loadAsync(base + FILES[key]);
        gltf.scene.updateMatrixWorld(true);
        let mesh: THREE.Mesh | null = null;
        gltf.scene.traverse((o) => {
          if (!mesh && (o as THREE.Mesh).isMesh) mesh = o as THREE.Mesh;
        });
        if (!mesh) return;
        const src = mesh as THREE.Mesh;
        const geometry = src.geometry.clone().applyMatrix4(src.matrixWorld);
        geometry.computeBoundingBox();
        const std = (Array.isArray(src.material) ? src.material[0] : src.material) as THREE.MeshStandardMaterial;
        // Vật liệu khuếch tán đơn giản: hợp với nền và cây đá dựng sẵn, và nhẹ khi vẽ hàng trăm bản.
        const material = new THREE.MeshLambertMaterial({
          map: std.map ?? null,
          vertexColors: !!geometry.getAttribute('color'),
          side: key.startsWith('rockCrag') || key === 'treeRound' ? THREE.FrontSide : THREE.DoubleSide,
        });
        // Cụm đá lớn đã có rêu vẽ sẵn trên texture: chỉ đổi tông rêu, gần như không phủ thêm để còn thấy mặt đá.
        if (key.startsWith('rock')) mossify(material, key.startsWith('rockCrag') ? 0.16 : 0.72);
        out[key] = { geometry, material, size: geometry.boundingBox!.getSize(new THREE.Vector3()) };
      } catch (e) {
        console.warn(`[scenery] ${FILES[key]}`, e);
      }
    }),
  );
  return out;
}

/**
 * Chỉnh màu đá cho hợp với địa hình:
 * - rêu trên texture gốc có màu vàng chanh rất chói, lấn át cả tướng lẫn hiệu ứng chiêu → đổi sang xanh rêu trầm;
 * - mặt đá hướng lên trời phủ thêm một lớp rêu cùng tông với thảm cỏ, để tảng đá trông như đã nằm đó từ lâu.
 */
function mossify(material: THREE.MeshLambertMaterial, topMoss: number) {
  material.customProgramCacheKey = () => `rock-moss-${topMoss}`;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRockN;')
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `#include <beginnormal_vertex>
        #ifdef USE_INSTANCING
          vRockN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
        #else
          vRockN = normalize(mat3(modelMatrix) * objectNormal);
        #endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRockN;')
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
      {
        vec3 c = diffuseColor.rgb;
        float mx = max(c.r, max(c.g, c.b));
        float mn = min(c.r, min(c.g, c.b));
        float sat = mx > 0.0 ? (mx - mn) / mx : 0.0;
        float lime = smoothstep(0.22, 0.55, sat) * step(c.b, c.g);
        float l = dot(c, vec3(0.3, 0.6, 0.1));
        vec3 moss = vec3(0.075, 0.17, 0.035) * (0.6 + l * 1.5);
        c = mix(c, moss, lime);
        float top = smoothstep(0.5, 0.86, normalize(vRockN).y + (l - 0.3) * 0.5) * (1.0 - lime);
        c = mix(c, vec3(0.07, 0.165, 0.03) * (0.7 + l * 1.4), top * ${topMoss.toFixed(2)});
        diffuseColor.rgb = c;
      }`,
      );
  };
}

interface Placement {
  x: number;
  z: number;
  /** Cao độ đặt gốc (mặc định 0). */
  y?: number;
  /** Tỉ lệ phóng theo chiều cao so với `s` (mặc định 1). */
  sy?: number;
  /** Tỉ lệ phóng (model có cạnh dài nhất = 1). */
  s: number;
  rot: number;
  /** Độ sáng riêng của từng bản, quanh 1. */
  tone: number;
}

const CHUNK = 28;

/** Dựng các bản của một model, gom theo ô vuông CHUNK×CHUNK để loại được phần ngoài khung nhìn. */
function instances(asset: Asset, list: Placement[], castShadow: boolean, tint: THREE.Color): THREE.Group {
  const group = new THREE.Group();
  const chunks = new Map<number, Placement[]>();
  for (const p of list) {
    const k = Math.floor((p.x + 8) / CHUNK) * 64 + Math.floor((p.z + 8) / CHUNK);
    const arr = chunks.get(k);
    if (arr) arr.push(p);
    else chunks.set(k, [p]);
  }
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const col = new THREE.Color();
  for (const arr of chunks.values()) {
    const im = new THREE.InstancedMesh(asset.geometry, asset.material, arr.length);
    arr.forEach((p, i) => {
      q.setFromAxisAngle(up, p.rot);
      m.compose(new THREE.Vector3(p.x, p.y ?? 0, p.z), q, new THREE.Vector3(p.s, p.s * (p.sy ?? 1), p.s));
      im.setMatrixAt(i, m);
      im.setColorAt(i, col.copy(tint).multiplyScalar(p.tone));
    });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.castShadow = castShadow;
    im.receiveShadow = true;
    im.computeBoundingSphere();
    im.computeBoundingBox();
    group.add(im);
  }
  return group;
}

export interface SceneryResult {
  /** Cây; có thì cây khối nón dựng sẵn nên được gỡ đi. */
  trees: THREE.Group | null;
  /** Đá; có thì khối đá dựng sẵn nên được gỡ đi. */
  rocks: THREE.Group | null;
  /** Bụi lá và mảng cỏ, thêm vào bên cạnh cảnh vật sẵn có. */
  extras: THREE.Group;
  counts: { trees: number; ferns: number; grass: number; rocks: number };
}

export function buildScenery(nav: NavGrid, assets: SceneryAssets): SceneryResult {
  // Lưới mở rộng ra ngoài mép bản đồ (ngoài bản đồ coi như rừng), giống cách dựng cây khối nón.
  const PAD = 4;
  const W = nav.w + PAD * 2;
  const H = nav.h + PAD * 2;
  const isTree = (gx: number, gy: number) => {
    const x = gx - PAD;
    const y = gy - PAD;
    if (x < 0 || y < 0 || x >= nav.w || y >= nav.h) return true;
    return nav.terrain[y * nav.w + x] === CELL_TREE;
  };
  // Khoảng cách (số ô) từ mỗi ô rừng tới ô không phải rừng gần nhất: cây ở bìa rừng phải nhỏ để tán không che lối đi.
  const MAX_DEPTH = 5;
  const depthMap = (inside: (gx: number, gy: number) => boolean) => {
    const depth = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) depth[y * W + x] = inside(x, y) ? MAX_DEPTH : 0;
    for (let pass = 0; pass < MAX_DEPTH; pass++) {
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const i = y * W + x;
          if (depth[i] === 0) continue;
          let near = MAX_DEPTH;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const nx = x + dx;
              const ny = y + dy;
              if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
              near = Math.min(near, depth[ny * W + nx]);
            }
          }
          depth[i] = Math.min(depth[i], near + 1);
        }
      }
    }
    return depth;
  };
  const depth = depthMap(isTree);

  /**
   * Rải vật thể lên các ô có độ sâu > 0: ô sâu đặt trước (vật lớn), rồi nhỏ dần ra mép; vật sau không được đứng quá sát vật trước.
   * `radius(d, h)`: bán kính theo độ sâu và số ngẫu nhiên của ô; `gap`: hệ số khoảng cách tối thiểu so với tổng hai bán kính.
   */
  const scatter = (map: Uint8Array, radius: (d: number, h: number) => number, gap: number) => {
    const cells: { x: number; y: number; d: number; h: number }[] = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (map[y * W + x] > 0) cells.push({ x, y, d: map[y * W + x], h: hash(x - PAD, y - PAD) });
    cells.sort((p, q) => q.d - p.d || p.h - q.h);
    const placed: { x: number; z: number; r: number; h: number; gx: number; gy: number }[] = [];
    const bucket = new Map<number, number[]>();
    const B = 4;
    for (const c of cells) {
      const x = c.x - PAD + 0.5 + (hash(c.y + 31, c.x + 17) - 0.5) * 0.7;
      const z = c.y - PAD + 0.5 + (hash(c.x + 5, c.y + 9) - 0.5) * 0.7;
      const r = radius(c.d, c.h);
      const bx = Math.floor(x / B);
      const bz = Math.floor(z / B);
      let ok = true;
      for (let dz = -2; dz <= 2 && ok; dz++) {
        for (let dx = -2; dx <= 2 && ok; dx++) {
          for (const i of bucket.get((bx + dx) * 1024 + (bz + dz)) ?? []) {
            const o = placed[i];
            if (Math.hypot(o.x - x, o.z - z) < (o.r + r) * gap) {
              ok = false;
              break;
            }
          }
        }
      }
      if (!ok) continue;
      const k = bx * 1024 + bz;
      const arr = bucket.get(k);
      if (arr) arr.push(placed.length);
      else bucket.set(k, [placed.length]);
      placed.push({ x, z, r, h: c.h, gx: c.x, gy: c.y });
    }
    return placed;
  };

  const result: SceneryResult = { trees: null, extras: new THREE.Group(), rocks: null, counts: { trees: 0, ferns: 0, grass: 0, rocks: 0 } };

  // ---- cây: rải đều trong rừng. Cây dựng bằng mã (flora.ts): tán rậm nhiều lớp lá, đung đưa theo gió, ba dáng với ba sắc xanh.
  {
    const kinds = treeKinds();
    const lists: Spot[][] = kinds.map(() => []);
    const modelTrees: Placement[] = [];
    for (const p of scatter(depth, (d, h) => Math.min(2.7, 0.8 + 0.6 * d) * (0.88 + 0.24 * h), 0.7)) {
      const k = Math.floor(hash(p.gx + 101, p.gy + 57) * kinds.length) % kinds.length;
      const tone = 0.86 + 0.26 * hash(p.gx + 3, p.gy + 7);
      const warm = hash(p.gx + 61, p.gy + 19);
      // Một phần cây cỡ vừa và lớn dùng model cây tán tròn, xen giữa cây dựng bằng mã cho rừng đỡ đều.
      if (assets.treeRound && p.r > 1.9 && hash(p.gx + 211, p.gy + 131) < 0.14) {
        const a = assets.treeRound;
        modelTrees.push({
          x: p.x, y: terrainHeight(p.x, p.z) - 0.08, z: p.z, s: (p.r * 2.25) / Math.max(a.size.x, a.size.z),
          rot: p.h * Math.PI * 2, tone: 0.84 + 0.26 * hash(p.gx + 3, p.gy + 7),
        });
        continue;
      }
      lists[k].push({
        x: p.x, y: terrainHeight(p.x, p.z) - 0.05, z: p.z, s: p.r * 1.08, sy: 0.9 + 0.25 * hash(p.gx + 9, p.gy + 77),
        rot: p.h * Math.PI * 2, tint: new THREE.Color(tone * (0.94 + 0.14 * warm), tone, tone * (1.02 - 0.2 * warm)),
      });
    }
    result.trees = buildTrees(kinds, lists);
    result.counts.trees = lists.reduce((n, l) => n + l.length, 0) + modelTrees.length;
    if (assets.treeRound && modelTrees.length > 0) result.trees.add(instances(assets.treeRound, modelTrees, true, new THREE.Color(0.24, 0.38, 0.25)));
  }

  // ---- đá: phủ kín các dải vách đá; khối lớn ở giữa dải, nhỏ dần ra mép để không lấn lối đi
  const rockKinds = [
    { asset: assets.rockBoulders, upTo: 0.56, spread: 1 },
    { asset: assets.rockSlab, upTo: 0.78, spread: 1.05 },
    { asset: assets.rockSpire, upTo: 1, spread: 0.8 },
  ].filter((k) => k.asset);
  if (rockKinds.length > 0) {
    const isRock = (gx: number, gy: number) => {
      const x = gx - PAD;
      const y = gy - PAD;
      return x >= 0 && y >= 0 && x < nav.w && y < nav.h && nav.terrain[y * nav.w + x] === CELL_ROCK;
    };
    const rockDepth = depthMap(isRock);
    const lists = rockKinds.map(() => [] as Placement[]);

    // Cụm núi đá liền khối ở phần dày của mỗi dải; đá nhỏ phía dưới chỉ lấp phần còn lại và viền quanh chân.
    const cragKinds = [
      { asset: assets.rockCragA, upTo: 0.45, long: false },
      { asset: assets.rockCragB, upTo: 0.8, long: true },
      { asset: assets.rockCragC, upTo: 1, long: false },
    ].filter((k) => k.asset);
    const cragLists = cragKinds.map(() => [] as Placement[]);
    const crags: { x: number; z: number; r: number }[] = [];
    if (cragKinds.length > 0) {
      const thick = rockDepth.map((d) => (d >= 2 ? d : 0));
      /** Hướng chạy của dải đá quanh một ô (trục chính của các ô đá lân cận), để khối dài nằm dọc theo dải. */
      const stripAngle = (gx: number, gy: number) => {
        let sxx = 0;
        let syy = 0;
        let sxy = 0;
        for (let dy = -5; dy <= 5; dy++) {
          for (let dx = -5; dx <= 5; dx++) {
            if (!isRock(gx + dx, gy + dy)) continue;
            sxx += dx * dx;
            syy += dy * dy;
            sxy += dx * dy;
          }
        }
        return 0.5 * Math.atan2(2 * sxy, sxx - syy);
      };
      for (const p of scatter(thick, (d, h) => Math.min(3.3, 1.3 + 0.7 * d) * (0.9 + 0.22 * h), 0.86)) {
        const pick = hash(p.gx + 143, p.gy + 27);
        const i = Math.max(0, cragKinds.findIndex((k) => pick < k.upTo));
        const kind = cragKinds[i];
        const a = kind.asset!;
        const longest = Math.max(a.size.x, a.size.z);
        let rot = p.h * Math.PI * 2;
        let s = (p.r * 2.1) / longest;
        if (kind.long) {
          // Xoay để cạnh dài của model nằm dọc dải đá (góc dương của Three quay trục x về phía -z).
          rot = -stripAngle(p.gx, p.gy) + (a.size.z > a.size.x ? Math.PI / 2 : 0) + (p.h > 0.5 ? Math.PI : 0);
          s = (p.r * 2.7) / longest;
        }
        // Khống chế chiều cao để khối đá không che lối đi phía sau nó (camera nhìn chếch từ phía nam).
        const sy = Math.min(1, 3.4 / (a.size.y * s));
        cragLists[i].push({
          x: p.x, z: p.z, s, sy, y: terrainHeight(p.x, p.z) - 0.22 * p.r,
          rot, tone: 0.86 + 0.24 * hash(p.gx + 13, p.gy + 5),
        });
        crags.push({ x: p.x, z: p.z, r: p.r });
      }
    }
    const hasCrags = crags.length > 0;
    for (const p of scatter(rockDepth, (d, h) => (hasCrags ? Math.min(1.7, 0.8 + 0.4 * d) : Math.min(2.5, 0.85 + 0.62 * d)) * (0.88 + 0.26 * h), 0.64)) {
      if (crags.some((c) => Math.hypot(c.x - p.x, c.z - p.z) < c.r * 0.78)) continue;
      const pick = hash(p.gx + 43, p.gy + 87);
      const i = Math.max(0, rockKinds.findIndex((k) => pick < k.upTo));
      const a = rockKinds[i].asset!;
      lists[i].push({
        x: p.x, z: p.z, s: (p.r * 2 * rockKinds[i].spread) / Math.max(a.size.x, a.size.z),
        // Chôn một phần xuống gò đất để chân đá không lơ lửng; khối lớn dẹt hơn một chút để không che lối đi phía sau.
        y: terrainHeight(p.x, p.z) - 0.1 * p.r, sy: p.r > 1.9 ? 0.84 : 1,
        rot: p.h * Math.PI * 2, tone: 0.8 + 0.3 * hash(p.gx + 13, p.gy + 5),
      });
    }
    result.rocks = new THREE.Group();
    lists.forEach((list, i) => {
      if (list.length === 0) return;
      // Màu rêu được chỉnh trong shader (mossify); ở đây chỉ ngả đá sang xám ấm một chút cho hợp nắng chiều.
      result.rocks!.add(instances(rockKinds[i].asset!, list, true, new THREE.Color(1.04, 1.0, 0.95)));
      result.counts.rocks += list.length;
    });
    cragLists.forEach((list, i) => {
      if (list.length === 0) return;
      result.rocks!.add(instances(cragKinds[i].asset!, list, true, new THREE.Color(1.04, 1.0, 0.95)));
      result.counts.rocks += list.length;
    });
  }

  // ---- bụi lá: viền bìa rừng, cho thấy rõ chỗ nào không đi qua được
  if (assets.fern) {
    const list: Placement[] = [];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const d = depth[y * W + x];
        if (d === 0 || d > 2) continue;
        const h = hash(x - PAD + 11, y - PAD + 23);
        if (h > (d === 1 ? 0.5 : 0.22)) continue;
        const h2 = hash(y + 13, x + 41);
        list.push({
          x: x - PAD + 0.5 + (h2 - 0.5) * 0.8,
          z: y - PAD + 0.5 + (hash(x + 19, y + 3) - 0.5) * 0.8,
          y: terrainHeight(x - PAD + 0.5, y - PAD + 0.5) - 0.04,
          s: 1.15 + h2 * 0.75,
          rot: h * 40,
          tone: 0.75 + 0.35 * h2,
        });
      }
    }
    result.extras.add(instances(assets.fern, list, false, new THREE.Color(0.78, 0.92, 0.74)));
    result.counts.ferns = list.length;
  }

  // ---- mảng cỏ: trên nền rừng đi được, tránh đường lính, sông, căn cứ và bãi quái
  if (assets.grass) {
    const lanes = LANES[0].map((lane) => [CORE_POS[0], ...lane, CORE_POS[1]]);
    const list: Placement[] = [];
    const STEP = 3;
    for (let y = 2; y < MAP_H - 2; y += STEP) {
      for (let x = 2; x < MAP_W - 2; x += STEP) {
        const h = hash(x + 71, y + 29);
        if (h > 0.4) continue;
        const px = x + hash(y + 7, x + 3) * STEP;
        const pz = y + hash(x + 9, y + 15) * STEP;
        const s = 2.0 + 1.5 * hash(x + 2, y + 61);
        // Cả mảng phải nằm trên đất đi được.
        let clear = true;
        for (const [ox, oz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const cx = Math.floor(px + ox * s * 0.45);
          const cz = Math.floor(pz + oz * s * 0.45);
          if (cx < 0 || cz < 0 || cx >= nav.w || cz >= nav.h || nav.terrain[cz * nav.w + cx] !== 0) clear = false;
        }
        if (!clear) continue;
        const p = { x: px, y: pz };
        if (Math.abs(px - CX) < RIVER_HALF_WIDTH + 2.5 + s * 0.5) continue;
        if (lanes.some((lane) => laneDistance(lane, p) < 6.2 + s * 0.5)) continue;
        if (CORE_POS.some((c) => Math.hypot(c.x - px, c.y - pz) < 25) || SPAWN_POS.some((c) => Math.hypot(c.x - px, c.y - pz) < FOUNTAIN_RADIUS + 4)) continue;
        if (CAMP_SPOTS.some((c) => Math.hypot(c.pos.x - px, c.pos.y - pz) < 2.5 + s * 0.5)) continue;
        list.push({ x: px, z: pz, s, rot: h * 50, tone: 0.9 + 0.3 * hash(x + 5, y + 5) });
      }
    }
    // Texture gốc ngả nâu ô-liu; nhân màu để mảng cỏ xanh và sáng gần bằng nền.
    result.extras.add(instances(assets.grass, list, false, new THREE.Color(1.05, 1.6, 0.8)));
    result.counts.grass = list.length;
  }
  return result;
}
