// Ghép toàn bộ phần cảnh quan của bản đồ: địa hình 3D, nước, cầu, cỏ hoa, sỏi đá nhỏ và ánh sáng buổi chiều.
// scene.ts chỉ cần gọi `buildEnvironment` một lần rồi `update` mỗi khung hình.

import * as THREE from 'three';
import { NavGrid, CELL_ROCK, CELL_TREE } from '../sim/navgrid';
import { MAP_W, MAP_H, CX, RIVER_HALF_WIDTH, CAMP_SPOTS, CORE_POS, SPAWN_POS, FOUNTAIN_RADIUS } from '../sim/map';
import { Terrain, buildTerrain, worldNoise, WATER_Y, BRIDGE_HALF_WIDTH, BRIDGE_OVERHANG } from './terrain';
import { buildWater } from './water';
import { riverLeft, riverRight } from './ground';
import { Spot, scatter, wind, tuftGeometry, flowerGeometry, lilyGeometry, coverMaterial, buildBridge, buildBushes } from './flora';

const hash = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
const sstep = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

let active: Terrain | null = null;

/** Cao độ đặt chân của một đơn vị tại (x, z): 0 trên đất và trên cầu, âm khi lội sông. Chưa dựng địa hình thì luôn là 0. */
export function groundY(x: number, z: number): number {
  return active ? active.unitY(x, z) : 0;
}

/** Bỏ địa hình đang dùng: mọi cao độ trở về 0. Sân khấu xem thử chiêu (bãi phẳng) gọi trước khi dựng cảnh. */
export function resetTerrain() {
  active = null;
}

/** Cao độ mặt đất tại (x, z) (gò đá, nền rừng, lòng sông). */
export function terrainHeight(x: number, z: number): number {
  return active ? active.heightAt(x, z) : 0;
}

/** Hướng từ điểm nhìn tới mặt trời: nắng chiều xiên từ phía tây, hơi chếch về phía camera để mặt trước của vật thể vẫn sáng; bóng đổ dài về phía đông. */
const SUN_OFFSET = new THREE.Vector3(-34, 30, 7);
const SHADOW_HALF = 44;
const SUN_INTENSITY = 4.6;
const HEMI_INTENSITY = 0.8;
const ENV_INTENSITY = 0.7;

/**
 * Bầu trời đơn giản để làm bản đồ phản chiếu: đỉnh trời xanh, chân trời ấm, mặt đất xanh rêu, và một đốm mặt trời
 * rất sáng để kim loại (giáp, vũ khí) có điểm loé đúng hướng nắng.
 */
function skyScene(sunDir: THREE.Vector3): THREE.Scene {
  const scene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(60, 32, 16);
  const p = geo.getAttribute('position');
  const col = new Float32Array(p.count * 3);
  const zenith = new THREE.Color(0.2, 0.36, 0.72);
  const horizon = new THREE.Color(0.78, 0.66, 0.5);
  const ground = new THREE.Color(0.1, 0.14, 0.05);
  const c = new THREE.Color();
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i), p.getY(i), p.getZ(i)).normalize();
    if (v.y >= 0) c.copy(horizon).lerp(zenith, Math.pow(v.y, 0.55));
    else c.copy(horizon).lerp(ground, Math.min(1, -v.y * 4));
    // Quầng sáng ấm quanh mặt trời
    const glow = Math.pow(Math.max(0, v.dot(sunDir)), 6);
    c.r += glow * 0.9;
    c.g += glow * 0.62;
    c.b += glow * 0.3;
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  scene.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const disc = new THREE.Mesh(new THREE.SphereGeometry(3.2, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(60, 46, 26) }));
  disc.position.copy(sunDir).multiplyScalar(52);
  scene.add(disc);
  return scene;
}

export interface Environment {
  terrain: Terrain;
  /** Gọi mỗi khung hình. */
  update(time: number): void;
  /** Đặt mặt trời theo điểm camera đang nhìn (bóng đổ chỉ phủ quanh vùng nhìn). */
  placeSun(sun: THREE.DirectionalLight, target: THREE.Vector3): void;
  /** Chất lượng thấp: bớt cỏ hoa. */
  setLow(low: boolean): void;
}

export function buildEnvironment(opts: { scene: THREE.Scene; nav: NavGrid; gl: THREE.WebGLRenderer; sun: THREE.DirectionalLight }): Environment {
  const { scene, nav, gl, sun } = opts;
  const terrain = buildTerrain(nav, gl.capabilities.getMaxAnisotropy());
  active = terrain;
  scene.add(terrain.group);

  const sunDir = SUN_OFFSET.clone().normalize();
  const water = buildWater(terrain, sunDir);
  scene.add(water.mesh);

  for (const [i, b] of terrain.bridges.entries()) {
    const bridge = buildBridge((RIVER_HALF_WIDTH + BRIDGE_OVERHANG) * 2, BRIDGE_HALF_WIDTH, -0.7, 60 + i);
    bridge.position.set(b.x, 0, b.y);
    scene.add(bridge);
  }

  // ---- ánh sáng: nắng vàng ấm là nguồn sáng chính, ánh trời chỉ đủ để bóng râm ngả lam chứ không xoá mất bóng đổ.
  // (Bản đồ phản chiếu sáng đều kiểu "phòng chụp" trước đây sáng gấp mấy lần mặt trời nên cảnh phẳng lì, không thấy bóng.)
  sun.color.set(0xffdcaa);
  sun.intensity = SUN_INTENSITY;
  sun.shadow.mapSize.set(4096, 4096);
  const sc = sun.shadow.camera;
  sc.left = -SHADOW_HALF;
  sc.right = SHADOW_HALF;
  sc.top = SHADOW_HALF;
  sc.bottom = -SHADOW_HALF;
  sc.near = 1;
  sc.far = 170;
  sc.updateProjectionMatrix();
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  sun.shadow.radius = 1.5;
  scene.traverse((o) => {
    const h = o as THREE.HemisphereLight;
    if (h.isHemisphereLight) {
      h.color.set(0xbcd6ff);
      h.groundColor.set(0x6e7440);
      h.intensity = HEMI_INTENSITY;
    }
  });
  const pmrem = new THREE.PMREMGenerator(gl);
  const oldEnv = scene.environment;
  scene.environment = pmrem.fromScene(skyScene(sunDir), 0.03).texture;
  scene.environmentIntensity = ENV_INTENSITY;
  oldEnv?.dispose();
  pmrem.dispose();

  // ---- lớp phủ mặt đất
  const cover = new THREE.Group();
  const extra = new THREE.Group(); // phần bỏ đi khi chất lượng thấp
  scene.add(cover, extra);
  const free = (x: number, z: number) => {
    const cx = Math.floor(x);
    const cz = Math.floor(z);
    if (cx < 0 || cz < 0 || cx >= nav.w || cz >= nav.h) return CELL_TREE;
    return nav.terrain[cz * nav.w + cx];
  };
  const nearObstacle = (x: number, z: number, r: number) => {
    for (let dz = -r; dz <= r; dz += r) for (let dx = -r; dx <= r; dx += r) if ((dx || dz) && free(x + dx, z + dz) !== 0) return true;
    return false;
  };
  const inBase = (x: number, z: number) =>
    CORE_POS.some((c) => Math.hypot(c.x - x, c.y - z) < 19.5) || SPAWN_POS.some((c) => Math.hypot(c.x - x, c.y - z) < FOUNTAIN_RADIUS + 2);

  // Cỏ: mọc thành đám, thưa dần về phía đường đi, không mọc trên đá lát và dưới nước
  const tuftsA: Spot[] = [];
  const tuftsB: Spot[] = [];
  const STEP = 0.78;
  for (let gz = 1; gz < MAP_H - 1; gz += STEP) {
    for (let gx = 1; gx < MAP_W - 1; gx += STEP) {
      const h1 = hash(gx * 3.1, gz * 2.7);
      const x = gx + (h1 - 0.5) * STEP;
      const z = gz + (hash(gz * 1.9, gx * 4.3) - 0.5) * STEP;
      const cell = free(x, z);
      if (cell === CELL_TREE) continue;
      const h2 = hash(gx * 7.7 + 3, gz * 5.1 + 9);
      if (cell === CELL_ROCK && h2 > 0.55) continue;
      const y = terrain.heightAt(x, z);
      if (y < -0.03 || terrain.onBridge(x, z)) continue;
      const m = terrain.maskAt(x, z);
      if (m.stone > 0.25 || m.dirt > 0.46) continue;
      if (m.dirt > 0.2 && h2 > 0.35) continue;
      const patch = sstep(0.4, 0.62, worldNoise(x, z, 0.11, 3, 41));
      if (hash(gx + 31, gz + 57) > 0.2 + 0.72 * patch) continue;
      const lush = 0.75 + 0.75 * patch * hash(gx + 5, gz + 11) + (cell === CELL_ROCK ? 0.3 : 0);
      const warm = worldNoise(x, z, 0.05, 2, 77);
      const tint = new THREE.Color(0.82 + 0.36 * warm, 0.9 + 0.2 * warm, 0.9 - 0.25 * warm).multiplyScalar(0.86 + 0.26 * h2);
      (h1 < 0.5 ? tuftsA : tuftsB).push({ x, y, z, s: lush, rot: h1 * 40, tint });
    }
  }
  const mat = coverMaterial();
  cover.add(scatter(tuftGeometry(1), mat, tuftsA, { receive: true }));
  extra.add(scatter(tuftGeometry(2, 6), mat, tuftsB, { receive: true }));

  // Hoa: ưa mọc quanh chân gò đá và bìa rừng, mỗi loài tụ thành từng vạt
  const flowers: Spot[][] = [[], [], []];
  for (let gz = 2; gz < MAP_H - 2; gz += 1.05) {
    for (let gx = 2; gx < MAP_W - 2; gx += 1.05) {
      const h1 = hash(gx * 2.3 + 17, gz * 3.9 + 5);
      const x = gx + (h1 - 0.5);
      const z = gz + (hash(gz * 2.1 + 3, gx * 1.7 + 29) - 0.5);
      const cell = free(x, z);
      if (cell === CELL_TREE) continue;
      const y = terrain.heightAt(x, z);
      if (y < -0.02 || terrain.onBridge(x, z) || inBase(x, z)) continue;
      const m = terrain.maskAt(x, z);
      if (m.stone > 0.2 || m.dirt > 0.3) continue;
      const kind = Math.floor(worldNoise(x, z, 0.045, 2, 91) * 5.99) % 3;
      const patch = sstep(0.5, 0.68, worldNoise(x, z, 0.09, 2, 130 + kind * 7));
      const edge = cell === CELL_ROCK || nearObstacle(x, z, 1.4);
      const chance = (edge ? 0.3 : 0.02) + patch * (edge ? 0.45 : 0.16);
      if (hash(gx + 71, gz + 13) > chance) continue;
      flowers[kind].push({ x, y, z, s: 0.9 + 0.7 * h1, rot: h1 * 50 });
    }
  }
  flowers.forEach((list, kind) => cover.add(scatter(flowerGeometry(kind), mat, list, { receive: true })));

  // Bụi cây ôm lấy mép gò đá
  const bushes: Spot[] = [];
  for (let z = 0; z < nav.h; z++) {
    for (let x = 0; x < nav.w; x++) {
      if (nav.terrain[z * nav.w + x] !== CELL_ROCK) continue;
      if (!nearObstacleFree(x, z)) continue;
      const h1 = hash(x * 1.3 + 7, z * 2.9 + 41);
      if (h1 > 0.2) continue;
      const px = x + 0.5 + (hash(z + 3, x + 19) - 0.5) * 0.6;
      const pz = z + 0.5 + (hash(x + 23, z + 5) - 0.5) * 0.6;
      const tone = 0.85 + 0.3 * hash(x + 9, z + 2);
      bushes.push({ x: px, y: terrain.heightAt(px, pz) - 0.05, z: pz, s: 0.75 + 0.7 * hash(x + 47, z + 31), rot: h1 * 60, tint: new THREE.Color(tone, tone, tone * 0.92) });
    }
  }
  function nearObstacleFree(x: number, z: number) {
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (free(x + dx + 0.5, z + dz + 0.5) === 0) return true;
    return false;
  }
  cover.add(buildBushes(bushes));

  // Sỏi, đá cuội: dọc hai bờ sông và lác đác bên mép đường
  const stones: Spot[] = [];
  for (let z = 1; z < MAP_H - 1; z += 0.9) {
    for (const side of [0, 1]) {
      const h1 = hash(z * 3.7 + side * 91, z * 1.3 + 7);
      if (h1 > 0.55) continue;
      const bank = side === 0 ? riverLeft(z, RIVER_HALF_WIDTH) : riverRight(z, RIVER_HALF_WIDTH);
      const x = bank + (hash(z + 13, side + z * 0.7) - 0.4) * 2.2 * (side === 0 ? 1 : -1);
      if (terrain.onBridge(x, z) || free(x, z) !== 0) continue;
      if (CAMP_SPOTS.some((c) => Math.hypot(c.pos.x - x, c.pos.y - z) < 7.5)) continue;
      const s = 0.14 + 0.42 * h1 * h1 * 3.3;
      const tone = 0.75 + 0.35 * hash(z + 5, side + 17);
      stones.push({ x, y: terrain.heightAt(x, z) - s * 0.25, z, s, sy: 0.75, rot: h1 * 70, tint: new THREE.Color(tone, tone, tone * 1.04) });
    }
  }
  for (let gz = 2; gz < MAP_H - 2; gz += 1.4) {
    for (let gx = 2; gx < MAP_W - 2; gx += 1.4) {
      const h1 = hash(gx * 5.3 + 1, gz * 4.1 + 77);
      if (h1 > 0.16) continue;
      const x = gx + (hash(gz, gx) - 0.5) * 1.4;
      const z = gz + (hash(gx + 3, gz + 8) - 0.5) * 1.4;
      if (free(x, z) !== 0 || Math.abs(x - CX) < RIVER_HALF_WIDTH + 2 || inBase(x, z)) continue;
      const m = terrain.maskAt(x, z);
      if (m.dirt < 0.18 || m.dirt > 0.62) continue;
      const s = 0.1 + 0.22 * hash(gx + 41, gz + 3);
      const tone = 0.8 + 0.3 * hash(gx + 15, gz + 27);
      stones.push({ x, y: -s * 0.3, z, s, sy: 0.7, rot: h1 * 90, tint: new THREE.Color(tone, tone * 0.98, tone * 0.94) });
    }
  }
  cover.add(scatter(stoneGeometry(), new THREE.MeshStandardMaterial({ color: 0x8e8a8c, roughness: 0.92, metalness: 0, flatShading: true }), stones, { cast: true, receive: true }));

  // Lá súng ở chỗ nước lặng sát bờ
  const pads: Spot[] = [];
  const blooms: Spot[] = [];
  for (let z = 3; z < MAP_H - 3; z += 1.7) {
    const h1 = hash(z * 2.9 + 3, z * 0.7 + 51);
    if (h1 > 0.3) continue;
    const left = h1 < 0.15;
    const bank = left ? riverLeft(z, RIVER_HALF_WIDTH) : riverRight(z, RIVER_HALF_WIDTH);
    const cx = bank + (left ? 1 : -1) * (1.3 + 1.2 * hash(z + 9, z * 0.3));
    if (terrain.bridges.some((b) => Math.abs(z - b.y) < BRIDGE_HALF_WIDTH + 1.5)) continue;
    if (CAMP_SPOTS.some((c) => Math.hypot(c.pos.x - cx, c.pos.y - z) < 9)) continue;
    const n = 2 + Math.floor(hash(z + 21, 4) * 4);
    for (let i = 0; i < n; i++) {
      const x = cx + (hash(z + i * 7, i + 2) - 0.5) * 1.8;
      const pz = z + (hash(i + 5, z + i * 3) - 0.5) * 1.8;
      if (WATER_Y - terrain.heightAt(x, pz) < 0.08 || free(x, pz) !== 0) continue;
      const spot = { x, y: WATER_Y + 0.012 + i * 0.001, z: pz, s: 0.24 + 0.24 * hash(z + i, i * 3 + 1), rot: hash(i, z) * 6.28 };
      (hash(z + i * 13, 77) < 0.22 ? blooms : pads).push(spot);
    }
  }
  cover.add(scatter(lilyGeometry(false), mat, pads, { receive: true }));
  cover.add(scatter(lilyGeometry(true), mat, blooms, { receive: true }));

  // ---- mặt trời bám theo vùng nhìn, dịch từng bước đúng bằng một điểm ảnh của bản đồ bóng để bóng không rung khi cuộn màn hình
  const lz = SUN_OFFSET.clone().normalize();
  const lx = new THREE.Vector3(0, 1, 0).cross(lz).normalize();
  const ly = lz.clone().cross(lx);
  const snapped = new THREE.Vector3();
  const placeSun = (light: THREE.DirectionalLight, target: THREE.Vector3) => {
    const texel = (SHADOW_HALF * 2) / light.shadow.mapSize.x;
    const a = target.dot(lx);
    const b = target.dot(ly);
    snapped.copy(target).addScaledVector(lx, Math.round(a / texel) * texel - a).addScaledVector(ly, Math.round(b / texel) * texel - b);
    light.target.position.copy(snapped);
    light.position.copy(snapped).add(SUN_OFFSET).addScaledVector(lz, 30);
  };

  return {
    terrain,
    update(time: number) {
      wind.uTime.value = time;
      water.material.uniforms.uTime.value = time;
    },
    placeSun,
    setLow(low: boolean) {
      extra.visible = !low;
      const size = low ? 2048 : 4096;
      if (sun.shadow.mapSize.x !== size) {
        sun.shadow.mapSize.set(size, size);
        sun.shadow.map?.dispose();
        sun.shadow.map = null;
      }
    },
  };
}

/** Một hòn đá cuội méo mó (bán kính ≈ 1). */
function stoneGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const p = geo.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const k = 0.78 + 0.4 * hash(Math.round(x * 50) + 3, Math.round(y * 50) + Math.round(z * 50) * 7);
    p.setXYZ(i, x * k * 1.1, Math.max(-0.4, y * k * 0.8), z * k * 0.9);
  }
  geo.computeVertexNormals();
  return geo;
}
