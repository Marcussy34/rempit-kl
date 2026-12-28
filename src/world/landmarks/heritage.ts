import * as THREE from 'three';
import { G } from '../../core/shared.ts';
import type { LandmarkAnchor, QualityConfig } from '../../core/types.ts';
import type { LandmarkBuildResult } from './petronas.ts';

function makePlaqueTex(bg: string, fg: string, accent: string, title: string, sub: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 144;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 8;
    ctx.strokeRect(6, 6, c.width - 12, c.height - 12);
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 48px sans-serif';
    ctx.fillText(title, 256, 56, 470);
    ctx.fillStyle = accent;
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText(sub, 256, 108, 460);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Dataran Merdeka: green Padang lawn, 95 m flagpole, and Sultan Abdul Samad Moorish clock tower facade.
export function buildDataranMerdeka(anchor: LandmarkAnchor, _quality: QualityConfig): LandmarkBuildResult {
  const group = new THREE.Group();
  group.name = 'landmark-dataran-merdeka';
  group.position.set(anchor.x, 0, anchor.z);

  const brickMat = new THREE.MeshStandardMaterial({
    color: 0xa64a38,
    emissive: 0x5c2618,
    emissiveIntensity: 0.14,
    roughness: 0.78,
    metalness: 0.05,
  });
  const creamMat = new THREE.MeshStandardMaterial({
    color: 0xe6dcc8,
    roughness: 0.74,
    metalness: 0.04,
  });
  const copperMat = new THREE.MeshStandardMaterial({
    color: 0x45806f,
    emissive: 0x1e4238,
    emissiveIntensity: 0.25,
    roughness: 0.34,
    metalness: 0.72,
  });
  const archVoidMat = new THREE.MeshStandardMaterial({
    color: 0x2a1d19,
    emissive: 0xffba5c,
    emissiveIntensity: 0.45,
    roughness: 0.8,
  });
  const clockMat = new THREE.MeshBasicMaterial({ color: 0xfff0b8 });
  const padangMat = new THREE.MeshStandardMaterial({ color: 0x2e6a32, roughness: 0.92 });
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xf4f4f2, roughness: 0.35, metalness: 0.65 });

  // Stylized waving Malaysian-inspired pennant flag shader driven by G.uTime & G.uWind.
  const flagMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uTime: G.uTime,
      uWind: G.uWind,
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uWind;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 p = position;
        float amp = (0.35 + uWind * 1.1) * uv.x;
        p.z += sin(uv.x * 8.0 - uTime * 4.5) * amp;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        float stripe = step(0.5, fract(vUv.y * 7.0));
        vec3 col = mix(vec3(0.85, 0.85, 0.86), vec3(0.75, 0.08, 0.12), stripe);
        if (vUv.x < 0.45 && vUv.y > 0.45) {
          col = vec3(0.05, 0.14, 0.52);
          float d = length((vUv - vec2(0.22, 0.72)) * vec2(1.0, 1.3));
          if (d < 0.11) col = vec3(0.95, 0.78, 0.14);
        }
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  // Historic green Padang lawn framing Dataran Merdeka.
  const padang = new THREE.Mesh(new THREE.PlaneGeometry(118, 84), padangMat);
  padang.rotation.x = -Math.PI * 0.5;
  padang.position.set(-14, 0.05, 0);
  group.add(padang);

  // Iconic 95 m white flagpole on southern edge of Padang.
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.72, 95, 8), poleMat);
  pole.position.set(-48, 47.5, 22);
  group.add(pole);

  const flag = new THREE.Mesh(new THREE.PlaneGeometry(16, 8.5, 10, 2), flagMat);
  flag.position.set(-40, 89.5, 22);
  flag.userData.dynamic = true;
  group.add(flag);

  // Sultan Abdul Samad Building flanking east edge of Padang (facing west onto Dataran).
  const facadeX = 48;
  const mainWing = new THREE.Mesh(new THREE.BoxGeometry(16, 17, 118), brickMat);
  mainWing.position.set(facadeX, 8.5, 0);
  group.add(mainWing);

  // Horizontal cream limestone Moorish banding across facade.
  for (const by of [6.5, 12.2, 16.5]) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(16.6, 1.2, 119), creamMat);
    band.position.set(facadeX, by, 0);
    group.add(band);
  }

  // Arched recessed galleries along ground & upper colonnades.
  for (let i = -5; i <= 5; i++) {
    if (i === 0) continue;
    const arch = new THREE.Mesh(new THREE.BoxGeometry(1.0, 9.5, 5.2), archVoidMat);
    arch.position.set(facadeX - 7.9, 6.2, i * 9.8);
    group.add(arch);
  }

  // Central ornate 41 m Clock Tower with glowing clock dials & copper onion dome.
  const clockTower = new THREE.Mesh(new THREE.BoxGeometry(13, 38, 13), brickMat);
  clockTower.position.set(facadeX - 1.5, 19, 0);
  group.add(clockTower);

  const dial = new THREE.Mesh(new THREE.CircleGeometry(3.2, 16), clockMat);
  dial.position.set(facadeX - 8.2, 31, 0);
  dial.rotation.y = -Math.PI * 0.5;
  group.add(dial);

  const centerDome = new THREE.Mesh(new THREE.SphereGeometry(5.6, 14, 10), copperMat);
  centerDome.scale.set(1.0, 1.28, 1.0);
  centerDome.position.set(facadeX - 1.5, 42.5, 0);
  const centerSpire = new THREE.Mesh(new THREE.ConeGeometry(1.4, 8, 8), copperMat);
  centerSpire.position.set(facadeX - 1.5, 51, 0);
  group.add(centerDome, centerSpire);

  // Twin flanking spiral stair towers topped with oxidized copper domes.
  for (const side of [-1, 1]) {
    const t = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.6, 26, 12), brickMat);
    t.position.set(facadeX - 2.5, 13, side * 52);
    const d = new THREE.Mesh(new THREE.SphereGeometry(4.8, 12, 10), copperMat);
    d.scale.set(1.0, 1.2, 1.0);
    d.position.set(facadeX - 2.5, 29, side * 52);
    group.add(t, d);
  }

  function update(_dt: number): void {
    const n = G.uNight.value;
    brickMat.emissiveIntensity = 0.08 + n * 0.34;
    archVoidMat.emissiveIntensity = 0.25 + n * 0.85;
  }

  function dispose(): void {
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    brickMat.dispose();
    creamMat.dispose();
    copperMat.dispose();
    archVoidMat.dispose();
    clockMat.dispose();
    padangMat.dispose();
    poleMat.dispose();
    flagMat.dispose();
  }

  return { group, update, dispose };
}

// Petaling Street ornate red-and-gold Chinatown gateway arch with emerald eaves & glowing lanterns.
export function buildPetalingStreet(anchor: LandmarkAnchor, _quality: QualityConfig): LandmarkBuildResult {
  const group = new THREE.Group();
  group.name = 'landmark-petaling-street';
  group.position.set(anchor.x, 0, anchor.z);
  group.rotation.y = 0.42;

  const redMat = new THREE.MeshStandardMaterial({
    color: 0xc21e28,
    emissive: 0x6b0b12,
    emissiveIntensity: 0.32,
    roughness: 0.42,
  });
  const jadeMat = new THREE.MeshStandardMaterial({ color: 0x1e6b4f, roughness: 0.45, metalness: 0.2 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xffc83b, emissive: 0xb87a08, emissiveIntensity: 0.36, roughness: 0.32, metalness: 0.72 });
  const lanternMat = new THREE.MeshBasicMaterial({ color: 0xff3b1f });
  const plaqueTex = makePlaqueTex('#7d0d14', '#ffe766', '#ffb703', 'JALAN PETALING', 'CHINATOWN KL');
  const plaqueMat = new THREE.MeshBasicMaterial({ map: plaqueTex, side: THREE.DoubleSide });

  for (const side of [-1, 1]) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.65, 10.5, 10), redMat);
    col.position.set(side * 6.8, 5.25, 0);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.7, 2.8), jadeMat);
    roof.position.set(side * 6.8, 10.8, 0);
    group.add(col, roof);
  }

  const lintel = new THREE.Mesh(new THREE.BoxGeometry(16.6, 1.3, 1.3), redMat);
  lintel.position.set(0, 9.2, 0);
  const topRoof = new THREE.Mesh(new THREE.BoxGeometry(19.2, 1.1, 3.8), jadeMat);
  topRoof.position.set(0, 12.2, 0);
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(19.6, 0.5, 0.6), goldMat);
  ridge.position.set(0, 12.95, 0);
  group.add(lintel, topRoof, ridge);

  const plaque = new THREE.Mesh(new THREE.PlaneGeometry(8.6, 2.45), plaqueMat);
  plaque.position.set(0, 9.15, 0.72);
  const plaqueBack = plaque.clone();
  plaqueBack.position.z = -0.72;
  plaqueBack.rotation.y = Math.PI;
  group.add(plaque, plaqueBack);

  const lGeo = new THREE.SphereGeometry(0.52, 8, 8);
  for (let i = -4; i <= 4; i++) {
    const l = new THREE.Mesh(lGeo, lanternMat);
    l.scale.set(1, 1.25, 1);
    l.position.set(i * 1.45, 7.6, 0.2);
    group.add(l);
  }

  function dispose(): void {
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    redMat.dispose();
    jadeMat.dispose();
    goldMat.dispose();
    lanternMat.dispose();
    plaqueMat.dispose();
    plaqueTex.dispose();
  }

  return { group, dispose };
}

// Saloma Link: iconic overlapping curved diamond Sirih Junjung LED pedestrian bridge toward KLCC.
export function buildSalomaLink(anchor: LandmarkAnchor, _quality: QualityConfig): LandmarkBuildResult {
  const group = new THREE.Group();
  group.name = 'landmark-saloma-link';
  group.position.set(anchor.x, 0, anchor.z);
  // Orient span diagonally from Kampung Baru (-x, -z) toward Petronas Twin Towers (+x, +z).
  group.rotation.y = Math.atan2(522, 100);

  const deckMat = new THREE.MeshStandardMaterial({ color: 0x3b414c, roughness: 0.75, metalness: 0.2 });
  const pierMat = new THREE.MeshStandardMaterial({ color: 0x7e828a, roughness: 0.88 });
  const ledRibMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uTime: G.uTime,
      uNight: G.uNight,
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocal;
      void main() {
        vLocal = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uNight;
      varying vec3 vLocal;
      void main() {
        // Shimmering KL rainbow-magenta-cyan-gold LED wave sweeping along Saloma Link arches.
        float p = fract(vLocal.z * 0.025 - uTime * 0.22 + vLocal.y * 0.04);
        vec3 c1 = vec3(1.0, 0.14, 0.56);
        vec3 c2 = vec3(0.08, 0.88, 1.0);
        vec3 c3 = vec3(1.0, 0.74, 0.12);
        vec3 col = p < 0.33
          ? mix(c1, c2, p * 3.0)
          : p < 0.66
            ? mix(c2, c3, (p - 0.33) * 3.0)
            : mix(c3, c1, (p - 0.66) * 3.0);
        float diamond = 0.78 + 0.22 * sin(vLocal.y * 3.2 + vLocal.z * 1.4);
        col *= diamond * mix(1.0, 2.2, uNight);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const spanLen = 78;
  const deckY = 8.4;

  // Walkway deck suspended above highway & Klang River corridor.
  const deck = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.9, spanLen), deckMat);
  deck.position.set(0, deckY, 0);
  group.add(deck);

  // Two sculptural concrete approach piers anchored firmly to ground.
  for (const pz of [-spanLen * 0.44, spanLen * 0.44]) {
    const pier = new THREE.Mesh(new THREE.BoxGeometry(7.0, deckY + 0.8, 3.8), pierMat);
    pier.position.set(0, (deckY - 0.8) * 0.5, pz);
    group.add(pier);
  }

  // 11 overlapping sculptural triangular Sirih Junjung LED ribs wrapping over the walkway.
  const ribCount = 11;
  const ribGeo = new THREE.TorusGeometry(6.8, 0.48, 6, 4, Math.PI * 1.12);
  ribGeo.rotateZ(Math.PI * 0.44);
  for (let i = 0; i < ribCount; i++) {
    const t = i / (ribCount - 1) - 0.5;
    const rib = new THREE.Mesh(ribGeo, ledRibMat);
    rib.position.set(0, deckY + 1.8 + Math.cos(t * Math.PI) * 1.4, t * (spanLen - 10));
    rib.scale.set(0.86, 1.32, 1.18);
    rib.rotation.x = t * 0.24;
    group.add(rib);
  }

  // Glowing side glass balustrade rails along walkway deck.
  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.25, 1.25, spanLen - 2), ledRibMat);
    rail.position.set(side * 3.1, deckY + 1.05, 0);
    group.add(rail);
  }

  function dispose(): void {
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    deckMat.dispose();
    pierMat.dispose();
    ledRibMat.dispose();
  }

  return { group, dispose };
}
