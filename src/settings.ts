// Cài đặt điều khiển của người chơi: phím tắt (mặc định theo Liên Minh Huyền Thoại) và kiểu dùng chiêu.
// Lưu trong localStorage của trình duyệt. Không ảnh hưởng tới mô phỏng: mỗi người chơi có bộ phím riêng.

export type CastMode = 'normal' | 'quick' | 'indicator';
/** Chất lượng đồ hoạ: `auto` tự hạ xuống thấp nếu máy không giữ nổi tốc độ khung hình. */
export type Graphics = 'auto' | 'high' | 'low';

export type Action =
  | 'cast0' | 'cast1' | 'cast2' | 'cast3'
  | 'quick0' | 'quick1' | 'quick2' | 'quick3'
  | 'level0' | 'level1' | 'level2' | 'level3'
  | 'sum0' | 'sum1' | 'ward'
  | 'attackMove' | 'stop' | 'recall'
  | 'shop' | 'board' | 'help'
  | 'camLock' | 'camCenter';

export interface ActionInfo {
  id: Action;
  label: string;
  group: string;
}

const G_CAST = 'Chiêu thức';
const G_QUICK = 'Dùng chiêu nhanh (bỏ qua bước ngắm)';
const G_LEVEL = 'Nâng cấp chiêu';
const G_MOVE = 'Phép bổ trợ và điều khiển tướng';
const G_UI = 'Giao diện và camera';

export const ACTIONS: ActionInfo[] = [
  { id: 'cast0', label: 'Chiêu 1', group: G_CAST },
  { id: 'cast1', label: 'Chiêu 2', group: G_CAST },
  { id: 'cast2', label: 'Chiêu 3', group: G_CAST },
  { id: 'cast3', label: 'Chiêu cuối', group: G_CAST },
  { id: 'quick0', label: 'Dùng nhanh chiêu 1', group: G_QUICK },
  { id: 'quick1', label: 'Dùng nhanh chiêu 2', group: G_QUICK },
  { id: 'quick2', label: 'Dùng nhanh chiêu 3', group: G_QUICK },
  { id: 'quick3', label: 'Dùng nhanh chiêu cuối', group: G_QUICK },
  { id: 'level0', label: 'Nâng chiêu 1', group: G_LEVEL },
  { id: 'level1', label: 'Nâng chiêu 2', group: G_LEVEL },
  { id: 'level2', label: 'Nâng chiêu 3', group: G_LEVEL },
  { id: 'level3', label: 'Nâng chiêu cuối', group: G_LEVEL },
  { id: 'sum0', label: 'Phép bổ trợ 1 (Tốc Biến)', group: G_MOVE },
  { id: 'sum1', label: 'Phép bổ trợ 2 (Hồi Phục)', group: G_MOVE },
  { id: 'ward', label: 'Cắm mắt tại con trỏ', group: G_MOVE },
  { id: 'attackMove', label: 'Di chuyển tấn công', group: G_MOVE },
  { id: 'stop', label: 'Dừng lại / giữ vị trí', group: G_MOVE },
  { id: 'recall', label: 'Biến về căn cứ', group: G_MOVE },
  { id: 'shop', label: 'Mở cửa hàng', group: G_UI },
  { id: 'board', label: 'Bảng điểm (giữ phím)', group: G_UI },
  { id: 'help', label: 'Ẩn / hiện bảng phím tắt', group: G_UI },
  { id: 'camLock', label: 'Khoá / mở camera theo tướng', group: G_UI },
  { id: 'camCenter', label: 'Đưa camera về tướng (giữ phím)', group: G_UI },
];

export type Binds = Record<Action, [string | null, string | null]>;

/** Phím mặc định, theo bộ phím mặc định của Liên Minh Huyền Thoại. */
export function defaultBinds(): Binds {
  return {
    cast0: ['KeyQ', null], cast1: ['KeyW', null], cast2: ['KeyE', null], cast3: ['KeyR', null],
    quick0: ['Shift+KeyQ', null], quick1: ['Shift+KeyW', null], quick2: ['Shift+KeyE', null], quick3: ['Shift+KeyR', null],
    // Ctrl như Liên Minh; thêm Alt vì trên Windows / Linux trình duyệt dùng Ctrl+W để đóng tab
    level0: ['Ctrl+KeyQ', 'Alt+KeyQ'], level1: ['Ctrl+KeyW', 'Alt+KeyW'], level2: ['Ctrl+KeyE', 'Alt+KeyE'], level3: ['Ctrl+KeyR', 'Alt+KeyR'],
    sum0: ['KeyD', null], sum1: ['KeyF', null],
    // Ô phụ kiện của Liên Minh nằm ở phím 4
    ward: ['Digit4', null],
    attackMove: ['KeyA', 'KeyX'], stop: ['KeyS', 'KeyH'], recall: ['KeyB', null],
    shop: ['KeyP', null], board: ['Tab', 'KeyO'], help: ['Slash', null],
    camLock: ['KeyY', null], camCenter: ['Space', null],
  };
}

const MODIFIER_CODES = new Set(['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight', 'OSLeft', 'OSRight']);
/** Phím game dùng cố định hoặc trình duyệt giữ riêng, không gán được. */
const FIXED_CODES: Record<string, string> = {
  Escape: 'Esc dành cho bảng tuỳ chọn',
  ArrowUp: 'Phím mũi tên dành cho cuộn camera', ArrowDown: 'Phím mũi tên dành cho cuộn camera',
  ArrowLeft: 'Phím mũi tên dành cho cuộn camera', ArrowRight: 'Phím mũi tên dành cho cuộn camera',
  F5: 'F5 là phím tải lại trang của trình duyệt', F11: 'F11 là phím toàn màn hình của trình duyệt', F12: 'F12 là phím công cụ của trình duyệt',
};

/** Tổ hợp phím của một sự kiện bàn phím, ví dụ "KeyQ", "Ctrl+KeyQ". Null nếu chỉ là phím bổ trợ hoặc có phím Cmd / Win. */
export function comboOf(e: KeyboardEvent): string | null {
  if (MODIFIER_CODES.has(e.code) || !e.code || e.metaKey) return null;
  return (e.ctrlKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + e.code;
}

/** Lý do một tổ hợp không gán được, hoặc null nếu gán được. */
export function comboBlocked(combo: string): string | null {
  return FIXED_CODES[combo.split('+').pop()!] ?? null;
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform ?? '');
const BROWSER_RESERVED = new Set(['Ctrl+KeyW', 'Ctrl+KeyT', 'Ctrl+KeyN', 'Ctrl+Shift+KeyW', 'Ctrl+Shift+KeyT', 'Ctrl+Shift+KeyN', 'Ctrl+Tab', 'Ctrl+Shift+Tab', 'Alt+F4']);

/**
 * Trình duyệt trên Windows / Linux tự xử lý tổ hợp này (đóng tab, mở tab…) và trang web không chặn được,
 * trừ khi game đang ở chế độ toàn màn hình trên Chrome / Edge.
 */
export const comboReserved = (combo: string) => !isMac && BROWSER_RESERVED.has(combo);

const CODE_LABELS: Record<string, string> = {
  Space: 'Space', Tab: 'Tab', Enter: 'Enter', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
  Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\', CapsLock: 'Caps', Backspace: '⌫',
  Insert: 'Ins', Delete: 'Del', Home: 'Home', End: 'End', PageUp: 'PgUp', PageDown: 'PgDn',
};

export function comboLabel(combo: string | null): string {
  if (!combo) return '—';
  const parts = combo.split('+');
  const code = parts.pop()!;
  let key = CODE_LABELS[code];
  if (!key) {
    if (code.startsWith('Key')) key = code.slice(3);
    else if (code.startsWith('Digit')) key = code.slice(5);
    else if (code.startsWith('Numpad')) key = 'Num ' + code.slice(6);
    else key = code;
  }
  return [...parts, key].join('+');
}

const STORAGE_KEY = 'songnguyet.settings';

export class Settings {
  /**
   * Kiểu dùng chiêu khi bấm phím chiêu:
   * - normal: hiện vùng ngắm, bấm chuột trái để dùng (mặc định của Liên Minh)
   * - quick: dùng ngay tại vị trí con trỏ
   * - indicator: giữ phím để ngắm, thả phím để dùng
   */
  castMode: CastMode = 'normal';
  /** Phím "di chuyển tấn công" ra lệnh ngay tại con trỏ, không cần bấm chuột trái xác nhận. */
  attackMoveClick = false;
  graphics: Graphics = 'auto';
  /** Âm lượng tiếng động và nhạc nền, từ 0 (tắt) tới 1. */
  sfxVolume = 0.7;
  musicVolume = 0.45;
  binds: Binds = defaultBinds();

  private lookup: Map<string, Action> | null = null;
  private listeners = new Set<() => void>();

  constructor() {
    this.load();
  }

  private load() {
    let raw: unknown;
    try {
      raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    } catch {
      return;
    }
    if (!raw || typeof raw !== 'object') return;
    const r = raw as { castMode?: unknown; attackMoveClick?: unknown; graphics?: unknown; sfx?: unknown; music?: unknown; binds?: Record<string, unknown> };
    if (typeof r.sfx === 'number' && r.sfx >= 0 && r.sfx <= 1) this.sfxVolume = r.sfx;
    if (typeof r.music === 'number' && r.music >= 0 && r.music <= 1) this.musicVolume = r.music;
    if (r.graphics === 'auto' || r.graphics === 'high' || r.graphics === 'low') this.graphics = r.graphics;
    if (r.castMode === 'normal' || r.castMode === 'quick' || r.castMode === 'indicator') this.castMode = r.castMode;
    if (typeof r.attackMoveClick === 'boolean') this.attackMoveClick = r.attackMoveClick;
    if (r.binds && typeof r.binds === 'object') {
      // Hành động mới thêm ở bản sau vẫn giữ phím mặc định; phần đã lưu thì ghi đè lên
      for (const a of ACTIONS) {
        const v = r.binds[a.id];
        if (!Array.isArray(v)) continue;
        const ok = (x: unknown): string | null => (typeof x === 'string' && x.length < 40 && !comboBlocked(x) ? x : null);
        this.binds[a.id] = [ok(v[0]), ok(v[1])];
      }
    }
  }

  private changed() {
    this.lookup = null;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ v: 1, castMode: this.castMode, attackMoveClick: this.attackMoveClick, graphics: this.graphics, sfx: this.sfxVolume, music: this.musicVolume, binds: this.binds }));
    } catch {
      // không lưu được (chế độ riêng tư…): cài đặt vẫn có hiệu lực tới khi đóng trang
    }
    for (const fn of this.listeners) fn();
  }

  /** Đăng ký nhận báo khi cài đặt đổi. Trả về hàm huỷ đăng ký. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Hành động gắn với một tổ hợp phím, hoặc null. */
  actionFor(combo: string): Action | null {
    if (!this.lookup) {
      this.lookup = new Map();
      for (const a of ACTIONS) for (const c of this.binds[a.id]) if (c) this.lookup.set(c, a.id);
    }
    return this.lookup.get(combo) ?? null;
  }

  /**
   * Gán tổ hợp phím vào ô `slot` (0 hoặc 1) của một hành động; null để bỏ trống.
   * Nếu tổ hợp đang thuộc hành động khác thì gỡ khỏi hành động đó và trả về nó (như Liên Minh).
   */
  bind(action: Action, slot: 0 | 1, combo: string | null): Action | null {
    let taken: Action | null = null;
    if (combo) {
      for (const a of ACTIONS) {
        const b = this.binds[a.id];
        for (const i of [0, 1] as const) {
          if (b[i] !== combo || (a.id === action && i === slot)) continue;
          b[i] = null;
          if (a.id !== action) taken = a.id;
        }
      }
    }
    this.binds[action][slot] = combo;
    this.changed();
    return taken;
  }

  setCastMode(mode: CastMode) {
    this.castMode = mode;
    this.changed();
  }

  setAttackMoveClick(on: boolean) {
    this.attackMoveClick = on;
    this.changed();
  }

  setVolume(kind: 'sfx' | 'music', v: number) {
    v = Math.max(0, Math.min(1, v));
    if (kind === 'sfx') this.sfxVolume = v;
    else this.musicVolume = v;
    this.changed();
  }

  setGraphics(g: Graphics) {
    this.graphics = g;
    this.changed();
  }

  reset() {
    this.castMode = 'normal';
    this.attackMoveClick = false;
    this.binds = defaultBinds();
    this.changed();
  }

  /** Nhãn phím chính của một hành động để hiện trên giao diện, ví dụ "Q" hay "Ctrl+Q". */
  key(action: Action): string {
    const b = this.binds[action];
    return comboLabel(b[0] ?? b[1]);
  }

  /** Nhãn gộp cho một nhóm hành động: "Q W E R", hoặc "Ctrl + Q W E R" nếu cùng phím bổ trợ. */
  keys(actions: Action[], sep = ' '): string {
    const labels = actions.map((a) => this.key(a));
    const split = labels.map((l) => {
      const i = l.lastIndexOf('+');
      return i > 0 ? [l.slice(0, i), l.slice(i + 1)] : ['', l];
    });
    const prefix = split[0][0];
    if (prefix && split.every((s) => s[0] === prefix)) return `${prefix} + ${split.map((s) => s[1]).join(sep)}`;
    return labels.join(sep);
  }

  /** Có tổ hợp nào đang gán mà trình duyệt giữ riêng không. */
  reservedInUse(): string[] {
    const out: string[] = [];
    for (const a of ACTIONS) for (const c of this.binds[a.id]) if (c && comboReserved(c)) out.push(comboLabel(c));
    return out;
  }
}

export const settings = new Settings();

// ---------------------------------------------------------------------- toàn màn hình

export const isFullscreen = () => !!document.fullscreenElement;

/**
 * Bật / tắt toàn màn hình. Trên Chrome / Edge, khi toàn màn hình game còn "khoá bàn phím" để nhận được cả
 * những tổ hợp trình duyệt vốn giữ riêng (Ctrl+W, Esc).
 */
export async function toggleFullscreen(): Promise<void> {
  const kb = (navigator as Navigator & { keyboard?: { lock?: (keys?: string[]) => Promise<void>; unlock?: () => void } }).keyboard;
  try {
    if (isFullscreen()) {
      kb?.unlock?.();
      await document.exitFullscreen();
    } else {
      await document.documentElement.requestFullscreen();
      await kb?.lock?.();
    }
  } catch {
    // trình duyệt từ chối (không có thao tác của người dùng, hoặc không hỗ trợ): bỏ qua
  }
}
