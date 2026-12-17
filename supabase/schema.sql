-- YEP lucky egg basket: tables and RPC functions for Supabase (PostgreSQL 15+).
--
-- Setup:
--   1. Run this whole file once in the Supabase SQL editor.
--   2. Set the operator PIN (at least 10 characters), also in the SQL editor:
--        select yep_set_pin('<operator-pin>');
--
-- Security model:
--   * Every table has RLS enabled and no policies, and table privileges are revoked
--     from anon/authenticated. Clients can only call the SECURITY DEFINER functions below.
--   * Public functions (yep_state, yep_checkin, yep_my, yep_smash) never return emails.
--   * Admin functions (yep_admin_*) require the operator PIN.
--   * All draws happen on the server; clients only display results.
--   * Expected errors are returned as {"error": "<CODE>"} instead of raised, so that
--     audit rows (for example failed PIN attempts) are committed.

create table if not exists yep_members (
  id bigint generated always as identity primary key,
  email text not null unique check (email = lower(btrim(email))),
  name text not null check (length(btrim(name)) > 0),
  team text
);

create table if not exists yep_prizes (
  id bigint generated always as identity primary key,
  round smallint not null check (round between 1 and 3),
  name text not null check (length(btrim(name)) > 0),
  note text,
  sort_no int not null default 0
);

create table if not exists yep_rounds (
  round smallint primary key check (round between 1 and 3),
  status text not null default 'idle' check (status in ('idle', 'checkin', 'drawn', 'done')),
  updated_at timestamptz not null default now()
);

insert into yep_rounds (round) values (1), (2), (3) on conflict (round) do nothing;

create table if not exists yep_checkins (
  round smallint not null references yep_rounds (round),
  member_id bigint not null references yep_members (id) on delete cascade,
  token uuid not null default gen_random_uuid() unique,
  smashed_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (round, member_id)
);

create table if not exists yep_results (
  id bigint generated always as identity primary key,
  round smallint not null references yep_rounds (round),
  member_id bigint not null references yep_members (id) on delete cascade,
  -- Round 3 (stage) rows get their prize when the person smashes an egg; until then prize_id is null.
  prize_id bigint references yep_prizes (id) on delete cascade,
  source text not null check (source in ('checkin', 'all', 'stage')),
  slot int not null, -- rounds 1-2: display order; round 3: order of going on stage
  revealed_at timestamptz,
  replaced boolean not null default false,
  created_at timestamptz not null default now(),
  check (prize_id is not null or source = 'stage')
);

-- One active winner per prize, and one prize per member within a round.
create unique index if not exists yep_results_prize_uq on yep_results (round, prize_id) where not replaced;
create unique index if not exists yep_results_member_uq on yep_results (round, member_id) where not replaced;

-- Round 3 eggs on stage: each hides one prize, placed at random when the round is drawn.
-- Whoever smashes an egg gets its prize (result_id links the egg to that person's result).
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
alter table yep_results enable row level security;
alter table yep_eggs enable row level security;
alter table yep_config enable row level security;
alter table yep_audit enable row level security;

revoke all on yep_members, yep_prizes, yep_rounds, yep_checkins, yep_results, yep_eggs, yep_config, yep_audit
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
  -- No artificial delay: it would hold a pooled connection per guess. The 10+ character
  -- PIN makes guessing impractical; failed attempts are kept in yep_audit for review.
  insert into yep_audit (action) values ('pin_fail');
  return false;
end $$;

create or replace function yep__round_stats(p_round smallint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'round', r.round,
    'status', r.status,
    'updated_at', r.updated_at,
    'checkins', (select count(*) from yep_checkins c where c.round = r.round),
    'prizes', (select count(*) from yep_prizes p where p.round = r.round),
    'winners', (select count(*) from yep_results x where x.round = r.round and not x.replaced),
    'revealed', (select count(*) from yep_results x
                 where x.round = r.round and not x.replaced and x.revealed_at is not null),
    'source', (select x.source from yep_results x where x.round = r.round limit 1)
  )
  from yep_rounds r where r.round = p_round;
$$;

create or replace function yep__parse_uuid(p_text text) returns uuid
language plpgsql immutable as $$
begin
  if p_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return p_text::uuid;
  end if;
  return null;
end $$;

-- Phone view of one check-in token. Prize is only returned after the egg is smashed.
create or replace function yep__my(p_token uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_round smallint;
  v_member bigint;
  v_name text;
  v_smashed timestamptz;
  v_status text;
  v_prize text;
  v_won boolean;
begin
  select c.round, c.member_id, m.name, c.smashed_at
    into v_round, v_member, v_name, v_smashed
    from yep_checkins c join yep_members m on m.id = c.member_id
   where c.token = p_token;
  if not found then
    return jsonb_build_object('error', 'TOKEN_INVALID');
  end if;
  select status into v_status from yep_rounds where round = v_round;
  select p.name into v_prize
    from yep_results x join yep_prizes p on p.id = x.prize_id
   where x.round = v_round and x.member_id = v_member and not x.replaced;
  v_won := v_prize is not null;
  return jsonb_build_object(
    'round', v_round,
    'name', v_name,
    'status', v_status,
    'smashed', v_smashed is not null,
    'won', case when v_smashed is not null then v_won end,
    'prize', case when v_smashed is not null then v_prize end
  );
end $$;

-- ---------------------------------------------------------------------------
-- Public functions
-- ---------------------------------------------------------------------------

-- LED screen state. Round 1-2 winners appear only after they are revealed.
-- Round 3 (stage) shows the queue of drawn names, the prize list, and the eggs; an egg's prize
-- and the person who smashed it appear only once it is smashed.
create or replace function yep_state() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'now', now(),
    'active', (select r.round from yep_rounds r where r.status <> 'idle'
               order by r.updated_at desc limit 1),
    'rounds', (select jsonb_agg(yep__round_stats(r.round) order by r.round) from yep_rounds r),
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
       where not x.replaced and (x.revealed_at is not null or x.round = 3)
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
       where e.round = 3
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

create or replace function yep_checkin(p_round int, p_email text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_status text;
  v_member_id bigint;
  v_name text;
  v_token uuid;
begin
  if p_round not in (1, 2) then
    return jsonb_build_object('error', 'ROUND_INVALID');
  end if;
  if p_email is null or length(p_email) > 254 then
    return jsonb_build_object('error', 'EMAIL_NOT_FOUND');
  end if;
  select status into v_status from yep_rounds where round = p_round for share;
  if v_status <> 'checkin' then
    return jsonb_build_object('error', 'ROUND_NOT_OPEN');
  end if;
  select id, name into v_member_id, v_name from yep_members where email = lower(btrim(p_email));
  if not found then
    return jsonb_build_object('error', 'EMAIL_NOT_FOUND');
  end if;
  insert into yep_checkins (round, member_id) values (p_round, v_member_id)
    on conflict (round, member_id) do update set round = excluded.round
    returning token into v_token;
  return jsonb_build_object('token', v_token, 'name', v_name, 'round', p_round);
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

create or replace function yep_smash(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_token uuid := yep__parse_uuid(p_token);
  v_round smallint;
  v_member bigint;
  v_status text;
begin
  if v_token is null then
    return jsonb_build_object('error', 'TOKEN_INVALID');
  end if;
  select round, member_id into v_round, v_member from yep_checkins where token = v_token;
  if not found then
    return jsonb_build_object('error', 'TOKEN_INVALID');
  end if;
  select status into v_status from yep_rounds where round = v_round;
  if v_status not in ('drawn', 'done') then
    return jsonb_build_object('error', 'NOT_DRAWN');
  end if;
  update yep_checkins set smashed_at = coalesce(smashed_at, now()) where token = v_token;
  update yep_results set revealed_at = coalesce(revealed_at, now())
   where round = v_round and member_id = v_member and not replaced;
  return yep__my(v_token);
end $$;

-- ---------------------------------------------------------------------------
-- Admin functions (operator PIN required)
-- ---------------------------------------------------------------------------

-- Overview writes an audit row on a bad PIN, so it is VOLATILE.
create or replace function yep_admin_overview(p_pin text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
begin
  if not yep__pin_ok(p_pin) then
    return jsonb_build_object('error', 'BAD_PIN');
  end if;
  return jsonb_build_object(
    'now', now(),
    'rounds', (select jsonb_agg(yep__round_stats(r.round) order by r.round) from yep_rounds r),
    'members', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', m.id, 'email', m.email, 'name', m.name, 'team', m.team) order by m.id)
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

-- Replaces the member list and/or the prize list. Pass null to keep a list unchanged.
-- members: [{"email","name","team"}], prizes: [{"round","name","note"}]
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
    if jsonb_typeof(p_members) <> 'array' or jsonb_array_length(p_members) = 0 then
      return jsonb_build_object('error', 'INVALID_MEMBERS', 'detail', '[]'::jsonb);
    end if;
    select jsonb_agg(e.ord) into v_bad
      from jsonb_array_elements(p_members) with ordinality as e(val, ord)
     where coalesce(lower(btrim(e.val ->> 'email')), '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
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
    delete from yep_checkins;
    delete from yep_members;
    insert into yep_members (email, name, team)
    select lower(btrim(val ->> 'email')), btrim(val ->> 'name'), nullif(btrim(coalesce(val ->> 'team', '')), '')
      from jsonb_array_elements(p_members) as e(val);
  end if;

  if p_prizes is not null then
    delete from yep_prizes;
    insert into yep_prizes (round, name, note, sort_no)
    select (val ->> 'round')::smallint, btrim(val ->> 'name'),
           nullif(btrim(coalesce(val ->> 'note', '')), ''), ord
      from jsonb_array_elements(p_prizes) with ordinality as e(val, ord);
  end if;

  update yep_rounds set status = 'idle', updated_at = now();
  insert into yep_audit (action, detail) values ('import', jsonb_build_object(
    'members', (select count(*) from yep_members), 'prizes', (select count(*) from yep_prizes)));
  return jsonb_build_object('ok', true,
    'members', (select count(*) from yep_members),
    'prizes', (select count(*) from yep_prizes));
end $$;

-- Transitions: idle <-> checkin (rounds 1-2), drawn -> done, any -> same status re-shows it on the LED.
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
    null; -- only bump updated_at so the LED switches to this round
  elsif p_status = 'checkin' then
    if p_round not in (1, 2) or v_status <> 'idle' then
      return jsonb_build_object('error', 'BAD_TRANSITION');
    end if;
    if exists (select 1 from yep_rounds where status = 'checkin' and round <> p_round) then
      return jsonb_build_object('error', 'OTHER_ROUND_OPEN');
    end if;
  elsif p_status = 'idle' then
    if v_status <> 'checkin' then
      return jsonb_build_object('error', 'BAD_TRANSITION');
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
  return yep__round_stats(p_round::smallint);
end $$;

-- Draws winners for a round.
--   rounds 1-2, source 'checkin': pool = members who checked in for this round
--   rounds 1-2, source 'all'    : backup mode without phones, pool = all members
--   round 3                     : pool = members with no prize in rounds 1-2, limited to people
--                                 who checked in at least once when there are enough of them.
--                                 Drawn people form the stage queue (no prize yet), and the prizes
--                                 are hidden in numbered eggs in random order.
create or replace function yep_admin_draw(p_pin text, p_round int, p_source text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_status text;
  v_source text;
  v_present_only boolean := false;
  v_prizes int;
  v_pool int;
  v_drawn int;
begin
  if not yep__pin_ok(p_pin) then
    return jsonb_build_object('error', 'BAD_PIN');
  end if;
  select status into v_status from yep_rounds where round = p_round for update;
  if not found then
    return jsonb_build_object('error', 'ROUND_INVALID');
  end if;
  if exists (select 1 from yep_results where round = p_round) then
    return jsonb_build_object('error', 'ALREADY_DRAWN');
  end if;

  if p_round in (1, 2) then
    if p_source = 'checkin' and v_status = 'checkin' then
      v_source := 'checkin';
    elsif p_source = 'all' and v_status in ('idle', 'checkin') then
      v_source := 'all';
    else
      return jsonb_build_object('error', 'BAD_TRANSITION');
    end if;
  else
    if v_status <> 'idle' then
      return jsonb_build_object('error', 'BAD_TRANSITION');
    end if;
    v_source := 'stage';
  end if;

  select count(*) into v_prizes from yep_prizes where round = p_round;
  if v_prizes = 0 then
    return jsonb_build_object('error', 'NO_PRIZES');
  end if;

  if v_source = 'stage' then
    select count(*) >= v_prizes into v_present_only
      from yep_members m
     where not exists (select 1 from yep_results x
                        where x.round in (1, 2) and not x.replaced and x.member_id = m.id)
       and exists (select 1 from yep_checkins c where c.member_id = m.id);
  end if;

  create temporary table yep_tmp_pool on commit drop as
  select m.id, row_number() over (order by gen_random_uuid()) as rn
    from yep_members m
   where (v_source = 'checkin'
          and exists (select 1 from yep_checkins c where c.round = p_round and c.member_id = m.id))
      or v_source = 'all'
      or (v_source = 'stage'
          and not exists (select 1 from yep_results x
                           where x.round in (1, 2) and not x.replaced and x.member_id = m.id)
          and (not v_present_only or exists (select 1 from yep_checkins c where c.member_id = m.id)));

  select count(*) into v_pool from yep_tmp_pool;
  if v_pool = 0 then
    drop table yep_tmp_pool;
    return jsonb_build_object('error', 'EMPTY_POOL');
  end if;

  if v_source = 'stage' then
    insert into yep_results (round, member_id, prize_id, source, slot)
    select p_round, pool.id, null, v_source, pool.rn
      from yep_tmp_pool pool
     where pool.rn <= v_prizes;
    get diagnostics v_drawn = row_count;
    insert into yep_eggs (round, slot, prize_id)
    select p_round, row_number() over (order by gen_random_uuid()), p.id
      from yep_prizes p where p.round = p_round;
  else
    insert into yep_results (round, member_id, prize_id, source, slot)
    select p_round, pool.id, pz.id, v_source, pz.rn
      from (select p.id, row_number() over (order by gen_random_uuid()) as rn
              from yep_prizes p where p.round = p_round) pz
      join yep_tmp_pool pool on pool.rn = pz.rn;
    get diagnostics v_drawn = row_count;
  end if;
  drop table yep_tmp_pool;

  update yep_rounds set status = 'drawn', updated_at = now() where round = p_round;
  insert into yep_audit (action, detail) values ('draw', jsonb_build_object(
    'round', p_round, 'source', v_source, 'pool', v_pool, 'prizes', v_prizes,
    'drawn', v_drawn, 'present_only', v_present_only));
  return jsonb_build_object('ok', true, 'round', p_round, 'source', v_source,
    'pool', v_pool, 'prizes', v_prizes, 'drawn', v_drawn, 'present_only', v_present_only);
end $$;

-- Reveals one result (round 3 egg smashed on stage) or, with p_result_id null,
-- the next unrevealed result of p_round by slot (backup mode, one by one).
create or replace function yep_admin_reveal(p_pin text, p_round int, p_result_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
begin
  if not yep__pin_ok(p_pin) then
    return jsonb_build_object('error', 'BAD_PIN');
  end if;
  if p_round not in (1, 2) then
    return jsonb_build_object('error', 'BAD_TRANSITION'); -- round 3 uses yep_admin_smash_egg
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
  -- Stagger timestamps by slot so the LED shows them in a stable order.
  update yep_results set revealed_at = now() + (slot * interval '1 millisecond')
   where round = p_round and not replaced and revealed_at is null;
  get diagnostics v_count = row_count;
  insert into yep_audit (action, detail) values ('reveal_all', jsonb_build_object('round', p_round, 'count', v_count));
  return jsonb_build_object('ok', true, 'count', v_count);
end $$;

-- Round 3: the person on stage smashes egg p_slot and receives the prize hidden in it.
-- p_result_id null means the next person in the stage queue who has no prize yet.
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

-- Winner is absent: mark the result as replaced and draw another person for the same prize.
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
  perform 1 from yep_rounds where round = v_res.round for update;

  -- Candidates never hold any result (active or replaced) in this round.
  select m.id into v_new
    from yep_members m
   where not exists (select 1 from yep_results x where x.round = v_res.round and x.member_id = m.id)
     and (
       (v_res.source = 'checkin'
        and exists (select 1 from yep_checkins c where c.round = v_res.round and c.member_id = m.id))
       or v_res.source = 'all'
       or (v_res.source = 'stage'
           and not exists (select 1 from yep_results x
                            where x.round in (1, 2) and not x.replaced and x.member_id = m.id))
     )
   order by
     -- round 3 prefers people who checked in at least once
     case when v_res.source = 'stage'
               and exists (select 1 from yep_checkins c where c.member_id = m.id) then 0 else 1 end,
     gen_random_uuid()
   limit 1;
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

-- Clears check-ins and results of a round (rehearsal). Round 3 must be reset before rounds 1-2
-- because its pool depends on their winners.
create or replace function yep_admin_reset(p_pin text, p_round int) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not yep__pin_ok(p_pin) then
    return jsonb_build_object('error', 'BAD_PIN');
  end if;
  if p_round not in (1, 2, 3) then
    return jsonb_build_object('error', 'ROUND_INVALID');
  end if;
  if p_round in (1, 2) and exists (select 1 from yep_results where round = 3) then
    return jsonb_build_object('error', 'RESET_ROUND3_FIRST');
  end if;
  delete from yep_eggs where round = p_round;
  delete from yep_results where round = p_round;
  delete from yep_checkins where round = p_round;
  update yep_rounds set status = 'idle', updated_at = now() where round = p_round;
  insert into yep_audit (action, detail) values ('reset', jsonb_build_object('round', p_round));
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on function
  yep_set_pin(text), yep__pin_ok(text), yep__round_stats(smallint), yep__parse_uuid(text), yep__my(uuid)
  from public, anon, authenticated;

revoke execute on function
  yep_state(), yep_checkin(int, text), yep_my(text), yep_smash(text),
  yep_admin_overview(text), yep_admin_import(text, jsonb, jsonb), yep_admin_set_status(text, int, text),
  yep_admin_draw(text, int, text), yep_admin_reveal(text, int, bigint), yep_admin_reveal_all(text, int),
  yep_admin_replace(text, bigint), yep_admin_reset(text, int), yep_admin_smash_egg(text, bigint, int)
  from public, authenticated;

grant execute on function
  yep_state(), yep_checkin(int, text), yep_my(text), yep_smash(text),
  yep_admin_overview(text), yep_admin_import(text, jsonb, jsonb), yep_admin_set_status(text, int, text),
  yep_admin_draw(text, int, text), yep_admin_reveal(text, int, bigint), yep_admin_reveal_all(text, int),
  yep_admin_replace(text, bigint), yep_admin_reset(text, int), yep_admin_smash_egg(text, bigint, int)
  to anon;
