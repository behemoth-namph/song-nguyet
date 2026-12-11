// Máy chủ phòng chơi: quản lý phòng chờ và giữ nhịp cho các trận đang diễn ra.
// Không phụ thuộc cách truyền tải (WebSocket được gắn ở attach.ts) nên chạy thử được bằng kết nối giả.
//
// Máy chủ không mô phỏng trận đấu. Nó chỉ nhận lệnh của người chơi, gắn số bước rồi phát cho cả phòng;
// mỗi trình duyệt tự chạy trận từ cùng hạt giống nên ra cùng kết quả.

import { CHAMPIONS } from '../src/sim/champions';
import { PLAYER_COMMANDS } from '../src/sim/commands';
import {
  ClientMsg, ServerMsg, RoomInfo, PlayerInfo, MatchStart, LoggedCommand,
  TICK_MS, TEAM_SIZE, CODE_LENGTH, CODE_ALPHABET, cleanName, cleanCode,
} from '../src/net/protocol';

export interface Conn {
  send(data: string): void;
  close(): void;
}

interface Player {
  id: number;
  token: string;
  name: string;
  team: 0 | 1;
  slot: number;
  champ: string | null;
  conn: Conn | null;
  /** Đã chủ động rời trận đang diễn ra: không vào lại được nữa. */
  gone: boolean;
}

interface Match {
  seed: number;
  picks: [string[], string[]];
  players: PlayerInfo[];
  /** Mốc thời gian (ms) ứng với bước 0; bị đẩy lùi khi trận tạm đứng vì không còn ai kết nối. */
  startedAt: number;
  lastPump: number;
  tick: number;
  pending: [number, unknown][];
  log: LoggedCommand[];
  hashes: Map<number, number>;
  desynced: boolean;
  overVotes: Set<number>;
  overAt: number | null;
}

interface Room {
  code: string;
  hostId: number;
  players: Player[];
  nextId: number;
  /** Bản build của người tạo phòng; người vào sau phải dùng đúng bản đó. */
  version: string;
  match: Match | null;
  /** Thời điểm người cuối cùng mất kết nối (để dọn phòng bỏ hoang). */
  emptySince: number | null;
}

interface Session {
  conn: Conn;
  local: boolean;
  room: Room | null;
  player: Player | null;
  rateStart: number;
  rateCount: number;
  msgStart: number;
  msgCount: number;
}

const MAX_ROOMS = 300;
const MAX_COMMANDS_PER_SECOND = 20;
const MAX_MESSAGES_PER_SECOND = 120;
/** Trận quá nhiều lệnh thì đóng, để bộ nhớ máy chủ và việc vào lại trận không phình vô hạn. */
const MAX_LOG_ENTRIES = 600_000;
const EMPTY_ROOM_GRACE_MS = 120_000;
const OVER_TIMEOUT_MS = 8_000;
const MAX_MATCH_TICKS = 30 * 60 * 180; // 3 tiếng
const CHAMPION_IDS = CHAMPIONS.map((c) => c.id);

export interface RoomServerOptions {
  now?: () => number;
  random?: () => number;
  /** Địa chỉ mạng nội bộ của máy chủ, gửi cho người chơi mở game ngay trên máy này. */
  lanAddresses?: string[];
  /** Bản build máy chủ đang phục vụ. Nếu có, trình duyệt dùng bản khác sẽ bị từ chối và được nhắc tải lại. */
  version?: string | null;
  log?: (msg: string) => void;
}

export class RoomServer {
  private rooms = new Map<string, Room>();
  private sessions = new Map<Conn, Session>();
  private now: () => number;
  private random: () => number;
  private lan: string[];
  private version: string | null;
  private log: (msg: string) => void;

  constructor(opts: RoomServerOptions = {}) {
    this.now = opts.now ?? (() => performance.now());
    this.random = opts.random ?? Math.random;
    this.lan = opts.lanAddresses ?? [];
    this.version = opts.version ?? null;
    this.log = opts.log ?? (() => {});
  }

  get roomCount() {
    return this.rooms.size;
  }

  get stats() {
    let playing = 0;
    for (const r of this.rooms.values()) if (r.match) playing++;
    return { connections: this.sessions.size, rooms: this.rooms.size, playing };
  }

  /** Báo cho mọi người rằng máy chủ sắp tắt (khi triển khai bản mới). */
  shutdown() {
    for (const s of this.sessions.values()) this.send(s.conn, { t: 'err', msg: 'Máy chủ đang khởi động lại để cập nhật. Thử lại sau ít phút.' });
  }

  // ------------------------------------------------------------------ kết nối

  connect(conn: Conn, local = false) {
    this.sessions.set(conn, { conn, local, room: null, player: null, rateStart: 0, rateCount: 0, msgStart: 0, msgCount: 0 });
    this.send(conn, { t: 'hello', lan: local ? this.lan : [], v: this.version });
  }

  disconnect(conn: Conn) {
    const s = this.sessions.get(conn);
    if (!s) return;
    this.sessions.delete(conn);
    if (s.room && s.player) this.dropPlayer(s.room, s.player, false);
  }

  message(conn: Conn, raw: string) {
    const s = this.sessions.get(conn);
    if (!s || raw.length > 4096) return;
    const now = this.now();
    if (now - s.msgStart >= 1000) {
      s.msgStart = now;
      s.msgCount = 0;
    }
    if (++s.msgCount > MAX_MESSAGES_PER_SECOND) return;
    let m: ClientMsg;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
    try {
      this.dispatch(s, m);
    } catch (e) {
      // Một tin nhắn hỏng không được phép làm sập máy chủ và mọi trận đang chơi
      this.log(`lỗi khi xử lý tin '${m.t}': ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
    }
  }

  private dispatch(s: Session, m: ClientMsg) {
    const conn = s.conn;
    switch (m.t) {
      case 'create': return this.onCreate(s, m.name, m.v);
      case 'join': return this.onJoin(s, m.code, m.name, m.token, m.alt, m.v);
      case 'slot': return this.onSlot(s, m.team, m.slot);
      case 'champ': return this.onChamp(s, m.id);
      case 'kick': return this.onKick(s, m.id);
      case 'start': return this.onStart(s);
      case 'leave': return this.onLeave(s);
      case 'c': return this.onCommand(s, m.c);
      case 'h': return this.onHash(s, m.n, m.h);
      case 'over': return this.onOver(s, m.w);
      case 'ping': return this.send(conn, { t: 'pong', ts: typeof m.ts === 'number' ? m.ts : 0 });
    }
  }

  private send(conn: Conn | null, msg: ServerMsg) {
    if (!conn) return;
    try {
      conn.send(JSON.stringify(msg));
    } catch {
      // kết nối đã đóng; sự kiện disconnect sẽ dọn dẹp
    }
  }

  private err(s: Session, msg: string) {
    this.send(s.conn, { t: 'err', msg });
  }

  // ------------------------------------------------------------------ phòng chờ

  private info(room: Room): RoomInfo {
    return {
      code: room.code,
      hostId: room.hostId,
      state: room.match ? 'playing' : 'lobby',
      players: room.players.map((p) => this.playerInfo(p)),
    };
  }

  private playerInfo(p: Player): PlayerInfo {
    return { id: p.id, name: p.name, team: p.team, slot: p.slot, champ: p.champ, online: !!p.conn && !p.gone };
  }

  private broadcastRoom(room: Room) {
    const info = this.info(room);
    for (const p of room.players) this.send(p.conn, { t: 'room', room: info, you: p.id, token: p.token });
  }

  private newCode(): string {
    for (;;) {
      let code = '';
      for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[Math.floor(this.random() * CODE_ALPHABET.length)];
      if (!this.rooms.has(code)) return code;
    }
  }

  private newToken(): string {
    let t = '';
    for (let i = 0; i < 4; i++) t += Math.floor(this.random() * 0x100000000).toString(36);
    return t;
  }

  private uniqueName(room: Room, name: string): string {
    const taken = new Set(room.players.map((p) => p.name));
    if (!taken.has(name)) return name;
    for (let i = 2; ; i++) {
      const alt = `${name.slice(0, 13)} ${i}`;
      if (!taken.has(alt)) return alt;
    }
  }

  private freeSlot(room: Room): { team: 0 | 1; slot: number } | null {
    const count = [0, 1].map((t) => room.players.filter((p) => p.team === t).length);
    const order: (0 | 1)[] = count[1] < count[0] ? [1, 0] : [0, 1];
    for (const team of order) {
      for (let slot = 0; slot < TEAM_SIZE; slot++) {
        if (!room.players.some((p) => p.team === team && p.slot === slot)) return { team, slot };
      }
    }
    return null;
  }

  private addPlayer(s: Session, room: Room, name: string): Player {
    const at = this.freeSlot(room)!;
    const p: Player = { id: room.nextId++, token: this.newToken(), name: this.uniqueName(room, name), team: at.team, slot: at.slot, champ: null, conn: s.conn, gone: false };
    room.players.push(p);
    room.emptySince = null;
    s.room = room;
    s.player = p;
    return p;
  }

  /** Bản build của trình duyệt có dùng được với máy chủ này không. */
  private outdated(v: string): boolean {
    return this.version !== null && v !== this.version;
  }

  private onCreate(s: Session, rawName: unknown, rawV: unknown) {
    const v = typeof rawV === 'string' ? rawV.slice(0, 40) : '';
    if (this.outdated(v)) return this.err(s, 'Game vừa được cập nhật. Hãy tải lại trang rồi thử lại.');
    const name = cleanName(rawName);
    if (!name) return this.err(s, 'Hãy nhập tên người chơi.');
    if (s.room && s.player) this.dropPlayer(s.room, s.player, true);
    if (this.rooms.size >= MAX_ROOMS) return this.err(s, 'Máy chủ đang đầy phòng, thử lại sau ít phút.');
    const room: Room = { code: this.newCode(), hostId: 0, players: [], nextId: 1, version: v, match: null, emptySince: null };
    this.rooms.set(room.code, room);
    const p = this.addPlayer(s, room, name);
    room.hostId = p.id;
    this.log(`phòng ${room.code}: tạo bởi ${p.name}`);
    this.broadcastRoom(room);
  }

  private onJoin(s: Session, rawCode: unknown, rawName: unknown, token: unknown, rawAlt: unknown, rawV: unknown) {
    const v = typeof rawV === 'string' ? rawV.slice(0, 40) : '';
    if (this.outdated(v)) return this.err(s, 'Game vừa được cập nhật. Hãy tải lại trang rồi thử lại.');
    const code = cleanCode(rawCode);
    const room = this.rooms.get(code);
    if (!room) return this.err(s, code ? `Không tìm thấy trận có mã ${code}.` : 'Hãy nhập mã trận.');
    if (s.room === room && s.player) return this.broadcastRoom(room);
    if (v !== room.version) return this.err(s, 'Bạn và chủ phòng đang dùng hai phiên bản game khác nhau. Cả hai hãy tải lại trang rồi thử lại.');

    if (room.match) {
      // Trận đang diễn ra: chỉ người đã ở trong trận mới vào lại được (nhận diện bằng mã bí mật của họ)
      let back = typeof token === 'string' && token ? room.players.find((p) => p.token === token && !p.gone) : undefined;
      if (!back && Array.isArray(rawAlt)) {
        // Mã nhớ từ tab đã đóng: chỉ nhận khi người chơi đó đang vắng mặt
        const alt = rawAlt.slice(0, 8).filter((t): t is string => typeof t === 'string' && t.length > 0);
        back = room.players.find((p) => !p.gone && !p.conn && alt.includes(p.token));
      }
      if (!back) return this.err(s, 'Trận này đang diễn ra nên không thể vào giữa chừng.');
      if (s.room && s.player) this.dropPlayer(s.room, s.player, true);
      if (back.conn) {
        // Kết nối cũ có thể đã chết mà máy chủ chưa kịp biết: thay bằng kết nối mới
        const old = this.sessions.get(back.conn);
        if (old) {
          old.room = null;
          old.player = null;
        }
        this.send(back.conn, { t: 'left', reason: 'replaced' });
        back.conn.close();
      }
      back.conn = s.conn;
      s.room = room;
      s.player = back;
      room.emptySince = null;
      const m = room.match;
      m.pending.push([back.team * TEAM_SIZE + back.slot, { t: 'rejoin' }]);
      this.broadcastRoom(room);
      this.send(s.conn, { t: 'start', match: this.matchStart(m) });
      this.log(`phòng ${room.code}: ${back.name} vào lại trận`);
      return;
    }

    const name = cleanName(rawName);
    if (!name) return this.err(s, 'Hãy nhập tên người chơi.');
    if (room.players.length >= TEAM_SIZE * 2) return this.err(s, 'Phòng đã đủ 10 người.');
    if (s.room && s.player) this.dropPlayer(s.room, s.player, true);
    const p = this.addPlayer(s, room, name);
    this.log(`phòng ${room.code}: ${p.name} vào phòng`);
    this.broadcastRoom(room);
  }

  private lobbyOf(s: Session): { room: Room; player: Player } | null {
    if (!s.room || !s.player || s.room.match) return null;
    return { room: s.room, player: s.player };
  }

  private onSlot(s: Session, team: unknown, slot: unknown) {
    const l = this.lobbyOf(s);
    if (!l) return;
    if ((team !== 0 && team !== 1) || typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot >= TEAM_SIZE) return;
    if (l.room.players.some((p) => p.team === team && p.slot === slot)) return;
    l.player.team = team;
    l.player.slot = slot;
    this.broadcastRoom(l.room);
  }

  private onChamp(s: Session, id: unknown) {
    const l = this.lobbyOf(s);
    if (!l) return;
    if (id === null) l.player.champ = null;
    else if (typeof id === 'string' && CHAMPION_IDS.includes(id)) {
      if (l.room.players.some((p) => p !== l.player && p.champ === id)) return this.err(s, 'Tướng này đã có người chọn.');
      l.player.champ = id;
    } else return;
    this.broadcastRoom(l.room);
  }

  private onKick(s: Session, id: unknown) {
    const l = this.lobbyOf(s);
    if (!l || l.room.hostId !== l.player.id) return;
    const target = l.room.players.find((p) => p.id === id);
    if (!target || target === l.player) return;
    this.send(target.conn, { t: 'left', reason: 'kicked' });
    this.dropPlayer(l.room, target, true);
  }

  private onLeave(s: Session) {
    if (!s.room || !s.player) return;
    this.send(s.conn, { t: 'left', reason: 'leave' });
    this.dropPlayer(s.room, s.player, true);
  }

  /**
   * Gỡ một người chơi khỏi phòng. `explicit` = chủ động rời (hoặc bị mời ra); ngược lại là rớt mạng,
   * khi đó nếu trận đang diễn ra thì giữ chỗ để người đó vào lại.
   */
  private dropPlayer(room: Room, p: Player, explicit: boolean) {
    const conn = p.conn;
    if (conn) {
      const s = this.sessions.get(conn);
      if (s && s.player === p) {
        s.room = null;
        s.player = null;
      }
    }
    p.conn = null;
    if (room.match) {
      if (explicit) p.gone = true;
      if (room.match.players.some((mp) => mp.id === p.id)) room.match.pending.push([p.team * TEAM_SIZE + p.slot, { t: 'leave' }]);
      this.log(`phòng ${room.code}: ${p.name} ${explicit ? 'rời trận' : 'mất kết nối'}`);
    } else {
      room.players = room.players.filter((x) => x !== p);
      this.log(`phòng ${room.code}: ${p.name} rời phòng`);
    }
    this.afterLeave(room);
  }

  private afterLeave(room: Room) {
    const online = room.players.filter((p) => p.conn && !p.gone);
    const canReturn = room.players.some((p) => !p.conn && !p.gone);
    if (online.length === 0 && !(room.match && canReturn)) {
      this.rooms.delete(room.code);
      this.log(`phòng ${room.code}: đóng`);
      return;
    }
    if (online.length === 0) {
      room.emptySince = this.now();
      return;
    }
    if (!online.some((p) => p.id === room.hostId)) room.hostId = online[0].id;
    this.broadcastRoom(room);
    if (room.match) this.checkOver(room);
  }

  // ------------------------------------------------------------------ trận đấu

  private onStart(s: Session) {
    const l = this.lobbyOf(s);
    if (!l) return;
    const room = l.room;
    if (room.hostId !== l.player.id) return this.err(s, 'Chỉ chủ phòng mới bắt đầu được trận.');
    const waiting = room.players.filter((p) => !p.champ);
    if (waiting.length > 0) return this.err(s, `Còn chờ ${waiting.map((p) => p.name).join(', ')} chọn tướng.`);

    // Các vị trí trống do máy điều khiển, lấy ngẫu nhiên từ những tướng chưa ai chọn
    const rest = CHAMPION_IDS.filter((id) => !room.players.some((p) => p.champ === id));
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    const picks: [string[], string[]] = [[], []];
    for (const team of [0, 1] as const) {
      for (let slot = 0; slot < TEAM_SIZE; slot++) {
        const p = room.players.find((x) => x.team === team && x.slot === slot);
        picks[team].push(p ? p.champ! : rest.pop()!);
      }
    }
    const now = this.now();
    const match: Match = {
      seed: (Math.floor(this.random() * 0xffffff) + 1) >>> 0,
      picks,
      players: room.players.map((p) => this.playerInfo(p)),
      startedAt: now,
      lastPump: now,
      tick: 0,
      pending: [],
      log: [],
      hashes: new Map(),
      desynced: false,
      overVotes: new Set(),
      overAt: null,
    };
    room.match = match;
    this.log(`phòng ${room.code}: bắt đầu trận với ${room.players.length} người chơi`);
    this.broadcastRoom(room);
    const start = this.matchStart(match);
    for (const p of room.players) this.send(p.conn, { t: 'start', match: start });
  }

  private matchStart(m: Match): MatchStart {
    return { seed: m.seed, picks: m.picks, players: m.players, n: m.tick, log: m.log };
  }

  private matchOf(s: Session): { room: Room; match: Match; player: Player } | null {
    if (!s.room || !s.player || !s.room.match) return null;
    if (!s.room.match.players.some((p) => p.id === s.player!.id)) return null;
    return { room: s.room, match: s.room.match, player: s.player };
  }

  private onCommand(s: Session, cmd: unknown) {
    const g = this.matchOf(s);
    if (!g || !cmd || typeof cmd !== 'object') return;
    if (!PLAYER_COMMANDS.has((cmd as { t?: unknown }).t as string)) return;
    const now = this.now();
    if (now - s.rateStart >= 1000) {
      s.rateStart = now;
      s.rateCount = 0;
    }
    if (++s.rateCount > MAX_COMMANDS_PER_SECOND) return;
    g.match.pending.push([g.player.team * TEAM_SIZE + g.player.slot, cmd]);
  }

  private onHash(s: Session, n: unknown, h: unknown) {
    const g = this.matchOf(s);
    if (!g || typeof n !== 'number' || typeof h !== 'number' || g.match.desynced) return;
    const m = g.match;
    if (n > m.tick || n < m.tick - 3000) return;
    const seen = m.hashes.get(n);
    if (seen === undefined) {
      m.hashes.set(n, h);
      if (m.hashes.size > 64) m.hashes.delete(m.hashes.keys().next().value!);
    } else if (seen !== h) {
      m.desynced = true;
      this.log(`phòng ${g.room.code}: LỆCH TRẬN ở bước ${n} (${seen} ≠ ${h}, báo bởi ${g.player.name})`);
      for (const p of g.room.players) this.send(p.conn, { t: 'desync', n });
    }
  }

  private onOver(s: Session, w: unknown) {
    const g = this.matchOf(s);
    if (!g || (w !== 0 && w !== 1)) return;
    g.match.overVotes.add(g.player.id);
    if (g.match.overAt === null) g.match.overAt = this.now();
    this.checkOver(g.room);
  }

  /** Trận kết thúc khi mọi người đang kết nối đều báo đã thấy kết quả (hoặc quá hạn chờ). */
  private checkOver(room: Room) {
    const m = room.match;
    if (!m || m.overAt === null) return;
    const online = room.players.filter((p) => p.conn && !p.gone);
    if (online.every((p) => m.overVotes.has(p.id))) this.finishMatch(room);
  }

  private finishMatch(room: Room) {
    if (!room.match) return;
    this.log(`phòng ${room.code}: trận kết thúc sau ${Math.round((room.match.tick * TICK_MS) / 1000)} giây`);
    room.match = null;
    room.players = room.players.filter((p) => p.conn && !p.gone);
    if (room.players.length === 0) {
      this.rooms.delete(room.code);
      return;
    }
    if (!room.players.some((p) => p.id === room.hostId)) room.hostId = room.players[0].id;
    this.broadcastRoom(room);
  }

  /** Gọi đều đặn (khoảng 60 lần/giây): phát nhịp cho các trận đang diễn ra và dọn phòng bỏ hoang. */
  pump() {
    const now = this.now();
    for (const room of [...this.rooms.values()]) {
      const m = room.match;
      if (!m) continue;
      const anyone = room.players.some((p) => p.conn);
      if (!anyone) {
        // Không còn ai kết nối: đứng đồng hồ, chờ người vào lại
        m.startedAt += now - m.lastPump;
        m.lastPump = now;
        if (room.emptySince !== null && now - room.emptySince > EMPTY_ROOM_GRACE_MS) {
          this.rooms.delete(room.code);
          this.log(`phòng ${room.code}: đóng vì bỏ hoang`);
        }
        continue;
      }
      m.lastPump = now;
      const target = Math.floor((now - m.startedAt) / TICK_MS);
      if (target > m.tick) {
        const cmds = m.pending;
        m.pending = [];
        for (const [unit, cmd] of cmds) m.log.push([m.tick, unit, cmd]);
        const msg = JSON.stringify(cmds.length ? { t: 'T', n: target, at: m.tick, c: cmds } : { t: 'T', n: target, at: m.tick });
        for (const p of room.players) {
          if (!p.conn) continue;
          try {
            p.conn.send(msg);
          } catch {
            // bỏ qua, disconnect sẽ dọn
          }
        }
        m.tick = target;
      }
      if ((m.overAt !== null && now - m.overAt > OVER_TIMEOUT_MS) || m.tick > MAX_MATCH_TICKS || m.log.length > MAX_LOG_ENTRIES) this.finishMatch(room);
    }
  }
}
