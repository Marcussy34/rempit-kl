import * as THREE from 'three';
import { G } from '../../core/shared.ts';
import type { LandmarkAnchor, QualityConfig } from '../../core/types.ts';
import { scaleBoxUVs } from '../buildings.ts';
import type { ScanTextures } from '../scans.ts';
import { SIDEWALK_Y } from '../world.ts';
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
): THREE.Texture {
  if (typeof document === 'undefined') {
    const dt = new THREE.DataTexture(new Uint8Array([32, 36, 42, 255]), 1, 1, THREE.RGBAFormat);
    dt.colorSpace = THREE.SRGBColorSpace;
    dt.needsUpdate = true;
    return dt;
  }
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
function makeMediaOverlayTexture(line1: string, line2: string, accentHex: string): THREE.Texture {
  if (typeof document === 'undefined') {
    const dt = new THREE.DataTexture(new Uint8Array([240, 220, 160, 255]), 1, 1, THREE.RGBAFormat);
    dt.colorSpace = THREE.SRGBColorSpace;
    dt.needsUpdate = true;
    return dt;
  }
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

        // Crisp typographic overlay centered across curved glass media screen.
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

        // Gently push past 1.15 HDR bloom threshold at dusk/night for clean selective glow.
        col *= mix(0.78, 1.32, uNight);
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

// Extrudes a clean horizontal ring sector in XZ matching CylinderGeometry theta convention (x = r*sin, z = r*cos).
function buildArcRingGeo(
  innerR: number,
  outerR: number,
  thetaStart: number,
  thetaLength: number,
  thickness: number,
  segs = 24,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i <= segs; i++) {
    const a = thetaStart + (i / segs) * thetaLength;
    const x = Math.sin(a) * outerR;
    // Shape Y maps to -Z after rotateX(-PI/2), so store -cos(a)*r in shape Y.
    const y = -Math.cos(a) * outerR;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  for (let i = segs; i >= 0; i--) {
    const a = thetaStart + (i / segs) * thetaLength;
    shape.lineTo(Math.sin(a) * innerR, -Math.cos(a) * innerR);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
  geo.rotateX(-Math.PI * 0.5);
  return geo;
}

// Hybrid 1:1 Cube 10 architectural corner showcase mounted cleanly proud of real OSM Lot 10.
// Real OSM Lot 10 (heroTag: 'lot10', h = 29 m) renders natively in emerald curtain-wall glass;
// its curved NW corner fits a circle at world (61.65, -3.06), r = 30.40 m, theta = [3.723, 4.770].
export function buildCube10(
  anchor: LandmarkAnchor,
  quality: QualityConfig,
  scans?: ScanTextures,
): LandmarkBuildResult {
  const group = new THREE.Group();
  group.name = 'landmark-cube-10';
  group.position.set(anchor.x, 0, anchor.z);

  const isLow = quality.tier === 'low';
  const castDetail = quality.shadows && !isLow;

  // Offset from landmark anchor (44.5, 44.2) to Lot 10's verified OSM NW corner circle center (61.65, -3.06).
  const cx = 61.65 - anchor.x;
  const cz = -3.06 - anchor.z;
  const wallR = 30.40;
  const thetaStart = 3.74;
  const thetaLen = 0.99;

  const anodizedMat = new THREE.MeshStandardMaterial({
    color: 0x1e2429,
    roughness: 0.34,
    metalness: 0.78,
    envMapIntensity: 1.25,
  });

  const champagneMat = new THREE.MeshStandardMaterial({
    color: 0xc8a962,
    roughness: 0.30,
    metalness: 0.78,
    envMapIntensity: 1.38,
  });

  const graniteMat = new THREE.MeshStandardMaterial({
    color: 0x9b9890,
    map: scans?.concrete.map ?? null,
    normalMap: scans?.concrete.normalMap ?? null,
    roughnessMap: scans?.concrete.roughnessMap ?? null,
    roughness: 0.84,
    metalness: 0.06,
  });

  const canopyGlassMat = new THREE.MeshStandardMaterial({
    color: 0x3b7268,
    transparent: true,
    opacity: 0.62,
    roughness: 0.14,
    metalness: 0.75,
    envMapIntensity: 1.4,
  });

  const screenOverlay = makeMediaOverlayTexture('CUBE 10', 'BUKIT BINTANG  •  KL', '#e2b658');
  const screenMat = makeArchitecturalScreenMat(0.35, screenOverlay, 'emerald');

  const signTex = makeArchitecturalSignTexture(
    512,
    144,
    '#141a1d',
    '#f6f1e6',
    '#d2aa54',
    'CUBE 10',
    'BUKIT BINTANG',
    3,
  );
  const signMat = new THREE.MeshStandardMaterial({
    map: signTex,
    emissive: 0xffe4b8,
    emissiveMap: signTex,
    emissiveIntensity: 0.18 + G.uNight.value * 1.15,
    roughness: 0.32,
    metalness: 0.35,
  });

  // 1. Sculpted dark-bezel curved emerald LED media wall mounted 0.78 m proud of Lot 10's curved corner.
  const screenBack = new THREE.Mesh(
    new THREE.CylinderGeometry(wallR + 0.45, wallR + 0.45, 13.0, 24, 1, true, thetaStart, thetaLen),
    anodizedMat,
  );
  screenBack.position.set(cx, 15.0, cz);

  const curvedScreen = new THREE.Mesh(
    new THREE.CylinderGeometry(wallR + 0.78, wallR + 0.78, 12.5, 28, 1, true, thetaStart + 0.015, thetaLen - 0.03),
    screenMat,
  );
  curvedScreen.position.set(cx, 15.0, cz);

  const bezelBot = new THREE.Mesh(
    buildArcRingGeo(wallR + 0.15, wallR + 1.12, thetaStart - 0.01, thetaLen + 0.02, 0.52, 24),
    anodizedMat,
  );
  bezelBot.position.set(cx, 8.2, cz);

  const bezelTop = new THREE.Mesh(
    buildArcRingGeo(wallR + 0.15, wallR + 1.12, thetaStart - 0.01, thetaLen + 0.02, 0.52, 24),
    anodizedMat,
  );
  bezelTop.position.set(cx, 21.3, cz);

  const trimBot = new THREE.Mesh(
    buildArcRingGeo(wallR + 1.05, wallR + 1.20, thetaStart - 0.01, thetaLen + 0.02, 0.16, 24),
    champagneMat,
  );
  trimBot.position.set(cx, 8.38, cz);

  const trimTop = new THREE.Mesh(
    buildArcRingGeo(wallR + 1.05, wallR + 1.20, thetaStart - 0.01, thetaLen + 0.02, 0.16, 24),
    champagneMat,
  );
  trimTop.position.set(cx, 21.52, cz);

  group.add(screenBack, curvedScreen, bezelBot, bezelTop, trimBot, trimTop);

  // Vertical anodized corner framing mullions bracketing the LED wall cleanly from canopy to parapet.
  for (const a of [thetaStart - 0.01, thetaStart + thetaLen + 0.01]) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.55, 22.6, 0.95), anodizedMat);
    fin.position.set(cx + Math.sin(a) * (wallR + 0.65), 17.8, cz + Math.cos(a) * (wallR + 0.65));
    fin.rotation.y = a;
    group.add(fin);
  }

  // 2. Double-height anodized colonnade canopy wrapping the curved plaza corner (anchored on SIDEWALK_Y = 0.14).
  const canopyFrameOuter = new THREE.Mesh(
    buildArcRingGeo(wallR + 3.45, wallR + 3.85, thetaStart - 0.02, thetaLen + 0.04, 0.42, 24),
    anodizedMat,
  );
  canopyFrameOuter.position.set(cx, 6.22, cz);
  canopyFrameOuter.castShadow = castDetail;

  const canopyTrimLip = new THREE.Mesh(
    buildArcRingGeo(wallR + 3.82, wallR + 3.94, thetaStart - 0.02, thetaLen + 0.04, 0.16, 24),
    champagneMat,
  );
  canopyTrimLip.position.set(cx, 6.36, cz);

  const canopyGlass = new THREE.Mesh(
    buildArcRingGeo(wallR + 0.15, wallR + 3.5, thetaStart - 0.01, thetaLen + 0.02, 0.12, 24),
    canopyGlassMat,
  );
  canopyGlass.position.set(cx, 6.42, cz);
  group.add(canopyFrameOuter, canopyTrimLip, canopyGlass);

  // 6 slim structural colonnade columns along r = 33.5 m (verified 7.85..19.2 m clear of road asphalt).
  const colCount = 6;
  const colH = 6.22 - SIDEWALK_Y;
  for (let i = 0; i < colCount; i++) {
    const a = thetaStart + 0.04 + (i / (colCount - 1)) * (thetaLen - 0.08);
    const colX = cx + Math.sin(a) * (wallR + 3.15);
    const colZ = cz + Math.cos(a) * (wallR + 3.15);
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.56, 10), graniteMat);
    plinth.position.set(colX, SIDEWALK_Y + 0.28, colZ);
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.30, colH - 0.56, 10), anodizedMat);
    col.position.set(colX, SIDEWALK_Y + 0.56 + (colH - 0.56) * 0.5, colZ);
    col.castShadow = castDetail;
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.30, 3.25), anodizedMat);
    beam.position.set(cx + Math.sin(a) * (wallR + 1.8), 6.28, cz + Math.cos(a) * (wallR + 1.8));
    beam.rotation.y = a;
    group.add(plinth, col, beam);
  }

  // 3. Brushed-gold "CUBE 10" corner crown fascia rising cleanly above Lot 10's 29.08 m OSM roofline.
  const crownBack = new THREE.Mesh(
    new THREE.CylinderGeometry(wallR + 0.42, wallR + 0.42, 4.4, 24, 1, true, thetaStart - 0.02, thetaLen + 0.04),
    anodizedMat,
  );
  crownBack.position.set(cx, 31.25, cz);

  const crownCap = new THREE.Mesh(
    buildArcRingGeo(wallR - 0.2, wallR + 0.88, thetaStart - 0.02, thetaLen + 0.04, 0.36, 24),
    champagneMat,
  );
  crownCap.position.set(cx, 33.42, cz);

  const crownSign = new THREE.Mesh(
    new THREE.CylinderGeometry(wallR + 0.72, wallR + 0.72, 3.6, 24, 1, true, thetaStart + 0.14, thetaLen - 0.28),
    signMat,
  );
  crownSign.position.set(cx, 31.25, cz);
  group.add(crownBack, crownCap, crownSign);

  function update(_dt: number): void {
    const n = G.uNight.value;
    signMat.emissiveIntensity = 0.14 + n * 1.15;
  }

  function dispose(): void {
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    anodizedMat.dispose();
    champagneMat.dispose();
    graniteMat.dispose();
    canopyGlassMat.dispose();
    screenOverlay.dispose();
    screenMat.dispose();
    signTex.dispose();
    signMat.dispose();
  }

  return { group, update, dispose };
}

// Bukit Bintang Crossing: dark-steel architectural corner media pylons raised cleanly on SIDEWALK_Y = 0.14
// (positioned on verified open sidewalk plazas clear of both roads and real 1:1 OSM buildings).
export function buildBukitBintangCorner(
  anchor: LandmarkAnchor,
  quality: QualityConfig,
  scans?: ScanTextures,
): LandmarkBuildResult {
  const group = new THREE.Group();
  group.name = 'landmark-bb-crossing';
  group.position.set(anchor.x, 0, anchor.z);

  const isLow = quality.tier === 'low';
  const castS = quality.shadows && !isLow;
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x1b2129,
    roughness: 0.36,
    metalness: 0.78,
    envMapIntensity: 1.25,
  });
  const plinthMat = new THREE.MeshStandardMaterial({
    color: 0x8e8b84,
    map: scans?.concrete.map ?? null,
    normalMap: scans?.concrete.normalMap ?? null,
    roughnessMap: scans?.concrete.roughnessMap ?? null,
    roughness: 0.86,
    metalness: 0.05,
  });
  const bronzeTrimMat = new THREE.MeshStandardMaterial({
    color: 0xb89658,
    roughness: 0.32,
    metalness: 0.76,
    envMapIntensity: 1.28,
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
    emissiveIntensity: 0.14 + G.uNight.value * 1.05,
    roughness: 0.36,
    metalness: 0.28,
  });

  // NW corner sleek dark-steel architectural media totem at verified open sidewalk (-21, -20).
  const nwX = -21;
  const nwZ = -20;
  const nwPlinth = new THREE.Mesh(scaledBox(5.2, 0.9, 5.2, 2), plinthMat);
  nwPlinth.position.set(nwX, SIDEWALK_Y + 0.45, nwZ);
  const nwCore = new THREE.Mesh(new THREE.BoxGeometry(4.4, 17.6, 4.4), frameMat);
  nwCore.position.set(nwX, SIDEWALK_Y + 0.9 + 8.8, nwZ);
  nwCore.castShadow = castS;
  nwCore.receiveShadow = true;
  const nwCap = new THREE.Mesh(new THREE.BoxGeometry(4.9, 0.42, 4.9), bronzeTrimMat);
  nwCap.position.set(nwX, SIDEWALK_Y + 18.7, nwZ);
  const nwScreen = new THREE.Mesh(
    new THREE.CylinderGeometry(3.45, 3.45, 11.2, 20, 1, true, Math.PI * 0.02, Math.PI * 0.56),
    screenA,
  );
  nwScreen.position.set(nwX, SIDEWALK_Y + 11.8, nwZ);
  const nwBezelBot = new THREE.Mesh(
    new THREE.CylinderGeometry(3.62, 3.62, 0.38, 20, 1, false, Math.PI * 0.0, Math.PI * 0.60),
    frameMat,
  );
  nwBezelBot.position.set(nwX, SIDEWALK_Y + 6.0, nwZ);
  const nwBezelTop = nwBezelBot.clone();
  nwBezelTop.position.y = SIDEWALK_Y + 17.6;

  // Backlit "SIMPANG BINTANG" sign angled cleanly toward the scramble crossing above sidewalk headroom.
  const nwBannerBack = new THREE.Mesh(new THREE.BoxGeometry(6.6, 1.9, 0.28), frameMat);
  nwBannerBack.position.set(nwX + 2.4, SIDEWALK_Y + 4.2, nwZ + 2.4);
  nwBannerBack.rotation.y = Math.PI * 0.25;
  const nwBanner = new THREE.Mesh(new THREE.PlaneGeometry(6.2, 1.65), bannerMat);
  nwBanner.position.set(nwX + 2.52, SIDEWALK_Y + 4.2, nwZ + 2.52);
  nwBanner.rotation.y = Math.PI * 0.25;
  group.add(nwPlinth, nwCore, nwCap, nwScreen, nwBezelBot, nwBezelTop, nwBannerBack, nwBanner);

  // SW corner sleek digital totem pylon at verified open sidewalk (-23, 23).
  const swX = -23;
  const swZ = 23;
  const swPlinth = new THREE.Mesh(scaledBox(4.8, 0.85, 4.8, 2), plinthMat);
  swPlinth.position.set(swX, SIDEWALK_Y + 0.425, swZ);
  const pylon = new THREE.Mesh(new THREE.BoxGeometry(4.0, 17.2, 4.0), frameMat);
  pylon.position.set(swX, SIDEWALK_Y + 0.85 + 8.6, swZ);
  pylon.castShadow = castS;
  const pylonCap = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.4, 4.4), bronzeTrimMat);
  pylonCap.position.set(swX, SIDEWALK_Y + 18.2, swZ);
  const pylonLed = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 11.0), screenB);
  pylonLed.position.set(swX + 2.15, SIDEWALK_Y + 11.2, swZ - 2.15);
  pylonLed.rotation.y = Math.PI * 0.75;
  group.add(swPlinth, pylon, pylonCap, pylonLed);

  // Warm night crossing illumination across yellow scramble box (desktop only).
  let bbGlow: THREE.PointLight | null = null;
  if (!isLow) {
    bbGlow = new THREE.PointLight(0xffcb88, 0, 68, 1.5);
    bbGlow.position.set(0, 12, 0);
    group.add(bbGlow);
  }

  function update(_dt: number): void {
    const n = G.uNight.value;
    if (bbGlow) bbGlow.intensity = n > 0.05 ? 18 + n * 145 : 0;
    bannerMat.emissiveIntensity = 0.1 + n * 1.05;
  }

  function dispose(): void {
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    frameMat.dispose();
    plinthMat.dispose();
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

// Hybrid 1:1 Bintang Pavilion entrance showcase: monumental fluted columns, cantilevered bronze canopy,
// granite Spanish Steps, "BINTANG PAVILION" fascia, and sculpted 3-tier Crystal Lotus Fountain mounted
// cleanly on Pavilion KL's real Jalan Bukit Bintang frontage plaza (SIDEWALK_Y = 0.14).
export function buildBintangPavilion(
  anchor: LandmarkAnchor,
  quality: QualityConfig,
  scans?: ScanTextures,
): LandmarkBuildResult {
  const group = new THREE.Group();
  group.name = 'landmark-bintang-pavilion';
  group.position.set(anchor.x, 0, anchor.z);

  const isLow = quality.tier === 'low';
  const castDetail = quality.shadows && !isLow;

  // Sub-group positioned on Pavilion KL's verified open Jalan Bukit Bintang plaza origin (198.5, -192.5),
  // oriented along outward plaza normal (-0.553, +0.833) -> yaw = -0.586 rad.
  const plaza = new THREE.Group();
  plaza.position.set(198.5 - anchor.x, 0, -192.5 - anchor.z);
  plaza.rotation.y = Math.atan2(-0.553, 0.833);
  group.add(plaza);

  // Warm sunlit cream travertine for fluted columns and fountain coping lip.
  const stoneMat = new THREE.MeshStandardMaterial({
    color: 0xf4ead8,
    map: scans?.pavers.map ?? null,
    normalMap: scans?.pavers.normalMap ?? null,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughnessMap: scans?.pavers.roughnessMap ?? null,
    roughness: 0.80,
    metalness: 0.05,
    emissive: 0xffd596,
    emissiveIntensity: 0.02 + G.uNight.value * 0.18,
  });

  const graniteMat = new THREE.MeshStandardMaterial({
    color: 0xc2beb6,
    map: scans?.concrete.map ?? null,
    normalMap: scans?.concrete.normalMap ?? null,
    normalScale: new THREE.Vector2(0.72, 0.72),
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
    emissiveIntensity: 0.16 + G.uNight.value * 1.05,
    roughness: 0.32,
    metalness: 0.45,
  });

  // 1. Monumental fluted limestone columns framing Pavilion KL's entrance atrium (anchored on SIDEWALK_Y = 0.14).
  for (const colX of [-12.2, -7.4, 7.4, 12.2]) {
    const plinth = new THREE.Mesh(scaledBox(3.1, 2.2, 3.1, 3), graniteMat);
    plinth.position.set(colX, SIDEWALK_Y + 1.1, 0.6);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1.12, 1.28, 22.0, 16), stoneMat);
    shaft.position.set(colX, SIDEWALK_Y + 2.2 + 11.0, 0.6);
    shaft.castShadow = castDetail;
    shaft.receiveShadow = true;
    const cap = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.1, 3.2), champagneGoldMat);
    cap.position.set(colX, SIDEWALK_Y + 24.75, 0.6);
    const uplight = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.14, 0.3), coveGlowMat);
    uplight.position.set(colX, SIDEWALK_Y + 2.28, 2.05);
    plaza.add(plinth, shaft, cap, uplight);
  }

  // Classical bronze entablature beam & champagne cornice spanning across the 4 monumental columns.
  const entabBeam = new THREE.Mesh(new THREE.BoxGeometry(28.4, 1.6, 3.6), bronzeMat);
  entabBeam.position.set(0, SIDEWALK_Y + 26.1, 0.6);
  const entabCornice = new THREE.Mesh(new THREE.BoxGeometry(29.2, 0.55, 4.1), champagneGoldMat);
  entabCornice.position.set(0, SIDEWALK_Y + 27.15, 0.6);
  plaza.add(entabBeam, entabCornice);

  // 2. Sculpted cantilevered dark-bronze entrance canopy with recessed warm soffit glow strip.
  const canopyDeck = new THREE.Mesh(new THREE.BoxGeometry(28.2, 0.95, 7.6), bronzeMat);
  canopyDeck.position.set(0, SIDEWALK_Y + 11.2, 3.2);
  canopyDeck.castShadow = castDetail;
  const canopyRim = new THREE.Mesh(new THREE.BoxGeometry(28.8, 0.3, 8.1), champagneGoldMat);
  canopyRim.position.set(0, SIDEWALK_Y + 11.72, 3.2);
  const soffitStrip = new THREE.Mesh(new THREE.PlaneGeometry(23.5, 5.2), coveGlowMat);
  soffitStrip.rotation.x = Math.PI * 0.5;
  soffitStrip.position.set(0, SIDEWALK_Y + 10.68, 3.4);
  plaza.add(canopyDeck, canopyRim, soffitStrip);

  // 3. Crisp "BINTANG PAVILION" brushed-gold architectural fascia mounted proudly above the colonnade.
  const signFrame = new THREE.Mesh(new THREE.BoxGeometry(22.4, 4.6, 0.45), bronzeMat);
  signFrame.position.set(0, SIDEWALK_Y + 25.0, 2.35);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(21.6, 4.2), signMat);
  sign.position.set(0, SIDEWALK_Y + 25.0, 2.62);
  plaza.add(signFrame, sign);

  // 4. Wide terraced honed-granite Spanish Steps stepping cleanly onto SIDEWALK_Y = 0.14.
  for (let s = 0; s < 6; s++) {
    const w = 18.8 - s * 0.7;
    const stepH = 0.44;
    const step = new THREE.Mesh(scaledBox(w, stepH, 1.45, 4), graniteMat);
    step.position.set(0, SIDEWALK_Y + stepH * 0.5 + (5 - s) * stepH, 1.8 + s * 1.35);
    step.castShadow = castDetail;
    step.receiveShadow = true;
    plaza.add(step);
  }
  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.78, 8.6), bronzeMat);
    rail.position.set(side * 9.2, SIDEWALK_Y + 1.85, 5.2);
    rail.rotation.x = 0.30;
    plaza.add(rail);
  }

  // 5. Sparkling 3-tier sculpted Crystal Lotus Fountain centered on Pavilion's open entrance plaza (z = 16.5).
  const fz = 16.5;
  const basin = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 6.0, 1.05, 28), graniteMat);
  basin.position.set(0, SIDEWALK_Y + 0.525, fz);
  basin.castShadow = castDetail;
  basin.receiveShadow = true;
  const basinLip = new THREE.Mesh(new THREE.TorusGeometry(5.48, 0.28, 10, 32), stoneMat);
  basinLip.rotation.x = Math.PI * 0.5;
  basinLip.position.set(0, SIDEWALK_Y + 1.06, fz);
  const pool = new THREE.Mesh(new THREE.CylinderGeometry(5.22, 5.22, 0.18, 28), fountainWaterMat);
  pool.position.set(0, SIDEWALK_Y + 0.96, fz);
  plaza.add(basin, basinLip, pool);

  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 1.45, 5.6, 16), bronzeMat);
  stem.position.set(0, SIDEWALK_Y + 3.4, fz);
  plaza.add(stem);

  const bowlConfigs: Array<[number, number]> = [
    [3.65, SIDEWALK_Y + 2.2],
    [2.45, SIDEWALK_Y + 4.15],
    [1.40, SIDEWALK_Y + 5.95],
  ];
  for (const [r, ty] of bowlConfigs) {
    const profile = [
      new THREE.Vector2(0.3, 0),
      new THREE.Vector2(r * 0.38, 0.12),
      new THREE.Vector2(r * 0.80, 0.42),
      new THREE.Vector2(r, 0.78),
      new THREE.Vector2(r * 0.93, 0.86),
      new THREE.Vector2(r * 0.68, 0.54),
      new THREE.Vector2(0.3, 0.32),
    ];
    const bowl = new THREE.Mesh(new THREE.LatheGeometry(profile, 22), champagneGoldMat);
    bowl.position.set(0, ty, fz);
    bowl.castShadow = castDetail;
    const curtain = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 0.92, r * 0.85, 1.18, 20, 1, true),
      fountainWaterMat,
    );
    curtain.position.set(0, ty - 0.08, fz);
    plaza.add(bowl, curtain);
  }

  // Graceful arcing parabolic water jets leaping inward from rim nozzles.
  const jetCount = isLow ? 8 : 12;
  for (let i = 0; i < jetCount; i++) {
    const a = (i / jetCount) * Math.PI * 2;
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      const rad = 4.65 * (1 - t * 0.64);
      const y = SIDEWALK_Y + 1.12 + Math.sin(t * Math.PI) * 2.85;
      pts.push(new THREE.Vector3(Math.cos(a) * rad, y, fz + Math.sin(a) * rad));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const jet = new THREE.Mesh(new THREE.TubeGeometry(curve, 10, 0.06, 6, false), jetMat);
    plaza.add(jet);
  }

  const peakCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.60, 0.42, 14), champagneGoldMat);
  peakCollar.position.set(0, SIDEWALK_Y + 6.85, fz);
  const crystalPeak = new THREE.Mesh(new THREE.OctahedronGeometry(0.82, 0), fountainWaterMat);
  crystalPeak.scale.set(1.0, 1.75, 1.0);
  crystalPeak.position.set(0, SIDEWALK_Y + 8.15, fz);
  crystalPeak.userData.dynamic = true;
  plaza.add(peakCollar, crystalPeak);

  function update(_dt: number): void {
    const n = G.uNight.value;
    stoneMat.emissiveIntensity = 0.02 + n * 0.18;
    signMat.emissiveIntensity = 0.14 + n * 1.05;
    crystalPeak.rotation.y += 0.015;
    jetMat.opacity = 0.45 + n * 0.3;
  }

  function dispose(): void {
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    stoneMat.dispose();
    graniteMat.dispose();
    bronzeMat.dispose();
    champagneGoldMat.dispose();
    coveGlowMat.dispose();
    fountainWaterMat.dispose();
    jetMat.dispose();
    signTex.dispose();
    signMat.dispose();
  }

  return { group, update, dispose };
}

// Jalan Alor gateway arch: carved upturned eaves, stepped cross-beam brackets, granite plinths
// anchored on SIDEWALK_Y = 0.14 cleanly outside Jalan Alor asphalt, ribbed silk lanterns, and festoons.
export function buildJalanAlorArch(
  _anchor: LandmarkAnchor,
  quality: QualityConfig,
  scans?: ScanTextures,
): LandmarkBuildResult {
  const group = new THREE.Group();
  group.name = 'landmark-jalan-alor-arch';
  // Positioned 14 m SW along Jalan Alor edge 1328 so both side pillars stand on open sidewalks (+2.75 m clear of road).
  group.position.set(-217.8, 0, 42.3);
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
    emissiveIntensity: 0.22 + G.uNight.value * 1.05,
    roughness: 0.35,
    side: THREE.FrontSide,
  });

  const span = 9.0;
  for (const side of [-1, 1]) {
    const px = side * (span * 0.5);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.40, 0.48, 8.1, 12), redMat);
    post.position.set(px, SIDEWALK_Y + 4.05, 0);
    post.castShadow = castS;
    const base = new THREE.Mesh(scaledBox(1.32, 1.12, 1.32, 2), graniteMat);
    base.position.set(px, SIDEWALK_Y + 0.56, 0);
    const baseCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.60, 0.30, 12), goldMat);
    baseCollar.position.set(px, SIDEWALK_Y + 1.22, 0);
    // Decorative side eave caps above each pillar.
    const capBeam = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.38, 1.7), roofDarkMat);
    capBeam.position.set(px, SIDEWALK_Y + 8.3, 0);
    const capTrim = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.22, 1.8), goldMat);
    capTrim.position.set(px, SIDEWALK_Y + 8.55, 0);
    group.add(post, base, baseCollar, capBeam, capTrim);
  }

  // Primary & upper lintels with carved dougong-style stepped brackets underneath.
  const lowerBeam = new THREE.Mesh(new THREE.BoxGeometry(span + 2.4, 0.72, 0.88), redMat);
  lowerBeam.position.set(0, SIDEWALK_Y + 7.05, 0);
  lowerBeam.castShadow = castDetail;
  const upperBeam = new THREE.Mesh(new THREE.BoxGeometry(span + 3.6, 0.56, 1.15), redMat);
  upperBeam.position.set(0, SIDEWALK_Y + 8.0, 0);
  group.add(lowerBeam, upperBeam);

  for (let i = -3; i <= 3; i++) {
    const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.44, 0.92), goldMat);
    bracket.position.set(i * 1.35, SIDEWALK_Y + 7.62, 0);
    group.add(bracket);
  }

  // Sculpted curved upturned ceremonial roof profile sitting flush on the upper beam.
  const roofShape = new THREE.Shape();
  const halfR = span * 0.5 + 2.5;
  roofShape.moveTo(-halfR, SIDEWALK_Y + 8.52);
  roofShape.quadraticCurveTo(-halfR * 0.72, SIDEWALK_Y + 8.10, -halfR * 0.36, SIDEWALK_Y + 8.90);
  roofShape.lineTo(0, SIDEWALK_Y + 9.80);
  roofShape.lineTo(halfR * 0.36, SIDEWALK_Y + 8.90);
  roofShape.quadraticCurveTo(halfR * 0.72, SIDEWALK_Y + 8.10, halfR, SIDEWALK_Y + 8.52);
  roofShape.lineTo(halfR, SIDEWALK_Y + 8.92);
  roofShape.quadraticCurveTo(halfR * 0.68, SIDEWALK_Y + 8.60, halfR * 0.32, SIDEWALK_Y + 9.40);
  roofShape.lineTo(0, SIDEWALK_Y + 10.30);
  roofShape.lineTo(-halfR * 0.32, SIDEWALK_Y + 9.40);
  roofShape.quadraticCurveTo(-halfR * 0.68, SIDEWALK_Y + 8.60, -halfR, SIDEWALK_Y + 8.92);
  roofShape.closePath();

  const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 2.30, bevelEnabled: false });
  roofGeo.translate(0, 0, -1.15);
  const roofMesh = new THREE.Mesh(roofGeo, roofDarkMat);
  roofMesh.castShadow = castDetail;
  const ridgeOrb = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 10), goldMat);
  ridgeOrb.position.set(0, SIDEWALK_Y + 10.60, 0);
  const leftTip = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.85, 8), goldMat);
  leftTip.position.set(-halfR + 0.1, SIDEWALK_Y + 9.25, 0);
  leftTip.rotation.z = 0.42;
  const rightTip = leftTip.clone();
  rightTip.position.x = halfR - 0.1;
  rightTip.rotation.z = -0.42;
  group.add(roofMesh, ridgeOrb, leftTip, rightTip);

  // Paired opposing single-sided plaques mounted cleanly proud of lintel brackets.
  const signBackFrame = new THREE.Mesh(new THREE.BoxGeometry(7.6, 2.55, 0.18), goldMat);
  signBackFrame.position.set(0, SIDEWALK_Y + 7.1, 0.62);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(7.3, 2.32), signMat);
  sign.position.set(0, SIDEWALK_Y + 7.1, 0.74);
  const signBackFrame2 = signBackFrame.clone();
  signBackFrame2.position.z = -0.62;
  const signBack = new THREE.Mesh(new THREE.PlaneGeometry(7.3, 2.32), signMat);
  signBack.position.set(0, SIDEWALK_Y + 7.1, -0.74);
  signBack.rotation.y = Math.PI;
  group.add(signBackFrame, sign, signBackFrame2, signBack);

  // Ribbed red silk lanterns with gold caps and tassels hanging under the archway.
  const lanternGeo = new THREE.SphereGeometry(0.42, 10, 8);
  const capGeo = new THREE.CylinderGeometry(0.17, 0.21, 0.14, 8);
  const tasselGeo = new THREE.CylinderGeometry(0.04, 0.08, 0.34, 6);
  for (let i = -2; i <= 2; i++) {
    const lx = i * 1.45;
    const l = new THREE.Mesh(lanternGeo, lanternMat);
    l.scale.set(1.0, 1.24, 1.0);
    l.position.set(lx, SIDEWALK_Y + 6.02, 0.15);
    const topCap = new THREE.Mesh(capGeo, goldMat);
    topCap.position.set(lx, SIDEWALK_Y + 6.54, 0.15);
    const botCap = new THREE.Mesh(capGeo, goldMat);
    botCap.position.set(lx, SIDEWALK_Y + 5.50, 0.15);
    const tassel = new THREE.Mesh(tasselGeo, goldMat);
    tassel.position.set(lx, SIDEWALK_Y + 5.26, 0.15);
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
    const rz = -6 + row * 9.5;
    const segs = 12;
    for (let s = 0; s < segs; s++) {
      const t0 = (s / segs) * 2 - 1;
      const t1 = ((s + 1) / segs) * 2 - 1;
      const y0 = 5.65 - Math.cos(t0 * Math.PI * 0.5) * 0.72;
      const y1 = 5.65 - Math.cos(t1 * Math.PI * 0.5) * 0.72;
      cablePts.push(t0 * 4.5, y0, rz, t1 * 4.5, y1, rz);
    }
    for (let k = -4; k <= 4; k++) {
      const t = k / 4;
      const rx = t * 4.5;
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
      [-3.6, 2],
      [3.7, 14],
      [-3.5, 28],
      [3.6, 42],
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
    signMat.emissiveIntensity = 0.16 + n * 1.05;
    for (const pl of pools) {
      pl.intensity = n > 0.05 ? 25 + n * 165 : 0;
    }
  }

  function dispose(): void {
    group.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) {
        o.geometry.dispose();
        o.dispose();
      } else if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
        o.geometry.dispose();
      }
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
