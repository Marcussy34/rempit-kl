import * as THREE from 'three';
import { G } from '../core/shared.ts';
import type { QualityConfig, Vec3 } from '../core/types.ts';
import type { ScanTextures } from './scans.ts';

export interface MonorailClearZone {
  x: number;
  z: number;
  r: number;
}

export interface MonorailSystem {
  group: THREE.Group;
  update(dt: number): void;
  dispose(): void;
}

interface TrainInstance {
  group: THREE.Group;
  s: number;
  dir: 1 | -1;
  speed: number;
  laneOffset: number;
}

function buildTrackBeamGeo(curve: THREE.CatmullRomCurve3, samples: number, laneSep: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  const pushBoxStrip = (offsetLat: number, yOff: number, halfW: number, h: number, topCol: number[], sideCol: number[]) => {
    const basePts: THREE.Vector3[] = [];
    const latVecs: THREE.Vector3[] = [];
    const distAcc: number[] = [0];
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      const p = curve.getPointAt(t);
      const tan = curve.getTangentAt(t);
      const lx = tan.z;
      const lz = -tan.x;
      const lLen = Math.hypot(lx, lz) || 1;
      const lat = new THREE.Vector3((lx / lLen) * offsetLat, 0, (lz / lLen) * offsetLat);
      const cur = p.clone().add(lat);
      if (i > 0) distAcc.push(distAcc[i - 1] + cur.distanceTo(basePts[i - 1]));
      basePts.push(cur);
      latVecs.push(new THREE.Vector3(lx / lLen, 0, lz / lLen));
    }

    const addQuad = (
      a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3,
      nx: number, ny: number, nz: number, rgb: number[],
      u0: number, u1: number, vSpan = 0.55,
    ) => {
      const base = pos.length / 3;
      pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
      for (let k = 0; k < 4; k++) {
        norm.push(nx, ny, nz);
        col.push(rgb[0], rgb[1], rgb[2]);
      }
      uv.push(u0, 0, u0, vSpan, u1, vSpan, u1, 0);
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    const yBot = yOff - h;
    const yTop = yOff;
    for (let i = 0; i < samples; i++) {
      const p0 = basePts[i];
      const p1 = basePts[i + 1];
      const l0 = latVecs[i];
      const l1 = latVecs[i + 1];
      // World-scale concrete tiling along guideway beams so brushed grain reads clearly up close.
      const u0 = distAcc[i] * 0.28;
      const u1 = distAcc[i + 1] * 0.28;

      const aLT = new THREE.Vector3(p0.x + l0.x * halfW, p0.y + yTop, p0.z + l0.z * halfW);
      const aRT = new THREE.Vector3(p0.x - l0.x * halfW, p0.y + yTop, p0.z - l0.z * halfW);
      const bLT = new THREE.Vector3(p1.x + l1.x * halfW, p1.y + yTop, p1.z + l1.z * halfW);
      const bRT = new THREE.Vector3(p1.x - l1.x * halfW, p1.y + yTop, p1.z - l1.z * halfW);

      const aLB = new THREE.Vector3(aLT.x, p0.y + yBot, aLT.z);
      const aRB = new THREE.Vector3(aRT.x, p0.y + yBot, aRT.z);
      const bLB = new THREE.Vector3(bLT.x, p1.y + yBot, bLT.z);
      const bRB = new THREE.Vector3(bRT.x, p1.y + yBot, bRT.z);

      addQuad(aLT, aRT, bRT, bLT, 0, 1, 0, topCol, u0, u1, 0.4);
      addQuad(aLB, bLB, bRB, aRB, 0, -1, 0, [0.22, 0.22, 0.24], u0, u1, 0.4);
      addQuad(aLB, aLT, bLT, bLB, l0.x, 0, l0.z, sideCol, u0, u1, 0.65);
      addQuad(bRB, bRT, aRT, aRB, -l0.x, 0, -l0.z, sideCol, u1, u0, 0.65);
    }
  };

  // Twin parallel concrete straddle guideway beams matching real KL Monorail.
  pushBoxStrip(laneSep, -0.1, 0.44, 1.35, [0.88, 0.86, 0.82], [0.68, 0.66, 0.63]);
  pushBoxStrip(-laneSep, -0.1, 0.44, 1.35, [0.88, 0.86, 0.82], [0.68, 0.66, 0.63]);
  // Dark metallic conductor rail trims flanking both guideway flanks for crisp silhouette detail.
  pushBoxStrip(laneSep + 0.47, -0.58, 0.04, 0.16, [0.24, 0.27, 0.30], [0.18, 0.20, 0.23]);
  pushBoxStrip(laneSep - 0.47, -0.58, 0.04, 0.16, [0.24, 0.27, 0.30], [0.18, 0.20, 0.23]);
  pushBoxStrip(-laneSep + 0.47, -0.58, 0.04, 0.16, [0.24, 0.27, 0.30], [0.18, 0.20, 0.23]);
  pushBoxStrip(-laneSep - 0.47, -0.58, 0.04, 0.16, [0.24, 0.27, 0.30], [0.18, 0.20, 0.23]);
  // Center slim maintenance walkway between the beams.
  pushBoxStrip(0, -1.05, 0.85, 0.28, [0.46, 0.48, 0.50], [0.34, 0.36, 0.38]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

// Single hammerhead concrete T-pier geometry instanced along the monorail corridor.
function buildPierGeo(height: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const shaft = new THREE.CylinderGeometry(0.68, 0.82, height - 0.9, 8);
  shaft.translate(0, (height - 0.9) * 0.5 - 0.15, 0);
  parts.push(shaft);

  const cap = new THREE.BoxGeometry(4.8, 0.95, 1.45);
  cap.translate(0, height - 0.72, 0);
  parts.push(cap);

  const foot = new THREE.BoxGeometry(2.1, 0.5, 2.1);
  foot.translate(0, 0.12, 0);
  parts.push(foot);

  let vCount = 0;
  let iCount = 0;
  for (const g of parts) {
    vCount += g.attributes.position.count;
    iCount += g.index ? g.index.count : g.attributes.position.count;
  }
  const pos = new Float32Array(vCount * 3);
  const norm = new Float32Array(vCount * 3);
  const uv = new Float32Array(vCount * 2);
  const idx = new Uint32Array(iCount);
  let vo = 0;
  let io = 0;
  for (const g of parts) {
    pos.set((g.attributes.position as THREE.BufferAttribute).array as Float32Array, vo * 3);
    norm.set((g.attributes.normal as THREE.BufferAttribute).array as Float32Array, vo * 3);
    const uAttr = g.attributes.uv as THREE.BufferAttribute | undefined;
    if (uAttr) uv.set(uAttr.array as Float32Array, vo * 2);
    if (g.index) {
      for (let k = 0; k < g.index.count; k++) idx[io + k] = g.index.array[k] + vo;
      io += g.index.count;
    }
    vo += g.attributes.position.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}

// Collapses static child meshes sharing the same material inside a train or station group.
function batchGroupByMaterial(root: THREE.Group): void {
  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map<THREE.Material, THREE.Mesh[]>();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || Array.isArray(obj.material)) return;
    let list = buckets.get(obj.material);
    if (!list) {
      list = [];
      buckets.set(obj.material, list);
    }
    list.push(obj);
  });

  const oldGeos = new Set<THREE.BufferGeometry>();
  const rel = new THREE.Matrix4();
  for (const [mat, meshes] of buckets) {
    if (meshes.length < 2) continue;
    let totalVerts = 0;
    const parts: THREE.BufferGeometry[] = [];
    for (const m of meshes) {
      oldGeos.add(m.geometry);
      const raw = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      rel.multiplyMatrices(invRoot, m.matrixWorld);
      raw.applyMatrix4(rel);
      if (!raw.getAttribute('normal')) raw.computeVertexNormals();
      if (!raw.getAttribute('uv')) {
        const c = raw.getAttribute('position').count;
        raw.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(c * 2), 2));
      }
      totalVerts += raw.getAttribute('position').count;
      parts.push(raw);
      m.parent?.remove(m);
    }
    const pos = new Float32Array(totalVerts * 3);
    const norm = new Float32Array(totalVerts * 3);
    const uv = new Float32Array(totalVerts * 2);
    let vo = 0;
    for (const g of parts) {
      const p = g.getAttribute('position');
      pos.set(p.array as Float32Array, vo * 3);
      norm.set(g.getAttribute('normal').array as Float32Array, vo * 3);
      uv.set(g.getAttribute('uv').array as Float32Array, vo * 2);
      vo += p.count;
      g.dispose();
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
    merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    merged.computeBoundingSphere();
    root.add(new THREE.Mesh(merged, mat));
  }
  for (const g of oldGeos) g.dispose();
}

function buildTrainMesh(
  bodyMat: THREE.MeshStandardMaterial,
  stripeMat: THREE.MeshStandardMaterial,
  windowMat: THREE.MeshStandardMaterial,
  headMat: THREE.MeshBasicMaterial,
  tailMat: THREE.MeshBasicMaterial,
): THREE.Group {
  const train = new THREE.Group();
  const carLen = 11.4;
  const carGap = 0.65;

  for (let c = 0; c < 2; c++) {
    const zCenter = c === 0 ? (carLen + carGap) * 0.5 : -(carLen + carGap) * 0.5;
    const car = new THREE.Group();
    car.position.set(0, 1.35, zCenter);

    // Lower skirt straddling the concrete monorail guideway beam.
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.95, carLen), stripeMat);
    skirt.position.set(0, -0.95, 0);
    car.add(skirt);

    // Main silver-white streamlined cabin shell.
    const hull = new THREE.Mesh(new THREE.BoxGeometry(2.65, 2.15, carLen), bodyMat);
    hull.position.set(0, 0.55, 0);
    car.add(hull);

    // Curved turquoise roof stripe matching KL Monorail lookalike livery.
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(1.18, 1.32, carLen - 0.15, 8, 1, false, 0, Math.PI), stripeMat);
    roof.rotation.z = Math.PI * 0.5;
    roof.rotation.y = Math.PI * 0.5;
    roof.position.set(0, 1.55, 0);
    roof.scale.set(0.45, 1.0, 1.0);
    car.add(roof);

    // Lit wraparound passenger windows along both flanks.
    const winSide = new THREE.Mesh(new THREE.BoxGeometry(2.70, 0.88, carLen - 1.2), windowMat);
    winSide.position.set(0, 0.82, 0);
    car.add(winSide);

    // Aerodynamic sloped front & rear cab noses.
    if (c === 0) {
      const nose = new THREE.Mesh(new THREE.BoxGeometry(2.58, 1.9, 1.5), bodyMat);
      nose.position.set(0, 0.42, carLen * 0.5 + 0.45);
      nose.rotation.x = 0.22;
      car.add(nose);

      const glassFront = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.95, 0.35), windowMat);
      glassFront.position.set(0, 0.85, carLen * 0.5 + 1.08);
      glassFront.rotation.x = 0.28;
      car.add(glassFront);

      const hlL = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.22, 0.12), headMat);
      hlL.position.set(-0.78, -0.05, carLen * 0.5 + 1.22);
      const hlR = hlL.clone();
      hlR.position.x = 0.78;
      car.add(hlL, hlR);
    } else {
      const tailNose = new THREE.Mesh(new THREE.BoxGeometry(2.58, 1.9, 1.4), bodyMat);
      tailNose.position.set(0, 0.42, -carLen * 0.5 - 0.42);
      tailNose.rotation.x = -0.22;
      car.add(tailNose);

      const tlL = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.2, 0.12), tailMat);
      tlL.position.set(-0.78, 0.05, -carLen * 0.5 - 1.14);
      const tlR = tlL.clone();
      tlR.position.x = 0.78;
      car.add(tlL, tlR);
    }

    train.add(car);
  }

  // Soft flexible black-rubber gangway between both cars.
  const bellows = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.95, carGap + 0.15), stripeMat);
  bellows.position.set(0, 1.9, 0);
  train.add(bellows);

  batchGroupByMaterial(train);
  return train;
}

// Elevated Bukit Bintang Monorail Station canopy placed south of the crossing along Jalan Sultan Ismail.
function buildBukitBintangStation(
  curve: THREE.CatmullRomCurve3,
  totalLen: number,
  bodyMat: THREE.MeshStandardMaterial,
  stripeMat: THREE.MeshStandardMaterial,
  windowMat: THREE.MeshStandardMaterial,
): THREE.Group {
  const station = new THREE.Group();
  station.name = 'monorail-station-bb';

  // Find curve distance south of Cube 10 near (34, 7.5, 88) so the station never blocks Cube 10's LED corner.
  let bestT = 0.5;
  let bestD = Infinity;
  const samples = 240;
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const p = curve.getPointAt(t);
    const d = Math.hypot(p.x - 34, p.z - 88);
    if (d < bestD) {
      bestD = d;
      bestT = t;
    }
  }
  const pos = curve.getPointAt(bestT);
  const tan = curve.getTangentAt(bestT);
  station.position.copy(pos);
  station.rotation.y = Math.atan2(tan.x, tan.z);

  const len = Math.min(48, totalLen * 0.25);
  // Concrete concourse deck flanking both beams.
  const deck = new THREE.Mesh(new THREE.BoxGeometry(11.4, 0.75, len), bodyMat);
  deck.position.set(0, -1.35, 0);
  station.add(deck);

  // Curved turquoise/silver steel station roof canopy soaring above trains.
  const roof = new THREE.Mesh(new THREE.CylinderGeometry(6.8, 6.8, len + 2.5, 10, 1, true, Math.PI * 0.2, Math.PI * 0.6), stripeMat);
  roof.rotation.z = Math.PI * 0.5;
  roof.rotation.y = Math.PI * 0.5;
  roof.scale.set(0.55, 1.0, 1.0);
  roof.position.set(0, 1.65, 0);
  station.add(roof);

  // Glowing side platform fascias visible from street level.
  for (const side of [-1, 1]) {
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.9, len + 0.5), windowMat);
    fascia.position.set(side * 5.6, -0.3, 0);
    station.add(fascia);
  }

  batchGroupByMaterial(station);
  return station;
}

// Elevated KL Monorail twin-beam guideway, T-piers, BB station, and animated two-car trains.
export function createMonorail(
  scene: THREE.Scene,
  trackPts: Vec3[],
  quality: QualityConfig,
  scans?: ScanTextures,
  clearZones?: MonorailClearZone[],
): MonorailSystem {
  const group = new THREE.Group();
  group.name = 'kl-monorail';

  if (trackPts.length < 2) {
    scene.add(group);
    return { group, update() {}, dispose() { scene.remove(group); } };
  }

  const pts = trackPts.map((p) => new THREE.Vector3(p.x, p.y, p.z));
  const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.25);
  const totalLen = curve.getLength();
  const laneSep = 1.65;
  const beamSamples = quality.tier === 'low' ? Math.max(90, Math.floor(totalLen / 22)) : Math.max(160, Math.floor(totalLen / 12));

  const beamMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    map: scans?.concrete.map ?? null,
    normalMap: scans?.concrete.normalMap ?? null,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: scans?.concrete.roughnessMap ?? null,
    roughness: 0.88,
    metalness: 0.06,
  });
  const pierMat = new THREE.MeshStandardMaterial({
    color: 0xb6b2aa,
    map: scans?.concrete.map ?? null,
    normalMap: scans?.concrete.normalMap ?? null,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: scans?.concrete.roughnessMap ?? null,
    roughness: 0.9,
    metalness: 0.05,
  });
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xe6edf2,
    roughness: 0.22,
    metalness: 0.35,
  });
  const stripeMat = new THREE.MeshStandardMaterial({
    color: 0x0ca678,
    roughness: 0.26,
    metalness: 0.32,
    side: THREE.DoubleSide,
  });
  const windowMat = new THREE.MeshStandardMaterial({
    color: 0x0a1424,
    emissive: 0xffc96b,
    emissiveIntensity: 0.08 + G.uNight.value * 1.15,
    roughness: 0.14,
    metalness: 0.62,
  });
  const headMat = new THREE.MeshBasicMaterial({ color: 0xfff5cc });
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xff3b2f });

  const applyNeutralConcrete = (mat: THREE.MeshStandardMaterial, cacheKey: string, joints: boolean) => {
    if (!scans?.concrete.map) return;
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec4 sampledDiffuseColor = texture2D(map, vMapUv);
          float cL = dot(sampledDiffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          vec3 baseC = mix(sampledDiffuseColor.rgb, vec3(cL), 0.72);
          baseC = clamp((baseC - 0.18) * 3.2 + 0.58, vec3(0.28), vec3(1.18));
          ${joints ? 'float jMask = smoothstep(0.0, 0.025, fract(vMapUv.x * 0.45)) * smoothstep(0.0, 0.025, 1.0 - fract(vMapUv.x * 0.45)); baseC *= mix(0.68, 1.0, jMask);' : ''}
          sampledDiffuseColor.rgb = baseC;
          diffuseColor *= sampledDiffuseColor;
        #endif`,
      );
    };
    mat.customProgramCacheKey = () => cacheKey;
  };
  applyNeutralConcrete(beamMat, 'rempit-mono-beam-conc-v2', true);
  applyNeutralConcrete(pierMat, 'rempit-mono-pier-conc-v2', false);

  const beamGeo = buildTrackBeamGeo(curve, beamSamples, laneSep);
  const beamMesh = new THREE.Mesh(beamGeo, beamMat);
  beamMesh.castShadow = quality.shadows;
  beamMesh.receiveShadow = true;
  beamMesh.name = 'monorail-beams';
  group.add(beamMesh);

  // Regularly spaced concrete hammerhead T-piers skipping junction boxes & crosswalk zones.
  const zones: MonorailClearZone[] = [{ x: 0, z: 0, r: 30 }, ...(clearZones ?? [])];
  const pierSpacing = 30;
  const rawPierCount = Math.max(2, Math.floor(totalLen / pierSpacing));
  const avgY = trackPts.reduce((acc, p) => acc + p.y, 0) / trackPts.length;
  const pierGeo = buildPierGeo(Math.max(4.5, avgY - 1.15));
  const pierMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  for (let i = 0; i < rawPierCount; i++) {
    const t = (i + 0.5) / rawPierCount;
    const p = curve.getPointAt(t);
    const blocked = zones.some((z) => Math.hypot(p.x - z.x, p.z - z.z) < z.r);
    if (blocked) continue;
    const tan = curve.getTangentAt(t);
    dummy.position.set(p.x, 0, p.z);
    dummy.rotation.set(0, Math.atan2(tan.x, tan.z), 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    pierMatrices.push(dummy.matrix.clone());
  }
  const piers = new THREE.InstancedMesh(pierGeo, pierMat, Math.max(1, pierMatrices.length));
  piers.castShadow = quality.shadows;
  piers.receiveShadow = true;
  for (let i = 0; i < pierMatrices.length; i++) {
    piers.setMatrixAt(i, pierMatrices[i]);
  }
  piers.count = pierMatrices.length;
  piers.instanceMatrix.needsUpdate = true;
  piers.name = 'monorail-piers';
  group.add(piers);

  const station = buildBukitBintangStation(curve, totalLen, bodyMat, stripeMat, windowMat);
  group.add(station);

  // Find curve distance closest to Bukit Bintang crossing (0, 0) so Train 0 starts visibly overhead.
  let bbS = totalLen * 0.5;
  let bbBest = Infinity;
  for (let i = 0; i <= 260; i++) {
    const t = i / 260;
    const p = curve.getPointAt(t);
    const d = Math.hypot(p.x - 1, p.z + 2);
    if (d < bbBest) {
      bbBest = d;
      bbS = t * totalLen;
    }
  }

  const trains: TrainInstance[] = [];
  const trainSpecs: Array<{ s: number; dir: 1 | -1; speed: number; lane: number }> = [
    { s: bbS - 14, dir: 1, speed: 12.5, lane: laneSep },
    { s: (bbS + totalLen * 0.34) % totalLen, dir: -1, speed: 13.8, lane: -laneSep },
    ...(quality.tier === 'low' ? [] : [{ s: (bbS + totalLen * 0.66) % totalLen, dir: 1 as const, speed: 11.8, lane: laneSep }]),
  ];

  for (const spec of trainSpecs) {
    const mesh = buildTrainMesh(bodyMat, stripeMat, windowMat, headMat, tailMat);
    group.add(mesh);
    trains.push({ group: mesh, s: spec.s, dir: spec.dir, speed: spec.speed, laneOffset: spec.lane });
  }

  const tmpPt = new THREE.Vector3();
  const tmpTan = new THREE.Vector3();

  function positionTrain(tr: TrainInstance): void {
    const u = Math.max(0.002, Math.min(0.998, tr.s / totalLen));
    curve.getPointAt(u, tmpPt);
    curve.getTangentAt(u, tmpTan);
    const lx = tmpTan.z;
    const lz = -tmpTan.x;
    const lLen = Math.hypot(lx, lz) || 1;
    tr.group.position.set(
      tmpPt.x + (lx / lLen) * tr.laneOffset,
      tmpPt.y - 0.1,
      tmpPt.z + (lz / lLen) * tr.laneOffset,
    );
    const yaw = Math.atan2(tmpTan.x * tr.dir, tmpTan.z * tr.dir);
    tr.group.rotation.set(0, yaw, 0);
  }

  // Place trains immediately so t=0 screenshots frame them properly.
  for (const tr of trains) positionTrain(tr);

  function update(dt: number): void {
    // Keep tinted windows dark and sky-reflective during daylight, warming gently at night.
    windowMat.emissiveIntensity = 0.08 + G.uNight.value * 1.15;
    for (const tr of trains) {
      tr.s += tr.speed * tr.dir * dt;
      if (tr.s > totalLen - 30) tr.s = 30;
      if (tr.s < 30) tr.s = totalLen - 30;
      positionTrain(tr);
    }
  }

  function dispose(): void {
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
    scene.remove(group);
    beamMat.dispose();
    pierMat.dispose();
    bodyMat.dispose();
    stripeMat.dispose();
    windowMat.dispose();
    headMat.dispose();
    tailMat.dispose();
  }

  scene.add(group);
  return { group, update, dispose };
}
