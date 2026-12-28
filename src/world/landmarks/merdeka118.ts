import * as THREE from 'three';
import { G } from '../../core/shared.ts';
import type { LandmarkAnchor, QualityConfig } from '../../core/types.ts';
import type { LandmarkBuildResult } from './petronas.ts';

// Helper to append a sharp-edged triangle with per-face flat normal & color tint for crystal facets.
function pushFacet(
  pos: number[], norm: number[], col: number[],
  a: [number, number, number], b: [number, number, number], c: [number, number, number],
  rgb: [number, number, number],
): void {
  const va = new THREE.Vector3(a[0], a[1], a[2]);
  const vb = new THREE.Vector3(b[0], b[1], b[2]);
  const vc = new THREE.Vector3(c[0], c[1], c[2]);
  const n = new THREE.Vector3().subVectors(vb, va).cross(new THREE.Vector3().subVectors(vc, va)).normalize();
  pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  norm.push(n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z);
  col.push(rgb[0], rgb[1], rgb[2], rgb[0], rgb[1], rgb[2], rgb[0], rgb[1], rgb[2]);
}

function buildCrystalHullGeo(): THREE.BufferGeometry {
  // Hand-sculpted rings capturing Merdeka 118's iconic asymmetric faceted diamond silhouette.
  const rings: Array<Array<[number, number, number]>> = [
    // Base podium ring (y=0)
    [[38, 0, -28], [42, 0, 8], [16, 0, 36], [-26, 0, 34], [-40, 0, -2], [-18, 0, -36]],
    // Mid-low expansion (y=170)
    [[32, 170, -22], [38, 170, 12], [12, 170, 32], [-24, 170, 26], [-34, 170, -8], [-12, 170, -32]],
    // Dramatic asymmetric shoulder facet (y=320)
    [[22, 320, -14], [30, 320, 14], [6, 320, 24], [-18, 320, 16], [-24, 320, -10], [-8, 320, -22]],
    // Steep folded diamond bevels (y=430)
    [[14, 430, -8], [18, 430, 10], [2, 430, 14], [-10, 430, 8], [-14, 430, -8], [-2, 430, -14]],
    // Asymmetric peaked crown ridge (y=486..505)
    [[8, 492, -3], [11, 480, 6], [0, 466, 8], [-8, 474, 4], [-10, 486, -4], [-1, 502, -7]],
  ];

  const pos: number[] = [];
  const norm: number[] = [];
  const col: number[] = [];

  const shades: Array<[number, number, number]> = [
    [0.24, 0.42, 0.62],
    [0.34, 0.56, 0.78],
    [0.16, 0.30, 0.48],
    [0.44, 0.66, 0.86],
    [0.20, 0.36, 0.54],
    [0.38, 0.58, 0.80],
  ];

  for (let r = 0; r < rings.length - 1; r++) {
    const lo = rings[r];
    const hi = rings[r + 1];
    const n = lo.length;
    for (let i = 0; i < n; i++) {
      const ni = (i + 1) % n;
      const cA = shades[(i + r) % shades.length];
      const cB = shades[(i + r + 2) % shades.length];
      pushFacet(pos, norm, col, lo[i], lo[ni], hi[ni], cA);
      pushFacet(pos, norm, col, lo[i], hi[ni], hi[i], cB);
    }
  }

  // Cap folded diamond roof converging onto offset spire collar apex.
  const top = rings[rings.length - 1];
  const apex: [number, number, number] = [4, 514, -1];
  for (let i = 0; i < top.length; i++) {
    const ni = (i + 1) % top.length;
    pushFacet(pos, norm, col, top[i], top[ni], apex, [0.55, 0.78, 0.96]);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeBoundingSphere();
  return geo;
}

// Handcrafted Merdeka 118 (679 m scale) asymmetric faceted crystal tower + tall slender spire.
export function buildMerdeka118(anchor: LandmarkAnchor, _quality: QualityConfig): LandmarkBuildResult {
  const group = new THREE.Group();
  group.name = 'landmark-merdeka-118';
  group.position.set(anchor.x, 0, anchor.z);
  group.rotation.y = -0.35;

  const glassMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.12,
    metalness: 0.86,
    envMapIntensity: 1.5,
  });
  glassMat.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = G.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vM118Pos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvM118Pos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight;\nvarying vec3 vM118Pos;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float floorBand = step(0.35, fract(vM118Pos.y * 0.24));
        float diag = abs(sin((vM118Pos.x + vM118Pos.z) * 0.14 + vM118Pos.y * 0.08));
        float edgeGlow = smoothstep(0.92, 0.99, diag);
        float upperLift = smoothstep(140.0, 500.0, vM118Pos.y);
        vec3 col = mix(vec3(0.28, 0.56, 0.88), vec3(0.84, 0.94, 1.0), edgeGlow) * (0.28 + 0.55 * floorBand + 0.45 * upperLift);
        totalEmissiveRadiance += col * (0.04 + uNight * 0.92);`,
      );
  };
  glassMat.customProgramCacheKey = () => 'rempit-merdeka118-v1';

  const spireMat = new THREE.MeshStandardMaterial({
    color: 0xeaf2fa,
    emissive: 0xaad4ff,
    emissiveIntensity: 0.16,
    roughness: 0.14,
    metalness: 0.90,
    envMapIntensity: 1.5,
  });
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2a1f });

  const hull = new THREE.Mesh(buildCrystalHullGeo(), glassMat);
  group.add(hull);

  // Tall offset slender tapered spire soaring to ~640 m.
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 5.2, 138, 6), spireMat);
  spire.position.set(4, 502 + 69, -1);
  group.add(spire);

  // Sculpted illuminated ring collar near top observation band.
  const collar = new THREE.Mesh(new THREE.TorusGeometry(9.5, 0.9, 6, 12), spireMat);
  collar.rotation.x = Math.PI * 0.5;
  collar.position.set(2, 488, -1);
  group.add(collar);

  const beacon = new THREE.Mesh(new THREE.SphereGeometry(2.0, 8, 6), beaconMat);
  beacon.position.set(4, 642, -1);
  beacon.userData.dynamic = true;
  group.add(beacon);

  function update(_dt: number): void {
    const t = G.uTime.value;
    spireMat.emissiveIntensity = 0.06 + G.uNight.value * 1.1;
    const p = 0.45 + 0.55 * Math.abs(Math.sin(t * 2.8 + 0.7));
    beacon.scale.setScalar(0.85 + p * 0.45);
    beaconMat.color.setRGB(1.0, 0.14 * p, 0.08 * p);
  }

  function dispose(): void {
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    glassMat.dispose();
    spireMat.dispose();
    beaconMat.dispose();
  }

  return { group, update, dispose };
}
