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

// Grounded KL hair, cap, and hijab palette without bright toy saturation.
const HAIR_PALETTE = [0x1c1816, 0x2a201b, 0x16161a, 0x363b48, 0x8f4b5e, 0x2c6670, 0xd4cab8];
const SHOE_COLOR = new THREE.Color(0x282c34);

const HIP_X = 0.095;
const HIP_Y = 0.80;
const LEG_LEN = 0.74;
const SHOULDER_X = 0.21;
const SHOULDER_Y = 1.31;
const ARM_LEN = 0.56;

// Gently mutes overly vivid shirt colors into believable Malaysian streetwear shades.
function groundClothColor(hex: number, out: THREE.Color): THREE.Color {
  out.setHex(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  out.getHSL(hsl);
  if (hsl.s > 0.44) hsl.s = 0.36;
  hsl.l = Math.min(Math.max(hsl.l, 0.20), 0.74);
  out.setHSL(hsl.h, hsl.s, hsl.l);
  return out;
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

// Fuller hair/hijab crown draping smoothly over the skull.
function buildHairGeo(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.132, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62);
  geo.scale(0.99, 1.08, 1.05);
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

// Instanced KL pedestrians rendered in exactly 6 draw calls with hip-pivoted strides.
export function createPedRenderer(scene: THREE.Scene, quality: QualityConfig): PedRenderer {
  const maxPeds = Math.max(24, quality.pedCap + 12);

  const group = new THREE.Group();
  group.name = 'kl_peds';
  scene.add(group);

  const torsoGeo = buildTorsoGeo();
  const hipsGeo = buildHipsGeo();
  const headGeo = buildHeadGeo();
  const hairGeo = buildHairGeo();
  const limbGeo = buildPivotedLimbGeo();
  const shoeGeo = buildShoeGeo();

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.78,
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

  // Exactly 6 draw calls for all pedestrians on screen.
  const torsoMesh = makeInst(torsoGeo, bodyMat, maxPeds);
  const hipsMesh = makeInst(hipsGeo, bodyMat, maxPeds);
  const headMesh = makeInst(headGeo, skinMat, maxPeds);
  const hairMesh = makeInst(hairGeo, hairMat, maxPeds);
  const limbMesh = makeInst(limbGeo, bodyMat, maxPeds * 4);
  const shoeMesh = makeInst(shoeGeo, bodyMat, maxPeds * 2);

  const allMeshes = [torsoMesh, hipsMesh, headMesh, hairMesh, limbMesh, shoeMesh];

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
    color: THREE.Color,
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
    mesh.setColorAt(idx, color);
    return idx + 1;
  }

  function sync(peds: PedActor[]): void {
    let cTorso = 0;
    let cHips = 0;
    let cHead = 0;
    let cHair = 0;
    let cLimb = 0;
    let cShoe = 0;

    for (let i = 0; i < peds.length && i < maxPeds; i++) {
      const p = peds[i];
      const swing = Math.sin(p.walkPhase);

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

      vPos.set(p.x, p.y + hopY, p.z);
      eBase.set(pitch, p.heading, roll);
      qBase.setFromEuler(eBase);
      mBase.compose(vPos, qBase, vScaleOne);

      // Tapered torso shirt anchored at waist y = 0.84.
      groundClothColor(p.shirtColor, cTmp);
      cTorso = pushPart(torsoMesh, cTorso, maxPeds, 0, 0.84, 0, 1, 1, 1, cTmp);

      // Pants pelvis/hips block bridging waist cleanly into leg hip sockets.
      groundClothColor(p.pantsColor, cTmp);
      cHips = pushPart(hipsMesh, cHips, maxPeds, 0, HIP_Y + 0.03, 0, 1, 1, 1, cTmp);

      // Head + integrated neck stub.
      cTmp.setHex(p.skinColor);
      cHead = pushPart(headMesh, cHead, maxPeds, 0, 1.41, 0, 1, 1, 1, cTmp);
      cTmp.setHex(HAIR_PALETTE[p.id % HAIR_PALETTE.length]);
      cHair = pushPart(hairMesh, cHair, maxPeds, 0, 1.505, -0.008, 1.04, 1.0, 1.04, cTmp, -0.1);

      // Legs pivoted directly at exact hip sockets (zero hip gap during wide strides or dodging).
      groundClothColor(p.pantsColor, cTmp);
      cLimb = pushPart(limbMesh, cLimb, maxPeds * 4, HIP_X, HIP_Y, 0, 1.12, LEG_LEN, 1.12, cTmp, legA);
      cLimb = pushPart(limbMesh, cLimb, maxPeds * 4, -HIP_X, HIP_Y, 0, 1.12, LEG_LEN, 1.12, cTmp, legB);

      // Arms pivoted directly at exact shoulder sockets.
      groundClothColor(p.shirtColor, cTmp);
      cLimb = pushPart(limbMesh, cLimb, maxPeds * 4, SHOULDER_X, SHOULDER_Y, 0, 0.78, ARM_LEN, 0.78, cTmp, armA, 0, armOut);
      cLimb = pushPart(limbMesh, cLimb, maxPeds * 4, -SHOULDER_X, SHOULDER_Y, 0, 0.78, ARM_LEN, 0.78, cTmp, armB, 0, -armOut);

      // Exact ankle positions matching rotateX(legAngle) applied to (0, -LEG_LEN, 0):
      // y' = -LEG_LEN * cos(legAngle), z' = -LEG_LEN * sin(legAngle).
      const ankleYA = HIP_Y - LEG_LEN * Math.cos(legA);
      const ankleZA = -LEG_LEN * Math.sin(legA);
      const ankleYB = HIP_Y - LEG_LEN * Math.cos(legB);
      const ankleZB = -LEG_LEN * Math.sin(legB);

      cShoe = pushPart(shoeMesh, cShoe, maxPeds * 2, HIP_X, ankleYA, ankleZA, 1, 1, 1, SHOE_COLOR, legA * 0.4);
      cShoe = pushPart(shoeMesh, cShoe, maxPeds * 2, -HIP_X, ankleYB, ankleZB, 1, 1, 1, SHOE_COLOR, legB * 0.4);
    }

    const counts = [cTorso, cHips, cHead, cHair, cLimb, cShoe];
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
    headGeo.dispose();
    hairGeo.dispose();
    limbGeo.dispose();
    shoeGeo.dispose();
    bodyMat.dispose();
    skinMat.dispose();
    hairMat.dispose();
  }

  return { group, sync, dispose };
}
