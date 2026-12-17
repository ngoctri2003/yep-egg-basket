// Database rule tests. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createDb } from './db.mjs';
import { createMemoryBackend } from '../preview/memory-backend.js';

// YEP_TEST_BACKEND=memory runs the same rules against the in-browser preview backend.
const BACKEND = process.env.YEP_TEST_BACKEND || 'pglite';
const PIN = 'test-pin-123456';
const SAMPLE = JSON.parse(await readFile(new URL('./sample-data.json', import.meta.url), 'utf8'));

async function setup() {
  if (BACKEND === 'memory') {
    return { db: null, ...createMemoryBackend({ pin: PIN, data: SAMPLE }) };
  }
  return createDb({ pin: PIN, seed: true });
}

async function checkinMany(rpc, round, from, to) {
  const tokens = [];
  for (let i = from; i <= to; i++) {
    const email = `member${String(i).padStart(2, '0')}@example.com`;
    const res = await rpc('yep_checkin', { p_round: round, p_email: email });
    assert.ok(res.token, `check-in failed for ${email}: ${JSON.stringify(res)}`);
    tokens.push(res.token);
  }
  return tokens;
}

test('anon cannot read tables directly', { skip: BACKEND === 'memory' }, async () => {
  const { db } = await setup();
  await assert.rejects(db.query('select * from yep_members'), /permission denied/);
  await assert.rejects(db.query('select * from yep_config'), /permission denied/);
  await assert.rejects(db.query("select yep_set_pin('aaaaaaaaaaaa')"), /permission denied/);
});

test('admin functions reject a wrong PIN', async () => {
  const { rpc } = await setup();
  assert.deepEqual(await rpc('yep_admin_overview', { p_pin: 'wrong' }), { error: 'BAD_PIN' });
  assert.deepEqual(await rpc('yep_admin_draw', { p_pin: 'wrong', p_round: 1, p_source: 'all' }), {
    error: 'BAD_PIN',
  });
});

test('public state never exposes emails, and egg contents stay hidden', async () => {
  const { rpc } = await setup();
  await rpc('yep_admin_draw', { p_pin: PIN, p_round: 3, p_source: 'stage' });
  const state = await rpc('yep_state');
  assert.doesNotMatch(JSON.stringify(state), /@example\.com/);
  assert.equal(state.results.length, 8);
  assert.ok(state.results.every((r) => r.prize === null), 'nobody has a prize before smashing');
  assert.equal(state.eggs.length, 8);
  assert.ok(state.eggs.every((e) => !e.smashed && e.prize === null && e.name === null));
  assert.equal(state.stage_prizes.length, 8);
  assert.ok(state.stage_prizes.every((p) => p.taken === false));
  const overview = await rpc('yep_admin_overview', { p_pin: PIN });
  assert.ok(overview.eggs.every((e) => !('prize' in e)), 'operator does not see egg contents either');
});

test('check-in validates round state and email', async () => {
  const { rpc } = await setup();
  assert.deepEqual(await rpc('yep_checkin', { p_round: 1, p_email: 'member01@example.com' }), {
    error: 'ROUND_NOT_OPEN',
  });
  await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 1, p_status: 'checkin' });
  assert.deepEqual(await rpc('yep_checkin', { p_round: 1, p_email: 'nobody@example.com' }), {
    error: 'EMAIL_NOT_FOUND',
  });
  const a = await rpc('yep_checkin', { p_round: 1, p_email: '  MEMBER01@example.com ' });
  const b = await rpc('yep_checkin', { p_round: 1, p_email: 'member01@example.com' });
  assert.equal(a.token, b.token, 'same email keeps the same token');
  assert.deepEqual(await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 2, p_status: 'checkin' }), {
    error: 'OTHER_ROUND_OPEN',
  });
});

test('round 1 phone flow: draw from check-ins, prize hidden until smash', async () => {
  const { rpc } = await setup();
  await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 1, p_status: 'checkin' });
  const tokens = await checkinMany(rpc, 1, 1, 40);

  const before = await rpc('yep_my', { p_token: tokens[0] });
  assert.equal(before.status, 'checkin');
  assert.equal(before.won, null);

  const draw = await rpc('yep_admin_draw', { p_pin: PIN, p_round: 1, p_source: 'checkin' });
  assert.equal(draw.drawn, 15);
  assert.equal(draw.pool, 40);
  assert.deepEqual(await rpc('yep_admin_draw', { p_pin: PIN, p_round: 1, p_source: 'checkin' }), {
    error: 'ALREADY_DRAWN',
  });
  assert.deepEqual(await rpc('yep_checkin', { p_round: 1, p_email: 'member50@example.com' }), {
    error: 'ROUND_NOT_OPEN',
  });

  const overview = await rpc('yep_admin_overview', { p_pin: PIN });
  const r1 = overview.results.filter((r) => r.round === 1);
  assert.equal(new Set(r1.map((r) => r.member_id)).size, 15, 'no member wins twice in a round');
  assert.equal(new Set(r1.map((r) => r.prize_id)).size, 15, 'each prize given once');
  const checkedIn = new Set(Array.from({ length: 40 }, (_, i) => `member${String(i + 1).padStart(2, '0')}@example.com`));
  assert.ok(r1.every((r) => checkedIn.has(r.email)), 'winners come from check-ins only');

  // Nothing revealed on the LED yet.
  let state = await rpc('yep_state');
  assert.equal(state.results.filter((r) => r.round === 1).length, 0);

  // Every phone smashes: winners get a prize, others get won=false.
  let winners = 0;
  for (const token of tokens) {
    const my = await rpc('yep_smash', { p_token: token });
    assert.equal(my.smashed, true);
    if (my.won) {
      winners += 1;
      assert.ok(my.prize);
    } else {
      assert.equal(my.won, false);
      assert.equal(my.prize, null);
    }
  }
  assert.equal(winners, 15);
  state = await rpc('yep_state');
  assert.equal(state.results.filter((r) => r.round === 1 && r.prize).length, 15);
});

test('backup mode draws from all members without phones', async () => {
  const { rpc } = await setup();
  const draw = await rpc('yep_admin_draw', { p_pin: PIN, p_round: 2, p_source: 'all' });
  assert.equal(draw.drawn, 15);
  assert.equal(draw.pool, 70);
  const next = await rpc('yep_admin_reveal', { p_pin: PIN, p_round: 2, p_result_id: null });
  assert.ok(next.id);
  let state = await rpc('yep_state');
  assert.equal(state.results.filter((r) => r.round === 2).length, 1);
  const all = await rpc('yep_admin_reveal_all', { p_pin: PIN, p_round: 2 });
  assert.equal(all.count, 14);
  state = await rpc('yep_state');
  assert.equal(state.results.filter((r) => r.round === 2).length, 15);
});

test('members may win in both round 1 and round 2', async () => {
  const { rpc } = await setup();
  // Only 15 people check in to both rounds, so every one of them must win twice.
  await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 1, p_status: 'checkin' });
  await checkinMany(rpc, 1, 1, 15);
  await rpc('yep_admin_draw', { p_pin: PIN, p_round: 1, p_source: 'checkin' });
  await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 2, p_status: 'checkin' });
  await checkinMany(rpc, 2, 1, 15);
  const draw = await rpc('yep_admin_draw', { p_pin: PIN, p_round: 2, p_source: 'checkin' });
  assert.equal(draw.drawn, 15);
});

test('round 3 draws only people without a prize in rounds 1-2, preferring those present', async () => {
  const { rpc } = await setup();
  // 40 people present and at most 30 earlier winners leaves at least 10 present non-winners.
  await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 1, p_status: 'checkin' });
  await checkinMany(rpc, 1, 1, 40);
  await rpc('yep_admin_draw', { p_pin: PIN, p_round: 1, p_source: 'checkin' });
  await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 2, p_status: 'checkin' });
  await checkinMany(rpc, 2, 1, 40);
  await rpc('yep_admin_draw', { p_pin: PIN, p_round: 2, p_source: 'checkin' });

  const draw = await rpc('yep_admin_draw', { p_pin: PIN, p_round: 3, p_source: 'stage' });
  assert.equal(draw.drawn, 8);
  assert.equal(draw.present_only, true);

  const overview = await rpc('yep_admin_overview', { p_pin: PIN });
  const earlier = new Set(overview.results.filter((r) => r.round < 3).map((r) => r.member_id));
  const r3 = overview.results.filter((r) => r.round === 3);
  assert.ok(r3.every((r) => !earlier.has(r.member_id)), 'round 3 excludes earlier winners');
  const present = new Set(Array.from({ length: 40 }, (_, i) => `member${String(i + 1).padStart(2, '0')}@example.com`));
  assert.ok(r3.every((r) => present.has(r.email)), 'round 3 prefers people who checked in');
  assert.deepEqual(
    r3.map((r) => r.slot).sort((a, b) => a - b),
    [1, 2, 3, 4, 5, 6, 7, 8],
  );
});

test('round 3: whoever smashes an egg gets the prize hidden in it', async () => {
  const { rpc } = await setup();
  await rpc('yep_admin_draw', { p_pin: PIN, p_round: 3, p_source: 'stage' });
  assert.deepEqual(await rpc('yep_admin_reveal', { p_pin: PIN, p_round: 3, p_result_id: null }), {
    error: 'BAD_TRANSITION',
  });
  let overview = await rpc('yep_admin_overview', { p_pin: PIN });
  const queue = overview.results.filter((r) => r.round === 3).sort((a, b) => a.slot - b.slot);

  // First in the queue smashes egg 5.
  const first = await rpc('yep_admin_smash_egg', { p_pin: PIN, p_result_id: null, p_slot: 5 });
  assert.equal(first.id, queue[0].id);
  assert.ok(first.prize);
  let state = await rpc('yep_state');
  const egg5 = state.eggs.find((e) => e.slot === 5);
  assert.equal(egg5.smashed, true);
  assert.equal(egg5.prize, first.prize);
  assert.equal(egg5.name, queue[0].name);
  assert.ok(state.eggs.filter((e) => e.slot !== 5).every((e) => e.prize === null), 'other eggs stay hidden');
  assert.equal(state.stage_prizes.filter((p) => p.taken).length, 1);
  assert.equal(state.results.find((r) => r.id === queue[0].id).prize, first.prize);

  // The same egg cannot be smashed twice, and a person cannot smash a second egg.
  assert.deepEqual(await rpc('yep_admin_smash_egg', { p_pin: PIN, p_result_id: null, p_slot: 5 }), {
    error: 'EGG_TAKEN',
  });
  assert.deepEqual(await rpc('yep_admin_smash_egg', { p_pin: PIN, p_result_id: queue[0].id, p_slot: 1 }), {
    error: 'RESULT_INVALID',
  });

  // A chosen person (not the next in line) can also smash.
  const pick = await rpc('yep_admin_smash_egg', { p_pin: PIN, p_result_id: queue[3].id, p_slot: 2 });
  assert.equal(pick.id, queue[3].id);

  // Everyone else smashes the remaining eggs: every prize goes to exactly one person.
  for (const slot of [1, 3, 4, 6, 7, 8]) {
    const res = await rpc('yep_admin_smash_egg', { p_pin: PIN, p_result_id: null, p_slot: slot });
    assert.ok(res.id, JSON.stringify(res));
  }
  overview = await rpc('yep_admin_overview', { p_pin: PIN });
  const won = overview.results.filter((r) => r.round === 3 && !r.replaced);
  const prizes3 = overview.prizes.filter((p) => p.round === 3).map((p) => p.id).sort((a, b) => a - b);
  assert.deepEqual(won.map((r) => r.prize_id).sort((a, b) => a - b), prizes3);
  assert.equal(new Set(won.map((r) => r.member_id)).size, 8);
  state = await rpc('yep_state');
  assert.ok(state.eggs.every((e) => e.smashed && e.prize && e.name));
  assert.ok(state.stage_prizes.every((p) => p.taken));
});

test('replacing an absent person keeps the queue position, before they smash', async () => {
  const { rpc } = await setup();
  await rpc('yep_admin_draw', { p_pin: PIN, p_round: 3, p_source: 'stage' });
  let overview = await rpc('yep_admin_overview', { p_pin: PIN });
  const old = overview.results.find((r) => r.round === 3 && r.slot === 2);
  const rep = await rpc('yep_admin_replace', { p_pin: PIN, p_result_id: old.id });
  assert.ok(rep.id);
  overview = await rpc('yep_admin_overview', { p_pin: PIN });
  const fresh = overview.results.find((r) => r.id === rep.id);
  assert.equal(fresh.prize_id, null);
  assert.equal(fresh.slot, 2);
  assert.notEqual(fresh.member_id, old.member_id);
  assert.equal(overview.results.find((r) => r.id === old.id).replaced, true);

  await rpc('yep_admin_smash_egg', { p_pin: PIN, p_result_id: rep.id, p_slot: 4 });
  assert.deepEqual(await rpc('yep_admin_replace', { p_pin: PIN, p_result_id: rep.id }), {
    error: 'ALREADY_REVEALED',
  });
});

test('replacing an absent winner in rounds 1-2 keeps prize and slot', async () => {
  const { rpc } = await setup();
  await rpc('yep_admin_draw', { p_pin: PIN, p_round: 1, p_source: 'all' });
  let overview = await rpc('yep_admin_overview', { p_pin: PIN });
  const old = overview.results.find((r) => r.round === 1 && r.slot === 2);
  const rep = await rpc('yep_admin_replace', { p_pin: PIN, p_result_id: old.id });
  overview = await rpc('yep_admin_overview', { p_pin: PIN });
  const fresh = overview.results.find((r) => r.id === rep.id);
  assert.equal(fresh.prize_id, old.prize_id);
  assert.equal(fresh.slot, 2);
  assert.notEqual(fresh.member_id, old.member_id);
});

test('reset order and import guard', async () => {
  const { rpc } = await setup();
  await rpc('yep_admin_draw', { p_pin: PIN, p_round: 1, p_source: 'all' });
  await rpc('yep_admin_draw', { p_pin: PIN, p_round: 3, p_source: 'stage' });
  assert.deepEqual(await rpc('yep_admin_reset', { p_pin: PIN, p_round: 1 }), { error: 'RESET_ROUND3_FIRST' });
  assert.deepEqual(
    await rpc('yep_admin_import', { p_pin: PIN, p_members: null, p_prizes: [{ round: 1, name: 'x' }] }),
    { error: 'HAS_RESULTS' },
  );
  assert.deepEqual(await rpc('yep_admin_reset', { p_pin: PIN, p_round: 3 }), { ok: true });
  assert.deepEqual(await rpc('yep_admin_reset', { p_pin: PIN, p_round: 1 }), { ok: true });
  const state = await rpc('yep_state');
  assert.ok(state.rounds.every((r) => r.status === 'idle' && r.winners === 0));
});

test('import validates rows and duplicates', async () => {
  const { rpc } = await setup();
  const bad = await rpc('yep_admin_import', {
    p_pin: PIN,
    p_members: [{ email: 'ok@example.com', name: 'A' }, { email: 'not-an-email', name: 'B' }],
    p_prizes: null,
  });
  assert.equal(bad.error, 'INVALID_MEMBERS');
  assert.deepEqual(bad.detail, [2]);
  const dup = await rpc('yep_admin_import', {
    p_pin: PIN,
    p_members: [{ email: 'a@example.com', name: 'A' }, { email: 'A@example.com ', name: 'B' }],
    p_prizes: null,
  });
  assert.equal(dup.error, 'DUPLICATE_EMAILS');
  const ok = await rpc('yep_admin_import', {
    p_pin: PIN,
    p_members: [{ email: 'a@example.com', name: 'A', team: 'Dev' }],
    p_prizes: [{ round: 3, name: 'Spa' }],
  });
  assert.deepEqual(ok, { ok: true, members: 1, prizes: 1 });
});

test('pool smaller than prizes draws as many as possible', async () => {
  const { rpc } = await setup();
  await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 1, p_status: 'checkin' });
  await checkinMany(rpc, 1, 1, 5);
  const draw = await rpc('yep_admin_draw', { p_pin: PIN, p_round: 1, p_source: 'checkin' });
  assert.equal(draw.drawn, 5);
  assert.equal(draw.prizes, 15);
});
