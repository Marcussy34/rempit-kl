import * as THREE from 'three';
import { G } from '../core/shared.ts';
import type { QualityConfig, RoadEdge, SignalColor, WorldApi } from '../core/types.ts';
import type { ScanTextures } from './scans.ts';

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

const GANTRY_SPECS: readonly GantrySpec[] = [
  {
    targetX: 62,
    targetZ: -62,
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
    // Sleek matte-black aluminum housing box with thin front-facing yellow reflective rim.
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

    // Three deep upper visor hoods over red, amber, and green aspects.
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

// Radial Gaussian amber light-pool texture for nighttime sidewalk streetlamp illumination.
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

      // Reflective Malaysian highway green panel with crisp white inner border.
      ctx.fillStyle = '#0b5e3c';
      ctx.fillRect(ox, oy, pw, ph);
      ctx.strokeStyle = '#f4f7f5';
      ctx.lineWidth = 8;
      ctx.strokeRect(ox + 14, oy + 14, pw - 28, ph - 28);

      // Subtle header band for primary corridor name.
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

      // Thin white divider rule under route title.
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.fillRect(ox + 34, oy + 82, pw - 68, 3);

      // Left, straight, and right destination blocks with bold directional arrows.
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
  // Vertical columns placed at x = -0.5 and +0.5 so scaling X matches each exact road span.
  for (const s of [-0.5, 0.5]) {
    const col = new THREE.BoxGeometry(0.032, 7.6, 0.42);
    col.translate(s, 3.8, 0);
    parts.push(col);
  }
  // Twin horizontal truss chords soaring cleanly above road clearance at y = 6.3..7.45 m.
  for (const y of [6.3, 7.42]) {
    const chord = new THREE.BoxGeometry(1.03, 0.2, 0.38);
    chord.translate(0, y, 0);
    parts.push(chord);
  }
  // Vertical truss web members spanning the portal width.
  for (let i = -4; i <= 4; i++) {
    const post = new THREE.BoxGeometry(0.014, 1.12, 0.14);
    post.translate(i * 0.11, 6.86, 0);
    parts.push(post);
  }
  return mergeSimpleGeos(parts);
}

// Sleek KL bus shelter dark steel frame, curved roof ribs, and stainless bench facing +Z.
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

  // 3 rear slender steel support columns and top beam.
  for (const x of [-2.4, 0, 2.4]) {
    const col = new THREE.CylinderGeometry(0.065, 0.075, 2.55, 8);
    col.translate(x, 1.38, -0.78);
    add(col, 0x2a313a);

    const arm = new THREE.BoxGeometry(0.09, 0.11, 2.15);
    arm.rotateX(-0.08);
    arm.translate(x, 2.66, 0.16);
    add(arm, 0x2a313a);
  }

  // Front fascia trim strip in subtle Malaysian transit teal.
  const fascia = new THREE.BoxGeometry(5.45, 0.16, 0.12);
  fascia.translate(0, 2.56, 1.2);
  add(fascia, 0x0b7a62);

  // Waiting bench seat & legs.
  const seat = new THREE.BoxGeometry(3.6, 0.08, 0.48);
  seat.translate(0, 0.56, -0.35);
  add(seat, 0x6f7782);
  for (const x of [-1.45, 1.45]) {
    const leg = new THREE.BoxGeometry(0.08, 0.44, 0.4);
    leg.translate(x, 0.34, -0.35);
    add(leg, 0x2a313a);
  }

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

  for (const x of [-2.4, 2.4]) {
    const sidePanel = new THREE.BoxGeometry(0.04, 1.95, 1.35);
    sidePanel.translate(x, 1.48, -0.05);
    parts.push(sidePanel);
  }

  return mergeSimpleGeos(parts);
}

// Helper appending a 2-rail galvanized pedestrian guardrail section into static batched arrays.
function pushGuardrail(
  geos: THREE.BufferGeometry[],
  colors: number[],
  x: number,
  z: number,
  yaw: number,
  len: number,
): void {
  const mat = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, 0, z);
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

// Helper appending a yellow/black striped KL safety bollard.
function pushBollard(
  geos: THREE.BufferGeometry[],
  colors: number[],
  x: number,
  z: number,
): void {
  const base = new THREE.CylinderGeometry(0.11, 0.125, 0.44, 8);
  base.translate(x, 0.22, z);
  geos.push(base);
  colors.push(0x1f242b);

  const mid = new THREE.CylinderGeometry(0.11, 0.11, 0.24, 8);
  mid.translate(x, 0.56, z);
  geos.push(mid);
  colors.push(0xf2be22);

  const top = new THREE.CylinderGeometry(0.095, 0.11, 0.24, 8);
  top.translate(x, 0.8, z);
  geos.push(top);
  colors.push(0x1f242b);
}

// Instanced KL street furniture: streetlamps + warm night light pools, live signals, gantries, barriers, shelters.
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

  // Build lookup of road edges attached to each signal node for accurate pole placement & headings.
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

  // 1. Malaysian curved-arm streetlamps + warm night sidewalk light pools along KL boulevards.
  const lampTransforms: Array<{ x: number; z: number; yaw: number; poolX: number; poolZ: number }> = [];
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
        // Place lamps along both sidewalks inside Bukit Bintang core so foreground brick paving glows warmly.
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
          // Aim arm inward toward the road edge (-side normal); shift pool over brick sidewalk and curb.
          const armX = -lx * side;
          const armZ = -lz * side;
          const yaw = Math.atan2(armX, armZ);
          lampTransforms.push({
            x: px,
            z: pz,
            yaw,
            poolX: px + armX * 0.45,
            poolZ: pz + armZ * 0.45,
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
  const poolGeo = new THREE.PlaneGeometry(22.0, 22.0);
  poolGeo.rotateX(-Math.PI * 0.5);
  const poolMat = new THREE.MeshBasicMaterial({
    map: poolTex,
    color: 0xffd089,
    transparent: true,
    opacity: G.uNight.value * 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const lampPools = new THREE.InstancedMesh(poolGeo, poolMat, Math.max(1, lampTransforms.length));
  lampPools.name = 'props-lamp-pools';
  lampPools.visible = G.uNight.value > 0.02;

  const dummy = new THREE.Object3D();
  for (let i = 0; i < lampTransforms.length; i++) {
    const lt = lampTransforms[i];
    dummy.position.set(lt.x, 0, lt.z);
    dummy.rotation.set(0, lt.yaw, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    lampPoles.setMatrixAt(i, dummy.matrix);
    lampHeads.setMatrixAt(i, dummy.matrix);

    dummy.position.set(lt.poolX, 0.055, lt.poolZ);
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

  // 2. Live Malaysian cantilevered traffic light poles synced to world.signalState.
  const placedSignals: PlacedSignal[] = [];
  const signalPoleMatrices: THREE.Matrix4[] = [];
  const lensMatrices: THREE.Matrix4[] = [];
  const maxSignalPoles = isLow ? 22 : 56;
  const lensLocalOffsets: Array<[number, number, number]> = [
    // Overhead mast arm aspect stack: red, amber, green.
    [2.58, 4.96, 0.27],
    [2.58, 4.66, 0.27],
    [2.58, 4.36, 0.27],
    // Roadside vertical pole aspect stack: red, amber, green.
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
      // Left normal for Malaysia left-hand traffic approaching the signal stop line.
      const lx = tz;
      const lz = -tx;
      const backOff = 5.4;
      const sideOff = edge.width * 0.5 + 1.35;
      const px = node.x - tx * backOff + lx * sideOff;
      const pz = node.z - tz * backOff + lz * sideOff;
      if (isOnAnyRoad(px, pz, 0.75)) continue;
      const poleYaw = Math.atan2(-tx, -tz);
      const travelHeading = Math.atan2(tx, tz);

      dummy.position.set(px, 0, pz);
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

  // Ensure a clear far-side crossing mast faces eastbound traffic arriving at Bukit Bintang (0, 0).
  const bbFarSignalNode = signalNodes.find((s) => s.node.id === 7179049275) ?? signalNodes[0];
  if (bbFarSignalNode) {
    const fx = 0.85;
    const fz = -0.52;
    const fl = Math.hypot(fx, fz);
    const tx = fx / fl;
    const tz = fz / fl;
    // Far-side plaza corner north-east of the crossing, clear of both roads and Cube 10.
    const candidates: Array<[number, number]> = [
      [14, 24],
      [16, 26],
      [12, 22],
      [2, 22],
    ];
    for (const [cx, cz] of candidates) {
      if (isOnAnyRoad(cx, cz, 0.9)) continue;
      dummy.position.set(cx, 0, cz);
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
        const mx = (a[0] + b[0]) * 0.5;
        const mz = (a[2] + b[2]) * 0.5;
        const d = Math.hypot(mx - spec.targetX, mz - spec.targetZ);
        if (d < bestDist && !nearMonorail(mx, mz, 14) && !nearAnySignal(mx, mz, 18)) {
          const dx = b[0] - a[0];
          const dz = b[2] - a[2];
          const l = Math.hypot(dx, dz) || 1;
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

    // Map quadrant i of the 2x2 Malaysian highway-green atlas onto front and rear panels.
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

  // 4. Batched galvanized pedestrian guardrails and yellow/black KL safety bollards near Bukit Bintang.
  const barrierGeos: THREE.BufferGeometry[] = [];
  const barrierCols: number[] = [];

  // Guardrails framing the pedestrian sidewalk edges around Bukit Bintang crossing (0, 0).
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
    pushGuardrail(barrierGeos, barrierCols, r.x, r.z, r.yaw, r.len);
  }

  // Yellow/black safety bollards flanking the main crossing corners and Cube 10 plaza edge.
  const bollardSpots: Array<[number, number]> = [
    [-16, 18], [-13, 21], [-10, 24],
    [18, 28], [21, 26], [24, 24],
    [-18, -14], [-15, -17], [-12, -20],
    [16, -24], [19, -22], [22, -20],
    [-6, 32], [-3, 35], [0, 38],
  ];
  for (const [bx, bz] of bollardSpots) {
    if (isOnAnyRoad(bx, bz, 0.25)) continue;
    pushBollard(barrierGeos, barrierCols, bx, bz);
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

  // 5. 4 sleek glass-and-steel KL bus shelters along Jalan Bukit Bintang and Jalan Sultan Ismail.
  const shelterTargets: Array<[number, number]> = [
    [22, 46],
    [-58, 34],
    [76, -68],
    [-40, -148],
  ];
  const shelterTransforms: Array<{ x: number; z: number; yaw: number }> = [];
  for (const [sx, sz] of shelterTargets) {
    const match = world.nearestEdge(sx, sz, 32, 0);
    if (!match) continue;
    const lx = match.tz;
    const lz = -match.tx;
    // Try both curb sides and pick the one clearest of adjacent carriageways.
    let bestPos: { x: number; z: number; yaw: number } | null = null;
    for (const side of [1, -1]) {
      const off = match.edge.width * 0.5 + 2.8;
      const px = match.x + lx * off * side;
      const pz = match.z + lz * off * side;
      if (isOnAnyRoad(px, pz, 1.3)) continue;
      bestPos = {
        x: px,
        z: pz,
        yaw: Math.atan2(-lx * side, -lz * side),
      };
      break;
    }
    if (bestPos) shelterTransforms.push(bestPos);
  }

  const shelterFrameGeo = buildShelterFrameGeo();
  const shelterFrameMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    metalness: 0.65,
    roughness: 0.34,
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

  for (let i = 0; i < shelterTransforms.length; i++) {
    const st = shelterTransforms[i];
    dummy.position.set(st.x, 0, st.z);
    dummy.rotation.set(0, st.yaw, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    shelterFrames.setMatrixAt(i, dummy.matrix);
    shelterGlass.setMatrixAt(i, dummy.matrix);
  }
  shelterFrames.count = shelterTransforms.length;
  shelterGlass.count = shelterTransforms.length;
  shelterFrames.instanceMatrix.needsUpdate = true;
  shelterGlass.instanceMatrix.needsUpdate = true;
  group.add(shelterFrames, shelterGlass);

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
      // Overhead mast head lenses (0..2) and roadside head lenses (3..5).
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

  // Prime traffic light colors immediately so t = 0 renders active red/amber/green aspects.
  applySignalColors(0);
  scene.add(group);

  function update(_dt: number, time: number): void {
    const night = G.uNight.value;
    lampHeadMat.emissiveIntensity = 0.2 + night * 4.6;
    poolMat.opacity = night * 0.92;
    lampPools.visible = night > 0.02;
    gantrySignsMat.emissiveIntensity = 0.14 + night * 0.55;
    applySignalColors(time);
  }

  function dispose(): void {
    scene.remove(group);
    lampPoleGeo.dispose();
    lampHeadGeo.dispose();
    poolGeo.dispose();
    signalPoleGeo.dispose();
    lensGeo.dispose();
    gantryTrussGeo.dispose();
    gantrySignsGeo.dispose();
    barriersGeo.dispose();
    shelterFrameGeo.dispose();
    shelterGlassGeo.dispose();

    lampPoleMat.dispose();
    lampHeadMat.dispose();
    poolMat.dispose();
    signalPoleMat.dispose();
    lensMat.dispose();
    gantryTrussMat.dispose();
    gantrySignsMat.dispose();
    barriersMat.dispose();
    shelterFrameMat.dispose();
    shelterGlassMat.dispose();

    poolTex.dispose();
    gantryAtlas.dispose();
  }

  return { group, update, dispose };
}
