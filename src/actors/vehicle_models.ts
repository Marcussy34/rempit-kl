import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export type VehicleAssetKey = 'y15zr' | 'myvi' | 'saga' | 'vellfire' | 'kl_bus' | 'ex5';

export interface VehicleAsset {
  key: VehicleAssetKey;
  geometry: THREE.BufferGeometry;
  map: THREE.Texture | null;
}

export interface VehicleMaterialHandle {
  material: THREE.MeshStandardMaterial;
  paintUniform: { value: THREE.Color };
  rimUniform: { value: THREE.Color };
}

const assetCache = new Map<string, Promise<VehicleAsset | null>>();
let sharedLoader: GLTFLoader | null = null;

function canFetchInBrowser(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof document !== 'undefined' &&
    typeof fetch === 'function' &&
    window.location?.protocol !== 'about:'
  );
}

// Loads and caches a single normalized 1:1 Malaysian vehicle GLB (returns null cleanly in Node/Vitest).
export function loadVehicleAsset(
  key: VehicleAssetKey,
  lowTier: boolean,
): Promise<VehicleAsset | null> {
  if (!canFetchInBrowser()) return Promise.resolve(null);
  const cacheKey = `${key}:${lowTier ? 'lo' : 'hi'}`;
  const existing = assetCache.get(cacheKey);
  if (existing) return existing;

  if (!sharedLoader) sharedLoader = new GLTFLoader();
  const url = `/models/vehicles/${key}${lowTier ? '-lo' : ''}.glb`;

  const promise = new Promise<VehicleAsset | null>((resolve) => {
    sharedLoader!.load(
      url,
      (gltf) => {
        let foundMesh: THREE.Mesh | null = null;
        gltf.scene.updateMatrixWorld(true);
        gltf.scene.traverse((obj) => {
          if (!foundMesh && obj instanceof THREE.Mesh && obj.geometry) {
            foundMesh = obj;
          }
        });
        if (!foundMesh) {
          resolve(null);
          return;
        }
        const mesh = foundMesh as THREE.Mesh;
        const geo = mesh.geometry.clone();
        // Bake any node transform directly into vertex positions so InstancedMesh uses exact canonical meters.
        if (!mesh.matrixWorld.equals(new THREE.Matrix4())) {
          geo.applyMatrix4(mesh.matrixWorld);
        }
        if (!geo.getAttribute('normal')) geo.computeVertexNormals();
        geo.computeBoundingSphere();

        let map: THREE.Texture | null = null;
        const srcMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        if (srcMat && 'map' in srcMat && srcMat.map instanceof THREE.Texture) {
          map = srcMat.map;
          map.colorSpace = THREE.SRGBColorSpace;
          map.anisotropy = lowTier ? 2 : 4;
          map.needsUpdate = true;
        }
        resolve({ key, geometry: geo, map });
      },
      undefined,
      () => {
        // Fallback smoothly to procedural geometry if offline or asset missing.
        resolve(null);
      },
    );
  });

  assetCache.set(cacheKey, promise);
  return promise;
}

// Creates a glossy PBR vehicle material whose shader selectively tints ONLY neutral pearl-white body paint
// while preserving dark tinted windows, tires, headlights, chrome grilles, and red tail lights.
export function createVehiclePbrMaterial(
  map: THREE.Texture | null,
  opts: {
    mode: 'instanced' | 'uniform' | 'fixed';
    halfWidth: number;
    roughness?: number;
    metalness?: number;
    wheelMaskMaxY?: number;
    rimTintEnabled?: boolean;
  },
): VehicleMaterialHandle {
  const paintUniform = { value: new THREE.Color(0xffffff) };
  const rimUniform = { value: new THREE.Color(0xd9e1ea) };

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: map ?? undefined,
    roughness: opts.roughness ?? 0.24,
    metalness: opts.metalness ?? 0.34,
    envMapIntensity: 1.45,
  });

  if (opts.mode !== 'fixed') {
    const halfW = Math.max(0.28, opts.halfWidth);
    const wheelMaxY = opts.wheelMaskMaxY ?? 0.56;
    const isInstanced = opts.mode === 'instanced';
    const allowRimTint = Boolean(opts.rimTintEnabled);

    material.customProgramCacheKey = () =>
      `rkl-veh-${opts.mode}-${allowRimTint ? 'rim' : 'norim'}`;

    material.onBeforeCompile = (shader) => {
      shader.uniforms.uVehHalfW = { value: halfW };
      shader.uniforms.uVehWheelMaxY = { value: wheelMaxY };
      shader.uniforms.uVehPaint = paintUniform;
      shader.uniforms.uVehRim = rimUniform;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vRklLocalPos;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vRklLocalPos = position;`,
        );

      const tintExpr = isInstanced
        ? `#if defined( USE_COLOR_ALPHA )
            vec3 rklTint = vColor.rgb;
          #elif defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR )
            vec3 rklTint = vColor.rgb;
          #else
            vec3 rklTint = vec3(1.0);
          #endif`
        : `vec3 rklTint = uVehPaint;`;

      const rimBlock = allowRimTint
        ? `
          float rklRimZone = (1.0 - smoothstep(0.46, 0.58, vRklLocalPos.y))
            * smoothstep(0.18, 0.42, rklLuma)
            * (1.0 - smoothstep(0.08, 0.18, rklChroma))
            * step(0.25, abs(vRklLocalPos.z));
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * uVehRim * 1.15, rklRimZone * 0.65);
        `
        : '';

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vRklLocalPos;
          uniform float uVehHalfW;
          uniform float uVehWheelMaxY;
          uniform vec3 uVehPaint;
          uniform vec3 uVehRim;`,
        )
        .replace(
          '#include <color_fragment>',
          `
          ${tintExpr}
          // Linear-space luma and chroma cleanly isolate pearl-white body panels from dark glass, rubber, and colored lights.
          float rklLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          float rklMaxC = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
          float rklMinC = min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b));
          float rklChroma = rklMaxC - rklMinC;
          float rklPaintMask = smoothstep(0.20, 0.42, rklLuma) * (1.0 - smoothstep(0.08, 0.20, rklChroma));
          // Shield wheel-arch alloys and lower tires along outer flanks from body-paint tinting.
          float rklWheelZone = smoothstep(0.68, 0.86, abs(vRklLocalPos.x) / uVehHalfW)
            * (1.0 - smoothstep(uVehWheelMaxY * 0.62, uVehWheelMaxY, vRklLocalPos.y));
          rklPaintMask *= (1.0 - rklWheelZone * 0.92);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * rklTint * 1.16, rklPaintMask);
          ${rimBlock}
          `,
        );
    };
  }

  return { material, paintUniform, rimUniform };
}
