import './ui/style.css';
import * as THREE from 'three';
import { createAudio } from './audio/audio.ts';
import { EventBus } from './core/events.ts';
import { createInput } from './core/input.ts';
import { QUALITY, clamp } from './core/shared.ts';
import type {
  BikeState,
  CameraMode,
  DistrictId,
  GameMode,
  HudState,
  Lang,
  QualityTier,
  Vec3,
} from './core/types.ts';
import { createBike } from './game/bike.ts';
import { createCamera } from './game/camera.ts';
import { createFoot } from './game/foot.ts';
import { createJobs } from './game/jobs.ts';
import { createLaw } from './game/law.ts';
import { pickLine } from './game/lines.ts';
import { createPeds } from './game/peds.ts';
import { hasSavedState, loadSave, persistSave } from './game/save.ts';
import { createTraffic } from './game/traffic.ts';
import { createHud } from './ui/hud.ts';
import { t } from './ui/i18n.ts';
import { createMenus } from './ui/menus.ts';
import { createTouchControls } from './ui/touch.ts';
import { buildGround } from './world/ground.ts';
import { loadCity } from './world/load.ts';
import { createPostPipeline } from './world/post.ts';
import { createSky } from './world/sky.ts';
import { attachFullWorld } from './world/stream.ts';
import { createWorld } from './world/world.ts';

interface WindowGameApi {
  ready: boolean;
  mode: GameMode;
  teleport(x: number, z: number, heading?: number, y?: number): void;
  sim(seconds: number, stepFn?: (t: number, g: WindowGameApi) => void): void;
  stats(): {
    drawCalls: number;
    triangles: number;
    fps: number;
    chunkCount: number;
    cars: number;
    peds: number;
    heat: number;
    cash: number;
    kmh: number;
    mode: GameMode;
  };
  setHour(h: number): void;
  setRain(r: number): void;
  setLang(l: Lang): void;
  setMode(m: GameMode): void;
  setView(v: CameraMode): void;
  startRide(): void;
  openBengkel(): void;
  dismount(): boolean;
  recallBike(): boolean;
  startSprint(): boolean;
  startTapau(): boolean;
  snapPhoto(): unknown;
  addHeat(n: number): void;
}

declare global {
  interface Window {
    __game?: WindowGameApi;
  }
}

const DEFAULT_HOUR = 15.75;

const WEATHER_PRESETS: ReadonlyArray<{ hour: number; rain: number; labelEn: string; labelBm: string }> = [
  { hour: 8.5, rain: 0, labelEn: 'Morning 08:30', labelBm: 'Pagi 08:30' },
  { hour: 15.75, rain: 0, labelEn: 'Afternoon 15:45', labelBm: 'Petang 15:45' },
  { hour: 18.75, rain: 0, labelEn: 'Golden Dusk 18:45', labelBm: 'Senja Emas 18:45' },
  { hour: 21.5, rain: 0, labelEn: 'Night 21:30', labelBm: 'Malam 21:30' },
  { hour: 21.5, rain: 1.0, labelEn: 'Monsoon Rain', labelBm: 'Hujan Monsun' },
];

// Jalan Bukit Bintang boulevard spawn facing SW toward Bukit Bintang Crossing, Cube 10, and Monorail.
const SPAWN_X = 68;
const SPAWN_Z = -68;
const SPAWN_HEADING = -0.90;

function detectAutoQuality(): QualityTier {
  const narrow = window.innerWidth <= 900;
  const coarse =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  return narrow || coarse ? 'low' : 'high';
}

function parseQuery(): {
  free: boolean;
  qualityTier: QualityTier | null;
  hour: number;
  rain: number;
  lang: Lang | null;
  mute: boolean;
  view: CameraMode | null;
} {
  const params = new URLSearchParams(window.location.search);
  const qRaw = params.get('q');
  const qualityTier: QualityTier | null =
    qRaw === 'low' || qRaw === 'high' ? qRaw : null;
  const hRaw = Number(params.get('hour'));
  const hour = params.has('hour') && Number.isFinite(hRaw) ? clamp(hRaw, 0, 24) : DEFAULT_HOUR;
  const rRaw = Number(params.get('rain'));
  const rain = params.has('rain') && Number.isFinite(rRaw) ? clamp(rRaw, 0, 1) : 0;
  const lRaw = params.get('lang');
  const lang: Lang | null = lRaw === 'en' || lRaw === 'bm' ? lRaw : null;
  const vRaw = params.get('view');
  const view: CameraMode | null =
    vRaw === 'chase' || vRaw === 'firstperson' || vRaw === 'photo' ? vRaw : null;
  return {
    free: params.has('free'),
    qualityTier,
    hour,
    rain,
    lang,
    mute: params.has('mute'),
    view,
  };
}

const DISTRICT_FALLBACK_NAMES: Record<DistrictId, { en: string; bm: string }> = {
  bukit_bintang: { en: 'Bukit Bintang', bm: 'Bukit Bintang' },
  jalan_alor: { en: 'Jalan Alor', bm: 'Jalan Alor' },
  klcc: { en: 'KLCC', bm: 'KLCC' },
  trx: { en: 'TRX', bm: 'TRX' },
  kampung_baru: { en: 'Kampung Baru', bm: 'Kampung Baru' },
  heritage: { en: 'Heritage Core', bm: 'Pusat Warisan' },
  city: { en: 'Kuala Lumpur', bm: 'Kuala Lumpur' },
};

function inferDistrict(x: number, z: number): DistrictId {
  if (Math.hypot(x - 0, z - 0) < 220) return 'bukit_bintang';
  if (Math.hypot(x - -255, z - 110) < 200) return 'jalan_alor';
  if (Math.hypot(x - 33, z - -1249) < 420 || Math.hypot(x - 355, z - -1039) < 340) return 'klcc';
  if (Math.hypot(x - 844, z - 486) < 360) return 'trx';
  if (Math.hypot(x - -589, z - -1702) < 420) return 'kampung_baru';
  if (Math.hypot(x - -1956, z - -243) < 460 || Math.hypot(x - -1522, z - 287) < 360) return 'heritage';
  return 'city';
}

async function boot(): Promise<void> {
  const appEl = document.getElementById('app');
  if (!appEl) throw new Error('Missing #app root element.');
  const loadingEl = document.getElementById('loading-screen');

  const query = parseQuery();
  const hasSaved = hasSavedState();
  const save = loadSave();
  if (query.lang) save.lang = query.lang;
  // Honor explicit URL override first, then saved preference, then first-visit auto-detect.
  if (query.qualityTier !== null) {
    save.quality = query.qualityTier;
  } else if (!hasSaved) {
    save.quality = detectAutoQuality();
  }
  const quality = QUALITY[save.quality];

  const SAVE_DEBOUNCE_MS = 1500;
  let saveTimer: number | null = null;
  let saveDirty = false;

  function flushSave(force = false): void {
    if (saveTimer !== null) {
      window.clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (!force && !saveDirty) return;
    saveDirty = false;
    persistSave(save);
  }

  function scheduleSave(): void {
    saveDirty = true;
    if (saveTimer !== null) return;
    saveTimer = window.setTimeout(() => {
      saveTimer = null;
      saveDirty = false;
      persistSave(save);
    }, SAVE_DEBOUNCE_MS);
  }

  window.addEventListener('pagehide', () => flushSave());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushSave();
  });

  const events = new EventBus();
  const input = createInput(window);
  const audio = createAudio(events);
  if (query.mute) audio.setMuted(true);

  // Unlock WebAudio cleanly on first user gesture.
  const unlockOnce = () => audio.unlock();
  window.addEventListener('pointerdown', unlockOnce, { passive: true });
  window.addEventListener('keydown', unlockOnce, { passive: true });

  const renderer = new THREE.WebGLRenderer({
    antialias: quality.tier === 'high',
    powerPreference: 'high-performance',
  });
  renderer.domElement.id = 'game-canvas';
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality.pixelRatioCap));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = quality.shadows;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.info.autoReset = false;
  appEl.appendChild(renderer.domElement);

  const uiRoot = document.createElement('div');
  uiRoot.className = 'rkl-ui-root';
  appEl.appendChild(uiRoot);

  const scene = new THREE.Scene();

  // Load compiled KL city metadata and attach ground, sky, flora, monorail, and landmarks.
  const city = await loadCity('/world/city.bin');
  const world = createWorld(city);
  const sky = createSky(scene, renderer, quality);
  let curHour = query.hour;
  let curRain = query.rain;
  sky.setHour(curHour);
  sky.setRain(curRain);

  const ground = buildGround(scene, city, quality);
  const fullWorld = await attachFullWorld(scene, world, city, quality, ground.materials);
  await fullWorld.stream.ready;

  // Snap spawn onto the Jalan Bukit Bintang carriageway centerline so the rider starts on clean asphalt.
  const spawnMatch = world.nearestEdge(SPAWN_X, SPAWN_Z, 25, 0);
  const spawnX = spawnMatch ? spawnMatch.x : SPAWN_X;
  const spawnZ = spawnMatch ? spawnMatch.z : SPAWN_Z;
  const spawnHeading = spawnMatch ? Math.atan2(spawnMatch.tx, spawnMatch.tz) : SPAWN_HEADING;

  const playerPos: Vec3 = { x: spawnX, y: 0, z: spawnZ };
  let mode: GameMode = 'title';
  let prevNonOverlayMode: 'title' | 'ride' | 'foot' = query.free ? 'ride' : 'title';
  let weatherIdx = WEATHER_PRESETS.findIndex((p) => p.hour === curHour && p.rain === curRain);
  if (weatherIdx < 0) weatherIdx = 1;

  const bike = createBike({ world, events, input, quality, scene });
  bike.setStyle(save.style);
  bike.place(spawnX, spawnZ, spawnHeading, 0);

  const traffic = createTraffic({
    world,
    events,
    quality,
    scene,
    playerPos,
    bike: bike.state,
    getTime: () => simTime,
  });

  const peds = createPeds({ world, events, quality, scene, playerPos, bike: bike.state });
  const law = createLaw({ world, events, quality, scene, playerPos, bike: bike.state, traffic });

  const foot = createFoot({
    world,
    events,
    input,
    bike,
    playerPos,
    save,
    scene,
    onModeChange: (nextMode) => {
      if (nextMode === 'bengkel') {
        setMode('bengkel');
      } else if (nextMode === 'foot') {
        prevNonOverlayMode = 'foot';
        if (cam.mode === 'firstperson') cam.setMode('chase');
        setMode('foot');
      } else if (nextMode === 'ride') {
        prevNonOverlayMode = 'ride';
        setMode('ride');
      }
    },
    onStartSprint: () => {
      jobs.startSprint();
    },
  });

  // Expose live heat, speedLimit, and walking camera proxy to the cockpit and chase cameras.
  let currentSpeedLimit = 50;
  let currentStreetName = 'Bukit Bintang';
  let simTime = 0;
  let lastFps = 60;
  let fpsAccum = 0;
  let fpsFrames = 0;
  let blinkClock = 0;
  let prevHeat: 0 | 1 | 2 | 3 = 0;

  const footCamProxy: BikeState = { ...bike.state };
  const cam = createCamera({
    scene,
    quality,
    bikeModel: bike.model,
    playerPos,
    world,
    get bike() {
      if (foot.active) {
        footCamProxy.x = foot.state.x;
        footCamProxy.y = foot.state.y;
        footCamProxy.z = foot.state.z;
        footCamProxy.heading = foot.state.heading;
        footCamProxy.speed = 0;
        footCamProxy.kmh = 0;
        footCamProxy.lean = 0;
        footCamProxy.wheeliePitch = 0;
        footCamProxy.wheelie = false;
        footCamProxy.superman = false;
        return footCamProxy;
      }
      return bike.state;
    },
    get heat() {
      return law.heat;
    },
    get speedLimit() {
      return currentSpeedLimit;
    },
  });
  if (query.view) cam.setMode(query.view);

  const post = createPostPipeline(renderer, scene, cam.camera, quality);
  let lastDrawCalls = 0;
  let lastTriangles = 0;

  function renderFrame(): void {
    renderer.info.reset();
    post.render();
    lastDrawCalls = renderer.info.render.calls;
    lastTriangles = renderer.info.render.triangles;
  }

  window.addEventListener('pagehide', (ev) => {
    if (!ev.persisted) post.dispose();
  });

  const jobs = createJobs({
    world,
    events,
    bike,
    save,
    foot,
    camera: cam,
    playerPos,
    scene,
  });

  // Re-wire traffic into bike collision checks cleanly via obstacle list (traffic + roadblock).
  const obstacleScratch: Parameters<typeof bike.setObstacles>[0] = [];

  function syncBikeObstacles(): void {
    obstacleScratch.length = 0;
    for (let i = 0; i < traffic.cars.length; i++) {
      const c = traffic.cars[i];
      obstacleScratch.push({
        id: c.id,
        x: c.x,
        y: c.y,
        z: c.z,
        halfW: c.halfW,
        halfL: c.halfL,
        heading: c.heading,
        speed: c.speed,
      });
    }
    if (law.roadblockActive) {
      for (let i = 0; i < law.roadblock.obstacles.length; i++) {
        obstacleScratch.push(law.roadblock.obstacles[i]);
      }
    }
    bike.setObstacles(obstacleScratch);
  }

  // UI assembly (HUD, Touch Controls, and Overlays).
  function snapCurrentPhoto(): unknown {
    // Render a fresh frame before capture so toDataURL works cleanly without preserveDrawingBuffer.
    renderFrame();
    let dataUrl: string | undefined;
    try {
      const snapCanvas = document.createElement('canvas');
      snapCanvas.width = 480;
      snapCanvas.height = 270;
      const sctx = snapCanvas.getContext('2d');
      if (sctx) {
        sctx.drawImage(renderer.domElement, 0, 0, snapCanvas.width, snapCanvas.height);
        dataUrl = snapCanvas.toDataURL('image/jpeg', 0.68);
      }
    } catch {
      dataUrl = undefined;
    }
    hud.triggerPhotoFlash();
    const res = jobs.snapPhoto(dataUrl);
    if (res.snapped) {
      const starsText = '\u2605'.repeat(res.stars);
      hud.showCombo(`${res.landmarkName} ${starsText} +RM ${res.reward}`, 2.6);
      const line = pickLine('photo_snap');
      hud.showSubtitle({ speaker: line.speaker, text: line.text, en: line.en }, 2.8);
    } else {
      hud.showSubtitle(
        {
          speaker: 'Camera',
          text: 'Takde mercu tanda dalam bingkai. Halakan ke menara atau gerai KL!',
          en: 'No landmark in frame. Aim at a KL tower or street landmark!',
        },
        2.5,
      );
    }
    return res;
  }

  function cycleWeather(): void {
    weatherIdx = (weatherIdx + 1) % WEATHER_PRESETS.length;
    const p = WEATHER_PRESETS[weatherIdx];
    curHour = p.hour;
    curRain = p.rain;
    sky.setHour(curHour);
    sky.setRain(curRain);
    hud.showCombo(save.lang === 'bm' ? p.labelBm : p.labelEn, 1.8);
  }

  function openSettings(): void {
    touch.clearAll();
    menus.openSettings();
  }

  function setMode(next: GameMode): void {
    if (mode === next) {
      menus.setMode(mode);
      return;
    }
    const prev = mode;
    mode = next;
    if (next === 'title' || next === 'ride' || next === 'foot') {
      prevNonOverlayMode = next;
    }
    if (next === 'bengkel' || next === 'album' || next === 'map') {
      flushSave();
    }
    // Always clear held touch overrides on mode transitions including ride <-> foot.
    hud.closeMenu();
    touch.clearAll();
    menus.setMode(next);
    touch.setModeVisible(next === 'ride' || next === 'foot');
    touch.setOnFoot(foot.active);
    events.emit('mode:change', { mode: next, prev });
  }

  function toggleMap(): void {
    if (mode !== 'title' && mode !== 'ride' && mode !== 'foot' && mode !== 'map') return;
    if (menus.settingsOpen) menus.closeSettings();
    if (mode === 'map') setMode(prevNonOverlayMode);
    else setMode('map');
  }

  function applyLang(nextLang: Lang): void {
    save.lang = nextLang;
    flushSave(true);
    hud.setLang(nextLang);
    touch.setLang(nextLang);
    menus.setLang(nextLang);
    events.emit('ui:lang', { lang: nextLang, showGloss: save.showGloss });
  }

  function handleInteract(): void {
    if (mode !== 'ride' && mode !== 'foot') return;
    if (foot.active) {
      const ok = foot.interact();
      if (!ok) {
        const line = pickLine('recall');
        hud.showSubtitle({ speaker: line.speaker, text: t('foot.walkHint', save.lang), en: line.en }, 2.2);
      }
      return;
    }
    // On bike: if close to a bengkel/mamak hub and stopped, interact directly, otherwise dismount.
    if (bike.state.kmh < 12) {
      if (foot.state.nearHub && foot.state.nearHub.kind === 'bengkel') {
        setMode('bengkel');
        return;
      }
      if (!foot.dismount()) {
        foot.interact();
      }
    } else {
      hud.showCombo(save.lang === 'bm' ? 'BERHENTI DULU' : 'SLOW DOWN TO DISMOUNT', 1.5);
    }
  }

  const hud = createHud(uiRoot, city, save.lang, {
    onCycleCamera: () => {
      audio.unlock();
      const next = cam.cycleMode();
      const key =
        next === 'firstperson'
          ? 'hud.cameraFirstPerson'
          : next === 'photo'
            ? 'hud.cameraPhoto'
            : 'hud.cameraChase';
      hud.showCombo(t(key, save.lang), 1.4);
    },
    onOpenMap: () => {
      audio.unlock();
      toggleMap();
    },
    onOpenBengkel: () => {
      audio.unlock();
      setMode('bengkel');
    },
    onCycleWeather: () => {
      audio.unlock();
      cycleWeather();
    },
    onCycleRadio: () => {
      audio.unlock();
      const station = audio.nextRadio();
      hud.showCombo(station, 1.5);
    },
    onToggleLang: () => {
      audio.unlock();
      applyLang(save.lang === 'en' ? 'bm' : 'en');
    },
    onToggleMute: () => {
      audio.unlock();
      audio.setMuted(!audio.muted);
    },
    onOpenSettings: () => {
      audio.unlock();
      if (menus.settingsOpen) menus.closeSettings();
      else openSettings();
    },
    onEnterPhoto: () => {
      audio.unlock();
      cam.setMode('photo');
    },
    onSnapPhoto: () => {
      audio.unlock();
      snapCurrentPhoto();
    },
    onExitPhoto: () => {
      cam.setMode('chase');
    },
  });

  const touch = createTouchControls(uiRoot, input, {
    onCamera: () => {
      cam.cycleMode();
    },
    onInteract: handleInteract,
    onRecall: () => {
      foot.recallBike();
    },
    onPhoto: () => {
      if (cam.mode !== 'photo') {
        cam.setMode('photo');
      } else {
        snapCurrentPhoto();
      }
    },
    onUnlockAudio: () => audio.unlock(),
  });

  const menus = createMenus(uiRoot, city, world, save, quality, {
    onStartRide: () => {
      setMode(foot.active ? 'foot' : 'ride');
    },
    onStartSprint: () => {
      bike.place(0, 0, 0.35, 0);
      jobs.startSprint();
      setMode('ride');
    },
    onStartTapau: () => {
      const m = world.nearestEdge(-255.6, 110.6, 40, 0);
      bike.place(m ? m.x : -255.6, m ? m.z : 110.6, m ? Math.atan2(m.tx, m.tz) : 0, 0);
      jobs.startTapau();
      setMode('ride');
    },
    onOpenBengkel: () => {
      setMode('bengkel');
    },
    onOpenMap: () => {
      setMode('map');
    },
    onOpenAlbum: () => {
      setMode('album');
    },
    onOpenSettings: () => {
      openSettings();
    },
    onCloseOverlay: () => {
      setMode(prevNonOverlayMode);
    },
    onApplyStyle: (style) => {
      bike.setStyle(style);
    },
    onPlayCash: () => {
      audio.play('cash');
    },
    onFastTravel: (x, z, heading, name) => {
      teleport(x, z, heading);
      setMode('ride');
      hud.showCombo(name, 1.8);
    },
    onSetLang: applyLang,
    onSetGloss: (show) => {
      save.showGloss = show;
      flushSave(true);
      events.emit('ui:lang', { lang: save.lang, showGloss: show });
    },
    onSetQuality: (nextQ) => {
      save.quality = nextQ;
      flushSave(true);
      const url = new URL(window.location.href);
      url.searchParams.set('q', nextQ);
      window.location.href = url.toString();
    },
    onSetHour: (h) => {
      curHour = clamp(h, 0, 24);
      sky.setHour(curHour);
    },
    onSetRain: (r) => {
      curRain = clamp(r, 0, 1);
      sky.setRain(curRain);
    },
    onSetMuted: (m) => {
      audio.setMuted(m);
    },
    onOpenCamera: () => {
      setMode(foot.active ? 'foot' : 'ride');
      cam.setMode('photo');
    },
    onUnlockAudio: () => audio.unlock(),
  });

  // Subscribe UI feedback to typed EventBus.
  events.on('bike:nearmiss', (p) => {
    save.cash += p.reward;
    scheduleSave();
    hud.showCombo(`CELAH-CELAH +RM ${p.reward}`, 1.8);
  });
  events.on('bike:stunt', (p) => {
    save.cash += p.reward;
    scheduleSave();
    const lbl = p.kind === 'superman' ? 'SUPERMAN!' : 'WHEELIE!';
    hud.showCombo(`${lbl} +RM ${p.reward}`, 1.6);
  });
  events.on('bike:bump', (p) => {
    cam.shake(p.strength * 0.65);
  });
  events.on('law:flash', (p) => {
    hud.showSaman({
      speed: p.speed,
      limit: p.limit,
      fine: p.fine,
      street: p.street ?? 'Jalan KL',
    });
  });
  events.on('law:heat', (p) => {
    if (p.heat > prevHeat) {
      const line = pickLine('police_chase', p.heat);
      hud.showSubtitle({ speaker: line.speaker, text: line.text, en: line.en }, 3.0);
    } else if (p.heat === 0 && prevHeat > 0 && p.reason === 'evaded') {
      const line = pickLine('police_clear');
      hud.showSubtitle({ speaker: line.speaker, text: line.text, en: line.en }, 2.6);
    }
    prevHeat = p.heat;
  });
  events.on('law:busted', (p) => {
    const res = law.payOrErrand(save.cash);
    if (res.paid > 0) {
      save.cash = Math.max(0, save.cash - res.paid);
      save.finesPaid += res.paid;
      flushSave(true);
    }
    const line = pickLine('police_busted', res.errandStarted ? 2 : 0);
    hud.showSubtitle({ speaker: line.speaker, text: line.text, en: line.en }, 3.4);
    hud.showCombo(`SAMAN RM ${p.fine}`, 2.4);
  });
  events.on('ped:scold', (p) => {
    hud.showSubtitle({ speaker: p.speaker, text: p.text, en: p.en }, 2.6);
  });
  events.on('say', (p) => {
    hud.showSubtitle({ speaker: p.speaker, text: p.text, en: p.en }, p.duration ?? 2.8);
  });

  // Escape closes overlays or toggles Settings.
  let hornPrev = false;
  window.addEventListener('keydown', (ev) => {
    if (ev.code === 'Escape') {
      if (hud.menuOpen) {
        hud.closeMenu();
      } else if (menus.settingsOpen) {
        menus.closeSettings();
      } else if (mode === 'bengkel' || mode === 'map' || mode === 'album') {
        setMode(prevNonOverlayMode);
      } else if (mode === 'ride' || mode === 'foot') {
        openSettings();
      }
    }
  });

  // Drag photo orbit smoothly on main canvas when in photo camera mode.
  let photoDragging = false;
  let photoLastX = 0;
  let photoLastY = 0;
  renderer.domElement.addEventListener('pointerdown', (ev) => {
    if (cam.mode !== 'photo' || (mode !== 'ride' && mode !== 'foot')) return;
    photoDragging = true;
    photoLastX = ev.clientX;
    photoLastY = ev.clientY;
  });
  window.addEventListener('pointermove', (ev) => {
    if (!photoDragging) return;
    const dx = ev.clientX - photoLastX;
    const dy = ev.clientY - photoLastY;
    photoLastX = ev.clientX;
    photoLastY = ev.clientY;
    cam.setPhotoOrbit(-dx * 0.008, dy * 0.006);
  });
  window.addEventListener('pointerup', () => {
    photoDragging = false;
  });

  function onResize(): void {
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    cam.camera.aspect = w / h;
    cam.camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    post.resize(w, h);
  }
  window.addEventListener('resize', onResize);

  function teleport(x: number, z: number, heading = 0, y?: number): void {
    const ground = y ?? world.groundY(x, z, 0);
    if (foot.active) {
      // Bring parked bike right under the player so foot.mount() succeeds even if > 3.2 m away.
      bike.place(foot.state.x, foot.state.z, heading, foot.state.y);
      foot.mount();
    }
    bike.place(x, z, heading, ground);
    playerPos.x = x;
    playerPos.y = ground;
    playerPos.z = z;
    fullWorld.update(x, z, 0, simTime);
    sky.update(0, playerPos);
    cam.update(0.05);
  }

  function computePrompt(): string {
    if (foot.active) {
      if (foot.state.nearBike) return `[E] ${t('foot.mount', save.lang)}`;
      if (foot.state.nearHub?.kind === 'mamak') return `[E] ${t('foot.mamakOrder', save.lang)}`;
      if (foot.state.nearHub?.kind === 'bengkel') return `[E] ${t('foot.enterBengkel', save.lang)}`;
      if (foot.state.nearHub?.kind === 'sprint') return `[E] ${t('foot.startSprint', save.lang)}`;
      if (foot.state.nearHub?.kind === 'tapau') return `[E] ${t('foot.startTapau', save.lang)}`;
      return `[R] ${t('foot.recall', save.lang)}`;
    }
    if (bike.state.kmh < 12) {
      if (foot.state.nearHub?.kind === 'bengkel') return `[E] ${t('foot.enterBengkel', save.lang)}`;
      return `[E] ${t('foot.dismount', save.lang)}`;
    }
    return '';
  }

  // Shared fixed simulation step (used by live RAF loop and synchronous window.__game.sim).
  function step(rawDt: number): void {
    const dt = clamp(rawDt, 0, 1 / 20);
    simTime += dt;
    blinkClock += dt;

    // Pause physics and gameplay shortcuts while inside overlays, settings, or title tour.
    const playing = (mode === 'ride' || mode === 'foot') && !menus.settingsOpen;

    if (input.consumePress('map') && !menus.settingsOpen) {
      toggleMap();
    }
    if (playing) {
      if (input.consumePress('camera')) {
        const next = cam.cycleMode();
        hud.showCombo(
          t(
            next === 'firstperson'
              ? 'hud.cameraFirstPerson'
              : next === 'photo'
                ? 'hud.cameraPhoto'
                : 'hud.cameraChase',
            save.lang,
          ),
          1.2,
        );
      }
      if (input.consumePress('weather')) cycleWeather();
      if (input.consumePress('radio')) {
        hud.showCombo(audio.nextRadio(), 1.4);
      }
      if (input.consumePress('photo')) {
        if (cam.mode !== 'photo') cam.setMode('photo');
        else snapCurrentPhoto();
      }
      if (input.consumePress('recall')) {
        foot.recallBike();
      }
      if (input.consumePress('interact')) {
        handleInteract();
      }
      if (input.state.horn && !hornPrev) {
        audio.play('horn');
      }
    } else {
      // Drain stray presses while in overlays so they do not trigger retroactively on close.
      input.consumePress('camera');
      input.consumePress('weather');
      input.consumePress('radio');
      input.consumePress('photo');
      input.consumePress('recall');
      input.consumePress('interact');
    }
    hornPrev = playing && input.state.horn;

    if (mode === 'title') {
      // Gentle unobstructed boulevard drift down Jalan Bukit Bintang framing crossing, Cube 10, and Monorail.
      const sinH = Math.sin(spawnHeading);
      const cosH = Math.cos(spawnHeading);
      const sway = Math.sin(simTime * 0.22);
      const lat = Math.cos(simTime * 0.16) * 1.4;
      cam.camera.position.set(
        spawnX - sinH * 14 + cosH * lat,
        6.2 + sway * 0.7,
        spawnZ - cosH * 14 - sinH * lat,
      );
      cam.camera.lookAt(spawnX + sinH * 56, 10.5, spawnZ + cosH * 56);
      cam.camera.fov = 58;
      cam.camera.updateProjectionMatrix();
      traffic.update(dt, simTime);
      peds.update(dt, simTime);
      fullWorld.update(spawnX, spawnZ, dt, simTime);
      sky.update(dt, { x: spawnX, y: 0, z: spawnZ });
    } else if (playing) {
      if (!foot.active) {
        syncBikeObstacles();
        bike.update(dt);
        playerPos.x = bike.state.x;
        playerPos.y = bike.state.y;
        playerPos.z = bike.state.z;
      }
      foot.update(dt);
      traffic.update(dt, simTime);
      peds.update(dt, simTime);
      law.update(dt, simTime);
      jobs.update(dt);
      if (law.brokeErrandActive) law.completeErrandStep(dt);

      const curDistrict = inferDistrict(playerPos.x, playerPos.z);
      const edgeMatch = world.nearestEdge(playerPos.x, playerPos.z, 30, playerPos.y);
      currentSpeedLimit = edgeMatch ? edgeMatch.edge.speed || 50 : 50;
      currentStreetName = edgeMatch?.edge.name || DISTRICT_FALLBACK_NAMES[curDistrict][save.lang];

      fullWorld.update(playerPos.x, playerPos.z, dt, simTime);
      sky.update(dt, playerPos);
      cam.update(dt);
    } else {
      // Keep animated skyline/monorail breathing lightly behind map/album/settings.
      fullWorld.update(playerPos.x, playerPos.z, dt, simTime);
      sky.update(dt, playerPos);
    }

    audio.update(dt, {
      rpm: bike.state.rpm,
      throttle: bike.state.throttle,
      speed: bike.state.speed,
      gear: bike.state.gear,
      exhaust: save.style.exhaust,
      rain: curRain,
      heat: law.heat,
      riding: playing && !foot.active,
    });

    // Job HUD metrics.
    let jobLabel = '';
    let jobLine = '';
    let jobTimer = 0;
    let jobDistance = 0;
    let jobTarget: Vec3 | null = null;
    if (jobs.activeJob) {
      if (jobs.activeJob.kind === 'sprint') {
        jobLabel = t('jobs.sprintTitle', save.lang);
        jobTarget = jobs.activeJob.checkpoints[Math.min(jobs.activeJob.cpIdx, jobs.activeJob.checkpoints.length - 1)];
        jobDistance = Math.round(Math.hypot(jobTarget.x - playerPos.x, jobTarget.z - playerPos.z));
        jobLine = `P${jobs.activeJob.position} | ${jobs.activeJob.cpIdx}/${jobs.activeJob.checkpoints.length}`;
        jobTimer = jobs.activeJob.elapsed;
      } else {
        jobLabel = t('jobs.tapauTitle', save.lang);
        jobTarget = jobs.activeJob.pickedUp ? jobs.activeJob.dropoff : jobs.activeJob.pickup;
        jobDistance = Math.round(Math.hypot(jobTarget.x - playerPos.x, jobTarget.z - playerPos.z));
        jobLine = `${jobs.activeJob.item} (${jobDistance}m)`;
        jobTimer = jobs.activeJob.timeLeft;
      }
    }

    const hudState: HudState = {
      mode,
      cameraMode: cam.mode,
      kmh: foot.active ? foot.state.speed * 3.6 : bike.state.kmh,
      speedLimit: currentSpeedLimit,
      gear: bike.state.gear,
      rpm: foot.active ? 0 : bike.state.rpm,
      heat: law.heat,
      cash: save.cash,
      fines: law.fines,
      comboPoints: bike.state.comboPoints,
      comboLabel: '',
      boostTimer: Math.max(bike.state.boostTimer, foot.state.boostTimer),
      hour: curHour,
      rain: curRain,
      lang: save.lang,
      showGloss: save.showGloss,
      district: inferDistrict(playerPos.x, playerPos.z),
      streetName: currentStreetName,
      jobLabel,
      jobTimer,
      jobDistance,
      nearestPrompt: computePrompt(),
      samanFlash: 0,
      samanCard: null,
      subtitle: null,
      radioStation: audio.stationName,
      muted: audio.muted,
    };

    const heading = foot.active ? foot.state.heading : bike.state.heading;
    const blink = Math.floor(blinkClock * 2.6) % 2 === 0;
    hud.update(dt, hudState, {
      playerPos,
      playerHeading: heading,
      wheelie: bike.state.wheelie,
      superman: bike.state.superman,
      indicator: bike.state.indicator,
      blink,
      policeUnits: law.units,
      jobTarget,
      jobLine,
    });
    menus.syncState({
      hour: curHour,
      rain: curRain,
      muted: audio.muted,
      quality: quality.tier,
      playerPos,
      playerHeading: heading,
      jobTarget,
    });
  }

  // Expose synchronous verification & robot API.
  const api: WindowGameApi = {
    ready: true,
    get mode() {
      return mode;
    },
    teleport,
    sim(seconds: number, stepFn?: (t: number, g: WindowGameApi) => void) {
      const fixedDt = 1 / 30;
      const steps = Math.max(1, Math.round(seconds / fixedDt));
      for (let i = 0; i < steps; i++) {
        stepFn?.(i * fixedDt, api);
        step(fixedDt);
      }
      renderFrame();
    },
    stats() {
      return {
        drawCalls: lastDrawCalls,
        triangles: lastTriangles,
        fps: Math.round(lastFps),
        chunkCount: fullWorld.stream.loadedCount,
        cars: traffic.cars.length,
        peds: peds.peds.length,
        heat: law.heat,
        cash: Math.round(save.cash),
        kmh: Math.round(bike.state.kmh),
        mode,
      };
    },
    setHour(h: number) {
      curHour = clamp(h, 0, 24);
      sky.setHour(curHour);
      step(0.016);
      renderFrame();
    },
    setRain(r: number) {
      curRain = clamp(r, 0, 1);
      sky.setRain(curRain);
      step(0.016);
      renderFrame();
    },
    setLang: applyLang,
    setMode,
    setView(v: CameraMode) {
      cam.setMode(v);
      step(0.016);
      renderFrame();
    },
    startRide() {
      setMode(foot.active ? 'foot' : 'ride');
    },
    openBengkel() {
      setMode('bengkel');
    },
    dismount() {
      return foot.dismount();
    },
    recallBike() {
      return foot.recallBike();
    },
    startSprint() {
      return jobs.startSprint();
    },
    startTapau() {
      return jobs.startTapau();
    },
    snapPhoto() {
      return snapCurrentPhoto();
    },
    addHeat(n: number) {
      law.addHeat(n, 'robot');
      step(0.016);
      renderFrame();
    },
  };
  window.__game = api;

  // Initialize first frame (always force touch visibility sync for ?free launches).
  const initialMode: GameMode = query.free ? 'ride' : 'title';
  setMode(initialMode);
  touch.setModeVisible(initialMode === 'ride');
  step(0.016);
  renderFrame();
  if (loadingEl) {
    loadingEl.classList.add('is-done');
    setTimeout(() => loadingEl.remove(), 400);
  }

  let lastTs = performance.now();
  function animate(now: number): void {
    const dt = clamp((now - lastTs) / 1000, 0.001, 0.05);
    lastTs = now;
    fpsAccum += dt;
    fpsFrames++;
    if (fpsAccum >= 0.5) {
      lastFps = fpsFrames / fpsAccum;
      fpsAccum = 0;
      fpsFrames = 0;
    }

    step(dt);
    // Avoid double-rendering the full city WebGL scene behind the opaque Bengkel 3D turntable modal.
    if (mode !== 'bengkel') renderFrame();
    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);
}

boot().catch((err) => {
  console.error('Rempit KL boot failed:', err);
  const loading = document.getElementById('loading-screen');
  if (loading) {
    const sub = loading.querySelector('.rkl-loading-sub');
    if (sub) sub.textContent = `Boot error: ${err instanceof Error ? err.message : String(err)}`;
  }
});
