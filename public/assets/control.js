// Hidden operator controls on the LED page (press P or hover the bottom-left corner).
// With the PIN entered once, an autopilot moves the event along: check-in -> round 1 -> round 2
// -> final round. The only manual moves are "advance now" and the reset/export/prize tools.
import { rpc, store, pinVault, ApiError } from './api.js';
import { t, errorText } from './i18n.vi.js';

const DEFAULT_SECONDS = 120;
const TICK_MS = 2000;

const deadlineKey = (round) => `yep.deadline.${round}`;
const isOn = (key) => store.get(key) !== 'off';

export function initControl({ toast, refreshScreen }) {
  let pin = pinVault.load();
  let overview = null;
  let busy = false;
  // Reset needs two presses (no browser dialog: it can be blocked and would stall the page).
  let armed = null;
  let armTimer = null;
  let statusEl = null;
  let stepEl = null;

  const timerEl = document.getElementById('roundTimer');
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'ctl-toggle';
  toggle.textContent = t('ctlTab');
  toggle.setAttribute('aria-label', t('ctlTitle'));
  toggle.setAttribute('aria-expanded', 'false');
  const panel = document.createElement('section');
  panel.className = 'ctl-panel hidden';
  // Big start/advance button, always visible while there is a next step (or a PIN to enter).
  const fab = document.createElement('button');
  fab.type = 'button';
  fab.className = 'ctl-fab';
  document.body.append(toggle, panel, fab);

  const seconds = () => Math.max(10, Number(store.get('yep.roundSeconds')) || DEFAULT_SECONDS);
  const round = (n) => overview?.rounds?.find((r) => r.round === n);

  // ---- server calls -------------------------------------------------------

  // Runs a manual action once any refresh/autopilot cycle in progress has finished, so a click
  // is never dropped and never races the autopilot.
  async function exclusive(fn) {
    const end = Date.now() + 15000;
    while (busy && Date.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (busy) {
      return;
    }
    busy = true;
    try {
      await fn();
    } catch {
      /* already reported */
    } finally {
      busy = false;
    }
  }

  function lock() {
    pinVault.clear();
    pin = null;
    overview = null;
    timerEl.classList.add('hidden');
    draw();
  }

  async function call(fn, args = {}) {
    try {
      return await rpc(fn, { p_pin: pin, ...args });
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'UNKNOWN';
      if (code === 'BAD_PIN') {
        lock();
      }
      toast(errorText(code, err instanceof ApiError ? err.detail : undefined));
      throw err;
    }
  }

  async function startRound(n) {
    const res = await call('yep_admin_draw', { p_round: n, p_source: 'checkin' });
    store.set(deadlineKey(n), String(Date.now() + seconds() * 1000));
    toast(t('ctlStarted', { n, drawn: res.drawn, prizes: res.prizes }));
  }

  async function finishRound(n) {
    await call('yep_admin_reveal_all', { p_round: n });
    await call('yep_admin_set_status', { p_round: n, p_status: 'done' });
    store.remove(deadlineKey(n));
  }

  const openFinal = () => call('yep_admin_set_status', { p_round: 3, p_status: 'drawn' });

  // What "advance now" would do next, or null when nothing is left to advance.
  function nextStep() {
    const [r1, r2, r3] = [round(1), round(2), round(3)];
    if (!r1) {
      return null;
    }
    if (r1.status === 'idle') return { label: t('ctlStartRound', { n: 1 }), run: () => startRound(1) };
    if (r1.status === 'drawn') return { label: t('ctlFinishRound', { n: 1 }), run: () => finishRound(1) };
    if (r2.status === 'idle') return { label: t('ctlStartRound', { n: 2 }), run: () => startRound(2) };
    if (r2.status === 'drawn') return { label: t('ctlFinishRound', { n: 2 }), run: () => finishRound(2) };
    if (r3.status === 'idle' && r3.winners > 0) return { label: t('ctlOpenFinal'), run: openFinal };
    if (r3.status === 'drawn') {
      return { label: t('ctlFinishFinal'), run: () => call('yep_admin_set_status', { p_round: 3, p_status: 'done' }) };
    }
    return null;
  }

  // ---- autopilot ----------------------------------------------------------

  async function autopilot() {
    const [r1, r2, r3] = [round(1), round(2), round(3)];
    const total = overview.members.length;
    if (overview.lobby.status === 'idle' && r1.status === 'idle') {
      await call('yep_admin_set_status', { p_round: 0, p_status: 'checkin' });
      return;
    }
    if (overview.lobby.status === 'checkin' && r1.status === 'idle' && total > 0 && overview.lobby.checkins >= total) {
      await startRound(1);
      return;
    }
    for (const r of [r1, r2]) {
      if (r.status !== 'drawn') {
        continue;
      }
      if (!store.get(deadlineKey(r.round))) {
        store.set(deadlineKey(r.round), String(Date.now() + seconds() * 1000));
      }
      if (r.smashed >= r.players) {
        await finishRound(r.round);
        return;
      }
    }
    if (r1.status === 'done' && r2.status === 'idle') {
      await startRound(2);
    } else if (r2.status === 'done' && r3.status === 'idle' && r3.winners > 0) {
      await openFinal();
    } else if (r3.status === 'drawn' && (overview.eggs || []).length && overview.eggs.every((e) => e.smashed)) {
      await call('yep_admin_set_status', { p_round: 3, p_status: 'done' });
    }
  }

  async function tick() {
    if (!pin || busy) {
      return;
    }
    busy = true;
    try {
      overview = await call('yep_admin_overview');
      if (pin && isOn('yep.auto')) {
        await autopilot();
        overview = await call('yep_admin_overview');
      }
      refreshScreen();
    } catch {
      /* already reported; the next tick retries */
    } finally {
      busy = false;
      draw();
    }
  }

  // ---- countdown on the LED ----------------------------------------------

  function drawTimer() {
    const running = [1, 2].map(round).find((r) => r?.status === 'drawn');
    const deadline = running ? Number(store.get(deadlineKey(running.round))) : 0;
    if (!pin || !deadline) {
      timerEl.classList.add('hidden');
      return;
    }
    const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    timerEl.textContent = left > 0 ? `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}` : t('ctlTimeUp');
    timerEl.classList.toggle('late', left === 0);
    timerEl.classList.remove('hidden');
  }

  // ---- floating button ----------------------------------------------------

  function drawFab() {
    const step = pin ? nextStep() : null;
    fab.textContent = pin ? step?.label || '' : t('ctlFabUnlock');
    fab.title = pin && step && step.label.startsWith('Kết thúc') ? t('ctlFinishHint') : '';
    fab.dataset.mode = pin ? (step ? 'step' : 'none') : 'unlock';
  }
  fab.addEventListener('click', async () => {
    if (!pin) {
      togglePanel();
      return;
    }
    const step = nextStep();
    if (!step) {
      return;
    }
    fab.disabled = true;
    await exclusive(() => nextStep()?.run());
    fab.disabled = false;
    tick();
  });

  // ---- panel --------------------------------------------------------------

  const el = (tag, props = {}, kids = []) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...kids);
    return node;
  };
  const btn = (text, onClick, cls = 'btn btn-ghost') => el('button', { type: 'button', className: cls, textContent: text, onclick: onClick });

  function statusLine() {
    if (!overview) return '';
    const r1 = round(1);
    if (r1.status === 'idle') {
      return t('ctlWaiting', { have: overview.lobby.checkins, need: overview.members.length });
    }
    const running = [1, 2].map(round).find((r) => r.status === 'drawn');
    if (running) return t('ctlRunning', { n: running.round, smashed: running.smashed, players: running.players });
    const r3 = round(3);
    if (r3.status === 'drawn') return t('ctlFinalRunning', { smashed: (overview.eggs || []).filter((e) => e.smashed).length, eggs: (overview.eggs || []).length });
    return r3.status === 'done' ? t('ctlAllDone') : t('ctlBetween');
  }

  function csvCell(value) {
    let text = value === null || value === undefined ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(text)) {
      text = `'${text}`; // stop spreadsheet formula injection
    }
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  function exportCsv() {
    const header = ['round', 'slot', 'name', 'email', 'team', 'prize', 'revealed_at', 'replaced', 'source', 'created_at'];
    const rows = [...overview.results].sort((a, b) => a.round - b.round || a.slot - b.slot || a.id - b.id);
    const lines = [header.join(','), ...rows.map((r) => header.map((h) => csvCell(r[h])).join(','))];
    const blob = new Blob([`\uFEFF${lines.join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `yep-results-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // Header row (round, name, note), tab- or comma-separated. Quoted commas are supported.
  function parsePrizes(text) {
    const lines = text.replace(/\r/g, '').split('\n').filter((l) => l.trim());
    if (lines.length < 2) return null;
    const tab = lines[0].includes('\t');
    const split = (line) => {
      if (tab) return line.split('\t');
      const cells = [];
      let cell = '';
      let quoted = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (quoted) {
          if (ch === '"' && line[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
        } else if (ch === '"') quoted = true;
        else if (ch === ',') { cells.push(cell); cell = ''; } else cell += ch;
      }
      cells.push(cell);
      return cells;
    };
    const heads = split(lines[0]).map((h) => h.trim().toLowerCase());
    if (!heads.includes('round') || !heads.includes('name')) return null;
    return lines.slice(1).map((line) => {
      const cells = split(line);
      const row = Object.fromEntries(heads.map((h, i) => [h, (cells[i] || '').trim()]));
      return { round: row.round, name: row.name, note: row.note || '' };
    });
  }

  function draw() {
    drawFab();
    // Do not rebuild the panel while someone is typing in it.
    if (panel.contains(document.activeElement) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) {
      return;
    }
    // Rebuilding the panel under the pointer drops clicks. Rebuild only when what it shows has
    // changed, and while the pointer is over a panel of the same shape just refresh the text.
    const step = pin ? nextStep() : null;
    const key = pin ? JSON.stringify([step?.label || '', statusLine()]) : 'locked';
    if (panel.dataset.key === key && panel.childElementCount) return;
    const sameShape = panel.dataset.pinned === String(Boolean(pin)) && Boolean(stepEl) === Boolean(step);
    if (pin && sameShape && statusEl && panel.childElementCount && panel.matches(':hover')) {
      statusEl.textContent = statusLine();
      if (stepEl && step) stepEl.textContent = step.label;
      panel.dataset.key = key;
      return;
    }
    panel.dataset.key = key;
    panel.dataset.pinned = String(Boolean(pin));
    statusEl = null;
    stepEl = null;
    panel.replaceChildren();
    if (!pin) {
      const input = el('input', { type: 'password', autocomplete: 'off', placeholder: t('ctlPin') });
      const form = el('form', { className: 'ctl-row' }, [input, el('button', { className: 'btn', type: 'submit', textContent: t('ctlUnlock') })]);
      form.onsubmit = async (event) => {
        event.preventDefault();
        const candidate = input.value;
        try {
          await rpc('yep_admin_overview', { p_pin: candidate });
          pin = candidate;
          pinVault.save(pin);
          toast(t('ctlUnlocked'));
          tick();
        } catch (err) {
          toast(errorText(err instanceof ApiError ? err.code : 'UNKNOWN'));
        }
      };
      panel.append(el('h2', { textContent: t('ctlTitle') }), form);
      return;
    }
    const auto = el('input', { type: 'checkbox', checked: isOn('yep.auto') });
    auto.onchange = () => { store.set('yep.auto', auto.checked ? 'on' : 'off'); };
    const secs = el('input', { type: 'number', min: '10', step: '10', value: String(seconds()) });
    secs.onchange = () => { store.set('yep.roundSeconds', String(Math.max(10, Number(secs.value) || DEFAULT_SECONDS))); };
    const resetFrom = el('select', {}, [0, 1, 2, 3].map((n) => el('option', { value: String(n), textContent: n === 0 ? t('ctlResetCheckins') : t('ctlResetRound', { n }) })));
    const prizes = el('textarea', { spellcheck: false, placeholder: t('ctlPrizesHelp'), rows: 4 });
    statusEl = el('p', { className: 'ctl-status', textContent: statusLine() });
    stepEl = step ? btn(step.label, async () => { await exclusive(() => nextStep()?.run()); tick(); }, 'btn') : null;
    const disarm = () => {
      armed = null;
      clearTimeout(armTimer);
      if (resetBtn.isConnected) resetBtn.textContent = t('ctlReset');
    };
    resetFrom.onchange = disarm;
    const resetBtn = btn(armed === null ? t('ctlReset') : t('ctlResetSure'), async () => {
      const n = Number(resetFrom.value);
      if (armed !== n) {
        armed = n;
        resetBtn.textContent = t('ctlResetSure');
        toast(n === 0 ? t('ctlResetCheckinsConfirm') : t('ctlResetConfirm', { n }));
        clearTimeout(armTimer);
        armTimer = setTimeout(disarm, 6000);
        return;
      }
      disarm();
      await exclusive(async () => {
        // Pause the autopilot first, otherwise it would draw the reset round again within seconds.
        store.set('yep.auto', 'off');
        await call('yep_admin_reset', { p_round: n });
        for (let r = Math.max(n, 1); r <= 2; r++) store.remove(deadlineKey(r));
        toast(t('ctlResetDone'));
      });
      // Force a rebuild so the auto checkbox shows its new state even with the pointer over the panel.
      panel.dataset.key = '';
      panel.dataset.pinned = '';
      draw();
      tick();
    }, 'btn btn-danger');
    panel.append(
      el('div', { className: 'ctl-head' }, [el('h2', { textContent: t('ctlTitle') }), btn('×', togglePanel, 'btn btn-ghost ctl-close')]),
      statusEl,
      stepEl || '',
      el('label', { className: 'ctl-row' }, [auto, ` ${t('ctlAuto')}`]),
      el('label', { className: 'ctl-row' }, [`${t('ctlSeconds')} `, secs]),
      el('div', { className: 'ctl-row' }, [resetFrom, resetBtn]),
      el('div', { className: 'ctl-row' }, [
        btn(t('ctlExport'), () => overview && exportCsv()),
        btn(t('ctlLock'), lock),
      ]),
      el('details', {}, [
        el('summary', { textContent: t('ctlPrizes') }),
        prizes,
        btn(t('ctlImport'), async () => {
          const rows = parsePrizes(prizes.value);
          if (!rows) { toast(errorText('PARSE', 'round, name, note')); return; }
          try {
            const res = await call('yep_admin_import', { p_members: null, p_prizes: rows });
            toast(t('ctlImportOk', { prizes: res.prizes }));
            prizes.value = '';
          } catch { /* reported */ }
          tick();
        }),
      ]),
    );
  }

  const togglePanel = () => {
    panel.classList.toggle('hidden');
    toggle.setAttribute('aria-expanded', String(!panel.classList.contains('hidden')));
    toggle.classList.toggle('open', !panel.classList.contains('hidden'));
    if (!panel.classList.contains('hidden')) {
      draw();
      panel.querySelector('input')?.focus();
    }
  };
  toggle.addEventListener('click', togglePanel);
  window.addEventListener('keydown', (event) => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName)) return;
    if (event.key === 'p' || event.key === 'P') togglePanel();
  });
  // Locking in one tab locks the others on this laptop.
  window.addEventListener('storage', (event) => {
    if (event.key === pinVault.keyOf() && event.newValue === null && pin) {
      pin = null;
      overview = null;
      draw();
    }
  });

  draw();
  setInterval(tick, TICK_MS);
  setInterval(drawTimer, 250);
  tick();
  return { getPin: () => pin };
}
