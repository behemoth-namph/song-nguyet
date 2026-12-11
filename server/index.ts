// Máy chủ độc lập cho môi trường thật: phục vụ bản build trong dist/ và máy chủ phòng chơi trên cùng một cổng.
// Dùng: npm run build && npm start
//
// Biến môi trường:
//   PORT              cổng lắng nghe (mặc định 5183)
//   HOST              địa chỉ lắng nghe (mặc định 0.0.0.0)
//   ALLOWED_ORIGINS   danh sách Origin được phép mở WebSocket, cách nhau bằng dấu phẩy (mặc định: mọi nơi).
//                     Chỉ cần khi trang web nằm ở tên miền khác với máy chủ này.
//   EXTERNAL_WEB      đặt 1 khi trang web được build và phục vụ ở nơi khác (ví dụ web trên Vercel, máy chủ này trên
//                     Fly.io). Hai nơi build riêng nên mã bản build khác nhau: máy chủ thôi đòi trình duyệt phải cùng
//                     bản với dist/ của mình. Người trong cùng một phòng vẫn bắt buộc cùng bản build với nhau.

import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { createReadStream, readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { networkInterfaces } from 'node:os';
import { gzipSync } from 'node:zlib';
import { attachGameServer } from './attach';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', 'dist');
const port = Number(process.env.PORT ?? 5183);
const host = process.env.HOST ?? '0.0.0.0';
const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const externalWeb = /^(1|true|yes|on)$/i.test((process.env.EXTERNAL_WEB ?? '').trim());
const log = (m: string) => console.log(`${new Date().toISOString()} ${m}`);

let version: string | null = null;
try {
  version = JSON.parse(readFileSync(join(root, 'version.json'), 'utf8')).build ?? null;
} catch {
  log('Không đọc được dist/version.json: hãy chạy `npm run build` trước. Bỏ qua việc kiểm tra bản build.');
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.ico': 'image/x-icon',
  '.ktx2': 'image/ktx2', '.md': 'text/plain; charset=utf-8',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.svg', '.md']);
const GZIP_MAX_BYTES = 8 * 1024 * 1024;

/** Bản nén sẵn của các file văn bản, khoá theo đường dẫn + thời điểm sửa. */
const gzipCache = new Map<string, { tag: string; body: Buffer }>();

async function serveStatic(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' }).end();
    return;
  }
  let url: string;
  try {
    url = decodeURIComponent((req.url ?? '/').split('?')[0]);
  } catch {
    res.writeHead(400).end();
    return;
  }
  let file = normalize(join(root, url));
  if (file !== root && !file.startsWith(root + sep)) {
    res.writeHead(403).end();
    return;
  }
  let info = await stat(file).catch(() => null);
  if (info?.isDirectory()) {
    file = join(file, 'index.html');
    info = await stat(file).catch(() => null);
  }
  if (!info?.isFile()) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Không tìm thấy');
    return;
  }

  const ext = extname(file).toLowerCase();
  const tag = `"${info.size.toString(36)}-${Math.round(info.mtimeMs).toString(36)}"`;
  const headers: Record<string, string | number> = {
    'content-type': TYPES[ext] ?? 'application/octet-stream',
    // File trong /assets có mã băm trong tên nên giữ mãi được; còn lại (index.html, model) phải hỏi lại máy chủ
    'cache-control': url.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    etag: tag,
    'x-content-type-options': 'nosniff',
  };
  if (req.headers['if-none-match'] === tag) {
    res.writeHead(304, headers).end();
    return;
  }
  const head = req.method === 'HEAD';

  if (COMPRESSIBLE.has(ext) && info.size <= GZIP_MAX_BYTES && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) {
    let hit = gzipCache.get(file);
    if (!hit || hit.tag !== tag) {
      hit = { tag, body: gzipSync(await readFile(file)) };
      gzipCache.set(file, hit);
    }
    res.writeHead(200, { ...headers, 'content-encoding': 'gzip', vary: 'Accept-Encoding', 'content-length': hit.body.length });
    res.end(head ? undefined : hit.body);
    return;
  }
  res.writeHead(200, { ...headers, 'content-length': info.size });
  if (head) {
    res.end();
    return;
  }
  // Model nặng vài MB: truyền theo dòng thay vì nạp cả file vào bộ nhớ
  const stream = createReadStream(file);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

const startedAt = Date.now();
const http = createServer((req, res) => {
  if (req.url === '/healthz') {
    // Cho dịch vụ triển khai kiểm tra máy chủ còn sống
    const body = JSON.stringify({ ok: true, version, uptime: Math.round((Date.now() - startedAt) / 1000), ...game.rooms.stats });
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(body);
    return;
  }
  serveStatic(req, res).catch((e) => {
    log(`lỗi khi phục vụ ${req.url}: ${e instanceof Error ? e.message : String(e)}`);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
});

const game = attachGameServer(http, { log: (m) => log(`[phòng chơi] ${m}`), version: externalWeb ? null : version, allowedOrigins, exclusive: true });

// Lỗi bất ngờ ở một yêu cầu không được làm mất mọi trận đang chơi
process.on('uncaughtException', (e) => log(`lỗi chưa bắt: ${e.stack ?? e.message}`));
process.on('unhandledRejection', (e) => log(`lời hứa bị từ chối chưa bắt: ${e instanceof Error ? e.stack ?? e.message : String(e)}`));

let stopping = false;
function stop(signal: string) {
  if (stopping) return;
  stopping = true;
  log(`Nhận ${signal}: đang tắt máy chủ…`);
  game.close();
  http.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));

http.listen(port, host, () => {
  log(`Song Nguyệt đang chạy (bản build ${version ?? 'không rõ'}):`);
  if (externalWeb) log('  Trang web được phục vụ ở nơi khác (EXTERNAL_WEB): không so bản build của trình duyệt với máy chủ.');
  if (allowedOrigins.length) log(`  Chỉ nhận kết nối trận đấu từ: ${allowedOrigins.join(', ')}`);
  log(`  http://localhost:${port}`);
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) log(`  http://${a.address}:${port}   (máy khác trong cùng mạng)`);
  }
});
