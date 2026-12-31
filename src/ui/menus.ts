import * as THREE from 'three';
import { createKapcaiModel, type KapcaiModel } from '../actors/kapcai.ts';
import type {
  CityData,
  GameMode,
  KapcaiStyle,
  Lang,
  QualityConfig,
  QualityTier,
  SaveState,
  Vec3,
  WorldApi,
} from '../core/types.ts';
import { PHOTO_HUNT_IDS } from '../game/jobs.ts';
import { SAFE_PHOTO_DATA_URL_RE, persistSave } from '../game/save.ts';
import { t } from './i18n.ts';
import { createIcon, type IconName } from './icons.ts';

export interface MenuCallbacks {
  onStartRide(): void;
  onStartSprint(): void;
  onStartTapau(): void;
  onOpenBengkel(): void;
  onOpenMap(): void;
  onOpenAlbum(): void;
  onOpenSettings(): void;
  onCloseOverlay(): void;
  onApplyStyle(style: KapcaiStyle): void;
  onPlayCash(): void;
  onFastTravel(x: number, z: number, heading: number, name: string): void;
  onSetLang(lang: Lang): void;
  onSetGloss(show: boolean): void;
  onSetQuality(q: QualityTier): void;
  onSetHour(hour: number): void;
  onSetRain(rain: number): void;
  onSetMuted(muted: boolean): void;
  onOpenCamera(): void;
  onUnlockAudio(): void;
}

export interface MenusController {
  readonly settingsOpen: boolean;
  setMode(mode: GameMode): void;
  openSettings(): void;
  closeSettings(): void;
  setLang(lang: Lang): void;
  syncState(opts: {
    hour: number;
    rain: number;
    muted: boolean;
    quality: QualityTier;
    playerPos: Vec3;
    playerHeading: number;
    jobTarget: Vec3 | null;
  }): void;
  dispose(): void;
}

type BengkelTab = 'paint' | 'rim' | 'sticker' | 'exhaust';

interface PaintOption {
  hex: number;
  nameEn: string;
  nameBm: string;
  price: number;
}

interface StickerOption {
  id: KapcaiStyle['sticker'];
  key: 'bengkel.stickerNone' | 'bengkel.stickerStripe' | 'bengkel.stickerRacing' | 'bengkel.stickerFlame';
  price: number;
}

interface ExhaustOption {
  id: KapcaiStyle['exhaust'];
  key: 'bengkel.exhaustStock' | 'bengkel.exhaustOpen' | 'bengkel.exhaustRacing';
  price: number;
}

const PAINT_OPTIONS: readonly PaintOption[] = [
  { hex: 0x1d70b8, nameEn: 'KL Blue', nameBm: 'Biru KL', price: 0 },
  { hex: 0xd93829, nameEn: 'Chili Red', nameBm: 'Merah Cili', price: 80 },
  { hex: 0x00a896, nameEn: 'Twin Tower Teal', nameBm: 'Teal Menara', price: 110 },
  { hex: 0xf4b41a, nameEn: 'Teksi Gold', nameBm: 'Emas Teksi', price: 90 },
  { hex: 0x222831, nameEn: 'Matte Stealth', nameBm: 'Hitam Kusam', price: 140 },
  { hex: 0x2d6a4f, nameEn: 'Heritage Emerald', nameBm: 'Zamrud Warisan', price: 120 },
];

const RIM_OPTIONS: readonly PaintOption[] = [
  { hex: 0xd9e1ea, nameEn: 'Silver Alloy', nameBm: 'Aloi Perak', price: 0 },
  { hex: 0xf4c430, nameEn: 'Race Gold', nameBm: 'Emas Lumba', price: 70 },
  { hex: 0x1f242d, nameEn: 'Carbon Black', nameBm: 'Hitam Karbon', price: 65 },
  { hex: 0xe63946, nameEn: 'Neon Red', nameBm: 'Merah Neon', price: 85 },
];

const STICKER_OPTIONS: readonly StickerOption[] = [
  { id: 'none', key: 'bengkel.stickerNone', price: 0 },
  { id: 'stripe', key: 'bengkel.stickerStripe', price: 0 },
  { id: 'racing', key: 'bengkel.stickerRacing', price: 95 },
  { id: 'flame', key: 'bengkel.stickerFlame', price: 130 },
];

const EXHAUST_OPTIONS: readonly ExhaustOption[] = [
  { id: 'stock', key: 'bengkel.exhaustStock', price: 0 },
  { id: 'open', key: 'bengkel.exhaustOpen', price: 120 },
  { id: 'racing', key: 'bengkel.exhaustRacing', price: 220 },
];

const FAST_TRAVEL_IDS = [
  'bukit_bintang',
  'jalan_alor',
  'klcc_park',
  'petronas',
  'kampung_baru',
  'trx',
  'dataran_merdeka',
  'petaling_street',
  'saloma_link',
] as const;

// Curated drivable vistas where landmark center snapping would sit too close or face away.
const FAST_TRAVEL_OVERRIDES: Readonly<Record<string, { x: number; z: number; heading: number }>> = {
  // Jalan Yap Kwan Seng NW corridor (0 deg obstruction, dead-on broadside SE vista toward Suria KLCC, both Twin Towers, and Menara Maxis).
  petronas: { x: -73.7, z: -1475.9, heading: Math.atan2(33.3 - -73.7, -1249.5 - -1475.9) },
};

const HUB_COLORS: Record<string, string> = {
  mamak: '#e5a00d',
  bengkel: '#0b6e4f',
  sprint: '#eab308',
  tapau: '#ea580c',
  landmark: '#3b82f6',
};

// Renders Title, 3D Bengkel Turntable, Interactive KL Map, Photo Album, and Settings overlays.
export function createMenus(
  root: HTMLElement,
  city: CityData,
  world: WorldApi,
  save: SaveState,
  quality: QualityConfig,
  callbacks: MenuCallbacks,
): MenusController {
  let lang: Lang = save.lang;
  let activeMode: GameMode = 'title';
  let settingsOpen = false;
  let curHour = 15.75;
  let curRain = 0;
  let curMuted = false;
  let curQuality: QualityTier = quality.tier;
  let playerPos: Vec3 = { x: 0, y: 0, z: 0 };
  let playerHeading = 0;
  let jobTarget: Vec3 | null = null;

  // Title overlay (live Bukit Bintang drift runs behind it).
  const titleOverlay = document.createElement('div');
  titleOverlay.className = 'rkl-title-overlay';

  const titleCard = document.createElement('div');
  titleCard.className = 'rkl-title-card';

  const titleTopRow = document.createElement('div');
  titleTopRow.className = 'rkl-title-top-row';
  const titleKicker = document.createElement('span');
  titleKicker.className = 'rkl-title-kicker';
  titleKicker.textContent = 'KUALA LUMPUR · BUKIT BINTANG';
  const titleLangBtn = document.createElement('button');
  titleLangBtn.type = 'button';
  titleLangBtn.className = 'rkl-btn rkl-btn-ghost rkl-lang-chip';
  titleLangBtn.addEventListener('click', () => {
    callbacks.onUnlockAudio();
    callbacks.onSetLang(lang === 'en' ? 'bm' : 'en');
  });
  titleTopRow.append(titleKicker, titleLangBtn);

  const titleLogo = document.createElement('h1');
  titleLogo.className = 'rkl-title-logo';
  const logoWord = document.createElement('span');
  logoWord.className = 'rkl-mark-word';
  logoWord.textContent = 'REMPIT';
  const logoBadge = document.createElement('span');
  logoBadge.className = 'rkl-mark-badge';
  logoBadge.textContent = 'KL';
  titleLogo.append(logoWord, logoBadge);

  const titleSub = document.createElement('p');
  titleSub.className = 'rkl-title-sub';

  const titleActions = document.createElement('div');
  titleActions.className = 'rkl-title-actions';

  const makeTitleBtn = (
    cls: string,
    fn: () => void,
    icon?: IconName,
  ): { btn: HTMLButtonElement; label: HTMLSpanElement } => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    if (icon) b.appendChild(createIcon(icon, 14));
    const label = document.createElement('span');
    b.appendChild(label);
    b.addEventListener('click', () => {
      callbacks.onUnlockAudio();
      fn();
    });
    titleActions.appendChild(b);
    return { btn: b, label };
  };

  const tPlayBtn = makeTitleBtn('rkl-btn rkl-btn-primary', callbacks.onStartRide);
  const tSprintBtn = makeTitleBtn('rkl-btn', callbacks.onStartSprint, 'flag');
  const tTapauBtn = makeTitleBtn('rkl-btn', callbacks.onStartTapau, 'bag');
  const tBengkelBtn = makeTitleBtn('rkl-btn rkl-btn-teal', callbacks.onOpenBengkel, 'wrench');
  const tMapBtn = makeTitleBtn('rkl-btn', callbacks.onOpenMap, 'map');
  const tAlbumBtn = makeTitleBtn('rkl-btn', callbacks.onOpenAlbum, 'gallery');
  const tSettingsBtn = makeTitleBtn('rkl-btn', callbacks.onOpenSettings, 'settings');

  const titleHint = document.createElement('div');
  titleHint.className = 'rkl-title-hint';

  titleCard.append(titleTopRow, titleLogo, titleSub, titleActions, titleHint);
  titleOverlay.appendChild(titleCard);

  // Shared modal helpers.
  function makeModal(titleInit: string): {
    backdrop: HTMLDivElement;
    titleEl: HTMLHeadingElement;
    subEl: HTMLDivElement;
    body: HTMLDivElement;
    closeBtn: HTMLButtonElement;
    closeLabel: HTMLSpanElement;
  } {
    const backdrop = document.createElement('div');
    backdrop.className = 'rkl-overlay is-hidden';
    const modal = document.createElement('div');
    modal.className = 'rkl-modal';
    const head = document.createElement('div');
    head.className = 'rkl-modal-head';
    const left = document.createElement('div');
    const titleEl = document.createElement('h2');
    titleEl.className = 'rkl-modal-title';
    titleEl.textContent = titleInit;
    const subEl = document.createElement('div');
    subEl.className = 'rkl-modal-sub';
    left.append(titleEl, subEl);
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'rkl-btn rkl-btn-ghost';
    const closeLabel = document.createElement('span');
    closeBtn.append(createIcon('close', 14), closeLabel);
    head.append(left, closeBtn);
    const body = document.createElement('div');
    body.className = 'rkl-modal-body';
    modal.append(head, body);
    backdrop.appendChild(modal);
    return { backdrop, titleEl, subEl, body, closeBtn, closeLabel };
  }

  // Bengkel 3D turntable overlay.
  const bengkel = makeModal('Bengkel');
  bengkel.closeBtn.addEventListener('click', callbacks.onCloseOverlay);

  const bLayout = document.createElement('div');
  bLayout.className = 'rkl-bengkel-layout';
  const bTurntableBox = document.createElement('div');
  bTurntableBox.className = 'rkl-turntable-box';
  const bHint = document.createElement('div');
  bHint.className = 'rkl-turntable-hint';
  bTurntableBox.append(bHint);

  const bSide = document.createElement('div');
  bSide.className = 'rkl-bengkel-side';
  const bCashRow = document.createElement('div');
  bCashRow.className = 'rkl-bengkel-wallet';
  const bCashLbl = document.createElement('span');
  bCashLbl.className = 'rkl-micro-label';
  const bCashVal = document.createElement('span');
  bCashVal.className = 'rkl-cash';
  const bCashCur = document.createElement('span');
  bCashCur.className = 'rkl-cash-cur';
  bCashCur.textContent = 'RM';
  const bCashNum = document.createElement('span');
  bCashNum.textContent = '250';
  bCashVal.append(bCashCur, bCashNum);
  bCashRow.append(bCashLbl, bCashVal);

  const bTabs = document.createElement('div');
  bTabs.className = 'rkl-tabs';
  const bTabBtns: Record<BengkelTab, HTMLButtonElement> = {
    paint: document.createElement('button'),
    rim: document.createElement('button'),
    sticker: document.createElement('button'),
    exhaust: document.createElement('button'),
  };
  let bActiveTab: BengkelTab = 'paint';
  for (const tabKey of ['paint', 'rim', 'sticker', 'exhaust'] as const) {
    const btn = bTabBtns[tabKey];
    btn.type = 'button';
    btn.className = 'rkl-tab';
    btn.addEventListener('click', () => {
      bActiveTab = tabKey;
      previewStyle = { ...save.style };
      updatePreviewModel();
      renderBengkelParts();
    });
    bTabs.appendChild(btn);
  }

  const bPartsGrid = document.createElement('div');
  bPartsGrid.className = 'rkl-parts-grid';
  const bMsg = document.createElement('div');
  bMsg.className = 'rkl-bengkel-msg';
  bSide.append(bCashRow, bTabs, bPartsGrid, bMsg);
  bLayout.append(bTurntableBox, bSide);
  bengkel.body.appendChild(bLayout);

  let previewStyle: KapcaiStyle = { ...save.style };
  let previewCanvas: HTMLCanvasElement | null = null;
  let previewRenderer: THREE.WebGLRenderer | null = null;
  let previewScene: THREE.Scene | null = null;
  let previewCamera: THREE.PerspectiveCamera | null = null;
  let previewModel: KapcaiModel | null = null;
  let previewPlinth: THREE.Group | null = null;
  let previewRaf: number | null = null;
  let startRaf: number | null = null;
  let previewYaw = 0.72;
  let previewPitch = 0.24;
  let previewDragging = false;
  let previewLastX = 0;
  let previewLastY = 0;
  let previewClock = 0;

  function updatePreviewModel(): void {
    previewModel?.setStyle(previewStyle);
  }

  function disposeBengkelScene(): void {
    if (startRaf !== null) {
      cancelAnimationFrame(startRaf);
      startRaf = null;
    }
    if (previewRaf !== null) {
      cancelAnimationFrame(previewRaf);
      previewRaf = null;
    }
    if (previewModel) {
      previewScene?.remove(previewModel.group);
      previewModel.dispose();
      previewModel = null;
    }
    if (previewPlinth) {
      previewPlinth.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) {
            for (const m of obj.material) m.dispose();
          } else {
            obj.material.dispose();
          }
        }
      });
      previewScene?.remove(previewPlinth);
      previewPlinth = null;
    }
    if (previewRenderer) {
      previewRenderer.forceContextLoss();
      previewRenderer.dispose();
      previewRenderer = null;
    }
    if (previewCanvas) {
      // Remove the canvas after forceContextLoss() so the next open starts with a fresh WebGL surface.
      previewCanvas.remove();
      previewCanvas = null;
    }
    previewScene = null;
    previewCamera = null;
  }

  function startBengkelScene(): void {
    if (activeMode !== 'bengkel') return;
    disposeBengkelScene();
    previewStyle = { ...save.style };
    const rect = bTurntableBox.getBoundingClientRect();
    const w = Math.max(260, Math.round(rect.width || 420));
    const h = Math.max(220, Math.round(rect.height || 340));

    const canvas = document.createElement('canvas');
    canvas.className = 'rkl-turntable-canvas';
    bTurntableBox.insertBefore(canvas, bHint);
    previewCanvas = canvas;

    try {
      previewRenderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
      previewRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      previewRenderer.setSize(w, h, false);
      previewRenderer.outputColorSpace = THREE.SRGBColorSpace;
      previewRenderer.toneMapping = THREE.ACESFilmicToneMapping;
      previewRenderer.toneMappingExposure = 1.18;
    } catch {
      canvas.remove();
      previewCanvas = null;
      return;
    }

    previewScene = new THREE.Scene();
    previewCamera = new THREE.PerspectiveCamera(42, w / h, 0.1, 30);

    // Neutral architectural studio softbox key + brushed silver rim + dark anodized graphite plinth.
    const hemi = new THREE.HemisphereLight(0xf4f6f9, 0x1e2024, 1.3);
    const key = new THREE.DirectionalLight(0xfff2dc, 2.45);
    key.position.set(3.5, 5.4, 4.0);
    const rim = new THREE.DirectionalLight(0xcad4e0, 1.15);
    rim.position.set(-4.0, 3.0, -3.5);
    previewScene.add(hemi, key, rim);

    previewPlinth = new THREE.Group();
    const deckGeo = new THREE.CylinderGeometry(1.75, 1.9, 0.16, 48);
    const deckMat = new THREE.MeshStandardMaterial({
      color: 0x1b1e23,
      roughness: 0.44,
      metalness: 0.52,
    });
    const deck = new THREE.Mesh(deckGeo, deckMat);
    deck.position.y = -0.08;

    const ringGeo = new THREE.TorusGeometry(1.74, 0.015, 12, 72);
    ringGeo.rotateX(Math.PI * 0.5);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xd99b26 });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.008;

    const floorGlowGeo = new THREE.CircleGeometry(2.5, 36);
    floorGlowGeo.rotateX(-Math.PI * 0.5);
    const floorGlowMat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.28,
    });
    const floorGlow = new THREE.Mesh(floorGlowGeo, floorGlowMat);
    floorGlow.position.y = -0.175;

    previewPlinth.add(deck, ring, floorGlow);
    previewScene.add(previewPlinth);

    previewModel = createKapcaiModel(quality);
    previewModel.setStyle(previewStyle);
    previewModel.setPose({
      steer: -0.16,
      lean: 0,
      wheelie: 0,
      superman: 0,
      wheelSpin: 0,
      throttle: 0.1,
      brake: 0,
      indicator: 0,
      blink: false,
    });
    previewScene.add(previewModel.group);

    let lastTs = performance.now();
    const tick = (now: number) => {
      if (activeMode !== 'bengkel' || !previewRenderer || !previewScene || !previewCamera || !previewModel) {
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      previewClock += dt;

      if (!previewDragging) {
        previewYaw += dt * 0.48;
      }
      const dist = 3.65;
      const horiz = Math.cos(previewPitch) * dist;
      previewCamera.position.set(
        Math.sin(previewYaw) * horiz,
        0.92 + Math.sin(previewPitch) * dist,
        Math.cos(previewYaw) * horiz,
      );
      previewCamera.lookAt(0, 0.72, 0);

      previewModel.setPose({
        steer: -0.14,
        lean: 0,
        wheelie: 0,
        superman: 0,
        wheelSpin: previewClock * 0.5,
        throttle: 0.15,
        brake: 0,
        indicator: 0,
        blink: false,
      });

      const r = bTurntableBox.getBoundingClientRect();
      const nw = Math.max(260, Math.round(r.width || 420));
      const nh = Math.max(220, Math.round(r.height || 340));
      if (previewCanvas && previewCanvas.width !== Math.round(nw * Math.min(window.devicePixelRatio || 1, 2))) {
        previewRenderer.setSize(nw, nh, false);
        previewCamera.aspect = nw / nh;
        previewCamera.updateProjectionMatrix();
      }
      previewRenderer.render(previewScene, previewCamera);
      previewRaf = requestAnimationFrame(tick);
    };
    previewRaf = requestAnimationFrame(tick);
  }

  // Delegate drag events to the stable container so recreated canvases always stay interactive.
  bTurntableBox.addEventListener('pointerdown', (ev) => {
    previewDragging = true;
    previewLastX = ev.clientX;
    previewLastY = ev.clientY;
    try {
      bTurntableBox.setPointerCapture(ev.pointerId);
    } catch {
      // Ignore synthetic pointer capture rejection.
    }
  });
  bTurntableBox.addEventListener('pointermove', (ev) => {
    if (!previewDragging) return;
    const dx = ev.clientX - previewLastX;
    const dy = ev.clientY - previewLastY;
    previewLastX = ev.clientX;
    previewLastY = ev.clientY;
    previewYaw -= dx * 0.012;
    previewPitch = Math.max(0.08, Math.min(0.85, previewPitch + dy * 0.008));
  });
  const stopDrag = () => {
    previewDragging = false;
  };
  bTurntableBox.addEventListener('pointerup', stopDrag);
  bTurntableBox.addEventListener('pointercancel', stopDrag);
  bTurntableBox.addEventListener('lostpointercapture', stopDrag);

  function renderBengkelParts(): void {
    bCashNum.textContent = String(Math.round(save.cash));
    bMsg.textContent = '';
    for (const k of ['paint', 'rim', 'sticker', 'exhaust'] as const) {
      bTabBtns[k].classList.toggle('is-active', k === bActiveTab);
    }
    bPartsGrid.innerHTML = '';

    const buyOrEquip = (
      owned: boolean,
      price: number,
      apply: () => void,
    ) => {
      if (owned) {
        apply();
        persistSave(save);
        callbacks.onApplyStyle({ ...save.style });
        previewStyle = { ...save.style };
        updatePreviewModel();
        renderBengkelParts();
        return;
      }
      if (save.cash < price) {
        bMsg.textContent = t('bengkel.notEnoughCash', lang);
        return;
      }
      save.cash -= price;
      apply();
      persistSave(save);
      callbacks.onApplyStyle({ ...save.style });
      callbacks.onPlayCash();
      previewStyle = { ...save.style };
      updatePreviewModel();
      renderBengkelParts();
    };

    const addCard = (
      label: string,
      swatchHex: number | null,
      owned: boolean,
      equipped: boolean,
      price: number,
      onPreview: () => void,
      onAction: () => void,
    ) => {
      const card = document.createElement('div');
      card.className = 'rkl-part-card';
      if (equipped) card.classList.add('is-equipped', 'is-selected');
      card.addEventListener('click', (ev) => {
        if ((ev.target as HTMLElement).tagName === 'BUTTON') return;
        onPreview();
        updatePreviewModel();
      });

      const top = document.createElement('div');
      top.className = 'rkl-swatch-row';
      if (swatchHex !== null) {
        const sw = document.createElement('span');
        sw.className = 'rkl-swatch';
        sw.style.background = `#${swatchHex.toString(16).padStart(6, '0')}`;
        top.appendChild(sw);
      }
      const nameEl = document.createElement('span');
      nameEl.className = 'rkl-part-name';
      nameEl.textContent = label;
      top.appendChild(nameEl);

      const priceEl = document.createElement('div');
      priceEl.className = 'rkl-part-price';
      priceEl.textContent = equipped
        ? t('bengkel.equipped', lang)
        : owned
          ? t('bengkel.owned', lang)
          : `RM ${price}`;

      const act = document.createElement('button');
      act.type = 'button';
      act.className = equipped
        ? 'rkl-btn rkl-btn-ghost rkl-part-action'
        : owned
          ? 'rkl-btn rkl-btn-teal rkl-part-action'
          : 'rkl-btn rkl-part-action';
      act.textContent = equipped
        ? t('bengkel.equipped', lang)
        : owned
          ? t('bengkel.equip', lang)
          : `${t('bengkel.buy', lang)} (RM ${price})`;
      act.disabled = equipped;
      act.addEventListener('click', onAction);

      card.append(top, priceEl, act);
      bPartsGrid.appendChild(card);
    };

    if (bActiveTab === 'paint') {
      for (const opt of PAINT_OPTIONS) {
        const owned = save.ownedPaints.includes(opt.hex);
        const equipped = save.style.paint === opt.hex;
        addCard(
          lang === 'bm' ? opt.nameBm : opt.nameEn,
          opt.hex,
          owned,
          equipped,
          opt.price,
          () => {
            previewStyle = { ...save.style, paint: opt.hex };
          },
          () => {
            buyOrEquip(owned, opt.price, () => {
              if (!save.ownedPaints.includes(opt.hex)) save.ownedPaints.push(opt.hex);
              save.style.paint = opt.hex;
            });
          },
        );
      }
    } else if (bActiveTab === 'rim') {
      for (const opt of RIM_OPTIONS) {
        const owned = save.ownedRims.includes(opt.hex);
        const equipped = save.style.rim === opt.hex;
        addCard(
          lang === 'bm' ? opt.nameBm : opt.nameEn,
          opt.hex,
          owned,
          equipped,
          opt.price,
          () => {
            previewStyle = { ...save.style, rim: opt.hex };
          },
          () => {
            buyOrEquip(owned, opt.price, () => {
              if (!save.ownedRims.includes(opt.hex)) save.ownedRims.push(opt.hex);
              save.style.rim = opt.hex;
            });
          },
        );
      }
    } else if (bActiveTab === 'sticker') {
      for (const opt of STICKER_OPTIONS) {
        const owned = save.ownedStickers.includes(opt.id);
        const equipped = save.style.sticker === opt.id;
        addCard(
          t(opt.key, lang),
          null,
          owned,
          equipped,
          opt.price,
          () => {
            previewStyle = { ...save.style, sticker: opt.id };
          },
          () => {
            buyOrEquip(owned, opt.price, () => {
              if (!save.ownedStickers.includes(opt.id)) save.ownedStickers.push(opt.id);
              save.style.sticker = opt.id;
            });
          },
        );
      }
    } else {
      for (const opt of EXHAUST_OPTIONS) {
        const owned = save.ownedExhausts.includes(opt.id);
        const equipped = save.style.exhaust === opt.id;
        addCard(
          t(opt.key, lang),
          null,
          owned,
          equipped,
          opt.price,
          () => {
            previewStyle = { ...save.style, exhaust: opt.id };
          },
          () => {
            buyOrEquip(owned, opt.price, () => {
              if (!save.ownedExhausts.includes(opt.id)) save.ownedExhausts.push(opt.id);
              save.style.exhaust = opt.id;
            });
          },
        );
      }
    }
  }

  // Interactive KL Street Map overlay.
  const mapModal = makeModal('KL Map');
  mapModal.closeBtn.addEventListener('click', callbacks.onCloseOverlay);

  const mapLayout = document.createElement('div');
  mapLayout.className = 'rkl-map-layout';
  const mapWrap = document.createElement('div');
  mapWrap.className = 'rkl-map-canvas-wrap';
  const mapCanvas = document.createElement('canvas');
  mapCanvas.className = 'rkl-map-canvas';
  mapCanvas.width = 960;
  mapCanvas.height = 680;
  const mapCtx = mapCanvas.getContext('2d');

  const zoomCtrl = document.createElement('div');
  zoomCtrl.className = 'rkl-map-zoom';
  const zIn = document.createElement('button');
  zIn.type = 'button';
  zIn.className = 'rkl-btn';
  zIn.textContent = '+';
  const zOut = document.createElement('button');
  zOut.type = 'button';
  zOut.className = 'rkl-btn';
  zOut.textContent = '-';
  const zReset = document.createElement('button');
  zReset.type = 'button';
  zReset.className = 'rkl-btn';
  zReset.textContent = 'BB';
  zoomCtrl.append(zIn, zOut, zReset);
  mapWrap.append(mapCanvas, zoomCtrl);

  const mapSide = document.createElement('div');
  mapSide.className = 'rkl-map-side';
  const legend = document.createElement('div');
  legend.className = 'rkl-legend';
  const travelHeading = document.createElement('div');
  travelHeading.className = 'rkl-setting-label';
  const travelList = document.createElement('div');
  travelList.className = 'rkl-travel-list';
  mapSide.append(legend, travelHeading, travelList);
  mapLayout.append(mapWrap, mapSide);
  mapModal.body.appendChild(mapLayout);

  let mapCenterX = 0;
  let mapCenterZ = -320;
  let mapScale = 0.22;
  let mapDragging = false;
  let mapLastX = 0;
  let mapLastY = 0;

  zIn.addEventListener('click', () => {
    mapScale = Math.min(1.6, mapScale * 1.32);
    drawFullMap();
  });
  zOut.addEventListener('click', () => {
    mapScale = Math.max(0.12, mapScale / 1.32);
    drawFullMap();
  });
  zReset.addEventListener('click', () => {
    mapCenterX = 0;
    mapCenterZ = -220;
    mapScale = 0.24;
    drawFullMap();
  });
  mapCanvas.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const factor = ev.deltaY < 0 ? 1.15 : 0.87;
    mapScale = Math.max(0.12, Math.min(1.6, mapScale * factor));
    drawFullMap();
  });
  mapCanvas.addEventListener('pointerdown', (ev) => {
    mapDragging = true;
    mapLastX = ev.clientX;
    mapLastY = ev.clientY;
    try {
      mapCanvas.setPointerCapture(ev.pointerId);
    } catch {
      // Ignore synthetic pointer capture rejection.
    }
  });
  mapCanvas.addEventListener('pointermove', (ev) => {
    if (!mapDragging) return;
    const dx = ev.clientX - mapLastX;
    const dy = ev.clientY - mapLastY;
    mapLastX = ev.clientX;
    mapLastY = ev.clientY;
    const rect = mapCanvas.getBoundingClientRect();
    const scaleX = mapCanvas.width / Math.max(1, rect.width);
    const scaleY = mapCanvas.height / Math.max(1, rect.height);
    mapCenterX -= (dx * scaleX) / mapScale;
    mapCenterZ -= (dy * scaleY) / mapScale;
    drawFullMap();
  });
  const stopMapDrag = () => {
    mapDragging = false;
  };
  mapCanvas.addEventListener('pointerup', stopMapDrag);
  mapCanvas.addEventListener('pointercancel', stopMapDrag);
  mapCanvas.addEventListener('lostpointercapture', stopMapDrag);

  function snapFastTravel(x: number, z: number): { x: number; z: number; heading: number } {
    const m = world.nearestEdge(x, z, 90, 0);
    if (m) {
      const out: Vec3 = { x: m.x, y: m.y, z: m.z };
      world.lanePoint(m.edge, m.s, 0, m.dir, out);
      const heading = Math.atan2(m.tx * m.dir, m.tz * m.dir);
      return { x: out.x, z: out.z, heading };
    }
    return { x: 0, z: 0, heading: 0.78 };
  }

  function renderMapSide(): void {
    legend.innerHTML = '';
    const entries: Array<[string, string]> = [
      [HUB_COLORS.mamak, t('map.legendMamak', lang)],
      [HUB_COLORS.bengkel, t('map.legendBengkel', lang)],
      [HUB_COLORS.sprint, t('map.legendSprint', lang)],
      [HUB_COLORS.tapau, t('map.legendTapau', lang)],
      ['#dc3545', t('map.legendCamera', lang)],
      ['#3b82f6', t('map.legendLandmark', lang)],
    ];
    for (const [color, text] of entries) {
      const row = document.createElement('div');
      row.className = 'rkl-legend-item';
      const dot = document.createElement('span');
      dot.className = 'rkl-dot';
      dot.style.background = color;
      const lbl = document.createElement('span');
      lbl.textContent = text;
      row.append(dot, lbl);
      legend.appendChild(row);
    }

    travelHeading.textContent = t('map.fastTravel', lang);
    travelList.innerHTML = '';
    for (const id of FAST_TRAVEL_IDS) {
      const lm = city.landmarks.find((l) => l.id === id);
      if (!lm) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rkl-btn';
      btn.style.textAlign = 'left';
      btn.style.fontSize = '12px';
      btn.textContent = lang === 'bm' && lm.nameBm ? lm.nameBm : lm.name;
      btn.addEventListener('click', () => {
        const dest = FAST_TRAVEL_OVERRIDES[lm.id] ?? snapFastTravel(lm.x, lm.z);
        callbacks.onFastTravel(dest.x, dest.z, dest.heading, lm.name);
      });
      travelList.appendChild(btn);
    }
  }

  function drawFullMap(): void {
    if (!mapCtx) return;
    const w = mapCanvas.width;
    const h = mapCanvas.height;
    const cx = w * 0.5;
    const cy = h * 0.5;

    mapCtx.clearRect(0, 0, w, h);
    mapCtx.fillStyle = '#101216';
    mapCtx.fillRect(0, 0, w, h);

    const toSX = (wx: number) => cx + (wx - mapCenterX) * mapScale;
    const toSY = (wz: number) => cy + (wz - mapCenterZ) * mapScale;

    // Road network edges in calm neutral obsidian cartography.
    for (const edge of city.edges) {
      if (edge.pts.length < 2) continue;
      mapCtx.strokeStyle = edge.elevated
        ? 'rgba(16, 185, 129, 0.68)'
        : edge.cls === 'trunk' || edge.cls === 'primary'
          ? 'rgba(229, 160, 13, 0.56)'
          : 'rgba(205, 210, 220, 0.24)';
      mapCtx.lineWidth = edge.elevated ? 2.6 : edge.width >= 10 ? 2.0 : 1.0;
      mapCtx.beginPath();
      for (let i = 0; i < edge.pts.length; i++) {
        const sx = toSX(edge.pts[i][0]);
        const sy = toSY(edge.pts[i][2]);
        if (i === 0) mapCtx.moveTo(sx, sy);
        else mapCtx.lineTo(sx, sy);
      }
      mapCtx.stroke();
    }

    // KL Monorail spine.
    if (city.monorail.length >= 2) {
      mapCtx.save();
      mapCtx.strokeStyle = '#0b6e4f';
      mapCtx.lineWidth = 3.2;
      mapCtx.setLineDash([8, 6]);
      mapCtx.beginPath();
      for (let i = 0; i < city.monorail.length; i++) {
        const sx = toSX(city.monorail[i][0]);
        const sy = toSY(city.monorail[i][2]);
        if (i === 0) mapCtx.moveTo(sx, sy);
        else mapCtx.lineTo(sx, sy);
      }
      mapCtx.stroke();
      mapCtx.restore();
    }

    // AES cameras.
    mapCtx.fillStyle = '#dc3545';
    for (const cam of city.cameras) {
      const sx = toSX(cam.x);
      const sy = toSY(cam.z);
      mapCtx.beginPath();
      mapCtx.arc(sx, sy, 4.5, 0, Math.PI * 2);
      mapCtx.fill();
    }

    // Hubs.
    for (const hub of city.hubs) {
      const sx = toSX(hub.x);
      const sy = toSY(hub.z);
      mapCtx.fillStyle = HUB_COLORS[hub.kind] ?? '#3b82f6';
      mapCtx.beginPath();
      mapCtx.arc(sx, sy, 5, 0, Math.PI * 2);
      mapCtx.fill();
    }

    // Landmarks + crisp labels in brand sans font.
    mapCtx.font = '600 13px "Plus Jakarta Sans", -apple-system, sans-serif';
    mapCtx.textAlign = 'center';
    for (const lm of city.landmarks) {
      const sx = toSX(lm.x);
      const sy = toSY(lm.z);
      mapCtx.fillStyle = '#3b82f6';
      mapCtx.beginPath();
      mapCtx.arc(sx, sy, 5.5, 0, Math.PI * 2);
      mapCtx.fill();
      mapCtx.strokeStyle = '#101216';
      mapCtx.lineWidth = 3.5;
      const lbl = lang === 'bm' && lm.nameBm ? lm.nameBm : lm.name;
      mapCtx.strokeText(lbl, sx, sy - 10);
      mapCtx.fillStyle = '#f4f3ef';
      mapCtx.fillText(lbl, sx, sy - 10);
    }

    // Job waypoint.
    if (jobTarget) {
      mapCtx.strokeStyle = '#e5a00d';
      mapCtx.lineWidth = 3;
      mapCtx.beginPath();
      mapCtx.arc(toSX(jobTarget.x), toSY(jobTarget.z), 12, 0, Math.PI * 2);
      mapCtx.stroke();
    }

    // Player chevron.
    const px = toSX(playerPos.x);
    const py = toSY(playerPos.z);
    const ang = Math.atan2(Math.cos(playerHeading), Math.sin(playerHeading));
    mapCtx.save();
    mapCtx.translate(px, py);
    mapCtx.rotate(ang + Math.PI * 0.5);
    mapCtx.fillStyle = '#e5a00d';
    mapCtx.strokeStyle = '#101216';
    mapCtx.lineWidth = 2.5;
    mapCtx.beginPath();
    mapCtx.moveTo(0, -12);
    mapCtx.lineTo(8, 10);
    mapCtx.lineTo(0, 5);
    mapCtx.lineTo(-8, 10);
    mapCtx.closePath();
    mapCtx.fill();
    mapCtx.stroke();
    mapCtx.restore();
  }

  // Photo Album overlay.
  const albumModal = makeModal('Album');
  albumModal.closeBtn.addEventListener('click', callbacks.onCloseOverlay);
  const albumOpenCamBtn = document.createElement('button');
  albumOpenCamBtn.type = 'button';
  albumOpenCamBtn.className = 'rkl-btn rkl-btn-primary';
  albumOpenCamBtn.style.marginBottom = '12px';
  albumOpenCamBtn.addEventListener('click', callbacks.onOpenCamera);
  const albumGrid = document.createElement('div');
  albumGrid.className = 'rkl-album-grid';
  albumModal.body.append(albumOpenCamBtn, albumGrid);

  function renderAlbum(): void {
    const byId = new Map(save.album.map((e) => [e.landmarkId, e]));
    const count = PHOTO_HUNT_IDS.filter((id) => byId.has(id)).length;
    albumModal.subEl.textContent = `${t('jobs.photoProgress', lang)}: ${count} / ${PHOTO_HUNT_IDS.length}`;
    albumOpenCamBtn.textContent = t('album.takePhoto', lang);
    albumGrid.innerHTML = '';

    for (const id of PHOTO_HUNT_IDS) {
      const lm = city.landmarks.find((l) => l.id === id);
      const entry = byId.get(id);
      const card = document.createElement('div');
      card.className = 'rkl-album-card';
      const thumb = document.createElement('div');
      thumb.className = 'rkl-album-thumb';
      if (entry?.dataUrl && SAFE_PHOTO_DATA_URL_RE.test(entry.dataUrl)) {
        const img = document.createElement('img');
        img.src = entry.dataUrl;
        img.alt = lm?.name ?? id;
        thumb.appendChild(img);
      } else {
        thumb.textContent = entry ? t('album.captured', lang) : t('album.missing', lang);
      }
      const info = document.createElement('div');
      info.className = 'rkl-album-info';
      const nameEl = document.createElement('div');
      nameEl.className = 'rkl-album-name';
      nameEl.textContent = lm ? (lang === 'bm' && lm.nameBm ? lm.nameBm : lm.name) : id;
      const starsEl = document.createElement('div');
      starsEl.className = 'rkl-album-stars';
      const sCount = entry?.stars ?? 0;
      starsEl.textContent = `${'\u2605'.repeat(sCount)}${'\u2606'.repeat(3 - sCount)}`;
      info.append(nameEl, starsEl);
      card.append(thumb, info);
      albumGrid.appendChild(card);
    }
  }

  // Settings overlay.
  const settingsModal = makeModal('Settings');
  settingsModal.closeBtn.addEventListener('click', () => {
    settingsOpen = false;
    settingsModal.backdrop.classList.add('is-hidden');
  });

  const settingsGrid = document.createElement('div');
  settingsGrid.className = 'rkl-settings-grid';
  const ctrlBlock = document.createElement('div');
  ctrlBlock.className = 'rkl-setting-block';
  ctrlBlock.style.marginTop = '12px';
  settingsModal.body.append(settingsGrid, ctrlBlock);

  function renderSettings(): void {
    settingsModal.titleEl.textContent = t('settings.title', lang);
    settingsModal.closeLabel.textContent = t('settings.close', lang);
    settingsGrid.innerHTML = '';

    const makeBlock = (label: string): { el: HTMLDivElement; row: HTMLDivElement } => {
      const el = document.createElement('div');
      el.className = 'rkl-setting-block';
      const lbl = document.createElement('div');
      lbl.className = 'rkl-setting-label';
      lbl.textContent = label;
      const row = document.createElement('div');
      row.className = 'rkl-seg-row';
      el.append(lbl, row);
      settingsGrid.appendChild(el);
      return { el, row };
    };

    const makeOpt = (row: HTMLElement, text: string, active: boolean, fn: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = active ? 'rkl-btn rkl-seg-btn is-active' : 'rkl-btn rkl-seg-btn';
      b.textContent = text;
      b.addEventListener('click', () => {
        callbacks.onUnlockAudio();
        fn();
        renderSettings();
      });
      row.appendChild(b);
    };

    const langBlk = makeBlock(t('settings.language', lang));
    makeOpt(langBlk.row, t('settings.langEn', lang), lang === 'en', () => callbacks.onSetLang('en'));
    makeOpt(langBlk.row, t('settings.langBm', lang), lang === 'bm', () => callbacks.onSetLang('bm'));

    const glossBlk = makeBlock(t('settings.gloss', lang));
    makeOpt(glossBlk.row, 'ON', save.showGloss, () => callbacks.onSetGloss(true));
    makeOpt(glossBlk.row, 'OFF', !save.showGloss, () => callbacks.onSetGloss(false));

    const qualBlk = makeBlock(t('settings.quality', lang));
    makeOpt(qualBlk.row, t('settings.qualityHigh', lang), curQuality === 'high', () => {
      curQuality = 'high';
      callbacks.onSetQuality('high');
    });
    makeOpt(qualBlk.row, t('settings.qualityLow', lang), curQuality === 'low', () => {
      curQuality = 'low';
      callbacks.onSetQuality('low');
    });

    const timeBlk = makeBlock(t('settings.timeOfDay', lang));
    makeOpt(timeBlk.row, t('settings.timeDawn', lang), Math.abs(curHour - 6.5) < 1.2, () => {
      curHour = 6.5;
      callbacks.onSetHour(6.5);
    });
    makeOpt(timeBlk.row, t('settings.timeNoon', lang), curHour >= 10 && curHour < 17.5, () => {
      curHour = 15.75;
      callbacks.onSetHour(15.75);
    });
    makeOpt(timeBlk.row, t('settings.timeDusk', lang), curHour >= 17.5 && curHour < 20.5, () => {
      curHour = 18.75;
      callbacks.onSetHour(18.75);
    });
    makeOpt(timeBlk.row, t('settings.timeNight', lang), curHour >= 20.5 || curHour < 4.5, () => {
      curHour = 21.5;
      callbacks.onSetHour(21.5);
    });

    const rainBlk = makeBlock(t('settings.rain', lang));
    makeOpt(rainBlk.row, t('settings.rainDry', lang), curRain < 0.1, () => {
      curRain = 0;
      callbacks.onSetRain(0);
    });
    makeOpt(rainBlk.row, t('settings.rainDrizzle', lang), curRain >= 0.1 && curRain < 0.75, () => {
      curRain = 0.45;
      callbacks.onSetRain(0.45);
    });
    makeOpt(rainBlk.row, t('settings.rainMonsoon', lang), curRain >= 0.75, () => {
      curRain = 1.0;
      callbacks.onSetRain(1.0);
    });

    const audBlk = makeBlock(t('settings.audio', lang));
    makeOpt(audBlk.row, t('settings.audioUnmute', lang), !curMuted, () => {
      curMuted = false;
      callbacks.onSetMuted(false);
    });
    makeOpt(audBlk.row, t('settings.audioMute', lang), curMuted, () => {
      curMuted = true;
      callbacks.onSetMuted(true);
    });

    ctrlBlock.innerHTML = '';
    const cLbl = document.createElement('div');
    cLbl.className = 'rkl-setting-label';
    cLbl.textContent = t('settings.controls', lang);
    const ul = document.createElement('ul');
    ul.className = 'rkl-controls-list';
    for (const k of [
      'settings.ctrlRide',
      'settings.ctrlStunt',
      'settings.ctrlSignal',
      'settings.ctrlHorn',
      'settings.ctrlCamera',
      'settings.ctrlFoot',
      'settings.ctrlRecall',
      'settings.ctrlRadio',
      'settings.ctrlMap',
      'settings.ctrlPhoto',
      'settings.ctrlWeather',
    ] as const) {
      const li = document.createElement('li');
      li.textContent = t(k, lang);
      ul.appendChild(li);
    }
    ctrlBlock.append(cLbl, ul);
  }

  function applyLabels(): void {
    titleLangBtn.textContent = lang === 'en' ? 'BM' : 'EN';
    titleSub.textContent = `${t('title.tagline', lang)}. ${t('title.subtitle', lang)}`;
    tPlayBtn.label.textContent = t('title.play', lang);
    tSprintBtn.label.textContent = t('jobs.sprintTitle', lang);
    tTapauBtn.label.textContent = t('jobs.tapauTitle', lang);
    tBengkelBtn.label.textContent = t('bengkel.title', lang);
    tMapBtn.label.textContent = t('map.title', lang);
    tAlbumBtn.label.textContent = t('album.title', lang);
    tSettingsBtn.label.textContent = t('settings.title', lang);
    titleHint.textContent = t('title.controlsHint', lang);

    bengkel.titleEl.textContent = t('bengkel.title', lang);
    bengkel.subEl.textContent = t('bengkel.subtitle', lang);
    bengkel.closeLabel.textContent = t('bengkel.close', lang);
    bHint.textContent = t('bengkel.previewHint', lang);
    bCashLbl.textContent = t('hud.walletLabel', lang);
    bTabBtns.paint.textContent = t('bengkel.tabPaint', lang);
    bTabBtns.rim.textContent = t('bengkel.tabRims', lang);
    bTabBtns.sticker.textContent = t('bengkel.tabStickers', lang);
    bTabBtns.exhaust.textContent = t('bengkel.tabExhaust', lang);

    mapModal.titleEl.textContent = t('map.title', lang);
    mapModal.closeLabel.textContent = t('map.close', lang);

    albumModal.titleEl.textContent = t('album.title', lang);
    albumModal.closeLabel.textContent = t('album.close', lang);

    if (activeMode === 'bengkel') renderBengkelParts();
    if (activeMode === 'map') {
      renderMapSide();
      drawFullMap();
    }
    if (activeMode === 'album') renderAlbum();
    if (settingsOpen) renderSettings();
  }

  function setMode(mode: GameMode): void {
    activeMode = mode;

    titleOverlay.classList.toggle('is-hidden', mode !== 'title');
    bengkel.backdrop.classList.toggle('is-hidden', mode !== 'bengkel');
    mapModal.backdrop.classList.toggle('is-hidden', mode !== 'map');
    albumModal.backdrop.classList.toggle('is-hidden', mode !== 'album');

    if (mode !== 'bengkel') {
      disposeBengkelScene();
    }
    if (mode === 'bengkel') {
      renderBengkelParts();
      if (startRaf !== null) cancelAnimationFrame(startRaf);
      startRaf = requestAnimationFrame(() => {
        startRaf = null;
        startBengkelScene();
      });
    } else if (mode === 'map') {
      mapCenterX = playerPos.x;
      mapCenterZ = playerPos.z;
      renderMapSide();
      drawFullMap();
    } else if (mode === 'album') {
      renderAlbum();
    }
  }

  root.append(
    titleOverlay,
    bengkel.backdrop,
    mapModal.backdrop,
    albumModal.backdrop,
    settingsModal.backdrop,
  );
  applyLabels();
  setMode('title');

  return {
    get settingsOpen() {
      return settingsOpen;
    },
    setMode,
    openSettings() {
      settingsOpen = true;
      renderSettings();
      settingsModal.backdrop.classList.remove('is-hidden');
    },
    closeSettings() {
      settingsOpen = false;
      settingsModal.backdrop.classList.add('is-hidden');
    },
    setLang(nextLang: Lang) {
      lang = nextLang;
      applyLabels();
    },
    syncState(opts) {
      curHour = opts.hour;
      curRain = opts.rain;
      curMuted = opts.muted;
      curQuality = opts.quality;
      playerPos = opts.playerPos;
      playerHeading = opts.playerHeading;
      jobTarget = opts.jobTarget;
      if (activeMode === 'map') drawFullMap();
    },
    dispose() {
      disposeBengkelScene();
      titleOverlay.remove();
      bengkel.backdrop.remove();
      mapModal.backdrop.remove();
      albumModal.backdrop.remove();
      settingsModal.backdrop.remove();
    },
  };
}
