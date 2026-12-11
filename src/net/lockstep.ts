// Chạy một trận chơi mạng ở phía người chơi: dựng World từ thông tin trận, nhận nhịp + lệnh từ máy chủ
// và chỉ mô phỏng tới bước máy chủ đã cho phép. Không đụng tới DOM nên chạy thử được trong Node.

import { World, TICK } from '../sim/world';
import { attachBots } from '../sim/ai';
import { applyCommand, sanitizeCommand } from '../sim/commands';
import { MatchStart, HASH_EVERY, TEAM_SIZE, TICK_MS } from './protocol';

/** Chậm hơn mức đệm quá chừng này bước thì tua nhanh (bỏ hiển thị) cho tới khi bắt kịp. */
const FAST_FORWARD_AT = 20;
const FAST_FORWARD_BUDGET_MS = 12;
/** Số nhịp gần nhất dùng để đo độ chập chờn của mạng (khoảng 4 giây). */
const JITTER_WINDOW = 120;
const MAX_BUFFER_TICKS = 9;

export class Lockstep {
  readonly world: World;
  readonly seed: number;
  /** Số bước máy chủ đã cho phép mô phỏng. */
  confirmed = 0;
  /** Đang tua nhanh để bắt kịp trận (vừa vào lại, hoặc tab bị ẩn một lúc). */
  catchingUp = false;
  /** Lệnh của chính người chơi này bị từ chối (ví dụ không đủ vàng). */
  onReject: (msg: string) => void = () => {};
  onHash: (n: number, h: number) => void = () => {};
  /** Đồng hồ (ms). Thay được khi chạy thử. */
  clock: () => number = () => performance.now();
  /**
   * Số bước cố ý đi sau máy chủ. Mạng thật không đều: các nhịp tới lúc sớm lúc muộn, nếu chạy sát nút thì
   * mỗi lần nhịp tới muộn là hình bị khựng. Đi sau một khoảng bằng đúng độ chập chờn đo được thì hình mượt,
   * đổi lại lệnh trễ thêm chừng đó. Mạng càng đều thì khoảng này càng nhỏ (tối thiểu nửa bước, ~17 ms).
   */
  buffer = 0.5;

  private cmds = new Map<number, [number, unknown][]>();
  private acc = 0;
  private replayFrom = 0;
  private offsets: number[] = [];
  private offsetAt = 0;

  constructor(match: MatchStart, you: number | null) {
    this.seed = match.seed;
    const me = match.players.find((p) => p.id === you);
    this.world = new World({
      seed: match.seed,
      picks: match.picks,
      humans: match.players.map((p) => ({ team: p.team, slot: p.slot, name: p.name })),
      local: me ? [me.team, me.slot] : null,
    });
    attachBots(this.world);
    this.resync(match);
  }

  /** Nạp lại toàn bộ lệnh từ máy chủ (lúc mới vào trận và sau mỗi lần kết nối lại). */
  resync(match: MatchStart) {
    this.cmds.clear();
    for (const [at, unit, cmd] of match.log) if (at >= this.world.tickNo) this.push(at, unit, cmd);
    this.confirmed = Math.max(this.confirmed, match.n);
    this.replayFrom = this.world.tickNo;
    this.offsets.length = 0;
    this.offsetAt = 0;
  }

  private push(at: number, unit: number, cmd: unknown) {
    const list = this.cmds.get(at);
    if (list) list.push([unit, cmd]);
    else this.cmds.set(at, [[unit, cmd]]);
  }

  /** Nhận một nhịp từ máy chủ. */
  receive(n: number, at: number, cmds?: [number, unknown][]) {
    if (cmds && at >= this.world.tickNo) for (const [unit, cmd] of cmds) this.push(at, unit, cmd);
    if (n > this.confirmed) this.confirmed = n;
    this.measureJitter(n);
  }

  /**
   * Mỗi nhịp `n` lẽ ra tới đúng lúc n × TICK_MS (cộng một độ trễ cố định). Độ lệch khỏi mốc đó dao động bao nhiêu
   * trong vài giây gần đây thì cần đệm bấy nhiêu. Lấy mức 95% để một lần giật đơn lẻ không kéo độ trễ lên.
   */
  private measureJitter(n: number) {
    const o = this.offsets;
    const off = this.clock() - n * TICK_MS;
    if (o.length < JITTER_WINDOW) o.push(off);
    else {
      o[this.offsetAt] = off;
      this.offsetAt = (this.offsetAt + 1) % JITTER_WINDOW;
    }
    if (o.length < 10) return;
    const sorted = o.slice().sort((a, b) => a - b);
    const jitter = sorted[Math.floor((sorted.length - 1) * 0.95)] - sorted[0];
    const want = Math.min(MAX_BUFFER_TICKS, 0.5 + jitter / TICK_MS);
    // Tăng đệm ngay khi mạng xấu đi, giảm từ từ khi mạng ổn lại
    this.buffer = want > this.buffer ? want : this.buffer + (want - this.buffer) * 0.02;
  }

  /** Số bước còn chậm so với máy chủ. */
  get behind(): number {
    return this.world.winner !== null ? 0 : this.confirmed - this.world.tickNo;
  }

  /** Tiến độ tua nhanh, 0..1. */
  get progress(): number {
    const total = this.confirmed - this.replayFrom;
    return total <= 0 ? 1 : Math.min(1, (this.world.tickNo - this.replayFrom) / total);
  }

  /** Mô phỏng một bước nếu máy chủ đã cho phép. */
  step(): boolean {
    const w = this.world;
    if (w.winner !== null || w.tickNo >= this.confirmed) return false;
    const list = this.cmds.get(w.tickNo);
    if (list) {
      this.cmds.delete(w.tickNo);
      for (const [unit, raw] of list) {
        const u = Number.isInteger(unit) && unit >= 0 && unit < TEAM_SIZE * 2 ? w.champions[unit] : undefined;
        const cmd = sanitizeCommand(raw);
        if (!u || !cmd) continue;
        const err = applyCommand(w, u, cmd);
        if (err && u === w.human && !this.catchingUp) this.onReject(err);
      }
    }
    w.tick(TICK);
    if (w.tickNo % HASH_EVERY === 0) this.onHash(w.tickNo, w.hash());
    return true;
  }

  /**
   * Gọi mỗi khung hình với thời gian thực đã trôi qua. Trả về hệ số nội suy (0..1) cho phần hiển thị.
   */
  advance(dt: number): number {
    const w = this.world;
    if (this.behind > FAST_FORWARD_AT + this.buffer || (this.catchingUp && this.behind > 2 + this.buffer)) {
      if (!this.catchingUp) {
        this.catchingUp = true;
        this.replayFrom = w.tickNo;
      }
      const end = performance.now() + FAST_FORWARD_BUDGET_MS;
      this.offsets.length = 0;
      this.offsetAt = 0;
      do {
        for (let i = 0; i < 8 && this.step(); i++) w.fx.length = 0;
      } while (this.behind > 1 + this.buffer && performance.now() < end);
      this.acc = 0;
      return 1;
    }
    this.catchingUp = false;
    // Giữ khoảng cách tới máy chủ quanh mức đệm: xa quá thì chạy nhanh hơn một chút, sát quá thì chậm lại một chút
    const lead = this.behind - this.acc / TICK - this.buffer;
    this.acc += dt * (lead > 3 ? 1.5 : lead > 0.5 ? 1.08 : lead < -0.5 ? 0.94 : 1);
    let steps = 0;
    while (this.acc >= TICK && steps < 6 && this.step()) {
      this.acc -= TICK;
      steps++;
    }
    // Đã chạm bước máy chủ cho phép: đứng chờ nhịp kế tiếp
    if (this.acc > TICK) this.acc = TICK;
    return this.acc / TICK;
  }
}
