import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { G, clamp } from '../core/shared.ts';
import type { QualityConfig } from '../core/types.ts';

export interface PostPipeline {
  render(): void;
  resize(w: number, h: number): void;
  dispose(): void;
  readonly enabled: boolean;
}

const DAY_BLOOM_THRESHOLD = 1.05;
const DAY_BLOOM_STRENGTH = 0.16;
const DAY_BLOOM_RADIUS = 0.35;

const NIGHT_BLOOM_THRESHOLD = 0.82;
const NIGHT_BLOOM_STRENGTH = 0.36;
const NIGHT_BLOOM_RADIUS = 0.52;

// Creates the desktop selective bloom pipeline, or a zero-overhead direct render bypass on mobile.
export function createPostPipeline(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  quality: QualityConfig,
): PostPipeline {
  if (quality.tier === 'low') {
    return {
      enabled: false,
      render() {
        renderer.render(scene, camera);
      },
      resize() {},
      dispose() {},
    };
  }

  const size = renderer.getSize(new THREE.Vector2());
  const width = Math.max(1, size.x);
  const height = Math.max(1, size.y);
  const pixelRatio = renderer.getPixelRatio();

  // Half-float MSAA target preserves HDR highlights for selective bloom without jagged edges.
  const renderTarget = new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    samples: 4,
  });

  const composer = new EffectComposer(renderer, renderTarget);
  const renderPass = new RenderPass(scene, camera);
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(width, height),
    DAY_BLOOM_STRENGTH,
    DAY_BLOOM_RADIUS,
    DAY_BLOOM_THRESHOLD,
  );
  const outputPass = new OutputPass();

  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(outputPass);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(width, height);

  let disposed = false;

  return {
    enabled: true,
    render() {
      if (disposed) return;
      const night = clamp(G.uNight.value, 0, 1);
      bloomPass.threshold = DAY_BLOOM_THRESHOLD + (NIGHT_BLOOM_THRESHOLD - DAY_BLOOM_THRESHOLD) * night;
      bloomPass.strength = DAY_BLOOM_STRENGTH + (NIGHT_BLOOM_STRENGTH - DAY_BLOOM_STRENGTH) * night;
      bloomPass.radius = DAY_BLOOM_RADIUS + (NIGHT_BLOOM_RADIUS - DAY_BLOOM_RADIUS) * night;
      composer.render();
    },
    resize(w: number, h: number) {
      if (disposed) return;
      const rw = Math.max(1, Math.floor(w));
      const rh = Math.max(1, Math.floor(h));
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(rw, rh);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      bloomPass.dispose();
      outputPass.dispose();
      renderPass.dispose();
      composer.dispose();
      renderTarget.dispose();
    },
  };
}
