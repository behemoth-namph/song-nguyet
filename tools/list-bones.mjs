import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
for (const f of process.argv.slice(2)) {
  const doc = await io.read(f);
  const root = doc.getRoot();
  const skins = root.listSkins();
  const joints = new Set(skins.flatMap((s) => s.listJoints()));
  const names = [...joints].map((j) => j.getName());
  console.log(`\n== ${f}\n skins ${skins.length} joints ${names.length} anims ${root.listAnimations().map(a=>a.getName()+':'+a.listChannels().length).join(',')}`);
  console.log(' ' + names.join(' '));
}
