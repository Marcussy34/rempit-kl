import * as THREE from 'three';
import { createHandlebars, type HandlebarRig } from '../actors/handlebars.ts';
import { clamp, damp } from '../core/shared.ts';
import type { BikeState, CameraMode, QualityConfig, Vec3, WorldApi } from '../core/types.ts';
import type { KapcaiModel } from '../actors/kapcai.ts';

export interface CameraHost {
  scene?: THREE.Scene;
  quality: QualityConfig;
  bike?: BikeState;
  bikeModel?: KapcaiModel;
  playerPos?: Vec3;
  world?: WorldApi;
  heat?: number;
  speedLimit?: number;
}

export interface CameraController {
  camera: THREE.PerspectiveCamera;
  mode: CameraMode;
  setMode(m: CameraMode): void;
  cycleMode(): CameraMode;
  shake(amount: number): void;
  setPhotoOrbit(yawDelta: number, pitchDelta: number, distDelta?: number): void;
  update(dt: number): void;
  dispose(): void;
}

const MODE_ORDER: readonly CameraMode[] = ['chase', 'firstperson', 'photo'];

// Manages chase, first-person handlebar cockpit, and photo orbit cameras.
export function createCamera(
  g: CameraHost,
  existingCamera?: THREE.PerspectiveCamera,
): CameraController {
  const aspect =
    typeof window !== 'undefined'
      ? window.innerWidth / Math.max(1, window.innerHeight)
      : 16 / 9;
  const camera =
    existingCamera ??
    new THREE.PerspectiveCamera(58, aspect, 0.1, g.quality.drawDist + 400);

  let mode: CameraMode = 'chase';
  let shakeMag = 0;
  let shakeClock = 0;
  let currentFov = 58;
  let currentRoll = 0;

  let photoYaw = 0.65;
  let photoPitch = 0.28;
  let photoDist = 4.6;

  let handlebars: HandlebarRig | null = null;
  let chaseInitialized = false;
  const camPos = new THREE.Vector3(0, 2.2, -5);
  const targetPos = new THREE.Vector3(0, 1.1, 2);
  const desiredPos = new THREE.Vector3();
  const desiredLook = new THREE.Vector3();
  const upVec = new THREE.Vector3(0, 1, 0);
  const fwdVec = new THREE.Vector3();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');

  function ensureHandlebars(): HandlebarRig {
    if (!handlebars) {
      handlebars = createHandlebars(g.quality);
      camera.add(handlebars.group);
    }
    return handlebars;
  }

  function applyVisibility(): void {
    const isFP = mode === 'firstperson';
    if (g.bikeModel) {
      const rider = g.bikeModel.group.getObjectByName('kapcai-rider');
      if (rider) rider.visible = !isFP;
      const cockpit = g.bikeModel.group.getObjectByName('kapcai-cockpit');
      if (cockpit) cockpit.visible = !isFP;
    }
    if (isFP) {
      ensureHandlebars().group.visible = true;
      if (!camera.parent && g.scene) {
        g.scene.add(camera);
      }
    } else if (handlebars) {
      handlebars.group.visible = false;
    }
  }

  function setMode(m: CameraMode): void {
    if (mode === m) return;
    mode = m;
    if (mode === 'photo' && g.bike) {
      photoYaw = g.bike.heading + 0.68;
    }
    applyVisibility();
  }

  function cycleMode(): CameraMode {
    const idx = MODE_ORDER.indexOf(mode);
    const next = MODE_ORDER[(idx + 1) % MODE_ORDER.length];
    setMode(next);
    return mode;
  }

  function shake(amount: number): void {
    shakeMag = clamp(Math.max(shakeMag, amount), 0, 1.2);
  }

  function setPhotoOrbit(yawDelta: number, pitchDelta: number, distDelta = 0): void {
    photoYaw += yawDelta;
    photoPitch = clamp(photoPitch + pitchDelta, 0.06, 1.22);
    photoDist = clamp(photoDist + distDelta, 2.2, 16.0);
  }

  function update(rawDt: number): void {
    const dt = clamp(rawDt, 0, 0.08);
    shakeClock += dt;
    shakeMag = damp(shakeMag, 0, 6.5, dt);

    const shakeX = shakeMag > 0.002 ? Math.sin(shakeClock * 43) * shakeMag * 0.14 : 0;
    const shakeY = shakeMag > 0.002 ? Math.cos(shakeClock * 57) * shakeMag * 0.12 : 0;

    const bike = g.bike;
    const px = bike ? bike.x : (g.playerPos?.x ?? 0);
    const py = bike ? bike.y : (g.playerPos?.y ?? 0);
    const pz = bike ? bike.z : (g.playerPos?.z ?? 0);
    const heading = bike ? bike.heading : 0;
    const kmh = bike ? bike.kmh : 0;
    const lean = bike ? bike.lean : 0;
    const wheeliePitch = bike ? bike.wheeliePitch : 0;
    const superman = bike ? bike.superman : false;

    const sinH = Math.sin(heading);
    const cosH = Math.cos(heading);
    const leftX = cosH;
    const leftZ = -sinH;

    if (mode === 'chase') {
      const speedFrac = clamp(kmh / 140, 0, 1);
      const backDist = 4.25 + speedFrac * 0.9 + (superman ? 0.45 : 0);
      const height = 1.92 + wheeliePitch * 0.28 - (superman ? 0.18 : 0);
      const lookY = 1.25 + wheeliePitch * 0.45;

      desiredPos.set(
        px - sinH * backDist + leftX * (lean * 0.22),
        py + height,
        pz - cosH * backDist + leftZ * (lean * 0.22),
      );
      desiredLook.set(px + sinH * 3.6, py + lookY, pz + cosH * 3.6);

      // Snap immediately on first chase frame or long teleports so the camera never swoops through towers.
      if (!chaseInitialized || camPos.distanceToSquared(desiredPos) > 900) {
        camPos.copy(desiredPos);
        targetPos.copy(desiredLook);
        chaseInitialized = true;
      } else {
        camPos.x = damp(camPos.x, desiredPos.x, 8.5, dt);
        camPos.y = damp(camPos.y, desiredPos.y, 7.5, dt);
        camPos.z = damp(camPos.z, desiredPos.z, 8.5, dt);
        targetPos.x = damp(targetPos.x, desiredLook.x, 12, dt);
        targetPos.y = damp(targetPos.y, desiredLook.y, 12, dt);
        targetPos.z = damp(targetPos.z, desiredLook.z, 12, dt);
      }

      if (g.world) {
        const minY = g.world.groundY(camPos.x, camPos.z, camPos.y) + 0.45;
        if (camPos.y < minY) camPos.y = minY;
      }

      const targetFov = 58 + speedFrac * 14;
      currentFov = damp(currentFov, targetFov, 6, dt);
      camera.fov = currentFov;
      camera.updateProjectionMatrix();

      camera.position.set(camPos.x + shakeX, camPos.y + shakeY, camPos.z);
      camera.up.copy(upVec);
      camera.lookAt(targetPos);

      currentRoll = damp(currentRoll, -lean * 0.085, 8, dt);
      camera.rotateZ(currentRoll);
    } else if (mode === 'firstperson') {
      const eyeFwd = superman ? 0.24 : -0.02;
      const eyeH = superman ? 1.18 : 1.38 + wheeliePitch * 0.14;
      const eyeLat = -lean * 0.08;

      camera.position.set(
        px + sinH * eyeFwd + leftX * eyeLat + shakeX * 0.5,
        py + eyeH + shakeY * 0.5,
        pz + cosH * eyeFwd + leftZ * eyeLat,
      );

      // Camera looks down its local -z; align -z to bike forward (+sinH, 0, +cosH).
      fwdVec.set(sinH, 0, cosH);
      const yawToBikeFwd = Math.atan2(-fwdVec.x, -fwdVec.z);
      currentRoll = damp(currentRoll, -lean * 0.22, 10, dt);
      euler.set(wheeliePitch * 0.55 - 0.06, yawToBikeFwd, currentRoll, 'YXZ');
      camera.quaternion.setFromEuler(euler);

      const targetFov = 64 + clamp(kmh / 140, 0, 1) * 14;
      currentFov = damp(currentFov, targetFov, 6, dt);
      camera.fov = currentFov;
      camera.updateProjectionMatrix();

      if (bike) {
        ensureHandlebars().update(bike, g.heat ?? 0, g.speedLimit ?? 60);
      }
    } else {
      const horiz = Math.cos(photoPitch) * photoDist;
      const ox = px + Math.sin(photoYaw) * horiz;
      const oz = pz + Math.cos(photoYaw) * horiz;
      let oy = py + 0.95 + Math.sin(photoPitch) * photoDist;
      if (g.world) {
        oy = Math.max(oy, g.world.groundY(ox, oz, oy) + 0.35);
      }
      camera.position.set(ox + shakeX * 0.3, oy + shakeY * 0.3, oz);
      camera.up.copy(upVec);
      camera.lookAt(px, py + 0.95, pz);
      currentFov = damp(currentFov, 50, 6, dt);
      camera.fov = currentFov;
      camera.updateProjectionMatrix();
    }
  }

  function dispose(): void {
    if (handlebars) {
      camera.remove(handlebars.group);
      handlebars.dispose();
      handlebars = null;
    }
  }

  applyVisibility();

  return {
    camera,
    get mode() {
      return mode;
    },
    setMode,
    cycleMode,
    shake,
    setPhotoOrbit,
    update,
    dispose,
  };
}
