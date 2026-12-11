// So kết quả mô phỏng giữa các bộ máy JavaScript: Node (V8, như Chrome / Edge) và jsc (JavaScriptCore, như Safari).
// Dùng: npm run test:engines
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'song-nguyet-engines-'));
const file = join(dir, 'determinism.js');
await build({ entryPoints: ['tools/determinism.ts'], bundle: true, format: 'iife', target: 'es2022', outfile: file, logLevel: 'error' });

const engines = [['node (V8)', process.execPath, [file]]];
const jsc = ['/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc', '/usr/bin/jsc'].find(existsSync);
if (jsc) engines.push(['jsc (JavaScriptCore)', jsc, [file]]);
else console.log('Không tìm thấy jsc (chỉ có sẵn trên macOS) nên chỉ chạy được trên V8.');

const results = [];
for (const [name, bin, args] of engines) {
  const t0 = Date.now();
  const text = execFileSync(bin, args, { encoding: 'utf8', maxBuffer: 1 << 24 }).trim();
  results.push([name, text]);
  console.log(`\n== ${name} (${((Date.now() - t0) / 1000).toFixed(1)} giây)\n${text}`);
}
rmSync(dir, { recursive: true, force: true });

const same = results.every(([, t]) => t === results[0][1]);
console.log(results.length < 2 ? '\nChỉ có một bộ máy nên chưa so được.' : same ? '\nCác bộ máy cho kết quả GIỐNG HỆT nhau.' : '\nKẾT QUẢ KHÁC NHAU giữa các bộ máy!');
process.exit(same ? 0 : 1);
