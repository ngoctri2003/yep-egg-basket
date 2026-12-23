-- Opening all eggs at the end of a round (yep_admin_reveal_all) now also marks every player of that round as having
-- smashed, so phones of players who did not tap in time show their result instead of "tap the egg".
-- Same signature as before, so grants stay. Safe to run more than once.

create or replace function yep_admin_reveal_all(p_pin text, p_round int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_count int;
begin
  if not yep__pin_ok(p_pin) then
    return jsonb_build_object('error', 'BAD_PIN');
  end if;
  if p_round not in (1, 2) then
    return jsonb_build_object('error', 'BAD_TRANSITION');
  end if;
  if not exists (select 1 from yep_rounds where round = p_round and status in ('drawn', 'done')) then
    return jsonb_build_object('error', 'NOT_DRAWN');
  end if;
  update yep_results set revealed_at = now() + (slot * interval '1 millisecond')
   where round = p_round and not replaced and revealed_at is null;
  get diagnostics v_count = row_count;
  update yep_entries set smashed_at = coalesce(smashed_at, now()) where round = p_round;
  insert into yep_audit (action, detail) values ('reveal_all', jsonb_build_object('round', p_round, 'count', v_count));
  return jsonb_build_object('ok', true, 'count', v_count);
end $$;
