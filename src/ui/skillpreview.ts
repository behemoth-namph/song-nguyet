// Xem thử chiêu ở màn chọn tướng: tướng thi triển chiêu lên một hình nộm, đúng như trong trận.
// Không dựng lại hiệu ứng riêng: chạy một `World` thật ở chế độ sân tập (bãi trống chỉ có tướng) và vẽ bằng chính
// `GameRenderer` của trận đấu ở chế độ sân khấu, nên động tác, đường đạn, vùng phép, lướt, khiên... y hệt trong game.

import { World, TICK } from '../sim/world';
import { Unit } from '../sim/unit';
import { CHAMPIONS, ChampionDef, AbilityDef } from '../sim/champions';
import { GameRenderer } from '../render/scene';
import { ModelLibrary } from '../render/models';
import { audio } from '../audio';

/** Tâm bãi tập (giữa bản đồ, xa hai căn cứ). */
const CX = 110;
const CY = 70;
/** Cấp của tướng diễn và của hình nộm: tướng đủ cấp để chiêu ra dáng, hình nộm đủ trâu để không gục. */
const HERO_LEVEL = 9;
const DUMMY_LEVEL = 18;
/** Hai tướng đóng vai hình nộm (cái thứ hai dùng khi chính tướng thứ nhất đang được xem). */
const DUMMIES = ['ban_son', 'co_giap'];
/** Đồng đội đứng cạnh khi xem chiêu hồi máu / che chắn, và chỗ đứng của họ so với tướng (chếch phía trước). */
const ALLIES = ['phong_linh', 'xich_vu'];
const ALLY_DX = 2.6;
const ALLY_DY = 1.8;

type Phase = 'ready' | 'acting' | 'rest' | 'fade';

/** Chiêu dành cho phe mình (hồi máu, che chắn): cần một đồng đội đang mất máu đứng cạnh mới thấy tác dụng. */
function friendly(a: AbilityDef): boolean {
  return a.target === 'ally' || !!a.heals || a.ai === 'heal' || a.ai === 'ally_shield';
}

export class SkillPreview {
  private world: World;
  private renderer: GameRenderer | null = null;
  private observer: ResizeObserver;
  private raf = 0;
  private last = 0;
  private acc = 0;
  private running = false;

  private hero: Unit | null = null;
  private dummy: Unit | null = null;
  private ally: Unit | null = null;
  private slot = 0;
  private phase: Phase = 'ready';
  private t = 0;
  private runs = 0;
  /** Khung nhìn cho chiêu đang diễn (đơn vị bản đồ): tâm, nửa bề ngang và nửa bề dọc cần thấy. */
  private cx = CX;
  private cy = CY;
  private span = 8;
  private vert = 4;

  constructor(private host: HTMLElement, private lib: ModelLibrary) {
    // Một trận sân tập chứa sẵn cả 10 tướng ở đội mình và hai hình nộm ở đội kia; ai không diễn thì đứng ngoài, không vẽ
    const ids = CHAMPIONS.map((c) => c.id);
    this.world = new World({ seed: 7, picks: [ids, DUMMIES], humans: [], local: null, sandbox: true });
    for (const u of this.world.champions) {
      const c = u.champ!;
      c.isBot = false;
      c.level = u.team === 0 ? HERO_LEVEL : DUMMY_LEVEL;
      if (u.team === 0) c.ranks = c.def.abilities.map((a, i) => Math.min(a.cd.length, i === 3 ? 2 : 4));
      else u.name = 'Hình nộm';
      this.world.refreshChampion(u, true);
    }
    this.observer = new ResizeObserver(() => this.fit());
    this.observer.observe(host);
  }

  /** Bắt đầu diễn chiêu `slot` của tướng `def`, lặp lại cho tới khi gọi `stop`. `player` là tên hiện trên đầu tướng. */
  play(def: ChampionDef, slot: number, player: string) {
    const w = this.world;
    const pick = (ids: string[], team: number) => {
      const id = ids.find((x) => x !== def.id)!;
      return w.champions.find((u) => u.team === team && u.sub === id)!;
    };
    const hero = w.champions.find((u) => u.team === 0 && u.sub === def.id)!;
    // Đổi tướng diễn: hình các tướng phải dựng lại, vì màu vòng chân và thanh máu của "mình" khác của đồng đội
    if (hero !== this.hero) this.renderer?.resetViews();
    this.hero = hero;
    // Tên người chơi chỉ hiện trên tướng đang diễn; đồng đội và hình nộm hiện tên của chính họ
    for (const u of w.champions) u.champ!.player = u === hero ? player || null : null;
    this.dummy = pick(DUMMIES, 1);
    const a = def.abilities[slot];
    this.ally = friendly(a) ? pick(ALLIES, 0) : null;
    this.slot = slot;
    this.runs = 0;
    w.human = this.hero;
    if (!this.renderer) {
      this.renderer = new GameRenderer(this.host, w, this.lib, { stage: true });
      this.renderer.camLocked = false;
    }
    const on = new Set<Unit>([this.hero, this.dummy]);
    if (this.ally) on.add(this.ally);
    this.renderer.unitFilter = (u) => on.has(u);
    this.renderer.gl.domElement.classList.remove('fading');
    audio.worldMuted = false;
    this.begin();
    this.fit();
    if (!this.running) {
      this.running = true;
      this.last = performance.now();
      this.acc = 0;
      this.raf = requestAnimationFrame(this.frame);
    }
  }

  /** Dừng diễn (canvas vẫn giữ để lần sau diễn tiếp ngay). */
  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    audio.worldMuted = false;
  }

  /** Khoảng cách từ tướng tới hình nộm sao cho chiêu trúng mà vẫn gọn trong khung hình. */
  private gap(a: AbilityDef, hero: Unit): number {
    // Chiêu lùi / né: lướt hết tầm rồi đáp xuống ngay trước mặt hình nộm chứ không chồng lên nó
    if (a.mobility && a.ai === 'escape') return a.range + 1.8;
    switch (a.target) {
      case 'unit':
        return Math.min(a.range * 0.85, 6.5);
      case 'dir':
        return Math.min(a.range * 0.6, 7);
      case 'point':
        return Math.min(a.range * 0.75, 7.5);
      case 'ally':
        return 6.5;
      default:
        // Chiêu tự thân: toả quanh mình thì hình nộm đứng trong vùng toả; cường hoá đòn đánh thì đứng vừa tầm đánh
        return a.radius ? Math.min(a.radius * 0.55, 3.4) : Math.min(hero.stats.range + 0.6, 6);
    }
  }

  /** Đưa mọi thứ về vị trí đầu: tướng bên trái nhìn sang phải, hình nộm đối diện, đồng đội (nếu có) đứng chếch phía trước. */
  private begin() {
    const w = this.world;
    const hero = this.hero!;
    const dummy = this.dummy!;
    const a = hero.champ!.def.abilities[this.slot];
    w.restore();
    const gap = this.gap(a, hero);
    const place = (u: Unit, x: number, y: number, facing: number) => {
      u.pos.x = u.prevPos.x = x;
      u.pos.y = u.prevPos.y = y;
      u.facing = facing;
    };
    const x0 = CX - gap / 2;
    // Khung nhìn: lề hai bên đủ cho bảng tên (chiêu lướt để lại vệt sau lưng nên rộng hơn một chút), và chứa trọn
    // vùng toả của chiêu, dù vùng đó nằm quanh tướng, quanh hình nộm hay quanh đồng đội
    // Vùng toả quá rộng thì chấp nhận cắt bớt mép, đổi lại tướng không bị thu nhỏ tới mức khó nhìn
    const r = Math.min(a.radius ?? 0, 5.5);
    let left = a.mobility ? 3.8 : 3;
    let right = 3;
    if (r > 0) {
      const at = a.target === 'self' ? 0 : this.ally ? ALLY_DX : gap;
      left = Math.max(left, r + 0.4 - at);
      right = Math.max(right, r + 0.4 + at - gap);
    }
    this.span = (left + gap + right) / 2;
    this.cx = x0 - left + this.span;
    this.cy = CY + (this.ally ? ALLY_DY / 2 : 0);
    this.vert = Math.max(4, r + 0.8 + (this.ally ? ALLY_DY / 2 : 0));
    place(hero, x0, CY, 0);
    place(dummy, x0 + gap, CY, Math.PI);
    // Ai không diễn thì đứng thật xa bãi tập: tuy không được vẽ ra nhưng vẫn có mặt trong mô phỏng, đứng gần sẽ chắn
    // đạn hoặc hưởng nhờ phép hồi máu
    let away = 0;
    for (const u of w.champions) {
      if (u !== hero && u !== dummy && u !== this.ally) place(u, 16 + 6 * away++, u.team === 0 ? 16 : 124, 0);
    }
    if (this.ally) {
      place(this.ally, x0 + ALLY_DX, CY + ALLY_DY, -0.6);
      this.ally.hp = this.ally.stats.maxHp * 0.4;
      // Chiêu hồi máu thì cho chính tướng cũng đang mất máu, mới thấy được tác dụng
      if (a.heals || a.ai === 'heal') hero.hp = hero.stats.maxHp * 0.55;
    }
    this.phase = 'ready';
    this.t = 0;
    // Tiếng chiêu chỉ phát ở lượt diễn đầu; các lượt lặp lại sau đó im lặng cho đỡ ồn
    audio.worldMuted = this.runs > 0;
    this.runs++;
  }

  /** Một bước mô phỏng cùng kịch bản diễn: chờ một nhịp, tung chiêu, để hiệu ứng diễn hết, mờ đi rồi diễn lại. */
  private step() {
    const w = this.world;
    const hero = this.hero!;
    const dummy = this.dummy!;
    const a = hero.champ!.def.abilities[this.slot];
    // Không ai tự ý đánh ai: chỉ diễn đúng chiêu đang xem
    for (const u of w.champions) u.acquireT = 99;
    this.t += TICK;
    if (this.phase === 'ready' && this.t >= 0.7) {
      const tgt = a.target === 'unit' ? dummy : a.target === 'ally' ? this.ally : null;
      // Chiêu cho phe mình nhắm vào đồng đội; chiêu né thì lướt hết tầm về phía trước; chiêu nhảy tới một điểm thì đáp
      // sát bên hình nộm chứ không chồng lên nó; còn lại nhắm thẳng hình nộm
      let at = { x: dummy.pos.x, y: dummy.pos.y };
      if (this.ally && friendly(a) && a.target !== 'dir') at = { x: this.ally.pos.x, y: this.ally.pos.y };
      else if (a.mobility && a.ai === 'escape') at = { x: hero.pos.x + a.range, y: hero.pos.y };
      else if (a.mobility && a.target === 'point') at.x -= 1.3;
      w.cast(hero, this.slot, at, tgt);
      // Chiêu cường hoá đòn đánh: cho tướng đánh thường vài phát để thấy đòn được cường hoá ra sao
      if (a.ai === 'steroid') w.orderAttack(hero, dummy);
      this.phase = 'acting';
      this.t = 0;
    } else if (this.phase === 'acting') {
      const hold = a.ai === 'steroid' ? 3.4 : 1.7;
      const busy = w.projectiles.length > 0 || w.areas.length > 0 || !!hero.dash || !!dummy.dash;
      if ((this.t >= hold && !busy) || this.t >= 6.5) {
        w.orderStop(hero);
        this.phase = 'rest';
        this.t = 0;
      }
    } else if (this.phase === 'rest' && this.t >= 0.7) {
      this.phase = 'fade';
      this.t = 0;
      this.renderer?.gl.domElement.classList.add('fading');
    } else if (this.phase === 'fade' && this.t >= 0.28) {
      this.begin();
      this.renderer?.gl.domElement.classList.remove('fading');
    }
    // Hình nộm không được gục giữa chừng
    if (dummy.hp < dummy.stats.maxHp * 0.15) dummy.hp = dummy.stats.maxHp * 0.15;
    w.tick(TICK);
  }

  private frame = (now: number) => {
    if (!this.running || !this.renderer) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (this.host.clientWidth < 2) return;
    this.acc += dt;
    let steps = 0;
    while (this.acc >= TICK && steps++ < 4) {
      this.step();
      this.acc -= TICK;
    }
    if (this.acc > TICK) this.acc = 0;
    this.renderer.frame(dt, this.acc / TICK);
  };

  /** Chỉnh cỡ canvas và độ phóng theo khung chứa: khung hẹp thì lùi camera ra để vẫn thấy cả tướng lẫn hình nộm. */
  private fit() {
    const r = this.renderer;
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!r || w < 2 || h < 2) return;
    r.resize();
    // Camera cách tâm nhìn 34 × zoom, góc mở dọc 38°, chúc xuống 56°: nửa bề ngang mặt đất thấy được ≈ 11,7 × zoom × tỉ lệ
    // khung, nửa bề dọc ≈ 14,1 × zoom. Chọn độ phóng nhỏ nhất chứa đủ cả hai chiều.
    r.zoom = Math.max(0.36, Math.min(1.3, Math.max(this.span / (11.7 * (w / h)), this.vert / 11.6)));
    // Tâm nhìn đặt lùi lên trên: chân tướng nằm hơi dưới giữa khung, chừa chỗ cho thân hình và bảng tên phía trên
    r.camTarget.set(this.cx, 0, this.cy - 2.2 * r.zoom);
  }

  dispose() {
    this.stop();
    this.observer.disconnect();
    if (this.renderer) {
      const gl = this.renderer.gl;
      this.renderer.dispose();
      gl.forceContextLoss();
      this.renderer = null;
    }
  }
}
