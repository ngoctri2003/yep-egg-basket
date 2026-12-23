// One step of the event autopilot, shared by the operator panel and the self-running test page.
// It looks at the overview once and does at most one thing: open check-in, draw or finish a round, open the final.
// `act` supplies the side effects so each caller can report errors and timers its own way.

export async function autopilotStep(overview, act) {
  const round = (n) => overview.rounds.find((r) => r.round === n);
  const [r1, r2, r3] = [round(1), round(2), round(3)];
  const total = overview.members.length;
  if (overview.lobby.status === 'idle' && r1.status === 'idle') {
    await act.openCheckin();
    return;
  }
  if (overview.lobby.status === 'checkin' && r1.status === 'idle' && total > 0 && overview.lobby.checkins >= total) {
    await act.startRound(1);
    return;
  }
  for (const r of [r1, r2]) {
    if (r.status !== 'drawn') {
      continue;
    }
    act.ensureDeadline(r.round);
    // Everyone has smashed, or time is up: open the eggs nobody opened (rounds 1 and 2 only, never the final).
    if (r.smashed >= r.players || act.deadlineReached?.(r.round)) {
      await act.finishRound(r.round);
      return;
    }
  }
  if (r1.status === 'done' && r2.status === 'idle') {
    await act.startRound(2);
  } else if (r2.status === 'done' && r3.status === 'idle' && r3.winners > 0) {
    await act.openFinal();
  } else if (r3.status === 'drawn' && (overview.eggs || []).length && overview.eggs.every((e) => e.smashed)) {
    await act.closeFinal();
  }
}
