// Phone page: check in once with a company email, then smash your own egg in rounds 1 and 2.
// A prize winner keeps seeing their prize; the others play on, and after round 2 some are told
// they reached the final round on stage.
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
  SHELL_COLORS,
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
  prizeLabel: $('prizeLabel'),
  prizeName: $('prizeName'),
  prizeWho: $('prizeWho'),
  reveal: $('reveal'),
  revealBox: $('revealBox'),
  revealLabel: $('revealLabel'),
  revealPrize: $('revealPrize'),
  revealWho: $('revealWho'),
  resultNote: $('resultNote'),
  loseMsg: $('loseMsg'),
  notMe: $('notMe'),
};
applyI18n();

const POLL_MS = 2000;
const TAPS_TO_BREAK = 3;
const TOKEN_KEY = 'yep.token'; // one check-in for the whole event

// ---------------------------------------------------------------------------
// 3D egg
// ---------------------------------------------------------------------------

// Test page (?sim): dozens of phones in one tab would exceed the browser's WebGL context limit, so a phone only holds a
// context while its egg is waiting to be smashed.
const SIM = new URLSearchParams(location.search).has('sim');
let renderer = SIM ? null : createRenderer(els.canvas);
function releaseRenderer() {
  if (!renderer) {
    return;
  }
  renderer.dispose();
  renderer.forceContextLoss();
  renderer = null;
  const fresh = els.canvas.cloneNode(false);
  els.canvas.replaceWith(fresh);
  els.canvas = fresh;
  els.canvas.style.visibility = 'hidden';
  els.canvas.addEventListener('pointerdown', onEggTap);
}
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

// Each phone keeps one shell colour for the whole event. It is picked on first load and stored, so the egg on the
// sign-in screen is the same egg the player smashes after checking in (the token does not exist yet at that point).
const COLOR_KEY = 'yep.eggColor';
function playerColor() {
  const raw = store.get(COLOR_KEY);
  const saved = raw === null || raw === '' ? NaN : Number(raw);
  if (Number.isInteger(saved) && saved >= 0 && saved < SHELL_COLORS.length) {
    return saved;
  }
  const pick = Math.floor(Math.random() * SHELL_COLORS.length);
  store.set(COLOR_KEY, String(pick));
  return pick;
}

function freshEgg(seed) {
  if (egg) {
    scene.remove(egg.group);
    egg.dispose();
  }
  egg = new Egg({ colorIndex: playerColor(), seed: 7 + seed });
  egg.group.position.y = 0.3;
  scene.add(egg.group);
  chick = null;
}
freshEgg(1);

let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (SIM && ui.view !== 'smash') {
    releaseRenderer();
  } else if (!els.eggStage.classList.contains('hidden')) {
    if (!renderer) {
      renderer = createRenderer(els.canvas);
      els.canvas.style.visibility = '';
    }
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

const ui = { key: null, view: null };
const drawn = (status) => status === 'drawn' || status === 'done';

function show(view, title) {
  ui.view = view;
  document.body.dataset.view = view;
  els.viewWait.classList.toggle('hidden', view !== 'wait');
  els.viewEmail.classList.toggle('hidden', view !== 'email');
  els.viewJoined.classList.toggle('hidden', view !== 'joined' && view !== 'smash');
  els.viewResult.classList.toggle('hidden', view !== 'result');
  els.eggStage.classList.toggle('hidden', !['email', 'joined', 'smash', 'result'].includes(view));
  els.eggStage.classList.toggle('compact', view === 'email');
  els.notMe.classList.toggle('hidden', view !== 'joined');
  els.roundTitle.textContent = title || '';
}

// Returns false when the same screen is already shown, so polling does not restart animations.
function claim(key) {
  if (ui.key === key) {
    return false;
  }
  ui.key = key;
  return true;
}

function showWait(messageKey) {
  if (!claim(`wait|${messageKey}`)) {
    return;
  }
  els.waitMsg.textContent = t(messageKey);
  show('wait');
}

function showEmail() {
  if (!claim('email')) {
    return;
  }
  freshEgg(1);
  egg.wobble = 0.4;
  els.email.value = store.get('yep.email') || '';
  els.emailError.textContent = '';
  els.joinBtn.disabled = false;
  els.joinBtn.textContent = t('phoneJoin');
  show('email', t('phoneLobbyTitle'));
}

function showJoined(name, messageKey) {
  if (!claim(`joined|${messageKey}`)) {
    return;
  }
  freshEgg(1);
  egg.wobble = 0.6;
  els.helloMsg.textContent = t('phoneHello', { name });
  els.joinedMsg.textContent = t(messageKey);
  els.taps.textContent = '';
  show('joined', t('phoneLobbyTitle'));
}

let taps = 0;
let smashing = false;
let smashCtx = null;

function showSmash(round, name, token) {
  if (!claim(`smash|${round}`)) {
    return;
  }
  freshEgg(round);
  egg.wobble = 0.25;
  taps = 0;
  smashing = false;
  smashCtx = { round, token, name };
  els.helloMsg.textContent = t('phoneHello', { name });
  els.joinedMsg.textContent = t('phoneSmashHint');
  els.taps.textContent = t('phoneTapsLeft', { n: TAPS_TO_BREAK });
  show('smash', roundTitle(round));
  // Browsers only allow vibration after the person has touched the page.
  if (navigator.vibrate && navigator.userActivation?.hasBeenActive) {
    navigator.vibrate([80, 60, 80]);
  }
}

// outcome: { kind: 'win' | 'final' | 'lose', round, prize, name, noteKey }
function showResult(outcome, animate) {
  if (!claim(`result|${outcome.round}|${outcome.kind}|${outcome.prize || ''}|${outcome.noteKey}`) && !animate) {
    return;
  }
  const happy = outcome.kind !== 'lose';
  if (!animate) {
    freshEgg(outcome.round);
    egg.setCrack(3);
    egg.breakOpen(1, 0.8);
    if (happy) {
      chick = createChick();
      chick.scale.setScalar(0.9);
      chick.position.y = 0.3;
      egg.inner.add(chick);
    }
  }
  els.prizeCard.classList.toggle('hidden', !happy);
  els.loseMsg.classList.toggle('hidden', happy);
  els.prizeLabel.textContent = outcome.kind === 'final' ? t('phoneFinalLabel') : t('phoneWin');
  els.prizeName.textContent = outcome.kind === 'final' ? t('phoneFinalName') : outcome.prize || '';
  els.prizeWho.textContent = outcome.name || '';
  els.resultNote.textContent = t(outcome.noteKey);
  endReveal(true);
  show('result', roundTitle(outcome.round));
  if (animate && happy) {
    celebrate(outcome);
  }
}

// ---- Prize reveal: the prize fills the screen with rays and fireworks, then shrinks into its card.
const GOLDS = ['#ffd978', '#f2b73f', '#fff3c4', '#e24a5a', '#ffffff'];
let revealTimers = [];
let fireworkTimer = null;

function endReveal(immediate) {
  revealTimers.forEach(clearTimeout);
  revealTimers = [];
  clearInterval(fireworkTimer);
  fireworkTimer = null;
  els.prizeCard.classList.remove('pending');
  els.reveal.classList.remove('on', 'leaving');
  els.revealBox.style.transform = '';
  if (immediate) {
    els.reveal.classList.add('hidden');
  }
}

function firework() {
  confetti({
    particleCount: 70,
    startVelocity: 28,
    spread: 360,
    gravity: 0.7,
    ticks: 110,
    scalar: 0.8,
    shapes: ['circle'],
    colors: GOLDS,
    origin: { x: 0.12 + Math.random() * 0.76, y: 0.12 + Math.random() * 0.38 },
    zIndex: 120,
    disableForReducedMotion: true,
  });
}

function celebrate(outcome) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return;
  }
  els.revealLabel.textContent = els.prizeLabel.textContent;
  els.revealPrize.textContent = els.prizeName.textContent;
  els.revealWho.textContent = outcome.name || '';
  els.prizeCard.classList.add('pending');
  els.reveal.classList.remove('hidden');
  void els.reveal.offsetWidth;
  els.reveal.classList.add('on');
  firework();
  let bursts = 0;
  fireworkTimer = setInterval(() => {
    firework();
    if (++bursts >= 8) {
      clearInterval(fireworkTimer);
    }
  }, 380);
  if (navigator.vibrate) {
    navigator.vibrate([60, 40, 60]);
  }
  revealTimers.push(setTimeout(shrinkReveal, 4200));
}

// Fly the big prize toward its card, then fade the overlay out and show the card.
function shrinkReveal() {
  if (els.reveal.classList.contains('hidden')) {
    return;
  }
  clearInterval(fireworkTimer);
  const box = els.revealBox.getBoundingClientRect();
  const card = els.prizeCard.getBoundingClientRect();
  const dx = card.left + card.width / 2 - (box.left + box.width / 2);
  const dy = card.top + card.height / 2 - (box.top + box.height / 2);
  const scale = Math.min(1, (card.width * 0.8) / box.width);
  els.reveal.classList.add('leaving');
  els.revealBox.style.transform = `translate(${dx}px, ${dy}px) scale(${scale})`;
  revealTimers.push(setTimeout(() => els.prizeCard.classList.remove('pending'), 450));
  revealTimers.push(setTimeout(() => endReveal(true), 900));
}
els.reveal.addEventListener('click', shrinkReveal);

// Decides what this player sees, from yep_my.
function outcomeOf(my) {
  const [r1, r2] = my.rounds;
  const base = { name: my.name };
  if (my.final.prize) {
    return { ...base, view: 'result', kind: 'win', round: 3, prize: my.final.prize, noteKey: 'phoneWinNote' };
  }
  for (const r of [r2, r1]) {
    if (!r.played || !drawn(r.status)) {
      continue;
    }
    if (!r.smashed) {
      return { ...base, view: 'smash', round: r.round };
    }
    if (r.won) {
      const noteKey = r.round === 1 && drawn(r2.status) ? 'phoneWonEarlierNote' : 'phoneWinNote';
      return { ...base, view: 'result', kind: 'win', round: r.round, prize: r.prize, noteKey };
    }
    if (r.round === 1) {
      return { ...base, view: 'result', kind: 'lose', round: 1, noteKey: 'phoneLoseNext' };
    }
    if (my.final.in) {
      return { ...base, view: 'result', kind: 'final', round: 3, noteKey: 'phoneFinalNote' };
    }
    return { ...base, view: 'result', kind: 'lose', round: 2, noteKey: 'phoneLoseEnd' };
  }
  // Checked in but not part of any drawn round yet.
  if (drawn(r2.status)) {
    return { ...base, view: 'wait', messageKey: 'phoneMissed' };
  }
  if (drawn(r1.status)) {
    return { ...base, view: 'joined', messageKey: 'phoneLateJoin' };
  }
  return { ...base, view: 'joined', messageKey: 'phoneWaiting' };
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

async function onEggTap() {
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
  const { round, token } = smashCtx;
  egg.shake = 1;
  els.taps.textContent = t('phoneOpening');
  sfx.playRoll(0.8);
  let my;
  try {
    [my] = await Promise.all([rpc('yep_smash', { p_token: token, p_round: round }), wait(0.8)]);
  } catch (err) {
    egg.shake = 0;
    smashing = false;
    taps = TAPS_TO_BREAK - 1;
    els.taps.textContent = errorText(err instanceof ApiError ? err.code : 'UNKNOWN');
    return;
  }
  const outcome = outcomeOf(my);
  const happy = outcome.view === 'result' && outcome.kind !== 'lose';

  sfx.playCrack(1.3);
  egg.breakOpen(1, 0.8);
  if (happy) {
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
  if (outcome.view === 'result') {
    ui.key = null;
    showResult(outcome, true);
  }
  smashing = false;
}
els.canvas.addEventListener('pointerdown', onEggTap);

// ---------------------------------------------------------------------------
// Check-in
// ---------------------------------------------------------------------------

els.emailForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  sfx.unlockAudio();
  const email = els.email.value.trim().toLowerCase();
  if (!email) {
    els.emailError.textContent = errorText('EMAIL_NOT_FOUND');
    return;
  }
  els.joinBtn.disabled = true;
  els.joinBtn.textContent = t('phoneJoining');
  els.emailError.textContent = '';
  try {
    const res = await rpc('yep_checkin', { p_email: email });
    store.set('yep.email', email);
    store.set(TOKEN_KEY, res.token);
    showJoined(res.name, 'phoneWaiting');
    tick().catch(() => {});
  } catch (err) {
    els.emailError.textContent = errorText(err instanceof ApiError ? err.code : 'UNKNOWN');
    els.joinBtn.disabled = false;
    els.joinBtn.textContent = t('phoneJoin');
  }
});

els.notMe.addEventListener('click', () => {
  store.remove(TOKEN_KEY);
  store.remove('yep.email');
  ui.key = null;
  showEmail();
});

// ---------------------------------------------------------------------------
// Polling: decide which view to show
// ---------------------------------------------------------------------------

let failures = 0;

async function tick() {
  if (smashing) {
    return;
  }
  const token = store.get(TOKEN_KEY);
  if (token) {
    try {
      const my = await rpc('yep_my', { p_token: token });
      if (smashing) {
        return;
      }
      const outcome = outcomeOf(my);
      if (outcome.view === 'smash') showSmash(outcome.round, my.name, token);
      else if (outcome.view === 'result') showResult(outcome, false);
      else if (outcome.view === 'joined') showJoined(my.name, outcome.messageKey);
      else showWait(outcome.messageKey);
      return;
    } catch (err) {
      if (!(err instanceof ApiError && err.code === 'TOKEN_INVALID')) {
        throw err;
      }
      store.remove(TOKEN_KEY); // the check-in was cleared (rehearsal) or the list changed
    }
  }
  const state = await rpc('yep_state');
  if (state.lobby?.status === 'checkin') {
    showEmail(); // keeps the form as is while someone is typing
  } else if (state.rounds.some((r) => drawn(r.status))) {
    showWait('phoneCheckinClosed');
  } else {
    showWait('phoneNotOpen');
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
