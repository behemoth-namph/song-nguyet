// Màn hình chọn tướng trước trận chơi một mình.

import { CHAMPIONS, ChampionDef } from '../sim/champions';
import { ModelLibrary, faceHtml } from '../render/models';
import { createBackdrop, brandHtml } from './backdrop';
import { DraftStage, rosterCard, champVars } from './draft';
import { icon } from './icons';
import { esc } from './home';

/** Hiện màn chọn tướng. `name` là tên người chơi. Trả về id tướng đã chọn, hoặc null nếu người chơi bấm quay lại. */
export function showMenu(parent: HTMLElement, lib: ModelLibrary, name: string): Promise<string | null> {
  return new Promise((resolve) => {
    const root = document.createElement('div');
    root.className = 'screen draft solo';
    const bots = (n: number) => `<span class="face bot" title="Tướng do máy điều khiển">${icon('vintage-robot')}</span>`.repeat(n);
    root.innerHTML = `
      <header class="topbar">
        ${brandHtml()}
        <span class="where">Đấu với máy</span>
        <span class="grow"></span>
        <span class="me" title="Tên của bạn trong trận"><i>${esc([...name][0]?.toUpperCase() ?? '?')}</i><b>${esc(name)}</b></span>
        <button class="btn quiet" data-id="back">Quay lại</button>
      </header>
      <main>
        <section class="pick">
          <header>
            <h2>Chọn tướng</h2>
            <button class="btn quiet" data-id="random">${icon('perspective-dice-six-faces-random')}Ngẫu nhiên</button>
          </header>
          <div class="roster" data-id="roster"></div>
          <p class="hint">Rê chuột để xem trước, bấm để chọn. Kéo tướng trên sân khấu để xoay.</p>
        </section>
      </main>
      <footer class="dock">
        <div class="lineup">
          <div class="side dawn"><small>Đội Bình Minh</small><div><span class="face none mine" data-id="myface">?</span>${bots(4)}</div></div>
          <b class="vs">đấu</b>
          <div class="side dusk"><small>Đội Hoàng Hôn</small><div>${bots(5)}</div></div>
        </div>
        <div class="go">
          <small data-id="note">Bạn đi đường giữa. Chín tướng còn lại do máy chọn và điều khiển.</small>
          ${lib.errors.map((n) => `<small class="warn">${esc(n)}</small>`).join('')}
          <button class="btn gold big" data-id="start" disabled>Chọn một tướng</button>
        </div>
      </footer>`;
    root.prepend(createBackdrop());
    parent.appendChild(root);
    const q = (id: string) => root.querySelector(`[data-id="${id}"]`) as HTMLElement;
    const start = q('start') as HTMLButtonElement;
    const stage = new DraftStage(lib);
    stage.setPlayer(name);
    root.querySelector('main')!.appendChild(stage.el);
    let picked: ChampionDef | null = null;
    const cards = new Map<ChampionDef, HTMLButtonElement>();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close(null);
      else if (e.key === 'Enter' && picked && document.activeElement?.tagName !== 'BUTTON') close(picked.id);
    };
    const close = (result: string | null) => {
      window.removeEventListener('keydown', onKey);
      stage.dispose();
      root.remove();
      resolve(result);
    };
    const choose = (d: ChampionDef) => {
      const again = picked === d;
      picked = d;
      for (const [def, card] of cards) card.classList.toggle('on', def === d);
      start.disabled = false;
      start.textContent = `Vào trận với ${d.name}`;
      const face = q('myface');
      face.className = 'face mine';
      face.style.cssText = champVars(d);
      face.innerHTML = faceHtml(d);
      face.title = `${name} chọn ${d.name}`;
      stage.show(d);
      if (!again) stage.flourish();
    };

    for (const d of CHAMPIONS) {
      const card = rosterCard(d);
      cards.set(d, card);
      card.addEventListener('mouseenter', () => stage.show(d));
      card.addEventListener('focus', () => stage.show(d));
      card.addEventListener('mouseleave', () => picked && stage.show(picked));
      card.addEventListener('click', () => choose(d));
      q('roster').appendChild(card);
    }
    stage.show(CHAMPIONS[0]);
    q('random').addEventListener('click', () => {
      const others = CHAMPIONS.filter((d) => d !== picked);
      choose(others[Math.floor(Math.random() * others.length)]);
    });
    start.addEventListener('click', () => picked && close(picked.id));
    q('back').addEventListener('click', () => close(null));
    window.addEventListener('keydown', onKey);
  });
}
