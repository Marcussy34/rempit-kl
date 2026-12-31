import * as THREE from 'three';
import type { CityData, LandmarkAnchor, QualityConfig } from '../../core/types.ts';
import type { ScanTextures } from '../scans.ts';
import {
  buildBintangPavilion,
  buildBukitBintangCorner,
  buildCube10,
  buildJalanAlorArch,
} from './bukit_bintang.ts';
import { buildDataranMerdeka, buildPetalingStreet, buildSalomaLink } from './heritage.ts';
import { buildKLTower } from './kl_tower.ts';
import { buildMerdeka118 } from './merdeka118.ts';
import { buildPetronas, type LandmarkBuildResult } from './petronas.ts';
import { buildTRX } from './trx.ts';

export interface LandmarksSystem {
  group: THREE.Group;
  anchors: LandmarkAnchor[];
  update(dt: number, playerX?: number, playerZ?: number): void;
  dispose(): void;
}

// Tall skyline towers stay visible citywide; low-rise street landmarks cull beyond drawDist + margin.
const SKYLINE_LANDMARK_IDS = new Set(['petronas', 'kl_tower', 'merdeka_118', 'trx']);

const BUILDERS: Record<
  string,
  (anchor: LandmarkAnchor, quality: QualityConfig, scans?: ScanTextures) => LandmarkBuildResult
> = {
  petronas: buildPetronas,
  kl_tower: buildKLTower,
  merdeka_118: buildMerdeka118,
  trx: buildTRX,
  cube_10: buildCube10,
  bukit_bintang: buildBukitBintangCorner,
  bintang_pavilion: buildBintangPavilion,
  jalan_alor: buildJalanAlorArch,
  dataran_merdeka: buildDataranMerdeka,
  petaling_street: buildPetalingStreet,
  saloma_link: buildSalomaLink,
};

function mergeGeosLocal(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  const includeUv = geos.every((g) => Boolean(g.attributes.uv));
  const includeColor = geos.every((g) => Boolean(g.attributes.color));

  for (const g of geos) {
    totalVerts += g.attributes.position.count;
  }

  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uv = includeUv ? new Float32Array(totalVerts * 2) : null;
  const col = includeColor ? new Float32Array(totalVerts * 3) : null;

  let vOff = 0;
  for (const g of geos) {
    const p = g.attributes.position as THREE.BufferAttribute;
    const n = g.attributes.normal as THREE.BufferAttribute | undefined;
    pos.set(p.array as Float32Array, vOff * 3);
    if (n) {
      norm.set(n.array as Float32Array, vOff * 3);
    } else {
      for (let i = 0; i < p.count; i++) norm[(vOff + i) * 3 + 1] = 1;
    }
    if (uv) {
      const u = g.attributes.uv as THREE.BufferAttribute;
      uv.set(u.array as Float32Array, vOff * 2);
    }
    if (col) {
      const c = g.attributes.color as THREE.BufferAttribute;
      col.set(c.array as Float32Array, vOff * 3);
    }
    vOff += p.count;
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  if (uv) out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingSphere();
  return out;
}

// Collapses static child meshes sharing the same material inside a landmark into single draw calls.
function batchLandmarkMeshes(root: THREE.Group): THREE.BufferGeometry[] {
  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map<THREE.Material, THREE.Mesh[]>();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj instanceof THREE.InstancedMesh) return;
    if (obj.userData.dynamic) return;
    if (Array.isArray(obj.material)) return;
    let list = buckets.get(obj.material);
    if (!list) {
      list = [];
      buckets.set(obj.material, list);
    }
    list.push(obj);
  });

  const createdGeos: THREE.BufferGeometry[] = [];
  const oldGeos = new Set<THREE.BufferGeometry>();

  for (const [mat, meshes] of buckets) {
    if (meshes.length < 2) continue;
    const clones: THREE.BufferGeometry[] = [];
    let castShadow = false;
    let receiveShadow = false;
    const rel = new THREE.Matrix4();

    for (const m of meshes) {
      oldGeos.add(m.geometry);
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      rel.multiplyMatrices(invRoot, m.matrixWorld);
      g.applyMatrix4(rel);
      clones.push(g);
      castShadow = castShadow || m.castShadow;
      receiveShadow = receiveShadow || m.receiveShadow;
      m.parent?.remove(m);
    }

    const merged = mergeGeosLocal(clones);
    for (const c of clones) c.dispose();
    const batched = new THREE.Mesh(merged, mat);
    batched.castShadow = castShadow;
    batched.receiveShadow = receiveShadow;
    root.add(batched);
    createdGeos.push(merged);
  }

  for (const g of oldGeos) g.dispose();
  return createdGeos;
}

// Mounts all handcrafted KL hero landmarks accurately on city.landmarks anchors.
export function createLandmarks(
  scene: THREE.Scene,
  city: CityData,
  quality: QualityConfig,
  scans?: ScanTextures,
): LandmarksSystem {
  const group = new THREE.Group();
  group.name = 'kl-landmarks';
  const built: Array<{ anchor: LandmarkAnchor; res: LandmarkBuildResult; alwaysVisible: boolean }> = [];
  const mergedGeos: THREE.BufferGeometry[] = [];
  const cullDistSq = Math.pow(quality.drawDist + 160, 2);

  for (const anchor of city.landmarks) {
    const fn = BUILDERS[anchor.id];
    if (!fn) continue;
    const res = fn(anchor, quality, scans);
    built.push({ anchor, res, alwaysVisible: SKYLINE_LANDMARK_IDS.has(anchor.id) });
    group.add(res.group);
    mergedGeos.push(...batchLandmarkMeshes(res.group));
  }

  scene.add(group);

  function update(dt: number, playerX?: number, playerZ?: number): void {
    for (const entry of built) {
      if (!entry.alwaysVisible && playerX !== undefined && playerZ !== undefined) {
        const dx = entry.anchor.x - playerX;
        const dz = entry.anchor.z - playerZ;
        entry.res.group.visible = dx * dx + dz * dz <= cullDistSq;
      }
      if (entry.res.group.visible) {
        entry.res.update?.(dt);
      }
    }
  }

  function dispose(): void {
    const seen = new Set<THREE.BufferGeometry>();
    for (const g of mergedGeos) {
      if (!seen.has(g)) {
        seen.add(g);
        g.dispose();
      }
    }
    for (const entry of built) {
      entry.res.dispose();
    }
    scene.remove(group);
  }

  return {
    group,
    anchors: city.landmarks,
    update,
    dispose,
  };
}
