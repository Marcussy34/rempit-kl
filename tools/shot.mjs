import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { chromium } from 'playwright-core';

function usageAndExit() {
  console.error('Usage: node tools/shot.mjs <path-or-url> <out.png> [--cam x,y,z>tx,ty,tz@fov] [--mobile]');
  process.exit(1);
}

function parseArgs(argv) {
  const positionals = [];
  let cam = null;
  let mobile = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--cam') {
      cam = argv[++i] ?? null;
      if (!cam) usageAndExit();
    } else if (arg === '--mobile') {
      mobile = true;
    } else if (arg.startsWith('-')) {
      console.error(`Unknown flag: ${arg}`);
      usageAndExit();
    } else {
      positionals.push(arg);
    }
  }

  if (positionals.length < 2) usageAndExit();
  return { target: positionals[0], outPath: resolve(positionals[1]), cam, mobile };
}

function parseCam(raw) {
  // Format: x,y,z>tx,ty,tz@fov (fov optional).
  const match = raw.match(
    /^([^,>]+),([^,>]+),([^>]+)>([^,@]+),([^,@]+),([^@]+)(?:@(.+))?$/,
  );
  if (!match) {
    throw new Error(`Invalid --cam "${raw}". Expected x,y,z>tx,ty,tz@fov`);
  }
  const nums = match.slice(1, 7).map(Number);
  if (nums.some((n) => !Number.isFinite(n))) {
    throw new Error(`Non-numeric value in --cam "${raw}".`);
  }
  const fov = match[7] !== undefined ? Number(match[7]) : undefined;
  if (fov !== undefined && !Number.isFinite(fov)) {
    throw new Error(`Invalid fov in --cam "${raw}".`);
  }
  return {
    pos: [nums[0], nums[1], nums[2]],
    target: [nums[3], nums[4], nums[5]],
    fov,
  };
}

function findBrowserExecutable() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }

  const pwCache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  const linuxPwCache = join(homedir(), '.cache', 'ms-playwright');
  for (const cacheDir of [pwCache, linuxPwCache]) {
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

  // Try system/default headless WebGL first, then fall back to SwiftShader ANGLE.
  let browser = null;
  try {
    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: baseArgs,
    });
    const probePage = await browser.newPage();
    const ok = await probePage.evaluate(() => {
      const c = document.createElement('canvas');
      return Boolean(c.getContext('webgl2') || c.getContext('webgl'));
    });
    await probePage.close();
    if (ok) return { browser, backend: 'default' };
    await browser.close();
  } catch {
    if (browser) await browser.close().catch(() => {});
  }

  browser = await chromium.launch({
    executablePath,
    headless: true,
    args: swiftArgs,
  });
  return { browser, backend: 'swiftshader' };
}

async function main() {
  const { target, outPath, cam, mobile } = parseArgs(process.argv.slice(2));
  const url = /^https?:\/\//i.test(target)
    ? target
    : `http://localhost:5180${target.startsWith('/') ? target : `/${target}`}`;
  const camCfg = cam ? parseCam(cam) : null;
  const executablePath = findBrowserExecutable();

  const { browser, backend } = await launchWithWebGLFallback(executablePath);
  const errors = [];

  let caughtError = null;

  try {
    const context = await browser.newContext(
      mobile
        ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
        : { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 },
    );
    const page = await context.newPage();

    page.on('pageerror', (err) => {
      errors.push(`pageerror: ${err.message}`);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        errors.push(`console.error: ${msg.text()}`);
      }
    });

    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });

    // Wait for gallery readiness (or immediate boot error), otherwise a visible canvas.
    await page.waitForFunction(
      () => {
        if (window.__gallery?.error) return true;
        if (window.__gallery?.ready === true) return true;
        const canvas = document.querySelector('canvas');
        return Boolean(canvas && canvas.width > 0 && canvas.height > 0 && !window.__gallery);
      },
      { timeout: 25000 },
    );

    const bootError = await page.evaluate(() => window.__gallery?.error ?? null);
    if (bootError) {
      errors.push(`gallery boot error: ${bootError}`);
    } else {
      if (camCfg) {
        await page.evaluate(({ pos, target: tgt, fov }) => {
          if (window.__gallery?.setCam) {
            window.__gallery.setCam(pos, tgt, fov);
          }
        }, camCfg);
      }

      await page.evaluate(
        () =>
          new Promise((resolveRaf) => {
            window.__gallery?.step?.(0.016);
            requestAnimationFrame(() => requestAnimationFrame(resolveRaf));
          }),
      );

      mkdirSync(dirname(outPath), { recursive: true });
      await page.screenshot({ path: outPath });

      const stats = await page.evaluate(() => window.__gallery?.stats?.() ?? { drawCalls: -1, triangles: -1 });
      const bytes = statSync(outPath).size;
      console.log(JSON.stringify({ url, outPath, bytes, backend, mobile, ...stats }));

      if (bytes === 0) {
        errors.push('Screenshot output is empty (0 bytes).');
      }
    }
  } catch (err) {
    caughtError = err;
  } finally {
    await browser.close();
    for (const e of errors) console.error(e);
  }

  if (caughtError) {
    throw caughtError;
  }
  if (errors.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
