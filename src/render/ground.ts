// Vẽ mặt đất của bản đồ lên một canvas. Canvas này dùng làm texture cho mặt đất 3D
// và làm nền cho bản đồ nhỏ.

import { NavGrid, CELL_ROCK, CELL_TREE } from '../sim/navgrid';
import { MAP_W, MAP_H, LANES, CORE_POS, SPAWN_POS, CAMP_SPOTS, CX, RIVER_HALF_WIDTH, FOUNTAIN_RADIUS } from '../sim/map';
import { Rng } from '../sim/types';
import { TEAM_COLOR_CSS } from './models';

export const GROUND_SCALE = 16; // điểm ảnh trên mỗi đơn vị thế giới

/** Hoành độ hai bờ sông tại tung độ `y` (bờ uốn lượn nhẹ). */
export const riverLeft = (y: number, half: number) => CX - half + Math.sin(y * 0.21) * 0.9 + Math.sin(y * 0.07) * 0.6;
export const riverRight = (y: number, half: number) => CX + half + Math.sin(y * 0.18 + 2) * 0.9 + Math.sin(y * 0.06) * 0.6;

function traceRiver(g: CanvasRenderingContext2D, S: number, half: number) {
  g.beginPath();
  for (let y = 0; y <= MAP_H; y += 1) {
    if (y === 0) g.moveTo(riverLeft(y, half) * S, 0);
    else g.lineTo(riverLeft(y, half) * S, y * S);
  }
  for (let y = MAP_H; y >= 0; y -= 1) g.lineTo(riverRight(y, half) * S, y * S);
  g.closePath();
}

function traceLanes(g: CanvasRenderingContext2D, S: number) {
  for (const lane of LANES[0]) {
    g.beginPath();
    // Kéo dài tới lõi hai bên
    g.moveTo(CORE_POS[0].x * S, CORE_POS[0].y * S);
    for (const p of lane) g.lineTo(p.x * S, p.y * S);
    g.stroke();
  }
}

/**
 * Mặt nạ của mặt nước (trắng = có nước) để lớp nước chuyển động biết vẽ ở đâu: lòng sông, trừ chỗ cầu của ba đường,
 * hố quái lớn và vật cản. Độ phân giải thấp và được làm nhoè nên mép nước mềm (dùng để vẽ bọt sóng ven bờ).
 */
export function paintWaterMask(nav: NavGrid): HTMLCanvasElement {
  const S = 4;
  const cv = document.createElement('canvas');
  cv.width = MAP_W * S;
  cv.height = MAP_H * S;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, cv.width, cv.height);
  traceRiver(g, S, RIVER_HALF_WIDTH - 0.15);
  g.fillStyle = '#fff';
  g.fill();
  g.fillStyle = g.strokeStyle = '#000';
  g.lineCap = 'butt';
  g.lineJoin = 'round';
  g.lineWidth = 9.6 * S;
  traceLanes(g, S);
  for (const camp of CAMP_SPOTS) {
    const epic = camp.type === 'moon_dragon' || camp.type === 'star_tortoise';
    g.beginPath();
    g.arc(camp.pos.x * S, camp.pos.y * S, (epic ? 6.8 : 3.8) * S, 0, Math.PI * 2);
    g.fill();
  }
  for (let y = 0; y < nav.h; y++) {
    for (let x = 0; x < nav.w; x++) {
      if (nav.terrain[y * nav.w + x] === 0) continue;
      g.beginPath();
      g.arc((x + 0.5) * S, (y + 0.5) * S, 1.1 * S, 0, Math.PI * 2);
      g.fill();
    }
  }
  const soft = document.createElement('canvas');
  soft.width = cv.width;
  soft.height = cv.height;
  const sg = soft.getContext('2d')!;
  sg.filter = 'blur(2.5px)'; // trình duyệt không hỗ trợ thì mép nước chỉ cứng hơn một chút
  sg.drawImage(cv, 0, 0);
  return soft;
}

/** Texture vân nhỏ lặp lại được (cỏ, sạn đất), nhân lên mặt đất để nhìn gần không bị nhoè. */
export function paintDetail(size = 256): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d')!;
  const img = g.createImageData(size, size);
  const rng = new Rng(77);
  const lattice = (n: number) => Array.from({ length: n * n }, () => rng.next());
  const layers = [
    { n: 8, a: 0.34, v: lattice(8) },
    { n: 32, a: 0.3, v: lattice(32) },
    { n: 96, a: 0.22, v: lattice(96) },
  ];
  const sm = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let val = 0;
      for (const l of layers) {
        const fx = (x / size) * l.n;
        const fy = (y / size) * l.n;
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const x1 = (x0 + 1) % l.n;
        const y1 = (y0 + 1) % l.n;
        const tx = sm(fx - x0);
        const ty = sm(fy - y0);
        const top = l.v[y0 * l.n + x0] * (1 - tx) + l.v[y0 * l.n + x1] * tx;
        const bot = l.v[y1 * l.n + x0] * (1 - tx) + l.v[y1 * l.n + x1] * tx;
        val += (top * (1 - ty) + bot * ty) * l.a;
      }
      val += rng.next() * 0.14;
      const c = Math.max(0, Math.min(255, Math.round(val * 255)));
      const i = (y * size + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = c;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return cv;
}

export function paintGround(nav: NavGrid): HTMLCanvasElement {
  const S = GROUND_SCALE;
  /** Các số đo tính bằng điểm ảnh bên dưới được viết cho 8 điểm ảnh mỗi đơn vị; nhân `k` để giữ nguyên kích thước thật. */
  const k = S / 8;
  const cv = document.createElement('canvas');
  cv.width = MAP_W * S;
  cv.height = MAP_H * S;
  const g = cv.getContext('2d')!;
  const rng = new Rng(2024);

  // Cỏ nền
  g.fillStyle = '#41703c';
  g.fillRect(0, 0, cv.width, cv.height);
  for (let i = 0; i < 2600; i++) {
    const x = rng.next() * cv.width;
    const y = rng.next() * cv.height;
    const r = rng.range(8, 46) * k;
    g.fillStyle = rng.next() < 0.5 ? 'rgba(88,140,72,0.10)' : 'rgba(34,74,44,0.10)';
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  // Mảng cỏ đậm nhạt cỡ lớn để thảm cỏ không đều một màu
  for (let i = 0; i < 70; i++) {
    const x = rng.next() * cv.width;
    const y = rng.next() * cv.height;
    const r = rng.range(9, 26) * S;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    const tone = rng.next() < 0.5 ? '112,160,70' : '22,62,44';
    grad.addColorStop(0, `rgba(${tone},0.2)`);
    grad.addColorStop(1, `rgba(${tone},0)`);
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // Ngọn cỏ: nét ngắn sáng / tối
  g.lineCap = 'round';
  for (let i = 0; i < 16000; i++) {
    const x = rng.next() * cv.width;
    const y = rng.next() * cv.height;
    const len = rng.range(0.18, 0.42) * S;
    g.strokeStyle = rng.next() < 0.55 ? 'rgba(128,178,84,0.32)' : 'rgba(24,58,34,0.34)';
    g.lineWidth = rng.range(0.05, 0.09) * S;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + rng.range(-0.12, 0.12) * S, y - len);
    g.stroke();
  }
  // Hoa dại lấm tấm
  const petals = ['rgba(255,250,224,0.85)', 'rgba(255,224,120,0.85)', 'rgba(214,190,255,0.8)', 'rgba(255,170,170,0.8)'];
  for (let i = 0; i < 900; i++) {
    const cx = rng.next() * cv.width;
    const cy = rng.next() * cv.height;
    g.fillStyle = petals[Math.floor(rng.next() * petals.length)];
    for (let j = 0; j < 3; j++) {
      g.beginPath();
      g.arc(cx + rng.range(-0.5, 0.5) * S, cy + rng.range(-0.5, 0.5) * S, rng.range(0.05, 0.09) * S, 0, Math.PI * 2);
      g.fill();
    }
  }

  // Sông: bờ bùn, lòng sông (lớp nước chuyển động vẽ đè lên ở scene.ts), đá cuội dưới đáy
  traceRiver(g, S, RIVER_HALF_WIDTH + 1.4);
  g.fillStyle = '#5f7a4c';
  g.fill();
  traceRiver(g, S, RIVER_HALF_WIDTH + 0.6);
  g.fillStyle = '#8a8362';
  g.fill();
  traceRiver(g, S, RIVER_HALF_WIDTH);
  g.fillStyle = '#2a6b84';
  g.fill();
  traceRiver(g, S, RIVER_HALF_WIDTH - 1.8);
  g.fillStyle = 'rgba(40,120,150,0.6)';
  g.fill();
  for (let i = 0; i < 700; i++) {
    const y = rng.next() * MAP_H;
    const x = CX + rng.range(-RIVER_HALF_WIDTH + 0.4, RIVER_HALF_WIDTH - 0.4);
    g.fillStyle = rng.next() < 0.5 ? 'rgba(20,60,78,0.35)' : 'rgba(120,170,170,0.22)';
    g.beginPath();
    g.ellipse(x * S, y * S, rng.range(0.15, 0.5) * S, rng.range(0.12, 0.32) * S, rng.next() * 3, 0, Math.PI * 2);
    g.fill();
  }

  // Đường đi
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const strokeLanes = (width: number, style: string) => {
    g.strokeStyle = style;
    g.lineWidth = width * S;
    traceLanes(g, S);
  };
  /** Một điểm ngẫu nhiên dọc theo một trong ba đường, lệch ngang tối đa `spread`. */
  const onLane = (spread: number) => {
    const lane = LANES[0][Math.floor(rng.next() * 3)];
    const i = Math.floor(rng.next() * (lane.length - 1));
    const t = rng.next();
    return { x: lane[i].x + (lane[i + 1].x - lane[i].x) * t + rng.range(-spread, spread), y: lane[i].y + (lane[i + 1].y - lane[i].y) * t + rng.range(-spread, spread) };
  };
  strokeLanes(10.5, 'rgba(60,52,36,0.55)');
  strokeLanes(9, '#8d7653');
  strokeLanes(6.5, '#a38b63');
  strokeLanes(2.6, 'rgba(120,100,70,0.16)'); // lối mòn sẫm hơn ở giữa
  for (let i = 0; i < 1400; i++) {
    const p = onLane(3.6);
    g.fillStyle = rng.next() < 0.5 ? 'rgba(70,58,40,0.22)' : 'rgba(196,172,128,0.22)';
    g.beginPath();
    g.arc(p.x * S, p.y * S, rng.range(1.5, 5) * k, 0, Math.PI * 2);
    g.fill();
  }
  // Sỏi và đá lát lổn nhổn trên mặt đường
  for (let i = 0; i < 5200; i++) {
    const p = onLane(4.1);
    const light = rng.next() < 0.5;
    g.fillStyle = light ? 'rgba(206,186,146,0.34)' : 'rgba(84,70,50,0.3)';
    g.beginPath();
    g.ellipse(p.x * S, p.y * S, rng.range(0.08, 0.3) * S, rng.range(0.06, 0.2) * S, rng.next() * 3, 0, Math.PI * 2);
    g.fill();
  }
  // Cỏ lấn vào mép đường cho mép bớt thẳng băng
  for (let i = 0; i < 2600; i++) {
    const lane = LANES[0][Math.floor(rng.next() * 3)];
    const j = Math.floor(rng.next() * (lane.length - 1));
    const t = rng.next();
    const dx = lane[j + 1].x - lane[j].x;
    const dy = lane[j + 1].y - lane[j].y;
    const len = Math.hypot(dx, dy) || 1;
    const off = (rng.next() < 0.5 ? -1 : 1) * rng.range(4.1, 5.2);
    const x = lane[j].x + dx * t - (dy / len) * off;
    const y = lane[j].y + dy * t + (dx / len) * off;
    g.fillStyle = rng.next() < 0.5 ? 'rgba(62,108,56,0.75)' : 'rgba(78,124,62,0.6)';
    g.beginPath();
    g.arc(x * S, y * S, rng.range(0.25, 0.75) * S, 0, Math.PI * 2);
    g.fill();
  }
  // Cầu gỗ ở chỗ ba đường băng qua sông
  g.save();
  g.beginPath();
  g.rect((CX - RIVER_HALF_WIDTH - 1.1) * S, 0, (RIVER_HALF_WIDTH * 2 + 2.2) * S, cv.height);
  g.clip();
  g.lineCap = 'butt';
  strokeLanes(10.2, '#3d2a1a');
  strokeLanes(9.3, '#8a6742');
  g.setLineDash([0.1 * S, 0.8 * S]);
  strokeLanes(9.3, 'rgba(50,32,18,0.75)');
  g.setLineDash([0.45 * S, 0.45 * S]);
  strokeLanes(9.3, 'rgba(160,124,84,0.16)');
  g.setLineDash([]);
  g.restore();
  g.lineCap = 'round';

  // Căn cứ
  for (const team of [0, 1]) {
    const c = CORE_POS[team];
    const sp = SPAWN_POS[team];
    const grad = g.createRadialGradient(c.x * S, c.y * S, 2 * S, c.x * S, c.y * S, 22 * S);
    grad.addColorStop(0, '#9c9aa6');
    grad.addColorStop(0.75, 'rgba(126,124,138,0.85)');
    grad.addColorStop(1, 'rgba(126,124,138,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(c.x * S, c.y * S, 22 * S, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(40,40,52,0.25)';
    g.lineWidth = 1.5 * k;
    // Nền lát đá: các vòng tròn đồng tâm và đường nan quạt
    for (let a = 0; a < 24; a++) {
      const ang = (a / 24) * Math.PI * 2;
      g.beginPath();
      g.moveTo((c.x + Math.cos(ang) * 4) * S, (c.y + Math.sin(ang) * 4) * S);
      g.lineTo((c.x + Math.cos(ang) * 18) * S, (c.y + Math.sin(ang) * 18) * S);
      g.stroke();
    }
    for (let r = 4; r <= 18; r += 3.5) {
      g.beginPath();
      g.arc(c.x * S, c.y * S, r * S, 0, Math.PI * 2);
      g.stroke();
    }
    // Đài phun (điểm hồi sinh)
    g.fillStyle = team === 0 ? '#2c4f86' : '#863232';
    g.beginPath();
    g.arc(sp.x * S, sp.y * S, FOUNTAIN_RADIUS * S, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = TEAM_COLOR_CSS[team];
    g.lineWidth = 0.5 * S;
    g.stroke();
    g.fillStyle = 'rgba(255,255,255,0.18)';
    g.beginPath();
    g.arc(sp.x * S, sp.y * S, 3 * S, 0, Math.PI * 2);
    g.fill();
  }

  // Bãi quái
  for (const camp of CAMP_SPOTS) {
    const epic = camp.type === 'moon_dragon' || camp.type === 'star_tortoise';
    const r = epic ? 6.5 : 3.6;
    g.fillStyle = epic ? 'rgba(40,36,62,0.75)' : 'rgba(58,48,36,0.6)';
    g.beginPath();
    g.arc(camp.pos.x * S, camp.pos.y * S, r * S, 0, Math.PI * 2);
    g.fill();
    if (epic) {
      g.strokeStyle = camp.type === 'moon_dragon' ? 'rgba(190,160,255,0.8)' : 'rgba(255,236,150,0.8)';
      g.lineWidth = 0.35 * S;
      g.stroke();
    }
  }

  // Nền rừng và nền đá dưới vật cản
  for (let y = 0; y < nav.h; y++) {
    for (let x = 0; x < nav.w; x++) {
      const t = nav.terrain[y * nav.w + x];
      if (t === 0) continue;
      g.fillStyle = t === CELL_TREE ? 'rgba(26,56,34,0.9)' : t === CELL_ROCK ? 'rgba(84,84,94,0.9)' : '#000';
      g.beginPath();
      g.arc((x + 0.5) * S, (y + 0.5) * S, 0.95 * S, 0, Math.PI * 2);
      g.fill();
    }
  }
  return cv;
}
