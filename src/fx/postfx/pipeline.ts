import { renderScale, softwareRenderer } from "../../render/software";
import * as THREE from "three";
import { BloomPass } from "./bloom";
import { DofPass } from "./dof";
import { EmitterBoost } from "./emitters";
import { estimateFocus } from "./focus";
import { drawingSize, FullscreenPass, makeColorTarget, makeHdrTarget, makeShader, resizeTarget } from "./gpu";
import { GradePass } from "./grading";
import { finiteOr } from "./math";
import { MotionBlurPass, motionBudget } from "./motionblur";
import { SsrPass, ssrStrength } from "./ssr";
import { VolumePass } from "./volumetrics";
import {
  qualityBudget,
  type DofMode,
  type FxContext,
  type FxState,
  type GradeLook,
  type PostfxStats,
  type PostfxToggles,
  type Quality,
} from "./types";

const STRETCH_FRAG = /* glsl */ `
uniform sampler2D tColor;
varying vec2 vUv;
void main() {
  gl_FragColor = texture2D(tColor, vUv);
}
`;

export class PostfxPipeline {
  private readonly ssr = new SsrPass();
  private ssrActive = false;
  readonly bloom: BloomPass;
  readonly grade: GradePass;
  readonly dof: DofPass;
  private readonly motion = new MotionBlurPass();
  readonly volume: VolumePass;
  private readonly emitters = new EmitterBoost();
  private ctx: FxContext;
  private quality: Quality;
  private toggles: PostfxToggles;
  private hdr: THREE.WebGLRenderTarget;
  private ping: THREE.WebGLRenderTarget;
  private pong: THREE.WebGLRenderTarget;
  private width = 1;
  private height = 1;
  private lastState: FxState = {
    timeOfDay: "day",
    weather: "dry",
    wetness: 0,
    cameraMode: "chase",
    speedKmh: 0,
    inReplay: false,
    inMenu: true,
  };
  private lastFrameMs = 0;
  private lastCameraMode = "chase";
  private lastCinematic = true;
  private readonly lastCameraPosition = new THREE.Vector3();
  private frameDt = 1 / 60;
  private graded: THREE.WebGLRenderTarget | null = null;
  private stretch: { pass: FullscreenPass; material: THREE.ShaderMaterial } | null = null;
  private cameraPrimed = false;
  private disposed = false;
  private previousToneMapping: THREE.ToneMapping;
  private previousExposure: number;

  constructor(ctx: FxContext, toggles: PostfxToggles) {
    this.ctx = ctx;
    this.quality = ctx.quality;
    this.toggles = { ...toggles };
    this.bloom = new BloomPass(this.quality);
    this.grade = new GradePass(this.quality);
    this.dof = new DofPass(this.quality);
    this.volume = new VolumePass(this.quality);
    const size = drawingSize(ctx.renderer);
    this.width = size.width;
    this.height = size.height;
    const samples = this.sampleCount();
    this.hdr = makeHdrTarget(this.width, this.height, { depth: true, samples });
    this.ping = makeColorTarget(this.width, this.height);
    this.pong = makeColorTarget(this.width, this.height);
    this.previousToneMapping = ctx.renderer.toneMapping;
    this.previousExposure = ctx.renderer.toneMappingExposure;
    ctx.renderer.toneMapping = THREE.NoToneMapping;
    this.bloom.resize(this.width, this.height);
    this.grade.resize(this.width, this.height);
    this.dof.resize(this.width, this.height);
    this.volume.resize(this.width, this.height);
    this.emitters.attach(ctx.scene, ctx.city);
    this.applyToggles();
  }

  rebind(ctx: FxContext): void {
    this.motion.reset();
    this.ctx = ctx;
    this.quality = ctx.quality;
    ctx.renderer.toneMapping = THREE.NoToneMapping;
    this.emitters.attach(ctx.scene, ctx.city);
    this.resizeFromRenderer();
  }

  setToggles(toggles: PostfxToggles): void {
    this.toggles = { ...toggles };
    this.applyToggles();
  }

  setLook(look: GradeLook): void {
    this.toggles.look = look;
    this.grade.setLook(look);
  }

  setDofMode(mode: DofMode): void {
    this.toggles.dofMode = mode;
    this.dof.setMode(mode);
  }

  setQuality(quality: Quality): void {
    this.quality = quality;
    this.bloom.setQuality(quality);
    this.grade.setQuality(quality);
    this.dof.setQuality(quality);
    this.volume.setQuality(quality);
    this.rebuildHdr();
  }

  update(dt: number, state: FxState): void {
    if (!["day", "morning", "dusk", "blueHour", "night"].includes(state.timeOfDay)) {
      state = { ...state, timeOfDay: "day" };
    }
    this.lastState = state;
    this.frameDt = finiteOr(dt, 0);
    this.emitters.update(state.timeOfDay, state.weather, this.ctx.camera.position);
    this.bloom.setConditions(state.timeOfDay, state.weather);
    const preset = this.toggles.look === "film" ? this.toggles.filmPreset : "auto";
    if (preset === "auto") this.grade.setConditions(state.timeOfDay, state.weather);
    else if (preset === "rain" || preset === "snow") this.grade.setConditions(state.timeOfDay, preset);
    else this.grade.setConditions(preset, "dry", state.timeOfDay);
    this.volume.setConditions(state.timeOfDay, state.weather, state.wetness);
    const cinematic = state.inReplay || state.inMenu;
    const driving = !cinematic;
    const closeCamera = state.cameraMode === "hood" || state.cameraMode === "cockpit" || state.cameraMode === "bumper";
    const focus = this.estimateFocus();
    this.dof.setUsage(driving, cinematic || this.toggles.dofMode === "cinematic", closeCamera, focus.scenic);
    this.dof.setMode(this.toggles.dofMode);
    const cameraJump = this.cameraPrimed ? this.ctx.camera.position.distanceTo(this.lastCameraPosition) : 0;
    const cut =
      state.cameraMode !== this.lastCameraMode ||
      cinematic !== this.lastCinematic ||
      cameraJump > 3.5 ||
      Math.abs(focus.distance - this.dof.focusDistance) > 8;
    this.dof.setFocus(focus.distance, finiteOr(dt, 0), cut);
    this.lastCameraMode = state.cameraMode;
    this.lastCinematic = cinematic;
    this.lastCameraPosition.copy(this.ctx.camera.position);
    this.cameraPrimed = true;
  }

  resize(width: number, height: number): void {
    const pixelRatio = this.ctx.renderer.getPixelRatio() * renderScale(this.ctx.renderer);
    this.motion.reset();
    this.width = Math.max(1, Math.floor(width * pixelRatio));
    this.height = Math.max(1, Math.floor(height * pixelRatio));
    this.hdr.setSize(this.width, this.height);
    resizeTarget(this.ping, this.width, this.height);
    resizeTarget(this.pong, this.width, this.height);
    this.bloom.resize(this.width, this.height);
    this.grade.resize(this.width, this.height);
    this.dof.resize(this.width, this.height);
    this.volume.resize(this.width, this.height);
  }


  render(): void {
    if (this.disposed) return;
    const t0 = performance.now();
    const { renderer, scene, camera, sun } = this.ctx;
    this.resizeFromRenderer();
    const previousTarget = renderer.getRenderTarget();
    const previousAutoClear = renderer.autoClear;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setRenderTarget(this.hdr);
    renderer.autoClear = true;
    renderer.render(scene, camera);
    renderer.autoClear = previousAutoClear;

    let input: THREE.Texture = this.hdr.texture;
    const depth = this.hdr.depthTexture;
    this.ssrActive = false;
    if (!depth) {
      this.present(input);
      renderer.setRenderTarget(previousTarget);
      this.lastFrameMs = performance.now() - t0;
      return;
    }

    const strength = ssrStrength(this.lastState.wetness, camera.position.y, this.lastState.weather);
    if (this.toggles.ssr && strength > 0) {
      this.ssr.apply(renderer, input, depth, camera, this.pong, this.quality, strength);
      input = this.pong.texture;
      this.ssrActive = true;
    }
    this.volume.apply(renderer, input, depth, camera, scene, sun, this.ping);
    input = this.ping.texture;
    this.dof.apply(renderer, input, depth, camera, this.pong);
    const blurred = this.motion.apply(renderer, this.pong, depth, camera, this.ping,
      this.quality, this.toggles, this.lastState, this.frameDt);
    const bloomTarget = blurred ? this.pong : this.ping;
    this.bloom.apply(renderer, blurred ? this.ping.texture : this.pong.texture, bloomTarget);
    input = bloomTarget.texture;
    this.present(input);
    renderer.setRenderTarget(previousTarget);
    this.lastFrameMs = performance.now() - t0;
  }

  // Grading every window pixel buys nothing when the picture was drawn smaller, so it is graded
  // at its own size and then stretched.
  private present(input: THREE.Texture): void {
    const { renderer } = this.ctx;
    if (renderScale(renderer) >= 1) {
      this.grade.apply(renderer, input, null, this.frameDt);
      return;
    }
    this.graded ??= makeColorTarget(this.width, this.height, THREE.UnsignedByteType);
    this.stretch ??= { pass: new FullscreenPass(), material: makeShader(STRETCH_FRAG, { tColor: { value: null } }) };
    resizeTarget(this.graded, this.width, this.height);
    this.grade.apply(renderer, input, this.graded, this.frameDt);
    this.stretch.material.uniforms.tColor!.value = this.graded.texture;
    this.stretch.pass.draw(renderer, this.stretch.material, null);
  }

  stats(): PostfxStats {
    const film = this.toggles.grading && this.toggles.look === "film" && this.quality !== "low";
    return {
      enabled: true,
      quality: this.quality,
      ssr: this.toggles.ssr,
      ssrActive: this.ssrActive,
      ssrSteps: qualityBudget(this.quality).ssrSteps,
      ssrScale: qualityBudget(this.quality).ssrScale,
      bloom: this.toggles.bloom,
      grading: this.toggles.grading,
      filmPreset: this.toggles.filmPreset,
      grain: film && this.toggles.grain,
      vignette: film && this.toggles.vignette,
      dof: this.toggles.dof,
      volumetrics: this.toggles.volumetrics,
      motionBlur: this.toggles.motionBlur,
      shutterAngle: this.toggles.shutterAngle,
      motionBlurStrength: this.motion.strength,
      motionBlurScale: motionBudget(this.quality).scale,
      motionBlurTaps: motionBudget(this.quality).taps,
      look: this.toggles.look,
      dofMode: this.toggles.dofMode,
      exposure: this.grade.exposure,
      focusDistance: this.dof.focusDistance,
      bloomMips: this.bloom.mipCount,
      volumeSteps: this.volume.steps,
      lastFrameMs: this.lastFrameMs,
      hdr: this.hdr.texture.type === THREE.HalfFloatType,
      samples: this.hdr.samples,
      width: this.width,
      height: this.height,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.emitters.dispose();
    this.ssr.dispose();
    this.bloom.dispose();
    this.grade.dispose();
    this.graded?.dispose();
    this.stretch?.pass.dispose();
    this.stretch?.material.dispose();
    this.dof.dispose();
    this.motion.dispose();
    this.volume.dispose();
    delete this.ctx.scene.userData.haze;
    this.hdr.dispose();
    this.ping.dispose();
    this.pong.dispose();
    this.ctx.renderer.toneMapping = this.previousToneMapping;
    this.ctx.renderer.toneMappingExposure = this.previousExposure;
  }

  private applyToggles(): void {
    this.bloom.enabled = this.toggles.bloom;
    this.grade.enabled = this.toggles.grading;
    this.grade.grain = this.toggles.grain;
    this.grade.vignette = this.toggles.vignette;
    this.dof.enabled = this.toggles.dof;
    this.volume.enabled = this.toggles.volumetrics;
    this.grade.setLook(this.toggles.look);
    this.dof.setMode(this.toggles.dofMode);
  }

  private sampleCount(): number {
    if (softwareRenderer(this.ctx.renderer)) return 0;
    const want = qualityBudget(this.quality).samples;
    const max = this.ctx.renderer.capabilities.maxSamples ?? 0;
    const canvasAA = this.ctx.renderer.getContext().getContextAttributes()?.antialias === true;
    if (!canvasAA && this.quality === "low") return 0;
    return Math.min(want, max);
  }

  private rebuildHdr(): void {
    this.hdr.dispose();
    this.hdr = makeHdrTarget(this.width, this.height, { depth: true, samples: this.sampleCount() });
    this.resize(this.ctx.renderer.domElement.clientWidth, this.ctx.renderer.domElement.clientHeight);
  }

  private resizeFromRenderer(): void {
    const size = drawingSize(this.ctx.renderer);
    if (size.width !== this.width || size.height !== this.height) {
      this.motion.reset();
      this.width = size.width;
      this.height = size.height;
      this.hdr.setSize(this.width, this.height);
      resizeTarget(this.ping, this.width, this.height);
      resizeTarget(this.pong, this.width, this.height);
      this.bloom.resize(this.width, this.height);
      this.grade.resize(this.width, this.height);
      this.dof.resize(this.width, this.height);
      this.volume.resize(this.width, this.height);
    }
  }

  private estimateFocus(): { distance: number; scenic: boolean } {
    return estimateFocus(this.ctx.scene, this.ctx.camera, {
      cameraMode: this.lastState.cameraMode,
      inMenu: this.lastState.inMenu,
      inReplay: this.lastState.inReplay,
    });
  }
}
