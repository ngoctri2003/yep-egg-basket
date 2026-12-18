-- Reset can wipe the whole event after draws and reopens check-in; reset and import now work
-- through the API (Supabase's safeupdate rejects DELETE/UPDATE without WHERE).
-- Same signatures as before, so existing grants stay. Safe to run more than once.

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
    delete from yep_eggs where true;
    delete from yep_results where true;
    delete from yep_entries where true;
    delete from yep_checkins where true;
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

create or replace function yep_admin_import(p_pin text, p_members jsonb, p_prizes jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_bad jsonb;
begin
  if not yep__pin_ok(p_pin) then
    return jsonb_build_object('error', 'BAD_PIN');
  end if;
  if exists (select 1 from yep_results) then
    return jsonb_build_object('error', 'HAS_RESULTS');
  end if;

  if p_members is not null then
    v_bad := yep__check_members(p_members);
    if v_bad is not null then
      return v_bad;
    end if;
  end if;

  if p_prizes is not null then
    if jsonb_typeof(p_prizes) <> 'array' or jsonb_array_length(p_prizes) = 0 then
      return jsonb_build_object('error', 'INVALID_PRIZES', 'detail', '[]'::jsonb);
    end if;
    select jsonb_agg(e.ord) into v_bad
      from jsonb_array_elements(p_prizes) with ordinality as e(val, ord)
     where coalesce(e.val ->> 'round', '') not in ('1', '2', '3')
        or length(btrim(coalesce(e.val ->> 'name', ''))) = 0;
    if v_bad is not null then
      return jsonb_build_object('error', 'INVALID_PRIZES', 'detail', v_bad);
    end if;
  end if;

  if p_members is not null then
    delete from yep_entries where true;
    delete from yep_checkins where true;
    delete from yep_members where true;
    insert into yep_members (email, name, team)
    select lower(btrim(val ->> 'email')), btrim(val ->> 'name'), nullif(btrim(coalesce(val ->> 'team', '')), '')
      from jsonb_array_elements(p_members) as e(val);
  end if;

  if p_prizes is not null then
    delete from yep_eggs where true;
    delete from yep_prizes where true;
    insert into yep_prizes (round, name, note, sort_no)
    select (val ->> 'round')::smallint, btrim(val ->> 'name'),
           nullif(btrim(coalesce(val ->> 'note', '')), ''), ord
      from jsonb_array_elements(p_prizes) with ordinality as e(val, ord);
  end if;

  update yep_rounds set status = 'idle', updated_at = now() where true;
  insert into yep_audit (action, detail) values ('import', jsonb_build_object(
    'members', (select count(*) from yep_members), 'prizes', (select count(*) from yep_prizes)));
  return jsonb_build_object('ok', true,
    'members', (select count(*) from yep_members),
    'prizes', (select count(*) from yep_prizes));
end $$;
