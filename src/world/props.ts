import * as THREE from 'three';
import { G } from '../core/shared.ts';
import type { QualityConfig, RoadEdge, SignalColor, WorldApi } from '../core/types.ts';
import type { ScanTextures } from './scans.ts';
import { SIDEWALK_Y } from './world.ts';

export interface PropsSystem {
  group: THREE.Group;
  update(dt: number, time: number): void;
  dispose(): void;
}

interface PlacedSignal {
  nodeId: number;
  heading: number;
  baseIdx: number;
  lastState: SignalColor | null;
}

interface GantrySpec {
  targetX: number;
  targetZ: number;
  nameFilter: RegExp;
  lineTop: string;
  lineLeft: string;
  lineStraight: string;
  lineRight: string;
}

interface MamakHubStyle {
  signRow: number;
  stripeColor: number;
  apronColor: number;
  addDurianCluster?: boolean;
}

const GANTRY_SPECS: readonly GantrySpec[] = [
  {
    targetX: 35,
    targetZ: -41,
    nameFilter: /Bukit Bintang/i,
    lineTop: 'JALAN BUKIT BINTANG',
    lineLeft: 'JALAN ALOR',
    lineStraight: 'KLCC',
    lineRight: '',
  },
  {
    targetX: -98,
    targetZ: 62,
    nameFilter: /Bukit Bintang/i,
    lineTop: 'JALAN SULTAN ISMAIL',
    lineLeft: '',
    lineStraight: 'AMPANG',
    lineRight: 'BUKIT BINTANG',
  },
  {
    targetX: 112,
    targetZ: -400,
    nameFilter: /Raja Chulan/i,
    lineTop: 'KLCC / MENARA BERKEMBAR',
    lineLeft: 'KAMPUNG BARU',
    lineStraight: 'JLN AMPANG',
    lineRight: '',
  },
  {
    targetX: 14,
    targetZ: -1400,
    nameFilter: /Ampang/i,
    lineTop: 'DATARAN MERDEKA',
    lineLeft: '',
    lineStraight: 'JLN PUDU',
    lineRight: 'BUKIT BINTANG',
  },
];

// Visual styling per KL mamak/tapau hub; coordinates and headings come directly from city.hubs.
const MAMAK_HUB_STYLES: Readonly<Record<string, MamakHubStyle>> = {
  mamak_bb: { signRow: 1, stripeColor: 0x0f7a5a, apronColor: 0x0d6b52 },
  mamak_klcc: { signRow: 0, stripeColor: 0xb82824, apronColor: 0x8f1f1c },
  tapau_alor: {
    signRow: 2,
    stripeColor: 0xc22220,
    apronColor: 0x7d1c1a,
    addDurianCluster: true,
  },
  mamak_kgbaru: { signRow: 3, stripeColor: 0x166b46, apronColor: 0x15573a },
  mamak_petaling: { signRow: 4, stripeColor: 0xa61e26, apronColor: 0x6e181e },
  tapau_changkat: { signRow: 5, stripeColor: 0x1b4c7a, apronColor: 0x1a3e63 },
};

const MAMAK_SIGNS: ReadonlyArray<{ title: string; sub: string; bg: string; fg: string; accent: string }> = [
  { title: 'KEDAI KOPI PAK MAT', sub: 'KOPI KAW • ROTI BAKAR', bg: '#0e4a38', fg: '#fff6dd', accent: '#f4c44e' },
  { title: 'MAMAK SIMPANG 24J', sub: 'TEH TARIK • ROTI CANAI', bg: '#0c3b4a', fg: '#fff4d4', accent: '#f7b93c' },
  { title: 'ALOR WOK', sub: 'CHAR KUEY TEOW • SATAY', bg: '#7a1216', fg: '#ffe484', accent: '#f5a623' },
  { title: 'KOPI KAMPUNG BARU', sub: 'NASI LEMAK • TEH O AIS', bg: '#134d2e', fg: '#f8f2dc', accent: '#e8bc48' },
  { title: 'KOPITIAM PETALING', sub: 'HAINAN KOPI • KAYA TOAST', bg: '#5e141b', fg: '#fbe6b2', accent: '#d8a642' },
  { title: 'CHANGKAT NIGHT STALL', sub: 'MAGGI GORENG • SUP EKOR', bg: '#162442', fg: '#f9edd2', accent: '#f0a63a' },
];

// Remaps every vertex UV in a geometry to a single point (used to sample the white swatch in a mixed atlas).
function setConstantUV(geo: THREE.BufferGeometry, u: number, v: number): THREE.BufferGeometry {
  const uv = geo.attributes.uv as THREE.BufferAttribute | undefined;
  if (uv) {
    for (let i = 0; i < uv.count; i++) uv.setXY(i, u, v);
  }
  return geo;
}

function mergeSimpleGeos(geos: THREE.BufferGeometry[], colors?: number[]): THREE.BufferGeometry {
  let vTotal = 0;
  let iTotal = 0;
  for (const g of geos) {
    vTotal += g.attributes.position.count;
    iTotal += g.index ? g.index.count : g.attributes.position.count;
  }
  const pos = new Float32Array(vTotal * 3);
  const norm = new Float32Array(vTotal * 3);
  const uv = new Float32Array(vTotal * 2);
  const col = colors ? new Float32Array(vTotal * 3) : null;
  const idx = new Uint32Array(iTotal);
  const tmpC = new THREE.Color();

  let vOff = 0;
  let iOff = 0;
  for (let gi = 0; gi < geos.length; gi++) {
    const g = geos[gi];
    const p = g.attributes.position as THREE.BufferAttribute;
    const n = g.attributes.normal as THREE.BufferAttribute;
    const u = g.attributes.uv as THREE.BufferAttribute | undefined;
    pos.set(p.array as Float32Array, vOff * 3);
    norm.set(n.array as Float32Array, vOff * 3);
    if (u) uv.set(u.array as Float32Array, vOff * 2);
    if (col && colors) {
      tmpC.setHex(colors[gi] ?? 0xffffff);
      for (let k = 0; k < p.count; k++) {
        col[(vOff + k) * 3] = tmpC.r;
        col[(vOff + k) * 3 + 1] = tmpC.g;
        col[(vOff + k) * 3 + 2] = tmpC.b;
      }
    }
    if (g.index) {
      const ia = g.index.array;
      for (let k = 0; k < ia.length; k++) idx[iOff + k] = ia[k] + vOff;
      iOff += ia.length;
    } else {
      for (let k = 0; k < p.count; k++) idx[iOff + k] = vOff + k;
      iOff += p.count;
    }
    vOff += p.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}

// Tapered curved-arm galvanized Malaysian streetlamp pole facing +Z toward the road.
function buildLampPoleGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const base = new THREE.CylinderGeometry(0.16, 0.21, 0.55, 8);
  base.translate(0, 0.275, 0);
  parts.push(base);

  const shaft = new THREE.CylinderGeometry(0.065, 0.115, 6.25, 7);
  shaft.translate(0, 3.65, 0);
  parts.push(shaft);

  // Curved luminaire bracket curving over the curb and edge of road.
  const elbow = new THREE.CylinderGeometry(0.048, 0.06, 0.95, 6);
  elbow.rotateX(0.75);
  elbow.translate(0, 6.96, 0.34);
  parts.push(elbow);

  const arm = new THREE.CylinderGeometry(0.042, 0.048, 1.05, 6);
  arm.rotateX(Math.PI * 0.44);
  arm.translate(0, 7.36, 1.12);
  parts.push(arm);

  return mergeSimpleGeos(parts);
}

// Warm LED luminaire housing mounted at the curved streetlamp arm tip.
function buildLampHeadGeo(): THREE.BufferGeometry {
  const housing = new THREE.BoxGeometry(0.32, 0.12, 0.62);
  housing.rotateX(0.08);
  housing.translate(0, 7.41, 1.72);
  return housing;
}

// Two crossed billboard planes at the lamp head tip for mobile-only warm dusk/night glow sprites.
function buildLampSpriteGeo(): THREE.BufferGeometry {
  const p1 = new THREE.PlaneGeometry(2.3, 2.3);
  p1.translate(0, 7.34, 1.72);
  const p2 = new THREE.PlaneGeometry(2.3, 2.3);
  p2.rotateY(Math.PI * 0.5);
  p2.translate(0, 7.34, 1.72);
  return mergeSimpleGeos([p1, p2]);
}

// Cantilevered dark-steel KL traffic light pole with mast arm and twin 3-aspect visor boxes facing +Z.
function buildSignalPoleGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const colors: number[] = [];

  const add = (g: THREE.BufferGeometry, hex: number) => {
    parts.push(g);
    colors.push(hex);
  };

  // Base flange and vertical dark grey pole staying under the y = 6.05 m monorail underside.
  const base = new THREE.CylinderGeometry(0.18, 0.22, 0.32, 8);
  base.translate(0, 0.16, 0);
  add(base, 0x3b424c);

  const pole = new THREE.CylinderGeometry(0.095, 0.13, 5.2, 8);
  pole.translate(0, 2.75, 0);
  add(pole, 0x3b424c);

  // Horizontal mast arm reaches +X across approaching left-hand traffic lanes.
  const arm = new THREE.CylinderGeometry(0.068, 0.085, 3.25, 7);
  arm.rotateZ(Math.PI * 0.5);
  arm.translate(1.55, 5.08, 0);
  add(arm, 0x3b424c);

  const addHead = (cx: number, cy: number, cz: number) => {
    const box = new THREE.BoxGeometry(0.42, 1.08, 0.28);
    box.translate(cx, cy, cz + 0.06);
    add(box, 0x16191e);

    const rimTop = new THREE.BoxGeometry(0.50, 0.055, 0.03);
    rimTop.translate(cx, cy + 0.56, cz + 0.19);
    add(rimTop, 0xd8ad28);

    const rimBot = new THREE.BoxGeometry(0.50, 0.055, 0.03);
    rimBot.translate(cx, cy - 0.56, cz + 0.19);
    add(rimBot, 0xd8ad28);

    const rimL = new THREE.BoxGeometry(0.05, 1.16, 0.03);
    rimL.translate(cx - 0.23, cy, cz + 0.19);
    add(rimL, 0xd8ad28);

    const rimR = new THREE.BoxGeometry(0.05, 1.16, 0.03);
    rimR.translate(cx + 0.23, cy, cz + 0.19);
    add(rimR, 0xd8ad28);

    for (const dy of [0.3, 0, -0.3]) {
      const visor = new THREE.BoxGeometry(0.28, 0.045, 0.22);
      visor.translate(cx, cy + dy + 0.11, cz + 0.26);
      add(visor, 0x111418);
    }
  };

  addHead(2.58, 4.66, 0.06);
  addHead(0.0, 3.25, 0.16);

  return mergeSimpleGeos(parts, colors);
}

// Radial Gaussian amber light-pool texture for nighttime sidewalk streetlamp illumination & mobile sprites.
function createGlowPoolTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const data = new Uint8Array([255, 195, 110, 255]);
    const dt = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
    dt.colorSpace = THREE.SRGBColorSpace;
    dt.needsUpdate = true;
    return dt;
  }
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const c = size * 0.5;
    const grad = ctx.createRadialGradient(c, c, 0, c, c, c);
    grad.addColorStop(0.0, 'rgba(255, 228, 170, 1.0)');
    grad.addColorStop(0.28, 'rgba(255, 194, 108, 0.78)');
    grad.addColorStop(0.56, 'rgba(245, 152, 60, 0.36)');
    grad.addColorStop(0.82, 'rgba(218, 118, 46, 0.11)');
    grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Draws a 2x2 atlas of Malaysian highway-green (#0b5e3c) overhead road gantry panels.
function createGantryAtlasTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const data = new Uint8Array([11, 94, 60, 255]);
    const dt = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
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
    ctx.fillStyle = '#0b5e3c';
    ctx.fillRect(0, 0, w, h);

    for (let i = 0; i < 4; i++) {
      const spec = GANTRY_SPECS[i];
      const ox = (i % 2) * (w * 0.5);
      const oy = Math.floor(i / 2) * (h * 0.5);
      const pw = w * 0.5;
      const ph = h * 0.5;

      ctx.fillStyle = '#0b5e3c';
      ctx.fillRect(ox, oy, pw, ph);
      ctx.strokeStyle = '#f4f7f5';
      ctx.lineWidth = 8;
      ctx.strokeRect(ox + 14, oy + 14, pw - 28, ph - 28);

      ctx.fillStyle = '#f7c948';
      ctx.fillRect(ox + 34, oy + 36, 68, 30);
      ctx.fillStyle = '#11161b';
      ctx.font = 'bold 20px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('JLN', ox + 68, oy + 52);

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 31px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(spec.lineTop, ox + 118, oy + 52);

      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.fillRect(ox + 34, oy + 82, pw - 68, 3);

      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      if (spec.lineLeft) {
        ctx.font = 'bold 25px sans-serif';
        ctx.fillText(spec.lineLeft, ox + pw * 0.25, oy + 140);
        ctx.font = 'bold 48px sans-serif';
        ctx.fillText('←', ox + pw * 0.25, oy + 196);
      }
      ctx.font = 'bold 28px sans-serif';
      const straightX = spec.lineLeft && spec.lineRight ? ox + pw * 0.5 : spec.lineLeft ? ox + pw * 0.72 : ox + pw * 0.30;
      ctx.fillText(spec.lineStraight, straightX, oy + 140);
      ctx.font = 'bold 48px sans-serif';
      ctx.fillText('↑', straightX, oy + 196);

      if (spec.lineRight) {
        ctx.font = 'bold 25px sans-serif';
        ctx.fillText(spec.lineRight, ox + pw * 0.74, oy + 140);
        ctx.font = 'bold 48px sans-serif';
        ctx.fillText('→', ox + pw * 0.74, oy + 196);
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// Portal truss frame for one overhead road gantry spanning 1 unit width (scaled per road width).
function buildGantryTrussGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const s of [-0.5, 0.5]) {
    const col = new THREE.BoxGeometry(0.032, 7.6, 0.42);
    col.translate(s, 3.8, 0);
    parts.push(col);
  }
  for (const y of [6.3, 7.42]) {
    const chord = new THREE.BoxGeometry(1.03, 0.2, 0.38);
    chord.translate(0, y, 0);
    parts.push(chord);
  }
  for (let i = -4; i <= 4; i++) {
    const post = new THREE.BoxGeometry(0.014, 1.12, 0.14);
    post.translate(i * 0.11, 6.86, 0);
    parts.push(post);
  }
  return mergeSimpleGeos(parts);
}

// Upgraded KL bus shelter frame: steel canopy ribs, transit teal fascia, bench, vertical ad lightbox casing,
// Malaysian bus-stop route-number totem pole, and green cylindrical KL roadside litter bin (0 extra draw calls).
function buildShelterFrameGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const colors: number[] = [];
  const add = (g: THREE.BufferGeometry, hex: number) => {
    parts.push(g);
    colors.push(hex);
  };

  // Concrete plinth base pad.
  const pad = new THREE.BoxGeometry(5.6, 0.14, 2.35);
  pad.translate(0, 0.07, 0);
  add(pad, 0x8e8d89);

  // 3 rear slender steel support columns and top roof cantilever ribs.
  for (const x of [-2.4, 0, 2.4]) {
    const col = new THREE.CylinderGeometry(0.065, 0.075, 2.55, 8);
    col.translate(x, 1.38, -0.78);
    add(col, 0x2a313a);

    const arm = new THREE.BoxGeometry(0.09, 0.11, 2.15);
    arm.rotateX(-0.08);
    arm.translate(x, 2.66, 0.16);
    add(arm, 0x2a313a);
  }

  // Front fascia trim strip in Malaysian transit teal.
  const fascia = new THREE.BoxGeometry(5.45, 0.16, 0.12);
  fascia.translate(0, 2.56, 1.2);
  add(fascia, 0x0b7a62);

  // Waiting bench seat & legs.
  const seat = new THREE.BoxGeometry(3.4, 0.08, 0.48);
  seat.translate(-0.2, 0.56, -0.35);
  add(seat, 0x6f7782);
  for (const x of [-1.55, 1.15]) {
    const leg = new THREE.BoxGeometry(0.08, 0.44, 0.4);
    leg.translate(x, 0.34, -0.35);
    add(leg, 0x2a313a);
  }

  // Vertical dark-steel backlit ad lightbox casing integrated on the +X shelter end.
  const adBox = new THREE.BoxGeometry(0.18, 2.02, 1.36);
  adBox.translate(2.42, 1.36, 0.04);
  add(adBox, 0x1b2129);
  const adCap = new THREE.BoxGeometry(0.24, 0.08, 1.44);
  adCap.translate(2.42, 2.38, 0.04);
  add(adCap, 0x0b7a62);

  // Malaysian bus-stop route-number totem pole on the -X curb corner.
  const totemBase = new THREE.CylinderGeometry(0.11, 0.14, 0.16, 8);
  totemBase.translate(-2.95, 0.08, 0.65);
  add(totemBase, 0x3b424c);
  const totemPole = new THREE.CylinderGeometry(0.045, 0.052, 2.65, 7);
  totemPole.translate(-2.95, 1.40, 0.65);
  add(totemPole, 0x9aa4ae);
  const totemBlueHead = new THREE.BoxGeometry(0.46, 0.48, 0.08);
  totemBlueHead.translate(-2.95, 2.52, 0.65);
  add(totemBlueHead, 0x0d4f8b);
  const totemYellowBand = new THREE.BoxGeometry(0.44, 0.22, 0.09);
  totemYellowBand.translate(-2.95, 2.15, 0.65);
  add(totemYellowBand, 0xf2bf26);

  // Green cylindrical KL municipal roadside litter bin on the +X curb edge.
  const binBody = new THREE.CylinderGeometry(0.24, 0.22, 0.86, 10);
  binBody.translate(3.05, 0.46, 0.45);
  add(binBody, 0x1a6e3c);
  const binBand = new THREE.CylinderGeometry(0.248, 0.248, 0.10, 10);
  binBand.translate(3.05, 0.72, 0.45);
  add(binBand, 0xf2c94c);
  const binLid = new THREE.CylinderGeometry(0.18, 0.25, 0.22, 10);
  binLid.translate(3.05, 0.99, 0.45);
  add(binLid, 0x154d2b);

  return mergeSimpleGeos(parts, colors);
}

// Sky-reflecting tinted tempered glass back windbreak and canopy roof for KL bus shelters.
function buildShelterGlassGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const roof = new THREE.BoxGeometry(5.5, 0.06, 2.28);
  roof.rotateX(-0.08);
  roof.translate(0, 2.7, 0.16);
  parts.push(roof);

  const backPanel = new THREE.BoxGeometry(4.8, 1.95, 0.04);
  backPanel.translate(0, 1.48, -0.72);
  parts.push(backPanel);

  const leftSidePanel = new THREE.BoxGeometry(0.04, 1.95, 1.35);
  leftSidePanel.translate(-2.4, 1.48, -0.05);
  parts.push(leftSidePanel);

  return mergeSimpleGeos(parts);
}

// 3-panel backlit Malaysian ad poster atlas for KL bus shelter lightboxes.
function createShelterAdAtlas(): THREE.Texture {
  if (typeof document === 'undefined') {
    const dt = new THREE.DataTexture(new Uint8Array([240, 195, 95, 255]), 1, 1, THREE.RGBAFormat);
    dt.colorSpace = THREE.SRGBColorSpace;
    dt.needsUpdate = true;
    return dt;
  }
  const w = 768;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const panels = [
      { bg1: '#8c3b0c', bg2: '#d98a2b', accent: '#fff2cc', line1: 'TEH TARIK', line2: 'KAW', sub: '24 JAM • KL' },
      { bg1: '#0a3d52', bg2: '#137c78', accent: '#f7c948', line1: 'VISIT', line2: 'KUALA LUMPUR', sub: 'MALAYSIA' },
      { bg1: '#6e141a', bg2: '#bd3328', accent: '#ffe17d', line1: 'ROTI CANAI', line2: '24J', sub: 'PANAS & RANGUP' },
    ];
    const pw = w / 3;
    for (let i = 0; i < 3; i++) {
      const p = panels[i];
      const ox = i * pw;
      const g = ctx.createLinearGradient(ox, 0, ox, h);
      g.addColorStop(0, p.bg1);
      g.addColorStop(1, p.bg2);
      ctx.fillStyle = g;
      ctx.fillRect(ox, 0, pw, h);
      ctx.strokeStyle = p.accent;
      ctx.lineWidth = 6;
      ctx.strokeRect(ox + 12, 12, pw - 24, h - 24);

      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 34px sans-serif';
      ctx.fillText(p.line1, ox + pw * 0.5, h * 0.34, pw - 36);
      ctx.fillStyle = p.accent;
      ctx.font = 'bold 42px sans-serif';
      ctx.fillText(p.line2, ox + pw * 0.5, h * 0.52, pw - 32);
      ctx.fillStyle = 'rgba(255,255,255,0.88)';
      ctx.font = 'bold 20px sans-serif';
      ctx.fillText(p.sub, ox + pw * 0.5, h * 0.72, pw - 36);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// 8-row Mamak/Kopi atlas: rows 0..5 = 6 glowing parody signboards, bottom row = pure white swatch (black emissive)
// so all 6 walkable stalls + durian cluster + signboards merge into ONE single opaque draw call!
function createMamakAtlasPair(): { map: THREE.Texture; emissiveMap: THREE.Texture } {
  if (typeof document === 'undefined') {
    const map = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
    map.colorSpace = THREE.SRGBColorSpace;
    map.needsUpdate = true;
    const emissiveMap = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
    emissiveMap.colorSpace = THREE.SRGBColorSpace;
    emissiveMap.needsUpdate = true;
    return { map, emissiveMap };
  }
  const w = 512;
  const h = 768;
  const rowH = h / 8; // 96 px per row: 0..5 signboards, 6 durian placard, 7 white swatch

  const cDiff = document.createElement('canvas');
  const cEmis = document.createElement('canvas');
  cDiff.width = cEmis.width = w;
  cDiff.height = cEmis.height = h;
  const dCtx = cDiff.getContext('2d')!;
  const eCtx = cEmis.getContext('2d')!;

  // Fill entire diffuse white and emissive black first (row 7 becomes solid white / unlit swatch).
  dCtx.fillStyle = '#ffffff';
  dCtx.fillRect(0, 0, w, h);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, w, h);

  const drawSignRow = (
    ctx: CanvasRenderingContext2D,
    rowIdx: number,
    title: string,
    sub: string,
    bg: string,
    fg: string,
    accent: string,
  ) => {
    const y0 = rowIdx * rowH;
    ctx.fillStyle = bg;
    ctx.fillRect(0, y0, w, rowH);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    ctx.strokeRect(6, y0 + 6, w - 12, rowH - 12);
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText(title, w * 0.5, y0 + rowH * 0.40, w - 28);
    ctx.fillStyle = accent;
    ctx.font = 'bold 17px sans-serif';
    ctx.fillText(sub, w * 0.5, y0 + rowH * 0.74, w - 32);
  };

  for (let i = 0; i < MAMAK_SIGNS.length; i++) {
    const s = MAMAK_SIGNS[i];
    drawSignRow(dCtx, i, s.title, s.sub, s.bg, s.fg, s.accent);
    drawSignRow(eCtx, i, s.title, s.sub, s.bg, s.fg, s.accent);
  }
  // Row 6: Jalan Alor Durian Musang King signboard.
  drawSignRow(dCtx, 6, 'DURIAN MUSANG KING', 'RAJA KUNYIT • FRESH BUKA', '#3b240c', '#ffe45e', '#86c232');
  drawSignRow(eCtx, 6, 'DURIAN MUSANG KING', 'RAJA KUNYIT • FRESH BUKA', '#2e1b08', '#ffe45e', '#86c232');

  const map = new THREE.CanvasTexture(cDiff);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  map.needsUpdate = true;

  const emissiveMap = new THREE.CanvasTexture(cEmis);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = 4;
  emissiveMap.needsUpdate = true;
  return { map, emissiveMap };
}

// Appends one complete walkable 3D KL Kopi/Mamak stall (+ optional Jalan Alor durian cluster)
// into the two global merged batches (opaque + translucent drink dispensers).
function pushMamakStall(
  opaqueGeos: THREE.BufferGeometry[],
  opaqueCols: number[],
  drinkGeos: THREE.BufferGeometry[],
  drinkCols: number[],
  x: number,
  y: number,
  z: number,
  yaw: number,
  signRow: number,
  stripeColor: number,
  apronColor: number,
  addDurianCluster: boolean,
): void {
  const xf = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z);
  const addOpaque = (g: THREE.BufferGeometry, hex: number) => {
    setConstantUV(g, 0.5, 0.06); // Samples bottom pure-white swatch (v in [0, 0.125])
    g.applyMatrix4(xf);
    opaqueGeos.push(g);
    opaqueCols.push(hex);
  };
  const addSignQuad = (
    w: number,
    h: number,
    tx: number,
    ty: number,
    tz: number,
    rowIdx: number,
    rotY = 0,
  ) => {
    const q = new THREE.PlaneGeometry(w, h);
    const uv = q.attributes.uv as THREE.BufferAttribute;
    // Canvas row 0 sits at top (v = 1.0 -> 0.875); leave small inset to avoid row bleed.
    const vTop = 1 - rowIdx / 8 - 0.006;
    const vBot = 1 - (rowIdx + 1) / 8 + 0.006;
    uv.setXY(0, 0.01, vTop);
    uv.setXY(1, 0.99, vTop);
    uv.setXY(2, 0.01, vBot);
    uv.setXY(3, 0.99, vBot);
    if (rotY !== 0) q.rotateY(rotY);
    q.translate(tx, ty, tz);
    q.applyMatrix4(xf);
    opaqueGeos.push(q);
    opaqueCols.push(0xffffff);
  };
  const addDrink = (g: THREE.BufferGeometry, hex: number) => {
    g.applyMatrix4(xf);
    drinkGeos.push(g);
    drinkCols.push(hex);
  };

  // 1. Four slender steel canopy posts (walkable 2.48 m headroom underneath).
  for (const px of [-2.15, 2.15]) {
    for (const pz of [-1.15, 1.15]) {
      const post = new THREE.CylinderGeometry(0.042, 0.048, 2.52, 6);
      post.translate(px, 1.26, pz);
      addOpaque(post, 0x3b424a);
    }
  }

  // 2. Striped Malaysian hawker pitched awning canopy (6 alternating stripes).
  const stripeCount = 6;
  const canopyW = 4.65;
  const sw = canopyW / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    const sx = -canopyW * 0.5 + (i + 0.5) * sw;
    const col = i % 2 === 0 ? stripeColor : 0xf4efe4;
    const roof = new THREE.BoxGeometry(sw + 0.01, 0.07, 2.75);
    roof.rotateX(0.14);
    roof.translate(sx, 2.68, 0.05);
    addOpaque(roof, col);

    // Front scalloped valance drop flap along awning lip.
    const flap = new THREE.BoxGeometry(sw + 0.01, 0.24, 0.05);
    flap.translate(sx, 2.38, 1.40);
    addOpaque(flap, col);
  }

  // 3. Illuminated parody signboard fascia mounted cleanly along front canopy brow.
  const signBack = new THREE.BoxGeometry(3.85, 0.66, 0.14);
  signBack.translate(0, 2.98, 1.26);
  addOpaque(signBack, 0x1a1e24);
  addSignQuad(3.75, 0.58, 0, 2.98, 1.34, signRow, 0);
  addSignQuad(3.75, 0.58, 0, 2.98, 1.18, signRow, Math.PI);

  // 4. Tiled ceramic serving counter + stainless top + roti canai griddle + kettle.
  const counterBase = new THREE.BoxGeometry(2.85, 0.44, 0.78);
  counterBase.translate(-0.25, 0.22, 0.22);
  addOpaque(counterBase, stripeColor);
  const counterMid = new THREE.BoxGeometry(2.85, 0.46, 0.78);
  counterMid.translate(-0.25, 0.67, 0.22);
  addOpaque(counterMid, 0xf2ece0);
  const counterTop = new THREE.BoxGeometry(2.96, 0.07, 0.88);
  counterTop.translate(-0.25, 0.935, 0.22);
  addOpaque(counterTop, 0xcbd2d8);

  // Flat dark-iron roti canai griddle + golden flatbread + silver kettle.
  const griddle = new THREE.BoxGeometry(0.76, 0.08, 0.54);
  griddle.translate(-1.12, 1.01, 0.24);
  addOpaque(griddle, 0x26282b);
  const roti = new THREE.CylinderGeometry(0.16, 0.16, 0.025, 8);
  roti.translate(-1.05, 1.06, 0.24);
  addOpaque(roti, 0xe8ba64);
  const kettle = new THREE.CylinderGeometry(0.09, 0.11, 0.22, 8);
  kettle.translate(-0.52, 1.08, 0.18);
  addOpaque(kettle, 0xd8dfe6);

  // 5. Three colorful translucent acrylic balang air drink dispensers (Teh Tarik, Sirap Bandung, Milo).
  const drinkSpecs: Array<[number, number]> = [
    [0.05, 0xd9822b], // Teh Tarik amber
    [0.44, 0xf76b9a], // Sirap Bandung pink
    [0.83, 0x6b3a1f], // Milo / Air Mata Kucing chocolate
  ];
  for (const [dx, dCol] of drinkSpecs) {
    const jar = new THREE.BoxGeometry(0.28, 0.44, 0.28);
    jar.translate(dx, 1.19, 0.30);
    addDrink(jar, dCol);
    const lid = new THREE.BoxGeometry(0.30, 0.04, 0.30);
    lid.translate(dx, 1.43, 0.30);
    addOpaque(lid, 0xf4f2ec);
  }

  // 6. Apron-wearing stall uncle / abang figure standing behind the counter.
  const ux = -0.35;
  const uz = -0.52;
  const legs = new THREE.BoxGeometry(0.38, 0.78, 0.24);
  legs.translate(ux, 0.39, uz);
  addOpaque(legs, 0x252b34);
  const torso = new THREE.BoxGeometry(0.46, 0.56, 0.26);
  torso.translate(ux, 1.06, uz);
  addOpaque(torso, 0xf2eee4);
  const apron = new THREE.BoxGeometry(0.42, 0.64, 0.05);
  apron.translate(ux, 0.90, uz + 0.14);
  addOpaque(apron, apronColor);
  const head = new THREE.SphereGeometry(0.14, 8, 7);
  head.translate(ux, 1.50, uz);
  addOpaque(head, 0xc78f65);
  const kopiah = new THREE.CylinderGeometry(0.135, 0.145, 0.11, 8);
  kopiah.translate(ux, 1.61, uz);
  addOpaque(kopiah, 0xf4f2ec);
  for (const side of [-1, 1]) {
    const arm = new THREE.BoxGeometry(0.12, 0.38, 0.12);
    arm.rotateX(-0.55);
    arm.translate(ux + side * 0.28, 1.10, uz + 0.14);
    addOpaque(arm, 0xc78f65);
  }

  // 7. Two classic red Malaysian plastic hawker tables tucked neatly in front of counter (clear of road kerbs).
  const tablePositions: Array<[number, number]> = [
    [-1.02, 1.50],
    [1.18, 1.46],
  ];
  for (const [tx, tz] of tablePositions) {
    const top = new THREE.BoxGeometry(0.88, 0.06, 0.88);
    top.translate(tx, 0.72, tz);
    addOpaque(top, 0xd4352c);
    for (const lx of [-0.34, 0.34]) {
      for (const lz of [-0.34, 0.34]) {
        const leg = new THREE.CylinderGeometry(0.025, 0.02, 0.70, 5);
        leg.translate(tx + lx, 0.35, tz + lz);
        addOpaque(leg, 0xb82921);
      }
    }
    // Tissue cup on table.
    const cup = new THREE.CylinderGeometry(0.055, 0.05, 0.12, 6);
    cup.translate(tx + 0.14, 0.81, tz - 0.10);
    addOpaque(cup, 0xf5f2ea);

    // 4 stools tucked cleanly around each table.
    const stoolOffs: Array<[number, number]> = [
      [-0.56, 0],
      [0.56, 0],
      [0, -0.56],
      [0, 0.56],
    ];
    for (const [sx, sz] of stoolOffs) {
      const stool = new THREE.CylinderGeometry(0.17, 0.20, 0.44, 7);
      stool.translate(tx + sx, 0.22, tz + sz);
      addOpaque(stool, 0xe03e34);
    }
  }

  // 8. Potted tropical palms flanking the stall corners.
  for (const [px, pz] of [[-2.35, 0.95], [2.35, 0.95]] as Array<[number, number]>) {
    const pot = new THREE.CylinderGeometry(0.24, 0.18, 0.42, 8);
    pot.translate(px, 0.21, pz);
    addOpaque(pot, 0x9e5034);
    const soil = new THREE.CylinderGeometry(0.22, 0.22, 0.05, 8);
    soil.translate(px, 0.41, pz);
    addOpaque(soil, 0x3b2c20);
    for (let f = 0; f < 5; f++) {
      const ang = (f / 5) * Math.PI * 2;
      const frond = new THREE.ConeGeometry(0.18, 0.88, 5);
      frond.rotateZ(0.52);
      frond.rotateY(ang);
      frond.translate(px + Math.cos(ang) * 0.18, 0.82, pz + Math.sin(ang) * 0.18);
      addOpaque(frond, f % 2 === 0 ? 0x266b32 : 0x32823d);
    }
  }

  // 9. Curled-up sleeping ginger cat "Oyen" napping peacefully beside the counter!
  const cx = 1.55;
  const cz = 0.25;
  const oyenBody = new THREE.SphereGeometry(0.20, 8, 7);
  oyenBody.scale(1.25, 0.65, 1.0);
  oyenBody.translate(cx, 0.12, cz);
  addOpaque(oyenBody, 0xe5862e);
  const oyenHead = new THREE.SphereGeometry(0.11, 7, 6);
  oyenHead.translate(cx + 0.18, 0.14, cz + 0.08);
  addOpaque(oyenHead, 0xee963c);
  for (const es of [-1, 1]) {
    const ear = new THREE.ConeGeometry(0.04, 0.08, 4);
    ear.translate(cx + 0.18 + es * 0.06, 0.24, cz + 0.08);
    addOpaque(ear, 0xd87624);
  }
  const oyenTail = new THREE.TorusGeometry(0.14, 0.032, 5, 10, Math.PI * 1.25);
  oyenTail.rotateX(Math.PI * 0.5);
  oyenTail.translate(cx - 0.05, 0.05, cz - 0.06);
  addOpaque(oyenTail, 0xd87624);

  // 10. Optional Jalan Alor roadside durian stall awning and woven Musang King baskets.
  // Offset dx = 3.85 clears the main stall's right potted palm and keeps all 4 posts on open Jalan Alor sidewalk.
  if (addDurianCluster) {
    const dx = 3.85;
    const dz = 0.15;
    // Blue-and-white tarp canopy on slender poles.
    for (const px of [dx - 1.15, dx + 1.15]) {
      for (const pz of [dz - 0.85, dz + 0.85]) {
        const dp = new THREE.CylinderGeometry(0.035, 0.04, 2.35, 5);
        dp.translate(px, 1.175, pz);
        addOpaque(dp, 0x454c54);
      }
    }
    for (let s = 0; s < 4; s++) {
      const tarp = new THREE.BoxGeometry(0.62, 0.05, 2.05);
      tarp.rotateX(0.14);
      tarp.translate(dx - 0.93 + s * 0.62, 2.42, dz);
      addOpaque(tarp, s % 2 === 0 ? 0x1e5ca8 : 0xeef2f7);
    }
    // Durian Musang King signboard (row 6 of mamakAtlas).
    const dSignBack = new THREE.BoxGeometry(2.3, 0.52, 0.10);
    dSignBack.translate(dx, 2.66, dz + 0.96);
    addOpaque(dSignBack, 0x26180a);
    addSignQuad(2.22, 0.45, dx, 2.66, dz + 1.02, 6, 0);

    // Timber display table + 3 woven rattan baskets filled with spiky golden-green durians!
    const rack = new THREE.BoxGeometry(2.2, 0.68, 0.95);
    rack.translate(dx, 0.34, dz);
    addOpaque(rack, 0x6b4728);
    for (let b = -1; b <= 1; b++) {
      const bx = dx + b * 0.68;
      const basket = new THREE.CylinderGeometry(0.30, 0.24, 0.34, 8);
      basket.translate(bx, 0.84, dz + 0.05);
      addOpaque(basket, 0xb88b4a);
      // Mound of 4 spiky green-yellow Musang King durians per basket.
      for (const [ox, oy, oz] of [[-0.1, 1.02, 0.05], [0.1, 1.02, 0.08], [0, 1.04, -0.08], [0, 1.16, 0.02]]) {
        const fruit = new THREE.IcosahedronGeometry(0.13, 0);
        fruit.translate(bx + ox, oy, dz + oz);
        addOpaque(fruit, (b + Math.round(ox * 10)) % 2 === 0 ? 0x7b9e2d : 0x98b236);
      }
    }
  }
}

// KL MRT / LRT / Monorail transit entrance totem pillar geometry + 3-column canvas atlas.
function createStationTotemAtlas(): { map: THREE.Texture; emissiveMap: THREE.Texture } {
  if (typeof document === 'undefined') {
    const map = new THREE.DataTexture(new Uint8Array([32, 42, 52, 255]), 1, 1, THREE.RGBAFormat);
    map.colorSpace = THREE.SRGBColorSpace;
    map.needsUpdate = true;
    const emissiveMap = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
    emissiveMap.colorSpace = THREE.SRGBColorSpace;
    emissiveMap.needsUpdate = true;
    return { map, emissiveMap };
  }
  const w = 384;
  const h = 512;
  const colW = w / 3;
  const cDiff = document.createElement('canvas');
  const cEmis = document.createElement('canvas');
  cDiff.width = cEmis.width = w;
  cDiff.height = cEmis.height = h;
  const dCtx = cDiff.getContext('2d')!;
  const eCtx = cEmis.getContext('2d')!;

  const lines = [
    { badge: 'M', label: 'MRT', color: '#00a86b', accent: '#7cf2c0' },
    { badge: 'LRT', label: 'KL LRT', color: '#d62828', accent: '#ff9696' },
    { badge: 'MR', label: 'MONORAIL', color: '#74b816', accent: '#d2f57c' },
  ];

  for (let i = 0; i < 3; i++) {
    const ln = lines[i];
    const ox = i * colW;

    // Dark brushed anthracite steel totem body.
    dCtx.fillStyle = '#1b212a';
    dCtx.fillRect(ox, 0, colW, h);
    eCtx.fillStyle = '#000000';
    eCtx.fillRect(ox, 0, colW, h);

    // Top colored transit brand header block (emissive backlit at night!).
    dCtx.fillStyle = ln.color;
    dCtx.fillRect(ox + 6, 10, colW - 12, 136);
    eCtx.fillStyle = ln.color;
    eCtx.fillRect(ox + 6, 10, colW - 12, 136);

    for (const ctx of [dCtx, eCtx]) {
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 46px sans-serif';
      ctx.fillText(ln.badge, ox + colW * 0.5, 64);
      ctx.fillStyle = ln.accent;
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText(ln.label, ox + colW * 0.5, 118);
    }

    // Illuminated route map glass inset panel in the middle of the totem.
    dCtx.fillStyle = '#e8eff5';
    dCtx.fillRect(ox + 16, 176, colW - 32, 168);
    eCtx.fillStyle = '#6c7c8c';
    eCtx.fillRect(ox + 16, 176, colW - 32, 168);
    // Stylized transit route line across the map panel.
    dCtx.strokeStyle = ln.color;
    dCtx.lineWidth = 6;
    dCtx.beginPath();
    dCtx.moveTo(ox + 28, 224);
    dCtx.lineTo(ox + colW - 28, 294);
    dCtx.stroke();
    dCtx.fillStyle = '#1b212a';
    for (let s = 0; s < 4; s++) {
      dCtx.beginPath();
      dCtx.arc(ox + 34 + s * 20, 232 + s * 18, 4.5, 0, Math.PI * 2);
      dCtx.fill();
    }

    // Lower granite kickplate band.
    dCtx.fillStyle = '#3c434d';
    dCtx.fillRect(ox, h - 68, colW, 68);
  }

  const map = new THREE.CanvasTexture(cDiff);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  map.needsUpdate = true;

  const emissiveMap = new THREE.CanvasTexture(cEmis);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = 4;
  emissiveMap.needsUpdate = true;
  return { map, emissiveMap };
}

function buildStationTotemGeo(): THREE.BufferGeometry {
  const monolith = new THREE.BoxGeometry(0.82, 3.65, 0.28);
  monolith.translate(0, 1.825, 0);
  // Restrict UV.x to [0, 1/3] so the shader cleanly shifts into column 0 (MRT), 1 (LRT), or 2 (Monorail).
  const uv = monolith.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    uv.setX(i, 0.015 + uv.getX(i) * (1 / 3 - 0.03));
  }
  return monolith;
}

// 512x512 2x2 street micro-decal atlas: manhole cover, storm-drain grate, tar asphalt patch, yellow tactile paving.
function createMicroDecalAtlas(): THREE.Texture {
  if (typeof document === 'undefined') {
    const dt = new THREE.DataTexture(new Uint8Array([80, 80, 80, 200]), 1, 1, THREE.RGBAFormat);
    dt.colorSpace = THREE.SRGBColorSpace;
    dt.needsUpdate = true;
    return dt;
  }
  const size = 512;
  const half = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  // Tile (0, 1) canvas top-left (UV v in [0.5, 1.0]): Cast-iron round Malaysian manhole cover.
  {
    const cx = 128;
    const cy = 128;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, 108, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(28, 30, 34, 0.92)';
    ctx.fill();
    ctx.lineWidth = 10;
    ctx.strokeStyle = 'rgba(72, 75, 80, 0.95)';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 88, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(54, 57, 62, 0.96)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(30, 32, 36, 0.9)';
    ctx.stroke();

    // Concentric cast-iron rings + radial crossbars.
    for (const r of [64, 40, 18]) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(84, 88, 94, 0.85)';
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    for (let a = 0; a < 8; a++) {
      const ang = (a / 8) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * 20, cy + Math.sin(ang) * 20);
      ctx.lineTo(cx + Math.cos(ang) * 86, cy + Math.sin(ang) * 86);
      ctx.strokeStyle = 'rgba(24, 26, 30, 0.72)';
      ctx.lineWidth = 4;
      ctx.stroke();
    }
    ctx.restore();
  }

  // Tile (1, 1) canvas top-right (UV u in [0.5, 1], v in [0.5, 1]): Kerbside storm-drain grate.
  {
    const ox = half;
    const oy = 0;
    ctx.fillStyle = 'rgba(68, 70, 74, 0.92)';
    ctx.fillRect(ox + 20, oy + 46, half - 40, half - 92);
    ctx.fillStyle = 'rgba(18, 20, 22, 0.95)';
    ctx.fillRect(ox + 34, oy + 60, half - 68, half - 120);
    // Parallel cast-iron drainage bars.
    ctx.fillStyle = 'rgba(82, 85, 90, 0.96)';
    for (let i = 0; i < 8; i++) {
      ctx.fillRect(ox + 44 + i * 22, oy + 60, 9, half - 120);
    }
    ctx.fillRect(ox + 34, oy + 124, half - 68, 10);
  }

  // Tile (0, 0) canvas bottom-left (UV u in [0, 0.5], v in [0, 0.5]): Weathered dark tar asphalt patch.
  {
    const cx = 128;
    const cy = half + 128;
    const g = ctx.createRadialGradient(cx, cy, 18, cx, cy, 104);
    g.addColorStop(0.0, 'rgba(26, 28, 32, 0.76)');
    g.addColorStop(0.65, 'rgba(32, 34, 38, 0.58)');
    g.addColorStop(1.0, 'rgba(32, 34, 38, 0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 104, 72, 0.25, 0, Math.PI * 2);
    ctx.fill();
    // Subtle dark bitumen seam crack.
    ctx.strokeStyle = 'rgba(14, 15, 18, 0.65)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(cx - 72, cy - 12);
    ctx.quadraticCurveTo(cx - 10, cy + 16, cx + 68, cy - 8);
    ctx.stroke();
  }

  // Tile (1, 0) canvas bottom-right (UV u in [0.5, 1], v in [0, 0.5]): Yellow Malaysian tactile crossing paving strip.
  {
    const ox = half;
    const oy = half;
    ctx.fillStyle = 'rgba(226, 180, 32, 0.94)';
    ctx.fillRect(ox + 10, oy + 36, half - 20, half - 72);
    ctx.strokeStyle = 'rgba(166, 128, 18, 0.85)';
    ctx.lineWidth = 4;
    ctx.strokeRect(ox + 12, oy + 38, half - 24, half - 76);
    // Raised blister dots for pedestrian crossing tactile tiles.
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 7; c++) {
        const bx = ox + 32 + c * 32;
        const by = oy + 64 + r * 32;
        ctx.beginPath();
        ctx.arc(bx, by, 7.5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(250, 212, 72, 0.96)';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = 'rgba(155, 118, 16, 0.72)';
        ctx.stroke();
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// Helper appending a 2-rail galvanized pedestrian guardrail section anchored cleanly at baseY.
function pushGuardrail(
  geos: THREE.BufferGeometry[],
  colors: number[],
  x: number,
  baseY: number,
  z: number,
  yaw: number,
  len: number,
): void {
  const mat = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, baseY, z);
  const add = (g: THREE.BufferGeometry, hex: number) => {
    g.applyMatrix4(mat);
    geos.push(g);
    colors.push(hex);
  };
  for (const y of [0.95, 0.56]) {
    const rail = new THREE.BoxGeometry(len, 0.06, 0.06);
    rail.translate(0, y, 0);
    add(rail, 0xaab2ba);
  }
  const posts = Math.max(2, Math.round(len / 1.4) + 1);
  for (let i = 0; i < posts; i++) {
    const px = -len * 0.5 + (i / (posts - 1)) * len;
    const post = new THREE.CylinderGeometry(0.036, 0.04, 1.02, 6);
    post.translate(px, 0.51, 0);
    add(post, 0x8d96a0);
  }
}

// Helper appending a yellow/black striped KL safety bollard anchored cleanly at baseY.
function pushBollard(
  geos: THREE.BufferGeometry[],
  colors: number[],
  x: number,
  baseY: number,
  z: number,
): void {
  const base = new THREE.CylinderGeometry(0.11, 0.125, 0.44, 8);
  base.translate(x, baseY + 0.22, z);
  geos.push(base);
  colors.push(0x1f242b);

  const mid = new THREE.CylinderGeometry(0.11, 0.11, 0.24, 8);
  mid.translate(x, baseY + 0.56, z);
  geos.push(mid);
  colors.push(0xf2be22);

  const top = new THREE.CylinderGeometry(0.095, 0.11, 0.24, 8);
  top.translate(x, baseY + 0.80, z);
  geos.push(top);
  colors.push(0x1f242b);
}

// Instanced KL street furniture: streetlamps + warm pools + mobile glow sprites, live signals, gantries,
// barriers, upgraded OSM bus shelters, walkable 3D Mamak/Kopi stalls, transit station totems, and micro-decals.
export function createProps(
  scene: THREE.Scene,
  world: WorldApi,
  _scans: ScanTextures,
  quality: QualityConfig,
): PropsSystem {
  const isLow = quality.tier === 'low';
  const maxDist = isLow ? 450 : 900;
  const group = new THREE.Group();
  group.name = 'kl-street-props';

  const city = world.city;
  const nodeMap = new Map(city.nodes.map((n) => [n.id, n]));
  const signalNodes = city.signals
    .map((sig) => ({ sig, node: nodeMap.get(sig.nodeId) }))
    .filter((entry): entry is { sig: typeof city.signals[number]; node: NonNullable<typeof entry.node> } =>
      Boolean(entry.node),
    );

  const incomingEdgesByNode = new Map<number, RoadEdge[]>();
  for (const e of city.edges) {
    if (e.elevated) continue;
    let listB = incomingEdgesByNode.get(e.b);
    if (!listB) {
      listB = [];
      incomingEdgesByNode.set(e.b, listB);
    }
    listB.push(e);
    if (!e.oneway) {
      let listA = incomingEdgesByNode.get(e.a);
      if (!listA) {
        listA = [];
        incomingEdgesByNode.set(e.a, listA);
      }
      listA.push(e);
    }
  }

  const nearAnySignal = (x: number, z: number, r: number): boolean => {
    for (const entry of signalNodes) {
      if (Math.hypot(x - entry.node.x, z - entry.node.z) < r) return true;
    }
    return false;
  };

  const nearMonorail = (x: number, z: number, r: number): boolean => {
    for (const p of city.monorail) {
      if (Math.hypot(x - p[0], z - p[2]) < r) return true;
    }
    return false;
  };

  const isOnAnyRoad = (x: number, z: number, pad: number): boolean => {
    const m = world.nearestEdge(x, z, 28, 0);
    return Boolean(m && m.dist < m.edge.width * 0.5 + pad);
  };

  const sidewalkGroundY = (x: number, z: number): number => {
    const gy = world.groundY(x, z, 0);
    return gy >= 0 ? gy : SIDEWALK_Y;
  };

  // 1. Malaysian curved-arm streetlamps + warm night sidewalk light pools + mobile glow sprites.
  const lampTransforms: Array<{ x: number; y: number; z: number; yaw: number; poolX: number; poolY: number; poolZ: number }> = [];
  const lampStep = isLow ? 32 : 24;
  const maxLamps = isLow ? 140 : 340;
  for (const edge of city.edges) {
    if (lampTransforms.length >= maxLamps) break;
    if (edge.elevated) continue;
    if (edge.cls !== 'primary' && edge.cls !== 'secondary' && edge.cls !== 'trunk') continue;
    if (edge.pts.length < 2) continue;

    for (let i = 0; i < edge.pts.length - 1 && lampTransforms.length < maxLamps; i++) {
      const a = edge.pts[i];
      const b = edge.pts[i + 1];
      if (Math.hypot(a[0], a[2]) > maxDist && Math.hypot(b[0], b[2]) > maxDist) continue;
      const dx = b[0] - a[0];
      const dz = b[2] - a[2];
      const len = Math.hypot(dx, dz);
      if (len < 14) continue;
      const tx = dx / len;
      const tz = dz / len;
      const lx = tz;
      const lz = -tx;
      const curbOff = edge.width * 0.5 + 1.05;
      const nearBB = Math.hypot((a[0] + b[0]) * 0.5, (a[2] + b[2]) * 0.5) < 180;
      const stepHere = !isLow && nearBB ? 20 : lampStep;

      for (let d = 8; d < len - 6 && lampTransforms.length < maxLamps; d += stepHere) {
        const sides = !isLow && nearBB ? [1, -1] : [(Math.floor(d / stepHere) + edge.id) % 2 === 0 ? 1 : -1];
        for (const side of sides) {
          if (lampTransforms.length >= maxLamps) break;
          const px = a[0] + tx * d + lx * curbOff * side;
          const pz = a[2] + tz * d + lz * curbOff * side;
          if (Math.hypot(px, pz) > maxDist) continue;
          if (Math.hypot(px, pz) < 14) continue;
          if (nearAnySignal(px, pz, 7.5)) continue;
          if (isOnAnyRoad(px, pz, 0.55)) continue;
          const minSep = !isLow && nearBB ? 13 : 16;
          if (lampTransforms.some((l) => Math.hypot(l.x - px, l.z - pz) < minSep)) continue;
          const armX = -lx * side;
          const armZ = -lz * side;
          const yaw = Math.atan2(armX, armZ);
          // Keep warm light pools centered over the raised sidewalk so they never float across lower road asphalt.
          const poolX = px - armX * 0.25;
          const poolZ = pz - armZ * 0.25;
          lampTransforms.push({
            x: px,
            y: sidewalkGroundY(px, pz),
            z: pz,
            yaw,
            poolX,
            poolY: sidewalkGroundY(poolX, poolZ) + 0.018,
            poolZ,
          });
        }
      }
    }
  }

  const lampPoleGeo = buildLampPoleGeo();
  const lampPoleMat = new THREE.MeshStandardMaterial({
    color: 0x565e68,
    metalness: 0.72,
    roughness: 0.34,
  });
  const lampPoles = new THREE.InstancedMesh(lampPoleGeo, lampPoleMat, Math.max(1, lampTransforms.length));
  lampPoles.name = 'props-lamp-poles';
  lampPoles.castShadow = quality.shadows && !isLow;
  lampPoles.receiveShadow = true;

  const lampHeadGeo = buildLampHeadGeo();
  const lampHeadMat = new THREE.MeshStandardMaterial({
    color: 0x262b30,
    emissive: 0xffd088,
    emissiveIntensity: 0.2 + G.uNight.value * 4.6,
    roughness: 0.3,
    metalness: 0.45,
  });
  const lampHeads = new THREE.InstancedMesh(lampHeadGeo, lampHeadMat, Math.max(1, lampTransforms.length));
  lampHeads.name = 'props-lamp-heads';

  const poolTex = createGlowPoolTexture();
  const poolGeo = new THREE.PlaneGeometry(8.5, 8.5);
  poolGeo.rotateX(-Math.PI * 0.5);
  const poolMat = new THREE.MeshBasicMaterial({
    map: poolTex,
    color: 0xffc978,
    transparent: true,
    opacity: G.uNight.value * 0.34,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const lampPools = new THREE.InstancedMesh(poolGeo, poolMat, Math.max(1, lampTransforms.length));
  lampPools.name = 'props-lamp-pools';
  lampPools.visible = G.uNight.value > 0.02;

  // Mobile-only additive glow sprites on streetlamp heads (1 InstancedMesh on q = 'low').
  let lampSpriteGeo: THREE.BufferGeometry | null = null;
  let lampSpriteMat: THREE.MeshBasicMaterial | null = null;
  let lampSprites: THREE.InstancedMesh | null = null;
  if (isLow) {
    lampSpriteGeo = buildLampSpriteGeo();
    lampSpriteMat = new THREE.MeshBasicMaterial({
      map: poolTex,
      color: 0xffd488,
      transparent: true,
      opacity: G.uNight.value * 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    lampSprites = new THREE.InstancedMesh(lampSpriteGeo, lampSpriteMat, Math.max(1, lampTransforms.length));
    lampSprites.name = 'props-lamp-sprites';
    lampSprites.visible = G.uNight.value > 0.04;
  }

  const dummy = new THREE.Object3D();
  for (let i = 0; i < lampTransforms.length; i++) {
    const lt = lampTransforms[i];
    dummy.position.set(lt.x, lt.y, lt.z);
    dummy.rotation.set(0, lt.yaw, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    lampPoles.setMatrixAt(i, dummy.matrix);
    lampHeads.setMatrixAt(i, dummy.matrix);
    if (lampSprites) lampSprites.setMatrixAt(i, dummy.matrix);

    dummy.position.set(lt.poolX, lt.poolY, lt.poolZ);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    lampPools.setMatrixAt(i, dummy.matrix);
  }
  lampPoles.count = lampTransforms.length;
  lampHeads.count = lampTransforms.length;
  lampPools.count = lampTransforms.length;
  lampPoles.instanceMatrix.needsUpdate = true;
  lampHeads.instanceMatrix.needsUpdate = true;
  lampPools.instanceMatrix.needsUpdate = true;
  group.add(lampPoles, lampHeads, lampPools);
  if (lampSprites) {
    lampSprites.count = lampTransforms.length;
    lampSprites.instanceMatrix.needsUpdate = true;
    group.add(lampSprites);
  }

  // 2. Live Malaysian cantilevered traffic light poles synced to world.signalState (anchored on groundY).
  const placedSignals: PlacedSignal[] = [];
  const signalPoleMatrices: THREE.Matrix4[] = [];
  const lensMatrices: THREE.Matrix4[] = [];
  const maxSignalPoles = isLow ? 22 : 56;
  const lensLocalOffsets: Array<[number, number, number]> = [
    [2.58, 4.96, 0.27],
    [2.58, 4.66, 0.27],
    [2.58, 4.36, 0.27],
    [0.0, 3.55, 0.37],
    [0.0, 3.25, 0.37],
    [0.0, 2.95, 0.37],
  ];

  const poleMat4 = new THREE.Matrix4();
  const lensMat4 = new THREE.Matrix4();
  const lensRel = new THREE.Matrix4();

  for (const { sig, node } of signalNodes) {
    if (signalPoleMatrices.length >= maxSignalPoles) break;
    if (Math.hypot(node.x, node.z) > maxDist) continue;
    const edges = incomingEdgesByNode.get(sig.nodeId) ?? [];
    let addedHere = 0;

    for (const edge of edges) {
      if (signalPoleMatrices.length >= maxSignalPoles || addedHere >= 2) break;
      if (edge.pts.length < 2 || edge.width < 5.0) continue;
      const enteringAtB = edge.b === sig.nodeId;
      const pEnd = enteringAtB ? edge.pts[edge.pts.length - 1] : edge.pts[0];
      const pPrev = enteringAtB ? edge.pts[edge.pts.length - 2] : edge.pts[1];
      const dx = pEnd[0] - pPrev[0];
      const dz = pEnd[2] - pPrev[2];
      const segLen = Math.hypot(dx, dz);
      if (segLen < 1) continue;
      const tx = dx / segLen;
      const tz = dz / segLen;
      const lx = tz;
      const lz = -tx;
      const backOff = 5.4;
      const sideOff = edge.width * 0.5 + 1.35;
      const px = node.x - tx * backOff + lx * sideOff;
      const pz = node.z - tz * backOff + lz * sideOff;
      if (isOnAnyRoad(px, pz, 0.75)) continue;
      const poleYaw = Math.atan2(-tx, -tz);
      const travelHeading = Math.atan2(tx, tz);

      dummy.position.set(px, sidewalkGroundY(px, pz), pz);
      dummy.rotation.set(0, poleYaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      poleMat4.copy(dummy.matrix);

      const baseIdx = lensMatrices.length;
      signalPoleMatrices.push(poleMat4.clone());
      for (const [ox, oy, oz] of lensLocalOffsets) {
        lensRel.makeTranslation(ox, oy, oz);
        lensMat4.multiplyMatrices(poleMat4, lensRel);
        lensMatrices.push(lensMat4.clone());
      }
      placedSignals.push({
        nodeId: sig.nodeId,
        heading: travelHeading,
        baseIdx,
        lastState: null,
      });
      addedHere++;
    }
  }

  // Ensure a clear far-side crossing mast faces traffic at Bukit Bintang Crossing (0, 0).
  const bbFarSignalNode = signalNodes.find((s) => s.node.id === 7179049275) ?? signalNodes[0];
  if (bbFarSignalNode) {
    const fx = 0.85;
    const fz = -0.52;
    const fl = Math.hypot(fx, fz);
    const tx = fx / fl;
    const tz = fz / fl;
    const candidates: Array<[number, number]> = [
      [14, 24],
      [16, 26],
      [12, 22],
      [2, 22],
    ];
    for (const [cx, cz] of candidates) {
      if (isOnAnyRoad(cx, cz, 0.9)) continue;
      dummy.position.set(cx, sidewalkGroundY(cx, cz), cz);
      dummy.rotation.set(0, Math.atan2(-tx, -tz), 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      poleMat4.copy(dummy.matrix);
      const baseIdx = lensMatrices.length;
      signalPoleMatrices.push(poleMat4.clone());
      for (const [ox, oy, oz] of lensLocalOffsets) {
        lensRel.makeTranslation(ox, oy, oz);
        lensMat4.multiplyMatrices(poleMat4, lensRel);
        lensMatrices.push(lensMat4.clone());
      }
      placedSignals.push({
        nodeId: bbFarSignalNode.sig.nodeId,
        heading: Math.atan2(tx, tz),
        baseIdx,
        lastState: null,
      });
      break;
    }
  }

  const signalPoleGeo = buildSignalPoleGeo();
  const signalPoleMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.52,
    metalness: 0.48,
  });
  const signalPoles = new THREE.InstancedMesh(signalPoleGeo, signalPoleMat, Math.max(1, signalPoleMatrices.length));
  signalPoles.name = 'props-signal-poles';
  signalPoles.castShadow = quality.shadows && !isLow;
  signalPoles.receiveShadow = true;
  for (let i = 0; i < signalPoleMatrices.length; i++) {
    signalPoles.setMatrixAt(i, signalPoleMatrices[i]);
  }
  signalPoles.count = signalPoleMatrices.length;
  signalPoles.instanceMatrix.needsUpdate = true;

  const lensGeo = new THREE.CircleGeometry(0.115, 10);
  const lensMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    toneMapped: false,
  });
  const signalLenses = new THREE.InstancedMesh(lensGeo, lensMat, Math.max(1, lensMatrices.length));
  signalLenses.name = 'props-signal-lenses';
  for (let i = 0; i < lensMatrices.length; i++) {
    signalLenses.setMatrixAt(i, lensMatrices[i]);
  }
  signalLenses.count = lensMatrices.length;
  signalLenses.instanceMatrix.needsUpdate = true;
  group.add(signalPoles, signalLenses);

  // 3. 4 Malaysian green overhead highway/street road gantries clear of monorail & junctions.
  const gantryTransforms: Array<{ x: number; z: number; yaw: number; span: number }> = [];
  for (let gi = 0; gi < GANTRY_SPECS.length; gi++) {
    const spec = GANTRY_SPECS[gi];
    let bestEdge: RoadEdge | null = null;
    let bestX = spec.targetX;
    let bestZ = spec.targetZ;
    let bestTx = 1;
    let bestTz = 0;
    let bestDist = Infinity;

    for (const edge of city.edges) {
      if (edge.elevated || edge.width < 7) continue;
      if (!spec.nameFilter.test(edge.name)) continue;
      for (let i = 0; i < edge.pts.length - 1; i++) {
        const a = edge.pts[i];
        const b = edge.pts[i + 1];
        const dx = b[0] - a[0];
        const dz = b[2] - a[2];
        const l2 = dx * dx + dz * dz;
        if (l2 < 1e-4) continue;
        // Project target cleanly along long boulevard segments so gantries land at exact desired offsets.
        const t = Math.max(0.12, Math.min(0.88, ((spec.targetX - a[0]) * dx + (spec.targetZ - a[2]) * dz) / l2));
        const mx = a[0] + dx * t;
        const mz = a[2] + dz * t;
        const d = Math.hypot(mx - spec.targetX, mz - spec.targetZ);
        if (d < bestDist && !nearMonorail(mx, mz, 14) && !nearAnySignal(mx, mz, 18)) {
          const l = Math.sqrt(l2) || 1;
          bestDist = d;
          bestEdge = edge;
          bestX = mx;
          bestZ = mz;
          bestTx = dx / l;
          bestTz = dz / l;
        }
      }
    }
    const span = (bestEdge?.width ?? 10.5) + 3.4;
    const yaw = Math.atan2(bestTx, bestTz);
    gantryTransforms.push({ x: bestX, z: bestZ, yaw, span });
  }

  const gantryTrussGeo = buildGantryTrussGeo();
  const gantryTrussMat = new THREE.MeshStandardMaterial({
    color: 0x8d959e,
    metalness: 0.68,
    roughness: 0.36,
  });
  const gantryFrames = new THREE.InstancedMesh(gantryTrussGeo, gantryTrussMat, gantryTransforms.length);
  gantryFrames.name = 'props-gantry-frames';
  gantryFrames.castShadow = quality.shadows && !isLow;
  gantryFrames.receiveShadow = true;

  const signGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < gantryTransforms.length; i++) {
    const gt = gantryTransforms[i];
    dummy.position.set(gt.x, 0, gt.z);
    dummy.rotation.set(0, gt.yaw, 0);
    dummy.scale.set(gt.span, 1, 1);
    dummy.updateMatrix();
    gantryFrames.setMatrixAt(i, dummy.matrix);

    const u0 = (i % 2) * 0.5 + 0.004;
    const u1 = u0 + 0.492;
    const row = Math.floor(i / 2);
    const vTop = 1 - row * 0.5 - 0.004;
    const vBot = vTop - 0.492;
    const panelW = Math.min(11.6, Math.max(7.6, gt.span * 0.78));
    const panelH = 2.65;

    for (const face of [1, -1]) {
      const q = new THREE.PlaneGeometry(panelW, panelH);
      const uv = q.attributes.uv as THREE.BufferAttribute;
      uv.setXY(0, u0, vTop);
      uv.setXY(1, u1, vTop);
      uv.setXY(2, u0, vBot);
      uv.setXY(3, u1, vBot);
      if (face === -1) q.rotateY(Math.PI);
      q.translate(0, 6.95, face * 0.24);
      q.applyMatrix4(new THREE.Matrix4().makeRotationY(gt.yaw).setPosition(gt.x, 0, gt.z));
      signGeos.push(q);
    }
  }
  gantryFrames.count = gantryTransforms.length;
  gantryFrames.instanceMatrix.needsUpdate = true;

  const gantryAtlas = createGantryAtlasTexture();
  const gantrySignsMat = new THREE.MeshStandardMaterial({
    map: gantryAtlas,
    emissive: 0xffffff,
    emissiveMap: gantryAtlas,
    emissiveIntensity: 0.14 + G.uNight.value * 0.55,
    roughness: 0.35,
    metalness: 0.12,
  });
  const gantrySignsGeo = mergeSimpleGeos(signGeos);
  const gantrySigns = new THREE.Mesh(gantrySignsGeo, gantrySignsMat);
  gantrySigns.name = 'props-gantry-signs';
  group.add(gantryFrames, gantrySigns);

  // 4. Batched galvanized pedestrian guardrails and yellow/black KL safety bollards anchored on groundY.
  const barrierGeos: THREE.BufferGeometry[] = [];
  const barrierCols: number[] = [];

  const railAnchors: Array<{ x: number; z: number; yaw: number; len: number }> = [
    { x: -19, z: 22, yaw: 1.24, len: 6.2 },
    { x: 18, z: -26, yaw: 1.24, len: 5.6 },
    { x: 24, z: 22, yaw: -0.34, len: 5.4 },
    { x: -24, z: -18, yaw: -0.34, len: 5.4 },
    { x: -14, z: 36, yaw: -0.32, len: 5.8 },
    { x: 8, z: 54, yaw: -0.32, len: 6.2 },
  ];
  for (const r of railAnchors) {
    if (isOnAnyRoad(r.x, r.z, 0.3)) continue;
    pushGuardrail(barrierGeos, barrierCols, r.x, sidewalkGroundY(r.x, r.z), r.z, r.yaw, r.len);
  }

  const bollardSpots: Array<[number, number]> = [
    [-16, 18], [-13, 21], [-10, 24],
    [18, 28], [21, 26], [24, 24],
    [-18, -14], [-15, -17], [-12, -20],
    [16, -24], [19, -22], [22, -20],
    [-6, 32], [-3, 35], [0, 38],
  ];
  for (const [bx, bz] of bollardSpots) {
    if (isOnAnyRoad(bx, bz, 0.25)) continue;
    pushBollard(barrierGeos, barrierCols, bx, sidewalkGroundY(bx, bz), bz);
  }

  const barriersGeo = barrierGeos.length > 0
    ? mergeSimpleGeos(barrierGeos, barrierCols)
    : new THREE.BoxGeometry(0.01, 0.01, 0.01);
  const barriersMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.48,
    metalness: 0.42,
  });
  const barriersMesh = new THREE.Mesh(barriersGeo, barriersMat);
  barriersMesh.name = 'props-barriers-bollards';
  barriersMesh.castShadow = quality.shadows && !isLow;
  barriersMesh.receiveShadow = true;
  group.add(barriersMesh);

  // 5. Upgraded KL bus shelters at real OSM city.busStops (with vertical glowing ad lightbox, route totem, green bin).
  const shelterTransforms: Array<{ x: number; y: number; z: number; yaw: number }> = [];
  const maxShelters = isLow ? 16 : 36;
  const shelterMinSep = isLow ? 60 : 38;
  const osmStops = (city.busStops ?? [])
    .filter((s) => Math.hypot(s.x, s.z) <= maxDist + 650)
    .sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));

  const tryPlaceShelter = (sx: number, sz: number): void => {
    if (shelterTransforms.length >= maxShelters) return;
    if (shelterTransforms.some((t) => Math.hypot(t.x - sx, t.z - sz) < shelterMinSep)) return;
    const match = world.nearestEdge(sx, sz, 32, 0);
    if (!match || match.edge.elevated) return;
    const lx = match.tz;
    const lz = -match.tx;
    // Prefer the side of the road closer to the real OSM bus_stop pin.
    const dot = (sx - match.x) * lx + (sz - match.z) * lz;
    const sideOrder = dot >= 0 ? [1, -1] : [-1, 1];
    for (const side of sideOrder) {
      const off = match.edge.width * 0.5 + 2.65;
      const px = match.x + lx * off * side;
      const pz = match.z + lz * off * side;
      if (isOnAnyRoad(px, pz, 1.1)) continue;
      if (shelterTransforms.some((t) => Math.hypot(t.x - px, t.z - pz) < shelterMinSep)) continue;
      shelterTransforms.push({
        x: px,
        y: sidewalkGroundY(px, pz),
        z: pz,
        yaw: Math.atan2(-lx * side, -lz * side),
      });
      return;
    }
  };

  for (const s of osmStops) {
    tryPlaceShelter(s.x, s.z);
  }
  // Fallback corridors when running on synthetic test cities or sparse outskirts.
  if (shelterTransforms.length < 4) {
    const fallbackTargets: Array<[number, number]> = [
      [22, 46],
      [-58, 34],
      [76, -68],
      [-40, -148],
    ];
    for (const [sx, sz] of fallbackTargets) tryPlaceShelter(sx, sz);
  }

  const shelterFrameGeo = buildShelterFrameGeo();
  const shelterFrameMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    metalness: 0.62,
    roughness: 0.36,
  });
  const shelterFrames = new THREE.InstancedMesh(
    shelterFrameGeo,
    shelterFrameMat,
    Math.max(1, shelterTransforms.length),
  );
  shelterFrames.name = 'props-shelter-frames';
  shelterFrames.castShadow = quality.shadows && !isLow;
  shelterFrames.receiveShadow = true;

  const shelterGlassGeo = buildShelterGlassGeo();
  const shelterGlassMat = new THREE.MeshStandardMaterial({
    color: 0x1b3746,
    metalness: 0.78,
    roughness: 0.12,
    transparent: true,
    opacity: 0.58,
    side: THREE.DoubleSide,
  });
  const shelterGlass = new THREE.InstancedMesh(
    shelterGlassGeo,
    shelterGlassMat,
    Math.max(1, shelterTransforms.length),
  );
  shelterGlass.name = 'props-shelter-glass';

  // Glowing vertical ad lightbox faces merged into 1 static mesh (3 alternating Malaysian posters).
  const shelterAdGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < shelterTransforms.length; i++) {
    const st = shelterTransforms[i];
    dummy.position.set(st.x, st.y, st.z);
    dummy.rotation.set(0, st.yaw, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    shelterFrames.setMatrixAt(i, dummy.matrix);
    shelterGlass.setMatrixAt(i, dummy.matrix);

    const adIdx = i % 3;
    const u0 = adIdx / 3 + 0.008;
    const u1 = (adIdx + 1) / 3 - 0.008;
    const shXf = new THREE.Matrix4().makeRotationY(st.yaw).setPosition(st.x, st.y, st.z);
    for (const face of [1, -1]) {
      const q = new THREE.PlaneGeometry(1.18, 1.84);
      const uv = q.attributes.uv as THREE.BufferAttribute;
      uv.setXY(0, u0, 0.99);
      uv.setXY(1, u1, 0.99);
      uv.setXY(2, u0, 0.01);
      uv.setXY(3, u1, 0.01);
      q.rotateY(face === 1 ? Math.PI * 0.5 : -Math.PI * 0.5);
      q.translate(2.42 + face * 0.105, 1.36, 0.04);
      q.applyMatrix4(shXf);
      shelterAdGeos.push(q);
    }
  }
  shelterFrames.count = shelterTransforms.length;
  shelterGlass.count = shelterTransforms.length;
  shelterFrames.instanceMatrix.needsUpdate = true;
  shelterGlass.instanceMatrix.needsUpdate = true;

  const shelterAdAtlas = createShelterAdAtlas();
  const shelterAdMat = new THREE.MeshStandardMaterial({
    map: shelterAdAtlas,
    emissive: 0xffe8c4,
    emissiveMap: shelterAdAtlas,
    emissiveIntensity: 0.18 + G.uNight.value * 1.15,
    roughness: 0.25,
    metalness: 0.1,
  });
  const shelterAdGeo = shelterAdGeos.length > 0
    ? mergeSimpleGeos(shelterAdGeos)
    : new THREE.BoxGeometry(0.01, 0.01, 0.01);
  const shelterAds = new THREE.Mesh(shelterAdGeo, shelterAdMat);
  shelterAds.name = 'props-shelter-ads';
  group.add(shelterFrames, shelterGlass, shelterAds);

  // 6. Walkable 3D KL Kopi / Mamak Stalls at all 6 mamak/tapau hubs (2 global merged static meshes total!).
  const mamakOpaqueGeos: THREE.BufferGeometry[] = [];
  const mamakOpaqueCols: number[] = [];
  const mamakDrinkGeos: THREE.BufferGeometry[] = [];
  const mamakDrinkCols: number[] = [];

  const mamakHubs = city.hubs.filter((h) => h.kind === 'mamak' || h.kind === 'tapau');
  for (let i = 0; i < mamakHubs.length; i++) {
    const hub = mamakHubs[i];
    const style = MAMAK_HUB_STYLES[hub.id];
    let sx = hub.x;
    let sz = hub.z;
    let syaw = hub.heading ?? 0;
    const signRow = style ? style.signRow : i % MAMAK_SIGNS.length;
    const stripeColor = style ? style.stripeColor : i % 2 === 0 ? 0x0f7a5a : 0xb82824;
    const apronColor = style ? style.apronColor : 0x0d6b52;
    const addDurian = Boolean(style?.addDurianCluster);

    // Fallback for non-KL synthetic hubs that sit directly on road asphalt: step onto the nearest sidewalk edge.
    if (isOnAnyRoad(sx, sz, 1.5)) {
      const m = world.nearestEdge(sx, sz, 25, 0);
      if (m) {
        const off = m.edge.width * 0.5 + 3.0;
        sx = m.x + m.tz * off;
        sz = m.z - m.tx * off;
        syaw = Math.atan2(-m.tz, m.tx);
      }
    }

    pushMamakStall(
      mamakOpaqueGeos,
      mamakOpaqueCols,
      mamakDrinkGeos,
      mamakDrinkCols,
      sx,
      sidewalkGroundY(sx, sz),
      sz,
      syaw,
      signRow,
      stripeColor,
      apronColor,
      addDurian,
    );
  }

  const mamakAtlas = createMamakAtlasPair();
  const mamakOpaqueGeo = mamakOpaqueGeos.length > 0
    ? mergeSimpleGeos(mamakOpaqueGeos, mamakOpaqueCols)
    : new THREE.BoxGeometry(0.01, 0.01, 0.01);
  const mamakOpaqueMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: mamakAtlas.map,
    vertexColors: true,
    emissive: 0xffe6b8,
    emissiveMap: mamakAtlas.emissiveMap,
    emissiveIntensity: 0.16 + G.uNight.value * 1.12,
    roughness: 0.62,
    metalness: 0.14,
  });
  const mamakOpaqueMesh = new THREE.Mesh(mamakOpaqueGeo, mamakOpaqueMat);
  mamakOpaqueMesh.name = 'props-mamak-opaque';
  mamakOpaqueMesh.castShadow = quality.shadows && !isLow;
  mamakOpaqueMesh.receiveShadow = true;

  const mamakDrinkGeo = mamakDrinkGeos.length > 0
    ? mergeSimpleGeos(mamakDrinkGeos, mamakDrinkCols)
    : new THREE.BoxGeometry(0.01, 0.01, 0.01);
  const mamakDrinkMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    transparent: true,
    opacity: 0.74,
    roughness: 0.12,
    metalness: 0.08,
    emissive: 0xffd8a0,
    emissiveIntensity: 0.05 + G.uNight.value * 0.28,
  });
  const mamakDrinkMesh = new THREE.Mesh(mamakDrinkGeo, mamakDrinkMat);
  mamakDrinkMesh.name = 'props-mamak-drinks';
  group.add(mamakOpaqueMesh, mamakDrinkMesh);

  // 7. KL Transit Station Entrance Totems (1 InstancedMesh at real OSM city.stations).
  const stationPlacements: Array<{ x: number; y: number; z: number; yaw: number; colIdx: number }> = [];
  for (const st of city.stations ?? []) {
    let px = st.x;
    let pz = st.z;
    let yaw = st.heading ?? 0;
    if (isOnAnyRoad(px, pz, 0.8)) {
      const m = world.nearestEdge(px, pz, 28, 0);
      if (m) {
        const off = m.edge.width * 0.5 + 2.2;
        const candX = m.x + m.tz * off;
        const candZ = m.z - m.tx * off;
        if (!isOnAnyRoad(candX, candZ, 0.6)) {
          px = candX;
          pz = candZ;
          yaw = Math.atan2(-m.tz, m.tx);
        }
      }
    }
    const nm = (st.name ?? '').toLowerCase();
    // 0 = MRT (emerald), 1 = LRT (ruby), 2 = Monorail (lime).
    const colIdx = nm.includes('monorel') || nm.includes('monorail') || nm.includes('imbi') || nm.includes('raja chulan') || nm.includes('bukit nanas')
      ? 2
      : nm.includes('(kg)') || nm.includes('trx') || nm.includes('tun razak') || nm.includes('merdeka') || nm.includes('conlay') || nm.includes('persiaran')
        ? 0
        : 1;
    stationPlacements.push({ x: px, y: sidewalkGroundY(px, pz), z: pz, yaw, colIdx });
  }

  const totemAtlas = createStationTotemAtlas();
  const totemGeo = buildStationTotemGeo();
  const totemCols = new Float32Array(Math.max(1, stationPlacements.length));
  for (let i = 0; i < stationPlacements.length; i++) {
    totemCols[i] = stationPlacements[i].colIdx;
  }
  totemGeo.setAttribute('aTotemCol', new THREE.InstancedBufferAttribute(totemCols, 1));

  const totemMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: totemAtlas.map,
    emissive: 0xffffff,
    emissiveMap: totemAtlas.emissiveMap,
    emissiveIntensity: 0.16 + G.uNight.value * 1.15,
    roughness: 0.34,
    metalness: 0.48,
  });
  totemMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aTotemCol;\nvarying float vTotemCol;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTotemCol = aTotemCol;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vTotemCol;')
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec4 sampledDiffuseColor = texture2D( map, vec2( vMapUv.x + vTotemCol * 0.3333333, vMapUv.y ) );
          diffuseColor *= sampledDiffuseColor;
        #endif`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#ifdef USE_EMISSIVEMAP
          vec4 emissiveColor = texture2D( emissiveMap, vec2( vEmissiveMapUv.x + vTotemCol * 0.3333333, vEmissiveMapUv.y ) );
          totalEmissiveRadiance *= emissiveColor.rgb;
        #endif`,
      );
  };
  totemMat.customProgramCacheKey = () => 'rempit-station-totem-v1';

  const stationTotems = new THREE.InstancedMesh(totemGeo, totemMat, Math.max(1, stationPlacements.length));
  stationTotems.name = 'props-station-totems';
  stationTotems.castShadow = quality.shadows && !isLow;
  stationTotems.receiveShadow = true;
  for (let i = 0; i < stationPlacements.length; i++) {
    const sp = stationPlacements[i];
    dummy.position.set(sp.x, sp.y, sp.z);
    dummy.rotation.set(0, sp.yaw, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    stationTotems.setMatrixAt(i, dummy.matrix);
  }
  stationTotems.count = stationPlacements.length;
  stationTotems.instanceMatrix.needsUpdate = true;
  group.add(stationTotems);

  // 8. Street Micro-Decals (1 InstancedMesh: manholes, storm grates, asphalt patches, yellow tactile paving).
  const decalInstances: Array<{ x: number; y: number; z: number; yaw: number; sx: number; sz: number; tu: number; tv: number }> = [];
  const maxRoadDecals = isLow ? 70 : 180;

  // Deterministic road micro-decals along Bukit Bintang, Jalan Alor, and KLCC boulevards (y = 0.042).
  for (const edge of city.edges) {
    if (decalInstances.length >= maxRoadDecals) break;
    if (edge.elevated || edge.pts.length < 2) continue;
    const p0 = edge.pts[0];
    const inCore = Math.hypot(p0[0], p0[2]) < (isLow ? 280 : 480);
    const inKlcc = Math.hypot(p0[0] - 33, p0[2] + 1249) < 340;
    if (!inCore && !inKlcc) continue;

    for (let i = 0; i < edge.pts.length - 1 && decalInstances.length < maxRoadDecals; i++) {
      const a = edge.pts[i];
      const b = edge.pts[i + 1];
      const dx = b[0] - a[0];
      const dz = b[2] - a[2];
      const len = Math.hypot(dx, dz);
      if (len < 16) continue;
      const tx = dx / len;
      const tz = dz / len;
      const lx = tz;
      const lz = -tx;
      const yaw = Math.atan2(tx, tz);
      const step = isLow ? 26 : 18;

      for (let d = 7; d < len - 7 && decalInstances.length < maxRoadDecals; d += step) {
        const kind = (edge.id + i + Math.floor(d)) % 3;
        const mx = a[0] + tx * d;
        const mz = a[2] + tz * d;
        if (kind === 0) {
          // Cast-iron round manhole cover near lane edge (tile UV u=0, v=0.5).
          const off = (edge.width * 0.22) * ((edge.id % 2) === 0 ? 1 : -1);
          decalInstances.push({ x: mx + lx * off, y: 0.042, z: mz + lz * off, yaw, sx: 1.05, sz: 1.05, tu: 0.0, tv: 0.5 });
        } else if (kind === 1) {
          // Kerbside storm-drain grate hugging road gutter (tile UV u=0.5, v=0.5).
          const side = ((edge.id + Math.floor(d)) % 2 === 0) ? 1 : -1;
          const off = Math.max(0.6, edge.width * 0.5 - 0.55) * side;
          decalInstances.push({ x: mx + lx * off, y: 0.042, z: mz + lz * off, yaw, sx: 0.72, sz: 1.15, tu: 0.5, tv: 0.5 });
        } else {
          // Subtle weathered dark tar asphalt repair patch (tile UV u=0, v=0).
          const off = (edge.width * 0.16) * ((Math.floor(d) % 2 === 0) ? 1 : -1);
          decalInstances.push({ x: mx + lx * off, y: 0.042, z: mz + lz * off, yaw: yaw + 0.35, sx: 2.2, sz: 1.6, tu: 0.0, tv: 0.0 });
        }
      }
    }
  }

  // Yellow tactile crossing paving strips at raised sidewalk zebra crossing landings (y = 0.146).
  const maxTactile = isLow ? 36 : 90;
  let tactileAdded = 0;
  for (const c of world.crossings ?? []) {
    if (tactileAdded >= maxTactile) break;
    const mx = (c.x0 + c.x1) * 0.5;
    const mz = (c.z0 + c.z1) * 0.5;
    if (Math.hypot(mx, mz) > (isLow ? 280 : 520) && Math.hypot(mx - 33, mz + 1249) > 360) continue;
    const dx = c.x1 - c.x0;
    const dz = c.z1 - c.z0;
    const len = Math.hypot(dx, dz) || 1;
    const ax = dx / len;
    const az = dz / len;
    // Place yellow tactile paving strip just behind each kerb landing on the +0.14 m sidewalk.
    for (const [ex, ez, sign] of [[c.x0, c.z0, -1], [c.x1, c.z1, 1]] as Array<[number, number, number]>) {
      if (tactileAdded >= maxTactile) break;
      const tx = ex + ax * sign * 0.55;
      const tz = ez + az * sign * 0.55;
      if (isOnAnyRoad(tx, tz, 0.05)) continue;
      decalInstances.push({
        x: tx,
        y: SIDEWALK_Y + 0.006,
        z: tz,
        yaw: c.roadHeading,
        sx: 0.65,
        sz: 2.4,
        tu: 0.5,
        tv: 0.0,
      });
      tactileAdded++;
    }
  }

  const decalAtlas = createMicroDecalAtlas();
  const decalGeo = new THREE.PlaneGeometry(1, 1);
  decalGeo.rotateX(-Math.PI * 0.5);
  const decalTiles = new Float32Array(Math.max(1, decalInstances.length) * 2);
  for (let i = 0; i < decalInstances.length; i++) {
    decalTiles[i * 2] = decalInstances[i].tu;
    decalTiles[i * 2 + 1] = decalInstances[i].tv;
  }
  decalGeo.setAttribute('aDecalTile', new THREE.InstancedBufferAttribute(decalTiles, 2));

  const decalMat = new THREE.MeshStandardMaterial({
    map: decalAtlas,
    transparent: true,
    depthWrite: false,
    roughness: 0.78,
    metalness: 0.14,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  decalMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aDecalTile;\nvarying vec2 vDecalTile;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDecalTile = aDecalTile;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vDecalTile;')
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec2 dUv = vMapUv * 0.484 + vec2(0.008) + vDecalTile;
          vec4 sampledDiffuseColor = texture2D( map, dUv );
          diffuseColor *= sampledDiffuseColor;
        #endif`,
      );
  };
  decalMat.customProgramCacheKey = () => 'rempit-micro-decal-v1';

  const microDecals = new THREE.InstancedMesh(decalGeo, decalMat, Math.max(1, decalInstances.length));
  microDecals.name = 'props-micro-decals';
  microDecals.receiveShadow = true;
  for (let i = 0; i < decalInstances.length; i++) {
    const d = decalInstances[i];
    dummy.position.set(d.x, d.y, d.z);
    dummy.rotation.set(0, d.yaw, 0);
    dummy.scale.set(d.sx, 1, d.sz);
    dummy.updateMatrix();
    microDecals.setMatrixAt(i, dummy.matrix);
  }
  microDecals.count = decalInstances.length;
  microDecals.instanceMatrix.needsUpdate = true;
  group.add(microDecals);

  // Reusable colors for live traffic light state cycling.
  const cOff = new THREE.Color(0x16181c);
  const cRed = new THREE.Color(0xff281c);
  const cAmber = new THREE.Color(0xffb414);
  const cGreen = new THREE.Color(0x18ff6e);

  function applySignalColors(time: number): void {
    let anyChanged = false;
    for (const s of placedSignals) {
      const state = world.signalState(s.nodeId, s.heading, time);
      if (state === s.lastState) continue;
      s.lastState = state;
      anyChanged = true;
      const redCol = state === 'red' ? cRed : cOff;
      const amberCol = state === 'amber' ? cAmber : cOff;
      const greenCol = state === 'green' ? cGreen : cOff;
      signalLenses.setColorAt(s.baseIdx + 0, redCol);
      signalLenses.setColorAt(s.baseIdx + 1, amberCol);
      signalLenses.setColorAt(s.baseIdx + 2, greenCol);
      signalLenses.setColorAt(s.baseIdx + 3, redCol);
      signalLenses.setColorAt(s.baseIdx + 4, amberCol);
      signalLenses.setColorAt(s.baseIdx + 5, greenCol);
    }
    if (anyChanged && signalLenses.instanceColor) {
      signalLenses.instanceColor.needsUpdate = true;
    }
  }

  applySignalColors(0);
  scene.add(group);

  function update(_dt: number, time: number): void {
    const night = G.uNight.value;
    lampHeadMat.emissiveIntensity = 0.2 + night * 4.6;
    poolMat.opacity = night * 0.34;
    lampPools.visible = night > 0.02;
    if (lampSprites && lampSpriteMat) {
      lampSpriteMat.opacity = night * 0.85;
      lampSprites.visible = night > 0.04;
    }
    gantrySignsMat.emissiveIntensity = 0.14 + night * 0.55;
    shelterAdMat.emissiveIntensity = 0.18 + night * 1.15;
    mamakOpaqueMat.emissiveIntensity = 0.16 + night * 1.12;
    mamakDrinkMat.emissiveIntensity = 0.05 + night * 0.28;
    totemMat.emissiveIntensity = 0.16 + night * 1.15;
    applySignalColors(time);
  }

  function dispose(): void {
    scene.remove(group);
    lampPoles.dispose();
    lampHeads.dispose();
    lampPools.dispose();
    lampSprites?.dispose();
    signalPoles.dispose();
    signalLenses.dispose();
    gantryFrames.dispose();
    shelterFrames.dispose();
    shelterGlass.dispose();
    stationTotems.dispose();
    microDecals.dispose();

    lampPoleGeo.dispose();
    lampHeadGeo.dispose();
    poolGeo.dispose();
    lampSpriteGeo?.dispose();
    signalPoleGeo.dispose();
    lensGeo.dispose();
    gantryTrussGeo.dispose();
    gantrySignsGeo.dispose();
    barriersGeo.dispose();
    shelterFrameGeo.dispose();
    shelterGlassGeo.dispose();
    shelterAdGeo.dispose();
    mamakOpaqueGeo.dispose();
    mamakDrinkGeo.dispose();
    totemGeo.dispose();
    decalGeo.dispose();

    lampPoleMat.dispose();
    lampHeadMat.dispose();
    poolMat.dispose();
    lampSpriteMat?.dispose();
    signalPoleMat.dispose();
    lensMat.dispose();
    gantryTrussMat.dispose();
    gantrySignsMat.dispose();
    barriersMat.dispose();
    shelterFrameMat.dispose();
    shelterGlassMat.dispose();
    shelterAdMat.dispose();
    mamakOpaqueMat.dispose();
    mamakDrinkMat.dispose();
    totemMat.dispose();
    decalMat.dispose();

    poolTex.dispose();
    gantryAtlas.dispose();
    shelterAdAtlas.dispose();
    mamakAtlas.map.dispose();
    mamakAtlas.emissiveMap.dispose();
    totemAtlas.map.dispose();
    totemAtlas.emissiveMap.dispose();
    decalAtlas.dispose();
  }

  return { group, update, dispose };
}
