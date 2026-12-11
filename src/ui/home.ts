// Màn hình chính: nhập tên người chơi, rồi tạo trận, tham gia trận bằng mã, hoặc chơi một mình với máy.

import { MAX_NAME, CODE_LENGTH, cleanName, cleanCode } from '../net/protocol';
import { CHAMPIONS } from '../sim/champions';
import { ModelLibrary } from '../render/models';
import { createBackdrop, moonsHtml } from './backdrop';
import { ChampionShowcase } from './showcase';
import { champVars, nameplateHtml } from './draft';
import { icon } from './icons';

export interface HomeActions {
  solo(name: string): void;
  create(name: string): void;
  join(name: string, code: string): void;
  /** Mở bảng cài đặt phím tắt. */
  settings(): void;
}

export interface HomeOptions {
  name?: string;
  /** Mã trận lấy từ đường dẫn mời (nếu có). */
  code?: string;
  error?: string;
  notes?: string[];
  /** Kho model, để trưng một tướng 3D bên cạnh. */
  lib: ModelLibrary;
}

/** Tướng đang trưng ở màn hình chính; nhớ lại để lần sau mở tiếp tướng kế bên. */
let castIndex = Math.floor(Math.random() * CHAMPIONS.length);

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export class HomeScreen {
  private root: HTMLElement;
  private name: HTMLInputElement;
  private code: HTMLInputElement;
  private status: HTMLElement;
  private buttons: HTMLButtonElement[];
  private showcase: ChampionShowcase;
  /** Đang chờ máy chủ trả lời. */
  busy = false;

  constructor(parent: HTMLElement, opts: HomeOptions, private act: HomeActions) {
    const root = (this.root = document.createElement('div'));
    root.className = 'screen home';
    root.innerHTML = `
      <main class="home-main">
        <h1 class="wordmark"><span>Song</span> <span>Nguyệt</span></h1>
        <p class="tagline">Hai vầng trăng, hai đội, một Tinh Hạch phải vỡ.</p>
        <section class="plaque" data-id="plaque">
          <span class="sigil" data-id="sigil" aria-hidden="true"></span>
          <label class="who">
            <span>Tên của bạn</span>
            <input data-id="name" type="text" maxlength="${MAX_NAME}" placeholder="Nhập tên người chơi" autocomplete="off" spellcheck="false">
          </label>
          <div class="preview" aria-hidden="true">
            <small>Hiện trên đầu tướng trong trận</small>
            ${nameplateHtml('')}
          </div>
        </section>
        <div class="modes">
          <section class="mode" data-id="solobox">
            <span class="emblem">${icon('vintage-robot')}</span>
            <h2>Đấu với máy</h2>
            <p>Bạn cùng bốn tướng máy đấu năm tướng máy. Vào trận ngay, không cần mạng.</p>
            <button class="btn gold" data-id="solo">Đấu với máy</button>
          </section>
          <section class="mode" data-id="createbox">
            <span class="emblem">${icon('crown')}</span>
            <h2>Tạo trận</h2>
            <p>Mở phòng mới rồi gửi mã mời bạn bè, tối đa mười người.</p>
            <button class="btn line" data-id="create">Tạo trận</button>
          </section>
          <section class="mode" data-id="joinbox">
            <span class="emblem">${icon('linked-rings')}</span>
            <h2>Tham gia trận</h2>
            <p>Nhập mã năm ký tự chủ phòng gửi cho bạn.</p>
            <div class="joinrow">
              <input data-id="code" type="text" maxlength="${CODE_LENGTH}" placeholder="Mã trận" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Mã trận">
              <button class="btn line" data-id="join">Tham gia</button>
            </div>
          </section>
        </div>
        <p class="status" data-id="status" role="status"></p>
        ${(opts.notes ?? []).map((n) => `<p class="status warn">${esc(n)}</p>`).join('')}
      </main>
      <aside class="home-stage">
        <div class="stagebox" data-id="stage">${moonsHtml()}</div>
        <div class="cast">
          <button data-id="prev" aria-label="Tướng trước">‹</button>
          <div class="who" data-id="cast"></div>
          <button data-id="next" aria-label="Tướng kế tiếp">›</button>
        </div>
      </aside>
      <footer class="home-foot">
        <button class="btn quiet" data-id="settings">${icon('cog')}Cài đặt</button>
      </footer>`;
    root.prepend(createBackdrop());
    parent.appendChild(root);
    const q = <T extends HTMLElement>(id: string) => root.querySelector(`[data-id="${id}"]`) as T;
    this.name = q<HTMLInputElement>('name');
    this.code = q<HTMLInputElement>('code');
    this.status = q('status');
    const create = q<HTMLButtonElement>('create');
    const join = q<HTMLButtonElement>('join');
    const solo = q<HTMLButtonElement>('solo');
    this.buttons = [create, join, solo];

    this.name.value = opts.name ?? '';
    this.code.value = cleanCode(opts.code ?? '');
    // Được mời bằng đường dẫn thì việc chính là tham gia: nút vàng chuyển sang thẻ đó
    if (this.code.value) {
      q('joinbox').classList.add('hot');
      join.className = 'btn gold';
      solo.className = 'btn line';
    }
    // Thẻ người chơi: chữ cái đầu trong huy hiệu và bảng tên xem trước đổi theo từng phím gõ
    const plate = root.querySelector('.nameplate b') as HTMLElement;
    const sigil = q('sigil');
    const preview = () => {
      const name = cleanName(this.name.value);
      plate.textContent = name || 'Tên của bạn';
      q('plaque').classList.toggle('empty', !name);
      q('plaque').classList.remove('need');
      sigil.innerHTML = name ? esc([...name][0].toUpperCase()) : icon('person');
    };
    this.name.addEventListener('input', preview);
    preview();
    if (opts.error) this.setError(opts.error);
    else if (this.code.value) this.setStatus(`Bạn được mời vào trận ${this.code.value}. Nhập tên rồi bấm Tham gia.`);

    this.code.addEventListener('input', () => (this.code.value = cleanCode(this.code.value)));
    this.code.addEventListener('keydown', (e) => e.key === 'Enter' && this.join());
    this.name.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      if (this.code.value.length === CODE_LENGTH) this.join();
      else solo.focus();
    });
    create.addEventListener('click', () => {
      const name = this.readName();
      if (name) this.act.create(name);
    });
    join.addEventListener('click', () => this.join());
    solo.addEventListener('click', () => {
      const name = this.readName();
      if (name) this.act.solo(name);
    });

    // Tướng trưng bên cạnh: bấm mũi tên để xem tướng khác
    this.showcase = new ChampionShowcase(q('stage'), opts.lib);
    const cast = (step: number) => {
      castIndex = (castIndex + step + CHAMPIONS.length) % CHAMPIONS.length;
      const d = CHAMPIONS[castIndex];
      this.showcase.show(d);
      q('stage').parentElement!.style.cssText = champVars(d);
      q('cast').innerHTML = `<b>${d.name}</b><small>${d.title}, ${d.role.toLowerCase()}</small>`;
    };
    q('prev').addEventListener('click', () => cast(-1));
    q('next').addEventListener('click', () => cast(1));
    cast(1);
    q('settings').addEventListener('click', () => this.act.settings());
    (this.name.value ? (this.code.value ? join : solo) : this.name).focus();
  }

  private readName(): string | null {
    const name = cleanName(this.name.value);
    this.name.value = name;
    if (!name) {
      this.root.querySelector('.plaque')!.classList.add('need');
      this.setError('Hãy nhập tên của bạn trước: tên này hiện trên đầu tướng trong trận.');
      this.name.focus();
      return null;
    }
    return name;
  }

  private join() {
    const name = this.readName();
    if (!name) return;
    const code = cleanCode(this.code.value);
    if (code.length !== CODE_LENGTH) {
      this.setError(`Mã trận gồm ${CODE_LENGTH} ký tự.`);
      this.code.focus();
      return;
    }
    this.act.join(name, code);
  }

  private setStatus(text: string, error = false) {
    this.status.textContent = text;
    this.status.classList.toggle('warn', error);
  }

  setError(msg: string) {
    this.setStatus(msg, true);
  }

  /** Khoá các nút trong lúc đang kết nối. Truyền null để mở lại. */
  setBusy(text: string | null) {
    this.busy = text !== null;
    for (const b of this.buttons) b.disabled = text !== null;
    this.name.disabled = this.code.disabled = text !== null;
    if (text !== null) this.setStatus(text);
  }

  dispose() {
    this.showcase.dispose();
    this.root.remove();
  }
}
