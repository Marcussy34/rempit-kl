import * as THREE from 'three';
import { G } from '../../core/shared.ts';
import type { LandmarkAnchor, QualityConfig } from '../../core/types.ts';
import { bukitNanasHeight } from '../world.ts';
import type { LandmarkBuildResult } from './petronas.ts';

// Handcrafted Menara KL (KL Tower) perched solidly on the sculpted Bukit Nanas hilltop.
export function buildKLTower(anchor: LandmarkAnchor, _quality: QualityConfig): LandmarkBuildResult {
  const group = new THREE.Group();
  group.name = 'landmark-kl-tower';

  const peakY = anchor.y > 0 ? anchor.y : 28;
  const groundY = bukitNanasHeight(anchor.x, anchor.z, anchor.x, anchor.z, 115, peakY);
  group.position.set(anchor.x, groundY, anchor.z);

  const concreteMat = new THREE.MeshStandardMaterial({
    color: 0xd6d2c9,
    roughness: 0.72,
    metalness: 0.08,
    emissive: 0xffe4b5,
    emissiveIntensity: 0.14,
  });

  const podGlassMat = new THREE.MeshStandardMaterial({
    color: 0x2a455d,
    emissive: 0xffd27a,
    emissiveIntensity: 0.08,
    roughness: 0.14,
    metalness: 0.82,
    envMapIntensity: 1.4,
  });

  const crownAccentMat = new THREE.MeshStandardMaterial({
    color: 0x86e0ff,
    emissive: 0x52c7ff,
    emissiveIntensity: 1.05,
    roughness: 0.25,
    metalness: 0.4,
  });

  const mastRedMat = new THREE.MeshStandardMaterial({
    color: 0xd93829,
    roughness: 0.48,
    metalness: 0.25,
  });

  const mastWhiteMat = new THREE.MeshStandardMaterial({
    color: 0xf1f3f5,
    roughness: 0.45,
    metalness: 0.25,
  });

  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2a1f });

  // Deep plinth skirt sinking -6 m below hilltop plateau so no gap ever shows from slopes.
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(24, 30, 14, 16), concreteMat);
  plinth.position.y = 1.0;
  group.add(plinth);

  // Fluted tapered main reinforced concrete shaft rising 212 m above hilltop.
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 12.2, 212, 16), concreteMat);
  shaft.position.y = 106;
  group.add(shaft);

  // Vertical architectural flutes along shaft perimeter.
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const rib = new THREE.Mesh(new THREE.BoxGeometry(1.6, 206, 2.2), concreteMat);
    rib.position.set(Math.cos(a) * 9.8, 103, Math.sin(a) * 9.8);
    rib.rotation.y = -a + Math.PI * 0.5;
    group.add(rib);
  }

  // Sculpted Islamic muqarnas / lotus flared observation pod tiers (y = 202..250 m).
  const podProfile = [
    new THREE.Vector2(6.8, 202),
    new THREE.Vector2(10.5, 210),
    new THREE.Vector2(16.8, 218),
    new THREE.Vector2(21.5, 224),
    new THREE.Vector2(22.4, 229),
    new THREE.Vector2(20.6, 236),
    new THREE.Vector2(21.0, 240),
    new THREE.Vector2(17.5, 246),
    new THREE.Vector2(12.0, 250),
    new THREE.Vector2(5.2, 254),
  ];
  const podGeo = new THREE.LatheGeometry(podProfile, 24);
  const pod = new THREE.Mesh(podGeo, concreteMat);
  group.add(pod);

  // Wrap-around glowing observation deck windows + revolving restaurant ring.
  const winBand = new THREE.Mesh(new THREE.CylinderGeometry(22.55, 21.85, 5.2, 24), podGlassMat);
  winBand.position.y = 228.5;
  group.add(winBand);

  // Iconic upper Sky Deck ring lit bright cyan/amber at night.
  const crownRing = new THREE.Mesh(new THREE.TorusGeometry(21.2, 1.05, 8, 28), crownAccentMat);
  crownRing.rotation.x = Math.PI * 0.5;
  crownRing.position.y = 238.5;
  group.add(crownRing);

  // Cantilevered Sky Box jutting slightly from upper deck.
  const skyBox = new THREE.Mesh(new THREE.BoxGeometry(5.5, 4.0, 6.2), podGlassMat);
  skyBox.position.set(22.5, 237.5, 0);
  group.add(skyBox);

  // Red-and-white banded broadcast antenna mast reaching ~332 m above hilltop (~360 m world Y).
  const mastBands = 6;
  const bandH = 13.0;
  for (let i = 0; i < mastBands; i++) {
    const rBot = 3.2 - i * 0.42;
    const rTop = 3.2 - (i + 1) * 0.42;
    const seg = new THREE.Mesh(
      new THREE.CylinderGeometry(Math.max(0.45, rTop), Math.max(0.7, rBot), bandH, 10),
      i % 2 === 0 ? mastRedMat : mastWhiteMat,
    );
    seg.position.y = 254 + bandH * (i + 0.5);
    group.add(seg);
  }

  const tipBeacon = new THREE.Mesh(new THREE.SphereGeometry(1.4, 8, 6), beaconMat);
  tipBeacon.position.y = 254 + mastBands * bandH + 1.0;
  tipBeacon.userData.dynamic = true;
  group.add(tipBeacon);

  function update(_dt: number): void {
    const t = G.uTime.value;
    const n = G.uNight.value;
    concreteMat.emissiveIntensity = 0.04 + n * 0.24;
    podGlassMat.emissiveIntensity = 0.08 + n * 1.15;
    crownAccentMat.emissiveIntensity = 0.35 + n * 1.35 + Math.sin(t * 1.8) * 0.12;
    const b = 0.4 + 0.6 * Math.abs(Math.sin(t * 3.1));
    tipBeacon.scale.setScalar(0.85 + b * 0.45);
    beaconMat.color.setRGB(1.0, 0.12 * b, 0.06 * b);
  }

  function dispose(): void {
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    concreteMat.dispose();
    podGlassMat.dispose();
    crownAccentMat.dispose();
    mastRedMat.dispose();
    mastWhiteMat.dispose();
    beaconMat.dispose();
  }

  return { group, update, dispose };
}
