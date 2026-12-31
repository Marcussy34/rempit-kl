import * as THREE from 'three';
import { G } from '../../core/shared.ts';
import type { LandmarkAnchor, QualityConfig } from '../../core/types.ts';
import { RIVER_Y, SIDEWALK_Y } from '../world.ts';

// Builds the 8-pointed Rub el Hizb Islamic star cross-section iconic to Petronas Twin Towers.
function makePetronasStarShape(radius: number): THREE.Shape {
  const shape = new THREE.Shape();
  const lobes = 8;
  const pts = 64;
  for (let i = 0; i <= pts; i++) {
    const a = (i / pts) * Math.PI * 2;
    // Alternate sharp square corners with semicircular bay flutes between lobes.
    const sector = (a * lobes) / (Math.PI * 2);
    const f = sector - Math.floor(sector);
    const d = Math.abs(f - 0.5) * 2; // 0 at valley, 1 at corner peak
    const starPeak = Math.pow(d, 1.8) * 0.22;
    const scallop = Math.sin(f * Math.PI) * 0.085;
    const r = radius * (0.83 + starPeak + (i % 2 === 0 ? scallop * 0.45 : scallop * 0.35));
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
}

export interface LandmarkBuildResult {
  group: THREE.Group;
  update?(dt: number): void;
  dispose(): void;
}

// Verified world coordinates strictly inside the real 1:1 OSM Symphony Lake basin (chunk 0_-4).
const SYMPHONY_LAKE_JETS_WORLD: ReadonlyArray<[number, number]> = [
  [166, -1124],
  [180, -1114],
  [195, -1104],
  [210, -1094],
  [225, -1084],
];

// Hybrid 1:1 Petronas Twin Towers (452 m scale) + double-deck Skybridge + twin spires rising cleanly
// out of real OSM Suria KLCC, plus animated Symphony Lake fountain plumes inside the real KLCC Park basin.
export function buildPetronas(anchor: LandmarkAnchor, quality: QualityConfig): LandmarkBuildResult {
  const group = new THREE.Group();
  group.name = 'landmark-petronas';
  group.position.set(anchor.x, 0, anchor.z);
  // Real twin towers align rotated ~22 degrees relative to north-south grid (matching city.heroColliders).
  const rotY = 0.38;
  group.rotation.y = rotY;

  const isLow = quality.tier === 'low';
  const segs = isLow ? 2 : 3;

  // Brushed stainless-steel spandrel flutes contrasted against reflective silver-azure glazing catching sky IBL.
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0xd8e4ef,
    roughness: 0.28,
    metalness: 0.86,
    envMapIntensity: 1.42,
  });
  steelMat.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = G.uNight;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vPetPos;\nvarying vec3 vPetNorm;\nvarying vec3 vPetLocalPos;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvPetLocalPos = transformed;\nvPetPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvPetNorm = normalize(mat3(modelMatrix) * objectNormal);',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uNight;\nvarying vec3 vPetPos;\nvarying vec3 vPetNorm;\nvarying vec3 vPetLocalPos;',
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float petIsWallC = 1.0 - smoothstep(0.35, 0.72, abs(vPetNorm.y));
        float petFloorC = fract(vPetPos.y * 0.24);
        float petGlassBand = smoothstep(0.24, 0.32, petFloorC) * (1.0 - smoothstep(0.76, 0.84, petFloorC));
        float petLouvre = smoothstep(0.84, 0.90, petFloorC) * (1.0 - smoothstep(0.92, 0.97, petFloorC));
        float petAng = atan(vPetLocalPos.z, vPetLocalPos.x);
        float petMullion = smoothstep(0.74, 0.92, abs(cos(petAng * 32.0)));
        float petLobeFlute = 0.82 + 0.18 * cos(petAng * 8.0);
        // Crisp brushed stainless-steel spandrel flutes & deeply reflective silver-azure vision glass.
        vec3 petSteel = vec3(0.62, 0.69, 0.77) * petLobeFlute;
        vec3 petGlass = vec3(0.055, 0.135, 0.225);
        vec3 petMulCol = vec3(0.32, 0.39, 0.46);
        vec3 petBandCol = mix(petSteel, mix(petGlass, petMulCol, petMullion * 0.66), petGlassBand);
        petBandCol = mix(petBandCol, vec3(0.18, 0.23, 0.30), petLouvre * 0.52);
        diffuseColor.rgb = mix(diffuseColor.rgb, petBandCol, petIsWallC);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float petIsWallR = 1.0 - smoothstep(0.35, 0.72, abs(vPetNorm.y));
        float petFloorR = fract(vPetPos.y * 0.24);
        float petGlassR = smoothstep(0.24, 0.32, petFloorR) * (1.0 - smoothstep(0.76, 0.84, petFloorR));
        roughnessFactor = mix(roughnessFactor, mix(0.28, 0.10, petGlassR), petIsWallR);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float isWall = 1.0 - smoothstep(0.35, 0.72, abs(vPetNorm.y));
        float petFloorE = fract(vPetPos.y * 0.24);
        float band = smoothstep(0.24, 0.32, petFloorE) * (1.0 - smoothstep(0.76, 0.84, petFloorE));
        float flute = 0.76 + 0.24 * cos(atan(vPetLocalPos.z, vPetLocalPos.x) * 16.0);
        // Clean bloom-catching dusk/night spire & upper-crown uplighting.
        float uplight = smoothstep(28.0, 380.0, vPetPos.y) * 0.65 + 0.38;
        vec3 icy = vec3(0.80, 0.91, 1.0);
        vec3 warm = vec3(1.0, 0.86, 0.60);
        vec3 glow = mix(icy * 1.15, warm * 0.76, band) * flute * uplight * isWall;
        totalEmissiveRadiance += glow * (0.015 + uNight * 1.24);`,
      );
  };
  steelMat.customProgramCacheKey = () => 'rempit-petronas-steel-v3';

  const plinthMat = new THREE.MeshStandardMaterial({
    color: 0x3b444e,
    roughness: 0.44,
    metalness: 0.62,
    envMapIntensity: 1.15,
  });

  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x204258,
    roughness: 0.11,
    metalness: 0.86,
    envMapIntensity: 1.48,
    emissive: 0x7cb8e0,
    emissiveIntensity: 0.02 + G.uNight.value * 0.68,
  });

  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2a1f });

  const spireMat = new THREE.MeshStandardMaterial({
    color: 0xcce0f0,
    emissive: 0xd8eeff,
    emissiveIntensity: 0.02 + G.uNight.value * 1.35,
    roughness: 0.20,
    metalness: 0.88,
    envMapIntensity: 1.45,
  });

  // Twin towers separated 60 m center-to-center rising cleanly out of real 1:1 OSM Suria KLCC.
  const towerOffset = 30;
  const tiers: Array<{ y0: number; y1: number; r: number }> = [
    { y0: SIDEWALK_Y, y1: 210, r: 23 },
    { y0: 210, y1: 270, r: 20.5 },
    { y0: 270, y1: 318, r: 17.5 },
    { y0: 318, y1: 356, r: 14.0 },
    { y0: 356, y1: 378, r: 10.6 },
  ];

  // Build star extrusions once and reuse for both towers.
  const tierGeos = tiers.map((t) => {
    const geo = new THREE.ExtrudeGeometry(makePetronasStarShape(t.r), {
      depth: t.y1 - t.y0,
      bevelEnabled: false,
      curveSegments: segs,
    });
    geo.rotateX(-Math.PI * 0.5);
    geo.translate(0, t.y0, 0);
    return geo;
  });

  const starPlinthGeo = new THREE.ExtrudeGeometry(makePetronasStarShape(23.7), {
    depth: 1.45,
    bevelEnabled: false,
    curveSegments: segs,
  });
  starPlinthGeo.rotateX(-Math.PI * 0.5);
  starPlinthGeo.translate(0, SIDEWALK_Y, 0);

  const pinnacleGeo = new THREE.ConeGeometry(4.8, 74, 12);
  pinnacleGeo.translate(0, 378 + 37, 0);
  const collarGeo = new THREE.TorusGeometry(6.5, 0.9, 6, 16);
  collarGeo.rotateX(Math.PI * 0.5);
  const finialGeo = new THREE.SphereGeometry(2.6, 10, 8);
  const beaconGeo = new THREE.SphereGeometry(1.5, 8, 6);
  const ringGeos: THREE.TorusGeometry[] = [];
  for (const ry of [210, 270, 318, 356, 378]) {
    const tr = tiers.find((t) => t.y1 === ry)?.r ?? 12;
    const rg = new THREE.TorusGeometry(tr * 0.96, 1.05, 6, 24);
    rg.rotateX(Math.PI * 0.5);
    rg.translate(0, ry, 0);
    ringGeos.push(rg);
  }

  for (const side of [-1, 1]) {
    const tx = side * towerOffset;
    const tower = new THREE.Group();
    tower.position.set(tx, 0, 0);

    tower.add(new THREE.Mesh(starPlinthGeo, plinthMat));

    for (const geo of tierGeos) {
      const m = new THREE.Mesh(geo, steelMat);
      // Skip distant tower shadow passes on low mobile tier.
      m.castShadow = quality.shadows && quality.tier !== 'low';
      m.receiveShadow = true;
      tower.add(m);
    }
    for (const rg of ringGeos) {
      tower.add(new THREE.Mesh(rg, spireMat));
    }

    // Tapered pinnacle spire rising to 452 m with orb finial and aviation beacon.
    const pin = new THREE.Mesh(pinnacleGeo, spireMat);
    tower.add(pin);

    for (const cy of [388, 405, 422]) {
      const collar = new THREE.Mesh(collarGeo, spireMat);
      collar.position.y = cy;
      const sc = 1 - (cy - 388) * 0.015;
      collar.scale.setScalar(sc);
      tower.add(collar);
    }

    const finial = new THREE.Mesh(finialGeo, spireMat);
    finial.position.y = 434;
    tower.add(finial);

    const beacon = new THREE.Mesh(beaconGeo, beaconMat);
    beacon.position.y = 453.5;
    beacon.userData.isBeacon = true;
    beacon.userData.dynamic = true;
    tower.add(beacon);

    group.add(tower);
  }

  // Iconic double-deck Skybridge spanning between inner tower lobes at y = 170 m.
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(58, 9.2, 8.2), spireMat);
  bridge.position.set(0, 171, 0);
  group.add(bridge);

  const bridgeGlass = new THREE.Mesh(new THREE.BoxGeometry(56, 6.2, 8.5), glassMat);
  bridgeGlass.position.set(0, 171, 0);
  group.add(bridgeGlass);

  // Diagonal hinged steel arch legs springing inward from y = 128 m to center span underside.
  for (const side of [-1, 1]) {
    const legGeo = new THREE.CylinderGeometry(1.05, 1.35, 49, 8);
    const leg = new THREE.Mesh(legGeo, spireMat);
    leg.position.set(side * 12.2, 147.5, 0);
    leg.rotation.z = side * 0.48;
    group.add(leg);
  }

  // Animated Symphony Lake fountain plumes inside the real 1:1 OSM Symphony Lake basin (1 InstancedMesh).
  const jetMat = new THREE.MeshBasicMaterial({
    color: 0xcbeeff,
    transparent: true,
    opacity: 0.62,
  });
  const jetH = 16;
  const jetGeo = new THREE.ConeGeometry(1.25, jetH, 7);
  // Shift base to y = 0 so scaling Y grows cleanly upward from the water surface (RIVER_Y = -1.2).
  jetGeo.translate(0, jetH * 0.5, 0);

  const cosR = Math.cos(-rotY);
  const sinR = Math.sin(-rotY);
  const jetLocals: Array<[number, number]> = SYMPHONY_LAKE_JETS_WORLD.map(([wx, wz]) => {
    const dx = wx - anchor.x;
    const dz = wz - anchor.z;
    return [dx * cosR + dz * sinR, -dx * sinR + dz * cosR];
  });

  const jetsMesh = new THREE.InstancedMesh(jetGeo, jetMat, jetLocals.length);
  jetsMesh.name = 'klcc-symphony-fountains';
  jetsMesh.userData.dynamic = true;
  jetsMesh.frustumCulled = false;
  const jetDummy = new THREE.Object3D();
  for (let i = 0; i < jetLocals.length; i++) {
    jetDummy.position.set(jetLocals[i][0], RIVER_Y, jetLocals[i][1]);
    jetDummy.scale.set(1, 1, 1);
    jetDummy.updateMatrix();
    jetsMesh.setMatrixAt(i, jetDummy.matrix);
  }
  jetsMesh.instanceMatrix.needsUpdate = true;
  group.add(jetsMesh);

  const beacons: THREE.Mesh[] = [];
  group.traverse((o) => {
    if (o instanceof THREE.Mesh && o.userData.isBeacon) beacons.push(o);
  });

  function update(_dt: number): void {
    const t = G.uTime.value;
    const n = G.uNight.value;
    const pulse = 0.55 + 0.45 * Math.sin(t * 4.5);
    beaconMat.color.setRGB(1.0, 0.14 * pulse, 0.08 * pulse);
    for (const b of beacons) {
      b.scale.setScalar(0.8 + pulse * 0.55);
    }
    spireMat.emissiveIntensity = 0.02 + n * 1.35;
    glassMat.emissiveIntensity = 0.02 + n * 0.68;
    jetMat.opacity = 0.52 + n * 0.28;
    for (let i = 0; i < jetLocals.length; i++) {
      const s = 0.55 + 0.45 * Math.sin(t * 3.0 + i * 1.15);
      jetDummy.position.set(jetLocals[i][0], RIVER_Y, jetLocals[i][1]);
      jetDummy.scale.set(0.9 + s * 0.2, s, 0.9 + s * 0.2);
      jetDummy.updateMatrix();
      jetsMesh.setMatrixAt(i, jetDummy.matrix);
    }
    jetsMesh.instanceMatrix.needsUpdate = true;
  }

  function dispose(): void {
    group.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) o.dispose();
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    steelMat.dispose();
    plinthMat.dispose();
    glassMat.dispose();
    beaconMat.dispose();
    spireMat.dispose();
    jetMat.dispose();
  }

  return { group, update, dispose };
}
