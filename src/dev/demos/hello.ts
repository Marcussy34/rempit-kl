import * as THREE from 'three';
import { G } from '../../core/shared.ts';
import { registerDemo } from '../gallery.ts';

function makeRoadSignTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#0e6a41';
    ctx.fillRect(0, 0, 512, 256);
    ctx.strokeStyle = '#f4f7f5';
    ctx.lineWidth = 10;
    ctx.strokeRect(12, 12, 488, 232);

    ctx.fillStyle = '#f9c74f';
    ctx.font = 'bold 34px system-ui, sans-serif';
    ctx.fillText('JALAN BUKIT BINTANG', 38, 68);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 42px system-ui, sans-serif';
    ctx.fillText('KLCC  ↑', 38, 134);
    ctx.fillText('JALAN ALOR  ←', 38, 196);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSkyDome(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(280, 24, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uNight: G.uNight,
      uSunDir: G.uSunDir,
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uNight;
      uniform vec3 uSunDir;
      varying vec3 vWorldDir;
      void main() {
        vec3 d = normalize(vWorldDir);
        float h = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 dayTop = vec3(0.16, 0.42, 0.78);
        vec3 dayHorizon = vec3(0.95, 0.62, 0.36);
        vec3 nightTop = vec3(0.03, 0.06, 0.14);
        vec3 nightHorizon = vec3(0.12, 0.13, 0.25);

        vec3 top = mix(dayTop, nightTop, uNight);
        vec3 horizon = mix(dayHorizon, nightHorizon, uNight);
        vec3 col = mix(horizon, top, smoothstep(0.45, 0.95, h));

        float sunGlow = pow(max(dot(d, normalize(vec3(uSunDir.x, max(0.05, uSunDir.y), uSunDir.z))), 0.0), 10.0);
        col += vec3(1.0, 0.56, 0.22) * sunGlow * (1.0 - 0.55 * uNight) * 0.65;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

registerDemo('hello', (stage) => {
  const { scene, quality } = stage;

  scene.fog = new THREE.FogExp2(G.uNight.value > 0.7 ? 0x13192c : 0x5c4c63, 0.008);
  scene.add(createSkyDome());

  const hemi = new THREE.HemisphereLight(0xaac8ff, 0x3b2f2a, 0.9);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xffb878, 2.2);
  sun.position.copy(G.uSunDir.value).multiplyScalar(32);
  sun.position.y = Math.max(sun.position.y, 12);
  sun.castShadow = quality.shadows;
  sun.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
  sun.shadow.camera.near = 2;
  sun.shadow.camera.far = 80;
  sun.shadow.camera.left = -20;
  sun.shadow.camera.right = 20;
  sun.shadow.camera.top = 20;
  sun.shadow.camera.bottom = -20;
  sun.shadow.bias = -0.0005;
  scene.add(sun);

  // Asphalt road strip centered on y = 0, facing +z.
  const wet = G.uWet.value;
  const roadMat = new THREE.MeshStandardMaterial({
    color: 0x262930,
    roughness: Math.max(0.22, 0.85 - wet * 0.55),
    metalness: 0.08 + wet * 0.2,
  });
  const road = new THREE.Mesh(new THREE.PlaneGeometry(14, 90), roadMat);
  road.rotation.x = -Math.PI / 2;
  road.receiveShadow = true;
  scene.add(road);

  // Ground apron so the horizon never exposes an empty void.
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(240, 240),
    new THREE.MeshStandardMaterial({ color: 0x2e3138, roughness: 0.92 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.03;
  ground.receiveShadow = true;
  scene.add(ground);

  // Sidewalk curb slabs on both sides.
  const walkMat = new THREE.MeshStandardMaterial({ color: 0x8a8780, roughness: 0.82 });
  for (const side of [-1, 1]) {
    const walk = new THREE.Mesh(new THREE.BoxGeometry(5, 0.18, 90), walkMat);
    walk.position.set(side * 9.5, 0.09, 0);
    walk.receiveShadow = true;
    scene.add(walk);
  }

  // Left-hand Malaysian dashed white lane markings.
  const dashGeo = new THREE.PlaneGeometry(0.18, 3.2);
  const dashMat = new THREE.MeshBasicMaterial({ color: 0xf0eee6 });
  for (let z = -32; z <= 32; z += 7) {
    const dash = new THREE.Mesh(dashGeo, dashMat);
    dash.rotation.x = -Math.PI / 2;
    dash.position.set(0, 0.015, z);
    scene.add(dash);
  }

  // Yellow Malaysian kerb stripes near the road marker.
  const stripeGeo = new THREE.BoxGeometry(0.28, 0.2, 1.4);
  const yellowMat = new THREE.MeshStandardMaterial({ color: 0xf4b41a, roughness: 0.6 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1d1f24, roughness: 0.7 });
  for (let i = -4; i <= 4; i++) {
    const mat = i % 2 === 0 ? yellowMat : darkMat;
    const kerbL = new THREE.Mesh(stripeGeo, mat);
    kerbL.position.set(-7.05, 0.1, i * 1.4);
    kerbL.receiveShadow = true;
    scene.add(kerbL);
    const kerbR = new THREE.Mesh(stripeGeo, mat);
    kerbR.position.set(7.05, 0.1, i * 1.4);
    kerbR.receiveShadow = true;
    scene.add(kerbR);
  }

  // Malaysian green road marker gantry sign.
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x9aa2ad, metalness: 0.7, roughness: 0.35 });
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 5.4, 12), steelMat);
  pole.position.set(-5.6, 2.7, -1.2);
  pole.castShadow = true;
  scene.add(pole);

  const arm = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.16, 0.16), steelMat);
  arm.position.set(-2.9, 4.9, -1.2);
  arm.castShadow = true;
  scene.add(arm);

  const signTex = makeRoadSignTexture();
  const signFaceMat = new THREE.MeshStandardMaterial({
    map: signTex,
    emissive: 0x0e6a41,
    emissiveMap: signTex,
    emissiveIntensity: 0.35 + G.uNight.value * 0.45,
    roughness: 0.45,
  });
  const signBoard = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.2, 0.14), [
    steelMat,
    steelMat,
    steelMat,
    steelMat,
    signFaceMat,
    steelMat,
  ]);
  signBoard.position.set(-2.1, 4.35, -1.08);
  signBoard.castShadow = true;
  scene.add(signBoard);

  // Warm streetlamp casting shadows across the asphalt.
  const lampPole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.13, 6.4, 10), steelMat);
  lampPole.position.set(6.2, 3.2, 0.8);
  lampPole.castShadow = true;
  scene.add(lampPole);

  const lampHead = new THREE.Mesh(
    new THREE.BoxGeometry(0.85, 0.18, 0.42),
    new THREE.MeshStandardMaterial({ color: 0x22262e, emissive: 0xffd28a, emissiveIntensity: 1.5 }),
  );
  lampHead.position.set(5.45, 6.25, 0.8);
  scene.add(lampHead);

  const lampLight = new THREE.PointLight(0xffcb80, 38, 28, 2);
  lampLight.position.set(5.4, 6.0, 0.8);
  scene.add(lampLight);

  // Pulsing amber hazard beacon cone on the kerb.
  const cone = new THREE.Mesh(
    new THREE.ConeGeometry(0.32, 0.9, 12),
    new THREE.MeshStandardMaterial({ color: 0xff6b1a, roughness: 0.55 }),
  );
  cone.position.set(2.8, 0.45, 2.4);
  cone.castShadow = true;
  scene.add(cone);

  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xffcc44,
    emissive: 0xffa600,
    emissiveIntensity: 1.2,
    roughness: 0.25,
  });
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.14, 14, 10), beaconMat);
  beacon.position.set(2.8, 1.0, 2.4);
  scene.add(beacon);

  // Distant KL dusk skyline blocks to verify fog and depth cues.
  const blockMat = new THREE.MeshStandardMaterial({ color: 0x1e273a, roughness: 0.75 });
  const accentMat = new THREE.MeshStandardMaterial({
    color: 0x20d67a,
    emissive: 0x19b868,
    emissiveIntensity: 0.9,
    roughness: 0.3,
  });
  const towers: Array<[number, number, number, number, number]> = [
    [-22, -46, 12, 34, 12],
    [-6, -58, 14, 48, 14],
    [16, -52, 16, 38, 12],
    [32, -44, 10, 26, 10],
  ];
  for (const [x, z, w, h, d] of towers) {
    const tower = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), blockMat);
    tower.position.set(x, h / 2, z);
    scene.add(tower);
  }
  const greenCrown = new THREE.Mesh(new THREE.BoxGeometry(10, 1.4, 10), accentMat);
  greenCrown.position.set(-6, 48.7, -58);
  scene.add(greenCrown);

  stage.onTick((_dt, t) => {
    beaconMat.emissiveIntensity = 0.7 + 1.1 * (0.5 + 0.5 * Math.sin(t * 5.2));
    signFaceMat.emissiveIntensity = 0.35 + G.uNight.value * 0.45 + 0.08 * Math.sin(t * 2.1);
  });

  stage.setCam([5.5, 3.6, 11.2], [-0.4, 2.3, -1.0], 48);
});
