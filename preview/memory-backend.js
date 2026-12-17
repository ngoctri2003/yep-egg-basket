// In-memory backend for the preview: the same RPC functions and rules as supabase/schema.sql,
// written in JavaScript so the preview runs in a browser with no server.
// dev/db.test.mjs runs its rule tests against both this backend and the SQL schema.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function randomInt(maxExclusive) {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
  do {
    globalThis.crypto.getRandomValues(buf);
  } while (buf[0] >= limit);
  return buf[0] % maxExclusive;
}

function shuffle(items) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const copy = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)));
const err = (code, detail) => (detail === undefined ? { error: code } : { error: code, detail });
const trim = (value) => (value === null || value === undefined ? '' : String(value).trim());

export function createMemoryBackend({ pin, data } = {}) {
  let lastTime = 0;
  // Strictly increasing timestamps so "most recently updated" is never a tie.
  const now = (offsetMs = 0) => {
    lastTime = Math.max(Date.now(), lastTime + 1);
    return new Date(lastTime + offsetMs).toISOString();
  };

  const db = {
    members: [],
    prizes: [],
    rounds: { 1: { status: 'idle', updated_at: now() }, 2: { status: 'idle', updated_at: now() }, 3: { status: 'idle', updated_at: now() } },
    checkins: [],
    results: [],
    eggs: [], // round 3: { slot, prize_id, result_id, smashed_at }
    audit: [],
    seq: { member: 0, prize: 0, result: 0 },
  };

  const pinOk = (p) => {
    if (pin && p === pin) {
      return true;
    }
    db.audit.push({ at: now(), action: 'pin_fail' });
    return false;
  };
  const member = (id) => db.members.find((m) => m.id === id);
  const prize = (id) => db.prizes.find((p) => p.id === id);
  const active = (round) => db.results.filter((r) => r.round === round && !r.replaced);
  const checkedInAnyRound = (memberId) => db.checkins.some((c) => c.member_id === memberId);
  const wonEarlier = (memberId) => db.results.some((r) => r.round < 3 && !r.replaced && r.member_id === memberId);

  function roundStats(round) {
    const list = active(round);
    const first = db.results.find((r) => r.round === round);
    return {
      round,
      status: db.rounds[round].status,
      updated_at: db.rounds[round].updated_at,
      checkins: db.checkins.filter((c) => c.round === round).length,
      prizes: db.prizes.filter((p) => p.round === round).length,
      winners: list.length,
      revealed: list.filter((r) => r.revealed_at).length,
      source: first ? first.source : null,
    };
  }

  function myView(checkin) {
    const m = member(checkin.member_id);
    const res = active(checkin.round).find((r) => r.member_id === checkin.member_id);
    const smashed = Boolean(checkin.smashed_at);
    return {
      round: checkin.round,
      name: m.name,
      status: db.rounds[checkin.round].status,
      smashed,
      won: smashed ? Boolean(res) : null,
      prize: smashed && res ? prize(res.prize_id).name : null,
    };
  }

  function findCheckin(token) {
    if (typeof token !== 'string' || !UUID.test(token)) {
      return null;
    }
    return db.checkins.find((c) => c.token === token.toLowerCase()) || null;
  }

  function addResult(round, memberId, prizeId, source, slot) {
    db.seq.result += 1;
    const row = {
      id: db.seq.result,
      round,
      member_id: memberId,
      prize_id: prizeId,
      source,
      slot,
      revealed_at: null,
      replaced: false,
      created_at: now(),
    };
    db.results.push(row);
    return row;
  }

  const fns = {
    yep_state() {
      const rounds = [1, 2, 3].map(roundStats);
      const live = rounds.filter((r) => r.status !== 'idle').sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
      const results = db.results
        .filter((r) => !r.replaced && (r.revealed_at || r.round === 3))
        .sort(
          (a, b) =>
            a.round - b.round ||
            (a.revealed_at || '~').localeCompare(b.revealed_at || '~') ||
            a.slot - b.slot,
        )
        .map((r) => {
          const m = member(r.member_id);
          return {
            id: r.id,
            round: r.round,
            slot: r.slot,
            name: m.name,
            team: m.team,
            prize: r.revealed_at && r.prize_id ? prize(r.prize_id).name : null,
            revealed_at: r.revealed_at,
          };
        });
      const eggs = [...db.eggs]
        .sort((a, b) => a.slot - b.slot)
        .map((e) => {
          const res = e.result_id ? db.results.find((r) => r.id === e.result_id) : null;
          return {
            slot: e.slot,
            smashed: Boolean(e.result_id),
            prize: e.result_id ? prize(e.prize_id).name : null,
            result_id: e.result_id,
            name: res ? member(res.member_id).name : null,
          };
        });
      const stagePrizes = db.prizes
        .filter((p) => p.round === 3)
        .sort((a, b) => a.sort_no - b.sort_no || a.id - b.id)
        .map((p) => ({ name: p.name, taken: db.eggs.some((e) => e.prize_id === p.id && e.result_id) }));
      return { now: now(), active: live.length ? live[0].round : null, rounds, results, eggs, stage_prizes: stagePrizes };
    },

    yep_checkin({ p_round, p_email }) {
      const round = Number(p_round);
      if (round !== 1 && round !== 2) {
        return err('ROUND_INVALID');
      }
      if (p_email === null || p_email === undefined || String(p_email).length > 254) {
        return err('EMAIL_NOT_FOUND');
      }
      if (db.rounds[round].status !== 'checkin') {
        return err('ROUND_NOT_OPEN');
      }
      const m = db.members.find((x) => x.email === trim(p_email).toLowerCase());
      if (!m) {
        return err('EMAIL_NOT_FOUND');
      }
      let c = db.checkins.find((x) => x.round === round && x.member_id === m.id);
      if (!c) {
        c = { round, member_id: m.id, token: globalThis.crypto.randomUUID(), smashed_at: null, created_at: now() };
        db.checkins.push(c);
      }
      return { token: c.token, name: m.name, round };
    },

    yep_my({ p_token }) {
      const c = findCheckin(p_token);
      return c ? myView(c) : err('TOKEN_INVALID');
    },

    yep_smash({ p_token }) {
      const c = findCheckin(p_token);
      if (!c) {
        return err('TOKEN_INVALID');
      }
      const status = db.rounds[c.round].status;
      if (status !== 'drawn' && status !== 'done') {
        return err('NOT_DRAWN');
      }
      c.smashed_at = c.smashed_at || now();
      const res = active(c.round).find((r) => r.member_id === c.member_id);
      if (res && !res.revealed_at) {
        res.revealed_at = now();
      }
      return myView(c);
    },

    yep_admin_overview({ p_pin }) {
      if (!pinOk(p_pin)) {
        return err('BAD_PIN');
      }
      return {
        now: now(),
        rounds: [1, 2, 3].map(roundStats),
        members: db.members.map(({ id, email, name, team }) => ({ id, email, name, team })),
        prizes: [...db.prizes]
          .sort((a, b) => a.round - b.round || a.sort_no - b.sort_no || a.id - b.id)
          .map(({ id, round, name, note }) => ({ id, round, name, note })),
        results: [...db.results]
          .sort((a, b) => a.round - b.round || a.slot - b.slot || a.id - b.id)
          .map((r) => {
            const m = member(r.member_id);
            const p = r.prize_id ? prize(r.prize_id) : null;
            return { ...r, name: m.name, email: m.email, team: m.team, prize: p ? p.name : null };
          }),
        // Egg contents stay hidden from the operator too until an egg is smashed.
        eggs: [...db.eggs]
          .sort((a, b) => a.slot - b.slot)
          .map((e) => ({ slot: e.slot, smashed: Boolean(e.result_id), result_id: e.result_id })),
      };
    },

    yep_admin_import({ p_pin, p_members, p_prizes }) {
      if (!pinOk(p_pin)) {
        return err('BAD_PIN');
      }
      if (db.results.length) {
        return err('HAS_RESULTS');
      }
      if (p_members !== null && p_members !== undefined) {
        if (!Array.isArray(p_members) || !p_members.length) {
          return err('INVALID_MEMBERS', []);
        }
        const bad = [];
        p_members.forEach((row, i) => {
          if (!EMAIL.test(trim(row?.email).toLowerCase()) || !trim(row?.name)) {
            bad.push(i + 1);
          }
        });
        if (bad.length) {
          return err('INVALID_MEMBERS', bad);
        }
        const counts = new Map();
        p_members.forEach((row) => {
          const email = trim(row.email).toLowerCase();
          counts.set(email, (counts.get(email) || 0) + 1);
        });
        const dup = [...counts].filter(([, n]) => n > 1).map(([email]) => email);
        if (dup.length) {
          return err('DUPLICATE_EMAILS', dup);
        }
      }
      if (p_prizes !== null && p_prizes !== undefined) {
        if (!Array.isArray(p_prizes) || !p_prizes.length) {
          return err('INVALID_PRIZES', []);
        }
        const bad = [];
        p_prizes.forEach((row, i) => {
          if (!['1', '2', '3'].includes(trim(row?.round)) || !trim(row?.name)) {
            bad.push(i + 1);
          }
        });
        if (bad.length) {
          return err('INVALID_PRIZES', bad);
        }
      }
      if (p_members) {
        db.checkins = [];
        db.members = p_members.map((row) => {
          db.seq.member += 1;
          return {
            id: db.seq.member,
            email: trim(row.email).toLowerCase(),
            name: trim(row.name),
            team: trim(row.team) || null,
          };
        });
      }
      if (p_prizes) {
        db.eggs = [];
        db.prizes = p_prizes.map((row, i) => {
          db.seq.prize += 1;
          return { id: db.seq.prize, round: Number(trim(row.round)), name: trim(row.name), note: trim(row.note) || null, sort_no: i + 1 };
        });
      }
      for (const r of [1, 2, 3]) {
        db.rounds[r] = { status: 'idle', updated_at: now() };
      }
      return { ok: true, members: db.members.length, prizes: db.prizes.length };
    },

    yep_admin_set_status({ p_pin, p_round, p_status }) {
      if (!pinOk(p_pin)) {
        return err('BAD_PIN');
      }
      const round = Number(p_round);
      const info = db.rounds[round];
      if (!info) {
        return err('ROUND_INVALID');
      }
      const from = info.status;
      if (p_status === from) {
        // only bump updated_at so the LED switches to this round
      } else if (p_status === 'checkin') {
        if ((round !== 1 && round !== 2) || from !== 'idle') {
          return err('BAD_TRANSITION');
        }
        if ([1, 2, 3].some((r) => r !== round && db.rounds[r].status === 'checkin')) {
          return err('OTHER_ROUND_OPEN');
        }
      } else if (p_status === 'idle') {
        if (from !== 'checkin') {
          return err('BAD_TRANSITION');
        }
      } else if (p_status === 'done') {
        if (from !== 'drawn') {
          return err('BAD_TRANSITION');
        }
      } else {
        return err('BAD_TRANSITION');
      }
      db.rounds[round] = { status: p_status, updated_at: now() };
      return roundStats(round);
    },

    yep_admin_draw({ p_pin, p_round, p_source }) {
      if (!pinOk(p_pin)) {
        return err('BAD_PIN');
      }
      const round = Number(p_round);
      const info = db.rounds[round];
      if (!info) {
        return err('ROUND_INVALID');
      }
      if (db.results.some((r) => r.round === round)) {
        return err('ALREADY_DRAWN');
      }
      let source;
      if (round === 1 || round === 2) {
        if (p_source === 'checkin' && info.status === 'checkin') {
          source = 'checkin';
        } else if (p_source === 'all' && (info.status === 'idle' || info.status === 'checkin')) {
          source = 'all';
        } else {
          return err('BAD_TRANSITION');
        }
      } else {
        if (info.status !== 'idle') {
          return err('BAD_TRANSITION');
        }
        source = 'stage';
      }
      const prizes = db.prizes.filter((p) => p.round === round);
      if (!prizes.length) {
        return err('NO_PRIZES');
      }
      let presentOnly = false;
      if (source === 'stage') {
        const present = db.members.filter((m) => !wonEarlier(m.id) && checkedInAnyRound(m.id));
        presentOnly = present.length >= prizes.length;
      }
      const pool = db.members.filter((m) => {
        if (source === 'checkin') {
          return db.checkins.some((c) => c.round === round && c.member_id === m.id);
        }
        if (source === 'all') {
          return true;
        }
        return !wonEarlier(m.id) && (!presentOnly || checkedInAnyRound(m.id));
      });
      if (!pool.length) {
        return err('EMPTY_POOL');
      }
      const people = shuffle(pool);
      const gifts = shuffle(prizes);
      const drawn = Math.min(people.length, gifts.length);
      if (source === 'stage') {
        // The drawn people form the stage queue; the prizes are hidden in numbered eggs.
        for (let i = 0; i < drawn; i++) {
          addResult(round, people[i].id, null, source, i + 1);
        }
        db.eggs = gifts.map((g, i) => ({ slot: i + 1, prize_id: g.id, result_id: null, smashed_at: null }));
      } else {
        for (let i = 0; i < drawn; i++) {
          addResult(round, people[i].id, gifts[i].id, source, i + 1);
        }
      }
      db.rounds[round] = { status: 'drawn', updated_at: now() };
      return { ok: true, round, source, pool: pool.length, prizes: prizes.length, drawn, present_only: presentOnly };
    },

    yep_admin_reveal({ p_pin, p_round, p_result_id }) {
      if (!pinOk(p_pin)) {
        return err('BAD_PIN');
      }
      const round = Number(p_round);
      if (round !== 1 && round !== 2) {
        return err('BAD_TRANSITION'); // round 3 uses yep_admin_smash_egg
      }
      const status = db.rounds[round]?.status;
      if (status !== 'drawn' && status !== 'done') {
        return err('NOT_DRAWN');
      }
      let target;
      if (p_result_id === null || p_result_id === undefined) {
        target = active(round)
          .filter((r) => !r.revealed_at)
          .sort((a, b) => a.slot - b.slot)[0];
        if (!target) {
          return { ok: true, done: true };
        }
      } else {
        target = active(round).find((r) => r.id === Number(p_result_id));
        if (!target) {
          return err('RESULT_INVALID');
        }
      }
      target.revealed_at = target.revealed_at || now();
      return { ok: true, id: target.id };
    },

    yep_admin_reveal_all({ p_pin, p_round }) {
      if (!pinOk(p_pin)) {
        return err('BAD_PIN');
      }
      const round = Number(p_round);
      if (round !== 1 && round !== 2) {
        return err('BAD_TRANSITION');
      }
      const status = db.rounds[round]?.status;
      if (status !== 'drawn' && status !== 'done') {
        return err('NOT_DRAWN');
      }
      const base = now();
      const pending = active(round).filter((r) => !r.revealed_at);
      for (const r of pending) {
        r.revealed_at = new Date(Date.parse(base) + r.slot).toISOString();
      }
      lastTime = Math.max(lastTime, Date.parse(base) + Math.max(0, ...pending.map((r) => r.slot)));
      return { ok: true, count: pending.length };
    },

    yep_admin_smash_egg({ p_pin, p_result_id, p_slot }) {
      if (!pinOk(p_pin)) {
        return err('BAD_PIN');
      }
      if (db.rounds[3].status !== 'drawn') {
        return err('NOT_DRAWN');
      }
      const waiting = active(3)
        .filter((r) => !r.prize_id)
        .sort((a, b) => a.slot - b.slot);
      const person =
        p_result_id === null || p_result_id === undefined
          ? waiting[0]
          : waiting.find((r) => r.id === Number(p_result_id));
      if (!person) {
        return err('RESULT_INVALID');
      }
      const egg = db.eggs.find((e) => e.slot === Number(p_slot) && !e.result_id);
      if (!egg) {
        return err('EGG_TAKEN');
      }
      egg.result_id = person.id;
      egg.smashed_at = now();
      person.prize_id = egg.prize_id;
      person.revealed_at = now();
      db.rounds[3].updated_at = now();
      return { ok: true, id: person.id, slot: egg.slot, prize: prize(egg.prize_id).name };
    },

    yep_admin_replace({ p_pin, p_result_id }) {
      if (!pinOk(p_pin)) {
        return err('BAD_PIN');
      }
      const old = db.results.find((r) => r.id === Number(p_result_id));
      if (!old || old.replaced) {
        return err('RESULT_INVALID');
      }
      if (old.revealed_at) {
        return err('ALREADY_REVEALED');
      }
      const candidates = db.members.filter((m) => {
        if (db.results.some((r) => r.round === old.round && r.member_id === m.id)) {
          return false;
        }
        if (old.source === 'checkin') {
          return db.checkins.some((c) => c.round === old.round && c.member_id === m.id);
        }
        if (old.source === 'all') {
          return true;
        }
        return !wonEarlier(m.id);
      });
      if (!candidates.length) {
        return err('EMPTY_POOL');
      }
      // Round 3 prefers people who checked in at least once.
      const present = old.source === 'stage' ? candidates.filter((m) => checkedInAnyRound(m.id)) : [];
      const pick = shuffle(present.length ? present : candidates)[0];
      old.replaced = true;
      const fresh = addResult(old.round, pick.id, old.prize_id, old.source, old.slot);
      db.rounds[old.round].updated_at = now();
      return { ok: true, id: fresh.id };
    },

    yep_admin_reset({ p_pin, p_round }) {
      if (!pinOk(p_pin)) {
        return err('BAD_PIN');
      }
      const round = Number(p_round);
      if (![1, 2, 3].includes(round)) {
        return err('ROUND_INVALID');
      }
      if (round !== 3 && db.results.some((r) => r.round === 3)) {
        return err('RESET_ROUND3_FIRST');
      }
      if (round === 3) {
        db.eggs = [];
      }
      db.results = db.results.filter((r) => r.round !== round);
      db.checkins = db.checkins.filter((c) => c.round !== round);
      db.rounds[round] = { status: 'idle', updated_at: now() };
      return { ok: true };
    },
  };

  if (data) {
    fns.yep_admin_import({ p_pin: pin, p_members: data.members, p_prizes: data.prizes });
  }

  async function rpc(fn, args = {}) {
    const handler = Object.prototype.hasOwnProperty.call(fns, fn) ? fns[fn] : null;
    if (!handler) {
      throw new Error(`function ${fn} does not exist`);
    }
    return copy(handler(copy(args) || {}));
  }

  return { rpc };
}
