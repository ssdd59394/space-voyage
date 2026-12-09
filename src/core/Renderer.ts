import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

/**
 * Replaces NaN/Inf pixels with black and caps extreme HDR values. Without this, a single invalid
 * pixel (which some GPU drivers produce for edge-case math) is smeared by the bloom blur into
 * large black rectangles. The test reads the float's bits, so compilers cannot optimise it away.
 */
const SanitizeShader = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    bool bad(float x){ return (floatBitsToUint(x) & 0x7f800000u) == 0x7f800000u; }
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      if (bad(c.r) || bad(c.g) || bad(c.b)) c.rgb = vec3(0.0);
      gl_FragColor = vec4(clamp(c.rgb, 0.0, 512.0), 1.0);
    }`,
};
import { detectQuality, type Quality } from './quality';

/**
 * WebGL renderer with an HDR (half-float) pipeline:
 * scene -> MSAA HDR target -> bloom -> ACES tone mapping + sRGB (OutputPass) [-> SMAA on low tier].
 */
export class Renderer {
  readonly gl: THREE.WebGLRenderer;
  readonly composer: EffectComposer;
  readonly bloom: UnrealBloomPass;
  readonly quality: Quality;
  private renderPass: RenderPass;
  private shipPass?: RenderPass;
  private pixelRatio = 1;

  constructor(canvas: HTMLCanvasElement, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    this.gl = new THREE.WebGLRenderer({
      canvas,
      antialias: false, // MSAA happens on the composer's HDR target instead
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.quality = detectQuality(this.gl.capabilities.maxTextureSize);
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.localClippingEnabled = true;
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 1.0;

    const size = this.size();
    this.pixelRatio = Math.min(devicePixelRatio, this.quality.maxPixelRatio);
    this.gl.setPixelRatio(this.pixelRatio);
    this.gl.setSize(size.x, size.y, false);

    const target = new THREE.WebGLRenderTarget(size.x * this.pixelRatio, size.y * this.pixelRatio, {
      type: THREE.HalfFloatType,
      samples: this.quality.msaa,
    });
    this.composer = new EffectComposer(this.gl, target);
    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);
    this.composer.addPass(new ShaderPass(SanitizeShader));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.6, 0.35, 0.95);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    if (this.quality.msaa === 0) this.composer.addPass(new SMAAPass());

    window.addEventListener('resize', () => this.resize(camera));
    this.resize(camera);
  }

  private size() {
    return new THREE.Vector2(window.innerWidth, window.innerHeight);
  }

  resize(camera: THREE.PerspectiveCamera) {
    const s = this.size();
    this.pixelRatio = Math.min(devicePixelRatio, this.quality.maxPixelRatio);
    this.gl.setPixelRatio(this.pixelRatio);
    this.gl.setSize(s.x, s.y, false);
    this.composer.setPixelRatio(this.pixelRatio);
    this.composer.setSize(s.x, s.y);
    camera.aspect = s.x / s.y;
    camera.updateProjectionMatrix();
  }

  setCamera(camera: THREE.Camera) {
    this.renderPass.camera = camera;
  }

  /**
   * Second scene drawn over the first after clearing depth (the ship, in its own metre-scale
   * space). Bloom and tone mapping still apply to both.
   */
  addOverlayScene(scene: THREE.Scene, camera: THREE.Camera) {
    const pass = new RenderPass(scene, camera);
    pass.clear = false;
    pass.clearDepth = true;
    this.composer.insertPass(pass, 1);
    this.shipPass = pass;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    return pass;
  }

  set overlayEnabled(v: boolean) {
    if (this.shipPass) this.shipPass.enabled = v;
  }

  render(dt: number, overlay?: { scene: THREE.Scene; camera: THREE.Camera }) {
    this.composer.render(dt);
    if (overlay) {
      // drawn straight onto the final image, after tone mapping (lens effects)
      this.gl.autoClear = false;
      this.gl.setRenderTarget(null);
      this.gl.render(overlay.scene, overlay.camera);
      this.gl.autoClear = true;
    }
  }

  get dpr() {
    return this.pixelRatio;
  }
}
