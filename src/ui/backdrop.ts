// Phông nền của các màn hình ngoài trận: trời đêm Thung Lũng Song Nguyệt với sao, sương và những dãy núi đá vôi.
// Vẽ bằng SVG sinh từ một hạt giống cố định nên lần nào mở cũng giống nhau.

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const W = 1600;
const H = 900;

/**
 * Một dãy núi đá vôi: nền đồi thoai thoải, trên đó nhô lên vài tháp đá sườn dốc đỉnh bằng, cao thấp và to nhỏ khác nhau.
 * `towers` = số tháp, `width` = bề ngang trung bình của một tháp.
 */
function ridge(seed: number, base: number, amp: number, towers: number, width: number): string {
  const r = rng(seed);
  const ph = [r() * 6.28, r() * 6.28, r() * 6.28];
  const ts = Array.from({ length: towers }, () => ({ x: r() * (W + 200) - 100, w: width * (0.45 + r() * 0.9), h: amp * (0.3 + r() * 0.7), k: r() * 6.28 }));
  let d = `M-20,${H}`;
  for (let x = -20; x <= W + 20; x += 5) {
    const hills = Math.sin(x * 0.004 + ph[0]) * amp * 0.1 + Math.sin(x * 0.011 + ph[1]) * amp * 0.06 + Math.sin(x * 0.031 + ph[2]) * amp * 0.02;
    let peak = 0;
    for (const t of ts) {
      const q = (x - t.x) / t.w;
      const q2 = q * q;
      // Sườn dốc, đỉnh hơi lệch và gồ ghề
      peak = Math.max(peak, Math.exp(-q2 * q2) * t.h * (1 + 0.07 * Math.sin(x * 0.06 + t.k) + 0.12 * q));
    }
    d += ` L${x},${(base - hills - peak).toFixed(1)}`;
  }
  return d + ` L${W + 20},${H} Z`;
}

function stars(): string {
  const r = rng(20261211);
  let out = '';
  for (let i = 0; i < 150; i++) {
    const x = r() * W;
    const y = r() ** 1.5 * H * 0.72;
    const big = r() < 0.1;
    const size = big ? 1.3 + r() * 1.1 : 0.45 + r() * 0.7;
    const o = big ? 0.9 : 0.25 + r() * 0.5;
    // Chỉ vài ngôi sao lớn nhấp nháy, phần còn lại đứng yên
    const tw = big && i % 2 === 0 ? ` class="tw" style="animation-delay:-${(r() * 6).toFixed(1)}s"` : '';
    out += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${size.toFixed(2)}" opacity="${o.toFixed(2)}"${tw}/>`;
  }
  return out;
}

/** Tạo phông nền (một phần tử phủ kín phần tử cha). */
export function createBackdrop(): HTMLElement {
  const el = document.createElement('div');
  el.className = 'backdrop';
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMax slice">
      <defs>
        <linearGradient id="bd-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#05060f"/><stop offset=".45" stop-color="#0d1030"/><stop offset=".78" stop-color="#231c4a"/><stop offset="1" stop-color="#3a2a55"/>
        </linearGradient>
        <radialGradient id="bd-glow" cx=".72" cy=".34" r=".6">
          <stop offset="0" stop-color="#f0c869" stop-opacity=".2"/><stop offset=".4" stop-color="#7f9fe0" stop-opacity=".1"/><stop offset="1" stop-color="#0d1030" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="bd-mist" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#8fa8e8" stop-opacity="0"/><stop offset=".6" stop-color="#8fa8e8" stop-opacity=".16"/><stop offset="1" stop-color="#8fa8e8" stop-opacity="0"/>
        </linearGradient>
        <linearGradient id="bd-fade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#070812" stop-opacity="0"/><stop offset="1" stop-color="#070812" stop-opacity=".9"/>
        </linearGradient>
      </defs>
      <rect width="${W}" height="${H}" fill="url(#bd-sky)"/>
      <rect width="${W}" height="${H}" fill="url(#bd-glow)"/>
      <g fill="#fff">${stars()}</g>
      <path d="${ridge(11, 705, 150, 15, 46)}" fill="#33326a" opacity=".55"/>
      <rect y="560" width="${W}" height="200" fill="url(#bd-mist)"/>
      <path d="${ridge(23, 770, 190, 11, 66)}" fill="#1e1e48"/>
      <rect y="640" width="${W}" height="200" fill="url(#bd-mist)"/>
      <path d="${ridge(37, 845, 170, 8, 95)}" fill="#111230"/>
      <path d="${ridge(53, 905, 110, 6, 150)}" fill="#090a18"/>
      <rect y="700" width="${W}" height="200" fill="url(#bd-fade)"/>
    </svg>`;
  return el;
}

/** Hai vầng trăng (vàng và ngọc trai) — đặt sau lưng tướng trên sân khấu, hoặc dùng làm huy hiệu nhỏ. */
export function moonsHtml(cls = ''): string {
  return `<div class="moons${cls ? ' ' + cls : ''}" aria-hidden="true"><i class="gold"></i><i class="pearl"></i></div>`;
}

/** Chữ hiệu của game kèm huy hiệu hai vầng trăng. */
export function brandHtml(): string {
  return `<div class="brand">${moonsHtml('mark')}<span>Song Nguyệt</span></div>`;
}
