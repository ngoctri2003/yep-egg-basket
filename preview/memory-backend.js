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
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Same checks as yep__check_members: null when valid, else an error object.
function checkMembers(list) {
  if (!Array.isArray(list) || !list.length) {
    return err('INVALID_MEMBERS', []);
  }
  const bad = [];
  list.forEach((row, i) => {
    if (!isObject(row) || !EMAIL.test(trim(row.email).toLowerCase()) || !trim(row.name)) {
      bad.push(i + 1);
    }
  });
  if (bad.length) {
    return err('INVALID_MEMBERS', bad);
  }
  const counts = new Map();
  list.forEach((row) => {
    const email = trim(row.email).toLowerCase();
    counts.set(email, (counts.get(email) || 0) + 1);
  });
  const dup = [...counts].filter(([, n]) => n > 1).map(([email]) => email);
  return dup.length ? err('DUPLICATE_EMAILS', dup) : null;
}

export function createMemoryBackend({ pin, data } = {}) {
  let lastTime = 0;
  // Strictly increasing timestamps so "most recently updated" is never a tie.
  const now = (offsetMs = 0) => {
    lastTime = Math.max(Date.now(), lastTime + 1);
    return new Date(lastTime + offsetMs).toISOString();
  };

  const freshRounds = () => ({
    0: { status: 'idle', updated_at: now() },
    1: { status: 'idle', updated_at: now() },
    2: { status: 'idle', updated_at: now() },
    3: { status: 'idle', updated_at: now() },
  });

  const db = {
    members: [],
    prizes: [],
    rounds: freshRounds(),
    checkins: [], // { member_id, token, created_at }
    entries: [], // { round, member_id, smashed_at }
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
  const winnerOf = (round, memberId) => active(round).find((r) => r.member_id === memberId);
  const entry = (round, memberId) => db.entries.find((e) => e.round === round && e.member_id === memberId);
  const drawnOrDone = (round) => ['drawn', 'done'].includes(db.rounds[round].status);

  function lobby() {
    return { status: db.rounds[0].status, updated_at: db.rounds[0].updated_at, checkins: db.checkins.length };
  }

  function roundStats(round) {
    const list = active(round);
    const first = db.results.find((r) => r.round === round);
    const players = db.entries.filter((e) => e.round === round);
    return {
      round,
      status: db.rounds[round].status,
      updated_at: db.rounds[round].updated_at,
      players: players.length,
      smashed: players.filter((e) => e.smashed_at).length,
      prizes: db.prizes.filter((p) => p.round === round).length,
      winners: list.length,
      revealed: list.filter((r) => r.revealed_at).length,
      source: first ? first.source : null,
    };
  }

  function activeStep() {
    const candidates = [0, 1, 2, 3].filter((r) =>
      r === 0 ? db.rounds[0].status === 'checkin' : db.rounds[r].status !== 'idle',
    );
    candidates.sort((a, b) => (db.rounds[a].updated_at < db.rounds[b].updated_at ? 1 : db.rounds[a].updated_at > db.rounds[b].updated_at ? -1 : b - a));
    return candidates.length ? candidates[0] : null;
  }

  function myView(checkin) {
    const m = member(checkin.member_id);
    let r2Smashed = false;
    const rounds = [1, 2].map((round) => {
      const e = entry(round, m.id);
      const smashed = Boolean(e?.smashed_at);
      const res = winnerOf(round, m.id);
      if (round === 2) {
        r2Smashed = smashed;
      }
      return {
        round,
        status: db.rounds[round].status,
        played: Boolean(e),
        smashed,
        won: smashed ? Boolean(res) : null,
        prize: smashed && res ? prize(res.prize_id).name : null,
      };
    });
    const seat = winnerOf(3, m.id);
    return {
      name: m.name,
      lobby: db.rounds[0].status,
      rounds,
      final: {
        status: db.rounds[3].status,
        in: r2Smashed ? Boolean(seat) : null,
        prize: r2Smashed && seat && seat.prize_id ? prize(seat.prize_id).name : null,
      },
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

  // Final-round queue among round 2 players without a round 2 prize; prizes go into eggs.
  function drawStage() {
    const prizes = db.prizes.filter((p) => p.round === 3);
    if (!prizes.length) {
      return err('NO_PRIZES');
    }
    const pool = db.entries.filter((e) => e.round === 2 && !member(e.member_id)?.no_final && !winnerOf(2, e.member_id));
    if (!pool.length) {
      return err('EMPTY_POOL');
    }
    const people = shuffle(pool).slice(0, prizes.length);
    people.forEach((e, i) => addResult(3, e.member_id, null, 'stage', i + 1));
    db.eggs = shuffle(prizes).map((p, i) => ({ slot: i + 1, prize_id: p.id, result_id: null, smashed_at: null }));
    db.rounds[3].status = 'idle';
    return { ok: true, round: 3, source: 'stage', pool: pool.length, prizes: prizes.length, drawn: people.length };
  }

  const fns = {
    yep_state() {
      const r3Open = db.rounds[3].status !== 'idle';
      const results = db.results
        .filter((r) => !r.replaced && (r.revealed_at || (r.round === 3 && r3Open)))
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
      const eggs = r3Open
        ? [...db.eggs]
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
            })
        : [];
      const stagePrizes = db.prizes
        .filter((p) => p.round === 3)
        .sort((a, b) => a.sort_no - b.sort_no || a.id - b.id)
        .map((p) => ({ name: p.name, taken: db.eggs.some((e) => e.prize_id === p.id && e.result_id) }));
      return {
        now: now(),
        active: activeStep(),
        lobby: lobby(),
        rounds: [1, 2, 3].map(roundStats),
        results,
        eggs,
        stage_prizes: stagePrizes,
      };
    },

    yep_checkin({ p_email }) {
      if (p_email === null || p_email === undefined || String(p_email).length > 254) {
        return err('EMAIL_NOT_FOUND');
      }
      if (db.rounds[0].status !== 'checkin') {
        return err('CHECKIN_CLOSED');
      }
      const m = db.members.find((x) => x.email === trim(p_email).toLowerCase());
      if (!m) {
        return err('EMAIL_NOT_FOUND');
      }
      let c = db.checkins.find((x) => x.member_id === m.id);
      if (!c) {
        c = { member_id: m.id, token: globalThis.crypto.randomUUID(), created_at: now() };
        db.checkins.push(c);
      }
      return { token: c.token, name: m.name };
    },

    yep_my({ p_token }) {
      const c = findCheckin(p_token);
      return c ? myView(c) : err('TOKEN_INVALID');
    },

    yep_smash({ p_token, p_round }) {
      const c = findCheckin(p_token);
      if (!c) {
        return err('TOKEN_INVALID');
      }
      const round = Number(p_round);
      if (round !== 1 && round !== 2) {
        return err('ROUND_INVALID');
      }
      if (!drawnOrDone(round)) {
        return err('NOT_DRAWN');
      }
      const e = entry(round, c.member_id);
      if (!e) {
        return err('NOT_PLAYING');
      }
      e.smashed_at = e.smashed_at || now();
      const res = winnerOf(round, c.member_id);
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
        lobby: lobby(),
        rounds: [1, 2, 3].map(roundStats),
        members: db.members.map(({ id, email, name, team }) => ({
          id,
          email,
          name,
          team,
          checked_in: db.checkins.some((c) => c.member_id === id),
        })),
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
        const bad = checkMembers(p_members);
        if (bad) {
          return bad;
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
        db.entries = [];
        db.checkins = [];
        db.members = p_members.map((row) => {
          db.seq.member += 1;
          return {
            id: db.seq.member,
            email: trim(row.email).toLowerCase(),
            name: trim(row.name),
            team: trim(row.team) || null,
            no_final: row.no_final === true || row.no_final === 'true',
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
      db.rounds = freshRounds();
      return { ok: true, members: db.members.length, prizes: db.prizes.length };
    },

    yep_admin_sync_members({ p_pin, p_members }) {
      if (!pinOk(p_pin)) {
        return err('BAD_PIN');
      }
      const bad = checkMembers(p_members);
      if (bad) {
        return bad;
      }
      const wanted = new Map(
        p_members.map((row) => [trim(row.email).toLowerCase(), { name: trim(row.name), team: trim(row.team) || null }]),
      );
      const blocked = db.members
        .filter((m) => !wanted.has(m.email) && db.results.some((r) => r.member_id === m.id && !r.replaced))
        .map((m) => m.email)
        .sort();
      if (blocked.length) {
        return err('MEMBER_HAS_RESULT', blocked);
      }
      const removedIds = new Set(db.members.filter((m) => !wanted.has(m.email)).map((m) => m.id));
      db.members = db.members.filter((m) => !removedIds.has(m.id));
      db.checkins = db.checkins.filter((c) => !removedIds.has(c.member_id));
      db.entries = db.entries.filter((e) => !removedIds.has(e.member_id));
      db.results = db.results.filter((r) => !removedIds.has(r.member_id));
      let updated = 0;
      let added = 0;
      for (const m of db.members) {
        const row = wanted.get(m.email);
        if (row.name !== m.name || row.team !== m.team) {
          m.name = row.name;
          m.team = row.team;
          updated += 1;
        }
      }
      for (const [email, row] of wanted) {
        if (!db.members.some((m) => m.email === email)) {
          db.seq.member += 1;
          db.members.push({ id: db.seq.member, email, name: row.name, team: row.team, no_final: false });
          added += 1;
        }
      }
      return { ok: true, members: db.members.length, added, updated, removed: removedIds.size };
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
        if (from === 'idle' || (round === 0 && from !== 'checkin')) {
          return err('BAD_TRANSITION');
        }
      } else if (round === 0) {
        const ok = (p_status === 'checkin' && (from === 'idle' || from === 'closed')) || (p_status === 'closed' && from === 'checkin');
        if (!ok) {
          return err('BAD_TRANSITION');
        }
      } else if (p_status === 'drawn') {
        if (round !== 3 || from !== 'idle') {
          return err('BAD_TRANSITION');
        }
        if (!active(3).length) {
          return err('EMPTY_POOL');
        }
      } else if (p_status === 'done') {
        if (from !== 'drawn') {
          return err('BAD_TRANSITION');
        }
      } else {
        return err('BAD_TRANSITION');
      }
      db.rounds[round] = { status: p_status, updated_at: now() };
      return round === 0 ? lobby() : roundStats(round);
    },

    yep_admin_draw({ p_pin, p_round, p_source }) {
      if (!pinOk(p_pin)) {
        return err('BAD_PIN');
      }
      const round = Number(p_round);
      const info = db.rounds[round];
      if (!info || round === 0) {
        return err('ROUND_INVALID');
      }
      if (db.results.some((r) => r.round === round)) {
        return err('ALREADY_DRAWN');
      }
      if (round === 3) {
        if (!drawnOrDone(2)) {
          return err('PREVIOUS_ROUND_FIRST');
        }
        return drawStage();
      }
      if ((p_source !== 'checkin' && p_source !== 'all') || info.status !== 'idle') {
        return err('BAD_TRANSITION');
      }
      if (round === 2 && !drawnOrDone(1)) {
        return err('PREVIOUS_ROUND_FIRST');
      }
      const prizes = db.prizes.filter((p) => p.round === round);
      if (!prizes.length) {
        return err('NO_PRIZES');
      }
      const pool = db.members.filter(
        (m) =>
          (p_source === 'all' || db.checkins.some((c) => c.member_id === m.id)) &&
          (round === 1 || !winnerOf(1, m.id)),
      );
      if (!pool.length) {
        return err('EMPTY_POOL');
      }
      pool.forEach((m) => db.entries.push({ round, member_id: m.id, smashed_at: null }));
      // Round 1 gives out only the prizes beyond what rounds 2 and 3 need, so absent people cost round 1 prizes.
      const later = db.prizes.filter((p) => p.round === 2 || p.round === 3).length;
      const limit = round === 1 ? Math.min(prizes.length, Math.max(0, pool.length - later)) : prizes.length;
      // Round 2 draws members who must win a phone round (no_final) first.
      const shuffled = shuffle(pool);
      const people = round === 2 ? [...shuffled.filter((m) => m.no_final), ...shuffled.filter((m) => !m.no_final)] : shuffled;
      const gifts = shuffle(prizes);
      const drawn = Math.min(people.length, gifts.length, limit);
      for (let i = 0; i < drawn; i++) {
        addResult(round, people[i].id, gifts[i].id, p_source, i + 1);
      }
      db.rounds[round] = { status: 'drawn', updated_at: now() };
      let stage = null;
      if (round === 2) {
        if (db.rounds[0].status === 'checkin') {
          db.rounds[0].status = 'closed';
        }
        if (!db.results.some((r) => r.round === 3)) {
          stage = drawStage();
        }
      }
      return {
        ok: true,
        round,
        source: p_source,
        pool: pool.length,
        prizes: prizes.length,
        drawn,
        final: stage && !stage.error ? stage.drawn : 0,
      };
    },

    yep_admin_reveal({ p_pin, p_round, p_result_id }) {
      if (!pinOk(p_pin)) {
        return err('BAD_PIN');
      }
      const round = Number(p_round);
      if (round !== 1 && round !== 2) {
        return err('BAD_TRANSITION'); // round 3 uses yep_admin_smash_egg
      }
      if (!drawnOrDone(round)) {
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
      if (!drawnOrDone(round)) {
        return err('NOT_DRAWN');
      }
      const base = now();
      const pending = active(round).filter((r) => !r.revealed_at);
      for (const r of pending) {
        r.revealed_at = new Date(Date.parse(base) + r.slot).toISOString();
      }
      lastTime = Math.max(lastTime, Date.parse(base) + Math.max(0, ...pending.map((r) => r.slot)));
      db.entries.filter((e) => e.round === round).forEach((e) => {
        e.smashed_at = e.smashed_at || base;
      });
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
      if (old.round < 3 && db.results.some((r) => r.round === old.round + 1)) {
        return err('NEXT_ROUND_DRAWN');
      }
      const inRound = (round, memberId) => db.results.some((r) => r.round === round && r.member_id === memberId);
      const candidates =
        old.round < 3
          ? db.entries.filter((e) => e.round === old.round && !inRound(old.round, e.member_id))
          : db.entries.filter((e) => e.round === 2 && !winnerOf(2, e.member_id) && !inRound(3, e.member_id));
      if (!candidates.length) {
        return err('EMPTY_POOL');
      }
      const pick = shuffle(candidates)[0];
      old.replaced = true;
      const fresh = addResult(old.round, pick.member_id, old.prize_id, old.source, old.slot);
      db.rounds[old.round].updated_at = now();
      return { ok: true, id: fresh.id };
    },

    yep_admin_reset({ p_pin, p_round }) {
      if (!pinOk(p_pin)) {
        return err('BAD_PIN');
      }
      const round = Number(p_round);
      if (![0, 1, 2, 3].includes(round)) {
        return err('ROUND_INVALID');
      }
      if (round === 0) {
        // Wipes the whole event, even after draws; members and prizes stay.
        db.eggs = [];
        db.results = [];
        db.entries = [];
        db.checkins = [];
      } else {
        db.eggs = []; // every reset of rounds 1-3 also clears the final round
        db.results = db.results.filter((r) => r.round < round);
        db.entries = db.entries.filter((e) => e.round < round);
      }
      for (let r = Math.max(round, 1); r <= 3; r++) {
        db.rounds[r] = { status: 'idle', updated_at: now() };
      }
      // Drawing round 2 closes check-in, so resetting round 0, 1 or 2 reopens it.
      if (round <= 2) {
        db.rounds[0] = { status: 'checkin', updated_at: now() };
      }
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
