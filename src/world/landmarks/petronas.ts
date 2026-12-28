import * as THREE from 'three';
import { G } from '../../core/shared.ts';
import type { LandmarkAnchor, QualityConfig } from '../../core/types.ts';

interface SuriaPodiumTextures {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  emissiveMap: THREE.Texture;
  dispose(): void;
}

function makeDummyPodiumTex(rgba: [number, number, number, number], srgb: boolean): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array(rgba), 1, 1, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Builds a procedural curved Suria KLCC curtain-wall atlas (vertical glass bays, silver/limestone
// spandrel bands, ground-floor entrance canopy bays, normal relief, roughness, and warm night glow).
function createSuriaPodiumTextures(isLow: boolean): SuriaPodiumTextures {
  if (typeof document === 'undefined') {
    const map = makeDummyPodiumTex([62, 102, 128, 255], true);
    const normalMap = makeDummyPodiumTex([128, 128, 255, 255], false);
    const roughnessMap = makeDummyPodiumTex([48, 48, 48, 255], false);
    const emissiveMap = makeDummyPodiumTex([0, 0, 0, 255], true);
    return {
      map,
      normalMap,
      roughnessMap,
      emissiveMap,
      dispose() {
        map.dispose();
        normalMap.dispose();
        roughnessMap.dispose();
        emissiveMap.dispose();
      },
    };
  }

  const w = isLow ? 512 : 1024;
  const h = isLow ? 256 : 512;
  const bays = 16;
  const bayW = w / bays;
  const aniso = isLow ? 2 : 8;

  const albedoC = document.createElement('canvas');
  const normalC = document.createElement('canvas');
  const roughC = document.createElement('canvas');
  const emissC = document.createElement('canvas');
  albedoC.width = normalC.width = roughC.width = emissC.width = w;
  albedoC.height = normalC.height = roughC.height = emissC.height = h;

  const aCtx = albedoC.getContext('2d')!;
  const nCtx = normalC.getContext('2d')!;
  const rCtx = roughC.getContext('2d')!;
  const eCtx = emissC.getContext('2d')!;

  const hash = (n: number) => {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return s - Math.floor(s);
  };

  // Base neutral limestone-silver architectural frame + flat normal + satin aluminum roughness.
  aCtx.fillStyle = '#aeb8c2';
  aCtx.fillRect(0, 0, w, h);
  nCtx.fillStyle = 'rgb(128,128,255)';
  nCtx.fillRect(0, 0, w, h);
  rCtx.fillStyle = 'rgb(128,128,128)';
  rCtx.fillRect(0, 0, w, h);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, w, h);

  // Horizontal podium floor zones from top parapet down to double-height ground entrance arcade.
  const floorBands: Array<[number, number, boolean]> = [
    [0.0, 0.16, false],
    [0.16, 0.31, false],
    [0.31, 0.46, false],
    [0.46, 0.62, false],
    [0.62, 1.0, true],
  ];

  // Top fascia parapet band in dark anodized brushed slate.
  const topH = Math.round(h * 0.045);
  aCtx.fillStyle = '#2c3742';
  aCtx.fillRect(0, 0, w, topH);
  rCtx.fillStyle = 'rgb(104,104,104)';
  rCtx.fillRect(0, 0, w, topH);

  for (let fi = 0; fi < floorBands.length; fi++) {
    const [v0, v1, isGround] = floorBands[fi];
    const y0 = Math.round(v0 * h);
    const y1 = Math.round(v1 * h);
    const bandH = y1 - y0;
    const spandrelH = isGround ? Math.round(bandH * 0.14) : Math.round(bandH * 0.30);
    const glassY = y0 + spandrelH;
    const glassH = Math.max(8, bandH - spandrelH - (isGround ? Math.round(h * 0.03) : 4));

    // Continuous brushed limestone/silver horizontal spandrel band.
    const spGrad = aCtx.createLinearGradient(0, y0, 0, y0 + spandrelH);
    spGrad.addColorStop(0, isGround ? '#303b46' : '#c9d0d6');
    spGrad.addColorStop(0.55, isGround ? '#27313b' : '#b4bec7');
    spGrad.addColorStop(1, isGround ? '#1c242c' : '#96a2ad');
    aCtx.fillStyle = spGrad;
    aCtx.fillRect(0, y0, w, spandrelH);
    // Matte limestone/satin aluminum spandrel roughness (~0.56).
    rCtx.fillStyle = isGround ? 'rgb(102,102,102)' : 'rgb(144,144,144)';
    rCtx.fillRect(0, y0, w, spandrelH);
    // Crisp lower bevel highlight on the normal map along each horizontal spandrel edge.
    nCtx.fillStyle = 'rgb(128,92,255)';
    nCtx.fillRect(0, Math.max(0, y0 + spandrelH - 3), w, 3);
    nCtx.fillStyle = 'rgb(128,162,255)';
    nCtx.fillRect(0, y0, w, 2);

    // Subtle hairline reveal seam running horizontally across every spandrel slab.
    aCtx.fillStyle = 'rgba(18,24,30,0.45)';
    aCtx.fillRect(0, y0 + Math.round(spandrelH * 0.5), w, Math.max(1, Math.round(h * 0.004)));

    for (let bi = 0; bi < bays; bi++) {
      const x0 = Math.round(bi * bayW);
      const x1 = Math.round((bi + 1) * bayW);
      const bw = x1 - x0;
      const mul = Math.max(3, Math.round(bw * 0.09));
      const paneX = x0 + mul;
      const paneW = Math.max(4, bw - mul * 2);

      // Vertical brushed silver structural pier flanking each glass bay.
      aCtx.fillStyle = isGround ? '#232b34' : '#8b97a3';
      aCtx.fillRect(x0, glassY, mul, glassH);
      aCtx.fillRect(x1 - mul, glassY, mul, glassH);
      nCtx.fillStyle = 'rgb(162,128,255)';
      nCtx.fillRect(x0 + mul - 2, glassY, 2, glassH);
      nCtx.fillStyle = 'rgb(94,128,255)';
      nCtx.fillRect(x1 - mul, glassY, 2, glassH);
      rCtx.fillStyle = 'rgb(112,112,112)';
      rCtx.fillRect(x0, glassY, mul, glassH);
      rCtx.fillRect(x1 - mul, glassY, mul, glassH);

      const h1 = hash(fi * 31.7 + bi * 13.3);
      const h2 = hash(fi * 17.9 + bi * 47.1);
      const isEntranceBay = isGround && (bi === 3 || bi === 4 || bi === 11 || bi === 12);

      // Per-bay architectural curtain-wall glass shading (deep slate-teal + interior depth).
      const gGrad = aCtx.createLinearGradient(0, glassY, 0, glassY + glassH);
      if (isGround) {
        const bright = isEntranceBay ? 1.15 : 0.92;
        gGrad.addColorStop(0, `rgb(${Math.round(36 * bright)},${Math.round(52 * bright)},${Math.round(64 * bright)})`);
        gGrad.addColorStop(0.55, `rgb(${Math.round(52 * bright)},${Math.round(64 * bright)},${Math.round(70 * bright)})`);
        gGrad.addColorStop(1, `rgb(${Math.round(28 * bright)},${Math.round(34 * bright)},${Math.round(40 * bright)})`);
      } else {
        const sky = 0.85 + h1 * 0.28;
        const r = Math.round(32 * sky);
        const g = Math.round(68 * sky);
        const b = Math.round(92 * sky);
        gGrad.addColorStop(0, `rgb(${Math.min(255, Math.round(r * 1.25))},${Math.min(255, Math.round(g * 1.20))},${Math.min(255, Math.round(b * 1.15))})`);
        gGrad.addColorStop(0.6, `rgb(${r},${g},${b})`);
        gGrad.addColorStop(1, `rgb(${Math.round(r * 0.65)},${Math.round(g * 0.68)},${Math.round(b * 0.72)})`);
      }
      aCtx.fillStyle = gGrad;
      aCtx.fillRect(paneX, glassY, paneW, glassH);

      // Center slender mullion splitting each architectural bay into two glass panes.
      const midX = Math.round(paneX + paneW * 0.5);
      aCtx.fillStyle = isGround ? '#1b2229' : '#657380';
      aCtx.fillRect(midX - 1, glassY, 2, glassH);

      // Ground-floor entrance canopy bar and subtle lobby glazing transom.
      if (isGround) {
        const transomY = glassY + Math.round(glassH * 0.42);
        aCtx.fillStyle = '#1b2128';
        aCtx.fillRect(paneX, transomY, paneW, 3);
        if (isEntranceBay) {
          aCtx.fillStyle = '#9aa6b2';
          aCtx.fillRect(x0, glassY + Math.round(glassH * 0.36), bw, 5);
        }
      }

      // Glossy glass roughness (~0.18 -> byte 46) so sky reflections gleam across each bay.
      const gRough = Math.round(42 + h2 * 12);
      rCtx.fillStyle = `rgb(${gRough},${gRough},${gRough})`;
      rCtx.fillRect(paneX, glassY, paneW, glassH);

      // Slight per-bay normal tilt so curved facade catches varied sky reflections.
      const nx = Math.round(128 + (h1 - 0.5) * 14);
      const ny = Math.round(128 + (h2 - 0.5) * 8);
      nCtx.fillStyle = `rgb(${nx},${ny},255)`;
      nCtx.fillRect(paneX, glassY, paneW, glassH);

      // Warm retail interior glow for night mode (strong ground arcade, selective upper bays).
      const lit = isGround ? h2 > 0.14 : h1 > 0.42;
      if (lit) {
        const eGrad = eCtx.createLinearGradient(0, glassY, 0, glassY + glassH);
        if (isGround) {
          const k = isEntranceBay ? 0.96 : 0.62 + h2 * 0.25;
          eGrad.addColorStop(0, `rgb(${Math.round(255 * k)},${Math.round(216 * k)},${Math.round(150 * k)})`);
          eGrad.addColorStop(1, `rgb(${Math.round(165 * k)},${Math.round(125 * k)},${Math.round(78 * k)})`);
        } else {
          const warm = h2 > 0.28;
          const k = 0.45 + h2 * 0.4;
          const rr = warm ? 248 : 178;
          const gg = warm ? 210 : 212;
          const bb = warm ? 142 : 242;
          eGrad.addColorStop(0, `rgb(${Math.round(rr * k)},${Math.round(gg * k)},${Math.round(bb * k)})`);
          eGrad.addColorStop(1, `rgb(${Math.round(rr * k * 0.45)},${Math.round(gg * k * 0.45)},${Math.round(bb * k * 0.45)})`);
        }
        eCtx.fillStyle = eGrad;
        eCtx.fillRect(paneX + 1, glassY + 2, paneW - 2, glassH - 4);
        eCtx.fillStyle = '#000000';
        eCtx.fillRect(midX - 1, glassY, 2, glassH);
      }
    }
  }

  // Dark granite base plinth band grounding the Suria podium firmly on the pavement.
  const baseH = Math.round(h * 0.032);
  aCtx.fillStyle = '#383d44';
  aCtx.fillRect(0, h - baseH, w, baseH);
  rCtx.fillStyle = 'rgb(186,186,186)';
  rCtx.fillRect(0, h - baseH, w, baseH);

  const configure = (canvas: HTMLCanvasElement, srgb: boolean) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.repeat.set(3, 1);
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.anisotropy = aniso;
    tex.needsUpdate = true;
    return tex;
  };

  const map = configure(albedoC, true);
  const normalMap = configure(normalC, false);
  const roughnessMap = configure(roughC, false);
  const emissiveMap = configure(emissC, true);

  return {
    map,
    normalMap,
    roughnessMap,
    emissiveMap,
    dispose() {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
      emissiveMap.dispose();
    },
  };
}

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

// Handcrafted Petronas Twin Towers (452 m scale), double-deck skybridge, Suria podium, and KLCC lake.
export function buildPetronas(anchor: LandmarkAnchor, quality: QualityConfig): LandmarkBuildResult {
  const group = new THREE.Group();
  group.name = 'landmark-petronas';
  group.position.set(anchor.x, 0, anchor.z);
  // Real twin towers align slightly rotated ~22 degrees relative to north-south grid.
  group.rotation.y = 0.38;

  const isLow = quality.tier === 'low';
  const segs = isLow ? 2 : 3;

  // Stainless steel facade shader contrasts brushed silver spandrels against dark vision glass in daylight.
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0xd0dde8,
    roughness: 0.34,
    metalness: 0.82,
    envMapIntensity: 1.12,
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
        float petLobeFlute = 0.84 + 0.16 * cos(petAng * 8.0);
        vec3 petSteel = vec3(0.54, 0.62, 0.70) * petLobeFlute;
        vec3 petGlass = vec3(0.035, 0.095, 0.165);
        vec3 petMulCol = vec3(0.24, 0.30, 0.37);
        vec3 petBandCol = mix(petSteel, mix(petGlass, petMulCol, petMullion * 0.68), petGlassBand);
        petBandCol = mix(petBandCol, vec3(0.14, 0.18, 0.24), petLouvre * 0.55);
        diffuseColor.rgb = mix(diffuseColor.rgb, petBandCol, petIsWallC);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float petIsWallR = 1.0 - smoothstep(0.35, 0.72, abs(vPetNorm.y));
        float petFloorR = fract(vPetPos.y * 0.24);
        float petGlassR = smoothstep(0.24, 0.32, petFloorR) * (1.0 - smoothstep(0.76, 0.84, petFloorR));
        roughnessFactor = mix(roughnessFactor, mix(0.36, 0.14, petGlassR), petIsWallR);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float isWall = 1.0 - smoothstep(0.35, 0.72, abs(vPetNorm.y));
        float petFloorE = fract(vPetPos.y * 0.24);
        float band = smoothstep(0.24, 0.32, petFloorE) * (1.0 - smoothstep(0.76, 0.84, petFloorE));
        float flute = 0.76 + 0.24 * cos(atan(vPetLocalPos.z, vPetLocalPos.x) * 16.0);
        float uplight = smoothstep(30.0, 380.0, vPetPos.y) * 0.55 + 0.45;
        vec3 icy = vec3(0.76, 0.88, 1.0);
        vec3 warm = vec3(1.0, 0.85, 0.58);
        vec3 glow = mix(icy * 1.05, warm * 0.72, band) * flute * uplight * isWall;
        totalEmissiveRadiance += glow * (0.015 + uNight * 0.98);`,
      );
  };
  steelMat.customProgramCacheKey = () => 'rempit-petronas-steel-v2';

  const suriaTex = createSuriaPodiumTextures(isLow);
  const podiumMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: suriaTex.map,
    normalMap: suriaTex.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: suriaTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.65,
    envMapIntensity: 1.38,
    emissive: 0xffffff,
    emissiveMap: suriaTex.emissiveMap,
    emissiveIntensity: 0.04 + G.uNight.value * 1.12,
  });

  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x1e3c50,
    roughness: 0.14,
    metalness: 0.82,
    envMapIntensity: 1.35,
    emissive: 0x7cb8e0,
    emissiveIntensity: 0.02 + G.uNight.value * 0.52,
  });

  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2a1f });

  const spireMat = new THREE.MeshStandardMaterial({
    color: 0xc4d4e4,
    emissive: 0xd4ebff,
    emissiveIntensity: 0.02 + G.uNight.value * 0.95,
    roughness: 0.24,
    metalness: 0.86,
    envMapIntensity: 1.28,
  });

  const podiumTrimMat = new THREE.MeshStandardMaterial({
    color: 0x3b4652,
    roughness: 0.42,
    metalness: 0.72,
    envMapIntensity: 1.15,
  });

  const lakeMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: G.uTime,
      uNight: G.uNight,
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uNight;
      varying vec2 vUv;
      void main() {
        vec2 c = vUv - vec2(0.5);
        float d = length(c);
        float ripple = 0.5 + 0.5 * sin(d * 38.0 - uTime * 3.0);
        vec3 base = mix(vec3(0.02, 0.10, 0.16), vec3(0.01, 0.04, 0.09), uNight);
        vec3 sheen = mix(vec3(0.24, 0.56, 0.72), vec3(0.26, 0.64, 0.90), uNight);
        float ring = smoothstep(0.04, 0.0, abs(fract(d * 5.0 - uTime * 0.25) - 0.5));
        vec3 col = mix(base, sheen, ripple * 0.26 + ring * 0.35);
        // Bright reflection column from the twin towers.
        float twinRefl = exp(-pow((vUv.x - 0.35) * 9.0, 2.0)) + exp(-pow((vUv.x - 0.65) * 9.0, 2.0));
        col += vec3(0.46, 0.68, 0.94) * twinRefl * (0.22 + uNight * 0.58) * (0.7 + 0.3 * ripple);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  // Twin towers separated 60 m center-to-center.
  const towerOffset = 30;
  const tiers: Array<{ y0: number; y1: number; r: number }> = [
    { y0: 0, y1: 210, r: 23 },
    { y0: 210, y1: 270, r: 20.5 },
    { y0: 270, y1: 318, r: 17.5 },
    { y0: 318, y1: 356, r: 14.0 },
    { y0: 356, y1: 378, r: 10.6 },
  ];

  // Build star extrusions once and reuse for both towers!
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

    for (const geo of tierGeos) {
      const m = new THREE.Mesh(geo, steelMat);
      // Skip distant tower shadow passes on low mobile tier (outside +/-48 m frustum around rider).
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

  // Curved Suria-style mullioned glass-and-aluminum podium with cornice and entrance canopy rings.
  const podiumGeo = new THREE.CylinderGeometry(42, 46, 22, 32);
  podiumGeo.scale(1.42, 1.0, 0.92);
  podiumGeo.translate(0, 10.5, 0);
  const podium = new THREE.Mesh(podiumGeo, podiumMat);
  podium.receiveShadow = true;
  group.add(podium);

  const podiumPlinthGeo = new THREE.CylinderGeometry(46.8, 47.4, 1.4, 32);
  podiumPlinthGeo.scale(1.42, 1.0, 0.92);
  podiumPlinthGeo.translate(0, 0.7, 0);
  group.add(new THREE.Mesh(podiumPlinthGeo, podiumTrimMat));

  const podiumCanopyGeo = new THREE.CylinderGeometry(46.8, 46.2, 0.75, 32);
  podiumCanopyGeo.scale(1.42, 1.0, 0.92);
  podiumCanopyGeo.translate(0, 7.2, 0);
  group.add(new THREE.Mesh(podiumCanopyGeo, podiumTrimMat));

  const podiumCrownGeo = new THREE.CylinderGeometry(43.5, 42.6, 2.2, 32);
  podiumCrownGeo.scale(1.42, 1.0, 0.92);
  podiumCrownGeo.translate(0, 22.3, 0);
  group.add(new THREE.Mesh(podiumCrownGeo, spireMat));

  const podiumRoofLipGeo = new THREE.CylinderGeometry(43.8, 43.8, 0.5, 32);
  podiumRoofLipGeo.scale(1.42, 1.0, 0.92);
  podiumRoofLipGeo.translate(0, 23.65, 0);
  group.add(new THREE.Mesh(podiumRoofLipGeo, podiumTrimMat));

  // KLCC Symphony Lake reflective basin facing southeast toward KLCC Park.
  const lake = new THREE.Mesh(new THREE.PlaneGeometry(118, 52), lakeMat);
  lake.rotation.x = -Math.PI * 0.5;
  lake.position.set(0, 0.08, 74);
  group.add(lake);

  // Subtle vertical fountain plumes inside the lake basin.
  const jetMat = new THREE.MeshBasicMaterial({ color: 0xbdeeff, transparent: true, opacity: 0.65 });
  const jetGeo = new THREE.ConeGeometry(1.4, 18, 6);
  const jets: THREE.Mesh[] = [];
  for (let i = -2; i <= 2; i++) {
    const j = new THREE.Mesh(jetGeo, jetMat);
    j.position.set(i * 18, 9, 74);
    j.userData.dynamic = true;
    group.add(j);
    jets.push(j);
  }

  const beacons: THREE.Mesh[] = [];
  group.traverse((o) => {
    if (o instanceof THREE.Mesh && o.userData.isBeacon) beacons.push(o);
  });

  function update(_dt: number): void {
    const t = G.uTime.value;
    const pulse = 0.55 + 0.45 * Math.sin(t * 4.5);
    beaconMat.color.setRGB(1.0, 0.14 * pulse, 0.08 * pulse);
    for (const b of beacons) {
      b.scale.setScalar(0.8 + pulse * 0.55);
    }
    spireMat.emissiveIntensity = 0.02 + G.uNight.value * 0.95;
    glassMat.emissiveIntensity = 0.02 + G.uNight.value * 0.54;
    podiumMat.emissiveIntensity = 0.04 + G.uNight.value * 1.12;
    for (let i = 0; i < jets.length; i++) {
      const s = 0.65 + 0.35 * Math.sin(t * 3.1 + i * 1.1);
      jets[i].scale.set(1, s, 1);
      jets[i].position.y = 9 * s;
    }
  }

  function dispose(): void {
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    suriaTex.dispose();
    steelMat.dispose();
    podiumMat.dispose();
    podiumTrimMat.dispose();
    glassMat.dispose();
    beaconMat.dispose();
    spireMat.dispose();
    lakeMat.dispose();
    jetMat.dispose();
  }

  return { group, update, dispose };
}
