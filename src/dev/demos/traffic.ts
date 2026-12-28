import * as THREE from 'three';
import { createFleetRenderer, type FleetVehicle } from '../../actors/fleet.ts';
import { createPedRenderer, type PedActor } from '../../actors/peds.ts';
import { G } from '../../core/shared.ts';
import { createRoadblockRenderer, type RoadblockState } from '../../game/law.ts';
import { createSky } from '../../world/sky.ts';
import { registerDemo } from '../gallery.ts';

function buildBukitBintangStrip(scene: THREE.Scene, shadows: boolean): void {
  const wet = G.uWet.value;

  const roadMat = new THREE.MeshStandardMaterial({
    color: 0x22262f,
    roughness: Math.max(0.28, 0.82 - wet * 0.42),
    metalness: 0.08 + wet * 0.2,
  });
  const road = new THREE.Mesh(new THREE.PlaneGeometry(15, 140), roadMat);
  road.rotation.x = -Math.PI / 2;
  road.receiveShadow = shadows;
  scene.add(road);

  const apron = new THREE.Mesh(
    new THREE.PlaneGeometry(240, 240),
    new THREE.MeshStandardMaterial({ color: 0x1b2029, roughness: 0.94 }),
  );
  apron.rotation.x = -Math.PI / 2;
  apron.position.y = -0.02;
  scene.add(apron);

  // Merged sidewalk deck + instanced Malaysian yellow/black kerb blocks (3 draw calls total).
  const walkGeo = new THREE.BoxGeometry(5.5, 0.18, 140);
  const walkMat = new THREE.MeshStandardMaterial({ color: 0x5c5b58, roughness: 0.86 });
  const walkInst = new THREE.InstancedMesh(walkGeo, walkMat, 2);
  const dummy = new THREE.Object3D();
  dummy.position.set(-10.25, 0.09, 0);
  dummy.updateMatrix();
  walkInst.setMatrixAt(0, dummy.matrix);
  dummy.position.set(10.25, 0.09, 0);
  dummy.updateMatrix();
  walkInst.setMatrixAt(1, dummy.matrix);
  scene.add(walkInst);

  const kerbGeo = new THREE.BoxGeometry(0.28, 0.20, 1.5);
  const yellowKerbs = new THREE.InstancedMesh(
    kerbGeo,
    new THREE.MeshStandardMaterial({ color: 0xf4b41a, roughness: 0.52 }),
    56,
  );
  const darkKerbs = new THREE.InstancedMesh(
    kerbGeo,
    new THREE.MeshStandardMaterial({ color: 0x181b22, roughness: 0.72 }),
    56,
  );
  let yi = 0;
  let di = 0;
  for (let i = -14; i <= 13; i++) {
    for (const sx of [-1, 1]) {
      dummy.position.set(sx * 7.5, 0.1, i * 1.5);
      dummy.updateMatrix();
      if (Math.abs(i) % 2 === 0) yellowKerbs.setMatrixAt(yi++, dummy.matrix);
      else darkKerbs.setMatrixAt(di++, dummy.matrix);
    }
  }
  yellowKerbs.count = yi;
  darkKerbs.count = di;
  scene.add(yellowKerbs, darkKerbs);

  // Instanced dashed center markings + Bukit Bintang zebra crosswalk stripes (1 draw call).
  const stripeGeo = new THREE.PlaneGeometry(1, 1);
  stripeGeo.rotateX(-Math.PI / 2);
  const stripeInst = new THREE.InstancedMesh(
    stripeGeo,
    new THREE.MeshBasicMaterial({ color: 0xeceae2 }),
    36,
  );
  let si = 0;
  for (let z = -34; z <= 30; z += 7) {
    if (z > 9 && z < 16) continue;
    dummy.position.set(0, 0.012, z);
    dummy.scale.set(0.16, 1, 3.0);
    dummy.updateMatrix();
    stripeInst.setMatrixAt(si++, dummy.matrix);
  }
  // Crosswalk spanning the street at z = 12.2.
  for (let x = -6.2; x <= 6.2; x += 1.35) {
    dummy.position.set(x, 0.015, 12.2);
    dummy.scale.set(0.66, 1, 3.1);
    dummy.updateMatrix();
    stripeInst.setMatrixAt(si++, dummy.matrix);
  }
  stripeInst.count = si;
  scene.add(stripeInst);

  // Minimal dusk KL streetlamps (2 draw calls).
  const poleInst = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.08, 0.11, 6.4, 8),
    new THREE.MeshStandardMaterial({ color: 0x9aa2ad, metalness: 0.72, roughness: 0.35 }),
    6,
  );
  const bulbInst = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.75, 0.14, 0.34),
    new THREE.MeshBasicMaterial({ color: 0xffd58f }),
    6,
  );
  let pi = 0;
  for (const lz of [16, -2, -20]) {
    for (const sx of [-1, 1]) {
      dummy.scale.set(1, 1, 1);
      dummy.position.set(sx * 8.4, 3.2, lz);
      dummy.updateMatrix();
      poleInst.setMatrixAt(pi, dummy.matrix);
      dummy.position.set(sx * 7.4, 6.2, lz);
      dummy.updateMatrix();
      bulbInst.setMatrixAt(pi, dummy.matrix);
      pi++;
    }
  }
  scene.add(poleInst, bulbInst);

  // Crisp balanced dusk lighting so POLIS/TAPAU decals, cones, and silhouettes read clearly.
  const key = new THREE.DirectionalLight(0xffe0b2, 1.85);
  key.position.set(12, 18, 22);
  scene.add(key);

  const hemi = new THREE.HemisphereLight(0x8bb6e8, 0x2c2824, 1.15);
  scene.add(hemi);

  const rim = new THREE.DirectionalLight(0x5ec8ff, 0.75);
  rim.position.set(-14, 9, -20);
  scene.add(rim);

  // Compact instanced skyline backdrop (1 draw call) for depth without wasting budget.
  const towerGeo = new THREE.BoxGeometry(1, 1, 1);
  const towerInst = new THREE.InstancedMesh(
    towerGeo,
    new THREE.MeshStandardMaterial({ color: 0x22304c, roughness: 0.78 }),
    5,
  );
  const towers: Array<[number, number, number, number, number]> = [
    [-24, -46, 12, 34, 12],
    [-8, -56, 14, 52, 14],
    [10, -52, 16, 44, 14],
    [26, -44, 11, 30, 12],
    [0, -64, 12, 66, 12],
  ];
  towers.forEach(([x, z, w, h, d], idx) => {
    dummy.position.set(x, h * 0.5, z);
    dummy.scale.set(w, h, d);
    dummy.updateMatrix();
    towerInst.setMatrixAt(idx, dummy.matrix);
  });
  scene.add(towerInst);

  // Subtle warm lit skyline window strips (1 draw call) so KL dusk backdrop feels alive.
  const winInst = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1.1, 0.75),
    new THREE.MeshBasicMaterial({ color: 0xffd88a }),
    110,
  );
  let wi = 0;
  for (const [x, z, w, h, d] of towers) {
    for (let row = 6; row < h - 4; row += 5) {
      for (let col = -w * 0.34; col <= w * 0.34; col += 3.0) {
        if ((Math.round(row + col + x) % 3) === 0 && wi < 110) {
          dummy.position.set(x + col, row, z + d * 0.5 + 0.08);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          winInst.setMatrixAt(wi++, dummy.matrix);
        }
      }
    }
  }
  winInst.count = wi;
  scene.add(winInst);
}

registerDemo('traffic', (stage) => {
  const { scene, renderer, quality, hour, rain } = stage;

  const sky = createSky(scene, renderer, quality);
  sky.setHour(hour);
  sky.setRain(rain);
  sky.update(0, { x: 0, y: 0, z: 0 });

  buildBukitBintangStrip(scene, quality.shadows);

  // Full Malaysian vehicle lineup + Star 3 Sekatan Jalan Raya flanking Polis MPVs.
  const vehicles: FleetVehicle[] = [
    // Star 3 Sekatan Jalan Raya flanking patrol MPVs at z = -10.5 with clear 1.8 m kapcai gap at x = 1.8.
    { id: 101, kind: 'polis_mpv', x: -1.65, y: 0, z: -10.5, heading: Math.PI * 0.5, speed: 0, halfW: 0.92, halfL: 2.15, color: 0xf4f6f9, siren: true, brake: true },
    { id: 102, kind: 'polis_mpv', x: 5.25, y: 0, z: -10.5, heading: Math.PI * 0.5, speed: 0, halfW: 0.92, halfL: 2.15, color: 0xf4f6f9, siren: true, brake: true },

    // Foreground street fleet showcasing every Malaysian silhouette and clean POLIS / TAPAU markings.
    { id: 1, kind: 'myvi', x: -3.9, y: 0, z: 3.4, heading: 0.14, speed: 9, halfW: 0.88, halfL: 1.92, color: 0xd9df38, brake: false },
    { id: 2, kind: 'saga', x: -5.4, y: 0, z: -2.0, heading: 0.08, speed: 10, halfW: 0.86, halfL: 2.18, color: 0xdde2ea, brake: true },
    { id: 3, kind: 'taxi', x: 3.6, y: 0, z: 5.4, heading: 0.02, speed: 8, halfW: 0.86, halfL: 2.18, color: 0xc6202e, brake: false },
    { id: 4, kind: 'van', x: 5.5, y: 0, z: 0.2, heading: -0.05, speed: 7, halfW: 0.94, halfL: 2.28, color: 0xf2f4f7, brake: false },
    { id: 5, kind: 'bus', x: -5.2, y: 0, z: -18.5, heading: 0, speed: 6, halfW: 1.24, halfL: 5.20, color: 0xf4f6f9, brake: false },
    { id: 6, kind: 'kapcai', x: 1.8, y: 0, z: -1.8, heading: Math.PI, speed: 11, halfW: 0.39, halfL: 0.96, color: 0xd93829, brake: false },
    { id: 7, kind: 'delivery', x: -0.5, y: 0, z: 6.4, heading: -2.35, speed: 12, halfW: 0.42, halfL: 1.00, color: 0x00a86b, brake: false },
    { id: 8, kind: 'polis_bike', x: 1.5, y: 0, z: 3.2, heading: -1.25, speed: 0, halfW: 0.42, halfL: 1.02, color: 0xf4f6f9, siren: true, brake: true },
    { id: 9, kind: 'polis_mpv', x: -2.2, y: 0, z: -1.2, heading: 0.45, speed: 0, halfW: 0.92, halfL: 2.30, color: 0xf4f6f9, siren: true, brake: true },
  ];

  // Explicit roadblock obstacles across the 15 m road with 1.8 m kapcai gap centered at x = 1.8 (gap [0.9, 2.7]).
  const rbGapMin = 0.9;
  const rbGapMax = 2.7;
  const rbObstacles: RoadblockState['obstacles'] = [
    { id: 9001, x: -1.65, y: 0, z: -10.5, halfW: 0.92, halfL: 2.15, heading: Math.PI * 0.5 },
    { id: 9002, x: 5.25, y: 0, z: -10.5, halfW: 0.92, halfL: 2.15, heading: Math.PI * 0.5 },
    // "POLIS / SEKATAN JALAN" barrier left of the escape slot.
    { id: 9003, x: -0.65, y: 0, z: -8.1, halfW: 0.86, halfL: 0.28, heading: 0 },
  ];
  let cid = 9100;
  for (let x = -6.8; x <= 6.8; x += 1.15) {
    if (x + 0.30 > rbGapMin && x - 0.30 < rbGapMax) continue;
    rbObstacles.push({ id: cid++, x, y: 0, z: -8.4, halfW: 0.26, halfL: 0.26, heading: 0 });
  }
  rbObstacles.push({ id: cid++, x: rbGapMin - 0.30, y: 0, z: -8.4, halfW: 0.26, halfL: 0.26, heading: 0 });
  rbObstacles.push({ id: cid++, x: rbGapMax + 0.30, y: 0, z: -8.4, halfW: 0.26, halfL: 0.26, heading: 0 });

  const roadblock: RoadblockState = {
    active: true,
    x: 0,
    y: 0,
    z: -8.4,
    heading: 0,
    gapOffset: 1.8,
    gapWidth: 1.8,
    obstacles: rbObstacles,
  };

  // Sidewalk walkers, crosswalk strollers, one startled dodge, and one slapstick tumble.
  const peds: PedActor[] = [
    { id: 1, x: -8.8, y: 0.18, z: 6.5, heading: Math.PI, walkPhase: 0.8, state: 'walk', stateTimer: 0, shirtColor: 0xe86b4a, pantsColor: 0x262d38, skinColor: 0xd9a882 },
    { id: 2, x: -9.8, y: 0.18, z: 2.2, heading: 0, walkPhase: 2.2, state: 'walk', stateTimer: 0, shirtColor: 0x2b7cb3, pantsColor: 0x3b4859, skinColor: 0xc7926b },
    { id: 3, x: 8.8, y: 0.18, z: 5.5, heading: Math.PI, walkPhase: 1.1, state: 'walk', stateTimer: 0, shirtColor: 0x2e9c7f, pantsColor: 0x1e222a, skinColor: 0xa87653 },
    { id: 4, x: 9.6, y: 0.18, z: 0.5, heading: 0, walkPhase: 3.1, state: 'walk', stateTimer: 0, shirtColor: 0xe8b83d, pantsColor: 0x4a403a, skinColor: 0xe3be9e },
    { id: 5, x: -3.2, y: 0, z: 12.1, heading: Math.PI * 0.5, walkPhase: 0.4, state: 'cross', stateTimer: 0, shirtColor: 0xd94b68, pantsColor: 0x262d38, skinColor: 0xd9a882 },
    { id: 6, x: 1.4, y: 0, z: 11.8, heading: -Math.PI * 0.5, walkPhase: 1.9, state: 'dodge', stateTimer: 0.42, shirtColor: 0x7d5a9e, pantsColor: 0x3b4859, skinColor: 0xc7926b },
    { id: 7, x: 4.5, y: 0, z: 12.5, heading: -Math.PI * 0.4, walkPhase: 2.7, state: 'cross', stateTimer: 0, shirtColor: 0xf2f0eb, pantsColor: 0x5c646d, skinColor: 0xe3be9e },
    { id: 8, x: -8.3, y: 0.18, z: -3.5, heading: 0.8, walkPhase: 0.3, state: 'tumble', stateTimer: 0.78, shirtColor: 0x455a64, pantsColor: 0x262d38, skinColor: 0xd9a882 },
    { id: 9, x: 8.6, y: 0.18, z: -6.8, heading: Math.PI, walkPhase: 1.5, state: 'walk', stateTimer: 0, shirtColor: 0xe86b4a, pantsColor: 0x3b4859, skinColor: 0xa87653 },
    { id: 10, x: -9.2, y: 0.18, z: -8.2, heading: 0, walkPhase: 2.8, state: 'walk', stateTimer: 0, shirtColor: 0x2e9c7f, pantsColor: 0x262d38, skinColor: 0xd9a882 },
  ];

  const fleet = createFleetRenderer(scene, quality);
  const pedRenderer = createPedRenderer(scene, quality);
  const rbRenderer = createRoadblockRenderer(scene);

  fleet.sync(vehicles, 0);
  pedRenderer.sync(peds);
  rbRenderer.sync(roadblock, 0);

  const portrait = window.innerHeight > window.innerWidth;
  if (portrait) {
    stage.setCam([3.8, 9.2, 27.5], [0.2, 1.3, -2.5], 54);
  } else {
    stage.setCam([4.6, 5.4, 17.8], [0.0, 1.15, -2.8], 48);
  }

  stage.onTick((dt, t) => {
    sky.update(dt, { x: 0, y: 0, z: 0 });
    for (const v of vehicles) {
      v.wheelSpin = (t * v.speed) / 0.32;
    }
    for (const p of peds) {
      if (p.state === 'walk' || p.state === 'cross') {
        p.walkPhase += dt * 4.5;
      }
    }
    fleet.sync(vehicles, t);
    pedRenderer.sync(peds);
    rbRenderer.sync(roadblock, t);
  });
});
