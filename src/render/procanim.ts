// Hoạt ảnh thủ tục cho model có xương nhưng không kèm clip hoạt ảnh (ví dụ model xuất từ Tripo ở tư thế chữ T / chữ A).
// Từ bộ xương, dựng các clip: đứng, chạy, đánh, tung chiêu, ngã.
//
// Có hai kiểu bộ xương:
//  - dáng người (tên xương kiểu Mixamo / Unreal / L_Upperarm): tay chân được điều khiển theo hướng đích, có thể cầm vũ khí;
//  - sinh vật (bốn chân, nhiều chân, rồng…): tên xương không đáng tin nên chân, cổ, đuôi được nhận ra bằng hình học.
//
// Cách làm không phụ thuộc trục riêng của từng xương: mọi góc xoay được mô tả trong hệ trục của model
// (Y hướng lên, mặt quay về +Z, bên trái ở +X) rồi đổi về trục riêng của xương bằng tư thế nghỉ:
//     local = Wcha⁻¹ · R · Wcha · localNghỉ

import * as THREE from 'three';

export type HoldKind = 'blade' | 'staff' | 'bow' | 'gun';
export type Side = 'L' | 'R';
type V3 = [number, number, number];

export interface HoldSpec {
  kind: HoldKind;
  /** Hướng của vũ khí (chuôi → mũi) trong hệ trục model ở tư thế nghỉ. */
  aim: V3;
}

export interface MotionOptions {
  /** Kiểu đòn đánh thường: vung tay (cận chiến), đẩy tay ra trước (đánh xa) hay giương cung. */
  style?: 'melee' | 'ranged' | 'bow';
  /** Góc hạ tay khi đứng, tính từ phương ngang (độ). Model có tay áo dài nên để nhỏ để tay áo không xuyên vào người. */
  armDown?: number;
  /** Ép kiểu bộ xương; mặc định tự nhận. */
  rig?: 'humanoid' | 'creature';
  /** Tay nào đang cầm vũ khí gì: cổ tay sẽ được xoay để vũ khí chỉ đúng hướng trong từng tư thế. */
  hold?: Partial<Record<Side, HoldSpec>>;
}

export type ProcClips = Partial<Record<'idle' | 'run' | 'attack' | 'cast' | 'death', THREE.AnimationClip>>;

interface ArmPose {
  /** Hướng cánh tay trên và cẳng tay trong hệ trục của thân (không cần chuẩn hoá). */
  u: V3;
  f: V3;
  /** Hướng vũ khí mong muốn (nếu tay đang cầm). */
  w?: V3;
}
interface LegPose {
  /** Góc đùi quanh trục X: âm = đưa chân ra trước. Góc gối ≥ 0 = gập ra sau. */
  thigh: number;
  knee: number;
}
interface Pose {
  hipsRot?: V3;
  /** Dịch hông, tính theo chiều cao hông (1 = cao bằng hông). */
  hipsPos?: V3;
  spine?: V3;
  chest?: V3;
  head?: V3;
  armL: ArmPose;
  armR: ArmPose;
  legL?: LegPose;
  legR?: LegPose;
}

const SIDE_NAMES: Record<Side, Record<string, string[]>> = {
  L: {
    upperArm: ['leftarm', 'upperarml', 'lupperarm'],
    foreArm: ['leftforearm', 'lowerarml', 'lforearm'],
    hand: ['lefthand', 'handl', 'lhand'],
    upLeg: ['leftupleg', 'thighl', 'lthigh'],
    leg: ['leftleg', 'calfl', 'lcalf'],
    foot: ['leftfoot', 'footl', 'lfoot'],
  },
  R: {
    upperArm: ['rightarm', 'upperarmr', 'rupperarm'],
    foreArm: ['rightforearm', 'lowerarmr', 'rforearm'],
    hand: ['righthand', 'handr', 'rhand'],
    upLeg: ['rightupleg', 'thighr', 'rthigh'],
    leg: ['rightleg', 'calfr', 'rcalf'],
    foot: ['rightfoot', 'footr', 'rfoot'],
  },
};
const CENTER_NAMES: Record<string, string[]> = {
  hips: ['hips', 'hip', 'pelvis'],
  spine: ['spine', 'spine01', 'waist'],
  chest: ['spine2', 'spine03', 'spine02', 'spine1'],
  head: ['head'],
};

interface Rest {
  bone: THREE.Object3D;
  local: THREE.Quaternion;
  parentWorld: THREE.Quaternion;
  parentWorldInv: THREE.Quaternion;
  pos: THREE.Vector3;
}

const DEG = Math.PI / 180;
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

const norm = (n: string) => n.toLowerCase().replace(/mixamorig\d*/g, '').replace(/[^a-z0-9]/g, '');

function restOf(bone: THREE.Object3D | null): Rest | null {
  if (!bone || !bone.parent) return null;
  const parentWorld = bone.parent.getWorldQuaternion(new THREE.Quaternion());
  return {
    bone,
    local: bone.quaternion.clone(),
    parentWorld,
    parentWorldInv: parentWorld.clone().invert(),
    pos: bone.getWorldPosition(new THREE.Vector3()),
  };
}

function euler(e: V3 | undefined, out: THREE.Quaternion) {
  if (!e) return out.identity();
  // Thứ tự: nghiêng trước/sau (X), rồi nghiêng ngang (Z), rồi xoay quanh trục đứng (Y) sau cùng.
  const qx = new THREE.Quaternion().setFromAxisAngle(X, e[0]);
  const qy = new THREE.Quaternion().setFromAxisAngle(Y, e[1]);
  const qz = new THREE.Quaternion().setFromAxisAngle(Z, e[2]);
  return out.copy(qy).multiply(qz).multiply(qx);
}

// ------------------------------------------------------------ nội suy

const smooth = (t: number) => t * t * (3 - 2 * t);
/** Nội suy mượt một số theo các mốc [thời điểm 0..1, giá trị]. */
function key(p: number, keys: [number, number][]): number {
  if (p <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (p <= keys[i][0]) {
      const [t0, v0] = keys[i - 1];
      const [t1, v1] = keys[i];
      return v0 + (v1 - v0) * smooth((p - t0) / (t1 - t0));
    }
  }
  return keys[keys.length - 1][1];
}
function keyV(p: number, keys: [number, V3][]): V3 {
  return [0, 1, 2].map((i) => key(p, keys.map(([t, v]) => [t, v[i]] as [number, number]))) as V3;
}
const rotX = (v: V3, a: number): V3 => [v[0], v[1] * Math.cos(a) - v[2] * Math.sin(a), v[1] * Math.sin(a) + v[2] * Math.cos(a)];

// ------------------------------------------------------------ ghi clip

/** Gom các mẫu (quaternion cục bộ của xương, vị trí của xương gốc) thành một AnimationClip. */
class Baker {
  private times: number[] = [];
  private rot = new Map<Rest, number[]>();
  private pos = new Map<Rest, { inv: THREE.Matrix3; values: number[] }>();
  private tmp = new THREE.Quaternion();
  private v = new THREE.Vector3();

  /** Xoay xương theo R (hệ trục model, so với xương cha). */
  set(r: Rest | null, R: THREE.Quaternion) {
    if (!r) return;
    let arr = this.rot.get(r);
    if (!arr) this.rot.set(r, (arr = []));
    this.tmp.copy(r.parentWorldInv).multiply(R).multiply(r.parentWorld).multiply(r.local).normalize();
    arr.push(this.tmp.x, this.tmp.y, this.tmp.z, this.tmp.w);
  }

  /** Dịch xương một đoạn `offset` tính trong hệ trục model. */
  move(r: Rest | null, offset: THREE.Vector3) {
    if (!r) return;
    let e = this.pos.get(r);
    if (!e) this.pos.set(r, (e = { inv: new THREE.Matrix3().setFromMatrix4(r.bone.parent!.matrixWorld.clone().invert()), values: [] }));
    this.v.copy(offset).applyMatrix3(e.inv).add(r.bone.position);
    e.values.push(this.v.x, this.v.y, this.v.z);
  }

  bake(name: string, duration: number, fps: number, loop: boolean, sample: (p: number) => void): THREE.AnimationClip {
    this.times = [];
    this.rot.clear();
    this.pos.clear();
    const n = Math.max(2, Math.round(duration * fps));
    for (let i = 0; i <= n; i++) {
      this.times.push((i / n) * duration);
      sample(loop ? (i % n) / n : i / n);
    }
    const tracks: THREE.KeyframeTrack[] = [];
    for (const [r, e] of this.pos) tracks.push(new THREE.VectorKeyframeTrack(r.bone.name + '.position', this.times, e.values));
    for (const [r, values] of this.rot) {
      // Giữ quaternion liên tiếp cùng nửa cầu để nội suy không quay vòng xa.
      for (let i = 4; i < values.length; i += 4) {
        const d = values[i] * values[i - 4] + values[i + 1] * values[i - 3] + values[i + 2] * values[i - 2] + values[i + 3] * values[i - 1];
        if (d < 0) for (let k = 0; k < 4; k++) values[i + k] = -values[i + k];
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(r.bone.name + '.quaternion', this.times, values));
    }
    return new THREE.AnimationClip(name, duration, tracks);
  }
}

// ============================================================ dáng người

interface HumanSide {
  upperArm: Rest | null;
  foreArm: Rest | null;
  hand: Rest | null;
  upLeg: Rest | null;
  leg: Rest | null;
  foot: Rest | null;
}
interface Humanoid {
  hips: Rest;
  spine: Rest | null;
  chest: Rest | null;
  head: Rest | null;
  L: HumanSide;
  R: HumanSide;
  footY: number;
}

function locateHumanoid(root: THREE.Object3D): Humanoid | null {
  root.updateMatrixWorld(true);
  const byName = new Map<string, THREE.Object3D>();
  // Có model để một số xương (đùi, cánh tay…) ngoài danh sách khớp của lưới nên chúng không phải THREE.Bone:
  // nhận mọi nút không phải lưới, nhưng ưu tiên xương thật khi trùng tên.
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh || !o.name) return;
    const n = norm(o.name);
    const had = byName.get(n);
    if (!had || (!(had as THREE.Bone).isBone && (o as THREE.Bone).isBone)) byName.set(n, o);
  });
  const find = (names: string[]) => {
    for (const n of names) {
      const b = byName.get(n);
      if (b) return b;
    }
    return null;
  };
  const hips = restOf(find(CENTER_NAMES.hips));
  const spine = restOf(find(CENTER_NAMES.spine));
  let chest = restOf(find(CENTER_NAMES.chest));
  if (chest && spine && chest.bone === spine.bone) chest = null;
  const head = restOf(find(CENTER_NAMES.head));
  const side = (s: Side): HumanSide => ({
    upperArm: restOf(find(SIDE_NAMES[s].upperArm)),
    foreArm: restOf(find(SIDE_NAMES[s].foreArm)),
    hand: restOf(find(SIDE_NAMES[s].hand)),
    upLeg: restOf(find(SIDE_NAMES[s].upLeg)),
    leg: restOf(find(SIDE_NAMES[s].leg)),
    foot: restOf(find(SIDE_NAMES[s].foot)),
  });
  let L = side('L');
  let R = side('R');
  if (!hips || !L.upperArm || !L.foreArm || !R.upperArm || !R.foreArm || !L.upLeg || !L.leg || !R.upLeg || !R.leg) return null;
  // "Trái" trong các tư thế bên dưới luôn là phía +X; nếu tên xương ngược thì đổi lại.
  if (L.upperArm.pos.x < R.upperArm.pos.x) [L, R] = [R, L];
  const footY = Math.min(L.foot?.pos.y ?? L.leg!.pos.y, R.foot?.pos.y ?? R.leg!.pos.y);
  return { hips, spine, chest, head, L, R, footY };
}

/** Model dáng người nhưng đứng bằng cả bốn chi (tay chạm đất) thì coi như sinh vật. */
function standsUpright(h: Humanoid): boolean {
  const top = h.head?.pos.y ?? h.hips.pos.y * 1.8;
  const handY = Math.min(h.L.hand?.pos.y ?? h.L.foreArm!.pos.y, h.R.hand?.pos.y ?? h.R.foreArm!.pos.y);
  return handY - h.footY > 0.18 * (top - h.footY);
}

export interface HandMount {
  /** Xương bàn tay để gắn vũ khí vào. */
  bone: THREE.Object3D;
  /** Điểm nắm (lòng bàn tay) và hướng cẳng tay ở tư thế nghỉ, trong hệ trục model. */
  grip: THREE.Vector3;
  forearm: THREE.Vector3;
}

/** Tìm hai bàn tay của model dáng người ('L' luôn là tay ở phía +X). Trả về null nếu không phải dáng người đứng thẳng. */
export function locateHands(root: THREE.Object3D): Record<Side, HandMount | null> | null {
  const h = locateHumanoid(root);
  if (!h || !standsUpright(h)) return null;
  const mount = (s: HumanSide): HandMount | null => {
    if (!s.hand || !s.foreArm) return null;
    const forearm = s.hand.pos.clone().sub(s.foreArm.pos);
    const len = forearm.length();
    if (len < 1e-6) return null;
    forearm.divideScalar(len);
    // Lòng bàn tay nằm quá cổ tay một đoạn, theo hướng cẳng tay.
    return { bone: s.hand.bone, grip: s.hand.pos.clone().addScaledVector(forearm, len * 0.32), forearm };
  };
  return { L: mount(h.L), R: mount(h.R) };
}

type HoldPoses = { bend: number; idle: V3; run: V3; windup: V3; strike: V3; follow: V3; cast: V3; push: V3 };
type HoldKey = Exclude<keyof HoldPoses, 'bend'>;
/** Hướng vũ khí theo từng tư thế, cho tay trái (sx = 1); tay phải lấy đối xứng qua trục X. `bend`: độ gập khuỷu khi cầm. */
const HOLD: Record<HoldKind, HoldPoses> = {
  blade: { bend: 0.75, idle: [0.18, 0.32, 0.93], run: [0.12, 0.55, 0.83], windup: [0.25, 0.75, -0.6], strike: [-0.1, -0.12, 0.99], follow: [-0.5, -0.45, 0.74], cast: [0, 0.95, 0.3], push: [0, 0.45, 0.89] },
  staff: { bend: 1.25, idle: [0, 1, 0.08], run: [0, 0.93, 0.36], windup: [0, 0.95, -0.3], strike: [0, 0.5, 0.87], follow: [0, 0.7, 0.71], cast: [0, 1, 0], push: [0, 0.55, 0.83] },
  bow: { bend: 1.15, idle: [0, 0.88, 0.47], run: [0, 0.8, 0.6], windup: [0, 1, 0], strike: [0, 1, 0], follow: [0, 1, 0], cast: [0, 1, 0.1], push: [0, 0.9, 0.44] },
  gun: { bend: 0.95, idle: [0, -0.12, 0.99], run: [0, -0.1, 0.99], windup: [0, 0.1, 1], strike: [0, 0.03, 1], follow: [0, 0.03, 1], cast: [0, 0.3, 0.95], push: [0, 0.03, 1] },
};

function buildHumanoidClips(h: Humanoid, opt: MotionOptions): ProcClips {
  const { hips, spine, chest, head, L, R } = h;
  const hipsHeight = Math.max(1e-4, hips.pos.y - h.footY);

  // Hướng nghỉ của tay (để biết phải xoay bao nhiêu mới tới hướng đích).
  const dir = (a: Rest, b: Rest | null, fallback: THREE.Vector3) =>
    b && b.pos.distanceToSquared(a.pos) > 1e-10 ? b.pos.clone().sub(a.pos).normalize() : fallback.clone();
  const armRest = (s: HumanSide, sx: number) => {
    const u = dir(s.upperArm!, s.foreArm, new THREE.Vector3(sx, 0, 0));
    const f = dir(s.foreArm!, s.hand, u);
    return { u, f };
  };
  const restL = armRest(L, 1);
  const restR = armRest(R, -1);

  const armDown = (opt.armDown ?? 62) * DEG;
  const holdL = opt.hold?.L ?? null;
  const holdR = opt.hold?.R ?? null;
  const style = opt.style ?? 'melee';
  const holdOf = (sx: number) => (sx > 0 ? holdL : holdR);
  /** Hướng vũ khí của một tay ở một tư thế (đối xứng cho tay phải). */
  const wdir = (sx: number, k: HoldKey): V3 | undefined => {
    const hold = holdOf(sx);
    if (!hold) return undefined;
    const v = HOLD[hold.kind][k];
    return [v[0] * sx, v[1], v[2]];
  };
  const bendOf = (sx: number, base: number) => {
    const hold = holdOf(sx);
    return hold ? Math.max(base, HOLD[hold.kind].bend) : base;
  };

  // ---- các tư thế (hàm của pha 0..1) ----
  /** Tay buông tự nhiên; `swing` > 0 đưa tay ra sau, `bend` là độ gập khuỷu về phía trước. */
  const hang = (sx: number, down: number, swing = 0, bend = 0.2): ArmPose => {
    const base: V3 = [sx * Math.cos(down), -Math.sin(down), 0.04];
    const u = rotX(base, swing);
    return { u, f: rotX(u, -bend) };
  };

  const idle = (p: number): Pose => {
    const b = Math.sin(p * Math.PI * 2);
    const s = Math.sin(p * Math.PI * 2 + 1.3);
    return {
      hipsRot: [0, 0.02 * s, 0],
      hipsPos: [0, -0.006 * (1 + b), 0],
      spine: [0.012 * b, 0, 0],
      chest: [0.02 * b, 0, 0],
      head: [-0.025 * b, 0.04 * s, 0],
      armL: { ...hang(1, armDown + 0.03 * b, 0.02 * s, bendOf(1, 0.22)), w: wdir(1, 'idle') },
      armR: { ...hang(-1, armDown + 0.03 * b, -0.02 * s, bendOf(-1, 0.22)), w: wdir(-1, 'idle') },
      legL: { thigh: -0.01 * (1 + b), knee: 0.02 * (1 + b) },
      legR: { thigh: -0.01 * (1 + b), knee: 0.02 * (1 + b) },
    };
  };

  const runDown = Math.min(80 * DEG, armDown + 12 * DEG);
  const run = (p: number): Pose => {
    const th = p * Math.PI * 2;
    const s = Math.sin(th);
    const c = Math.cos(th);
    // Tay đang cầm vũ khí thì vung ít hơn và giữ khuỷu gập.
    const aL = holdL ? 0.22 : 0.58;
    const aR = holdR ? 0.22 : 0.58;
    return {
      hipsRot: [0.14, -0.09 * s, 0],
      hipsPos: [0, -0.05 + 0.045 * Math.abs(c), 0],
      spine: [0.03, 0.06 * s, 0],
      chest: [0.03, 0.12 * s, 0],
      head: [-0.12, -0.08 * s, 0],
      armL: { ...hang(1, runDown, aL * s, bendOf(1, 0.95) - (holdL ? 0.08 : 0.3) * s), w: wdir(1, 'run') },
      armR: { ...hang(-1, runDown, -aR * s, bendOf(-1, 0.95) + (holdR ? 0.08 : 0.3) * s), w: wdir(-1, 'run') },
      legL: { thigh: -0.12 - 0.68 * s, knee: 0.22 + 0.95 * Math.max(0, c) },
      legR: { thigh: -0.12 + 0.68 * s, knee: 0.22 + 0.95 * Math.max(0, -c) },
    };
  };

  const idleL = hang(1, armDown, 0, bendOf(1, 0.22));
  const idleR = hang(-1, armDown, 0, bendOf(-1, 0.22));
  const wIdleL = wdir(1, 'idle');
  const wIdleR = wdir(-1, 'idle');
  /** Nội suy hướng vũ khí qua các mốc; không cầm gì thì bỏ qua. */
  const wKeys = (p: number, sx: number, keys: [number, HoldKey][]): V3 | undefined =>
    holdOf(sx) ? keyV(p, keys.map(([t, k]) => [t, wdir(sx, k)!] as [number, V3])) : undefined;
  const guardL: ArmPose = { u: [0.45, -0.85, 0.2], f: [-0.1, -0.1, 1] };

  const attackMelee = (p: number): Pose => {
    const twist = key(p, [[0, 0], [0.3, -0.5], [0.52, 0.55], [0.7, 0.4], [1, 0]]);
    const lean = key(p, [[0, 0], [0.3, -0.08], [0.52, 0.22], [1, 0]]);
    return {
      hipsRot: [lean * 0.5, twist * 0.35, 0],
      hipsPos: [0, key(p, [[0, 0], [0.5, -0.05], [1, 0]]), key(p, [[0, 0], [0.5, 0.06], [1, 0]])],
      spine: [lean * 0.3, twist * 0.3, 0],
      chest: [lean * 0.4, twist * 0.45, 0],
      head: [-lean * 0.6, -twist * 0.5, 0],
      armR: {
        u: keyV(p, [[0, idleR.u], [0.3, [-0.55, 0.7, -0.5]], [0.52, [-0.1, -0.25, 1]], [0.7, [0.25, -0.7, 0.65]], [1, idleR.u]]),
        f: keyV(p, [[0, idleR.f], [0.3, [-0.15, 0.95, -0.35]], [0.52, [0.1, -0.35, 1]], [0.7, [0.45, -0.75, 0.5]], [1, idleR.f]]),
        w: wKeys(p, -1, [[0, 'idle'], [0.3, 'windup'], [0.52, 'strike'], [0.7, 'follow'], [1, 'idle']]),
      },
      armL: {
        u: keyV(p, [[0, idleL.u], [0.3, guardL.u], [0.6, [0.5, -0.8, -0.3]], [1, idleL.u]]),
        f: keyV(p, [[0, idleL.f], [0.3, guardL.f], [0.6, [0.4, -0.7, 0.4]], [1, idleL.f]]),
        w: wKeys(p, 1, [[0, 'idle'], [0.3, 'run'], [0.6, 'idle'], [1, 'idle']]),
      },
      legL: { thigh: key(p, [[0, 0], [0.5, -0.35], [1, 0]]), knee: key(p, [[0, 0], [0.5, 0.4], [1, 0]]) },
      legR: { thigh: key(p, [[0, 0], [0.5, 0.25], [1, 0]]), knee: key(p, [[0, 0], [0.5, 0.2], [1, 0]]) },
    };
  };

  const attackRanged = (p: number): Pose => {
    const twist = key(p, [[0, 0], [0.28, -0.35], [0.48, 0.3], [0.7, 0.25], [1, 0]]);
    const lean = key(p, [[0, 0], [0.28, -0.06], [0.48, 0.12], [1, 0]]);
    return {
      hipsRot: [lean * 0.5, twist * 0.3, 0],
      spine: [lean * 0.3, twist * 0.3, 0],
      chest: [lean * 0.4, twist * 0.4, 0],
      head: [-lean * 0.5, -twist * 0.5, 0],
      armR: {
        u: keyV(p, [[0, idleR.u], [0.28, [-0.6, -0.35, -0.5]], [0.48, [-0.12, 0.08, 1]], [0.7, [-0.12, 0.02, 1]], [1, idleR.u]]),
        f: keyV(p, [[0, idleR.f], [0.28, [-0.2, 0.3, 0.9]], [0.48, [-0.05, 0.12, 1]], [0.7, [-0.05, 0.05, 1]], [1, idleR.f]]),
        w: wKeys(p, -1, [[0, 'idle'], [0.28, 'windup'], [0.48, 'strike'], [0.7, 'follow'], [1, 'idle']]),
      },
      armL: {
        u: keyV(p, [[0, idleL.u], [0.4, [0.6, -0.75, -0.2]], [1, idleL.u]]),
        f: keyV(p, [[0, idleL.f], [0.4, [0.55, -0.8, 0.15]], [1, idleL.f]]),
        w: wIdleL,
      },
      legL: { thigh: key(p, [[0, 0], [0.48, -0.18], [1, 0]]), knee: key(p, [[0, 0], [0.48, 0.2], [1, 0]]) },
      legR: { thigh: key(p, [[0, 0], [0.48, 0.12], [1, 0]]), knee: key(p, [[0, 0], [0.48, 0.1], [1, 0]]) },
    };
  };

  // Giương cung: tay trái đưa cung ra trước, thân xoay nghiêng, tay phải kéo dây về sau rồi thả.
  const attackBow = (p: number): Pose => {
    const turn = key(p, [[0, 0], [0.28, -0.55], [0.62, -0.55], [1, 0]]);
    // Thân đã xoay nên hướng "ra trước" của tay trái phải bù lại.
    const fwd: V3 = [0.5, 0.04, 0.86];
    return {
      hipsRot: [0, turn * 0.45, 0],
      spine: [0, turn * 0.25, 0],
      chest: [key(p, [[0, 0], [0.4, -0.05], [1, 0]]), turn * 0.3, 0],
      head: [0, -turn * 0.85, 0],
      armL: {
        u: keyV(p, [[0, idleL.u], [0.28, fwd], [0.62, fwd], [1, idleL.u]]),
        f: keyV(p, [[0, idleL.f], [0.28, fwd], [0.62, fwd], [1, idleL.f]]),
        w: wKeys(p, 1, [[0, 'idle'], [0.28, 'windup'], [0.62, 'strike'], [1, 'idle']]),
      },
      armR: {
        u: keyV(p, [[0, idleR.u], [0.25, [-0.2, -0.3, 0.9]], [0.48, [-0.75, -0.05, -0.35]], [0.62, [-0.8, -0.1, -0.4]], [1, idleR.u]]),
        f: keyV(p, [[0, idleR.f], [0.25, [0.3, 0.15, 0.95]], [0.48, [0.6, 0.2, 0.75]], [0.56, [0.2, 0.25, 0.9]], [1, idleR.f]]),
        w: wIdleR,
      },
      legL: { thigh: key(p, [[0, 0], [0.4, -0.2], [1, 0]]), knee: key(p, [[0, 0], [0.4, 0.15], [1, 0]]) },
      legR: { thigh: key(p, [[0, 0], [0.4, 0.15], [1, 0]]), knee: key(p, [[0, 0], [0.4, 0.1], [1, 0]]) },
    };
  };

  const cast = (p: number): Pose => {
    const lean = key(p, [[0, 0], [0.35, -0.14], [0.58, 0.16], [0.75, 0.12], [1, 0]]);
    const up = (sx: number): [number, V3][] => [[0, sx > 0 ? idleL.u : idleR.u], [0.35, [sx * 0.6, 0.75, 0.05]], [0.58, [sx * 0.3, 0.12, 1]], [0.75, [sx * 0.3, 0.08, 1]], [1, sx > 0 ? idleL.u : idleR.u]];
    const fore = (sx: number): [number, V3][] => [[0, sx > 0 ? idleL.f : idleR.f], [0.35, [sx * 0.15, 1, 0.2]], [0.58, [sx * 0.1, 0.2, 1]], [0.75, [sx * 0.1, 0.15, 1]], [1, sx > 0 ? idleL.f : idleR.f]];
    const w = (sx: number) => wKeys(p, sx, [[0, 'idle'], [0.35, 'cast'], [0.58, 'push'], [0.75, 'push'], [1, 'idle']]);
    return {
      hipsRot: [lean * 0.4, 0, 0],
      hipsPos: [0, key(p, [[0, 0], [0.35, 0.01], [0.58, -0.04], [1, 0]]), 0],
      spine: [lean * 0.4, 0, 0],
      chest: [lean * 0.5, 0, 0],
      head: [key(p, [[0, 0], [0.35, -0.2], [0.58, 0.05], [1, 0]]), 0, 0],
      armL: { u: keyV(p, up(1)), f: keyV(p, fore(1)), w: w(1) },
      armR: { u: keyV(p, up(-1)), f: keyV(p, fore(-1)), w: w(-1) },
      legL: { thigh: key(p, [[0, 0], [0.58, -0.15], [1, 0]]), knee: key(p, [[0, 0], [0.58, 0.25], [1, 0]]) },
      legR: { thigh: key(p, [[0, 0], [0.58, 0.05], [1, 0]]), knee: key(p, [[0, 0], [0.58, 0.15], [1, 0]]) },
    };
  };

  const death = (p: number): Pose => {
    const fall = key(p, [[0, 0], [0.22, 0.18], [0.3, 0.1], [0.72, -1.5], [1, -1.5]]);
    const drop = p < 0.3 ? -0.1 * smooth(p / 0.3) : -0.1 - 0.76 * Math.min(1, ((p - 0.3) / 0.42) ** 2);
    const out = (sx: number): [number, V3][] => [[0, sx > 0 ? idleL.u : idleR.u], [0.25, [sx * 0.5, -0.6, 0.6]], [0.72, [sx * 0.9, -0.3, -0.25]], [1, [sx * 0.9, -0.42, -0.1]]];
    // Vũ khí buông xuôi theo cẳng tay khi ngã.
    const loose = (sx: number): V3 => [sx * 0.9, -0.2, 0.4];
    return {
      hipsRot: [fall, key(p, [[0, 0], [0.3, 0.15], [1, 0.1]]), 0],
      hipsPos: [0, drop, key(p, [[0, 0], [0.72, -0.3], [1, -0.3]])],
      spine: [key(p, [[0, 0], [0.25, 0.2], [0.72, -0.05], [1, 0]]), 0, 0],
      chest: [key(p, [[0, 0], [0.25, 0.25], [0.72, -0.1], [1, 0]]), 0, 0],
      head: [key(p, [[0, 0], [0.25, 0.3], [0.72, -0.35], [1, -0.2]]), key(p, [[0, 0], [1, 0.3]]), 0],
      armL: { u: keyV(p, out(1)), f: keyV(p, out(1)), w: wIdleL ? keyV(p, [[0, wIdleL], [0.72, loose(1)], [1, loose(1)]]) : undefined },
      armR: { u: keyV(p, out(-1)), f: keyV(p, out(-1)), w: wIdleR ? keyV(p, [[0, wIdleR], [0.72, loose(-1)], [1, loose(-1)]]) : undefined },
      legL: { thigh: key(p, [[0, 0], [0.25, -0.35], [0.72, -0.1], [1, -0.05]]), knee: key(p, [[0, 0], [0.25, 0.6], [0.72, 0.35], [1, 0.12]]) },
      legR: { thigh: key(p, [[0, 0], [0.25, -0.2], [0.72, -0.3], [1, -0.22]]), knee: key(p, [[0, 0], [0.25, 0.5], [0.72, 0.6], [1, 0.45]]) },
    };
  };

  // ---- lấy mẫu tư thế thành track ----
  const baker = new Baker();
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const arm = (s: HumanSide, rst: { u: THREE.Vector3; f: THREE.Vector3 }, a: ArmPose, hold: HoldSpec | null) => {
    const ru = new THREE.Quaternion().setFromUnitVectors(rst.u, v.set(a.u[0], a.u[1], a.u[2]).normalize());
    baker.set(s.upperArm, ru);
    // Hướng cẳng tay đích đưa về hệ của cánh tay trên đã xoay.
    v.set(a.f[0], a.f[1], a.f[2]).normalize().applyQuaternion(ru.clone().invert());
    const rf = new THREE.Quaternion().setFromUnitVectors(rst.f, v);
    baker.set(s.foreArm, rf);
    if (hold && a.w && s.hand) {
      // Xoay cổ tay để vũ khí (đang chỉ theo `aim` ở tư thế nghỉ) chỉ về hướng mong muốn.
      const fore = ru.clone().multiply(rf);
      v.set(a.w[0], a.w[1], a.w[2]).normalize().applyQuaternion(fore.invert());
      baker.set(s.hand, q.setFromUnitVectors(new THREE.Vector3(hold.aim[0], hold.aim[1], hold.aim[2]).normalize(), v));
    }
  };
  const leg = (s: HumanSide, l: LegPose | undefined) => {
    baker.set(s.upLeg, q.setFromAxisAngle(X, l?.thigh ?? 0));
    baker.set(s.leg, q.setFromAxisAngle(X, l?.knee ?? 0));
    // Giữ bàn chân gần song song mặt đất.
    if (s.foot) baker.set(s.foot, q.setFromAxisAngle(X, -((l?.thigh ?? 0) + (l?.knee ?? 0)) * 0.5));
  };
  const clip = (name: string, duration: number, fps: number, fn: (p: number) => Pose, loop: boolean) =>
    baker.bake(name, duration, fps, loop, (p) => {
      const pose = fn(p);
      baker.set(hips, euler(pose.hipsRot, q));
      const hp = pose.hipsPos ?? [0, 0, 0];
      baker.move(hips, v.set(hp[0], hp[1], hp[2]).multiplyScalar(hipsHeight));
      baker.set(spine, euler(pose.spine, q));
      baker.set(chest, euler(pose.chest, q));
      baker.set(head, euler(pose.head, q));
      arm(L, restL, pose.armL, holdL);
      arm(R, restR, pose.armR, holdR);
      leg(L, pose.legL);
      leg(R, pose.legR);
    });

  return {
    idle: clip('proc_idle', 2.8, 12, idle, true),
    run: clip('proc_run', 0.62, 32, run, true),
    attack: clip('proc_attack', 0.6, 40, style === 'bow' ? attackBow : style === 'ranged' ? attackRanged : attackMelee, false),
    cast: clip('proc_cast', 0.7, 40, cast, false),
    death: clip('proc_death', 1.25, 32, death, false),
  };
}

// ============================================================ sinh vật

interface Node {
  o: THREE.Object3D;
  pos: THREE.Vector3;
  parent: Node | null;
  children: Node[];
  /** Điểm thấp nhất và cao nhất trong cây con. */
  minY: number;
  maxY: number;
  low: Node;
  /** Cây con có xương chạm đất và đủ dài theo chiều đứng: ứng viên là một cái chân. */
  leggy: boolean;
  junction: boolean;
  hasJunction: boolean;
}

function buildCreatureClips(root: THREE.Object3D): ProcClips | null {
  root.updateMatrixWorld(true);
  // Cây xương: mọi THREE.Bone và các nút trung gian nằm dưới một xương.
  const nodes = new Map<THREE.Object3D, Node>();
  const tops: Node[] = [];
  const visit = (o: THREE.Object3D, parent: Node | null) => {
    let me = parent;
    if (!(o as THREE.Mesh).isMesh && ((o as THREE.Bone).isBone || parent)) {
      me = { o, pos: o.getWorldPosition(new THREE.Vector3()), parent, children: [], minY: 0, maxY: 0, low: null as unknown as Node, leggy: false, junction: false, hasJunction: false };
      nodes.set(o, me);
      if (parent) parent.children.push(me);
      else tops.push(me);
    }
    for (const c of o.children) visit(c, me);
  };
  visit(root, null);
  if (nodes.size < 4) return null;
  const count = (n: Node): number => 1 + n.children.reduce((s, c) => s + count(c), 0);
  const body = tops.sort((a, b) => count(b) - count(a))[0];
  const all: Node[] = [];
  const collect = (n: Node) => {
    all.push(n);
    n.children.forEach(collect);
  };
  collect(body);

  let ground = Infinity, top = -Infinity, minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const n of all) {
    ground = Math.min(ground, n.pos.y);
    top = Math.max(top, n.pos.y);
    minX = Math.min(minX, n.pos.x);
    maxX = Math.max(maxX, n.pos.x);
    minZ = Math.min(minZ, n.pos.z);
    maxZ = Math.max(maxZ, n.pos.z);
  }
  const H = Math.max(1e-4, top - ground);
  const size = Math.max(H, maxX - minX, maxZ - minZ);

  const fill = (n: Node) => {
    n.minY = n.maxY = n.pos.y;
    n.low = n;
    for (const c of n.children) {
      fill(c);
      n.maxY = Math.max(n.maxY, c.maxY);
      if (c.minY < n.minY) {
        n.minY = c.minY;
        n.low = c.low;
      }
    }
    // Chân nhện đi lên rồi mới vòng xuống đất, nên đo cả chiều cao của cây con chứ không chỉ từ gốc chân xuống.
    n.leggy = n.minY < ground + 0.12 * H && n.maxY - n.minY > 0.15 * H;
  };
  fill(body);
  const mark = (n: Node) => {
    n.junction = n.children.filter((c) => c.leggy).length >= 2;
    n.hasJunction = n.junction;
    for (const c of n.children) {
      mark(c);
      if (c.hasJunction) n.hasJunction = true;
    }
  };
  mark(body);

  const center = (minX + maxX) / 2;
  const legRoots: Node[] = [];
  for (const n of all) {
    if (!n.junction) continue;
    for (const c of n.children) {
      if (!c.leggy || c.hasJunction) continue;
      // Chuỗi nằm sát trục giữa và chạm đất là đuôi kéo lê, không phải chân.
      if (Math.abs(c.pos.x - center) < 0.05 * size && Math.abs(c.low.pos.x - center) < 0.05 * size) continue;
      legRoots.push(c);
    }
  }
  const inSubtree = (n: Node, rootNode: Node) => {
    for (let c: Node | null = n; c; c = c.parent) if (c === rootNode) return true;
    return false;
  };
  const inLeg = (n: Node) => legRoots.some((l) => inSubtree(n, l));
  /** Đi ngược lên tới khi gặp thân (nút có chân bên dưới): gốc của một phần phụ như cổ hay đuôi. */
  const appendage = (tip: Node): Node | null => {
    let cur = tip;
    while (cur.parent && !cur.parent.hasJunction && cur.parent !== body) cur = cur.parent;
    return cur === body || cur.hasJunction ? null : cur;
  };
  const free = all.filter((n) => !inLeg(n) && n !== body);
  const headTip = free.filter((n) => n.pos.y > ground + 0.25 * H).sort((a, b) => b.pos.z + 0.3 * b.pos.y - (a.pos.z + 0.3 * a.pos.y))[0];
  const neck = headTip ? appendage(headTip) : null;
  const tailTip = free.filter((n) => !neck || !inSubtree(n, neck)).sort((a, b) => a.pos.z - b.pos.z)[0];
  let tail = tailTip ? appendage(tailTip) : null;
  if (tail && (tail === neck || tail.pos.z - tailTip.pos.z < 0.1 * size)) tail = null;

  // ---- chuẩn bị xương cần điều khiển ----
  const bodyRest = restOf(body.o);
  if (!bodyRest) return null;
  const neckRest = neck ? restOf(neck.o) : null;
  const tailRest = tail ? restOf(tail.o) : null;
  interface Leg {
    root: Rest;
    knee: Rest | null;
    phase: number;
    /** 1 = cặp chân trước nhất, 0 = cặp sau cùng. */
    front: number;
  }
  const legs: Leg[] = [];
  for (const sideSign of [1, -1]) {
    const mine = legRoots.filter((l) => (l.low.pos.x - center >= 0 ? 1 : -1) === sideSign).sort((a, b) => b.pos.z - a.pos.z);
    mine.forEach((l, i) => {
      const r = restOf(l.o);
      if (!r) return;
      // Khớp "gối": xương cao nhất trên đường xuống bàn chân mà đã thấp hơn gốc chân khoảng 1/3 chiều dài chân.
      let kneeNode: Node | null = null;
      for (let c: Node | null = l.low; c && c !== l; c = c.parent) if (l.pos.y - c.pos.y > 0.3 * (l.pos.y - l.minY)) kneeNode = c;
      legs.push({
        root: r,
        knee: kneeNode ? restOf(kneeNode.o) : null,
        phase: ((i + (sideSign > 0 ? 0 : 1)) % 2) * Math.PI,
        front: mine.length > 1 ? 1 - i / (mine.length - 1) : 1,
      });
    });
  }

  const pivot = body.pos.y - ground;
  const halfWidth = Math.max(0.12 * size, ...legRoots.map((l) => Math.abs(l.low.pos.x - center)));
  const bodyHeight = legRoots.length ? legRoots.reduce((s, l) => s + l.pos.y, 0) / legRoots.length - ground : 0.5 * H;
  const length = Math.max(1e-4, maxZ - minZ);

  const baker = new Baker();
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const stepAmp = legs.length > 4 ? 0.3 : 0.42;

  const idle = baker.bake('proc_idle', 3.2, 12, true, (p) => {
    const b = Math.sin(p * Math.PI * 2);
    baker.set(bodyRest, euler([0.008 * b, 0, 0], q));
    baker.move(bodyRest, v.set(0, -0.008 * H * (1 + b), 0));
    baker.set(neckRest, euler([0.04 * Math.sin(p * Math.PI * 4), 0.12 * Math.sin(p * Math.PI * 2 + 0.8), 0], q));
    baker.set(tailRest, euler([0, 0.2 * Math.sin(p * Math.PI * 2 + 2), 0], q));
    for (const l of legs) {
      baker.set(l.root, q.identity());
      baker.set(l.knee, q.identity());
    }
  });

  const run = baker.bake('proc_run', legs.length > 4 ? 0.5 : 0.56, 32, true, (p) => {
    const th = p * Math.PI * 2;
    baker.set(bodyRest, euler([0.03 * Math.sin(th * 2), 0, 0.02 * Math.sin(th)], q));
    baker.move(bodyRest, v.set(0, 0.025 * H * Math.abs(Math.sin(th)), 0));
    baker.set(neckRest, euler([0.07 * Math.sin(th * 2 + 0.6), 0, 0], q));
    baker.set(tailRest, euler([0.05 * Math.sin(th * 2), 0.25 * Math.sin(th), 0], q));
    for (const l of legs) {
      const s = Math.sin(th + l.phase);
      baker.set(l.root, q.setFromAxisAngle(X, stepAmp * s));
      baker.set(l.knee, q.setFromAxisAngle(X, -0.5 * stepAmp * s));
    }
  });

  const attack = baker.bake('proc_attack', 0.6, 40, false, (p) => {
    const rear = key(p, [[0, 0], [0.3, -0.13], [0.5, 0.15], [0.7, 0.06], [1, 0]]);
    baker.set(bodyRest, euler([rear, 0, 0], q));
    baker.move(
      bodyRest,
      v.set(0, key(p, [[0, 0], [0.3, 0.03 * H], [0.5, -0.02 * H], [1, 0]]), key(p, [[0, 0], [0.3, -0.07 * length], [0.5, 0.18 * length], [0.72, 0.1 * length], [1, 0]])),
    );
    baker.set(neckRest, euler([key(p, [[0, 0], [0.3, -0.38], [0.5, 0.42], [0.7, 0.15], [1, 0]]), 0, 0], q));
    baker.set(tailRest, euler([key(p, [[0, 0], [0.3, -0.2], [0.5, 0.15], [1, 0]]), 0, 0], q));
    for (const l of legs) {
      // Chân trước vươn lên rồi bổ xuống; chân sau giữ nguyên chỗ (bù lại độ chồm của thân).
      const a = key(p, [[0, 0], [0.3, -0.55 * l.front], [0.5, 0.25 * l.front], [1, 0]]);
      baker.set(l.root, q.setFromAxisAngle(X, a - rear * (1 - l.front)));
      baker.set(l.knee, q.setFromAxisAngle(X, -0.4 * a));
    }
  });

  const death = baker.bake('proc_death', 1.2, 32, false, (p) => {
    // Khuỵu xuống rồi đổ nghiêng sang một bên.
    const roll = key(p, [[0, 0], [0.2, -0.08], [0.7, 1.4], [1, 1.4]]);
    const s = Math.sin(Math.max(0, roll));
    baker.set(bodyRest, euler([0, 0, roll], q));
    baker.move(bodyRest, v.set((bodyHeight - pivot) * s * 0.6, (halfWidth * 0.55 - pivot) * s - 0.06 * H * key(p, [[0, 0], [0.2, 1], [0.7, 0], [1, 0]]), 0));
    baker.set(neckRest, euler([key(p, [[0, 0], [0.2, 0.25], [0.7, -0.1], [1, 0.1]]), 0, key(p, [[0, 0], [0.7, -0.35], [1, -0.3]])], q));
    baker.set(tailRest, euler([0, 0, key(p, [[0, 0], [0.7, -0.3], [1, -0.25]])], q));
    for (const l of legs) {
      const dirSign = l.front > 0.5 ? -1 : 1;
      const curl = key(p, [[0, 0], [0.2, 0.2], [0.7, 0.35 * dirSign], [1, 0.25 * dirSign]]);
      baker.set(l.root, q.setFromAxisAngle(X, curl));
      baker.set(l.knee, q.setFromAxisAngle(X, -0.6 * curl));
    }
  });

  return { idle, run, attack, death };
}

// ============================================================ điểm vào

/** Trả về null nếu không nhận ra bộ xương nào dùng được. */
export function buildProceduralClips(root: THREE.Object3D, opt: MotionOptions = {}): ProcClips | null {
  const human = opt.rig === 'creature' ? null : locateHumanoid(root);
  if (human && (opt.rig === 'humanoid' || standsUpright(human))) return buildHumanoidClips(human, opt);
  return buildCreatureClips(root);
}
