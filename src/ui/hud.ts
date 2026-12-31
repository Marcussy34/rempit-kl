import type {
  CityData,
  DistrictId,
  HudState,
  Lang,
  SamanCardData,
  SubtitleData,
  TrafficCar,
  Vec3,
} from '../core/types.ts';
import { t } from './i18n.ts';
import { createIcon, type IconName } from './icons.ts';

export interface HudCallbacks {
  onCycleCamera(): void;
  onOpenMap(): void;
  onOpenBengkel(): void;
  onCycleWeather(): void;
  onCycleRadio(): void;
  onEnterPhoto(): void;
  onToggleLang(): void;
  onToggleMute(): void;
  onOpenSettings(): void;
  onSnapPhoto(): void;
  onExitPhoto(): void;
}

export interface HudController {
  readonly menuOpen: boolean;
  closeMenu(): void;
  update(
    dt: number,
    state: HudState,
    extra: {
      playerPos: Vec3;
      playerHeading: number;
      wheelie: boolean;
      superman: boolean;
      indicator: -1 | 0 | 1;
      blink: boolean;
      policeUnits: readonly TrafficCar[];
      jobTarget: Vec3 | null;
      jobLine: string;
    },
  ): void;
  showCombo(label: string, duration?: number): void;
  showSubtitle(sub: SubtitleData, duration?: number): void;
  showSaman(card: SamanCardData): void;
  triggerPhotoFlash(): void;
  setLang(lang: Lang): void;
  dispose(): void;
}

const DISTRICT_LABELS: Record<DistrictId, { en: string; bm: string }> = {
  bukit_bintang: { en: 'Bukit Bintang', bm: 'Bukit Bintang' },
  jalan_alor: { en: 'Jalan Alor', bm: 'Jalan Alor' },
  klcc: { en: 'KLCC', bm: 'KLCC' },
  trx: { en: 'TRX', bm: 'TRX' },
  kampung_baru: { en: 'Kampung Baru', bm: 'Kampung Baru' },
  heritage: { en: 'Heritage Core', bm: 'Pusat Warisan' },
  city: { en: 'KL City', bm: 'Bandar KL' },
};

const HUB_COLORS: Record<string, string> = {
  mamak: '#e5a00d',
  bengkel: '#0b6e4f',
  sprint: '#eab308',
  tapau: '#ea580c',
  landmark: '#3b82f6',
};

// Minimal busdriver.sg-inspired HUD with cached DOM diffs and a collapsible quick-action drawer.
export function createHud(
  root: HTMLElement,
  city: CityData,
  initialLang: Lang,
  callbacks: HudCallbacks,
): HudController {
  const hud = document.createElement('div');
  hud.className = 'rkl-hud is-hidden';

  // Top-left: compact translucent RM chip + heat stars (hidden when heat === 0).
  const status = document.createElement('div');
  status.className = 'rkl-status';

  const statusBar = document.createElement('div');
  statusBar.className = 'rkl-status-bar';

  const cashWrap = document.createElement('div');
  cashWrap.className = 'rkl-cash-wrap';
  const cashLbl = document.createElement('span');
  cashLbl.className = 'rkl-micro-label';
  const cashVal = document.createElement('span');
  cashVal.className = 'rkl-cash';
  const cashCur = document.createElement('span');
  cashCur.className = 'rkl-cash-cur';
  cashCur.textContent = 'RM';
  const cashNum = document.createElement('span');
  cashNum.textContent = '250';
  cashVal.append(cashCur, cashNum);
  cashWrap.append(cashLbl, cashVal);

  const div = document.createElement('div');
  div.className = 'rkl-divider is-hidden';

  const heatWrap = document.createElement('div');
  heatWrap.className = 'rkl-heat-wrap is-hidden';
  const heatLbl = document.createElement('span');
  heatLbl.className = 'rkl-micro-label';
  const starsRow = document.createElement('div');
  starsRow.className = 'rkl-stars';
  const starEls: HTMLSpanElement[] = [];
  for (let i = 0; i < 3; i++) {
    const s = document.createElement('span');
    s.className = 'rkl-star';
    s.textContent = '\u2605';
    starsRow.appendChild(s);
    starEls.push(s);
  }
  heatWrap.append(heatLbl, starsRow);

  statusBar.append(cashWrap, div, heatWrap);

  const pillsRow = document.createElement('div');
  pillsRow.className = 'rkl-pills-row';
  const heatPill = document.createElement('span');
  heatPill.className = 'rkl-pill rkl-pill-heat is-hidden';
  const boostPill = document.createElement('span');
  boostPill.className = 'rkl-pill rkl-pill-boost is-hidden';
  pillsRow.append(heatPill, boostPill);

  const jobCard = document.createElement('div');
  jobCard.className = 'rkl-panel rkl-job-card is-hidden';
  const jobTitle = document.createElement('div');
  jobTitle.className = 'rkl-job-title';
  const jobMeta = document.createElement('div');
  jobMeta.className = 'rkl-job-meta';
  const jobLineEl = document.createElement('span');
  const jobTimerEl = document.createElement('span');
  jobMeta.append(jobLineEl, jobTimerEl);
  jobCard.append(jobTitle, jobMeta);

  status.append(statusBar, pillsRow, jobCard);

  // Top-right: only two compact translucent pills (CAM and MENU).
  const toolbar = document.createElement('div');
  toolbar.className = 'rkl-toolbar';

  const btnCam = document.createElement('button');
  btnCam.type = 'button';
  btnCam.className = 'rkl-tool-btn';
  const camText = document.createElement('span');
  camText.textContent = 'CAM';
  btnCam.append(createIcon('camera', 14), camText);
  btnCam.addEventListener('click', callbacks.onCycleCamera);

  const btnMenu = document.createElement('button');
  btnMenu.type = 'button';
  btnMenu.className = 'rkl-tool-btn rkl-menu-btn';
  btnMenu.setAttribute('aria-expanded', 'false');
  btnMenu.setAttribute('aria-controls', 'rkl-menu-drawer');
  const menuText = document.createElement('span');
  menuText.textContent = 'MENU';
  btnMenu.append(createIcon('menu', 14), menuText);

  toolbar.append(btnCam, btnMenu);

  // Floating glassmorphic quick-action drawer tucked under top-right toolbar.
  const menuDrawer = document.createElement('div');
  menuDrawer.id = 'rkl-menu-drawer';
  menuDrawer.className = 'rkl-menu-drawer is-hidden';
  menuDrawer.setAttribute('role', 'menu');

  let menuOpen = false;

  function setMenuOpen(open: boolean): void {
    menuOpen = open;
    menuDrawer.classList.toggle('is-hidden', !open);
    btnMenu.classList.toggle('is-open', open);
    btnMenu.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function closeMenu(): void {
    if (menuOpen) setMenuOpen(false);
  }

  btnMenu.addEventListener('click', (ev) => {
    ev.stopPropagation();
    setMenuOpen(!menuOpen);
  });

  const makeDrawerItem = (
    iconName: IconName,
    onClick: () => void,
    accent = false,
  ): {
    btn: HTMLButtonElement;
    main: HTMLSpanElement;
    icon: SVGSVGElement;
    label: HTMLSpanElement;
    meta: HTMLSpanElement;
  } => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('role', 'menuitem');
    btn.className = accent ? 'rkl-drawer-item is-accent' : 'rkl-drawer-item';
    const main = document.createElement('span');
    main.className = 'rkl-drawer-main';
    const icon = createIcon(iconName, 15);
    const label = document.createElement('span');
    label.className = 'rkl-drawer-label';
    main.append(icon, label);
    const meta = document.createElement('span');
    meta.className = 'rkl-drawer-meta';
    btn.append(main, meta);
    btn.addEventListener('click', () => {
      closeMenu();
      onClick();
    });
    menuDrawer.appendChild(btn);
    return { btn, main, icon, label, meta };
  };

  const addDrawerSep = () => {
    const sep = document.createElement('div');
    sep.className = 'rkl-drawer-sep';
    sep.setAttribute('role', 'separator');
    menuDrawer.appendChild(sep);
  };

  const itemBengkel = makeDrawerItem('wrench', callbacks.onOpenBengkel, true);
  const itemMap = makeDrawerItem('map', callbacks.onOpenMap);
  const itemPhoto = makeDrawerItem('camera', callbacks.onEnterPhoto);
  addDrawerSep();
  const itemSky = makeDrawerItem('sun', callbacks.onCycleWeather);
  const itemRadio = makeDrawerItem('radio', callbacks.onCycleRadio);
  addDrawerSep();
  const itemLang = makeDrawerItem('globe', callbacks.onToggleLang);
  const itemMute = makeDrawerItem('volume', callbacks.onToggleMute);
  const itemSettings = makeDrawerItem('settings', callbacks.onOpenSettings);

  // Close drawer cleanly on outside click/tap.
  const onDocPointerDown = (ev: PointerEvent) => {
    if (!menuOpen) return;
    const target = ev.target as Node | null;
    if (target && (menuDrawer.contains(target) || toolbar.contains(target))) return;
    closeMenu();
  };
  document.addEventListener('pointerdown', onDocPointerDown);

  // Combo toast.
  const comboEl = document.createElement('div');
  comboEl.className = 'rkl-combo';

  // AES Saman flash overlay + card.
  const flashOverlay = document.createElement('div');
  flashOverlay.className = 'rkl-saman-flash-overlay';

  const samanCard = document.createElement('div');
  samanCard.className = 'rkl-saman-card is-hidden';
  const samanHead = document.createElement('div');
  samanHead.className = 'rkl-saman-head';
  const samanTitleEl = document.createElement('span');
  const samanTag = document.createElement('span');
  samanTag.className = 'rkl-saman-tag';
  samanTag.textContent = 'AES';
  samanHead.append(samanTitleEl, samanTag);

  const samanPhoto = document.createElement('div');
  samanPhoto.className = 'rkl-saman-photo';
  const samanPlate = document.createElement('span');
  samanPlate.textContent = 'WKL 1337';
  const samanCamStamp = document.createElement('span');
  samanCamStamp.textContent = 'POLIS TRAFIK';
  samanPhoto.append(samanPlate, samanCamStamp);

  const samanGrid = document.createElement('div');
  samanGrid.className = 'rkl-saman-grid';
  const smSpeedLbl = document.createElement('span');
  const smSpeedVal = document.createElement('span');
  smSpeedVal.className = 'val';
  const smLimitLbl = document.createElement('span');
  const smLimitVal = document.createElement('span');
  smLimitVal.className = 'val';
  const smFineLbl = document.createElement('span');
  const smFineVal = document.createElement('span');
  smFineVal.className = 'val rkl-saman-fine';
  const smStreetLbl = document.createElement('span');
  const smStreetVal = document.createElement('span');
  smStreetVal.className = 'val';
  samanGrid.append(
    smSpeedLbl,
    smSpeedVal,
    smLimitLbl,
    smLimitVal,
    smFineLbl,
    smFineVal,
    smStreetLbl,
    smStreetVal,
  );

  const samanDismiss = document.createElement('button');
  samanDismiss.type = 'button';
  samanDismiss.className = 'rkl-btn rkl-btn-danger';
  samanDismiss.style.width = '100%';
  samanDismiss.addEventListener('click', () => {
    samanTimer = 0;
    samanCard.classList.add('is-hidden');
  });
  samanCard.append(samanHead, samanPhoto, samanGrid, samanDismiss);

  // Bottom-left frameless circular mini-map + district name + Malaysian highway-green street pill.
  const miniWrap = document.createElement('div');
  miniWrap.className = 'rkl-minimap-wrap';

  const miniRing = document.createElement('div');
  miniRing.className = 'rkl-minimap-ring';
  const miniCanvas = document.createElement('canvas');
  miniCanvas.className = 'rkl-minimap-canvas';
  miniCanvas.width = 240;
  miniCanvas.height = 240;
  const miniCtx = miniCanvas.getContext('2d');
  const northBadge = document.createElement('span');
  northBadge.className = 'rkl-minimap-north';
  northBadge.textContent = 'N';
  miniRing.append(miniCanvas, northBadge);

  const navText = document.createElement('div');
  navText.className = 'rkl-nav-text';
  const districtLabel = document.createElement('div');
  districtLabel.className = 'rkl-nav-district';
  districtLabel.textContent = 'Bukit Bintang';
  const streetLabel = document.createElement('div');
  streetLabel.className = 'rkl-minimap-street';
  streetLabel.textContent = 'Jalan Sultan Ismail';
  navText.append(districtLabel, streetLabel);

  miniWrap.append(miniRing, navText);

  // Bottom-center prompt + Manglish subtitle bar.
  const centerBottom = document.createElement('div');
  centerBottom.className = 'rkl-center-bottom';
  const promptEl = document.createElement('div');
  promptEl.className = 'rkl-prompt is-hidden';
  const subBox = document.createElement('div');
  subBox.className = 'rkl-subtitle is-hidden';
  const subSpeaker = document.createElement('div');
  subSpeaker.className = 'rkl-sub-speaker';
  const subText = document.createElement('div');
  subText.className = 'rkl-sub-text';
  const subEn = document.createElement('div');
  subEn.className = 'rkl-sub-en';
  subBox.append(subSpeaker, subText, subEn);
  centerBottom.append(promptEl, subBox);

  // Bottom-right frameless speedometer + Malaysian speed limit sign + compact gear badge.
  const speedo = document.createElement('div');
  speedo.className = 'rkl-speedo';

  const badges = document.createElement('div');
  badges.className = 'rkl-badges';
  const indL = document.createElement('span');
  indL.className = 'rkl-ind';
  indL.textContent = '\u25C0';
  const stuntBadge = document.createElement('span');
  stuntBadge.className = 'rkl-stunt-badge is-hidden';
  const indR = document.createElement('span');
  indR.className = 'rkl-ind';
  indR.textContent = '\u25B6';
  badges.append(indL, stuntBadge, indR);

  const speedNum = document.createElement('div');
  speedNum.className = 'rkl-speed-num';
  speedNum.textContent = '0';

  const rpmBar = document.createElement('div');
  rpmBar.className = 'rkl-rpm-bar';
  const rpmSegs: HTMLDivElement[] = [];
  for (let i = 0; i < 12; i++) {
    const seg = document.createElement('div');
    seg.className = 'rkl-rpm-seg';
    rpmBar.appendChild(seg);
    rpmSegs.push(seg);
  }

  const speedoMeta = document.createElement('div');
  speedoMeta.className = 'rkl-speedo-meta';
  const gearBox = document.createElement('div');
  gearBox.className = 'rkl-gear-box';
  const gearLbl = document.createElement('span');
  gearLbl.textContent = 'G';
  const gearVal = document.createElement('span');
  gearVal.className = 'rkl-gear-val';
  gearVal.textContent = '1';
  gearBox.append(gearLbl, gearVal);

  const limitSign = document.createElement('div');
  limitSign.className = 'rkl-limit-sign';
  limitSign.textContent = '50';

  const speedUnit = document.createElement('span');
  speedUnit.className = 'rkl-speed-unit';
  speedUnit.textContent = 'km/h';

  speedoMeta.append(gearBox, limitSign, speedUnit);
  speedo.append(badges, speedNum, rpmBar, speedoMeta);

  // Photo viewfinder + shutter controls.
  const viewfinder = document.createElement('div');
  viewfinder.className = 'rkl-viewfinder is-hidden';
  const photoBar = document.createElement('div');
  photoBar.className = 'rkl-panel rkl-photo-bar is-hidden';
  const photoSnapBtn = document.createElement('button');
  photoSnapBtn.type = 'button';
  photoSnapBtn.className = 'rkl-btn rkl-btn-primary';
  photoSnapBtn.addEventListener('click', callbacks.onSnapPhoto);
  const photoBackBtn = document.createElement('button');
  photoBackBtn.type = 'button';
  photoBackBtn.className = 'rkl-btn';
  photoBackBtn.addEventListener('click', callbacks.onExitPhoto);
  photoBar.append(photoSnapBtn, photoBackBtn);

  hud.append(
    status,
    toolbar,
    menuDrawer,
    comboEl,
    samanCard,
    miniWrap,
    centerBottom,
    speedo,
    viewfinder,
    photoBar,
  );
  root.append(hud, flashOverlay);

  let lang: Lang = initialLang;
  let comboTimer = 0;
  let subTimer = 0;
  let samanTimer = 0;
  let miniMapAccum = 1;
  let lastCash = -1;
  let lastKmh = -1;
  let lastLimit = -1;
  let lastGear = -1;
  let lastHeat = -1;
  let lastRadio = '';
  let lastDistrict = '';
  let lastStreet = '';
  let lastPrompt = '';
  let lastMuted: boolean | null = null;
  let lastPhotoMode = false;

  function applyStaticLabels(): void {
    cashLbl.textContent = t('hud.walletLabel', lang);
    heatLbl.textContent = t('hud.heatLabel', lang);
    camText.textContent = lang === 'en' ? 'CAM' : 'KAM';
    menuText.textContent = lang === 'en' ? 'MENU' : 'MENU';

    itemBengkel.label.textContent = 'Bengkel';
    itemBengkel.meta.textContent = lang === 'en' ? 'Tune' : 'Mod';
    itemMap.label.textContent = lang === 'en' ? 'KL Map' : 'Peta KL';
    itemMap.meta.textContent = 'M';
    itemSky.label.textContent = lang === 'en' ? 'Sky / Weather' : 'Cuaca';
    itemSky.meta.textContent = 'T';
    itemRadio.label.textContent = 'Radio';
    itemRadio.meta.textContent = lastRadio || 'Q';
    itemPhoto.label.textContent = lang === 'en' ? 'Photo Mode' : 'Mod Foto';
    itemPhoto.meta.textContent = 'P';
    itemLang.label.textContent = lang === 'en' ? 'Bahasa Melayu' : 'English';
    itemLang.meta.textContent = lang === 'en' ? 'BM' : 'EN';
    itemMute.label.textContent = lastMuted
      ? lang === 'en'
        ? 'Unmute Audio'
        : 'Aktifkan Bunyi'
      : lang === 'en'
        ? 'Mute Audio'
        : 'Senyapkan';
    itemMute.meta.textContent = lastMuted ? 'OFF' : 'ON';
    itemSettings.label.textContent = lang === 'en' ? 'Settings' : 'Tetapan';
    itemSettings.meta.textContent = 'ESC';

    samanTitleEl.textContent = t('hud.samanTitle', lang);
    smSpeedLbl.textContent = t('hud.samanSpeed', lang);
    smLimitLbl.textContent = t('hud.samanLimit', lang);
    smFineLbl.textContent = t('hud.samanFine', lang);
    smStreetLbl.textContent = t('hud.samanStreet', lang);
    samanDismiss.textContent = t('hud.samanDismiss', lang);
    photoSnapBtn.textContent = t('jobs.photoSnap', lang);
    photoBackBtn.textContent = t('hud.cameraChase', lang);
  }

  function triggerPhotoFlash(): void {
    flashOverlay.classList.add('is-flashing');
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        flashOverlay.classList.remove('is-flashing');
      });
    });
  }

  function drawMiniMap(
    playerPos: Vec3,
    heading: number,
    policeUnits: readonly TrafficCar[],
    jobTarget: Vec3 | null,
    blink: boolean,
  ): void {
    if (!miniCtx) return;
    const w = miniCanvas.width;
    const h = miniCanvas.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const rangeM = 250;
    const scale = w / (rangeM * 2);

    // Clean warm-slate urban base matching the reference circular mini-map style.
    miniCtx.clearRect(0, 0, w, h);
    miniCtx.fillStyle = '#9b9e96';
    miniCtx.fillRect(0, 0, w, h);

    // Soft urban block rings for subtle figure-ground depth.
    miniCtx.fillStyle = '#b4b7af';
    miniCtx.beginPath();
    miniCtx.arc(cx, cy, w * 0.42, 0, Math.PI * 2);
    miniCtx.fill();
    miniCtx.fillStyle = '#9b9e96';
    miniCtx.beginPath();
    miniCtx.arc(cx, cy, w * 0.25, 0, Math.PI * 2);
    miniCtx.fill();

    // Draw nearby road segments with crisp casings (north-up: +x east right, -z north up).
    for (const edge of city.edges) {
      if (edge.pts.length < 2) continue;
      const p0 = edge.pts[0];
      const pEnd = edge.pts[edge.pts.length - 1];
      if (
        Math.abs(p0[0] - playerPos.x) > rangeM + 260 &&
        Math.abs(pEnd[0] - playerPos.x) > rangeM + 260
      ) {
        continue;
      }
      if (
        Math.abs(p0[2] - playerPos.z) > rangeM + 260 &&
        Math.abs(pEnd[2] - playerPos.z) > rangeM + 260
      ) {
        continue;
      }
      const major = edge.elevated || edge.cls === 'primary' || edge.cls === 'trunk';
      const lw = edge.width >= 10 ? 11 : major ? 8 : 5;
      miniCtx.lineCap = 'round';
      miniCtx.lineJoin = 'round';

      miniCtx.beginPath();
      for (let i = 0; i < edge.pts.length; i++) {
        const px = cx + (edge.pts[i][0] - playerPos.x) * scale;
        const py = cy + (edge.pts[i][2] - playerPos.z) * scale;
        if (i === 0) miniCtx.moveTo(px, py);
        else miniCtx.lineTo(px, py);
      }
      miniCtx.strokeStyle = major ? '#6d623e' : '#7b7e76';
      miniCtx.lineWidth = lw + 2.5;
      miniCtx.stroke();
      miniCtx.strokeStyle = edge.elevated ? '#d9a441' : major ? '#d7b852' : '#d5d7ce';
      miniCtx.lineWidth = lw;
      miniCtx.stroke();
    }

    // KL Monorail dashed highway-emerald line.
    if (city.monorail.length >= 2) {
      miniCtx.save();
      miniCtx.strokeStyle = '#0b6e4f';
      miniCtx.lineWidth = 3;
      miniCtx.setLineDash([7, 6]);
      miniCtx.beginPath();
      for (let i = 0; i < city.monorail.length; i++) {
        const mx = cx + (city.monorail[i][0] - playerPos.x) * scale;
        const my = cy + (city.monorail[i][2] - playerPos.z) * scale;
        if (i === 0) miniCtx.moveTo(mx, my);
        else miniCtx.lineTo(mx, my);
      }
      miniCtx.stroke();
      miniCtx.restore();
    }

    // Hubs (mamak, bengkel, sprint, tapau).
    for (const hub of city.hubs) {
      const hx = cx + (hub.x - playerPos.x) * scale;
      const hy = cy + (hub.z - playerPos.z) * scale;
      if (hx < -10 || hx > w + 10 || hy < -10 || hy > h + 10) continue;
      miniCtx.fillStyle = HUB_COLORS[hub.kind] ?? '#228be6';
      miniCtx.strokeStyle = '#ffffff';
      miniCtx.lineWidth = 2;
      miniCtx.beginPath();
      miniCtx.arc(hx, hy, 5.2, 0, Math.PI * 2);
      miniCtx.fill();
      miniCtx.stroke();
    }

    // Active job waypoint (clamped to inner rim when distant).
    if (jobTarget) {
      const dx = (jobTarget.x - playerPos.x) * scale;
      const dy = (jobTarget.z - playerPos.z) * scale;
      const dist = Math.hypot(dx, dy);
      const maxR = cx - 18;
      const tx = dist > maxR ? cx + (dx / dist) * maxR : cx + dx;
      const ty = dist > maxR ? cy + (dy / dist) * maxR : cy + dy;
      miniCtx.strokeStyle = '#fff3bf';
      miniCtx.lineWidth = 3.5;
      miniCtx.beginPath();
      miniCtx.arc(tx, ty, 8, 0, Math.PI * 2);
      miniCtx.stroke();
      miniCtx.fillStyle = '#f59f00';
      miniCtx.beginPath();
      miniCtx.arc(tx, ty, 4, 0, Math.PI * 2);
      miniCtx.fill();
    }

    // Police units pulsing red/blue.
    for (const u of policeUnits) {
      const ux = cx + (u.x - playerPos.x) * scale;
      const uy = cy + (u.z - playerPos.z) * scale;
      if (ux < 4 || ux > w - 4 || uy < 4 || uy > h - 4) continue;
      miniCtx.fillStyle = blink ? '#ff4757' : '#2d7ff9';
      miniCtx.strokeStyle = '#ffffff';
      miniCtx.lineWidth = 2;
      miniCtx.beginPath();
      miniCtx.arc(ux, uy, 5.5, 0, Math.PI * 2);
      miniCtx.fill();
      miniCtx.stroke();
    }

    // Player directional chevron (model faces +z at heading 0, sin(h) east, cos(h) south).
    const fx = Math.sin(heading);
    const fy = Math.cos(heading);
    const angle = Math.atan2(fy, fx);
    miniCtx.save();
    miniCtx.translate(cx, cy);
    miniCtx.rotate(angle + Math.PI * 0.5);
    miniCtx.fillStyle = '#0b6e4f';
    miniCtx.strokeStyle = '#0a0b0d';
    miniCtx.lineWidth = 2.5;
    miniCtx.beginPath();
    miniCtx.moveTo(0, -13);
    miniCtx.lineTo(9, 10);
    miniCtx.lineTo(0, 5);
    miniCtx.lineTo(-9, 10);
    miniCtx.closePath();
    miniCtx.fill();
    miniCtx.stroke();
    miniCtx.restore();
  }

  function showCombo(label: string, duration = 2.0): void {
    comboEl.textContent = label;
    comboEl.classList.add('is-visible');
    comboTimer = Math.max(comboTimer, duration);
  }

  function showSubtitle(sub: SubtitleData, duration = 3.2): void {
    subSpeaker.textContent = sub.speaker;
    subText.textContent = sub.text;
    subEn.textContent = sub.en;
    subBox.classList.remove('is-hidden');
    subTimer = duration;
  }

  function showSaman(card: SamanCardData): void {
    smSpeedVal.textContent = `${card.speed} km/h`;
    smLimitVal.textContent = `${card.limit} km/h`;
    smFineVal.textContent = `RM ${card.fine}`;
    smStreetVal.textContent = card.street;
    samanCard.classList.remove('is-hidden');
    samanTimer = 4.6;
    triggerPhotoFlash();
  }

  applyStaticLabels();

  return {
    get menuOpen() {
      return menuOpen;
    },
    closeMenu,
    update(dt, state, extra) {
      const visible = state.mode === 'ride' || state.mode === 'foot';
      hud.classList.toggle('is-hidden', !visible);
      if (!visible) {
        closeMenu();
        return;
      }

      const isPhoto = state.cameraMode === 'photo';
      if (isPhoto !== lastPhotoMode) {
        lastPhotoMode = isPhoto;
        viewfinder.classList.toggle('is-hidden', !isPhoto);
        photoBar.classList.toggle('is-hidden', !isPhoto);
        speedo.classList.toggle('is-hidden', isPhoto);
        miniWrap.classList.toggle('is-hidden', isPhoto);
      }

      if (comboTimer > 0) {
        comboTimer = Math.max(0, comboTimer - dt);
        if (comboTimer === 0) comboEl.classList.remove('is-visible');
      }
      if (subTimer > 0) {
        subTimer = Math.max(0, subTimer - dt);
        if (subTimer === 0) subBox.classList.add('is-hidden');
      }
      subEn.classList.toggle('is-hidden', !state.showGloss);

      if (samanTimer > 0) {
        samanTimer = Math.max(0, samanTimer - dt);
        if (samanTimer === 0) samanCard.classList.add('is-hidden');
      }

      const cashInt = Math.round(state.cash);
      if (cashInt !== lastCash) {
        lastCash = cashInt;
        cashNum.textContent = String(cashInt);
      }

      if (state.heat !== lastHeat) {
        lastHeat = state.heat;
        const hot = state.heat > 0;
        div.classList.toggle('is-hidden', !hot);
        heatWrap.classList.toggle('is-hidden', !hot);
        for (let i = 0; i < 3; i++) {
          starEls[i].classList.toggle('is-active', i < state.heat);
        }
        if (!hot) {
          heatPill.classList.add('is-hidden');
        } else {
          heatPill.classList.remove('is-hidden');
          heatPill.textContent =
            state.heat === 3
              ? t('hud.heatRoadblock', lang)
              : state.heat === 2
                ? t('hud.heatChase', lang)
                : t('hud.heatAlert', lang);
        }
      }

      const distKey = `${state.district}:${lang}`;
      if (distKey !== lastDistrict) {
        lastDistrict = distKey;
        const lbl = DISTRICT_LABELS[state.district] ?? DISTRICT_LABELS.city;
        districtLabel.textContent = lbl[lang];
      }

      if (state.boostTimer > 0.1) {
        boostPill.classList.remove('is-hidden');
        boostPill.textContent = `${t('hud.boostLabel', lang)} ${Math.ceil(state.boostTimer)}s`;
      } else {
        boostPill.classList.add('is-hidden');
      }

      if (state.jobLabel) {
        jobCard.classList.remove('is-hidden');
        jobTitle.textContent = state.jobLabel;
        jobLineEl.textContent = extra.jobLine;
        const secs = Math.max(0, Math.floor(state.jobTimer));
        jobTimerEl.textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
      } else {
        jobCard.classList.add('is-hidden');
      }

      if (state.radioStation !== lastRadio) {
        lastRadio = state.radioStation;
        itemRadio.meta.textContent = state.radioStation || 'Q';
      }
      if (state.muted !== lastMuted) {
        lastMuted = state.muted;
        const nextIcon = createIcon(state.muted ? 'volumeOff' : 'volume', 15);
        itemMute.icon.replaceWith(nextIcon);
        itemMute.icon = nextIcon;
        itemMute.label.textContent = state.muted
          ? lang === 'en'
            ? 'Unmute Audio'
            : 'Aktifkan Bunyi'
          : lang === 'en'
            ? 'Mute Audio'
            : 'Senyapkan';
        itemMute.meta.textContent = state.muted ? 'OFF' : 'ON';
      }

      const kmhInt = Math.round(state.kmh);
      if (kmhInt !== lastKmh) {
        lastKmh = kmhInt;
        speedNum.textContent = String(kmhInt);
      }

      if (state.speedLimit !== lastLimit) {
        lastLimit = state.speedLimit;
        limitSign.textContent = String(state.speedLimit);
      }
      limitSign.classList.toggle('is-over', kmhInt > state.speedLimit + 10);

      if (state.gear !== lastGear) {
        lastGear = state.gear;
        gearVal.textContent = state.mode === 'foot' ? 'W' : String(state.gear);
      }

      const litCount = Math.round(state.rpm * 12);
      for (let i = 0; i < 12; i++) {
        const seg = rpmSegs[i];
        const on = i < litCount;
        seg.classList.toggle('is-on', on);
        seg.classList.toggle('is-mid', on && i >= 6 && i < 9);
        seg.classList.toggle('is-red', on && i >= 9);
      }

      const leftOn = extra.indicator === -1 && extra.blink;
      const rightOn = extra.indicator === 1 && extra.blink;
      indL.classList.toggle('is-on', leftOn);
      indR.classList.toggle('is-on', rightOn);

      if (extra.superman) {
        stuntBadge.className = 'rkl-stunt-badge is-superman';
        stuntBadge.textContent = 'SUPERMAN';
      } else if (extra.wheelie) {
        stuntBadge.className = 'rkl-stunt-badge';
        stuntBadge.textContent = 'WHEELIE';
      } else if (state.mode === 'foot') {
        stuntBadge.className = 'rkl-stunt-badge is-superman';
        stuntBadge.textContent = lang === 'bm' ? 'JALAN' : 'FOOT';
      } else {
        stuntBadge.className = 'rkl-stunt-badge is-hidden';
      }

      const street = state.streetName || 'Jalan Sultan Ismail';
      if (street !== lastStreet) {
        lastStreet = street;
        streetLabel.textContent = street;
      }

      if (state.nearestPrompt !== lastPrompt) {
        lastPrompt = state.nearestPrompt;
        promptEl.replaceChildren();
        if (state.nearestPrompt) {
          const match = /^\[([^\]]+)\]\s*(.+)$/.exec(state.nearestPrompt);
          if (match) {
            const kbd = document.createElement('span');
            kbd.className = 'rkl-kbd';
            kbd.textContent = match[1];
            const txt = document.createElement('span');
            txt.textContent = match[2];
            promptEl.append(kbd, txt);
          } else {
            promptEl.textContent = state.nearestPrompt;
          }
        }
        promptEl.classList.toggle('is-hidden', !state.nearestPrompt);
      }

      miniMapAccum += dt;
      if (miniMapAccum >= 0.066 && !isPhoto) {
        miniMapAccum = 0;
        drawMiniMap(extra.playerPos, extra.playerHeading, extra.policeUnits, extra.jobTarget, extra.blink);
      }
    },
    showCombo,
    showSubtitle,
    showSaman,
    triggerPhotoFlash,
    setLang(nextLang: Lang) {
      lang = nextLang;
      lastDistrict = '';
      lastHeat = -1;
      applyStaticLabels();
    },
    dispose() {
      document.removeEventListener('pointerdown', onDocPointerDown);
      hud.remove();
      flashOverlay.remove();
    },
  };
}
