import * as THREE from 'three';
import type { QualityConfig } from '../core/types.ts';

export interface PedActor {
  id: number;
  x: number;
  y: number;
  z: number;
  heading: number;
  walkPhase: number;
  state: 'walk' | 'cross' | 'dodge' | 'tumble';
  stateTimer: number;
  shirtColor: number;
  pantsColor: number;
  skinColor: number;
}

export interface PedRenderer {
  group: THREE.Group;
  sync(peds: PedActor[]): void;
  dispose(): void;
}

// Natural Malaysian hair, cap, and draping tudung/hijab palettes.
const HAIR_PALETTE = [0x1b1715, 0x29201b, 0x16161a, 0x333945, 0x42332a];
const TUDUNG_PALETTE = [0x7a3344, 0x23594a, 0x263c5c, 0xd8cfc0, 0x8f5d6b, 0x526a5c, 0x4a3d54];
const BATIK_SKIRT_PALETTE = [0x5c222e, 0x1d4f40, 0x1f304c, 0x6b4b38, 0x4b3352, 0x2b454c];
const PACK_PALETTE = [0x22262e, 0x3a4338, 0x273549, 0x4d3f33, 0x2e2a36];
const SHOE_COLOR = new THREE.Color(0x282c34);

const HIP_X = 0.095;
const HIP_Y = 0.80;
const LEG_LEN = 0.74;
const SHOULDER_X = 0.21;
const SHOULDER_Y = 1.31;
const ARM_LEN = 0.56;

// Gently mutes overly vivid shirt colors into believable Malaysian streetwear and batik shades.
function groundClothColor(hex: number, out: THREE.Color): THREE.Color {
  out.setHex(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  out.getHSL(hsl);
  if (hsl.s > 0.44) hsl.s = 0.36;
  hsl.l = Math.min(Math.max(hsl.l, 0.20), 0.76);
  out.setHSL(hsl.h, hsl.s, hsl.l);
  return out;
}

// Subtle woven collar and soft streetwear stripe texture for pedestrian shirts (0 extra draw calls).
function makeShirtFabricTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#f2f2f2';
  ctx.fillRect(0, 0, 128, 128);

  // Subtle horizontal polo/streetwear fabric weave bands.
  for (let y = 0; y < 128; y += 8) {
    ctx.fillStyle = y % 16 === 0 ? 'rgba(255, 255, 255, 0.14)' : 'rgba(0, 0, 0, 0.06)';
    ctx.fillRect(0, y, 128, 4);
  }
  // Soft darker collar neckline band along top edge and subtle hem shadow at bottom.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
  ctx.fillRect(0, 0, 128, 12);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.12)';
  ctx.fillRect(0, 118, 128, 10);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Soft radial dark oval contact shadow texture placed beneath every pedestrian's shoes.
function makePedShadowTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createRadialGradient(32, 32, 3, 32, 32, 30);
  grad.addColorStop(0.0, 'rgba(4, 6, 10, 0.80)');
  grad.addColorStop(0.50, 'rgba(4, 6, 10, 0.45)');
  grad.addColorStop(0.82, 'rgba(4, 6, 10, 0.12)');
  grad.addColorStop(1.0, 'rgba(4, 6, 10, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

// Tapered torso geometry spanning waist (y = 0) up to collar/shoulders (y = 0.50).
function buildTorsoGeo(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.145, 0.02),
    new THREE.Vector2(0.155, 0.16),
    new THREE.Vector2(0.18, 0.34),
    new THREE.Vector2(0.195, 0.44),
    new THREE.Vector2(0.14, 0.50),
    new THREE.Vector2(0.0, 0.51),
  ];
  const geo = new THREE.LatheGeometry(pts, 14);
  geo.scale(1.04, 1.0, 0.64);
  geo.computeVertexNormals();
  return geo;
}

// Flowing tapered baju kurung / kain sarung skirt spanning waist (y = 0.02) down to ankle (y = -0.68).
function buildSkirtGeo(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, -0.68),
    new THREE.Vector2(0.185, -0.66),
    new THREE.Vector2(0.175, -0.40),
    new THREE.Vector2(0.162, -0.14),
    new THREE.Vector2(0.152, 0.02),
    new THREE.Vector2(0.0, 0.04),
  ];
  const geo = new THREE.LatheGeometry(pts, 14);
  geo.scale(1.05, 1.0, 0.72);
  geo.computeVertexNormals();
  return geo;
}

// Smooth pelvis/hip bridge in pants color so shirt tucks naturally with zero gap.
function buildHipsGeo(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.155, 12, 8);
  geo.scale(1.05, 0.68, 0.68);
  geo.computeVertexNormals();
  return geo;
}

// Smooth slightly oval head with short integrated neck stub.
function buildHeadGeo(): THREE.BufferGeometry {
  const head = new THREE.SphereGeometry(0.125, 14, 10);
  head.scale(0.95, 1.08, 1.02);
  head.translate(0, 0.08, 0);
  const neck = new THREE.CylinderGeometry(0.056, 0.068, 0.12, 10);
  neck.translate(0, -0.02, 0);

  const g1 = head.index ? head.toNonIndexed() : head.clone();
  const g2 = neck.index ? neck.toNonIndexed() : neck.clone();
  head.dispose();
  neck.dispose();
  const p1 = g1.getAttribute('position');
  const p2 = g2.getAttribute('position');
  const n1 = g1.getAttribute('normal');
  const n2 = g2.getAttribute('normal');
  const pos = new Float32Array((p1.count + p2.count) * 3);
  const norm = new Float32Array((n1.count + n2.count) * 3);
  pos.set(p1.array as Float32Array, 0);
  pos.set(p2.array as Float32Array, p1.count * 3);
  norm.set(n1.array as Float32Array, 0);
  norm.set(n2.array as Float32Array, n1.count * 3);
  g1.dispose();
  g2.dispose();
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  return out;
}

// Natural cropped hair crown hugging the skull cleanly.
function buildHairGeo(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.132, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62);
  geo.scale(0.99, 1.08, 1.05);
  geo.computeVertexNormals();
  return geo;
}

// Sculpted Malaysian tudung / hijab covering the crown, framing the cheeks, and draping onto shoulders.
function buildTudungGeo(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, -0.22),
    new THREE.Vector2(0.205, -0.20),
    new THREE.Vector2(0.172, -0.10),
    new THREE.Vector2(0.136, -0.02),
    new THREE.Vector2(0.138, 0.06),
    new THREE.Vector2(0.125, 0.13),
    new THREE.Vector2(0.075, 0.175),
    new THREE.Vector2(0.0, 0.188),
  ];
  const geo = new THREE.LatheGeometry(pts, 14);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    const y = pos.getY(i);
    let z = pos.getZ(i);
    // Keep front face opening cleanly clear so the head's face remains visible.
    if (z > 0.04 && y > -0.05 && y < 0.10) {
      z *= 0.68;
    }
    // Slight oval depth matching torso shoulders on lower shawl drape.
    if (y < -0.04) {
      x *= 1.02;
      z *= 0.78;
    } else {
      z *= 1.04;
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

// Compact rounded commuter backpack sitting snugly on the pedestrian's back.
function buildBackpackGeo(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.11, -0.16);
  s.lineTo(0.11, -0.16);
  s.quadraticCurveTo(0.14, -0.15, 0.14, -0.11);
  s.lineTo(0.13, 0.12);
  s.quadraticCurveTo(0.11, 0.18, 0.0, 0.185);
  s.quadraticCurveTo(-0.11, 0.18, -0.13, 0.12);
  s.lineTo(-0.14, -0.11);
  s.quadraticCurveTo(-0.14, -0.15, -0.11, -0.16);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.095,
    bevelEnabled: true,
    bevelThickness: 0.022,
    bevelSize: 0.018,
    bevelSegments: 2,
    curveSegments: 5,
  });
  geo.translate(0, 0, -0.0475);
  geo.computeVertexNormals();
  return geo;
}

// Tapered unit-length limb pivoted EXACTLY at its top socket (y = 0 -> y = -1).
// Points ascend bottom-to-top so Three.js LatheGeometry keeps outward normals.
function buildPivotedLimbGeo(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, -1.0),
    new THREE.Vector2(0.04, -0.98),
    new THREE.Vector2(0.048, -0.82),
    new THREE.Vector2(0.056, -0.52),
    new THREE.Vector2(0.072, -0.22),
    new THREE.Vector2(0.068, 0.0),
    new THREE.Vector2(0.0, 0.04),
  ];
  const geo = new THREE.LatheGeometry(pts, 10);
  geo.computeVertexNormals();
  return geo;
}

// Contoured sneaker with origin at the ankle so sole rests cleanly at y = -0.06.
function buildShoeGeo(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.075, -0.06);
  s.lineTo(0.135, -0.06);
  s.quadraticCurveTo(0.148, -0.045, 0.138, -0.015);
  s.quadraticCurveTo(0.088, 0.012, 0.025, 0.018);
  s.lineTo(-0.045, 0.024);
  s.quadraticCurveTo(-0.082, 0.015, -0.08, -0.025);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.084,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.008,
    bevelSegments: 1,
    curveSegments: 4,
  });
  geo.translate(0, 0, -0.042);
  geo.rotateY(-Math.PI * 0.5);
  geo.computeVertexNormals();
  return geo;
}

// Instanced KL pedestrians with Malaysian streetwear, baju kurung/tudung silhouettes, backpacks, and contact shadows.
export function createPedRenderer(scene: THREE.Scene, quality: QualityConfig): PedRenderer {
  const maxPeds = Math.max(24, quality.pedCap + 12);

  const group = new THREE.Group();
  group.name = 'kl_peds';
  scene.add(group);

  const torsoGeo = buildTorsoGeo();
  const hipsGeo = buildHipsGeo();
  const skirtGeo = buildSkirtGeo();
  const headGeo = buildHeadGeo();
  const hairGeo = buildHairGeo();
  const tudungGeo = buildTudungGeo();
  const packGeo = buildBackpackGeo();
  const limbGeo = buildPivotedLimbGeo();
  const shoeGeo = buildShoeGeo();
  const shadowGeo = new THREE.PlaneGeometry(0.62, 0.50);
  shadowGeo.rotateX(-Math.PI * 0.5);

  const shirtTex = makeShirtFabricTexture();
  const shirtMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.80,
    metalness: 0.04,
  });
  if (shirtTex) shirtMat.map = shirtTex;

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.80,
    metalness: 0.04,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.68,
    metalness: 0.02,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.82,
    metalness: 0.04,
  });
  const shadowTex = makePedShadowTexture();
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x05070a,
    transparent: true,
    opacity: shadowTex ? 0.64 : 0.34,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  if (shadowTex) shadowMat.map = shadowTex;

  const makeInst = (geo: THREE.BufferGeometry, mat: THREE.Material, count: number) => {
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.visible = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    group.add(mesh);
    return mesh;
  };

  // Batched instanced meshes: core body (6) + baju kurung skirt (1) + tudung (1) + backpack (1) + contact shadow (1).
  const torsoMesh = makeInst(torsoGeo, shirtMat, maxPeds);
  const hipsMesh = makeInst(hipsGeo, bodyMat, maxPeds);
  const skirtMesh = makeInst(skirtGeo, bodyMat, maxPeds);
  const headMesh = makeInst(headGeo, skinMat, maxPeds);
  const hairMesh = makeInst(hairGeo, hairMat, maxPeds);
  const tudungMesh = makeInst(tudungGeo, hairMat, maxPeds);
  const packMesh = makeInst(packGeo, bodyMat, maxPeds);
  const limbMesh = makeInst(limbGeo, bodyMat, maxPeds * 4);
  const shoeMesh = makeInst(shoeGeo, bodyMat, maxPeds * 2);
  const shadowMesh = makeInst(shadowGeo, shadowMat, maxPeds);
  shadowMesh.name = 'kl_ped_shadows';

  const allMeshes = [
    torsoMesh,
    hipsMesh,
    skirtMesh,
    headMesh,
    hairMesh,
    tudungMesh,
    packMesh,
    limbMesh,
    shoeMesh,
    shadowMesh,
  ];

  const mBase = new THREE.Matrix4();
  const mLocal = new THREE.Matrix4();
  const mFinal = new THREE.Matrix4();
  const qBase = new THREE.Quaternion();
  const qLocal = new THREE.Quaternion();
  const eBase = new THREE.Euler();
  const eLocal = new THREE.Euler();
  const vPos = new THREE.Vector3();
  const vScaleOne = new THREE.Vector3(1, 1, 1);
  const vLPos = new THREE.Vector3();
  const vLScale = new THREE.Vector3();
  const cTmp = new THREE.Color();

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
    color: THREE.Color | null,
    rx = 0,
    ry = 0,
    rz = 0,
  ): number {
    if (idx >= maxCount) return idx;
    vLPos.set(lx, ly, lz);
    vLScale.set(sx, sy, sz);
    eLocal.set(rx, ry, rz);
    qLocal.setFromEuler(eLocal);
    mLocal.compose(vLPos, qLocal, vLScale);
    mFinal.multiplyMatrices(mBase, mLocal);
    mesh.setMatrixAt(idx, mFinal);
    if (color) mesh.setColorAt(idx, color);
    return idx + 1;
  }

  function sync(peds: PedActor[]): void {
    let cTorso = 0;
    let cHips = 0;
    let cSkirt = 0;
    let cHead = 0;
    let cHair = 0;
    let cTudung = 0;
    let cPack = 0;
    let cLimb = 0;
    let cShoe = 0;
    let cShadow = 0;

    for (let i = 0; i < peds.length && i < maxPeds; i++) {
      const p = peds[i];
      const swing = Math.sin(p.walkPhase);
      const isBajuKurung = p.id % 10 < 4;
      const hasBackpack = !isBajuKurung && (p.id * 7) % 10 < 6;

      let hopY = 0;
      let pitch = 0;
      let roll = 0;
      let legA = swing * 0.42;
      let legB = -swing * 0.42;
      let armA = -swing * 0.36;
      let armB = swing * 0.36;
      let armOut = 0.08;

      if (p.state === 'walk' || p.state === 'cross') {
        // Lower pelvis slightly at peak stride so the planted foot touches y = 0 cleanly.
        const maxSwing = Math.max(Math.abs(legA), Math.abs(legB));
        hopY = -(1 - Math.cos(maxSwing)) * LEG_LEN + Math.abs(swing) * 0.015;
      } else if (p.state === 'dodge') {
        const t = Math.min(1, Math.max(0, p.stateTimer / 0.85));
        hopY = Math.sin(t * Math.PI) * 0.42;
        roll = Math.sin(t * Math.PI) * 0.3;
        armA = -2.1;
        armB = -1.9;
        armOut = 0.48;
        legA = 0.48;
        legB = -0.32;
      } else if (p.state === 'tumble') {
        const t = Math.min(1, Math.max(0, p.stateTimer / 1.6));
        const downFactor = Math.sin(t * Math.PI);
        hopY = downFactor * 0.22 - downFactor * 0.12;
        pitch = -downFactor * 1.38;
        roll = Math.sin(t * Math.PI * 2) * 0.32;
        armA = -1.55 - downFactor * 0.45;
        armB = -1.15 + downFactor * 0.7;
        armOut = 0.52;
        legA = 0.75 * downFactor;
        legB = -0.45 * downFactor;
      }

      // Ground contact shadow oval flat at y = p.y + 0.015 m beneath the shoes.
      const shadowScale = Math.max(0.45, 1.0 - Math.max(0, hopY) * 1.1);
      vPos.set(p.x, p.y + 0.015, p.z);
      eBase.set(0, p.heading, 0);
      qBase.setFromEuler(eBase);
      vLScale.set(shadowScale, 1, shadowScale);
      mFinal.compose(vPos, qBase, vLScale);
      if (cShadow < maxPeds) {
        shadowMesh.setMatrixAt(cShadow++, mFinal);
      }

      vPos.set(p.x, p.y + hopY, p.z);
      eBase.set(pitch, p.heading, roll);
      qBase.setFromEuler(eBase);
      mBase.compose(vPos, qBase, vScaleOne);

      // Tapered torso shirt (slightly longer tunic drape for baju kurung wearers).
      groundClothColor(p.shirtColor, cTmp);
      if (isBajuKurung) {
        cTorso = pushPart(torsoMesh, cTorso, maxPeds, 0, 0.78, 0, 1.02, 1.12, 1.02, cTmp);
      } else {
        cTorso = pushPart(torsoMesh, cTorso, maxPeds, 0, 0.84, 0, 1, 1, 1, cTmp);
      }

      // Flowing batik/baju kurung skirt OR pants pelvis bridge.
      if (isBajuKurung) {
        cTmp.setHex(BATIK_SKIRT_PALETTE[p.id % BATIK_SKIRT_PALETTE.length]);
        cSkirt = pushPart(skirtMesh, cSkirt, maxPeds, 0, HIP_Y + 0.04, 0, 1, 1, 1, cTmp);
      } else {
        groundClothColor(p.pantsColor, cTmp);
        cHips = pushPart(hipsMesh, cHips, maxPeds, 0, HIP_Y + 0.03, 0, 1, 1, 1, cTmp);
      }

      // Compact commuter backpack on ~35% of pedestrians.
      if (hasBackpack) {
        cTmp.setHex(PACK_PALETTE[p.id % PACK_PALETTE.length]);
        cPack = pushPart(packMesh, cPack, maxPeds, 0, 1.12, -0.145, 1, 1, 1, cTmp);
      }

      // Head + integrated neck stub.
      cTmp.setHex(p.skinColor);
      cHead = pushPart(headMesh, cHead, maxPeds, 0, 1.41, 0, 1, 1, 1, cTmp);

      // Draping Malaysian tudung/hijab OR cropped natural hair/cap silhouette.
      if (isBajuKurung) {
        cTmp.setHex(TUDUNG_PALETTE[p.id % TUDUNG_PALETTE.length]);
        cTudung = pushPart(tudungMesh, cTudung, maxPeds, 0, 1.47, -0.01, 1.04, 1.02, 1.04, cTmp);
      } else {
        cTmp.setHex(HAIR_PALETTE[p.id % HAIR_PALETTE.length]);
        cHair = pushPart(hairMesh, cHair, maxPeds, 0, 1.505, -0.008, 1.04, 1.0, 1.04, cTmp, -0.1);
      }

      // Legs pivoted directly at exact hip sockets (shorter stride under baju kurung skirt).
      const effLegA = isBajuKurung ? legA * 0.65 : legA;
      const effLegB = isBajuKurung ? legB * 0.65 : legB;
      groundClothColor(p.pantsColor, cTmp);
      cLimb = pushPart(limbMesh, cLimb, maxPeds * 4, HIP_X, HIP_Y, 0, 1.08, LEG_LEN, 1.08, cTmp, effLegA);
      cLimb = pushPart(limbMesh, cLimb, maxPeds * 4, -HIP_X, HIP_Y, 0, 1.08, LEG_LEN, 1.08, cTmp, effLegB);

      // Arms pivoted directly at exact shoulder sockets.
      groundClothColor(p.shirtColor, cTmp);
      cLimb = pushPart(limbMesh, cLimb, maxPeds * 4, SHOULDER_X, SHOULDER_Y, 0, 0.78, ARM_LEN, 0.78, cTmp, armA, 0, armOut);
      cLimb = pushPart(limbMesh, cLimb, maxPeds * 4, -SHOULDER_X, SHOULDER_Y, 0, 0.78, ARM_LEN, 0.78, cTmp, armB, 0, -armOut);

      // Exact ankle positions matching rotateX(legAngle) applied to (0, -LEG_LEN, 0).
      const ankleYA = HIP_Y - LEG_LEN * Math.cos(effLegA);
      const ankleZA = -LEG_LEN * Math.sin(effLegA);
      const ankleYB = HIP_Y - LEG_LEN * Math.cos(effLegB);
      const ankleZB = -LEG_LEN * Math.sin(effLegB);

      cShoe = pushPart(shoeMesh, cShoe, maxPeds * 2, HIP_X, ankleYA, ankleZA, 1, 1, 1, SHOE_COLOR, effLegA * 0.4);
      cShoe = pushPart(shoeMesh, cShoe, maxPeds * 2, -HIP_X, ankleYB, ankleZB, 1, 1, 1, SHOE_COLOR, effLegB * 0.4);
    }

    const counts = [cTorso, cHips, cSkirt, cHead, cHair, cTudung, cPack, cLimb, cShoe, cShadow];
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
    scene.remove(group);
    for (const mesh of allMeshes) mesh.dispose();
    torsoGeo.dispose();
    hipsGeo.dispose();
    skirtGeo.dispose();
    headGeo.dispose();
    hairGeo.dispose();
    tudungGeo.dispose();
    packGeo.dispose();
    limbGeo.dispose();
    shoeGeo.dispose();
    shadowGeo.dispose();
    shirtMat.dispose();
    bodyMat.dispose();
    skinMat.dispose();
    hairMat.dispose();
    shadowMat.dispose();
    shirtTex?.dispose();
    shadowTex?.dispose();
  }

  return { group, sync, dispose };
}
