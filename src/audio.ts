// Âm thanh của game. Mọi tiếng động và nhạc nền đều được tổng hợp trực tiếp bằng WebAudio (dao động + nhiễu lọc),
// nên không cần tệp âm thanh nào. Chỉ là phần trình bày: không đụng tới mô phỏng, dùng Math.random thoải mái.
//
// Trình duyệt chỉ cho phát tiếng sau khi người chơi bấm chuột / bấm phím lần đầu, nên `install()` chờ thao tác đó
// rồi mới tạo AudioContext.

import { settings } from './settings';
import type { Element } from './sim/types';
import { MAP_W } from './sim/map';

type Wave = OscillatorType;
type Filter = BiquadFilterType;

/** Vị trí trên bản đồ (x, z của thế giới 3D = x, y của mô phỏng). Bỏ trống thì tiếng phát đều hai tai. */
export interface SoundPos {
  x: number;
  z: number;
}

export type UiSound = 'click' | 'gold' | 'buy' | 'error' | 'killGood' | 'killBad' | 'good' | 'bad' | 'neutral' | 'victory' | 'defeat' | 'levelup' | 'recall';

const midi = (n: number) => 440 * 2 ** ((n - 69) / 12);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const rnd = (lo: number, hi: number) => lo + Math.random() * (hi - lo);

/** Tầm nghe: tiếng động xa hơn khoảng này so với tâm màn hình thì không phát. */
const HEAR = 46;
const MAX_VOICES = 26;

/** Vòng hợp âm của nhạc nền (Rê thứ, ngũ cung): mỗi hợp âm là các nốt MIDI của tiếng đệm. */
const CHORDS = [
  [38, 45, 50, 53, 57],
  [34, 41, 46, 50, 53],
  [41, 48, 53, 57, 60],
  [36, 43, 48, 52, 55],
];
/** Thang ngũ cung Rê thứ cho tiếng đàn gảy. */
const SCALE = [62, 65, 67, 69, 72, 74, 77, 79];
const CHORD_LEN = 9;

class GameAudio {
  private ctx: AudioContext | null = null;
  private sfx!: GainNode;
  private music!: GainNode;
  private echo!: DelayNode;
  private noiseBuf!: AudioBuffer;
  private ear = { x: 0, z: 0 };
  private hasEar = false;
  private last = new Map<string, number>();
  private voices = 0;
  private scene: 'menu' | 'match' = 'menu';
  private installed = false;
  private amb: { wind: GainNode; river: GainNode; all: GainNode } | null = null;
  /** Thời điểm (theo đồng hồ của AudioContext) đã xếp nhạc tới. */
  private musicT = 0;
  private chordNo = 0;
  private pluckT = 0;
  private note = 3;
  private chirpT = 0;

  /** Gắn vào trang: chờ thao tác đầu tiên của người chơi để bật tiếng, và phát tiếng bấm cho mọi nút. */
  install() {
    if (this.installed || typeof window === 'undefined') return;
    this.installed = true;
    const unlock = () => this.unlock();
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
    window.addEventListener(
      'click',
      (e) => {
        const t = e.target as HTMLElement | null;
        if (t?.closest?.('button, [role="radio"], [role="tab"], .btn, .ab, .card, input[type="checkbox"]')) this.ui('click');
      },
      true,
    );
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) void this.ctx.suspend();
      else void this.ctx.resume();
    });
    settings.onChange(() => this.applyVolume());
    window.setInterval(() => this.schedule(), 200);
  }

  private unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended' && !document.hidden) void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    let c: AudioContext;
    try {
      c = new AC();
    } catch {
      return; // máy không có thiết bị âm thanh: game vẫn chạy bình thường, chỉ không có tiếng
    }
    this.ctx = c;
    // Nén nhẹ ở đầu ra để nhiều tiếng nổ chồng nhau không bị vỡ
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 18;
    comp.ratio.value = 5;
    comp.attack.value = 0.004;
    comp.release.value = 0.22;
    comp.connect(c.destination);
    this.sfx = c.createGain();
    this.sfx.connect(comp);
    this.music = c.createGain();
    this.music.connect(comp);
    // Tiếng vọng cho đàn gảy
    this.echo = c.createDelay(1);
    this.echo.delayTime.value = 0.42;
    const fb = c.createGain();
    fb.gain.value = 0.36;
    const damp = c.createBiquadFilter();
    damp.type = 'lowpass';
    damp.frequency.value = 1800;
    this.echo.connect(damp).connect(fb).connect(this.echo);
    damp.connect(this.music);

    const len = c.sampleRate * 2;
    this.noiseBuf = c.createBuffer(1, len, c.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    this.applyVolume();
    this.musicT = c.currentTime + 0.3;
    this.pluckT = this.musicT + 2;
    this.chirpT = this.musicT + 4;
    this.startAmbience();
    void c.resume();
  }

  private applyVolume() {
    const c = this.ctx;
    if (!c) return;
    this.sfx.gain.setTargetAtTime(settings.sfxVolume * 1.5, c.currentTime, 0.05);
    this.music.gain.setTargetAtTime(settings.musicVolume * 1.15, c.currentTime, 0.05);
  }

  /** Tắt mọi tiếng động có vị trí trong cảnh (chiêu thức, đòn đánh); tiếng giao diện và nhạc vẫn phát. */
  worldMuted = false;

  /** Đổi cảnh: trong trận có thêm tiếng gió, tiếng suối và côn trùng đêm. */
  setScene(scene: 'menu' | 'match') {
    this.scene = scene;
    this.hasEar = false;
    if (this.amb && this.ctx) this.amb.all.gain.setTargetAtTime(scene === 'match' ? 1 : 0, this.ctx.currentTime, 0.6);
  }

  /** Vị trí "tai nghe": tâm màn hình trên mặt đất. Gọi mỗi khung hình trong trận. */
  setEar(x: number, z: number) {
    this.ear.x = x;
    this.ear.z = z;
    this.hasEar = true;
    if (this.amb && this.ctx) {
      // Sông chảy dọc giữa bản đồ: càng gần càng nghe rõ tiếng nước
      const near = clamp(1 - Math.abs(x - MAP_W / 2) / 34, 0, 1);
      this.amb.river.gain.setTargetAtTime(0.02 + near * near * 0.16, this.ctx.currentTime, 0.4);
    }
  }

  // ------------------------------------------------------------------ khối dựng

  private ready(): AudioContext | null {
    const c = this.ctx;
    return c && c.state === 'running' && settings.sfxVolume > 0 ? c : null;
  }

  /** Không cho cùng một loại tiếng phát dồn dập hơn `gap` giây. */
  private throttle(key: string, gap: number): boolean {
    const now = performance.now() / 1000;
    if (now - (this.last.get(key) ?? -9) < gap) return false;
    this.last.set(key, now);
    return true;
  }

  /** Một "kênh" cho một tiếng động: âm lượng và độ lệch trái / phải theo vị trí so với tâm màn hình. */
  private bus(pos: SoundPos | null | undefined, vol: number, life = 1.5): GainNode | null {
    const c = this.ready();
    if (!c || this.voices >= MAX_VOICES || (pos && this.worldMuted)) return null;
    let pan = 0;
    if (pos && this.hasEar) {
      const dx = pos.x - this.ear.x;
      const k = 1 - Math.hypot(dx, pos.z - this.ear.z) / HEAR;
      if (k <= 0.05) return null;
      vol *= k * k;
      pan = clamp(dx / 28, -0.8, 0.8);
    }
    const out = c.createGain();
    out.gain.value = vol;
    const p = c.createStereoPanner();
    p.pan.value = pan;
    out.connect(p).connect(this.sfx);
    this.voices++;
    window.setTimeout(() => {
      this.voices--;
      out.disconnect();
      p.disconnect();
    }, life * 1000 + 150);
    return out;
  }

  /** Một nốt dao động có trượt tần số và tắt dần. */
  private tone(dest: AudioNode, type: Wave, f0: number, f1: number, dur: number, vol: number, delay = 0, attack = 0.006, at?: number) {
    const c = this.ctx!;
    const t = (at ?? c.currentTime) + delay;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + Math.min(attack, dur * 0.5));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + dur + 0.03);
  }

  /** Một quãng nhiễu trắng đi qua bộ lọc có trượt tần số: tiếng nổ, tiếng gió rít, tiếng vỡ… */
  private noise(dest: AudioNode, type: Filter, f0: number, f1: number, dur: number, vol: number, delay = 0, q = 0.8, attack = 0.005) {
    const c = this.ctx!;
    const t = c.currentTime + delay;
    const s = c.createBufferSource();
    s.buffer = this.noiseBuf;
    s.loop = true;
    const f = c.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + Math.min(attack, dur * 0.5));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(dest);
    s.start(t, Math.random() * 1.5);
    s.stop(t + dur + 0.03);
  }

  // ------------------------------------------------------------------ tiếng động trong trận

  /** Chiêu nổ / trúng đích: mỗi nguyên tố một kiểu tiếng. */
  burst(pos: SoundPos, el: Element, radius: number, power = 1) {
    if (!this.throttle('burst' + el, 0.07)) return;
    const size = clamp(radius / 4, 0.45, 1.5) * (power > 1 ? 1.25 : 1);
    const b = this.bus(pos, clamp(0.34 * size, 0.14, 0.62), 2);
    if (!b) return;
    const d = 0.6 + size * 0.4; // tiếng dài hơn với vụ nổ lớn
    switch (el) {
      case 'fire':
        this.noise(b, 'lowpass', 1400, 110, 0.75 * d, 1);
        this.tone(b, 'sine', 120, 38, 0.5 * d, 0.9);
        this.noise(b, 'highpass', 3200, 5200, 0.22, 0.25, 0.03);
        break;
      case 'ice':
        this.noise(b, 'highpass', 2400, 6500, 0.28, 0.6);
        this.tone(b, 'sine', 150, 60, 0.3, 0.6);
        for (const [i, f] of [1870, 2490, 3140, 4180].entries()) this.tone(b, 'triangle', f * rnd(0.97, 1.03), f, 0.34, 0.2, 0.02 + i * 0.035);
        break;
      case 'earth':
        this.tone(b, 'sine', 96, 32, 0.65 * d, 1.1);
        this.noise(b, 'lowpass', 520, 70, 0.6 * d, 0.9);
        this.noise(b, 'bandpass', 1300, 700, 0.16, 0.3, 0.1, 1.5);
        this.noise(b, 'bandpass', 1700, 900, 0.12, 0.2, 0.22, 1.5);
        break;
      case 'nature':
        this.noise(b, 'bandpass', 650, 1700, 0.4, 0.55, 0, 0.9, 0.04);
        this.tone(b, 'triangle', 330, 495, 0.32, 0.3);
        this.tone(b, 'triangle', 495, 660, 0.3, 0.22, 0.09);
        this.tone(b, 'sine', 110, 60, 0.3, 0.5);
        break;
      case 'storm':
        this.noise(b, 'highpass', 1800, 900, 0.13, 1);
        this.noise(b, 'lowpass', 700, 55, 1.1 * d, 0.85, 0.03);
        this.tone(b, 'sawtooth', 90, 38, 0.4, 0.35);
        break;
      case 'moon':
        for (const [i, f] of [659, 988, 1319].entries()) this.tone(b, 'sine', f, f, 1.1, 0.3 - i * 0.06, i * 0.05);
        this.noise(b, 'bandpass', 2200, 3400, 0.35, 0.16, 0, 1.2, 0.05);
        this.tone(b, 'sine', 165, 82, 0.5, 0.45);
        break;
      case 'shadow':
        this.noise(b, 'bandpass', 2200, 180, 0.42, 0.7, 0, 1.4);
        this.tone(b, 'sine', 190, 46, 0.5, 0.75);
        this.tone(b, 'sawtooth', 96, 60, 0.3, 0.14);
        break;
      case 'wind':
        this.noise(b, 'bandpass', 420, 2600, 0.5 * d, 0.85, 0, 0.9, 0.08);
        this.noise(b, 'highpass', 3800, 5200, 0.3, 0.14, 0.1);
        break;
      case 'steel':
        for (const f of [1250, 1873, 2637]) this.tone(b, 'triangle', f, f * 0.99, 0.42, 0.24);
        this.noise(b, 'highpass', 4200, 6000, 0.06, 0.5);
        this.tone(b, 'sine', 150, 70, 0.2, 0.6);
        break;
      case 'tech':
        this.tone(b, 'sawtooth', 950, 110, 0.26, 0.3);
        this.tone(b, 'square', 1500, 280, 0.12, 0.14);
        this.noise(b, 'lowpass', 1000, 90, 0.6 * d, 0.9, 0.02);
        this.tone(b, 'sine', 105, 40, 0.45, 0.7, 0.02);
        break;
      case 'void':
        this.tone(b, 'sine', 64, 28, 1.0 * d, 1.1);
        this.tone(b, 'sawtooth', 310, 62, 0.75, 0.16);
        this.noise(b, 'bandpass', 260, 1700, 0.65, 0.5, 0, 1.6, 0.3);
        break;
      default:
        this.tone(b, 'sine', 880, 1320, 0.45, 0.3);
        this.tone(b, 'sine', 1320, 1760, 0.4, 0.2, 0.05);
        this.noise(b, 'highpass', 3000, 4500, 0.16, 0.22);
        this.tone(b, 'sine', 140, 70, 0.3, 0.4);
    }
  }

  /** Đòn đánh thường trúng đích. */
  hit(pos: SoundPos, el: Element, heavy: boolean) {
    if (!this.throttle('hit', 0.045)) return;
    const b = this.bus(pos, heavy ? 0.3 : 0.17, 0.4);
    if (!b) return;
    const p = rnd(0.88, 1.14);
    this.noise(b, 'bandpass', 1100 * p, 500, heavy ? 0.11 : 0.07, 0.9, 0, 1.2);
    this.tone(b, 'sine', (heavy ? 150 : 190) * p, 62, heavy ? 0.14 : 0.09, 0.8);
    if (el === 'steel' || el === 'earth' || el === 'tech') this.tone(b, 'triangle', 1500 * p, 1380 * p, 0.07, 0.16);
    else if (el === 'storm') this.tone(b, 'sawtooth', 1700 * p, 500, 0.06, 0.12);
    else if (el === 'ice') this.tone(b, 'triangle', 2600 * p, 2300, 0.08, 0.12);
    else if (el === 'fire') this.noise(b, 'highpass', 3200, 4400, 0.07, 0.18);
  }

  /** Vung vũ khí cận chiến. */
  swing(pos: SoundPos, heavy: boolean) {
    if (!this.throttle('swing', 0.06)) return;
    const b = this.bus(pos, heavy ? 0.26 : 0.17, 0.5);
    if (!b) return;
    const p = rnd(0.9, 1.12);
    this.noise(b, 'bandpass', (heavy ? 320 : 520) * p, (heavy ? 1500 : 2300) * p, heavy ? 0.22 : 0.15, 1, 0, 1.3, 0.05);
  }

  /** Phóng ra một viên đạn / chiêu bay. `kind`: lính bắn rất khẽ, trụ bắn trầm và vang. */
  shot(pos: SoundPos, el: Element, kind: 'minor' | 'tower' | 'champ') {
    if (kind === 'minor') {
      if (!this.throttle('shotm', 0.09)) return;
      const b = this.bus(pos, 0.07, 0.3);
      if (b) this.noise(b, 'bandpass', 2400, 1200, 0.06, 1, 0, 1.5);
      return;
    }
    if (kind === 'tower') {
      if (!this.throttle('shott', 0.1)) return;
      const b = this.bus(pos, 0.3, 0.8);
      if (!b) return;
      this.tone(b, 'sawtooth', 520, 90, 0.3, 0.4);
      this.tone(b, 'sine', 130, 55, 0.35, 0.8);
      this.noise(b, 'bandpass', 1800, 500, 0.2, 0.4);
      return;
    }
    if (!this.throttle('shot' + el, 0.05)) return;
    const b = this.bus(pos, 0.2, 0.6);
    if (!b) return;
    const p = rnd(0.93, 1.08);
    switch (el) {
      case 'fire':
        this.noise(b, 'bandpass', 380, 1300, 0.26, 1, 0, 0.9, 0.05);
        this.tone(b, 'sine', 210 * p, 120, 0.2, 0.4);
        break;
      case 'ice':
        this.tone(b, 'triangle', 2300 * p, 1500, 0.16, 0.4);
        this.noise(b, 'highpass', 3500, 5000, 0.12, 0.4);
        break;
      case 'storm':
      case 'tech':
        this.tone(b, 'sawtooth', 1300 * p, 280, 0.15, 0.4);
        this.noise(b, 'highpass', 2600, 3600, 0.07, 0.3);
        break;
      case 'moon':
      case 'light':
        this.tone(b, 'sine', 880 * p, 1480, 0.22, 0.5);
        this.tone(b, 'sine', 1320 * p, 1760, 0.18, 0.2, 0.03);
        break;
      case 'shadow':
      case 'void':
        this.noise(b, 'bandpass', 1600, 380, 0.22, 0.9, 0, 1.5);
        this.tone(b, 'sine', 320 * p, 110, 0.2, 0.4);
        break;
      case 'earth':
      case 'nature':
        this.noise(b, 'lowpass', 620, 190, 0.28, 1);
        this.tone(b, 'sine', 125 * p, 66, 0.25, 0.7);
        break;
      default: // gió, thép: tên bắn, dao phóng
        this.noise(b, 'bandpass', 1100, 3200, 0.13, 1, 0, 1.4, 0.02);
        this.tone(b, 'triangle', 250 * p, 170, 0.1, 0.5);
    }
  }

  /** Tia nối giữa hai điểm (sét lan, tia năng lượng). */
  bolt(pos: SoundPos) {
    if (!this.throttle('bolt', 0.06)) return;
    const b = this.bus(pos, 0.2, 0.5);
    if (!b) return;
    this.tone(b, 'sawtooth', 1700 * rnd(0.9, 1.1), 190, 0.17, 0.45);
    this.noise(b, 'highpass', 2200, 3800, 0.1, 0.6);
  }

  /** Tốc biến / lướt tức thời. */
  blink(pos: SoundPos) {
    if (!this.throttle('blink', 0.08)) return;
    const b = this.bus(pos, 0.24, 0.6);
    if (!b) return;
    this.noise(b, 'bandpass', 560, 3600, 0.2, 0.9, 0, 1.2, 0.04);
    this.tone(b, 'sine', 520, 1560, 0.22, 0.4);
  }

  /** Vòng sáng lan ra (hồi máu, tăng sức mạnh, khiên). */
  ring(pos: SoundPos, radius: number) {
    if (!this.throttle('ring', 0.09)) return;
    const b = this.bus(pos, clamp(0.1 + radius * 0.012, 0.1, 0.2), 0.7);
    if (!b) return;
    this.tone(b, 'sine', 523, 784, 0.36, 0.5, 0, 0.04);
    this.tone(b, 'triangle', 784, 1047, 0.3, 0.2, 0.06, 0.04);
    this.noise(b, 'bandpass', 1500, 2600, 0.24, 0.2, 0, 1, 0.06);
  }

  /** Tướng bắt đầu dùng chiêu. */
  cast(pos: SoundPos) {
    if (!this.throttle('cast', 0.06)) return;
    const b = this.bus(pos, 0.11, 0.4);
    if (!b) return;
    this.tone(b, 'triangle', 262, 392, 0.16, 0.7, 0, 0.03);
    this.noise(b, 'bandpass', 900, 2000, 0.14, 0.4, 0, 1, 0.04);
  }

  levelUp(pos: SoundPos) {
    if (!this.throttle('lvl', 0.25)) return;
    const b = this.bus(pos, 0.22, 1.2);
    if (!b) return;
    for (const [i, n] of [72, 76, 79, 84].entries()) this.tone(b, 'triangle', midi(n), midi(n), 0.4, 0.5, i * 0.075);
    this.noise(b, 'highpass', 4000, 7000, 0.5, 0.1, 0.1, 0.8, 0.2);
  }

  /** Một đơn vị gục xuống. */
  death(pos: SoundPos, kind: 'unit' | 'champ' | 'tower' | 'core') {
    if (kind === 'unit') {
      if (!this.throttle('deathu', 0.08)) return;
      const b = this.bus(pos, 0.1, 0.4);
      if (!b) return;
      this.noise(b, 'lowpass', 900, 200, 0.16, 1);
      this.tone(b, 'sine', 170, 70, 0.14, 0.6);
      return;
    }
    if (kind === 'champ') {
      const b = this.bus(pos, 0.36, 1.4);
      if (!b) return;
      this.tone(b, 'sine', 330, 55, 0.8, 0.7);
      this.tone(b, 'triangle', 220, 82, 0.6, 0.3, 0.05);
      this.noise(b, 'lowpass', 1200, 90, 0.6, 0.7);
      return;
    }
    // Trụ / Tinh Hạch sụp đổ: ì ầm kéo dài, kèm tiếng đá vỡ lác đác
    const big = kind === 'core';
    const b = this.bus(pos, big ? 0.75 : 0.55, 3);
    if (!b) return;
    this.noise(b, 'lowpass', 420, 40, big ? 2.6 : 1.8, 1);
    this.tone(b, 'sine', 74, 24, big ? 2.2 : 1.5, 1);
    this.noise(b, 'highpass', 1500, 600, 0.2, 0.7);
    for (let i = 0; i < (big ? 9 : 5); i++) this.noise(b, 'bandpass', rnd(700, 1900), rnd(300, 700), rnd(0.1, 0.22), rnd(0.25, 0.5), rnd(0.15, big ? 1.8 : 1.1), 1.6);
    if (big) for (const [i, f] of [392, 311, 233, 196].entries()) this.tone(b, 'triangle', f, f * 0.98, 1.2, 0.25, 0.2 + i * 0.22);
  }

  /** Tiếng của giao diện và các sự kiện lớn: phát đều hai tai, không theo vị trí. */
  ui(kind: UiSound) {
    const gap = kind === 'click' ? 0.04 : kind === 'gold' ? 0.08 : 0.2;
    if (!this.throttle('ui' + kind, gap)) return;
    const life = kind === 'victory' || kind === 'defeat' ? 4 : 1.6;
    const b = this.bus(null, 0.3, life);
    if (!b) return;
    const seq = (notes: number[], type: Wave, step: number, dur: number, vol: number, from = 0) =>
      notes.forEach((n, i) => this.tone(b, type, midi(n), midi(n), dur, vol, from + i * step, 0.012));
    switch (kind) {
      case 'click':
        this.tone(b, 'sine', 700, 940, 0.06, 0.35);
        this.noise(b, 'highpass', 3000, 4000, 0.03, 0.12);
        break;
      case 'gold':
        seq([91, 96], 'sine', 0.06, 0.22, 0.32);
        this.tone(b, 'triangle', midi(103), midi(103), 0.12, 0.08, 0.06);
        break;
      case 'buy':
        seq([84, 88, 91], 'triangle', 0.05, 0.22, 0.4);
        this.noise(b, 'highpass', 5000, 7000, 0.18, 0.14);
        break;
      case 'error':
        seq([52, 49], 'square', 0.1, 0.14, 0.16);
        break;
      case 'killGood':
        this.noise(b, 'highpass', 3000, 6000, 0.12, 0.35);
        seq([69, 74, 81], 'triangle', 0.08, 0.45, 0.5);
        seq([57], 'sawtooth', 0, 0.4, 0.14);
        break;
      case 'killBad':
        seq([65, 62, 57], 'triangle', 0.1, 0.5, 0.42);
        seq([45], 'sawtooth', 0, 0.5, 0.14);
        break;
      case 'good':
        seq([62, 69, 74], 'sawtooth', 0.11, 0.55, 0.16);
        seq([74, 77, 81, 86], 'triangle', 0.11, 0.7, 0.4, 0.05);
        this.tone(b, 'sine', 98, 49, 0.5, 0.7);
        break;
      case 'bad':
        seq([50, 49, 45], 'sawtooth', 0.16, 0.7, 0.2);
        seq([62, 61, 57], 'triangle', 0.16, 0.7, 0.36);
        this.tone(b, 'sine', 82, 41, 0.7, 0.7);
        break;
      case 'neutral':
        seq([74, 81], 'sine', 0.12, 0.9, 0.42);
        seq([62], 'triangle', 0, 0.9, 0.2);
        break;
      case 'levelup':
        seq([72, 76, 79, 84], 'triangle', 0.075, 0.4, 0.42);
        break;
      case 'recall':
        seq([62, 69, 74, 81, 86], 'sine', 0.07, 0.6, 0.3);
        this.noise(b, 'bandpass', 800, 4000, 0.5, 0.25, 0, 1, 0.2);
        break;
      case 'victory':
        seq([62, 66, 69, 74, 78, 81, 86], 'triangle', 0.13, 1.4, 0.42);
        seq([50, 57, 62], 'sawtooth', 0.26, 2.2, 0.14);
        seq([86, 90, 93], 'sine', 0.02, 2.4, 0.22, 1.0);
        this.tone(b, 'sine', 73, 73, 2.6, 0.6);
        break;
      case 'defeat':
        seq([69, 65, 62, 57, 53, 50], 'triangle', 0.24, 1.5, 0.4);
        seq([50, 46, 38], 'sawtooth', 0.5, 2.2, 0.14);
        this.tone(b, 'sine', 73, 36, 3, 0.7);
        break;
    }
  }

  // ------------------------------------------------------------------ tiếng nền và nhạc

  private startAmbience() {
    const c = this.ctx!;
    const all = c.createGain();
    all.gain.value = this.scene === 'match' ? 1 : 0;
    all.connect(this.sfx);
    const loop = (type: Filter, freq: number, q: number, vol: number) => {
      const s = c.createBufferSource();
      s.buffer = this.noiseBuf;
      s.loop = true;
      const f = c.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = c.createGain();
      g.gain.value = vol;
      s.connect(f).connect(g).connect(all);
      s.start(0, Math.random());
      return { f, g };
    };
    // Gió đêm: nhiễu trầm, lên xuống chậm rãi
    const wind = loop('lowpass', 420, 0.4, 0.05);
    const lfo = c.createOscillator();
    lfo.frequency.value = 0.07;
    const depth = c.createGain();
    depth.gain.value = 0.03;
    lfo.connect(depth).connect(wind.g.gain);
    const sweep = c.createGain();
    sweep.gain.value = 160;
    lfo.connect(sweep).connect(wind.f.frequency);
    lfo.start();
    // Tiếng nước sông: nhiễu dải giữa, to dần khi camera lại gần sông (xem setEar)
    const river = loop('bandpass', 1500, 0.5, 0.02);
    this.amb = { wind: wind.g, river: river.g, all };
  }

  /** Xếp trước nhạc nền và tiếng côn trùng cho khoảng một giây rưỡi sắp tới. */
  private schedule() {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    const horizon = c.currentTime + 1.5;
    if (this.musicT < c.currentTime - 1) {
      // Vừa quay lại sau khi tab bị ẩn: bỏ qua phần đã lỡ
      this.musicT = c.currentTime + 0.1;
      this.pluckT = this.musicT + 1;
      this.chirpT = this.musicT + 2;
    }
    if (settings.musicVolume > 0) {
      while (this.musicT < horizon) {
        this.pad(CHORDS[this.chordNo % CHORDS.length], this.musicT);
        this.chordNo++;
        this.musicT += CHORD_LEN;
      }
      while (this.pluckT < horizon) {
        if (Math.random() < 0.8) this.pluck(this.pluckT);
        this.pluckT += [0.75, 0.75, 1.5, 1.5, 2.25, 3][Math.floor(Math.random() * 6)];
      }
    } else {
      this.musicT = Math.max(this.musicT, c.currentTime);
      this.pluckT = Math.max(this.pluckT, c.currentTime);
    }
    while (this.chirpT < horizon) {
      if (this.scene === 'match' && settings.sfxVolume > 0 && this.amb) this.chirp(this.chirpT);
      this.chirpT += rnd(2.5, 7);
    }
  }

  /** Một hợp âm đệm: mỗi nốt là hai dao động lệch nhau một chút, vào và ra thật chậm để các hợp âm gối lên nhau. */
  private pad(chord: number[], at: number) {
    const c = this.ctx!;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 0.6;
    lp.frequency.setValueAtTime(380, at);
    lp.frequency.linearRampToValueAtTime(900, at + CHORD_LEN * 0.55);
    lp.frequency.linearRampToValueAtTime(420, at + CHORD_LEN + 3);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.linearRampToValueAtTime(0.085, at + 3);
    g.gain.setValueAtTime(0.085, at + CHORD_LEN - 1);
    g.gain.linearRampToValueAtTime(0.0001, at + CHORD_LEN + 3.5);
    lp.connect(g).connect(this.music);
    chord.forEach((n, i) => {
      for (const det of [-6, 7]) {
        const o = c.createOscillator();
        o.type = i === 0 ? 'triangle' : 'sawtooth';
        o.frequency.value = midi(n);
        o.detune.value = det + rnd(-2, 2);
        const og = c.createGain();
        og.gain.value = i === 0 ? 0.9 : 0.34;
        o.connect(og).connect(lp);
        o.start(at);
        o.stop(at + CHORD_LEN + 3.6);
      }
    });
  }

  /** Một nốt đàn gảy trên thang ngũ cung, đi từng bước ngắn quanh nốt trước, có tiếng vọng. */
  private pluck(at: number) {
    const c = this.ctx!;
    this.note = clamp(this.note + Math.floor(rnd(-2, 3)), 0, SCALE.length - 1);
    const f = midi(SCALE[this.note]);
    const g = c.createGain();
    g.gain.value = 0.5;
    g.connect(this.music);
    g.connect(this.echo);
    this.tone(g, 'triangle', f, f, 1.6, 0.16, 0, 0.004, at);
    this.tone(g, 'sine', f * 2, f * 2, 0.5, 0.05, 0, 0.004, at);
    window.setTimeout(() => g.disconnect(), (at - c.currentTime + 2) * 1000);
  }

  /** Dế kêu trong đêm: vài nhịp rung ngắn ở tần số cao, rất khẽ. */
  private chirp(at: number) {
    const c = this.ctx!;
    const g = c.createGain();
    g.gain.value = 0.02;
    const p = c.createStereoPanner();
    p.pan.value = rnd(-0.8, 0.8);
    g.connect(p).connect(this.amb!.all);
    const f = rnd(3900, 4700);
    const n = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) this.tone(g, 'sine', f, f, 0.035, 1, i * 0.19 + j * 0.045, 0.006, at);
    window.setTimeout(() => {
      g.disconnect();
      p.disconnect();
    }, (at - c.currentTime + 1.5) * 1000);
  }
}

export const audio = new GameAudio();
