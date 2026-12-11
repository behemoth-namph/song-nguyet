// Tạo một model .glb đơn giản có hoạt ảnh (Idle / Run / Attack / Death) để kiểm tra đường nạp model.
// Dùng: npx tsx tools/make-test-model.ts public/models/_test.glb
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { writeFileSync } from 'node:fs';

class NodeFileReader {
  result: unknown = null;
  onloadend: (() => void) | null = null;
  readAsArrayBuffer(blob: Blob) {
    void blob.arrayBuffer().then((b) => {
      this.result = b;
      this.onloadend?.();
    });
  }
  readAsDataURL(blob: Blob) {
    void blob.arrayBuffer().then((b) => {
      this.result = `data:${blob.type};base64,${Buffer.from(b).toString('base64')}`;
      this.onloadend?.();
    });
  }
}
(globalThis as unknown as { FileReader: unknown }).FileReader = NodeFileReader;

const out = process.argv[2] ?? 'public/models/_test.glb';
const scene = new THREE.Scene();
const rig = new THREE.Group();
rig.name = 'Rig';
// Cố ý đặt lệch tâm và cao 9 đơn vị để kiểm tra bước chuẩn hoá kích thước
rig.position.set(4, 2, -3);
scene.add(rig);
const mat = (c: number) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7 });
const body = new THREE.Mesh(new THREE.BoxGeometry(3, 4.5, 2), mat(0xd9483b));
body.name = 'Body';
body.position.y = 4.5;
const head = new THREE.Mesh(new THREE.SphereGeometry(1.2, 12, 8), mat(0xf0c9a0));
head.name = 'Head';
head.position.y = 3.4;
const nose = new THREE.Mesh(new THREE.ConeGeometry(0.3, 1.2, 6).rotateX(Math.PI / 2), mat(0xffe066));
nose.position.set(0, 0, 1.4);
head.add(nose);
const arm = new THREE.Mesh(new THREE.BoxGeometry(0.7, 3.4, 0.7).translate(0, -1.5, 0), mat(0x2f6fd6));
arm.name = 'Arm';
arm.position.set(2, 1.8, 0);
const legL = new THREE.Mesh(new THREE.BoxGeometry(1, 2.4, 1).translate(0, -1.2, 0), mat(0x333a4d));
legL.name = 'LegL';
legL.position.set(-0.8, -2.2, 0);
const legR = legL.clone();
legR.name = 'LegR';
legR.position.x = 0.8;
body.add(head, arm, legL, legR);
rig.add(body);

const q = (x: number) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, 0, 0)).toArray();
const rot = (name: string, times: number[], angles: number[]) =>
  new THREE.QuaternionKeyframeTrack(`${name}.quaternion`, times, angles.flatMap(q));
const clips = [
  new THREE.AnimationClip('Idle', 2, [new THREE.VectorKeyframeTrack('Body.position', [0, 1, 2], [0, 4.5, 0, 0, 4.7, 0, 0, 4.5, 0])]),
  new THREE.AnimationClip('Run', 0.6, [
    rot('LegL', [0, 0.15, 0.45, 0.6], [0, 0.9, -0.9, 0]),
    rot('LegR', [0, 0.15, 0.45, 0.6], [0, -0.9, 0.9, 0]),
    rot('Arm', [0, 0.15, 0.45, 0.6], [0, -0.7, 0.7, 0]),
  ]),
  new THREE.AnimationClip('Attack', 0.5, [rot('Arm', [0, 0.2, 0.5], [0, -2.6, 0])]),
  new THREE.AnimationClip('Death', 0.8, [
    rot('Body', [0, 0.8], [0, -1.5]),
    new THREE.VectorKeyframeTrack('Body.position', [0, 0.8], [0, 4.5, 0, 0, 1.2, -2]),
  ]),
];

new GLTFExporter().parse(
  scene,
  (res) => {
    writeFileSync(out, Buffer.from(res as ArrayBuffer));
    console.log(`Đã ghi ${out} (${(res as ArrayBuffer).byteLength} byte), ${clips.length} clip hoạt ảnh`);
  },
  (err) => {
    console.error(err);
    process.exit(1);
  },
  { binary: true, animations: clips },
);
