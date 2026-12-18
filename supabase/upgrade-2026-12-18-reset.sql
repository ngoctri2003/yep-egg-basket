-- Reset can now wipe the whole event after draws and reopens check-in.
-- Same signature as before, so existing grants stay. Safe to run more than once.

-- Clears a round and every later round (rehearsals and replays). Round 0 wipes the whole event
-- (check-ins, entries, results, eggs), even after draws; members and prizes are kept.
-- Resetting round 0, 1 or 2 reopens check-in, because drawing round 2 closes it.
create or replace function yep_admin_reset(p_pin text, p_round int) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not yep__pin_ok(p_pin) then
    return jsonb_build_object('error', 'BAD_PIN');
  end if;
  if p_round is null or p_round not in (0, 1, 2, 3) then
    return jsonb_build_object('error', 'ROUND_INVALID');
  end if;
  if p_round = 0 then
    delete from yep_eggs;
    delete from yep_results;
    delete from yep_entries;
    delete from yep_checkins;
  else
    delete from yep_eggs where round >= p_round;
    delete from yep_results where round >= p_round;
    delete from yep_entries where round >= p_round;
  end if;
  update yep_rounds set status = 'idle', updated_at = now() where round >= greatest(p_round, 1);
  if p_round <= 2 then
    update yep_rounds set status = 'checkin', updated_at = now() where round = 0;
  end if;
  insert into yep_audit (action, detail) values ('reset', jsonb_build_object('round', p_round));
  return jsonb_build_object('ok', true);
end $$;
