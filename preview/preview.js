// Preview harness: runs the draw rules in the browser (memory-backend.js, tested against the
// SQL schema) and shows the LED, operator and phone pages side by side on that one backend.
import { createMemoryBackend } from './memory-backend.js';
import { t, applyI18n, errorText } from './assets/i18n.vi.js';

const PREVIEW_PIN = 'xem-truoc-2026'; // local demo database only
const $ = (id) => document.getElementById(id);
applyI18n();
$('pin').textContent = t('previewPin', { pin: PREVIEW_PIN });

let rpc = null;
let members = [];
let nextCrowd = 10; // phones use the first emails, the crowd starts after them
let phoneCount = 0;

function message(text) {
  $('msg').textContent = text;
}

function frame(src, title) {
  const iframe = document.createElement('iframe');
  iframe.src = src;
  iframe.title = title;
  iframe.setAttribute('allow', 'autoplay');
  return iframe;
}

function fitLed() {
  const box = $('ledBox');
  const iframe = box.querySelector('iframe');
  if (iframe) {
    iframe.style.transform = `scale(${box.clientWidth / 1920})`;
  }
}

function addPhone() {
  phoneCount += 1;
  const n = phoneCount;
  const member = members[n - 1];
  const ns = `dien-thoai-${n}`;
  try {
    // Each simulated phone remembers a different sample email in its own storage space.
    localStorage.setItem(`${ns}:yep.email`, member.email);
  } catch {
    /* storage unavailable: the tester types the email */
  }
  const wrap = document.createElement('div');
  wrap.className = 'h-phone';
  const label = document.createElement('p');
  label.className = 'h-label';
  label.textContent = t('previewPhone', { n, email: member.email });
  const box = document.createElement('div');
  box.className = 'frame';
  box.append(frame(`phone.html#${ns}`, label.textContent));
  wrap.append(label, box);
  $('phones').append(wrap);
  $('phoneBtn').disabled = phoneCount >= 6;
}

async function addCrowd() {
  const state = await rpc('yep_state');
  const open = state.rounds.find((r) => r.status === 'checkin');
  if (!open) {
    message(t('previewNoOpenRound'));
    return;
  }
  let added = 0;
  while (added < 10 && nextCrowd < members.length) {
    const res = await rpc('yep_checkin', { p_round: open.round, p_email: members[nextCrowd].email });
    nextCrowd += 1;
    if (!res.error) {
      added += 1;
    }
  }
  message(added ? t('previewCrowdAdded', { n: added, round: open.round }) : t('previewNoMoreMembers'));
  if (nextCrowd >= members.length) {
    nextCrowd = 10;
  }
}

async function boot() {
  const data = await fetch('sample-data.json').then((r) => r.json());
  members = data.members;
  ({ rpc } = createMemoryBackend({ pin: PREVIEW_PIN, data }));
  window.yepBackend = { rpc };
  try {
    // Operator page and LED unlock read the PIN from session storage, which the frames share.
    sessionStorage.setItem('yep.pin', PREVIEW_PIN);
  } catch {
    /* the tester types the PIN on the operator page */
  }

  $('loading').classList.add('hidden');
  $('stage').classList.remove('hidden');
  $('ledBox').append(frame('screen.html', t('previewLed')));
  $('adminBox').append(frame('admin.html', t('previewAdmin')));
  for (let i = 0; i < 3; i++) {
    addPhone();
  }
  fitLed();
  new ResizeObserver(fitLed).observe($('ledBox'));
  $('crowdBtn').disabled = false;
  $('phoneBtn').disabled = false;
}

$('crowdBtn').addEventListener('click', () => {
  addCrowd().catch((err) => message(errorText('UNKNOWN', err.message)));
});
$('phoneBtn').addEventListener('click', addPhone);
$('restartBtn').addEventListener('click', () => {
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {
    /* nothing stored */
  }
  location.reload();
});

boot().catch((err) => {
  $('loading').textContent = t('previewBootError', { detail: err.message });
});
