// Sân khấu 3D nhỏ để trưng một tướng ở màn hình chính và màn chọn tướng: model đứng thở trên bệ trăng,
// tự xoay chậm, kéo chuột để xoay. Chỉ đọc model từ ModelLibrary, không dính tới trận đấu.

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ModelLibrary, AnimName, buildChampion } from '../render/models';
import type { ChampionDef } from '../sim/champions';

const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export class ChampionShowcase {
  readonly canvas: HTMLCanvasElement;
  private gl: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(26, 1, 0.1, 100);
  private pivot = new THREE.Group();
  private accent: THREE.PointLight;
  private ring: THREE.Mesh;
  private mixer: THREE.AnimationMixer | null = null;
  private actions: Partial<Record<AnimName, THREE.AnimationAction>> = {};
  private current: ChampionDef | null = null;
  private height = 3;
  private top = 3;
  private radius = 1.2;
  private raf = 0;
  private last = 0;
  private spin = 0.35;
  private dragging = false;
  private idleFor = 99;
  private grow = 1;
  private observer: ResizeObserver;
  private abort = new AbortController();

  constructor(private host: HTMLElement, private lib: ModelLibrary) {
    this.gl = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.gl.setClearColor(0x000000, 0);
    this.canvas = this.gl.domElement;
    this.canvas.className = 'showcase';
    host.appendChild(this.canvas);

    // Ánh trăng: nền dịu, đèn chính ấm từ phía trước, viền sáng lạnh từ sau lưng
    this.scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x2a2440, 1.15));
    const key = new THREE.DirectionalLight(0xfff0d0, 2.4);
    key.position.set(-3, 5, 6);
    const rim = new THREE.DirectionalLight(0x9fd0ff, 2.6);
    rim.position.set(4, 4, -6);
    this.accent = new THREE.PointLight(0xffffff, 14, 12, 1.6);
    this.accent.position.set(2.2, 0.6, 2.4);
    this.scene.add(key, rim, this.accent);
    const pmrem = new THREE.PMREMGenerator(this.gl);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.5;
    pmrem.dispose();

    // Bệ đứng: đĩa tối với vành sáng theo màu của tướng
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(1.3, 64).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x0b0d1c, transparent: true, opacity: 0.72, depthWrite: false }),
    );
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(1.26, 1.3, 96).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xf0c869, transparent: true, opacity: 0.9, depthWrite: false }),
    );
    this.ring.position.y = 0.005;
    const inner = new THREE.Mesh(
      new THREE.RingGeometry(1.02, 1.035, 96).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.16, depthWrite: false }),
    );
    inner.position.y = 0.004;
    this.scene.add(disc, this.ring, inner, this.pivot);

    const sig = { signal: this.abort.signal };
    let lastX = 0;
    this.canvas.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      lastX = e.clientX;
      this.canvas.setPointerCapture(e.pointerId);
    }, sig);
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      this.pivot.rotation.y += (e.clientX - lastX) * 0.012;
      lastX = e.clientX;
      this.idleFor = 0;
    }, sig);
    const up = () => (this.dragging = false);
    this.canvas.addEventListener('pointerup', up, sig);
    this.canvas.addEventListener('pointercancel', up, sig);

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.resize();
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  /** Đổi tướng đang trưng. Gọi lại với cùng một tướng thì không làm gì. */
  show(def: ChampionDef) {
    if (this.current === def) return;
    this.current = def;
    this.clear();
    const loaded = this.lib.instantiate(def.id);
    let model: THREE.Object3D;
    if (loaded) {
      model = loaded.object;
      this.height = loaded.height;
      this.mixer = new THREE.AnimationMixer(model);
      for (const [name, clip] of Object.entries(loaded.clips) as [AnimName, THREE.AnimationClip][]) {
        const a = this.mixer.clipAction(clip);
        if (name !== 'idle' && name !== 'run') {
          a.setLoop(THREE.LoopOnce, 1);
          a.clampWhenFinished = false;
        }
        this.actions[name] = a;
      }
      this.actions.idle?.play();
    } else {
      model = buildChampion(def);
      this.height = 2.9;
    }
    this.pivot.add(model);
    this.measure(model);
    this.pivot.rotation.y = -0.45;
    this.idleFor = 99;
    this.grow = 0;
    this.accent.color.setHex(def.accent);
    (this.ring.material as THREE.MeshBasicMaterial).color.setHex(def.accent);
    this.frameCamera();
  }

  /** Cho tướng làm một động tác (khi người chơi chốt chọn). */
  flourish() {
    const a = this.actions.cast ?? this.actions.attack;
    const idle = this.actions.idle;
    if (!a || !this.mixer || reducedMotion()) return;
    a.reset().fadeIn(0.1).play();
    idle?.fadeOut(0.1);
    const done = (e: { action: THREE.AnimationAction }) => {
      if (e.action !== a) return;
      this.mixer?.removeEventListener('finished', done);
      a.fadeOut(0.2);
      idle?.reset().fadeIn(0.2).play();
    };
    this.mixer.addEventListener('finished', done);
  }

  private clear() {
    this.mixer?.stopAllAction();
    this.mixer = null;
    this.actions = {};
    for (const c of [...this.pivot.children]) this.pivot.remove(c);
  }

  /**
   * Đo tướng ở tư thế đứng yên: đỉnh cao nhất (gậy, sừng, cánh có thể vượt xa đầu) và bán kính
   * quanh trục xoay, để camera không cắt mất phần nào khi tướng quay.
   */
  private measure(model: THREE.Object3D) {
    this.pivot.rotation.y = 0;
    this.pivot.scale.setScalar(1);
    this.mixer?.update(0);
    this.pivot.updateMatrixWorld(true);
    model.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) (o as THREE.SkinnedMesh).computeBoundingBox();
    });
    const box = new THREE.Box3().setFromObject(model);
    if (box.isEmpty()) {
      this.top = this.height;
      this.radius = this.height * 0.4;
      return;
    }
    this.top = Math.max(this.height, box.max.y);
    this.radius = Math.max(Math.hypot(box.min.x, box.min.z), Math.hypot(box.max.x, box.max.z), Math.hypot(box.min.x, box.max.z), Math.hypot(box.max.x, box.min.z)) * 0.8;
  }

  private frameCamera() {
    // Lùi camera vừa đủ để thấy trọn tướng, kể cả vũ khí giơ cao; chừa chỗ cho bệ ở dưới chân
    const h = this.height;
    const below = h * 0.135;
    const tall = Math.max(h * 1.27, this.top + below + h * 0.09);
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    const wide = Math.max(h, this.radius * 2.1) / Math.max(0.2, this.camera.aspect);
    const dist = Math.max(tall, wide) / (2 * tan);
    const mid = tall / 2 - below;
    this.camera.position.set(0, mid + h * 0.06, dist);
    this.camera.lookAt(0, mid, 0);
  }

  private resize() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (w < 2 || h < 2) return;
    this.gl.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.frameCamera();
  }

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (this.canvas.clientWidth < 2) return;
    this.mixer?.update(dt);
    this.idleFor += dt;
    if (!this.dragging && this.idleFor > 2.5 && !reducedMotion()) this.pivot.rotation.y += this.spin * dt;
    if (this.grow < 1) {
      this.grow = Math.min(1, this.grow + dt * 5);
      const s = 0.92 + 0.08 * (1 - (1 - this.grow) ** 3);
      this.pivot.scale.setScalar(s);
    }
    this.gl.render(this.scene, this.camera);
  };

  dispose() {
    cancelAnimationFrame(this.raf);
    this.abort.abort();
    this.observer.disconnect();
    this.clear();
    (this.scene.environment as THREE.Texture | null)?.dispose();
    this.gl.dispose();
    this.gl.forceContextLoss();
    this.canvas.remove();
  }
}
