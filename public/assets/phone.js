// Phone page: check in with a company email, then smash your own egg when the round is drawn.
import confetti from 'canvas-confetti';
import {
  THREE,
  Egg,
  createChick,
  updateChick,
  createRenderer,
  addLights,
  addSpot,
  createPedestal,
  fitRenderer,
  tween,
  wait,
  tickTweens,
  ease,
  lerp,
} from './egg3d.js';
import { rpc, store, ApiError } from './api.js';
import { t, applyI18n, roundTitle, errorText } from './i18n.vi.js';
import * as sfx from './sfx.js';

const $ = (id) => document.getElementById(id);
const els = {
  roundTitle: $('roundTitle'),
  eggStage: $('eggStage'),
  canvas: $('eggCanvas'),
  viewWait: $('viewWait'),
  waitMsg: $('waitMsg'),
  viewEmail: $('viewEmail'),
  emailForm: $('emailForm'),
  email: $('email'),
  emailError: $('emailError'),
  joinBtn: $('joinBtn'),
  viewJoined: $('viewJoined'),
  helloMsg: $('helloMsg'),
  joinedMsg: $('joinedMsg'),
  taps: $('taps'),
  viewResult: $('viewResult'),
  prizeCard: $('prizeCard'),
  prizeName: $('prizeName'),
  prizeWho: $('prizeWho'),
  resultNote: $('resultNote'),
  loseMsg: $('loseMsg'),
  notMe: $('notMe'),
};
applyI18n();

const POLL_MS = 2000;
const TAPS_TO_BREAK = 3;
const keyToken = (round) => `yep.token.${round}`;
const keyResult = (round) => `yep.result.${round}`;

// ---------------------------------------------------------------------------
// 3D egg
// ---------------------------------------------------------------------------

const renderer = createRenderer(els.canvas);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 50);
camera.position.set(0, 1.2, 7.4);
camera.lookAt(0, 0.4, 0);
addLights(scene);
const spot = addSpot(scene);
spot.position.set(0, 9, 4);
spot.target.position.set(0, 0, 0);
const pedestal = createPedestal(1.35);
pedestal.position.y = -1.0;
scene.add(pedestal);

let egg = null;
let chick = null;

function freshEgg(seed) {
  if (egg) {
    scene.remove(egg.group);
    egg.dispose();
  }
  egg = new Egg({ colorIndex: seed % 5, seed: 7 + seed });
  egg.group.position.y = 0.3;
  scene.add(egg.group);
  chick = null;
}
freshEgg(1);

let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!els.eggStage.classList.contains('hidden')) {
    fitRenderer(renderer, camera);
    tickTweens(dt);
    egg.update(dt);
    if (chick) {
      updateChick(chick, dt);
    }
    renderer.render(scene, camera);
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

const ui = { view: null, round: null };

function show(view, round = null) {
  ui.view = view;
  ui.round = round;
  els.viewWait.classList.toggle('hidden', view !== 'wait');
  els.viewEmail.classList.toggle('hidden', view !== 'email');
  els.viewJoined.classList.toggle('hidden', view !== 'joined' && view !== 'smash');
  els.viewResult.classList.toggle('hidden', view !== 'result');
  els.eggStage.classList.toggle('hidden', !['email', 'joined', 'smash', 'result'].includes(view));
  els.eggStage.classList.toggle('compact', view === 'email');
  els.notMe.classList.toggle('hidden', view !== 'joined');
  els.roundTitle.textContent = round ? roundTitle(round) : '';
}

function showWait(messageKey) {
  if (ui.view !== 'wait' || els.waitMsg.dataset.key !== messageKey) {
    els.waitMsg.textContent = t(messageKey);
    els.waitMsg.dataset.key = messageKey;
  }
  show('wait');
}

function showEmail(round) {
  if (ui.view === 'email' && ui.round === round) {
    return;
  }
  freshEgg(round);
  egg.wobble = 0.4;
  els.email.value = store.get('yep.email') || '';
  els.emailError.textContent = '';
  els.joinBtn.disabled = false;
  els.joinBtn.textContent = t('phoneJoin');
  show('email', round);
}

function showJoined(round, my) {
  if (ui.view === 'joined' && ui.round === round) {
    return;
  }
  freshEgg(round);
  egg.wobble = 0.6;
  els.helloMsg.textContent = t('phoneHello', { name: my.name });
  els.joinedMsg.textContent = t('phoneWaiting');
  els.taps.textContent = '';
  show('joined', round);
}

let taps = 0;
let smashing = false;
let smashCtx = null;

function showSmash(round, my, token) {
  if (ui.view === 'smash' && ui.round === round) {
    return;
  }
  freshEgg(round);
  egg.wobble = 0.25;
  taps = 0;
  smashing = false;
  smashCtx = { round, token, name: my.name };
  els.helloMsg.textContent = t('phoneHello', { name: my.name });
  els.joinedMsg.textContent = t('phoneSmashHint');
  els.taps.textContent = t('phoneTapsLeft', { n: TAPS_TO_BREAK });
  show('smash', round);
  if (navigator.vibrate) {
    navigator.vibrate([80, 60, 80]);
  }
}

function showResult(round, result, animate) {
  if (!animate) {
    freshEgg(round);
    egg.setCrack(3);
    egg.breakOpen(1, 0.8);
    if (result.won) {
      chick = createChick();
      chick.scale.setScalar(0.9);
      chick.position.y = 0.3;
      egg.inner.add(chick);
    }
  }
  els.prizeCard.classList.toggle('hidden', !result.won);
  els.loseMsg.classList.toggle('hidden', Boolean(result.won));
  els.prizeName.textContent = result.prize || '';
  els.prizeWho.textContent = result.name || '';
  els.resultNote.textContent = result.won ? t('phoneWinNote') : t('phoneLoseNote');
  show('result', round);
}

// ---------------------------------------------------------------------------
// Smashing
// ---------------------------------------------------------------------------

function pulseShake(amount) {
  egg.shake = amount;
  tween(0.35, (p) => {
    egg.shake = amount * (1 - p);
  }, ease.linear);
}

els.canvas.addEventListener('pointerdown', async () => {
  sfx.unlockAudio();
  if (ui.view !== 'smash' || smashing || !smashCtx) {
    return;
  }
  taps += 1;
  egg.setCrack(Math.min(taps, 3));
  sfx.playCrack(0.6 + taps * 0.2);
  if (navigator.vibrate) {
    navigator.vibrate(30);
  }
  if (taps < TAPS_TO_BREAK) {
    pulseShake(0.6 + taps * 0.2);
    els.taps.textContent = t('phoneTapsLeft', { n: TAPS_TO_BREAK - taps });
    return;
  }

  smashing = true;
  const { round, token, name } = smashCtx;
  egg.shake = 1;
  els.taps.textContent = t('phoneOpening');
  sfx.playRoll(0.8);
  let my;
  try {
    [my] = await Promise.all([rpc('yep_smash', { p_token: token }), wait(0.8)]);
  } catch (err) {
    egg.shake = 0;
    smashing = false;
    taps = TAPS_TO_BREAK - 1;
    els.taps.textContent = errorText(err instanceof ApiError ? err.code : 'UNKNOWN');
    return;
  }
  const result = { won: Boolean(my.won), prize: my.prize, name };
  store.setJson(keyResult(round), result);

  sfx.playCrack(1.3);
  egg.breakOpen(1, 0.8);
  if (result.won) {
    chick = createChick();
    chick.scale.setScalar(0.001);
    chick.position.y = -0.8;
    egg.inner.add(chick);
    tween(0.55, (p) => {
      chick.scale.setScalar(lerp(0.001, 0.9, p));
      chick.position.y = lerp(-0.8, 0.3, p);
    }, ease.outBack);
    sfx.playFanfare();
    confetti({ particleCount: 160, spread: 90, origin: { y: 0.45 }, disableForReducedMotion: true });
    if (navigator.vibrate) {
      navigator.vibrate([100, 50, 100, 50, 200]);
    }
  } else {
    sfx.playSad();
  }
  await wait(0.6);
  showResult(round, result, true);
  smashing = false;
});

// ---------------------------------------------------------------------------
// Check-in
// ---------------------------------------------------------------------------

els.emailForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  sfx.unlockAudio();
  const round = ui.round;
  const email = els.email.value.trim().toLowerCase();
  if (!email) {
    els.emailError.textContent = errorText('EMAIL_NOT_FOUND');
    return;
  }
  els.joinBtn.disabled = true;
  els.joinBtn.textContent = t('phoneJoining');
  els.emailError.textContent = '';
  try {
    const res = await rpc('yep_checkin', { p_round: round, p_email: email });
    store.set('yep.email', email);
    store.set(keyToken(round), res.token);
    store.remove(keyResult(round));
    showJoined(round, res);
  } catch (err) {
    els.emailError.textContent = errorText(err instanceof ApiError ? err.code : 'UNKNOWN');
    els.joinBtn.disabled = false;
    els.joinBtn.textContent = t('phoneJoin');
  }
});

els.notMe.addEventListener('click', () => {
  if (ui.round) {
    store.remove(keyToken(ui.round));
    store.remove('yep.email');
    const round = ui.round;
    ui.view = null;
    showEmail(round);
  }
});

// ---------------------------------------------------------------------------
// Polling: decide which view to show
// ---------------------------------------------------------------------------

async function myFor(round) {
  const token = store.get(keyToken(round));
  if (!token) {
    return null;
  }
  try {
    return { token, my: await rpc('yep_my', { p_token: token }) };
  } catch (err) {
    if (err instanceof ApiError && err.code === 'TOKEN_INVALID') {
      store.remove(keyToken(round));
      return null;
    }
    throw err;
  }
}

let failures = 0;

async function tick() {
  if (smashing || ui.view === 'email') {
    // Do not pull the form away while someone is typing; it refreshes after submit.
    if (ui.view === 'email') {
      await refreshEmailRound();
    }
    return;
  }
  const state = await rpc('yep_state');
  const rounds = new Map(state.rounds.map((r) => [r.round, r]));

  // 1. A drawn round with an egg still to smash comes first.
  for (const round of [1, 2]) {
    const status = rounds.get(round)?.status;
    if ((status === 'drawn' || status === 'done') && store.get(keyToken(round)) && !store.get(keyResult(round))) {
      const mine = await myFor(round);
      if (mine && !mine.my.smashed) {
        showSmash(round, mine.my, mine.token);
        return;
      }
      if (mine && mine.my.smashed) {
        store.setJson(keyResult(round), { won: mine.my.won, prize: mine.my.prize, name: mine.my.name });
      }
    }
  }

  // 2. A round open for check-in.
  const open = [1, 2].find((round) => rounds.get(round)?.status === 'checkin');
  if (open) {
    const mine = await myFor(open);
    if (mine) {
      showJoined(open, mine.my);
    } else {
      showEmail(open);
    }
    return;
  }

  // 3. Keep showing the latest result of this phone.
  if (ui.view === 'result') {
    return;
  }
  const active = state.active;
  const saved = active ? store.getJson(keyResult(active)) : null;
  if (saved) {
    showResult(active, saved, false);
    return;
  }
  if (active === 3) {
    showWait('phoneStage');
  } else if (active && rounds.get(active)?.status !== 'idle') {
    showWait('phoneMissed');
  } else {
    showWait('phoneNotOpen');
  }
}

// While the email form is shown, only check that its round is still open.
async function refreshEmailRound() {
  const state = await rpc('yep_state');
  const status = state.rounds.find((r) => r.round === ui.round)?.status;
  if (status !== 'checkin') {
    ui.view = null;
    await tick();
  }
}

async function safeTick() {
  try {
    await tick();
    failures = 0;
  } catch {
    failures += 1;
    if (failures >= 3 && (ui.view === 'wait' || ui.view === null)) {
      showWait('phoneOffline');
    }
  } finally {
    setTimeout(safeTick, POLL_MS);
  }
}

showWait('phoneNotOpen');
safeTick();
