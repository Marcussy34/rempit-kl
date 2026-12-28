import * as THREE from 'three';
import { registerDemo } from '../gallery.ts';
import { buildGround } from '../../world/ground.ts';
import { loadCity } from '../../world/load.ts';
import { createSky } from '../../world/sky.ts';
import { attachFullWorld } from '../../world/stream.ts';
import { createWorld } from '../../world/world.ts';

registerDemo('skyline', async (stage) => {
  const { scene, camera, renderer, quality, hour, rain } = stage;

  const city = await loadCity('/world/city.bin');
  const world = createWorld(city);
  const sky = createSky(scene, renderer, quality);
  sky.setHour(hour);
  sky.setRain(rain);
  sky.update(0, { x: -120, y: 120, z: -1500 });

  const ground = buildGround(scene, city, quality);
  const fullWorld = await attachFullWorld(scene, world, city, quality, ground.materials);

  await fullWorld.stream.ready;
  // Extend far clip so Merdeka 118 and Exchange 106 remain crisp behind Petronas and KL Tower.
  camera.far = 4800;
  camera.updateProjectionMatrix();

  // Elevated panorama separating Saloma Link (left), Menara KL + Merdeka 118 (mid-left),
  // Petronas Twin Towers (center-right), and TRX Exchange 106 (right).
  stage.setCam([-120, 260, -1920], [-80, 125, -450], 60);
  fullWorld.update(-120, -1500, 0);
  // Wait cleanly for chunks around the skyline foreground instead of using a fixed sleep.
  await fullWorld.stream.waitForRing(-1, -5, 2);
  fullWorld.update(-120, -1500, 0.016);

  if (scene.fog instanceof THREE.FogExp2) {
    scene.fog.density = Math.min(scene.fog.density, 0.00032);
  }

  stage.onTick((dt) => {
    sky.update(dt, { x: camera.position.x, y: Math.max(0, camera.position.y - 60), z: camera.position.z });
    // Keep distant mega-talls legible in the golden KL dusk haze.
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.density = Math.min(scene.fog.density, 0.00032);
    }
    fullWorld.update(camera.position.x, camera.position.z, dt);
  });
});
