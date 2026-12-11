// In thông tin kỹ thuật của các file .glb: số tam giác, xương, hoạt ảnh, texture, kích thước.
// Dùng: node tools/inspect-glb.mjs <thư mục hoặc file .glb>...
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function readGlb(path) {
  const buf = readFileSync(path);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('không phải GLB');
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binStart = 20 + jsonLen + 8;
  return { json, bin: buf.subarray(binStart), size: buf.length };
}

function imageSize(bytes) {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return [bytes.readUInt32BE(16), bytes.readUInt32BE(20), 'png'];
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i < bytes.length - 9) {
      if (bytes[i] !== 0xff) { i++; continue; }
      const m = bytes[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [bytes.readUInt16BE(i + 7), bytes.readUInt16BE(i + 5), 'jpg'];
      i += 2 + bytes.readUInt16BE(i + 2);
    }
  }
  if (bytes.subarray(0, 4).toString() === 'RIFF') return [0, 0, 'webp'];
  return [0, 0, '?'];
}

function inspect(path) {
  const { json: g, bin, size } = readGlb(path);
  let tris = 0, verts = 0, prims = 0;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const m of g.meshes ?? []) for (const p of m.primitives) {
    prims++;
    const pos = g.accessors[p.attributes.POSITION];
    verts += pos.count;
    tris += (p.indices !== undefined ? g.accessors[p.indices].count : pos.count) / 3;
    if (pos.min) for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], pos.min[i]); max[i] = Math.max(max[i], pos.max[i]); }
  }
  const images = (g.images ?? []).map((im) => {
    if (im.bufferView === undefined) return im.uri ? 'ngoài' : '?';
    const bv = g.bufferViews[im.bufferView];
    const bytes = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
    const [w, h, t] = imageSize(bytes);
    return `${w}x${h} ${t} ${(bv.byteLength / 1048576).toFixed(1)}MB`;
  });
  const anims = (g.animations ?? []).map((a) => {
    let dur = 0;
    for (const s of a.samplers) dur = Math.max(dur, g.accessors[s.input].max?.[0] ?? 0);
    return `${a.name ?? '(không tên)'} ${dur.toFixed(2)}s`;
  });
  return {
    size: (size / 1048576).toFixed(1) + 'MB',
    generator: g.asset?.generator,
    tris: Math.round(tris), verts, prims, meshes: (g.meshes ?? []).length, nodes: (g.nodes ?? []).length,
    materials: (g.materials ?? []).map((m) => `${m.name ?? ''}${m.alphaMode && m.alphaMode !== 'OPAQUE' ? '[' + m.alphaMode + ']' : ''}${m.doubleSided ? '[2s]' : ''}`),
    images,
    skins: (g.skins ?? []).map((s) => s.joints.length + ' xương'),
    anims,
    ext: g.extensionsUsed ?? [],
    extRequired: g.extensionsRequired ?? [],
    bboxMeshSpace: { min: min.map((v) => +v.toFixed(2)), max: max.map((v) => +v.toFixed(2)) },
  };
}

const files = [];
for (const arg of process.argv.slice(2)) {
  if (statSync(arg).isDirectory()) for (const f of readdirSync(arg).sort()) { if (f.toLowerCase().endsWith('.glb')) files.push(join(arg, f)); }
  else files.push(arg);
}
for (const f of files) {
  try {
    console.log('\n== ' + f.split('/').pop());
    console.log(JSON.stringify(inspect(f), null, 1).replace(/\n\s+/g, ' '));
  } catch (e) {
    console.log('LỖI:', e.message);
  }
}
