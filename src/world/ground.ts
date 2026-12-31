import * as THREE from 'three';
import { G } from '../core/shared.ts';
import type { CityData, QualityConfig, RoadEdge } from '../core/types.ts';
import type { ScanTextures } from './scans.ts';
import { bukitNanasHeight } from './world.ts';

interface TexUniform {
  value: THREE.Texture | null;
}

export interface ChunkMaterials {
  roadMat: THREE.MeshStandardMaterial;
  baseMat: THREE.MeshStandardMaterial;
  waterMat: THREE.ShaderMaterial;
  concreteMat: THREE.MeshStandardMaterial;
  hillMat: THREE.MeshStandardMaterial;
  apronMat: THREE.MeshStandardMaterial;
  uAsphaltMap: TexUniform;
  uAsphaltNormalMap: TexUniform;
  uAsphaltRoughMap: TexUniform;
  uPavementMap: TexUniform;
  uBrickPaveMap: TexUniform;
  uBrickPaveNormalMap: TexUniform;
  uBrickPaveRoughMap: TexUniform;
  uPaversMap: TexUniform;
  uPaversNormalMap: TexUniform;
  uPaversRoughMap: TexUniform;
  uGrassMap: TexUniform;
  uGrassNormalMap: TexUniform;
  uGrassRoughMap: TexUniform;
  uConcreteMap: TexUniform;
  uConcreteNormalMap: TexUniform;
  uConcreteRoughMap: TexUniform;
  uHasGroundScans: { value: number };
}

export interface GroundSystem {
  materials: ChunkMaterials;
  group: THREE.Group;
  dispose(): void;
}

// Binds CC0 Poly Haven PBR scan sets onto shared chunk, road, viaduct, and terrain materials.
export function applyGroundScans(materials: ChunkMaterials, scans: ScanTextures): void {
  materials.uAsphaltMap.value = scans.asphalt.map;
  materials.uAsphaltNormalMap.value = scans.asphalt.normalMap;
  materials.uAsphaltRoughMap.value = scans.asphalt.roughnessMap;

  materials.uPavementMap.value = scans.brickPave.map;
  materials.uBrickPaveMap.value = scans.brickPave.map;
  materials.uBrickPaveNormalMap.value = scans.brickPave.normalMap;
  materials.uBrickPaveRoughMap.value = scans.brickPave.roughnessMap;

  materials.uPaversMap.value = scans.pavers.map;
  materials.uPaversNormalMap.value = scans.pavers.normalMap;
  materials.uPaversRoughMap.value = scans.pavers.roughnessMap;

  materials.uGrassMap.value = scans.grass.map;
  materials.uGrassNormalMap.value = scans.grass.normalMap;
  materials.uGrassRoughMap.value = scans.grass.roughnessMap;

  materials.uConcreteMap.value = scans.concrete.map;
  materials.uConcreteNormalMap.value = scans.concrete.normalMap;
  materials.uConcreteRoughMap.value = scans.concrete.roughnessMap;

  materials.uHasGroundScans.value = 1;
}

// Creates shared world materials reacting dynamically to G.uWet, G.uRain, G.uTime, G.uNight, and sky IBL.
export function createChunkMaterials(): ChunkMaterials {
  const uAsphaltMap: TexUniform = { value: null };
  const uAsphaltNormalMap: TexUniform = { value: null };
  const uAsphaltRoughMap: TexUniform = { value: null };
  const uPavementMap: TexUniform = { value: null };
  const uBrickPaveMap: TexUniform = { value: null };
  const uBrickPaveNormalMap: TexUniform = { value: null };
  const uBrickPaveRoughMap: TexUniform = { value: null };
  const uPaversMap: TexUniform = { value: null };
  const uPaversNormalMap: TexUniform = { value: null };
  const uPaversRoughMap: TexUniform = { value: null };
  const uGrassMap: TexUniform = { value: null };
  const uGrassNormalMap: TexUniform = { value: null };
  const uGrassRoughMap: TexUniform = { value: null };
  const uConcreteMap: TexUniform = { value: null };
  const uConcreteNormalMap: TexUniform = { value: null };
  const uConcreteRoughMap: TexUniform = { value: null };
  const uHasGroundScans = { value: 0 };

  const roadMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.02,
  });

  roadMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWet = G.uWet;
    shader.uniforms.uRain = G.uRain;
    shader.uniforms.uTime = G.uTime;
    shader.uniforms.uAsphaltMap = uAsphaltMap;
    shader.uniforms.uAsphaltNormalMap = uAsphaltNormalMap;
    shader.uniforms.uAsphaltRoughMap = uAsphaltRoughMap;
    shader.uniforms.uHasGroundScans = uHasGroundScans;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorldPosRoad;\nvarying vec3 vVertColRoad;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 wpRoad = modelMatrix * vec4(transformed, 1.0);
        vWorldPosRoad = wpRoad.xyz;
        #ifdef USE_COLOR
          vVertColRoad = vColor.rgb;
        #else
          vVertColRoad = vec3(1.0);
        #endif`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWet;
        uniform float uRain;
        uniform float uTime;
        uniform sampler2D uAsphaltMap;
        uniform sampler2D uAsphaltNormalMap;
        uniform sampler2D uAsphaltRoughMap;
        uniform float uHasGroundScans;
        varying vec3 vWorldPosRoad;
        varying vec3 vVertColRoad;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float lumaBaseR = dot(vVertColRoad, vec3(0.299, 0.587, 0.114));
        float isAsphaltR = 1.0 - smoothstep(0.16, 0.36, lumaBaseR);
        if (uHasGroundScans > 0.5 && isAsphaltR > 0.01) {
          // Crisp 0.30 UV tiling eliminates blotchy macro blobs on sunlit KL tarmac.
          vec2 aspUv = vWorldPosRoad.xz * 0.30;
          vec2 detailUv = vec2(vWorldPosRoad.x * 0.092 - vWorldPosRoad.z * 0.055, vWorldPosRoad.x * 0.055 + vWorldPosRoad.z * 0.092);
          vec3 aspFine = texture2D(uAsphaltMap, aspUv).rgb;
          vec3 aspDetail = texture2D(uAsphaltMap, detailUv).rgb;
          // Preserve vertex-color gutter shading with neutral warm charcoal tarmac (#46494f, zero blue cast).
          float gutterMod = clamp(lumaBaseR / 0.052, 0.72, 1.08);
          vec3 aspRaw = mix(aspFine, aspDetail, 0.22);
          float aspLuma = dot(aspRaw, vec3(0.299, 0.587, 0.114));
          vec3 aspNeutral = mix(aspRaw, vec3(aspLuma), 0.72);
          vec3 aspAlbedo = aspNeutral * vec3(0.42, 0.42, 0.415) * gutterMod;
          // Subtle lane tire-wear shading adds natural street patina without blotches.
          float wear = 0.94 + 0.08 * sin(vWorldPosRoad.x * 0.44 + vWorldPosRoad.z * 0.29);
          diffuseColor.rgb = mix(diffuseColor.rgb, aspAlbedo * wear, isAsphaltR);
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        float lumaNR = dot(vVertColRoad, vec3(0.299, 0.587, 0.114));
        float isAsphaltNR = 1.0 - smoothstep(0.16, 0.36, lumaNR);
        if (uHasGroundScans > 0.5 && isAsphaltNR > 0.01) {
          vec2 aspUvN = vWorldPosRoad.xz * 0.30;
          vec3 nTap = texture2D(uAsphaltNormalMap, aspUvN).xyz * 2.0 - 1.0;
          float puddleN = sin(vWorldPosRoad.x * 0.13) * cos(vWorldPosRoad.z * 0.11);
          float wetSmooth = clamp(uWet * (0.76 + 0.32 * puddleN), 0.0, 1.0);
          float bumpStr = mix(0.95, 0.12, wetSmooth) * isAsphaltNR;
          // Convert horizontal OpenGL tangent normal (+x east, +y north/-z, +z up) into view space.
          vec3 wn = vec3(nTap.x * bumpStr, max(0.35, nTap.z), -nTap.y * bumpStr);
          if (uRain > 0.05) {
            // Subtle non-repeating multi-scale wind-streaked micro-shimmer on mirror puddles (zero bullseye grids).
            vec2 wp = vWorldPosRoad.xz;
            float s1 = sin(wp.x * 2.9 + wp.y * 1.7 + uTime * 5.2) * cos(wp.x * 1.3 - wp.y * 3.1 - uTime * 4.1);
            float s2 = sin(wp.x * 5.7 - wp.y * 4.3 - uTime * 7.4) * cos(wp.x * 4.1 + wp.y * 5.3 + uTime * 6.0);
            wn.x += (s1 * 0.6 + s2 * 0.4) * 0.015 * uRain * wetSmooth;
            wn.z += (s2 * 0.6 - s1 * 0.4) * 0.015 * uRain * wetSmooth;
          }
          vec3 vnRoad = normalize((viewMatrix * vec4(normalize(wn), 0.0)).xyz);
          normal = normalize(mix(normal, vnRoad, isAsphaltNR));
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float lumaRR = dot(vVertColRoad, vec3(0.299, 0.587, 0.114));
        float isAsphaltRR = 1.0 - smoothstep(0.16, 0.36, lumaRR);
        float scanRough = uHasGroundScans > 0.5 ? texture2D(uAsphaltRoughMap, vWorldPosRoad.xz * 0.30).r : 0.84;
        float puddleNoise = sin(vWorldPosRoad.x * 0.13) * cos(vWorldPosRoad.z * 0.11);
        float wetPatch = clamp(uWet * (0.76 + 0.32 * puddleNoise), 0.0, 1.0);
        float dryRough = clamp(mix(0.74, 0.94, scanRough), 0.72, 0.95);
        // Wet tarmac drops toward 0.08 roughness for crisp rain reflections under streetlights.
        roughnessFactor = mix(roughnessFactor, mix(dryRough, 0.08, wetPatch), isAsphaltRR);
        // Damp asphalt darkens realistically while keeping road markings crisp.
        diffuseColor.rgb *= mix(1.0, 0.64, wetPatch * isAsphaltRR);`,
      );
  };
  roadMat.customProgramCacheKey = () => 'rempit-road-pbr-v4';

  // Uses 10 custom samplers total (brickPave 3 + pavers 3 + grass 3 + concrete 1) to stay safely within WebGL2 limits.
  const baseMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.01,
  });

  baseMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWet = G.uWet;
    shader.uniforms.uNight = G.uNight;
    shader.uniforms.uBrickPaveMap = uBrickPaveMap;
    shader.uniforms.uBrickPaveNormalMap = uBrickPaveNormalMap;
    shader.uniforms.uBrickPaveRoughMap = uBrickPaveRoughMap;
    shader.uniforms.uPaversMap = uPaversMap;
    shader.uniforms.uPaversNormalMap = uPaversNormalMap;
    shader.uniforms.uPaversRoughMap = uPaversRoughMap;
    shader.uniforms.uGrassMap = uGrassMap;
    shader.uniforms.uGrassNormalMap = uGrassNormalMap;
    shader.uniforms.uGrassRoughMap = uGrassRoughMap;
    shader.uniforms.uConcreteMap = uConcreteMap;
    shader.uniforms.uHasGroundScans = uHasGroundScans;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vWorldPosBase;\nvarying vec3 vWorldNormBase;\nvarying vec3 vVertColBase;',
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 wpBase = modelMatrix * vec4(transformed, 1.0);
        vWorldPosBase = wpBase.xyz;
        vWorldNormBase = normalize(mat3(modelMatrix) * objectNormal);
        #ifdef USE_COLOR
          vVertColBase = vColor.rgb;
        #else
          vVertColBase = vec3(1.0);
        #endif`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWet;
        uniform float uNight;
        uniform sampler2D uBrickPaveMap;
        uniform sampler2D uBrickPaveNormalMap;
        uniform sampler2D uBrickPaveRoughMap;
        uniform sampler2D uPaversMap;
        uniform sampler2D uPaversNormalMap;
        uniform sampler2D uPaversRoughMap;
        uniform sampler2D uGrassMap;
        uniform sampler2D uGrassNormalMap;
        uniform sampler2D uGrassRoughMap;
        uniform sampler2D uConcreteMap;
        uniform float uHasGroundScans;
        varying vec3 vWorldPosBase;
        varying vec3 vWorldNormBase;
        varying vec3 vVertColBase;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (uHasGroundScans > 0.5) {
          float isHoriz = smoothstep(0.62, 0.88, abs(vWorldNormBase.y));
          float lumaB = dot(vVertColBase, vec3(0.299, 0.587, 0.114));
          float isGrass = smoothstep(0.02, 0.06, vVertColBase.g - max(vVertColBase.r, vVertColBase.b)) * isHoriz;
          float isSidewalk = smoothstep(0.20, 0.34, lumaB) * (1.0 - isGrass) * isHoriz;
          float isPad = (1.0 - isSidewalk) * (1.0 - isGrass) * isHoriz;
          float isVert = 1.0 - isHoriz;

          vec2 brickUv = vWorldPosBase.xz * 0.44;
          vec2 paverUv = vWorldPosBase.xz * 0.36;
          vec2 grassUv = vWorldPosBase.xz * 0.14;

          // Sunlit warm creamy-grey granite flagstones (#c8c2b6) blended with warm KL brick walkways.
          vec3 brickRaw = texture2D(uBrickPaveMap, brickUv).rgb;
          vec3 brickWarm = brickRaw * vec3(2.85, 1.96, 1.52);
          vec3 paverRaw = texture2D(uPaversMap, paverUv).rgb;
          vec3 paverLift = paverRaw * vec3(2.85, 2.72, 2.46);
          // Accentuate warm brick sidewalks around Bukit Bintang, Jalan Alor, and Heritage streets.
          float bbDist = length(vWorldPosBase.xz - vec2(-40.0, 10.0));
          float heritageDist = length(vWorldPosBase.xz - vec2(-760.0, 120.0));
          float brickZone = max(1.0 - smoothstep(140.0, 320.0, bbDist), 1.0 - smoothstep(180.0, 360.0, heritageDist));
          float waveMix = smoothstep(0.25, 0.75, 0.5 + 0.5 * sin(vWorldPosBase.x * 0.024) * cos(vWorldPosBase.z * 0.022));
          float brickWeight = clamp(brickZone * 0.52 + waveMix * 0.18, 0.0, 0.68);
          vec3 walkCol = mix(paverLift, brickWarm, brickWeight);

          // Ground pads around buildings use sunlit warm granite flagstones instead of flat dark slate.
          vec3 padCol = paverRaw * vec3(2.25, 2.16, 1.98);

          // Shift temperate grass scan toward lush equatorial Malaysian emerald while keeping soil contrast.
          vec3 grassRaw = texture2D(uGrassMap, grassUv).rgb;
          vec3 grassLush = grassRaw * vec3(0.46, 1.12, 0.40);

          vec2 wallUv = (abs(vWorldNormBase.x) > abs(vWorldNormBase.z) ? vWorldPosBase.zy : vWorldPosBase.xy) * 0.22;
          vec3 concRaw = texture2D(uConcreteMap, wallUv).rgb;
          // Contact AO near building bases and kerb bottoms grounds vertical transitions cleanly.
          float baseContactAo = mix(0.66, 1.0, smoothstep(0.06, 0.52, vWorldPosBase.y));
          vec3 vertCol = vVertColBase * mix(vec3(1.0), concRaw * 1.48, 0.82) * baseContactAo;

          diffuseColor.rgb =
            walkCol * isSidewalk +
            padCol * isPad +
            grassLush * isGrass +
            vertCol * isVert;
        }
        float lowZone = 1.0 - smoothstep(0.0, 1.8, vWorldPosBase.y);
        diffuseColor.rgb *= mix(1.0, 0.76, uWet * lowZone);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (uHasGroundScans > 0.5) {
          float isHorizN = smoothstep(0.62, 0.88, abs(vWorldNormBase.y));
          if (isHorizN > 0.01) {
            float lumaBN = dot(vVertColBase, vec3(0.299, 0.587, 0.114));
            float isGrassN = smoothstep(0.02, 0.06, vVertColBase.g - max(vVertColBase.r, vVertColBase.b));
            float isSidewalkN = smoothstep(0.20, 0.34, lumaBN) * (1.0 - isGrassN);
            float bbDistN = length(vWorldPosBase.xz - vec2(-40.0, 10.0));
            float heritageDistN = length(vWorldPosBase.xz - vec2(-760.0, 120.0));
            float brickZoneN = max(1.0 - smoothstep(140.0, 320.0, bbDistN), 1.0 - smoothstep(180.0, 360.0, heritageDistN));
            float waveMixN = smoothstep(0.25, 0.75, 0.5 + 0.5 * sin(vWorldPosBase.x * 0.024) * cos(vWorldPosBase.z * 0.022));
            float brickWeightN = clamp(brickZoneN * 0.52 + waveMixN * 0.18, 0.0, 0.68);

            vec3 nBrick = texture2D(uBrickPaveNormalMap, vWorldPosBase.xz * 0.44).xyz * 2.0 - 1.0;
            vec3 nPaver = texture2D(uPaversNormalMap, vWorldPosBase.xz * 0.36).xyz * 2.0 - 1.0;
            vec3 nGrass = texture2D(uGrassNormalMap, vWorldPosBase.xz * 0.14).xyz * 2.0 - 1.0;

            vec3 nWalk = normalize(mix(nPaver, nBrick, brickWeightN));
            vec3 nTapB = mix(mix(nPaver, nWalk, isSidewalkN), nGrass, isGrassN);
            float nStr = mix(0.85, 1.12, isSidewalkN);
            vec3 wnB = normalize(vec3(nTapB.x * nStr, max(0.35, nTapB.z), -nTapB.y * nStr));
            vec3 vnB = normalize((viewMatrix * vec4(wnB, 0.0)).xyz);
            normal = normalize(mix(normal, vnB, isHorizN));
          }
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        if (uHasGroundScans > 0.5) {
          float isHorizR = smoothstep(0.62, 0.88, abs(vWorldNormBase.y));
          float lumaBR = dot(vVertColBase, vec3(0.299, 0.587, 0.114));
          float isGrassR = smoothstep(0.02, 0.06, vVertColBase.g - max(vVertColBase.r, vVertColBase.b));
          float isSidewalkR = smoothstep(0.20, 0.34, lumaBR) * (1.0 - isGrassR);
          float bbDistR = length(vWorldPosBase.xz - vec2(-40.0, 10.0));
          float heritageDistR = length(vWorldPosBase.xz - vec2(-760.0, 120.0));
          float brickZoneR = max(1.0 - smoothstep(140.0, 320.0, bbDistR), 1.0 - smoothstep(180.0, 360.0, heritageDistR));
          float waveMixR = smoothstep(0.25, 0.75, 0.5 + 0.5 * sin(vWorldPosBase.x * 0.024) * cos(vWorldPosBase.z * 0.022));
          float brickWeightR = clamp(brickZoneR * 0.52 + waveMixR * 0.18, 0.0, 0.68);

          float rBrick = texture2D(uBrickPaveRoughMap, vWorldPosBase.xz * 0.44).r;
          float rPaver = texture2D(uPaversRoughMap, vWorldPosBase.xz * 0.36).r;
          float rGrass = texture2D(uGrassRoughMap, vWorldPosBase.xz * 0.14).r;
          float rWalk = mix(rPaver, rBrick, brickWeightR);
          float rScan = mix(mix(rPaver, rWalk, isSidewalkR), rGrass, isGrassR);
          float dryR = clamp(mix(0.58, 0.96, rScan), 0.55, 0.96);
          float wetR = mix(dryR, mix(0.20, 0.68, isGrassR), uWet * isHorizR);
          roughnessFactor = mix(roughnessFactor, wetR, isHorizR);
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // Warm interior window glow strictly on vertical building walls (never flat roofs).
        float isWall = 1.0 - smoothstep(0.2, 0.55, abs(vWorldNormBase.y));
        if (isWall > 0.1 && vWorldPosBase.y > 4.2 && uNight > 0.12) {
          float horizCoord = abs(vWorldNormBase.x) > abs(vWorldNormBase.z) ? vWorldPosBase.z : vWorldPosBase.x;
          vec2 cellUv = vec2(horizCoord * 0.24, vWorldPosBase.y * 0.28);
          vec2 winGrid = fract(cellUv);
          float winMask = step(0.22, winGrid.x) * step(winGrid.x, 0.78) * step(0.24, winGrid.y) * step(winGrid.y, 0.72);
          float litHash = fract(sin(dot(floor(cellUv) + floor(vWorldPosBase.xz * 0.08), vec2(12.9898, 78.233))) * 43758.5453);
          float lit = step(0.58, litHash) * winMask * isWall;
          vec3 winCol = mix(vec3(1.0, 0.74, 0.38), vec3(0.56, 0.80, 1.0), step(0.84, litHash));
          totalEmissiveRadiance += winCol * lit * clamp(uNight * 1.15, 0.0, 1.0) * 0.62;
        }`,
      );
  };
  baseMat.customProgramCacheKey = () => 'rempit-base-pbr-v5';

  // Box-projected brushed concrete for viaduct box-girders, barriers, piers, and painted Malaysian kerbs.
  const concreteMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.04,
  });

  concreteMat.onBeforeCompile = (shader) => {
    shader.uniforms.uConcreteMap = uConcreteMap;
    shader.uniforms.uConcreteNormalMap = uConcreteNormalMap;
    shader.uniforms.uConcreteRoughMap = uConcreteRoughMap;
    shader.uniforms.uHasGroundScans = uHasGroundScans;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWpConc;\nvarying vec3 vWnConc;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvWpConc = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWnConc = normalize(mat3(modelMatrix) * objectNormal);',
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uConcreteMap;
        uniform sampler2D uConcreteNormalMap;
        uniform sampler2D uConcreteRoughMap;
        uniform float uHasGroundScans;
        varying vec3 vWpConc;
        varying vec3 vWnConc;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (uHasGroundScans > 0.5) {
          vec3 anC = abs(vWnConc);
          vec2 cUv = (anC.y > 0.6 ? vWpConc.xz : (anC.x > 0.6 ? vWpConc.zy : vWpConc.xy)) * 0.22;
          vec3 concSample = texture2D(uConcreteMap, cUv).rgb;
          // White-balance brownish brushed_concrete_03 into crisp pale architectural KL concrete.
          float cLuma = dot(concSample, vec3(0.299, 0.587, 0.114));
          vec3 concNeutral = mix(concSample, vec3(cLuma), 0.78) * 2.45;
          diffuseColor.rgb *= clamp(concNeutral, vec3(0.35), vec3(1.45));
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (uHasGroundScans > 0.5) {
          vec3 anCN = abs(vWnConc);
          vec2 cUvN = (anCN.y > 0.6 ? vWpConc.xz : (anCN.x > 0.6 ? vWpConc.zy : vWpConc.xy)) * 0.22;
          vec3 ntC = texture2D(uConcreteNormalMap, cUvN).xyz * 2.0 - 1.0;
          vec3 wnC = normalize(vWnConc);
          vec3 tX = anCN.y > 0.6 ? vec3(1.0, 0.0, 0.0) : (anCN.x > 0.6 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0));
          vec3 tY = anCN.y > 0.6 ? vec3(0.0, 0.0, -1.0) : vec3(0.0, 1.0, 0.0);
          vec3 perturbedW = normalize(wnC + (tX * ntC.x + tY * ntC.y) * 0.65);
          normal = normalize((viewMatrix * vec4(perturbedW, 0.0)).xyz);
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        if (uHasGroundScans > 0.5) {
          vec3 anCR = abs(vWnConc);
          vec2 cUvR = (anCR.y > 0.6 ? vWpConc.xz : (anCR.x > 0.6 ? vWpConc.zy : vWpConc.xy)) * 0.22;
          float rC = texture2D(uConcreteRoughMap, cUvR).r;
          roughnessFactor = clamp(mix(0.62, 0.96, rC), 0.58, 0.96);
        }`,
      );
  };
  concreteMat.customProgramCacheKey = () => 'rempit-concrete-pbr-v1';

  // World-tiled grass scan for Bukit Nanas hill under KL Tower with lush rainforest tint.
  const hillMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.02,
  });

  hillMat.onBeforeCompile = (shader) => {
    shader.uniforms.uGrassMap = uGrassMap;
    shader.uniforms.uGrassNormalMap = uGrassNormalMap;
    shader.uniforms.uGrassRoughMap = uGrassRoughMap;
    shader.uniforms.uHasGroundScans = uHasGroundScans;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWpHill;\nvarying vec3 vWnHill;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvWpHill = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWnHill = normalize(mat3(modelMatrix) * objectNormal);',
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uGrassMap;
        uniform sampler2D uGrassNormalMap;
        uniform sampler2D uGrassRoughMap;
        uniform float uHasGroundScans;
        varying vec3 vWpHill;
        varying vec3 vWnHill;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (uHasGroundScans > 0.5) {
          vec3 gSample = texture2D(uGrassMap, vWpHill.xz * 0.12).rgb;
          vec3 lushFactor = clamp(gSample * vec3(1.15, 1.95, 1.05), vec3(0.25), vec3(1.45));
          diffuseColor.rgb *= lushFactor;
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (uHasGroundScans > 0.5) {
          vec3 ntH = texture2D(uGrassNormalMap, vWpHill.xz * 0.12).xyz * 2.0 - 1.0;
          vec3 perturbedH = normalize(vWnHill + vec3(ntH.x, 0.0, -ntH.y) * 0.55);
          normal = normalize((viewMatrix * vec4(perturbedH, 0.0)).xyz);
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        if (uHasGroundScans > 0.5) {
          float rH = texture2D(uGrassRoughMap, vWpHill.xz * 0.12).r;
          roughnessFactor = clamp(mix(0.78, 0.98, rH), 0.75, 0.98);
        }`,
      );
  };
  hillMat.customProgramCacheKey = () => 'rempit-hill-pbr-v1';

  // Horizon skirt material using subtle pavers tiling so far boundaries never look flat.
  const apronMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02,
  });

  apronMat.onBeforeCompile = (shader) => {
    shader.uniforms.uPaversMap = uPaversMap;
    shader.uniforms.uHasGroundScans = uHasGroundScans;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWpApron;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWpApron = (modelMatrix * vec4(transformed, 1.0)).xyz;');

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform sampler2D uPaversMap;\nuniform float uHasGroundScans;\nvarying vec3 vWpApron;',
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (uHasGroundScans > 0.5) {
          vec3 ap = texture2D(uPaversMap, vWpApron.xz * 0.04).rgb;
          diffuseColor.rgb *= mix(vec3(1.0), ap * 2.1, 0.65);
        }`,
      );
  };
  apronMat.customProgramCacheKey = () => 'rempit-apron-pbr-v1';

  const waterMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: G.uTime,
      uNight: G.uNight,
      uRain: G.uRain,
      uSunDir: G.uSunDir,
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uNight;
      uniform float uRain;
      uniform vec3 uSunDir;
      varying vec3 vWorldPos;

      void main() {
        vec2 p = vWorldPos.xz;
        float w1 = sin(p.x * 0.38 + p.y * 0.22 - uTime * 1.4);
        float w2 = cos(p.x * 0.21 - p.y * 0.46 + uTime * 1.1);
        float rainWave = uRain * sin(length(fract(p * 0.65) - 0.5) * 32.0 - uTime * 10.0) * 0.35;
        vec3 n = normalize(vec3((w1 + rainWave) * 0.09, 1.0, (w2 - rainWave) * 0.09));

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(dot(viewDir, n), 0.0), 3.0);

        vec3 deepDay = vec3(0.012, 0.056, 0.050);
        vec3 deepNight = vec3(0.004, 0.010, 0.020);
        vec3 skyDay = vec3(0.38, 0.58, 0.80);
        vec3 skyNight = vec3(0.020, 0.025, 0.068);

        vec3 waterCol = mix(deepDay, deepNight, uNight);
        vec3 reflCol = mix(skyDay, skyNight, uNight);
        vec3 col = mix(waterCol, reflCol, clamp(fresnel * 0.85, 0.0, 0.85));

        vec3 sunDir = normalize(vec3(uSunDir.x, max(0.08, uSunDir.y), uSunDir.z));
        vec3 h = normalize(sunDir + viewDir);
        float spec = pow(max(dot(n, h), 0.0), 48.0);
        col += vec3(1.0, 0.62, 0.32) * spec * (1.0 - uNight * 0.55) * 0.9;

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  return {
    roadMat,
    baseMat,
    waterMat,
    concreteMat,
    hillMat,
    apronMat,
    uAsphaltMap,
    uAsphaltNormalMap,
    uAsphaltRoughMap,
    uPavementMap,
    uBrickPaveMap,
    uBrickPaveNormalMap,
    uBrickPaveRoughMap,
    uPaversMap,
    uPaversNormalMap,
    uPaversRoughMap,
    uGrassMap,
    uGrassNormalMap,
    uGrassRoughMap,
    uConcreteMap,
    uConcreteNormalMap,
    uConcreteRoughMap,
    uHasGroundScans,
  };
}

class MeshAccum {
  readonly pos: number[] = [];
  readonly norm: number[] = [];
  readonly col: number[] = [];
  readonly uv: number[] = [];
  readonly idx: number[] = [];

  addQuad(
    x0: number, y0: number, z0: number, c0: [number, number, number],
    x1: number, y1: number, z1: number, c1: [number, number, number],
    x2: number, y2: number, z2: number, c2: [number, number, number],
    x3: number, y3: number, z3: number, c3: [number, number, number],
    nx: number, ny: number, nz: number,
  ): void {
    const ux = x1 - x0;
    const uy = y1 - y0;
    const uz = z1 - z0;
    const vx = x2 - x0;
    const vy = y2 - y0;
    const vz = z2 - z0;
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    const flip = cx * nx + cy * ny + cz * nz < 0;

    const base = this.pos.length / 3;
    this.pos.push(x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3);
    this.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.col.push(c0[0], c0[1], c0[2], c1[0], c1[1], c1[2], c2[0], c2[1], c2[2], c3[0], c3[1], c3[2]);
    this.uv.push(0, 0, 1, 0, 1, 1, 0, 1);
    if (flip) {
      this.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    } else {
      this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  toGeometry(): THREE.BufferGeometry | null {
    if (this.idx.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.norm, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setIndex(this.idx);
    geo.computeBoundingSphere();
    return geo;
  }
}

function addBox(
  acc: MeshAccum,
  cx: number,
  cy: number,
  cz: number,
  sx: number,
  sy: number,
  sz: number,
  cTop: [number, number, number],
  cSide: [number, number, number],
  cBot: [number, number, number],
): void {
  const hx = sx * 0.5;
  const hy = sy * 0.5;
  const hz = sz * 0.5;
  const x0 = cx - hx;
  const x1 = cx + hx;
  const y0 = cy - hy;
  const y1 = cy + hy;
  const z0 = cz - hz;
  const z1 = cz + hz;

  acc.addQuad(x0, y1, z0, cTop, x0, y1, z1, cTop, x1, y1, z1, cTop, x1, y1, z0, cTop, 0, 1, 0);
  acc.addQuad(x0, y0, z1, cBot, x1, y0, z1, cBot, x1, y1, z1, cSide, x0, y1, z1, cSide, 0, 0, 1);
  acc.addQuad(x1, y0, z0, cBot, x0, y0, z0, cBot, x0, y1, z0, cSide, x1, y1, z0, cSide, 0, 0, -1);
  acc.addQuad(x1, y0, z1, cBot, x1, y0, z0, cBot, x1, y1, z0, cSide, x1, y1, z1, cSide, 1, 0, 0);
  acc.addQuad(x0, y0, z0, cBot, x0, y0, z1, cBot, x0, y1, z1, cSide, x0, y1, z0, cSide, -1, 0, 0);
}

function distPointToSegSq(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const len2 = vx * vx + vz * vz;
  if (len2 < 1e-6) return (px - ax) * (px - ax) + (pz - az) * (pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / len2));
  const cx = ax + vx * t;
  const cz = az + vz * t;
  return (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
}

// Raised 3D alternating yellow/black bevelled Malaysian kerbs along Bukit Bintang & Sultan Ismail edges.
function buildMalaysianKerbs(
  edges: RoadEdge[],
  concreteMat: THREE.MeshStandardMaterial,
  quality: QualityConfig,
): THREE.Mesh | null {
  const nearbyGround: RoadEdge[] = [];
  for (const e of edges) {
    if (e.elevated) continue;
    let close = false;
    for (const p of e.pts) {
      if (p[1] > 0.25) {
        close = false;
        break;
      }
      if (Math.hypot(p[0], p[2]) < 155) close = true;
    }
    if (close) nearbyGround.push(e);
  }

  const acc = new MeshAccum();
  const kerbYellow: [number, number, number] = [0.76, 0.54, 0.045];
  const kerbYellowBot: [number, number, number] = [0.46, 0.32, 0.03];
  const kerbBlack: [number, number, number] = [0.045, 0.048, 0.056];
  const kerbBlackBot: [number, number, number] = [0.025, 0.027, 0.032];
  const gutterCol: [number, number, number] = [0.028, 0.030, 0.036];

  const kerbH = 0.15;
  const baseW = 0.28;
  const topW = 0.17;
  const blockLen = 1.5;

  for (const edge of nearbyGround) {
    const isMajorName =
      edge.name.includes('Bukit Bintang') || edge.name.includes('Sultan Ismail');
    if (!isMajorName) continue;
    if (edge.cls !== 'secondary' && edge.cls !== 'primary' && edge.cls !== 'trunk') continue;

    const halfW = Math.max(2.0, edge.width * 0.5);
    const totalLen = edge.pts.reduce((accLen, p, idx) => {
      if (idx === 0) return 0;
      const prev = edge.pts[idx - 1];
      return accLen + Math.hypot(p[0] - prev[0], p[2] - prev[2]);
    }, 0);
    const saCut = edge.sa ?? 2.5;
    const sbCut = edge.sb ?? 2.5;
    let edgeS = 0;

    for (let i = 0; i < edge.pts.length - 1; i++) {
      const p0 = edge.pts[i];
      const p1 = edge.pts[i + 1];
      const dx = p1[0] - p0[0];
      const dz = p1[2] - p0[2];
      const segLen = Math.hypot(dx, dz);
      const segStartS = edgeS;
      edgeS += segLen;
      if (segLen < 8.0) continue;

      const tx = dx / segLen;
      const tz = dz / segLen;
      const lx = tz;
      const lz = -tx;
      const steps = Math.floor(segLen / blockLen);

      for (const side of [1, -1]) {
        const innerOff = halfW * side;
        const outerOff = (halfW + baseW) * side;
        const bevelOff = (halfW + (baseW - topW) * 0.65) * side;

        for (let k = 0; k < steps; k++) {
          const s0 = k * blockLen;
          const s1 = s0 + blockLen;
          const sm = (s0 + s1) * 0.5;
          const globalS = segStartS + sm;
          if (globalS < saCut || globalS > totalLen - sbCut) continue;

          const mx = p0[0] + tx * sm + lx * ((innerOff + outerOff) * 0.5);
          const mz = p0[2] + tz * sm + lz * ((innerOff + outerOff) * 0.5);

          // Skip kerb blocks outside hero neighborhood or inside the Bukit Bintang crossing box.
          const centerDist = Math.hypot(mx, mz);
          if (centerDist > 125 || Math.hypot(mx + 6.0, mz + 10.2) < 15.5) continue;

          // Break kerbs cleanly across any intersecting road or slip lane.
          let blocked = false;
          for (const other of nearbyGround) {
            if (other.id === edge.id) continue;
            const clearR = Math.max(1.8, other.width * 0.5) + 0.9;
            const clearR2 = clearR * clearR;
            for (let j = 0; j < other.pts.length - 1; j++) {
              const oa = other.pts[j];
              const ob = other.pts[j + 1];
              if (distPointToSegSq(mx, mz, oa[0], oa[2], ob[0], ob[2]) < clearR2) {
                blocked = true;
                break;
              }
            }
            if (blocked) break;
          }
          if (blocked) continue;

          const isYellow = k % 2 === 0;
          const cTop = isYellow ? kerbYellow : kerbBlack;
          const cBot = isYellow ? kerbYellowBot : kerbBlackBot;

          const ax = p0[0] + tx * s0;
          const az = p0[2] + tz * s0;
          const bx = p0[0] + tx * s1;
          const bz = p0[2] + tz * s1;

          const aInX = ax + lx * innerOff;
          const aInZ = az + lz * innerOff;
          const bInX = bx + lx * innerOff;
          const bInZ = bz + lz * innerOff;

          const aBevX = ax + lx * bevelOff;
          const aBevZ = az + lz * bevelOff;
          const bBevX = bx + lx * bevelOff;
          const bBevZ = bz + lz * bevelOff;

          const aOutX = ax + lx * outerOff;
          const aOutZ = az + lz * outerOff;
          const bOutX = bx + lx * outerOff;
          const bOutZ = bz + lz * outerOff;

          const y0 = 0.0;
          const y1 = kerbH;

          // Top chamfered cap.
          acc.addQuad(
            aOutX, y1, aOutZ, cTop,
            aBevX, y1, aBevZ, cTop,
            bBevX, y1, bBevZ, cTop,
            bOutX, y1, bOutZ, cTop,
            0, 1, 0,
          );
          // Bevelled road-facing riser sloping into the asphalt gutter.
          const nxIn = -lx * side;
          const nzIn = -lz * side;
          const bNorm = Math.hypot(nxIn, 0.55, nzIn) || 1;
          acc.addQuad(
            aInX, y0, aInZ, cBot,
            bInX, y0, bInZ, cBot,
            bBevX, y1, bBevZ, cTop,
            aBevX, y1, aBevZ, cTop,
            nxIn / bNorm, 0.55 / bNorm, nzIn / bNorm,
          );
          // Outer sidewalk-facing back wall.
          acc.addQuad(
            bOutX, y0, bOutZ, cBot,
            aOutX, y0, aOutZ, cBot,
            aOutX, y1, aOutZ, cTop,
            bOutX, y1, bOutZ, cTop,
            lx * side, 0, lz * side,
          );
          // Subtle narrow asphalt gutter darkening strip right alongside the kerb foot.
          const gutOff = (halfW - 0.36) * side;
          const aGutX = ax + lx * gutOff;
          const aGutZ = az + lz * gutOff;
          const bGutX = bx + lx * gutOff;
          const bGutZ = bz + lz * gutOff;
          acc.addQuad(
            aGutX, 0.045, aGutZ, gutterCol,
            aInX, 0.045, aInZ, gutterCol,
            bInX, 0.045, bInZ, gutterCol,
            bGutX, 0.045, bGutZ, gutterCol,
            0, 1, 0,
          );
        }
      }
    }
  }

  const geo = acc.toGeometry();
  if (!geo) return null;
  const mesh = new THREE.Mesh(geo, concreteMat);
  mesh.receiveShadow = true;
  mesh.castShadow = quality.tier === 'high';
  mesh.name = 'bukit-bintang-kerbs';
  return mesh;
}

// Builds merged concrete flyovers, decks, side guardrails, and piers for all elevated city edges.
function buildElevatedRoads(
  edges: RoadEdge[],
  roadMat: THREE.MeshStandardMaterial,
  concreteMat: THREE.MeshStandardMaterial,
  quality: QualityConfig,
): THREE.Group {
  const group = new THREE.Group();
  const deckAcc = new MeshAccum();
  const structAcc = new MeshAccum();

  const asphalt: [number, number, number] = [0.044, 0.050, 0.064];
  const markWhite: [number, number, number] = [0.85, 0.82, 0.74];
  const concreteTop: [number, number, number] = [0.62, 0.61, 0.59];
  const concreteSide: [number, number, number] = [0.46, 0.45, 0.44];
  const concreteDark: [number, number, number] = [0.22, 0.22, 0.22];

  for (const edge of edges) {
    let maxY = 0;
    for (const p of edge.pts) {
      if (p[1] > maxY) maxY = p[1];
    }
    if (!edge.elevated && maxY <= 0.25) continue;

    const halfW = Math.max(2.0, edge.width * 0.5);
    const railW = 0.45;
    const railH = 1.0;
    const slabH = 1.15;
    let distSincePier = 14;

    for (let i = 0; i < edge.pts.length - 1; i++) {
      const p0 = edge.pts[i];
      const p1 = edge.pts[i + 1];
      const dx = p1[0] - p0[0];
      const dz = p1[2] - p0[2];
      const len = Math.hypot(dx, dz);
      if (len < 0.1) continue;
      const tx = dx / len;
      const tz = dz / len;
      const lx = tz;
      const lz = -tx;

      // Road deck asphalt ribbon.
      deckAcc.addQuad(
        p0[0] + lx * halfW, p0[1] + 0.04, p0[2] + lz * halfW, asphalt,
        p0[0] - lx * halfW, p0[1] + 0.04, p0[2] - lz * halfW, asphalt,
        p1[0] - lx * halfW, p1[1] + 0.04, p1[2] - lz * halfW, asphalt,
        p1[0] + lx * halfW, p1[1] + 0.04, p1[2] + lz * halfW, asphalt,
        0, 1, 0,
      );

      // Dashed white lane divider for wide flyovers.
      if (edge.lanesF + edge.lanesB >= 2) {
        for (let s = 1.5; s + 2.8 < len; s += 7.0) {
          const sx = p0[0] + tx * s;
          const sz = p0[2] + tz * s;
          const ex = sx + tx * 2.8;
          const ez = sz + tz * 2.8;
          const sy = p0[1] + ((p1[1] - p0[1]) * s) / len + 0.065;
          const ey = p0[1] + ((p1[1] - p0[1]) * (s + 2.8)) / len + 0.065;
          deckAcc.addQuad(
            sx + lx * 0.08, sy, sz + lz * 0.08, markWhite,
            sx - lx * 0.08, sy, sz - lz * 0.08, markWhite,
            ex - lx * 0.08, ey, ez - lz * 0.08, markWhite,
            ex + lx * 0.08, ey, ez + lz * 0.08, markWhite,
            0, 1, 0,
          );
        }
      }

      // Concrete box-girder underside & sides.
      const y0Bot = Math.max(-0.1, p0[1] - slabH);
      const y1Bot = Math.max(-0.1, p1[1] - slabH);
      const outer = halfW + railW;
      structAcc.addQuad(
        p0[0] + lx * outer, y0Bot, p0[2] + lz * outer, concreteDark,
        p1[0] + lx * outer, y1Bot, p1[2] + lz * outer, concreteDark,
        p1[0] - lx * outer, y1Bot, p1[2] - lz * outer, concreteDark,
        p0[0] - lx * outer, y0Bot, p0[2] - lz * outer, concreteDark,
        0, -1, 0,
      );

      // Left and right concrete jersey-barrier guardrails.
      for (const side of [1, -1]) {
        const inner = halfW * side;
        const ext = outer * side;
        const x0i = p0[0] + lx * inner;
        const z0i = p0[2] + lz * inner;
        const x0e = p0[0] + lx * ext;
        const z0e = p0[2] + lz * ext;
        const x1i = p1[0] + lx * inner;
        const z1i = p1[2] + lz * inner;
        const x1e = p1[0] + lx * ext;
        const z1e = p1[2] + lz * ext;

        structAcc.addQuad(
          x0e, p0[1] + railH, z0e, concreteTop,
          x0i, p0[1] + railH, z0i, concreteTop,
          x1i, p1[1] + railH, z1i, concreteTop,
          x1e, p1[1] + railH, z1e, concreteTop,
          0, 1, 0,
        );
        structAcc.addQuad(
          x0e, y0Bot, z0e, concreteDark,
          x1e, y1Bot, z1e, concreteDark,
          x1e, p1[1] + railH, z1e, concreteSide,
          x0e, p0[1] + railH, z0e, concreteSide,
          lx * side, 0, lz * side,
        );
        structAcc.addQuad(
          x1i, p1[1], z1i, concreteSide,
          x0i, p0[1], z0i, concreteSide,
          x0i, p0[1] + railH, z0i, concreteTop,
          x1i, p1[1] + railH, z1i, concreteTop,
          -lx * side, 0, -lz * side,
        );
      }

      // Drop reinforced concrete piers roughly every 34m wherever deck clears ground.
      distSincePier += len;
      const midY = (p0[1] + p1[1]) * 0.5;
      if (distSincePier >= 34 && midY > 2.6) {
        distSincePier = 0;
        const mx = (p0[0] + p1[0]) * 0.5;
        const mz = (p0[2] + p1[2]) * 0.5;
        const pierH = midY - slabH + 0.15;
        addBox(structAcc, mx, pierH * 0.5 - 0.15, mz, 2.2, pierH, 2.2, concreteSide, concreteSide, concreteDark);
      }
    }
  }

  const deckGeo = deckAcc.toGeometry();
  if (deckGeo) {
    const deck = new THREE.Mesh(deckGeo, roadMat);
    deck.receiveShadow = true;
    deck.name = 'elevated-decks';
    group.add(deck);
  }

  const structGeo = structAcc.toGeometry();
  if (structGeo) {
    const struct = new THREE.Mesh(structGeo, concreteMat);
    // Mobile low tier skips viaduct shadow casting to stay well inside the 180 draw-call budget.
    struct.castShadow = quality.tier === 'high';
    struct.receiveShadow = true;
    struct.name = 'elevated-structures';
    group.add(struct);
  }

  return group;
}

// Sculpted green Bukit Nanas forest hill sitting directly under Menara KL.
function buildBukitNanasHill(city: CityData, mat: THREE.MeshStandardMaterial): THREE.Mesh | null {
  const anchor = city.landmarks.find((l) => l.id === 'kl_tower');
  if (!anchor) return null;

  const cx = anchor.x;
  const cz = anchor.z;
  // Taper cleanly inside the forested hilltop (~115 m) to stay clear of surrounding arterial roads.
  const radius = 115;
  const peakY = anchor.y > 0 ? anchor.y : 28;
  const segs = 44;
  const size = radius * 2.05;

  const geo = new THREE.PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i);
    const lz = pos.getZ(i);
    const wx = cx + lx;
    const wz = cz + lz;
    const dist = Math.hypot(lx, lz);
    const baseH = bukitNanasHeight(wx, wz, cx, cz, radius, peakY);
    const ridgeNoise =
      baseH > 0.5 ? (Math.sin(wx * 0.045) * Math.cos(wz * 0.04) * 1.6 + Math.sin(wx * 0.09 + wz * 0.07) * 0.6) * (1 - Math.max(0, 1 - dist / 45)) : 0;
    const y = baseH > 0.05 ? baseH + ridgeNoise - 0.08 : -0.18;
    pos.setY(i, y);

    // Lush rainforest emerald gradient transitioning to paved stone crest for Menara KL.
    const crestMix = Math.max(0, 1 - dist / 28);
    const elevMix = Math.min(1, Math.max(0, baseH / peakY));
    const r = (0.045 + elevMix * 0.055) * (1 - crestMix) + 0.28 * crestMix;
    const g = (0.14 + elevMix * 0.14) * (1 - crestMix) + 0.27 * crestMix;
    const b = (0.035 + elevMix * 0.03) * (1 - crestMix) + 0.24 * crestMix;
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  const hill = new THREE.Mesh(geo, mat);
  hill.position.set(cx, 0, cz);
  hill.receiveShadow = true;
  hill.name = 'bukit-nanas-hill';
  return hill;
}

// Iconic Bukit Bintang Crossing yellow box and scramble zebra aligned to the real oblique OSM intersection.
function buildBukitBintangCrossing(mat: THREE.MeshStandardMaterial): THREE.Mesh {
  const acc = new MeshAccum();
  const y = 0.052;
  // Crisp weathered off-white (#e6e2d8) and restrained Malaysian junction yellow (#d9a524) in linear RGB.
  const white: [number, number, number] = [0.81, 0.78, 0.72];
  const yellow: [number, number, number] = [0.72, 0.42, 0.025];

  // Real OSM Jalan Bukit Bintang x Jalan Sultan Ismail intersection center and oblique street vectors.
  const originX = -5.8;
  const originZ = -10.4;
  // Local +X follows Jalan Bukit Bintang eastbound; local +Z follows Jalan Sultan Ismail southbound.
  const bbX = 0.814;
  const bbZ = -0.581;
  const siX = 0.294;
  const siZ = 0.956;

  const toWorld = (lx: number, lz: number): [number, number] => [
    originX + lx * bbX + lz * siX,
    originZ + lx * bbZ + lz * siZ,
  ];

  const addLocalLine = (
    lx0: number,
    lz0: number,
    lx1: number,
    lz1: number,
    width: number,
    ly: number,
    col: [number, number, number],
  ): void => {
    const [wx0, wz0] = toWorld(lx0, lz0);
    const [wx1, wz1] = toWorld(lx1, lz1);
    addFlatLine(acc, wx0, wz0, wx1, wz1, width, ly, col);
  };

  const boxX = 6.5;
  const boxZ = 4.8;
  const border = 0.26;
  // Restrained oblique yellow box matching both crossing carriageways cleanly inside the asphalt.
  addLocalLine(-boxX, -boxZ, boxX, -boxZ, border, y, yellow);
  addLocalLine(boxX, -boxZ, boxX, boxZ, border, y, yellow);
  addLocalLine(boxX, boxZ, -boxX, boxZ, border, y, yellow);
  addLocalLine(-boxX, boxZ, -boxX, -boxZ, border, y, yellow);

  // Clean wide-spaced diagonal criss-cross hatches inside the junction box.
  for (let d = -8; d <= 8; d += 4) {
    const x0 = Math.max(-boxX, d - boxZ);
    const z0 = Math.max(-boxZ, x0 - d);
    const x1 = Math.min(boxX, d + boxZ);
    const z1 = Math.min(boxZ, x1 - d);
    if (Math.hypot(x1 - x0, z1 - z0) > 1.8) {
      addLocalLine(x0, z0, x1, z1, 0.14, y, yellow);
      addLocalLine(x0, -z0, x1, -z1, 0.14, y, yellow);
    }
  }

  // Four-arm perimeter zebra crosswalks aligned with the real carriageways and clear of kerbs and median.
  const stripeLen = 2.6;
  const stripeW = 0.40;
  const armX = boxX + 0.85;
  const armZ = boxZ + 0.85;
  // North and south arms across dual-carriageway Jalan Sultan Ismail (clean gap over central median).
  for (const offset of [-5.0, -4.0, -3.0, -2.0, 2.0, 3.0, 4.0, 5.0]) {
    addLocalLine(offset, -armZ, offset, -armZ - stripeLen, stripeW, y + 0.002, white);
    addLocalLine(offset, armZ, offset, armZ + stripeLen, stripeW, y + 0.002, white);
  }
  // East and west arms across Jalan Bukit Bintang.
  for (const offset of [-3.6, -2.7, -1.8, -0.9, 0.0, 0.9, 1.8, 2.7, 3.6]) {
    addLocalLine(-armX, offset, -armX - stripeLen, offset, stripeW, y + 0.002, white);
    addLocalLine(armX, offset, armX + stripeLen, offset, stripeW, y + 0.002, white);
  }

  // Orthogonal diagonal pedestrian scramble bars in world space (skip center to avoid overlapping X cross).
  const diagonals: Array<[[number, number], [number, number]]> = [
    [toWorld(-boxX * 0.78, -boxZ * 0.78), toWorld(boxX * 0.78, boxZ * 0.78)],
    [toWorld(-boxX * 0.78, boxZ * 0.78), toWorld(boxX * 0.78, -boxZ * 0.78)],
  ];
  const barHalf = 0.72;
  for (const [[ax, az], [bx, bz]] of diagonals) {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 2.0) continue;
    const tx = dx / len;
    const tz = dz / len;
    const nx = tz;
    const nz = -tx;
    const mid = len * 0.5;
    for (let s = 0.8; s <= len - 0.8; s += 1.65) {
      if (Math.abs(s - mid) < 1.1) continue;
      const cx = ax + tx * s;
      const cz = az + tz * s;
      addFlatLine(acc, cx - nx * barHalf, cz - nz * barHalf, cx + nx * barHalf, cz + nz * barHalf, 0.34, y + 0.004, white);
    }
  }

  const geo = acc.toGeometry()!;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'bukit-bintang-crossing';
  mesh.receiveShadow = true;
  return mesh;
}

function addFlatLine(
  acc: MeshAccum,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  width: number,
  y: number,
  col: [number, number, number],
): void {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  if (len < 0.05) return;
  const hw = width * 0.5;
  const lx = (dz / len) * hw;
  const lz = (-dx / len) * hw;
  acc.addQuad(
    x0 + lx, y, z0 + lz, col,
    x0 - lx, y, z0 - lz, col,
    x1 - lx, y, z1 - lz, col,
    x1 + lx, y, z1 + lz, col,
    0, 1, 0,
  );
}

// Outer horizon skirts surround city bounds at y=-0.09 while a deep floor sits below river depth.
function buildHorizonApron(city: CityData, mat: THREE.MeshStandardMaterial): THREE.Group {
  const group = new THREE.Group();
  const { minX, maxX, minZ, maxZ } = city.bounds;
  const skirt = 4500;
  const y = -0.09;
  const acc = new MeshAccum();
  const col: [number, number, number] = [0.09, 0.10, 0.11];

  // North, south, west, east outer strips framing the playable KL core without covering rivers.
  acc.addQuad(minX - skirt, y, minZ - skirt, col, minX - skirt, y, minZ, col, maxX + skirt, y, minZ, col, maxX + skirt, y, minZ - skirt, col, 0, 1, 0);
  acc.addQuad(minX - skirt, y, maxZ, col, minX - skirt, y, maxZ + skirt, col, maxX + skirt, y, maxZ + skirt, col, maxX + skirt, y, maxZ, col, 0, 1, 0);
  acc.addQuad(minX - skirt, y, minZ, col, minX - skirt, y, maxZ, col, minX, y, maxZ, col, minX, y, minZ, col, 0, 1, 0);
  acc.addQuad(maxX, y, minZ, col, maxX, y, maxZ, col, maxX + skirt, y, maxZ, col, maxX + skirt, y, minZ, col, 0, 1, 0);

  // Deep sub-river safety floor so no seam ever exposes background sky.
  const subCol: [number, number, number] = [0.015, 0.018, 0.024];
  acc.addQuad(minX - 600, -1.5, minZ - 600, subCol, minX - 600, -1.5, maxZ + 600, subCol, maxX + 600, -1.5, maxZ + 600, subCol, maxX + 600, -1.5, minZ - 600, subCol, 0, 1, 0);

  const geo = acc.toGeometry();
  if (geo) {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.name = 'horizon-apron';
    group.add(mesh);
  }
  return group;
}

export function buildGround(scene: THREE.Scene, city: CityData, quality: QualityConfig): GroundSystem {
  const materials = createChunkMaterials();
  const group = new THREE.Group();
  group.name = 'world-ground';

  group.add(buildHorizonApron(city, materials.apronMat));
  group.add(buildElevatedRoads(city.edges, materials.roadMat, materials.concreteMat, quality));
  group.add(buildBukitBintangCrossing(materials.roadMat));

  const kerbs = buildMalaysianKerbs(city.edges, materials.concreteMat, quality);
  if (kerbs) group.add(kerbs);

  const hill = buildBukitNanasHill(city, materials.hillMat);
  if (hill) group.add(hill);

  scene.add(group);

  return {
    materials,
    group,
    dispose() {
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
        }
      });
      scene.remove(group);
      materials.roadMat.dispose();
      materials.baseMat.dispose();
      materials.waterMat.dispose();
      materials.concreteMat.dispose();
      materials.hillMat.dispose();
      materials.apronMat.dispose();
    },
  };
}
