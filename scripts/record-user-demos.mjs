import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = process.env.DEMO_BASE_URL || 'http://localhost:3001';
const API_URL = process.env.DEMO_API_URL || 'http://localhost:8001';

const HOST_EMAIL = 'member@axiom.com';
const GUEST_EMAIL = 'maianh.hr@axiom.com';
const DEMO_PASSWORD = 'password123';

const ROOT_DIR = process.cwd();
const OUT_DIR = path.join(ROOT_DIR, 'docs', 'demos');
const TMP_DIR = path.join(ROOT_DIR, '.tmp-user-demos');
const HOST_AUTH_PATH = path.join(TMP_DIR, 'host-auth.json');
const GUEST_AUTH_PATH = path.join(TMP_DIR, 'guest-auth.json');
const SESSION_META_PATH = path.join(TMP_DIR, 'session.json');

const VIEWPORT = { width: 1280, height: 720 };
const LIGHT_THEME_STORAGE = JSON.stringify({ state: { theme: 'light' }, version: 0 });
const MEETING_TITLE = 'Họp Sprint Tuyển Dụng & Đồng Bộ MiniJira Q4';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function smoothScroll(page, deltaY = 400, steps = 8) {
  const stepY = deltaY / steps;
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, stepY);
    await sleep(60);
  }
}

async function humanType(locator, text, delay = 25) {
  await locator.click();
  await locator.fill('');
  await locator.type(text, { delay });
}

async function waitPageReady(page) {
  await page.waitForLoadState('domcontentloaded');
  await page.waitForLoadState('networkidle').catch(() => {});
  await sleep(600);
}

async function applyLightTheme(context) {
  await context.addInitScript((themeVal) => {
    try {
      window.localStorage.setItem('axiom_theme', themeVal);
      document.documentElement.classList.remove('dark');
    } catch {}
  }, LIGHT_THEME_STORAGE);
}

async function apiLogin(email, password) {
  const res = await fetch(`${API_URL}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(`API login failed for ${email}: ${res.status}`);
  const data = await res.json();
  const meRes = await fetch(`${API_URL}/api/v1/auth/me`, {
    headers: { Authorization: `Bearer ${data.access_token}` },
  });
  const me = await meRes.json();
  return { token: data.access_token, user: me };
}

async function browserLoginAndSave(browser, email, password, statePath, warmupPaths = []) {
  const context = await browser.newContext({ viewport: VIEWPORT, colorScheme: 'light' });
  await applyLightTheme(context);
  const page = await context.newPage();

  await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
  const emailSelector = 'input[autocomplete="username"], input[type="email"]';
  await page.waitForSelector(emailSelector, { timeout: 25000 });
  await page.fill(emailSelector, email);
  await page.fill('input[type="password"]', password);
  await page.click('button[type="submit"]');

  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 25000 });
  await waitPageReady(page);
  await context.storageState({ path: statePath });

  for (const p of warmupPaths) {
    await page.goto(`${BASE_URL}${p}`, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await sleep(300);
  }
  await context.close();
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

async function sendLiveDialogTurn(meetingId, speaker, originalText, translatedText) {
  const basePayload = {
    participant_identity: `user_${speaker.id}`,
    participant_name: speaker.full_name,
    language: 'vi',
    from_language: 'vi',
    to_language: 'en',
    source: 'agent',
  };

  // 1. Persist & broadcast original Vietnamese transcript
  await fetch(`${API_URL}/api/v1/meetings/${meetingId}/agent-subtitle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...basePayload,
      type: 'original_transcript',
      original_text: originalText,
      is_final: true,
    }),
  });

  // 2. Broadcast bilingual subtitle overlay
  await fetch(`${API_URL}/api/v1/meetings/${meetingId}/agent-subtitle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...basePayload,
      type: 'translation_record',
      original_text: originalText,
      translated_text: translatedText,
      is_final: true,
    }),
  });
}

async function recordVideo1MeetingLifecycle(browser, hostInfo, guestInfo) {
  console.log('\n▶ Recording Video 1: user-01-meeting-lifecycle');
  const sceneTmpDir = path.join(TMP_DIR, 'v1');
  fs.mkdirSync(sceneTmpDir, { recursive: true });

  const hostContext = await browser.newContext({
    viewport: VIEWPORT,
    colorScheme: 'light',
    storageState: HOST_AUTH_PATH,
    recordVideo: { dir: sceneTmpDir, size: VIEWPORT },
    permissions: ['camera', 'microphone'],
  });
  await applyLightTheme(hostContext);
  const hostPage = await hostContext.newPage();
  const video = hostPage.video();

  let guestContext = null;
  let createdMeetingId = null;

  try {
    // 1. Open Member Workspace & Create Meeting via Modal (attaches department_id)
    await hostPage.goto(`${BASE_URL}/member`, { waitUntil: 'domcontentloaded' });
    await waitPageReady(hostPage);
    await sleep(900);

    await hostPage.getByRole('button', { name: /Tạo Cuộc Họp Mới/i }).click();
    await sleep(600);

    const titleInput = hostPage.locator('input[placeholder*="Họp Báo Cáo"], input[placeholder*="VD:"]').first();
    await humanType(titleInput, MEETING_TITLE, 22);
    await sleep(300);

    const agendaInput = hostPage.locator('textarea').first();
    await humanType(
      agendaInput,
      '1. Rà soát tiến độ tuyển dụng vị trí Backend Senior tháng 12\n2. Chốt bộ câu hỏi đánh giá kỹ thuật & báo cáo phễu ứng viên\n3. Phân công công việc cụ thể và đồng bộ deadline lên MiniJira',
      10
    );
    await sleep(500);

    // Submit CreateMeetingModal
    const createSubmit = hostPage.locator('form button[type="submit"]').last();
    await createSubmit.click();

    await hostPage.waitForURL(
      (url) => /\/meetings\/[^/]+$/.test(url.pathname) && !url.pathname.endsWith('/create'),
      { timeout: 20000 }
    );
    createdMeetingId = hostPage.url().split('/meetings/')[1].split('?')[0];
    console.log(`  Created meeting: ${createdMeetingId}`);
    await waitPageReady(hostPage);
    await sleep(900);

    // 2. Join LiveKit Room from Pre-Join Lobby
    const joinBtn = hostPage.getByRole('button', { name: /Tham Gia Ngay/i });
    if (await joinBtn.isVisible({ timeout: 8000 }).catch(() => false)) {
      await joinBtn.click();
    }
    await hostPage.waitForSelector('button[title="Mời thành viên"]', { timeout: 25000 });
    await sleep(1400);

    // 3. Invite second user via InviteMembersModal
    await hostPage.locator('button[title="Mời thành viên"]').click();
    await sleep(600);

    const inviteModal = hostPage.locator('.fixed.inset-0.z-50').last();
    const inviteSearch = inviteModal.locator('input[placeholder*="Tìm theo email"]').first();
    if (await inviteSearch.isVisible({ timeout: 4000 }).catch(() => false)) {
      await humanType(inviteSearch, 'maianh.hr@axiom.com', 25);
      await sleep(900);
      const userResultBtn = inviteModal
        .getByRole('button', { name: /maianh\.hr@axiom\.com|Lê Thị Mai Anh/i })
        .first();
      if (await userResultBtn.isVisible({ timeout: 4000 }).catch(() => false)) {
        await userResultBtn.click();
        await sleep(900);
      }
    }
    // Ensure guest is added via API as safety net if UI button text differed
    await fetch(`${API_URL}/api/v1/meetings/${createdMeetingId}/members`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${hostInfo.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ user_id: guestInfo.user.id, role: 'PARTICIPANT' }),
    }).catch(() => {});

    // Close Invite modal via Escape
    await hostPage.keyboard.press('Escape');
    await sleep(600);

    // 4. Launch 2nd Playwright context for Guest to join LiveKit room live!
    guestContext = await browser.newContext({
      viewport: VIEWPORT,
      colorScheme: 'light',
      storageState: GUEST_AUTH_PATH,
      permissions: ['camera', 'microphone'],
    });
    await applyLightTheme(guestContext);
    const guestPage = await guestContext.newPage();
    await guestPage.goto(`${BASE_URL}/meetings/${createdMeetingId}`, { waitUntil: 'domcontentloaded' });
    const guestJoinBtn = guestPage.getByRole('button', { name: /Tham Gia Ngay/i });
    if (await guestJoinBtn.isVisible({ timeout: 10000 }).catch(() => false)) {
      await guestJoinBtn.click();
    }
    await sleep(2200);

    // 5. Ensure Live Subtitles ON and Right Sidebar open on Records (Script) tab
    const subOffBtn = hostPage.locator('button[title*="Đang TẮT"]').first();
    if (await subOffBtn.isVisible().catch(() => false)) {
      await subOffBtn.click();
      await sleep(400);
    }

    const recordsTabBtn = hostPage.locator('button[title*="Bản ghi"], button:has-text("Bản ghi")').first();
    if (await recordsTabBtn.isVisible().catch(() => false)) {
      await recordsTabBtn.click();
    } else {
      const toggleSidebarBtn = hostPage.locator('button[title*="Sidebar"]').first();
      if (await toggleSidebarBtn.isVisible().catch(() => false)) {
        await toggleSidebarBtn.click();
        await sleep(400);
      }
    }
    await sleep(600);

    // 6. Stream 2-user conversation -> live subtitle + script panel
    const dialogTurns = [
      {
        speaker: hostInfo.user,
        vi: 'Chào Mai Anh, hôm nay chúng ta rà soát nhanh tiến độ tuyển dụng Backend Senior và chốt công việc tuần này nhé.',
        en: 'Hi Mai Anh, today let us quickly review Backend Senior hiring progress and finalize this week tasks.',
      },
      {
        speaker: guestInfo.user,
        vi: 'Vâng anh An, hiện đã có 12 hồ sơ đạt chuẩn qua vòng sàng lọc AI, chỉ còn thiếu bộ đề đánh giá kỹ thuật mới.',
        en: 'Yes An, 12 candidates passed AI screening, we only need the updated technical assessment sheet.',
      },
      {
        speaker: hostInfo.user,
        vi: 'Vậy Mai Anh phụ trách hoàn thiện bộ câu hỏi phỏng vấn Backend Senior và tải lên hệ thống trước ngày 10/12 nhé.',
        en: 'Then Mai Anh will finalize the Backend Senior interview questions and upload them before Dec 10.',
      },
      {
        speaker: guestInfo.user,
        vi: 'Em xác nhận nhận việc này, em sẽ gửi bản hoàn chỉnh đúng hạn ngày 10/12 ạ.',
        en: 'Confirmed, I will deliver the finalized version on time by Dec 10.',
      },
      {
        speaker: hostInfo.user,
        vi: 'Còn anh Nguyễn Văn An sẽ tổng hợp báo cáo phễu ứng viên tháng 12 và đồng bộ lịch phỏng vấn trước ngày 11/12.',
        en: 'And Nguyen Van An will compile the December candidate funnel report and sync interview schedules before Dec 11.',
      },
    ];

    for (const turn of dialogTurns) {
      await sendLiveDialogTurn(createdMeetingId, turn.speaker, turn.vi, turn.en);
      await sleep(1700);
    }
    await sleep(1000);

    // 7. End Meeting -> Open Host Exit Dialog -> Open ArchiveTransferModal
    await hostPage.locator('button[title*="Kết thúc"]').first().click();
    await sleep(900);
    await hostPage.getByRole('button', { name: /Kết thúc cuộc họp & Lưu trữ/i }).click();

    // Wait for ArchiveTransferModal
    await hostPage.waitForSelector('text=Phân Bổ Action Items Vào Mini Jira', { timeout: 20000 });
    await sleep(1000);

    // Trigger AI Task Extraction via OpenAI gpt-4o-mini right inside modal
    const aiScanBtn = hostPage.getByRole('button', { name: /AI Quét Lại Task/i });
    if (await aiScanBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      await aiScanBtn.click();
      // Wait for extraction spinner to finish and task cards to render
      await hostPage.waitForSelector('label:has-text("Người đảm nhận")', { timeout: 45000 }).catch(() => {});
      await sleep(1400);
    }

    // 8. Edit assignees & deadlines in ArchiveTransferModal
    const modal = hostPage.locator('.fixed.inset-0.z-50').last();
    const selects = modal.locator('select');
    const dateInputs = modal.locator('input[type="date"]');
    const selectCount = await selects.count();
    console.log(`  Extracted task cards in ArchiveTransferModal: ${selectCount}`);

    if (selectCount > 0) {
      await selects.nth(0).selectOption(guestInfo.user.id).catch(() => {});
      await sleep(600);
      await dateInputs.nth(0).fill('2026-12-10').catch(() => {});
      await sleep(600);
    }
    if (selectCount > 1) {
      await selects.nth(1).selectOption(hostInfo.user.id).catch(() => {});
      await sleep(600);
      await dateInputs.nth(1).fill('2026-12-11').catch(() => {});
      await sleep(600);
    }

    // Scroll modal slightly to show edited assignments cleanly
    const modalScrollArea = modal.locator('.overflow-y-auto').first();
    await modalScrollArea
      .evaluate((el) => {
        el.scrollTop = Math.min(220, el.scrollHeight);
      })
      .catch(() => {});
    await sleep(1200);

    // Confirm End Meeting, Generate AI Summary & Push Tasks to MiniJira
    const confirmArchiveBtn = modal.getByRole('button', { name: /Xác nhận kết thúc/i });
    await confirmArchiveBtn.click();

    // Wait for archiving & redirect back to /member (or summary completion)
    await hostPage
      .waitForURL((url) => !url.pathname.includes('/meetings/'), { timeout: 45000 })
      .catch(() => {});
    await sleep(1800);

    fs.writeFileSync(
      SESSION_META_PATH,
      JSON.stringify({ meetingId: createdMeetingId, meetingTitle: MEETING_TITLE }, null, 2)
    );
  } finally {
    if (guestContext) await guestContext.close().catch(() => {});
    await hostContext.close();
  }

  const webmPath = await video.path();
  const mp4Path = path.join(OUT_DIR, 'user-01-meeting-lifecycle.mp4');
  transcodeToMp4(webmPath, mp4Path);
  const sizeKb = Math.round(fs.statSync(mp4Path).size / 1024);
  console.log(`✔ Saved docs/demos/user-01-meeting-lifecycle.mp4 (${sizeKb} KB)`);
}

async function recordVideo2JiraAndSchedules(browser) {
  console.log('\n▶ Recording Video 2: user-02-jira-schedules');
  const sceneTmpDir = path.join(TMP_DIR, 'v2');
  fs.mkdirSync(sceneTmpDir, { recursive: true });

  const context = await browser.newContext({
    viewport: VIEWPORT,
    colorScheme: 'light',
    storageState: HOST_AUTH_PATH,
    recordVideo: { dir: sceneTmpDir, size: VIEWPORT },
  });
  await applyLightTheme(context);
  const page = await context.newPage();
  const video = page.video();

  try {
    // 1. MiniJira Board (/member?tab=jira)
    await page.goto(`${BASE_URL}/member?tab=jira`, { waitUntil: 'domcontentloaded' });
    await waitPageReady(page);
    await sleep(2200);
    await smoothScroll(page, 320, 6);
    await sleep(1200);

    // 2. MiniJira Task Timeline (/member?tab=timeline)
    await page.goto(`${BASE_URL}/member?tab=timeline`, { waitUntil: 'domcontentloaded' });
    await waitPageReady(page);
    await sleep(2400);
    await smoothScroll(page, 260, 6);
    await sleep(1200);

    // Toggle "Của tôi" briefly to demonstrate personal task timeline filter
    const mineBtn = page.getByRole('button', { name: 'Của tôi' });
    if (await mineBtn.isVisible().catch(() => false)) {
      await mineBtn.click();
      await sleep(1400);
      await page.getByRole('button', { name: 'Tất cả Task' }).click().catch(() => {});
      await sleep(1000);
    }

    // 3. Separate Scheduled Meetings Calendar (/member?tab=calendar)
    await page.goto(`${BASE_URL}/member?tab=calendar`, { waitUntil: 'domcontentloaded' });
    await waitPageReady(page);
    await sleep(2400);
    await smoothScroll(page, 260, 6);
    await sleep(1400);
  } finally {
    await context.close();
  }

  const webmPath = await video.path();
  const mp4Path = path.join(OUT_DIR, 'user-02-jira-schedules.mp4');
  transcodeToMp4(webmPath, mp4Path);
  const sizeKb = Math.round(fs.statSync(mp4Path).size / 1024);
  console.log(`✔ Saved docs/demos/user-02-jira-schedules.mp4 (${sizeKb} KB)`);
}

async function recordVideo3KnowledgeLinkage(browser) {
  console.log('\n▶ Recording Video 3: user-03-knowledge-linkage');
  const sceneTmpDir = path.join(TMP_DIR, 'v3');
  fs.mkdirSync(sceneTmpDir, { recursive: true });

  let meta = { meetingTitle: MEETING_TITLE };
  if (fs.existsSync(SESSION_META_PATH)) {
    meta = JSON.parse(fs.readFileSync(SESSION_META_PATH, 'utf8'));
  }

  const context = await browser.newContext({
    viewport: VIEWPORT,
    colorScheme: 'light',
    storageState: HOST_AUTH_PATH,
    recordVideo: { dir: sceneTmpDir, size: VIEWPORT },
  });
  await applyLightTheme(context);
  const page = await context.newPage();
  const video = page.video();

  try {
    // 1. Open Knowledge & Archive Tab (/member?tab=knowledge)
    await page.goto(`${BASE_URL}/member?tab=knowledge`, { waitUntil: 'domcontentloaded' });
    await waitPageReady(page);
    await sleep(1500);

    // Click the meeting card created in Video 1 to open MeetingDetailsModal
    const targetCard = page.getByText(meta.meetingTitle, { exact: false }).first();
    if (await targetCard.isVisible({ timeout: 8000 }).catch(() => false)) {
      await targetCard.click();
    } else {
      // Fallback: open first "Xem Chi Tiết" / meeting row
      const detailBtn = page.getByRole('button', { name: /Xem chi tiết|Chi tiết|Biên bản/i }).first();
      if (await detailBtn.isVisible().catch(() => false)) {
        await detailBtn.click();
      }
    }
    await sleep(1800);

    // Scroll inside MeetingDetailsModal to reveal Summary + Extracted Action Items linked to Script
    const modalContent = page.locator('.overflow-y-auto').last();
    await modalContent.evaluate((el) => {
      el.scrollTop = el.scrollHeight * 0.55;
    }).catch(() => {});
    await sleep(2200);

    // Click "Xem câu thoại nguồn" button to jump straight to Transcript tab and highlight source utterance!
    const jumpBtn = page.getByRole('button', { name: /Xem câu thoại nguồn/i }).first();
    if (await jumpBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
      await jumpBtn.click();
      await sleep(3200);
    } else {
      const transcriptTab = page.getByRole('button', { name: /Bản ghi/i }).first();
      if (await transcriptTab.isVisible().catch(() => false)) {
        await transcriptTab.click();
        await sleep(2500);
      }
    }
  } finally {
    await context.close();
  }

  const webmPath = await video.path();
  const mp4Path = path.join(OUT_DIR, 'user-03-knowledge-linkage.mp4');
  transcodeToMp4(webmPath, mp4Path);
  const sizeKb = Math.round(fs.statSync(mp4Path).size / 1024);
  console.log(`✔ Saved docs/demos/user-03-knowledge-linkage.mp4 (${sizeKb} KB)`);
}

async function main() {
  const onlyArg = process.argv.find((a) => a.startsWith('--only='));
  const only = onlyArg ? onlyArg.split('=')[1] : null;

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(TMP_DIR, { recursive: true });

  console.log('Authenticating Host & Guest via API...');
  const hostInfo = await apiLogin(HOST_EMAIL, DEMO_PASSWORD);
  const guestInfo = await apiLogin(GUEST_EMAIL, DEMO_PASSWORD);
  console.log(`Host: ${hostInfo.user.full_name} | Guest: ${guestInfo.user.full_name}`);

  const browser = await chromium.launch({
    headless: true,
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      '--no-sandbox',
    ],
  });

  try {
    console.log('Saving Light Theme browser auth states & warming routes...');
    await browserLoginAndSave(browser, HOST_EMAIL, DEMO_PASSWORD, HOST_AUTH_PATH, [
      '/member',
      '/member?tab=jira',
      '/member?tab=timeline',
      '/member?tab=calendar',
      '/member?tab=knowledge',
    ]);
    await browserLoginAndSave(browser, GUEST_EMAIL, DEMO_PASSWORD, GUEST_AUTH_PATH, []);

    if (!only || only === '1' || only.includes('meeting')) {
      await recordVideo1MeetingLifecycle(browser, hostInfo, guestInfo);
    }
    if (!only || only === '2' || only.includes('jira') || only.includes('schedule')) {
      await recordVideo2JiraAndSchedules(browser);
    }
    if (!only || only === '3' || only.includes('knowledge')) {
      await recordVideo3KnowledgeLinkage(browser);
    }
  } finally {
    await browser.close();
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  }

  console.log('\nAll 3 User Flow demo clips recorded successfully!');
}

main().catch((err) => {
  console.error('User flow demo recording failed:', err);
  process.exit(1);
});
