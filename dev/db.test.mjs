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
const email = (i) => `member${String(i).padStart(2, '0')}@example.com`;

async function setup() {
  if (BACKEND === 'memory') {
    return { db: null, ...createMemoryBackend({ pin: PIN, data: SAMPLE }) };
  }
  return createDb({ pin: PIN, seed: true });
}

async function checkinMany(rpc, from, to) {
  const tokens = [];
  for (let i = from; i <= to; i++) {
    const res = await rpc('yep_checkin', { p_email: email(i) });
    assert.ok(res.token, `check-in failed for ${email(i)}: ${JSON.stringify(res)}`);
    tokens.push(res.token);
  }
  return tokens;
}

// Opens check-in, checks in members 1..n and draws rounds 1 and 2 from the phones.
async function playRounds(rpc, n) {
  await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 0, p_status: 'checkin' });
  const tokens = await checkinMany(rpc, 1, n);
  const r1 = await rpc('yep_admin_draw', { p_pin: PIN, p_round: 1, p_source: 'checkin' });
  const r2 = await rpc('yep_admin_draw', { p_pin: PIN, p_round: 2, p_source: 'checkin' });
  return { tokens, r1, r2 };
}

test('anon cannot read tables directly', { skip: BACKEND === 'memory' }, async () => {
  const { db } = await setup();
  await assert.rejects(db.query('select * from yep_members'), /permission denied/);
  await assert.rejects(db.query('select * from yep_entries'), /permission denied/);
  await assert.rejects(db.query('select * from yep_config'), /permission denied/);
  await assert.rejects(db.query("select yep_set_pin('aaaaaaaaaaaa')"), /permission denied/);
  await assert.rejects(db.query('select yep__draw_stage()'), /permission denied/);
});

test('admin functions reject a wrong PIN', async () => {
  const { rpc } = await setup();
  assert.deepEqual(await rpc('yep_admin_overview', { p_pin: 'wrong' }), { error: 'BAD_PIN' });
  assert.deepEqual(await rpc('yep_admin_draw', { p_pin: 'wrong', p_round: 1, p_source: 'all' }), {
    error: 'BAD_PIN',
  });
  assert.deepEqual(await rpc('yep_admin_sync_members', { p_pin: 'wrong', p_members: [] }), { error: 'BAD_PIN' });
});

test('one check-in for the whole event', async () => {
  const { rpc } = await setup();
  assert.deepEqual(await rpc('yep_checkin', { p_email: email(1) }), { error: 'CHECKIN_CLOSED' });
  await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 0, p_status: 'checkin' });
  assert.deepEqual(await rpc('yep_checkin', { p_email: 'nobody@example.com' }), { error: 'EMAIL_NOT_FOUND' });
  const a = await rpc('yep_checkin', { p_email: `  ${email(1).toUpperCase()} ` });
  const b = await rpc('yep_checkin', { p_email: email(1) });
  assert.equal(a.token, b.token, 'same email keeps the same token');
  let state = await rpc('yep_state');
  assert.equal(state.active, 0, 'LED shows check-in');
  assert.equal(state.lobby.status, 'checkin');
  assert.equal(state.lobby.checkins, 1);

  const my = await rpc('yep_my', { p_token: a.token });
  assert.equal(my.lobby, 'checkin');
  assert.deepEqual(
    my.rounds.map((r) => [r.round, r.played, r.smashed, r.won]),
    [
      [1, false, false, null],
      [2, false, false, null],
    ],
  );

  // Pause and reopen.
  await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 0, p_status: 'closed' });
  assert.deepEqual(await rpc('yep_checkin', { p_email: email(2) }), { error: 'CHECKIN_CLOSED' });
  state = await rpc('yep_state');
  assert.equal(state.active, null, 'closed check-in is not shown on the LED');
  await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 0, p_status: 'checkin' });
  assert.ok((await rpc('yep_checkin', { p_email: email(2) })).token);
});

test('38 people: 15 win round 1, the other 23 play round 2, 15 win, the last 8 reach the final', async () => {
  const { rpc } = await setup();
  await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 0, p_status: 'checkin' });
  const tokens = await checkinMany(rpc, 1, 38);

  assert.deepEqual(await rpc('yep_admin_draw', { p_pin: PIN, p_round: 2, p_source: 'checkin' }), {
    error: 'PREVIOUS_ROUND_FIRST',
  });
  const r1 = await rpc('yep_admin_draw', { p_pin: PIN, p_round: 1, p_source: 'checkin' });
  assert.equal(r1.pool, 38);
  assert.equal(r1.drawn, 15);
  assert.deepEqual(await rpc('yep_admin_draw', { p_pin: PIN, p_round: 1, p_source: 'checkin' }), {
    error: 'ALREADY_DRAWN',
  });
  let state = await rpc('yep_state');
  assert.equal(state.active, 1);
  assert.equal(state.results.length, 0, 'nothing revealed before smashing');

  // Every phone smashes round 1.
  const r1Winners = new Set();
  for (const [i, token] of tokens.entries()) {
    const before = await rpc('yep_my', { p_token: token });
    assert.equal(before.rounds[0].played, true);
    assert.equal(before.rounds[0].won, null, 'result hidden until smash');
    const my = await rpc('yep_smash', { p_token: token, p_round: 1 });
    assert.equal(my.rounds[0].smashed, true);
    if (my.rounds[0].won) {
      assert.ok(my.rounds[0].prize);
      r1Winners.add(i);
    } else {
      assert.equal(my.rounds[0].won, false);
      assert.equal(my.rounds[0].prize, null);
    }
  }
  assert.equal(r1Winners.size, 15);
  state = await rpc('yep_state');
  assert.equal(state.results.filter((r) => r.round === 1 && r.prize).length, 15);

  // Round 2: only the 23 without a prize play; check-in closes; the final queue is drawn.
  const r2 = await rpc('yep_admin_draw', { p_pin: PIN, p_round: 2, p_source: 'checkin' });
  assert.equal(r2.pool, 23);
  assert.equal(r2.drawn, 15);
  assert.equal(r2.final, 8);
  state = await rpc('yep_state');
  assert.equal(state.lobby.status, 'closed');
  assert.equal(state.active, 2);
  assert.equal(state.results.filter((r) => r.round === 3).length, 0, 'final queue stays hidden until opened');
  assert.equal(state.eggs.length, 0);
  assert.deepEqual(await rpc('yep_checkin', { p_email: email(60) }), { error: 'CHECKIN_CLOSED' });

  let finalists = 0;
  for (const [i, token] of tokens.entries()) {
    if (r1Winners.has(i)) {
      assert.deepEqual(await rpc('yep_smash', { p_token: token, p_round: 2 }), { error: 'NOT_PLAYING' });
      const my = await rpc('yep_my', { p_token: token });
      assert.equal(my.rounds[1].played, false);
      assert.ok(my.rounds[0].prize, 'round 1 winners keep seeing their prize');
      continue;
    }
    const before = await rpc('yep_my', { p_token: token });
    assert.equal(before.final.in, null, 'final seat hidden until the round 2 egg is smashed');
    const my = await rpc('yep_smash', { p_token: token, p_round: 2 });
    if (my.rounds[1].won) {
      assert.equal(my.final.in, false);
    } else {
      assert.equal(my.final.in, true, 'with 38 people every round 2 loser reaches the final');
      assert.equal(my.final.prize, null);
      finalists += 1;
    }
  }
  assert.equal(finalists, 8);

  // The operator opens the final on the LED.
  await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 3, p_status: 'drawn' });
  state = await rpc('yep_state');
  assert.equal(state.active, 3);
  assert.equal(state.results.filter((r) => r.round === 3).length, 8);
  assert.equal(state.eggs.length, 8);
  assert.doesNotMatch(JSON.stringify(state), /@example\.com/, 'public state never exposes emails');

  const overview = await rpc('yep_admin_overview', { p_pin: PIN });
  const byRound = (n) => overview.results.filter((r) => r.round === n && !r.replaced);
  const all = [...byRound(1), ...byRound(2), ...byRound(3)].map((r) => r.member_id);
  assert.equal(new Set(all).size, 38, 'nobody appears twice across the three rounds');
  assert.ok(overview.eggs.every((e) => !('prize' in e)), 'operator does not see egg contents either');
});

test('more than 8 left after round 2: 8 go to the final, the rest get better luck next time', async () => {
  const { rpc } = await setup();
  const { tokens, r2 } = await playRounds(rpc, 45);
  assert.equal(r2.pool, 30);
  assert.equal(r2.final, 8);
  let inFinal = 0;
  let out = 0;
  for (const token of tokens) {
    const my = await rpc('yep_my', { p_token: token });
    if (!my.rounds[1].played) {
      continue;
    }
    const after = await rpc('yep_smash', { p_token: token, p_round: 2 });
    if (after.rounds[1].won) {
      continue;
    }
    if (after.final.in) inFinal += 1;
    else out += 1;
  }
  assert.equal(inFinal, 8);
  assert.equal(out, 7);
});

test('fewer people than prizes: round 1 gives up the missing prizes, rounds 2 and 3 stay whole', async () => {
  const { rpc } = await setup();
  const { r1, r2 } = await playRounds(rpc, 36);
  assert.equal(r1.pool, 36);
  assert.equal(r1.drawn, 13, '2 people missing: 2 round 1 prizes less');
  assert.equal(r2.pool, 23);
  assert.equal(r2.drawn, 15);
  assert.equal(r2.final, 8);
  await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 3, p_status: 'drawn' });
  const state = await rpc('yep_state');
  assert.equal(state.results.filter((r) => r.round === 3).length, 8);
  assert.equal(state.eggs.length, 8);
});

test('with 35 people round 1 has 12 prizes and everyone still wins something', async () => {
  const { rpc } = await setup();
  const { r1, r2 } = await playRounds(rpc, 35);
  assert.equal(r1.drawn, 12);
  assert.equal(r2.pool, 23);
  assert.equal(r2.final, 8);
});

test('a member flagged no_final always wins round 1 or 2 and never reaches the final', async () => {
  const members = SAMPLE.members.slice(0, 38).map((m, i) => ({ ...m, no_final: i === 2 }));
  for (let run = 0; run < 25; run++) {
    const { rpc } = await setup();
    await rpc('yep_admin_reset', { p_pin: PIN, p_round: 0 });
    const imported = await rpc('yep_admin_import', { p_pin: PIN, p_members: members, p_prizes: SAMPLE.prizes });
    assert.equal(imported.ok, true);
    await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 0, p_status: 'checkin' });
    const tokens = await checkinMany(rpc, 1, 38);
    await rpc('yep_admin_draw', { p_pin: PIN, p_round: 1, p_source: 'checkin' });
    await rpc('yep_admin_draw', { p_pin: PIN, p_round: 2, p_source: 'checkin' });
    const my = await rpc('yep_my', { p_token: tokens[2] });
    // Round 3 would show a stage entry for this person; the flagged member must not have one.
    assert.ok(!my.rounds.some((r) => r.round === 3 && r.played), `run ${run}: flagged member reached the final`);
    const ov = await rpc('yep_admin_overview', { p_pin: PIN });
    const flagged = ov.members.find((m) => m.email === members[2].email);
    const wins = ov.results.filter((x) => x.email === flagged.email && !x.replaced);
    assert.equal(wins.length, 1, `run ${run}: flagged member must hold exactly one prize`);
    assert.ok(wins[0].round === 1 || wins[0].round === 2, `run ${run}: prize must be from round 1 or 2`);
  }
});

test('a late check-in during round 1 plays round 2', async () => {
  const { rpc } = await setup();
  await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 0, p_status: 'checkin' });
  await checkinMany(rpc, 1, 20);
  await rpc('yep_admin_draw', { p_pin: PIN, p_round: 1, p_source: 'checkin' });
  const late = await rpc('yep_checkin', { p_email: email(50) });
  assert.ok(late.token, 'check-in stays open until round 2 is drawn');
  let my = await rpc('yep_my', { p_token: late.token });
  assert.equal(my.rounds[0].played, false);
  assert.deepEqual(await rpc('yep_smash', { p_token: late.token, p_round: 1 }), { error: 'NOT_PLAYING' });
  await rpc('yep_admin_draw', { p_pin: PIN, p_round: 2, p_source: 'checkin' });
  my = await rpc('yep_my', { p_token: late.token });
  assert.equal(my.rounds[1].played, true);
});

test('backup mode draws from all members without phones', async () => {
  const { rpc } = await setup();
  const r1 = await rpc('yep_admin_draw', { p_pin: PIN, p_round: 1, p_source: 'all' });
  assert.equal(r1.pool, 70);
  const next = await rpc('yep_admin_reveal', { p_pin: PIN, p_round: 1, p_result_id: null });
  assert.ok(next.id);
  let state = await rpc('yep_state');
  assert.equal(state.results.filter((r) => r.round === 1).length, 1);
  const all = await rpc('yep_admin_reveal_all', { p_pin: PIN, p_round: 1 });
  assert.equal(all.count, 14);
  const r2 = await rpc('yep_admin_draw', { p_pin: PIN, p_round: 2, p_source: 'all' });
  assert.equal(r2.pool, 55, 'round 1 winners are left out of round 2');
  assert.equal(r2.final, 8);
  state = await rpc('yep_state');
  assert.equal(state.results.filter((r) => r.round === 1).length, 15);
});

test('opening all eggs at round end also shows the result on phones that never tapped', async () => {
  const { rpc } = await setup();
  const { tokens } = await playRounds(rpc, 38);
  const before = await rpc('yep_my', { p_token: tokens[0] });
  assert.equal(before.rounds[0].smashed, false);
  assert.equal(before.rounds[0].played, true);
  await rpc('yep_admin_reveal_all', { p_pin: PIN, p_round: 1 });
  await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 1, p_status: 'done' });
  for (const token of tokens) {
    const my = await rpc('yep_my', { p_token: token });
    if (my.rounds[0].played) {
      assert.equal(my.rounds[0].smashed, true, 'every round 1 player is marked as smashed');
      assert.equal(typeof my.rounds[0].won, 'boolean', 'and sees won / not won');
    }
  }
  const overview = await rpc('yep_admin_overview', { p_pin: PIN });
  const r1 = overview.rounds.find((r) => r.round === 1);
  assert.equal(r1.smashed, r1.players);
});

test('final round: whoever smashes an egg gets the prize hidden in it', async () => {
  const { rpc } = await setup();
  await playRounds(rpc, 38);
  assert.deepEqual(await rpc('yep_admin_smash_egg', { p_pin: PIN, p_result_id: null, p_slot: 1 }), {
    error: 'NOT_DRAWN',
  });
  await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 3, p_status: 'drawn' });
  assert.deepEqual(await rpc('yep_admin_reveal', { p_pin: PIN, p_round: 3, p_result_id: null }), {
    error: 'BAD_TRANSITION',
  });
  let overview = await rpc('yep_admin_overview', { p_pin: PIN });
  const queue = overview.results.filter((r) => r.round === 3).sort((a, b) => a.slot - b.slot);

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

  assert.deepEqual(await rpc('yep_admin_smash_egg', { p_pin: PIN, p_result_id: null, p_slot: 5 }), {
    error: 'EGG_TAKEN',
  });
  assert.deepEqual(await rpc('yep_admin_smash_egg', { p_pin: PIN, p_result_id: queue[0].id, p_slot: 1 }), {
    error: 'RESULT_INVALID',
  });
  const pick = await rpc('yep_admin_smash_egg', { p_pin: PIN, p_result_id: queue[3].id, p_slot: 2 });
  assert.equal(pick.id, queue[3].id);
  for (const slot of [1, 3, 4, 6, 7, 8]) {
    const res = await rpc('yep_admin_smash_egg', { p_pin: PIN, p_result_id: null, p_slot: slot });
    assert.ok(res.id, JSON.stringify(res));
  }
  overview = await rpc('yep_admin_overview', { p_pin: PIN });
  const won = overview.results.filter((r) => r.round === 3 && !r.replaced);
  const prizes3 = overview.prizes.filter((p) => p.round === 3).map((p) => p.id).sort((a, b) => a - b);
  assert.deepEqual(won.map((r) => r.prize_id).sort((a, b) => a - b), prizes3);
  state = await rpc('yep_state');
  assert.ok(state.eggs.every((e) => e.smashed && e.prize && e.name));
});

test('the finalist phone shows the final prize after the stage smash', async () => {
  const { rpc } = await setup();
  const { tokens } = await playRounds(rpc, 38);
  const finalTokens = [];
  for (const token of tokens) {
    const my = await rpc('yep_my', { p_token: token });
    if (my.rounds[1].played) {
      const after = await rpc('yep_smash', { p_token: token, p_round: 2 });
      if (after.final.in) finalTokens.push(token);
    }
  }
  await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 3, p_status: 'drawn' });
  const res = await rpc('yep_admin_smash_egg', { p_pin: PIN, p_result_id: null, p_slot: 3 });
  const prizes = [];
  for (const token of finalTokens) {
    const my = await rpc('yep_my', { p_token: token });
    if (my.final.prize) prizes.push(my.final.prize);
  }
  assert.deepEqual(prizes, [res.prize]);
});

test('replacing an absent finalist keeps the queue position and picks a round 2 non-winner', async () => {
  const { rpc } = await setup();
  await playRounds(rpc, 45); // 7 non-winners are left outside the final, so a replacement exists
  await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 3, p_status: 'drawn' });
  let overview = await rpc('yep_admin_overview', { p_pin: PIN });
  const old = overview.results.find((r) => r.round === 3 && r.slot === 2);
  const rep = await rpc('yep_admin_replace', { p_pin: PIN, p_result_id: old.id });
  assert.ok(rep.id, JSON.stringify(rep));
  overview = await rpc('yep_admin_overview', { p_pin: PIN });
  const fresh = overview.results.find((r) => r.id === rep.id);
  assert.equal(fresh.slot, 2);
  assert.equal(fresh.prize_id, null);
  const earlierWinners = new Set(overview.results.filter((r) => r.round < 3 && !r.replaced).map((r) => r.member_id));
  assert.ok(!earlierWinners.has(fresh.member_id));
  const queue = overview.results.filter((r) => r.round === 3 && !r.replaced).map((r) => r.member_id);
  assert.equal(new Set(queue).size, 8);
  await rpc('yep_admin_smash_egg', { p_pin: PIN, p_result_id: rep.id, p_slot: 4 });
  assert.deepEqual(await rpc('yep_admin_replace', { p_pin: PIN, p_result_id: rep.id }), {
    error: 'ALREADY_REVEALED',
  });
});

test('replacing a round 1 winner works only before round 2 is drawn', async () => {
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
  await rpc('yep_admin_draw', { p_pin: PIN, p_round: 2, p_source: 'all' });
  const other = overview.results.find((r) => r.round === 1 && r.slot === 3);
  assert.deepEqual(await rpc('yep_admin_replace', { p_pin: PIN, p_result_id: other.id }), {
    error: 'NEXT_ROUND_DRAWN',
  });
});

test('reset clears a round and every later round, keeps check-ins, and reopens check-in', async () => {
  const { rpc } = await setup();
  await playRounds(rpc, 38);
  assert.equal((await rpc('yep_state')).lobby.status, 'closed');
  assert.deepEqual(await rpc('yep_admin_reset', { p_pin: PIN, p_round: 2 }), { ok: true });
  let state = await rpc('yep_state');
  assert.deepEqual(
    state.rounds.map((r) => [r.round, r.status, r.winners, r.players]),
    [
      [1, 'drawn', 15, 38],
      [2, 'idle', 0, 0],
      [3, 'idle', 0, 0],
    ],
  );
  assert.equal(state.lobby.status, 'checkin');
  assert.deepEqual(await rpc('yep_admin_reset', { p_pin: PIN, p_round: 1 }), { ok: true });
  state = await rpc('yep_state');
  assert.equal(state.lobby.checkins, 38);
  assert.equal(state.lobby.status, 'checkin');
  assert.ok(state.rounds.every((r) => r.status === 'idle' && r.winners === 0));
  // Round 0 wipes everything, even though draws already happened.
  await rpc('yep_admin_draw', { p_pin: PIN, p_round: 1, p_source: 'checkin' });
  assert.deepEqual(await rpc('yep_admin_reset', { p_pin: PIN, p_round: 0 }), { ok: true });
  state = await rpc('yep_state');
  assert.equal(state.lobby.checkins, 0);
  assert.equal(state.lobby.status, 'checkin');
  assert.ok(state.rounds.every((r) => r.status === 'idle' && r.winners === 0));
  assert.deepEqual(
    await rpc('yep_admin_import', { p_pin: PIN, p_members: null, p_prizes: [{ round: 1, name: 'x' }] }),
    { ok: true, members: 70, prizes: 1 },
  );
});

test('import validates rows and duplicates, and is blocked once there are results', async () => {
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
  await rpc('yep_admin_import', { p_pin: PIN, p_members: SAMPLE.members, p_prizes: SAMPLE.prizes });
  await rpc('yep_admin_draw', { p_pin: PIN, p_round: 1, p_source: 'all' });
  assert.deepEqual(
    await rpc('yep_admin_import', { p_pin: PIN, p_members: null, p_prizes: [{ round: 1, name: 'x' }] }),
    { error: 'HAS_RESULTS' },
  );
});

test('sync from the Google Sheet adds, updates and removes members but keeps check-ins', async () => {
  const { rpc } = await setup();
  await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 0, p_status: 'checkin' });
  const [token1] = await checkinMany(rpc, 1, 1);
  const list = SAMPLE.members.slice(0, 38).map((m) => ({ ...m }));
  list[0].name = 'Renamed Person';
  list.push({ email: 'NEW.person@Example.com ', name: 'New Person', team: '' });
  const res = await rpc('yep_admin_sync_members', { p_pin: PIN, p_members: list });
  assert.deepEqual(res, { ok: true, members: 39, added: 1, updated: 1, removed: 32 });
  const my = await rpc('yep_my', { p_token: token1 });
  assert.equal(my.name, 'Renamed Person', 'check-in kept and name updated');
  assert.ok((await rpc('yep_checkin', { p_email: 'new.person@example.com' })).token);

  // Same list again changes nothing.
  assert.deepEqual(await rpc('yep_admin_sync_members', { p_pin: PIN, p_members: list }), {
    ok: true,
    members: 39,
    added: 0,
    updated: 0,
    removed: 0,
  });

  const bad = await rpc('yep_admin_sync_members', { p_pin: PIN, p_members: [{ email: 'x', name: 'A' }] });
  assert.equal(bad.error, 'INVALID_MEMBERS');

  // A member who already won cannot be removed.
  await rpc('yep_admin_draw', { p_pin: PIN, p_round: 1, p_source: 'all' });
  const overview = await rpc('yep_admin_overview', { p_pin: PIN });
  const winnerEmail = overview.results[0].email;
  const blocked = await rpc('yep_admin_sync_members', {
    p_pin: PIN,
    p_members: list.filter((m) => m.email.trim().toLowerCase() !== winnerEmail),
  });
  assert.equal(blocked.error, 'MEMBER_HAS_RESULT');
  assert.deepEqual(blocked.detail, [winnerEmail]);
});

test('final round needs round 2 first and a queue to open', async () => {
  const { rpc } = await setup();
  assert.deepEqual(await rpc('yep_admin_draw', { p_pin: PIN, p_round: 3, p_source: 'stage' }), {
    error: 'PREVIOUS_ROUND_FIRST',
  });
  assert.deepEqual(await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 3, p_status: 'drawn' }), {
    error: 'EMPTY_POOL',
  });
  await playRounds(rpc, 38);
  await rpc('yep_admin_reset', { p_pin: PIN, p_round: 3 });
  const again = await rpc('yep_admin_draw', { p_pin: PIN, p_round: 3, p_source: 'stage' });
  assert.equal(again.drawn, 8);
});

test('pool smaller than prizes draws as many as possible', async () => {
  const { rpc } = await setup();
  await rpc('yep_admin_set_status', { p_pin: PIN, p_round: 0, p_status: 'checkin' });
  await checkinMany(rpc, 1, 5);
  const draw = await rpc('yep_admin_draw', { p_pin: PIN, p_round: 1, p_source: 'checkin' });
  assert.equal(draw.drawn, 0, 'with 5 people nothing is left over for round 1 after rounds 2 and 3');
  assert.equal(draw.prizes, 15);
  const r2 = await rpc('yep_admin_draw', { p_pin: PIN, p_round: 2, p_source: 'checkin' });
  assert.equal(r2.pool, 5);
  assert.equal(r2.drawn, 5);
});

test('full reset after the whole event lets everyone check in and play again', async () => {
  const { rpc } = await setup();
  await playRounds(rpc, 38);
  assert.deepEqual(await rpc('yep_admin_reset', { p_pin: PIN, p_round: 0 }), { ok: true });
  const state = await rpc('yep_state');
  assert.equal(state.lobby.status, 'checkin');
  assert.equal(state.lobby.checkins, 0);
  const overview = await rpc('yep_admin_overview', { p_pin: PIN });
  assert.equal(overview.results.length, 0);
  assert.ok(overview.prizes.length > 0, 'prizes are kept');
  assert.ok(overview.members.length > 0, 'members are kept');
});

// Supabase runs API requests with the safeupdate extension: a DELETE or UPDATE without WHERE is
// rejected with HTTP 400, even inside a security definer function. Neither PGlite nor the SQL editor
// enforce this, so guard it statically.
test('schema.sql: every DELETE and UPDATE has a WHERE clause (safeupdate)', { skip: BACKEND === 'memory' }, async () => {
  const sql = (await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8')).replace(/--[^\n]*/g, '');
  const bad = [...sql.matchAll(/\b(delete\s+from\s+\w+|update\s+\w+\s+set\b)[^;]*;/gis)]
    .filter((m) => !/\bwhere\b/i.test(m[0]))
    .map((m) => m[0].slice(0, 60));
  assert.deepEqual(bad, []);
});
