// Phần hiển thị 3D: đọc trạng thái từ World mỗi khung hình và vẽ ra. Không thay đổi trạng thái trận đấu.

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { World, Projectile, Area, Fx, TOWER_RANGE, RECALL_TIME } from '../sim/world';
import { Unit } from '../sim/unit';
import { Vec, Team, NEUTRAL, dist } from '../sim/types';
import { MAP_W, MAP_H, SPAWN_POS, FOUNTAIN_RADIUS } from '../sim/map';
import { CELL_ROCK, CELL_TREE } from '../sim/navgrid';
import { AbilityDef } from '../sim/champions';
import { settings } from '../settings';
import { paintGround, paintDetail, paintWaterMask } from './ground';
import { audio } from '../audio';
import { Vfx } from './vfx';
import { PostFx } from './post';
import { loadScenery, buildScenery as buildModelScenery } from './scenery';
import { loadFxModels, projectileModel } from './fxmodels';
import { Environment, buildEnvironment, groundY, resetTerrain } from './environment';
import { FogView } from './fog';
import { BrushView, buildBrush, paintBrushOnMap } from './brush';
import {
  ModelLibrary, AnimName, TEAM_COLOR, buildChampion, buildMinion, buildTower, buildCore, buildMonster, lambert,
} from './models';

const hash = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

const facingToRot = (f: number) => Math.PI / 2 - f;

function lerpAngle(a: number, b: number, t: number) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function radialTexture(draw: (g: CanvasRenderingContext2D, s: number) => void, size = 256): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  draw(cv.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

let glowTex: THREE.CanvasTexture | null = null;
/** Đốm sáng tròn mờ dần ra mép, dùng chung cho quầng sáng của công trình. */
function glowTexture(): THREE.CanvasTexture {
  return (glowTex ??= radialTexture((g, s) => {
    const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.42)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, s, s);
  }, 128));
}

// ------------------------------------------------------------------ thanh máu

class Bar {
  readonly group = new THREE.Group();
  private fill: THREE.Sprite;
  private shield: THREE.Sprite;
  private mana: THREE.Sprite | null = null;
  private label: THREE.Sprite | null = null;
  private labelKey = '';

  constructor(private w: number, private h: number, color: number, withMana: boolean) {
    const mk = (c: number, order: number, opacity = 1) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ color: c, depthTest: false, depthWrite: false, transparent: true, opacity }));
      s.renderOrder = order;
      this.group.add(s);
      return s;
    };
    // Thanh năng lượng mảnh bằng khoảng một phần ba thanh máu, nằm sát bên dưới
    this.manaH = withMana ? h * 0.36 : 0;
    const gap = withMana ? 0.02 : 0;
    const bg = mk(0x0b0f18, 20, 0.85);
    bg.scale.set(w + 0.07, h + this.manaH + gap + 0.07, 1);
    bg.position.y = -(this.manaH + gap) / 2;
    this.fill = mk(color, 21);
    this.fill.center.set(0, 0.5);
    this.fill.position.x = -w / 2;
    this.shield = mk(0xf2f6ff, 22);
    this.shield.center.set(0, 0.5);
    if (withMana) {
      this.mana = mk(0x3aa0ff, 21);
      this.mana.center.set(0, 0.5);
      this.mana.position.set(-w / 2, -h / 2 - gap - this.manaH / 2, 0);
    }
  }

  private manaH = 0;

  set(u: Unit) {
    const total = Math.max(u.stats.maxHp, u.hp + u.shield);
    const hpW = (Math.max(0, u.hp) / total) * this.w;
    const shW = (u.shield / total) * this.w;
    this.fill.scale.set(Math.max(0.0001, hpW), this.h, 1);
    this.shield.visible = shW > 0.001;
    this.shield.position.x = -this.w / 2 + hpW;
    this.shield.scale.set(Math.max(0.0001, shW), this.h, 1);
    if (this.mana) this.mana.scale.set(Math.max(0.0001, (u.stats.maxMp > 0 ? u.mp / u.stats.maxMp : 0) * this.w), this.manaH, 1);
  }

  setLabel(text: string, level: number, color: string) {
    const key = text + level + color;
    if (key === this.labelKey) return;
    this.labelKey = key;
    const cv = document.createElement('canvas');
    cv.width = 320;
    cv.height = 64;
    const g = cv.getContext('2d')!;
    g.font = '600 30px system-ui, "Segoe UI", sans-serif';
    g.textBaseline = 'middle';
    const tw = g.measureText(text).width;
    const x0 = (320 - (tw + 52)) / 2;
    g.fillStyle = 'rgba(8,12,20,0.85)';
    g.beginPath();
    g.arc(x0 + 20, 32, 20, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = color;
    g.lineWidth = 3;
    g.stroke();
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.font = '700 24px system-ui, sans-serif';
    g.fillText(String(level), x0 + 20, 34);
    g.textAlign = 'left';
    g.font = '600 30px system-ui, "Segoe UI", sans-serif';
    g.lineWidth = 5;
    g.strokeStyle = 'rgba(0,0,0,0.85)';
    g.strokeText(text, x0 + 48, 34);
    g.fillStyle = color;
    g.fillText(text, x0 + 48, 34);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    if (!this.label) {
      this.label = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, depthWrite: false, transparent: true }));
      this.label.renderOrder = 23;
      this.label.scale.set(2.3, 0.46, 1);
      this.label.position.y = 0.4;
      this.group.add(this.label);
    } else {
      this.label.material.map?.dispose();
      this.label.material.map = tex;
      this.label.material.needsUpdate = true;
    }
  }
}

// ------------------------------------------------------------------ hình của một đơn vị

class UnitView {
  readonly group = new THREE.Group();
  readonly model: THREE.Object3D;
  readonly bar: Bar;
  private body: THREE.Object3D | null;
  private weapon: THREE.Object3D | null;
  private mixer: THREE.AnimationMixer | null = null;
  private actions: Partial<Record<AnimName, THREE.AnimationAction>> = {};
  private current: AnimName | null = null;
  /** Các clip đang có trọng số (đã bật, chưa bị tắt dần). */
  private live = new Set<THREE.AnimationAction>();
  private oneShot = 0;
  private attackSeq: number;
  private castSeq: number;
  private attackT = 1;
  private castT = 1;
  private deathT = 0;
  private wasAlive = true;
  private shieldMesh: THREE.Mesh | null = null;
  private stunMesh: THREE.Mesh | null = null;
  private aura: THREE.Mesh | null = null;
  private ring: THREE.Mesh | null = null;
  rangeRing: THREE.Mesh | null = null;
  readonly height: number;
  private phase: number;
  private isGlb = false;

  constructor(readonly u: Unit, private lib: ModelLibrary, private myTeam: Team, isSelf: boolean) {
    this.attackSeq = u.attackSeq;
    this.castSeq = u.castSeq;
    this.phase = (u.id * 0.37) % 6.28;
    const key =
      u.kind === 'champion' ? u.sub : u.kind === 'minion' ? 'minion_' + u.sub : u.kind === 'tower' ? 'tower' : u.kind === 'core' ? 'core' : u.sub;
    // Bãi quái ở nửa trên và nửa dưới bản đồ dùng biến thể model khác nhau (nếu có khai báo nhiều model).
    const loaded = lib.instantiate(key, { team: u.team, variant: u.pos.y < MAP_H / 2 ? 0 : 1 });
    let model: THREE.Object3D;
    if (loaded) {
      model = loaded.object;
      this.isGlb = true;
      this.mixer = new THREE.AnimationMixer(model);
      for (const [name, clip] of Object.entries(loaded.clips) as [AnimName, THREE.AnimationClip][]) {
        const a = this.mixer.clipAction(clip);
        if (name === 'attack' || name === 'cast' || name === 'death') {
          a.setLoop(THREE.LoopOnce, 1);
          a.clampWhenFinished = true;
        }
        this.actions[name] = a;
      }
      this.play('idle');
    } else if (u.kind === 'champion') model = buildChampion(u.champ!.def);
    else if (u.kind === 'minion') model = buildMinion(u.sub, u.team);
    else if (u.kind === 'tower') model = buildTower(u.team);
    else if (u.kind === 'core') model = buildCore(u.team);
    else model = buildMonster(u.sub);
    this.model = model;
    this.body = (model.userData.body as THREE.Object3D) ?? null;
    this.weapon = (model.userData.weapon as THREE.Object3D) ?? null;
    this.group.add(model);
    if (loaded && u.isStructure) {
      // Công trình .glb: quầng sáng màu đội quanh tinh thể (đỉnh trụ / giữa nhà chính) để nhận ra phe từ xa.
      const glow = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: glowTexture(), color: TEAM_COLOR[u.team] ?? 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      glow.position.y = loaded.height * (u.kind === 'tower' ? 0.93 : 0.62);
      glow.scale.setScalar(u.kind === 'tower' ? 2.8 : 4.2);
      this.group.add(glow);
      this.glow = glow;
    }

    const baseHeight =
      u.kind === 'champion' ? 2.9 : u.kind === 'tower' ? 6.8 : u.kind === 'core' ? 6.6 : u.kind === 'minion' ? (u.sub === 'siege' ? 2.0 : 1.75)
        : u.sub === 'moon_dragon' ? 4.8 : u.sub === 'star_tortoise' ? 3.9 : u.sub === 'spirit' ? 3.0 : u.sub === 'golems' ? 2.3 : 1.5;
    // Model .glb cao hơn mô hình tạm thì nâng thanh máu lên theo.
    this.height = !loaded ? baseHeight : u.isStructure ? loaded.height + 0.9 : Math.max(baseHeight, loaded.height + 0.45);

    const rel = u.team === NEUTRAL ? 0xe0ad4a : isSelf ? 0x58e070 : u.team === myTeam ? 0x4a9bff : 0xff5a52;
    // Thanh máu nhỏ hơn bề ngang của nhân vật một chút, để nhân vật mới là thứ nổi nhất trên màn hình
    const bw = u.kind === 'champion' ? 1.7 : u.kind === 'tower' ? 2.4 : u.kind === 'core' ? 3.8 : u.kind === 'minion' ? 0.85 : u.radius > 1.5 ? 3.0 : 1.3;
    const bh = u.kind === 'champion' ? 0.19 : u.kind === 'minion' ? 0.1 : 0.17;
    this.bar = new Bar(bw, bh, rel, u.kind === 'champion');
    this.bar.group.position.y = this.height;
    this.group.add(this.bar.group);

    if (u.kind === 'champion' || (this.isGlb && !u.isStructure)) {
      const r = u.radius + 0.25;
      this.ring = new THREE.Mesh(
        new THREE.RingGeometry(r - 0.09, r, 40).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: rel, transparent: true, opacity: isSelf ? 0.95 : 0.7, depthWrite: false }),
      );
      this.ring.position.y = 0.06;
      this.group.add(this.ring);
    }
    if (u.kind === 'tower') {
      this.rangeRing = new THREE.Mesh(
        new THREE.RingGeometry(TOWER_RANGE - 0.12, TOWER_RANGE, 96).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: 0xff5a52, transparent: true, opacity: 0.55, depthWrite: false }),
      );
      this.rangeRing.position.y = 0.07;
      this.rangeRing.visible = false;
      this.group.add(this.rangeRing);
    }
    this.group.position.set(u.pos.x, 0, u.pos.y);
    model.rotation.y += facingToRot(u.facing);
    this.baseRot = this.isGlb ? model.rotation.y - facingToRot(u.facing) : 0;
  }

  private baseRot = 0;
  /** Đơn vị vừa gục ở khung hình này (để dựng hiệu ứng một lần). */
  justDied = false;
  /** Vừa bắt đầu dùng chiêu ở khung hình này (để phát tiếng). */
  justCast = false;
  private culled = false;
  private glow: THREE.Sprite | null = null;
  /** Đống đổ nát thay cho trụ đã sập (model `tower_ruin`); `ruinTried` để chỉ thử dựng một lần. */
  private ruin: THREE.Object3D | null = null;
  private ruinTried = false;
  private collapsed = false;

  /** Ẩn model khi đơn vị nằm ngoài khung nhìn: model .glb có xương không tự được loại khỏi khung hình nên phải làm tay. */
  setCulled(culled: boolean) {
    if (!this.isGlb || culled === this.culled) return;
    this.culled = culled;
    this.model.visible = !culled && !this.collapsed;
  }

  private play(name: AnimName, fade = 0.15) {
    const next = this.actions[name];
    if (!next || this.current === name) return;
    // Tắt dần MỌI clip còn đang có trọng số (không chỉ clip liền trước): đòn đánh / chiêu chen ngang làm `current` bị xoá,
    // nếu chỉ tắt clip liền trước thì clip cũ sẽ nằm lại mãi và trộn vào dáng hiện tại.
    const restart = this.live.has(next);
    for (const a of this.live) if (a !== next) a.fadeOut(fade);
    this.live.clear();
    this.live.add(next);
    next.reset();
    if (!restart) next.fadeIn(fade);
    next.play();
    this.current = name;
  }

  update(dt: number, alpha: number, time: number) {
    const u = this.u;
    // Vị trí nội suy giữa hai bước mô phỏng
    const x = u.prevPos.x + (u.pos.x - u.prevPos.x) * alpha;
    const z = u.prevPos.y + (u.pos.y - u.prevPos.y) * alpha;
    this.group.position.set(x, groundY(x, z), z);

    if (u.alive && !this.wasAlive) {
      // Hồi sinh
      this.deathT = 0;
      this.group.visible = true;
      this.model.rotation.x = 0;
      this.model.position.y = 0;
      if (this.actions.death) {
        this.actions.death.stop();
        this.live.delete(this.actions.death);
        if (this.current === 'death') this.current = null;
      }
    }
    this.justDied = !u.alive && this.wasAlive;
    this.wasAlive = u.alive;

    if (!u.isStructure) {
      const target = this.baseRot + facingToRot(u.facing);
      this.model.rotation.y = lerpAngle(this.model.rotation.y, target, Math.min(1, dt * 16));
    }

    const attacked = u.attackSeq !== this.attackSeq;
    const casted = u.castSeq !== this.castSeq;
    this.attackSeq = u.attackSeq;
    this.castSeq = u.castSeq;
    if (attacked) this.attackT = 0;
    if (casted) this.castT = 0;
    this.justCast = casted;
    this.attackT += dt;
    this.castT += dt;

    if (this.mixer) {
      this.oneShot -= dt;
      if (!u.alive) this.play('death', 0.1);
      else if (attacked && this.actions.attack) {
        const a = this.actions.attack;
        const dur = a.getClip().duration;
        const want = Math.min(dur, Math.max(0.25, (1 / u.stats.as) * 0.9));
        a.timeScale = dur / want;
        this.current = null;
        this.play('attack', 0.08);
        this.oneShot = want;
      } else if (casted && (this.actions.cast || this.actions.attack)) {
        const name: AnimName = this.actions.cast ? 'cast' : 'attack';
        const a = this.actions[name]!;
        const dur = a.getClip().duration;
        const want = Math.min(dur, 0.6);
        a.timeScale = dur / want;
        this.current = null;
        this.play(name, 0.08);
        this.oneShot = want;
      } else if (this.oneShot <= 0) this.play(u.moving && this.actions.run ? 'run' : 'idle');
      if (!this.culled) this.mixer.update(dt);
    }

    if (!u.alive) {
      this.deathT += dt;
      this.bar.group.visible = false;
      if (this.ring) this.ring.visible = false;
      if (this.rangeRing) this.rangeRing.visible = false;
      this.setStatus(null);
      if (u.kind === 'tower' || u.kind === 'core') {
        const p = Math.min(1, this.deathT / 0.6);
        if (this.glow) this.glow.visible = false;
        if (u.kind === 'tower' && this.isGlb && !this.ruinTried) {
          this.ruinTried = true;
          const ruin = this.lib.instantiate('tower_ruin', { team: u.team });
          if (ruin) {
            ruin.object.rotation.y = this.phase;
            this.group.add((this.ruin = ruin.object));
          }
        }
        if (this.ruin) {
          // Trụ sụp xuống, đống đổ nát trồi lên thay chỗ.
          this.model.scale.set(1 + p * 0.12, Math.max(0.02, 1 - p), 1 + p * 0.12);
          this.ruin.scale.set(1, 0.35 + 0.65 * p, 1);
          if (p >= 1 && !this.collapsed) {
            this.collapsed = true;
            this.model.visible = false;
          }
        } else this.model.scale.set(1 + p * 0.15, 1 - p * 0.72, 1 + p * 0.15);
        const c = this.model.userData.crystal as THREE.Object3D | undefined;
        if (c) c.visible = false;
        const r = this.model.userData.ring as THREE.Object3D | undefined;
        if (r) r.visible = false;
      } else {
        if (!this.actions.death) {
          const p = Math.min(1, this.deathT / 0.45);
          this.model.rotation.x = -p * 1.45;
          this.model.position.y = -Math.max(0, this.deathT - 0.9) * 1.2;
        }
        if (this.deathT > 2.4) this.group.visible = false;
      }
      return;
    }

    this.bar.group.visible = true;
    if (this.ring) this.ring.visible = true;
    this.bar.set(u);

    // Hoạt ảnh thủ tục cho mô hình tạm
    if (!this.isGlb) {
      if (this.body) {
        const t = time * 9 + this.phase;
        const b = this.body;
        const atk = this.attackT < 0.3 ? Math.sin((this.attackT / 0.3) * Math.PI) : 0;
        const cst = this.castT < 0.4 ? Math.sin((this.castT / 0.4) * Math.PI) : 0;
        b.position.y = u.moving ? Math.abs(Math.sin(t)) * 0.12 : Math.sin(time * 2 + this.phase) * 0.02;
        b.position.z = atk * 0.28;
        b.rotation.x = (u.moving ? 0.13 : 0) + atk * 0.18 - cst * 0.12;
        b.rotation.z = u.moving ? Math.sin(t) * 0.05 : 0;
        if (this.weapon) {
          this.weapon.rotation.x = atk * 1.5 - cst * 1.7;
          this.weapon.rotation.z = cst * 0.3;
        }
      }
      if (u.isStructure) {
        const c = this.model.userData.crystal as THREE.Object3D | undefined;
        if (c) {
          c.rotation.y = time * (u.kind === 'core' ? 0.6 : 1.2) + this.phase;
          c.position.y = (u.kind === 'core' ? 3.6 : 5.5) + Math.sin(time * 1.6 + this.phase) * 0.15;
        }
        const r = this.model.userData.ring as THREE.Object3D | undefined;
        if (r) r.rotation.z = time * 0.5;
      }
    }

    if (this.glow) this.glow.material.opacity = 0.62 + 0.22 * Math.sin(time * 2.2 + this.phase);

    // Hiệu ứng trạng thái
    let fx: string | null = null;
    let stun = false;
    for (const b of u.buffs) {
      if (b.stun) stun = true;
      if (b.fx && b.fx !== 'shield' && b.fx !== 'stun') {
        if (!fx || b.fx === 'root' || (b.fx === 'slow' && fx !== 'root')) fx = b.fx;
      }
    }
    this.setStatus(fx);
    if (u.shield > 0) {
      if (!this.shieldMesh) {
        this.shieldMesh = new THREE.Mesh(
          new THREE.IcosahedronGeometry(1, 2),
          new THREE.MeshBasicMaterial({ color: 0xdff2ff, transparent: true, opacity: 0.22, depthWrite: false }),
        );
        this.group.add(this.shieldMesh);
      }
      this.shieldMesh.visible = true;
      this.shieldMesh.scale.setScalar(this.height * 0.48);
      this.shieldMesh.position.y = this.height * 0.42;
    } else if (this.shieldMesh) this.shieldMesh.visible = false;
    if (stun) {
      if (!this.stunMesh) {
        this.stunMesh = new THREE.Mesh(
          new THREE.TorusGeometry(0.42, 0.07, 5, 5),
          new THREE.MeshBasicMaterial({ color: 0xffe14a }),
        );
        this.stunMesh.rotation.x = Math.PI / 2;
        this.group.add(this.stunMesh);
      }
      this.stunMesh.visible = true;
      this.stunMesh.position.y = this.height - 0.45;
      this.stunMesh.rotation.z = time * 6;
    } else if (this.stunMesh) this.stunMesh.visible = false;
  }

  private setStatus(fx: string | null) {
    if (!fx) {
      if (this.aura) this.aura.visible = false;
      return;
    }
    if (!this.aura) {
      this.aura = new THREE.Mesh(
        new THREE.RingGeometry(0.55, 1, 28).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      this.aura.position.y = 0.09;
      this.group.add(this.aura);
    }
    const colors: Record<string, number> = {
      root: 0x3fae3a, slow: 0x66ccff, burn: 0xff6a1a, haste: 0xa8ffd0, rage: 0xff3b3b, guard: 0xffd27a, poison: 0x9be36a, epic: 0xc7a6ff,
    };
    this.aura.visible = true;
    (this.aura.material as THREE.MeshBasicMaterial).color.setHex(colors[fx] ?? 0xffffff);
    this.aura.scale.setScalar(this.u.radius + 0.75);
  }

  dispose() {
    this.group.traverse((o) => {
      const s = o as THREE.Sprite;
      if (s.isSprite) {
        s.material.map?.dispose();
        s.material.dispose();
      }
    });
    this.group.removeFromParent();
  }
}

// ------------------------------------------------------------------ hiệu ứng tạm thời

interface Transient {
  obj: THREE.Object3D;
  t: number;
  dur: number;
  step: (p: number, obj: THREE.Object3D) => void;
}

export interface AimState {
  def: AbilityDef;
  dir: Vec;
  point: Vec;
}

export interface GameRendererOptions {
  /**
   * Sân khấu: không dựng bản đồ, chỉ một bãi tập phẳng. Dùng ở màn chọn tướng để xem thử chiêu,
   * đi kèm một `World` ở chế độ sân tập (`sandbox`).
   */
  stage?: boolean;
}

/** Hướng trăng chiếu xuống sân khấu. */
const STAGE_SUN = new THREE.Vector3(-16, 30, 12);

export class GameRenderer {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly gl: THREE.WebGLRenderer;
  /** Ảnh nền cho bản đồ nhỏ. */
  ground!: HTMLCanvasElement;
  readonly camTarget = new THREE.Vector3(30, 0, 70);
  camLocked = true;
  zoom = 1;
  /** Chỉ dựng hình những đơn vị qua được bộ lọc này (sân khấu xem thử chiêu chỉ hiện vài tướng đang diễn). */
  unitFilter: ((u: Unit) => boolean) | null = null;
  /** Nhận các hiệu ứng thuộc về giao diện (chữ bay, thông báo...). */
  onUiFx: ((fx: Fx) => void) | null = null;

  private views = new Map<number, UnitView>();
  private projViews = new Map<number, THREE.Object3D>();
  private areaViews = new Map<number, { g: THREE.Group; disc: THREE.Mesh; ring: THREE.Mesh; zone: THREE.Mesh }>();
  private transients: Transient[] = [];
  private sun: THREE.DirectionalLight;
  private env!: Pick<Environment, 'update' | 'placeSun' | 'setLow'>;
  /** Chế độ sân khấu (xem GameRendererOptions.stage). */
  readonly stage: boolean;
  /** Sương mù chiến tranh: quyết định người chơi thấy được đơn vị / hiệu ứng nào. */
  fog!: FogView;
  private brush!: BrushView;
  private ray = new THREE.Raycaster();
  private plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private tmp = new THREE.Vector3();
  private glowTex: THREE.Texture;
  private areaTex: Record<string, THREE.Texture>;
  private rangeRing: THREE.Mesh;
  private waterMat: THREE.ShaderMaterial | null = null;
  private attackRing!: THREE.Mesh;
  private attackFill!: THREE.Mesh;
  private showAttackRange = false;
  private dirInd: THREE.Mesh;
  private circleInd: THREE.Mesh;
  private hoverRing: THREE.Mesh;
  private towerLine: THREE.Line;
  private fountains: THREE.Mesh[] = [];
  private time = 0;
  private myTeam: Team;
  /** Hạt, vụ nổ, tia sét... của chiêu thức. */
  readonly vfx: Vfx;
  private post: PostFx | null = null;
  private pixelRatio = 1;
  /** Mức nhuộm đỏ mép màn hình khi người chơi vừa mất máu (0..1). */
  private hurt = 0;
  private lastHp = -1;
  /** Đo tốc độ khung hình lúc đầu trận để tự hạ chất lượng trên máy yếu. */
  private perf = { t: 0, frames: 0, done: false };

  constructor(private container: HTMLElement, private world: World, private lib: ModelLibrary, opts: GameRendererOptions = {}) {
    this.stage = !!opts.stage;
    this.myTeam = world.human ? world.human.team : 0;
    this.gl = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    // Nén dải sáng: màu thường giữ nguyên, chỉ những chỗ rất sáng (hiệu ứng chiêu thức) được nén mềm thay vì cháy trắng.
    this.gl.toneMapping = THREE.NeutralToneMapping;
    this.gl.toneMappingExposure = 1.0;
    container.appendChild(this.gl.domElement);

    this.scene.background = new THREE.Color(0x0e1a16);
    this.scene.fog = new THREE.Fog(0x0e1a16, 60, 120);
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.5, 300);
    this.vfx = new Vfx(this.scene);
    loadFxModels();

    this.scene.add(new THREE.HemisphereLight(0xd6e8ff, 0x3a4a2c, 1.25));
    this.sun = new THREE.DirectionalLight(0xfff0d2, 2.3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -38;
    sc.right = 38;
    sc.top = 34;
    sc.bottom = -30;
    sc.near = 1;
    sc.far = 120;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);
    // Ánh sáng môi trường cho vật liệu PBR của model .glb (kim loại sẽ đen kịt nếu không có gì để phản chiếu).
    const pmrem = new THREE.PMREMGenerator(this.gl);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();

    if (this.stage) this.buildStage();
    else this.buildMap();

    this.glowTex = radialTexture((g, s) => {
      const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      gr.addColorStop(0, 'rgba(255,255,255,1)');
      gr.addColorStop(0.35, 'rgba(255,255,255,0.45)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, s, s);
    }, 128);
    this.areaTex = this.buildAreaTextures();
    this.fog = new FogView(this.scene, world, this.myTeam, this.glowTex);

    const ind = (geo: THREE.BufferGeometry, color: number, opacity: number) => {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide }));
      m.visible = false;
      m.renderOrder = 5;
      this.scene.add(m);
      return m;
    };
    this.rangeRing = ind(new THREE.RingGeometry(0.985, 1, 96).rotateX(-Math.PI / 2), 0xa8d8ff, 0.75);
    this.attackRing = ind(new THREE.RingGeometry(0.975, 1, 96).rotateX(-Math.PI / 2), 0xfff0c0, 0.9);
    this.attackFill = ind(new THREE.CircleGeometry(1, 64).rotateX(-Math.PI / 2), 0xfff0c0, 0.07);
    this.dirInd = ind(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, 0.5), 0xa8d8ff, 0.3);
    this.circleInd = ind(new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2), 0xa8d8ff, 0.3);
    this.hoverRing = ind(new THREE.RingGeometry(0.88, 1, 40).rotateX(-Math.PI / 2), 0xff5a52, 0.9);
    this.towerLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineBasicMaterial({ color: 0xff4040, transparent: true, opacity: 0.85 }),
    );
    this.towerLine.visible = false;
    this.towerLine.frustumCulled = false;
    this.scene.add(this.towerLine);

    this.applyQuality();
    window.addEventListener('resize', this.onWindowResize);
    this.offSettings = settings.onChange(() => this.applyQuality());
  }

  private offSettings: () => void = () => {};
  private onWindowResize = () => this.resize();

  /** Dựng bản đồ của trận đấu: mặt đất, nước, địa hình, bụi cỏ, cây đá, đài phun. */
  private buildMap() {
    const world = this.world;
    // Mặt đất
    const painted = paintGround(world.nav);
    // Bản đồ nhỏ vẽ lại nền mỗi vài khung hình: dùng bản thu nhỏ cho nhẹ, texture mặt đất dùng bản đầy đủ
    this.ground = document.createElement('canvas');
    this.ground.width = MAP_W * 4;
    this.ground.height = MAP_H * 4;
    this.ground.getContext('2d')!.drawImage(painted, 0, 0, this.ground.width, this.ground.height);
    const tex = new THREE.CanvasTexture(painted);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.gl.capabilities.getMaxAnisotropy();
    // Vân nhỏ lặp lại, nhân lên texture nền ở hai cỡ khác nhau: nhìn gần vẫn thấy thớ cỏ, sạn đất, mà không lộ ô lặp
    const detail = new THREE.CanvasTexture(paintDetail());
    detail.wrapS = detail.wrapT = THREE.RepeatWrapping;
    detail.anisotropy = 4;
    const groundMat = new THREE.MeshLambertMaterial({ map: tex });
    groundMat.onBeforeCompile = (shader) => {
      shader.uniforms.uDetail = { value: detail };
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D uDetail;')
        .replace(
          '#include <map_fragment>',
          /* glsl */ `#include <map_fragment>
          {
            float d1 = texture2D(uDetail, vMapUv * vec2(${(MAP_W / 5).toFixed(1)}, ${(MAP_H / 5).toFixed(1)})).r;
            float d2 = texture2D(uDetail, vMapUv * vec2(${(MAP_W / 23).toFixed(2)}, ${(MAP_H / 23).toFixed(2)}) + 0.37).r;
            diffuseColor.rgb *= 0.74 + 0.36 * d1 + 0.2 * d2;
          }`,
        );
    };
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(MAP_W, MAP_H), groundMat);
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(MAP_W / 2, 0, MAP_H / 2);
    plane.receiveShadow = true;
    this.scene.add(plane);

    // Mặt nước sông chuyển động
    const mask = new THREE.CanvasTexture(paintWaterMask(world.nav));
    mask.minFilter = mask.magFilter = THREE.LinearFilter;
    mask.generateMipmaps = false;
    this.waterMat = new THREE.ShaderMaterial({
      uniforms: { uMask: { value: mask }, uTime: { value: 0 }, uSize: { value: new THREE.Vector2(MAP_W, MAP_H) } },
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      transparent: true,
      depthWrite: false,
    });
    const water = new THREE.Mesh(new THREE.PlaneGeometry(MAP_W, MAP_H), this.waterMat);
    water.rotation.x = -Math.PI / 2;
    water.position.set(MAP_W / 2, 0.02, MAP_H / 2);
    water.renderOrder = 1;
    this.scene.add(water);
    const outer = new THREE.Mesh(new THREE.PlaneGeometry(MAP_W * 3, MAP_H * 3), new THREE.MeshLambertMaterial({ color: 0x15301f }));
    outer.rotation.x = -Math.PI / 2;
    outer.position.set(MAP_W / 2, -3, MAP_H / 2);
    this.scene.add(outer);
    // Địa hình 3D, nước, cầu, cỏ hoa và ánh sáng (environment.ts) thay cho mặt phẳng dán ảnh và lớp nước phẳng ở trên.
    plane.visible = false;
    water.visible = false;
    this.env = buildEnvironment({ scene: this.scene, nav: world.nav, gl: this.gl, sun: this.sun });
    // Bụi cỏ cao (chỗ ẩn nấp): dựng trên địa hình và tô lên bản đồ nhỏ
    this.brush = buildBrush(this.scene, world.nav);
    paintBrushOnMap(this.ground, world.nav, this.ground.width / MAP_W);

    this.buildScenery();
    this.buildFountains();
  }

  /**
   * Dựng sân khấu thay cho bản đồ: một bãi tập phẳng dưới trăng, không cây cối, không công trình.
   * Màn chọn tướng dùng để cho tướng thi triển thử chiêu bằng đúng bộ dựng hình của trận đấu.
   */
  private buildStage() {
    resetTerrain();
    this.ground = document.createElement('canvas');
    const night = 0x0a0d1c;
    this.scene.background = new THREE.Color(night);
    this.scene.fog = new THREE.Fog(night, 30, 62);
    // Nền đá lát sẫm: ô kẻ mờ để thấy rõ tướng lướt đi bao xa, chiêu toả rộng chừng nào
    const S = 256;
    const cv = document.createElement('canvas');
    cv.width = cv.height = S;
    const g = cv.getContext('2d')!;
    g.fillStyle = '#25262c';
    g.fillRect(0, 0, S, S);
    for (let i = 0; i < 1400; i++) {
      const v = 26 + Math.floor(Math.random() * 22);
      g.fillStyle = `rgba(${v + 10},${v + 11},${v + 17},0.4)`;
      g.fillRect(Math.random() * S, Math.random() * S, 2 + Math.random() * 6, 2 + Math.random() * 6);
    }
    // Mỗi ô lát rộng 2 đơn vị; mạch giữa các ô chỉ hơi sáng hơn nền
    g.strokeStyle = 'rgba(160, 164, 186, 0.15)';
    g.lineWidth = 3;
    g.strokeRect(0, 0, S, S);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(MAP_W, MAP_H);
    tex.anisotropy = this.gl.capabilities.getMaxAnisotropy();
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(MAP_W * 2, MAP_H * 2).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: tex }));
    floor.position.set(MAP_W / 2, 0, MAP_H / 2);
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.brush = { update() {} };
    const sun = this.sun;
    this.env = {
      update() {},
      setLow() {},
      placeSun(light, target) {
        light.target.position.copy(target);
        light.position.copy(target).add(STAGE_SUN);
      },
    };
    sun.color.setHex(0xdfe8ff);
    sun.intensity = 2.6;
  }

  /** Bỏ mọi hình đơn vị đang dựng để khung hình sau dựng lại: dùng khi vai của đơn vị đổi (ai là người chơi, ai là đồng đội). */
  resetViews() {
    for (const v of this.views.values()) v.dispose();
    this.views.clear();
  }

  /** Chất lượng đang dùng (đã tính cả chế độ tự động). */
  private lowQuality = false;

  /** Bật / tắt lớp hậu kỳ và mật độ hạt theo cài đặt đồ hoạ. */
  private applyQuality() {
    const want = settings.graphics;
    const low = want === 'low' || (want === 'auto' && this.autoLow);
    this.lowQuality = low;
    this.vfx.detail = low ? 0.5 : 1;
    this.gl.shadowMap.enabled = !low;
    this.env.setLow(low);
    if (!low && !this.post) this.post = new PostFx(this.gl, this.scene, this.camera);
    if (this.post) this.post.enabled = !low;
    this.resize();
  }

  private autoLow = false;

  private buildAreaTextures(): Record<string, THREE.Texture> {
    const base = (g: CanvasRenderingContext2D, s: number, inner: number) => {
      const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      gr.addColorStop(0, `rgba(255,255,255,${inner})`);
      gr.addColorStop(0.75, `rgba(255,255,255,${inner + 0.1})`);
      gr.addColorStop(0.97, 'rgba(255,255,255,0.8)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      g.beginPath();
      g.arc(s / 2, s / 2, s / 2, 0, Math.PI * 2);
      g.fill();
    };
    return {
      blast: radialTexture((g, s) => base(g, s, 0.35)),
      field: radialTexture((g, s) => {
        base(g, s, 0.5);
        g.globalCompositeOperation = 'destination-out';
        for (let i = 0; i < 60; i++) {
          g.fillStyle = 'rgba(0,0,0,0.25)';
          g.beginPath();
          g.arc(hash(i, 1) * s, hash(i, 2) * s, 4 + hash(i, 3) * 14, 0, Math.PI * 2);
          g.fill();
        }
      }),
      heal: radialTexture((g, s) => {
        base(g, s, 0.3);
        g.fillStyle = 'rgba(255,255,255,0.9)';
        for (let i = 0; i < 9; i++) {
          const a = (i / 9) * Math.PI * 2;
          const r = s * (0.18 + (i % 3) * 0.1);
          const x = s / 2 + Math.cos(a) * r;
          const y = s / 2 + Math.sin(a) * r;
          g.fillRect(x - 3, y - 10, 6, 20);
          g.fillRect(x - 10, y - 3, 20, 6);
        }
      }),
      storm: radialTexture((g, s) => {
        base(g, s, 0.25);
        g.strokeStyle = 'rgba(255,255,255,0.8)';
        g.lineWidth = 3;
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * Math.PI * 2;
          g.beginPath();
          g.arc(s / 2, s / 2, s * (0.12 + (i % 4) * 0.09), a, a + 0.9);
          g.stroke();
        }
      }),
    };
  }

  private buildScenery() {
    const nav = this.world.nav;
    const trees: { x: number; z: number; s: number; c: number }[] = [];
    const rocks: { x: number; z: number; s: number; h: number; r: number }[] = [];
    for (let y = -4; y < nav.h + 4; y++) {
      for (let x = -4; x < nav.w + 4; x++) {
        const inside = x >= 0 && y >= 0 && x < nav.w && y < nav.h;
        const t = inside ? nav.terrain[y * nav.w + x] : CELL_TREE;
        if (t === 0) continue;
        const h1 = hash(x, y);
        const h2 = hash(y + 31, x + 17);
        if (t === CELL_TREE && h1 < 0.42) {
          trees.push({ x: x + 0.5 + (h2 - 0.5) * 0.8, z: y + 0.5 + (hash(x + 5, y + 9) - 0.5) * 0.8, s: 0.6 + h2 * 0.55, c: h1 / 0.42 });
        } else if (t === CELL_ROCK && h1 < 0.8) {
          rocks.push({ x: x + 0.5 + (h2 - 0.5) * 0.6, z: y + 0.5 + (hash(x + 5, y + 9) - 0.5) * 0.6, s: 0.6 + h2 * 0.45, h: 0.8 + hash(x + 2, y + 3) * 0.9, r: h1 * 12 });
        }
      }
    }
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const col = new THREE.Color();
    const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.16, 0.24, 1.2, 5, 1, true), new THREE.MeshLambertMaterial({ color: 0x5b4127, flatShading: true }), trees.length);
    const leaf1 = new THREE.InstancedMesh(new THREE.ConeGeometry(1.15, 2.2, 6, 1, true), new THREE.MeshLambertMaterial({ flatShading: true }), trees.length);
    const leaf2 = new THREE.InstancedMesh(new THREE.ConeGeometry(0.8, 1.8, 6, 1, true), new THREE.MeshLambertMaterial({ flatShading: true }), trees.length);
    trees.forEach((t, i) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.c * 6);
      m.compose(new THREE.Vector3(t.x, 0.6 * t.s, t.z), q, new THREE.Vector3(t.s, t.s, t.s));
      trunk.setMatrixAt(i, m);
      m.compose(new THREE.Vector3(t.x, 2.0 * t.s, t.z), q, new THREE.Vector3(t.s, t.s, t.s));
      leaf1.setMatrixAt(i, m);
      m.compose(new THREE.Vector3(t.x, 3.1 * t.s, t.z), q, new THREE.Vector3(t.s, t.s, t.s));
      leaf2.setMatrixAt(i, m);
      col.setHSL(0.36 + t.c * 0.06, 0.45, 0.2 + t.c * 0.08);
      leaf1.setColorAt(i, col);
      col.offsetHSL(0, 0, 0.05);
      leaf2.setColorAt(i, col);
    });
    const rock = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.85, 0), new THREE.MeshLambertMaterial({ flatShading: true }), rocks.length);
    rocks.forEach((r, i) => {
      q.setFromEuler(new THREE.Euler(r.r * 0.2, r.r, r.r * 0.13));
      m.compose(new THREE.Vector3(r.x, r.h * 0.42, r.z), q, new THREE.Vector3(r.s, r.h, r.s));
      rock.setMatrixAt(i, m);
      col.setHSL(0.62, 0.06, 0.36 + (r.r % 1) * 0.14);
      rock.setColorAt(i, col);
    });
    for (const im of [trunk, leaf1, leaf2, rock]) {
      im.castShadow = true;
      im.receiveShadow = true;
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      // Các cây trải khắp bản đồ nên không dùng được một hộp bao chung để loại bỏ
      im.frustumCulled = false;
      this.scene.add(im);
    }

    // Cảnh vật từ model .glb (public/models/scenery/) tải xong thì thay cây khối nón và thêm bụi lá, mảng cỏ.
    void loadScenery().then((assets) => {
      const built = buildModelScenery(nav, assets);
      if (built.trees) {
        for (const im of [trunk, leaf1, leaf2]) {
          this.scene.remove(im);
          im.geometry.dispose();
          (im.material as THREE.Material).dispose();
          im.dispose();
        }
        this.scene.add(built.trees);
      }
      if (built.rocks) {
        this.scene.remove(rock);
        rock.geometry.dispose();
        (rock.material as THREE.Material).dispose();
        rock.dispose();
        this.scene.add(built.rocks);
      }
      this.scene.add(built.extras);
      this.sceneryCounts = built.counts;
    });
  }

  /** Số cây, bụi lá, mảng cỏ, khối đá đã dựng từ model (để kiểm tra). */
  sceneryCounts: { trees: number; ferns: number; grass: number; rocks: number } | null = null;

  private buildFountains() {
    for (const team of [0, 1]) {
      const sp = SPAWN_POS[team];
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(FOUNTAIN_RADIUS - 0.35, FOUNTAIN_RADIUS, 64).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: TEAM_COLOR[team], transparent: true, opacity: 0.7, depthWrite: false }),
      );
      ring.position.set(sp.x, 0.05, sp.y);
      this.scene.add(ring);
      // Đài hồi máu và cửa hàng (.glb) đứng sau điểm hồi sinh, sát mép bản đồ, để không chắn chỗ tướng xuất hiện.
      const out = team === 0 ? -1 : 1;
      const fountain = this.lib.instantiate('fountain', { team: team as Team });
      const shop = this.lib.instantiate('shop', { team: team as Team });
      const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(fountain ? 0.42 : 0.75, 1), lambert(TEAM_COLOR[team], TEAM_COLOR[team], 1.3));
      if (fountain) {
        fountain.object.position.set(sp.x + out * 6.2, 0, sp.y);
        fountain.object.rotation.y += -out * Math.PI / 2;
        this.scene.add(fountain.object);
        orb.position.set(sp.x + out * 6.2, fountain.height + 0.75, sp.y);
      } else {
        const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 1.4, 1.6, 8), lambert(0x6d7086));
        pillar.position.set(sp.x, 0.8, sp.y);
        pillar.castShadow = true;
        this.scene.add(pillar);
        orb.position.set(sp.x, 2.4, sp.y);
      }
      if (shop) {
        shop.object.position.set(sp.x + out * 4.3, 0, sp.y + 6.6);
        shop.object.rotation.y += Math.atan2(-out * 4.3, -6.6);
        this.scene.add(shop.object);
      }
      this.scene.add(orb);
      this.fountains.push(orb);
    }
  }

  resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    // Giới hạn tổng số điểm ảnh phải vẽ: màn hình 4K / Retina không phải gánh gấp bốn lần mà hình vẫn nét.
    const budget = this.lowQuality ? 1.6e6 : 3.8e6;
    this.pixelRatio = Math.max(0.6, Math.min(window.devicePixelRatio, 2, Math.sqrt(budget / Math.max(1, w * h))));
    this.gl.setPixelRatio(this.pixelRatio);
    this.gl.setSize(w, h);
    this.post?.setSize(w, h, this.pixelRatio);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.vfx.resize((h * this.pixelRatio) / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)));
  }

  // ------------------------------------------------------------------ toạ độ & chọn đơn vị

  screenToGround(cx: number, cy: number): Vec | null {
    const r = this.gl.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(ndc, this.camera);
    const hit = this.ray.ray.intersectPlane(this.plane, this.tmp);
    return hit ? { x: hit.x, y: hit.z } : null;
  }

  worldToScreen(x: number, y: number, h = 0): { x: number; y: number; visible: boolean } {
    const v = this.tmp.set(x, h, y).project(this.camera);
    const r = this.gl.domElement.getBoundingClientRect();
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height, visible: v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1 };
  }

  pickUnit(cx: number, cy: number, filter: (u: Unit) => boolean): Unit | null {
    let best: Unit | null = null;
    let bestD = Infinity;
    for (const u of this.world.units) {
      if (!u.alive || !filter(u) || !this.fog.shows(u)) continue;
      const view = this.views.get(u.id);
      const h = view ? view.height : 2;
      const a = this.worldToScreen(u.pos.x, u.pos.y, 0);
      if (!a.visible) continue;
      const b = this.worldToScreen(u.pos.x + u.radius + 0.55, u.pos.y, 0);
      const rad = Math.abs(b.x - a.x);
      for (const f of [0.15, 0.4, 0.65]) {
        const p = this.worldToScreen(u.pos.x, u.pos.y, h * f);
        const d = Math.hypot(p.x - cx, p.y - cy) / rad;
        if (d < 1 && d < bestD) {
          bestD = d;
          best = u;
        }
      }
    }
    return best;
  }

  // ------------------------------------------------------------------ chỉ báo

  setAim(aim: AimState | null) {
    const me = this.world.human;
    this.dirInd.visible = this.circleInd.visible = this.rangeRing.visible = false;
    if (!aim || !me) return;
    const def = aim.def;
    if (def.range > 0 && def.target !== 'dir') {
      this.rangeRing.visible = true;
      this.rangeRing.position.set(me.pos.x, 0.08, me.pos.y);
      this.rangeRing.scale.setScalar(def.range);
    }
    if (def.target === 'dir') {
      this.dirInd.visible = true;
      this.dirInd.position.set(me.pos.x, 0.08, me.pos.y);
      this.dirInd.scale.set(def.width ?? 1, 1, def.range);
      this.dirInd.rotation.y = facingToRot(Math.atan2(aim.dir.y, aim.dir.x));
    } else if (def.target === 'point' && def.radius) {
      this.circleInd.visible = true;
      this.circleInd.position.set(aim.point.x, 0.08, aim.point.y);
      this.circleInd.scale.setScalar(def.radius);
    } else if (def.target === 'self' && def.radius) {
      this.circleInd.visible = true;
      this.circleInd.position.set(me.pos.x, 0.08, me.pos.y);
      this.circleInd.scale.setScalar(def.radius);
    }
  }

  /** Vòng tầm đánh thường quanh tướng của người chơi (hiện khi đang ngắm lệnh di chuyển tấn công). */
  setAttackRange(show: boolean) {
    this.showAttackRange = show;
  }

  setHover(u: Unit | null) {
    this.hoverRing.visible = !!u;
    if (!u) return;
    this.hoverRing.position.set(u.pos.x, 0.1, u.pos.y);
    this.hoverRing.scale.setScalar(u.radius + 0.55);
    (this.hoverRing.material as THREE.MeshBasicMaterial).color.setHex(
      u.team === this.myTeam ? 0x58c8ff : u.team === NEUTRAL ? 0xffc04a : 0xff5a52,
    );
  }

  moveMarker(p: Vec, attack = false) {
    const m = new THREE.Mesh(
      new THREE.RingGeometry(0.75, 1, 28).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: attack ? 0xff5a52 : 0x6dff8a, transparent: true, depthWrite: false }),
    );
    m.position.set(p.x, 0.1, p.y);
    this.addTransient(m, 0.45, (t, o) => {
      o.scale.setScalar(1.1 * (1 - t) + 0.15);
      ((o as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 1 - t;
    });
  }

  private addTransient(obj: THREE.Object3D, dur: number, step: Transient['step']) {
    this.scene.add(obj);
    this.transients.push({ obj, t: 0, dur, step });
    step(0, obj);
  }

  // ------------------------------------------------------------------ hiệu ứng từ mô phỏng

  /** Hiệu ứng này có nằm trong vùng người chơi nhìn thấy không (khuất trong sương mù thì không vẽ, không phát tiếng). */
  private fxShown(fx: Fx): boolean {
    const f = this.fog;
    switch (fx.type) {
      case 'burst':
      case 'ring':
        return f.showsCircle(fx.pos.x, fx.pos.y, fx.radius * 0.8);
      case 'hit':
      case 'swing':
        return f.showsPoint(fx.pos.x, fx.pos.y);
      case 'bolt':
      case 'trail':
        return f.showsPoint(fx.from.x, fx.from.y) || f.showsPoint(fx.to.x, fx.to.y);
      case 'levelup':
        return f.shows(fx.unit);
      default:
        return true;
    }
  }

  private spawnFx(fx: Fx) {
    if (!this.fxShown(fx)) return;
    const v = this.vfx;
    switch (fx.type) {
      case 'burst':
        v.burst(fx.pos.x, fx.pos.y, fx.radius, fx.color, fx.el ?? 'light', fx.power ?? 1);
        audio.burst({ x: fx.pos.x, z: fx.pos.y }, fx.el ?? 'light', fx.radius, fx.power ?? 1);
        break;
      case 'ring':
        v.ring(fx.pos.x, fx.pos.y, fx.radius, fx.color, fx.el ?? 'light');
        audio.ring({ x: fx.pos.x, z: fx.pos.y }, fx.radius);
        break;
      case 'bolt':
        v.bolt(fx.from.x, fx.from.y, fx.to.x, fx.to.y, fx.color, fx.el ?? 'storm');
        audio.bolt({ x: fx.to.x, z: fx.to.y });
        break;
      case 'trail':
        v.blinkTrail(fx.from.x, fx.from.y, fx.to.x, fx.to.y, fx.color, fx.el ?? 'light');
        audio.blink({ x: fx.to.x, z: fx.to.y });
        break;
      case 'hit':
        v.hit(fx.pos.x, fx.pos.y, fx.color, fx.el ?? 'light', !!fx.heavy);
        audio.hit({ x: fx.pos.x, z: fx.pos.y }, fx.el ?? 'light', !!fx.heavy);
        break;
      case 'swing':
        v.swing(fx.pos.x, fx.pos.y, fx.angle, fx.radius, fx.color, fx.el ?? 'steel', !!fx.heavy);
        audio.swing({ x: fx.pos.x, z: fx.pos.y }, !!fx.heavy);
        break;
      case 'levelup': {
        const u = fx.unit;
        audio.levelUp({ x: u.pos.x, z: u.pos.y });
        v.levelUp(() => {
          const view = this.views.get(u.id);
          return view ? { x: view.group.position.x, z: view.group.position.z } : { x: u.pos.x, z: u.pos.y };
        });
        if (this.onUiFx) this.onUiFx(fx);
        break;
      }
      default:
        if (this.onUiFx) this.onUiFx(fx);
    }
  }

  private makeProjectile(p: Projectile): THREE.Object3D {
    const g = new THREE.Group();
    g.userData.shape = p.vis.shape;
    g.userData.color = p.vis.color;
    g.userData.el = p.vis.el ?? 'light';
    g.userData.size = p.vis.size;
    g.userData.minor = p.owner.kind === 'minion';
    g.userData.ground = !!p.vis.ground;
    g.userData.travel = 0;
    if (p.vis.ground) return g; // sóng chạy sát đất: chỉ có gai và bụi dựng dọc đường đi
    // Màu vượt 1 để lớp hậu kỳ làm viên đạn toả sáng
    const hot = new THREE.Color(p.vis.color).multiplyScalar(2.2);
    const mat = new THREE.MeshBasicMaterial({ color: hot });
    const s = p.vis.size;
    // Chiêu của tướng dùng model 3D (cầu lửa, mảnh băng, phi tiêu, mũi tên…) khi có; quầng sáng mờ hơn để thấy rõ vật thể
    const model = g.userData.minor ? null : projectileModel(p.vis.shape, g.userData.el, p.vis.color, s);
    if (model) {
      g.add(model);
      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: this.glowTex, color: new THREE.Color(p.vis.color).multiplyScalar(1.1), transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      halo.scale.setScalar(s * 5);
      g.add(halo);
      if (p.vis.shape === 'hook') {
        const chain = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 1).translate(0, 0, -0.5), new THREE.MeshBasicMaterial({ color: 0xb8c4cc }));
        chain.name = 'chain';
        g.add(chain);
      }
      return g;
    }
    let mesh: THREE.Mesh;
    switch (p.vis.shape) {
      case 'arrow':
        mesh = new THREE.Mesh(new THREE.ConeGeometry(0.2, 2.6, 5).rotateX(Math.PI / 2), mat);
        mesh.scale.setScalar(s * 1.4);
        break;
      case 'blade':
        mesh = new THREE.Mesh(new THREE.OctahedronGeometry(1, 0), mat);
        mesh.scale.set(s * 1.5, s * 0.25, s * 1.1);
        break;
      case 'shard':
        mesh = new THREE.Mesh(new THREE.OctahedronGeometry(1, 0), mat);
        mesh.scale.set(s * 0.55, s * 0.55, s * 1.9);
        break;
      case 'hook':
        mesh = new THREE.Mesh(new THREE.TorusGeometry(1, 0.3, 5, 8, Math.PI * 1.4), mat);
        mesh.scale.setScalar(s * 0.8);
        mesh.rotation.x = Math.PI / 2;
        break;
      case 'bolt':
        mesh = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 1.6), mat);
        mesh.scale.setScalar(s * 1.5);
        break;
      default:
        mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffffff).lerp(new THREE.Color(p.vis.color), 0.4).multiplyScalar(2.4) }));
        mesh.scale.setScalar(s * 0.8);
    }
    g.add(mesh);
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.glowTex, color: new THREE.Color(p.vis.color).multiplyScalar(1.6), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    glow.scale.setScalar(s * 6);
    g.add(glow);
    if (p.vis.shape === 'hook') {
      const chain = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 1).translate(0, 0, -0.5), new THREE.MeshBasicMaterial({ color: 0xb8c4cc }));
      chain.name = 'chain';
      g.add(chain);
    }
    return g;
  }

  private syncProjectiles(dt: number) {
    const alive = new Set<number>();
    for (const p of this.world.projectiles) {
      alive.add(p.id);
      // Đạn của địch bay trong sương mù thì không thấy; ra tới vùng sáng mới hiện
      const shown = p.team === this.myTeam || this.fog.showsPoint(p.pos.x, p.pos.y);
      let v = this.projViews.get(p.id);
      if (!v) {
        v = this.makeProjectile(p);
        v.position.set(p.pos.x, 1.2, p.pos.y);
        if (shown) audio.shot({ x: p.pos.x, z: p.pos.y }, p.vis.el ?? 'light', p.owner.kind === 'minion' ? 'minor' : p.owner.isStructure ? 'tower' : 'champ');
        this.projViews.set(p.id, v);
        this.scene.add(v);
      }
      v.visible = shown;
      if (!shown) {
        v.position.set(p.pos.x, 1.2, p.pos.y);
        continue;
      }
      // Nội suy mượt theo vị trí mô phỏng
      const ox = v.position.x;
      const oz = v.position.z;
      v.position.x += (p.pos.x - v.position.x) * Math.min(1, dt * 40);
      v.position.z += (p.pos.y - v.position.z) * Math.min(1, dt * 40);
      v.rotation.y = facingToRot(Math.atan2(p.dir.y, p.dir.x));
      const ud = v.userData;
      if (ud.shape === 'blade' && v.children[0]) v.children[0].rotation.y += dt * 22;
      const chain = v.getObjectByName('chain');
      if (chain) chain.scale.z = Math.hypot(p.owner.pos.x - p.pos.x, p.owner.pos.y - p.pos.y);
      if (ud.ground) {
        // Gai trồi lên dọc đường sóng chạy
        ud.travel += Math.hypot(v.position.x - ox, v.position.z - oz);
        while (ud.travel >= 0.9) {
          ud.travel -= 0.9;
          const side = (Math.random() - 0.5) * p.radius * 1.6;
          this.vfx.spikes(v.position.x - p.dir.y * side, v.position.z + p.dir.x * side, 0.5, 2, ud.el === 'nature' ? 'thorn' : ud.el === 'ice' ? 'ice' : 'rock', 1.5 + ud.size, 0.75);
        }
        this.vfx.projectileTrail(v.position.x, 0.3, v.position.z, p.dir.x, p.dir.y, ud.color, ud.el, ud.size, dt);
      } else if (!ud.minor) {
        this.vfx.projectileTrail(v.position.x, 1.2, v.position.z, p.dir.x, p.dir.y, ud.color, ud.el, ud.size, dt);
      }
    }
    for (const [id, v] of this.projViews) {
      if (alive.has(id)) continue;
      if (v.visible && !v.userData.minor && !v.userData.ground) this.vfx.projectileEnd(v.position.x, v.position.z, v.userData.color, v.userData.el, v.userData.size);
      v.removeFromParent();
      v.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        // Lưới của model chiêu thức là đồ dùng chung: chỉ huỷ vật liệu riêng của viên đạn
        if (m.userData.shared) (m.material as THREE.Material).dispose();
        else m.geometry.dispose();
      });
      this.projViews.delete(id);
    }
  }

  private syncAreas(dt: number) {
    const alive = new Set<number>();
    for (const a of this.world.areas) {
      alive.add(a.id);
      let v = this.areaViews.get(a.id);
      if (!v) v = this.makeArea(a);
      v.g.position.set(a.pos.x, 0.07, a.pos.y);
      // Vùng phép của địch nằm trọn trong sương mù thì không thấy
      v.g.visible = a.team === this.myTeam || this.fog.showsCircle(a.pos.x, a.pos.y, a.radius);
      if (!v.g.visible) continue;
      const dm = v.disc.material as THREE.MeshBasicMaterial;
      const el = a.vis.el ?? 'light';
      if (a.delay > 0) {
        // Đang đếm ngược: nền mờ cho biết vùng sắp trúng, đĩa trong lớn dần tới viền đúng lúc nổ
        const p = 1 - a.delay / Math.max(0.001, a.delayMax);
        v.disc.scale.setScalar(Math.max(0.05, a.radius * p));
        dm.opacity = 0.35 + p * 0.35;
        v.zone.visible = true;
        this.vfx.areaCharge(a.pos.x, a.pos.y, a.radius, a.vis.color, el, p, dt);
      } else {
        v.zone.visible = false;
        v.disc.scale.setScalar(a.radius);
        dm.opacity = 0.42 + Math.sin(this.time * 7) * 0.08;
        v.disc.rotation.y += dt * (a.vis.style === 'storm' ? 2.4 : 0.3);
        this.vfx.areaAmbient(a.pos.x, a.pos.y, a.radius, a.vis.color, el, a.vis.style, dt);
      }
    }
    for (const [id, v] of this.areaViews) {
      if (alive.has(id)) continue;
      v.g.removeFromParent();
      (v.disc.material as THREE.Material).dispose();
      (v.ring.material as THREE.Material).dispose();
      (v.zone.material as THREE.Material).dispose();
      this.areaViews.delete(id);
    }
  }

  private makeArea(a: Area) {
    const g = new THREE.Group();
    const enemy = a.team !== this.myTeam && a.affects === 'enemies';
    const disc = new THREE.Mesh(
      this.areaDiscGeo,
      new THREE.MeshBasicMaterial({ color: a.vis.color, map: this.areaTex[a.vis.style], transparent: true, depthWrite: false }),
    );
    const zone = new THREE.Mesh(this.areaDiscGeo, new THREE.MeshBasicMaterial({ color: a.vis.color, transparent: true, opacity: 0.13, depthWrite: false }));
    zone.scale.setScalar(a.radius);
    zone.position.y = -0.01;
    zone.visible = false;
    // Viền đỏ cho vùng nguy hiểm của địch, viền sáng màu chiêu cho vùng của phe mình
    const ring = new THREE.Mesh(
      this.areaRingGeo,
      new THREE.MeshBasicMaterial({ color: enemy ? new THREE.Color(0xff4a42).multiplyScalar(1.8) : new THREE.Color(a.vis.color).lerp(new THREE.Color(0xffffff), 0.45).multiplyScalar(1.5), transparent: true, opacity: 0.9, depthWrite: false }),
    );
    ring.scale.setScalar(a.radius);
    ring.position.y = 0.01;
    g.add(zone, disc, ring);
    this.scene.add(g);
    const v = { g, disc, ring, zone };
    this.areaViews.set(a.id, v);

    // Vật rơi xuống đúng lúc vùng phát nổ: thiên thạch từ trên trời, đạn pháo bắn cầu vồng từ chỗ người bắn
    const el = a.vis.el ?? 'light';
    if (a.vis.style === 'blast' && a.delayMax > 0 && !a.follow) {
      const c = new THREE.Color(a.vis.color);
      if (el === 'fire' && a.delayMax >= 0.9) this.vfx.falling(a.pos.x, a.pos.y, a.delay, c, a.radius * 0.24, a.pos.x - 9, 26, a.pos.y - 7, 0, el);
      else if (el === 'fire') this.vfx.falling(a.pos.x, a.pos.y, a.delay, c, 0.3, a.pos.x - 2, 12, a.pos.y - 2, 0, el);
      else if (el === 'tech') this.vfx.falling(a.pos.x, a.pos.y, a.delay, c, 0.34, a.owner.pos.x, 1.6, a.owner.pos.y, 4.5, el);
    }
    return v;
  }

  private areaDiscGeo = new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2);
  private areaRingGeo = new THREE.RingGeometry(0.965, 1, 64).rotateX(-Math.PI / 2);

  // ------------------------------------------------------------------ khung hình

  frame(dt: number, alpha: number) {
    const w = this.world;
    this.time += dt;
    const me = w.human;

    // Vùng nhìn trên mặt đất, nới rộng để model cao và bóng đổ ở rìa không bị cắt.
    let viewMinX = -Infinity, viewMaxX = Infinity, viewMinY = -Infinity, viewMaxY = Infinity;
    const corners = this.viewCorners();
    if (corners.length === 4) {
      const margin = 9;
      viewMinX = Math.min(...corners.map((c) => c.x)) - margin;
      viewMaxX = Math.max(...corners.map((c) => c.x)) + margin;
      viewMinY = Math.min(...corners.map((c) => c.y)) - margin;
      viewMaxY = Math.max(...corners.map((c) => c.y)) + margin;
    }

    // Đồng bộ đơn vị
    const seen = new Set<number>();
    for (const u of w.units) {
      if (this.unitFilter && !this.unitFilter(u)) continue;
      seen.add(u.id);
      let v = this.views.get(u.id);
      if (!v) {
        v = new UnitView(u, this.lib, this.myTeam, u === me);
        this.views.set(u.id, v);
        this.scene.add(v.group);
      }
      // Kẻ địch khuất tầm nhìn (trong sương mù, sau tường, trong bụi cỏ) thì ẩn cả hình lẫn thanh máu, hiệu ứng, tiếng động
      const shown = this.fog.shows(u);
      v.group.visible = shown;
      v.setCulled(!shown || u.pos.x < viewMinX || u.pos.x > viewMaxX || u.pos.y < viewMinY || u.pos.y > viewMaxY);
      v.update(dt, alpha, this.time);
      if (shown) this.unitFx(u, v, dt);
      else v.group.visible = false;
      if (u.champ) v.bar.setLabel(u.champ.player ?? u.name, u.champ.level, u === me ? '#8dffa0' : u.team === this.myTeam ? '#8cc4ff' : '#ff8d86');
      if (v.rangeRing) v.rangeRing.visible = !!me && u.alive && u.team !== me.team && me.alive && dist(me.pos, u.pos) < TOWER_RANGE + 7;
    }
    for (const [id, v] of this.views) {
      if (seen.has(id)) continue;
      v.dispose();
      this.views.delete(id);
    }

    // Trụ đang ngắm người chơi
    this.towerLine.visible = false;
    if (me && me.alive) {
      const t = w.towers.find((x) => x.alive && x.target === me);
      if (t) {
        const pos = this.towerLine.geometry.attributes.position as THREE.BufferAttribute;
        pos.setXYZ(0, t.pos.x, 5.5, t.pos.y);
        pos.setXYZ(1, me.pos.x, 1.2, me.pos.y);
        pos.needsUpdate = true;
        this.towerLine.visible = true;
      }
    }

    // Vòng tầm đánh bám theo vị trí đang vẽ của tướng (đã nội suy) nên không giật khi tướng chạy
    const showRing = this.showAttackRange && !!me && me.alive;
    this.attackRing.visible = this.attackFill.visible = showRing;
    if (showRing && me) {
      const mv = this.views.get(me.id);
      const reach = me.stats.range + me.radius;
      for (const m of [this.attackRing, this.attackFill]) {
        m.position.set(mv ? mv.group.position.x : me.pos.x, m === this.attackRing ? 0.09 : 0.085, mv ? mv.group.position.z : me.pos.y);
        m.scale.setScalar(reach);
      }
    }

    this.fog.update(dt, this.time);
    this.brush.update(this.time);
    this.vfx.setFocus(this.camTarget.x, this.camTarget.z);
    for (const fx of w.fx) this.spawnFx(fx);
    w.fx.length = 0;
    this.syncProjectiles(dt);
    this.syncAreas(dt);
    this.vfx.ambient(dt);
    this.vfx.update(dt);

    // Mép màn hình loé đỏ khi người chơi mất máu
    if (me) {
      if (this.lastHp >= 0 && me.alive && me.hp < this.lastHp) {
        this.hurt = Math.min(1, this.hurt + ((this.lastHp - me.hp) / me.stats.maxHp) * 5);
      }
      this.lastHp = me.alive ? me.hp : -1;
    }
    this.hurt = Math.max(0, this.hurt - dt * 1.8);
    const lowHp = me && me.alive ? Math.max(0, 0.3 - me.hpPct()) * (0.9 + 0.5 * Math.sin(this.time * 5)) : 0;
    // Sân khấu xem thử chiêu: tướng được đặt sẵn ở mức máu thấp để thấy chiêu hồi máu, không phải đang bị đánh
    this.post?.setMood(this.stage ? 0 : Math.min(1, this.hurt + lowHp), 0);

    for (let i = this.transients.length - 1; i >= 0; i--) {
      const t = this.transients[i];
      t.t += dt;
      const p = Math.min(1, t.t / t.dur);
      t.step(p, t.obj);
      if (p >= 1) {
        t.obj.removeFromParent();
        t.obj.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh) {
            m.geometry.dispose();
            (m.material as THREE.Material).dispose();
          }
        });
        this.transients.splice(i, 1);
      }
    }
    if (this.waterMat) this.waterMat.uniforms.uTime.value = this.time;
    this.env.update(this.time);
    audio.setEar(this.camTarget.x, this.camTarget.z);
    this.fountains.forEach((o, i) => {
      o.position.y = 2.4 + Math.sin(this.time * 1.5 + i) * 0.2;
      o.rotation.y = this.time;
    });

    // Camera
    if (this.camLocked && me) {
      const v = this.views.get(me.id);
      const px = v ? v.group.position.x : me.pos.x;
      const pz = v ? v.group.position.z : me.pos.y;
      this.camTarget.x += (px - this.camTarget.x) * Math.min(1, dt * 10);
      this.camTarget.z += (pz - this.camTarget.z) * Math.min(1, dt * 10);
    }
    this.camTarget.x = THREE.MathUtils.clamp(this.camTarget.x, 6, MAP_W - 6);
    this.camTarget.z = THREE.MathUtils.clamp(this.camTarget.z, 4, MAP_H - 2);
    const pitch = THREE.MathUtils.degToRad(56);
    const d = 34 * this.zoom;
    this.camera.position.set(this.camTarget.x, Math.sin(pitch) * d, this.camTarget.z + Math.cos(pitch) * d);
    this.camera.lookAt(this.camTarget);
    this.camera.position.add(this.vfx.shakeOffset);
    this.env.placeSun(this.sun, this.camTarget);

    if (this.post) this.post.render(this.scene, this.camera, dt);
    else this.gl.render(this.scene, this.camera);
    this.measure(dt);
  }

  /** Hiệu ứng gắn theo trạng thái của một đơn vị: lướt, biến về, gục ngã, hào quang. */
  private unitFx(u: Unit, v: UnitView, dt: number) {
    const x = v.group.position.x;
    const z = v.group.position.z;
    if (v.justDied) audio.death({ x, z }, u.kind === 'core' ? 'core' : u.isStructure ? 'tower' : u.champ ? 'champ' : 'unit');
    else if (v.justCast && u.champ) audio.cast({ x, z });
    if (v.justDied) {
      if (u.isStructure) this.vfx.collapse(x, z, TEAM_COLOR[u.team] ?? 0xffffff, u.kind === 'core');
      else this.vfx.death(x, z, u.champ ? u.champ.def.accent : u.team === NEUTRAL ? 0xe0ad4a : TEAM_COLOR[u.team], !!u.champ || u.radius > 1.5);
    }
    if (!u.alive) return;
    const c = u.champ;
    if (u.dash) this.vfx.dashTrail(x, z, c ? c.def.accent : 0xdfe8ff, c ? c.def.element : 'light', dt);
    if (!c) return;
    if (c.recall > 0) this.vfx.recall(x, z, TEAM_COLOR[u.team], 1 - c.recall / RECALL_TIME, dt);
    for (const b of u.buffs) {
      if (!b.fx) continue;
      const col = AURA_COLOR[b.fx];
      if (col !== undefined) {
        this.vfx.aura(x, z, col, dt, b.fx === 'rage' || b.fx === 'epic' ? 22 : 10);
        break;
      }
    }
  }

  /** Ở chế độ đồ hoạ tự động: máy không giữ nổi ~35 khung hình/giây trong mấy giây đầu thì hạ chất lượng. */
  private measure(dt: number) {
    const p = this.perf;
    if (p.done || dt <= 0) return;
    p.t += dt;
    if (p.t < 2) return; // bỏ qua lúc đang nạp model
    p.frames++;
    if (p.t < 6) return;
    p.done = true;
    if (p.frames / (p.t - 2) < 35 && settings.graphics === 'auto') {
      this.autoLow = true;
      this.applyQuality();
    }
  }

  /** Bốn góc vùng nhìn trên mặt đất (để vẽ khung camera lên bản đồ nhỏ). */
  viewCorners(): Vec[] {
    const r = this.gl.domElement.getBoundingClientRect();
    const out: Vec[] = [];
    for (const [fx, fy] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      const p = this.screenToGround(r.left + fx * r.width, r.top + fy * r.height);
      if (p) out.push(p);
    }
    return out;
  }

  dispose() {
    this.offSettings();
    window.removeEventListener('resize', this.onWindowResize);
    this.fog.dispose();
    this.post?.dispose();
    this.gl.dispose();
    this.gl.domElement.remove();
  }
}

const WATER_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// Nước chảy dọc theo sông: hai lớp nhiễu trượt với tốc độ khác nhau, chỗ hai lớp gặp nhau thành vệt gợn sáng;
// mép nước (mặt nạ mờ dần) có bọt trắng lăn tăn.
const WATER_FRAG = /* glsl */ `
uniform sampler2D uMask;
uniform float uTime;
uniform vec2 uSize;
varying vec2 vUv;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  float m = texture2D(uMask, vUv).r;
  if (m < 0.3) discard;
  // Toạ độ thế giới (đơn vị trận đấu); trục y của uv ngược với trục z của bản đồ
  vec2 w = vec2(vUv.x, 1.0 - vUv.y) * uSize;
  float t = uTime;
  float n1 = noise(w * vec2(0.55, 0.3) + vec2(0.0, -t * 0.5));
  float n2 = noise(w * vec2(1.1, 0.6) + vec2(t * 0.08, -t * 0.85) + 7.3);
  float n3 = noise(w * 4.2 + vec2(-t * 0.2, -t * 1.3));
  float depth = smoothstep(0.45, 0.98, m);
  vec3 col = mix(vec3(0.07, 0.36, 0.44), vec3(0.02, 0.17, 0.30), depth);
  col = mix(col, vec3(0.10, 0.44, 0.52), n1 * 0.55);
  // Vệt gợn sáng
  float ripple = 1.0 - smoothstep(0.0, 0.05, abs(n1 - n2));
  col += ripple * vec3(0.16, 0.26, 0.28) * (0.45 + 0.55 * depth);
  // Lấp lánh
  col += smoothstep(0.86, 0.98, n3 * n2 * 1.7) * vec3(0.32, 0.4, 0.4);
  // Bọt ven bờ
  float shore = smoothstep(0.82, 0.42, m);
  float foam = shore * smoothstep(0.35, 0.75, noise(w * 1.7 + vec2(0.0, -t * 0.6)) + 0.25 * sin(t * 1.4 + w.y * 0.8));
  col = mix(col, vec3(0.78, 0.9, 0.92), clamp(foam, 0.0, 1.0) * 0.7);
  gl_FragColor = vec4(col, smoothstep(0.3, 0.5, m) * 0.88);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Màu hạt bốc quanh tướng theo hiệu ứng đang mang. */
const AURA_COLOR: Partial<Record<string, number>> = {
  rage: 0xff5a3a, haste: 0xa8ffd0, poison: 0x9be36a, epic: 0xc7a6ff, guard: 0xffd27a, burn: 0xff7a2f,
};
