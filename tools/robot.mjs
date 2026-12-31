import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const DESKTOP_MAX_CALLS = 450;
const DESKTOP_MAX_TRIS = 2_500_000;
const MOBILE_MAX_CALLS = 180;
const MOBILE_MAX_TRIS = 600_000;

function findBrowserExecutable() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const pwCaches = [
    join(homedir(), 'Library', 'Caches', 'ms-playwright'),
    join(homedir(), '.cache', 'ms-playwright'),
  ];
  for (const cacheDir of pwCaches) {
    if (!existsSync(cacheDir)) continue;
    const dirs = readdirSync(cacheDir)
      .filter((d) => d.startsWith('chromium-') || d.startsWith('chromium_headless_shell-'))
      .sort()
      .reverse();
    for (const dir of dirs) {
      const candidates = [
        join(cacheDir, dir, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
        join(cacheDir, dir, 'chrome-mac', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
        join(cacheDir, dir, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell'),
        join(cacheDir, dir, 'chrome-linux', 'chrome'),
        join(cacheDir, dir, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
      ];
      for (const c of candidates) {
        if (existsSync(c)) return c;
      }
    }
  }
  const systemCandidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ];
  for (const c of systemCandidates) {
    if (existsSync(c)) return c;
  }
  return undefined;
}

async function launchWithWebGLFallback(executablePath) {
  const baseArgs = ['--ignore-gpu-blocklist', '--enable-webgl', '--no-sandbox'];
  const swiftArgs = [
    ...baseArgs,
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
  ];

  let browser = null;
  try {
    browser = await chromium.launch({ executablePath, headless: true, args: baseArgs });
    const probe = await browser.newPage();
    const ok = await probe.evaluate(() => {
      const c = document.createElement('canvas');
      return Boolean(c.getContext('webgl2') || c.getContext('webgl'));
    });
    await probe.close();
    if (ok) return { browser, backend: 'default' };
    await browser.close();
  } catch {
    if (browser) await browser.close().catch(() => {});
  }
  browser = await chromium.launch({ executablePath, headless: true, args: swiftArgs });
  return { browser, backend: 'swiftshader' };
}

async function waitFrames(page, n = 4) {
  await page.evaluate(
    (count) =>
      new Promise((resolveRaf) => {
        let rem = count;
        function tick() {
          rem -= 1;
          if (rem <= 0) resolveRaf();
          else requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      }),
    n,
  );
}

async function checkHudOverlaps(page, label, report) {
  const overlaps = await page.evaluate(() => {
    const rects = [];
    const pushRect = (name, el) => {
      if (!el || el.classList.contains('is-hidden')) return;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      rects.push({ name, el, l: r.left, r: r.right, t: r.top, b: r.bottom });
    };
    pushRect('status', document.querySelector('.rkl-status'));
    pushRect('toolbar', document.querySelector('.rkl-toolbar'));
    pushRect('menu-drawer', document.querySelector('.rkl-menu-drawer'));
    pushRect('minimap', document.querySelector('.rkl-minimap-wrap'));
    pushRect('speedo', document.querySelector('.rkl-speedo'));
    pushRect('subtitle', document.querySelector('.rkl-subtitle'));
    pushRect('prompt', document.querySelector('.rkl-prompt'));
    pushRect('touch-left', document.querySelector('.rkl-touch-left'));
    pushRect('touch-right', document.querySelector('.rkl-touch-right'));
    pushRect('touch-actions', document.querySelector('.rkl-touch-actions'));
    const hits = [];
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i];
        const b = rects[j];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const ox = Math.min(a.r, b.r) - Math.max(a.l, b.l);
        const oy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
        if (ox > 2 && oy > 2) {
          hits.push(`${a.name} overlaps ${b.name} (${Math.round(ox)}x${Math.round(oy)}px)`);
        }
      }
    }
    return hits;
  });
  report.checks[`${label}Overlaps`] = overlaps;
  for (const h of overlaps) {
    report.failures.push(`${label}: ${h}`);
  }
}

async function runShot(page, outDir, filename, maxCalls, maxTris, report) {
  const outPath = join(outDir, filename);
  await waitFrames(page, 4);
  await page.screenshot({ path: outPath });
  const stats = await page.evaluate(() => window.__game.stats());
  const bytes = statSync(outPath).size;
  const entry = { file: filename, bytes, ...stats };
  report.shots.push(entry);
  console.log(JSON.stringify(entry));
  if (bytes === 0) {
    throw new Error(`Screenshot ${filename} is empty.`);
  }
  if (stats.drawCalls > maxCalls) {
    report.failures.push(`${filename}: drawCalls ${stats.drawCalls} exceeded budget ${maxCalls}`);
  }
  if (stats.triangles > maxTris) {
    report.failures.push(`${filename}: triangles ${stats.triangles} exceeded budget ${maxTris}`);
  }
  return stats;
}

async function main() {
  const baseUrl = (process.argv[2] || 'http://localhost:5181').replace(/\/$/, '');
  const outDir = resolve(process.argv[3] || '/tmp/rempit-verify-v2');
  mkdirSync(outDir, { recursive: true });

  const executablePath = findBrowserExecutable();
  const { browser, backend } = await launchWithWebGLFallback(executablePath);
  const errors = [];
  const report = { backend, shots: [], checks: {}, failures: [] };

  try {
    // 1. Desktop High (1440x900) starting at default 15:45 crisp tropical afternoon.
    const dCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const dPage = await dCtx.newPage();
    dPage.on('pageerror', (e) => errors.push(`desktop pageerror: ${e.message}`));
    dPage.on('console', (m) => {
      if (m.type() === 'error') errors.push(`desktop console.error: ${m.text()}`);
    });

    await dPage.goto(`${baseUrl}/?q=high&mute`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await dPage.waitForFunction(() => Boolean(window.__game && window.__game.ready), { timeout: 45000 });
    await waitFrames(dPage, 6);
    await runShot(dPage, outDir, '01-title-day.png', DESKTOP_MAX_CALLS, DESKTOP_MAX_TRIS, report);

    // Verify opening and closing Bengkel from Title returns cleanly to Title.
    const titleReturnCheck = await dPage.evaluate(() => {
      window.__game.openBengkel();
      return window.__game.mode;
    });
    await waitFrames(dPage, 4);
    await dPage.click('.rkl-modal-head .rkl-btn');
    const modeAfterClose = await dPage.evaluate(() => window.__game.mode);
    report.checks.titleReturn = { opened: titleReturnCheck, afterClose: modeAfterClose };
    if (modeAfterClose !== 'title') {
      report.failures.push(`Closing Bengkel opened from title returned "${modeAfterClose}" instead of "title"`);
    }

    // Start riding at the new Jalan Bukit Bintang boulevard spawn (15:45 afternoon).
    await dPage.click('.rkl-title-card .rkl-btn-primary');
    await waitFrames(dPage, 6);
    await checkHudOverlaps(dPage, 'desktop', report);

    // Verify minimal top-right bar has exactly 2 buttons and heat stars start hidden.
    const hudMinimalCheck = await dPage.evaluate(() => {
      const toolbarBtns = document.querySelectorAll('.rkl-toolbar .rkl-tool-btn');
      const heatWrap = document.querySelector('.rkl-heat-wrap');
      const menuDrawer = document.querySelector('.rkl-menu-drawer');
      return {
        toolbarCount: toolbarBtns.length,
        toolbarLabels: Array.from(toolbarBtns).map((b) => b.textContent?.trim()),
        heatHiddenAtZero: Boolean(heatWrap?.classList.contains('is-hidden')),
        drawerInitiallyHidden: Boolean(menuDrawer?.classList.contains('is-hidden')),
      };
    });
    report.checks.hudMinimal = hudMinimalCheck;
    if (hudMinimalCheck.toolbarCount !== 2) {
      report.failures.push(`Expected 2 top-right toolbar buttons, found ${hudMinimalCheck.toolbarCount}`);
    }
    if (!hudMinimalCheck.heatHiddenAtZero) {
      report.failures.push('Expected heat stars to be hidden when heat === 0');
    }
    if (!hudMinimalCheck.drawerInitiallyHidden) {
      report.failures.push('Expected menu drawer to start hidden');
    }

    // Verify Menu drawer opens, exposes all quick actions, and closes cleanly on outside click.
    await dPage.click('.rkl-menu-btn');
    await waitFrames(dPage, 2);
    const drawerInfo = await dPage.evaluate(() => {
      const drawer = document.querySelector('.rkl-menu-drawer');
      const items = Array.from(document.querySelectorAll('.rkl-drawer-item .rkl-drawer-label')).map(
        (el) => el.textContent?.trim() || '',
      );
      return { open: Boolean(drawer && !drawer.classList.contains('is-hidden')), items };
    });
    report.checks.menuDrawer = drawerInfo;
    if (!drawerInfo.open || drawerInfo.items.length < 8) {
      report.failures.push(`Menu drawer failed to open with 8 items (got ${JSON.stringify(drawerInfo)})`);
    }
    await dPage.mouse.click(400, 400);
    await waitFrames(dPage, 2);
    const drawerClosedOutside = await dPage.evaluate(() => {
      return Boolean(document.querySelector('.rkl-menu-drawer')?.classList.contains('is-hidden'));
    });
    report.checks.drawerClosedOutside = drawerClosedOutside;
    if (!drawerClosedOutside) {
      report.failures.push('Menu drawer did not close on outside click');
    }

    // Capture Jalan Bukit Bintang boulevard spawn at 15:45 afternoon facing SW toward Cube 10 and Monorail.
    await runShot(dPage, outDir, '02-bb-ride-day.png', DESKTOP_MAX_CALLS, DESKTOP_MAX_TRIS, report);

    // Automated ride with throttle + wheelie/superman + first-person cockpit.
    await dPage.keyboard.down('KeyW');
    await dPage.keyboard.down('ShiftLeft');
    await dPage.evaluate(() => {
      window.__game.sim(1.8);
      window.__game.setView('firstperson');
    });
    await dPage.keyboard.up('ShiftLeft');
    await dPage.keyboard.down('Space');
    await dPage.evaluate(() => window.__game.sim(0.6));
    await dPage.keyboard.up('Space');
    await dPage.keyboard.up('KeyW');
    const fpStats = await runShot(dPage, outDir, '03-firstperson-dash.png', DESKTOP_MAX_CALLS, DESKTOP_MAX_TRIS, report);
    report.checks.firstPersonKmh = fpStats.kmh;
    if (fpStats.kmh <= 0) {
      report.failures.push(`Expected positive speed in first-person shot, got ${fpStats.kmh}`);
    }

    // Golden Dusk (18:45) along Jalan Bukit Bintang facing SW toward Cube 10 LED screen and crossing bloom.
    await dPage.evaluate(() => {
      window.__game.setView('chase');
      window.__game.teleport(68, -68, -0.90);
      window.__game.setHour(18.75);
      window.__game.setRain(0);
      window.__game.sim(0.6);
    });
    // Allow the wall-clock 1.6 s wheelie combo toast from shot 03 to expire cleanly before snapping dusk.
    await dPage.waitForTimeout(1800);
    await runShot(dPage, outDir, '03b-bb-dusk-bloom.png', DESKTOP_MAX_CALLS, DESKTOP_MAX_TRIS, report);

    // Night + Monsoon Rain (21:00) at Bukit Bintang chase view.
    await dPage.evaluate(() => {
      window.__game.setView('chase');
      window.__game.teleport(44, -44, -0.90);
      window.__game.setHour(21.0);
      window.__game.setRain(1.0);
      window.__game.sim(0.6);
    });
    await runShot(dPage, outDir, '04-bb-night-rain.png', DESKTOP_MAX_CALLS, DESKTOP_MAX_TRIS, report);

    // Closeup Mamak / Shopfront shot at 18:45 Dusk offset laterally so uncle, balang air & Oyen stay unobstructed.
    await dPage.evaluate(() => {
      window.__game.setView('chase');
      window.__game.setRain(0);
      window.__game.setHour(18.75);
      const sx = -64.8;
      const sz = -40.8;
      window.__game.teleport(sx, sz, Math.atan2(-71.8 - sx, -33.2 - sz));
      window.__game.sim(0.6);
    });
    await runShot(dPage, outDir, '04b-mamak-shopfront.png', DESKTOP_MAX_CALLS, DESKTOP_MAX_TRIS, report);

    // KLCC skyline view in crisp 15:45 afternoon from Jalan Yap Kwan Seng NW corridor facing broadside SE toward Twin Towers + Suria KLCC + Maxis.
    await dPage.evaluate(() => {
      window.__game.setRain(0);
      window.__game.setHour(15.75);
      const tx = -73.7;
      const tz = -1475.9;
      window.__game.teleport(tx, tz, Math.atan2(33.3 - tx, -1249.5 - tz));
      window.__game.sim(0.6);
    });
    await runShot(dPage, outDir, '05-klcc-skyline.png', DESKTOP_MAX_CALLS, DESKTOP_MAX_TRIS, report);

    // Dismount, teleport while on foot, recall, heat, jobs, photo, EN/BM via menu drawer, and Bengkel.
    const checkData = await dPage.evaluate(() => {
      window.__game.teleport(-6, -6, 0.78);
      const dismounted = window.__game.dismount();
      window.__game.teleport(60, -10, 0.5);
      const modeAfterFootTeleport = window.__game.mode;
      window.__game.teleport(-6, -6, 0.78);
      const recalled = window.__game.recallBike();
      const sprintStarted = window.__game.startSprint();
      const tapauStarted = window.__game.startTapau();
      const photoResult = Boolean(window.__game.snapPhoto());
      window.__game.addHeat(1);
      const heatAfter = window.__game.stats().heat;
      const heatVisibleWhenHot = !document.querySelector('.rkl-heat-wrap')?.classList.contains('is-hidden');
      return {
        dismounted,
        modeAfterFootTeleport,
        recalled,
        sprintStarted,
        tapauStarted,
        photoResult,
        heatAfter,
        heatVisibleWhenHot,
      };
    });

    // Toggle BM using the Menu drawer UI button itself.
    await dPage.click('.rkl-menu-btn');
    await waitFrames(dPage, 2);
    await dPage.click('.rkl-drawer-item:has-text("Bahasa Melayu")');
    await waitFrames(dPage, 2);
    const bmWalletLabel = await dPage.evaluate(
      () => document.querySelector('.rkl-cash-wrap .rkl-micro-label')?.textContent || '',
    );
    const drawerAutoClosed = await dPage.evaluate(() =>
      Boolean(document.querySelector('.rkl-menu-drawer')?.classList.contains('is-hidden')),
    );

    // Switch back to EN and open Bengkel through the Menu drawer.
    await dPage.evaluate(() => window.__game.setLang('en'));
    await dPage.click('.rkl-menu-btn');
    await waitFrames(dPage, 2);
    await dPage.click('.rkl-drawer-item:has-text("Bengkel")');
    await waitFrames(dPage, 10);
    const bengkelText = await dPage.evaluate(() => document.querySelector('.rkl-parts-grid')?.textContent || '');

    report.checks = {
      ...report.checks,
      ...checkData,
      bmWalletLabel,
      drawerAutoClosed,
      hasTwinTowerTeal: bengkelText.includes('Twin Tower Teal'),
      hasTrademarkText: /petronas/i.test(bengkelText),
    };
    if (!checkData.dismounted) report.failures.push('dismount() returned false while stopped');
    if (checkData.modeAfterFootTeleport !== 'ride') {
      report.failures.push(`teleport() while on foot left mode="${checkData.modeAfterFootTeleport}" instead of "ride"`);
    }
    if (!checkData.recalled) report.failures.push('recallBike() returned false');
    if (!checkData.sprintStarted) report.failures.push('startSprint() returned false');
    if (!checkData.tapauStarted) report.failures.push('startTapau() returned false');
    if (checkData.heatAfter < 1) report.failures.push('addHeat(1) did not raise heat');
    if (!checkData.heatVisibleWhenHot) report.failures.push('Heat stars stayed hidden after addHeat(1)');
    if (!bmWalletLabel.toUpperCase().includes('TUNAI')) {
      report.failures.push(`BM translation did not update wallet label (got "${bmWalletLabel}")`);
    }
    if (!drawerAutoClosed) report.failures.push('Menu drawer did not auto-close after selecting an action');
    if (!report.checks.hasTwinTowerTeal) report.failures.push('Bengkel paint list missing "Twin Tower Teal"');
    if (report.checks.hasTrademarkText) report.failures.push('Bengkel paint list contains corporate trademark text');

    await runShot(dPage, outDir, '06-bengkel-turntable.png', DESKTOP_MAX_CALLS, DESKTOP_MAX_TRIS, report);
    await dCtx.close();

    // 2. Mobile Portrait (390x844, q=low, default 15:45 afternoon, touch enabled)
    const mpCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const mpPage = await mpCtx.newPage();
    mpPage.on('pageerror', (e) => errors.push(`portrait pageerror: ${e.message}`));
    mpPage.on('console', (m) => {
      if (m.type() === 'error') errors.push(`portrait console.error: ${m.text()}`);
    });
    await mpPage.goto(`${baseUrl}/?free&q=low&mute`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await mpPage.waitForFunction(() => Boolean(window.__game && window.__game.ready), { timeout: 45000 });
    await mpPage.waitForFunction(() => !document.getElementById('loading-screen'), { timeout: 10000 });
    await mpPage.evaluate(() => window.__game.sim(0.5));
    const portraitTouchVisible = await mpPage.evaluate(() => {
      const el = document.querySelector('.rkl-touch');
      return Boolean(el && !el.classList.contains('is-hidden'));
    });
    report.checks.portraitTouchVisible = portraitTouchVisible;
    if (!portraitTouchVisible) report.failures.push('Mobile portrait touch controls were hidden');
    await checkHudOverlaps(mpPage, 'portrait', report);
    await runShot(mpPage, outDir, '07-mobile-portrait.png', MOBILE_MAX_CALLS, MOBILE_MAX_TRIS, report);
    await mpCtx.close();

    // 3. Mobile Landscape (844x390, q=low, 21:00 night rain, touch enabled)
    const mlCtx = await browser.newContext({
      viewport: { width: 844, height: 390 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const mlPage = await mlCtx.newPage();
    mlPage.on('pageerror', (e) => errors.push(`landscape pageerror: ${e.message}`));
    mlPage.on('console', (m) => {
      if (m.type() === 'error') errors.push(`landscape console.error: ${m.text()}`);
    });
    await mlPage.goto(`${baseUrl}/?free&q=low&hour=21&rain=1&mute`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await mlPage.waitForFunction(() => Boolean(window.__game && window.__game.ready), { timeout: 45000 });
    await mlPage.waitForFunction(() => !document.getElementById('loading-screen'), { timeout: 10000 });
    await mlPage.evaluate(() => window.__game.sim(0.5));
    const landscapeTouchVisible = await mlPage.evaluate(() => {
      const el = document.querySelector('.rkl-touch');
      return Boolean(el && !el.classList.contains('is-hidden'));
    });
    report.checks.landscapeTouchVisible = landscapeTouchVisible;
    if (!landscapeTouchVisible) report.failures.push('Mobile landscape touch controls were hidden');
    await checkHudOverlaps(mlPage, 'landscape', report);
    await runShot(mlPage, outDir, '08-mobile-landscape.png', MOBILE_MAX_CALLS, MOBILE_MAX_TRIS, report);
    await mlCtx.close();
  } finally {
    await browser.close();
  }

  if (errors.length > 0) {
    console.error('Console / page errors detected:');
    for (const e of errors) console.error(' -', e);
    report.failures.push(...errors);
  }
  console.log('ROBOT_REPORT:', JSON.stringify(report, null, 2));
  if (report.failures.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
