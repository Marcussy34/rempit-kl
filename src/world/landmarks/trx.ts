import * as THREE from 'three';
import { G } from '../../core/shared.ts';
import type { LandmarkAnchor, QualityConfig } from '../../core/types.ts';
import type { LandmarkBuildResult } from './petronas.ts';

// Handcrafted The Exchange 106 (TRX) with chamfered glass shaft and glowing geometric crown.
export function buildTRX(anchor: LandmarkAnchor, _quality: QualityConfig): LandmarkBuildResult {
  const group = new THREE.Group();
  group.name = 'landmark-trx-106';
  group.position.set(anchor.x, 0, anchor.z);
  group.rotation.y = 0.24;

  const shaftMat = new THREE.MeshStandardMaterial({
    color: 0x456e8a,
    roughness: 0.15,
    metalness: 0.82,
    envMapIntensity: 1.45,
  });
  shaftMat.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = G.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTrxPos;\nvarying vec3 vTrxNorm;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvTrxPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvTrxNorm = normalize(mat3(modelMatrix) * objectNormal);',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight;\nvarying vec3 vTrxPos;\nvarying vec3 vTrxNorm;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float wall = 1.0 - smoothstep(0.3, 0.7, abs(vTrxNorm.y));
        float row = step(0.32, fract(vTrxPos.y * 0.25));
        float fin = step(0.18, fract((vTrxPos.x + vTrxPos.z) * 0.28));
        vec3 col = mix(vec3(0.42, 0.72, 0.96), vec3(0.95, 0.88, 0.70), step(0.65, fract(vTrxPos.y * 0.04)));
        totalEmissiveRadiance += col * wall * row * fin * (0.05 + uNight * 0.82);`,
      );
  };
  shaftMat.customProgramCacheKey = () => 'rempit-trx-shaft-v1';

  const crownMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: G.uTime,
      uNight: G.uNight,
    },
    vertexShader: /* glsl */ `
      varying vec3 vPos;
      varying vec3 vNorm;
      void main() {
        vPos = position;
        vNorm = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uNight;
      varying vec3 vPos;
      varying vec3 vNorm;
      void main() {
        float diag = abs(sin((vPos.x + vPos.y) * 0.35)) + abs(sin((vPos.z - vPos.y) * 0.35));
        float lattice = smoothstep(0.18, 0.0, fract(diag * 0.5));
        float pulse = 0.85 + 0.15 * sin(uTime * 1.4 + vPos.y * 0.06);
        vec3 base = mix(vec3(0.36, 0.70, 0.92), vec3(0.68, 0.92, 1.0), clamp(vPos.y / 64.0 + 0.5, 0.0, 1.0));
        vec3 col = (base * (0.65 + 0.55 * lattice)) * mix(0.95, 1.85, uNight) * pulse;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const trimMat = new THREE.MeshStandardMaterial({
    color: 0xd6e6f2,
    roughness: 0.22,
    metalness: 0.80,
    envMapIntensity: 1.38,
  });

  // Landscaped podium base grounding tower cleanly to y=0.
  const podium = new THREE.Mesh(new THREE.CylinderGeometry(36, 40, 16, 8), trimMat);
  podium.position.y = 8;
  group.add(podium);

  // Tapered chamfered octagonal main glass shaft rising 382 m.
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(21.5, 29.0, 382, 8), shaftMat);
  shaft.position.y = 191;
  shaft.rotation.y = Math.PI / 8;
  group.add(shaft);

  // Recessed sky-lobby metallic bands interrupting the tower silhouette.
  for (const by of [125, 248, 376]) {
    const t = by / 382;
    const rad = 29.0 + (21.5 - 29.0) * t + 0.5;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, 5.2, 8), trimMat);
    band.position.y = by;
    band.rotation.y = Math.PI / 8;
    group.add(band);
  }

  // Iconic Exchange 106 glowing geometric crystal lantern crown (y=382..446 m).
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(14.5, 21.6, 64, 8), crownMat);
  crown.position.y = 382 + 32;
  crown.rotation.y = Math.PI / 8;
  group.add(crown);

  function dispose(): void {
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    shaftMat.dispose();
    crownMat.dispose();
    trimMat.dispose();
  }

  return { group, dispose };
}
