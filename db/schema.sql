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
