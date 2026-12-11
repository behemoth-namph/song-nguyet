// Mặt nước sông: một tấm phẳng nằm thấp hơn mặt đất, trong suốt dần về phía bờ nên thấy được lòng sông bên dưới.
// Màu đổi theo độ sâu (đọc từ lưới độ cao của địa hình), có vân sáng chuyển động, ánh nắng lấp lánh và bọt ở mép nước.

import * as THREE from 'three';
import { MAP_H, CX, RIVER_HALF_WIDTH } from '../sim/map';
import { Terrain, WATER_Y, TERRAIN_PAD } from './terrain';

export function buildWater(terrain: Terrain, sunDir: THREE.Vector3): { mesh: THREE.Mesh; material: THREE.ShaderMaterial } {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uHeight: { value: terrain.heightTex },
      uRect: { value: terrain.rect },
      uHeightMin: { value: terrain.heightMin },
      uHeightRange: { value: terrain.heightRange },
      uWaterY: { value: WATER_Y },
      uTime: { value: 0 },
      uSunDir: { value: sunDir },
    },
    vertexShader: WATER_VERT,
    fragmentShader: WATER_FRAG,
    transparent: true,
    depthWrite: false,
  });
  const w = RIVER_HALF_WIDTH * 2 + 10;
  const len = MAP_H + TERRAIN_PAD * 2;
  const geo = new THREE.PlaneGeometry(w, len).rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(CX, WATER_Y, MAP_H / 2);
  mesh.renderOrder = 1;
  return { mesh, material };
}

const WATER_VERT = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const WATER_FRAG = /* glsl */ `
uniform sampler2D uHeight;
uniform vec4 uRect;
uniform float uHeightMin;
uniform float uHeightRange;
uniform float uWaterY;
uniform float uTime;
uniform vec3 uSunDir;
varying vec3 vWorld;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec2 hash2(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// Khoảng cách tới điểm gần nhất của một lưới điểm trôi chậm: mép các ô tạo thành mạng vân sáng.
float cellDist(vec2 p, float t) {
  vec2 i = floor(p), f = fract(p);
  float d = 1.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 o = hash2(i + g);
      o = 0.5 + 0.42 * sin(t + 6.2831 * o);
      d = min(d, length(g + o - f));
    }
  }
  return d;
}
float bedAt(vec2 xz) {
  return texture2D(uHeight, (xz - uRect.xy) * uRect.zw).r * uHeightRange + uHeightMin;
}

void main() {
  vec2 w = vWorld.xz;
  float t = uTime;
  float depth = uWaterY - bedAt(w);
  if (depth < -0.05) discard;
  float dn = clamp(depth / 0.42, 0.0, 1.0);

  // Gợn sóng: hai lớp nhiễu trôi xuôi dòng, lấy độ dốc làm pháp tuyến
  vec2 flow = vec2(0.0, -t * 0.55);
  float e = 0.12;
  vec2 q1 = w * vec2(0.9, 0.55) + flow;
  vec2 q2 = w * vec2(1.9, 1.3) + flow * 1.7 + vec2(t * 0.12, 0.0) + 5.1;
  float h0 = noise(q1) * 0.65 + noise(q2) * 0.35;
  float hx = noise(q1 + vec2(e, 0.0)) * 0.65 + noise(q2 + vec2(e, 0.0)) * 0.35;
  float hz = noise(q1 + vec2(0.0, e)) * 0.65 + noise(q2 + vec2(0.0, e)) * 0.35;
  vec3 n = normalize(vec3(-(hx - h0) * 2.2, 1.0, -(hz - h0) * 2.2));

  vec3 shallow = vec3(0.15, 0.54, 0.50);
  vec3 mid = vec3(0.03, 0.36, 0.43);
  vec3 deep = vec3(0.012, 0.21, 0.32);
  vec3 col = mix(shallow, mid, smoothstep(0.0, 0.55, dn));
  col = mix(col, deep, smoothstep(0.5, 1.0, dn));
  col *= 0.86 + 0.28 * h0;

  // Mạng vân sáng dưới nước
  vec2 cp = w * vec2(1.25, 1.0) + n.xz * 0.9 + flow * 0.35;
  float c1 = cellDist(cp, t * 0.9);
  float c2 = cellDist(cp * 1.9 + 3.7, t * 1.2);
  float caust = pow(smoothstep(0.42, 0.78, c1), 3.0) * 0.6 + pow(smoothstep(0.45, 0.8, c2), 3.0) * 0.3;
  col += caust * vec3(0.13, 0.24, 0.21) * (0.3 + 0.7 * dn);

  // Phản chiếu trời và nắng
  vec3 V = normalize(cameraPosition - vWorld);
  float fres = pow(1.0 - max(dot(n, V), 0.0), 3.0);
  col = mix(col, vec3(0.70, 0.86, 0.92), fres * 0.55);
  vec3 H = normalize(normalize(uSunDir) + V);
  col += pow(max(dot(n, H), 0.0), 140.0) * vec3(1.6, 1.4, 1.0);

  // Bọt: viền mép nước và các vệt bọt trôi sát bờ
  float edge = 1.0 - smoothstep(0.0, 0.045, depth);
  float band = smoothstep(0.22, 0.03, depth);
  float fn = noise(w * 2.3 + flow * 2.0) * 0.6 + noise(w * 5.1 - flow) * 0.4;
  float lap = 0.5 + 0.5 * sin(depth * 46.0 - t * 2.2 + fn * 5.0);
  float foam = clamp(edge * smoothstep(0.25, 0.7, fn) + band * smoothstep(0.6, 0.9, fn * 0.7 + lap * 0.45), 0.0, 1.0);
  col = mix(col, vec3(0.92, 0.97, 0.96), foam * 0.85);

  float alpha = smoothstep(-0.05, 0.03, depth) * mix(0.5, 0.93, smoothstep(0.0, 0.8, dn));
  alpha = max(alpha, foam * 0.9 * smoothstep(-0.05, 0.0, depth));
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
