-- YEP lucky egg basket: tables and RPC functions for Supabase (PostgreSQL 15+).
--
-- Setup:
--   1. Run this whole file once in the Supabase SQL editor.
--   2. Set the operator PIN (at least 10 characters), also in the SQL editor:
--        select yep_set_pin('<operator-pin>');
--
-- Flow:
--   * Check-in (round 0) happens once: everyone enters their company email on their phone.
--   * Round 1 draws its prizes at random among everyone checked in. Each person smashes
--     an egg on their phone and sees either their prize or "better luck next time".
--   * Round 2 draws among those checked in who did not win round 1. At the same time it
--     draws the final-round queue (at most as many people as round 3 prizes) among those
--     who play round 2 and do not win it. Check-in closes when round 2 is drawn.
--   * Round 3 (final) happens on stage: the operator opens it, each person in the queue
--     picks a numbered egg and receives the prize hidden in it.
--
-- Security model:
--   * Every table has RLS enabled and no policies, and table privileges are revoked
--     from anon/authenticated. Clients can only call the SECURITY DEFINER functions below.
--   * Public functions (yep_state, yep_checkin, yep_my, yep_smash) never return emails.
--   * Admin functions (yep_admin_*) require the operator PIN.

create table if not exists yep_members (
  id bigint generated always as identity primary key,
  email text not null unique check (email = lower(btrim(email))),
  name text not null check (length(btrim(name)) > 0),
  team text,
  -- Must win a phone round (1 or 2): never lands in the stage final.
  no_final boolean not null default false
);
alter table yep_members add column if not exists no_final boolean not null default false;

create table if not exists yep_prizes (
  id bigint generated always as identity primary key,
  round smallint not null check (round between 1 and 3),
  name text not null check (length(btrim(name)) > 0),
  note text,
  sort_no int not null default 0
);

-- Round 0 is the shared check-in: idle, checkin (open) or closed.
-- Rounds 1-3: idle, drawn or done.
create table if not exists yep_rounds (
  round smallint primary key check (round between 0 and 3),
  status text not null default 'idle' check (status in ('idle', 'checkin', 'closed', 'drawn', 'done')),
  updated_at timestamptz not null default now()
);

insert into yep_rounds (round) values (0), (1), (2), (3) on conflict (round) do nothing;

-- One check-in per member for the whole event.
create table if not exists yep_checkins (
  member_id bigint primary key references yep_members (id) on delete cascade,
  token uuid not null default gen_random_uuid() unique,
  created_at timestamptz not null default now()
);

-- Who plays a phone round (the pool at draw time), and when they smashed their egg.
create table if not exists yep_entries (
  round smallint not null references yep_rounds (round) check (round in (1, 2)),
  member_id bigint not null references yep_members (id) on delete cascade,
  smashed_at timestamptz,
  primary key (round, member_id)
);

create table if not exists yep_results (
  id bigint generated always as identity primary key,
  round smallint not null references yep_rounds (round) check (round between 1 and 3),
  member_id bigint not null references yep_members (id) on delete cascade,
  prize_id bigint references yep_prizes (id) on delete cascade,
  source text not null check (source in ('checkin', 'all', 'stage')),
  slot int not null,
  revealed_at timestamptz,
  replaced boolean not null default false,
  created_at timestamptz not null default now(),
  check (prize_id is not null or source = 'stage')
);

create unique index if not exists yep_results_prize_uq on yep_results (round, prize_id) where not replaced;
create unique index if not exists yep_results_member_uq on yep_results (round, member_id) where not replaced;

-- Round 3: prizes hidden in numbered eggs; result_id is set when someone smashes the egg.
create table if not exists yep_eggs (
  round smallint not null references yep_rounds (round),
  slot int not null,
  prize_id bigint not null references yep_prizes (id) on delete cascade,
  result_id bigint references yep_results (id) on delete set null,
  smashed_at timestamptz,
  primary key (round, slot)
);
create unique index if not exists yep_eggs_result_uq on yep_eggs (result_id) where result_id is not null;

create table if not exists yep_config (
  key text primary key,
  value text not null
);

create table if not exists yep_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  action text not null,
  detail jsonb
);

alter table yep_members enable row level security;
alter table yep_prizes enable row level security;
alter table yep_rounds enable row level security;
alter table yep_checkins enable row level security;
alter table yep_entries enable row level security;
alter table yep_results enable row level security;
alter table yep_eggs enable row level security;
alter table yep_config enable row level security;
alter table yep_audit enable row level security;

revoke all on yep_members, yep_prizes, yep_rounds, yep_checkins, yep_entries, yep_results, yep_eggs,
  yep_config, yep_audit
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Internal helpers (not callable by clients)
-- ---------------------------------------------------------------------------

create or replace function yep_set_pin(p_pin text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_salt text := gen_random_uuid()::text;
begin
  if p_pin is null or length(p_pin) < 10 then
    raise exception 'PIN must be at least 10 characters';
  end if;
  insert into yep_config (key, value) values ('pin_salt', v_salt)
    on conflict (key) do update set value = excluded.value;
  insert into yep_config (key, value)
    values ('pin_hash', encode(sha256(convert_to(v_salt || p_pin, 'UTF8')), 'hex'))
    on conflict (key) do update set value = excluded.value;
  insert into yep_audit (action) values ('pin_set');
  return 'ok';
end $$;

create or replace function yep__pin_ok(p_pin text) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_salt text;
  v_hash text;
begin
  select value into v_salt from yep_config where key = 'pin_salt';
  select value into v_hash from yep_config where key = 'pin_hash';
  if v_hash is not null and p_pin is not null
     and encode(sha256(convert_to(v_salt || p_pin, 'UTF8')), 'hex') = v_hash then
    return true;
  end if;
  insert into yep_audit (action) values ('pin_fail');
  return false;
end $$;

create or replace function yep__parse_uuid(p_text text) returns uuid
language plpgsql immutable set search_path = public as $$
begin
  if p_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return p_text::uuid;
  end if;
  return null;
end $$;

create or replace function yep__lobby() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'status', r.status,
    'updated_at', r.updated_at,
    'checkins', (select count(*) from yep_checkins)
  )
  from yep_rounds r where r.round = 0;
$$;

create or replace function yep__round_stats(p_round smallint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'round', r.round,
    'status', r.status,
    'updated_at', r.updated_at,
    'players', (select count(*) from yep_entries e where e.round = r.round),
    'smashed', (select count(*) from yep_entries e where e.round = r.round and e.smashed_at is not null),
    'prizes', (select count(*) from yep_prizes p where p.round = r.round),
    'winners', (select count(*) from yep_results x where x.round = r.round and not x.replaced),
    'revealed', (select count(*) from yep_results x
                 where x.round = r.round and not x.replaced and x.revealed_at is not null),
    'source', (select x.source from yep_results x where x.round = r.round limit 1)
  )
  from yep_rounds r where r.round = p_round;
$$;

-- The step the LED shows: the open check-in or the most recently changed round.
create or replace function yep__active() returns smallint
language sql stable security definer set search_path = public as $$
  select r.round from yep_rounds r
   where (r.round = 0 and r.status = 'checkin') or (r.round > 0 and r.status <> 'idle')
   order by r.updated_at desc, r.round desc
   limit 1;
$$;

-- Everything a phone may know about its own player.
create or replace function yep__my(p_token uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_member bigint;
  v_name text;
  v_rounds jsonb := '[]'::jsonb;
  v_round smallint;
  v_status text;
  v_played boolean;
  v_smashed boolean;
  v_prize text;
  v_won boolean;
  v_r2_smashed boolean := false;
  v_final_in boolean;
  v_final_prize text;
begin
  select c.member_id, m.name into v_member, v_name
    from yep_checkins c join yep_members m on m.id = c.member_id
   where c.token = p_token;
  if not found then
    return jsonb_build_object('error', 'TOKEN_INVALID');
  end if;

  foreach v_round in array array[1, 2]::smallint[] loop
    select status into v_status from yep_rounds where round = v_round;
    select true, e.smashed_at is not null into v_played, v_smashed
      from yep_entries e where e.round = v_round and e.member_id = v_member;
    v_played := coalesce(v_played, false);
    v_smashed := coalesce(v_smashed, false);
    select p.name into v_prize
      from yep_results x join yep_prizes p on p.id = x.prize_id
     where x.round = v_round and x.member_id = v_member and not x.replaced;
    v_won := v_prize is not null;
    if v_round = 2 then
      v_r2_smashed := v_smashed;
    end if;
    v_rounds := v_rounds || jsonb_build_object(
      'round', v_round,
      'status', v_status,
      'played', v_played,
      'smashed', v_smashed,
      'won', case when v_smashed then v_won end,
      'prize', case when v_smashed then v_prize end
    );
    v_played := null;
    v_smashed := null;
    v_prize := null;
  end loop;

  -- The final-round seat is only told after the round 2 egg is smashed, so it does not
  -- give away the round 2 result early.
  select true, p.name into v_final_in, v_final_prize
    from yep_results x left join yep_prizes p on p.id = x.prize_id
   where x.round = 3 and x.member_id = v_member and not x.replaced;

  return jsonb_build_object(
    'name', v_name,
    'lobby', (select status from yep_rounds where round = 0),
    'rounds', v_rounds,
    'final', jsonb_build_object(
      'status', (select status from yep_rounds where round = 3),
      'in', case when v_r2_smashed then coalesce(v_final_in, false) end,
      'prize', case when v_r2_smashed then v_final_prize end
    )
  );
end $$;

-- Draws the final-round queue among round 2 players who did not win round 2, and hides
-- the round 3 prizes in numbered eggs. The round stays idle until the operator opens it.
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

-- ---------------------------------------------------------------------------
-- Public functions (phones and LED)
-- ---------------------------------------------------------------------------

create or replace function yep_state() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'now', now(),
    'active', yep__active(),
    'lobby', yep__lobby(),
    'rounds', (select jsonb_agg(yep__round_stats(r.round) order by r.round) from yep_rounds r where r.round > 0),
    'results', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', x.id,
               'round', x.round,
               'slot', x.slot,
               'name', m.name,
               'team', m.team,
               'prize', case when x.revealed_at is not null then p.name end,
               'revealed_at', x.revealed_at)
             order by x.round, x.revealed_at nulls last, x.slot)
        from yep_results x
        join yep_members m on m.id = x.member_id
        left join yep_prizes p on p.id = x.prize_id
       where not x.replaced
         and (x.revealed_at is not null
              or (x.round = 3 and (select status from yep_rounds where round = 3) <> 'idle'))
    ), '[]'::jsonb),
    'eggs', coalesce((
      select jsonb_agg(jsonb_build_object(
               'slot', e.slot,
               'smashed', e.result_id is not null,
               'prize', case when e.result_id is not null then p.name end,
               'result_id', e.result_id,
               'name', m.name)
             order by e.slot)
        from yep_eggs e
        join yep_prizes p on p.id = e.prize_id
        left join yep_results x on x.id = e.result_id
        left join yep_members m on m.id = x.member_id
       where e.round = 3 and (select status from yep_rounds where round = 3) <> 'idle'
    ), '[]'::jsonb),
    'stage_prizes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'name', p.name,
               'taken', exists (select 1 from yep_eggs e where e.prize_id = p.id and e.result_id is not null))
             order by p.sort_no, p.id)
        from yep_prizes p
       where p.round = 3
    ), '[]'::jsonb)
  );
$$;

create or replace function yep_checkin(p_email text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_status text;
  v_member_id bigint;
  v_name text;
  v_token uuid;
begin
  if p_email is null or length(p_email) > 254 then
    return jsonb_build_object('error', 'EMAIL_NOT_FOUND');
  end if;
  select status into v_status from yep_rounds where round = 0 for share;
  if v_status <> 'checkin' then
    return jsonb_build_object('error', 'CHECKIN_CLOSED');
  end if;
  select id, name into v_member_id, v_name from yep_members where email = lower(btrim(p_email));
  if not found then
    return jsonb_build_object('error', 'EMAIL_NOT_FOUND');
  end if;
  insert into yep_checkins (member_id) values (v_member_id)
    on conflict (member_id) do update set member_id = excluded.member_id
    returning token into v_token;
  return jsonb_build_object('token', v_token, 'name', v_name);
end $$;

create or replace function yep_my(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_token uuid := yep__parse_uuid(p_token);
begin
  if v_token is null then
    return jsonb_build_object('error', 'TOKEN_INVALID');
  end if;
  return yep__my(v_token);
end $$;

create or replace function yep_smash(p_token text, p_round int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_token uuid := yep__parse_uuid(p_token);
  v_member bigint;
  v_status text;
begin
  if v_token is null then
    return jsonb_build_object('error', 'TOKEN_INVALID');
  end if;
  select member_id into v_member from yep_checkins where token = v_token;
  if not found then
    return jsonb_build_object('error', 'TOKEN_INVALID');
  end if;
  if p_round is null or p_round not in (1, 2) then
    return jsonb_build_object('error', 'ROUND_INVALID');
  end if;
  select status into v_status from yep_rounds where round = p_round;
  if v_status not in ('drawn', 'done') then
    return jsonb_build_object('error', 'NOT_DRAWN');
  end if;
  update yep_entries set smashed_at = coalesce(smashed_at, now())
   where round = p_round and member_id = v_member;
  if not found then
    return jsonb_build_object('error', 'NOT_PLAYING');
  end if;
  update yep_results set revealed_at = coalesce(revealed_at, now())
   where round = p_round and member_id = v_member and not replaced;
  return yep__my(v_token);
end $$;

-- ---------------------------------------------------------------------------
-- Operator functions (PIN required)
-- ---------------------------------------------------------------------------

create or replace function yep_admin_overview(p_pin text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
begin
  if not yep__pin_ok(p_pin) then
    return jsonb_build_object('error', 'BAD_PIN');
  end if;
  return jsonb_build_object(
    'now', now(),
    'lobby', yep__lobby(),
    'rounds', (select jsonb_agg(yep__round_stats(r.round) order by r.round) from yep_rounds r where r.round > 0),
    'members', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', m.id, 'email', m.email, 'name', m.name, 'team', m.team,
                 'checked_in', exists (select 1 from yep_checkins c where c.member_id = m.id)) order by m.id)
               from yep_members m), '[]'::jsonb),
    'prizes', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', p.id, 'round', p.round, 'name', p.name, 'note', p.note) order by p.round, p.sort_no, p.id)
               from yep_prizes p), '[]'::jsonb),
    'results', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', x.id, 'round', x.round, 'slot', x.slot, 'source', x.source,
                 'member_id', x.member_id, 'name', m.name, 'email', m.email, 'team', m.team,
                 'prize_id', x.prize_id, 'prize', p.name,
                 'revealed_at', x.revealed_at, 'replaced', x.replaced, 'created_at', x.created_at)
                 order by x.round, x.slot, x.id)
               from yep_results x
               join yep_members m on m.id = x.member_id
               left join yep_prizes p on p.id = x.prize_id), '[]'::jsonb),
    -- Egg contents stay hidden from the operator too until an egg is smashed.
    'eggs', coalesce((select jsonb_agg(jsonb_build_object(
                 'slot', e.slot, 'smashed', e.result_id is not null, 'result_id', e.result_id) order by e.slot)
               from yep_eggs e where e.round = 3), '[]'::jsonb)
  );
end $$;

-- Shared validation of a member list: returns null when valid, else an error object.
create or replace function yep__check_members(p_members jsonb) returns jsonb
language plpgsql immutable set search_path = public as $$
declare
  v_bad jsonb;
begin
  if p_members is null or jsonb_typeof(p_members) <> 'array' or jsonb_array_length(p_members) = 0 then
    return jsonb_build_object('error', 'INVALID_MEMBERS', 'detail', '[]'::jsonb);
  end if;
  select jsonb_agg(e.ord) into v_bad
    from jsonb_array_elements(p_members) with ordinality as e(val, ord)
   where jsonb_typeof(e.val) <> 'object'
      or coalesce(lower(btrim(e.val ->> 'email')), '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
      or length(btrim(coalesce(e.val ->> 'name', ''))) = 0;
  if v_bad is not null then
    return jsonb_build_object('error', 'INVALID_MEMBERS', 'detail', v_bad);
  end if;
  select jsonb_agg(d.email) into v_bad from (
    select lower(btrim(val ->> 'email')) as email
      from jsonb_array_elements(p_members) as e(val)
     group by 1 having count(*) > 1) d;
  if v_bad is not null then
    return jsonb_build_object('error', 'DUPLICATE_EMAILS', 'detail', v_bad);
  end if;
  return null;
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

-- Makes the member list match p_members (from the Google Sheet): adds new emails, updates
-- names and teams, removes emails no longer listed. Check-ins of kept members stay.
-- A member who already holds a result cannot be removed.
create or replace function yep_admin_sync_members(p_pin text, p_members jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_bad jsonb;
  v_added int;
  v_updated int;
  v_removed int;
begin
  if not yep__pin_ok(p_pin) then
    return jsonb_build_object('error', 'BAD_PIN');
  end if;
  v_bad := yep__check_members(p_members);
  if v_bad is not null then
    return v_bad;
  end if;

  create temporary table yep_tmp_sync on commit drop as
  select lower(btrim(val ->> 'email')) as email, btrim(val ->> 'name') as name,
         nullif(btrim(coalesce(val ->> 'team', '')), '') as team
    from jsonb_array_elements(p_members) as e(val);

  select jsonb_agg(m.email order by m.email) into v_bad
    from yep_members m
   where not exists (select 1 from yep_tmp_sync s where s.email = m.email)
     and exists (select 1 from yep_results x where x.member_id = m.id and not x.replaced);
  if v_bad is not null then
    drop table yep_tmp_sync;
    return jsonb_build_object('error', 'MEMBER_HAS_RESULT', 'detail', v_bad);
  end if;

  delete from yep_members m where not exists (select 1 from yep_tmp_sync s where s.email = m.email);
  get diagnostics v_removed = row_count;
  update yep_members m set name = s.name, team = s.team
    from yep_tmp_sync s
   where s.email = m.email and (m.name is distinct from s.name or m.team is distinct from s.team);
  get diagnostics v_updated = row_count;
  insert into yep_members (email, name, team)
  select s.email, s.name, s.team from yep_tmp_sync s
   where not exists (select 1 from yep_members m where m.email = s.email);
  get diagnostics v_added = row_count;
  drop table yep_tmp_sync;

  insert into yep_audit (action, detail) values ('sync_members', jsonb_build_object(
    'added', v_added, 'updated', v_updated, 'removed', v_removed));
  return jsonb_build_object('ok', true, 'members', (select count(*) from yep_members),
    'added', v_added, 'updated', v_updated, 'removed', v_removed);
end $$;

create or replace function yep_admin_set_status(p_pin text, p_round int, p_status text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_status text;
begin
  if not yep__pin_ok(p_pin) then
    return jsonb_build_object('error', 'BAD_PIN');
  end if;
  select status into v_status from yep_rounds where round = p_round for update;
  if not found then
    return jsonb_build_object('error', 'ROUND_INVALID');
  end if;
  if p_status = v_status then
    -- Same status: only bumps updated_at so the LED switches to this step.
    if v_status = 'idle' or (p_round = 0 and v_status <> 'checkin') then
      return jsonb_build_object('error', 'BAD_TRANSITION');
    end if;
  elsif p_round = 0 then
    if not ((p_status = 'checkin' and v_status in ('idle', 'closed')) or (p_status = 'closed' and v_status = 'checkin')) then
      return jsonb_build_object('error', 'BAD_TRANSITION');
    end if;
  elsif p_status = 'drawn' then
    -- Only the final round is opened by hand; its queue was drawn with round 2.
    if p_round <> 3 or v_status <> 'idle' then
      return jsonb_build_object('error', 'BAD_TRANSITION');
    end if;
    if not exists (select 1 from yep_results where round = 3 and not replaced) then
      return jsonb_build_object('error', 'EMPTY_POOL');
    end if;
  elsif p_status = 'done' then
    if v_status <> 'drawn' then
      return jsonb_build_object('error', 'BAD_TRANSITION');
    end if;
  else
    return jsonb_build_object('error', 'BAD_TRANSITION');
  end if;
  update yep_rounds set status = p_status, updated_at = now() where round = p_round;
  insert into yep_audit (action, detail)
    values ('set_status', jsonb_build_object('round', p_round, 'from', v_status, 'to', p_status));
  if p_round = 0 then
    return yep__lobby();
  end if;
  return yep__round_stats(p_round::smallint);
end $$;

-- Round 1: prizes go to random people among everyone checked in ('checkin'), or among all
-- members when phones cannot be used ('all').
-- Round 2: the same among those who did not win round 1; also closes check-in and draws
-- the final-round queue.
-- Round 3: draws the final-round queue again after it was reset (source is ignored).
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

create or replace function yep_admin_reveal(p_pin text, p_round int, p_result_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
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
  if p_result_id is null then
    select id into v_id from yep_results
     where round = p_round and not replaced and revealed_at is null
     order by slot limit 1;
    if v_id is null then
      return jsonb_build_object('ok', true, 'done', true);
    end if;
  else
    select id into v_id from yep_results where id = p_result_id and round = p_round and not replaced;
    if v_id is null then
      return jsonb_build_object('error', 'RESULT_INVALID');
    end if;
  end if;
  update yep_results set revealed_at = coalesce(revealed_at, now()) where id = v_id;
  insert into yep_audit (action, detail) values ('reveal', jsonb_build_object('round', p_round, 'result', v_id));
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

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
  -- Players who did not smash in time are opened for them, so their phone shows the result too.
  update yep_entries set smashed_at = coalesce(smashed_at, now()) where round = p_round;
  insert into yep_audit (action, detail) values ('reveal_all', jsonb_build_object('round', p_round, 'count', v_count));
  return jsonb_build_object('ok', true, 'count', v_count);
end $$;

create or replace function yep_admin_smash_egg(p_pin text, p_result_id bigint, p_slot int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_result bigint;
  v_prize bigint;
begin
  if not yep__pin_ok(p_pin) then
    return jsonb_build_object('error', 'BAD_PIN');
  end if;
  perform 1 from yep_rounds where round = 3 and status = 'drawn' for update;
  if not found then
    return jsonb_build_object('error', 'NOT_DRAWN');
  end if;
  if p_result_id is null then
    select id into v_result from yep_results
     where round = 3 and not replaced and prize_id is null
     order by slot limit 1;
  else
    select id into v_result from yep_results
     where id = p_result_id and round = 3 and not replaced and prize_id is null;
  end if;
  if v_result is null then
    return jsonb_build_object('error', 'RESULT_INVALID');
  end if;
  select prize_id into v_prize from yep_eggs where round = 3 and slot = p_slot and result_id is null;
  if v_prize is null then
    return jsonb_build_object('error', 'EGG_TAKEN');
  end if;
  update yep_eggs set result_id = v_result, smashed_at = now() where round = 3 and slot = p_slot;
  update yep_results set prize_id = v_prize, revealed_at = now() where id = v_result;
  update yep_rounds set updated_at = now() where round = 3;
  insert into yep_audit (action, detail)
    values ('smash_egg', jsonb_build_object('result', v_result, 'slot', p_slot));
  return jsonb_build_object('ok', true, 'id', v_result, 'slot', p_slot,
    'prize', (select name from yep_prizes where id = v_prize));
end $$;

-- Gives an absent person's place (prize or final-round seat) to someone else from the same pool.
create or replace function yep_admin_replace(p_pin text, p_result_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_res yep_results%rowtype;
  v_new bigint;
  v_new_id bigint;
begin
  if not yep__pin_ok(p_pin) then
    return jsonb_build_object('error', 'BAD_PIN');
  end if;
  select * into v_res from yep_results where id = p_result_id for update;
  if not found or v_res.replaced then
    return jsonb_build_object('error', 'RESULT_INVALID');
  end if;
  if v_res.revealed_at is not null then
    return jsonb_build_object('error', 'ALREADY_REVEALED');
  end if;
  -- Once the next round is drawn, an earlier winner can no longer change.
  if v_res.round < 3 and exists (select 1 from yep_results where round = v_res.round + 1) then
    return jsonb_build_object('error', 'NEXT_ROUND_DRAWN');
  end if;
  perform 1 from yep_rounds where round = v_res.round for update;

  if v_res.round < 3 then
    select e.member_id into v_new
      from yep_entries e
     where e.round = v_res.round
       and not exists (select 1 from yep_results x where x.round = v_res.round and x.member_id = e.member_id)
     order by gen_random_uuid()
     limit 1;
  else
    select e.member_id into v_new
      from yep_entries e
     where e.round = 2
       and not exists (select 1 from yep_results x
                        where x.round = 2 and not x.replaced and x.member_id = e.member_id)
       and not exists (select 1 from yep_results x where x.round = 3 and x.member_id = e.member_id)
     order by gen_random_uuid()
     limit 1;
  end if;
  if v_new is null then
    return jsonb_build_object('error', 'EMPTY_POOL');
  end if;

  update yep_results set replaced = true where id = v_res.id;
  insert into yep_results (round, member_id, prize_id, source, slot)
    values (v_res.round, v_new, v_res.prize_id, v_res.source, v_res.slot)
    returning id into v_new_id;
  update yep_rounds set updated_at = now() where round = v_res.round;
  insert into yep_audit (action, detail)
    values ('replace', jsonb_build_object('round', v_res.round, 'old', v_res.id, 'new', v_new_id));
  return jsonb_build_object('ok', true, 'id', v_new_id);
end $$;

-- Clears a round and every later round (rehearsals and replays). Round 0 wipes the whole event
-- (check-ins, entries, results, eggs), even after draws; members and prizes are kept.
-- Resetting round 0, 1 or 2 reopens check-in, because drawing round 2 closes it.
-- Every DELETE/UPDATE carries a WHERE: Supabase's API role runs with safeupdate, which rejects the
-- statement (HTTP 400) when there is none, even inside a security definer function.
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

revoke execute on function
  yep_set_pin(text), yep__pin_ok(text), yep__parse_uuid(text), yep__lobby(), yep__round_stats(smallint),
  yep__active(), yep__my(uuid), yep__draw_stage(), yep__check_members(jsonb)
  from public, anon, authenticated;

revoke execute on function
  yep_state(), yep_checkin(text), yep_my(text), yep_smash(text, int),
  yep_admin_overview(text), yep_admin_import(text, jsonb, jsonb), yep_admin_sync_members(text, jsonb),
  yep_admin_set_status(text, int, text), yep_admin_draw(text, int, text), yep_admin_reveal(text, int, bigint),
  yep_admin_reveal_all(text, int), yep_admin_replace(text, bigint), yep_admin_reset(text, int),
  yep_admin_smash_egg(text, bigint, int)
  from public, authenticated;

grant execute on function
  yep_state(), yep_checkin(text), yep_my(text), yep_smash(text, int),
  yep_admin_overview(text), yep_admin_import(text, jsonb, jsonb), yep_admin_sync_members(text, jsonb),
  yep_admin_set_status(text, int, text), yep_admin_draw(text, int, text), yep_admin_reveal(text, int, bigint),
  yep_admin_reveal_all(text, int), yep_admin_replace(text, bigint), yep_admin_reset(text, int),
  yep_admin_smash_egg(text, bigint, int)
  to anon;
