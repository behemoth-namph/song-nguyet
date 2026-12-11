// Điều khiển của người chơi: chuột, bàn phím, camera.

import { World } from './sim/world';
import { Unit } from './sim/unit';
import type { Command } from './sim/commands';
import { Vec, dist, norm } from './sim/types';
import { WARD } from './sim/items';
import { GameRenderer } from './render/scene';
import { Hud } from './ui/hud';
import { settings, comboOf, Action } from './settings';

export class Input {
  aiming: number | null = null;
  /** Thời gian còn lại của vòng tầm đánh loé lên khi phím di chuyển tấn công ra lệnh ngay. */
  private attackFlash = 0;
  hovered: Unit | null = null;
  private mx = window.innerWidth / 2;
  private my = window.innerHeight / 2;
  private inside = false;
  private keys = new Set<string>();
  /** Các hành động "giữ phím" đang được giữ (bảng điểm, đưa camera về tướng), theo mã phím đang giữ. */
  private held = new Map<string, Action>();
  private abort = new AbortController();
  /** Đang ngắm kiểu "bấm chuột trái để dùng" (kiểu thường, hoặc bấm vào nút chiêu trên HUD). */
  private sticky = false;
  /** Phím đang giữ để ngắm ở kiểu "thả phím để dùng". */
  private aimCode = '';
  /** Đã bấm phím di chuyển tấn công, đang chờ bấm chuột trái chọn điểm tới. */
  attackAim = false;

  /**
   * `send` nhận mọi lệnh điều khiển tướng: chơi một mình thì áp dụng ngay, chơi mạng thì gửi lên máy chủ.
   */
  constructor(
    private world: World, private r: GameRenderer, private hud: Hud, private send: (c: Command) => void,
    private onPause: () => void, private isPaused: () => boolean,
  ) {
    const sig = { signal: this.abort.signal };
    const cv = r.gl.domElement;
    window.addEventListener('mousemove', (e) => {
      this.mx = e.clientX;
      this.my = e.clientY;
      this.inside = true;
    }, sig);
    document.addEventListener('mouseleave', () => (this.inside = false), sig);
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.held.clear();
      this.inside = false;
      this.hud.showBoard(false);
    }, sig);
    window.addEventListener('contextmenu', (e) => e.preventDefault(), sig);
    // Bỏ tiêu điểm khỏi nút vừa bấm để phím Space / Enter không kích hoạt lại nút đó
    window.addEventListener('click', () => {
      const el = document.activeElement;
      if (el instanceof HTMLButtonElement) el.blur();
    }, sig);
    cv.addEventListener('mousedown', (e) => this.mouseDown(e), sig);
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      r.zoom = Math.max(0.6, Math.min(1.7, r.zoom * (e.deltaY > 0 ? 1.08 : 0.926)));
    }, { signal: this.abort.signal, passive: false });
    window.addEventListener('keydown', (e) => this.keyDown(e), sig);
    window.addEventListener('keyup', (e) => this.keyUp(e), sig);
  }

  private get me(): Unit {
    return this.world.human!;
  }

  private ground(): Vec {
    const p = this.r.screenToGround(this.mx, this.my);
    if (p) return p;
    const me = this.me;
    return { x: me.pos.x + Math.cos(me.facing) * 3, y: me.pos.y + Math.sin(me.facing) * 3 };
  }

  private mouseDown(e: MouseEvent) {
    if (this.isPaused() || this.world.winner !== null) return;
    const me = this.me;
    if (e.button === 2) {
      if (this.aiming !== null || this.attackAim) {
        this.cancelAim();
        return;
      }
      if (!me.alive) return;
      // Shift + chuột phải: di chuyển tấn công (như Liên Minh)
      if (e.shiftKey) {
        this.attackMoveAt(e.clientX, e.clientY);
        return;
      }
      const target = this.r.pickUnit(e.clientX, e.clientY, (u) => u.team !== me.team && !u.invulnerable);
      if (target) {
        this.send({ t: 'attack', id: target.id });
        this.r.moveMarker(target.pos, true);
        return;
      }
      const p = this.r.screenToGround(e.clientX, e.clientY);
      if (p) {
        this.send({ t: 'move', x: p.x, y: p.y });
        this.r.moveMarker(this.world.nav.nearestFree(p));
      }
    } else if (e.button === 0) {
      if (this.aiming !== null) this.fire(this.aiming);
      else if (this.attackAim) {
        this.attackAim = false;
        if (me.alive) this.attackMoveAt(e.clientX, e.clientY);
      }
    }
  }

  private cancelAim() {
    this.aiming = null;
    this.sticky = false;
    this.aimCode = '';
    this.attackAim = false;
  }

  /** Di chuyển tấn công tới một điểm trên màn hình: nếu trúng kẻ địch thì đánh thẳng kẻ đó. */
  private attackMoveAt(sx: number, sy: number) {
    const me = this.me;
    const t = this.r.pickUnit(sx, sy, (u) => u.team !== me.team && !u.invulnerable);
    const p = this.r.screenToGround(sx, sy);
    if (t) this.send({ t: 'attack', id: t.id });
    else if (p) this.send({ t: 'amove', x: p.x, y: p.y });
    if (t || p) this.r.moveMarker(t ? t.pos : p!, true);
  }

  /**
   * Bắt đầu ngắm một chiêu. `sticky` = chờ bấm chuột trái để dùng (kiểu thường, hoặc bấm nút trên HUD);
   * ngược lại chiêu được dùng khi thả phím `code`.
   */
  beginAim(slot: number, sticky = false, code = '') {
    if (!this.ready(slot)) return;
    this.attackAim = false;
    this.aiming = slot;
    this.sticky = sticky;
    this.aimCode = code;
  }

  /** Dùng chiêu ngay tại vị trí con trỏ, không qua bước ngắm. */
  quickCast(slot: number) {
    if (!this.ready(slot)) return;
    this.fire(slot);
  }

  /** Kiểm tra chiêu dùng được chưa; chiêu tự thân thì dùng luôn. Trả về true nếu còn cần chọn mục tiêu. */
  private ready(slot: number): boolean {
    const me = this.me;
    const err = this.world.castBlock(me, slot);
    if (err) {
      this.hud.toast(err);
      return false;
    }
    if (me.champ!.def.abilities[slot].target === 'self') {
      this.send({ t: 'cast', slot, x: me.pos.x, y: me.pos.y });
      return false;
    }
    return true;
  }

  private fire(slot: number) {
    const me = this.me;
    const def = me.champ!.def.abilities[slot];
    const p = this.ground();
    let unit: Unit | null = null;
    if (def.target === 'unit') {
      const ok = (u: Unit) => u.team !== me.team && !u.isStructure && !u.invulnerable && (!def.champOnly || u.kind === 'champion');
      unit = this.r.pickUnit(this.mx, this.my, ok);
      if (!unit) {
        // Trợ ngắm: lấy kẻ địch gần con trỏ nhất, ưu tiên tướng
        let best = 3.2;
        for (const u of this.world.units) {
          if (!u.alive || !ok(u) || !this.world.sees(me.team, u)) continue;
          const d = dist(u.pos, p) - (u.kind === 'champion' ? 1 : 0);
          if (d < best) {
            best = d;
            unit = u;
          }
        }
      }
    } else if (def.target === 'ally') {
      unit = this.r.pickUnit(this.mx, this.my, (u) => u.team === me.team && u.kind === 'champion');
    }
    if (def.target === 'unit' && !unit) this.hud.toast(def.champOnly ? 'Chỉ dùng lên tướng địch' : 'Cần chọn một kẻ địch');
    else this.send(unit ? { t: 'cast', slot, x: p.x, y: p.y, id: unit.id } : { t: 'cast', slot, x: p.x, y: p.y });
    this.aiming = null;
    this.sticky = false;
    this.aimCode = '';
  }

  summoner(idx: number) {
    const p = this.ground();
    this.send({ t: 'sum', idx, x: p.x, y: p.y });
  }

  levelUp(slot: number) {
    this.send({ t: 'level', slot });
  }

  /** Cắm mắt tại con trỏ (xa quá tầm thì cắm ở điểm xa nhất với tới được). Báo lý do nếu chưa cắm được. */
  ward() {
    const me = this.me;
    const c = me.champ!;
    const why = !c.trinket ? `Chưa có mắt: mở cửa hàng (${settings.key('shop')}) lấy Mắt Canh, giá 0 vàng`
      : !me.alive ? 'Đang chờ hồi sinh' : c.wardCd > 0 ? `Mắt còn ${Math.ceil(c.wardCd)} giây nữa mới hồi` : me.stunned ? 'Đang bị khống chế' : null;
    if (why) {
      this.hud.toast(why);
      return;
    }
    const g = this.ground();
    const dir = norm(g.x - me.pos.x, g.y - me.pos.y);
    const d = Math.min(WARD.range, dist(me.pos, g));
    this.send({ t: 'ward', x: me.pos.x + dir.x * d, y: me.pos.y + dir.y * d });
  }

  private keyDown(e: KeyboardEvent) {
    // Alt một mình sẽ mở trình đơn của trình duyệt trên Windows
    if (e.key === 'Alt') e.preventDefault();
    const combo = comboOf(e);
    const action = combo ? settings.actionFor(combo) : null;
    // Phím đã gán cho game thì không để trình duyệt xử lý (Tab chuyển tiêu điểm, Space cuộn trang, Ctrl+E…)
    if (action || e.code === 'Tab' || e.code === 'Space') e.preventDefault();
    if (e.repeat) return;
    this.keys.add(e.code);
    if (this.world.winner !== null) return;
    if (e.code === 'Escape') {
      if (this.hud.shopOpen) this.hud.toggleShop(false);
      else if (this.aiming !== null || this.attackAim) this.cancelAim();
      else this.onPause();
      return;
    }
    if (this.isPaused() || !action) return;
    this.trigger(action, e.code);
  }

  private trigger(action: Action, code: string) {
    switch (action) {
      case 'cast0': case 'cast1': case 'cast2': case 'cast3': {
        const slot = Number(action.slice(4));
        if (settings.castMode === 'quick') this.quickCast(slot);
        else this.beginAim(slot, settings.castMode === 'normal', code);
        break;
      }
      case 'quick0': case 'quick1': case 'quick2': case 'quick3':
        this.quickCast(Number(action.slice(5)));
        break;
      case 'level0': case 'level1': case 'level2': case 'level3':
        this.levelUp(Number(action.slice(5)));
        break;
      case 'sum0':
        this.summoner(0);
        break;
      case 'sum1':
        this.summoner(1);
        break;
      case 'ward':
        this.ward();
        break;
      case 'recall':
        this.send({ t: 'recall' });
        break;
      case 'stop':
        this.cancelAim();
        this.send({ t: 'stop' });
        break;
      case 'attackMove':
        if (!this.me.alive) break;
        if (settings.attackMoveClick) {
          // Ra lệnh ngay: vẫn loé vòng tầm đánh một lát để thấy mình với tới đâu
          this.attackFlash = 0.7;
          this.attackMoveAt(this.mx, this.my);
        } else {
          this.cancelAim();
          this.attackAim = true;
        }
        break;
      case 'shop':
        this.hud.toggleShop();
        break;
      case 'camLock':
        this.r.camLocked = !this.r.camLocked;
        this.hud.toast(this.r.camLocked ? 'Camera: khoá theo tướng' : 'Camera: tự do (đưa chuột ra mép màn hình để cuộn)');
        break;
      case 'help':
        this.hud.toggleHelp();
        break;
      case 'board':
        this.held.set(code, action);
        this.hud.showBoard(true);
        break;
      case 'camCenter':
        this.held.set(code, action);
        break;
    }
  }

  private keyUp(e: KeyboardEvent) {
    if (e.key === 'Alt') e.preventDefault();
    this.keys.delete(e.code);
    const heldAction = this.held.get(e.code);
    if (heldAction) {
      this.held.delete(e.code);
      if (heldAction === 'board') this.hud.showBoard(false);
    }
    // Kiểu "giữ để ngắm, thả để dùng"
    if (this.aiming !== null && !this.sticky && this.aimCode === e.code && !this.isPaused()) this.fire(this.aiming);
  }

  /** Gọi mỗi khung hình: cập nhật vùng ngắm, đơn vị dưới con trỏ và camera. */
  update(dt: number) {
    const me = this.me;
    const r = this.r;
    if (this.aiming !== null && (this.world.castBlock(me, this.aiming) || this.isPaused())) this.cancelAim();
    if (this.attackAim && (!me.alive || this.isPaused())) this.attackAim = false;
    this.attackFlash = Math.max(0, this.attackFlash - dt);
    r.setAttackRange(me.alive && (this.attackAim || this.attackFlash > 0));

    const over = document.elementFromPoint(this.mx, this.my) === r.gl.domElement;
    this.hovered = over ? r.pickUnit(this.mx, this.my, (u) => u !== me) : null;
    r.setHover(this.hovered);
    r.gl.domElement.style.cursor = this.aiming !== null || this.attackAim ? 'crosshair' : this.hovered && this.hovered.team !== me.team ? 'pointer' : 'default';

    if (this.aiming !== null) {
      const def = me.champ!.def.abilities[this.aiming];
      const g = this.ground();
      const dir = norm(g.x - me.pos.x, g.y - me.pos.y);
      let point = g;
      const d = dist(me.pos, g);
      if (def.target === 'point' && d > def.range) point = { x: me.pos.x + dir.x * def.range, y: me.pos.y + dir.y * def.range };
      r.setAim({ def, dir, point });
    } else r.setAim(null);

    // Camera
    let center = false;
    for (const a of this.held.values()) if (a === 'camCenter') center = true;
    if (center) {
      r.camTarget.x = me.pos.x;
      r.camTarget.z = me.pos.y;
    }
    let px = 0;
    let pz = 0;
    if (this.keys.has('ArrowLeft')) px -= 1;
    if (this.keys.has('ArrowRight')) px += 1;
    if (this.keys.has('ArrowUp')) pz -= 1;
    if (this.keys.has('ArrowDown')) pz += 1;
    if (!r.camLocked && this.inside && document.hasFocus()) {
      const m = 14;
      if (this.mx < m) px -= 1;
      if (this.mx > window.innerWidth - m) px += 1;
      if (this.my < m) pz -= 1;
      if (this.my > window.innerHeight - m) pz += 1;
    }
    if (px || pz) {
      if (r.camLocked && (this.keys.has('ArrowLeft') || this.keys.has('ArrowRight') || this.keys.has('ArrowUp') || this.keys.has('ArrowDown'))) r.camLocked = false;
      r.camTarget.x += px * 46 * r.zoom * dt;
      r.camTarget.z += pz * 46 * r.zoom * dt;
    }
  }

  dispose() {
    this.abort.abort();
  }
}
