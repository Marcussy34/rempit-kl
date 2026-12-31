import * as THREE from 'three';
import { G } from '../core/shared.ts';
import type { QualityConfig, TrafficCar } from '../core/types.ts';
import {
  createVehiclePbrMaterial,
  loadVehicleAsset,
  type VehicleAssetKey,
} from './vehicle_models.ts';

export type VehicleKind = TrafficCar['kind'];

export interface FleetVehicle {
  id: number;
  kind: VehicleKind;
  x: number;
  y: number;
  z: number;
  heading: number;
  speed: number;
  halfW: number;
  halfL: number;
  color: number;
  brake?: boolean;
  siren?: boolean;
  wheelSpin?: number;
}

export interface FleetRenderer {
  group: THREE.Group;
  sync(vehicles: FleetVehicle[], time: number): void;
  dispose(): void;
}

interface Capacity {
  myvi: number;
  saga: number;
  van: number;
  bus: number;
  mpv: number;
  bike: number;
  wheel: number;
  glass: number;
  trim: number;
  roundTrim: number;
  rider: number;
  glow: number;
  polisDecal: number;
  tapauDecal: number;
  shadow: number;
  halo: number;
  plate: number;
}

const GLASS_COLOR = new THREE.Color(0x0d1b2c);
const DARK_TRIM = new THREE.Color(0x1b1f26);
const WELL_DARK = new THREE.Color(0x101216);
const CHROME_COLOR = new THREE.Color(0xd2dae4);
const POLIS_BLUE = new THREE.Color(0x0c3d91);
const POLIS_LIGHT_BLUE = new THREE.Color(0x1e5ec4);
const TAXI_RED = new THREE.Color(0x9e1f2c);
const TAXI_YELLOW = new THREE.Color(0xdba832);
const BUS_WHITE = new THREE.Color(0xe6eaef);
const BUS_BLUE = new THREE.Color(0x10478e);
const BUS_RED = new THREE.Color(0xb82834);
const TAPAU_GREEN = new THREE.Color(0x0f8a5f);
const PEARL_WHITE = new THREE.Color(0xe8ecf0);
const HELMET_DARK = new THREE.Color(0x28303d);
const SHIRT_COLORS = [0x334d68, 0x9c553b, 0x2f6d67, 0xbfc6cf, 0x574c66, 0x3b414c];

const PLATE_BACK = new THREE.Color(0x0c0e12);
const PLATE_TEXT = new THREE.Color(0xf2f5f9);
// HDR bloom-ready emissive intensities (> 1.0 triggers desktop UnrealBloomPass cleanly in one draw call).
const HEADLIGHT_COLOR = new THREE.Color(0xfff1cf).multiplyScalar(1.85);
const DRL_COLOR = new THREE.Color(0xeef6ff).multiplyScalar(1.25);
const TAILLIGHT_DIM = new THREE.Color(0x78141c);
const TAILLIGHT_BRAKE = new THREE.Color(0xff252e).multiplyScalar(1.95);
const SIREN_RED_ON = new THREE.Color(0xff1c24).multiplyScalar(2.4);
const SIREN_RED_OFF = new THREE.Color(0x4a0f14);
const SIREN_BLUE_ON = new THREE.Color(0x1d78ff).multiplyScalar(2.4);
const SIREN_BLUE_OFF = new THREE.Color(0x0f254f);
const AMBER_SIGN = new THREE.Color(0xffbe3b).multiplyScalar(1.35);
// Soft SDR colors for mobile additive night glow halo sprites.
const HALO_HEADLIGHT = new THREE.Color(0xffe9be);
const HALO_TAIL = new THREE.Color(0xff2a35);
const HALO_SIREN_RED = new THREE.Color(0xff2228);
const HALO_SIREN_BLUE = new THREE.Color(0x2482ff);

// Desaturates overly bright toy-like colors into authentic metallic Malaysian paint tones.
function groundVehicleColor(kind: VehicleKind, hex: number, out: THREE.Color): THREE.Color {
  if (kind === 'taxi') return out.copy(TAXI_RED);
  if (kind === 'bus') return out.copy(BUS_WHITE);
  if (kind === 'polis_mpv' || kind === 'polis_bike') return out.copy(PEARL_WHITE);
  if (kind === 'delivery') return out.copy(TAPAU_GREEN);

  out.setHex(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  out.getHSL(hsl);
  if (hsl.s > 0.42) {
    hsl.s = Math.min(hsl.s, 0.36);
    hsl.l = Math.min(Math.max(hsl.l, 0.24), 0.56);
    out.setHSL(hsl.h, hsl.s, hsl.l);
  }
  return out;
}

// Traces the lower sill of a side silhouette with real semicircular wheel-arch cutouts.
function traceBottomWithArches(
  shape: THREE.Shape,
  zRearEdge: number,
  zRearAxle: number,
  zFrontAxle: number,
  zFrontEdge: number,
  sillY: number,
  axleY: number,
  archR: number,
): void {
  const seg = 8;
  const startR = zRearAxle - archR;
  const endR = zRearAxle + archR;
  const startF = zFrontAxle - archR;
  const endF = zFrontAxle + archR;

  shape.moveTo(zRearEdge, sillY);
  shape.lineTo(startR, sillY);
  for (let i = seg; i >= 0; i--) {
    const a = (i / seg) * Math.PI;
    const x = zRearAxle + Math.cos(a) * archR;
    const y = Math.max(sillY, axleY + Math.sin(a) * archR);
    shape.lineTo(x, y);
  }
  shape.lineTo(endR, sillY);
  shape.lineTo(startF, sillY);
  for (let i = seg; i >= 0; i--) {
    const a = (i / seg) * Math.PI;
    const x = zFrontAxle + Math.cos(a) * archR;
    const y = Math.max(sillY, axleY + Math.sin(a) * archR);
    shape.lineTo(x, y);
  }
  shape.lineTo(endF, sillY);
  shape.lineTo(zFrontEdge, sillY);
}

// Computes body half-width at height y matching applyAutomotiveContour tumblehome.
function contourHalfW(baseHalfW: number, y: number, beltY: number, maxY: number, tumble: number): number {
  if (y <= beltY) return baseHalfW;
  const t = Math.min(1, (y - beltY) / Math.max(0.05, maxY - beltY));
  return baseHalfW * (1 - tumble * Math.pow(t, 0.85));
}

// Applies realistic automotive cabin tumblehome and subtle bumper plan-view rounding.
function applyAutomotiveContour(
  geo: THREE.BufferGeometry,
  beltY: number,
  maxY: number,
  tumble: number,
  frontTaperStartZ: number,
  rearTaperStartZ: number,
  planTaper: number,
): void {
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);

    if (y > beltY) {
      const t = Math.min(1, (y - beltY) / Math.max(0.05, maxY - beltY));
      x *= 1 - tumble * Math.pow(t, 0.85);
    }

    if (z > frontTaperStartZ) {
      const tf = Math.min(1, (z - frontTaperStartZ) / 0.55);
      x *= 1 - planTaper * tf * tf;
    } else if (z < rearTaperStartZ) {
      const tr = Math.min(1, (rearTaperStartZ - z) / 0.55);
      x *= 1 - planTaper * 0.82 * tr * tr;
    }
    pos.setX(i, x);
  }
  geo.computeVertexNormals();
}

function finalizeExtrude(
  shape: THREE.Shape,
  width: number,
  bevel: number,
  bevelSeg = 2,
): THREE.BufferGeometry {
  const innerW = Math.max(0.08, width - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerW,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: bevelSeg,
    curveSegments: 12,
  });
  geo.translate(0, 0, -innerW * 0.5);
  // Rotate so shape +x becomes model +z (forward) and extrusion depth runs along x.
  geo.rotateY(-Math.PI * 0.5);
  geo.computeVertexNormals();
  return geo;
}

// Merges non-indexed geometries sharing a material while preserving vertex colors.
function mergeColoredGeos(
  parts: Array<{ geo: THREE.BufferGeometry; color: number }>,
): THREE.BufferGeometry {
  let totalVerts = 0;
  const normalized: Array<{ geo: THREE.BufferGeometry; color: THREE.Color }> = [];
  for (const part of parts) {
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo.clone();
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv')) {
      const count = g.getAttribute('position').count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    totalVerts += g.getAttribute('position').count;
    normalized.push({ geo: g, color: new THREE.Color(part.color) });
    part.geo.dispose();
  }

  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const col = new Float32Array(totalVerts * 3);
  let cursor = 0;

  for (const item of normalized) {
    const p = item.geo.getAttribute('position');
    const n = item.geo.getAttribute('normal');
    const u = item.geo.getAttribute('uv');
    const count = p.count;
    pos.set(p.array as Float32Array, cursor * 3);
    norm.set(n.array as Float32Array, cursor * 3);
    uv.set(u.array as Float32Array, cursor * 2);
    for (let i = 0; i < count; i++) {
      const ci = (cursor + i) * 3;
      col[ci] = item.color.r;
      col[ci + 1] = item.color.g;
      col[ci + 2] = item.color.b;
    }
    cursor += count;
    item.geo.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

// Smooth rounded tire sidewall with recessed dark inner disc and 5-spoke silver alloy face.
function buildWheelGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.56, -0.44),
    new THREE.Vector2(0.84, -0.49),
    new THREE.Vector2(0.98, -0.34),
    new THREE.Vector2(1.0, -0.14),
    new THREE.Vector2(1.0, 0.14),
    new THREE.Vector2(0.98, 0.34),
    new THREE.Vector2(0.84, 0.49),
    new THREE.Vector2(0.56, 0.44),
  ];
  const tyre = new THREE.LatheGeometry(pts, 18);
  tyre.rotateZ(Math.PI * 0.5);

  const hubBarrel = new THREE.CylinderGeometry(0.60, 0.60, 0.72, 14);
  hubBarrel.rotateZ(Math.PI * 0.5);

  const rimLip = new THREE.TorusGeometry(0.60, 0.065, 8, 18);
  const lipL = rimLip.clone();
  lipL.rotateY(Math.PI * 0.5);
  lipL.translate(0.42, 0, 0);
  const lipR = rimLip.clone();
  lipR.rotateY(Math.PI * 0.5);
  lipR.translate(-0.42, 0, 0);
  rimLip.dispose();

  const cap = new THREE.CylinderGeometry(0.18, 0.18, 0.94, 10);
  cap.rotateZ(Math.PI * 0.5);

  const parts: Array<{ geo: THREE.BufferGeometry; color: number }> = [
    { geo: tyre, color: 0x1b1e24 },
    { geo: hubBarrel, color: 0x2a2f38 },
    { geo: lipL, color: 0xcad2dc },
    { geo: lipR, color: 0xcad2dc },
    { geo: cap, color: 0xd9e0e8 },
  ];

  for (let i = 0; i < 5; i++) {
    const ang = (i / 5) * Math.PI * 2;
    const spoke = new THREE.BoxGeometry(0.92, 0.56, 0.14);
    spoke.translate(0, 0.30, 0);
    spoke.rotateX(ang);
    parts.push({ geo: spoke, color: 0xd3dae3 });
  }
  return mergeColoredGeos(parts);
}

// Helper orienting a capsule segment cleanly from point A to point B.
function limbSegGeo(
  rTop: number,
  rBot: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
): THREE.BufferGeometry {
  const start = new THREE.Vector3(ax, ay, az);
  const end = new THREE.Vector3(bx, by, bz);
  const dir = new THREE.Vector3().subVectors(end, start);
  const len = Math.max(0.01, dir.length());
  dir.multiplyScalar(1 / len);
  const geo = new THREE.CylinderGeometry(rBot, rTop, len, 8);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  const m = new THREE.Matrix4().compose(
    start.add(end).multiplyScalar(0.5),
    q,
    new THREE.Vector3(1, 1, 1),
  );
  geo.applyMatrix4(m);
  return geo;
}

// Builds a complete connected seated motorcyclist silhouette in 1 draw call.
// Shirt/jacket areas use white (1,1,1) vertex color so instanceColor tints uniforms cleanly.
function buildSeatedRiderGeo(): THREE.BufferGeometry {
  const torso = new THREE.CapsuleGeometry(0.145, 0.24, 6, 10);
  torso.scale(1.12, 1.0, 0.72);
  torso.rotateX(0.26);
  torso.translate(0, 1.02, -0.18);

  const pelvis = new THREE.SphereGeometry(0.135, 10, 8);
  pelvis.scale(1.08, 0.65, 0.92);
  pelvis.translate(0, 0.78, -0.24);

  const neck = new THREE.CylinderGeometry(0.055, 0.068, 0.14, 8);
  neck.translate(0, 1.28, -0.06);

  const parts: Array<{ geo: THREE.BufferGeometry; color: number }> = [
    { geo: torso, color: 0xffffff },
    { geo: pelvis, color: 0x3b4048 },
    { geo: neck, color: 0x262930 },
  ];

  // Connected arms reaching forward from shoulders directly to handlebar grips.
  for (const sx of [-1, 1]) {
    parts.push({ geo: limbSegGeo(0.052, 0.044, sx * 0.16, 1.15, -0.11, sx * 0.23, 1.02, 0.14), color: 0xffffff });
    parts.push({ geo: limbSegGeo(0.044, 0.036, sx * 0.23, 1.02, 0.14, sx * 0.27, 0.95, 0.40), color: 0xffffff });
    // Connected legs resting on saddle and reaching down to footpegs.
    parts.push({ geo: limbSegGeo(0.068, 0.056, sx * 0.11, 0.76, -0.22, sx * 0.17, 0.60, 0.08), color: 0x3a404a });
    parts.push({ geo: limbSegGeo(0.054, 0.044, sx * 0.17, 0.60, 0.08, sx * 0.17, 0.36, -0.02), color: 0x3a404a });
    // Compact riding boots.
    const boot = new THREE.BoxGeometry(0.09, 0.07, 0.18);
    boot.translate(sx * 0.17, 0.35, 0.04);
    parts.push({ geo: boot, color: 0x20242a });
  }
  return mergeColoredGeos(parts);
}

const MYVI_BEVEL = 0.065;
function buildMyviGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  traceBottomWithArches(s, -1.78, -1.24, 1.24, 1.78, 0.28 + MYVI_BEVEL, 0.31, 0.35 + MYVI_BEVEL);
  s.quadraticCurveTo(1.88, 0.42, 1.84, 0.66);
  s.quadraticCurveTo(1.72, 0.86, 1.50, 0.90);
  s.lineTo(1.04, 0.95);
  s.lineTo(0.40, 1.44);
  s.quadraticCurveTo(-0.46, 1.48, -1.24, 1.43);
  s.lineTo(-1.68, 0.98);
  s.quadraticCurveTo(-1.86, 0.72, -1.78, 0.28 + MYVI_BEVEL);
  s.closePath();

  const geo = finalizeExtrude(s, 1.72, MYVI_BEVEL, 2);
  applyAutomotiveContour(geo, 0.92, 1.52, 0.13, 1.42, -1.36, 0.08);
  return geo;
}

const SAGA_BEVEL = 0.065;
function buildSagaGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  traceBottomWithArches(s, -2.06, -1.36, 1.36, 2.04, 0.28 + SAGA_BEVEL, 0.31, 0.35 + SAGA_BEVEL);
  s.quadraticCurveTo(2.14, 0.42, 2.10, 0.64);
  s.quadraticCurveTo(1.98, 0.80, 1.74, 0.83);
  s.lineTo(1.02, 0.89);
  s.lineTo(0.36, 1.38);
  s.quadraticCurveTo(-0.32, 1.42, -0.96, 1.37);
  s.lineTo(-1.44, 0.92);
  s.lineTo(-1.96, 0.87);
  s.quadraticCurveTo(-2.12, 0.76, -2.06, 0.28 + SAGA_BEVEL);
  s.closePath();

  const geo = finalizeExtrude(s, 1.70, SAGA_BEVEL, 2);
  applyAutomotiveContour(geo, 0.89, 1.48, 0.14, 1.62, -1.62, 0.09);
  return geo;
}

const VAN_BEVEL = 0.06;
function buildVanGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  traceBottomWithArches(s, -2.14, -1.40, 1.36, 2.12, 0.30 + VAN_BEVEL, 0.34, 0.39 + VAN_BEVEL);
  s.quadraticCurveTo(2.22, 0.56, 2.18, 0.96);
  s.lineTo(2.04, 1.24);
  s.lineTo(1.50, 1.88);
  s.lineTo(-1.88, 1.92);
  s.quadraticCurveTo(-2.14, 1.88, -2.14, 1.60);
  s.lineTo(-2.14, 0.30 + VAN_BEVEL);
  s.closePath();

  const geo = finalizeExtrude(s, 1.84, VAN_BEVEL, 2);
  applyAutomotiveContour(geo, 1.16, 1.98, 0.06, 1.76, -1.80, 0.06);
  return geo;
}

const BUS_BEVEL = 0.075;
function buildBusGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  traceBottomWithArches(s, -5.06, -2.95, 3.10, 5.06, 0.34 + BUS_BEVEL, 0.48, 0.54 + BUS_BEVEL);
  s.quadraticCurveTo(5.16, 0.72, 5.14, 1.02);
  s.lineTo(5.10, 2.74);
  s.quadraticCurveTo(5.06, 2.98, 4.78, 3.00);
  s.lineTo(-4.84, 3.00);
  s.quadraticCurveTo(-5.08, 2.96, -5.08, 2.66);
  s.lineTo(-5.06, 0.34 + BUS_BEVEL);
  s.closePath();

  const geo = finalizeExtrude(s, 2.44, BUS_BEVEL, 2);
  applyAutomotiveContour(geo, 2.2, 3.08, 0.025, 4.65, -4.65, 0.04);
  return geo;
}

const MPV_BEVEL = 0.065;
function buildPolisMpvGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  traceBottomWithArches(s, -2.16, -1.42, 1.44, 2.16, 0.30 + MPV_BEVEL, 0.34, 0.39 + MPV_BEVEL);
  s.quadraticCurveTo(2.24, 0.48, 2.20, 0.76);
  s.quadraticCurveTo(2.06, 0.96, 1.78, 1.00);
  s.lineTo(1.20, 1.06);
  s.lineTo(0.42, 1.62);
  s.lineTo(-1.66, 1.64);
  s.lineTo(-2.06, 1.18);
  s.quadraticCurveTo(-2.22, 0.86, -2.16, 0.30 + MPV_BEVEL);
  s.closePath();

  const geo = finalizeExtrude(s, 1.80, MPV_BEVEL, 2);
  applyAutomotiveContour(geo, 1.04, 1.70, 0.10, 1.68, -1.72, 0.08);
  return geo;
}

function buildBikeBodyGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.88, 0.68);
  s.lineTo(-0.74, 0.78);
  s.quadraticCurveTo(-0.42, 0.72, -0.14, 0.56);
  s.quadraticCurveTo(0.06, 0.46, 0.24, 0.56);
  s.lineTo(0.36, 0.90);
  s.quadraticCurveTo(0.50, 0.98, 0.60, 0.82);
  s.quadraticCurveTo(0.64, 0.56, 0.48, 0.38);
  s.lineTo(0.18, 0.32);
  s.lineTo(-0.18, 0.34);
  s.lineTo(-0.34, 0.52);
  s.lineTo(-0.78, 0.60);
  s.closePath();
  return finalizeExtrude(s, 0.32, 0.032, 2);
}

function buildRoundedPlateGeo(bevel = 0.06): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const h = 0.5 - bevel;
  s.moveTo(-h, -0.5);
  s.lineTo(h, -0.5);
  s.quadraticCurveTo(0.5, -0.5, 0.5, -h);
  s.lineTo(0.5, h);
  s.quadraticCurveTo(0.5, 0.5, h, 0.5);
  s.lineTo(-h, 0.5);
  s.quadraticCurveTo(-0.5, 0.5, -0.5, h);
  s.lineTo(-0.5, -h);
  s.quadraticCurveTo(-0.5, -0.5, -h, -0.5);
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 1 - bevel * 2,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
    curveSegments: 3,
  });
  geo.translate(0, 0, -(1 - bevel * 2) * 0.5);
  geo.computeVertexNormals();
  return geo;
}

function makeDecalTexture(label: string, bg: string, fg: string, accent: string): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, canvas.width, 13);
  ctx.fillRect(0, canvas.height - 13, canvas.width, 13);

  ctx.fillStyle = fg;
  ctx.font = 'bold 58px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, canvas.width * 0.5, canvas.height * 0.53);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Soft dark radial ground contact shadow texture grounding every fleet vehicle on asphalt.
function makeFleetShadowTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createRadialGradient(32, 32, 5, 32, 32, 31);
  grad.addColorStop(0.0, 'rgba(4, 6, 10, 0.92)');
  grad.addColorStop(0.55, 'rgba(4, 6, 10, 0.65)');
  grad.addColorStop(0.84, 'rgba(4, 6, 10, 0.18)');
  grad.addColorStop(1.0, 'rgba(4, 6, 10, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

// Soft radial additive glow sprite texture for mobile dusk/night headlight and taillight halos.
function makeGlowHaloTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.35, 'rgba(255, 255, 255, 0.55)');
  grad.addColorStop(0.70, 'rgba(255, 255, 255, 0.14)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

// Crisp black-and-white Malaysian rear license plate canvas texture for desktop high tier.
function makePlateTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#0c0e12';
  ctx.fillRect(0, 0, 192, 64);
  ctx.strokeStyle = '#cbd2dc';
  ctx.lineWidth = 4;
  ctx.strokeRect(3, 3, 186, 58);

  ctx.fillStyle = '#f5f7fa';
  ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('WKL 8821', 96, 33);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Instanced KL fleet rendering all 9 contoured silhouettes, ground shadows, plates, and night halos.
export function createFleetRenderer(scene: THREE.Scene, quality: QualityConfig): FleetRenderer {
  const isLow = quality.tier === 'low';
  const maxCars = Math.max(24, quality.trafficCap + 16);
  const mpvCap = Math.max(12, Math.ceil(maxCars * 0.3));
  const bikeCap = maxCars;
  const cap: Capacity = {
    myvi: maxCars,
    saga: maxCars,
    van: Math.ceil(maxCars * 0.6),
    bus: Math.max(8, Math.ceil(maxCars * 0.25)),
    mpv: mpvCap,
    bike: bikeCap,
    wheel: maxCars * 4,
    glass: maxCars * 6,
    trim: maxCars * 16,
    roundTrim: maxCars * 7,
    rider: maxCars,
    glow: maxCars * 8,
    polisDecal: mpvCap * 5 + bikeCap * 2,
    tapauDecal: Math.max(32, maxCars * 2),
    shadow: maxCars,
    halo: isLow ? maxCars * 6 : 0,
    plate: isLow ? 0 : maxCars,
  };

  const group = new THREE.Group();
  group.name = 'kl_fleet';
  scene.add(group);

  // Glossy metallic automotive clearcoat finish catching scene.environment sky and sunset reflections.
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.15,
    metalness: 0.45,
    envMapIntensity: 1.5,
  });
  const wheelMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.58,
    metalness: 0.24,
    envMapIntensity: 1.0,
  });
  // Crisp reflective dark tinted automotive greenhouse glass.
  const glassMat = new THREE.MeshStandardMaterial({
    color: GLASS_COLOR,
    roughness: 0.06,
    metalness: 0.82,
    envMapIntensity: 1.55,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.5,
    metalness: 0.2,
    envMapIntensity: 0.95,
  });
  const riderMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.05,
  });
  // Tone-mapping disabled so HDR linear instance colors > 1.0 feed desktop bloom cleanly.
  const glowMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    toneMapped: false,
  });

  const shadowTex = makeFleetShadowTexture();
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x05070a,
    transparent: true,
    opacity: shadowTex ? 0.80 : 0.42,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  if (shadowTex) shadowMat.map = shadowTex;

  const haloTex = isLow ? makeGlowHaloTexture() : null;
  const haloMat = isLow
    ? new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.5,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    : null;
  if (haloMat && haloTex) haloMat.map = haloTex;

  const plateTex = !isLow ? makePlateTexture() : null;
  const plateDecalMat = !isLow
    ? new THREE.MeshBasicMaterial({
        color: 0xffffff,
      })
    : null;
  if (plateDecalMat && plateTex) plateDecalMat.map = plateTex;

  const polisTex = makeDecalTexture('POLIS', '#0c3d91', '#ffffff', '#e6edf8');
  const tapauTex = makeDecalTexture('TAPAU', '#0f8a5f', '#ffffff', '#d8f5e5');
  const polisDecalMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
  });
  if (polisTex) polisDecalMat.map = polisTex;
  const tapauDecalMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
  });
  if (tapauTex) tapauDecalMat.map = tapauTex;

  const myviGeo = buildMyviGeometry();
  const sagaGeo = buildSagaGeometry();
  const vanGeo = buildVanGeometry();
  const busGeo = buildBusGeometry();
  const mpvGeo = buildPolisMpvGeometry();
  const bikeGeo = buildBikeBodyGeometry();
  const wheelGeo = buildWheelGeometry();
  const plateGeo = buildRoundedPlateGeo(0.06);
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const roundGeo = new THREE.SphereGeometry(0.5, 14, 10);
  const riderGeo = buildSeatedRiderGeo();
  const decalPlane = new THREE.PlaneGeometry(1, 1);
  const shadowGeo = new THREE.PlaneGeometry(1, 1);
  shadowGeo.rotateX(-Math.PI * 0.5);

  const makeInst = (geo: THREE.BufferGeometry, mat: THREE.Material, count: number, shadow: boolean) => {
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.visible = false;
    // Skip traffic shadow-pass draw calls on low mobile tier so player, landmarks, and trunks stay within budget.
    mesh.castShadow = shadow && quality.shadows && quality.tier !== 'low';
    mesh.receiveShadow = shadow && quality.shadows;
    group.add(mesh);
    return mesh;
  };

  // Batched instanced fleet meshes + 1 contact shadow batch + 1 optional low-tier night halo or high-tier plate batch.
  const myviMesh = makeInst(myviGeo, bodyMat, cap.myvi, true);
  const sagaMesh = makeInst(sagaGeo, bodyMat, cap.saga, true);
  const vanMesh = makeInst(vanGeo, bodyMat, cap.van, true);
  const busMesh = makeInst(busGeo, bodyMat, cap.bus, true);
  const mpvMesh = makeInst(mpvGeo, bodyMat, cap.mpv, true);
  const bikeMesh = makeInst(bikeGeo, bodyMat, cap.bike, true);

  // Swap procedural silhouettes to real 1:1 Malaysian GLB models once fetched in browser.
  let disposed = false;
  const glbLoaded = {
    myvi: false,
    saga: false,
    van: false,
    bus: false,
    mpv: false,
    bike: false,
  };
  const glbMaterials: THREE.MeshStandardMaterial[] = [];

  function bindGlbSlot(
    mesh: THREE.InstancedMesh,
    assetKey: VehicleAssetKey,
    slot: keyof typeof glbLoaded,
    mode: 'instanced' | 'fixed',
    halfWidth: number,
    wheelMaskMaxY = 0.56,
  ): void {
    void loadVehicleAsset(assetKey, isLow).then((asset) => {
      if (!asset || disposed) return;
      const handle = createVehiclePbrMaterial(asset.map, {
        mode,
        halfWidth,
        wheelMaskMaxY,
        roughness: assetKey === 'kl_bus' ? 0.34 : 0.22,
        metalness: assetKey === 'kl_bus' ? 0.18 : 0.36,
      });
      glbMaterials.push(handle.material);
      mesh.geometry = asset.geometry;
      mesh.material = handle.material;
      glbLoaded[slot] = true;
    });
  }

  bindGlbSlot(myviMesh, 'myvi', 'myvi', 'instanced', 0.90, 0.54);
  bindGlbSlot(sagaMesh, 'saga', 'saga', 'instanced', 0.88, 0.54);
  bindGlbSlot(vanMesh, 'vellfire', 'van', 'instanced', 1.01, 0.62);
  bindGlbSlot(busMesh, 'kl_bus', 'bus', 'fixed', 1.24, 0.72);
  bindGlbSlot(mpvMesh, 'saga', 'mpv', 'instanced', 0.88, 0.54);
  bindGlbSlot(bikeMesh, 'ex5', 'bike', 'instanced', 0.34, 0.44);
  const wheelMesh = makeInst(wheelGeo, wheelMat, cap.wheel, false);
  const glassMesh = makeInst(plateGeo, glassMat, cap.glass, false);
  const trimMesh = makeInst(unitBox, trimMat, cap.trim, false);
  const roundTrimMesh = makeInst(roundGeo, trimMat, cap.roundTrim, false);
  const riderMesh = makeInst(riderGeo, riderMat, cap.rider, false);
  const glowMesh = makeInst(plateGeo, glowMat, cap.glow, false);
  const polisDecalMesh = makeInst(decalPlane, polisDecalMat, cap.polisDecal, false);
  const tapauDecalMesh = makeInst(decalPlane, tapauDecalMat, cap.tapauDecal, false);
  const shadowMesh = makeInst(shadowGeo, shadowMat, cap.shadow, false);
  shadowMesh.name = 'kl_fleet_shadows';
  const haloMesh = haloMat ? makeInst(decalPlane, haloMat, cap.halo, false) : null;
  if (haloMesh) haloMesh.name = 'kl_fleet_halos';
  const plateDecalMesh = plateDecalMat ? makeInst(decalPlane, plateDecalMat, cap.plate, false) : null;
  if (plateDecalMesh) plateDecalMesh.name = 'kl_fleet_plates';

  const allMeshes: THREE.InstancedMesh[] = [
    myviMesh,
    sagaMesh,
    vanMesh,
    busMesh,
    mpvMesh,
    bikeMesh,
    wheelMesh,
    glassMesh,
    trimMesh,
    roundTrimMesh,
    riderMesh,
    glowMesh,
    polisDecalMesh,
    tapauDecalMesh,
    shadowMesh,
  ];
  if (haloMesh) allMeshes.push(haloMesh);
  if (plateDecalMesh) allMeshes.push(plateDecalMesh);

  const mCar = new THREE.Matrix4();
  const mLocal = new THREE.Matrix4();
  const mFinal = new THREE.Matrix4();
  const qCar = new THREE.Quaternion();
  const qPart = new THREE.Quaternion();
  const ePart = new THREE.Euler();
  const vCarPos = new THREE.Vector3();
  const vUnitScale = new THREE.Vector3(1, 1, 1);
  const vPartPos = new THREE.Vector3();
  const vPartScale = new THREE.Vector3();
  const cTmp = new THREE.Color();
  const yAxis = new THREE.Vector3(0, 1, 0);

  let cMyvi = 0;
  let cSaga = 0;
  let cVan = 0;
  let cBus = 0;
  let cMpv = 0;
  let cBike = 0;
  let cWheel = 0;
  let cGlass = 0;
  let cTrim = 0;
  let cRound = 0;
  let cRider = 0;
  let cGlow = 0;
  let cPolisDecal = 0;
  let cTapauDecal = 0;
  let cShadow = 0;
  let cHalo = 0;
  let cPlate = 0;
  let emitHalos = false;

  function pushPart(
    mesh: THREE.InstancedMesh,
    idx: number,
    maxCount: number,
    lx: number,
    ly: number,
    lz: number,
    sx: number,
    sy: number,
    sz: number,
    color?: THREE.Color,
    rx = 0,
    ry = 0,
    rz = 0,
  ): number {
    if (idx >= maxCount) return idx;
    vPartPos.set(lx, ly, lz);
    vPartScale.set(sx, sy, sz);
    ePart.set(rx, ry, rz);
    qPart.setFromEuler(ePart);
    mLocal.compose(vPartPos, qPart, vPartScale);
    mFinal.multiplyMatrices(mCar, mLocal);
    mesh.setMatrixAt(idx, mFinal);
    if (color) mesh.setColorAt(idx, color);
    return idx + 1;
  }

  // Aligns a sloped windshield or rear glass proud of the bevelled extrusion edge (zBack < zFront).
  function pushSlopeGlass(
    zBack: number,
    yBack: number,
    zFront: number,
    yFront: number,
    width: number,
    outOffset: number,
    thick = 0.04,
  ): void {
    const dz = zFront - zBack;
    const dy = yFront - yBack;
    const len = Math.hypot(dz, dy);
    const rx = -Math.atan2(dy, dz);
    // Outward normal for rotated local +y when zBack < zFront.
    const ny = dz / len;
    const nz = -dy / len;
    cGlass = pushPart(
      glassMesh,
      cGlass,
      cap.glass,
      0,
      (yBack + yFront) * 0.5 + ny * outOffset,
      (zBack + zFront) * 0.5 + nz * outOffset,
      width,
      thick,
      len * 0.96,
      undefined,
      rx,
    );
  }

  // Places paired side glass panes strictly proud of the tumblehome body surface, plus optional B-pillar.
  function pushSideWindows(
    baseHalfW: number,
    beltY: number,
    maxY: number,
    tumble: number,
    yBot: number,
    yTop: number,
    zCenter: number,
    zLen: number,
    bPillarZ?: number,
  ): void {
    const hwBot = contourHalfW(baseHalfW, yBot, beltY, maxY, tumble);
    const hwTop = contourHalfW(baseHalfW, yTop, beltY, maxY, tumble);
    const dy = yTop - yBot;
    const dw = hwBot - hwTop;
    const paneH = Math.hypot(dy, dw);
    const roll = Math.atan2(dw, dy);
    const nx = dy / paneH;
    const ny = dw / paneH;
    const pad = 0.018;
    const midX = (hwBot + hwTop) * 0.5 + nx * pad;
    const midY = (yBot + yTop) * 0.5 + ny * pad;
    cGlass = pushPart(glassMesh, cGlass, cap.glass, midX, midY, zCenter, 0.036, paneH, zLen, undefined, 0, 0, roll);
    cGlass = pushPart(glassMesh, cGlass, cap.glass, -midX, midY, zCenter, 0.036, paneH, zLen, undefined, 0, 0, -roll);
    if (bPillarZ !== undefined) {
      const px = (hwBot + hwTop) * 0.5 + nx * (pad + 0.014);
      const py = (yBot + yTop) * 0.5 + ny * (pad + 0.014);
      cTrim = pushPart(trimMesh, cTrim, cap.trim, px, py, bPillarZ, 0.022, paneH * 1.02, 0.09, DARK_TRIM, 0, 0, roll);
      cTrim = pushPart(trimMesh, cTrim, cap.trim, -px, py, bPillarZ, 0.022, paneH * 1.02, 0.09, DARK_TRIM, 0, 0, -roll);
    }
  }

  function pushWheelWithWell(lx: number, ly: number, lz: number, radius: number, width: number, spin: number): void {
    if (cWheel < cap.wheel) {
      vPartPos.set(lx, ly, lz);
      vPartScale.set(width, radius, radius);
      ePart.set(spin, 0, 0);
      qPart.setFromEuler(ePart);
      mLocal.compose(vPartPos, qPart, vPartScale);
      mFinal.multiplyMatrices(mCar, mLocal);
      wheelMesh.setMatrixAt(cWheel++, mFinal);
    }
    const wellX = lx > 0 ? lx - width * 0.42 : lx + width * 0.42;
    cRound = pushPart(roundTrimMesh, cRound, cap.roundTrim, wellX, ly + 0.03, lz, 0.14, radius * 2.04, radius * 2.08, WELL_DARK);
  }

  function pushMirrors(halfW: number, y: number, z: number): void {
    cRound = pushPart(roundTrimMesh, cRound, cap.roundTrim, halfW + 0.06, y, z, 0.14, 0.09, 0.16, DARK_TRIM);
    cRound = pushPart(roundTrimMesh, cRound, cap.roundTrim, -(halfW + 0.06), y, z, 0.14, 0.09, 0.16, DARK_TRIM);
  }

  function pushRearPlate(y: number, rearZ: number, w = 0.48, h = 0.13): void {
    if (plateDecalMesh) {
      cPlate = pushPart(plateDecalMesh, cPlate, cap.plate, 0, y, rearZ, w, h, 1, undefined, 0, Math.PI);
    } else {
      cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, y, rearZ + 0.01, w, h, 0.02, PLATE_BACK);
      cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, y, rearZ - 0.004, w * 0.78, h * 0.36, 0.012, PLATE_TEXT);
    }
  }

  function pushHeadAndTailLights(halfW: number, frontZ: number, rearZ: number, y: number, brake: boolean, drl = true): void {
    const lx = halfW * 0.68;
    cGlow = pushPart(glowMesh, cGlow, cap.glow, lx, y, frontZ, 0.28, 0.11, 0.06, HEADLIGHT_COLOR);
    cGlow = pushPart(glowMesh, cGlow, cap.glow, -lx, y, frontZ, 0.28, 0.11, 0.06, HEADLIGHT_COLOR);
    if (drl) {
      cGlow = pushPart(glowMesh, cGlow, cap.glow, lx, y + 0.07, frontZ - 0.01, 0.24, 0.032, 0.05, DRL_COLOR);
      cGlow = pushPart(glowMesh, cGlow, cap.glow, -lx, y + 0.07, frontZ - 0.01, 0.24, 0.032, 0.05, DRL_COLOR);
    }
    const tailCol = brake ? TAILLIGHT_BRAKE : TAILLIGHT_DIM;
    cGlow = pushPart(glowMesh, cGlow, cap.glow, lx, y + 0.05, rearZ, 0.34, 0.12, 0.06, tailCol);
    cGlow = pushPart(glowMesh, cGlow, cap.glow, -lx, y + 0.05, rearZ, 0.34, 0.12, 0.06, tailCol);

    if (emitHalos && haloMesh) {
      cHalo = pushPart(haloMesh, cHalo, cap.halo, lx, y, frontZ + 0.04, 0.64, 0.44, 1, HALO_HEADLIGHT);
      cHalo = pushPart(haloMesh, cHalo, cap.halo, -lx, y, frontZ + 0.04, 0.64, 0.44, 1, HALO_HEADLIGHT);
      const tailScale = brake ? 1.35 : 0.85;
      cHalo = pushPart(haloMesh, cHalo, cap.halo, lx, y + 0.05, rearZ - 0.04, 0.62 * tailScale, 0.42 * tailScale, 1, HALO_TAIL, 0, Math.PI);
      cHalo = pushPart(haloMesh, cHalo, cap.halo, -lx, y + 0.05, rearZ - 0.04, 0.62 * tailScale, 0.42 * tailScale, 1, HALO_TAIL, 0, Math.PI);
    }
  }

  function sync(vehicles: FleetVehicle[], time: number): void {
    cMyvi = 0;
    cSaga = 0;
    cVan = 0;
    cBus = 0;
    cMpv = 0;
    cBike = 0;
    cWheel = 0;
    cGlass = 0;
    cTrim = 0;
    cRound = 0;
    cRider = 0;
    cGlow = 0;
    cPolisDecal = 0;
    cTapauDecal = 0;
    cShadow = 0;
    cHalo = 0;
    cPlate = 0;

    const nightVal = G.uNight.value;
    emitHalos = Boolean(haloMesh && nightVal > 0.15);
    if (haloMat && emitHalos) {
      haloMat.opacity = Math.min(0.68, (nightVal - 0.15) * 0.85);
    }

    const sirenPhase = Math.floor(time * 8) % 2 === 0;

    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      vCarPos.set(v.x, v.y, v.z);
      qCar.setFromAxisAngle(yAxis, v.heading);
      mCar.compose(vCarPos, qCar, vUnitScale);
      groundVehicleColor(v.kind, v.color, cTmp);
      const spin = v.wheelSpin ?? 0;
      const brake = Boolean(v.brake);

      // Soft radial dark ground contact shadow quad placed at y = v.y + 0.028 m under every vehicle.
      cShadow = pushPart(
        shadowMesh,
        cShadow,
        cap.shadow,
        0,
        0.028,
        0,
        Math.max(0.35, v.halfW) * 2.25,
        1,
        Math.max(0.85, v.halfL) * 2.15,
      );

      if (v.kind === 'myvi') {
        if (cMyvi < cap.myvi) {
          myviMesh.setMatrixAt(cMyvi, mCar);
          myviMesh.setColorAt(cMyvi, cTmp);
          cMyvi++;
        }
        if (glbLoaded.myvi) {
          pushRearPlate(0.56, -1.945);
          // Match real Myvi Gen 3 front headlamp brow (y=0.72) and upper rear tail clusters (y=0.92).
          cGlow = pushPart(glowMesh, cGlow, cap.glow, 0.64, 0.72, 1.91, 0.28, 0.08, 0.06, HEADLIGHT_COLOR);
          cGlow = pushPart(glowMesh, cGlow, cap.glow, -0.64, 0.72, 1.91, 0.28, 0.08, 0.06, HEADLIGHT_COLOR);
          const tailCol = brake ? TAILLIGHT_BRAKE : TAILLIGHT_DIM;
          cGlow = pushPart(glowMesh, cGlow, cap.glow, 0.64, 0.92, -1.90, 0.26, 0.09, 0.06, tailCol);
          cGlow = pushPart(glowMesh, cGlow, cap.glow, -0.64, 0.92, -1.90, 0.26, 0.09, 0.06, tailCol);
          if (emitHalos && haloMesh) {
            cHalo = pushPart(haloMesh, cHalo, cap.halo, 0.64, 0.72, 1.95, 0.64, 0.42, 1, HALO_HEADLIGHT);
            cHalo = pushPart(haloMesh, cHalo, cap.halo, -0.64, 0.72, 1.95, 0.64, 0.42, 1, HALO_HEADLIGHT);
            const tS = brake ? 0.68 : 0.46;
            cHalo = pushPart(haloMesh, cHalo, cap.halo, 0.64, 0.92, -1.94, tS, tS * 0.66, 1, HALO_TAIL, 0, Math.PI);
            cHalo = pushPart(haloMesh, cHalo, cap.halo, -0.64, 0.92, -1.94, tS, tS * 0.66, 1, HALO_TAIL, 0, Math.PI);
          }
        } else {
          pushWheelWithWell(0.76, 0.31, 1.24, 0.31, 0.21, spin);
          pushWheelWithWell(-0.76, 0.31, 1.24, 0.31, 0.21, spin);
          pushWheelWithWell(0.76, 0.31, -1.24, 0.31, 0.21, spin);
          pushWheelWithWell(-0.76, 0.31, -1.24, 0.31, 0.21, spin);
          pushSlopeGlass(0.40, 1.44, 1.04, 0.95, 1.28, MYVI_BEVEL + 0.012);
          pushSlopeGlass(-1.68, 0.98, -1.24, 1.43, 1.24, MYVI_BEVEL + 0.012);
          pushSideWindows(0.86, 0.92, 1.52, 0.13, 0.98, 1.40, -0.34, 1.88, -0.26);
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 0.56, 1.88, 1.06, 0.20, 0.09, DARK_TRIM);
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 0.38, 1.86, 1.28, 0.08, 0.08, DARK_TRIM);
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 0.42, -1.87, 1.34, 0.14, 0.08, DARK_TRIM);
          pushMirrors(0.85, 0.98, 0.80);
          pushRearPlate(0.56, -1.915);
          pushHeadAndTailLights(0.76, 1.91, -1.91, 0.67, brake);
        }
      } else if (v.kind === 'saga' || v.kind === 'taxi') {
        const isTaxi = v.kind === 'taxi';
        if (cSaga < cap.saga) {
          sagaMesh.setMatrixAt(cSaga, mCar);
          sagaMesh.setColorAt(cSaga, cTmp);
          cSaga++;
        }
        if (glbLoaded.saga) {
          if (isTaxi) {
            cRound = pushPart(roundTrimMesh, cRound, cap.roundTrim, 0, 1.60, 0.06, 0.50, 0.14, 0.22, TAXI_YELLOW);
            cGlow = pushPart(glowMesh, cGlow, cap.glow, 0, 1.61, 0.09, 0.38, 0.08, 0.14, AMBER_SIGN);
          }
          pushRearPlate(0.56, -2.165);
          cGlow = pushPart(glowMesh, cGlow, cap.glow, 0.62, 0.68, 2.13, 0.28, 0.08, 0.06, HEADLIGHT_COLOR);
          cGlow = pushPart(glowMesh, cGlow, cap.glow, -0.62, 0.68, 2.13, 0.28, 0.08, 0.06, HEADLIGHT_COLOR);
          const tailCol = brake ? TAILLIGHT_BRAKE : TAILLIGHT_DIM;
          cGlow = pushPart(glowMesh, cGlow, cap.glow, 0.62, 0.88, -2.12, 0.28, 0.08, 0.06, tailCol);
          cGlow = pushPart(glowMesh, cGlow, cap.glow, -0.62, 0.88, -2.12, 0.28, 0.08, 0.06, tailCol);
          if (emitHalos && haloMesh) {
            cHalo = pushPart(haloMesh, cHalo, cap.halo, 0.62, 0.68, 2.17, 0.64, 0.42, 1, HALO_HEADLIGHT);
            cHalo = pushPart(haloMesh, cHalo, cap.halo, -0.62, 0.68, 2.17, 0.64, 0.42, 1, HALO_HEADLIGHT);
            const tS = brake ? 0.68 : 0.46;
            cHalo = pushPart(haloMesh, cHalo, cap.halo, 0.62, 0.88, -2.16, tS, tS * 0.66, 1, HALO_TAIL, 0, Math.PI);
            cHalo = pushPart(haloMesh, cHalo, cap.halo, -0.62, 0.88, -2.16, tS, tS * 0.66, 1, HALO_TAIL, 0, Math.PI);
          }
        } else {
          pushWheelWithWell(0.75, 0.31, 1.36, 0.31, 0.21, spin);
          pushWheelWithWell(-0.75, 0.31, 1.36, 0.31, 0.21, spin);
          pushWheelWithWell(0.75, 0.31, -1.36, 0.31, 0.21, spin);
          pushWheelWithWell(-0.75, 0.31, -1.36, 0.31, 0.21, spin);
          pushSlopeGlass(0.36, 1.38, 1.02, 0.89, 1.26, SAGA_BEVEL + 0.012);
          pushSlopeGlass(-1.44, 0.92, -0.96, 1.37, 1.22, SAGA_BEVEL + 0.012);
          pushSideWindows(0.85, 0.89, 1.48, 0.14, 0.95, 1.35, -0.26, 1.62, -0.20);
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 0.56, 2.13, 1.04, 0.17, 0.09, DARK_TRIM);
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 0.38, 2.11, 1.26, 0.08, 0.08, DARK_TRIM);
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 0.70, 2.14, 0.92, 0.04, 0.06, CHROME_COLOR);
          pushMirrors(0.84, 0.94, 0.78);
          if (isTaxi) {
            cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 1.46, -0.30, 1.28, 0.08, 1.24, PEARL_WHITE);
            cRound = pushPart(roundTrimMesh, cRound, cap.roundTrim, 0, 1.56, 0.08, 0.52, 0.15, 0.24, TAXI_YELLOW);
            cGlow = pushPart(glowMesh, cGlow, cap.glow, 0, 1.57, 0.11, 0.40, 0.09, 0.16, AMBER_SIGN);
          }
          pushRearPlate(0.56, -2.165);
          pushHeadAndTailLights(0.76, 2.16, -2.16, 0.65, brake);
        }
      } else if (v.kind === 'van') {
        if (cVan < cap.van) {
          vanMesh.setMatrixAt(cVan, mCar);
          vanMesh.setColorAt(cVan, cTmp);
          cVan++;
        }
        if (glbLoaded.van) {
          pushRearPlate(0.64, -2.435);
          cGlow = pushPart(glowMesh, cGlow, cap.glow, 0.72, 0.82, 2.40, 0.32, 0.09, 0.06, HEADLIGHT_COLOR);
          cGlow = pushPart(glowMesh, cGlow, cap.glow, -0.72, 0.82, 2.40, 0.32, 0.09, 0.06, HEADLIGHT_COLOR);
          const tailCol = brake ? TAILLIGHT_BRAKE : TAILLIGHT_DIM;
          cGlow = pushPart(glowMesh, cGlow, cap.glow, 0.72, 1.08, -2.39, 0.30, 0.09, 0.06, tailCol);
          cGlow = pushPart(glowMesh, cGlow, cap.glow, -0.72, 1.08, -2.39, 0.30, 0.09, 0.06, tailCol);
          if (emitHalos && haloMesh) {
            cHalo = pushPart(haloMesh, cHalo, cap.halo, 0.72, 0.82, 2.44, 0.68, 0.44, 1, HALO_HEADLIGHT);
            cHalo = pushPart(haloMesh, cHalo, cap.halo, -0.72, 0.82, 2.44, 0.68, 0.44, 1, HALO_HEADLIGHT);
            const tS = brake ? 0.72 : 0.48;
            cHalo = pushPart(haloMesh, cHalo, cap.halo, 0.72, 1.08, -2.43, tS, tS * 0.66, 1, HALO_TAIL, 0, Math.PI);
            cHalo = pushPart(haloMesh, cHalo, cap.halo, -0.72, 1.08, -2.43, tS, tS * 0.66, 1, HALO_TAIL, 0, Math.PI);
          }
        } else {
          pushWheelWithWell(0.82, 0.34, 1.36, 0.34, 0.23, spin);
          pushWheelWithWell(-0.82, 0.34, 1.36, 0.34, 0.23, spin);
          pushWheelWithWell(0.82, 0.34, -1.40, 0.34, 0.23, spin);
          pushWheelWithWell(-0.82, 0.34, -1.40, 0.34, 0.23, spin);
          pushSlopeGlass(1.50, 1.88, 2.04, 1.24, 1.58, VAN_BEVEL + 0.012);
          pushSideWindows(0.92, 1.16, 1.98, 0.06, 1.26, 1.76, 1.18, 1.18);
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 0.64, 2.21, 1.32, 0.22, 0.10, DARK_TRIM);
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 0.42, 2.19, 1.62, 0.14, 0.10, DARK_TRIM);
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 0.96, -0.35, 1.86, 0.08, 3.24, CHROME_COLOR);
          pushMirrors(0.92, 1.32, 1.84);
          pushRearPlate(0.62, -2.235);
          pushHeadAndTailLights(0.84, 2.27, -2.23, 0.80, brake, false);
        }
      } else if (v.kind === 'bus') {
        if (cBus < cap.bus) {
          busMesh.setMatrixAt(cBus, mCar);
          busMesh.setColorAt(cBus, BUS_WHITE);
          cBus++;
        }
        if (glbLoaded.bus) {
          pushRearPlate(0.64, -5.135, 0.56, 0.16);
          pushHeadAndTailLights(1.06, 5.12, -5.12, 0.82, brake);
        } else {
          pushWheelWithWell(1.12, 0.48, 3.10, 0.48, 0.29, spin);
          pushWheelWithWell(-1.12, 0.48, 3.10, 0.48, 0.29, spin);
          pushWheelWithWell(1.12, 0.48, -2.95, 0.48, 0.29, spin);
          pushWheelWithWell(-1.12, 0.48, -2.95, 0.48, 0.29, spin);
          pushSideWindows(1.22, 2.2, 3.08, 0.025, 1.48, 2.52, -0.02, 9.64);
          pushSlopeGlass(5.10, 2.50, 5.14, 1.06, 2.16, BUS_BEVEL + 0.015, 0.06);
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 0.78, 0, 2.46, 0.46, 10.16, BUS_BLUE);
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 1.12, 0, 2.46, 0.18, 10.16, BUS_RED);
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 2.76, 5.16, 1.72, 0.30, 0.10, DARK_TRIM);
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 3.14, 0.85, 1.54, 0.24, 2.24, PEARL_WHITE);
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 3.12, -2.0, 1.46, 0.20, 1.80, CHROME_COLOR);
          cGlow = pushPart(glowMesh, cGlow, cap.glow, 0, 2.76, 5.22, 1.54, 0.22, 0.05, AMBER_SIGN);
          pushRearPlate(0.62, -5.185, 0.56, 0.16);
          pushHeadAndTailLights(1.12, 5.25, -5.18, 0.80, brake);
        }
      } else if (v.kind === 'polis_mpv') {
        if (cMpv < cap.mpv) {
          mpvMesh.setMatrixAt(cMpv, mCar);
          mpvMesh.setColorAt(cMpv, PEARL_WHITE);
          cMpv++;
        }
        const activeSiren = v.siren !== false;
        const redCol = activeSiren && sirenPhase ? SIREN_RED_ON : SIREN_RED_OFF;
        const blueCol = activeSiren && !sirenPhase ? SIREN_BLUE_ON : SIREN_BLUE_OFF;
        if (glbLoaded.mpv) {
          // Real Proton Saga Malaysian patrol sedan with flashing roof lightbar and POLIS markings.
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 1.56, 0.02, 1.06, 0.05, 0.22, DARK_TRIM);
          cGlow = pushPart(glowMesh, cGlow, cap.glow, 0.32, 1.63, 0.02, 0.40, 0.11, 0.20, redCol);
          cGlow = pushPart(glowMesh, cGlow, cap.glow, -0.32, 1.63, 0.02, 0.40, 0.11, 0.20, blueCol);
          cPolisDecal = pushPart(polisDecalMesh, cPolisDecal, cap.polisDecal, 0.855, 0.72, -0.06, 1.04, 0.32, 1, undefined, 0, Math.PI * 0.5);
          cPolisDecal = pushPart(polisDecalMesh, cPolisDecal, cap.polisDecal, -0.855, 0.72, -0.06, 1.04, 0.32, 1, undefined, 0, -Math.PI * 0.5);
          cPolisDecal = pushPart(polisDecalMesh, cPolisDecal, cap.polisDecal, 0, 0.90, -2.16, 0.82, 0.24, 1, undefined, 0, Math.PI);
          pushRearPlate(0.56, -2.165);
          if (emitHalos && haloMesh && activeSiren) {
            cHalo = pushPart(
              haloMesh,
              cHalo,
              cap.halo,
              sirenPhase ? 0.32 : -0.32,
              1.63,
              -0.08,
              0.88,
              0.52,
              1,
              sirenPhase ? HALO_SIREN_RED : HALO_SIREN_BLUE,
              0,
              Math.PI,
            );
          }
          pushHeadAndTailLights(0.66, 2.15, -2.15, 0.66, brake);
        } else {
          pushWheelWithWell(0.80, 0.34, 1.44, 0.34, 0.23, spin);
          pushWheelWithWell(-0.80, 0.34, 1.44, 0.34, 0.23, spin);
          pushWheelWithWell(0.80, 0.34, -1.42, 0.34, 0.23, spin);
          pushWheelWithWell(-0.80, 0.34, -1.42, 0.34, 0.23, spin);
          pushSlopeGlass(0.42, 1.62, 1.20, 1.06, 1.42, MPV_BEVEL + 0.012);
          pushSlopeGlass(-2.06, 1.18, -1.66, 1.64, 1.38, MPV_BEVEL + 0.012);
          pushSideWindows(0.90, 1.04, 1.70, 0.10, 1.10, 1.55, -0.52, 2.38, -0.35);
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 0.84, -0.05, 1.82, 0.24, 3.82, POLIS_BLUE);
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 1.09, 1.60, 1.38, 0.045, 0.68, POLIS_LIGHT_BLUE, 0.12);
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 0.62, 2.23, 1.22, 0.20, 0.10, DARK_TRIM);
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 0.42, 2.21, 1.44, 0.09, 0.09, DARK_TRIM);
          pushMirrors(0.89, 1.10, 0.96);
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 1.72, 0.06, 1.22, 0.06, 0.24, DARK_TRIM);
          cGlow = pushPart(glowMesh, cGlow, cap.glow, 0.38, 1.80, 0.06, 0.46, 0.13, 0.22, redCol);
          cGlow = pushPart(glowMesh, cGlow, cap.glow, -0.38, 1.80, 0.06, 0.46, 0.13, 0.22, blueCol);
          cPolisDecal = pushPart(polisDecalMesh, cPolisDecal, cap.polisDecal, 0.918, 0.85, -0.16, 1.16, 0.40, 1, undefined, 0, Math.PI * 0.5);
          cPolisDecal = pushPart(polisDecalMesh, cPolisDecal, cap.polisDecal, -0.918, 0.85, -0.16, 1.16, 0.40, 1, undefined, 0, -Math.PI * 0.5);
          cPolisDecal = pushPart(polisDecalMesh, cPolisDecal, cap.polisDecal, 0, 1.125, 1.60, 0.96, 0.34, 1, undefined, -Math.PI * 0.5 + 0.12);
          cPolisDecal = pushPart(polisDecalMesh, cPolisDecal, cap.polisDecal, 0, 1.718, -0.82, 0.98, 0.36, 1, undefined, -Math.PI * 0.5);
          cPolisDecal = pushPart(polisDecalMesh, cPolisDecal, cap.polisDecal, 0, 0.95, -2.23, 0.92, 0.30, 1, undefined, 0, Math.PI);
          pushRearPlate(0.60, -2.275);
          if (emitHalos && haloMesh && activeSiren) {
            cHalo = pushPart(
              haloMesh,
              cHalo,
              cap.halo,
              sirenPhase ? 0.38 : -0.38,
              1.80,
              -0.06,
              0.92,
              0.54,
              1,
              sirenPhase ? HALO_SIREN_RED : HALO_SIREN_BLUE,
              0,
              Math.PI,
            );
          }
          pushHeadAndTailLights(0.84, 2.27, -2.27, 0.74, brake);
        }
      } else {
        // Underbone traffic bikes: Honda EX5 kapcai, TapauNow delivery, and polis_bike.
        const isDelivery = v.kind === 'delivery';
        const isPolis = v.kind === 'polis_bike';
        if (cBike < cap.bike) {
          bikeMesh.setMatrixAt(cBike, mCar);
          bikeMesh.setColorAt(cBike, cTmp);
          cBike++;
        }
        if (!glbLoaded.bike) {
          if (cWheel < cap.wheel) {
            vPartPos.set(0, 0.29, 0.62);
            vPartScale.set(0.11, 0.29, 0.29);
            ePart.set(spin, 0, 0);
            qPart.setFromEuler(ePart);
            mLocal.compose(vPartPos, qPart, vPartScale);
            mFinal.multiplyMatrices(mCar, mLocal);
            wheelMesh.setMatrixAt(cWheel++, mFinal);
          }
          if (cWheel < cap.wheel) {
            vPartPos.set(0, 0.29, -0.62);
            vPartScale.set(0.11, 0.29, 0.29);
            ePart.set(spin, 0, 0);
            qPart.setFromEuler(ePart);
            mLocal.compose(vPartPos, qPart, vPartScale);
            mFinal.multiplyMatrices(mCar, mLocal);
            wheelMesh.setMatrixAt(cWheel++, mFinal);
          }
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 0.94, 0.42, 0.66, 0.05, 0.05, DARK_TRIM);
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 0.72, -0.34, 0.24, 0.09, 0.56, DARK_TRIM);
        }
        // Connected seated rider silhouette + glossy full-face helmet + curved smoked visor.
        const shirtCol = isPolis
          ? POLIS_LIGHT_BLUE
          : isDelivery
            ? TAPAU_GREEN
            : cTmp.setHex(SHIRT_COLORS[v.id % SHIRT_COLORS.length]);
        const helmetCol = isPolis ? PEARL_WHITE : isDelivery ? TAPAU_GREEN : HELMET_DARK;
        cRider = pushPart(riderMesh, cRider, cap.rider, 0, 0.04, -0.02, 1.0, 1.0, 1.0, shirtCol);
        cRound = pushPart(roundTrimMesh, cRound, cap.roundTrim, 0, 1.46, -0.04, 0.27, 0.28, 0.31, helmetCol);
        cGlass = pushPart(glassMesh, cGlass, cap.glass, 0, 1.47, 0.055, 0.24, 0.085, 0.14, undefined, -0.1);

        if (isDelivery) {
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 1.05, -0.64, 0.48, 0.46, 0.48, TAPAU_GREEN);
          cTapauDecal = pushPart(tapauDecalMesh, cTapauDecal, cap.tapauDecal, 0, 1.06, -0.888, 0.46, 0.22, 1, undefined, 0, Math.PI);
          cTapauDecal = pushPart(tapauDecalMesh, cTapauDecal, cap.tapauDecal, 0.248, 1.06, -0.64, 0.44, 0.22, 1, undefined, 0, Math.PI * 0.5);
          cTapauDecal = pushPart(tapauDecalMesh, cTapauDecal, cap.tapauDecal, -0.248, 1.06, -0.64, 0.44, 0.22, 1, undefined, 0, -Math.PI * 0.5);
        } else if (isPolis) {
          pushSlopeGlass(0.40, 1.28, 0.56, 0.94, 0.38, 0.02, 0.03);
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0.27, 0.72, -0.58, 0.19, 0.29, 0.44, POLIS_BLUE);
          cTrim = pushPart(trimMesh, cTrim, cap.trim, -0.27, 0.72, -0.58, 0.19, 0.29, 0.44, POLIS_BLUE);
          cTrim = pushPart(trimMesh, cTrim, cap.trim, 0, 1.24, -0.78, 0.045, 0.76, 0.045, CHROME_COLOR);
          const activeSiren = v.siren !== false;
          cGlow = pushPart(glowMesh, cGlow, cap.glow, 0.09, 1.65, -0.78, 0.13, 0.11, 0.13, activeSiren && sirenPhase ? SIREN_RED_ON : SIREN_RED_OFF);
          cGlow = pushPart(glowMesh, cGlow, cap.glow, -0.09, 1.65, -0.78, 0.13, 0.11, 0.13, activeSiren && !sirenPhase ? SIREN_BLUE_ON : SIREN_BLUE_OFF);
          cPolisDecal = pushPart(polisDecalMesh, cPolisDecal, cap.polisDecal, 0.372, 0.72, -0.58, 0.40, 0.18, 1, undefined, 0, Math.PI * 0.5);
          cPolisDecal = pushPart(polisDecalMesh, cPolisDecal, cap.polisDecal, -0.372, 0.72, -0.58, 0.40, 0.18, 1, undefined, 0, -Math.PI * 0.5);
        }

        cGlow = pushPart(glowMesh, cGlow, cap.glow, 0, 0.94, 0.44, 0.17, 0.10, 0.06, HEADLIGHT_COLOR);
        cGlow = pushPart(glowMesh, cGlow, cap.glow, 0, 0.76, -0.84, 0.15, 0.08, 0.06, brake ? TAILLIGHT_BRAKE : TAILLIGHT_DIM);
        pushRearPlate(0.52, -0.88, 0.22, 0.08);
        if (emitHalos && haloMesh) {
          cHalo = pushPart(haloMesh, cHalo, cap.halo, 0, 0.94, 0.48, 0.44, 0.32, 1, HALO_HEADLIGHT);
          cHalo = pushPart(haloMesh, cHalo, cap.halo, 0, 0.76, -0.88, brake ? 0.56 : 0.38, brake ? 0.40 : 0.28, 1, HALO_TAIL, 0, Math.PI);
        }
      }
    }

    const counts: number[] = [
      cMyvi,
      cSaga,
      cVan,
      cBus,
      cMpv,
      cBike,
      cWheel,
      cGlass,
      cTrim,
      cRound,
      cRider,
      cGlow,
      cPolisDecal,
      cTapauDecal,
      cShadow,
    ];
    if (haloMesh) counts.push(cHalo);
    if (plateDecalMesh) counts.push(cPlate);
    for (let i = 0; i < allMeshes.length; i++) {
      const mesh = allMeshes[i];
      mesh.count = counts[i];
      mesh.visible = counts[i] > 0;
      if (counts[i] > 0) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  function dispose(): void {
    disposed = true;
    scene.remove(group);
    for (const mesh of allMeshes) mesh.dispose();
    for (const mat of glbMaterials) mat.dispose();
    myviGeo.dispose();
    sagaGeo.dispose();
    vanGeo.dispose();
    busGeo.dispose();
    mpvGeo.dispose();
    bikeGeo.dispose();
    wheelGeo.dispose();
    plateGeo.dispose();
    unitBox.dispose();
    roundGeo.dispose();
    riderGeo.dispose();
    decalPlane.dispose();
    shadowGeo.dispose();
    bodyMat.dispose();
    wheelMat.dispose();
    glassMat.dispose();
    trimMat.dispose();
    riderMat.dispose();
    glowMat.dispose();
    shadowMat.dispose();
    haloMat?.dispose();
    plateDecalMat?.dispose();
    polisDecalMat.dispose();
    tapauDecalMat.dispose();
    shadowTex?.dispose();
    haloTex?.dispose();
    plateTex?.dispose();
    polisTex?.dispose();
    tapauTex?.dispose();
  }

  return { group, sync, dispose };
}
