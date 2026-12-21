-- Draw rules for the real event (2026-12-21). Safe to run more than once.
--  * yep_members.no_final: members who must win a phone round (1 or 2) and never reach the stage final.
--  * Round 1 gives out only (people checked in - round 2 prizes - round 3 prizes) prizes, at most all of its own,
--    so when fewer people come the missing prizes come out of round 1 and rounds 2 and 3 stay whole.
--  * Round 2 draws no_final members first; the stage queue never includes them.
--  * yep_admin_import reads an optional "no_final": true on each member.
-- Same signatures as before, so grants stay.

alter table yep_members add column if not exists no_final boolean not null default false;

create or replace function yep__draw_stage() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_prizes int;
  v_pool int;
  v_drawn int;
begin
  select count(*) into v_prizes from yep_prizes where round = 3;
  if v_prizes = 0 then
    return jsonb_build_object('error', 'NO_PRIZES');
  end if;
  select count(*) into v_pool
    from yep_entries e
   where e.round = 2
     and not exists (select 1 from yep_members m where m.id = e.member_id and m.no_final)
     and not exists (select 1 from yep_results x
                      where x.round = 2 and not x.replaced and x.member_id = e.member_id);
  if v_pool = 0 then
    return jsonb_build_object('error', 'EMPTY_POOL');
  end if;
  insert into yep_results (round, member_id, prize_id, source, slot)
  select 3, q.member_id, null, 'stage', q.rn
    from (select e.member_id, row_number() over (order by gen_random_uuid()) as rn
            from yep_entries e
           where e.round = 2
             and not exists (select 1 from yep_members m where m.id = e.member_id and m.no_final)
             and not exists (select 1 from yep_results x
                              where x.round = 2 and not x.replaced and x.member_id = e.member_id)) q
   where q.rn <= v_prizes;
  get diagnostics v_drawn = row_count;
  insert into yep_eggs (round, slot, prize_id)
  select 3, row_number() over (order by gen_random_uuid()), p.id
    from yep_prizes p where p.round = 3;
  update yep_rounds set status = 'idle' where round = 3;
  insert into yep_audit (action, detail) values ('draw', jsonb_build_object(
    'round', 3, 'source', 'stage', 'pool', v_pool, 'prizes', v_prizes, 'drawn', v_drawn));
  return jsonb_build_object('ok', true, 'round', 3, 'source', 'stage',
    'pool', v_pool, 'prizes', v_prizes, 'drawn', v_drawn);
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
    insert into yep_members (email, name, team, no_final)
    select lower(btrim(val ->> 'email')), btrim(val ->> 'name'), nullif(btrim(coalesce(val ->> 'team', '')), ''),
           coalesce(val ->> 'no_final', 'false') = 'true'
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

create or replace function yep_admin_draw(p_pin text, p_round int, p_source text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_status text;
  v_prizes int;
  v_limit int;
  v_pool int;
  v_drawn int;
  v_stage jsonb;
begin
  if not yep__pin_ok(p_pin) then
    return jsonb_build_object('error', 'BAD_PIN');
  end if;
  select status into v_status from yep_rounds where round = p_round for update;
  if not found or p_round = 0 then
    return jsonb_build_object('error', 'ROUND_INVALID');
  end if;
  if exists (select 1 from yep_results where round = p_round) then
    return jsonb_build_object('error', 'ALREADY_DRAWN');
  end if;

  if p_round = 3 then
    if not exists (select 1 from yep_rounds where round = 2 and status in ('drawn', 'done')) then
      return jsonb_build_object('error', 'PREVIOUS_ROUND_FIRST');
    end if;
    return yep__draw_stage();
  end if;

  if p_source is null or p_source not in ('checkin', 'all') or v_status <> 'idle' then
    return jsonb_build_object('error', 'BAD_TRANSITION');
  end if;
  if p_round = 2 and not exists (select 1 from yep_rounds where round = 1 and status in ('drawn', 'done')) then
    return jsonb_build_object('error', 'PREVIOUS_ROUND_FIRST');
  end if;

  select count(*) into v_prizes from yep_prizes where round = p_round;
  if v_prizes = 0 then
    return jsonb_build_object('error', 'NO_PRIZES');
  end if;

  -- The pool: checked-in (or all) members, minus round 1 winners for round 2.
  insert into yep_entries (round, member_id)
  select p_round, m.id
    from yep_members m
   where (p_source = 'all' or exists (select 1 from yep_checkins c where c.member_id = m.id))
     and (p_round = 1 or not exists (select 1 from yep_results x
                                      where x.round = 1 and not x.replaced and x.member_id = m.id));
  get diagnostics v_pool = row_count;
  if v_pool = 0 then
    return jsonb_build_object('error', 'EMPTY_POOL');
  end if;

  -- Round 1 gives out only as many prizes as there are people beyond the round 2 and 3 prizes, so that
  -- when fewer people come, the missing prizes come out of round 1 and rounds 2 and 3 stay whole.
  v_limit := v_prizes;
  if p_round = 1 then
    v_limit := least(v_prizes, greatest(0, v_pool - (select count(*) from yep_prizes where round in (2, 3))));
  end if;

  -- Round 2 draws members that must win a phone round (no_final) first.
  insert into yep_results (round, member_id, prize_id, source, slot)
  select p_round, pool.member_id, pz.id, p_source, pz.rn
    from (select p.id, row_number() over (order by gen_random_uuid()) as rn
            from yep_prizes p where p.round = p_round) pz
    join (select e.member_id,
                 row_number() over (order by case when p_round = 2 and m.no_final then 0 else 1 end,
                                             gen_random_uuid()) as rn
            from yep_entries e join yep_members m on m.id = e.member_id
           where e.round = p_round) pool on pool.rn = pz.rn
   where pz.rn <= v_limit;
  get diagnostics v_drawn = row_count;

  update yep_rounds set status = 'drawn', updated_at = now() where round = p_round;
  insert into yep_audit (action, detail) values ('draw', jsonb_build_object(
    'round', p_round, 'source', p_source, 'pool', v_pool, 'prizes', v_prizes, 'drawn', v_drawn));

  if p_round = 2 then
    update yep_rounds set status = 'closed' where round = 0 and status = 'checkin';
    if not exists (select 1 from yep_results where round = 3) then
      v_stage := yep__draw_stage();
    end if;
  end if;

  return jsonb_build_object('ok', true, 'round', p_round, 'source', p_source,
    'pool', v_pool, 'prizes', v_prizes, 'drawn', v_drawn,
    'final', coalesce((v_stage ->> 'drawn')::int, 0));
end $$;
