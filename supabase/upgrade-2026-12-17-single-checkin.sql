-- Upgrade from the per-round check-in schema (first deploy, 2026-12-17) to the single
-- check-in schema. Run this file first, then supabase/schema.sql.
--
-- It DELETES all members, prizes, check-ins and results. Only run it before real data is
-- loaded, or after exporting the CSV. The operator PIN (yep_config) and yep_audit are kept.

-- Old function signatures that no longer exist in schema.sql must go, or anon keeps access.
drop function if exists yep_checkin(int, text);
drop function if exists yep_smash(text);

-- Current signatures are recreated by schema.sql.
drop function if exists yep_state();
drop function if exists yep_checkin(text);
drop function if exists yep_my(text);
drop function if exists yep_smash(text, int);
drop function if exists yep_admin_overview(text);
drop function if exists yep_admin_import(text, jsonb, jsonb);
drop function if exists yep_admin_sync_members(text, jsonb);
drop function if exists yep_admin_set_status(text, int, text);
drop function if exists yep_admin_draw(text, int, text);
drop function if exists yep_admin_reveal(text, int, bigint);
drop function if exists yep_admin_reveal_all(text, int);
drop function if exists yep_admin_smash_egg(text, bigint, int);
drop function if exists yep_admin_replace(text, bigint);
drop function if exists yep_admin_reset(text, int);
drop function if exists yep__my(uuid);
drop function if exists yep__round_stats(smallint);
drop function if exists yep__lobby();
drop function if exists yep__active();
drop function if exists yep__draw_stage();
drop function if exists yep__check_members(jsonb);
drop function if exists yep__parse_uuid(text);

drop table if exists yep_eggs;
drop table if exists yep_results;
drop table if exists yep_entries;
drop table if exists yep_checkins;
drop table if exists yep_rounds;
drop table if exists yep_prizes;
drop table if exists yep_members;
