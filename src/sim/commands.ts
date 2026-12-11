// Lệnh của người chơi. Mọi thao tác điều khiển tướng đều đi qua đây thay vì gọi thẳng vào World,
// để khi chơi mạng có thể gửi lệnh lên máy chủ và mọi máy áp dụng cùng một lệnh ở cùng một bước.
//
// File này không có import lúc chạy nên máy chủ dùng chung được phần kiểu dữ liệu.

import type { World } from './world';
import type { Unit } from './unit';

export type Command =
  | { t: 'move'; x: number; y: number }
  | { t: 'amove'; x: number; y: number }
  | { t: 'attack'; id: number }
  | { t: 'stop' }
  | { t: 'recall' }
  | { t: 'cast'; slot: number; x: number; y: number; id?: number }
  | { t: 'sum'; idx: number; x: number; y: number }
  | { t: 'level'; slot: number }
  | { t: 'buy'; item: string }
  | { t: 'sell'; idx: number }
  /** Cắm mắt tại một điểm. */
  | { t: 'ward'; x: number; y: number }
  /** Do máy chủ phát: người chơi mất kết nối / rời trận, máy điều khiển thay. */
  | { t: 'leave' }
  /** Do máy chủ phát: người chơi đã vào lại trận. */
  | { t: 'rejoin' };

/** Các loại lệnh mà người chơi được phép tự gửi. */
export const PLAYER_COMMANDS: ReadonlySet<string> = new Set(['move', 'amove', 'attack', 'stop', 'recall', 'cast', 'sum', 'level', 'buy', 'sell', 'ward']);

const COORD_MAX = 1000;
const coord = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= -COORD_MAX && v <= COORD_MAX;
const int = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

/**
 * Kiểm tra và chuẩn hoá một lệnh nhận từ mạng. Trả về null nếu lệnh hỏng.
 * Mọi máy đều chạy hàm này trước khi áp dụng lệnh nên kết quả luôn giống nhau.
 */
export function sanitizeCommand(raw: unknown): Command | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  switch (r.t) {
    case 'move':
    case 'amove':
    case 'ward':
      return coord(r.x) && coord(r.y) ? { t: r.t, x: r.x, y: r.y } : null;
    case 'attack':
      return int(r.id, 1, 1e9) ? { t: 'attack', id: r.id } : null;
    case 'stop':
    case 'recall':
    case 'leave':
    case 'rejoin':
      return { t: r.t };
    case 'cast':
      if (!int(r.slot, 0, 3) || !coord(r.x) || !coord(r.y)) return null;
      if (r.id !== undefined && r.id !== null && !int(r.id, 1, 1e9)) return null;
      return int(r.id, 1, 1e9) ? { t: 'cast', slot: r.slot, x: r.x, y: r.y, id: r.id } : { t: 'cast', slot: r.slot, x: r.x, y: r.y };
    case 'sum':
      return int(r.idx, 0, 1) && coord(r.x) && coord(r.y) ? { t: 'sum', idx: r.idx, x: r.x, y: r.y } : null;
    case 'level':
      return int(r.slot, 0, 3) ? { t: 'level', slot: r.slot } : null;
    case 'buy':
      return typeof r.item === 'string' && r.item.length <= 40 ? { t: 'buy', item: r.item } : null;
    case 'sell':
      return int(r.idx, 0, 15) ? { t: 'sell', idx: r.idx } : null;
    default:
      return null;
  }
}

function unitById(w: World, id: number): Unit | null {
  for (const u of w.units) if (u.id === id) return u;
  return null;
}

/** Mục tiêu của chiêu: kẻ địch đang khuất tầm nhìn thì coi như không trỏ vào ai. */
function seen(w: World, u: Unit, t: Unit | null): Unit | null {
  return t && w.sees(u.team, t) ? t : null;
}

/**
 * Áp dụng một lệnh lên tướng `u`. Trả về lý do nếu lệnh bị từ chối (để báo cho người chơi), ngược lại null.
 */
export function applyCommand(w: World, u: Unit, c: Command): string | null {
  const champ = u.champ;
  if (!champ) return null;
  if (c.t === 'leave') {
    w.setBot(u, true);
    return null;
  }
  if (c.t === 'rejoin') {
    w.setBot(u, false);
    return null;
  }
  // Lệnh tới muộn sau khi máy đã điều khiển thay thì bỏ qua
  if (champ.isBot) return null;
  switch (c.t) {
    case 'move':
      w.orderMove(u, { x: c.x, y: c.y });
      return null;
    case 'amove':
      w.orderAttackMove(u, { x: c.x, y: c.y });
      return null;
    case 'attack': {
      const t = unitById(w, c.id);
      // Không ra lệnh đánh được kẻ mình không nhìn thấy
      if (t && t.team !== u.team && w.sees(u.team, t)) w.orderAttack(u, t);
      return null;
    }
    case 'stop':
      w.orderStop(u);
      return null;
    case 'recall':
      w.startRecall(u);
      return null;
    case 'cast':
      return w.cast(u, c.slot, { x: c.x, y: c.y }, c.id !== undefined ? seen(w, u, unitById(w, c.id)) : null);
    case 'sum':
      return w.castSummoner(u, c.idx, { x: c.x, y: c.y });
    case 'level':
      return !w.levelUp(u, c.slot) && champ.skillPoints > 0 ? 'Chưa thể nâng chiêu này' : null;
    case 'buy':
      return w.buyItem(u, c.item);
    case 'sell':
      return w.sellItem(u, c.idx);
    case 'ward':
      return w.placeWard(u, { x: c.x, y: c.y });
  }
}
