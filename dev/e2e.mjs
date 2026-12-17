// End-to-end walkthrough against the local dev server, with screenshots.
// Usage: start `npm run dev` with YEP_DEV_PIN set, then
//   YEP_DEV_PIN=<pin> node dev/e2e.mjs [baseUrl] [outDir]
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { STRINGS, t } from '../public/assets/i18n.vi.js';

const BASE = process.argv[2] || 'http://localhost:5173';
const OUT = process.argv[3] || 'e2e-shots';
const PIN = process.env.YEP_DEV_PIN;
const CHROME = process.env.CHROME_PATH || undefined;

await mkdir(OUT, { recursive: true });
const errors = [];
const browser = await chromium.launch({
  executablePath: CHROME,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

function watch(page, name) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`[${name}] ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`[${name}] ${err.message}`));
  page.on('dialog', (d) => d.accept());
}

async function api(fn, args = {}) {
  const res = await fetch(`${BASE}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  return res.json();
}

const email = (i) => `member${String(i).padStart(2, '0')}@example.com`;

// LED (manual clock so frames are deterministic)
const led = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
watch(led, 'led');
await led.goto(`${BASE}/screen?manual=1`);
await led.waitForFunction(() => window.__yep);
const ledStep = async (seconds) => {
  await led.evaluate(() => window.__yep.poll());
  await led.evaluate((s) => window.__yep.step(s), seconds);
};
await ledStep(1);
await led.screenshot({ path: `${OUT}/01-led-idle.png` });

// Operator
const admin = await browser.newPage({ viewport: { width: 1280, height: 900 } });
watch(admin, 'admin');
await admin.goto(`${BASE}/admin`);
await admin.fill('#pin', 'wrong-pin-0000');
await admin.click('#login button[type=submit]');
await admin.waitForSelector('#loginError:not(.hidden)');
await admin.fill('#pin', PIN);
await admin.click('#login button[type=submit]');
await admin.waitForSelector('#app:not(.hidden)');
const adminClick = async (round, label) => {
  await admin.locator(`section[data-round="${round}"] button`, { hasText: label }).first().click();
  await admin.waitForTimeout(600);
};
await adminClick(1, STRINGS.adminOpenCheckin);

// Phones
const phones = [];
for (let i = 1; i <= 3; i++) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
  const page = await ctx.newPage();
  watch(page, `phone${i}`);
  await page.goto(`${BASE}/`);
  phones.push(page);
}
await phones[0].waitForSelector('#viewEmail:not(.hidden)');
await phones[0].fill('#email', 'nobody@example.com');
await phones[0].click('#joinBtn');
await phones[0].waitForFunction(() => document.getElementById('emailError').textContent.length > 0);
await phones[0].screenshot({ path: `${OUT}/02-phone-email-error.png` });
for (let i = 0; i < 3; i++) {
  await phones[i].waitForSelector('#viewEmail:not(.hidden)');
  await phones[i].fill('#email', email(i + 1).toUpperCase());
  await phones[i].click('#joinBtn');
  await phones[i].waitForSelector('#viewJoined:not(.hidden)');
}
await phones[0].waitForTimeout(800);
await phones[0].screenshot({ path: `${OUT}/03-phone-joined.png` });
for (let i = 4; i <= 15; i++) {
  await api('yep_checkin', { p_round: 1, p_email: email(i) });
}
await ledStep(2);
await led.screenshot({ path: `${OUT}/04-led-checkin.png` });
await admin.screenshot({ path: `${OUT}/05-admin-checkin.png`, fullPage: true });

// Close and draw round 1 (15 people for 15 prizes, so every phone wins)
await adminClick(1, STRINGS.adminDrawCheckin);
await ledStep(1);
for (const page of phones) {
  await page.waitForSelector(`#taps:has-text("${t('phoneTapsLeft', { n: 3 })}")`, { timeout: 10000 });
}
await phones[0].screenshot({ path: `${OUT}/06-phone-smash.png` });
const smash = async (page) => {
  const box = await page.locator('#eggCanvas').boundingBox();
  for (let k = 0; k < 3; k++) {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(250);
  }
  await page.waitForSelector('#viewResult:not(.hidden)', { timeout: 10000 });
};
await smash(phones[0]);
await phones[0].waitForTimeout(1200);
await phones[0].screenshot({ path: `${OUT}/07-phone-win.png` });

// LED hatches the revealed winner
await led.evaluate(() => window.__yep.poll());
await led.evaluate(() => window.__yep.step(1.6));
await led.screenshot({ path: `${OUT}/08-led-hatching.png` });
await led.evaluate(() => window.__yep.step(3));
await smash(phones[1]);
await smash(phones[2]);
await adminClick(1, STRINGS.adminRevealAll);
await ledStep(0.1);
await led.evaluate(() => window.__yep.step(40));
await led.screenshot({ path: `${OUT}/09-led-round1-all.png` });
await adminClick(1, STRINGS.adminFinish);
await ledStep(1.5);
await led.screenshot({ path: `${OUT}/10-led-round1-done.png` });

// Round 2: more people than prizes, so some phones lose
await adminClick(2, STRINGS.adminOpenCheckin);
for (const page of phones) {
  await page.waitForSelector('#viewEmail:not(.hidden)', { timeout: 10000 });
  await page.click('#joinBtn'); // email is remembered
  await page.waitForSelector('#viewJoined:not(.hidden)');
}
for (let i = 4; i <= 40; i++) {
  await api('yep_checkin', { p_round: 2, p_email: email(i) });
}
await adminClick(2, STRINGS.adminDrawCheckin);
let loserShot = false;
for (const [i, page] of phones.entries()) {
  await page.waitForSelector(`#taps:has-text("${t('phoneTapsLeft', { n: 3 })}")`, { timeout: 10000 });
  await smash(page);
  await page.waitForTimeout(1000);
  const lost = await page.locator('#loseMsg:not(.hidden)').count();
  if (lost && !loserShot) {
    await page.screenshot({ path: `${OUT}/11-phone-lose.png` });
    loserShot = true;
  }
  if (i === 0) await page.screenshot({ path: `${OUT}/11b-phone-round2-result.png` });
}
await adminClick(2, STRINGS.adminRevealAll);
await adminClick(2, STRINGS.adminFinish);

// Round 3 on stage
await adminClick(3, STRINGS.adminDrawStage);
await ledStep(1.5);
await led.screenshot({ path: `${OUT}/12-led-stage.png` });
await admin.locator('section[data-round="3"] select.egg-pick').nth(2).selectOption('6');
await admin.locator('section[data-round="3"] button', { hasText: STRINGS.adminSmash }).nth(2).click();
await admin.waitForTimeout(600);
await admin.locator('section[data-round="3"] button', { hasText: STRINGS.adminReplace }).first().click();
await admin.waitForTimeout(600);
await ledStep(0.1);
await led.evaluate(() => window.__yep.step(0.9));
await led.screenshot({ path: `${OUT}/13-led-stage-cracking.png` });
await led.evaluate(() => window.__yep.step(2));
await led.screenshot({ path: `${OUT}/14-led-stage-revealed.png` });
await admin.screenshot({ path: `${OUT}/15-admin-round3.png`, fullPage: true });

// Phone during round 3 for someone who lost round 2
const state = await api('yep_state');
console.log(JSON.stringify(state.rounds));

// CSV export
const [download] = await Promise.all([admin.waitForEvent('download'), admin.click('#exportBtn')]);
await download.saveAs(`${OUT}/results.csv`);

// Offline mode: LED follows the operator page over BroadcastChannel (same browser context).
// Start from a clean server state, as if the network dropped before the event.
for (const round of [3, 2, 1]) {
  await api('yep_admin_reset', { p_pin: PIN, p_round: round });
}
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
const admin2 = await ctx.newPage();
watch(admin2, 'admin-offline');
await admin2.goto(`${BASE}/admin`);
await admin2.fill('#pin', PIN);
await admin2.click('#login button[type=submit]');
await admin2.waitForSelector('#app:not(.hidden)');
await admin2.waitForTimeout(800);
const led2 = await ctx.newPage();
watch(led2, 'led-offline');
await led2.goto(`${BASE}/screen?manual=1`);
await led2.waitForFunction(() => window.__yep);
await admin2.check('#offlineToggle');
await admin2.waitForTimeout(500);
await admin2.locator('section[data-round="1"] button', { hasText: STRINGS.adminDrawAll }).click();
await admin2.waitForTimeout(300);
await admin2.locator('section[data-round="1"] button', { hasText: STRINGS.adminRevealNext }).click();
await admin2.waitForTimeout(2500);
await led2.evaluate(() => window.__yep.step(4));
await led2.screenshot({ path: `${OUT}/16-led-offline.png` });
await admin2.screenshot({ path: `${OUT}/17-admin-offline.png` });

console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
await browser.close();
