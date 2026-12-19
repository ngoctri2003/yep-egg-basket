// End-to-end check of the LED page autopilot against the local dev server.
// Usage: start `npm run dev` with YEP_DEV_PIN set, then
//   YEP_DEV_PIN=<pin> node dev/e2e.mjs [baseUrl] [outDir]
// Phones are simulated through the public RPC; the LED page runs in a real browser with the PIN
// unlocked, and the autopilot (not this script) moves the rounds.
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const BASE = process.argv[2] || 'http://localhost:5173';
const OUT = process.argv[3] || 'e2e-shots';
const PIN = process.env.YEP_DEV_PIN;
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

await mkdir(OUT, { recursive: true });
const api = async (fn, args = {}) =>
  (await fetch(`${BASE}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  })).json();
const waitFor = async (label, fn, ms = 30000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`timeout: ${label}`);
};
const round = async (n) => (await api('yep_admin_overview', { p_pin: PIN })).rounds.find((r) => r.round === n);

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const errors = [];
const led = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
led.on('console', (m) => m.type() === 'error' && !/WebGL|GPU stall|swiftshader/i.test(m.text()) && errors.push(m.text()));
led.on('pageerror', (e) => errors.push(e.message));
led.on('dialog', (d) => d.accept());
await led.addInitScript((pin) => localStorage.setItem('yep.pin', JSON.stringify({ pin, exp: Date.now() + 3600e3 })), PIN);
await led.goto(`${BASE}/screen`);

// Check-in opens by itself; everyone checks in; round 1 must start on its own.
await waitFor('lobby open', async () => (await api('yep_state')).lobby.status === 'checkin');
check('autopilot opens check-in', true);
const ov0 = await api('yep_admin_overview', { p_pin: PIN });
const members = ov0.members;
const tokens = new Map();
for (const m of members.slice(0, members.length - 1)) {
  tokens.set(m.email, (await api('yep_checkin', { p_email: m.email })).token);
}
await led.waitForTimeout(5000);
check('round 1 waits while one person is missing', (await round(1)).status === 'idle');
const last = members[members.length - 1];
tokens.set(last.email, (await api('yep_checkin', { p_email: last.email })).token);
await waitFor('round 1 drawn', async () => (await round(1)).status === 'drawn');
check('round 1 starts when everyone has checked in', true);
await led.waitForSelector('#roundTimer:not(.hidden)');
check('countdown is visible on the LED', true, await led.locator('#roundTimer').textContent());
await led.screenshot({ path: `${OUT}/01-round1-timer.png` });

// Half the phones smash; the rest wait. Operator-style "finish" through the hidden panel.
const entries = [...tokens.values()];
for (const token of entries.slice(0, entries.length / 2)) await api('yep_smash', { p_token: token, p_round: 1 });
await led.keyboard.press('p');
await led.waitForSelector('.ctl-panel:not(.hidden)');
await led.screenshot({ path: `${OUT}/02-panel.png` });
await led.locator('.ctl-panel button', { hasText: 'Kết thúc lượt 1' }).click();
await waitFor('round 2 drawn', async () => (await round(2)).status === 'drawn', 30000);
const r1 = await round(1);
check('finishing round 1 opens the remaining eggs', r1.status === 'done' && r1.revealed === r1.winners, `${r1.revealed}/${r1.winners}`);
check('round 2 starts by itself', true);
const r2 = await round(2);
check('round 2 only has round 1 non-winners', r2.players === members.length - r1.winners, `${r2.players} players`);

// Round 2: everyone left smashes -> autopilot finishes and opens the final.
const overview = await api('yep_admin_overview', { p_pin: PIN });
const r2Players = new Set(overview.members.filter((m) => !overview.results.some((x) => x.round === 1 && x.email === m.email && !x.replaced)).map((m) => m.email));
for (const [email, token] of tokens) if (r2Players.has(email)) await api('yep_smash', { p_token: token, p_round: 2 });
await waitFor('round 2 done', async () => (await round(2)).status === 'done');
check('round 2 finishes when all have smashed', true);
await waitFor('final opened', async () => (await round(3)).status === 'drawn');
check('final round opens on the LED by itself', true);
await led.waitForTimeout(2500);
await led.screenshot({ path: `${OUT}/03-final.png` });

// Replay from scratch through the panel, with real mouse clicks and no browser dialog: the full wipe
// works even though every round has results, needs two presses, and reopens check-in.
let dialogs = 0;
led.removeAllListeners('dialog');
led.on('dialog', (d) => { dialogs++; d.dismiss(); });
const panelOpen = await led.locator('.ctl-panel').evaluate((el) => !el.classList.contains('hidden'));
if (!panelOpen) await led.keyboard.press('p');
await led.waitForSelector('.ctl-panel:not(.hidden)');
await led.locator('.ctl-panel select').selectOption('0');
const resetBtn = led.locator('.ctl-panel button', { hasText: /^Đặt lại$/ });
await resetBtn.click();
await led.waitForTimeout(2500); // a few ticks pass between the two presses
check('first press only asks for confirmation', (await api('yep_state')).rounds.some((r) => r.winners > 0));
await led.locator('.ctl-panel button', { hasText: 'Bấm lần nữa để xoá' }).click();
await waitFor('wiped', async () => {
  const st = await api('yep_state');
  return st.lobby.checkins === 0 && st.rounds.every((r) => r.winners === 0);
});
const after = await api('yep_state');
check('full reset wipes check-ins and results after the final round opened', true);
check('check-in is open again after the reset', after.lobby.status === 'checkin');
check('reset uses no browser dialog', dialogs === 0);
await led.waitForTimeout(5000);
check('autopilot stays off after the reset', (await round(1)).status === 'idle' && !(await led.locator('.ctl-panel input[type=checkbox]').isChecked()));

// Side tab and saved PIN: a fresh browser opens the panel by clicking the tab (no keyboard), types the PIN
// once, and stays unlocked after a reload and after closing the panel.
const fresh = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await fresh.goto(`${BASE}/screen`);
const tab = fresh.locator('.ctl-toggle');
check('control tab is visible on the screen edge', await tab.isVisible() && (await tab.boundingBox()).x === 0);
await tab.click();
await fresh.waitForSelector('.ctl-panel:not(.hidden)');
await fresh.locator('.ctl-panel input[type=password]').fill(PIN);
await fresh.locator('.ctl-panel button[type=submit]').click();
await fresh.waitForSelector('.ctl-panel .ctl-close');
const saved = await fresh.evaluate(() => JSON.parse(localStorage.getItem('yep.pin')));
check('PIN is saved without an expiry', saved && typeof saved.pin === 'string' && !('exp' in saved));
await fresh.locator('.ctl-close').click();
check('close button hides the panel and keeps the PIN', (await fresh.locator('.ctl-panel').evaluate((el) => el.classList.contains('hidden'))) && (await fresh.evaluate(() => !!localStorage.getItem('yep.pin'))));
await fresh.reload();
await fresh.waitForTimeout(2500);
check('still unlocked after reload (no PIN prompt)', !/nhập PIN/.test(await fresh.locator('.ctl-fab').innerText()));
await fresh.evaluate(() => localStorage.setItem('yep.pin', JSON.stringify({ pin: JSON.parse(localStorage.getItem('yep.pin')).pin, exp: 1 })));
await fresh.reload();
await fresh.waitForTimeout(2500);
check('an old saved PIN with a past expiry still works', !/nhập PIN/.test(await fresh.locator('.ctl-fab').innerText()));
await fresh.screenshot({ path: `${OUT}/04-tab.png` });

check('no console errors on the LED page', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
process.exit(results.every(Boolean) ? 0 : 1);
