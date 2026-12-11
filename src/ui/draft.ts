// Phần dùng chung của màn chọn tướng (đấu với máy) và phòng chờ (chơi mạng):
// sân khấu trưng tướng 3D, bảng thông tin tướng và ô tướng trong dải chọn.

import { CHAMPIONS, ChampionDef } from '../sim/champions';
import { settings, Action } from '../settings';
import { ModelLibrary, faceHtml } from '../render/models';
import { ChampionShowcase } from './showcase';
import { SkillPreview } from './skillpreview';
import { moonsHtml } from './backdrop';
import { abilityIcon, passiveIcon, roleIcon } from './icons';

export const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');
export const champVars = (d: ChampionDef) => `--c:${hex(d.color)};--a:${hex(d.accent)}`;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Bảng tên như hiện trên đầu tướng trong trận: cấp, tên người chơi, thanh máu. */
export function nameplateHtml(name: string): string {
  return `<div class="nameplate"><i>1</i><b>${esc(name)}</b><u></u></div>`;
}

/** Các chỉ số gốc đem so giữa các tướng; thanh đo tính theo tướng thấp nhất và cao nhất trong game. */
const METERS: { label: string; get: (d: ChampionDef) => number; show?: (d: ChampionDef) => string }[] = [
  { label: 'Máu', get: (d) => d.hp[0] },
  { label: 'Công', get: (d) => d.ad[0] },
  { label: 'Giáp', get: (d) => d.armor[0] },
  { label: 'Tốc chạy', get: (d) => d.ms },
  { label: 'Tầm đánh', get: (d) => d.range, show: (d) => (d.ranged ? 'Xa' : 'Cận chiến') },
];

function metersHtml(d: ChampionDef): string {
  return METERS.map((m) => {
    const all = CHAMPIONS.map(m.get);
    const lo = Math.min(...all);
    const hi = Math.max(...all);
    // Tướng thấp nhất vẫn có một đoạn thanh, để thanh ngắn không bị đọc thành "bằng không"
    const fill = 18 + (hi > lo ? (m.get(d) - lo) / (hi - lo) : 1) * 82;
    return `<div><dt>${m.label}</dt><dd><i style="width:${fill.toFixed(0)}%"></i></dd><b>${m.show ? m.show(d) : m.get(d)}</b></div>`;
  }).join('');
}

/** Tên, phím và mô tả của một chiêu (`slot` = -1 là nội tại). */
function abilityNote(d: ChampionDef, slot: number): string {
  if (slot < 0) return `<h3>${d.passive.name}<em>Nội tại</em></h3><p>${d.passive.desc}</p>`;
  const a = d.abilities[slot];
  return `<h3>${a.name}<em>Phím ${settings.key(`cast${slot}` as Action)}${slot === 3 ? ' · chiêu cuối' : ''}</em></h3><p>${a.desc}</p>`;
}

/** Bảng mô tả một tướng: vai trò, tên, tiểu sử, chỉ số gốc so với các tướng khác, và bộ chiêu (chọn từng chiêu để đọc). */
export function championInfoHtml(d: ChampionDef): string {
  return `
    <span class="rolechip">${roleIcon(d)}${d.role}</span>
    <h2>${d.name}</h2>
    <p class="title">${d.title}</p>
    <p class="lore">${d.lore}</p>
    <dl class="meters">${metersHtml(d)}</dl>
    <div class="kit">
      <div class="kitbar" role="tablist" aria-label="Bộ chiêu">
        <button class="disc passive on" role="tab" aria-selected="true" data-ab="-1" aria-label="Nội tại: ${d.passive.name}">${passiveIcon(d)}</button>${d.abilities
          .map((a, i) => `<button class="disc" role="tab" aria-selected="false" data-ab="${i}" aria-label="${a.name}">${abilityIcon(d, i)}<kbd>${settings.key(`cast${i}` as Action)}</kbd></button>`)
          .join('')}
      </div>
      <div class="kitnote" role="tabpanel">${abilityNote(d, -1)}</div>
      <p class="kithint">Bấm vào một chiêu để xem tướng thi triển chiêu đó.</p>
    </div>`;
}

/** Ô tướng trong dải chọn. Dòng chữ nhỏ (`[data-role]`) để nơi dùng tự điền: vai trò, hoặc tên người đã chọn. */
export function rosterCard(d: ChampionDef): HTMLButtonElement {
  const card = document.createElement('button');
  card.className = 'champ';
  card.dataset.champ = d.id;
  card.style.cssText = champVars(d);
  card.innerHTML = `<span class="face">${faceHtml(d)}</span><b>${d.name}</b><small data-role>${d.role}</small>`;
  return card;
}

/**
 * Khu giữa màn hình: tướng 3D đứng trước hai vầng trăng, bên cạnh là bảng thông tin.
 * Bấm vào một chiêu thì khung tướng chuyển sang bãi tập, tướng thi triển chiêu đó lên hình nộm như trong trận.
 */
export class DraftStage {
  readonly el: HTMLElement;
  private info: HTMLElement;
  private box: HTMLElement;
  private showcase: ChampionShowcase;
  private preview: SkillPreview | null = null;
  private shown: ChampionDef | null = null;
  private player = '';

  constructor(private lib: ModelLibrary) {
    this.el = document.createElement('section');
    this.el.className = 'draft-stage';
    this.el.innerHTML = `<div class="stagebox">${moonsHtml()}<div class="plate" hidden></div>
      <div class="skillview" hidden>
        <div class="skillcanvas"></div>
        <p class="skillcap" aria-live="polite"><span>Đang diễn</span><b></b></p>
        <button class="skillclose" type="button" aria-label="Quay lại xem mô hình tướng" title="Quay lại xem mô hình tướng">✕</button>
      </div></div><div class="champinfo"></div>`;
    this.info = this.el.querySelector('.champinfo') as HTMLElement;
    this.box = this.el.querySelector('.stagebox') as HTMLElement;
    this.showcase = new ChampionShowcase(this.box, lib);
    this.box.querySelector('.skillclose')!.addEventListener('click', () => this.stopPreview());
    // Bộ chiêu: rê chuột, đưa tiêu điểm tới hoặc bấm vào một chiêu để đọc mô tả của chiêu đó
    const pick = (e: Event) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-ab]');
      if (!b || !this.shown || b.classList.contains('on')) return;
      for (const o of this.info.querySelectorAll('[data-ab]')) {
        o.classList.toggle('on', o === b);
        o.setAttribute('aria-selected', String(o === b));
      }
      this.info.querySelector('.kitnote')!.innerHTML = abilityNote(this.shown, Number(b.dataset.ab));
    };
    this.info.addEventListener('pointerover', pick);
    this.info.addEventListener('focusin', pick);
    this.info.addEventListener('click', pick);
    // Bấm vào chiêu: tướng diễn chiêu đó. Bấm vào nội tại (không có động tác riêng) thì quay lại mô hình.
    this.info.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-ab]');
      if (!b || !this.shown) return;
      const slot = Number(b.dataset.ab);
      if (slot < 0) this.stopPreview();
      else this.startPreview(slot);
    });
  }

  /** Chuyển khung tướng sang bãi tập và diễn chiêu `slot` của tướng đang xem. */
  private startPreview(slot: number) {
    const d = this.shown;
    // Màn hình hẹp ẩn khung tướng: không có chỗ để diễn
    if (!d || this.box.clientWidth < 2) return;
    const view = this.box.querySelector('.skillview') as HTMLElement;
    view.hidden = false;
    this.box.classList.add('previewing');
    this.preview ??= new SkillPreview(view.querySelector('.skillcanvas') as HTMLElement, this.lib);
    this.preview.play(d, slot, this.player);
    view.querySelector('.skillcap b')!.textContent = d.abilities[slot].name;
    for (const o of this.info.querySelectorAll('[data-ab]')) o.classList.toggle('playing', Number((o as HTMLElement).dataset.ab) === slot);
  }

  private stopPreview() {
    if (!this.box.classList.contains('previewing')) return;
    this.preview?.stop();
    (this.box.querySelector('.skillview') as HTMLElement).hidden = true;
    this.box.classList.remove('previewing');
    for (const o of this.info.querySelectorAll('.playing')) o.classList.remove('playing');
  }

  /** Hiện bảng tên của người chơi phía trên tướng, đúng như sẽ thấy trong trận. Chuỗi rỗng để ẩn. */
  setPlayer(name: string) {
    this.player = name;
    const plate = this.el.querySelector('.plate') as HTMLElement;
    plate.hidden = !name;
    plate.innerHTML = name ? nameplateHtml(name) : '';
  }

  show(d: ChampionDef) {
    if (d === this.shown) return;
    this.stopPreview();
    this.shown = d;
    this.el.style.cssText = champVars(d);
    this.info.innerHTML = championInfoHtml(d);
    this.info.scrollTop = 0;
    this.showcase.show(d);
  }

  /** Tướng làm một động tác khi được chốt chọn. */
  flourish() {
    this.showcase.flourish();
  }

  dispose() {
    this.preview?.dispose();
    this.showcase.dispose();
    this.el.remove();
  }
}
