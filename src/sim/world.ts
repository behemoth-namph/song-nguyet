// Lõi mô phỏng trận đấu: đơn vị, chiến đấu, lính, trụ, quái rừng, kinh nghiệm, vàng.
// Chạy theo bước cố định (TICK) và không đụng tới phần hiển thị.

import { Vec, Team, Stats, DamageType, LaneId, Element, BLUE, RED, NEUTRAL, dist, norm, clamp, distToSegment, Rng } from './types';
import { hypot, sin, cos, atan2 } from './dmath';
import { NavGrid } from './navgrid';
import { LANES, TOWER_SPOTS, CORE_POS, SPAWN_POS, CAMP_SPOTS, CampSpot, CampType, FOUNTAIN_RADIUS, laneDistance } from './map';
import { Unit, Buff, Dash, ChampionState } from './unit';
import { CHAMPION_BY_ID, ChampionDef, AbilityDef, CastTarget } from './champions';
import { ITEM_BY_ID, WARD, buyCheck, sellPrice } from './items';
import { Vision, SIGHT } from './vision';

export const TICK = 1 / 30;

export interface ProjVis {
  shape: 'orb' | 'arrow' | 'blade' | 'hook' | 'shard' | 'bolt';
  color: number;
  size: number;
  /** Hệ của hiệu ứng; bỏ trống thì lấy theo tướng bắn ra. */
  el?: Element;
  /** Chiêu chạy sát mặt đất (sóng chấn động, rễ gai) thay vì bay trên không. */
  ground?: boolean;
}

export interface Projectile {
  id: number;
  kind: 'linear' | 'homing';
  owner: Unit;
  team: Team;
  pos: Vec;
  dir: Vec;
  speed: number;
  remaining: number;
  radius: number;
  pierce: boolean;
  hits: 'units' | 'champions';
  hit: Set<number>;
  target: Unit | null;
  onHit: (t: Unit, p: Projectile) => void;
  onEnd?: (pos: Vec) => void;
  vis: ProjVis;
  dead: boolean;
}

export interface Area {
  id: number;
  owner: Unit;
  team: Team;
  pos: Vec;
  radius: number;
  delay: number;
  delayMax: number;
  duration: number;
  durationMax: number;
  interval: number;
  acc: number;
  affects: 'enemies' | 'allies';
  onTick: (targets: Unit[], a: Area) => void;
  onEnd?: (targets: Unit[], a: Area) => void;
  vis: { color: number; style: 'blast' | 'field' | 'heal' | 'storm'; el?: Element; power?: number };
  follow?: Unit;
  started: boolean;
  dead: boolean;
}

export type Fx =
  | { type: 'burst'; pos: Vec; radius: number; color: number; el?: Element; power?: number }
  | { type: 'ring'; pos: Vec; radius: number; color: number; el?: Element }
  | { type: 'bolt'; from: Vec; to: Vec; color: number; el?: Element }
  | { type: 'trail'; from: Vec; to: Vec; color: number; el?: Element }
  /** Đòn đánh thường trúng đích. */
  | { type: 'hit'; pos: Vec; color: number; el?: Element; heavy?: boolean }
  /** Tướng cận chiến vung vũ khí: `angle` là hướng đánh. */
  | { type: 'swing'; pos: Vec; angle: number; radius: number; color: number; el?: Element; heavy?: boolean }
  | { type: 'text'; pos: Vec; text: string; color: string; big?: boolean }
  | { type: 'levelup'; unit: Unit }
  | { type: 'announce'; text: string; tone: 'good' | 'bad' | 'neutral' }
  | { type: 'kill'; killer: string; victim: string; killerTeam: Team };

/** Mắt cắm trên bản đồ: cho đội chủ nhân tầm nhìn quanh nó, kể cả vào trong bụi cỏ. Kẻ địch không thấy mắt. */
export interface Ward {
  id: number;
  team: Team;
  owner: Unit;
  pos: Vec;
  /** Thời điểm cắm và thời điểm biến mất. */
  placedAt: number;
  until: number;
}

export interface HumanSlot {
  team: Team;
  /** Chỉ số trong đội (0..4). */
  slot: number;
  /** Tên người chơi, hiện trên đầu tướng và bảng điểm. */
  name?: string;
}

export interface WorldOptions {
  seed?: number;
  /** Id tướng của từng đội, 5 tướng mỗi đội. */
  picks: [string[], string[]];
  /** Mọi vị trí do người điều khiển. Phải giống nhau trên mọi máy trong cùng một trận. */
  humans?: HumanSlot[];
  /**
   * Vị trí của người chơi ở máy này: [đội, chỉ số trong đội], hoặc null nếu chỉ xem.
   * Chỉ ảnh hưởng tới hiệu ứng hiển thị (số sát thương, màu thông báo), không ảnh hưởng tới mô phỏng.
   */
  local?: [Team, number] | null;
  /** Cách viết gọn cho chơi một mình: humans = [vị trí này], local = vị trí này. */
  human?: [Team, number] | null;
  /** Tắt sương mù chiến tranh (mọi đội thấy hết bản đồ). Dùng cho công cụ thử nghiệm; mặc định là bật. */
  fog?: boolean;
  /**
   * Sân tập: bãi trống chỉ có các tướng, không công trình, không lính, không quái, không sương mù.
   * Màn chọn tướng dùng để cho tướng thi triển thử từng chiêu.
   */
  sandbox?: boolean;
}

/** Đường của từng vị trí trong đội: 1 giữa, 2 trên, 2 dưới. */
export const SLOT_LANES: LaneId[] = [1, 0, 2, 0, 2];

interface Camp {
  id: number;
  spot: CampSpot;
  units: Unit[];
  respawnAt: number;
  epic: boolean;
}

interface MonsterDef {
  name: string;
  count: number;
  hp: number;
  ad: number;
  as: number;
  range: number;
  armor: number;
  radius: number;
  gold: number;
  xp: number;
}

const MONSTERS: Record<CampType, MonsterDef> = {
  wolves: { name: 'Sói Đá', count: 3, hp: 480, ad: 22, as: 0.85, range: 1.3, armor: 5, radius: 0.55, gold: 30, xp: 55 },
  golems: { name: 'Thạch Quái', count: 2, hp: 900, ad: 34, as: 0.7, range: 1.4, armor: 15, radius: 0.8, gold: 48, xp: 85 },
  spirit: { name: 'Linh Thú', count: 1, hp: 1500, ad: 48, as: 0.75, range: 1.6, armor: 15, radius: 0.95, gold: 95, xp: 160 },
  moon_dragon: { name: 'Nguyệt Long', count: 1, hp: 5200, ad: 125, as: 0.65, range: 3.2, armor: 40, radius: 1.8, gold: 220, xp: 400 },
  star_tortoise: { name: 'Tinh Quy', count: 1, hp: 6800, ad: 95, as: 0.6, range: 2.8, armor: 60, radius: 2.0, gold: 220, xp: 400 },
};

const FIRST_WAVE = 12;
const WAVE_INTERVAL = 28;
const CAMP_FIRST = 40;
const CAMP_RESPAWN = 70;
const EPIC_FIRST = 180;
const EPIC_RESPAWN = 200;
const XP_RANGE = 16;
const PASSIVE_GOLD = 2.4;
/** Đủ mua hai mảnh ghép nhỏ ngay từ đầu trận. */
const START_GOLD = 650;
export const MAX_LEVEL = 18;
export const RECALL_TIME = 6;
export const TOWER_RANGE = 10;
export const SUMMONER_CD = [150, 120];
export const FLASH_RANGE = 5.5;
/** Tính lại tầm nhìn sau mỗi bấy nhiêu bước mô phỏng (3 bước = 0,1 giây). */
const VISION_EVERY = 3;
/** Ra đòn hay dùng chiêu từ trong bụi cỏ thì lộ diện thêm chừng này giây. */
const REVEAL_TIME = 1.2;

export const xpToNext = (level: number) => 190 + 75 * level;
const SOLO_SCORE: Record<string, number> = { mage: 6, assassin: 5, fighter: 4, marksman: 3, tank: 2, support: 1 };
const MULTI_KILL = ['Hạ gục đôi', 'Hạ gục ba', 'Hạ gục bốn', 'Quét sạch'];

function mkStats(p: Partial<Stats>): Stats {
  return {
    maxHp: 100, maxMp: 0, ad: 0, ap: 0, armor: 0, mr: 0, as: 1, range: 1.3, ms: 0,
    hpRegen: 0, mpRegen: 0, lifesteal: 0, haste: 0, ...p,
  };
}

export class World {
  time = 0;
  /** Số bước đã mô phỏng (dùng để đồng bộ lệnh khi chơi mạng). */
  tickNo = 0;
  readonly nav: NavGrid;
  readonly rng: Rng;
  units: Unit[] = [];
  champions: Unit[] = [];
  towers: Unit[] = [];
  cores: Unit[] = [];
  projectiles: Projectile[] = [];
  areas: Area[] = [];
  wards: Ward[] = [];
  /** Tầm nhìn của từng đội, tính lại mỗi VISION_EVERY bước. */
  readonly vision: Vision;
  /** Đang là sân tập (xem WorldOptions.sandbox). */
  readonly sandbox: boolean;
  /** Có sương mù chiến tranh không (xem WorldOptions.fog). */
  readonly fogOn: boolean;
  fx: Fx[] = [];
  human: Unit | null = null;
  winner: Team | null = null;
  teamKills = [0, 0];
  /** Hàm suy nghĩ của máy, được gắn từ ai.ts. */
  onThink: ((dt: number) => void) | null = null;
  /** Báo cho ai.ts khi một tướng đổi giữa người điều khiển và máy. */
  onBotChange: ((u: Unit, bot: boolean) => void) | null = null;

  private timers: { at: number; fn: () => void }[] = [];
  private nextId = 1;
  private nextUnitId = 1;
  private nextWave = FIRST_WAVE;
  private waveCount = 0;
  private camps: Camp[] = [];

  constructor(opts: WorldOptions) {
    this.rng = new Rng(opts.seed ?? 12345);
    this.sandbox = !!opts.sandbox;
    this.fogOn = opts.fog !== false && !this.sandbox;
    this.nav = new NavGrid(this.sandbox);
    this.vision = new Vision(this.nav);
    if (!this.sandbox) this.buildStructures();
    this.buildChampions(opts);
    this.camps = (this.sandbox ? [] : CAMP_SPOTS).map((spot, id) => {
      const epic = spot.type === 'moon_dragon' || spot.type === 'star_tortoise';
      return { id, spot, units: [], respawnAt: epic ? EPIC_FIRST : CAMP_FIRST, epic };
    });
    this.updateProtection();
    this.updateVision();
  }

  // ------------------------------------------------------------------ khởi tạo

  private add(u: Unit): Unit {
    // Id đếm riêng theo từng trận nên giống nhau ở mọi máy: lệnh gửi qua mạng trỏ đúng đơn vị
    u.id = this.nextUnitId++;
    this.units.push(u);
    return u;
  }

  private buildStructures() {
    for (const s of TOWER_SPOTS) {
      const t = new Unit(
        'tower', s.team, s.tier === 1 ? 'Trụ ngoài' : 'Trụ trong', 'tower', s.pos,
        mkStats({ maxHp: s.tier === 1 ? 3300 : 3900, ad: s.tier === 1 ? 155 : 185, armor: 50, mr: 50, as: 0.85, range: TOWER_RANGE }),
      );
      t.radius = 1.5;
      t.ranged = true;
      t.lane = s.lane;
      t.tier = s.tier;
      this.nav.setStructure(t.pos, t.radius, true);
      this.towers.push(this.add(t));
    }
    for (const team of [BLUE, RED]) {
      const c = new Unit('core', team, 'Tinh Hạch', 'core', CORE_POS[team], mkStats({ maxHp: 5000, armor: 40, mr: 40, hpRegen: 4 }));
      c.radius = 2.6;
      this.nav.setStructure(c.pos, c.radius, true);
      this.cores.push(this.add(c));
    }
  }

  private buildChampions(opts: WorldOptions) {
    // Người chơi đi đường theo vị trí ngồi trong đội (SLOT_LANES): vị trí 0 đi giữa, còn lại chia trên / dưới.
    // Máy thì chia các đường còn lại theo vai trò: tướng mạnh khi đi một mình (pháp sư, sát thủ, đấu sĩ) nhận đường giữa
    // và chỗ đứng đầu mỗi đường biên, đỡ đòn và hỗ trợ đi kèm — hỗ trợ đứng một mình một đường thì chỉ biết chịu trận.
    const humans: HumanSlot[] = opts.humans ?? (opts.human ? [{ team: opts.human[0], slot: opts.human[1] }] : []);
    const local = opts.local !== undefined ? opts.local : (opts.human ?? null);
    for (const team of [0, 1] as const) {
      const picks = opts.picks[team];
      const lanes: LaneId[] = picks.map((_, i) => SLOT_LANES[i % SLOT_LANES.length]);
      const botSlots = picks.map((_, i) => i).filter((i) => !humans.some((h) => h.team === team && h.slot === i));
      const freeLanes = botSlots.map((i) => lanes[i]);
      const solo = (i: number) => SOLO_SCORE[CHAMPION_BY_ID[picks[i]]?.build ?? 'support'] ?? 0;
      [...botSlots].sort((a, b) => solo(b) - solo(a) || a - b).forEach((slot, k) => (lanes[slot] = freeLanes[k]));
      picks.forEach((id, i) => {
        const def = CHAMPION_BY_ID[id];
        if (!def) throw new Error('Không có tướng: ' + id);
        const owner = humans.find((h) => h.team === team && h.slot === i);
        const isHuman = !!owner;
        const lane = lanes[i];
        const sp = SPAWN_POS[team];
        const ang = (i / picks.length) * Math.PI * 2;
        const pos = { x: sp.x + cos(ang) * 2.5, y: sp.y + sin(ang) * 2.5 };
        const u = new Unit('champion', team, def.name, def.id, pos, mkStats({}));
        u.radius = 0.7;
        u.ranged = def.ranged;
        u.facing = team === BLUE ? 0 : Math.PI;
        u.champ = {
          def, level: 1, xp: 0, gold: START_GOLD, totalGold: START_GOLD, kills: 0, deaths: 0, assists: 0, cs: 0,
          skillPoints: 1, ranks: [0, 0, 0, 0], cds: [0, 0, 0, 0], cdMax: [1, 1, 1, 1], summonerCds: [0, 0],
          items: [], respawn: 0, isBot: !isHuman, player: owner?.name ?? null, lane, recall: 0, damagers: new Map(), aggroUntil: 0, killStreak: 0,
          deathStreak: 0, multiKill: 0, lastKillAt: -100, helpers: new Map(), hurtAt: -100, pCount: 0, pReady: 0, dmgDealt: 0, dmgTaken: 0,
          trinket: false, wardCd: 0,
        };
        this.refreshChampion(u, true);
        if (local && local[0] === team && local[1] === i) this.human = u;
        if (!isHuman) this.autoLevel(u);
        this.champions.push(this.add(u));
      });
    }
  }

  /** Tính lại chỉ số gốc của tướng theo cấp và trang bị. */
  refreshChampion(u: Unit, full = false) {
    const c = u.champ!;
    const d = c.def;
    const L = c.level - 1;
    const it = { ad: 0, ap: 0, hp: 0, mp: 0, armor: 0, mr: 0, asPct: 0, ms: 0, lifesteal: 0, haste: 0, hpRegen: 0, mpRegen: 0 };
    for (const id of c.items) {
      const item = ITEM_BY_ID[id];
      for (const k of Object.keys(it) as (keyof typeof it)[]) it[k] += (item[k] as number | undefined) ?? 0;
    }
    const oldHp = u.base.maxHp;
    const oldMp = u.base.maxMp;
    u.base = {
      maxHp: d.hp[0] + d.hp[1] * L + it.hp,
      maxMp: d.mp[0] + d.mp[1] * L + it.mp,
      ad: d.ad[0] + d.ad[1] * L + it.ad,
      ap: it.ap,
      armor: d.armor[0] + d.armor[1] * L + it.armor,
      mr: d.mr[0] + d.mr[1] * L + it.mr,
      as: d.as[0] * (1 + d.as[1] * L + it.asPct),
      range: d.range,
      ms: d.ms + it.ms,
      hpRegen: d.hpRegen + 0.12 * L + it.hpRegen,
      mpRegen: d.mpRegen + 0.08 * L + it.mpRegen,
      lifesteal: it.lifesteal,
      haste: it.haste,
    };
    if (full) {
      u.hp = u.base.maxHp;
      u.mp = u.base.maxMp;
    } else if (u.alive) {
      u.hp += Math.max(0, u.base.maxHp - oldHp);
      u.mp += Math.max(0, u.base.maxMp - oldMp);
    }
    this.recompute(u);
  }

  // ------------------------------------------------------------------ tiện ích

  /** Tên hiển thị của một đơn vị: kèm tên người chơi nếu có người điều khiển. */
  label(u: Unit): string {
    return u.champ?.player ? `${u.champ.player} (${u.name})` : u.name;
  }

  /** Chuyển một tướng giữa người điều khiển và máy (khi người chơi rời trận hoặc vào lại). */
  setBot(u: Unit, bot: boolean) {
    const c = u.champ;
    if (!c || c.isBot === bot) return;
    c.isBot = bot;
    if (bot) this.autoLevel(u);
    if (this.onBotChange) this.onBotChange(u, bot);
  }

  /**
   * Mã băm trạng thái trận. Khi chơi mạng, mọi máy phải ra cùng một số ở cùng một bước;
   * nếu khác nghĩa là các máy đã lệch nhau.
   */
  hash(): number {
    const dv = new DataView(new ArrayBuffer(8));
    let h = 0x811c9dc5;
    const mix = (v: number) => {
      dv.setFloat64(0, v, true);
      h = Math.imul(h ^ dv.getUint32(0, true), 0x01000193);
      h = Math.imul(h ^ dv.getUint32(4, true), 0x01000193);
    };
    mix(this.tickNo);
    mix(this.rng.state);
    mix(this.units.length);
    for (const u of this.units) {
      mix(u.id);
      mix(u.pos.x);
      mix(u.pos.y);
      mix(u.hp);
      mix(u.mp);
      if (u.champ) {
        mix(u.champ.gold);
        mix(u.champ.xp);
        mix(u.champ.level);
      }
    }
    mix(this.projectiles.length);
    for (const p of this.projectiles) {
      mix(p.pos.x);
      mix(p.pos.y);
    }
    mix(this.wards.length);
    for (const wd of this.wards) {
      mix(wd.pos.x);
      mix(wd.pos.y);
      mix(wd.until);
    }
    return h >>> 0;
  }

  /**
   * Sân tập: xoá mọi thứ đang diễn ra (đường đạn, vùng phép, hiệu ứng hẹn giờ, mắt) và đưa mọi tướng về trạng thái
   * nguyên vẹn, đầy máu, chiêu đã hồi, để diễn lại một chiêu từ đầu.
   */
  restore() {
    this.timers.length = 0;
    this.projectiles.length = 0;
    this.areas.length = 0;
    this.wards.length = 0;
    this.fx.length = 0;
    for (const u of this.units) {
      u.buffs.length = 0;
      u.shield = 0;
      u.dash = null;
      u.path.length = 0;
      u.order = { type: 'idle' };
      u.target = null;
      u.guard = null;
      u.windup = 0;
      u.windupTarget = null;
      u.attackCd = 0;
      u.empower = null;
      u.revealUntil = 0;
      u.moving = false;
      u.invulnerable = false;
      const c = u.champ;
      if (c) {
        u.alive = true;
        u.diedAt = -1;
        c.respawn = 0;
        c.recall = 0;
        c.pCount = 0;
        c.pReady = 0;
        c.wardCd = 0;
        c.damagers.clear();
        c.helpers.clear();
        for (let s = 0; s < c.cds.length; s++) c.cds[s] = 0;
        for (let s = 0; s < c.summonerCds.length; s++) c.summonerCds[s] = 0;
      }
      this.recompute(u);
      u.hp = u.stats.maxHp;
      u.mp = u.stats.maxMp;
    }
  }

  after(delay: number, fn: () => void) {
    this.timers.push({ at: this.time + delay, fn });
  }

  /** Hệ hiệu ứng của một đơn vị (theo tướng; đơn vị khác dùng hệ chung). */
  elementOf(u: Unit | null): Element {
    return u?.champ?.def.element ?? 'light';
  }

  /** Vụ nổ / đòn diện rộng tại một điểm. `power` 2 = chiêu cuối (to hơn, rung màn hình). Chỉ là hình ảnh. */
  burst(src: Unit | null, pos: Vec, radius: number, color: number, power = 1) {
    this.fx.push({ type: 'burst', pos, radius, color, el: this.elementOf(src), power });
  }

  /** Tia nối hai điểm (sét, dây leo, tia hồi máu). Chỉ là hình ảnh. */
  bolt(src: Unit | null, from: Vec, to: Vec, color: number) {
    this.fx.push({ type: 'bolt', from, to, color, el: this.elementOf(src) });
  }

  /** Vòng sáng báo hiệu tại một điểm. Chỉ là hình ảnh. */
  ringFx(src: Unit | null, pos: Vec, radius: number, color: number) {
    this.fx.push({ type: 'ring', pos, radius, color, el: this.elementOf(src) });
  }

  isEnemy(team: Team, u: Unit) {
    return u.team !== team;
  }

  valid(t: Unit | null): t is Unit {
    return !!t && t.alive && !t.invulnerable;
  }

  // ------------------------------------------------------------------ tầm nhìn

  /** Tầm nhìn của một đơn vị. */
  sightOf(u: Unit): number {
    return u.kind === 'champion' ? SIGHT.champion : u.kind === 'minion' ? SIGHT.minion : u.kind === 'tower' ? SIGHT.tower : u.kind === 'core' ? SIGHT.core : 0;
  }

  /** Gộp tầm nhìn của mọi tướng, lính, công trình và mắt còn sống vào lưới của từng đội. */
  private updateVision() {
    const v = this.vision;
    v.begin();
    for (const u of this.units) {
      if (!u.alive || u.team === NEUTRAL) continue;
      v.add(u.team, u.pos, this.sightOf(u));
      // Trụ soi được cả bụi cỏ nằm trong tầm bắn của nó, để không ai núp sát chân trụ mà trụ không bắn được
      if (u.kind === 'tower') v.add(u.team, u.pos, TOWER_RANGE, true);
    }
    // Ngoài tầm trụ thì chỉ có mắt mới soi được vào trong bụi cỏ
    for (const wd of this.wards) v.add(wd.team, wd.pos, SIGHT.ward, true);
  }

  /**
   * Đội `team` có đang nhìn thấy đơn vị `t` không. Đồng đội và công trình thì luôn thấy.
   * Kẻ địch chỉ thấy khi đứng trong vùng sáng của đội; đứng trong bụi cỏ thì chỉ lộ với kẻ ở cùng bụi (hoặc mắt),
   * trừ khi vừa ra đòn.
   */
  sees(team: Team, t: Unit): boolean {
    if (t.team === team || t.isStructure || !this.fogOn) return true;
    if (team !== BLUE && team !== RED) return true;
    const c = Vision.cell(t.pos);
    const v = this.vision;
    return v.lit[team][c] === 1 || (t.revealUntil > this.time && v.reach[team][c] === 1);
  }

  /** Đội `team` có đang soi sáng điểm này không (dùng cho hiệu ứng, đường đạn, vùng phép). */
  seesPoint(team: Team, p: Vec): boolean {
    if ((team !== BLUE && team !== RED) || !this.fogOn) return true;
    return this.vision.reach[team][Vision.cell(p)] === 1;
  }

  /** Đơn vị `u` có nhắm được `t` không: còn sống, không bất khả xâm phạm và đội của `u` đang thấy nó. */
  canTarget(u: Unit, t: Unit | null): t is Unit {
    return !!t && t.alive && !t.invulnerable && this.sees(u.team, t);
  }

  /** Cắm mắt tại `point` (kéo về trong tầm cắm). Trả về lý do nếu không cắm được. */
  placeWard(u: Unit, point: Vec): string | null {
    const c = u.champ!;
    if (!c.trinket) return 'Chưa có mắt: lấy ở cửa hàng, giá 0 vàng';
    if (!u.alive) return 'Đang chờ hồi sinh';
    if (c.wardCd > 0) return 'Mắt chưa hồi';
    if (u.stunned) return 'Đang bị khống chế';
    const dir = norm(point.x - u.pos.x, point.y - u.pos.y);
    const d = Math.min(WARD.range, dist(u.pos, point));
    const pos = this.nav.nearestFree({ x: clamp(u.pos.x + dir.x * d, 1, this.nav.w - 1), y: clamp(u.pos.y + dir.y * d, 1, this.nav.h - 1) }, 4);
    // Giữ tối đa WARD.max mắt: mắt cũ nhất nhường chỗ
    let mine = 0;
    for (const wd of this.wards) if (wd.owner === u) mine++;
    if (mine >= WARD.max) this.wards.splice(this.wards.findIndex((wd) => wd.owner === u), 1);
    this.wards.push({ id: this.nextId++, team: u.team, owner: u, pos, placedAt: this.time, until: this.time + WARD.life });
    c.wardCd = WARD.cd;
    c.recall = 0;
    this.updateVision();
    return null;
  }

  enemiesIn(team: Team, pos: Vec, r: number, champsOnly = false, structures = false): Unit[] {
    const out: Unit[] = [];
    for (const u of this.units) {
      if (!u.alive || u.team === team || u.invulnerable) continue;
      if (champsOnly && u.kind !== 'champion') continue;
      if (!structures && u.isStructure) continue;
      const rr = r + u.radius;
      const dx = u.pos.x - pos.x;
      const dy = u.pos.y - pos.y;
      if (dx * dx + dy * dy <= rr * rr) out.push(u);
    }
    return out;
  }

  alliesIn(team: Team, pos: Vec, r: number, champsOnly = false): Unit[] {
    const out: Unit[] = [];
    for (const u of this.units) {
      if (!u.alive || u.team !== team || u.isStructure) continue;
      if (champsOnly && u.kind !== 'champion') continue;
      const rr = r + u.radius;
      const dx = u.pos.x - pos.x;
      const dy = u.pos.y - pos.y;
      if (dx * dx + dy * dy <= rr * rr) out.push(u);
    }
    return out;
  }

  nearestEnemy(u: Unit, r: number, filter?: (t: Unit) => boolean): Unit | null {
    let best: Unit | null = null;
    let bestD = Infinity;
    for (const t of this.units) {
      if (!t.alive || t.team === u.team || t.invulnerable) continue;
      if (t.team === NEUTRAL && u.kind !== 'champion') continue;
      if (filter && !filter(t)) continue;
      const d = dist(u.pos, t.pos) - t.radius;
      if (d <= r && d < bestD && this.sees(u.team, t)) {
        bestD = d;
        best = t;
      }
    }
    return best;
  }

  private text(src: Unit | null, tgt: Unit, text: string, color: string, big = false) {
    if (!this.human) return;
    if (src !== this.human && tgt !== this.human) return;
    this.fx.push({ type: 'text', pos: { x: tgt.pos.x, y: tgt.pos.y }, text, color, big });
  }

  // ------------------------------------------------------------------ chỉ số & hiệu ứng

  recompute(u: Unit) {
    const b = u.base;
    const s = u.stats;
    let ad = 0, ap = 0, adPct = 0, apPct = 0, armor = 0, mr = 0, asPct = 0, msUp = 0, ls = 0, slow = 0, shield = 0, regen = 0, hp = 0;
    for (const bf of u.buffs) {
      const m = bf.mods;
      if (m) {
        ad += m.ad ?? 0;
        ap += m.ap ?? 0;
        adPct += m.adPct ?? 0;
        apPct += m.apPct ?? 0;
        armor += m.armor ?? 0;
        mr += m.mr ?? 0;
        asPct += m.asPct ?? 0;
        msUp += m.msPct ?? 0;
        ls += m.lifesteal ?? 0;
        regen += m.hpRegen ?? 0;
        hp += m.maxHp ?? 0;
      }
      if (bf.slow && bf.slow > slow) slow = bf.slow;
      if (bf.shield) shield += bf.shield;
    }
    s.maxHp = b.maxHp + hp;
    s.maxMp = b.maxMp;
    s.ad = (b.ad + ad) * (1 + adPct);
    s.ap = (b.ap + ap) * (1 + apPct);
    s.armor = b.armor + armor;
    s.mr = b.mr + mr;
    s.as = Math.min(2.5, b.as * (1 + asPct));
    s.range = b.range;
    s.ms = Math.max(1.2, b.ms * (1 + msUp) * (1 - slow));
    s.hpRegen = b.hpRegen + regen;
    s.mpRegen = b.mpRegen;
    s.lifesteal = b.lifesteal + ls;
    s.haste = b.haste;
    u.shield = shield;
    if (u.hp > s.maxHp) u.hp = s.maxHp;
  }

  addBuff(tgt: Unit, buff: Buff) {
    if (!tgt.alive) return;
    if (tgt.isStructure) return;
    // Quái lớn không bị khống chế cứng
    if (tgt.kind === 'monster' && tgt.radius > 1.5 && (buff.stun || buff.root)) return;
    buff.t = buff.dur;
    this.creditHelp(buff.src ?? null, tgt);
    const i = tgt.buffs.findIndex((b) => b.id === buff.id && b.src === buff.src);
    if (i >= 0) tgt.buffs[i] = buff;
    else tgt.buffs.push(buff);
    if (buff.stun) {
      tgt.windup = 0;
      if (tgt.champ) tgt.champ.recall = 0;
      if (tgt.dash && !tgt.dash.forced) tgt.dash = null;
    }
    this.recompute(tgt);
  }

  removeBuff(tgt: Unit, id: string) {
    const n = tgt.buffs.length;
    tgt.buffs = tgt.buffs.filter((b) => b.id !== id);
    if (tgt.buffs.length !== n) this.recompute(tgt);
  }

  private updateBuffs(u: Unit, dt: number) {
    if (u.buffs.length === 0) return;
    let changed = false;
    for (let i = u.buffs.length - 1; i >= 0; i--) {
      const b = u.buffs[i];
      b.t = (b.t ?? b.dur) - dt;
      if (b.dot) this.damage(b.src ?? null, u, b.dot.dps * dt, b.dot.type, false, true);
      if (!u.alive) return;
      if (b.hot) u.hp = Math.min(u.stats.maxHp, u.hp + b.hot * dt);
      const shieldGone = b.shield !== undefined && b.shield <= 0 && !b.mods && !b.dmgReduce;
      if (b.t <= 0 || shieldGone) {
        u.buffs.splice(i, 1);
        changed = true;
        if (b.t <= 0 && b.onExpire) b.onExpire();
      }
    }
    if (changed && u.alive) this.recompute(u);
  }

  // ------------------------------------------------------------------ sát thương

  damage(src: Unit | null, tgt: Unit, amount: number, type: DamageType, basic = false, silent = false): number {
    if (!tgt.alive || tgt.invulnerable || amount <= 0) return 0;
    let dmg = amount;
    if (type === 'physical') dmg *= 100 / (100 + Math.max(0, tgt.stats.armor));
    else if (type === 'magic') dmg *= 100 / (100 + Math.max(0, tgt.stats.mr));
    for (const b of tgt.buffs) if (b.dmgReduce) dmg *= 1 - b.dmgReduce;
    // Trụ được gia cố trong 4 phút đầu (giảm 40% sát thương), để một đường bỏ trống không mất trụ ngay từ mấy đợt lính đầu
    if (tgt.kind === 'tower' && this.time < 240) dmg *= 0.6;
    // Công trình xuống cấp dần sau phút 30: mỗi phút chịu thêm 4% sát thương (tối đa +60%)
    if (tgt.isStructure && this.time > 1800) dmg *= 1 + Math.min(0.6, (this.time / 60 - 30) * 0.04);
    // Lính đánh tướng chỉ còn một nửa sức, bù lại đánh công trình mạnh hơn để nhịp đẩy trụ không chậm đi
    if (src && src.kind === 'minion') {
      if (tgt.kind === 'champion') dmg *= 0.5;
      else if (tgt.isStructure) dmg *= 1.3;
    }
    const passive = src && src.champ ? src.champ.def.passive : null;
    if (passive && passive.amp && !tgt.isStructure) dmg *= passive.amp(this, src!, tgt);

    const dealt = dmg;
    if (tgt.shield > 0) {
      for (const b of tgt.buffs) {
        if (!b.shield || b.shield <= 0) continue;
        const take = Math.min(b.shield, dmg);
        b.shield -= take;
        dmg -= take;
        if (dmg <= 0) break;
      }
      this.recompute(tgt);
    }
    tgt.hp -= dmg;
    if (tgt.champ) tgt.champ.dmgTaken += dealt;

    if (src) {
      if (src.champ && tgt.champ) {
        src.champ.dmgDealt += dealt;
        tgt.champ.damagers.set(src.id, this.time);
        tgt.champ.hurtAt = this.time;
        src.champ.aggroUntil = this.time + 2.5;
        if (basic) this.callForHelp(tgt, src);
      }
      if (tgt.kind === 'monster' && !tgt.leashing && src.alive) this.aggroCamp(tgt, src);
      if (basic && src.stats.lifesteal > 0 && !tgt.isStructure && src.alive) {
        src.hp = Math.min(src.stats.maxHp, src.hp + dealt * src.stats.lifesteal);
      }
    }
    if (tgt.champ && tgt.champ.recall > 0) tgt.champ.recall = 0;
    if (!silent && dealt >= 1) {
      this.text(src, tgt, String(Math.round(dealt)), type === 'magic' ? '#c9a0ff' : type === 'true' ? '#ffffff' : '#ffb070');
    }
    if (tgt.hp <= 0) {
      this.kill(tgt, src);
      return dealt;
    }
    if (tgt.champ) {
      const mine = tgt.champ.def.passive;
      if (mine.onHurt) mine.onHurt(this, tgt);
    }
    // Nội tại kích hoạt khi chiêu trúng đích; khoá lại để sát thương do chính nội tại gây ra không tự kích hoạt lần nữa
    if (passive && passive.onSpellHit && !basic && !silent && !this.inPassive && !tgt.isStructure && src!.alive) {
      this.inPassive = true;
      passive.onSpellHit(this, src!, tgt);
      this.inPassive = false;
    }
    return dealt;
  }

  private inPassive = false;

  /** Ghi nhận `src` vừa giúp `tgt` (hồi máu, che chắn, cường hoá) để tính hỗ trợ nếu `tgt` hạ được tướng địch ngay sau đó. */
  private creditHelp(src: Unit | null, tgt: Unit) {
    if (src && src !== tgt && src.champ && tgt.champ && src.team === tgt.team) tgt.champ.helpers.set(src.id, this.time);
  }

  /** Lính quanh đó quay sang đánh tướng địch vừa ra đòn vào tướng nhà. */
  private callForHelp(victim: Unit, attacker: Unit) {
    for (const m of this.units) {
      if (m.kind !== 'minion' || !m.alive || m.team !== victim.team || m.target === attacker) continue;
      if (dist(m.pos, attacker.pos) > 7 || dist(m.pos, victim.pos) > 10) continue;
      if (!this.sees(m.team, attacker)) continue;
      m.target = attacker;
      m.windup = 0;
      m.path.length = 0;
      m.helpUntil = this.time + 2;
    }
  }

  heal(src: Unit | null, tgt: Unit, amount: number) {
    if (!tgt.alive || amount <= 0) return;
    this.creditHelp(src, tgt);
    const before = tgt.hp;
    tgt.hp = Math.min(tgt.stats.maxHp, tgt.hp + amount);
    const got = tgt.hp - before;
    if (got >= 1) this.text(src, tgt, '+' + Math.round(got), '#7dff9a');
  }

  private aggroCamp(m: Unit, src: Unit) {
    const camp = this.camps[m.campId];
    if (!camp) return;
    for (const u of camp.units) if (u.alive && !u.leashing && !this.valid(u.target)) u.target = src;
  }

  private kill(tgt: Unit, src: Unit | null) {
    tgt.alive = false;
    tgt.hp = 0;
    tgt.diedAt = this.time;
    tgt.buffs.length = 0;
    tgt.shield = 0;
    tgt.dash = null;
    tgt.path.length = 0;
    tgt.order = { type: 'idle' };
    tgt.target = null;
    tgt.windup = 0;
    tgt.moving = false;

    let killer: Unit | null = src && src.champ ? src : null;
    if (!killer && tgt.champ) {
      let latest = -Infinity;
      for (const [id, t] of tgt.champ.damagers) {
        if (this.time - t <= 10 && t > latest) {
          const k = this.champions.find((c) => c.id === id);
          if (k) {
            killer = k;
            latest = t;
          }
        }
      }
    }

    if (tgt.kind === 'minion' || tgt.kind === 'monster') {
      const xpTeam: Team | null = tgt.kind === 'minion' ? (tgt.team === BLUE ? RED : BLUE) : killer ? killer.team : null;
      if (xpTeam !== null) this.shareXp(xpTeam, tgt.pos, tgt.xpReward, killer);
      if (killer) {
        this.giveGold(killer, tgt.goldReward, true);
        killer.champ!.cs++;
        // Tướng hỗ trợ đứng gần được chia nửa số vàng (người hạ vẫn nhận đủ), để đi cùng đường không bị đói vàng
        for (const a of this.champions) {
          if (a === killer || !a.alive || a.team !== killer.team || a.champ!.def.build !== 'support') continue;
          if (dist(a.pos, tgt.pos) <= XP_RANGE) this.giveGold(a, tgt.goldReward * 0.5, true);
        }
      }
      if (tgt.kind === 'monster') this.onMonsterDeath(tgt, killer ?? src);
    } else if (tgt.kind === 'tower') {
      this.nav.setStructure(tgt.pos, tgt.radius, false);
      const enemy: Team = tgt.team === BLUE ? RED : BLUE;
      for (const c of this.champions) if (c.team === enemy) this.giveGold(c, 150, c === killer);
      if (killer) this.giveGold(killer, 100, true);
      this.announce(`${tgt.team === BLUE ? 'Bình Minh' : 'Hoàng Hôn'} mất một ${tgt.name.toLowerCase()}!`, tgt.team);
      this.updateProtection();
    } else if (tgt.kind === 'core') {
      this.winner = tgt.team === BLUE ? RED : BLUE;
    } else if (tgt.champ) {
      const c = tgt.champ;
      const ended = c.killStreak;
      c.deaths++;
      c.killStreak = 0;
      c.multiKill = 0;
      c.recall = 0;
      // Càng về cuối trận chờ hồi sinh càng lâu (tối đa +60% ở phút 45), để thắng một pha giao tranh là đủ kết thúc trận
      c.respawn = (5 + c.level * 2) * (1 + clamp((this.time / 60 - 20) / 25, 0, 1) * 0.6);
      const enemy: Team = tgt.team === BLUE ? RED : BLUE;
      this.teamKills[enemy]++;
      let headline = '';
      const credited: Unit[] = [];
      if (killer) {
        const k = killer.champ!;
        k.kills++;
        k.killStreak++;
        k.deathStreak = 0;
        k.multiKill = this.time - k.lastKillAt <= 10 ? k.multiKill + 1 : 1;
        k.lastKillAt = this.time;
        // Tiền thưởng: hạ kẻ đang có chuỗi hạ gục thì được nhiều hơn, hạ kẻ gục liên tục thì ít dần
        let bounty = 300;
        if (ended >= 3) bounty += Math.min(400, (ended - 2) * 100);
        else if (c.deathStreak >= 2) bounty = Math.max(140, 300 - (c.deathStreak - 1) * 55);
        const kn = this.label(killer);
        if (ended >= 3) headline = `${kn} chấm dứt chuỗi ${ended} mạng của ${this.label(tgt)}!`;
        else if (k.killStreak === 3) headline = `${kn} đang vào guồng!`;
        else if (k.killStreak === 5) headline = `${kn} áp đảo chiến trường!`;
        else if (k.killStreak >= 7) headline = `${kn} là huyền thoại dưới trăng!`;
        if (k.multiKill >= 2) headline = `${kn}: ${MULTI_KILL[Math.min(MULTI_KILL.length - 1, k.multiKill - 2)]}!`;
        if (!this.firstBlood) {
          this.firstBlood = true;
          bounty += 100;
          headline = `Chiến công đầu! ${kn} hạ ${this.label(tgt)}`;
        }
        this.giveGold(killer, bounty, true);
        credited.push(killer);
      }
      for (const [id, t] of c.damagers) {
        if (this.time - t > 10 || (killer && id === killer.id)) continue;
        const a = this.champions.find((x) => x.id === id);
        if (a) credited.push(a);
      }
      // Người vừa hồi máu / che chắn cho những ai góp công cũng được tính hỗ trợ
      for (let i = 0, n = credited.length; i < n; i++) {
        for (const [id, t] of credited[i].champ!.helpers) {
          if (this.time - t > 10) continue;
          const a = this.champions.find((x) => x.id === id);
          if (a && !credited.includes(a)) credited.push(a);
        }
      }
      for (const a of credited) {
        if (a !== killer) {
          a.champ!.assists++;
          // Tướng hỗ trợ sống nhờ tiền hỗ trợ nên được nhiều hơn
          this.giveGold(a, a.champ!.def.build === 'support' ? 195 : 130, a === this.human);
        }
        const p = a.champ!.def.passive;
        if (a.alive && p.onTakedown) p.onTakedown(this, a);
      }
      c.deathStreak++;
      c.damagers.clear();
      this.shareXp(enemy, tgt.pos, 110 + 38 * c.level, killer);
      this.fx.push({ type: 'kill', killer: killer ? this.label(killer) : src ? src.name : 'Trận địa', victim: this.label(tgt), killerTeam: enemy });
      if (this.champions.every((x) => x.team !== tgt.team || !x.alive)) headline = `${tgt.team === BLUE ? 'Bình Minh' : 'Hoàng Hôn'} bị hạ toàn đội!`;
      if (headline) this.announce(headline, tgt.team);
    }
  }

  private firstBlood = false;

  private announce(text: string, lostTeam: Team | null) {
    const mine = this.human ? this.human.team : BLUE;
    const tone = lostTeam === null ? 'neutral' : lostTeam === mine ? 'bad' : 'good';
    this.fx.push({ type: 'announce', text, tone });
  }

  private shareXp(team: Team, pos: Vec, xp: number, killer: Unit | null) {
    const near = this.champions.filter((c) => c.alive && c.team === team && (dist(c.pos, pos) <= XP_RANGE || c === killer));
    if (near.length === 0) return;
    const each = near.length === 1 ? xp : (xp * 1.3) / near.length;
    for (const c of near) this.addXp(c, each);
  }

  addXp(u: Unit, xp: number) {
    const c = u.champ!;
    if (c.level >= MAX_LEVEL) return;
    c.xp += xp;
    while (c.level < MAX_LEVEL && c.xp >= xpToNext(c.level)) {
      c.xp -= xpToNext(c.level);
      c.level++;
      c.skillPoints++;
      this.refreshChampion(u);
      this.fx.push({ type: 'levelup', unit: u });
      if (c.isBot) this.autoLevel(u);
    }
    if (c.level >= MAX_LEVEL) c.xp = 0;
  }

  giveGold(u: Unit, gold: number, show = false) {
    const c = u.champ!;
    c.gold += gold;
    c.totalGold += gold;
    if (show && u === this.human) this.fx.push({ type: 'text', pos: { ...u.pos }, text: `+${Math.round(gold)}`, color: '#ffd84a' });
  }

  // ------------------------------------------------------------------ kỹ năng

  canRank(u: Unit, slot: number): boolean {
    const c = u.champ!;
    if (c.skillPoints <= 0) return false;
    const r = c.ranks[slot];
    if (slot === 3) return r < 3 && c.level >= [6, 11, 16][r];
    return r < 5 && r < Math.ceil(c.level / 2);
  }

  levelUp(u: Unit, slot: number): boolean {
    if (!this.canRank(u, slot)) return false;
    u.champ!.ranks[slot]++;
    u.champ!.skillPoints--;
    return true;
  }

  autoLevel(u: Unit) {
    const c = u.champ!;
    const prio = c.def.skillOrder;
    let guard = 0;
    while (c.skillPoints > 0 && guard++ < 20) {
      if (this.levelUp(u, 3)) continue;
      const unranked = [0, 1, 2].find((s) => c.ranks[s] === 0 && this.canRank(u, s));
      if (unranked !== undefined && c.level <= 3) {
        this.levelUp(u, prio.find((s) => c.ranks[s] === 0) ?? unranked);
        continue;
      }
      const pick = prio.find((s) => this.canRank(u, s));
      if (pick === undefined) break;
      this.levelUp(u, pick);
    }
  }

  abilityCost(u: Unit, slot: number): number {
    const c = u.champ!;
    const def = c.def.abilities[slot];
    return def.cost[Math.max(0, c.ranks[slot] - 1)] ?? 0;
  }

  /** Lý do không dùng được chiêu, hoặc null nếu dùng được. */
  castBlock(u: Unit, slot: number): string | null {
    const c = u.champ!;
    if (!u.alive) return 'Đang chờ hồi sinh';
    if (c.ranks[slot] <= 0) return 'Chưa học chiêu này';
    if (c.cds[slot] > 0) return 'Chiêu chưa hồi';
    if (u.mp < this.abilityCost(u, slot)) return 'Không đủ năng lượng';
    if (u.stunned) return 'Đang bị khống chế';
    if (u.dash) return 'Đang lướt';
    return null;
  }

  /**
   * Dùng chiêu. `point` là vị trí con trỏ, `unit` là mục tiêu dưới con trỏ (nếu có).
   * Trả về null nếu thành công (hoặc đã xếp lệnh đi tới tầm), ngược lại là lý do.
   */
  cast(u: Unit, slot: number, point: Vec, unit?: Unit | null): string | null {
    const block = this.castBlock(u, slot);
    if (block) return block;
    const c = u.champ!;
    const def = c.def.abilities[slot];
    const rank = c.ranks[slot];
    let tgt: Unit | undefined;
    let p = { x: point.x, y: point.y };

    if (def.target === 'unit') {
      if (!unit || !unit.alive || unit.team === u.team || unit.isStructure || unit.invulnerable || !this.sees(u.team, unit)) return 'Cần chọn một kẻ địch';
      if (def.champOnly && unit.kind !== 'champion') return 'Chỉ dùng lên tướng địch';
      tgt = unit;
    } else if (def.target === 'ally') {
      tgt = unit && unit.alive && unit.team === u.team && unit.kind === 'champion' ? unit : u;
    }
    if (tgt && tgt !== u) {
      if (dist(u.pos, tgt.pos) > def.range + tgt.radius) {
        u.order = { type: 'cast', slot, target: tgt };
        u.pathT = 0;
        return null;
      }
      p = { x: tgt.pos.x, y: tgt.pos.y };
    }
    if (def.mobility && u.rooted) return 'Đang bị trói chân';

    let dir = norm(p.x - u.pos.x, p.y - u.pos.y);
    if (def.target === 'self') dir = { x: cos(u.facing), y: sin(u.facing) };
    if (def.target === 'point') {
      const d = dist(u.pos, p);
      if (d > def.range) p = { x: u.pos.x + dir.x * def.range, y: u.pos.y + dir.y * def.range };
    }

    u.mp -= this.abilityCost(u, slot);
    const cd = def.cd[rank - 1] * (100 / (100 + u.stats.haste));
    c.cds[slot] = cd;
    c.cdMax[slot] = cd;
    c.recall = 0;
    u.windup = 0;
    u.castSeq++;
    u.revealUntil = this.time + REVEAL_TIME;
    if (def.target !== 'self') u.facing = atan2(dir.y, dir.x);
    const target: CastTarget = { point: p, dir, unit: tgt };
    def.cast(this, u, rank, target);
    const passive = c.def.passive;
    if (passive.onCast && u.alive) passive.onCast(this, u, slot);
    return null;
  }

  castSummoner(u: Unit, idx: number, point: Vec): string | null {
    const c = u.champ!;
    if (!u.alive) return 'Đang chờ hồi sinh';
    if (c.summonerCds[idx] > 0) return 'Phép bổ trợ chưa hồi';
    if (u.stunned) return 'Đang bị khống chế';
    if (idx === 0) {
      const dir = norm(point.x - u.pos.x, point.y - u.pos.y);
      const d = Math.min(FLASH_RANGE, dist(u.pos, point));
      this.blink(u, { x: u.pos.x + dir.x * d, y: u.pos.y + dir.y * d }, 0xfff2a8);
    } else {
      const amount = 90 + 18 * c.level;
      const ally = this.alliesIn(u.team, u.pos, 8, true)
        .filter((a) => a !== u)
        .sort((a, b) => a.hpPct() - b.hpPct())[0];
      for (const t of ally ? [u, ally] : [u]) {
        this.heal(u, t, amount);
        this.addBuff(t, { id: 'sum_heal', src: u, dur: 1.5, mods: { msPct: 0.3 }, fx: 'haste' });
        this.fx.push({ type: 'ring', pos: { ...t.pos }, radius: 2, color: 0x7dff9a });
      }
    }
    c.summonerCds[idx] = SUMMONER_CD[idx];
    c.recall = 0;
    return null;
  }

  projectile(o: {
    owner: Unit; from?: Vec; dir: Vec; speed: number; range: number; radius: number; pierce?: boolean;
    hits?: 'units' | 'champions'; onHit: (t: Unit, p: Projectile) => void; onEnd?: (pos: Vec) => void; vis: ProjVis;
  }): Projectile {
    const from = o.from ?? o.owner.pos;
    const p: Projectile = {
      id: this.nextId++, kind: 'linear', owner: o.owner, team: o.owner.team, pos: { x: from.x, y: from.y }, dir: o.dir,
      speed: o.speed, remaining: o.range, radius: o.radius, pierce: !!o.pierce, hits: o.hits ?? 'units', hit: new Set(),
      target: null, onHit: o.onHit, onEnd: o.onEnd, vis: o.vis.el ? o.vis : { ...o.vis, el: this.elementOf(o.owner) }, dead: false,
    };
    this.projectiles.push(p);
    return p;
  }

  homing(o: { owner: Unit; from?: Vec; target: Unit; speed: number; onHit: (t: Unit, p: Projectile) => void; vis: ProjVis }): Projectile {
    const from = o.from ?? o.owner.pos;
    const p: Projectile = {
      id: this.nextId++, kind: 'homing', owner: o.owner, team: o.owner.team, pos: { x: from.x, y: from.y },
      dir: norm(o.target.pos.x - from.x, o.target.pos.y - from.y), speed: o.speed, remaining: 999, radius: 0.3,
      pierce: false, hits: 'units', hit: new Set(), target: o.target, onHit: o.onHit, vis: o.vis.el ? o.vis : { ...o.vis, el: this.elementOf(o.owner) }, dead: false,
    };
    this.projectiles.push(p);
    return p;
  }

  area(o: {
    owner: Unit; pos: Vec; radius: number; delay?: number; duration?: number; interval?: number;
    affects?: 'enemies' | 'allies'; onTick: (targets: Unit[], a: Area) => void; onEnd?: (targets: Unit[], a: Area) => void;
    vis: Area['vis']; follow?: Unit;
  }): Area {
    const a: Area = {
      id: this.nextId++, owner: o.owner, team: o.owner.team, pos: { x: o.pos.x, y: o.pos.y }, radius: o.radius,
      delay: o.delay ?? 0, delayMax: o.delay ?? 0, duration: o.duration ?? 0, durationMax: o.duration ?? 0,
      interval: o.interval ?? 0.5, acc: 0, affects: o.affects ?? 'enemies', onTick: o.onTick, onEnd: o.onEnd,
      vis: o.vis.el ? o.vis : { ...o.vis, el: this.elementOf(o.owner) }, follow: o.follow, started: false, dead: false,
    };
    this.areas.push(a);
    return a;
  }

  dash(u: Unit, to: Vec, speed: number, opts: Partial<Dash> = {}) {
    const dest = opts.forced ? this.nav.nearestFree(to, 4) : this.nav.clampWalkable(u.pos, to);
    u.dash = { tx: dest.x, ty: dest.y, speed, hit: new Set(), ...opts };
    u.path.length = 0;
    u.windup = 0;
    if (u.champ) u.champ.recall = 0;
  }

  blink(u: Unit, to: Vec, color = 0xffffff) {
    const dest = this.nav.clampWalkable(u.pos, to);
    const el = this.elementOf(u);
    this.fx.push({ type: 'trail', from: { ...u.pos }, to: { ...dest }, color, el });
    this.fx.push({ type: 'ring', pos: { ...u.pos }, radius: 1.4, color, el });
    u.pos.x = dest.x;
    u.pos.y = dest.y;
    u.prevPos.x = dest.x;
    u.prevPos.y = dest.y;
    u.path.length = 0;
    u.pathT = 0;
    if (u.order.type === 'move' || u.order.type === 'attackMove') u.order = { type: 'idle' };
    this.fx.push({ type: 'ring', pos: { ...dest }, radius: 1.4, color, el });
  }

  // ------------------------------------------------------------------ lệnh

  private interrupt(u: Unit) {
    u.windup = 0;
    if (u.champ) u.champ.recall = 0;
  }

  orderMove(u: Unit, dest: Vec) {
    if (!u.alive) return;
    this.interrupt(u);
    u.order = { type: 'move', dest };
    u.target = null;
    u.path = this.nav.findPath(u.pos, dest);
  }

  orderAttackMove(u: Unit, dest: Vec) {
    if (!u.alive) return;
    this.interrupt(u);
    u.order = { type: 'attackMove', dest };
    u.target = null;
    u.path = this.nav.findPath(u.pos, dest);
  }

  orderAttack(u: Unit, target: Unit) {
    if (!u.alive || !this.canTarget(u, target)) return;
    if (u.order.type === 'attack' && u.order.target === target) return;
    if (u.champ) u.champ.recall = 0;
    if (u.windupTarget !== target) u.windup = 0;
    u.order = { type: 'attack', target };
    u.pathT = 0;
  }

  orderStop(u: Unit) {
    this.interrupt(u);
    u.order = { type: 'idle' };
    u.target = null;
    u.path.length = 0;
    u.acquireT = 0.6;
  }

  startRecall(u: Unit) {
    if (!u.alive || !u.champ || u.stunned || u.dash) return;
    this.orderStop(u);
    u.champ.recall = RECALL_TIME;
  }

  nearShop(u: Unit) {
    return !u.alive || dist(u.pos, SPAWN_POS[u.team]) <= FOUNTAIN_RADIUS + 5;
  }

  buyItem(u: Unit, id: string): string | null {
    const c = u.champ!;
    if (id === WARD.id) {
      if (c.trinket) return 'Đã có mắt rồi';
      if (!this.nearShop(u)) return 'Phải ở căn cứ mới mua được';
      c.trinket = true;
      return null;
    }
    const item = ITEM_BY_ID[id];
    if (!item) return 'Không có món này';
    if (!this.nearShop(u)) return 'Phải ở căn cứ mới mua được';
    // Mảnh đang có trong túi được gộp vào món mới, chỉ trả phần còn thiếu
    const { plan, error } = buyCheck(c.items, c.gold, id);
    if (error) return error;
    c.gold -= plan.price;
    for (let i = plan.consume.length - 1; i >= 0; i--) c.items.splice(plan.consume[i], 1);
    c.items.push(id);
    this.refreshChampion(u);
    return null;
  }

  sellItem(u: Unit, idx: number): string | null {
    const c = u.champ!;
    if (!this.nearShop(u)) return 'Phải ở căn cứ mới bán được';
    const id = c.items[idx];
    if (!id) return null;
    c.items.splice(idx, 1);
    c.gold += sellPrice(id);
    this.refreshChampion(u);
    return null;
  }

  // ------------------------------------------------------------------ di chuyển & tấn công

  private face(u: Unit, p: Vec) {
    const dx = p.x - u.pos.x;
    const dy = p.y - u.pos.y;
    if (dx * dx + dy * dy > 1e-6) u.facing = atan2(dy, dx);
  }

  private followPath(u: Unit, dt: number): boolean {
    if (u.rooted) {
      u.moving = false;
      return u.path.length > 0;
    }
    let step = u.stats.ms * dt;
    let moved = false;
    while (step > 1e-6 && u.path.length > 0) {
      const p = u.path[0];
      const d = dist(u.pos, p);
      if (d <= step) {
        if (d > 1e-4) this.face(u, p);
        u.pos.x = p.x;
        u.pos.y = p.y;
        u.path.shift();
        step -= d;
      } else {
        this.face(u, p);
        u.pos.x += ((p.x - u.pos.x) / d) * step;
        u.pos.y += ((p.y - u.pos.y) / d) * step;
        step = 0;
      }
      moved = true;
    }
    u.moving = moved;
    return u.path.length > 0;
  }

  private chase(u: Unit, dest: Vec, dt: number) {
    u.pathT -= dt;
    if (u.pathT <= 0 || u.path.length === 0) {
      u.path = this.nav.lineClear(u.pos, dest) ? [{ x: dest.x, y: dest.y }] : this.nav.findPath(u.pos, dest);
      u.pathT = 0.3;
    }
    this.followPath(u, dt);
  }

  /** Di chuyển thẳng có trượt dọc vật cản (cho lính và quái). */
  private slideMove(u: Unit, dest: Vec, dt: number) {
    if (u.rooted) {
      u.moving = false;
      return;
    }
    const d = dist(u.pos, dest);
    if (d < 1e-4) return;
    const step = Math.min(d, u.stats.ms * dt);
    const dx = ((dest.x - u.pos.x) / d) * step;
    const dy = ((dest.y - u.pos.y) / d) * step;
    const nav = this.nav;
    if (!nav.blocked(u.pos.x + dx, u.pos.y + dy)) {
      u.pos.x += dx;
      u.pos.y += dy;
    } else if (Math.abs(dx) > 1e-5 && !nav.blocked(u.pos.x + Math.sign(dx) * step, u.pos.y)) {
      u.pos.x += Math.sign(dx) * step;
    } else if (Math.abs(dy) > 1e-5 && !nav.blocked(u.pos.x, u.pos.y + Math.sign(dy) * step)) {
      u.pos.y += Math.sign(dy) * step;
    } else {
      // Kẹt: nhích vuông góc để thoát
      const px = -dy;
      const py = dx;
      if (!nav.blocked(u.pos.x + px, u.pos.y + py)) {
        u.pos.x += px;
        u.pos.y += py;
      } else if (!nav.blocked(u.pos.x - px, u.pos.y - py)) {
        u.pos.x -= px;
        u.pos.y -= py;
      }
    }
    this.face(u, dest);
    u.moving = true;
  }

  private reach(u: Unit, t: Unit) {
    return u.stats.range + t.radius + (u.ranged ? 0 : 0.25);
  }

  /** Một bước của hành vi đánh thường. Trả về true nếu mục tiêu đang trong tầm. */
  private attackStep(u: Unit, t: Unit, dt: number, chase: 'path' | 'slide' | 'none'): boolean {
    const d = dist(u.pos, t.pos);
    const reach = this.reach(u, t);
    if (u.windup > 0) {
      if (u.windupTarget !== t || d > reach + 2.5) {
        u.windup = 0;
      } else {
        u.windup -= dt;
        u.moving = false;
        this.face(u, t.pos);
        if (u.windup <= 0) this.fireAttack(u, t);
        return true;
      }
    }
    if (d <= reach) {
      u.moving = false;
      u.path.length = 0;
      this.face(u, t.pos);
      if (u.attackCd <= 0) {
        u.attackCd = 1 / u.stats.as;
        u.attackSeq++;
        u.revealUntil = this.time + REVEAL_TIME;
        if (u.kind === 'tower') {
          this.fireAttack(u, t);
        } else {
          u.windup = Math.min(0.28, 0.25 / u.stats.as);
          u.windupTarget = t;
        }
      }
      return true;
    }
    if (chase === 'path') this.chase(u, t.pos, dt);
    else if (chase === 'slide') this.slideMove(u, t.pos, dt);
    else u.moving = false;
    return false;
  }

  private fireAttack(u: Unit, t: Unit) {
    const emp = u.empower && this.time <= u.empower.until ? u.empower.fn : null;
    u.empower = null;
    // Hiệu ứng trúng đòn chỉ phát cho các đòn đáng chú ý (tướng, trụ, quái), không phát cho lính đánh nhau
    const el = this.elementOf(u);
    const color = u.champ ? u.champ.def.accent : u.kind === 'tower' ? (u.team === BLUE ? 0x7fd4ff : 0xff8a7a) : 0xfff2d0;
    const showy = !!u.champ || u.kind === 'tower' || u.kind === 'monster' || !!t.champ;
    const land = () => {
      if (!t.alive) return;
      let amount = u.stats.ad;
      if (t.isStructure) {
        if (u.champ) amount += u.stats.ap * 0.4;
        if (u.sub === 'siege') amount *= 2;
      }
      if (u.kind === 'tower') {
        if (t.sub === 'siege') amount *= 0.6;
        // Trụ bắn liên tiếp cùng một tướng thì mỗi phát đau thêm 35%, tối đa gấp đôi
        if (t.champ && u.rampId === t.id) u.ramp = Math.min(3, u.ramp + 1);
        else u.ramp = 0;
        u.rampId = t.champ ? t.id : 0;
        amount *= 1 + 0.35 * u.ramp;
      }
      if (showy) this.fx.push({ type: 'hit', pos: { x: t.pos.x, y: t.pos.y }, color, el, heavy: !!emp || u.kind === 'tower' });
      this.damage(u, t, amount, 'physical', true);
      if (emp && !t.isStructure) emp(t);
      const passive = u.champ ? u.champ.def.passive : null;
      if (passive && passive.onBasicHit && t.alive && u.alive && !t.isStructure) passive.onBasicHit(this, u, t);
    };
    if (u.ranged) {
      const def = u.champ?.def;
      const vis: ProjVis =
        u.kind === 'tower'
          ? { shape: 'orb', color: u.team === BLUE ? 0x7fd4ff : 0xff8a7a, size: 0.42 }
          : def
            ? { shape: def.attackShape, color: def.color, size: 0.3 }
            : { shape: 'orb', color: u.team === BLUE ? 0x9fd8ff : 0xffa59a, size: u.sub === 'siege' ? 0.34 : 0.2 };
      this.homing({ owner: u, target: t, speed: u.kind === 'champion' ? 26 : u.kind === 'tower' ? 19 : 17, onHit: land, vis });
    } else {
      if (u.champ) {
        this.fx.push({
          type: 'swing', pos: { x: u.pos.x, y: u.pos.y }, angle: atan2(t.pos.y - u.pos.y, t.pos.x - u.pos.x),
          radius: u.stats.range + 0.5, color, el, heavy: !!emp,
        });
      }
      land();
    }
  }

  private updateDash(u: Unit, dt: number) {
    const d = u.dash!;
    const dx = d.tx - u.pos.x;
    const dy = d.ty - u.pos.y;
    const l = hypot(dx, dy);
    const step = d.speed * dt;
    const ax = u.pos.x;
    const ay = u.pos.y;
    let done = false;
    if (l <= step) {
      u.pos.x = d.tx;
      u.pos.y = d.ty;
      done = true;
    } else {
      u.pos.x += (dx / l) * step;
      u.pos.y += (dy / l) * step;
      u.facing = d.forced ? u.facing : atan2(dy, dx);
    }
    u.moving = true;
    if (d.onHit && d.hitRadius) {
      for (const t of this.units) {
        if (!t.alive || t.team === u.team || t.isStructure || t.invulnerable || d.hit!.has(t.id)) continue;
        if (distToSegment(t.pos, ax, ay, u.pos.x, u.pos.y) <= d.hitRadius + t.radius) {
          d.hit!.add(t.id);
          if (d.onHit(t)) {
            done = true;
            break;
          }
          if (!u.alive || u.dash !== d) return;
        }
      }
    }
    if (done && u.dash === d) {
      u.dash = null;
      if (this.nav.blocked(u.pos.x, u.pos.y)) {
        const p = this.nav.nearestFree(u.pos);
        u.pos.x = p.x;
        u.pos.y = p.y;
      }
      u.pathT = 0;
      if (d.onEnd) d.onEnd();
    }
  }

  // ------------------------------------------------------------------ hành vi từng loại

  private updateChampion(u: Unit, dt: number) {
    const c = u.champ!;
    if (u.dash) {
      this.updateDash(u, dt);
      return;
    }
    if (u.stunned) {
      u.windup = 0;
      u.moving = false;
      return;
    }
    if (c.recall > 0) {
      u.moving = false;
      c.recall -= dt;
      if (c.recall <= 0) {
        c.recall = 0;
        const sp = SPAWN_POS[u.team];
        this.fx.push({ type: 'ring', pos: { ...u.pos }, radius: 2, color: 0x9fd8ff });
        u.pos.x = sp.x;
        u.pos.y = sp.y;
        u.prevPos.x = sp.x;
        u.prevPos.y = sp.y;
        u.facing = u.team === BLUE ? 0 : Math.PI;
      }
      return;
    }
    const o = u.order;
    if (o.type !== 'idle') u.guard = null;
    switch (o.type) {
      case 'idle': {
        // Đứng yên là đứng gác: tự đánh kẻ địch lọt vào tầm quan sát (rộng hơn tầm đánh), bước tới nếu cần,
        // nhưng chỉ quanh chỗ đang đứng chứ không đuổi theo mãi. Công trình thì chỉ đánh khi đã ở sẵn trong tầm.
        const leash = u.ranged ? 1.5 : 3.5;
        // Bị kéo, bị hất, tốc biến hay biến về làm tướng rời xa chỗ gác: lấy chỗ mới làm chỗ gác
        if (!u.guard || dist(u.guard, u.pos) > leash + 2) u.guard = { x: u.pos.x, y: u.pos.y };
        const post = u.guard;
        const watch = u.stats.range + leash;
        u.acquireT -= dt;
        if (!this.canTarget(u, u.target) || dist(post, u.target.pos) > watch + u.target.radius + 1.5) {
          u.target = null;
          if (u.acquireT <= 0) {
            u.acquireT = 0.25;
            u.target = this.nearestEnemy(u, watch + 3, (t) =>
              t.kind !== 'monster' && dist(post, t.pos) <= watch + t.radius && (!t.isStructure || dist(u.pos, t.pos) <= this.reach(u, t)));
          }
        }
        if (u.target) this.attackStep(u, u.target, dt, u.rooted ? 'none' : 'path');
        else u.moving = false;
        break;
      }
      case 'move':
        if (!this.followPath(u, dt)) u.order = { type: 'idle' };
        break;
      case 'attack':
        if (!this.valid(o.target)) {
          u.order = { type: 'idle' };
          u.target = null;
          u.moving = false;
        } else if (!this.sees(u.team, o.target)) {
          // Mất dấu mục tiêu (khuất sau tường, chui vào bụi cỏ): đi tới chỗ thấy nó lần cuối rồi thôi
          u.windup = 0;
          u.target = null;
          u.order = { type: 'move', dest: { x: o.target.pos.x, y: o.target.pos.y } };
          u.path = this.nav.findPath(u.pos, u.order.dest);
        } else this.attackStep(u, o.target, dt, 'path');
        break;
      case 'attackMove': {
        u.acquireT -= dt;
        if (!this.canTarget(u, u.target) || dist(u.pos, u.target.pos) > u.stats.range + 5) {
          u.target = null;
          if (u.acquireT <= 0) {
            u.acquireT = 0.25;
            u.target = this.nearestEnemy(u, u.stats.range + 2.5, (t) => t.kind !== 'monster');
          }
        }
        if (u.target) {
          this.attackStep(u, u.target, dt, 'path');
        } else {
          if (u.path.length === 0 && dist(u.pos, o.dest) > 0.6) u.path = this.nav.findPath(u.pos, o.dest);
          if (!this.followPath(u, dt)) u.order = { type: 'idle' };
        }
        break;
      }
      case 'cast': {
        const def = c.def.abilities[o.slot];
        const t = o.target;
        if (!t.alive || (t.team !== u.team && (t.invulnerable || !this.sees(u.team, t))) || this.castBlock(u, o.slot)) {
          u.order = { type: 'idle' };
          break;
        }
        if (dist(u.pos, t.pos) <= def.range + t.radius) {
          u.order = t.team === u.team ? { type: 'idle' } : { type: 'attack', target: t };
          u.path.length = 0;
          this.cast(u, o.slot, t.pos, t);
        } else this.chase(u, t.pos, dt);
        break;
      }
    }
  }

  private updateMinion(u: Unit, dt: number) {
    if (u.stunned) {
      u.windup = 0;
      u.moving = false;
      return;
    }
    if (u.dash) {
      this.updateDash(u, dt);
      return;
    }
    const lane = LANES[u.team][u.lane];
    u.acquireT -= dt;
    if (u.helpUntil > 0 && this.time >= u.helpUntil) {
      // Hết lúc bênh tướng nhà: chọn lại mục tiêu gần nhất như thường
      u.helpUntil = 0;
      if (u.target && u.target.kind === 'champion') u.target = null;
    }
    if (!this.canTarget(u, u.target) || dist(u.pos, u.target.pos) > 12) u.target = null;
    if (u.acquireT <= 0) {
      u.acquireT = 0.3;
      if (u.target) {
        // Không bỏ đường để đuổi theo mục tiêu chạy vào rừng
        if (laneDistance(lane, u.pos) > 7.5 && dist(u.pos, u.target.pos) > this.reach(u, u.target)) {
          u.target = null;
          u.windup = 0;
          u.acquireT = 1.4;
        }
      } else {
        let best: Unit | null = null;
        let bestS = Infinity;
        for (const t of this.units) {
          if (!t.alive || t.team === u.team || t.team === NEUTRAL || t.invulnerable) continue;
          const d = dist(u.pos, t.pos) - t.radius;
          if (d > 9) continue;
          if (!t.isStructure && laneDistance(lane, t.pos) > 11) continue;
          const s = d + (t.kind === 'champion' ? 3.5 : 0);
          if (s < bestS && this.sees(u.team, t)) {
            bestS = s;
            best = t;
          }
        }
        u.target = best;
        if (best) u.path.length = 0;
      }
    }
    if (u.target) {
      this.attackStep(u, u.target, dt, 'slide');
      return;
    }
    const wp = lane[Math.min(u.wp, lane.length - 1)];
    if (dist(u.pos, wp) < 3 && u.wp < lane.length - 1) {
      u.wp++;
      u.pathT = 0;
    }
    // Tìm đường (A*) khi bị vật cản chắn, nên lính lạc vào rừng vẫn quay lại được
    this.chase(u, wp, dt);
  }

  private updateTower(u: Unit, dt: number) {
    const inRange = (t: Unit) => dist(u.pos, t.pos) <= u.stats.range + t.radius;
    if (!this.canTarget(u, u.target) || !inRange(u.target)) u.target = null;
    u.acquireT -= dt;
    if (u.acquireT <= 0) {
      u.acquireT = 0.15;
      // Tướng địch vừa đánh tướng đồng minh trong tầm trụ sẽ bị trụ ưu tiên
      if (!u.target || u.target.kind !== 'champion') {
        const diver = this.champions.find(
          (c) => c.alive && c.team !== u.team && c.champ!.aggroUntil > this.time && inRange(c) && this.sees(u.team, c),
        );
        if (diver) u.target = diver;
      }
      if (!u.target) {
        let best: Unit | null = null;
        let bestS = Infinity;
        for (const t of this.units) {
          if (!t.alive || t.team === u.team || t.team === NEUTRAL || t.isStructure || !inRange(t)) continue;
          const s = dist(u.pos, t.pos) + (t.kind === 'champion' ? 100 : 0);
          if (s < bestS && this.sees(u.team, t)) {
            bestS = s;
            best = t;
          }
        }
        u.target = best;
      }
    }
    if (u.target) this.attackStep(u, u.target, dt, 'none');
  }

  private updateMonster(u: Unit, dt: number) {
    const home = u.home!;
    if (u.dash) {
      this.updateDash(u, dt);
      return;
    }
    if (u.leashing) {
      u.hp = Math.min(u.stats.maxHp, u.hp + u.stats.maxHp * 0.25 * dt);
      if (dist(u.pos, home) < 0.6) {
        u.leashing = false;
        u.moving = false;
      } else this.chase(u, home, dt);
      return;
    }
    if (u.stunned) {
      u.windup = 0;
      u.moving = false;
      return;
    }
    if (u.target) {
      if (!this.valid(u.target) || dist(u.pos, home) > 9 || dist(u.target.pos, home) > 13) {
        u.target = null;
        u.leashing = true;
        u.windup = 0;
        return;
      }
      this.attackStep(u, u.target, dt, 'slide');
    } else {
      u.moving = false;
      if (u.hp < u.stats.maxHp) u.hp = Math.min(u.stats.maxHp, u.hp + u.stats.maxHp * 0.1 * dt);
    }
  }

  // ------------------------------------------------------------------ lính & quái

  private spawnWave() {
    this.waveCount++;
    const minutes = this.time / 60;
    // Sau phút 28 lính mạnh lên nhanh hẳn, để trận giằng co rồi cũng phải ngã ngũ
    const scale = 1 + minutes * 0.045 + Math.max(0, minutes - 28) * 0.09;
    // Càng về cuối trận xe công thành ra càng dày để trận đấu không giằng co mãi
    const siege = minutes >= 24 || this.waveCount % (minutes >= 14 ? 2 : 3) === 0;
    for (const team of [BLUE, RED] as Team[]) {
      for (const lane of [0, 1, 2] as LaneId[]) {
        const pts = LANES[team][lane];
        const start = pts[0];
        const d = norm(pts[1].x - start.x, pts[1].y - start.y);
        const kinds: string[] = ['melee', 'melee', 'melee', ...(siege ? ['siege'] : []), 'ranged', 'ranged', 'ranged'];
        kinds.forEach((kind, i) => {
          const back = i * 1.3;
          const side = ((i % 3) - 1) * 0.9;
          const pos = this.nav.nearestFree({ x: start.x - d.x * back - d.y * side, y: start.y - d.y * back + d.x * side });
          let u: Unit;
          if (kind === 'melee') {
            u = new Unit('minion', team, 'Lính cận chiến', kind, pos, mkStats({ maxHp: 400 * scale, ad: 16 * scale, as: 0.8, range: 1.2, ms: 4.6, armor: 5 }));
            u.goldReward = 24;
            u.xpReward = 60;
            u.radius = 0.5;
          } else if (kind === 'ranged') {
            u = new Unit('minion', team, 'Lính đánh xa', kind, pos, mkStats({ maxHp: 240 * scale, ad: 20 * scale, as: 0.7, range: 5.8, ms: 4.6 }));
            u.goldReward = 17;
            u.xpReward = 32;
            u.radius = 0.45;
            u.ranged = true;
          } else {
            u = new Unit('minion', team, 'Xe công thành', kind, pos, mkStats({ maxHp: 720 * scale, ad: 36 * scale, as: 0.6, range: 7.2, ms: 4.6, armor: 20 }));
            u.goldReward = 60;
            u.xpReward = 90;
            u.radius = 0.75;
            u.ranged = true;
          }
          u.lane = lane;
          u.wp = 1;
          u.facing = atan2(d.y, d.x);
          u.acquireT = this.rng.next() * 0.3;
          this.add(u);
        });
      }
    }
  }

  private spawnCamp(camp: Camp) {
    const def = MONSTERS[camp.spot.type];
    const scale = 1 + (this.time / 60) * 0.05;
    camp.units = [];
    for (let i = 0; i < def.count; i++) {
      const ang = (i / def.count) * Math.PI * 2 + 0.6;
      const off = def.count > 1 ? 1.3 : 0;
      const pos = { x: camp.spot.pos.x + cos(ang) * off, y: camp.spot.pos.y + sin(ang) * off };
      const u = new Unit(
        'monster', NEUTRAL, def.name, camp.spot.type, pos,
        mkStats({ maxHp: def.hp * scale, ad: def.ad * scale, as: def.as, range: def.range, armor: def.armor, mr: def.armor, ms: 5.2 }),
      );
      u.radius = def.radius;
      u.goldReward = def.gold;
      u.xpReward = def.xp;
      u.campId = camp.id;
      u.home = { ...pos };
      u.facing = atan2(70 - pos.y, 110 - pos.x);
      camp.units.push(this.add(u));
    }
    if (camp.epic) this.announce(`${def.name} đã xuất hiện ở sông!`, null);
  }

  private onMonsterDeath(m: Unit, killer: Unit | null) {
    const camp = this.camps[m.campId];
    if (!camp || camp.units.some((u) => u.alive)) return;
    camp.respawnAt = this.time + (camp.epic ? EPIC_RESPAWN : CAMP_RESPAWN);
    if (!camp.epic || !killer || killer.team === NEUTRAL) return;
    const team = killer.team;
    const dragon = camp.spot.type === 'moon_dragon';
    for (const c of this.champions) {
      if (c.team !== team) continue;
      this.giveGold(c, 80, c === this.human);
      if (!c.alive) continue;
      this.addBuff(
        c,
        dragon
          ? { id: 'epic_moon', dur: 120, mods: { adPct: 0.2, apPct: 0.2 }, fx: 'epic', label: 'Ấn Nguyệt Long' }
          : { id: 'epic_star', dur: 120, mods: { armor: 30, mr: 30, hpRegen: 12 }, fx: 'epic', label: 'Mai Tinh Quy' },
      );
    }
    this.announce(`${team === BLUE ? 'Bình Minh' : 'Hoàng Hôn'} đã hạ ${m.name}!`, team === BLUE ? RED : BLUE);
  }

  private updateProtection() {
    for (const t of this.towers) {
      if (t.tier === 2) t.invulnerable = this.towers.some((o) => o.alive && o.team === t.team && o.lane === t.lane && o.tier === 1);
    }
    for (const c of this.cores) {
      c.invulnerable = this.towers.filter((t) => t.team === c.team && t.tier === 2).every((t) => t.alive);
    }
  }

  // ------------------------------------------------------------------ vòng lặp

  tick(dt: number = TICK) {
    if (this.winner !== null) return;
    this.tickNo++;
    this.time += dt;
    if (this.wards.length && this.wards.some((wd) => wd.until <= this.time)) this.wards = this.wards.filter((wd) => wd.until > this.time);
    if (this.tickNo % VISION_EVERY === 0) this.updateVision();

    for (let i = this.timers.length - 1; i >= 0; i--) {
      if (this.timers[i].at <= this.time) {
        const t = this.timers[i];
        this.timers.splice(i, 1);
        t.fn();
      }
    }

    if (!this.sandbox && this.time >= this.nextWave) {
      this.nextWave += WAVE_INTERVAL;
      this.spawnWave();
    }
    for (const camp of this.camps) {
      if (camp.respawnAt >= 0 && this.time >= camp.respawnAt) {
        camp.respawnAt = -1;
        this.spawnCamp(camp);
      }
    }

    if (this.onThink) this.onThink(dt);

    const units = this.units;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      u.prevPos.x = u.pos.x;
      u.prevPos.y = u.pos.y;
      if (u.champ) this.tickChampionTimers(u, dt);
      if (!u.alive) continue;
      this.updateBuffs(u, dt);
      if (!u.alive) continue;
      if (u.attackCd > 0) u.attackCd -= dt;
      if (u.stats.hpRegen > 0 && u.hp < u.stats.maxHp) u.hp = Math.min(u.stats.maxHp, u.hp + u.stats.hpRegen * dt);
      if (u.stats.mpRegen > 0 && u.mp < u.stats.maxMp) u.mp = Math.min(u.stats.maxMp, u.mp + u.stats.mpRegen * dt);
      switch (u.kind) {
        case 'champion':
          if (u.champ!.def.passive.tick) u.champ!.def.passive.tick(this, u, dt);
          this.updateChampion(u, dt);
          break;
        case 'minion':
          this.updateMinion(u, dt);
          break;
        case 'tower':
          this.updateTower(u, dt);
          break;
        case 'monster':
          this.updateMonster(u, dt);
          break;
      }
    }

    this.updateProjectiles(dt);
    this.updateAreas(dt);
    this.separate();
    this.updateFountains(dt);

    // Dọn xác lính / quái sau 2 giây
    let w = 0;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u.alive && (u.kind === 'minion' || u.kind === 'monster') && this.time - u.diedAt > 2) continue;
      units[w++] = u;
    }
    units.length = w;
    if (this.fx.length > 400) this.fx.splice(0, this.fx.length - 400);
  }

  private tickChampionTimers(u: Unit, dt: number) {
    const c = u.champ!;
    for (let s = 0; s < 4; s++) if (c.cds[s] > 0) c.cds[s] = Math.max(0, c.cds[s] - dt);
    for (let s = 0; s < 2; s++) if (c.summonerCds[s] > 0) c.summonerCds[s] = Math.max(0, c.summonerCds[s] - dt);
    if (c.wardCd > 0) c.wardCd = Math.max(0, c.wardCd - dt);
    c.gold += PASSIVE_GOLD * dt;
    c.totalGold += PASSIVE_GOLD * dt;
    if (!u.alive) {
      c.respawn -= dt;
      if (c.respawn <= 0) this.respawn(u);
    }
  }

  private respawn(u: Unit) {
    const sp = SPAWN_POS[u.team];
    u.alive = true;
    u.diedAt = -1;
    u.pos.x = sp.x + this.rng.range(-1.5, 1.5);
    u.pos.y = sp.y + this.rng.range(-1.5, 1.5);
    u.prevPos.x = u.pos.x;
    u.prevPos.y = u.pos.y;
    u.facing = u.team === BLUE ? 0 : Math.PI;
    u.order = { type: 'idle' };
    u.empower = null;
    this.recompute(u);
    u.hp = u.stats.maxHp;
    u.mp = u.stats.maxMp;
  }

  private updateFountains(dt: number) {
    for (const c of this.champions) {
      if (!c.alive) continue;
      if (dist(c.pos, SPAWN_POS[c.team]) <= FOUNTAIN_RADIUS) {
        c.hp = Math.min(c.stats.maxHp, c.hp + c.stats.maxHp * 0.14 * dt);
        c.mp = Math.min(c.stats.maxMp, c.mp + c.stats.maxMp * 0.14 * dt);
      }
    }
    // Đài phun thiêu đốt kẻ địch lấn vào
    for (const u of this.units) {
      if (!u.alive || u.team === NEUTRAL || u.isStructure) continue;
      const enemy = u.team === BLUE ? RED : BLUE;
      if (dist(u.pos, SPAWN_POS[enemy]) <= FOUNTAIN_RADIUS + 2) {
        this.damage(null, u, (400 + u.stats.maxHp * 0.25) * dt, 'true', false, true);
      }
    }
  }

  private updateProjectiles(dt: number) {
    const list = this.projectiles;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (p.dead) continue;
      if (p.kind === 'homing') {
        const t = p.target!;
        if (!t.alive) {
          p.dead = true;
          continue;
        }
        const dx = t.pos.x - p.pos.x;
        const dy = t.pos.y - p.pos.y;
        const l = hypot(dx, dy);
        const step = p.speed * dt;
        if (l <= step + t.radius * 0.5) {
          p.pos.x = t.pos.x;
          p.pos.y = t.pos.y;
          p.dead = true;
          p.onHit(t, p);
        } else {
          p.dir = { x: dx / l, y: dy / l };
          p.pos.x += p.dir.x * step;
          p.pos.y += p.dir.y * step;
        }
        continue;
      }
      const step = Math.min(p.remaining, p.speed * dt);
      const ax = p.pos.x;
      const ay = p.pos.y;
      const bx = ax + p.dir.x * step;
      const by = ay + p.dir.y * step;
      let cands: { u: Unit; s: number }[] | null = null;
      for (const u of this.units) {
        if (!u.alive || u.team === p.team || u.isStructure || u.invulnerable || p.hit.has(u.id)) continue;
        if (p.hits === 'champions' && u.kind !== 'champion') continue;
        if (distToSegment(u.pos, ax, ay, bx, by) <= p.radius + u.radius) {
          (cands ??= []).push({ u, s: (u.pos.x - ax) * p.dir.x + (u.pos.y - ay) * p.dir.y });
        }
      }
      p.pos.x = bx;
      p.pos.y = by;
      p.remaining -= step;
      if (cands) {
        cands.sort((a, b) => a.s - b.s);
        for (const c of cands) {
          if (!c.u.alive) continue;
          p.hit.add(c.u.id);
          if (!p.pierce) {
            p.pos.x = ax + p.dir.x * Math.max(0, c.s);
            p.pos.y = ay + p.dir.y * Math.max(0, c.s);
            p.dead = true;
          }
          p.onHit(c.u, p);
          if (p.dead) break;
        }
      }
      if (!p.dead && p.remaining <= 1e-4) p.dead = true;
      if (p.dead && p.onEnd) p.onEnd(p.pos);
    }
    let w = 0;
    for (let i = 0; i < list.length; i++) if (!list[i].dead) list[w++] = list[i];
    list.length = w;
  }

  private areaTargets(a: Area): Unit[] {
    return a.affects === 'enemies' ? this.enemiesIn(a.team, a.pos, a.radius) : this.alliesIn(a.team, a.pos, a.radius);
  }

  private updateAreas(dt: number) {
    const list = this.areas;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.dead) continue;
      if (a.follow) {
        if (!a.follow.alive) {
          a.dead = true;
          continue;
        }
        a.pos.x = a.follow.pos.x;
        a.pos.y = a.follow.pos.y;
      }
      if (a.delay > 0) {
        a.delay -= dt;
        if (a.delay > 0) continue;
      }
      if (!a.started) {
        a.started = true;
        if (a.durationMax <= 0) {
          this.fx.push({ type: 'burst', pos: { ...a.pos }, radius: a.radius, color: a.vis.color, el: a.vis.el, power: a.vis.power ?? 1 });
          a.onTick(this.areaTargets(a), a);
          a.dead = true;
          continue;
        }
        a.acc = a.interval;
      }
      a.acc += dt;
      while (a.acc >= a.interval) {
        a.acc -= a.interval;
        a.onTick(this.areaTargets(a), a);
      }
      a.duration -= dt;
      if (a.duration <= 0) {
        if (a.onEnd) a.onEnd(this.areaTargets(a), a);
        a.dead = true;
      }
    }
    let w = 0;
    for (let i = 0; i < list.length; i++) if (!list[i].dead) list[w++] = list[i];
    list.length = w;
  }

  /** Đẩy các đơn vị đang chồng lên nhau ra xa. */
  private separate() {
    const us = this.units;
    const n = us.length;
    for (let i = 0; i < n; i++) {
      const a = us[i];
      if (!a.alive || a.isStructure || a.dash) continue;
      for (let j = i + 1; j < n; j++) {
        const b = us[j];
        if (!b.alive || b.isStructure || b.dash) continue;
        const dx = b.pos.x - a.pos.x;
        const dy = b.pos.y - a.pos.y;
        const min = (a.radius + b.radius) * 0.85;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min) continue;
        let d = Math.sqrt(d2);
        let nx: number;
        let ny: number;
        if (d < 1e-4) {
          const ang = (a.id * 2.399 + b.id) % 6.283;
          nx = cos(ang);
          ny = sin(ang);
          d = 0;
        } else {
          nx = dx / d;
          ny = dy / d;
        }
        const push = (min - d) * 0.5;
        // Tướng nặng hơn lính nên ít bị xô hơn
        const wa = a.kind === 'champion' ? 0.25 : 1;
        const wb = b.kind === 'champion' ? 0.25 : 1;
        const sa = (push * 2 * wa) / (wa + wb);
        const sb = (push * 2 * wb) / (wa + wb);
        if (!this.nav.blocked(a.pos.x - nx * sa, a.pos.y - ny * sa)) {
          a.pos.x -= nx * sa;
          a.pos.y -= ny * sa;
        }
        if (!this.nav.blocked(b.pos.x + nx * sb, b.pos.y + ny * sb)) {
          b.pos.x += nx * sb;
          b.pos.y += ny * sb;
        }
      }
    }
  }
}

export type { AbilityDef, ChampionDef, ChampionState };
