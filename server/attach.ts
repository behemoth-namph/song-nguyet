// Gắn máy chủ phòng chơi (WebSocket tại /ws) vào một máy chủ HTTP có sẵn:
// máy chủ dev của Vite (xem vite-plugin.ts) hoặc máy chủ độc lập (index.ts).

import type { Server as HttpServer, IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { networkInterfaces } from 'node:os';
import { WebSocketServer, WebSocket } from 'ws';
import { RoomServer, Conn } from './rooms';
import { WS_PATH } from '../src/net/protocol';

export interface GameServerOptions {
  log?: (msg: string) => void;
  /** Bản build đang phục vụ; trình duyệt dùng bản khác sẽ được nhắc tải lại. */
  version?: string | null;
  /** Nếu đặt, chỉ nhận kết nối từ các trang có Origin nằm trong danh sách này. */
  allowedOrigins?: string[];
  maxConnections?: number;
  maxConnectionsPerIp?: number;
  /**
   * Máy chủ này chỉ phục vụ game: từ chối luôn mọi yêu cầu WebSocket tới đường dẫn khác.
   * Để tắt khi gắn vào máy chủ dev của Vite (Vite có WebSocket riêng cho HMR).
   */
  exclusive?: boolean;
}

export interface GameServer {
  rooms: RoomServer;
  connections(): number;
  /** Đóng mọi kết nối (khi tắt máy chủ). */
  close(): void;
}

/** Bộ đệm gửi vượt mức này nghĩa là máy khách nhận quá chậm: cắt kết nối để nó vào lại và tua nhanh. */
const MAX_BUFFERED_BYTES = 16 * 1024 * 1024;

function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  return out;
}

const isLoopbackAddress = (a: string) => a === '::1' || a === '127.0.0.1' || a === '::ffff:127.0.0.1';

/** Địa chỉ của người chơi. Sau một proxy (Render, Fly, nginx…) thì địa chỉ thật nằm trong X-Forwarded-For. */
function clientIp(req: IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0]?.trim();
  return first || req.socket.remoteAddress || '';
}

function refuse(socket: Duplex, status: string) {
  socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

export function attachGameServer(http: HttpServer, opts: GameServerOptions = {}): GameServer {
  const log = opts.log ?? (() => {});
  const maxConnections = opts.maxConnections ?? 3000;
  const maxPerIp = opts.maxConnectionsPerIp ?? 40;
  const rooms = new RoomServer({ lanAddresses: lanAddresses(), log, version: opts.version ?? null });
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 8 * 1024,
    // Chỉ nén các tin lớn (nhật ký lệnh khi vào lại trận); tin nhịp trận rất nhỏ nên để nguyên
    perMessageDeflate: { threshold: 2048 },
  });
  const perIp = new Map<string, number>();

  http.on('upgrade', (req, socket, head) => {
    // Chỉ nhận đúng đường dẫn của game; các kết nối khác (ví dụ HMR của Vite) để nguyên cho bên kia xử lý
    const path = (req.url ?? '').split('?')[0];
    if (path !== WS_PATH) {
      if (opts.exclusive) refuse(socket, '404 Not Found');
      return;
    }
    const origin = req.headers.origin;
    if (opts.allowedOrigins?.length && (!origin || !opts.allowedOrigins.includes(origin))) return refuse(socket, '403 Forbidden');
    const ip = clientIp(req);
    if (wss.clients.size >= maxConnections || (perIp.get(ip) ?? 0) >= maxPerIp) return refuse(socket, '503 Service Unavailable');
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    const ip = clientIp(req);
    perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
    const conn: Conn = {
      send: (data) => {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (ws.bufferedAmount > MAX_BUFFERED_BYTES) return ws.terminate();
        ws.send(data);
      },
      close: () => ws.close(),
    };
    // Phát hiện kết nối chết (rút mạng, máy ngủ) để máy kịp điều khiển thay
    let alive = true;
    ws.on('pong', () => (alive = true));
    const beat = setInterval(() => {
      if (!alive) return ws.terminate();
      alive = false;
      ws.ping();
    }, 10_000);
    ws.on('message', (data, isBinary) => {
      alive = true;
      if (!isBinary) rooms.message(conn, data.toString());
    });
    ws.on('close', () => {
      clearInterval(beat);
      const n = (perIp.get(ip) ?? 1) - 1;
      if (n <= 0) perIp.delete(ip);
      else perIp.set(ip, n);
      rooms.disconnect(conn);
    });
    ws.on('error', () => ws.terminate());
    // Chỉ người mở game ngay trên máy chủ (không qua proxy) mới được biết địa chỉ mạng nội bộ của máy chủ
    const local = isLoopbackAddress(req.socket.remoteAddress ?? '') && !req.headers['x-forwarded-for'];
    rooms.connect(conn, local);
  });

  const timer = setInterval(() => {
    try {
      rooms.pump();
    } catch (e) {
      log(`lỗi khi phát nhịp: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
    }
  }, 1000 / 60);
  const close = () => {
    clearInterval(timer);
    rooms.shutdown();
    for (const ws of wss.clients) ws.close(1012, 'restart');
    wss.close();
  };
  http.on('close', close);
  return { rooms, connections: () => wss.clients.size, close };
}
