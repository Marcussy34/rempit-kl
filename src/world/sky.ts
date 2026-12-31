import * as THREE from 'three';
import { G, clamp, damp } from '../core/shared.ts';
import type { QualityConfig } from '../core/types.ts';

export interface SkySystem {
  setHour(h: number): void;
  setRain(r: number): void;
  update(dt: number, playerPos: { x: number; y: number; z: number }): void;
  dispose(): void;
}

function computeNightFactor(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  if (h >= 7.2 && h <= 17.5) return 0;
  if (h > 17.5 && h < 20.0) return clamp((h - 17.5) / 2.5, 0, 1);
  if (h > 5.0 && h < 7.2) return clamp((7.2 - h) / 2.2, 0, 1);
  return 1;
}

function computeDuskFactor(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  const dusk = Math.exp(-Math.pow((h - 18.75) / 1.05, 2));
  const dawn = Math.exp(-Math.pow((h - 6.35) / 0.85, 2));
  return clamp(Math.max(dusk, dawn), 0, 1);
}

function computeSunDir(hour: number, target: THREE.Vector3): THREE.Vector3 {
  const h = ((hour % 24) + 24) % 24;
  const t = ((h - 6) / 12) * Math.PI;
  const elev = Math.sin(t);
  const cosT = Math.cos(t);
  // Diagonal tropical azimuth aligns 15:45 afternoon sunlight (~40 deg elev) down the Jalan Bukit Bintang corridor.
  const x = cosT * 0.78;
  const z = -cosT * 0.58;
  const y = elev >= 0 ? Math.max(0.06, Math.pow(elev, 0.62) * 0.96) : -Math.max(0.18, -elev * 0.8);
  return target.set(x, y, z).normalize();
}

function hourDistance(a: number, b: number): number {
  const diff = Math.abs((((a - b) % 24) + 24) % 24);
  return Math.min(diff, 24 - diff);
}

// Creates GPU-wrapped falling monsoon rain streaks centered around the player position.
function createRainMesh(quality: QualityConfig): THREE.LineSegments {
  const count = quality.tier === 'low' ? 700 : 1800;
  const boxW = 64;
  const boxH = 38;
  const pos = new Float32Array(count * 2 * 3);
  const seed = new Float32Array(count * 2);

  for (let i = 0; i < count; i++) {
    const rx = (Math.random() - 0.5) * boxW;
    const ry = Math.random() * boxH;
    const rz = (Math.random() - 0.5) * boxW;
    const streakLen = 1.05 + Math.random() * 0.7;
    const phase = Math.random();

    const base = i * 6;
    pos[base] = rx;
    pos[base + 1] = ry;
    pos[base + 2] = rz;
    pos[base + 3] = rx;
    pos[base + 4] = ry - streakLen;
    pos[base + 5] = rz;

    seed[i * 2] = phase;
    seed[i * 2 + 1] = phase;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aEnd', new THREE.BufferAttribute(new Float32Array(count * 2).map((_, idx) => idx % 2), 1));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: G.uTime,
      uRain: G.uRain,
      uWind: G.uWind,
      uNight: G.uNight,
      uCenter: { value: new THREE.Vector3() },
    },
    vertexShader: /* glsl */ `
      attribute float aEnd;
      attribute float aSeed;
      uniform float uTime;
      uniform float uWind;
      uniform vec3 uCenter;
      varying float vEnd;

      void main() {
        vEnd = aEnd;
        float fallSpeed = 24.0 + aSeed * 8.0;
        vec3 p = position;
        p.y = mod(p.y - uTime * fallSpeed, 38.0);
        // Wind slant pushes streak bottoms slightly east-southeast.
        p.x = mod(p.x + uTime * uWind * 5.0 + 32.0, 64.0) - 32.0;
        p.x += aEnd * uWind * 0.35;
        p.z += aEnd * uWind * 0.15;
        vec3 wp = uCenter + p;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uRain;
      uniform float uNight;
      varying float vEnd;

      void main() {
        vec3 col = mix(vec3(0.76, 0.82, 0.92), vec3(0.42, 0.60, 0.92), uNight);
        float alpha = uRain * mix(0.14, 0.54, vEnd);
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const lines = new THREE.LineSegments(geo, mat);
  lines.name = 'monsoon-rain';
  lines.frustumCulled = false;
  lines.visible = false;
  return lines;
}

// Lightweight sky+sun+ground-bounce environment scene baked into PMREM for realistic PBR reflections.
function createEnvBuilder(renderer: THREE.WebGLRenderer): {
  build(
    zenith: THREE.Color,
    horizon: THREE.Color,
    sunDir: THREE.Vector3,
    night: number,
    dusk: number,
    rain: number,
    wet: number,
  ): THREE.WebGLRenderTarget | null;
  dispose(): void;
} {
  let pmrem: THREE.PMREMGenerator | null = null;
  try {
    const gl = typeof renderer.getContext === 'function' ? renderer.getContext() : null;
    if (gl && typeof THREE.PMREMGenerator === 'function') {
      pmrem = new THREE.PMREMGenerator(renderer);
      pmrem.compileEquirectangularShader?.();
    }
  } catch {
    pmrem = null;
  }

  const envScene = new THREE.Scene();
  const envGeo = new THREE.SphereGeometry(24, 24, 14);
  const envMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uZenith: { value: new THREE.Color() },
      uHorizon: { value: new THREE.Color() },
      uSunDir: { value: new THREE.Vector3() },
      uNight: { value: 0 },
      uDusk: { value: 0 },
      uRain: { value: 0 },
      uWet: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenith;
      uniform vec3 uHorizon;
      uniform vec3 uSunDir;
      uniform float uNight;
      uniform float uDusk;
      uniform float uRain;
      uniform float uWet;
      varying vec3 vDir;

      void main() {
        vec3 d = normalize(vDir);
        vec3 col;
        if (d.y >= 0.0) {
          float h = clamp(d.y, 0.0, 1.0);
          col = mix(uHorizon, uZenith, pow(h, 0.55));
          // Bright soft upper-sky cloud lift so glass towers and bike chrome read crisp and airy.
          float cloudBand = smoothstep(0.08, 0.45, h) * (1.0 - smoothstep(0.75, 0.98, h));
          vec3 cloudGlow = mix(vec3(0.96, 0.93, 0.87), vec3(0.24, 0.25, 0.36), uNight);
          col = mix(col, cloudGlow, cloudBand * mix(0.28, 0.44, uRain) * (1.0 - uNight * 0.62));
          // Warm KL city horizon bounce at night so damp asphalt and glass pick up urban light.
          float cityBand = (1.0 - smoothstep(0.02, 0.38, h));
          vec3 cityGlow = mix(vec3(0.24, 0.16, 0.14), vec3(0.46, 0.28, 0.20), uWet);
          col += cityGlow * cityBand * uNight * (0.55 + 0.55 * uWet);
          // Specular sun lobe baked into IBL for crisp golden afternoon reflections.
          vec3 sDir = normalize(vec3(uSunDir.x, max(0.06, uSunDir.y), uSunDir.z));
          float sDot = max(dot(d, sDir), 0.0);
          float vis = (1.0 - uRain * 0.82) * (1.0 - uNight * 0.88);
          vec3 sunTint = mix(vec3(1.0, 0.91, 0.74), vec3(1.0, 0.46, 0.16), uDusk);
          col += sunTint * (pow(sDot, 12.0) * 1.2 + pow(sDot, 96.0) * 4.5) * vis;
        } else {
          // Warm urban asphalt/earth ground bounce by day, boosted warm KL street glow on wet nights.
          float g = clamp(-d.y, 0.0, 1.0);
          vec3 groundDay = vec3(0.24, 0.21, 0.17);
          vec3 groundNight = mix(vec3(0.14, 0.10, 0.09), vec3(0.28, 0.18, 0.14), uWet);
          vec3 groundBase = mix(groundDay, groundNight, uNight);
          vec3 nightHoriz = mix(vec3(0.26, 0.17, 0.14), vec3(0.46, 0.28, 0.19), uWet);
          vec3 bounceHoriz = mix(uHorizon * 0.72, nightHoriz, uNight * 0.78);
          col = mix(bounceHoriz, groundBase, pow(g, 0.58));
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const envSphere = new THREE.Mesh(envGeo, envMat);
  envScene.add(envSphere);

  return {
    build(zenith, horizon, sunDir, night, dusk, rain, wet) {
      if (!pmrem) return null;
      envMat.uniforms.uZenith.value.copy(zenith);
      envMat.uniforms.uHorizon.value.copy(horizon);
      envMat.uniforms.uSunDir.value.copy(sunDir);
      envMat.uniforms.uNight.value = night;
      envMat.uniforms.uDusk.value = dusk;
      envMat.uniforms.uRain.value = rain;
      envMat.uniforms.uWet.value = wet;
      try {
        return pmrem.fromScene(envScene, 0.03);
      } catch {
        return null;
      }
    },
    dispose() {
      envScene.remove(envSphere);
      envGeo.dispose();
      envMat.dispose();
      pmrem?.dispose();
    },
  };
}

// Drives KL tropical sky dome, PMREM sky IBL reflections, cumulus clouds, lights, fog, and rain.
export function createSky(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  quality: QualityConfig,
): SkySystem {
  let hour = 15.75;
  let targetRain = 0;
  let elapsed = 0;
  let lastEnvHour = -999;
  let lastEnvRain = -999;
  let lastEnvWet = -999;
  let envRT: THREE.WebGLRenderTarget | null = null;
  const lastPlayerPos = { x: 0, y: 0, z: 0 };

  renderer.shadowMap.enabled = quality.shadows;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const envBuilder = createEnvBuilder(renderer);

  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime: G.uTime,
      uNight: G.uNight,
      uRain: G.uRain,
      uWet: G.uWet,
      uWind: G.uWind,
      uSunDir: G.uSunDir,
      uDusk: { value: computeDuskFactor(hour) },
      uZenith: { value: new THREE.Color() },
      uHorizon: { value: new THREE.Color() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uNight;
      uniform float uRain;
      uniform float uWet;
      uniform float uWind;
      uniform float uDusk;
      uniform vec3 uSunDir;
      uniform vec3 uZenith;
      uniform vec3 uHorizon;
      varying vec3 vDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float amp = 0.5;
        for (int i = 0; i < 4; i++) {
          v += amp * noise(p);
          p *= 2.05;
          amp *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);

        // Rich tropical azure sky starting close to the horizon so gaps between towers stay vivid blue.
        vec3 col = mix(uHorizon, uZenith, pow(h, 0.36));

        // Subtle golden afternoon scattering and crisp Mie halo near the solar disc.
        vec3 sunDir = normalize(uSunDir);
        float sunDot = max(dot(d, normalize(vec3(sunDir.x, max(0.03, sunDir.y), sunDir.z))), 0.0);
        float glowVis = (1.0 - uRain * 0.85) * (1.0 - uNight * 0.78);
        vec3 haloCol = mix(vec3(1.0, 0.78, 0.44), vec3(1.0, 0.30, 0.08), uDusk);
        col += haloCol * pow(sunDot, 5.0) * glowVis * (0.34 + 0.62 * uDusk);
        col += vec3(1.0, 0.91, 0.70) * smoothstep(0.9965, 0.9993, sunDot) * glowVis * step(-0.08, sunDir.y) * 1.4;

        // High-contrast sunlit tropical cumulus clouds with warm tops and shadowed bases.
        if (d.y > 0.015) {
          vec2 drift = vec2(uTime * (0.012 + uWind * 0.025), uTime * 0.006);
          vec2 cuv = d.xz / (d.y + 0.20) * 1.45 + drift;
          float c = fbm(cuv);
          vec2 sunStep = sunDir.xz * 0.08;
          float cLit = smoothstep(0.16, 0.86, clamp(0.48 + (c - fbm(cuv + sunStep)) * 5.4, 0.0, 1.0));
          float cloudMask = smoothstep(mix(0.45, 0.28, uRain), mix(0.72, 0.56, uRain), c) * smoothstep(0.015, 0.16, d.y);

          vec3 dayShadow = vec3(0.40, 0.53, 0.70);
          vec3 duskShadow = vec3(0.30, 0.24, 0.40);
          vec3 dayLit = vec3(1.03, 0.99, 0.92);
          vec3 duskLit = vec3(1.04, 0.48, 0.22);
          vec3 cloudDay = mix(
            mix(dayShadow, duskShadow, uDusk * 0.75),
            mix(dayLit, duskLit, uDusk * 0.80),
            mix(0.22, 1.0, cLit)
          );
          float urbanGlow = (1.0 - clamp(d.y * 2.4, 0.0, 1.0)) * (0.55 + 0.45 * uWet);
          vec3 cloudNight = mix(vec3(0.018, 0.024, 0.056), vec3(0.11, 0.075, 0.095), urbanGlow);
          vec3 cloudStorm = mix(vec3(0.026, 0.032, 0.048), vec3(0.09, 0.068, 0.078), uNight * urbanGlow);
          vec3 cloudCol = mix(mix(cloudDay, cloudNight, uNight), cloudStorm, uRain * 0.72);
          col = mix(col, cloudCol, cloudMask * mix(0.86, 0.95, uRain));
        }

        // Subtle high stars on clear tropical nights.
        if (uNight > 0.35 && uRain < 0.65 && d.y > 0.14) {
          vec2 starUv = floor(d.xz / (d.y + 0.25) * 180.0);
          float star = step(0.9965, hash(starUv));
          float twinkle = 0.65 + 0.35 * sin(uTime * 3.0 + hash(starUv + 4.1) * 40.0);
          col += vec3(0.78, 0.86, 1.0) * star * twinkle * (uNight - 0.35) * (1.0 - uRain);
        }

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const skyGeo = new THREE.SphereGeometry(quality.drawDist + 300, 32, 20);
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.name = 'sky-dome';
  skyDome.frustumCulled = false;
  scene.add(skyDome);

  const fog = new THREE.FogExp2(0xc6d9ea, quality.tier === 'low' ? 0.00082 : 0.00046);
  scene.fog = fog;

  const hemi = new THREE.HemisphereLight(0x9ecaff, 0x8c7b68, 1.32);
  scene.add(hemi);

  const sunLight = new THREE.DirectionalLight(0xfff1d4, 2.85);
  sunLight.castShadow = quality.shadows;
  sunLight.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 380;
  // Tighter shadow frustum keeps mobile 1024px shadows sharp around the rider.
  const shadowSpan = quality.tier === 'low' ? 48 : 120;
  sunLight.shadow.camera.left = -shadowSpan;
  sunLight.shadow.camera.right = shadowSpan;
  sunLight.shadow.camera.top = shadowSpan;
  sunLight.shadow.camera.bottom = -shadowSpan;
  sunLight.shadow.bias = -0.0004;
  sunLight.shadow.normalBias = 0.035;
  scene.add(sunLight);
  scene.add(sunLight.target);

  const rainMesh = createRainMesh(quality);
  const rainMat = rainMesh.material as THREE.ShaderMaterial;
  scene.add(rainMesh);

  // Reusable color temporaries so update() allocates zero objects per frame.
  const cDayZenith = new THREE.Color(0x0c5ed6);
  const cDayHorizon = new THREE.Color(0xa6cde8);
  const cDuskZenith = new THREE.Color(0x28366e);
  const cDuskHorizon = new THREE.Color(0xf08c54);
  const cNightZenith = new THREE.Color(0x0b1328);
  const cNightHorizon = new THREE.Color(0x2d2846);
  const cStormZenith = new THREE.Color(0x181f2e);
  const cStormHorizon = new THREE.Color(0x2c3446);
  const cFogDay = new THREE.Color(0xc6d9ea);
  const cFogDusk = new THREE.Color(0x6b5068);
  const cFogNight = new THREE.Color(0x14192b);
  const cFogStorm = new THREE.Color(0x283244);
  const cTmpZenith = new THREE.Color();
  const cTmpHorizon = new THREE.Color();
  const cHemiDaySky = new THREE.Color(0x9ecaff);
  const cHemiDuskSky = new THREE.Color(0xc49eb8);
  const cHemiNightSky = new THREE.Color(0x3a4d7a);
  const cHemiStormSky = new THREE.Color(0x4a5568);
  const cHemiGroundDay = new THREE.Color(0x8c7b68);
  const cHemiGroundDusk = new THREE.Color(0x6d565c);
  const cHemiGroundNight = new THREE.Color(0x423540);
  const cSunDay = new THREE.Color(0xfff1d4);
  const cSunDusk = new THREE.Color(0xff9b52);
  const cMoon = new THREE.Color(0x8aa8e8);
  const sunDir = new THREE.Vector3();

  function refreshEnvironment(night: number, dusk: number, rain: number, wet: number): void {
    const needRebuild =
      envRT === null ||
      hourDistance(hour, lastEnvHour) > 0.35 ||
      Math.abs(rain - lastEnvRain) > 0.18 ||
      Math.abs(wet - lastEnvWet) > 0.18;
    if (!needRebuild) return;

    const nextRT = envBuilder.build(cTmpZenith, cTmpHorizon, sunDir, night, dusk, rain, wet);
    if (nextRT) {
      if (envRT) envRT.dispose();
      envRT = nextRT;
      scene.environment = envRT.texture;
    }
    lastEnvHour = hour;
    lastEnvRain = rain;
    lastEnvWet = wet;
  }

  function applyAtmosphere(playerPos: { x: number; y: number; z: number }): void {
    const night = computeNightFactor(hour);
    const dusk = computeDuskFactor(hour);
    const rain = G.uRain.value;
    const wet = G.uWet.value;

    computeSunDir(hour, sunDir);
    G.uSunDir.value.copy(sunDir);
    G.uNight.value = night;
    G.uWind.value = 0.18 + rain * 0.72;
    skyMat.uniforms.uDusk.value = dusk;

    cTmpZenith
      .copy(cDayZenith)
      .lerp(cNightZenith, night)
      .lerp(cDuskZenith, dusk * 0.65)
      .lerp(cStormZenith, rain * 0.68);
    cTmpHorizon
      .copy(cDayHorizon)
      .lerp(cNightHorizon, night)
      .lerp(cDuskHorizon, dusk * 0.85)
      .lerp(cStormHorizon, rain * 0.68);

    skyMat.uniforms.uZenith.value.copy(cTmpZenith);
    skyMat.uniforms.uHorizon.value.copy(cTmpHorizon);

    refreshEnvironment(night, dusk, rain, wet);
    const baseEnv = mixNum(0.98, 0.52, night);
    const duskEnv = mixNum(baseEnv, 0.78, dusk * 0.65);
    const stormEnv = mixNum(duskEnv, duskEnv * 0.82, rain);
    // Keep damp night reflections vivid so wet asphalt and glass catch warm KL light.
    scene.environmentIntensity = clamp(mixNum(stormEnv, stormEnv + 0.16, night * wet), 0.45, 1.05);

    // Pale tropical azure haze by day, warm lilac-rose at dusk, deep indigo at night.
    fog.color
      .copy(cFogDay)
      .lerp(cFogNight, night)
      .lerp(cFogDusk, dusk)
      .lerp(cFogStorm, rain * 0.65);
    const baseDensity = quality.tier === 'low' ? 0.00082 : 0.00046;
    fog.density = baseDensity + night * 0.00024 + rain * 0.00105;
    scene.background = fog.color;

    hemi.color
      .copy(cHemiDaySky)
      .lerp(cHemiNightSky, night)
      .lerp(cHemiDuskSky, dusk * 0.65)
      .lerp(cHemiStormSky, rain * 0.55);
    hemi.groundColor
      .copy(cHemiGroundDay)
      .lerp(cHemiGroundNight, night)
      .lerp(cHemiGroundDusk, dusk * 0.45);
    hemi.intensity = mixNum(mixNum(1.32, 0.86, night), 0.78, rain * 0.45);

    if (night < 0.72) {
      sunLight.color.copy(cSunDay).lerp(cSunDusk, dusk);
      sunLight.intensity = mixNum(2.85, 0.95, night) * (1 - rain * 0.55);
    } else {
      sunLight.color.copy(cMoon);
      sunLight.intensity = mixNum(0.95, 0.58, rain * 0.45);
    }

    // Keep shadow frustum snapped cleanly around the player to prevent edge shimmering.
    const snap = quality.shadows ? (shadowSpan * 2) / quality.shadowMapSize : 1;
    const tx = Math.round(playerPos.x / snap) * snap;
    const tz = Math.round(playerPos.z / snap) * snap;
    sunLight.target.position.set(tx, playerPos.y, tz);
    sunLight.position.set(
      tx + sunDir.x * 180,
      playerPos.y + Math.max(26, Math.abs(sunDir.y) * 180),
      tz + sunDir.z * 180,
    );

    skyDome.position.set(playerPos.x, 0, playerPos.z);
    rainMat.uniforms.uCenter.value.set(playerPos.x, playerPos.y, playerPos.z);
    rainMesh.visible = rain > 0.01;
  }

  function setHour(h: number): void {
    hour = ((h % 24) + 24) % 24;
    G.uNight.value = computeNightFactor(hour);
    computeSunDir(hour, G.uSunDir.value);
    // Refresh sky dome, fog, lights, and PMREM immediately on explicit time changes.
    applyAtmosphere(lastPlayerPos);
  }

  function setRain(r: number): void {
    targetRain = clamp(r, 0, 1);
    G.uRain.value = targetRain;
    G.uWet.value = targetRain > 0 ? clamp(0.45 + targetRain * 0.55, 0, 1) : 0.0;
    rainMesh.visible = targetRain > 0.01;
    // Refresh fog, wet reflections, and PMREM immediately on explicit rain changes.
    applyAtmosphere(lastPlayerPos);
  }

  function update(dt: number, playerPos: { x: number; y: number; z: number }): void {
    const safeDt = clamp(dt, 0, 0.1);
    elapsed += safeDt;
    G.uTime.value = elapsed;

    lastPlayerPos.x = playerPos.x;
    lastPlayerPos.y = playerPos.y;
    lastPlayerPos.z = playerPos.z;

    G.uRain.value = damp(G.uRain.value, targetRain, 4.0, safeDt);
    const wetGoal = targetRain > 0.01 ? clamp(0.45 + targetRain * 0.55, 0, 1) : 0.0;
    G.uWet.value = damp(G.uWet.value, wetGoal, targetRain > G.uWet.value ? 1.5 : 0.25, safeDt);

    applyAtmosphere(lastPlayerPos);
  }

  function dispose(): void {
    scene.remove(skyDome);
    skyGeo.dispose();
    skyMat.dispose();

    scene.remove(rainMesh);
    rainMesh.geometry.dispose();
    rainMat.dispose();

    if (envRT) {
      envRT.dispose();
      envRT = null;
    }
    envBuilder.dispose();
    scene.environment = null;

    scene.remove(hemi);
    scene.remove(sunLight);
    scene.remove(sunLight.target);
    scene.fog = null;
  }

  // Initialize default warm tropical afternoon state (15:45) immediately.
  applyAtmosphere({ x: 0, y: 0, z: 0 });

  return { setHour, setRain, update, dispose };
}

function mixNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
