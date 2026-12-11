// Bảng cài đặt điều khiển: kiểu dùng chiêu và gán lại phím tắt. Mở được từ màn hình chính và từ bảng Esc trong trận.

import { audio } from '../audio';
import { settings, ACTIONS, Action, CastMode, Graphics, comboOf, comboLabel, comboBlocked, comboReserved, isFullscreen, toggleFullscreen } from '../settings';

const CAST_MODES: { id: CastMode; name: string; desc: string }[] = [
  { id: 'normal', name: 'Thường', desc: 'Bấm phím chiêu để hiện vùng ngắm, bấm chuột trái để dùng, chuột phải để huỷ. Đây là mặc định của Liên Minh Huyền Thoại.' },
  { id: 'quick', name: 'Nhanh', desc: 'Bấm phím là dùng chiêu ngay tại vị trí con trỏ, không hiện vùng ngắm.' },
  { id: 'indicator', name: 'Nhanh có vùng ngắm', desc: 'Giữ phím để hiện vùng ngắm, thả phím để dùng chiêu, chuột phải để huỷ.' },
];

let open: { close(): void } | null = null;

/** Mở bảng cài đặt (nếu chưa mở). `onClose` được gọi khi người chơi đóng bảng. */
const GRAPHICS: { id: Graphics; name: string; desc: string }[] = [
  { id: 'auto', name: 'Tự động', desc: 'Bật đầy đủ hiệu ứng, và tự hạ xuống mức thấp nếu máy không giữ nổi 35 khung hình mỗi giây trong mấy giây đầu trận.' },
  { id: 'high', name: 'Cao', desc: 'Luôn bật quầng sáng, bóng đổ và đầy đủ hạt hiệu ứng. Hợp với máy có card đồ hoạ rời.' },
  { id: 'low', name: 'Thấp', desc: 'Tắt quầng sáng và bóng đổ, giảm một nửa số hạt và độ phân giải. Dành cho máy yếu hoặc khi cần tiết kiệm pin.' },
];

export function openSettings(parent: HTMLElement, onClose: () => void = () => {}): { close(): void } {
  if (open) return open;
  const root = document.createElement('div');
  root.className = 'modal settings';
  root.innerHTML = `
    <div class="box" role="dialog" aria-modal="true" aria-label="Cài đặt">
      <header><h2>Cài đặt</h2><button class="x" data-id="close" aria-label="Đóng">✕</button></header>
      <div class="scroll">
        <h3>Đồ hoạ</h3>
        <div class="seg" data-id="gfx" role="radiogroup" aria-label="Chất lượng đồ hoạ"></div>
        <p class="desc" data-id="gfxdesc"></p>
        <h3>Âm thanh</h3>
        <label class="vol"><span>Tiếng động</span><input type="range" min="0" max="100" step="1" data-id="sfx" aria-label="Âm lượng tiếng động"><output data-id="sfxval"></output></label>
        <label class="vol"><span>Nhạc nền</span><input type="range" min="0" max="100" step="1" data-id="music" aria-label="Âm lượng nhạc nền"><output data-id="musicval"></output></label>
        <h3>Kiểu dùng chiêu</h3>
        <div class="seg" data-id="modes" role="radiogroup" aria-label="Kiểu dùng chiêu"></div>
        <p class="desc" data-id="modedesc"></p>
        <label class="check"><input type="checkbox" data-id="amclick"><span>Phím “Di chuyển tấn công” ra lệnh ngay tại con trỏ, không cần bấm chuột trái xác nhận</span></label>
        <div data-id="rows"></div>
        <p class="desc">Luôn có sẵn: chuột phải để di chuyển / tấn công, <kbd>Shift</kbd> + chuột phải để di chuyển tấn công, phím mũi tên để cuộn camera, lăn chuột để phóng to, <kbd>Esc</kbd> mở bảng tuỳ chọn.</p>
      </div>
      <p class="msg" data-id="msg" role="status"></p>
      <footer>
        <button class="btn line" data-id="reset">Khôi phục mặc định</button>
        <button class="btn line" data-id="fs"></button>
        <span class="grow"></span>
        <button class="btn gold" data-id="done">Xong</button>
      </footer>
    </div>`;
  parent.appendChild(root);
  const q = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector(`[data-id="${id}"]`) as T;

  /** Ô đang chờ người chơi bấm phím mới. */
  let listening: { action: Action; slot: 0 | 1 } | null = null;
  let notice = '';

  const render = () => {
    q('gfx').innerHTML = GRAPHICS.map(
      (g) => `<button role="radio" aria-checked="${settings.graphics === g.id}" class="${settings.graphics === g.id ? 'on' : ''}" data-gfx="${g.id}">${g.name}</button>`,
    ).join('');
    q('gfxdesc').textContent = GRAPHICS.find((g) => g.id === settings.graphics)!.desc;
    q('modes').innerHTML = CAST_MODES.map(
      (m) => `<button role="radio" aria-checked="${settings.castMode === m.id}" class="${settings.castMode === m.id ? 'on' : ''}" data-mode="${m.id}">${m.name}</button>`,
    ).join('');
    q('modedesc').textContent = CAST_MODES.find((m) => m.id === settings.castMode)!.desc;
    q<HTMLInputElement>('amclick').checked = settings.attackMoveClick;
    for (const kind of ['sfx', 'music'] as const) {
      const v = Math.round((kind === 'sfx' ? settings.sfxVolume : settings.musicVolume) * 100);
      q<HTMLInputElement>(kind).value = String(v);
      q(kind + 'val').textContent = v ? v + '%' : 'Tắt';
    }

    let html = '';
    let group = '';
    for (const a of ACTIONS) {
      if (a.group !== group) {
        group = a.group;
        html += `<h3>${group}</h3>`;
      }
      const cell = (slot: 0 | 1) => {
        const combo = settings.binds[a.id][slot];
        const wait = listening?.action === a.id && listening.slot === slot;
        const cls = ['bind', wait ? 'wait' : '', combo ? '' : 'empty', combo && comboReserved(combo) ? 'risky' : ''].join(' ');
        return `<button class="${cls}" data-action="${a.id}" data-slot="${slot}" aria-label="${a.label}, phím ${slot + 1}: ${combo ? comboLabel(combo) : 'chưa gán'}">${wait ? 'Bấm phím…' : comboLabel(combo)}</button>`;
      };
      html += `<div class="row"><span>${a.label}</span>${cell(0)}${cell(1)}</div>`;
    }
    q('rows').innerHTML = html;

    const reserved = settings.reservedInUse();
    q('msg').textContent =
      notice ||
      (listening
        ? 'Bấm phím hoặc tổ hợp phím mới (kèm Ctrl / Alt / Shift nếu muốn). Esc để thôi, Backspace để bỏ trống.'
        : reserved.length && !isFullscreen()
          ? `Lưu ý: trên Windows / Linux trình duyệt giữ ${reserved.join(', ')} cho việc riêng (ví dụ Ctrl+W đóng tab). Hãy bật Toàn màn hình (Chrome, Edge) hoặc dùng phím thay thế ở cột thứ hai.`
          : 'Bấm vào một ô để gán phím. Mỗi hành động có hai ô: phím chính và phím phụ.');
    q('fs').textContent = isFullscreen() ? 'Thoát toàn màn hình' : 'Toàn màn hình';
  };

  const close = () => {
    if (open !== handle) return;
    open = null;
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', swallow, true);
    document.removeEventListener('fullscreenchange', render);
    root.remove();
    onClose();
  };

  // Chặn bàn phím ở pha "capture" để trận đấu phía dưới không nhận phím trong lúc đang cài đặt
  const swallow = (e: KeyboardEvent) => e.stopImmediatePropagation();
  const onKey = (e: KeyboardEvent) => {
    e.stopImmediatePropagation();
    if (!listening) {
      if (e.code === 'Escape') {
        e.preventDefault();
        close();
      }
      return;
    }
    e.preventDefault();
    const { action, slot } = listening;
    if (e.code === 'Escape') {
      listening = null;
    } else if (e.code === 'Backspace' || e.code === 'Delete') {
      listening = null;
      settings.bind(action, slot, null);
      notice = '';
    } else {
      const combo = comboOf(e);
      if (!combo) return; // mới giữ Ctrl / Alt / Shift, chờ phím chính
      const blocked = comboBlocked(combo);
      if (blocked) {
        notice = `${blocked}, không gán được.`;
      } else {
        listening = null;
        const taken = settings.bind(action, slot, combo);
        notice = taken ? `${comboLabel(combo)} đang dùng cho “${ACTIONS.find((a) => a.id === taken)!.label}” nên đã được gỡ khỏi đó.` : '';
      }
    }
    render();
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', swallow, true);
  document.addEventListener('fullscreenchange', render);

  root.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    // Nút ở đầu / chân bảng và ô đánh dấu có trình xử lý riêng
    if (t.closest('header, footer, .check, .vol')) return;
    const bind = t.closest<HTMLElement>('.bind');
    const mode = t.closest<HTMLElement>('[data-mode]');
    const gfx = t.closest<HTMLElement>('[data-gfx]');
    notice = '';
    if (bind) {
      const next = { action: bind.dataset.action as Action, slot: Number(bind.dataset.slot) as 0 | 1 };
      listening = listening && listening.action === next.action && listening.slot === next.slot ? null : next;
    } else {
      listening = null;
      if (mode) settings.setCastMode(mode.dataset.mode as CastMode);
      else if (gfx) settings.setGraphics(gfx.dataset.gfx as Graphics);
      else if (t === root) return close();
    }
    render();
    // Vẽ lại làm mất tiêu điểm: trả tiêu điểm về đúng ô vừa bấm để dùng bàn phím tiếp được
    if (bind) root.querySelector<HTMLElement>(`.bind[data-action="${bind.dataset.action}"][data-slot="${bind.dataset.slot}"]`)?.focus();
    else if (mode) root.querySelector<HTMLElement>(`[data-mode="${mode.dataset.mode}"]`)?.focus();
    else if (gfx) root.querySelector<HTMLElement>(`[data-gfx="${gfx.dataset.gfx}"]`)?.focus();
  });
  q<HTMLInputElement>('amclick').addEventListener('change', (e) => settings.setAttackMoveClick((e.target as HTMLInputElement).checked));
  for (const kind of ['sfx', 'music'] as const) {
    q<HTMLInputElement>(kind).addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      settings.setVolume(kind, v / 100);
      q(kind + 'val').textContent = v ? v + '%' : 'Tắt';
    });
  }
  // Thả thanh trượt tiếng động thì phát thử một tiếng để người chơi nghe mức vừa chọn
  q<HTMLInputElement>('sfx').addEventListener('change', () => audio.ui('gold'));
  q('reset').addEventListener('click', () => {
    settings.reset();
    notice = 'Đã khôi phục bộ phím mặc định.';
    render();
  });
  q('fs').addEventListener('click', () => void toggleFullscreen());
  q('done').addEventListener('click', close);
  q('close').addEventListener('click', close);

  render();
  q('done').focus();
  const handle = { close };
  open = handle;
  return handle;
}
