create extension if not exists pgcrypto;

create table if not exists schema_versions (
  version text primary key,
  applied_at timestamptz not null default now()
);

insert into schema_versions (version)
values ('20260804_local_warehouse_v1')
on conflict (version) do nothing;

create table if not exists official_draws (
  id uuid primary key default gen_random_uuid(),
  lottery_draw_num text not null unique,
  lottery_draw_result text not null,
  lottery_draw_time text not null,
  pool_balance_after_draw text,
  source text not null default 'official_api',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists official_draws_time_idx
  on official_draws (lottery_draw_time desc, lottery_draw_num desc);

create table if not exists draw_history (
  id uuid primary key default gen_random_uuid(),
  source_user_id uuid,
  front text not null,
  back text not null default '[]',
  excluded text not null default '{}',
  purchased boolean not null default false,
  created_at timestamptz not null default now(),
  imported_at timestamptz,
  source_system text not null default 'local'
);

create index if not exists draw_history_created_idx
  on draw_history (created_at desc);

create table if not exists strategy_versions (
  id text primary key,
  objective text not null,
  description text not null,
  trend_weight numeric(5,4) not null default 0,
  active boolean not null default false,
  created_at timestamptz not null default now()
);

insert into strategy_versions (id, objective, description, trend_weight, active)
values
  ('random-v1', 'baseline', '独立均匀抽样基线', 0, false),
  ('coverage-any-prize-v1', 'any_prize', '第一版联合覆盖与12%历史弱权重实验', 0.12, false),
  ('coverage-any-prize-v2', 'any_prize', '扩大整票联合覆盖；历史仅用于近期号码防复制和诊断，不参与概率加权', 0, true)
on conflict (id) do update set
  objective = excluded.objective,
  description = excluded.description,
  trend_weight = excluded.trend_weight,
  active = excluded.active;

create table if not exists generation_batches (
  id uuid primary key default gen_random_uuid(),
  history_record_id uuid references draw_history(id) on delete set null,
  package_id text not null,
  mode text not null,
  strategy_version text references strategy_versions(id),
  source text not null,
  source_detail text,
  history_cutoff_draw_num text,
  history_sample_size integer not null default 0,
  draws jsonb not null,
  diagnostics jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists generation_batches_created_idx
  on generation_batches (created_at desc);
create index if not exists generation_batches_package_idx
  on generation_batches (package_id, created_at desc);

create table if not exists migration_audits (
  id uuid primary key default gen_random_uuid(),
  source_system text not null,
  source_project text,
  table_name text not null,
  source_count bigint not null,
  local_count bigint not null,
  source_digest text not null,
  local_digest text not null,
  verified boolean not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists backtest_runs (
  id uuid primary key default gen_random_uuid(),
  strategy_version text not null,
  snapshot_digest text not null,
  target_periods integer not null,
  history_window integer not null,
  seed integer not null,
  status text not null default 'running',
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  summary jsonb not null default '{}'::jsonb
);

create table if not exists backtest_outcomes (
  run_id uuid not null references backtest_runs(id) on delete cascade,
  package_id text not null,
  strategy text not null,
  target_draw_num text not null,
  won_any boolean not null,
  best_level integer not null default 0,
  winning_lines integer not null default 0,
  label jsonb not null default '{}'::jsonb,
  primary key (run_id, package_id, strategy, target_draw_num)
);

create index if not exists backtest_outcomes_summary_idx
  on backtest_outcomes (run_id, package_id, strategy, won_any);

create table if not exists admin_users (
  username text primary key,
  salt text not null,
  password_hash text not null,
  must_change_password boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists admin_sessions (
  token_hash text primary key,
  username text not null references admin_users(username) on delete cascade,
  expires_at bigint not null,
  created_at timestamptz not null default now()
);

create index if not exists admin_sessions_expires_idx
  on admin_sessions (expires_at);

create table if not exists system_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

alter table draw_history add column if not exists draws jsonb;
alter table draw_history add column if not exists metadata jsonb;


insert into schema_versions (version) values ('20260908_stable_v2_0_1') on conflict (version) do nothing;

-- v2.1.0 additive only: legacy text and settlement values remain authoritative.
alter table official_draws add column if not exists official_payload jsonb not null default '{}'::jsonb;
create table if not exists official_sync_runs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running','completed','partial','failed')),
  progress jsonb not null default '{}'::jsonb
);
create index if not exists official_sync_runs_started on official_sync_runs(started_at desc);
create table if not exists history_events (
  id bigint generated always as identity primary key,
  record_id uuid not null,
  kind text not null,
  before_value jsonb,
  after_value jsonb,
  occurred_at timestamptz not null default clock_timestamp()
);
create index if not exists history_events_record on history_events(record_id, id);
create or replace function capture_history_event() returns trigger language plpgsql as $$
begin
  if TG_OP = 'UPDATE' and to_jsonb(OLD) = to_jsonb(NEW) then return NEW; end if;
  insert into history_events(record_id, kind, before_value, after_value)
  values (coalesce(NEW.id, OLD.id),
    case when TG_OP = 'INSERT' then 'created' when TG_OP = 'DELETE' then 'deleted'
      when OLD.purchased is distinct from NEW.purchased then case when NEW.purchased then 'purchased' else 'unpurchased' end
      when OLD.excluded is distinct from NEW.excluded then 'metadata_changed'
      when OLD.draws is distinct from NEW.draws or OLD.metadata is distinct from NEW.metadata then 'jsonb_migrated'
      else 'updated' end,
    case when TG_OP <> 'INSERT' then to_jsonb(OLD) else null end,
    case when TG_OP <> 'DELETE' then to_jsonb(NEW) else null end);
  return coalesce(NEW, OLD);
end $$;
drop trigger if exists draw_history_audit on draw_history;
create trigger draw_history_audit after insert or update or delete on draw_history for each row execute function capture_history_event();
insert into schema_versions(version) values ('20260908_trusted_v2_1_0') on conflict do nothing;
insert into schema_versions(version) values ('20260908_experience_v2_2_0') on conflict do nothing;

-- v2.3.0: bind generated and purchased portfolios to the next draw and keep
-- probability optimization auditable without rewriting earlier history.
alter table generation_batches add column if not exists target_draw_num text;
alter table generation_batches add column if not exists target_draw_date date;
create index if not exists generation_batches_target_draw_idx
  on generation_batches (target_draw_num, created_at desc);
create index if not exists draw_history_purchased_target_idx
  on draw_history ((metadata->>'target_draw_num'), created_at desc)
  where purchased = true;

insert into strategy_versions (id, objective, description, trend_weight, active)
values
  ('random-deduplicated-v2', 'baseline', '独立均匀抽样，并对复式展开结果和同期开奖已购池去重', 0, false),
  ('coverage-objective-v3', 'selectable', '目标期已购池去重；支持任意奖、三等奖以上和多奖并中目标；历史不参与概率加权', 0, true)
on conflict (id) do update set
  objective = excluded.objective,
  description = excluded.description,
  trend_weight = excluded.trend_weight,
  active = excluded.active;

update strategy_versions
   set active = false
 where id in ('coverage-any-prize-v1', 'coverage-any-prize-v2');

insert into schema_versions(version) values ('20260917_probability_v2_3_0') on conflict do nothing;

insert into strategy_versions (id, objective, description, trend_weight, active)
values
  ('iching-seeded-uniform-v1', 'baseline', '易经模式：三钱法起卦生成随机种子，号码均匀抽样并对同期已购池去重；卦象不参与加权', 0, false)
on conflict (id) do update set
  objective = excluded.objective,
  description = excluded.description,
  trend_weight = excluded.trend_weight,
  active = excluded.active;

insert into schema_versions(version) values ('20261001_iching_uniform_no_llm') on conflict do nothing;

-- Additive candidate strategy registration; earlier history keeps its version.
insert into strategy_versions (id, objective, description, trend_weight, active)
values ('coverage-objective-v4', 'selectable', '任意奖与一至三等奖使用精确联合覆盖择优和局部改进；保留锁定号码与目标期已购池去重；历史不参与概率加权', 0, true)
on conflict (id) do update set objective = excluded.objective,
  description = excluded.description, trend_weight = excluded.trend_weight, active = excluded.active;
update strategy_versions set active = false where id = 'coverage-objective-v3';
insert into schema_versions(version) values ('20261020_exact_coverage_v2_5_0') on conflict do nothing;
