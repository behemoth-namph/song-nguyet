// Hàm toán "tất định" cho phần mô phỏng.
//
// Khi chơi mạng, mọi máy tự chạy cùng một trận từ cùng hạt giống và cùng chuỗi lệnh, nên kết quả phải
// trùng nhau tới từng bit. Math.sin / cos / atan2 / hypot của mỗi trình duyệt có thể lệch nhau ở bit cuối,
// còn + - * / và Math.sqrt thì luôn giống nhau (IEEE 754). Vì vậy phần sim chỉ dùng các hàm dưới đây.

const PI = Math.PI;
const HALF_PI = PI / 2;
const SQRT3 = Math.sqrt(3);
const TAN_PI_12 = 0.2679491924311227;

export const hypot = (x: number, y: number) => Math.sqrt(x * x + y * y);

// Chuỗi Taylor trên [-π/4, π/4]
function sinK(x: number): number {
  const z = x * x;
  return x * (1 + z * (-1 / 6 + z * (1 / 120 + z * (-1 / 5040 + z * (1 / 362880 + z * (-1 / 39916800 + z * (1 / 6227020800 + z * (-1 / 1307674368000))))))));
}

function cosK(x: number): number {
  const z = x * x;
  return 1 + z * (-1 / 2 + z * (1 / 24 + z * (-1 / 720 + z * (1 / 40320 + z * (-1 / 3628800 + z * (1 / 479001600 + z * (-1 / 87178291200)))))));
}

export function sin(x: number): number {
  const q = Math.round(x / HALF_PI);
  const r = x - q * HALF_PI;
  switch (((q % 4) + 4) % 4) {
    case 0: return sinK(r);
    case 1: return cosK(r);
    case 2: return -sinK(r);
    default: return -cosK(r);
  }
}

export function cos(x: number): number {
  const q = Math.round(x / HALF_PI);
  const r = x - q * HALF_PI;
  switch (((q % 4) + 4) % 4) {
    case 0: return cosK(r);
    case 1: return -sinK(r);
    case 2: return -cosK(r);
    default: return sinK(r);
  }
}

/** atan trên [0, 1]: thu về |z| ≤ tan(π/12) rồi dùng chuỗi luỹ thừa. */
function atanK(z: number): number {
  let add = 0;
  if (z > TAN_PI_12) {
    z = (z * SQRT3 - 1) / (SQRT3 + z);
    add = PI / 6;
  }
  const s = z * z;
  let p = 1 / 25;
  for (let n = 23; n >= 1; n -= 2) p = 1 / n - s * p;
  return add + z * p;
}

export function atan2(y: number, x: number): number {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  if (ax === 0 && ay === 0) return 0;
  let a = ax >= ay ? atanK(ay / ax) : HALF_PI - atanK(ax / ay);
  if (x < 0) a = PI - a;
  return y < 0 ? -a : a;
}
