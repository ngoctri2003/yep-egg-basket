// LED screen: shows the egg basket with the check-in QR code, animates round 1-2 winners as
// their phones hatch them, and runs the final round on stage.
import confetti from 'canvas-confetti';
import {
  THREE,
  Egg,
  createChick,
  updateChick,
  createBasket,
  basketSlots,
  pileEggGeometry,
  PILE_TOP,
  plainEggMaterial,
  createRenderer,
  addLights,
  addSpot,
  createPedestal,
  createCarpet,
  createGoldDust,
  updateGoldDust,
  createStage,
  fitRenderer,
  tween,
  wait,
  tickTweens,
  ease,
  lerp,
} from './egg3d.js';
import { rpc, playUrl, pinVault, ApiError } from './api.js';
import { initControl } from './control.js';
import { t, applyI18n, errorText } from './i18n.vi.js';
import * as sfx from './sfx.js';

const $ = (id) => document.getElementById(id);
const els = {
  canvas: $('scene'),
  title: $('title'),
  qrCard: $('qrCard'),
  qr: $('qr'),
  qrUrl: $('qrUrl'),
  countBox: $('countBox'),
  countNum: $('countNum'),
  winners: $('winners'),
  stageLabels: $('stageLabels'),
  stageQueue: $('stageQueue'),
  queueList: $('queueList'),
  stageReveal: $('stageReveal'),
  stageRevealBox: $('stageRevealBox'),
  stageRevealLabel: $('stageRevealLabel'),
  stageRevealWho: $('stageRevealWho'),
  stageRevealPrize: $('stageRevealPrize'),
  bottom: $('bottom'),
  soundHint: $('soundHint'),
  toast: $('toast'),
};
applyI18n();

const params = new URLSearchParams(location.search);
const MANUAL_CLOCK = params.has('manual'); // tests drive frames through window.__yep

// ---------------------------------------------------------------------------
// Scene
// ---------------------------------------------------------------------------

const renderer = createRenderer(els.canvas);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.1, 100);
camera.position.set(0, 5.2, 12.5);
camera.lookAt(0, 1.2, 0);
addLights(scene);

const spotLight = addSpot(scene);

const basketRig = new THREE.Group();
basketRig.add(createBasket());
const pedestal = createPedestal(3.3);
pedestal.position.y = -0.9;
const carpet = createCarpet();
carpet.position.set(0, -1.39, 3.4);
basketRig.add(pedestal, carpet);
scene.add(basketRig);

const goldDust = createGoldDust();
scene.add(goldDust);

// Round 3 platform; egg bottoms rest on its top.
const stagePlatform = createStage();
stagePlatform.position.set(0, 0.97, 1.6);
stagePlatform.visible = false;
scene.add(stagePlatform);

const slots = basketSlots();
const pileEggs = slots.map((slot, i) => {
  const mesh = new THREE.Mesh(pileEggGeometry(), plainEggMaterial(i * 5 + 3));
  mesh.scale.setScalar(slot.s);
  mesh.position.set(slot.x, slot.y, slot.z);
  mesh.rotation.set(slot.rx, slot.ry, slot.rz);
  mesh.visible = false;
  mesh.userData.slot = slot;
  basketRig.add(mesh);
  return mesh;
});
let pileCount = 0;
let lastDropSound = 0;

function setPileCount(n, animate) {
  const target = Math.max(0, Math.min(n, pileEggs.length));
  for (let i = 0; i < pileEggs.length; i++) {
    const mesh = pileEggs[i];
    const show = i < target;
    if (show && !mesh.visible) {
      mesh.visible = true;
      if (animate) {
        const { y } = mesh.userData.slot;
        const delay = (i - pileCount) * 0.06;
        mesh.position.y = y + 5;
        wait(Math.max(0, delay)).then(() => {
          const now = performance.now();
          if (now - lastDropSound > 120) {
            sfx.playDrop();
            lastDropSound = now;
          }
          return tween(0.7, (p) => {
            mesh.position.y = lerp(y + 5, y, p);
          }, ease.outBounce);
        });
      }
    } else if (!show) {
      mesh.visible = false;
    }
  }
  pileCount = target;
}

const LAYOUTS = {
  idle: { x: 0, y: -0.75, s: 0.84 },
  checkin: { x: 0.3, y: -0.85, s: 0.78 },
  drawn: { x: -3.5, y: -0.85, s: 0.74 },
  done: { x: -3.5, y: -0.85, s: 0.74 }, // between rounds: the basket stays on screen next to the winners
  stage: { x: 0, y: -7, s: 0.001 },
};

function moveBasket(layout, animate) {
  const from = { x: basketRig.position.x, y: basketRig.position.y, s: basketRig.scale.x };
  const apply = (p) => {
    basketRig.position.set(lerp(from.x, layout.x, p), lerp(from.y, layout.y, p), 0);
    basketRig.scale.setScalar(Math.max(0.001, lerp(from.s, layout.s, p)));
  };
  if (animate) {
    tween(0.9, apply, ease.inOutSine);
  } else {
    apply(1);
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const tmp = new THREE.Vector3();
function toScreen(obj, offsetY = 0) {
  obj.getWorldPosition(tmp);
  tmp.y += offsetY;
  tmp.project(camera);
  return { x: (tmp.x + 1) / 2, y: (1 - tmp.y) / 2 };
}

function burst(origin, big = false) {
  confetti({
    particleCount: big ? 220 : 110,
    spread: big ? 110 : 75,
    startVelocity: big ? 55 : 42,
    origin,
    colors: ['#ffd23f', '#ff6b6b', '#4be3b3', '#9aa0ff', '#ffffff'],
    disableForReducedMotion: true,
  });
}

let toastTimer = 0;
function toast(text) {
  els.toast.textContent = text;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 3500);
}

function winnerCard(result, fresh) {
  const card = document.createElement('div');
  card.className = `winner${fresh ? ' fresh' : ''}`;
  const name = document.createElement('div');
  name.className = 'w-name';
  name.textContent = result.name;
  if (result.team) {
    const team = document.createElement('span');
    team.className = 'w-team';
    team.textContent = ` · ${result.team}`;
    name.append(team);
  }
  const prize = document.createElement('div');
  prize.className = 'w-prize';
  prize.textContent = shortPrize(result.prize);
  card.append(name, prize);
  return card;
}

function addWinnerCard(result, fresh) {
  els.winners.querySelectorAll('.winner.fresh').forEach((el) => el.classList.remove('fresh'));
  els.winners.append(winnerCard(result, fresh));
}

// ---------------------------------------------------------------------------
// Rounds 1-2: hatch winners one after another
// ---------------------------------------------------------------------------

const revealQueue = [];
let revealRunning = false;
let roundToken = 0; // bumps when the mode changes so stale animations stop adding cards

function enqueueReveal(result) {
  revealQueue.push({ result, token: roundToken });
  if (!revealRunning) {
    runRevealQueue();
  }
}

async function runRevealQueue() {
  revealRunning = true;
  while (revealQueue.length) {
    const item = revealQueue.shift();
    if (item.token !== roundToken) {
      continue;
    }
    const speed = revealQueue.length >= 3 ? 0.45 : 1;
    await hatchWinner(item.result, speed, item.token);
  }
  revealRunning = false;
}

async function hatchWinner(result, speed, token) {
  const egg = new Egg({ colorIndex: result.id, seed: 17 + result.id * 13 });
  const top = basketRig.position.y + (PILE_TOP - 1) * basketRig.scale.x; // just below the peak
  const origin = new THREE.Vector3(basketRig.position.x, top, 0.5);
  const target = new THREE.Vector3(basketRig.position.x, Math.max(2.4, top + 0.4), 2.6);
  egg.group.position.copy(origin);
  egg.group.scale.setScalar(0.3);
  scene.add(egg.group);
  heroEggs.add(egg);
  sfx.playPop();

  await tween(0.55 * speed, (p) => {
    egg.group.position.lerpVectors(origin, target, p);
    egg.group.scale.setScalar(lerp(0.3, 0.9, p));
  }, ease.outBack);

  egg.shake = 1;
  sfx.playRoll(0.7 * speed);
  for (let stage = 1; stage <= 3; stage++) {
    egg.setCrack(stage);
    sfx.playCrack(0.6 + stage * 0.2);
    await wait(0.24 * speed);
  }

  const chick = createChick();
  chick.scale.setScalar(0.001);
  chick.position.y = -0.8;
  egg.inner.add(chick);
  heroChicks.add(chick);
  sfx.playCrack(1.2);
  egg.breakOpen(1);
  tween(0.5, (p) => {
    chick.scale.setScalar(lerp(0.001, 0.85, p));
    chick.position.y = lerp(-0.8, 0.35, p);
  }, ease.outBack);
  sfx.playChime();
  burst(toScreen(egg.group, 0.6));
  if (token === roundToken) {
    addWinnerCard(result, true);
    updateBottom();
  }

  await wait(1.1 * speed);
  const from = egg.group.position.clone();
  await tween(0.45 * speed, (p) => {
    egg.group.position.set(from.x + p * 3, from.y + p * 1.5, from.z);
    egg.group.scale.setScalar(lerp(0.9, 0.001, p));
  }, ease.inCubic);
  scene.remove(egg.group);
  heroEggs.delete(egg);
  heroChicks.delete(chick);
  egg.dispose();
}

const heroEggs = new Set();
const heroChicks = new Set();

// ---------------------------------------------------------------------------
// Round 3: numbered eggs on stage; each person picks one, and its hidden prize is theirs
// ---------------------------------------------------------------------------

let stageEntries = [];

function clearStage() {
  for (const entry of stageEntries) {
    scene.remove(entry.egg.group);
    entry.egg.dispose();
    entry.label.remove();
    entry.top.remove();
  }
  stageEntries = [];
  endStageReveal();
}

function stageLabel() {
  const label = document.createElement('div');
  label.className = 'stage-label';
  const name = document.createElement('div');
  name.className = 's-name hidden';
  const prize = document.createElement('div');
  prize.className = 's-prize hidden';
  label.append(name, prize);
  // The winner's name sits above the chick, the prize under the egg.
  const top = document.createElement('div');
  top.className = 'stage-top hidden';
  els.stageLabels.append(label, top);
  return { label, name, prize, top };
}

// Prize names look like "<English title> – <Vietnamese subtitle>": the card under each egg shows only the part before
// the dash so it stays readable from the back of the hall; the full name is shown in the big reveal.
function shortPrize(name) {
  const text = String(name || '');
  const head = text.split(/\s[–—-]\s/)[0].trim();
  return head || text;
}

const STAGE_EGG_Y = 1.35; // low enough to leave room for the prize list and queue above

function buildStage(eggs) {
  clearStage();
  const n = Math.max(eggs.length, 1);
  const spacing = Math.min(1.6, 11.5 / n);
  const scale = Math.min(0.6, spacing * 0.38);
  // Eggs stand on the platform: egg bottom is 1.3 units below its centre at scale 1.
  stagePlatform.position.y = STAGE_EGG_Y - 1.3 * scale;
  stagePlatform.scale.x = Math.min(1, (n * spacing + 1.5) / 15);
  eggs.forEach((data, i) => {
    const egg = new Egg({ colorIndex: i, seed: 101 + i * 7 });
    egg.group.position.set((i - (n - 1) / 2) * spacing, STAGE_EGG_Y, 1.6);
    egg.group.scale.setScalar(scale);
    egg.wobble = 0.7;
    scene.add(egg.group);
    const entry = { egg, ...stageLabel(), slot: data.slot, revealed: false, chick: null };
    entry.label.style.width = `${Math.min(11.5, 74 / n)}vw`;
      stageEntries.push(entry);
    syncStageEntry(entry, data, false);
  });
}

function syncStageEntry(entry, data, animate) {
  if (data.smashed && !entry.revealed) {
    entry.revealed = true;
    if (animate) {
      smashStageEgg(entry, data);
    } else {
      showStagePrize(entry, data, false);
    }
  }
}

function showStagePrize(entry, data, animate) {
  entry.egg.wobble = 0;
  entry.egg.shake = 0;
  if (!entry.egg.broken) {
    entry.egg.setCrack(3);
    entry.egg.breakOpen(1, 0.25); // short throw so the lid does not cover the next egg
  }
  if (!entry.chick) {
    const chick = createChick();
    chick.position.y = animate ? -0.8 : 0.35;
    chick.scale.setScalar(animate ? 0.001 : 0.85);
    entry.egg.inner.add(chick);
    entry.chick = chick;
    if (animate) {
      tween(0.5, (p) => {
        chick.scale.setScalar(lerp(0.001, 0.85, p));
        chick.position.y = lerp(-0.8, 0.35, p);
      }, ease.outBack);
    }
  }
  entry.top.textContent = data.name || '';
  entry.top.classList.remove('hidden');
  entry.prize.textContent = shortPrize(data.prize);
  entry.prize.classList.remove('hidden');
}

async function smashStageEgg(entry, data) {
  entry.egg.wobble = 0;
  entry.egg.shake = 1;
  sfx.playRoll(0.9);
  for (let stage = 1; stage <= 3; stage++) {
    entry.egg.setCrack(stage);
    sfx.playCrack(0.6 + stage * 0.2);
    await wait(0.3);
  }
  sfx.playCrack(1.2);
  endStageReveal();
  entry.label.classList.add('pending');
  entry.top.classList.add('pending');
  showStagePrize(entry, data, true);
  sfx.playFanfare();
  burst(toScreen(entry.egg.group, 0.4), true);
  celebrateStage(entry, data);
}

// Full-screen reveal like on the phones: the winner and prize fill the screen with rays and fireworks,
// then shrink down to the egg they came from.
let stageRevealTimers = [];
let stageFireworks = null;
let stageRevealEntry = null;
let stageRevealOnAt = 0;

// While the full-screen reveal covers the stage (opaque after its fade-in), drawing the 3D scene behind it is wasted work.
function stageCovered() {
  return (
    stageRevealEntry !== null &&
    els.stageReveal.classList.contains('on') &&
    !els.stageReveal.classList.contains('hidden') &&
    !els.stageReveal.classList.contains('leaving') &&
    performance.now() - stageRevealOnAt > 600 &&
    performance.now() - stageRevealOnAt < 9000 // safety: never skip drawing for longer than a reveal can last
  );
}

function endStageReveal() {
  stageRevealTimers.forEach(clearTimeout);
  stageRevealTimers = [];
  clearInterval(stageFireworks);
  stageFireworks = null;
  if (stageRevealEntry) {
    stageRevealEntry.label.classList.remove('pending');
    stageRevealEntry.top.classList.remove('pending');
    stageRevealEntry = null;
  }
  els.stageReveal.classList.remove('on', 'leaving');
  els.stageReveal.classList.add('hidden');
  els.stageRevealBox.style.transform = '';
}

function celebrateStage(entry, data) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    entry.label.classList.remove('pending');
    entry.top.classList.remove('pending');
    return;
  }
  stageRevealEntry = entry;
  els.stageRevealLabel.textContent = t('ledCongrats');
  els.stageRevealWho.textContent = data.name || '';
  els.stageRevealPrize.textContent = data.prize || '';
  els.stageReveal.classList.remove('hidden');
  void els.stageReveal.offsetWidth;
  els.stageReveal.classList.add('on');
  stageRevealOnAt = performance.now();
  const spark = () =>
    confetti({
      particleCount: 90,
      startVelocity: 34,
      spread: 360,
      gravity: 0.7,
      ticks: 120,
      scalar: 1.1,
      shapes: ['circle'],
      colors: ['#ffd978', '#f2b73f', '#fff3c4', '#e24a5a', '#ffffff'],
      origin: { x: 0.1 + Math.random() * 0.8, y: 0.1 + Math.random() * 0.45 },
      zIndex: 120,
      disableForReducedMotion: true,
    });
  spark();
  let n = 0;
  stageFireworks = setInterval(() => {
    spark();
    if (++n >= 9) clearInterval(stageFireworks);
  }, 420);
  stageRevealTimers.push(setTimeout(shrinkStageReveal, 4800));
}

function shrinkStageReveal() {
  const entry = stageRevealEntry;
  if (!entry || els.stageReveal.classList.contains('hidden')) {
    return;
  }
  clearInterval(stageFireworks);
  const box = els.stageRevealBox.getBoundingClientRect();
  const target = toScreen(entry.egg.group, 0.6);
  const dx = target.x * window.innerWidth - (box.left + box.width / 2);
  const dy = target.y * window.innerHeight - (box.top + box.height / 2);
  els.stageReveal.classList.add('leaving');
  els.stageRevealBox.style.transform = `translate(${dx}px, ${dy}px) scale(0.18)`;
  stageRevealTimers.push(
    setTimeout(() => {
      entry.label.classList.remove('pending');
      entry.top.classList.remove('pending');
    }, 450),
  );
  stageRevealTimers.push(setTimeout(endStageReveal, 950));
}
els.stageReveal.addEventListener('click', shrinkStageReveal);

// Prize list (taken ones crossed out) and the order of people going on stage.
function renderStagePanels(state) {
  const queue = roundResults(state, 3).sort((a, b) => a.slot - b.slot);
  const nowId = queue.find((r) => !r.prize)?.id;
  els.queueList.replaceChildren(
    ...queue.map((r) => {
      const li = document.createElement('li');
      li.textContent = r.name;
      li.classList.toggle('done', Boolean(r.prize));
      li.classList.toggle('now', r.id === nowId);
      return li;
    }),
  );
}

// Nameplates sit just below the front edge of the stage platform, under each egg.
const labelAnchor = new THREE.Vector3();
function placeStageLabels() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  for (const entry of stageEntries) {
    labelAnchor.set(entry.egg.group.position.x, stagePlatform.position.y - 0.45, stagePlatform.position.z + 1.35);
    labelAnchor.project(camera);
    entry.label.style.left = `${((labelAnchor.x + 1) / 2) * w}px`;
    entry.label.style.top = `${((1 - labelAnchor.y) / 2) * h}px`;
    // Above the chick's head: egg top is about 1.3 units at scale 1, the chick rises ~1 more.
    labelAnchor.set(entry.egg.group.position.x, entry.egg.group.position.y + entry.egg.group.scale.y * 3.0, entry.egg.group.position.z);
    labelAnchor.project(camera);
    entry.top.style.left = `${((labelAnchor.x + 1) / 2) * w}px`;
    entry.top.style.top = `${((1 - labelAnchor.y) / 2) * h}px`;
    entry.top.style.width = entry.label.style.width;
  }
}

// Operator can unlock the screen (key P) to smash round 3 eggs by clicking them.
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
els.canvas.addEventListener('click', async (event) => {
  if (current.mode !== 'stage') {
    return;
  }
  const pin = pinVault.load();
  if (!pin) {
    return;
  }
  const rect = els.canvas.getBoundingClientRect();
  pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  const hit = stageEntries.find(
    (entry) => !entry.revealed && raycaster.intersectObject(entry.egg.group, true).length > 0,
  );
  if (!hit) {
    return;
  }
  hit.egg.shake = 0.5;
  sfx.playCrack(0.5);
  try {
    // The next person in the stage queue gets the prize inside the egg they picked.
    await rpc('yep_admin_smash_egg', { p_pin: pin, p_result_id: null, p_slot: hit.slot });
    poll();
  } catch (err) {
    hit.egg.shake = 0;
    toast(errorText(err instanceof ApiError ? err.code : 'UNKNOWN'));
  }
});


// ---------------------------------------------------------------------------
// State handling
// ---------------------------------------------------------------------------

const current = { mode: null, round: null };
let lastState = null;
let shownIds = new Set();
let initialized = false;

function modeOf(state) {
  const round = state.active;
  if (round === 0) {
    return { mode: 'checkin', round: 0, info: state.lobby }; // the shared check-in
  }
  const info = state.rounds?.find((r) => r.round === round);
  if (!round || !info) {
    return { mode: 'idle', round: null, info: null };
  }
  if (round === 3) {
    return { mode: info.status === 'idle' ? 'idle' : 'stage', round, info };
  }
  const byStatus = { drawn: 'drawn', done: 'done' };
  return { mode: byStatus[info.status] || 'idle', round, info };
}

function roundResults(state, round) {
  return (state.results || []).filter((r) => r.round === round);
}

function renderQr() {
  const url = playUrl();
  if (els.qr.dataset.url === url) {
    return;
  }
  const qr = window.qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  els.qr.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
  els.qr.dataset.url = url;
  els.qrUrl.textContent = url.replace(/^https?:\/\//, '');
}

function updateBottom() {
  const { mode, info } = modeOf(lastState || {});
  let text = '';
  let count = '';
  if (mode === 'idle') {
    text = t('ledIdle');
  } else if (mode === 'drawn' && info) {
    const shown = els.winners.children.length;
    text = info.source === 'checkin' ? t('ledClosed') : t('ledDrawnBackup');
    count = `${shown}/${info.winners} ${t('ledHatched')}`;
  } else if (mode === 'stage' && info) {
    const next = roundResults(lastState, 3)
      .sort((a, b) => a.slot - b.slot)
      .find((r) => !r.prize);
    text = next ? t('ledStageNow', { name: next.name }) : t('ledDone');
  } else if (mode === 'done') {
    text = t('ledDone');
  }
  const countEl = document.createElement('span');
  countEl.className = 'count';
  countEl.textContent = count ? `  ·  ${count}` : '';
  els.bottom.replaceChildren(text, countEl);
}

function enterMode(mode, round, state, animate) {
  roundToken += 1;
  revealQueue.length = 0;
  current.mode = mode;
  current.round = round;
  shownIds = new Set();

  els.title.textContent = round ? '' : t(mode === 'checkin' ? 'ledLobbyTitle' : 'appName');
  els.qrCard.classList.toggle('hidden', mode !== 'checkin');
  els.countBox.classList.toggle('hidden', mode !== 'checkin');
  els.winners.classList.toggle('hidden', mode !== 'drawn' && mode !== 'done');
  els.winners.classList.remove('full');
  els.winners.replaceChildren();
  const roundInfo = state.rounds?.find((r) => r.round === round);
  const prizeCount = roundInfo ? Math.max(roundInfo.prizes, roundInfo.winners) : 0;
  // Keep every winner card on screen: add columns when a round has many prizes.
  const columns = prizeCount > 16 ? 3 : 2;
  els.winners.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
  if (mode !== 'stage') {
    clearStage();
  }
  stagePlatform.visible = mode === 'stage';
  moveBasket(LAYOUTS[mode], animate);

  if (mode === 'idle') {
    setPileCount(pileEggs.length, false); // a full heap while waiting
  }
  if (mode === 'checkin') {
    renderQr();
    setPileCount(0, false);
  }
  if (mode === 'drawn' || mode === 'done') {
    const info = state.rounds.find((r) => r.round === round);
    setPileCount(pileEggs.length, false); // the basket stays full once closed
    for (const result of roundResults(state, round)) {
      if (result.prize) {
        shownIds.add(result.id);
        els.winners.append(winnerCard(result, false));
      }
    }
  }
  els.stageQueue.classList.toggle('hidden', mode !== 'stage');
  if (mode === 'stage') {
    buildStage(state.eggs || []);
  }
}

function applyState(state) {
  lastState = state;
  const { mode, round, info } = modeOf(state);
  if (mode !== current.mode || round !== current.round) {
    enterMode(mode, round, state, initialized);
  }

  if (mode === 'checkin' && info) {
    els.countNum.textContent = String(info.checkins);
    setPileCount(info.checkins, initialized);
  }

  if (mode === 'drawn') {
    const fresh = roundResults(state, round).filter((r) => r.prize && !shownIds.has(r.id));
    for (const result of fresh) {
      shownIds.add(result.id);
      enqueueReveal(result);
    }
  }

  if (mode === 'stage') {
    const eggs = state.eggs || [];
    if (eggs.length !== stageEntries.length) {
      buildStage(eggs);
    } else {
      eggs.forEach((egg, i) => syncStageEntry(stageEntries[i], egg, initialized));
    }
    renderStagePanels(state);
  }

  updateBottom();
  initialized = true;
}

// ---------------------------------------------------------------------------
// Data source: server polling
// ---------------------------------------------------------------------------

let polling = false;

async function poll() {
  if (polling) {
    return;
  }
  polling = true;
  try {
    applyState(await rpc('yep_state'));
  } catch {
    /* keep showing the last state; the next poll retries */
  } finally {
    polling = false;
  }
}


if (!MANUAL_CLOCK) {
  setInterval(poll, 1000);
}
poll();
initControl({ toast, refreshScreen: poll });

// ---------------------------------------------------------------------------
// Audio unlock and render loop
// ---------------------------------------------------------------------------

function unlock() {
  if (sfx.unlockAudio()) {
    els.soundHint.classList.add('hidden');
  }
}
window.addEventListener('pointerdown', unlock);
window.addEventListener('keydown', unlock);

// The 3D spotlight and the CSS light cone both follow the basket (centre stage in round 3).
let spotX = -1;
function followSpot() {
  const onBasket = basketRig.scale.x > 0.2;
  const x = onBasket ? basketRig.position.x : 0;
  spotLight.position.x = x;
  spotLight.target.position.set(x, onBasket ? basketRig.position.y : 1, onBasket ? 0 : 1.6);
  const screenX = onBasket ? toScreen(basketRig).x : 0.5;
  const percent = Math.round(screenX * 1000) / 10;
  if (Math.abs(percent - spotX) >= 0.5) {
    spotX = percent;
    document.body.style.setProperty('--spot-x', `${percent}%`);
  }
}

let clock = 0;
function frame(dt, render = true) {
  clock += dt;
  fitRenderer(renderer, camera);
  tickTweens(dt);
  const shaking = current.mode === 'drawn' ? 0.025 : current.mode === 'checkin' ? 0.01 : 0;
  basketRig.rotation.z = Math.sin(clock * 9) * shaking;
  basketRig.rotation.y = Math.sin(clock * 0.3) * 0.15;
  pileEggs.forEach((mesh, i) => {
    if (mesh.visible) {
      const { rx, rz } = mesh.userData.slot;
      mesh.rotation.x = rx + Math.sin(clock * 2 + i) * 0.04;
      mesh.rotation.z = rz + Math.cos(clock * 1.7 + i) * 0.04;
    }
  });
  updateGoldDust(goldDust, dt);
  followSpot();
  heroEggs.forEach((egg) => egg.update(dt));
  heroChicks.forEach((chick) => updateChick(chick, dt));
  stageEntries.forEach((entry) => {
    entry.egg.update(dt);
    if (entry.chick) {
      updateChick(entry.chick, dt);
    }
  });
  if (render) {
    placeStageLabels();
    if (!stageCovered()) {
      renderer.render(scene, camera);
    }
  }
}

let last = performance.now();
function loop(now) {
  frame(Math.min(0.05, (now - last) / 1000));
  last = now;
  requestAnimationFrame(loop);
}

if (MANUAL_CLOCK) {
  window.__yep = {
    // Advances the clock; yields between frames so promise chains in animations progress,
    // and renders only the last frame.
    async step(seconds, fps = 30) {
      const n = Math.max(1, Math.round(seconds * fps));
      for (let i = 0; i < n; i++) {
        frame(1 / fps, i === n - 1);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    },
    poll,
  };
  frame(0);
} else {
  requestAnimationFrame(loop);
}
