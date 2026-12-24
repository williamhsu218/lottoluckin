# LottoLuck 本地数据仓库与回测

## 当前正式架构

- 正式主机：`192.168.14.70`
- 应用入口：端口 `3010`
- 应用容器：`lottoluck`
- 数据库容器：`lottoluck-postgres`（PostgreSQL 18，仅绑定远端主机 `127.0.0.1:54321`）
- 持久卷：`lottoluck_postgres18_data`
- 正式生成策略：`coverage-objective-v3`

Supabase 仅保留为离线、只读迁移来源，不删除、不改写。正式应用不再加载 Supabase 配置，也不把它作为运行时回退；历史账本、生成批次、策略版本和回测结果只使用本地 PostgreSQL，数据库不可用时失败关闭。

## 数据表

- `official_draws`：官方开奖快照。
- `draw_history`：历史生成与实购账本，兼容原 Supabase 字段。
- `generation_batches`：每次生成的策略版本、截止期号、目标期号、号码和诊断。
- `strategy_versions`：策略说明、权重和启用状态。
- `migration_audits`：每次迁移的源/目标计数与摘要校验。
- `backtest_runs`：回测运行元数据与汇总。
- `backtest_outcomes`：逐票种、逐目标期、逐策略的命中标签。

模式由 [`db/schema.sql`](../db/schema.sql) 初始化。应用启动时只执行幂等 DDL。

## 迁移与校验

| 数据集 | 源端 | 本地 | 校验 |
|---|---:|---:|---|
| 官方完整历史快照 | 2,905 | 2,905 | SHA-256 一致 |
| Supabase `draw_history` | 190 | 190 | SHA-256 一致 |
| Supabase `official_draws` | 70 | 70 | SHA-256 一致 |

迁移脚本：

- `npm run db:import:official`
- `npm run db:import:supabase`（从标准输入读取只读导出 JSON）

迁移完成后必须确认 `migration_audits.verified = true`，并再次检查 Supabase 的行数和身份摘要未变化。

## 1,000 期回测

- 运行 ID：`2d32fa7b-e3e0-426d-a39d-50fe3ac45307`
- 目标期：最新 1,000 期。
- 历史窗口：每个目标期只读取此前 50 期。
- 规模：6 个票种 × 3 个策略 × 1,000 期 = 18,000 条结果。

关键结论：

- 12% 历史弱趋势相对纯覆盖的 6 个配对 95% 置信区间全部跨过 0，未证明稳定增益。
- 纯覆盖相对随机基线在 28/58/88 元套票上有显著正向增量。
- 标准 5 注采用最大覆盖，另有 50 个固定种子、50,000 张票的回测支持。

2.3.0 延续“历史不参与概率加权”的结论，并升级为 `coverage-objective-v3`：复式先展开为标准注，全票零重复；按下一目标期排除全部已购标准注；从多组分散、随机与集中候选票中按任意奖、三等奖以上或多奖并中目标选择。“多奖并中”直接比较同期开奖至少两注中奖的固定均匀样本命中率，不再用号码重叠代替中奖事件。任意奖回执使用固定均匀组合样本估算，一至三等奖和一等奖使用完整组合空间精确计数。既有 1,000 期结果仍是历史验证，不代表未来收益。完整旧版读数见 [`analysis/lottoluck_all_package_backtest_report.ipynb`](../analysis/lottoluck_all_package_backtest_report.ipynb)。

## 部署与回滚

正式 Compose 文件为 [`compose.yaml`](../compose.yaml)。发布前必须完成候选镜像、独立端口健康检查、数据库备份和源码哈希核验。

本次远端备份：

- 源码/认证数据/容器信息：`D:\LottoLuck\releases\backup-20260804-1514`
- PostgreSQL 自定义格式备份：`lottoluck-post-migration.dump`
- 回滚镜像：`lottoluck:backup-20260804-1514`

回滚时先停止正式写入，保留当前数据库卷，再把回滚镜像标记为 `lottoluck:latest` 并用 Compose 重建应用。只有数据库本身需要回退时，才在独立恢复库验证 `pg_restore` 后切换，禁止直接覆盖唯一正式卷。
