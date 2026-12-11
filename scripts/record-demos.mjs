import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = process.env.DEMO_BASE_URL || 'http://localhost:3001';
const API_URL = process.env.DEMO_API_URL || 'http://localhost:8001';
const DEMO_EMAIL = process.env.DEMO_EMAIL || 'admin@axiom.com';
const DEMO_PASSWORD = process.env.DEMO_PASSWORD || 'password123';

const ROOT_DIR = process.cwd();
const OUT_DIR = path.join(ROOT_DIR, 'docs', 'demos');
const TMP_DIR = path.join(ROOT_DIR, '.tmp-demos');
const AUTH_STATE_PATH = path.join(TMP_DIR, 'auth.json');
const MEMBER_AUTH_STATE_PATH = path.join(TMP_DIR, 'member-auth.json');

const LIGHT_THEME_STORAGE = JSON.stringify({ state: { theme: 'light' }, version: 0 });

const VIEWPORT = { width: 1280, height: 720 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function smoothScroll(page, deltaY = 400, steps = 8) {
  const stepY = deltaY / steps;
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, stepY);
    await sleep(60);
  }
}

async function humanType(locator, text, delay = 35) {
  await locator.click();
  await locator.fill('');
  await locator.type(text, { delay });
}

async function waitPageReady(page) {
  await page.waitForLoadState('domcontentloaded');
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(600);
}

async function seedDemoData() {
  console.log('Checking demo account & backend data...');
  let token = null;

  const loginRes = await fetch(`${API_URL}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: DEMO_EMAIL, password: DEMO_PASSWORD }),
  });

  if (loginRes.ok) {
    const data = await loginRes.json();
    token = data.access_token;
    console.log(`Authenticated as ${DEMO_EMAIL}`);
  } else {
    console.log(`Registering ${DEMO_EMAIL}...`);
    const regRes = await fetch(`${API_URL}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: DEMO_EMAIL,
        password: DEMO_PASSWORD,
        full_name: 'Axiom Demo Admin',
      }),
    });
    if (!regRes.ok) {
      throw new Error(`Failed to login or register demo user: ${regRes.status}`);
    }
    const retryLogin = await fetch(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: DEMO_EMAIL, password: DEMO_PASSWORD }),
    });
    const data = await retryLogin.json();
    token = data.access_token;
  }

  const orgsRes = await fetch(`${API_URL}/api/v1/organizations/`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const orgs = orgsRes.ok ? await orgsRes.json() : [];
  if (Array.isArray(orgs) && orgs.length === 0) {
    await fetch(`${API_URL}/api/v1/organizations/`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Axiom Enterprise' }),
    });
  }
}

async function applyLightTheme(context) {
  await context.addInitScript((themeVal) => {
    try {
      window.localStorage.setItem('axiom_theme', themeVal);
      document.documentElement.classList.remove('dark');
    } catch {}
  }, LIGHT_THEME_STORAGE);
}

async function loginAndSaveState(browser, email, password, statePath, warmupPaths = []) {
  const context = await browser.newContext({ viewport: VIEWPORT, colorScheme: 'light' });
  await applyLightTheme(context);
  const page = await context.newPage();

  await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
  const emailSelector = 'input[autocomplete="username"], input[type="email"]';
  await page.waitForSelector(emailSelector, { timeout: 20000 });
  await page.fill(emailSelector, email);
  await page.fill('input[type="password"]', password);
  await page.click('button[type="submit"]');

  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 20000 });
  await waitPageReady(page);
  await context.storageState({ path: statePath });

  for (const p of warmupPaths) {
    await page.goto(`${BASE_URL}${p}`, { waitUntil: 'domcontentloaded' }).catch(() => {});
  }

  await context.close();
}

async function createAuthState(browser) {
  console.log('Generating auth storageState (Light Theme)...');
  await loginAndSaveState(browser, DEMO_EMAIL, DEMO_PASSWORD, AUTH_STATE_PATH, [
    '/admin',
    '/meetings/create',
    '/tasks',
    '/jira',
    '/knowledge',
    '/recruitment',
    '/careers',
    '/candidate/dashboard',
  ]);
  await loginAndSaveState(browser, 'member@axiom.com', DEMO_PASSWORD, MEMBER_AUTH_STATE_PATH, [
    '/member',
    '/member?tab=calendar',
  ]);
  console.log('Saved auth storageState & warmed up routes.');
}

function transcodeToMp4(webmPath, mp4Path) {
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      webmPath,
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '26',
      '-pix_fmt',
      'yuv420p',
      '-an',
      '-movflags',
      '+faststart',
      mp4Path,
    ],
    { stdio: 'pipe' }
  );
}

const SCENES = [
  {
    id: '01-landing-auth',
    authenticated: false,
    run: async (page) => {
      await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
      await waitPageReady(page);
      await sleep(1000);
      await smoothScroll(page, 650, 10);
      await sleep(900);
      await smoothScroll(page, -650, 8);
      await sleep(600);

      const loginLink = page.locator('a[href="/login"]').first();
      if (await loginLink.isVisible().catch(() => false)) {
        await loginLink.click();
      } else {
        await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
      }
      const emailSelector = 'input[autocomplete="username"], input[type="email"]';
      await page.waitForSelector(emailSelector, { timeout: 15000 });
      await sleep(600);

      await humanType(page.locator(emailSelector).first(), DEMO_EMAIL, 30);
      await humanType(page.locator('input[type="password"]').first(), DEMO_PASSWORD, 30);
      await sleep(400);
      await page.click('button[type="submit"]');

      await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 20000 });
      await waitPageReady(page);
      await sleep(1800);
    },
  },
  {
    id: '02-dashboard-calendar',
    authenticated: true,
    useMemberAuth: true,
    run: async (page) => {
      await page.goto(`${BASE_URL}/member`, { waitUntil: 'domcontentloaded' });
      await waitPageReady(page);
      await sleep(1600);
      await smoothScroll(page, 380, 8);
      await sleep(1000);

      await page.goto(`${BASE_URL}/member?tab=calendar`, { waitUntil: 'domcontentloaded' });
      await waitPageReady(page);
      await sleep(1800);
      await smoothScroll(page, 350, 6);
      await sleep(1500);
    },
  },
  {
    id: '03-meeting-agenda-gate',
    authenticated: true,
    run: async (page) => {
      await page.goto(`${BASE_URL}/meetings/create`, { waitUntil: 'domcontentloaded' });
      await waitPageReady(page);
      await sleep(800);

      const firstTpl = page.getByText('Sprint Planning & Architecture Review').first();
      if (await firstTpl.isVisible().catch(() => false)) {
        await firstTpl.click();
        await sleep(1200);
      } else {
        const titleInput = page.locator('input[type="text"]').first();
        await humanType(titleInput, 'Q4 Architecture & LiveKit Sync', 28);
        const agendaBox = page.locator('textarea').first();
        await humanType(
          agendaBox,
          '1. Review LiveKit WebRTC topology and latency\n2. Finalize Q4 security milestones and action items',
          15
        );
      }

      const submitBtn = page.locator('button[type="submit"]').first();
      await submitBtn.click();
      await page.waitForURL((url) => /\/meetings\/[^/]+$/.test(url.pathname) && !url.pathname.endsWith('/create'), {
        timeout: 20000,
      });
      await waitPageReady(page);
      await sleep(3500);
    },
  },
  {
    id: '04-tasks-jira',
    authenticated: true,
    run: async (page) => {
      await page.goto(`${BASE_URL}/tasks`, { waitUntil: 'domcontentloaded' });
      await waitPageReady(page);
      await sleep(1400);
      await smoothScroll(page, 400, 8);
      await sleep(1000);

      await page.goto(`${BASE_URL}/jira`, { waitUntil: 'domcontentloaded' });
      await waitPageReady(page);
      await sleep(1400);

      const projectLink = page.locator('a[href^="/jira/"]').first();
      if (await projectLink.isVisible().catch(() => false)) {
        await projectLink.click();
        await waitPageReady(page);
        await sleep(1500);
        await smoothScroll(page, 300, 6);
      }
      await sleep(1200);
    },
  },
  {
    id: '05-knowledge-ai',
    authenticated: true,
    run: async (page) => {
      await page.goto(`${BASE_URL}/knowledge`, { waitUntil: 'domcontentloaded' });
      await waitPageReady(page);
      await sleep(1400);

      const searchInput = page.locator('input[type="search"], input[placeholder*="Tìm"], input[placeholder*="Search"]').first();
      if (await searchInput.isVisible().catch(() => false)) {
        await humanType(searchInput, 'Architecture', 40);
        await sleep(1400);
      }

      await smoothScroll(page, 450, 8);
      await sleep(1500);
    },
  },
  {
    id: '06-recruitment-candidate',
    authenticated: true,
    run: async (page) => {
      await page.goto(`${BASE_URL}/recruitment`, { waitUntil: 'domcontentloaded' });
      await waitPageReady(page);
      await sleep(1400);
      await smoothScroll(page, 350, 6);
      await sleep(1000);

      await page.goto(`${BASE_URL}/careers`, { waitUntil: 'domcontentloaded' });
      await waitPageReady(page);
      await sleep(1400);
      await smoothScroll(page, 400, 6);
      await sleep(1000);

      await page.goto(`${BASE_URL}/candidate/dashboard`, { waitUntil: 'domcontentloaded' });
      await waitPageReady(page);
      await sleep(1500);
    },
  },
];

async function recordScene(browser, scene) {
  console.log(`\n▶ Recording scene: ${scene.id}`);
  const sceneTmpDir = path.join(TMP_DIR, scene.id);
  fs.mkdirSync(sceneTmpDir, { recursive: true });

  const contextOptions = {
    viewport: VIEWPORT,
    colorScheme: 'light',
    recordVideo: { dir: sceneTmpDir, size: VIEWPORT },
    permissions: ['camera', 'microphone'],
  };
  if (scene.authenticated) {
    contextOptions.storageState = scene.useMemberAuth ? MEMBER_AUTH_STATE_PATH : AUTH_STATE_PATH;
  }

  const context = await browser.newContext(contextOptions);
  await applyLightTheme(context);
  const page = await context.newPage();
  const video = page.video();

  try {
    await scene.run(page);
  } catch (err) {
    console.error(`Error in scene ${scene.id} at URL ${page.url()}:`, err.message);
    throw err;
  } finally {
    await context.close();
  }

  const webmPath = await video.path();
  const mp4Path = path.join(OUT_DIR, `${scene.id}.mp4`);
  transcodeToMp4(webmPath, mp4Path);
  const sizeKb = Math.round(fs.statSync(mp4Path).size / 1024);
  console.log(`✔ Saved ${path.relative(ROOT_DIR, mp4Path)} (${sizeKb} KB)`);
}

async function main() {
  const onlyArg = process.argv.find((a) => a.startsWith('--only='));
  const fromArg = process.argv.find((a) => a.startsWith('--from='));
  const onlyId = onlyArg ? onlyArg.split('=')[1] : null;
  const fromId = fromArg ? fromArg.split('=')[1] : null;
  let targetScenes = onlyId ? SCENES.filter((s) => s.id.includes(onlyId)) : SCENES;
  if (fromId) {
    const idx = targetScenes.findIndex((s) => s.id.includes(fromId));
    if (idx >= 0) targetScenes = targetScenes.slice(idx);
  }

  if (targetScenes.length === 0) {
    throw new Error(`No scene matched --only=${onlyId}`);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
  fs.mkdirSync(TMP_DIR, { recursive: true });

  await seedDemoData();

  const browser = await chromium.launch({
    headless: true,
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      '--no-sandbox',
    ],
  });

  try {
    if (targetScenes.some((s) => s.authenticated)) {
      await createAuthState(browser);
    }
    for (const scene of targetScenes) {
      await recordScene(browser, scene);
    }
  } finally {
    await browser.close();
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  }

  console.log('\nAll requested demo clips recorded successfully.');
}

main().catch((err) => {
  console.error('Demo recording failed:', err);
  process.exit(1);
});
