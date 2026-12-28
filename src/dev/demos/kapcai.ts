import * as THREE from 'three';
import { createHandlebars } from '../../actors/handlebars.ts';
import { createKapcaiModel, type KapcaiStyle } from '../../actors/kapcai.ts';
import { G } from '../../core/shared.ts';
import type { BikeState } from '../../core/types.ts';
import { createSky } from '../../world/sky.ts';
import { registerDemo } from '../gallery.ts';

function buildDuskRoadStrip(scene: THREE.Scene, shadows: boolean): void {
  const wet = G.uWet.value;

  // Wet dusk asphalt strip facing +z / -z.
  const roadMat = new THREE.MeshStandardMaterial({
    color: 0x20242c,
    roughness: Math.max(0.24, 0.82 - wet * 0.45),
    metalness: 0.1 + wet * 0.22,
  });
  const road = new THREE.Mesh(new THREE.PlaneGeometry(16, 180), roadMat);
  road.rotation.x = -Math.PI / 2;
  road.receiveShadow = shadows;
  scene.add(road);

  const apron = new THREE.Mesh(
    new THREE.PlaneGeometry(320, 320),
    new THREE.MeshStandardMaterial({ color: 0x1e222b, roughness: 0.94 }),
  );
  apron.rotation.x = -Math.PI / 2;
  apron.position.y = -0.02;
  apron.receiveShadow = shadows;
  scene.add(apron);

  // Sidewalks and Malaysian yellow/black kerb blocks.
  const walkMat = new THREE.MeshStandardMaterial({ color: 0x62605c, roughness: 0.85 });
  for (const sx of [-1, 1]) {
    const walk = new THREE.Mesh(new THREE.BoxGeometry(5, 0.18, 180), walkMat);
    walk.position.set(sx * 10.5, 0.09, 0);
    walk.receiveShadow = shadows;
    scene.add(walk);
  }

  // Instanced Malaysian yellow/black kerb blocks (2 draw calls instead of ~96).
  const kerbGeo = new THREE.BoxGeometry(0.28, 0.2, 1.5);
  const yellowMat = new THREE.MeshStandardMaterial({ color: 0xf4b41a, roughness: 0.55 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x181a20, roughness: 0.72 });
  const kerbCount = 49;
  const yellowKerbs = new THREE.InstancedMesh(kerbGeo, yellowMat, kerbCount);
  const darkKerbs = new THREE.InstancedMesh(kerbGeo, darkMat, kerbCount);
  const kDummy = new THREE.Object3D();
  let yi = 0;
  let di = 0;
  for (let i = -24; i <= 24; i++) {
    for (const sx of [-1, 1]) {
      kDummy.position.set(sx * 8.0, 0.1, i * 1.5);
      kDummy.updateMatrix();
      if (Math.abs(i) % 2 === 0) {
        yellowKerbs.setMatrixAt(yi++, kDummy.matrix);
      } else {
        darkKerbs.setMatrixAt(di++, kDummy.matrix);
      }
    }
  }
  yellowKerbs.count = yi;
  darkKerbs.count = di;
  scene.add(yellowKerbs, darkKerbs);

  // Instanced white dashed center lane lines (1 draw call).
  const dashGeo = new THREE.PlaneGeometry(0.16, 3.2);
  dashGeo.rotateX(-Math.PI / 2);
  const dashMat = new THREE.MeshBasicMaterial({ color: 0xeae8df });
  const dashInst = new THREE.InstancedMesh(dashGeo, dashMat, 20);
  let li = 0;
  for (let z = -76; z <= 48; z += 7) {
    kDummy.position.set(0, 0.012, z);
    kDummy.updateMatrix();
    dashInst.setMatrixAt(li++, kDummy.matrix);
  }
  dashInst.count = li;
  scene.add(dashInst);

  // Instanced Bukit Bintang streetlamp poles and bulbs (2 draw calls).
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x9aa2ad,
    metalness: 0.7,
    roughness: 0.35,
  });
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffd58f });
  const poleInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.09, 0.12, 6.2, 8), steelMat, 6);
  const bulbInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.75, 0.14, 0.34), bulbMat, 6);
  let pi = 0;
  for (const lz of [4, -18, -40]) {
    for (const sx of [-1, 1]) {
      kDummy.position.set(sx * 8.8, 3.1, lz);
      kDummy.updateMatrix();
      poleInst.setMatrixAt(pi, kDummy.matrix);
      kDummy.position.set(sx * 7.8, 6.05, lz);
      kDummy.updateMatrix();
      bulbInst.setMatrixAt(pi, kDummy.matrix);
      pi++;
    }
  }
  scene.add(poleInst, bulbInst);

  // Warm dusk key, side fill, and cool cyan rim so bikes and FP cockpit read clearly.
  const keyFill = new THREE.PointLight(0xffcf88, 70, 42, 1.35);
  keyFill.position.set(2.8, 4.8, 6.5);
  scene.add(keyFill);

  const frontFill = new THREE.PointLight(0xffe0b2, 34, 24, 1.4);
  frontFill.position.set(-2.5, 2.8, 6.0);
  scene.add(frontFill);

  const rimFill = new THREE.PointLight(0x4fc3f7, 36, 32, 1.5);
  rimFill.position.set(-4.5, 3.5, -5.0);
  scene.add(rimFill);

  // Dusk KL skyline silhouette with lit window strips for depth instead of solid black slabs.
  const towerMat = new THREE.MeshStandardMaterial({ color: 0x1c2842, roughness: 0.72 });
  const glowMat = new THREE.MeshBasicMaterial({ color: 0x20d67a });
  const amberGlow = new THREE.MeshBasicMaterial({ color: 0xffb347 });
  const winMat = new THREE.MeshBasicMaterial({ color: 0xffdd99 });
  const towers: Array<[number, number, number, number, number]> = [
    [-26, -68, 12, 38, 12],
    [-10, -82, 15, 58, 15],
    [12, -76, 18, 46, 14],
    [32, -66, 12, 32, 12],
  ];
  const winGeo = new THREE.PlaneGeometry(1.1, 0.8);
  const winInst = new THREE.InstancedMesh(winGeo, winMat, 120);
  let wi = 0;
  for (const [x, z, w, h, d] of towers) {
    const t = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), towerMat);
    t.position.set(x, h * 0.5, z);
    scene.add(t);
    for (let row = 8; row < h - 4; row += 6) {
      for (let col = -w * 0.32; col <= w * 0.32; col += 3.2) {
        if ((Math.round(row + col + x) % 3) === 0 && wi < 120) {
          kDummy.position.set(x + col, row, z + d * 0.5 + 0.08);
          kDummy.updateMatrix();
          winInst.setMatrixAt(wi++, kDummy.matrix);
        }
      }
    }
  }
  winInst.count = wi;
  scene.add(winInst);
  const crownA = new THREE.Mesh(new THREE.BoxGeometry(10, 1.4, 10), glowMat);
  crownA.position.set(-10, 58.7, -82);
  scene.add(crownA);
  const crownB = new THREE.Mesh(new THREE.BoxGeometry(12, 1.2, 10), amberGlow);
  crownB.position.set(12, 46.6, -76);
  scene.add(crownB);
}

registerDemo('kapcai', (stage) => {
  const { scene, camera, renderer, quality, hour, rain } = stage;
  const params = new URLSearchParams(window.location.search);
  const fpMode = params.get('fp') === '1';

  const sky = createSky(scene, renderer, quality);
  sky.setHour(hour);
  sky.setRain(rain);
  sky.update(0, { x: 0, y: 0, z: 0 });

  buildDuskRoadStrip(scene, quality.shadows);

  if (fpMode) {
    // First-person cockpit demo looking straight down the dusk Bukit Bintang road.
    const rig = createHandlebars(quality);
    const cockpitLight = new THREE.PointLight(0xffdfb0, 1.8, 3.2, 1.4);
    cockpitLight.position.set(0.2, 0.25, 0.15);
    camera.add(cockpitLight);
    scene.add(camera);
    camera.add(rig.group);
    stage.setCam([0, 1.38, 10], [0, 1.24, -40], 64);

    const demoState: BikeState = {
      x: 0,
      y: 0,
      z: 10,
      vx: 0,
      vz: -30,
      heading: Math.PI,
      speed: 30,
      kmh: 108,
      rpm: 0.78,
      gear: 4,
      steer: 0.08,
      lean: 0.05,
      wheeliePitch: 0.04,
      wheelie: false,
      superman: true,
      wheelSpin: 0,
      throttle: 1,
      brake: 0,
      indicator: -1,
      crashed: false,
      crashTimer: 0,
      comboPoints: 320,
      comboTimer: 2,
      boostTimer: 0,
      grounded: true,
      onElevated: false,
    };

    rig.update(demoState, 2, 60);

    stage.onTick((dt, t) => {
      sky.update(dt, { x: 0, y: 0, z: 0 });
      demoState.kmh = 104 + Math.sin(t * 0.9) * 14;
      demoState.rpm = 0.68 + Math.sin(t * 0.9) * 0.16;
      demoState.wheelie = Math.sin(t * 0.6) > 0.55;
      demoState.superman = !demoState.wheelie;
      demoState.steer = Math.sin(t * 1.1) * 0.18;
      rig.update(demoState, 2, 60);
    });
    return;
  }

  // Showcase 4 side-by-side live kapcai poses facing +z with distinct liveries and exhausts.
  const setups: Array<{
    x: number;
    z: number;
    yaw: number;
    style: KapcaiStyle;
    lean: number;
    steer: number;
    wheelie: number;
    superman: number;
    throttle: number;
    brake: number;
    indicator: -1 | 0 | 1;
    speed: number;
  }> = [
    {
      x: -3.3,
      z: 0,
      yaw: 0.35,
      style: { paint: 0x4d82b8, rim: 0xd6dce6, sticker: 'none', exhaust: 'stock' },
      lean: 0,
      steer: 0,
      wheelie: 0,
      superman: 0,
      throttle: 0.2,
      brake: 0,
      indicator: 0,
      speed: 2,
    },
    {
      x: -1.1,
      z: 0.25,
      yaw: 0.42,
      style: { paint: 0x00a896, rim: 0xf4c430, sticker: 'racing', exhaust: 'racing' },
      lean: 0.68,
      steer: 0.52,
      wheelie: 0,
      superman: 0,
      throttle: 0.8,
      brake: 0,
      indicator: 1,
      speed: 24,
    },
    {
      x: 1.15,
      z: 0.15,
      yaw: 0.72,
      style: { paint: 0xd93829, rim: 0x1e222a, sticker: 'stripe', exhaust: 'open' },
      lean: 0,
      steer: 0,
      wheelie: 0.88,
      superman: 0,
      throttle: 1.0,
      brake: 0,
      indicator: -1,
      speed: 19,
    },
    {
      x: 3.35,
      z: -0.1,
      yaw: 1.08,
      style: { paint: 0x354154, rim: 0xff9f1c, sticker: 'flame', exhaust: 'racing' },
      lean: 0,
      steer: 0,
      wheelie: 0,
      superman: 1.0,
      throttle: 1.0,
      brake: 0,
      indicator: 0,
      speed: 38,
    },
  ];

  const bikes = setups.map((cfg) => {
    const model = createKapcaiModel(quality);
    model.setStyle(cfg.style);
    model.group.position.set(cfg.x, 0, cfg.z);
    model.group.rotation.y = cfg.yaw;
    scene.add(model.group);
    model.setPose({
      steer: cfg.steer,
      lean: cfg.lean,
      wheelie: cfg.wheelie,
      superman: cfg.superman,
      wheelSpin: 0,
      throttle: cfg.throttle,
      brake: cfg.brake,
      indicator: cfg.indicator,
      blink: true,
    });
    // Pre-warm exhaust smoke particles so static frame captures show puffs clearly.
    for (let i = 0; i < 20; i++) {
      model.updateParticles(0.03, cfg.speed, cfg.throttle, cfg.style.exhaust);
    }
    return { cfg, model };
  });

  // Frame all 4 poses cleanly on both desktop landscape and mobile portrait viewports.
  const portrait = window.innerHeight > window.innerWidth;
  if (portrait) {
    stage.setCam([0.35, 4.1, 19.2], [0.05, 0.78, 0.0], 56);
  } else {
    stage.setCam([0.85, 2.25, 7.65], [0.05, 0.82, 0.0], 44);
  }

  stage.onTick((dt, t) => {
    sky.update(dt, { x: 0, y: 0, z: 0 });
    const blink = Math.floor(t * 2.5) % 2 === 0;
    for (const { cfg, model } of bikes) {
      model.setPose({
        steer: cfg.steer,
        lean: cfg.lean,
        wheelie: cfg.wheelie,
        superman: cfg.superman,
        wheelSpin: (t * cfg.speed) / 0.285,
        throttle: cfg.throttle,
        brake: cfg.brake,
        indicator: cfg.indicator,
        blink,
      });
      model.updateParticles(dt, cfg.speed, cfg.throttle, cfg.style.exhaust);
    }
  });
});
