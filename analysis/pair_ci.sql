with latest as (
  select id
  from backtest_runs
  where status = 'completed'
  order by completed_at desc
  limit 1
), pairs as (
  select
    weak.package_id,
    weak.target_draw_num,
    weak.won_any::int - uniform.won_any::int as trend_diff,
    uniform.won_any::int - random.won_any::int as coverage_diff
  from backtest_outcomes weak
  join latest on latest.id = weak.run_id
  join backtest_outcomes uniform
    on uniform.run_id = weak.run_id
   and uniform.package_id = weak.package_id
   and uniform.target_draw_num = weak.target_draw_num
   and uniform.strategy = 'coverage_uniform_v1'
  join backtest_outcomes random
    on random.run_id = weak.run_id
   and random.package_id = weak.package_id
   and random.target_draw_num = weak.target_draw_num
   and random.strategy = 'random_v1'
  where weak.strategy = 'coverage-any-prize-v1'
)
select
  package_id,
  round(avg(trend_diff)::numeric * 100, 3) as trend_lift_pp,
  round((avg(trend_diff) - 1.96 * stddev_samp(trend_diff) / sqrt(count(*)))::numeric * 100, 3) as trend_ci_low_pp,
  round((avg(trend_diff) + 1.96 * stddev_samp(trend_diff) / sqrt(count(*)))::numeric * 100, 3) as trend_ci_high_pp,
  round(avg(coverage_diff)::numeric * 100, 3) as coverage_lift_pp,
  round((avg(coverage_diff) - 1.96 * stddev_samp(coverage_diff) / sqrt(count(*)))::numeric * 100, 3) as coverage_ci_low_pp,
  round((avg(coverage_diff) + 1.96 * stddev_samp(coverage_diff) / sqrt(count(*)))::numeric * 100, 3) as coverage_ci_high_pp
from pairs
group by package_id
order by package_id;
