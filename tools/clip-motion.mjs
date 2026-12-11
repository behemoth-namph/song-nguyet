// In hồ sơ chuyển động của các clip trong animations/<id>/: thời lượng và tốc độ quay trung bình của tay theo thời gian,
// để chọn đoạn [from, to] cho bảng PICKS (đoạn có đỉnh tốc độ là lúc ra đòn).
// Chạy: node tools/clip-motion.mjs xich_vu [clip…]
import { NodeIO } from '@gltf-transform/core';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const [id, ...only] = process.argv.slice(2);
const dir = join(ROOT, 'animations', id);
const io = new NodeIO();
for (const f of readdirSync(dir).filter((x) => x.endsWith('.glb')).sort()) {
  const name = f.replace('.glb', '');
  if (only.length && !only.includes(name)) continue;
  const anim = (await io.read(join(dir, f))).getRoot().listAnimations()[0];
  const ch = anim.listChannels().filter((c) => c.getTargetPath() === 'rotation' && /(Arm|ForeArm|Spine2|UpLeg)$/.test(c.getTargetNode().getName()));
  const t = ch[0].getSampler().getInput().getArray();
  const step = 0.25;
  const bins = new Array(Math.ceil(t.at(-1) / step) + 1).fill(0);
  for (const c of ch) {
    const v = c.getSampler().getOutput().getArray();
    for (let i = 1; i < t.length; i++) {
      let d = 0;
      for (let e = 0; e < 4; e++) d += v[i * 4 + e] * v[(i - 1) * 4 + e];
      bins[Math.floor(t[i] / step)] += 2 * Math.acos(Math.min(1, Math.abs(d)));
    }
  }
  const max = Math.max(...bins);
  const root = anim.listChannels().find((c) => c.getTargetPath() === 'translation');
  const rv = root.getSampler().getOutput().getArray();
  const n = rv.length / 3;
  console.log(`${name.padEnd(16)} ${t.at(-1).toFixed(2)}s  hông: Δx ${(rv[(n - 1) * 3] - rv[0]).toFixed(2)} Δz ${(rv[(n - 1) * 3 + 2] - rv[2]).toFixed(2)}  y ${Math.min(...Array.from({ length: n }, (_, i) => rv[i * 3 + 1])).toFixed(2)}..${Math.max(...Array.from({ length: n }, (_, i) => rv[i * 3 + 1])).toFixed(2)}`);
  console.log('   ' + bins.map((b, i) => (i % 4 === 0 ? `|${i * step}s ` : '') + '▁▂▃▄▅▆▇█'[Math.min(7, Math.floor((b / max) * 8))]).join(''));
}
