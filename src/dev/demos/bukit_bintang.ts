import { registerDemo } from '../gallery.ts';
import { buildGround } from '../../world/ground.ts';
import { loadCity } from '../../world/load.ts';
import { createSky } from '../../world/sky.ts';
import { attachFullWorld } from '../../world/stream.ts';
import { createWorld } from '../../world/world.ts';

registerDemo('bukit_bintang', async (stage) => {
  const { scene, camera, renderer, quality, hour, rain } = stage;

  const city = await loadCity('/world/city.bin');
  const world = createWorld(city);
  const sky = createSky(scene, renderer, quality);
  sky.setHour(hour);
  sky.setRain(rain);
  sky.update(0, { x: 0, y: 0, z: 0 });

  const ground = buildGround(scene, city, quality);
  const fullWorld = await attachFullWorld(scene, world, city, quality, ground.materials);

  await fullWorld.stream.ready;
  fullWorld.update(0, 0, 0);

  // Unobstructed Bukit Bintang crossing view framing yellow box, Cube 10, LED billboards, and Monorail train.
  stage.setCam([-28, 7.6, 8], [32, 13, 18], 60);

  stage.onTick((dt, elapsed) => {
    sky.update(dt, { x: camera.position.x, y: camera.position.y - 8, z: camera.position.z });
    fullWorld.update(camera.position.x, camera.position.z, dt, elapsed);
  });
});
