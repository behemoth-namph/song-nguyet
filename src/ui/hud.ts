// Giao diện trong trận: thanh kỹ năng, máu / năng lượng, bản đồ nhỏ, cửa hàng, bảng điểm, thông báo.

import { audio } from '../audio';
import { World, Fx, xpToNext, MAX_LEVEL, RECALL_TIME, SUMMONER_CD } from '../sim/world';
import { Unit } from '../sim/unit';
import { Vec, NEUTRAL } from '../sim/types';
import { MAP_W, MAP_H } from '../sim/map';
import { settings, Action } from '../settings';
import { ITEMS, ITEM_BY_ID, MAX_ITEMS, BUILDS, BUILDS_INTO, WARD, ItemDef, RecipeNode, buyCheck, recipeTree, finalBuild, sellPrice, statLines } from '../sim/items';
import type { Command } from '../sim/commands';
import { GameRenderer } from '../render/scene';
import { TEAM_COLOR_CSS, faceHtml } from '../render/models';
import { icon, abilityIcon, passiveIcon, itemIcon, SUMMONER_ICONS, RECALL_ICON, WARD_ICON, BUFF_ICONS } from './icons';
import { moonsHtml } from './backdrop';

const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');
// Tên người chơi do người khác nhập nên phải thoát ký tự trước khi chèn vào HTML
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const fmtTime = (t: number) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const TEAM_NAMES = ['Bình Minh', 'Hoàng Hôn'];
const TEAM_CLASS = ['dawn', 'dusk'];
const SUMMONERS = [
  { cls: 'flash', name: 'Tốc Biến', desc: 'Dịch chuyển tức thời một đoạn ngắn về phía con trỏ.' },
  { cls: 'heal', name: 'Hồi Phục', desc: 'Hồi máu và tăng tốc chạy cho bản thân và đồng minh yếu máu nhất gần đó.' },
];
/** Ba bậc trang bị trong cửa hàng: mua mảnh nhỏ trước, rồi ghép dần lên. */
const SHOP_TIERS: { tier: ItemDef['tier']; name: string; note: string }[] = [
  { tier: 1, name: 'Mảnh ghép', note: 'Rẻ, mua được ngay từ đầu trận' },
  { tier: 2, name: 'Đồ trung cấp', note: 'Ghép từ hai mảnh' },
  { tier: 3, name: 'Đồ hoàn chỉnh', note: 'Ghép từ mảnh và đồ trung cấp' },
];
const TIER_NAME: Record<number, string> = { 1: 'Mảnh ghép', 2: 'Đồ trung cấp', 3: 'Đồ hoàn chỉnh' };
const ROLE_NAME: Record<string, string> = { tank: 'đỡ đòn', mage: 'pháp sư', assassin: 'sát thủ', marksman: 'xạ thủ', support: 'hỗ trợ', fighter: 'đấu sĩ' };
const num = (n: number) => Math.round(n).toLocaleString('vi-VN');
const CAST: Action[] = ['cast0', 'cast1', 'cast2', 'cast3'];
const QUICK: Action[] = ['quick0', 'quick1', 'quick2', 'quick3'];
const LEVEL: Action[] = ['level0', 'level1', 'level2', 'level3'];
const SUMS: Action[] = ['sum0', 'sum1'];

export interface HudActions {
  cast(slot: number): void;
  level(slot: number): void;
  summoner(idx: number): void;
  /** Cắm mắt tại con trỏ. */
  ward(): void;
  recall(): void;
  /** Gửi một lệnh điều khiển tướng (mua / bán đồ…). */
  command(c: Command): void;
  minimap(pos: Vec, button: number): void;
  /** Nút sau khi trận kết thúc: chơi trận mới (một mình) hoặc về phòng chờ (chơi mạng). */
  restart(): void;
  resume(): void;
  /** Nút rời trận trong bảng tạm dừng. */
  quit(): void;
  /** Mở bảng cài đặt phím tắt. */
  settings(): void;
}

export interface HudOptions {
  /** Trận chơi mạng: không tạm dừng được, có chỉ báo độ trễ, tên nút khác. */
  online?: boolean;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}

export class Hud {
  readonly root: HTMLElement;
  shopOpen = false;
  private shopSel = '';
  private q: <T extends HTMLElement = HTMLElement>(sel: string) => T;
  private cache = new Map<string, string>();
  private mini: HTMLCanvasElement;
  private miniCtx: CanvasRenderingContext2D;
  private miniScale: number;
  private frameNo = 0;
  private toastT = 0;
  private announceT = 0;
  private itemCount = -1;
  private ended = false;
  private online: boolean;
  private offSettings: () => void;

  constructor(parent: HTMLElement, private world: World, private r: GameRenderer, private act: HudActions, opts: HudOptions = {}) {
    this.online = !!opts.online;
    const me = world.human!;
    const def = me.champ!.def;
    this.root = el('div', 'hud');
    this.root.style.setProperty('--c', hex(def.color));
    this.root.style.setProperty('--a', hex(def.accent));
    this.root.innerHTML = `
      <div class="top">
        <div class="score">
          <span class="team dawn"><em>${TEAM_NAMES[0]}</em><b data-id="k0">0</b></span>
          <span class="clock">${moonsHtml('mark')}<b data-id="clock">00:00</b></span>
          <span class="team dusk"><b data-id="k1">0</b><em>${TEAM_NAMES[1]}</em></span>
        </div>
        <div class="mine" data-id="mine"></div>
        <div class="netstat hidden" data-id="net"></div>
      </div>
      <div class="announce" data-id="announce"></div>
      <div class="feed" data-id="feed"></div>
      <div class="floats" data-id="floats"></div>
      <div class="hover" data-id="hover"></div>
      <div class="toast" data-id="toast"></div>
      <div class="recall" data-id="recall"><span>Đang biến về…</span><i><b data-id="recallfill"></b></i></div>
      <div class="bottom">
        <div class="stats" data-id="stats"></div>
        <div class="panel">
          <div class="buffs" data-id="buffs"></div>
          <div class="deck">
            <div class="portrait" data-id="portrait" title="Vòng ngoài là kinh nghiệm tới cấp kế tiếp">
              <span class="init">${faceHtml(def)}</span>
              <span class="lvl" data-id="lvl">1</span>
            </div>
            <div class="center">
              <div class="abilities" data-id="abilities"></div>
              <div class="bar hp" data-id="hpbar"><i data-id="hpfill"></i><span data-id="hptext"></span></div>
              <div class="bar mp"><i data-id="mpfill"></i><span data-id="mptext"></span></div>
            </div>
            <div class="inv">
              <div class="items" data-id="items"></div>
              <button class="gold" data-id="shopbtn">${icon('two-coins')}<b data-id="gold">0</b></button>
            </div>
          </div>
        </div>
        <div class="miniwrap"><canvas data-id="minimap"></canvas></div>
      </div>
      <div class="tooltip" data-id="tooltip"></div>
      <div class="deathveil" data-id="death"><div><small>Bạn đã bị hạ gục</small><b data-id="deathT">0</b><small>giây nữa hồi sinh</small></div></div>
      <div class="modal shop hidden" data-id="shop">
        <div class="box">
          <header><h2>Cửa hàng</h2><span class="note" data-id="shopnote"></span><button class="x" data-id="shopclose" aria-label="Đóng">✕</button></header>
          <div class="rec" data-id="shoprec"></div>
          <div class="trinket" data-id="shopward"></div>
          <div class="cols">
            <div class="grid" data-id="shopgrid"></div>
            <aside class="detail" data-id="shopdetail"></aside>
          </div>
          <footer>Bấm để xem công thức, bấm đúp hoặc chuột phải để mua. Món nào đã có mảnh thì chỉ trả phần còn thiếu. Chuột phải vào ô đồ trên thanh kỹ năng để bán, hoàn lại 60%. Chỉ mua bán được khi đứng ở căn cứ hoặc đang chờ hồi sinh.</footer>
        </div>
      </div>
      <div class="modal board hidden" data-id="board"><div class="box" data-id="boardbox"></div></div>
      <div class="modal pause hidden" data-id="pause">
        <div class="box">
          <h2>${this.online ? 'Trận đang diễn ra' : 'Tạm dừng'}</h2>
          ${this.online ? '<p class="note">Khi chơi mạng trận đấu không dừng lại. Nếu bạn rời trận, máy sẽ điều khiển tướng của bạn.</p>' : ''}
          <div class="keys" data-id="pausekeys"></div>
          <div class="btns"><button class="btn gold" data-id="resume">Tiếp tục</button><button class="btn line" data-id="keys">Cài đặt</button><button class="btn line" data-id="quit">${this.online ? 'Rời trận' : 'Về màn hình chính'}</button></div>
        </div>
      </div>
      <div class="modal end hidden" data-id="end"><div class="box" data-id="endbox"></div></div>
      <div class="help" data-id="help"></div>
      <div class="netveil" data-id="veil"><div><b data-id="veiltext"></b><i><u data-id="veilbar"></u></i></div></div>
    `;
    parent.appendChild(this.root);
    this.q = <T extends HTMLElement>(id: string) => this.root.querySelector(`[data-id="${id}"]`) as T;

    // Thanh kỹ năng
    const ab = this.q('abilities');
    const pv = el('div', 'ab small passive');
    pv.innerHTML = `<span class="icon">${passiveIcon(def)}</span><span class="cd"></span>`;
    pv.dataset.id = 'passive';
    pv.addEventListener('mouseenter', () => this.tip(pv, `<h4>${def.passive.name}<em>Nội tại</em></h4><p>${def.passive.desc}</p>`));
    pv.addEventListener('mouseleave', () => this.hideTip());
    ab.appendChild(pv);
    def.abilities.forEach((a, i) => {
      const b = el('div', 'ab' + (i === 3 ? ' ult' : ''));
      b.dataset.slot = String(i);
      b.innerHTML = `<span class="icon">${abilityIcon(def, i)}</span><span class="key" data-key="cast${i}"></span><span class="cost"></span>
        <span class="cd"></span><span class="pips"></span><button class="plus" data-level="${i}">+</button>`;
      b.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        if ((e.target as HTMLElement).classList.contains('plus')) this.act.level(i);
        else if (e.button === 0) this.act.cast(i);
      });
      b.addEventListener('mouseenter', () => this.showAbilityTip(i, b));
      b.addEventListener('mouseleave', () => this.hideTip());
      ab.appendChild(b);
    });
    ab.appendChild(el('span', 'sep'));
    SUMMONERS.forEach((s, i) => {
      const b = el('div', 'ab small ' + s.cls);
      b.dataset.sum = String(i);
      b.innerHTML = `<span class="icon">${icon(SUMMONER_ICONS[i])}</span><span class="key" data-key="sum${i}"></span><span class="cd"></span>`;
      b.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        this.act.summoner(i);
      });
      b.addEventListener('mouseenter', () => this.tip(b, `<h4>${s.name} <kbd>${settings.key(SUMS[i])}</kbd></h4><p>${s.desc}</p><small>Hồi chiêu ${SUMMONER_CD[i]} giây</small>`));
      b.addEventListener('mouseleave', () => this.hideTip());
      ab.appendChild(b);
    });
    // Mắt: phụ kiện lấy miễn phí ở cửa hàng, cắm tại con trỏ
    const wd = el('div', 'ab small wardbtn');
    wd.dataset.id = 'wardbtn';
    wd.innerHTML = `<span class="icon">${icon(WARD_ICON)}</span><span class="key" data-key="ward"></span><span class="cd"></span>`;
    wd.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      // Chưa có mắt thì bấm vào là mở cửa hàng để lấy
      if (me.champ!.trinket) this.act.ward();
      else this.toggleShop(true);
    });
    wd.addEventListener('mouseenter', () => this.tip(wd, `<h4>${WARD.name} <kbd>${settings.key('ward')}</kbd></h4><p>${WARD.desc}</p>
      <p>${me.champ!.trinket ? 'Cắm tại con trỏ, xa nhất ' + WARD.range + ' đơn vị. Giữ được ' + WARD.max + ' mắt cùng lúc.' : 'Chưa có: lấy ở cửa hàng, giá 0 vàng.'}</p><small>Hồi chiêu ${WARD.cd} giây</small>`));
    wd.addEventListener('mouseleave', () => this.hideTip());
    ab.appendChild(wd);
    const rc = el('div', 'ab small recallbtn');
    rc.innerHTML = `<span class="icon">${icon(RECALL_ICON)}</span><span class="key" data-key="recall"></span>`;
    rc.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      this.act.recall();
    });
    rc.addEventListener('mouseenter', () => this.tip(rc, `<h4>Biến Về <kbd>${settings.key('recall')}</kbd></h4><p>Đứng yên ${RECALL_TIME} giây để dịch chuyển về căn cứ. Bị gián đoạn nếu di chuyển hoặc nhận sát thương.</p>`));
    rc.addEventListener('mouseleave', () => this.hideTip());
    ab.appendChild(rc);

    // Túi đồ
    const items = this.q('items');
    for (let i = 0; i < MAX_ITEMS; i++) {
      const s = el('div', 'slot');
      s.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        if (me.champ!.items[i]) this.act.command({ t: 'sell', idx: i });
      });
      s.addEventListener('mouseenter', () => {
        const id = me.champ!.items[i];
        if (!id) return;
        const into = (BUILDS_INTO[id] ?? []).map((x) => ITEM_BY_ID[x].name).join(', ');
        this.tip(s, `<h4>${ITEM_BY_ID[id].name}<em>${TIER_NAME[ITEM_BY_ID[id].tier]}</em></h4><p>${ITEM_BY_ID[id].desc}</p>${into ? `<p>Ghép thành: ${into}</p>` : ''}<small>Chuột phải để bán, nhận lại ${num(sellPrice(id))} vàng</small>`);
      });
      s.addEventListener('mouseleave', () => this.hideTip());
      items.appendChild(s);
    }
    this.q('shopbtn').addEventListener('click', () => this.toggleShop());
    this.q('shopclose').addEventListener('click', () => this.toggleShop(false));
    this.buildShop();
    this.q('resume').addEventListener('click', () => this.act.resume());
    this.q('quit').addEventListener('click', () => this.act.quit());
    this.q('keys').addEventListener('click', () => this.act.settings());
    this.refreshKeys();
    this.offSettings = settings.onChange(() => this.refreshKeys());

    // Bản đồ nhỏ
    // Cỡ hiển thị tính bằng rem để bản đồ nhỏ co giãn cùng giao diện; ảnh vẽ ở độ phân giải cố định, đủ nét
    this.mini = this.q<HTMLCanvasElement>('minimap');
    this.miniScale = 3;
    this.mini.width = MAP_W * this.miniScale;
    this.mini.height = MAP_H * this.miniScale;
    this.mini.style.width = (MAP_W * 1.3) / 16 + 'rem';
    this.mini.style.height = (MAP_H * 1.3) / 16 + 'rem';
    this.miniCtx = this.mini.getContext('2d')!;
    this.miniCtx.scale(this.miniScale, this.miniScale);
    const miniEvent = (e: MouseEvent) => {
      const rect = this.mini.getBoundingClientRect();
      this.act.minimap({ x: ((e.clientX - rect.left) / rect.width) * MAP_W, y: ((e.clientY - rect.top) / rect.height) * MAP_H }, e.button);
    };
    this.mini.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      miniEvent(e);
    });
    this.mini.addEventListener('mousemove', (e) => {
      if (e.buttons & 1) miniEvent({ clientX: e.clientX, clientY: e.clientY, button: 0 } as MouseEvent);
    });
    this.mini.addEventListener('contextmenu', (e) => e.preventDefault());

    setTimeout(() => this.q('help').classList.add('fade'), 14000);
  }

  /** Bảng phím tắt, dựng theo bộ phím người chơi đang dùng. */
  static helpHtml(online = false) {
    const k = (a: Action) => settings.key(a);
    const cast = {
      normal: 'Hiện vùng ngắm, chuột trái để dùng chiêu',
      quick: 'Dùng chiêu ngay tại con trỏ',
      indicator: 'Giữ để ngắm, thả để dùng chiêu',
    }[settings.castMode];
    const rows: [string, string][] = [
      ['Chuột phải', 'Di chuyển / tấn công mục tiêu'],
      [settings.keys(CAST), cast],
    ];
    if (settings.castMode !== 'quick') rows.push([settings.keys(QUICK), 'Dùng chiêu nhanh tại con trỏ']);
    rows.push(
      [settings.keys(LEVEL), 'Nâng cấp chiêu'],
      [`${k('sum0')} · ${k('sum1')}`, 'Tốc Biến · Hồi Phục'],
      [k('ward'), 'Cắm mắt tại con trỏ (lấy mắt ở cửa hàng, 0 vàng)'],
      [k('attackMove'), settings.attackMoveClick ? 'Di chuyển tấn công tới con trỏ' : 'Di chuyển tấn công (rồi chuột trái)'],
      [k('stop'), 'Dừng lại'],
      [k('recall'), 'Biến về căn cứ'],
      [k('shop'), 'Cửa hàng'],
      [k('board'), 'Bảng điểm (giữ)'],
      [`${k('camLock')} · ${k('camCenter')}`, 'Khoá / mở camera · Về tướng'],
      ['Lăn chuột', 'Phóng to / thu nhỏ'],
      ['Esc', online ? 'Tuỳ chọn / cài đặt phím / rời trận' : 'Tạm dừng / cài đặt phím'],
    );
    return rows.map(([key, v]) => `<div><kbd>${key}</kbd><span>${v}</span></div>`).join('');
  }

  /** Cập nhật mọi nhãn phím trên giao diện theo cài đặt hiện tại. */
  private refreshKeys() {
    for (const e of this.root.querySelectorAll<HTMLElement>('[data-key]')) e.textContent = settings.key(e.dataset.key as Action);
    for (const e of this.root.querySelectorAll<HTMLElement>('[data-level]')) e.title = `Nâng cấp (${settings.key(LEVEL[Number(e.dataset.level)])})`;
    this.q('shopbtn').title = `Mở cửa hàng (${settings.key('shop')})`;
    const help = Hud.helpHtml(this.online);
    this.q('pausekeys').innerHTML = help;
    this.q('help').innerHTML = `${help}<small>Bấm ${settings.key('help')} để ẩn / hiện bảng này · Esc để đổi phím</small>`;
  }

  private set(id: string, text: string) {
    if (this.cache.get(id) === text) return;
    this.cache.set(id, text);
    this.q(id).textContent = text;
  }

  private html(id: string, html: string) {
    if (this.cache.get(id) === html) return;
    this.cache.set(id, html);
    this.q(id).innerHTML = html;
  }

  private style(id: string, prop: string, value: string) {
    const key = id + ':' + prop;
    if (this.cache.get(key) === value) return;
    this.cache.set(key, value);
    this.q(id).style.setProperty(prop, value);
  }

  // ------------------------------------------------------------------ tooltip & thông báo

  private tip(anchor: HTMLElement, html: string) {
    const t = this.q('tooltip');
    t.innerHTML = html;
    t.classList.add('show');
    const r = anchor.getBoundingClientRect();
    const w = t.offsetWidth;
    t.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
    t.style.top = r.top - t.offsetHeight - 10 + 'px';
  }

  private hideTip() {
    this.q('tooltip').classList.remove('show');
  }

  private showAbilityTip(slot: number, anchor: HTMLElement) {
    const c = this.world.human!.champ!;
    const a = c.def.abilities[slot];
    const rank = c.ranks[slot];
    const list = (arr: number[]) => arr.map((v, i) => (i === rank - 1 ? `<b>${v}</b>` : String(v))).join(' / ');
    this.tip(
      anchor,
      `<h4>${a.name} <kbd>${settings.key(CAST[slot])}</kbd><em>Cấp ${rank}/${a.cd.length}</em></h4><p>${a.desc}</p>
       <small>Hồi chiêu: ${list(a.cd)} giây</small><small>Năng lượng: ${list(a.cost)}</small>${a.range ? `<small>Tầm: ${a.range}</small>` : ''}`,
    );
  }

  toast(msg: string) {
    const t = this.q('toast');
    t.textContent = msg;
    t.classList.add('show');
    this.toastT = 1.6;
  }

  handleFx(fx: Fx) {
    if (fx.type === 'text') {
      if (fx.color === '#ffd84a' && fx.text.startsWith('+')) audio.ui('gold');
      const p = this.r.worldToScreen(fx.pos.x, fx.pos.y, 2.6);
      if (!p.visible) return;
      const f = el('span', 'float' + (fx.big ? ' big' : ''));
      f.textContent = fx.text;
      f.style.color = fx.color;
      f.style.left = p.x + (Math.random() - 0.5) * 36 + 'px';
      f.style.top = p.y + 'px';
      const box = this.q('floats');
      box.appendChild(f);
      if (box.childElementCount > 40) box.firstElementChild!.remove();
      setTimeout(() => f.remove(), 900);
    } else if (fx.type === 'announce') {
      const a = this.q('announce');
      a.textContent = fx.text;
      a.className = 'announce show ' + fx.tone;
      audio.ui(fx.tone);
      this.announceT = 3.5;
    } else if (fx.type === 'kill') {
      const me = this.world.human!;
      const row = el('div', 'kill ' + (fx.killerTeam === me.team ? 'good' : 'bad'));
      audio.ui(fx.killerTeam === me.team ? 'killGood' : 'killBad');
      row.innerHTML = `<b style="color:${TEAM_COLOR_CSS[fx.killerTeam]}">${esc(fx.killer)}</b>${icon('crossed-swords')}<b style="color:${TEAM_COLOR_CSS[fx.killerTeam === 0 ? 1 : 0]}">${esc(fx.victim)}</b>`;
      const feed = this.q('feed');
      feed.appendChild(row);
      if (feed.childElementCount > 5) feed.firstElementChild!.remove();
      setTimeout(() => row.remove(), 6500);
    } else if (fx.type === 'levelup' && fx.unit === this.world.human) {
      this.toast(`Lên cấp ${fx.unit.champ!.level}!`);
    }
  }

  // ------------------------------------------------------------------ cửa sổ

  toggleShop(open = !this.shopOpen) {
    this.shopOpen = open;
    this.q('shop').classList.toggle('hidden', !open);
    if (open) this.refreshShop(true);
  }

  /** Dựng phần cố định của cửa hàng: hàng gợi ý theo vai trò và danh sách đồ theo ba bậc. */
  private buildShop() {
    const def = this.world.human!.champ!.def;
    const build = finalBuild(def.build);
    this.shopSel = BUILDS[def.build][0];
    const chip = (id: string) => `<button class="ichip" data-pick="${id}" title="${ITEM_BY_ID[id].name}">${itemIcon(id, ITEM_BY_ID[id].icon)}</button>`;
    this.q('shoprec').innerHTML = `<span>Gợi ý cho ${ROLE_NAME[def.build] ?? 'tướng này'}</span>${build.map(chip).join('<i></i>')}`;
    const grid = this.q('shopgrid');
    for (const t of SHOP_TIERS) {
      const sec = el('section', 'group', `<h3>${t.name}<small>${t.note}</small></h3><div class="list"></div>`);
      for (const it of ITEMS) {
        if (it.tier !== t.tier) continue;
        const b = el('button', 'item');
        b.dataset.item = it.id;
        b.dataset.pick = it.id;
        b.innerHTML = `<span class="icon">${itemIcon(it.id, it.icon)}</span><span class="nm">${it.name}</span><span class="cs">${icon('two-coins')}<b></b></span><span class="ds">${it.desc}</span>`;
        sec.lastElementChild!.appendChild(b);
      }
      grid.appendChild(sec);
    }
    // Bấm để xem, bấm đúp hoặc chuột phải để mua; áp dụng cho ô đồ, mảnh trong công thức và hàng gợi ý
    const shop = this.q('shop');
    const picked = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>('[data-pick]')?.dataset.pick;
    shop.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-id="shopbuy"]')) return this.act.command({ t: 'buy', item: this.shopSel });
      if (t.closest('[data-id="wardbuy"]')) return this.act.command({ t: 'buy', item: WARD.id });
      const id = picked(e);
      if (!id) return;
      this.shopSel = id;
      this.refreshShop(true);
    });
    shop.addEventListener('dblclick', (e) => {
      const id = picked(e);
      if (id) this.act.command({ t: 'buy', item: id });
    });
    shop.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const id = picked(e);
      if (id) this.act.command({ t: 'buy', item: id });
    });
  }

  /** Cập nhật giá phải trả, món nào mua được, và bảng chi tiết của món đang chọn. */
  private refreshShop(force = false) {
    const me = this.world.human!;
    const c = me.champ!;
    const can = this.world.nearShop(me);
    this.set('shopnote', can ? `Bạn có ${num(Math.floor(c.gold))} vàng` : `Về căn cứ để mua đồ (phím ${settings.key('recall')})`);
    const wardSig = `${c.trinket}|${can}|${settings.key('ward')}`;
    if (this.cache.get('shopward') !== wardSig) {
      this.cache.set('shopward', wardSig);
      const box = this.q('shopward');
      box.classList.toggle('have', c.trinket);
      box.innerHTML = `<span class="icon">${icon(WARD_ICON)}</span>
        <div><h3>${WARD.name}<small>Phụ kiện · không chiếm ô trang bị</small></h3>
        <p>${WARD.desc} Bấm <kbd>${settings.key('ward')}</kbd> để cắm tại con trỏ, hồi ${WARD.cd} giây.</p></div>
        ${c.trinket ? `<span class="got">${icon('check-mark')}Đã có</span>` : `<button class="btn gold" data-id="wardbuy"${can ? '' : ' disabled'}>${icon('two-coins')}Lấy · 0 vàng</button>`}`;
    }
    let sig = this.shopSel + '|' + c.items.join(',') + '|' + can;
    for (const b of this.q('shopgrid').querySelectorAll<HTMLElement>('[data-item]')) {
      const it = ITEM_BY_ID[b.dataset.item!];
      const { plan, error } = buyCheck(c.items, c.gold, it.id);
      const ok = can && !error;
      sig += ok ? '1' : '0';
      b.classList.toggle('off', !ok);
      b.classList.toggle('sel', it.id === this.shopSel);
      b.classList.toggle('cut', plan.price < it.cost);
      const price = b.querySelector('.cs b')!;
      const text = num(plan.price);
      if (price.textContent !== text) price.textContent = text;
      const have = c.items.filter((x) => x === it.id).length;
      if (b.dataset.have !== String(have)) b.dataset.have = String(have);
    }
    if (!force && this.cache.get('shopdetail') === sig) return;
    this.cache.set('shopdetail', sig);

    const it = ITEM_BY_ID[this.shopSel];
    const { plan, error } = buyCheck(c.items, c.gold, it.id);
    const tree = recipeTree(c.items, it.id);
    const row = (n: RecipeNode, depth: number): string => {
      const d = ITEM_BY_ID[n.id];
      return `<button class="part${n.have ? ' have' : ''}" data-pick="${n.id}" style="--d:${depth}"><span class="icon">${itemIcon(n.id, d.icon)}</span><span class="nm">${d.name}</span>
        <span class="cs">${n.have ? icon('check-mark') + 'đã có' : num(d.cost)}</span></button>${n.parts.map((p) => row(p, depth + 1)).join('')}`;
    };
    const into = BUILDS_INTO[it.id] ?? [];
    const saved = it.cost - plan.price;
    const why = !can ? 'Về căn cứ để mua' : error === 'Không đủ vàng' ? `Còn thiếu ${num(Math.ceil(plan.price - c.gold))} vàng` : error;
    this.q('shopdetail').innerHTML = `
      <div class="head"><span class="icon">${itemIcon(it.id, it.icon)}</span><div><h3>${it.name}</h3><small>${TIER_NAME[it.tier]}</small></div></div>
      <ul class="ist">${statLines(it).map((s) => `<li>${s}</li>`).join('')}</ul>
      ${tree.parts.length ? `<h4>Ghép từ</h4><div class="recipe">${tree.parts.map((p) => row(p, 0)).join('')}<div class="fee">${icon('anvil')}<span>Phí ghép</span><b>${num(it.fee)}</b></div></div>` : ''}
      ${into.length ? `<h4>Ghép thành</h4><div class="into">${into.map((id) => `<button class="ichip" data-pick="${id}" title="${ITEM_BY_ID[id].name}">${itemIcon(id, ITEM_BY_ID[id].icon)}</button>`).join('')}</div>` : ''}
      <div class="pay">
        <p>${saved > 0 ? `Giá gốc <s>${num(it.cost)}</s>, đã có mảnh trị giá ${num(saved)}` : it.from ? 'Mua thẳng sẽ lấy luôn các mảnh còn thiếu' : 'Mảnh ghép: mua rồi ghép dần lên'}</p>
        <button class="btn gold" data-id="shopbuy"${can && !error ? '' : ' disabled'}>${icon('two-coins')}Mua · ${num(plan.price)}</button>
        ${why ? `<small>${why}</small>` : ''}
      </div>`;
  }

  showBoard(show: boolean) {
    const b = this.q('board');
    if (show === !b.classList.contains('hidden')) return;
    b.classList.toggle('hidden', !show);
    if (show) this.q('boardbox').innerHTML = this.boardHtml();
  }

  setPaused(p: boolean) {
    this.q('pause').classList.toggle('hidden', !p);
  }

  toggleHelp() {
    const h = this.q('help');
    h.classList.toggle('fade');
  }

  /** Chỉ báo kết nối khi chơi mạng: độ trễ tới máy chủ (ms) và số người chơi trong trận. */
  setNet(ping: number | null, players: number) {
    const text = `${players} người chơi · ${ping === null ? 'đang đo độ trễ…' : ping + ' ms'}`;
    if (this.cache.get('net') === text) return;
    this.cache.set('net', text);
    const n = this.q('net');
    n.textContent = text;
    n.classList.remove('hidden');
    n.classList.toggle('slow', ping !== null && ping > 180);
  }

  /**
   * Màn che khi trận không chạy bình thường: mất kết nối, hoặc đang tua nhanh để bắt kịp.
   * `progress` 0..1 hiện thanh tiến độ; null thì ẩn thanh. Truyền text = null để tắt màn che.
   */
  setVeil(text: string | null, progress: number | null = null) {
    const key = text === null ? '' : text + '|' + (progress === null ? '' : Math.round(progress * 100));
    if (this.cache.get('veil') === key) return;
    this.cache.set('veil', key);
    const v = this.q('veil');
    v.classList.toggle('show', text !== null);
    if (text === null) return;
    this.q('veiltext').textContent = text;
    const bar = this.q('veilbar');
    (bar.parentElement as HTMLElement).classList.toggle('hidden', progress === null);
    if (progress !== null) bar.style.width = (progress * 100).toFixed(0) + '%';
  }

  private boardHtml(): string {
    const me = this.world.human;
    const row = (c: Unit) => {
      const s = c.champ!;
      const items = Array.from({ length: MAX_ITEMS }, (_, i) => {
        const id = s.items[i];
        return id ? `<i title="${ITEM_BY_ID[id].name}">${itemIcon(id, ITEM_BY_ID[id].icon)}</i>` : '<i class="none"></i>';
      }).join('');
      const who = s.player ? esc(s.player) + (s.isBot ? ' (máy thay)' : '') : c === me ? 'Bạn' : 'Máy';
      return `<tr class="${c === me ? 'me' : ''} ${c.alive ? '' : 'dead'}">
        <td class="champcell"><span class="face" style="--c:${hex(s.def.color)};--a:${hex(s.def.accent)}">${faceHtml(s.def)}</span>
          <span><b>${c.name}</b><small>${who}, ${s.def.role.toLowerCase()}</small></span></td>
        <td>${s.level}</td><td class="kda">${s.kills} / ${s.deaths} / ${s.assists}</td><td>${s.cs}</td><td class="au">${Math.round(s.totalGold)}</td><td class="its">${items}</td></tr>`;
    };
    const team = (t: number) =>
      `<section class="teamtable ${TEAM_CLASS[t]}"><h3><span>${TEAM_NAMES[t]}</span><b>${this.world.teamKills[t]}</b><small>hạ gục</small></h3>
       <table><tr><th>Tướng</th><th>Cấp</th><th>Hạ / Chết / Hỗ trợ</th><th>Lính</th><th>Vàng</th><th>Trang bị</th></tr>
       ${this.world.champions.filter((c) => c.team === t).map(row).join('')}</table></section>`;
    return team(0) + team(1);
  }

  showEnd(win: boolean) {
    if (this.ended) return;
    this.ended = true;
    audio.ui(win ? 'victory' : 'defeat');
    const box = this.q('endbox');
    box.innerHTML = `<div class="verdict ${win ? 'win' : 'lose'}">${moonsHtml()}<h1>${win ? 'Chiến thắng' : 'Thất bại'}</h1>
      <p>${win ? 'Tinh Hạch của đối phương đã vỡ.' : 'Tinh Hạch của đội bạn đã vỡ.'} Trận đấu dài ${fmtTime(this.world.time)}.</p></div>
      ${this.boardHtml()}<div class="btns"><button class="btn gold big" data-id="again">${this.online ? 'Về phòng chờ' : 'Chơi trận mới'}</button></div>`;
    box.querySelector('[data-id="again"]')!.addEventListener('click', () => this.act.restart());
    this.q('end').classList.remove('hidden');
  }

  // ------------------------------------------------------------------ cập nhật mỗi khung hình

  update(dt: number, hovered: Unit | null, aimingSlot: number | null) {
    const w = this.world;
    const me = w.human!;
    const c = me.champ!;
    this.frameNo++;
    // Tổng giá trị túi đồ tăng nghĩa là vừa mua hoặc ghép được món mới
    const worth = c.items.reduce((s, id) => s + ITEM_BY_ID[id].cost, 0);
    if (this.itemCount >= 0 && worth > this.itemCount) audio.ui('buy');
    this.itemCount = worth;

    this.set('clock', fmtTime(w.time));
    this.set('k0', String(w.teamKills[0]));
    this.set('k1', String(w.teamKills[1]));
    this.html('mine', `${c.player ? `<b class="pname">${esc(c.player)}</b>` : ''}<span title="Hạ gục / chết / hỗ trợ">${icon('crossed-swords')}${c.kills} / ${c.deaths} / ${c.assists}</span><span title="Lính đã hạ">${icon('swordman')}${c.cs}</span>`);
    this.set('lvl', String(c.level));
    this.set('gold', String(Math.floor(c.gold)));

    const s = me.stats;
    this.style('hpfill', 'width', ((Math.max(0, me.hp) / s.maxHp) * 100).toFixed(1) + '%');
    this.set('hptext', `${Math.ceil(Math.max(0, me.hp))} / ${Math.round(s.maxHp)}${me.shield > 0 ? `  (+${Math.round(me.shield)})` : ''}`);
    this.style('mpfill', 'width', ((me.mp / Math.max(1, s.maxMp)) * 100).toFixed(1) + '%');
    this.set('mptext', `${Math.floor(me.mp)} / ${Math.round(s.maxMp)}`);
    this.style('portrait', '--xp', (c.level >= MAX_LEVEL ? 1 : c.xp / xpToNext(c.level)).toFixed(3));
    // Vạch chia trên thanh máu: mỗi vạch 100 máu
    this.style('hpbar', '--tick', (10000 / Math.max(1, s.maxHp)).toFixed(2) + '%');
    const low = me.alive && me.hp / s.maxHp < 0.3 ? '1' : '';
    if (this.cache.get('low') !== low) {
      this.cache.set('low', low);
      this.q('hpbar').classList.toggle('low', !!low);
    }

    // Chỉ số
    this.html(
      'stats',
      `<div title="Công vật lý">${icon('crossed-swords')}${Math.round(s.ad)}</div><div title="Sức mạnh phép">${icon('magic-swirl')}${Math.round(s.ap)}</div>` +
        `<div title="Giáp">${icon('shield')}${Math.round(s.armor)}</div><div title="Kháng phép">${icon('rosa-shield')}${Math.round(s.mr)}</div>` +
        `<div title="Tốc đánh">${icon('fast-arrow')}${s.as.toFixed(2)}</div><div title="Tốc chạy">${icon('run')}${s.ms.toFixed(1)}</div>`,
    );

    // Kỹ năng
    // Nội tại có thời gian hồi (Lõi Dự Phòng) thì hiện đếm ngược
    const pWait = Math.max(0, c.pReady - w.time);
    const pText = pWait > 0 ? String(Math.ceil(pWait)) : '';
    if (this.cache.get('passive') !== pText) {
      this.cache.set('passive', pText);
      const pv = this.q('passive');
      (pv.querySelector('.cd') as HTMLElement).textContent = pText;
      pv.classList.toggle('oncd', pWait > 0);
      pv.style.setProperty('--cd', pWait > 0 ? '1' : '0');
    }
    const abs = this.q('abilities').querySelectorAll('[data-slot]');
    for (let i = 0; i < 4; i++) {
      const b = abs[i] as HTMLElement;
      const rank = c.ranks[i];
      const cd = c.cds[i];
      const cost = w.abilityCost(me, i);
      const state = [
        rank === 0 ? 'unlearned' : '', cd > 0 ? 'oncd' : '', rank > 0 && me.mp < cost ? 'nomana' : '',
        w.canRank(me, i) ? 'canrank' : '', aimingSlot === i ? 'aiming' : '',
      ].join(' ');
      const key = `ab${i}`;
      if (this.cache.get(key) !== state) {
        this.cache.set(key, state);
        b.className = 'ab' + (i === 3 ? ' ult ' : ' ') + state;
      }
      const cdText = cd > 0 ? (cd < 1 ? cd.toFixed(1) : String(Math.ceil(cd))) : '';
      const k2 = `abt${i}`;
      const sig = cdText + '|' + rank + '|' + cost;
      if (this.cache.get(k2) !== sig) {
        this.cache.set(k2, sig);
        (b.querySelector('.cd') as HTMLElement).textContent = cdText;
        (b.querySelector('.cost') as HTMLElement).textContent = rank > 0 ? String(cost) : '';
        (b.querySelector('.pips') as HTMLElement).innerHTML = c.def.abilities[i].cd.map((_, j) => `<i class="${j < rank ? 'on' : ''}"></i>`).join('');
      }
      b.style.setProperty('--cd', cd > 0 ? String(cd / Math.max(0.01, c.cdMax[i])) : '0');
    }
    for (let i = 0; i < 2; i++) {
      const b = this.root.querySelector(`[data-sum="${i}"]`) as HTMLElement;
      const cd = c.summonerCds[i];
      const t = cd > 0 ? String(Math.ceil(cd)) : '';
      if (this.cache.get('sum' + i) !== t) {
        this.cache.set('sum' + i, t);
        (b.querySelector('.cd') as HTMLElement).textContent = t;
        b.classList.toggle('oncd', cd > 0);
      }
      b.style.setProperty('--cd', String(cd / SUMMONER_CD[i]));
    }
    {
      const b = this.q('wardbtn');
      const t = !c.trinket ? 'none' : c.wardCd > 0 ? String(Math.ceil(c.wardCd)) : '';
      if (this.cache.get('wardbtn') !== t) {
        this.cache.set('wardbtn', t);
        (b.querySelector('.cd') as HTMLElement).textContent = t === 'none' ? '' : t;
        b.classList.toggle('oncd', c.trinket && c.wardCd > 0);
        b.classList.toggle('none', !c.trinket);
      }
      b.style.setProperty('--cd', String(c.wardCd / WARD.cd));
    }

    // Hiệu ứng đang có
    const buffSig = me.buffs.filter((b) => b.label || b.fx).map((b) => `${b.label ?? b.fx}:${Math.ceil(b.t ?? 0)}`).join(',');
    if (this.cache.get('buffs') !== buffSig) {
      this.cache.set('buffs', buffSig);
      const names: Record<string, string> = {
        stun: 'Choáng', root: 'Trói chân', slow: 'Làm chậm', shield: 'Lá chắn', burn: 'Thiêu đốt', haste: 'Tăng tốc',
        rage: 'Cuồng nộ', guard: 'Phòng thủ', poison: 'Trúng độc', epic: 'Ấn cổ thú',
      };
      this.q('buffs').innerHTML = me.buffs
        .filter((b) => b.label || b.fx)
        .map((b) => `<span class="${b.stun || b.root || b.slow || b.dot ? 'bad' : 'good'}">${icon(BUFF_ICONS[b.label ? 'epic' : b.fx!] ?? 'laurel-crown')}${b.label ?? names[b.fx!] ?? ''}<b>${Math.ceil(b.t ?? 0)}</b></span>`)
        .join('');
    }

    // Túi đồ
    const itemSig = c.items.join(',');
    if (this.cache.get('items') !== itemSig) {
      this.cache.set('items', itemSig);
      const slots = this.q('items').children;
      for (let i = 0; i < MAX_ITEMS; i++) slots[i].innerHTML = c.items[i] ? itemIcon(c.items[i], ITEM_BY_ID[c.items[i]].icon) : '';
    }
    if (this.shopOpen && this.frameNo % 6 === 0) this.refreshShop();

    // Biến về, chết, kết thúc
    const rec = this.q('recall');
    rec.classList.toggle('show', c.recall > 0);
    if (c.recall > 0) this.q('recallfill').style.width = (1 - c.recall / RECALL_TIME) * 100 + '%';
    const dead = !me.alive && w.winner === null;
    this.q('death').classList.toggle('show', dead);
    if (dead) this.set('deathT', String(Math.ceil(c.respawn)));
    if (w.winner !== null) this.showEnd(w.winner === me.team);

    // Thông tin đơn vị dưới con trỏ
    const hv = this.q('hover');
    if (hovered && hovered.alive) {
      const tag = hovered.team === NEUTRAL ? 'Quái rừng' : hovered.team === me.team ? 'Đồng minh' : 'Kẻ địch';
      const extra = hovered.champ
        ? ` · Cấp ${hovered.champ.level} · ${hovered.champ.kills}/${hovered.champ.deaths}/${hovered.champ.assists}`
        : hovered.invulnerable ? ' · Đang được bảo vệ (phá trụ phía trước)' : '';
      const who = hovered.champ?.player ? ` · ${esc(hovered.champ.player)}` : '';
      const side = hovered.team === NEUTRAL ? 'neutral' : hovered.team === me.team ? 'ally' : 'foe';
      const html = `<b class="${side}">${hovered.name}${who}</b><small>${tag}${extra}</small><span>${Math.ceil(hovered.hp)} / ${Math.round(hovered.stats.maxHp)} máu<i>${icon('crossed-swords')}${Math.round(hovered.stats.ad)}</i><i>${icon('shield')}${Math.round(hovered.stats.armor)}</i></span>`;
      if (this.cache.get('hover') !== html) {
        this.cache.set('hover', html);
        hv.innerHTML = html;
      }
      hv.classList.add('show');
    } else hv.classList.remove('show');

    if (this.toastT > 0 && (this.toastT -= dt) <= 0) this.q('toast').classList.remove('show');
    if (this.announceT > 0 && (this.announceT -= dt) <= 0) this.q('announce').classList.remove('show');
    if (this.frameNo % 2 === 0) this.drawMinimap();
  }

  private drawMinimap() {
    const g = this.miniCtx;
    const w = this.world;
    const me = w.human!;
    g.drawImage(this.r.ground, 0, 0, MAP_W, MAP_H);
    g.fillStyle = 'rgba(6,10,18,0.28)';
    g.fillRect(0, 0, MAP_W, MAP_H);
    this.drawMiniFog();
    const col = (u: Unit) => (u.team === NEUTRAL ? '#e0ad4a' : u.team === me.team ? '#4aa8ff' : '#ff5a52');
    // Mắt của đội mình
    for (const wd of w.wards) {
      if (wd.team !== me.team) continue;
      g.beginPath();
      g.arc(wd.pos.x, wd.pos.y, 1.5, 0, Math.PI * 2);
      g.fillStyle = '#ffe9a8';
      g.fill();
      g.lineWidth = 0.6;
      g.strokeStyle = '#0a0e16';
      g.stroke();
    }
    for (const u of w.units) {
      // Chỉ vẽ những gì đội mình đang nhìn thấy (công trình thì luôn hiện)
      if (!u.alive || !w.sees(me.team, u)) continue;
      g.fillStyle = col(u);
      if (u.kind === 'minion') g.fillRect(u.pos.x - 0.8, u.pos.y - 0.8, 1.6, 1.6);
      else if (u.kind === 'monster') {
        g.beginPath();
        g.arc(u.pos.x, u.pos.y, u.radius > 1.5 ? 2.4 : 1.1, 0, Math.PI * 2);
        g.fill();
      } else if (u.kind === 'tower') {
        g.fillRect(u.pos.x - 2, u.pos.y - 2, 4, 4);
        g.strokeStyle = '#0a0e16';
        g.lineWidth = 0.7;
        g.strokeRect(u.pos.x - 2, u.pos.y - 2, 4, 4);
      } else if (u.kind === 'core') {
        g.beginPath();
        g.moveTo(u.pos.x, u.pos.y - 4);
        g.lineTo(u.pos.x + 3.4, u.pos.y);
        g.lineTo(u.pos.x, u.pos.y + 4);
        g.lineTo(u.pos.x - 3.4, u.pos.y);
        g.closePath();
        g.fill();
      }
    }
    for (const u of w.champions) {
      if (!u.alive || !w.sees(me.team, u)) continue;
      g.beginPath();
      g.arc(u.pos.x, u.pos.y, 3.1, 0, Math.PI * 2);
      g.fillStyle = hex(u.champ!.def.color);
      g.fill();
      g.lineWidth = 1.1;
      g.strokeStyle = u === me ? '#8dffa0' : col(u);
      g.stroke();
    }
    const cs = this.r.viewCorners();
    if (cs.length === 4) {
      g.strokeStyle = 'rgba(255,255,255,0.85)';
      g.lineWidth = 0.9;
      g.beginPath();
      cs.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
      g.closePath();
      g.stroke();
    }
  }

  private fogCanvas: HTMLCanvasElement | null = null;
  private fogImage: ImageData | null = null;

  /** Phủ tối những vùng đội mình không nhìn thấy lên bản đồ nhỏ, theo cùng lưới với sương mù trong cảnh 3D. */
  private drawMiniFog() {
    const fog = this.r.fog;
    if (!fog.active) return;
    if (!this.fogCanvas) {
      this.fogCanvas = document.createElement('canvas');
      this.fogCanvas.width = MAP_W;
      this.fogCanvas.height = MAP_H;
      this.fogImage = new ImageData(MAP_W, MAP_H);
      const d = this.fogImage.data;
      for (let i = 0; i < d.length; i += 4) {
        d[i] = 4;
        d[i + 1] = 8;
        d[i + 2] = 16;
      }
    }
    const level = fog.level;
    const d = this.fogImage!.data;
    for (let i = 0; i < level.length; i++) d[i * 4 + 3] = (1 - level[i]) * 150;
    this.fogCanvas.getContext('2d')!.putImageData(this.fogImage!, 0, 0);
    this.miniCtx.drawImage(this.fogCanvas, 0, 0, MAP_W, MAP_H);
  }

  dispose() {
    this.offSettings();
    this.root.remove();
  }
}
