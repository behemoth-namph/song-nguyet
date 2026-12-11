// Giao thức giữa trình duyệt và máy chủ phòng chơi (JSON qua WebSocket). Dùng chung cho cả hai phía.
//
// Mô hình "lockstep": máy chủ không mô phỏng trận đấu mà chỉ giữ nhịp. Mỗi máy tự chạy cùng một trận
// từ cùng hạt giống; lệnh của người chơi gửi lên máy chủ, máy chủ gắn số bước rồi phát lại cho mọi người,
// và mọi máy áp dụng lệnh đó ở đúng bước ấy.

import type { Command } from '../sim/commands';

export const TICK_MS = 1000 / 30;
export const TEAM_SIZE = 5;
export const MAX_NAME = 16;
export const CODE_LENGTH = 5;
/** Đường dẫn WebSocket trên cùng máy chủ với trang web. */
export const WS_PATH = '/ws';
/** Cứ bấy nhiêu bước, mỗi máy gửi mã băm trạng thái để máy chủ phát hiện lệch trận. */
export const HASH_EVERY = 150;

export interface PlayerInfo {
  id: number;
  name: string;
  team: 0 | 1;
  /** Vị trí trong đội, 0..4. */
  slot: number;
  champ: string | null;
  online: boolean;
}

export interface RoomInfo {
  code: string;
  hostId: number;
  state: 'lobby' | 'playing';
  players: PlayerInfo[];
}

/** [bước áp dụng, chỉ số tướng (đội * 5 + vị trí), lệnh] */
export type LoggedCommand = [at: number, unit: number, cmd: unknown];

export interface MatchStart {
  seed: number;
  picks: [string[], string[]];
  /** Người chơi lúc bắt đầu trận (vị trí không đổi trong suốt trận). */
  players: PlayerInfo[];
  /** Số bước máy chủ đã cho phép mô phỏng. Lớn hơn 0 khi vào lại trận đang diễn ra. */
  n: number;
  /** Các lệnh đã phát, để máy vào lại tua nhanh tới hiện tại. */
  log: LoggedCommand[];
}

export type ClientMsg =
  /** `v`: mã bản build của trình duyệt. Mọi máy trong một trận phải cùng bản build thì mô phỏng mới trùng nhau. */
  | { t: 'create'; name: string; v?: string }
  /**
   * `token`: mã bí mật của chính tab này (tải lại trang, rớt mạng) — thay thế luôn kết nối cũ.
   * `alt`: các mã trình duyệt còn nhớ từ tab đã đóng — chỉ dùng được khi người chơi đó đang vắng mặt,
   * để mở thêm tab trên cùng máy không giành chỗ của tab đang chơi.
   */
  | { t: 'join'; code: string; name: string; token?: string; alt?: string[]; v?: string }
  | { t: 'slot'; team: 0 | 1; slot: number }
  | { t: 'champ'; id: string | null }
  | { t: 'kick'; id: number }
  | { t: 'start' }
  | { t: 'leave' }
  | { t: 'c'; c: Command }
  | { t: 'h'; n: number; h: number }
  | { t: 'over'; w: number }
  | { t: 'ping'; ts: number };

export type ServerMsg =
  /** `lan`: địa chỉ mạng nội bộ của máy chủ, chỉ gửi cho người mở game ngay trên máy chủ (để tạo đường dẫn mời). */
  /** `v`: bản build máy chủ đang phục vụ (null nếu không rõ, ví dụ lúc chạy dev). Trình duyệt cũ hơn thì tự tải lại. */
  | { t: 'hello'; lan: string[]; v: string | null }
  | { t: 'room'; room: RoomInfo; you: number; token: string }
  /** `replaced`: cùng người chơi này vừa mở trận ở một tab / máy khác. */
  | { t: 'left'; reason: 'leave' | 'kicked' | 'replaced' }
  | { t: 'err'; msg: string }
  | { t: 'start'; match: MatchStart }
  /** Cho phép mô phỏng tới bước `n`; các lệnh `c` áp dụng trước bước `at`. */
  | { t: 'T'; n: number; at: number; c?: [unit: number, cmd: unknown][] }
  | { t: 'desync'; n: number }
  | { t: 'pong'; ts: number };

/** Chuẩn hoá tên người chơi: bỏ ký tự lạ, gộp khoảng trắng, cắt độ dài. */
export function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N} _.\-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME)
    .trim();
}

export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function cleanCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LENGTH);
}
