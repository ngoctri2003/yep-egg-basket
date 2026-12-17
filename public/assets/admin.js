// Operator page: data import, round control, stage reveals, CSV export, offline backup.
import { rpc, store, session, LED_CHANNEL, ApiError } from './api.js';
import { t, applyI18n, roundTitle, errorText } from './i18n.vi.js';
import { OfflineEngine } from './offline.js';

const $ = (id) => document.getElementById(id);
const els = {
  login: $('login'),
  pin: $('pin'),
  loginError: $('loginError'),
  app: $('app'),
  connChip: $('connChip'),
  notice: $('notice'),
  offlineBanner: $('offlineBanner'),
  offlineToggle: $('offlineToggle'),
  rounds: $('rounds'),
  counts: $('counts'),
  membersInput: $('membersInput'),
  prizesInput: $('prizesInput'),
  importBtn: $('importBtn'),
  clearCacheBtn: $('clearCacheBtn'),
  exportBtn: $('exportBtn'),
  logoutBtn: $('logoutBtn'),
};
applyI18n();

const CACHE_KEY = 'yep.cache';
const channel = 'BroadcastChannel' in window ? new BroadcastChannel(LED_CHANNEL) : null;

let pin = session.get('yep.pin');
let overview = null;
let offlineEngine = null;
let busy = false;

// ---------------------------------------------------------------------------
// UI helpers
// ---------------------------------------------------------------------------

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'onClick') node.addEventListener('click', value);
    else node.setAttribute(key, value);
  }
  for (const child of children) {
    if (child) node.append(child);
  }
  return node;
}

let noticeTimer = 0;
function notice(text, kind = 'ok') {
  els.notice.textContent = text;
  els.notice.className = `notice ${kind}`;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => els.notice.classList.add('hidden'), kind === 'err' ? 8000 : 5000);
}

function errorOf(err) {
  if (err instanceof ApiError) {
    return errorText(err.code, err.detail);
  }
  return errorText('UNKNOWN');
}

// Runs an operator action, either on the server or on the offline engine.
async function act(serverCall, offlineCall, onOk) {
  if (busy) {
    return;
  }
  busy = true;
  try {
    let res;
    if (offlineEngine) {
      res = offlineCall();
      if (res?.error) {
        throw new ApiError(res.error);
      }
      broadcastOffline();
    } else {
      res = await serverCall();
    }
    if (onOk) {
      onOk(res);
    }
    await refresh();
  } catch (err) {
    notice(errorOf(err), 'err');
  } finally {
    busy = false;
  }
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function drawNotice(res) {
  let text = t('adminDrawResult', { drawn: res.drawn, prizes: res.prizes, pool: res.pool });
  if (res.drawn < res.prizes) {
    text += `. ${t('adminDrawShort', { left: res.prizes - res.drawn })}`;
  }
  if (res.final) {
    text += `. ${t('adminDrawFinal', { n: res.final })}`;
  }
  notice(text, res.drawn < res.prizes ? 'err' : 'ok');
}

function button(text, onClick, cls = 'btn') {
  return el('button', { class: cls, type: 'button', text, onClick });
}

// The shared check-in, shown above the rounds (not used in offline mode).
function renderLobby(lobby) {
  const setLobby = (status) =>
    act(
      () => rpc('yep_admin_set_status', { p_pin: pin, p_round: 0, p_status: status }),
      () => ({ error: 'NETWORK' }),
    );
  const list = [];
  if (lobby.status === 'idle') list.push(button(t('adminOpenCheckin'), () => setLobby('checkin')));
  if (lobby.status === 'closed') list.push(button(t('adminReopenCheckin'), () => setLobby('checkin')));
  if (lobby.status === 'checkin') {
    list.push(button(t('adminShowCheckin'), () => setLobby('checkin'), 'btn btn-ghost'));
    list.push(button(t('adminPauseCheckin'), () => setLobby('closed'), 'btn btn-ghost'));
  }
  if (lobby.checkins > 0 && !overview.results.length) {
    list.push(
      button(
        t('adminResetCheckins'),
        () => {
          if (window.confirm(t('adminResetCheckinsConfirm'))) {
            act(
              () => rpc('yep_admin_reset', { p_pin: pin, p_round: 0 }),
              () => ({ error: 'NETWORK' }),
            );
          }
        },
        'btn btn-danger',
      ),
    );
  }
  const stat = (key, value) => el('span', {}, [el('b', { text: String(value) }), ` ${t(key)}`]);
  return el('section', { class: 'panel', 'data-round': '0', 'data-active': String(lobby.status === 'checkin') }, [
    el('div', { class: 'panel-head' }, [
      el('h2', { text: t('adminLobby') }),
      el('span', { class: `chip s-${lobby.status}`, text: t(`adminStatus_${lobby.status}`) }),
    ]),
    el('div', { class: 'stats' }, [
      stat('adminCheckins', lobby.checkins),
      stat('adminMembersCount', overview.members.length),
    ]),
    el('div', { class: 'actions' }, list),
    el('p', { class: 'help', text: t('adminLobbyHint') }),
  ]);
}

function roundActions(info) {
  const r = info.round;
  const b = (key, onClick, cls = 'btn') => el('button', { class: cls, type: 'button', text: t(key), onClick });
  const list = [];
  const draw = (source) =>
    act(
      () => rpc('yep_admin_draw', { p_pin: pin, p_round: r, p_source: source }),
      () => offlineEngine.draw(r),
      drawNotice,
    );
  const setStatus = (status) =>
    act(
      () => rpc('yep_admin_set_status', { p_pin: pin, p_round: r, p_status: status }),
      () => offlineEngine.setStatus(r, status),
    );
  const reveal = () =>
    act(
      () => rpc('yep_admin_reveal', { p_pin: pin, p_round: r, p_result_id: null }),
      () => offlineEngine.reveal(r, null),
    );
  const revealAll = () =>
    act(
      () => rpc('yep_admin_reveal_all', { p_pin: pin, p_round: r }),
      () => offlineEngine.revealAll(r),
    );

  if (r !== 3) {
    if (info.status === 'idle') {
      if (!offlineEngine) list.push(button(t('adminStartRound', { n: r }), () => draw('checkin')));
      list.push(b('adminDrawAll', () => draw('all'), 'btn btn-ghost'));
    }
    if (info.status === 'drawn') {
      list.push(b('adminRevealNext', reveal, 'btn btn-ghost'));
      list.push(b('adminRevealAll', revealAll));
    }
  } else if (info.status === 'idle') {
    if (offlineEngine) {
      // Offline there are no phones: drawing the final queue opens it on the LED at once.
      list.push(b('adminDrawStage', () => draw('stage')));
    } else if (info.winners > 0) {
      list.push(b('adminOpenFinal', () => setStatus('drawn')));
    } else {
      list.push(b('adminDrawStage', () => draw('stage'), 'btn btn-ghost'));
    }
  }
  if (info.status === 'drawn') list.push(b('adminFinish', () => setStatus('done'), 'btn btn-ghost'));
  if (info.status === 'drawn' || info.status === 'done') {
    list.push(b('adminShow', () => setStatus(info.status), 'btn btn-ghost'));
  }
  if (info.status !== 'idle' || info.winners > 0) {
    list.push(
      b(
        'adminReset',
        () => {
          if (window.confirm(t('adminResetConfirm', { n: r }))) {
            act(
              () => rpc('yep_admin_reset', { p_pin: pin, p_round: r }),
              () => offlineEngine.reset(r),
            );
          }
        },
        'btn btn-danger',
      ),
    );
  }
  return list;
}

function eggOf(resultId) {
  return (overview.eggs || []).find((e) => e.result_id === resultId);
}

function resultRow(result, info) {
  const stage = info.round === 3;
  let stateText;
  if (result.replaced) {
    stateText = t('adminReplacedTag');
  } else if (stage) {
    const egg = eggOf(result.id);
    stateText = egg ? t('adminEggNo', { n: egg.slot }) : t('adminWaitingStage');
  } else {
    stateText = result.revealed_at ? t('adminShown') : t('adminHidden');
  }
  const actions = el('td');
  // Final-round seats can be replaced before the round opens; rounds 1-2 once drawn.
  const editable = info.status === 'drawn' || (stage && info.status === 'idle');
  if (!result.replaced && editable && !result.revealed_at) {
    if (stage && info.status === 'drawn') {
      // The operator enters the egg the person picked, if they did not tap it on the LED.
      const free = (overview.eggs || []).filter((e) => !e.smashed);
      const select = el(
        'select',
        { class: 'egg-pick', 'aria-label': t('adminEggPick') },
        [
          el('option', { value: '', text: t('adminEggChoose') }),
          ...free.map((e) => el('option', { value: String(e.slot), text: t('adminEggNo', { n: e.slot }) })),
        ],
      );
      actions.append(
        select,
        ' ',
        el('button', {
          class: 'btn',
          type: 'button',
          text: t('adminSmash'),
          onClick: () => {
            if (!select.value) {
              notice(t('adminEggRequired'), 'err');
              return;
            }
            const slot = Number(select.value);
            act(
              () => rpc('yep_admin_smash_egg', { p_pin: pin, p_result_id: result.id, p_slot: slot }),
              () => offlineEngine.smashEgg(slot, result.id),
            );
          },
        }),
        ' ',
      );
    }
    actions.append(
      el('button', {
        class: 'btn btn-danger',
        type: 'button',
        text: t('adminReplace'),
        onClick: () => {
          const prize = result.prize || '';
          if (window.confirm(t(stage ? 'adminReplaceStageConfirm' : 'adminReplaceConfirm', { name: result.name, prize }))) {
            act(
              () => rpc('yep_admin_replace', { p_pin: pin, p_result_id: result.id }),
              () => offlineEngine.replace(result.id),
            );
          }
        },
      }),
    );
  }
  return el('tr', { class: result.replaced ? 'replaced' : '' }, [
    el('td', { text: String(result.slot) }),
    el('td', { text: result.name || '' }),
    el('td', { text: result.team || '' }),
    el('td', { text: result.prize || '' }),
    el('td', { text: stateText }),
    actions,
  ]);
}

function renderRound(info, results) {
  const head = el('div', { class: 'panel-head' }, [
    el('h2', { text: roundTitle(info.round) }),
    el('span', { class: `chip s-${info.status}`, text: t(`adminStatus_${info.status}`) }),
  ]);
  const stat = (key, value) => el('span', {}, [el('b', { text: String(value) }), ` ${t(key)}`]);
  const phones = info.round !== 3 && !offlineEngine && info.status !== 'idle';
  const stats = el('div', { class: 'stats' }, [
    phones ? stat('adminPlayers', info.players) : null,
    phones ? stat('adminSmashedCount', info.smashed) : null,
    stat('adminPrizeCount', info.prizes),
    stat('adminWinners', info.winners),
    stat('adminRevealed', info.revealed),
  ]);
  const actions = el('div', { class: 'actions' }, roundActions(info));
  let hintText = '';
  if (info.round === 3 && info.status === 'drawn') hintText = t('adminStageHint');
  else if (info.round === 3 && info.status === 'idle' && info.winners > 0 && !offlineEngine) hintText = t('adminFinalHint');
  else if (info.round === 1 && info.status === 'idle') hintText = t('adminStartRoundHint1', { prizes: info.prizes });
  else if (info.round === 2 && info.status === 'idle') hintText = t('adminStartRoundHint2');
  const hint = hintText ? el('p', { class: 'help', text: hintText }) : null;
  const live = info.status === 'drawn';
  const panel = el('section', { class: 'panel', 'data-round': String(info.round), 'data-active': String(live) }, [
    head,
    stats,
    actions,
    hint,
  ]);
  if (results.length) {
    const headRow = el(
      'tr',
      {},
      ['adminColSlot', info.round === 3 ? 'adminColStagePerson' : 'adminColName', 'adminColTeam', 'adminColPrize', 'adminColState', ''].map((key) =>
        el('th', { text: key ? t(key) : '' }),
      ),
    );
    const body = el('tbody', {}, results.map((r) => resultRow(r, info)));
    panel.append(el('table', { class: 'results' }, [el('thead', {}, [headRow]), body]));
  }
  return panel;
}

let renderedKey = '';

// Rebuilds the round panels only when the data changed, so a button is never replaced
// between mouse down and mouse up.
function render() {
  if (!overview) {
    return;
  }
  const key = JSON.stringify([
    Boolean(offlineEngine),
    overview.lobby,
    overview.rounds,
    overview.results,
    overview.eggs,
    overview.members.length,
    overview.prizes.length,
  ]);
  if (key === renderedKey) {
    return;
  }
  renderedKey = key;
  els.rounds.replaceChildren(
    offlineEngine ? '' : renderLobby(overview.lobby),
    ...overview.rounds.map((info) =>
      renderRound(
        info,
        overview.results.filter((r) => r.round === info.round).sort((a, b) => a.slot - b.slot || a.id - b.id),
      ),
    ),
  );
  els.counts.textContent = t('adminCounts', {
    members: overview.members.length,
    prizes: overview.prizes.length,
  });
  els.offlineBanner.classList.toggle('hidden', !offlineEngine);
  els.connChip.classList.toggle('hidden', Boolean(offlineEngine));
}

// ---------------------------------------------------------------------------
// Data flow
// ---------------------------------------------------------------------------

async function refresh() {
  if (offlineEngine) {
    overview = offlineEngine.overview();
    render();
    return;
  }
  try {
    overview = await rpc('yep_admin_overview', { p_pin: pin });
    store.setJson(CACHE_KEY, {
      members: overview.members,
      prizes: overview.prizes,
      results: overview.results,
      saved_at: new Date().toISOString(),
    });
    els.connChip.className = 'chip online';
    els.connChip.textContent = t('adminOnline');
    render();
  } catch (err) {
    if (err instanceof ApiError && err.code === 'BAD_PIN') {
      logout();
      return;
    }
    els.connChip.className = 'chip offline';
    els.connChip.textContent = errorText('NETWORK');
  }
}

function broadcastOffline() {
  if (offlineEngine && channel) {
    channel.postMessage({ type: 'offline-state', state: offlineEngine.publicState() });
  }
}

if (channel) {
  channel.onmessage = (event) => {
    const msg = event.data || {};
    if (msg.type === 'stage-smash' && offlineEngine) {
      act(
        () => Promise.resolve(),
        () => offlineEngine.smashEgg(Number(msg.slot)),
      );
    }
  };
}

els.offlineToggle.addEventListener('change', () => {
  if (els.offlineToggle.checked) {
    const cache = store.getJson(CACHE_KEY);
    if (!cache?.members?.length) {
      els.offlineToggle.checked = false;
      notice(t('adminOfflineNoCache'), 'err');
      return;
    }
    offlineEngine = new OfflineEngine(cache);
    broadcastOffline();
  } else {
    offlineEngine = null;
    channel?.postMessage({ type: 'online' });
  }
  refresh();
});

// ---------------------------------------------------------------------------
// Import from pasted Google Sheet ranges
// ---------------------------------------------------------------------------

// Parses tab- or comma-separated text with a header row into objects keyed by lower-case header.
export function parseTable(text) {
  const lines = text.replace(/\r/g, '').split('\n').filter((line) => line.trim());
  if (lines.length < 2) {
    return null;
  }
  const delimiter = lines[0].includes('\t') ? '\t' : ',';
  const split = (line) => {
    if (delimiter === '\t') {
      return line.split('\t');
    }
    const cells = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') {
          cell += '"';
          i++;
        } else if (ch === '"') {
          quoted = false;
        } else {
          cell += ch;
        }
      } else if (ch === '"') {
        quoted = true;
      } else if (ch === ',') {
        cells.push(cell);
        cell = '';
      } else {
        cell += ch;
      }
    }
    cells.push(cell);
    return cells;
  };
  const headers = split(lines[0]).map((h) => h.trim().toLowerCase());
  return lines.slice(1).map((line) => {
    const cells = split(line);
    return Object.fromEntries(headers.map((h, i) => [h, (cells[i] || '').trim()]));
  });
}

els.importBtn.addEventListener('click', async () => {
  const membersText = els.membersInput.value.trim();
  const prizesText = els.prizesInput.value.trim();
  let members = null;
  let prizes = null;
  if (membersText) {
    const rows = parseTable(membersText);
    if (!rows || !('email' in rows[0]) || !('name' in rows[0])) {
      notice(errorText('PARSE', 'email, name, team'), 'err');
      return;
    }
    members = rows.map((r) => ({ email: r.email, name: r.name, team: r.team || '' }));
  }
  if (prizesText) {
    const rows = parseTable(prizesText);
    if (!rows || !('round' in rows[0]) || !('name' in rows[0])) {
      notice(errorText('PARSE', 'round, name, note'), 'err');
      return;
    }
    prizes = rows.map((r) => ({ round: r.round, name: r.name, note: r.note || '' }));
  }
  if (!members && !prizes) {
    return;
  }
  await act(
    () => rpc('yep_admin_import', { p_pin: pin, p_members: members, p_prizes: prizes }),
    () => ({ error: 'NETWORK' }),
    (res) => {
      notice(t('adminImportOk', { members: res.members, prizes: res.prizes }));
      els.membersInput.value = '';
      els.prizesInput.value = '';
    },
  );
});

els.clearCacheBtn.addEventListener('click', () => {
  store.remove(CACHE_KEY);
  new OfflineEngine({ members: [], prizes: [] }).clear();
  notice(t('adminClearCache'));
});

// ---------------------------------------------------------------------------
// CSV export
// ---------------------------------------------------------------------------

function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`; // stop spreadsheet formula injection
  }
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

els.exportBtn.addEventListener('click', async () => {
  // Server results (or the last cached copy when offline) plus any offline draws made on this laptop.
  const cache = store.getJson(CACHE_KEY);
  let serverRows = cache?.results || [];
  if (!offlineEngine) {
    try {
      serverRows = (await rpc('yep_admin_overview', { p_pin: pin })).results;
    } catch (err) {
      notice(errorOf(err), 'err');
    }
  }
  const localRows = cache ? new OfflineEngine(cache).overview().results : [];
  const rows = [...serverRows, ...localRows];
  const header = ['round', 'slot', 'name', 'email', 'team', 'prize', 'revealed_at', 'replaced', 'source', 'created_at'];
  const lines = [header.join(',')];
  rows
    .sort((a, b) => a.round - b.round || a.slot - b.slot || a.id - b.id)
    .forEach((r) => lines.push(header.map((h) => csvCell(r[h])).join(',')));
  const blob = new Blob([`﻿${lines.join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `yep-results-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// ---------------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------------

function logout() {
  session.remove('yep.pin');
  pin = null;
  els.app.classList.add('hidden');
  els.login.classList.remove('hidden');
}

els.logoutBtn.addEventListener('click', logout);

els.login.addEventListener('submit', async (event) => {
  event.preventDefault();
  els.loginError.classList.add('hidden');
  try {
    overview = await rpc('yep_admin_overview', { p_pin: els.pin.value });
    pin = els.pin.value;
    session.set('yep.pin', pin);
    els.pin.value = '';
    start();
  } catch (err) {
    els.loginError.textContent = errorOf(err);
    els.loginError.classList.remove('hidden');
  }
});

let timer = 0;
function start() {
  els.login.classList.add('hidden');
  els.app.classList.remove('hidden');
  refresh();
  clearInterval(timer);
  timer = setInterval(() => {
    if (!busy) {
      refresh();
    }
    broadcastOffline();
  }, 2000);
}

if (pin) {
  start();
} else {
  els.login.classList.remove('hidden');
}
