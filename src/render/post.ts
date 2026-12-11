// Lớp hậu kỳ: quầng sáng (bloom) cho hiệu ứng chiêu thức, chỉnh màu và tối góc, rồi nén dải sáng ra màn hình.
// Tắt được (chất lượng thấp): khi đó cảnh được vẽ thẳng ra màn hình như cũ.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uVignette: { value: 0.3 },
    uSaturation: { value: 1.03 },
    uContrast: { value: 1.04 },
    /** Nhuộm đỏ mép màn hình khi người chơi vừa trúng đòn (0..1). */
    uHurt: { value: 0 },
    /** Làm xám màn hình khi người chơi đang chờ hồi sinh (0..1). */
    uGrey: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uVignette;
    uniform float uSaturation;
    uniform float uContrast;
    uniform float uHurt;
    uniform float uGrey;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb = mix(vec3(l), c.rgb, uSaturation * (1.0 - uGrey * 0.85));
      c.rgb = (c.rgb - 0.18) * uContrast + 0.18;
      vec2 d = vUv - 0.5;
      float v = dot(d, d);
      c.rgb *= 1.0 - uVignette * smoothstep(0.12, 0.62, v);
      c.rgb = mix(c.rgb, vec3(0.75, 0.04, 0.03), uHurt * smoothstep(0.1, 0.5, v) * 0.55);
      gl_FragColor = vec4(max(c.rgb, 0.0), c.a);
    }`,
};

export class PostFx {
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private grade: ShaderPass;
  enabled = true;

  constructor(private gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    const size = gl.getDrawingBufferSize(new THREE.Vector2());
    // Bộ đệm dấu phẩy động để màu vượt quá 1 (HDR) còn nguyên tới bước bloom; khử răng cưa ngay trên bộ đệm.
    const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(gl, target);
    this.composer.addPass(new RenderPass(scene, camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.42, 0.5, 1.0);
    this.composer.addPass(this.bloom);
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    this.composer.addPass(new OutputPass());
  }

  setSize(w: number, h: number, pixelRatio: number) {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(w, h);
  }

  /** `hurt`: 0..1 mức nhuộm đỏ mép màn hình; `grey`: 0..1 mức xám khi đã bị hạ gục. */
  setMood(hurt: number, grey: number) {
    this.grade.uniforms.uHurt.value = hurt;
    this.grade.uniforms.uGrey.value = grey;
  }

  render(scene: THREE.Scene, camera: THREE.Camera, dt: number) {
    if (this.enabled) this.composer.render(dt);
    else this.gl.render(scene, camera);
  }

  dispose() {
    this.composer.dispose();
  }
}
