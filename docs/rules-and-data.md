# 数据与规则 2.1.0

对奖按期号匹配 2007、2009、2014、2019、2026 五个规则时期。生效边界与一手依据在 `src/shared/prize-rules.ts` 的注册表中。历史模式使用当期奖级及公告单注奖金；现行规则模拟独立标注。固定奖可按相应规则补全，2026 固定奖依赖开奖前奖池。浮动奖无有效公告时保留空值，不使用假定头奖金额。公告、规则推算、待补齐及人工实得金额有不同标识。人工实得金额优先，额外派奖需核验资格，自动对奖不包含。

`GET /api/lottery/history` 优先返回本地完整目录，近期刷新在后台进行。`POST /api/lottery/sync/full` 启动分页任务，`GET /api/lottery/sync/status` 查询进度；只有总量、唯一期号、连续序列及本地写入均通过才能标为 completed。中断保留已入库页，重跑幂等；开奖号码或日期冲突不覆盖本地值。旧 `/sync-all` 继续维持“近期同步”兼容语义。

历史 insert/update/delete 同事务产生 history_events，删除记录后事件保留。事件用于追踪前后状态，不宣称可防止数据库管理员篡改。新增生成批次精确关联保存的票面；旧批次缺少标识时列为 legacy_unresolved，不通过号码或时间猜配。

JSONB 补全：先构建，再执行 `npm run db:migrate:history` 获取预检摘要；核对后使用 `npm run db:migrate:history -- --apply --expected-digest=<beforeDigest>`。仅补空 JSONB，保留非空冲突、无法解析字段、原始文本、时间、购买状态及人工奖金。应用时锁定写入、校验预检摘要与迁移后原始字段摘要，同事务保存迁移审计；失败全部回滚。不要把 TEST_DATABASE_URL 指向真实库。
