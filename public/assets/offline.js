// Offline backup draw, run on the operator laptop when the server cannot be reached.
// Uses the member and prize lists cached from the last successful overview.
// Results live in localStorage on this laptop only and are exported with the CSV.
import { store } from './api.js';

const STORE_KEY = 'yep.offline';
const ID_BASE = 1_000_000; // keeps local ids apart from server ids
const OFFLINE_LOBBY = { status: 'closed', updated_at: 0, checkins: 0 }; // phones are not used offline

function randomInt(maxExclusive) {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
  do {
    crypto.getRandomValues(buf);
  } while (buf[0] >= limit);
  return buf[0] % maxExclusive;
}

export function shuffle(items) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export class OfflineEngine {
  constructor(cache) {
    this.members = cache.members;
    this.prizes = cache.prizes;
    this.serverResults = (cache.results || []).filter((r) => !r.replaced);
    const saved = store.getJson(STORE_KEY);
    this.data = saved || {
      rounds: { 1: 'idle', 2: 'idle', 3: 'idle' },
      updated: { 1: 0, 2: 0, 3: 0 },
      results: [],
      eggs: [],
      nextId: ID_BASE,
    };
    this.data.eggs = this.data.eggs || [];
  }

  save() {
    store.setJson(STORE_KEY, this.data);
  }

  touch(round) {
    this.data.updated[round] = Date.now();
  }

  member(id) {
    return this.members.find((m) => m.id === id);
  }

  prize(id) {
    return this.prizes.find((p) => p.id === id);
  }

  active(round) {
    return this.data.results.filter((r) => r.round === round && !r.replaced);
  }

  // Members who already hold a prize in a round before `round`, on the server or offline.
  // A prize winner does not play the later rounds.
  earlierWinners(round) {
    const ids = new Set(this.serverResults.filter((r) => r.round < round).map((r) => r.member_id));
    this.data.results.filter((r) => r.round < round && !r.replaced).forEach((r) => ids.add(r.member_id));
    return ids;
  }

  candidates(round) {
    const taken = new Set(this.data.results.filter((r) => r.round === round).map((r) => r.member_id));
    const earlier = this.earlierWinners(round);
    return this.members.filter((m) => !taken.has(m.id) && !earlier.has(m.id));
  }

  draw(round) {
    // A round already drawn on the server (or here) must not be drawn twice.
    if (this.data.results.some((r) => r.round === round) || this.serverResults.some((r) => r.round === round)) {
      return { error: 'ALREADY_DRAWN' };
    }
    const prizes = shuffle(this.prizes.filter((p) => p.round === round));
    if (!prizes.length) {
      return { error: 'NO_PRIZES' };
    }
    const pool = shuffle(this.candidates(round));
    if (!pool.length) {
      return { error: 'EMPTY_POOL' };
    }
    const n = Math.min(prizes.length, pool.length);
    const now = new Date().toISOString();
    const stage = round === 3;
    for (let i = 0; i < n; i++) {
      this.data.results.push({
        id: this.data.nextId++,
        round,
        slot: i + 1,
        member_id: pool[i].id,
        // Round 3: the stage queue gets prizes from the eggs they smash.
        prize_id: stage ? null : prizes[i].id,
        source: 'offline',
        revealed_at: null,
        replaced: false,
        created_at: now,
      });
    }
    if (stage) {
      this.data.eggs = prizes.map((p, i) => ({ slot: i + 1, prize_id: p.id, result_id: null }));
    }
    this.data.rounds[round] = 'drawn';
    this.touch(round);
    this.save();
    return { ok: true, drawn: n, prizes: prizes.length, pool: pool.length };
  }

  reveal(round, id) {
    const list = this.active(round).filter((r) => !r.revealed_at).sort((a, b) => a.slot - b.slot);
    const target = id ? list.find((r) => r.id === id) : list[0];
    if (target) {
      target.revealed_at = new Date().toISOString();
      this.touch(round);
      this.save();
    }
    return { ok: true };
  }

  // Round 3: the next person in the queue (or resultId) smashes egg `slot` and gets its prize.
  smashEgg(slot, resultId = null) {
    if (this.data.rounds[3] !== 'drawn') {
      return { error: 'NOT_DRAWN' };
    }
    const waiting = this.active(3)
      .filter((r) => !r.prize_id)
      .sort((a, b) => a.slot - b.slot);
    const person = resultId ? waiting.find((r) => r.id === resultId) : waiting[0];
    if (!person) {
      return { error: 'RESULT_INVALID' };
    }
    const egg = this.data.eggs.find((e) => e.slot === slot && !e.result_id);
    if (!egg) {
      return { error: 'EGG_TAKEN' };
    }
    egg.result_id = person.id;
    person.prize_id = egg.prize_id;
    person.revealed_at = new Date().toISOString();
    this.touch(3);
    this.save();
    return { ok: true, id: person.id };
  }

  revealAll(round) {
    const base = Date.now();
    this.active(round)
      .filter((r) => !r.revealed_at)
      .sort((a, b) => a.slot - b.slot)
      .forEach((r) => {
        r.revealed_at = new Date(base + r.slot).toISOString();
      });
    this.touch(round);
    this.save();
    return { ok: true };
  }

  replace(id) {
    const old = this.data.results.find((r) => r.id === id && !r.replaced);
    if (!old) {
      return { error: 'RESULT_INVALID' };
    }
    if (old.revealed_at) {
      return { error: 'ALREADY_REVEALED' };
    }
    const pool = shuffle(this.candidates(old.round));
    if (!pool.length) {
      return { error: 'EMPTY_POOL' };
    }
    old.replaced = true;
    this.data.results.push({ ...old, id: this.data.nextId++, member_id: pool[0].id, replaced: false });
    this.touch(old.round);
    this.save();
    return { ok: true };
  }

  setStatus(round, status) {
    this.data.rounds[round] = status;
    this.touch(round);
    this.save();
    return { ok: true };
  }

  // Clears a round and every later round, like yep_admin_reset.
  reset(round) {
    this.data.eggs = [];
    this.data.results = this.data.results.filter((r) => r.round < round);
    for (let r = round; r <= 3; r++) {
      this.data.rounds[r] = 'idle';
      this.touch(r);
    }
    this.save();
    return { ok: true };
  }

  roundStats(round) {
    const active = this.active(round);
    return {
      round,
      status: this.data.rounds[round],
      updated_at: this.data.updated[round],
      players: 0,
      smashed: 0,
      prizes: this.prizes.filter((p) => p.round === round).length,
      winners: active.length,
      revealed: active.filter((r) => r.revealed_at).length,
      source: active.length ? 'offline' : null,
    };
  }

  // Same shape as yep_admin_overview.
  overview() {
    return {
      lobby: OFFLINE_LOBBY,
      rounds: [1, 2, 3].map((r) => this.roundStats(r)),
      members: this.members,
      prizes: this.prizes,
      results: this.data.results.map((r) => {
        const m = this.member(r.member_id) || {};
        const p = this.prize(r.prize_id) || {};
        return { ...r, name: m.name, email: m.email, team: m.team, prize: p.name ?? null };
      }),
      eggs: this.data.eggs.map((e) => ({ slot: e.slot, smashed: Boolean(e.result_id), result_id: e.result_id })),
    };
  }

  // Same shape as yep_state (no emails).
  publicState() {
    const rounds = [1, 2, 3].map((r) => this.roundStats(r));
    const activeRound = rounds
      .filter((r) => r.status !== 'idle')
      .sort((a, b) => b.updated_at - a.updated_at)[0];
    const results = this.data.results
      .filter((r) => !r.replaced && (r.revealed_at || r.round === 3))
      .sort((a, b) => a.round - b.round || String(a.revealed_at || '~').localeCompare(String(b.revealed_at || '~')) || a.slot - b.slot)
      .map((r) => {
        const m = this.member(r.member_id) || {};
        const p = this.prize(r.prize_id) || {};
        return {
          id: r.id,
          round: r.round,
          slot: r.slot,
          name: m.name,
          team: m.team,
          prize: r.revealed_at ? p.name ?? null : null,
          revealed_at: r.revealed_at,
        };
      });
    const eggs = this.data.eggs.map((e) => {
      const res = e.result_id ? this.data.results.find((r) => r.id === e.result_id) : null;
      return {
        slot: e.slot,
        smashed: Boolean(e.result_id),
        prize: e.result_id ? (this.prize(e.prize_id) || {}).name : null,
        result_id: e.result_id,
        name: res ? (this.member(res.member_id) || {}).name : null,
      };
    });
    const stagePrizes = this.prizes
      .filter((p) => p.round === 3)
      .map((p) => ({ name: p.name, taken: this.data.eggs.some((e) => e.prize_id === p.id && e.result_id) }));
    return {
      active: activeRound ? activeRound.round : null,
      lobby: OFFLINE_LOBBY,
      rounds,
      results,
      eggs,
      stage_prizes: stagePrizes,
    };
  }

  clear() {
    store.remove(STORE_KEY);
    this.data = { rounds: { 1: 'idle', 2: 'idle', 3: 'idle' }, updated: { 1: 0, 2: 0, 3: 0 }, results: [], eggs: [], nextId: ID_BASE };
  }
}
