import * as THREE from 'three';
import { clamp } from '../core/shared.ts';
import type { BikeState, QualityConfig } from '../core/types.ts';

export interface HandlebarRig {
  group: THREE.Group;
  update(state: BikeState, heat?: number, speedLimit?: number): void;
  dispose(): void;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

// Draws crisp Y15ZR-inspired backlit LCD dash readout (speed, RPM bars, gear, signals, stunt, heat).
function renderDash(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  state: BikeState,
  heat: number,
  speedLimit: number,
  blinkOn: boolean,
): void {
  const speeding = state.kmh > speedLimit + 4;

  // Deep obsidian-navy LCD backdrop with subtle inner bezel gradient.
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#07101f');
  bg.addColorStop(1, '#0c1a30');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = speeding && blinkOn ? '#ff3b4a' : '#1e3a5f';
  ctx.lineWidth = 6;
  drawRoundedRect(ctx, 8, 8, w - 16, h - 16, 20);
  ctx.stroke();

  // Top bar: left/right turn indicator arrows, speed limit pill, police heat stars.
  const leftLit = state.indicator === -1 && blinkOn;
  ctx.fillStyle = leftLit ? '#ffaa00' : '#1c2b40';
  ctx.beginPath();
  ctx.moveTo(28, 42);
  ctx.lineTo(54, 26);
  ctx.lineTo(54, 58);
  ctx.closePath();
  ctx.fill();

  const rightLit = state.indicator === 1 && blinkOn;
  ctx.fillStyle = rightLit ? '#ffaa00' : '#1c2b40';
  ctx.beginPath();
  ctx.moveTo(w - 28, 42);
  ctx.lineTo(w - 54, 26);
  ctx.lineTo(w - 54, 58);
  ctx.closePath();
  ctx.fill();

  // Speed limit sign pill.
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.arc(98, 42, 20, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = speeding ? '#ef4444' : '#dc2626';
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 18px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(Math.round(speedLimit)), 98, 43);

  // Police heat stars (3 slots).
  ctx.font = 'bold 26px system-ui, sans-serif';
  ctx.textAlign = 'right';
  for (let i = 0; i < 3; i++) {
    const lit = i < heat;
    ctx.fillStyle = lit ? (blinkOn && heat >= 2 ? '#ff3b4a' : '#f59e0b') : '#1c2b40';
    ctx.fillText('★', w - 76 - (2 - i) * 30, 44);
  }

  // Segmented RPM bar graph across upper LCD band (0..12k).
  const segCount = 24;
  const barX = 32;
  const barY = 74;
  const barW = w - 64;
  const gap = 4;
  const segW = (barW - gap * (segCount - 1)) / segCount;
  const litSegs = Math.round(clamp(state.rpm, 0, 1) * segCount);

  for (let i = 0; i < segCount; i++) {
    const x = barX + i * (segW + gap);
    const segH = 16 + Math.min(i, 12) * 1.1;
    const y = barY + (30 - segH);
    const isLit = i < litSegs;
    if (!isLit) {
      ctx.fillStyle = '#152438';
    } else if (i >= 19) {
      ctx.fillStyle = state.rpm > 0.92 && blinkOn ? '#ff6b6b' : '#ff2e43';
    } else if (i >= 14) {
      ctx.fillStyle = '#ffb703';
    } else {
      ctx.fillStyle = '#22f2d2';
    }
    ctx.fillRect(x, y, segW, segH);
  }

  // Giant digital km/h readout.
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = speeding ? '#ff6b6b' : '#f1f8ff';
  ctx.font = 'bold 94px ui-monospace, SFMono-Regular, Menlo, monospace';
  const kmhStr = String(Math.round(clamp(state.kmh, 0, 199))).padStart(3, '0');
  ctx.fillText(kmhStr, 42, 196);

  ctx.fillStyle = '#7dd3fc';
  ctx.font = 'bold 24px system-ui, sans-serif';
  ctx.fillText('KM/H', 228, 192);

  // Gear indicator card on the right.
  ctx.fillStyle = '#0e2542';
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 3;
  drawRoundedRect(ctx, w - 122, 114, 86, 86, 14);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#7dd3fc';
  ctx.font = 'bold 14px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('GEAR', w - 79, 134);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 54px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(String(state.gear), w - 79, 184);

  // Bottom stunt status badges.
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const whOn = state.wheelie;
  ctx.fillStyle = whOn ? '#f59e0b' : '#132236';
  drawRoundedRect(ctx, 42, 212, 152, 28, 8);
  ctx.fill();
  ctx.fillStyle = whOn ? '#0b1020' : '#3a506b';
  ctx.font = 'bold 16px system-ui, sans-serif';
  ctx.fillText('WHEELIE', 118, 226);

  const smOn = state.superman;
  ctx.fillStyle = smOn ? '#22f2d2' : '#132236';
  drawRoundedRect(ctx, 206, 212, 166, 28, 8);
  ctx.fill();
  ctx.fillStyle = smOn ? '#08121f' : '#3a506b';
  ctx.fillText('SUPERMAN', 289, 226);

  const brkOn = state.brake > 0.05;
  ctx.fillStyle = brkOn ? '#ef4444' : '#132236';
  drawRoundedRect(ctx, 384, 212, 86, 28, 8);
  ctx.fill();
  ctx.fillStyle = brkOn ? '#ffffff' : '#3a506b';
  ctx.fillText('BRK', 427, 226);
}

// Merges static geometries sharing a material (and optional vertex colors) to minimize draw calls.
function mergeStatic(
  geos: THREE.BufferGeometry[],
  withColors = false,
): THREE.BufferGeometry {
  let totalVerts = 0;
  const parts: THREE.BufferGeometry[] = [];
  for (const raw of geos) {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv')) {
      g.setAttribute(
        'uv',
        new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2),
      );
    }
    totalVerts += g.getAttribute('position').count;
    parts.push(g);
    raw.dispose();
  }

  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const col = withColors ? new Float32Array(totalVerts * 3) : null;

  let offset = 0;
  for (const g of parts) {
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const u = g.getAttribute('uv');
    pos.set(p.array as Float32Array, offset * 3);
    norm.set(n.array as Float32Array, offset * 3);
    uv.set(u.array as Float32Array, offset * 2);
    if (col) {
      const c = g.getAttribute('color');
      col.set(c.array as Float32Array, offset * 3);
    }
    offset += p.count;
    g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

function transformed(
  geo: THREE.BufferGeometry,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
  colorHex?: number,
): THREE.BufferGeometry {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ')),
    new THREE.Vector3(1, 1, 1),
  );
  geo.applyMatrix4(m);
  if (colorHex !== undefined) {
    const c = new THREE.Color(colorHex);
    const count = geo.getAttribute('position').count;
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      arr[i * 3] = c.r;
      arr[i * 3 + 1] = c.g;
      arr[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  }
  return geo;
}

// First-person kapcai cockpit rig in camera-forward space (looking down -z).
// Static geometry is batched by material so the entire cockpit costs 6 draw calls.
export function createHandlebars(quality: QualityConfig): HandlebarRig {
  const high = quality.tier === 'high';
  const group = new THREE.Group();
  group.name = 'kapcai-fp-handlebars';

  const pivot = new THREE.Group();
  pivot.position.set(0, -0.28, -0.54);
  group.add(pivot);

  const plasticMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.62,
    metalness: 0.16,
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xe8edf5,
    metalness: 0.9,
    roughness: 0.16,
  });
  const mirrorGlassMat = new THREE.MeshStandardMaterial({
    color: 0x7ea6cf,
    emissive: 0x243b55,
    emissiveIntensity: 0.55,
    metalness: 0.85,
    roughness: 0.12,
  });
  const visorMat = new THREE.MeshStandardMaterial({
    color: 0x0b1220,
    transparent: true,
    opacity: 0.62,
    metalness: 0.5,
    roughness: 0.14,
  });

  // Backlit canvas LCD dash texture (safe null guard if running in Node).
  let dashCanvas: HTMLCanvasElement | null = null;
  let dashCtx: CanvasRenderingContext2D | null = null;
  let dashTex: THREE.CanvasTexture | null = null;
  if (typeof document !== 'undefined') {
    dashCanvas = document.createElement('canvas');
    dashCanvas.width = 512;
    dashCanvas.height = 256;
    dashCtx = dashCanvas.getContext('2d');
    dashTex = new THREE.CanvasTexture(dashCanvas);
    dashTex.colorSpace = THREE.SRGBColorSpace;
  }

  const dashMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
  });
  if (dashTex) dashMat.map = dashTex;

  const plasticParts: THREE.BufferGeometry[] = [];
  const chromeParts: THREE.BufferGeometry[] = [];
  const glassParts: THREE.BufferGeometry[] = [];
  const seg = high ? 14 : 9;

  // Central cowl housing, red accent lip, and backlit LCD screen strictly outside front face (+0.05).
  const cowlTilt = -0.28;
  const cowlY = 0.045;
  plasticParts.push(transformed(new THREE.BoxGeometry(0.42, 0.175, 0.10), 0, cowlY, 0, cowlTilt, 0, 0, 0x262d38));
  plasticParts.push(
    transformed(
      new THREE.BoxGeometry(0.38, 0.024, 0.095),
      0,
      cowlY + 0.098 * Math.cos(cowlTilt),
      0.098 * Math.sin(cowlTilt),
      cowlTilt,
      0,
      0,
      0xe63946,
    ),
  );

  const dashScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.155), dashMat);
  dashScreen.position.set(0, cowlY - 0.056 * Math.sin(cowlTilt), 0.056 * Math.cos(cowlTilt));
  dashScreen.rotation.x = cowlTilt;
  pivot.add(dashScreen);

  // Subtle smoked windshield edge rising above the dash.
  const flyscreen = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.085, 0.012), visorMat);
  flyscreen.position.set(0, 0.155, -0.055);
  flyscreen.rotation.x = -0.52;
  pivot.add(flyscreen);

  // Left and right handlebar wings, ribbed grips, bar-end weights, mirror stalks, and pods.
  for (const side of [-1, 1]) {
    plasticParts.push(
      transformed(
        new THREE.CylinderGeometry(0.016, 0.018, 0.24, seg),
        side * 0.24,
        0.01,
        0.03,
        0.1,
        side * -0.18,
        Math.PI / 2 - side * 0.12,
        0x262d38,
      ),
    );
    plasticParts.push(
      transformed(
        new THREE.CylinderGeometry(0.024, 0.024, 0.16, seg),
        side * 0.36,
        -0.005,
        0.06,
        0.12,
        side * -0.22,
        Math.PI / 2 - side * 0.08,
        0x161920,
      ),
    );
    chromeParts.push(
      transformed(
        new THREE.CylinderGeometry(0.025, 0.021, 0.028, seg),
        side * 0.445,
        -0.012,
        0.078,
        0.12,
        side * -0.22,
        Math.PI / 2 - side * 0.08,
      ),
    );
    chromeParts.push(
      transformed(
        new THREE.CylinderGeometry(0.007, 0.008, 0.22, 8),
        side * 0.27,
        0.145,
        -0.028,
        0,
        0,
        side * -0.45,
      ),
    );

    const podX = side * 0.37;
    const podY = 0.23;
    const podZ = -0.01;
    const podRx = -0.06;
    const podRy = side * -0.26;
    const podRz = side * -0.10;
    plasticParts.push(
      transformed(new THREE.BoxGeometry(0.145, 0.082, 0.024), podX, podY, podZ, podRx, podRy, podRz, 0x262d38),
    );
    // Offset glass 0.014 along mirrorPod's rotated +z normal so it sits cleanly ahead of the housing.
    const gm = new THREE.Matrix4().compose(
      new THREE.Vector3(podX, podY, podZ),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(podRx, podRy, podRz, 'XYZ')),
      new THREE.Vector3(1, 1, 1),
    );
    const glassGeo = new THREE.PlaneGeometry(0.126, 0.064);
    glassGeo.translate(0, 0, 0.014);
    glassGeo.applyMatrix4(gm);
    glassParts.push(glassGeo);
  }

  // Left switch pod, signal tab, horn button, right switch pod, reservoir, and lower aprons.
  plasticParts.push(transformed(new THREE.BoxGeometry(0.062, 0.062, 0.056), -0.26, 0.006, 0.045, 0, 0, 0, 0x262d38));
  plasticParts.push(transformed(new THREE.BoxGeometry(0.028, 0.016, 0.016), -0.26, 0.018, 0.078, 0, 0, 0, 0xf59e0b));
  plasticParts.push(transformed(new THREE.CylinderGeometry(0.01, 0.01, 0.016, 8), -0.255, -0.01, 0.077, Math.PI / 2, 0, 0, 0xef4444));
  plasticParts.push(transformed(new THREE.BoxGeometry(0.062, 0.062, 0.056), 0.26, 0.006, 0.045, 0, 0, 0, 0x262d38));
  plasticParts.push(transformed(new THREE.BoxGeometry(0.054, 0.044, 0.042), 0.235, 0.054, 0.032, 0, 0, 0, 0x262d38));
  plasticParts.push(transformed(new THREE.BoxGeometry(0.22, 0.14, 0.08), -0.24, -0.095, -0.06, 0, 0, 0.22, 0x262d38));
  plasticParts.push(transformed(new THREE.BoxGeometry(0.22, 0.14, 0.08), 0.24, -0.095, -0.06, 0, 0, -0.22, 0x262d38));

  pivot.add(new THREE.Mesh(mergeStatic(plasticParts, true), plasticMat));
  pivot.add(new THREE.Mesh(mergeStatic(chromeParts), chromeMat));
  pivot.add(new THREE.Mesh(mergeStatic(glassParts), mirrorGlassMat));

  // Separate dynamic chrome brake lever so it pulls smoothly during braking.
  const leverR = new THREE.Mesh(new THREE.BoxGeometry(0.135, 0.012, 0.018), chromeMat);
  leverR.position.set(0.325, -0.004, 0.012);
  leverR.rotation.y = 0.24;
  pivot.add(leverR);

  let lastDrawSig = '';

  function update(state: BikeState, heat = 0, speedLimit = 60): void {
    const tNow = typeof performance !== 'undefined' ? performance.now() * 0.001 : 0;
    const blinkOn = Math.floor(tNow * 2.5) % 2 === 0;

    // Subtle steering tilt, wheelie pull, and high-RPM idle buzz.
    const buzz = (0.0007 + clamp(state.rpm, 0, 1) * 0.0014) * Math.sin(tNow * 58);
    pivot.position.set(0, -0.28 + state.wheeliePitch * 0.05 + buzz, -0.54 - (state.superman ? 0.03 : 0));
    pivot.rotation.set(
      state.wheeliePitch * 0.12 - (state.superman ? 0.08 : 0),
      -state.steer * 0.11,
      -state.steer * 0.045,
    );

    // Pull brake lever subtly on right grip when braking.
    leverR.rotation.y = 0.24 + clamp(state.brake, 0, 1) * 0.22;

    if (!dashCtx || !dashTex || !dashCanvas) return;
    const sig = `${Math.round(state.kmh)}|${Math.round(state.rpm * 24)}|${state.gear}|${state.indicator}|${state.wheelie ? 1 : 0}|${state.superman ? 1 : 0}|${state.brake > 0.05 ? 1 : 0}|${heat}|${Math.round(speedLimit)}|${blinkOn ? 1 : 0}`;
    if (sig !== lastDrawSig) {
      lastDrawSig = sig;
      renderDash(dashCtx, dashCanvas.width, dashCanvas.height, state, heat, speedLimit, blinkOn);
      dashTex.needsUpdate = true;
    }
  }

  function dispose(): void {
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (obj.geometry) geos.add(obj.geometry);
        if (Array.isArray(obj.material)) {
          for (const m of obj.material) mats.add(m);
        } else if (obj.material) {
          mats.add(obj.material);
        }
      }
    });
    for (const g of geos) g.dispose();
    for (const m of mats) m.dispose();
    dashTex?.dispose();
  }

  return { group, update, dispose };
}
