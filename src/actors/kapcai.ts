import * as THREE from 'three';
import { clamp } from '../core/shared.ts';
import type { KapcaiStyle, QualityConfig } from '../core/types.ts';
import {
  createVehiclePbrMaterial,
  loadVehicleAsset,
  type VehicleMaterialHandle,
} from './vehicle_models.ts';

export type { KapcaiStyle };

export interface KapcaiPose {
  steer: number;
  lean: number;
  wheelie: number;
  superman: number;
  wheelSpin: number;
  throttle: number;
  brake: number;
  indicator: -1 | 0 | 1;
  blink: boolean;
  head?: number;
  crashed?: number;
}

export interface KapcaiModel {
  group: THREE.Group;
  setStyle(style: KapcaiStyle): void;
  setPose(pose: KapcaiPose): void;
  updateParticles(
    dt: number,
    speed: number,
    throttle: number,
    exhaust: KapcaiStyle['exhaust'],
  ): void;
  dispose(): void;
}

const WHEEL_R = 0.285;
const REAR_Z = -0.64;
const FRONT_Z = 0.65;
const STEER_HEAD_Y = 0.88;
const STEER_HEAD_Z = 0.38;
const FORK_RAKE = Math.atan2(FRONT_Z - STEER_HEAD_Z, STEER_HEAD_Y - WHEEL_R);
const FORK_LEN = Math.hypot(FRONT_Z - STEER_HEAD_Z, STEER_HEAD_Y - WHEEL_R);
const GRIP_LOCAL_X = 0.31;
const GRIP_LOCAL_Y = 0.21;
const GRIP_LOCAL_Z = -0.05;
const FOOTPEG_X = 0.22;
const FOOTPEG_Y = 0.31;
const FOOTPEG_Z = -0.08;
const TORSO_REF_LEN = 0.47;
const PUFF_COUNT = 16;

// Merges static geometries sharing a material to minimize kapcai draw calls.
function mergeGeometriesSimple(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  const normalized: THREE.BufferGeometry[] = [];
  for (const raw of geos) {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv')) {
      const count = g.getAttribute('position').count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    totalVerts += g.getAttribute('position').count;
    normalized.push(g);
    raw.dispose();
  }

  const posArr = new Float32Array(totalVerts * 3);
  const normArr = new Float32Array(totalVerts * 3);
  const uvArr = new Float32Array(totalVerts * 2);

  let vOffset = 0;
  for (const g of normalized) {
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const u = g.getAttribute('uv');
    posArr.set(p.array as Float32Array, vOffset * 3);
    normArr.set(n.array as Float32Array, vOffset * 3);
    uvArr.set(u.array as Float32Array, vOffset * 2);
    vOffset += p.count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  return merged;
}

function placed(
  geo: THREE.BufferGeometry,
  x = 0,
  y = 0,
  z = 0,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.BufferGeometry {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ'));
  m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1));
  geo.applyMatrix4(m);
  return geo;
}

// Extrudes a 2D side silhouette (shape x = +z forward, shape y = +y up) symmetrically on x.
function extrudeSide(
  pts: Array<[number, number]>,
  width: number,
  bevel = 0.016,
  bevelSeg = 2,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    shape.lineTo(pts[i][0], pts[i][1]);
  }
  shape.closePath();

  const innerW = Math.max(0.008, width - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerW,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: bevelSeg,
    curveSegments: 6,
  });
  geo.translate(0, 0, -innerW * 0.5);
  // rotateY(-PI/2) maps shape +x to model +z (forward) and depth to model x (width).
  geo.rotateY(-Math.PI * 0.5);
  geo.computeVertexNormals();
  return geo;
}

// Builds a curved fairing panel from a THREE.Shape in side view (+x = forward +z, +y = up).
function extrudeSideShape(
  shape: THREE.Shape,
  width: number,
  bevel = 0.016,
  bevelSeg = 2,
): THREE.BufferGeometry {
  const innerW = Math.max(0.008, width - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerW,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: bevelSeg,
    curveSegments: 8,
  });
  geo.translate(0, 0, -innerW * 0.5);
  geo.rotateY(-Math.PI * 0.5);
  geo.computeVertexNormals();
  return geo;
}

// Builds a smooth lofted organic torso from pelvis (y = 0) to shoulders (y = TORSO_REF_LEN).
// UV u = 0.5 sits dead center on the rider's back (-z) so there is zero seam behind the camera.
function buildLoftedTorso(radialSeg = 20): THREE.BufferGeometry {
  // Rings: [y, rx (half width), rz (half depth), cz (forward lean offset)]
  const rings: Array<[number, number, number, number]> = [
    [0.0, 0.132, 0.095, -0.008],
    [0.055, 0.128, 0.094, -0.004],
    [0.14, 0.134, 0.098, 0.004],
    [0.24, 0.154, 0.108, 0.01],
    [0.34, 0.180, 0.116, 0.008],
    [0.425, 0.196, 0.112, -0.002],
    [0.472, 0.148, 0.090, -0.006],
    [0.49, 0.086, 0.078, -0.002],
  ];

  const pos: number[] = [];
  const uv: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r < rings.length; r++) {
    const [y, rx, rz, cz] = rings[r];
    const v = r / (rings.length - 1);
    for (let s = 0; s <= radialSeg; s++) {
      // u = 0 starts at front zipper (+z), u = 0.5 is dead center back (-z).
      const u = s / radialSeg;
      const theta = u * Math.PI * 2;
      const x = Math.sin(theta) * rx;
      // Subtle sculpted shoulder blade fullness on the upper back.
      const backBulge =
        Math.cos(theta) < -0.25 && y > 0.28 && y < 0.44
          ? 0.012 * Math.sin(Math.abs(Math.sin(theta)) * Math.PI)
          : 0;
      const z = cz + Math.cos(theta) * (rz + backBulge);
      pos.push(x, y, z);
      uv.push(u, v);
    }
  }

  const stride = radialSeg + 1;
  for (let r = 0; r < rings.length - 1; r++) {
    for (let s = 0; s < radialSeg; s++) {
      const a = r * stride + s;
      const b = a + 1;
      const c = (r + 1) * stride + s + 1;
      const d = (r + 1) * stride + s;
      // theta increases from +z toward +x, so outward CCW winding is (a, b, c), (a, c, d).
      indices.push(a, b, c, a, c, d);
    }
  }

  // Close bottom and top caps cleanly with outward normals.
  const botCenterIdx = pos.length / 3;
  pos.push(0, rings[0][0], rings[0][3]);
  uv.push(0.5, 0);
  for (let s = 0; s < radialSeg; s++) {
    indices.push(botCenterIdx, s + 1, s);
  }
  const topRingStart = (rings.length - 1) * stride;
  const topCenterIdx = pos.length / 3;
  const last = rings[rings.length - 1];
  pos.push(0, last[0], last[3]);
  uv.push(0.5, 1);
  for (let s = 0; s < radialSeg; s++) {
    indices.push(topCenterIdx, topRingStart + s, topRingStart + s + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Builds a contoured unit-height limb centered on y = 0 (-0.5 distal to +0.5 proximal) with rounded caps.
function buildTaperedLimbGeo(
  rTop: number,
  rMid: number,
  rBot: number,
  seg = 12,
): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, -0.535),
    new THREE.Vector2(rBot * 0.72, -0.50),
    new THREE.Vector2(rBot, -0.44),
    new THREE.Vector2(rBot * 1.04 + (rMid - rBot) * 0.25, -0.20),
    new THREE.Vector2(rMid, 0.06),
    new THREE.Vector2(rTop * 1.02, 0.34),
    new THREE.Vector2(rTop, 0.46),
    new THREE.Vector2(rTop * 0.74, 0.51),
    new THREE.Vector2(0.0, 0.545),
  ];
  const geo = new THREE.LatheGeometry(pts, seg);
  geo.computeVertexNormals();
  return geo;
}

// Builds a sculpted riding sneaker with rounded toe box and slight heel counter.
function buildSneakerGeo(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.082, -0.025);
  s.lineTo(0.118, -0.025);
  s.quadraticCurveTo(0.132, -0.015, 0.125, 0.012);
  s.quadraticCurveTo(0.082, 0.036, 0.024, 0.044);
  s.lineTo(-0.045, 0.056);
  s.quadraticCurveTo(-0.085, 0.052, -0.088, 0.018);
  s.closePath();
  return extrudeSideShape(s, 0.092, 0.012, 2);
}

// Builds a sculpted full-face motorcycle helmet shell facing +z.
function buildHelmetShellGeo(high: boolean): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.142, high ? 28 : 18, high ? 20 : 14);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Sleek oval racing shell elongated front-to-back and slightly narrower at temples.
    x *= 0.94;
    z *= 1.16;

    // Integrate aerodynamic forward chin guard seamlessly.
    if (z > 0.01 && y < 0.0) {
      const low = clamp(-y / 0.14, 0, 1);
      const fwd = clamp(z / 0.16, 0, 1);
      z += 0.042 * low * fwd;
      y -= 0.012 * low * fwd;
      x *= 1 - 0.12 * low * fwd;
    }

    // Taper lower rear nape slightly for realistic modern helmet silhouette.
    if (z < -0.03 && y < -0.02) {
      const back = clamp((-z - 0.03) / 0.13, 0, 1);
      const low = clamp((-y - 0.02) / 0.12, 0, 1);
      x *= 1 - 0.14 * back * low;
      z += 0.018 * back * low;
    }

    // Subtle upper rear aero tail ridge.
    if (z < -0.02 && y > 0.02) {
      const back = clamp((-z - 0.02) / 0.14, 0, 1);
      const top = clamp(y / 0.12, 0, 1);
      z -= 0.028 * back * Math.sin(top * Math.PI);
    }

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

// Builds a curved wrap-around smoked visor hugging the sculpted helmet front.
function buildHelmetVisorGeo(high: boolean): THREE.BufferGeometry {
  const seg = high ? 20 : 12;
  const geo = new THREE.CylinderGeometry(
    0.146,
    0.144,
    0.088,
    seg,
    2,
    true,
    -Math.PI * 0.4,
    Math.PI * 0.8,
  );
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    const y = pos.getY(i);
    let z = pos.getZ(i);
    const t = clamp(z / 0.146, 0, 1);
    x *= 0.945;
    // Match front shell bulge cleanly with a thin +6 mm offset.
    z *= 1.155 + 0.04 * t;
    pos.setXYZ(i, x, y + 0.008 - 0.014 * t, z + 0.01);
  }
  geo.computeVertexNormals();
  return geo;
}

// Creates a woven dark charcoal textile riding jacket texture with zero white cross on the back.
function makeJacketTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Base dark slate charcoal woven cordura fabric.
  ctx.fillStyle = '#20252e';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle vertical shading (slightly darker hem, soft top light lift on shoulders).
  const bodyGrad = ctx.createLinearGradient(0, 0, 0, 512);
  bodyGrad.addColorStop(0, '#2a303b');
  bodyGrad.addColorStop(0.22, '#222832');
  bodyGrad.addColorStop(0.82, '#1d222a');
  bodyGrad.addColorStop(1, '#14181e');
  ctx.fillStyle = bodyGrad;
  ctx.fillRect(0, 0, 512, 512);

  // Fine diagonal woven fabric grain.
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.024)';
  ctx.lineWidth = 1;
  for (let i = -512; i < 1024; i += 6) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 512, 512);
    ctx.stroke();
  }

  // Tailored darker matte side gussets (flanks at u ~ 0.25 and u ~ 0.75).
  ctx.fillStyle = '#171b22';
  ctx.fillRect(96, 130, 62, 340);
  ctx.fillRect(354, 130, 62, 340);

  // Canvas y = 0 is top (v = 1, collar); y = 512 is bottom (v = 0, waist hem).
  // Clean shoulder yoke seam arcing subtly across the upper back (u = 0.5 center).
  ctx.strokeStyle = '#12161c';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(156, 148);
  ctx.quadraticCurveTo(256, 168, 356, 148);
  ctx.stroke();

  // Subtle horizontal muted silver reflective piping across upper shoulder blades only (NO cross).
  ctx.fillStyle = '#8b97a8';
  ctx.fillRect(166, 142, 180, 6);
  ctx.fillStyle = 'rgba(220, 232, 248, 0.35)';
  ctx.fillRect(168, 143, 176, 2);

  // Subtle vertical tailored back seams flanking the spine panel (dark stitched tone).
  ctx.strokeStyle = '#12161d';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(212, 152);
  ctx.quadraticCurveTo(222, 310, 214, 466);
  ctx.moveTo(300, 152);
  ctx.quadraticCurveTo(290, 310, 298, 466);
  ctx.stroke();

  // Subtle dark lower lumbar padded contour.
  ctx.fillStyle = '#1a1f27';
  ctx.fillRect(216, 360, 80, 88);
  ctx.strokeStyle = '#2d3440';
  ctx.lineWidth = 2;
  ctx.strokeRect(216, 360, 80, 88);

  // Dark waist elastic hem band.
  ctx.fillStyle = '#13161c';
  ctx.fillRect(0, 468, 512, 44);

  // Dark front zipper seam along u = 0 / u = 1 edges.
  ctx.fillStyle = '#0f1217';
  ctx.fillRect(0, 0, 10, 512);
  ctx.fillRect(502, 0, 10, 512);
  ctx.fillStyle = '#525b68';
  ctx.fillRect(2, 30, 3, 440);
  ctx.fillRect(507, 30, 3, 440);

  // Small muted reflective tab near the lower hem edge on back right.
  ctx.fillStyle = '#6c7787';
  ctx.fillRect(284, 452, 20, 5);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Subtle dark indigo denim grain texture for realistic tapered riding jeans.
function makeDenimTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#243044';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
  ctx.lineWidth = 1;
  for (let i = -128; i < 256; i += 4) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 128, 128);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.14)';
  for (let y = 0; y < 128; y += 8) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(128, y);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 3);
  tex.needsUpdate = true;
  return tex;
}

// Subtle matte pebbled leather grain for the sculpted dual seat.
function makeLeatherTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#1c1e23';
  ctx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 4) {
    for (let x = 0; x < 128; x += 4) {
      const n = ((x * 73 + y * 151) % 17) / 17;
      ctx.fillStyle = n > 0.55 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.08)';
      ctx.fillRect(x, y, 2, 2);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 5);
  tex.needsUpdate = true;
  return tex;
}

function makePlateTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#0c0d10';
  ctx.fillRect(0, 0, 256, 96);
  ctx.strokeStyle = '#c8cdd4';
  ctx.lineWidth = 6;
  ctx.strokeRect(4, 4, 248, 88);

  ctx.fillStyle = '#f5f7fa';
  ctx.font = 'bold 52px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('WKL 1337', 128, 50);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeLiveryTexture(
  sticker: KapcaiStyle['sticker'],
  paintHex: number,
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const base = `#${paintHex.toString(16).padStart(6, '0')}`;
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 256, 128);

  if (sticker === 'stripe') {
    ctx.fillStyle = '#f5f7fa';
    ctx.beginPath();
    ctx.moveTo(0, 88);
    ctx.lineTo(256, 26);
    ctx.lineTo(256, 48);
    ctx.lineTo(0, 110);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#e5a900';
    ctx.beginPath();
    ctx.moveTo(0, 110);
    ctx.lineTo(256, 48);
    ctx.lineTo(256, 58);
    ctx.lineTo(0, 120);
    ctx.closePath();
    ctx.fill();
  } else if (sticker === 'racing') {
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.moveTo(0, 96);
    ctx.lineTo(256, 14);
    ctx.lineTo(256, 60);
    ctx.lineTo(0, 128);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#18c2b0';
    ctx.beginPath();
    ctx.moveTo(0, 84);
    ctx.lineTo(256, 6);
    ctx.lineTo(256, 20);
    ctx.lineTo(0, 98);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold italic 34px system-ui, sans-serif';
    ctx.fillText('150R', 112, 58);
    ctx.font = 'bold italic 16px system-ui, sans-serif';
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText('KL SPEC', 118, 82);
  } else if (sticker === 'flame') {
    const grad = ctx.createLinearGradient(0, 0, 256, 0);
    grad.addColorStop(0, '#dc3518');
    grad.addColorStop(0.55, '#eb8614');
    grad.addColorStop(1, '#f2d05c');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, 128);
    ctx.lineTo(0, 42);
    ctx.quadraticCurveTo(60, 22, 92, 62);
    ctx.quadraticCurveTo(132, 16, 168, 52);
    ctx.quadraticCurveTo(208, 12, 248, 34);
    ctx.quadraticCurveTo(192, 62, 174, 86);
    ctx.quadraticCurveTo(118, 72, 98, 108);
    ctx.lineTo(0, 128);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Soft radial dark ground contact shadow texture grounding the bike on asphalt.
function makeContactShadowTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 31);
  grad.addColorStop(0.0, 'rgba(4, 6, 10, 0.88)');
  grad.addColorStop(0.45, 'rgba(4, 6, 10, 0.58)');
  grad.addColorStop(0.78, 'rgba(4, 6, 10, 0.18)');
  grad.addColorStop(1.0, 'rgba(4, 6, 10, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

// Builds a smooth helical coil spring geometry along local Y.
function buildCoilSpringGeo(radius: number, len: number, turns: number, wireR: number, seg: number): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  const steps = Math.max(20, turns * 10);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const ang = t * turns * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(ang) * radius, (t - 0.5) * len, Math.sin(ang) * radius));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  return new THREE.TubeGeometry(curve, seg, wireR, 6, false);
}

// Reusable scratch vectors so setPose() allocates zero objects per frame.
const _vDir = new THREE.Vector3();
const _vPerp = new THREE.Vector3();
const _vMid = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _quat = new THREE.Quaternion();

// Solves 2-bone analytical IK in chassis space so hands/feet never detach.
function solveTwoBoneIK(
  root: THREE.Vector3,
  target: THREE.Vector3,
  l1: number,
  l2: number,
  bendHint: THREE.Vector3,
  outJoint: THREE.Vector3,
): void {
  _vDir.subVectors(target, root);
  const maxReach = Math.max(0.02, l1 + l2 - 0.008);
  const minReach = Math.max(0.02, Math.abs(l1 - l2) + 0.008);
  const rawDist = _vDir.length();
  const d = clamp(rawDist, minReach, maxReach);
  if (rawDist > 1e-5) {
    _vDir.multiplyScalar(1 / rawDist);
  } else {
    _vDir.set(0, -1, 0);
  }

  const cosA = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  const along = cosA * l1;
  const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));

  const dot = bendHint.dot(_vDir);
  _vPerp.copy(bendHint).addScaledVector(_vDir, -dot);
  if (_vPerp.lengthSq() < 1e-6) {
    _vPerp.set(0, 1, 0).addScaledVector(_vDir, -_vDir.y);
  }
  _vPerp.normalize();

  outJoint
    .copy(root)
    .addScaledVector(_vDir, along)
    .addScaledVector(_vPerp, h);
}

// Places and stretches a unit-Y limb instance cleanly from proximal a (+0.5) to distal b (-0.5).
const _limbDummy = new THREE.Object3D();
function placeLimbInst(
  inst: THREE.InstancedMesh,
  idx: number,
  a: THREE.Vector3,
  b: THREE.Vector3,
): void {
  _vMid.addVectors(a, b).multiplyScalar(0.5);
  _vDir.subVectors(a, b);
  const len = Math.max(0.01, _vDir.length());
  _vDir.multiplyScalar(1 / len);
  _quat.setFromUnitVectors(_up, _vDir);
  _limbDummy.position.copy(_vMid);
  _limbDummy.quaternion.copy(_quat);
  _limbDummy.scale.set(1, len, 1);
  _limbDummy.updateMatrix();
  inst.setMatrixAt(idx, _limbDummy.matrix);
}

function buildWheelMesh(
  isRear: boolean,
  tireMat: THREE.Material,
  rimMat: THREE.Material,
  steelMat: THREE.Material,
  segRadial: number,
  tubeSeg: number,
  castDetail: boolean,
): THREE.Group {
  const wheel = new THREE.Group();
  // Rear tire widened ~12% for substantial chase-view presence.
  const tubeR = isRear ? 0.061 : 0.045;
  const ringR = WHEEL_R - tubeR;

  const tire = new THREE.Mesh(
    placed(new THREE.TorusGeometry(ringR, tubeR, tubeSeg, segRadial), 0, 0, 0, 0, Math.PI / 2, 0),
    tireMat,
  );
  tire.castShadow = true;
  tire.receiveShadow = true;
  wheel.add(tire);

  const rimParts: THREE.BufferGeometry[] = [];
  rimParts.push(
    placed(new THREE.TorusGeometry(ringR - 0.036, 0.018, 8, segRadial), 0, 0, 0, 0, Math.PI / 2, 0),
  );
  rimParts.push(
    placed(new THREE.CylinderGeometry(0.048, 0.048, isRear ? 0.129 : 0.098, 12), 0, 0, 0, 0, 0, Math.PI / 2),
  );
  // Iconic sculpted 5-spoke split Y15ZR alloy wheel design.
  for (let i = 0; i < 5; i++) {
    const baseAng = (i / 5) * Math.PI * 2;
    const midR = (ringR - 0.038) * 0.5;
    for (const sOff of [-0.08, 0.08]) {
      const ang = baseAng + sOff;
      rimParts.push(
        placed(
          new THREE.BoxGeometry(isRear ? 0.025 : 0.018, ringR - 0.046, 0.014),
          0,
          Math.cos(ang) * midR,
          Math.sin(ang) * midR,
          ang + sOff * 0.85,
          0,
          0,
        ),
      );
    }
  }
  const rim = new THREE.Mesh(mergeGeometriesSimple(rimParts), rimMat);
  rim.castShadow = castDetail;
  wheel.add(rim);

  // Floating-look brake disc rotor ring + rear sprocket.
  const steelParts: THREE.BufferGeometry[] = [];
  const discR = isRear ? 0.105 : 0.128;
  const discX = isRear ? -0.075 : -0.056;
  steelParts.push(
    placed(new THREE.TorusGeometry(discR - 0.018, 0.016, 6, 20), discX, 0, 0, 0, Math.PI / 2, 0),
  );
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    steelParts.push(
      placed(new THREE.BoxGeometry(0.008, discR * 0.72, 0.016), discX, Math.cos(a) * discR * 0.36, Math.sin(a) * discR * 0.36, a, 0, 0),
    );
  }
  if (isRear) {
    steelParts.push(
      placed(new THREE.CylinderGeometry(0.095, 0.095, 0.012, 16), 0.079, 0, 0, 0, 0, Math.PI / 2),
    );
  }
  wheel.add(new THREE.Mesh(mergeGeometriesSimple(steelParts), steelMat));
  return wheel;
}

interface PuffParticle {
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  active: boolean;
}

// Builds a sculpted Malaysian kapcai (Y15ZR / EX5 silhouette) with realistic articulated IK rider.
export function createKapcaiModel(quality: QualityConfig): KapcaiModel {
  const high = quality.tier === 'high';
  const castDetail = quality.tier !== 'low';
  const segRadial = high ? 28 : 16;
  const tubeSeg = high ? 12 : 8;
  const cylSeg = high ? 14 : 8;

  const group = new THREE.Group();
  group.name = 'kapcai-root';

  // Ground-contact lean pivot -> rear-axle wheelie pivot -> chassis space (y = 0 ground).
  const leanPivot = new THREE.Group();
  leanPivot.name = 'kapcai-lean';
  group.add(leanPivot);

  const wheeliePivot = new THREE.Group();
  wheeliePivot.name = 'kapcai-wheelie';
  wheeliePivot.position.set(0, WHEEL_R, REAR_Z);
  leanPivot.add(wheeliePivot);

  const chassis = new THREE.Group();
  chassis.name = 'kapcai-chassis';
  chassis.position.set(0, -WHEEL_R, -REAR_Z);
  wheeliePivot.add(chassis);

  // Glossy metallic automotive paint catching scene.environment sky and neon reflections.
  const paintMat = new THREE.MeshStandardMaterial({
    color: 0xd93829,
    metalness: 0.36,
    roughness: 0.18,
    envMapIntensity: 1.35,
  });
  const liveryMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    metalness: 0.28,
    roughness: 0.22,
    envMapIntensity: 1.25,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xf4c430,
    metalness: 0.78,
    roughness: 0.22,
    envMapIntensity: 1.25,
  });
  const darkPlasticMat = new THREE.MeshStandardMaterial({
    color: 0x1b1e24,
    metalness: 0.14,
    roughness: 0.68,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x15171b,
    metalness: 0.04,
    roughness: 0.88,
  });
  const leatherTex = makeLeatherTexture();
  const seatMat = new THREE.MeshStandardMaterial({
    color: leatherTex ? 0xffffff : 0x1c1d22,
    metalness: 0.04,
    roughness: 0.84,
  });
  if (leatherTex) seatMat.map = leatherTex;
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0xb2bac6,
    metalness: 0.84,
    roughness: 0.24,
    envMapIntensity: 1.25,
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xecf1f7,
    metalness: 0.94,
    roughness: 0.12,
    envMapIntensity: 1.4,
  });
  const carbonMat = new THREE.MeshStandardMaterial({
    color: 0x262932,
    metalness: 0.36,
    roughness: 0.42,
    envMapIntensity: 1.2,
  });
  const heatBlueMat = new THREE.MeshStandardMaterial({
    color: 0x4b74d8,
    metalness: 0.88,
    roughness: 0.2,
    envMapIntensity: 1.3,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xe6f2ff,
    emissiveIntensity: 2.2,
    roughness: 0.1,
  });
  const drlMat = new THREE.MeshStandardMaterial({
    color: 0xfff5db,
    emissive: 0xffe4b3,
    emissiveIntensity: 1.35,
    roughness: 0.14,
  });
  const brakeMat = new THREE.MeshStandardMaterial({
    color: 0x730c14,
    emissive: 0xff1e2d,
    emissiveIntensity: 0.82,
    roughness: 0.18,
  });
  const signalLMat = new THREE.MeshStandardMaterial({
    color: 0x5c3600,
    emissive: 0xffa600,
    emissiveIntensity: 0.0,
    roughness: 0.24,
  });
  const signalRMat = new THREE.MeshStandardMaterial({
    color: 0x5c3600,
    emissive: 0xffa600,
    emissiveIntensity: 0.0,
    roughness: 0.24,
  });
  const springMat = new THREE.MeshStandardMaterial({
    color: 0xc92a36,
    metalness: 0.56,
    roughness: 0.28,
  });
  const visorMat = new THREE.MeshStandardMaterial({
    color: 0x0b1220,
    metalness: 0.92,
    roughness: 0.06,
    envMapIntensity: 1.75,
    side: THREE.DoubleSide,
  });
  const jacketTex = makeJacketTexture();
  const jacketMat = new THREE.MeshStandardMaterial({
    color: jacketTex ? 0xffffff : 0x20252e,
    roughness: 0.8,
    metalness: 0.06,
  });
  if (jacketTex) jacketMat.map = jacketTex;
  const jacketSolidMat = new THREE.MeshStandardMaterial({
    color: 0x20252e,
    roughness: 0.8,
    metalness: 0.06,
  });
  const gloveMat = new THREE.MeshStandardMaterial({
    color: 0x16191f,
    roughness: 0.62,
    metalness: 0.12,
  });
  const denimTex = makeDenimTexture();
  const pantsMat = new THREE.MeshStandardMaterial({
    color: denimTex ? 0xffffff : 0x243044,
    roughness: 0.88,
    metalness: 0.02,
  });
  if (denimTex) pantsMat.map = denimTex;
  const kneePanelMat = new THREE.MeshStandardMaterial({
    color: 0x181f2b,
    roughness: 0.78,
    metalness: 0.06,
  });
  const shoeMat = new THREE.MeshStandardMaterial({
    color: 0x262b34,
    roughness: 0.72,
    metalness: 0.05,
  });
  const soleMat = new THREE.MeshStandardMaterial({
    color: 0xcfd4dc,
    roughness: 0.78,
    metalness: 0.02,
  });
  const helmetMat = new THREE.MeshStandardMaterial({
    color: 0xf4f6fa,
    metalness: 0.22,
    roughness: 0.12,
    envMapIntensity: 1.5,
  });
  const shadowTex = makeContactShadowTexture();
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x05070a,
    transparent: true,
    opacity: shadowTex ? 0.82 : 0.42,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  if (shadowTex) shadowMat.map = shadowTex;

  // Soft radial dark ground contact shadow quad resting flat on the road under the kapcai.
  const shadowGeo = new THREE.PlaneGeometry(0.96, 2.12);
  shadowGeo.rotateX(-Math.PI * 0.5);
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.name = 'kapcai-contact-shadow';
  contactShadow.position.set(0, 0.025, -0.02);
  contactShadow.renderOrder = 1;
  group.add(contactShadow);
  const plateTex = makePlateTexture();
  const plateMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.44,
  });
  if (plateTex) plateMat.map = plateTex;

  let activeLiveryTex: THREE.CanvasTexture | null = null;
  const currentStyle: KapcaiStyle = {
    paint: 0xd93829,
    rim: 0xf4c430,
    sticker: 'racing',
    exhaust: 'stock',
  };

  // Procedural fallback bike subgroup (automatically hidden once the 1:1 Yamaha Y15ZR GLB loads).
  const proceduralBike = new THREE.Group();
  proceduralBike.name = 'kapcai-procedural-bike';
  chassis.add(proceduralBike);

  // Rear wheel assembly.
  const rearWheel = buildWheelMesh(true, tireMat, rimMat, metalMat, segRadial, tubeSeg, castDetail);
  rearWheel.position.set(0, WHEEL_R, REAR_Z);
  proceduralBike.add(rearWheel);

  // Steering fork, front wheel, and cockpit assembly.
  const forkRake = new THREE.Group();
  forkRake.name = 'kapcai-fork-rake';
  forkRake.position.set(0, STEER_HEAD_Y, STEER_HEAD_Z);
  forkRake.rotation.x = -FORK_RAKE;
  proceduralBike.add(forkRake);

  const forkSteer = new THREE.Group();
  forkSteer.name = 'kapcai-fork-steer';
  forkRake.add(forkSteer);

  const frontWheel = buildWheelMesh(false, tireMat, rimMat, metalMat, segRadial, tubeSeg, castDetail);
  frontWheel.position.set(0, -FORK_LEN, 0);
  forkSteer.add(frontWheel);

  // Brushed chrome telescopic upper stanchions + sculpted lower fork sliders + triple clamps.
  const forkChromeParts: THREE.BufferGeometry[] = [];
  const forkDarkParts: THREE.BufferGeometry[] = [];
  for (const sx of [-0.088, 0.088]) {
    forkChromeParts.push(
      placed(new THREE.CylinderGeometry(0.017, 0.017, 0.39, cylSeg), sx, -0.17, 0),
    );
    forkDarkParts.push(
      placed(new THREE.CylinderGeometry(0.026, 0.022, 0.38, cylSeg), sx, -FORK_LEN + 0.16, 0),
    );
  }
  forkDarkParts.push(placed(extrudeSide([[-0.04, -0.018], [0.045, -0.018], [0.04, 0.022], [-0.04, 0.018]], 0.225, 0.008, 1), 0, 0.01, 0));
  forkDarkParts.push(placed(extrudeSide([[-0.04, -0.018], [0.04, -0.018], [0.036, 0.02], [-0.04, 0.018]], 0.225, 0.008, 1), 0, -0.18, 0));
  // Front brake caliper hugging the rotor cleanly.
  forkDarkParts.push(placed(new THREE.BoxGeometry(0.04, 0.088, 0.062), -0.062, -FORK_LEN + 0.09, -0.095));

  const forkChromeMesh = new THREE.Mesh(mergeGeometriesSimple(forkChromeParts), chromeMat);
  forkChromeMesh.castShadow = castDetail;
  forkSteer.add(forkChromeMesh);
  const forkDarkMesh = new THREE.Mesh(mergeGeometriesSimple(forkDarkParts), darkPlasticMat);
  forkDarkMesh.castShadow = castDetail;
  forkSteer.add(forkDarkMesh);

  // Sculpted curved front fender arching over the front wheel crest.
  const fenderGeo = new THREE.CylinderGeometry(
    WHEEL_R + 0.038,
    WHEEL_R + 0.036,
    0.126,
    high ? 18 : 12,
    1,
    true,
    Math.PI * 0.14,
    Math.PI * 0.72,
  );
  fenderGeo.rotateZ(Math.PI / 2);
  fenderGeo.rotateX(FORK_RAKE);
  fenderGeo.translate(0, -FORK_LEN, 0);
  const fenderMat = paintMat.clone();
  fenderMat.side = THREE.DoubleSide;
  const frontFender = new THREE.Mesh(fenderGeo, fenderMat);
  frontFender.castShadow = castDetail;
  forkSteer.add(frontFender);

  // Cockpit subgroup hidden cleanly in first-person mode so HandlebarRig never clips.
  const cockpitGroup = new THREE.Group();
  cockpitGroup.name = 'kapcai-cockpit';
  forkSteer.add(cockpitGroup);

  const barDarkParts: THREE.BufferGeometry[] = [];
  barDarkParts.push(placed(extrudeSide([[-0.075, -0.045], [0.065, -0.04], [0.045, 0.055], [-0.055, 0.045]], 0.36, 0.014, 1), 0, 0.18, -0.02, -0.22));
  barDarkParts.push(placed(new THREE.CylinderGeometry(0.014, 0.014, 0.68, cylSeg), 0, GRIP_LOCAL_Y, GRIP_LOCAL_Z, 0, 0, Math.PI / 2));
  barDarkParts.push(placed(new THREE.CylinderGeometry(0.022, 0.022, 0.13, cylSeg), GRIP_LOCAL_X, GRIP_LOCAL_Y, GRIP_LOCAL_Z, 0, 0, Math.PI / 2));
  barDarkParts.push(placed(new THREE.CylinderGeometry(0.022, 0.022, 0.13, cylSeg), -GRIP_LOCAL_X, GRIP_LOCAL_Y, GRIP_LOCAL_Z, 0, 0, Math.PI / 2));
  // Contoured rear-view mirror pods.
  barDarkParts.push(placed(extrudeSide([[-0.014, -0.028], [0.014, -0.028], [0.012, 0.032], [-0.014, 0.028]], 0.115, 0.008, 1), 0.34, 0.37, -0.04, 0, 0.25, -0.18));
  barDarkParts.push(placed(extrudeSide([[-0.014, -0.028], [0.014, -0.028], [0.012, 0.032], [-0.014, 0.028]], 0.115, 0.008, 1), -0.34, 0.37, -0.04, 0, -0.25, 0.18));
  barDarkParts.push(placed(new THREE.BoxGeometry(0.11, 0.012, 0.018), -0.25, 0.2, 0.01, 0, 0.15, 0));
  barDarkParts.push(placed(new THREE.BoxGeometry(0.055, 0.055, 0.055), 0.22, GRIP_LOCAL_Y, GRIP_LOCAL_Z));
  barDarkParts.push(placed(new THREE.BoxGeometry(0.055, 0.055, 0.055), -0.22, GRIP_LOCAL_Y, GRIP_LOCAL_Z));
  cockpitGroup.add(new THREE.Mesh(mergeGeometriesSimple(barDarkParts), darkPlasticMat));

  const barMetalParts: THREE.BufferGeometry[] = [
    placed(new THREE.CylinderGeometry(0.006, 0.006, 0.18, 8), 0.26, 0.29, -0.04, 0, 0, -0.42),
    placed(new THREE.CylinderGeometry(0.006, 0.006, 0.18, 8), -0.26, 0.29, -0.04, 0, 0, 0.42),
  ];
  cockpitGroup.add(new THREE.Mesh(mergeGeometriesSimple(barMetalParts), chromeMat));

  const visorCowl = new THREE.Mesh(
    placed(extrudeSide([[-0.015, -0.06], [0.015, -0.06], [0.01, 0.068], [-0.012, 0.06]], 0.24, 0.008, 1), 0, 0.24, 0.05, -0.52),
    visorMat,
  );
  cockpitGroup.add(visorCowl);

  const barPaintCover = new THREE.Mesh(
    placed(extrudeSide([[-0.06, -0.042], [0.065, -0.036], [0.048, 0.048], [-0.052, 0.045]], 0.29, 0.016, 2), 0, 0.175, 0.045, -0.22),
    paintMat,
  );
  cockpitGroup.add(barPaintCover);

  // Static chassis dark underbone, crankcase, swingarm, mudguard, and grab rail.
  const darkParts: THREE.BufferGeometry[] = [];
  darkParts.push(placed(extrudeSide([[-0.15, 0.26], [0.14, 0.25], [0.18, 0.42], [0.04, 0.48], [-0.14, 0.44]], 0.225, 0.018, 1), 0, 0, 0));
  darkParts.push(placed(new THREE.BoxGeometry(0.16, 0.14, 0.22), 0, 0.38, 0.22, 0.35));
  darkParts.push(placed(new THREE.CylinderGeometry(0.014, 0.014, FOOTPEG_X * 2 + 0.08, 8), 0, FOOTPEG_Y, FOOTPEG_Z, 0, 0, Math.PI / 2));
  for (const sx of [-0.098, 0.098]) {
    darkParts.push(placed(new THREE.BoxGeometry(0.032, 0.056, 0.56), sx, 0.315, -0.39, -0.11));
    darkParts.push(placed(new THREE.CylinderGeometry(0.012, 0.012, 0.24, 6), sx * 1.1, 0.72, -0.45));
  }
  // Chain guard on left (+x) side following swingarm slope to rear sprocket.
  darkParts.push(placed(new THREE.BoxGeometry(0.032, 0.072, 0.62), 0.094, 0.315, -0.36, -0.09));
  // Contoured inner step-through floor spine plastic (low underbone dip).
  darkParts.push(placed(extrudeSide([[-0.08, 0.48], [0.34, 0.42], [0.46, 0.78], [0.28, 0.88], [0.12, 0.62], [-0.1, 0.58]], 0.23, 0.018, 1), 0, 0, 0));
  // Under-seat storage frame tub (widened ~12% for rear presence).
  darkParts.push(placed(extrudeSide([[-0.74, 0.64], [-0.06, 0.56], [-0.02, 0.72], [-0.66, 0.78]], 0.252, 0.016, 1), 0, 0, 0));
  // Sculpted rear mudguard & plate holder flap sweeping neatly below tail light.
  const mudguardShape = new THREE.Shape();
  mudguardShape.moveTo(-0.62, 0.68);
  mudguardShape.lineTo(-0.90, 0.54);
  mudguardShape.lineTo(-0.97, 0.34);
  mudguardShape.lineTo(-0.935, 0.33);
  mudguardShape.lineTo(-0.865, 0.51);
  mudguardShape.lineTo(-0.58, 0.64);
  mudguardShape.closePath();
  darkParts.push(extrudeSideShape(mudguardShape, 0.185, 0.01, 1));
  // Front lower intake vent bezel & beak trim.
  darkParts.push(placed(extrudeSide([[0.50, 0.68], [0.71, 0.69], [0.68, 0.79], [0.51, 0.78]], 0.23, 0.01, 1), 0, 0, 0));
  // Smooth curved rear grab rail wrapping cleanly around widened pillion tail.
  const grabCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.128, 0.8, -0.66),
    new THREE.Vector3(-0.125, 0.86, -0.84),
    new THREE.Vector3(0, 0.875, -0.92),
    new THREE.Vector3(0.125, 0.86, -0.84),
    new THREE.Vector3(0.128, 0.8, -0.66),
  ]);
  darkParts.push(new THREE.TubeGeometry(grabCurve, high ? 20 : 12, 0.015, 8, false));

  // Rear tail light dark housing bezel merged into static dark chassis for fewer draw calls.
  darkParts.push(
    placed(
      extrudeSide([[-0.036, -0.032], [0.022, -0.034], [0.024, 0.032], [-0.024, 0.034]], 0.214, 0.008, 1),
      0,
      0.805,
      -0.872,
      0.22,
    ),
  );
  const chassisDarkMesh = new THREE.Mesh(mergeGeometriesSimple(darkParts), darkPlasticMat);
  chassisDarkMesh.castShadow = true;
  chassisDarkMesh.receiveShadow = true;
  proceduralBike.add(chassisDarkMesh);

  // Metal details: engine side covers, shock dampers, smooth curved exhaust header.
  const metalParts: THREE.BufferGeometry[] = [];
  metalParts.push(placed(new THREE.CylinderGeometry(0.088, 0.088, 0.034, cylSeg), -0.118, 0.34, -0.02, 0, 0, Math.PI / 2));
  metalParts.push(placed(new THREE.CylinderGeometry(0.072, 0.072, 0.034, cylSeg), 0.118, 0.34, -0.02, 0, 0, Math.PI / 2));
  for (const sx of [-0.125, 0.125]) {
    metalParts.push(placed(new THREE.CylinderGeometry(0.013, 0.013, 0.36, 8), sx, 0.5, -0.52, 0.36));
  }
  // Curved exhaust header running strictly from cylinder head into muffler inlet (-0.195, 0.292, -0.215).
  const headerCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.04, 0.32, 0.25),
    new THREE.Vector3(-0.1, 0.24, 0.12),
    new THREE.Vector3(-0.165, 0.245, -0.04),
    new THREE.Vector3(-0.195, 0.292, -0.215),
  ]);
  metalParts.push(new THREE.TubeGeometry(headerCurve, 16, 0.0185, 8, false));
  proceduralBike.add(new THREE.Mesh(mergeGeometriesSimple(metalParts), metalMat));

  // Real helical twin rear coilover shock springs.
  const springParts: THREE.BufferGeometry[] = [
    placed(buildCoilSpringGeo(0.028, 0.19, 6, 0.0075, high ? 32 : 20), -0.125, 0.54, -0.505, 0.36),
    placed(buildCoilSpringGeo(0.028, 0.19, 6, 0.0075, high ? 32 : 20), 0.125, 0.54, -0.505, 0.36),
  ];
  proceduralBike.add(new THREE.Mesh(mergeGeometriesSimple(springParts), springMat));

  // Sculpted stepped dual kapcai seat (widened ~12% with fuller pillion tail bolster).
  const seatShape = new THREE.Shape();
  seatShape.moveTo(-0.02, 0.72);
  seatShape.lineTo(-0.02, 0.785);
  seatShape.quadraticCurveTo(-0.22, 0.795, -0.37, 0.808);
  seatShape.quadraticCurveTo(-0.46, 0.852, -0.56, 0.866);
  seatShape.lineTo(-0.79, 0.876);
  seatShape.quadraticCurveTo(-0.85, 0.86, -0.85, 0.795);
  seatShape.lineTo(-0.62, 0.73);
  seatShape.closePath();
  const seatMesh = new THREE.Mesh(extrudeSideShape(seatShape, 0.275, 0.026, 2), seatMat);
  seatMesh.castShadow = true;
  seatMesh.receiveShadow = true;
  proceduralBike.add(seatMesh);

  // Glossy metallic sculpted kapcai fairings (bevelled ExtrudeGeometry panels).
  const paintParts: THREE.BufferGeometry[] = [];
  // Swept left/right front legshield wings.
  const legWingShape = new THREE.Shape();
  legWingShape.moveTo(0.24, 0.36);
  legWingShape.quadraticCurveTo(0.45, 0.34, 0.58, 0.56);
  legWingShape.lineTo(0.64, 0.82);
  legWingShape.quadraticCurveTo(0.52, 0.90, 0.36, 0.84);
  legWingShape.quadraticCurveTo(0.28, 0.62, 0.24, 0.36);
  for (const sx of [-1, 1]) {
    paintParts.push(placed(extrudeSideShape(legWingShape, 0.062, 0.014, 2), sx * 0.18, 0, 0, 0, sx * -0.14, 0));
  }

  // Swept side boomerang tail cowls widened ~12% for substantial chase-view rear profile.
  const tailCowlShape = new THREE.Shape();
  tailCowlShape.moveTo(-0.08, 0.58);
  tailCowlShape.quadraticCurveTo(-0.32, 0.63, -0.58, 0.72);
  tailCowlShape.lineTo(-0.87, 0.815);
  tailCowlShape.quadraticCurveTo(-0.91, 0.855, -0.84, 0.885);
  tailCowlShape.quadraticCurveTo(-0.62, 0.835, -0.34, 0.76);
  tailCowlShape.lineTo(-0.08, 0.67);
  tailCowlShape.closePath();
  for (const sx of [-1, 1]) {
    paintParts.push(placed(extrudeSideShape(tailCowlShape, 0.064, 0.015, 2), sx * 0.148, 0, 0, 0, sx * 0.05, 0));
  }

  // Contoured sharp Y15ZR front nose apron / beak fairing.
  const noseShape = new THREE.Shape();
  noseShape.moveTo(0.46, 0.72);
  noseShape.lineTo(0.76, 0.74);
  noseShape.quadraticCurveTo(0.80, 0.82, 0.68, 0.90);
  noseShape.lineTo(0.48, 0.94);
  noseShape.closePath();
  paintParts.push(extrudeSideShape(noseShape, 0.30, 0.022, 2));

  // Rear tail tip bridge fairing cap cleanly framing the widened LED tail light.
  paintParts.push(extrudeSide([[-0.89, 0.81], [-0.69, 0.79], [-0.69, 0.865], [-0.88, 0.87]], 0.236, 0.016, 2));

  // Sporty lower bellypan cowl hugging engine sump.
  const bellyShape = new THREE.Shape();
  bellyShape.moveTo(-0.05, 0.22);
  bellyShape.lineTo(0.28, 0.24);
  bellyShape.lineTo(0.32, 0.33);
  bellyShape.lineTo(0.02, 0.29);
  bellyShape.closePath();
  paintParts.push(extrudeSideShape(bellyShape, 0.235, 0.014, 2));

  const bodyPaintMesh = new THREE.Mesh(mergeGeometriesSimple(paintParts), paintMat);
  bodyPaintMesh.castShadow = true;
  bodyPaintMesh.receiveShadow = true;
  proceduralBike.add(bodyPaintMesh);

  // Side livery decal panels mapped with procedural sticker canvas texture.
  const decalParts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    decalParts.push(
      placed(
        new THREE.PlaneGeometry(0.30, 0.16),
        sx * 0.218,
        0.68,
        0.44,
        0,
        sx > 0 ? Math.PI / 2 - 0.14 : -Math.PI / 2 + 0.14,
        0,
      ),
    );
    decalParts.push(
      placed(
        new THREE.PlaneGeometry(0.42, 0.095),
        sx * 0.184,
        0.74,
        -0.46,
        0,
        sx > 0 ? Math.PI / 2 + 0.05 : -Math.PI / 2 - 0.05,
        sx > 0 ? -0.18 : 0.18,
      ),
    );
  }
  proceduralBike.add(new THREE.Mesh(mergeGeometriesSimple(decalParts), liveryMat));

  // Clean Malaysian license plates ("WKL 1337") merged into one draw call.
  const plateParts: THREE.BufferGeometry[] = [
    placed(new THREE.PlaneGeometry(0.23, 0.088), 0, 0.465, -0.95, 0.34, Math.PI, 0),
    placed(new THREE.PlaneGeometry(0.18, 0.065), 0, 0.72, 0.785, -0.18, 0, 0),
  ];
  proceduralBike.add(new THREE.Mesh(mergeGeometriesSimple(plateParts), plateMat));

  // Clear-lens twin headlight eyes + warm DRL accent brow + sleek wraparound LED tail light.
  const headParts: THREE.BufferGeometry[] = [
    placed(new THREE.BoxGeometry(0.095, 0.058, 0.04), 0.072, 0.835, 0.745, -0.18, -0.18),
    placed(new THREE.BoxGeometry(0.095, 0.058, 0.04), -0.072, 0.835, 0.745, -0.18, 0.18),
  ];
  proceduralBike.add(new THREE.Mesh(mergeGeometriesSimple(headParts), headlightMat));

  const drlParts: THREE.BufferGeometry[] = [
    placed(new THREE.BoxGeometry(0.105, 0.016, 0.032), 0.074, 0.876, 0.735, -0.22, -0.2),
    placed(new THREE.BoxGeometry(0.105, 0.016, 0.032), -0.074, 0.876, 0.735, -0.22, 0.2),
  ];
  proceduralBike.add(new THREE.Mesh(mergeGeometriesSimple(drlParts), drlMat));

  const brakeLight = new THREE.Mesh(
    extrudeSide([[-0.024, -0.022], [0.022, -0.024], [0.024, 0.021], [-0.018, 0.022]], 0.188, 0.006, 1),
    brakeMat,
  );
  brakeLight.position.set(0, 0.805, -0.888);
  brakeLight.rotation.x = 0.22;
  proceduralBike.add(brakeLight);

  const sigLParts: THREE.BufferGeometry[] = [
    placed(new THREE.BoxGeometry(0.046, 0.032, 0.042), 0.215, 0.785, 0.61, 0, -0.2),
    placed(new THREE.BoxGeometry(0.052, 0.03, 0.034), 0.125, 0.62, -0.89),
  ];
  const sigRParts: THREE.BufferGeometry[] = [
    placed(new THREE.BoxGeometry(0.046, 0.032, 0.042), -0.215, 0.785, 0.61, 0, 0.2),
    placed(new THREE.BoxGeometry(0.052, 0.03, 0.034), -0.125, 0.62, -0.89),
  ];
  proceduralBike.add(new THREE.Mesh(mergeGeometriesSimple(sigLParts), signalLMat));
  proceduralBike.add(new THREE.Mesh(mergeGeometriesSimple(sigRParts), signalRMat));

  // Three distinct exhaust variants aligned flush with header end (-0.195, 0.292, -0.215).
  const stockTilt = 0.18;
  const exhaustStock = new THREE.Group();
  exhaustStock.name = 'exhaust-stock';
  exhaustStock.add(
    new THREE.Mesh(
      placed(new THREE.CylinderGeometry(0.048, 0.044, 0.56, cylSeg), -0.19, 0.34, -0.49, -Math.PI / 2 + stockTilt),
      darkPlasticMat,
    ),
  );
  exhaustStock.add(
    new THREE.Mesh(
      placed(extrudeSide([[-0.18, -0.036], [0.16, -0.032], [0.18, 0.028], [-0.16, 0.036]], 0.018, 0.004, 1), -0.24, 0.34, -0.46, stockTilt),
      metalMat,
    ),
  );
  exhaustStock.add(
    new THREE.Mesh(
      placed(
        new THREE.CylinderGeometry(0.022, 0.024, 0.09, 10),
        -0.19,
        0.34 + 0.315 * Math.sin(stockTilt),
        -0.49 - 0.315 * Math.cos(stockTilt),
        -Math.PI / 2 + stockTilt,
      ),
      chromeMat,
    ),
  );
  proceduralBike.add(exhaustStock);

  const openTilt = 0.28;
  const exhaustOpen = new THREE.Group();
  exhaustOpen.name = 'exhaust-open';
  exhaustOpen.add(
    new THREE.Mesh(
      placed(new THREE.CylinderGeometry(0.068, 0.036, 0.58, cylSeg), -0.2, 0.37, -0.49, -Math.PI / 2 + openTilt),
      chromeMat,
    ),
  );
  exhaustOpen.add(
    new THREE.Mesh(
      placed(
        new THREE.CylinderGeometry(0.069, 0.066, 0.09, cylSeg),
        -0.2,
        0.37 + 0.325 * Math.sin(openTilt),
        -0.49 - 0.325 * Math.cos(openTilt),
        -Math.PI / 2 + openTilt,
      ),
      heatBlueMat,
    ),
  );
  exhaustOpen.add(
    new THREE.Mesh(
      placed(
        new THREE.CylinderGeometry(0.048, 0.048, 0.02, cylSeg),
        -0.2,
        0.37 + 0.365 * Math.sin(openTilt),
        -0.49 - 0.365 * Math.cos(openTilt),
        -Math.PI / 2 + openTilt,
      ),
      tireMat,
    ),
  );
  proceduralBike.add(exhaustOpen);

  const racingTilt = 0.42;
  const exhaustRacing = new THREE.Group();
  exhaustRacing.name = 'exhaust-racing';
  exhaustRacing.add(
    new THREE.Mesh(
      placed(new THREE.CylinderGeometry(0.056, 0.042, 0.42, 6), -0.2, 0.38, -0.4, -Math.PI / 2 + racingTilt),
      carbonMat,
    ),
  );
  exhaustRacing.add(
    new THREE.Mesh(
      placed(
        new THREE.CylinderGeometry(0.052, 0.057, 0.07, 6),
        -0.2,
        0.38 + 0.24 * Math.sin(racingTilt),
        -0.4 - 0.24 * Math.cos(racingTilt),
        -Math.PI / 2 + racingTilt,
      ),
      rimMat,
    ),
  );
  exhaustRacing.add(
    new THREE.Mesh(
      placed(
        new THREE.CylinderGeometry(0.034, 0.034, 0.02, 8),
        -0.2,
        0.38 + 0.27 * Math.sin(racingTilt),
        -0.4 - 0.27 * Math.cos(racingTilt),
        -Math.PI / 2 + racingTilt,
      ),
      tireMat,
    ),
  );
  proceduralBike.add(exhaustRacing);

  // Real 1:1 Yamaha Y15ZR ("Ysuku") GLB chassis subgroup with live Bengkel paint and rim tinting.
  const y15zrGroup = new THREE.Group();
  y15zrGroup.name = 'kapcai-y15zr-glb';
  y15zrGroup.visible = false;
  chassis.add(y15zrGroup);

  let y15zrHandle: VehicleMaterialHandle | null = null;
  let disposed = false;

  void loadVehicleAsset('y15zr', !high).then((asset) => {
    if (!asset || disposed) return;
    y15zrHandle = createVehiclePbrMaterial(asset.map, {
      mode: 'uniform',
      halfWidth: 0.42,
      wheelMaskMaxY: 0.56,
      roughness: 0.22,
      metalness: 0.36,
      rimTintEnabled: true,
    });
    y15zrHandle.paintUniform.value.setHex(currentStyle.paint);
    y15zrHandle.rimUniform.value.setHex(currentStyle.rim);

    const mesh = new THREE.Mesh(asset.geometry, y15zrHandle.material);
    mesh.name = 'y15zr-body-glb';
    mesh.userData.sharedAsset = true;
    mesh.castShadow = quality.shadows;
    mesh.receiveShadow = quality.shadows;
    y15zrGroup.add(mesh);

    // Crisp rear WKL 1337 plate (proud of rear mudguard) + reactive LED brake light & headlamp cowl lens.
    const glbPlate = new THREE.Mesh(
      placed(new THREE.PlaneGeometry(0.21, 0.078), 0, 0.445, -0.892, 0.34, Math.PI, 0),
      plateMat,
    );
    const glbTail = new THREE.Mesh(
      placed(new THREE.BoxGeometry(0.13, 0.04, 0.03), 0, 0.815, -0.79, 0.24, 0, 0),
      brakeMat,
    );
    const glbHead = new THREE.Mesh(
      placed(new THREE.BoxGeometry(0.125, 0.046, 0.032), 0, 0.985, 0.455, -0.14, 0, 0),
      headlightMat,
    );
    y15zrGroup.add(glbPlate, glbTail, glbHead);

    proceduralBike.visible = false;
    y15zrGroup.visible = true;
  });

  // Articulated sculpted Malaysian rider using two-bone IK limbs.
  const rider = new THREE.Group();
  rider.name = 'kapcai-rider';
  chassis.add(rider);

  const limbSeg = high ? 12 : 8;
  const thighGeo = buildTaperedLimbGeo(0.078, 0.07, 0.056, limbSeg);
  const shinGeo = buildTaperedLimbGeo(0.056, 0.058, 0.04, limbSeg);
  // Wide upperArm top (0.064) tucks cleanly inside the sculpted deltoid cap; foreArm top aligns seamlessly at elbow.
  const upperArmGeo = buildTaperedLimbGeo(0.064, 0.056, 0.048, limbSeg);
  const foreArmGeo = buildTaperedLimbGeo(0.048, 0.043, 0.033, limbSeg);
  const kneePadGeo = new THREE.SphereGeometry(0.052, 10, 8);
  kneePadGeo.scale(0.95, 1.12, 1.05);
  const handGeo = new THREE.SphereGeometry(0.04, 10, 8);

  const sneakerGeo = buildSneakerGeo();
  const soleGeo = placed(new THREE.BoxGeometry(0.094, 0.018, 0.205), 0, -0.022, 0.018);

  const makeRiderInst = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    count: number,
    castShadow: boolean,
  ): THREE.InstancedMesh => {
    const inst = new THREE.InstancedMesh(geo, mat, count);
    inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    inst.frustumCulled = false;
    inst.castShadow = castShadow;
    rider.add(inst);
    return inst;
  };

  // Batch symmetrical rider limbs, pads, gloves, and shoes into InstancedMeshes with zero exposed ball joints.
  const thighInst = makeRiderInst(thighGeo, pantsMat, 2, true);
  const shinInst = makeRiderInst(shinGeo, pantsMat, 2, true);
  const upperArmInst = makeRiderInst(upperArmGeo, jacketSolidMat, 2, true);
  const foreArmInst = makeRiderInst(foreArmGeo, jacketSolidMat, 2, true);
  const kneeInst = makeRiderInst(kneePadGeo, kneePanelMat, 2, castDetail);
  const handInst = makeRiderInst(handGeo, gloveMat, 2, castDetail);
  const shoeUpperInst = makeRiderInst(sneakerGeo, shoeMat, 2, castDetail);
  const soleInst = makeRiderInst(soleGeo, soleMat, 2, false);
  const riderInsts = [
    thighInst,
    shinInst,
    upperArmInst,
    foreArmInst,
    kneeInst,
    handInst,
    shoeUpperInst,
    soleInst,
  ];

  // Sculpted tapered textile riding jacket (clean back panel with subtle horizontal reflective piping, NO white cross).
  const torso = new THREE.Group();
  const chest = new THREE.Mesh(buildLoftedTorso(high ? 22 : 14), jacketMat);
  chest.castShadow = true;
  chest.receiveShadow = true;
  torso.add(chest);

  // Sleek tapered denim hip seat tucked cleanly under jacket hem.
  const pelvisGeo = new THREE.SphereGeometry(0.132, 14, 10);
  pelvisGeo.scale(0.98, 0.5, 0.78);
  const pelvisMesh = new THREE.Mesh(pelvisGeo, pantsMat);
  pelvisMesh.position.set(0, -0.01, -0.008);
  pelvisMesh.castShadow = true;
  torso.add(pelvisMesh);

  // Raised stand-up collar + compact dark cordura Malaysian commuter sling bag merged into 1 draw call.
  const slingShape = new THREE.Shape();
  slingShape.moveTo(-0.025, 0.13);
  slingShape.lineTo(-0.088, 0.16);
  slingShape.quadraticCurveTo(-0.104, 0.27, -0.086, 0.37);
  slingShape.quadraticCurveTo(-0.06, 0.405, -0.015, 0.39);
  slingShape.lineTo(0.0, 0.15);
  slingShape.closePath();
  const torsoCorduraParts: THREE.BufferGeometry[] = [
    placed(new THREE.CylinderGeometry(0.088, 0.106, 0.052, 16), 0, 0.486, -0.005),
    // Compact teardrop commuter sling pack sitting snugly on upper/mid back.
    placed(extrudeSideShape(slingShape, 0.21, 0.016, 2), -0.015, 0.01, -0.095, 0, 0, -0.22),
    // Subtle outer zippered organizer pocket on the sling bag.
    placed(new THREE.BoxGeometry(0.15, 0.12, 0.024), -0.02, 0.22, -0.188, 0.06, 0, -0.22),
    // Diagonal commuter sling shoulder strap hugging right shoulder to left waist.
    placed(new THREE.BoxGeometry(0.044, 0.34, 0.024), 0.035, 0.30, 0.108, -0.08, 0, 0.56),
    placed(new THREE.BoxGeometry(0.046, 0.07, 0.19), -0.115, 0.455, 0.0, 0.08, 0, -0.12),
  ];
  const collarAndPack = new THREE.Mesh(mergeGeometriesSimple(torsoCorduraParts), gloveMat);
  collarAndPack.castShadow = castDetail;
  torso.add(collarAndPack);
  rider.add(torso);

  // Sleek glossy full-face racing helmet catching scene.environment sky reflections.
  const headGroup = new THREE.Group();

  const helmetShell = new THREE.Mesh(buildHelmetShellGeo(high), helmetMat);
  helmetShell.castShadow = true;
  helmetShell.receiveShadow = true;
  headGroup.add(helmetShell);

  const visor = new THREE.Mesh(buildHelmetVisorGeo(high), visorMat);
  headGroup.add(visor);

  // Dark shell trim details + neck gaiter batched cleanly into one draw call.
  const helmetTrimParts: THREE.BufferGeometry[] = [
    placed(new THREE.CylinderGeometry(0.068, 0.078, 0.12, 12), 0, -0.125, -0.008),
    placed(extrudeSide([[-0.01, -0.01], [0.018, -0.01], [0.014, 0.014], [-0.01, 0.01]], 0.068, 0.004, 1), 0, -0.088, 0.188, 0.25),
    placed(extrudeSide([[-0.04, -0.008], [0.035, -0.01], [0.025, 0.012], [-0.04, 0.01]], 0.085, 0.004, 1), 0, 0.136, 0.02, -0.18),
    // Twin subtle rear exhaust vents visible directly in chase view.
    placed(new THREE.BoxGeometry(0.046, 0.014, 0.02), 0.042, -0.038, -0.155, 0.2, 0.25),
    placed(new THREE.BoxGeometry(0.046, 0.014, 0.02), -0.042, -0.038, -0.155, 0.2, -0.25),
    // Subtle dark neck-roll gasket rim tucked tightly under helmet base.
    placed(new THREE.TorusGeometry(0.106, 0.013, 8, 18), 0, -0.106, -0.006, Math.PI / 2, 0, 0),
  ];
  headGroup.add(new THREE.Mesh(mergeGeometriesSimple(helmetTrimParts), gloveMat));

  // Dual-tone dark graphite aerodynamic rear vent fin hugging the pearl-white helmet shell.
  const spoilerShape = new THREE.Shape();
  spoilerShape.moveTo(-0.178, 0.056);
  spoilerShape.lineTo(-0.068, 0.052);
  spoilerShape.lineTo(-0.084, 0.084);
  spoilerShape.quadraticCurveTo(-0.146, 0.098, -0.194, 0.082);
  spoilerShape.closePath();
  const finParts: THREE.BufferGeometry[] = [
    extrudeSideShape(spoilerShape, 0.168, 0.006, 1),
    placed(new THREE.BoxGeometry(0.016, 0.026, 0.088), 0.058, 0.082, -0.128, -0.14, 0.08, 0),
    placed(new THREE.BoxGeometry(0.016, 0.026, 0.088), -0.058, 0.082, -0.128, -0.14, -0.08, 0),
  ];
  const spoiler = new THREE.Mesh(mergeGeometriesSimple(finParts), carbonMat);
  spoiler.castShadow = castDetail;
  headGroup.add(spoiler);
  rider.add(headGroup);

  // Instanced exhaust smoke and backfire puff pool (1 draw call).
  const puffGeo = new THREE.SphereGeometry(0.075, 6, 5);
  const puffMat = new THREE.MeshBasicMaterial({
    color: 0xd8dde8,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
  });
  const puffMesh = new THREE.InstancedMesh(puffGeo, puffMat, PUFF_COUNT);
  puffMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  puffMesh.frustumCulled = false;
  chassis.add(puffMesh);

  const puffs: PuffParticle[] = Array.from({ length: PUFF_COUNT }, () => ({
    age: 0,
    life: 0.5,
    x: 0,
    y: -10,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    size: 0.01,
    active: false,
  }));
  let puffCursor = 0;
  let spawnAccum = 0;
  const _dummy = new THREE.Object3D();
  const _puffColor = new THREE.Color();

  for (let i = 0; i < PUFF_COUNT; i++) {
    _dummy.position.set(0, -10, 0);
    _dummy.scale.setScalar(0.001);
    _dummy.updateMatrix();
    puffMesh.setMatrixAt(i, _dummy.matrix);
    puffMesh.setColorAt(i, _puffColor.setHex(0xd8dde8));
  }
  puffMesh.instanceMatrix.needsUpdate = true;
  if (puffMesh.instanceColor) puffMesh.instanceColor.needsUpdate = true;

  const hipL = new THREE.Vector3();
  const hipR = new THREE.Vector3();
  const pelvis = new THREE.Vector3();
  const shoulderMid = new THREE.Vector3();
  const shoulderL = new THREE.Vector3();
  const shoulderR = new THREE.Vector3();
  const footL = new THREE.Vector3();
  const footR = new THREE.Vector3();
  const gripL = new THREE.Vector3();
  const gripR = new THREE.Vector3();
  const kneeJointL = new THREE.Vector3();
  const kneeJointR = new THREE.Vector3();
  const elbowJointL = new THREE.Vector3();
  const elbowJointR = new THREE.Vector3();
  const bendLegL = new THREE.Vector3();
  const bendLegR = new THREE.Vector3();
  const bendArmL = new THREE.Vector3();
  const bendArmR = new THREE.Vector3();
  const torsoRight = new THREE.Vector3();
  const torsoUp = new THREE.Vector3();
  const torsoFwd = new THREE.Vector3();
  const torsoMat = new THREE.Matrix4();

  function setExhaustVariant(variant: KapcaiStyle['exhaust']): void {
    exhaustStock.visible = variant === 'stock';
    exhaustOpen.visible = variant === 'open';
    exhaustRacing.visible = variant === 'racing';
  }

  function setStyle(style: KapcaiStyle): void {
    currentStyle.paint = style.paint;
    currentStyle.rim = style.rim;
    currentStyle.sticker = style.sticker;
    currentStyle.exhaust = style.exhaust;

    paintMat.color.setHex(style.paint);
    fenderMat.color.setHex(style.paint);
    rimMat.color.setHex(style.rim);
    if (y15zrHandle) {
      y15zrHandle.paintUniform.value.setHex(style.paint);
      y15zrHandle.rimUniform.value.setHex(style.rim);
    }
    setExhaustVariant(style.exhaust);

    if (activeLiveryTex) {
      activeLiveryTex.dispose();
      activeLiveryTex = null;
    }
    const nextTex = makeLiveryTexture(style.sticker, style.paint);
    if (nextTex) {
      activeLiveryTex = nextTex;
      liveryMat.map = nextTex;
      liveryMat.color.setHex(0xffffff);
      liveryMat.needsUpdate = true;
    } else {
      liveryMat.map = null;
      liveryMat.color.setHex(style.paint);
    }
  }

  // Transform a local point in forkSteer directly into chassis space (avoids matrixWorld delay).
  function forkPointToChassis(lx: number, ly: number, lz: number, steerAngle: number, out: THREE.Vector3): void {
    const sy = Math.sin(steerAngle);
    const cy = Math.cos(steerAngle);
    const rx = lx * cy + lz * sy;
    const rz = -lx * sy + lz * cy;

    const sx = Math.sin(-FORK_RAKE);
    const cx = Math.cos(-FORK_RAKE);
    out.set(
      rx,
      STEER_HEAD_Y + ly * cx - rz * sx,
      STEER_HEAD_Z + ly * sx + rz * cx,
    );
  }

  function setPose(pose: KapcaiPose): void {
    const steer = clamp(pose.steer, -1, 1);
    const lean = clamp(pose.lean, -1, 1);
    const wheelie = clamp(pose.wheelie, 0, 1);
    const superman = clamp(pose.superman, 0, 1);
    const crashed = clamp(pose.crashed ?? 0, 0, 1);

    leanPivot.rotation.z = lean * 0.56 + crashed * 1.15;
    wheeliePivot.rotation.x = -wheelie * 0.52;

    const steerAngle = -steer * 0.42;
    forkSteer.rotation.y = steerAngle;

    frontWheel.rotation.x = pose.wheelSpin;
    rearWheel.rotation.x = pose.wheelSpin;

    brakeMat.emissiveIntensity = pose.brake > 0.05 ? 1.85 + pose.brake * 1.25 : 0.82;
    headlightMat.emissiveIntensity = 2.2 + clamp(pose.throttle, 0, 1) * 0.4;
    signalLMat.emissiveIntensity = pose.indicator === -1 && pose.blink ? 3.2 : 0.0;
    signalRMat.emissiveIntensity = pose.indicator === 1 && pose.blink ? 3.2 : 0.0;

    // Blend rider posture across natural 0.28 rad (~16 deg) upright street lean, wheelie, and Superman tuck.
    const bodyShiftX = -lean * 0.11 * (1 - superman * 0.6);

    const upPelvisY = 0.855;
    const upPelvisZ = -0.235;
    const upShoulderY = 1.315;
    const upShoulderZ = -0.102;

    const whPelvisY = 0.845;
    const whPelvisZ = -0.32;
    const whShoulderY = 1.31;
    const whShoulderZ = -0.23;

    const smPelvisY = 0.945;
    const smPelvisZ = -0.52;
    const smShoulderY = 0.975;
    const smShoulderZ = -0.02;

    const pY = upPelvisY + (whPelvisY - upPelvisY) * wheelie;
    const pZ = upPelvisZ + (whPelvisZ - upPelvisZ) * wheelie;
    const sY = upShoulderY + (whShoulderY - upShoulderY) * wheelie;
    const sZ = upShoulderZ + (whShoulderZ - upShoulderZ) * wheelie;

    pelvis.set(
      bodyShiftX,
      pY + (smPelvisY - pY) * superman,
      pZ + (smPelvisZ - pZ) * superman,
    );
    shoulderMid.set(
      bodyShiftX * (1 - 0.35 * superman),
      sY + (smShoulderY - sY) * superman,
      sZ + (smShoulderZ - sZ) * superman,
    );

    const torsoLen = Math.max(0.32, shoulderMid.distanceTo(pelvis));
    torsoUp.subVectors(shoulderMid, pelvis).normalize();
    torsoRight.set(1, 0, 0);
    torsoFwd.crossVectors(torsoRight, torsoUp).normalize();
    torsoRight.crossVectors(torsoUp, torsoFwd).normalize();

    torso.position.copy(pelvis);
    torsoMat.makeBasis(torsoRight, torsoUp, torsoFwd);
    torso.quaternion.setFromRotationMatrix(torsoMat);
    torso.scale.set(1, torsoLen / TORSO_REF_LEN, 1);

    // Helmet tracks shoulder top and pitches up during Superman so visor faces the road ahead.
    const headBaseY = shoulderMid.y + (0.205 * (1 - superman) + 0.185 * superman);
    const headBaseZ = shoulderMid.z + (0.042 * (1 - superman) + 0.17 * superman);
    headGroup.position.set(shoulderMid.x, headBaseY, headBaseZ);
    headGroup.rotation.set(
      0.06 * (1 - superman) - 0.06 * wheelie - 0.24 * superman,
      pose.head ?? -steer * 0.22,
      -lean * 0.14,
    );

    // Exact shoulder sockets tucked cleanly inside the sculpted deltoid shoulder cap of the torso.
    shoulderL.copy(shoulderMid).addScaledVector(torsoRight, 0.148).addScaledVector(torsoUp, -0.025);
    shoulderR.copy(shoulderMid).addScaledVector(torsoRight, -0.148).addScaledVector(torsoUp, -0.025);
    hipL.copy(pelvis).addScaledVector(torsoRight, 0.102);
    hipR.copy(pelvis).addScaledVector(torsoRight, -0.102);

    const footUpY = FOOTPEG_Y + 0.04;
    const footUpZ = FOOTPEG_Z;
    const footSmY = 0.9;
    const footSmZ = -1.28;

    footL.set(
      FOOTPEG_X + (0.14 - FOOTPEG_X) * superman,
      footUpY + (footSmY - footUpY) * superman,
      footUpZ + (footSmZ - footUpZ) * superman,
    );
    footR.set(
      -FOOTPEG_X + (-0.14 + FOOTPEG_X) * superman,
      footUpY + (footSmY - footUpY) * superman,
      footUpZ + (footSmZ - footUpZ) * superman,
    );

    bendLegL.set(0.28 * (1 - superman) + 0.12 * superman, 0.22, 0.95 * (1 - superman));
    bendLegR.set(-0.28 * (1 - superman) - 0.12 * superman, 0.22, 0.95 * (1 - superman));

    solveTwoBoneIK(hipL, footL, 0.4, 0.39, bendLegL, kneeJointL);
    solveTwoBoneIK(hipR, footR, 0.4, 0.39, bendLegR, kneeJointR);

    placeLimbInst(thighInst, 0, hipL, kneeJointL);
    placeLimbInst(thighInst, 1, hipR, kneeJointR);
    placeLimbInst(shinInst, 0, kneeJointL, footL);
    placeLimbInst(shinInst, 1, kneeJointR, footR);

    _limbDummy.rotation.set(0, 0, 0);
    _limbDummy.scale.set(1, 1, 1);
    _limbDummy.position.copy(kneeJointL);
    _limbDummy.updateMatrix();
    kneeInst.setMatrixAt(0, _limbDummy.matrix);
    _limbDummy.position.copy(kneeJointR);
    _limbDummy.updateMatrix();
    kneeInst.setMatrixAt(1, _limbDummy.matrix);

    _limbDummy.rotation.set(-superman * 1.15, 0, 0);
    _limbDummy.scale.set(1, 1, 1);
    _limbDummy.position.set(footL.x, footL.y - 0.015 * (1 - superman), footL.z + 0.055 * (1 - superman));
    _limbDummy.updateMatrix();
    shoeUpperInst.setMatrixAt(0, _limbDummy.matrix);
    soleInst.setMatrixAt(0, _limbDummy.matrix);
    _limbDummy.position.set(footR.x, footR.y - 0.015 * (1 - superman), footR.z + 0.055 * (1 - superman));
    _limbDummy.updateMatrix();
    shoeUpperInst.setMatrixAt(1, _limbDummy.matrix);
    soleInst.setMatrixAt(1, _limbDummy.matrix);

    forkPointToChassis(GRIP_LOCAL_X, GRIP_LOCAL_Y, GRIP_LOCAL_Z, steerAngle, gripL);
    forkPointToChassis(-GRIP_LOCAL_X, GRIP_LOCAL_Y, GRIP_LOCAL_Z, steerAngle, gripR);

    if (crashed > 0.01) {
      gripL.x += crashed * 0.32;
      gripL.y += crashed * 0.35;
      gripL.z -= crashed * 0.12;
      gripR.x -= crashed * 0.28;
      gripR.y += crashed * 0.22;
      gripR.z -= crashed * 0.15;
    }

    bendArmL.set(0.68, -0.58, -0.22);
    bendArmR.set(-0.68, -0.58, -0.22);

    solveTwoBoneIK(shoulderL, gripL, 0.32, 0.31, bendArmL, elbowJointL);
    solveTwoBoneIK(shoulderR, gripR, 0.32, 0.31, bendArmR, elbowJointR);

    placeLimbInst(upperArmInst, 0, shoulderL, elbowJointL);
    placeLimbInst(upperArmInst, 1, shoulderR, elbowJointR);
    placeLimbInst(foreArmInst, 0, elbowJointL, gripL);
    placeLimbInst(foreArmInst, 1, elbowJointR, gripR);

    _limbDummy.rotation.set(0, 0, 0);
    _limbDummy.scale.set(1, 1, 1);
    _limbDummy.position.copy(gripL);
    _limbDummy.updateMatrix();
    handInst.setMatrixAt(0, _limbDummy.matrix);
    _limbDummy.position.copy(gripR);
    _limbDummy.updateMatrix();
    handInst.setMatrixAt(1, _limbDummy.matrix);

    for (const inst of riderInsts) {
      inst.instanceMatrix.needsUpdate = true;
    }
  }

  function updateParticles(
    dt: number,
    speed: number,
    throttle: number,
    exhaust: KapcaiStyle['exhaust'],
  ): void {
    const safeDt = clamp(dt, 0, 0.08);
    const rate = exhaust === 'open' ? 18 : exhaust === 'racing' ? 14 : 8;
    const spawnProb = rate * (0.25 + clamp(throttle, 0, 1) * 0.95);
    spawnAccum += spawnProb * safeDt;

    const tipX = exhaust === 'stock' ? -0.19 : -0.2;
    const tipY = exhaust === 'open' ? 0.47 : exhaust === 'racing' ? 0.49 : 0.4;
    const tipZ = exhaust === 'racing' ? -0.65 : exhaust === 'open' ? -0.84 : -0.82;

    while (spawnAccum >= 1) {
      spawnAccum -= 1;
      const p = puffs[puffCursor % PUFF_COUNT];
      puffCursor++;
      p.active = true;
      p.age = 0;
      p.life = exhaust === 'open' ? 0.46 : 0.36;
      p.x = tipX + (Math.random() - 0.5) * 0.03;
      p.y = tipY + (Math.random() - 0.5) * 0.03;
      p.z = tipZ;
      p.vx = (Math.random() - 0.5) * 0.25;
      p.vy = 0.38 + Math.random() * 0.28 + (exhaust === 'racing' ? 0.35 : 0);
      p.vz = -1.6 - Math.min(speed * 0.25, 6.5);
      p.size = exhaust === 'open' ? 0.95 : 0.65;
    }

    let dirty = false;
    for (let i = 0; i < PUFF_COUNT; i++) {
      const p = puffs[i];
      if (!p.active) continue;
      dirty = true;
      p.age += safeDt;
      if (p.age >= p.life) {
        p.active = false;
        _dummy.position.set(0, -10, 0);
        _dummy.scale.setScalar(0.001);
        _dummy.updateMatrix();
        puffMesh.setMatrixAt(i, _dummy.matrix);
        continue;
      }

      const t = p.age / p.life;
      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;
      p.z += p.vz * safeDt;

      const s = p.size * (0.45 + t * 1.45) * (1 - t * 0.45);
      _dummy.position.set(p.x, p.y, p.z);
      _dummy.scale.setScalar(Math.max(0.001, s));
      _dummy.updateMatrix();
      puffMesh.setMatrixAt(i, _dummy.matrix);

      const backfire = exhaust !== 'stock' && throttle > 0.78 && t < 0.22 && i % 5 === 0;
      if (backfire) {
        _puffColor.setHex(0xff922b);
      } else {
        const shade = exhaust === 'open' ? 0.58 + t * 0.22 : 0.76 + t * 0.16;
        _puffColor.setRGB(shade, shade, shade + 0.04);
      }
      puffMesh.setColorAt(i, _puffColor);
    }

    if (dirty) {
      puffMesh.instanceMatrix.needsUpdate = true;
      if (puffMesh.instanceColor) puffMesh.instanceColor.needsUpdate = true;
    }
  }

  function dispose(): void {
    disposed = true;
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
        if (obj.geometry && !obj.userData.sharedAsset) geos.add(obj.geometry);
        if (Array.isArray(obj.material)) {
          for (const m of obj.material) mats.add(m);
        } else if (obj.material) {
          mats.add(obj.material);
        }
      }
    });
    for (const g of geos) g.dispose();
    for (const m of mats) m.dispose();
    for (const inst of riderInsts) inst.dispose();
    puffMesh.dispose();
    activeLiveryTex?.dispose();
    plateTex?.dispose();
    jacketTex?.dispose();
    denimTex?.dispose();
    leatherTex?.dispose();
    shadowTex?.dispose();
  }

  setStyle(currentStyle);
  setPose({
    steer: 0,
    lean: 0,
    wheelie: 0,
    superman: 0,
    wheelSpin: 0,
    throttle: 0,
    brake: 0,
    indicator: 0,
    blink: false,
  });

  return { group, setStyle, setPose, updateParticles, dispose };
}
