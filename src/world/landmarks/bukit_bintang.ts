import * as THREE from 'three';
import { G } from '../../core/shared.ts';
import type { LandmarkAnchor, QualityConfig } from '../../core/types.ts';
import { createCurtainWallTextures, scaleBoxUVs } from '../buildings.ts';
import type { ScanTextures } from '../scans.ts';
import type { LandmarkBuildResult } from './petronas.ts';

function makeArchitecturalSignTexture(
  w: number,
  h: number,
  bg: string,
  fg: string,
  accent: string,
  title: string,
  subtitle?: string,
  borderWidth = 4,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    if (borderWidth > 0) {
      ctx.strokeStyle = accent;
      ctx.lineWidth = borderWidth;
      ctx.strokeRect(borderWidth + 2, borderWidth + 2, w - (borderWidth + 2) * 2, h - (borderWidth + 2) * 2);
    }
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${Math.round(h * (subtitle ? 0.38 : 0.48))}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
    ctx.fillText(title, w * 0.5, subtitle ? h * 0.40 : h * 0.52, w - 36);
    if (subtitle) {
      ctx.fillStyle = accent;
      ctx.font = `600 ${Math.round(h * 0.18)}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
      ctx.fillText(subtitle, w * 0.5, h * 0.76, w - 36);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// High-contrast LED typography overlay baked for architectural media screens.
function makeMediaOverlayTexture(line1: string, line2: string, accentHex: string): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, w, h);
    // Subtle dark vignette ribbon behind text for crisp legibility over motion waves.
    const band = ctx.createLinearGradient(0, h * 0.25, 0, h * 0.75);
    band.addColorStop(0, 'rgba(6, 12, 22, 0.0)');
    band.addColorStop(0.5, 'rgba(6, 12, 22, 0.48)');
    band.addColorStop(1, 'rgba(6, 12, 22, 0.0)');
    ctx.fillStyle = band;
    ctx.fillRect(0, h * 0.2, w, h * 0.6);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(248, 246, 240, 0.94)';
    ctx.font = '700 66px "Helvetica Neue", Helvetica, Arial, sans-serif';
    ctx.fillText(line1, w * 0.5, h * 0.43, w - 180);

    ctx.fillStyle = accentHex;
    ctx.font = '600 32px "Helvetica Neue", Helvetica, Arial, sans-serif';
    ctx.fillText(line2, w * 0.5, h * 0.62, w - 200);

    // Restrained geometric hairline framing.
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 3;
    ctx.globalAlpha = 0.72;
    ctx.beginPath();
    ctx.moveTo(w * 0.24, h * 0.74);
    ctx.lineTo(w * 0.76, h * 0.74);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// Tasteful KL architectural LED wall shader with realistic pixel-pitch louvers and deep palettes.
function makeArchitecturalScreenMat(
  phaseOffset: number,
  overlayTex: THREE.Texture,
  palette: 'emerald' | 'sapphire',
): THREE.ShaderMaterial {
  const c1 = palette === 'emerald' ? new THREE.Vector3(0.015, 0.11, 0.10) : new THREE.Vector3(0.03, 0.06, 0.18);
  const c2 = palette === 'emerald' ? new THREE.Vector3(0.03, 0.28, 0.24) : new THREE.Vector3(0.09, 0.22, 0.42);
  const c3 = palette === 'emerald' ? new THREE.Vector3(0.82, 0.56, 0.16) : new THREE.Vector3(0.84, 0.44, 0.16);

  return new THREE.ShaderMaterial({
    side: THREE.FrontSide,
    uniforms: {
      uTime: G.uTime,
      uNight: G.uNight,
      uPhase: { value: phaseOffset },
      uOverlay: { value: overlayTex },
      uC1: { value: c1 },
      uC2: { value: c2 },
      uC3: { value: c3 },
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
      uniform float uPhase;
      uniform sampler2D uOverlay;
      uniform vec3 uC1;
      uniform vec3 uC2;
      uniform vec3 uC3;
      varying vec2 vUv;

      void main() {
        float t = uTime * 0.55 + uPhase;
        float diag = vUv.x * 3.8 + vUv.y * 1.4 - t * 0.85;
        float waveA = 0.5 + 0.5 * sin(diag);
        float waveB = 0.5 + 0.5 * cos(vUv.y * 5.2 - vUv.x * 2.1 + t * 0.6);
        vec3 base = mix(vec3(0.015, 0.025, 0.04), uC1, 0.72 + 0.28 * waveA);
        vec3 mid = mix(base, uC2, smoothstep(0.28, 0.92, waveA) * 0.85);
        // Sculpted golden light arcs evocative of KL night architecture.
        float ribbon = smoothstep(0.055, 0.0, abs(fract(vUv.x * 1.5 - t * 0.16 + vUv.y * 0.28) - 0.5));
        float ribbon2 = smoothstep(0.035, 0.0, abs(fract(vUv.y * 2.2 + t * 0.11 - vUv.x * 0.45) - 0.5));
        vec3 col = mid + uC3 * (ribbon * 0.55 + ribbon2 * waveB * 0.35);

        // Crisp typographic overlay panning gently across curved glass media screen.
        vec4 txt = texture2D(uOverlay, vec2(vUv.x * 1.0, vUv.y));
        col = mix(col, txt.rgb, txt.a * 0.94);

        // Realistic physical LED louver / pixel-pitch grid so screen reads up close.
        float hPitch = 0.84 + 0.16 * smoothstep(-0.3, 0.5, sin(vUv.y * 210.0));
        float vPitch = 0.92 + 0.08 * smoothstep(-0.2, 0.5, sin(vUv.x * 320.0));
        col *= hPitch * vPitch;

        // Dark anodized bezel mask around edges.
        float bx = min(vUv.x, 1.0 - vUv.x);
        float by = min(vUv.y, 1.0 - vUv.y);
        float bezel = smoothstep(0.0, 0.03, min(bx, by));
        col = mix(vec3(0.025, 0.03, 0.038), col, bezel);

        col *= mix(0.76, 1.16, uNight);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

// Makes a scaled BoxGeometry cleanly UV-mapped to real-world metre repeats.
function scaledBox(sx: number, sy: number, sz: number, tileM = 4.0): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(sx, sy, sz);
  scaleBoxUVs(geo, sx, sy, sz, tileM);
  return geo;
}

// Cube 10 corner mall: dark-anodized emerald glass curtain wall, champagne spandrel ledges,
// recessed double-height retail arcade, cantilevered glass canopy, and tasteful curved LED wall.
export function buildCube10(
  anchor: LandmarkAnchor,
  quality: QualityConfig,
  scans?: ScanTextures,
): LandmarkBuildResult {
  const group = new THREE.Group();
  group.name = 'landmark-cube-10';
  group.position.set(anchor.x, 0, anchor.z);
  group.rotation.y = 0.34;

  const isLow = quality.tier === 'low';
  const castS = quality.shadows;
  const castDetail = castS && !isLow;

  // High-res refined forest-emerald & smoked bronze reflective curtain wall (4 samplers).
  const emeraldWall = createCurtainWallTextures({
    glassHex: '#285a4c',
    glassAltHex: '#3c6858',
    mullionHex: '#181e22',
    spandrelHex: '#1d3630',
    bays: 8,
    floors: 8,
    litChance: 0.42,
    seed: 10.7,
    warmBias: 0.78,
    anisotropy: isLow ? 2 : 8,
    repeatX: 1.5,
    repeatY: 1.0,
  });

  const glassFacadeMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: emeraldWall.map,
    normalMap: emeraldWall.normalMap,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughnessMap: emeraldWall.roughnessMap,
    roughness: 1.0,
    metalness: 0.72,
    envMapIntensity: 1.48,
    emissive: 0xffffff,
    emissiveMap: emeraldWall.emissiveMap,
    emissiveIntensity: 0.05 + G.uNight.value * 1.15,
  });

  const anodizedMat = new THREE.MeshStandardMaterial({
    color: 0x20262b,
    roughness: 0.34,
    metalness: 0.78,
    envMapIntensity: 1.25,
  });

  const champagneMat = new THREE.MeshStandardMaterial({
    color: 0xc2b8a3,
    roughness: 0.32,
    metalness: 0.74,
    envMapIntensity: 1.35,
  });

  const emeraldFinMat = new THREE.MeshStandardMaterial({
    color: 0x164a3b,
    roughness: 0.28,
    metalness: 0.68,
    envMapIntensity: 1.35,
  });

  const canopyGlassMat = new THREE.MeshStandardMaterial({
    color: 0x628c88,
    transparent: true,
    opacity: 0.62,
    roughness: 0.14,
    metalness: 0.75,
    envMapIntensity: 1.4,
  });

  // Dedicated retail storefront glass curtain wall for Cube 10 double-height ground floor.
  const retailWall = createCurtainWallTextures({
    glassHex: '#20262a',
    glassAltHex: '#2e3430',
    mullionHex: '#101416',
    spandrelHex: '#14181a',
    bays: 8,
    floors: 2,
    litChance: 0.85,
    seed: 14.2,
    warmBias: 0.92,
    anisotropy: isLow ? 2 : 8,
    repeatX: 1.5,
    repeatY: 1.0,
  });

  const retailGlowMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: retailWall.map,
    normalMap: retailWall.normalMap,
    roughnessMap: retailWall.roughnessMap,
    roughness: 1.0,
    metalness: 0.65,
    envMapIntensity: 1.35,
    emissive: 0xffdfad,
    emissiveMap: retailWall.emissiveMap,
    emissiveIntensity: 0.14 + G.uNight.value * 0.92,
  });

  const roofConcreteMat = new THREE.MeshStandardMaterial({
    color: 0x8d9298,
    map: scans?.concrete.map ?? null,
    normalMap: scans?.concrete.normalMap ?? null,
    roughnessMap: scans?.concrete.roughnessMap ?? null,
    roughness: 0.92,
    metalness: 0.06,
  });

  const screenOverlay = makeMediaOverlayTexture('CUBE 10', 'BUKIT BINTANG  •  KL', '#e2b658');
  const screenMat = makeArchitecturalScreenMat(0.35, screenOverlay, 'emerald');

  // Restrained architectural backlit signage (brushed bronze/white on dark charcoal fascia).
  const signTex = makeArchitecturalSignTexture(
    512,
    144,
    '#141a1d',
    '#f4f1ea',
    '#c8a45c',
    'CUBE 10',
    'BUKIT BINTANG',
    3,
  );
  const signMat = new THREE.MeshStandardMaterial({
    map: signTex,
    emissive: 0xffe4b8,
    emissiveMap: signTex,
    emissiveIntensity: 0.18 + G.uNight.value * 0.88,
    roughness: 0.35,
    metalness: 0.3,
  });

  // Main emerald curtain-wall massing positioned cleanly behind Jalan Sultan Ismail monorail corridor.
  const body = new THREE.Mesh(new THREE.BoxGeometry(36, 22, 30), glassFacadeMat);
  body.position.set(10, 17.0, 2);
  body.castShadow = castS;
  body.receiveShadow = true;
  group.add(body);

  // Recessed double-height ground retail showroom bays (y = 0..6.0).
  const groundCore = new THREE.Mesh(new THREE.BoxGeometry(33.2, 6.0, 27.2), retailGlowMat);
  groundCore.position.set(10, 3.0, 2);
  groundCore.receiveShadow = true;
  group.add(groundCore);

  // Dark anodized structural colonnade columns around ground-floor arcade.
  for (let i = 0; i <= 5; i++) {
    const xPos = -7.6 + i * 7.0;
    const colN = new THREE.Mesh(new THREE.BoxGeometry(0.95, 6.2, 0.95), anodizedMat);
    colN.position.set(xPos, 3.1, -12.6);
    colN.castShadow = castDetail;
    group.add(colN);
  }
  for (let i = 0; i <= 4; i++) {
    const zPos = -12.4 + i * 7.1;
    const colW = new THREE.Mesh(new THREE.BoxGeometry(0.95, 6.2, 0.95), anodizedMat);
    colW.position.set(-7.6, 3.1, zPos);
    colW.castShadow = castDetail;
    group.add(colW);
  }

  // Champagne-silver horizontal spandrel cornice ledges wrapping the tower cleanly.
  for (const ly of [6.1, 11.4, 16.8, 22.2, 27.9]) {
    const ledge = new THREE.Mesh(new THREE.BoxGeometry(36.8, 0.52, 30.8), champagneMat);
    ledge.position.set(10, ly, 2);
    ledge.castShadow = castDetail;
    ledge.receiveShadow = true;
    group.add(ledge);
  }

  // Crisp vertical deep-emerald & bronze architectural fins along north and west street facades.
  for (let i = 0; i <= 10; i++) {
    const fx = -7.2 + i * 3.45;
    const finN = new THREE.Mesh(new THREE.BoxGeometry(0.28, 21.8, 0.72), emeraldFinMat);
    finN.position.set(fx, 17.0, -13.15);
    group.add(finN);
  }
  for (let i = 0; i <= 8; i++) {
    const fz = -12.0 + i * 3.48;
    const finW = new THREE.Mesh(new THREE.BoxGeometry(0.72, 21.8, 0.28), emeraldFinMat);
    finW.position.set(-8.15, 17.0, fz);
    group.add(finW);
  }

  // Cantilevered steel-and-glass entrance canopy framing Jalan Bukit Bintang frontage.
  const canopyFrameN = new THREE.Mesh(new THREE.BoxGeometry(28, 0.35, 4.6), anodizedMat);
  canopyFrameN.position.set(10, 6.35, -15.3);
  canopyFrameN.castShadow = castDetail;
  const canopyGlassN = new THREE.Mesh(new THREE.BoxGeometry(27.2, 0.14, 4.1), canopyGlassMat);
  canopyGlassN.position.set(10, 6.52, -15.3);
  group.add(canopyFrameN, canopyGlassN);

  const canopyFrameW = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.35, 20), anodizedMat);
  canopyFrameW.position.set(-10.1, 6.35, 4.5);
  canopyFrameW.castShadow = castDetail;
  const canopyGlassW = new THREE.Mesh(new THREE.BoxGeometry(3.7, 0.14, 19.2), canopyGlassMat);
  canopyGlassW.position.set(-10.1, 6.52, 4.5);
  group.add(canopyFrameW, canopyGlassW);

  // Recessed rooftop parapet screen + concrete deck + HVAC penthouse chillers.
  const roofDeck = new THREE.Mesh(scaledBox(35.2, 0.6, 29.2, 6), roofConcreteMat);
  roofDeck.position.set(10, 28.2, 2);
  roofDeck.receiveShadow = true;
  group.add(roofDeck);

  const crown = new THREE.Mesh(new THREE.BoxGeometry(30.5, 4.8, 24.5), anodizedMat);
  crown.position.set(10, 30.8, 2);
  crown.castShadow = castDetail;
  const crownCap = new THREE.Mesh(new THREE.BoxGeometry(31.2, 0.45, 25.2), champagneMat);
  crownCap.position.set(10, 33.3, 2);
  const hvacA = new THREE.Mesh(scaledBox(10.5, 2.8, 7.0, 4), roofConcreteMat);
  hvacA.position.set(14, 34.6, 4);
  group.add(crown, crownCap, hvacA);

  // Curved dark-bezel architectural corner LED media wall clearing all horizontal ledges & fins by >0.8 m.
  const scrCx = -3.7;
  const scrCz = -8.7;
  const bezelBot = new THREE.Mesh(
    new THREE.CylinderGeometry(7.72, 7.72, 0.55, 24, 1, false, Math.PI * 0.88, Math.PI * 0.76),
    anodizedMat,
  );
  bezelBot.position.set(scrCx, 8.2, scrCz);
  const bezelTop = bezelBot.clone();
  bezelTop.position.y = 21.1;
  const screenBack = new THREE.Mesh(
    new THREE.CylinderGeometry(7.32, 7.32, 12.6, 24, 1, true, Math.PI * 0.89, Math.PI * 0.74),
    anodizedMat,
  );
  screenBack.position.set(scrCx, 14.65, scrCz);
  const curvedScreen = new THREE.Mesh(
    new THREE.CylinderGeometry(7.55, 7.55, 12.4, 28, 1, true, Math.PI * 0.90, Math.PI * 0.72),
    screenMat,
  );
  curvedScreen.position.set(scrCx, 14.65, scrCz);
  group.add(bezelBot, bezelTop, screenBack, curvedScreen);

  // Clean metallic-trimmed "CUBE 10" fascia lettering mounted flush forward of top parapet.
  const signBackN = new THREE.Mesh(new THREE.BoxGeometry(16.6, 4.6, 0.4), anodizedMat);
  signBackN.position.set(12, 30.8, -10.5);
  const signN = new THREE.Mesh(new THREE.PlaneGeometry(16.0, 4.2), signMat);
  signN.position.set(12, 30.8, -10.74);
  signN.rotation.y = Math.PI;

  const signBackW = new THREE.Mesh(new THREE.BoxGeometry(0.4, 4.6, 15.6), anodizedMat);
  signBackW.position.set(-5.5, 30.8, 5);
  const signW = new THREE.Mesh(new THREE.PlaneGeometry(15.0, 4.2), signMat);
  signW.position.set(-5.74, 30.8, 5);
  signW.rotation.y = -Math.PI * 0.5;
  group.add(signBackN, signN, signBackW, signW);

  function update(_dt: number): void {
    const n = G.uNight.value;
    glassFacadeMat.emissiveIntensity = 0.04 + n * 1.15;
    retailGlowMat.emissiveIntensity = 0.14 + n * 0.92;
    signMat.emissiveIntensity = 0.12 + n * 0.95;
  }

  function dispose(): void {
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    emeraldWall.dispose();
    glassFacadeMat.dispose();
    anodizedMat.dispose();
    champagneMat.dispose();
    emeraldFinMat.dispose();
    canopyGlassMat.dispose();
    retailWall.dispose();
    retailGlowMat.dispose();
    roofConcreteMat.dispose();
    screenOverlay.dispose();
    screenMat.dispose();
    signTex.dispose();
    signMat.dispose();
  }

  return { group, update, dispose };
}

// Bukit Bintang Crossing: dark-steel architectural media tower and slender digital totem pylon.
export function buildBukitBintangCorner(
  anchor: LandmarkAnchor,
  quality: QualityConfig,
  scans?: ScanTextures,
): LandmarkBuildResult {
  const group = new THREE.Group();
  group.name = 'landmark-bb-crossing';
  group.position.set(anchor.x, 0, anchor.z);

  const castS = quality.shadows;
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x1b2129,
    roughness: 0.36,
    metalness: 0.78,
    envMapIntensity: 1.25,
  });
  const concMat = new THREE.MeshStandardMaterial({
    color: 0xb0aba2,
    map: scans?.concrete.map ?? null,
    normalMap: scans?.concrete.normalMap ?? null,
    roughnessMap: scans?.concrete.roughnessMap ?? null,
    roughness: 0.88,
    metalness: 0.05,
  });
  const bronzeTrimMat = new THREE.MeshStandardMaterial({
    color: 0x9b8668,
    roughness: 0.34,
    metalness: 0.72,
    envMapIntensity: 1.2,
  });

  const ovA = makeMediaOverlayTexture('BUKIT BINTANG', 'GOLDEN TRIANGLE  •  KL', '#f2a444');
  const ovB = makeMediaOverlayTexture('KL CITY', 'DRIVE SAFE', '#6ec4f2');
  const screenA = makeArchitecturalScreenMat(1.8, ovA, 'sapphire');
  const screenB = makeArchitecturalScreenMat(3.4, ovB, 'emerald');

  const bannerTex = makeArchitecturalSignTexture(
    512,
    128,
    '#141922',
    '#f2ede2',
    '#d4a448',
    'SIMPANG BINTANG',
    'KUALA LUMPUR',
    3,
  );
  const bannerMat = new THREE.MeshStandardMaterial({
    map: bannerTex,
    emissive: 0xffe4aa,
    emissiveMap: bannerTex,
    emissiveIntensity: 0.14 + G.uNight.value * 0.85,
    roughness: 0.38,
    metalness: 0.25,
  });

  // NW corner structural media tower well west of the Monorail guideway.
  const nwTower = new THREE.Mesh(scaledBox(20, 22, 18, 5), concMat);
  nwTower.position.set(-29, 11, -28);
  nwTower.castShadow = castS;
  nwTower.receiveShadow = true;
  group.add(nwTower);

  // Horizontal bronze-anodized cornice bands breaking up tower cladding.
  for (const cy of [5.4, 11.8, 18.2, 22.2]) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(20.6, 0.45, 18.6), frameMat);
    band.position.set(-29, cy, -28);
    group.add(band);
  }
  const nwCap = new THREE.Mesh(new THREE.BoxGeometry(20.9, 0.4, 18.9), bronzeTrimMat);
  nwCap.position.set(-29, 22.55, -28);
  group.add(nwCap);

  // Curved dark-steel framed architectural LED display.
  const nwScreen = new THREE.Mesh(
    new THREE.CylinderGeometry(11.5, 11.5, 14.2, 24, 1, true, Math.PI * 0.05, Math.PI * 0.65),
    screenA,
  );
  nwScreen.position.set(-27, 13.0, -26);
  const nwBezelBot = new THREE.Mesh(
    new THREE.CylinderGeometry(11.68, 11.68, 0.5, 20, 1, false, Math.PI * 0.04, Math.PI * 0.67),
    frameMat,
  );
  nwBezelBot.position.set(-27, 5.75, -26);
  const nwBezelTop = nwBezelBot.clone();
  nwBezelTop.position.y = 20.25;
  group.add(nwScreen, nwBezelBot, nwBezelTop);

  // Metallic "SIMPANG BINTANG" sign mounted cleanly outward past the curved screen and below y=5.75.
  const nwBannerBack = new THREE.Mesh(new THREE.BoxGeometry(14.4, 3.9, 0.35), frameMat);
  nwBannerBack.position.set(-17.4, 3.6, -16.4);
  nwBannerBack.rotation.y = Math.PI * 0.25;
  const nwBanner = new THREE.Mesh(new THREE.PlaneGeometry(13.8, 3.5), bannerMat);
  nwBanner.position.set(-17.2, 3.6, -16.2);
  nwBanner.rotation.y = Math.PI * 0.25;
  group.add(nwBannerBack, nwBanner);

  // Warm night crossing illumination across yellow scramble box.
  const bbGlow = new THREE.PointLight(0xffcb88, 0, 68, 1.5);
  bbGlow.position.set(0, 12, 0);
  group.add(bbGlow);

  // SW corner sleek digital totem pylon framed in dark steel & bronze trim.
  const pylon = new THREE.Mesh(new THREE.BoxGeometry(4.2, 18.2, 4.2), frameMat);
  pylon.position.set(-25, 9.1, 25);
  pylon.castShadow = castS;
  const pylonCap = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.4, 4.5), bronzeTrimMat);
  pylonCap.position.set(-25, 18.3, 25);
  const pylonLed = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 11.4), screenB);
  pylonLed.position.set(-22.75, 10.6, 22.75);
  pylonLed.rotation.y = Math.PI * 0.75;
  group.add(pylon, pylonCap, pylonLed);

  function update(_dt: number): void {
    const n = G.uNight.value;
    bbGlow.intensity = n > 0.05 ? 18 + n * 145 : 0;
    bannerMat.emissiveIntensity = 0.1 + n * 0.92;
  }

  function dispose(): void {
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    frameMat.dispose();
    concMat.dispose();
    bronzeTrimMat.dispose();
    ovA.dispose();
    ovB.dispose();
    screenA.dispose();
    screenB.dispose();
    bannerTex.dispose();
    bannerMat.dispose();
  }

  return { group, update, dispose };
}

// Bintang Pavilion: warm travertine/limestone facade (Poly Haven pavers), fluted monumental columns,
// dark-bronze canopy, recessed bronze-glass atrium, granite Spanish Steps, and 3-tier crystal lotus fountain.
export function buildBintangPavilion(
  anchor: LandmarkAnchor,
  quality: QualityConfig,
  scans?: ScanTextures,
): LandmarkBuildResult {
  const group = new THREE.Group();
  group.name = 'landmark-bintang-pavilion';
  group.position.set(anchor.x, 0, anchor.z);
  group.rotation.y = 0.14;

  const isLow = quality.tier === 'low';
  const castS = quality.shadows;
  const castDetail = castS && !isLow;

  // Warm sunlit cream travertine lifted cleanly from Poly Haven pavers (3 samplers).
  const travertineMap = (() => {
    const img = scans?.pavers.map.image as HTMLImageElement | HTMLCanvasElement | ImageBitmap | undefined;
    if (!img || typeof document === 'undefined') return scans?.pavers.map ?? null;
    try {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 512;
      const ctx = c.getContext('2d');
      if (!ctx) return scans?.pavers.map ?? null;
      ctx.drawImage(img as CanvasImageSource, 0, 0, 512, 512);
      const id = ctx.getImageData(0, 0, 512, 512);
      const d = id.data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
      const scale = 224 / Math.max(12, sum / (512 * 512));
      for (let i = 0; i < d.length; i += 4) {
        const l = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) * scale;
        const g = (l - 224) * 1.15 + 224;
        d[i] = Math.max(0, Math.min(255, Math.round(g * 1.02)));
        d[i + 1] = Math.max(0, Math.min(255, Math.round(g * 0.98)));
        d[i + 2] = Math.max(0, Math.min(255, Math.round(g * 0.88)));
      }
      ctx.putImageData(id, 0, 0);
      const tex = new THREE.CanvasTexture(c);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = isLow ? 2 : 8;
      tex.needsUpdate = true;
      return tex;
    } catch {
      return scans?.pavers.map ?? null;
    }
  })();

  const stoneMat = new THREE.MeshStandardMaterial({
    color: 0xf4ead8,
    map: travertineMap,
    normalMap: scans?.pavers.normalMap ?? null,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: scans?.pavers.roughnessMap ?? null,
    roughness: 0.82,
    metalness: 0.05,
    emissive: 0xffd596,
    emissiveIntensity: 0.02 + G.uNight.value * 0.16,
  });

  // Two-tone honed light-grey granite for entrance steps and fountain coping.
  const graniteMat = new THREE.MeshStandardMaterial({
    color: 0xc2beb6,
    map: scans?.concrete.map ?? null,
    normalMap: scans?.concrete.normalMap ?? null,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: scans?.concrete.roughnessMap ?? null,
    roughness: 0.76,
    metalness: 0.08,
  });

  const bronzeMat = new THREE.MeshStandardMaterial({
    color: 0x3b3024,
    roughness: 0.34,
    metalness: 0.78,
    envMapIntensity: 1.35,
  });

  const champagneGoldMat = new THREE.MeshStandardMaterial({
    color: 0xcba65e,
    roughness: 0.30,
    metalness: 0.80,
    envMapIntensity: 1.4,
  });

  // Multi-pane bronze reflective curtain-wall atrium (4 samplers).
  const atriumSet = createCurtainWallTextures({
    glassHex: '#5a5042',
    glassAltHex: '#465862',
    mullionHex: '#282018',
    spandrelHex: '#33281e',
    bays: 6,
    floors: 6,
    litChance: 0.62,
    seed: 22.4,
    warmBias: 0.94,
    anisotropy: isLow ? 2 : 8,
    repeatX: 1.6,
    repeatY: 1.0,
  });

  const atriumMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: atriumSet.map,
    normalMap: atriumSet.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: atriumSet.roughnessMap,
    roughness: 1.0,
    metalness: 0.72,
    envMapIntensity: 1.48,
    emissive: 0xffffff,
    emissiveMap: atriumSet.emissiveMap,
    emissiveIntensity: 0.06 + G.uNight.value * 1.18,
  });

  const coveGlowMat = new THREE.MeshBasicMaterial({ color: 0xffd288 });

  const fountainWaterMat = new THREE.ShaderMaterial({
    transparent: true,
    uniforms: {
      uTime: G.uTime,
      uNight: G.uNight,
      uSunDir: G.uSunDir,
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWp;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWp = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uNight;
      uniform vec3 uSunDir;
      varying vec2 vUv;
      varying vec3 vWp;
      void main() {
        vec2 c = vUv - vec2(0.5);
        float d = length(c) * 2.0;
        float r1 = 0.5 + 0.5 * sin(d * 28.0 - uTime * 4.2);
        float r2 = 0.5 + 0.5 * sin(vUv.x * 22.0 + vUv.y * 16.0 - uTime * 3.1);
        vec3 deep = mix(vec3(0.06, 0.28, 0.38), vec3(0.04, 0.16, 0.24), uNight);
        vec3 caustic = mix(vec3(0.46, 0.84, 0.96), vec3(1.0, 0.82, 0.44), uNight * 0.75);
        float foam = smoothstep(0.76, 1.0, r1 * 0.65 + r2 * 0.35);
        vec3 col = mix(deep, caustic, foam * 0.55 + (1.0 - smoothstep(0.0, 0.55, d)) * 0.35);
        vec3 viewDir = normalize(cameraPosition - vWp);
        float fres = pow(1.0 - max(viewDir.y, 0.0), 2.5);
        col += vec3(0.58, 0.76, 0.92) * fres * (1.0 - uNight * 0.5) * 0.35;
        float sparkle = pow(max(0.0, sin(d * 50.0 - uTime * 7.0) * cos(atan(c.y, c.x) * 18.0)), 8.0);
        col += vec3(1.0, 0.94, 0.78) * sparkle * mix(0.65, 1.15, uNight);
        gl_FragColor = vec4(col, 0.86);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const jetMat = new THREE.MeshBasicMaterial({
    color: 0xe6f6ff,
    transparent: true,
    opacity: 0.58,
  });

  const signTex = makeArchitecturalSignTexture(
    512,
    128,
    '#241b13',
    '#f4dca0',
    '#c89d42',
    'BINTANG PAVILION',
    'KUALA LUMPUR',
    3,
  );
  const signMat = new THREE.MeshStandardMaterial({
    map: signTex,
    emissive: 0xffe2a0,
    emissiveMap: signTex,
    emissiveIntensity: 0.16 + G.uNight.value * 0.92,
    roughness: 0.32,
    metalness: 0.45,
  });

  // Main warm travertine mall block with recessed central atrium niche.
  const leftWing = new THREE.Mesh(scaledBox(18, 30, 38, 6), stoneMat);
  leftWing.position.set(-28, 15, -20);
  leftWing.castShadow = castS;
  leftWing.receiveShadow = true;
  const rightWing = new THREE.Mesh(scaledBox(18, 30, 38, 6), stoneMat);
  rightWing.position.set(28, 15, -20);
  rightWing.castShadow = castS;
  rightWing.receiveShadow = true;
  const backCore = new THREE.Mesh(scaledBox(40, 30, 33, 6), stoneMat);
  backCore.position.set(0, 15, -22.5);
  backCore.receiveShadow = true;
  group.add(leftWing, rightWing, backCore);

  // Classical stepped limestone roof entablature & parapet coping.
  const entab = new THREE.Mesh(scaledBox(76.2, 2.2, 40.4, 6), stoneMat);
  entab.position.set(0, 30.8, -19.5);
  entab.castShadow = castDetail;
  const cornice = new THREE.Mesh(new THREE.BoxGeometry(77.6, 0.75, 41.8), champagneGoldMat);
  cornice.position.set(0, 32.15, -19.5);
  const roofTrim = new THREE.Mesh(scaledBox(38, 2.6, 18, 6), atriumMat);
  roofTrim.position.set(0, 33.4, -20);
  group.add(entab, cornice, roofTrim);

  // Deeply recessed multi-pane reflective bronze-glass atrium wall.
  const atriumGlass = new THREE.Mesh(new THREE.BoxGeometry(38.2, 25.4, 1.4), atriumMat);
  atriumGlass.position.set(0, 13.8, -5.6);
  atriumGlass.receiveShadow = true;
  group.add(atriumGlass);

  // Bronze vertical atrium pilasters dividing glass facade crisply.
  for (let i = -2; i <= 2; i++) {
    const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.65, 25.8, 0.9), bronzeMat);
    mullion.position.set(i * 9.0, 13.8, -4.6);
    group.add(mullion);
  }

  // Monumental fluted limestone columns with granite plinths and stepped bronze capitals.
  for (const cx of [-31, -21, 21, 31]) {
    const plinth = new THREE.Mesh(scaledBox(3.8, 2.4, 3.8, 3), graniteMat);
    plinth.position.set(cx, 1.2, 0.4);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1.42, 1.62, 24.4, 18), stoneMat);
    shaft.position.set(cx, 14.6, 0.4);
    shaft.castShadow = castDetail;
    shaft.receiveShadow = true;
    const cap = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.2, 3.8), champagneGoldMat);
    cap.position.set(cx, 27.2, 0.4);
    const uplight = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.16, 0.35), coveGlowMat);
    uplight.position.set(cx, 2.48, 2.15);
    group.add(plinth, shaft, cap, uplight);
  }

  // Sculpted cantilevered dark-bronze entrance canopy with recessed warm soffit strips.
  const canopyDeck = new THREE.Mesh(new THREE.BoxGeometry(44, 1.15, 13.5), bronzeMat);
  canopyDeck.position.set(0, 13.4, 2.0);
  canopyDeck.castShadow = castDetail;
  const canopyRim = new THREE.Mesh(new THREE.BoxGeometry(44.8, 0.35, 14.2), champagneGoldMat);
  canopyRim.position.set(0, 13.95, 2.0);
  const soffitStrip = new THREE.Mesh(new THREE.PlaneGeometry(38, 8.6), coveGlowMat);
  soffitStrip.rotation.x = Math.PI * 0.5;
  soffitStrip.position.set(0, 12.78, 2.2);
  group.add(canopyDeck, canopyRim, soffitStrip);

  // Wide terraced honed-granite Spanish Steps flanked by bronze handrail balustrades.
  for (let s = 0; s < 6; s++) {
    const w = 36 - s * 1.4;
    const step = new THREE.Mesh(scaledBox(w, 0.72, 2.25, 4), graniteMat);
    step.position.set(0, 0.36 + (5 - s) * 0.72, 5.2 + s * 2.1);
    step.castShadow = castDetail;
    step.receiveShadow = true;
    group.add(step);
  }
  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.9, 13.4), bronzeMat);
    rail.position.set(side * 16.5, 2.8, 10.6);
    rail.rotation.x = 0.32;
    group.add(rail);
  }

  // Crisp "BINTANG PAVILION" brushed-gold architectural fascia mounted cleanly forward of entablature.
  const signFrame = new THREE.Mesh(new THREE.BoxGeometry(31.4, 6.2, 0.55), bronzeMat);
  signFrame.position.set(0, 27.6, 1.05);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(30.4, 5.7), signMat);
  sign.position.set(0, 27.6, 1.38);
  group.add(signFrame, sign);

  // Sparkling 3-tier sculpted crystal lotus fountain centered on the entrance plaza.
  const basin = new THREE.Mesh(new THREE.CylinderGeometry(10.6, 11.4, 1.35, 28), graniteMat);
  basin.position.set(0, 0.675, 31);
  basin.castShadow = castDetail;
  basin.receiveShadow = true;
  const basinLip = new THREE.Mesh(new THREE.TorusGeometry(10.55, 0.42, 10, 32), stoneMat);
  basinLip.rotation.x = Math.PI * 0.5;
  basinLip.position.set(0, 1.35, 31);
  const pool = new THREE.Mesh(new THREE.CylinderGeometry(10.1, 10.1, 0.2, 28), fountainWaterMat);
  pool.position.set(0, 1.24, 31);
  group.add(basin, basinLip, pool);

  // Sculpted LatheGeometry lotus bowls instead of raw flat cylinders.
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 2.4, 7.6, 16), bronzeMat);
  stem.position.set(0, 4.4, 31);
  group.add(stem);

  const bowlConfigs: Array<[number, number]> = [
    [6.6, 2.9],
    [4.4, 5.5],
    [2.5, 7.9],
  ];
  for (const [r, ty] of bowlConfigs) {
    const profile = [
      new THREE.Vector2(0.4, 0),
      new THREE.Vector2(r * 0.35, 0.15),
      new THREE.Vector2(r * 0.78, 0.55),
      new THREE.Vector2(r, 1.05),
      new THREE.Vector2(r * 0.94, 1.15),
      new THREE.Vector2(r * 0.7, 0.72),
      new THREE.Vector2(0.4, 0.42),
    ];
    const bowl = new THREE.Mesh(new THREE.LatheGeometry(profile, 24), champagneGoldMat);
    bowl.position.set(0, ty, 31);
    bowl.castShadow = castDetail;
    const curtain = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 0.93, r * 0.86, 1.55, 22, 1, true),
      fountainWaterMat,
    );
    curtain.position.set(0, ty - 0.1, 31);
    group.add(bowl, curtain);
  }

  // Graceful arcing parabolic water jets leaping inward from rim nozzles.
  const jetCount = isLow ? 8 : 12;
  for (let i = 0; i < jetCount; i++) {
    const a = (i / jetCount) * Math.PI * 2;
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      const rad = 8.9 * (1 - t * 0.65);
      const y = 1.45 + Math.sin(t * Math.PI) * 3.8;
      pts.push(new THREE.Vector3(Math.cos(a) * rad, y, 31 + Math.sin(a) * rad));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const jet = new THREE.Mesh(new THREE.TubeGeometry(curve, 10, 0.08, 6, false), jetMat);
    group.add(jet);
  }

  const peakCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.85, 0.55, 16), champagneGoldMat);
  peakCollar.position.set(0, 9.1, 31);
  const crystalPeak = new THREE.Mesh(new THREE.OctahedronGeometry(1.15, 0), fountainWaterMat);
  crystalPeak.scale.set(1.0, 1.75, 1.0);
  crystalPeak.position.set(0, 10.9, 31);
  crystalPeak.userData.dynamic = true;
  group.add(peakCollar, crystalPeak);

  function update(_dt: number): void {
    const n = G.uNight.value;
    stoneMat.emissiveIntensity = 0.02 + n * 0.18;
    atriumMat.emissiveIntensity = 0.06 + n * 1.18;
    signMat.emissiveIntensity = 0.12 + n * 0.95;
    crystalPeak.rotation.y += 0.015;
    jetMat.opacity = 0.45 + n * 0.3;
  }

  function dispose(): void {
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    stoneMat.dispose();
    if (travertineMap && travertineMap !== scans?.pavers.map) travertineMap.dispose();
    graniteMat.dispose();
    bronzeMat.dispose();
    champagneGoldMat.dispose();
    atriumSet.dispose();
    atriumMat.dispose();
    coveGlowMat.dispose();
    fountainWaterMat.dispose();
    jetMat.dispose();
    signTex.dispose();
    signMat.dispose();
  }

  return { group, update, dispose };
}

// Jalan Alor gateway arch: carved upturned eaves, stepped cross-beam brackets, granite plinths,
// ribbed silk lanterns with gold caps & tassels on catenary cables, and warm hawker pools.
export function buildJalanAlorArch(
  _anchor: LandmarkAnchor,
  quality: QualityConfig,
  scans?: ScanTextures,
): LandmarkBuildResult {
  const group = new THREE.Group();
  group.name = 'landmark-jalan-alor-arch';
  group.position.set(-206, 0, 33);
  group.rotation.y = Math.atan2(-131.2, 104.4);

  const castS = quality.shadows;
  const castDetail = castS && quality.tier !== 'low';
  const redMat = new THREE.MeshStandardMaterial({
    color: 0x9e181e,
    emissive: 0x520b0e,
    emissiveIntensity: 0.14,
    roughness: 0.36,
    metalness: 0.18,
  });
  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xdba938,
    emissive: 0x8f6210,
    emissiveIntensity: 0.22,
    roughness: 0.28,
    metalness: 0.78,
    envMapIntensity: 1.35,
  });
  const roofDarkMat = new THREE.MeshStandardMaterial({
    color: 0x26292e,
    roughness: 0.42,
    metalness: 0.45,
  });
  const graniteMat = new THREE.MeshStandardMaterial({
    color: 0x8a8780,
    map: scans?.concrete.map ?? null,
    normalMap: scans?.concrete.normalMap ?? null,
    roughnessMap: scans?.concrete.roughnessMap ?? null,
    roughness: 0.85,
  });
  const lanternMat = new THREE.MeshStandardMaterial({
    color: 0xe62c1c,
    emissive: 0xff3b14,
    emissiveIntensity: 0.65,
    roughness: 0.55,
  });
  const signTex = makeArchitecturalSignTexture(
    512,
    160,
    '#6e0f14',
    '#ffe066',
    '#e3a826',
    'JALAN ALOR',
    'FOOD STREET',
    4,
  );
  const signMat = new THREE.MeshStandardMaterial({
    map: signTex,
    emissive: 0xffcc70,
    emissiveMap: signTex,
    emissiveIntensity: 0.22 + G.uNight.value * 0.92,
    roughness: 0.35,
    side: THREE.FrontSide,
  });

  const span = 10.6;
  for (const side of [-1, 1]) {
    const px = side * (span * 0.5);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.5, 8.2, 12), redMat);
    post.position.set(px, 4.1, 0);
    post.castShadow = castS;
    const base = new THREE.Mesh(scaledBox(1.38, 1.15, 1.38, 2), graniteMat);
    base.position.set(px, 0.575, 0);
    const baseCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.62, 0.32, 12), goldMat);
    baseCollar.position.set(px, 1.25, 0);
    // Decorative side eave caps above each pillar.
    const capBeam = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.4, 1.8), roofDarkMat);
    capBeam.position.set(px, 8.4, 0);
    const capTrim = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.22, 1.9), goldMat);
    capTrim.position.set(px, 8.65, 0);
    group.add(post, base, baseCollar, capBeam, capTrim);
  }

  // Primary & upper lintels with carved dougong-style stepped brackets underneath.
  const lowerBeam = new THREE.Mesh(new THREE.BoxGeometry(span + 2.6, 0.72, 0.88), redMat);
  lowerBeam.position.set(0, 7.1, 0);
  lowerBeam.castShadow = castDetail;
  const upperBeam = new THREE.Mesh(new THREE.BoxGeometry(span + 3.8, 0.56, 1.15), redMat);
  upperBeam.position.set(0, 8.05, 0);
  group.add(lowerBeam, upperBeam);

  for (let i = -4; i <= 4; i++) {
    const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.44, 0.92), goldMat);
    bracket.position.set(i * 1.35, 7.68, 0);
    group.add(bracket);
  }

  // Sculpted curved upturned ceremonial roof profile sitting flush on the upper beam.
  const roofShape = new THREE.Shape();
  const halfR = span * 0.5 + 2.7;
  roofShape.moveTo(-halfR, 8.58);
  roofShape.quadraticCurveTo(-halfR * 0.72, 8.15, -halfR * 0.36, 8.95);
  roofShape.lineTo(0, 9.85);
  roofShape.lineTo(halfR * 0.36, 8.95);
  roofShape.quadraticCurveTo(halfR * 0.72, 8.15, halfR, 8.58);
  roofShape.lineTo(halfR, 8.98);
  roofShape.quadraticCurveTo(halfR * 0.68, 8.65, halfR * 0.32, 9.45);
  roofShape.lineTo(0, 10.35);
  roofShape.lineTo(-halfR * 0.32, 9.45);
  roofShape.quadraticCurveTo(-halfR * 0.68, 8.65, -halfR, 8.98);
  roofShape.closePath();

  const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 2.35, bevelEnabled: false });
  roofGeo.translate(0, 0, -1.175);
  const roofMesh = new THREE.Mesh(roofGeo, roofDarkMat);
  roofMesh.castShadow = castDetail;
  const ridgeOrb = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 10), goldMat);
  ridgeOrb.position.set(0, 10.65, 0);
  const leftTip = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.85, 8), goldMat);
  leftTip.position.set(-halfR + 0.1, 9.3, 0);
  leftTip.rotation.z = 0.42;
  const rightTip = leftTip.clone();
  rightTip.position.x = halfR - 0.1;
  rightTip.rotation.z = -0.42;
  group.add(roofMesh, ridgeOrb, leftTip, rightTip);

  // Paired opposing single-sided plaques mounted cleanly proud of lintel brackets (zero poke-through).
  const signBackFrame = new THREE.Mesh(new THREE.BoxGeometry(8.1, 2.7, 0.18), goldMat);
  signBackFrame.position.set(0, 7.15, 0.62);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(7.8, 2.45), signMat);
  sign.position.set(0, 7.15, 0.74);
  const signBackFrame2 = signBackFrame.clone();
  signBackFrame2.position.z = -0.62;
  const signBack = new THREE.Mesh(new THREE.PlaneGeometry(7.8, 2.45), signMat);
  signBack.position.set(0, 7.15, -0.74);
  signBack.rotation.y = Math.PI;
  group.add(signBackFrame, sign, signBackFrame2, signBack);

  // Ribbed red silk lanterns with gold caps and tassels hanging under the archway.
  const lanternGeo = new THREE.SphereGeometry(0.45, 10, 8);
  const capGeo = new THREE.CylinderGeometry(0.18, 0.22, 0.14, 8);
  const tasselGeo = new THREE.CylinderGeometry(0.04, 0.08, 0.36, 6);
  for (let i = -3; i <= 3; i++) {
    const lx = i * 1.45;
    const l = new THREE.Mesh(lanternGeo, lanternMat);
    l.scale.set(1.0, 1.24, 1.0);
    l.position.set(lx, 6.08, 0.15);
    const topCap = new THREE.Mesh(capGeo, goldMat);
    topCap.position.set(lx, 6.62, 0.15);
    const botCap = new THREE.Mesh(capGeo, goldMat);
    botCap.position.set(lx, 5.54, 0.15);
    const tassel = new THREE.Mesh(tasselGeo, goldMat);
    tassel.position.set(lx, 5.30, 0.15);
    group.add(l, topCap, botCap, tassel);
  }

  // Warm hawker street-level light pools (disabled on low mobile tier; scaled off in daylight).
  const pools: THREE.PointLight[] = [];
  if (quality.tier !== 'low') {
    for (const dz of [-4, 18, 42]) {
      const pl = new THREE.PointLight(0xffa448, 0, 48, 1.6);
      pl.position.set(0, 5.6, dz);
      group.add(pl);
      pools.push(pl);
    }
  }

  // Thin dark catenary cables + crisp glowing festoon globes draped down Jalan Alor.
  const warmBulbMat = new THREE.MeshBasicMaterial({ color: 0xffd066 });
  const cableMat = new THREE.LineBasicMaterial({ color: 0x1a1718 });
  const cablePts: number[] = [];
  const festoonGeo = new THREE.SphereGeometry(0.14, 6, 6);
  const festoonPositions: Array<[number, number, number]> = [];
  for (let row = 0; row < 8; row++) {
    const rz = -12 + row * 9.5;
    const segs = 12;
    for (let s = 0; s < segs; s++) {
      const t0 = (s / segs) * 2 - 1;
      const t1 = ((s + 1) / segs) * 2 - 1;
      const y0 = 5.65 - Math.cos(t0 * Math.PI * 0.5) * 0.72;
      const y1 = 5.65 - Math.cos(t1 * Math.PI * 0.5) * 0.72;
      cablePts.push(t0 * 5.2, y0, rz, t1 * 5.2, y1, rz);
    }
    for (let k = -4; k <= 4; k++) {
      const t = k / 4;
      const rx = t * 5.2;
      const ry = 5.52 - Math.cos(t * Math.PI * 0.5) * 0.72;
      festoonPositions.push([rx, ry, rz]);
    }
  }
  const cableGeo = new THREE.BufferGeometry();
  cableGeo.setAttribute('position', new THREE.Float32BufferAttribute(cablePts, 3));
  group.add(new THREE.LineSegments(cableGeo, cableMat));

  const festoons = new THREE.InstancedMesh(festoonGeo, warmBulbMat, festoonPositions.length);
  festoons.frustumCulled = false;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < festoonPositions.length; i++) {
    const [fx, fy, fz] = festoonPositions[i];
    dummy.position.set(fx, fy, fz);
    dummy.updateMatrix();
    festoons.setMatrixAt(i, dummy.matrix);
  }
  festoons.instanceMatrix.needsUpdate = true;
  group.add(festoons);

  // Subtle rising wok steam plumes near Jalan Alor curbs on desktop quality.
  const steamMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: G.uTime,
      uNight: G.uNight,
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying float vPhase;
      void main() {
        vUv = uv;
        vPhase = position.x * 0.7 + position.z * 0.3;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uNight;
      varying vec2 vUv;
      varying float vPhase;
      void main() {
        float sway = sin(vUv.y * 5.0 - uTime * 2.1 + vPhase) * 0.14;
        vec2 p = vec2(vUv.x - 0.5 + sway, vUv.y - 0.45);
        float soft = smoothstep(0.48, 0.06, length(p * vec2(1.45, 0.95)));
        float env = smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.28, vUv.y);
        vec3 col = mix(vec3(0.95, 0.90, 0.85), vec3(1.0, 0.76, 0.48), uNight);
        float alpha = soft * env * mix(0.12, 0.24, uNight);
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  if (quality.tier !== 'low') {
    const steamSpots: Array<[number, number]> = [
      [-3.8, -8],
      [3.9, 6],
      [-3.7, 20],
      [3.8, 34],
    ];
    for (const [sx, sz] of steamSpots) {
      const plume = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 4.2), steamMat);
      plume.position.set(sx, 2.5, sz);
      plume.userData.dynamic = true;
      group.add(plume);
    }
  }

  function update(_dt: number): void {
    const n = G.uNight.value;
    redMat.emissiveIntensity = 0.06 + n * 0.52;
    goldMat.emissiveIntensity = 0.12 + n * 0.72;
    lanternMat.emissiveIntensity = 0.28 + n * 1.45;
    signMat.emissiveIntensity = 0.16 + n * 0.98;
    for (const pl of pools) {
      pl.intensity = n > 0.05 ? 25 + n * 165 : 0;
    }
  }

  function dispose(): void {
    group.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) o.geometry.dispose();
    });
    redMat.dispose();
    goldMat.dispose();
    roofDarkMat.dispose();
    graniteMat.dispose();
    lanternMat.dispose();
    warmBulbMat.dispose();
    cableMat.dispose();
    steamMat.dispose();
    signTex.dispose();
    signMat.dispose();
  }

  return { group, update, dispose };
}
