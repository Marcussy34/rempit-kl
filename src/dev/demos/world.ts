import { registerDemo } from '../gallery.ts';
import { buildGround } from '../../world/ground.ts';
import { loadCity } from '../../world/load.ts';
import { createSky } from '../../world/sky.ts';
import { createStream } from '../../world/stream.ts';
import { createWorld } from '../../world/world.ts';

registerDemo('world', async (stage) => {
  const { scene, camera, renderer, quality, hour, rain } = stage;

  const city = await loadCity('/world/city.bin');
  const world = createWorld(city);
  const sky = createSky(scene, renderer, quality);
  sky.setHour(hour);
  sky.setRain(rain);
  sky.update(0, { x: 0, y: 0, z: 0 });

  const ground = buildGround(scene, city, quality);
  const stream = createStream(
    scene,
    world,
    quality,
    undefined,
    '/world/blocks.bin',
    ground.materials,
  );

  // Wait for the Bukit Bintang core ring before signaling gallery readiness.
  await stream.ready;
  stream.update(0, 0);

  // Elevated establishing view over Bukit Bintang crossing looking northwest toward Bukit Nanas.
  stage.setCam([135, 130, 155], [-55, 8, -75], 50);

  stage.onTick((dt) => {
    sky.update(dt, { x: camera.position.x, y: camera.position.y - 12, z: camera.position.z });
    stream.update(camera.position.x, camera.position.z);
  });
});
