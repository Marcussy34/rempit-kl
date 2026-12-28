/// <reference types="vite/client" />
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { G, QUALITY, clamp } from '../core/shared.ts';
import type { QualityConfig, QualityTier } from '../core/types.ts';

export type Vec3Tuple = [number, number, number];

export interface Stage {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  quality: QualityConfig;
  hour: number;
  rain: number;
  onTick(fn: (dt: number, elapsed: number) => void): void;
  setCam(pos: Vec3Tuple, target: Vec3Tuple, fov?: number): void;
}

export type DemoFn = (stage: Stage) => void | Promise<void>;

export interface GalleryHandle {
  ready: boolean;
  error?: string;
  setCam(pos: Vec3Tuple, target: Vec3Tuple, fov?: number): void;
  stats(): { drawCalls: number; triangles: number };
  step(dt?: number): void;
}

declare global {
  interface Window {
    __gallery?: GalleryHandle;
  }
}

const demoRegistry = new Map<string, DemoFn>();
const demoLoaders = import.meta.glob('./demos/*.ts');

export function registerDemo(name: string, fn: DemoFn): void {
  demoRegistry.set(name, fn);
}

function parseParams(): { demo: string; tier: QualityTier; hour: number; rain: number } {
  const params = new URLSearchParams(window.location.search);
  const demo = params.get('d') || 'hello';
  const tier: QualityTier = params.get('q') === 'low' ? 'low' : 'high';
  const rawHour = Number(params.get('hour'));
  const hour = Number.isFinite(rawHour) && params.has('hour') ? clamp(rawHour, 0, 24) : 16.5;
  const rawRain = Number(params.get('rain'));
  const rain = Number.isFinite(rawRain) && params.has('rain') ? clamp(rawRain, 0, 1) : 0;
  return { demo, tier, hour, rain };
}

function computeNightFactor(hour: number): number {
  if (hour >= 7 && hour <= 17.5) return 0;
  if (hour > 17.5 && hour < 20) return clamp((hour - 17.5) / 2.5, 0, 1);
  if (hour > 5 && hour < 7) return clamp((7 - hour) / 2, 0, 1);
  return 1;
}

function computeSunDir(hour: number): THREE.Vector3 {
  // Equatorial KL solar arc from east (+x) to west (-x) with dusk glow around 18.75.
  const t = ((hour - 6) / 12) * Math.PI;
  const elev = Math.sin(t);
  const x = Math.cos(t) * 0.9;
  const y = elev >= 0 ? Math.max(0.08, elev * 0.92) : -Math.max(0.18, -elev * 0.8);
  const z = -0.38;
  return new THREE.Vector3(x, y, z).normalize();
}

async function boot(): Promise<void> {
  const hud = document.getElementById('gallery-hud');
  const { demo, tier, hour, rain } = parseParams();
  const quality = QUALITY[tier];

  G.uTime.value = 0;
  G.uNight.value = computeNightFactor(hour);
  G.uRain.value = rain;
  G.uWet.value = rain > 0 ? clamp(0.45 + rain * 0.55, 0, 1) : 0.12;
  G.uWind.value = 0.2 + rain * 0.65;
  G.uSunDir.value.copy(computeSunDir(hour));

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality.pixelRatioCap));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = quality.shadows;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  document.body.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(G.uNight.value > 0.7 ? 0x0c1222 : 0x2c3658);

  const camera = new THREE.PerspectiveCamera(
    48,
    window.innerWidth / Math.max(1, window.innerHeight),
    0.1,
    quality.drawDist + 400,
  );
  camera.position.set(8, 4.5, 12);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.target.set(0, 1.5, 0);
  controls.update();

  const tickFns: Array<(dt: number, elapsed: number) => void> = [];
  let elapsed = 0;
  let lastStats = { drawCalls: 0, triangles: 0 };

  function renderNow(): void {
    controls.update();
    renderer.render(scene, camera);
    lastStats = {
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
    };
  }

  function setCam(pos: Vec3Tuple, target: Vec3Tuple, fov?: number): void {
    camera.position.set(pos[0], pos[1], pos[2]);
    if (fov !== undefined && Number.isFinite(fov)) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    controls.target.set(target[0], target[1], target[2]);
    camera.lookAt(target[0], target[1], target[2]);
    renderNow();
  }

  function step(dt = 1 / 60): void {
    const safeDt = clamp(dt, 0, 0.1);
    elapsed += safeDt;
    G.uTime.value = elapsed;
    for (const fn of tickFns) {
      fn(safeDt, elapsed);
    }
    renderNow();
  }

  const stage: Stage = {
    scene,
    camera,
    renderer,
    quality,
    hour,
    rain,
    onTick(fn) {
      tickFns.push(fn);
    },
    setCam,
  };

  window.__gallery = {
    ready: false,
    setCam,
    stats: () => ({ ...lastStats }),
    step,
  };

  const loaderKey = `./demos/${demo}.ts`;
  const loader = demoLoaders[loaderKey];
  if (!loader) {
    throw new Error(`Unknown gallery demo "${demo}". Expected file ${loaderKey}.`);
  }
  await loader();

  const demoFn = demoRegistry.get(demo);
  if (!demoFn) {
    throw new Error(`Gallery module ${loaderKey} did not call registerDemo("${demo}", ...).`);
  }

  await demoFn(stage);
  renderNow();
  window.__gallery.ready = true;

  if (hud) {
    hud.textContent = `demo=${demo} q=${tier} hour=${hour.toFixed(2)} rain=${rain.toFixed(2)} | calls=${lastStats.drawCalls} tris=${lastStats.triangles}`;
  }

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderNow();
  });

  let prevMs = performance.now();
  function animate(nowMs: number): void {
    requestAnimationFrame(animate);
    const dt = clamp((nowMs - prevMs) / 1000, 0, 0.05);
    prevMs = nowMs;
    step(dt);
    if (hud) {
      hud.textContent = `demo=${demo} q=${tier} hour=${hour.toFixed(2)} rain=${rain.toFixed(2)} | calls=${lastStats.drawCalls} tris=${lastStats.triangles}`;
    }
  }
  requestAnimationFrame(animate);
}

boot().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  if (window.__gallery) {
    window.__gallery.error = message;
  } else {
    window.__gallery = {
      ready: false,
      error: message,
      setCam: () => {},
      stats: () => ({ drawCalls: 0, triangles: 0 }),
      step: () => {},
    };
  }
  console.error('Gallery boot failed:', err);
  const hud = document.getElementById('gallery-hud');
  if (hud) {
    hud.textContent = `Error: ${message}`;
  }
});
