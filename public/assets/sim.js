// Self-running test: checks in every member on their own simulated phone, taps the eggs round by round and opens the
// final eggs on stage, so the whole event can be watched from one tab. It drives the same pages and server calls the
// real event uses. It only starts on a clean event (nothing checked in, no round drawn).
import { rpc, store, pinVault, ApiError } from './api.js';
import { autopilotStep } from './autopilot.js';
import { t } from './i18n.vi.js';

const $ = (id) => document.getElementById(id);
const PHONE_W = 390;
const PHONE_H = 800;
const TICK_MS = 1000;
const FINAL_EGG_GAP_MS = 8000;
const NAME_H = 18;

$('simTitle').textContent = t('simTitle');
$('simStop').textContent = t('simStop');

const deadlineKey = (n) => `yep.deadline.${n}`;
const pin = pinVault.load();
const previousAuto = store.get('yep.auto');
let timer = null;
let stopped = false;
let overview = null;
let nextEggAt = 0;
let busy = false;
const phones = [];
// ?absent=K leaves the last K members without a phone, to rehearse an evening when some people do not come.
const absentCount = Math.max(0, Number(new URLSearchParams(location.search).get('absent')) || 0);

const say = (key, vars) => {
  $('simStatus').textContent = t(key, vars);
};
const note = (key, vars) => {
  $('simNote').textContent = key ? t(key, vars) : '';
};

function call(fn, args = {}) {
  return rpc(fn, { p_pin: pin, ...args });
}

function stop() {
  stopped = true;
  clearInterval(timer);
  // Give the autopilot on the LED page back to whatever it was before.
  if (previousAuto === null) {
    store.remove('yep.auto');
  } else {
    store.set('yep.auto', previousAuto);
  }
  $('simStop').disabled = true;
}
$('simStop').addEventListener('click', () => {
  stop();
  say('simStopped');
});
window.addEventListener('pagehide', () => {
  if (!stopped) {
    stop();
  }
});

// ---- layout ---------------------------------------------------------------

function layout() {
  const grid = $('simGrid');
  const W = grid.clientWidth;
  const H = grid.clientHeight;
  const n = phones.length;
  let best = { scale: 0, cols: 1 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const scale = Math.min(W / cols / PHONE_W, H / rows / (PHONE_H + NAME_H));
    if (scale > best.scale) {
      best = { scale, cols };
    }
  }
  const cellW = W / best.cols;
  const rows = Math.ceil(n / best.cols);
  const cellH = H / rows;
  const tw = PHONE_W * best.scale;
  const th = PHONE_H * best.scale;
  phones.forEach((p, i) => {
    const col = i % best.cols;
    const row = Math.floor(i / best.cols);
    p.tile.style.left = `${col * cellW + (cellW - tw) / 2}px`;
    p.tile.style.top = `${row * cellH + (cellH - th - NAME_H) / 2}px`;
    p.tile.style.width = `${tw}px`;
    p.frame.style.width = `${tw}px`;
    p.frame.style.height = `${th}px`;
    p.iframe.style.transform = `scale(${best.scale})`;
  });
}
window.addEventListener('resize', layout);

// ---- phones ---------------------------------------------------------------

function buildPhone(member, index) {
  const ns = `sim${index + 1}`;
  try {
    localStorage.setItem(`${ns}:yep.email`, member.email);
    localStorage.removeItem(`${ns}:yep.token`);
  } catch {
    /* storage unavailable: the phone will ask for the email itself */
  }
  const tile = document.createElement('div');
  tile.className = 'sim-tile';
  const label = document.createElement('div');
  label.className = 'sim-name';
  label.textContent = member.name;
  const frame = document.createElement('div');
  frame.className = 'sim-frame';
  const iframe = document.createElement('iframe');
  iframe.title = member.name;
  iframe.src = `./?sim#${ns}`;
  frame.append(iframe);
  tile.append(label, frame);
  $('simGrid').append(tile);
  return { member, tile, frame, iframe, joinAt: Date.now() + index * 150 + 1500, tapAt: 0, taps: 0 };
}

function tapEgg(phone) {
  const doc = phone.iframe.contentDocument;
  const canvas = doc?.getElementById('eggCanvas');
  const view = doc?.body?.dataset.view;
  if (!canvas || view !== 'smash') {
    return;
  }
  canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
}

function drivePhone(phone, now) {
  const doc = phone.iframe.contentDocument;
  const view = doc?.body?.dataset.view;
  if (!view) {
    return;
  }
  if (view === 'email' && now >= phone.joinAt) {
    phone.joinAt = now + 4000; // retry later if the form is still showing
    const form = doc.getElementById('emailForm');
    if (form && !doc.getElementById('joinBtn').disabled) {
      form.requestSubmit();
    }
    return;
  }
  if (view !== 'smash') {
    phone.tapAt = 0;
    phone.taps = 0;
    return;
  }
  if (!phone.tapAt) {
    phone.tapAt = now + 500 + Math.random() * 9000; // people do not all tap at once
    return;
  }
  if (now >= phone.tapAt) {
    tapEgg(phone);
    phone.taps += 1;
    // Three taps break the egg; if the view is still "smash" afterwards the call failed, so start over.
    phone.tapAt = now + (phone.taps % 3 === 0 ? 5000 : 650);
  }
}

// ---- event steps (same moves as the operator autopilot) -----------------------

async function startRound(n) {
  await call('yep_admin_draw', { p_round: n, p_source: 'checkin' });
  const seconds = Math.max(10, Number(store.get('yep.roundSeconds')) || 60);
  store.set(deadlineKey(n), String(Date.now() + seconds * 1000));
}

async function finishRound(n) {
  await call('yep_admin_reveal_all', { p_round: n });
  await call('yep_admin_set_status', { p_round: n, p_status: 'done' });
  store.remove(deadlineKey(n));
}

const act = {
  openCheckin: () => call('yep_admin_set_status', { p_round: 0, p_status: 'checkin' }),
  startRound,
  finishRound,
  openFinal: () => call('yep_admin_set_status', { p_round: 3, p_status: 'drawn' }),
  closeFinal: () => call('yep_admin_set_status', { p_round: 3, p_status: 'done' }),
  deadlineReached: (n) => {
    const deadline = Number(store.get(deadlineKey(n)));
    return deadline > 0 && Date.now() >= deadline;
  },
  ensureDeadline: (n) => {
    if (!store.get(deadlineKey(n))) {
      const seconds = Math.max(10, Number(store.get('yep.roundSeconds')) || 60);
      store.set(deadlineKey(n), String(Date.now() + seconds * 1000));
    }
  },
};

async function openNextStageEgg() {
  const r3 = overview.rounds.find((r) => r.round === 3);
  if (r3.status !== 'drawn' || Date.now() < nextEggAt) {
    return;
  }
  const egg = (overview.eggs || []).find((e) => !e.smashed);
  if (!egg) {
    return;
  }
  nextEggAt = Date.now() + FINAL_EGG_GAP_MS; // leave time for the reveal on the LED
  await call('yep_admin_smash_egg', { p_result_id: null, p_slot: egg.slot });
}

function statusLine() {
  const r = (n) => overview.rounds.find((x) => x.round === n);
  const total = overview.members.length;
  const eggs = overview.eggs || [];
  if (r(3).status === 'done') {
    return ['simDone'];
  }
  if (r(3).status === 'drawn') {
    return ['simFinal', { done: eggs.filter((e) => e.smashed).length, total: eggs.length }];
  }
  for (const n of [2, 1]) {
    if (r(n).status === 'drawn') {
      return ['simRound', { n, smashed: r(n).smashed, players: r(n).players }];
    }
  }
  if (r(1).status !== 'idle') {
    return ['simNext'];
  }
  return ['simCheckin', { n: overview.lobby.checkins, total: phones.length || total }];
}

async function tick() {
  if (busy || stopped) {
    return;
  }
  busy = true;
  try {
    overview = await call('yep_admin_overview');
    const r1 = overview.rounds.find((r) => r.round === 1);
    if (absentCount > 0 && overview.lobby.status === 'checkin' && r1.status === 'idle' && phones.length > 0
      && overview.lobby.checkins >= phones.length) {
      // Everyone who is coming has checked in; the autopilot would wait for the absent ones forever.
      await act.startRound(1);
    } else {
      await autopilotStep(overview, act);
    }
    overview = await call('yep_admin_overview');
    await openNextStageEgg();
    const [key, vars] = statusLine();
    say(key, vars);
    note('');
    if (key === 'simDone') {
      stop();
    }
  } catch (err) {
    note('simError', { code: err instanceof ApiError ? err.code : 'UNKNOWN' });
  } finally {
    busy = false;
  }
}

function drive() {
  const now = Date.now();
  phones.forEach((p) => drivePhone(p, now));
}

async function start() {
  if (!pin) {
    say('simNoPin');
    $('simStop').disabled = true;
    return;
  }
  try {
    overview = await call('yep_admin_overview');
  } catch (err) {
    say('simNoPin');
    note('simError', { code: err instanceof ApiError ? err.code : 'UNKNOWN' });
    $('simStop').disabled = true;
    return;
  }
  const fresh = overview.lobby.checkins === 0 && overview.rounds.every((r) => r.status === 'idle');
  if (!fresh) {
    say('simNotFresh');
    $('simStop').disabled = true;
    return;
  }
  if (!overview.members.length) {
    say('simNoMembers');
    $('simStop').disabled = true;
    return;
  }
  // The LED page autopilot would race this page, so it stays off while the test runs.
  store.set('yep.auto', 'off');
  const coming = overview.members.slice(0, Math.max(1, overview.members.length - absentCount));
  coming.forEach((m, i) => phones.push(buildPhone(m, i)));
  layout();
  say('simStarting', { n: phones.length });
  timer = setInterval(() => {
    drive();
    tick();
  }, TICK_MS);
  tick();
}

start();
