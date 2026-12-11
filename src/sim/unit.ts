import { Vec, Team, UnitKind, Stats, LaneId, DamageType } from './types';
import type { ChampionDef } from './champions';

export interface BuffMods {
  ad?: number;
  ap?: number;
  adPct?: number;
  apPct?: number;
  armor?: number;
  mr?: number;
  asPct?: number;
  msPct?: number;
  lifesteal?: number;
  maxHp?: number;
  hpRegen?: number;
}

export interface Buff {
  id: string;
  src?: Unit | null;
  dur: number;
  t?: number; // thời gian còn lại (tự gán khi thêm)
  mods?: BuffMods;
  stun?: boolean;
  root?: boolean;
  slow?: number; // 0..1
  shield?: number;
  dmgReduce?: number; // 0..1
  dot?: { dps: number; type: DamageType };
  hot?: number; // hồi máu mỗi giây
  onExpire?: () => void;
  /** Khoá hiệu ứng hình ảnh để phần hiển thị vẽ. */
  fx?: 'stun' | 'root' | 'slow' | 'shield' | 'burn' | 'haste' | 'rage' | 'guard' | 'poison' | 'epic';
  /** Tên hiển thị trên HUD (nếu có). */
  label?: string;
  /** Số tầng cộng dồn (nội tại tích theo đòn đánh). */
  stacks?: number;
}

export interface Dash {
  tx: number;
  ty: number;
  speed: number;
  forced?: boolean;
  hitRadius?: number;
  hit?: Set<number>;
  /** Trả về true để dừng lướt tại chỗ. */
  onHit?: (u: Unit) => boolean | void;
  onEnd?: () => void;
}

export type Order =
  | { type: 'idle' }
  | { type: 'move'; dest: Vec }
  | { type: 'attackMove'; dest: Vec }
  | { type: 'attack'; target: Unit }
  | { type: 'cast'; slot: number; target: Unit };

export interface ChampionState {
  def: ChampionDef;
  level: number;
  xp: number;
  gold: number;
  totalGold: number;
  kills: number;
  deaths: number;
  assists: number;
  cs: number;
  skillPoints: number;
  ranks: number[]; // Q W E R
  cds: number[]; // thời gian hồi còn lại
  cdMax: number[];
  summonerCds: number[]; // D F
  items: string[];
  respawn: number;
  isBot: boolean;
  /** Tên người chơi đang điều khiển tướng này (null nếu là máy từ đầu trận). */
  player: string | null;
  lane: LaneId;
  recall: number; // > 0 nghĩa là đang biến về
  /** id tướng địch -> thời điểm gây sát thương gần nhất (để tính hỗ trợ). */
  damagers: Map<number, number>;
  /** Thời điểm cuối cùng tấn công tướng địch (để trụ đổi mục tiêu). */
  aggroUntil: number;
  killStreak: number;
  /** Số lần gục liên tiếp mà chưa hạ được ai: tiền thưởng cho kẻ hạ gục giảm dần. */
  deathStreak: number;
  /** Chuỗi hạ gục nhanh (đôi, ba...) và thời điểm hạ gục gần nhất. */
  multiKill: number;
  lastKillAt: number;
  /** id đồng minh -> thời điểm được hồi máu / che chắn / cường hoá gần nhất (để tính hỗ trợ). */
  helpers: Map<number, number>;
  /** Thời điểm gần nhất bị tướng địch gây sát thương. */
  hurtAt: number;
  /** Bộ đếm và thời điểm sẵn sàng trở lại của nội tại. */
  pCount: number;
  pReady: number;
  /** Tổng sát thương đã gây lên tướng địch và đã nhận từ mọi nguồn (thống kê). */
  dmgDealt: number;
  dmgTaken: number;
  /** Đã lấy mắt ở cửa hàng chưa (phụ kiện, không chiếm ô trang bị). */
  trinket: boolean;
  /** Thời gian hồi còn lại của mắt. */
  wardCd: number;
}

let nextUnitId = 1;
export function resetUnitIds() {
  nextUnitId = 1;
}

export class Unit {
  /** World gán lại id theo bộ đếm riêng của từng trận khi thêm đơn vị vào trận. */
  id = nextUnitId++;
  kind: UnitKind;
  team: Team;
  name: string;
  /** Loại con: id tướng, 'melee' | 'ranged' | 'siege' cho lính, loại quái... */
  sub: string;
  pos: Vec;
  prevPos: Vec;
  facing = 0;
  radius = 0.6;
  alive = true;
  /** Thời điểm chết (để phần hiển thị dựng hoạt ảnh rồi xoá). */
  diedAt = -1;
  ranged = false;

  base: Stats;
  stats: Stats;
  hp: number;
  mp: number;
  buffs: Buff[] = [];
  shield = 0;
  invulnerable = false;

  // Di chuyển
  path: Vec[] = [];
  pathT = 0; // đếm ngược tới lần tìm đường lại khi đuổi mục tiêu
  dash: Dash | null = null;
  moving = false;

  // Tấn công
  order: Order = { type: 'idle' };
  target: Unit | null = null;
  attackCd = 0;
  windup = 0;
  windupTarget: Unit | null = null;
  acquireT = 0;
  /** Vừa ra đòn / dùng chiêu: tới thời điểm này vẫn lộ diện dù đang đứng trong bụi cỏ. */
  revealUntil = 0;
  /** Chỗ tướng đang đứng gác khi không có lệnh: tự đánh kẻ địch tới gần nhưng không rời chỗ này quá xa. */
  guard: Vec | null = null;
  /** Đòn đánh kế tiếp được cường hoá. */
  empower: { until: number; fn: (target: Unit) => void } | null = null;
  /** Bộ đếm để phần hiển thị biết vừa có đòn đánh / chiêu. */
  attackSeq = 0;
  castSeq = 0;

  champ: ChampionState | null = null;

  // Lính
  lane: LaneId = 1;
  wp = 0;
  /** Lính đang bênh tướng nhà tới thời điểm này (rồi chọn lại mục tiêu). */
  helpUntil = 0;
  // Trụ
  tier = 0;
  /** Trụ bắn liên tiếp một tướng thì đau dần: id mục tiêu và số phát đã cộng dồn. */
  rampId = 0;
  ramp = 0;
  // Quái
  campId = -1;
  home: Vec | null = null;
  leashing = false;
  goldReward = 0;
  xpReward = 0;

  constructor(kind: UnitKind, team: Team, name: string, sub: string, pos: Vec, base: Stats) {
    this.kind = kind;
    this.team = team;
    this.name = name;
    this.sub = sub;
    this.pos = { x: pos.x, y: pos.y };
    this.prevPos = { x: pos.x, y: pos.y };
    this.base = base;
    this.stats = { ...base };
    this.hp = base.maxHp;
    this.mp = base.maxMp;
  }

  get isStructure() {
    return this.kind === 'tower' || this.kind === 'core';
  }
  get stunned() {
    for (const b of this.buffs) if (b.stun) return true;
    return false;
  }
  get rooted() {
    for (const b of this.buffs) if (b.root || b.stun) return true;
    return false;
  }
  hasBuff(id: string) {
    for (const b of this.buffs) if (b.id === id) return true;
    return false;
  }
  hpPct() {
    return this.hp / this.stats.maxHp;
  }
}
