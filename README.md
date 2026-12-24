# LottoLuck 2.7.0

2.7.0 完成计算隔离、服务端一致性与工程安全加固：

- Worker 线程隔离：将号码生成、覆盖率分析与单组重抽迁至独立的 `dist/generation-worker.js` 工作线程，避免高耗时计算阻塞 API 事件循环，支持队列上限、任务超时与自动重建。
- 索引化目标期查询：`purchasedDrawsForTarget` 按 `metadata->>'target_draw_num'` 过滤并保留无目标期历史记录的向后兼容查询。
- 服务端去重重抽与用户偏好持久化：新增 `POST /api/generate/reroll`（按目标期与已购池严格去重，并失效旧概率回执）以及 `GET`/`PUT /api/data/preferences`（写入 PostgreSQL）。
- 安全加固：移除内置管理员默认口令，首次初始化改为环境变量驱动或生成一次性随机口令并强制首次登录修改；启用 CSP 与基础安全响应头、登录失败限流及号码计算请求限流。
- 严格类型与 CI：开启 TypeScript `strict: true`，新增 GitHub Actions 工作流（`.github/workflows/ci.yml`），覆盖 `verify`、`verify:artifact` 与 PostgreSQL 集成测试。

2.6.2 已修复联合覆盖生成被开奖刷新卡住的问题：所有模式使用本地权威快照生成，后台刷新具有整体超时与重试恢复。详见 [号码生成修复验收](docs/releases/2026-11-02-2.6.2-generation-timeout.md)。

本地 PostgreSQL、Supabase 离线迁移归档、任意奖联合覆盖策略与 1,000 期回测说明见 [本地数据仓库与回测](docs/local-data-and-backtest.md)。

大乐透猜猜猜是一个基于 React + Vite 的大乐透号码生成和购买记录工具。它支持随机选号、走势分析、易经理数、历史开奖记录同步、购买记录回测和中奖结果估算。

> 仅供娱乐和个人记录使用，不构成任何购彩建议。

## 功能

- 多种彩票套餐：标准 1/5 注，以及官方 18/28/36/58/66/88 元套票；支持基本和追加投注
- 36 元套票：8 注单式 + 1 组 5+5 复式，共 18 注，追加 54 元；66 元套票：5 注单式 + 1 组 6+3 复式 + 1 组 5+5 复式，共 33 注，追加 99 元。依据 [体彩中心 2026-09-30 官方公告](https://www.gstc.org.cn/newsDetail/160700/80320)，新品与六款套票追加功能于 2026-10-09 上线。
- 三种生成模式：随机漫步、可选目标联合覆盖、易经理数（三钱法起卦生成随机种子，再均匀抽号，卦象不参与加权）；所有新票先按目标期与已购票池去重
- 全部号码在服务端本地生成，不调用任何外部大模型服务
- 开奖历史自动刷新：后端优先使用 Sporttery 接口，失败后回退到 500.com 抓取；Docker 版由本地 PostgreSQL 保存完整历史
- 购买记录：Docker 版只读写本地 PostgreSQL；数据库不可用时失败关闭，不切换 Supabase 或浏览器历史
- 中奖回测：按大乐透中奖等级规则展开复式票并计算命中结果
- 期望回报：概率回执按现行规则精确计算三至七等奖的整票期望回收（一、二等奖为浮动奖金，不计入），期望只由注数决定，与选号方式无关
- 趋势图：历史开奖频率图表按需加载，降低首屏体积

## 技术栈

- React 19
- Vite 8
- TypeScript
- Tailwind CSS
- Express
- Vitest

## 本地运行

```bash
npm ci
npm run dev
```

默认服务地址是 `http://localhost:3000`。

## 环境变量

复制 `.env.example` 为 `.env.local` 或 `.env`，按需填写。生产环境只需要 `DATABASE_URL`（Docker 版由 Compose 注入）和可选的 `POSTGRES_PASSWORD`。

首次初始化管理员账户时可通过 `ADMIN_USERNAME`（默认 `admin`）与 `ADMIN_PASSWORD`（至少 8 位）指定初始凭证；若未设置 `ADMIN_PASSWORD`，服务会生成一次性随机密码并打印到启动日志。无论初始密码是通过 `ADMIN_PASSWORD` 提供还是自动生成，首次登录后均必须修改。

2.4.0 起已移除 Gemini / OpenAI-compatible 大模型接入：不再读取 `GEMINI_*`、`LLM_*` 环境变量，设置页不再提供模型连接，`/api/settings/llm` 与 `/api/ai/generate` 已下线。号码生成统一走 `POST /api/generate`，全部在本地完成。

## 数据边界

正式运行时，历史账本、开奖历史、生成批次和回测结果全部使用本地 PostgreSQL。Supabase 仅保留为离线迁移来源，前端不再创建 Supabase Client，不提供 URL、Key 或云端账号配置，也不会在本地数据库检查期间切换数据源。旧浏览器中的 Supabase URL、Key 和 Auth 会话会在应用启动时清理。

## 常用命令

```bash
npm run dev
npm run lint
npm run test
npm run build
npm run start
```

## 部署

远端 Windows Docker 正式构建与切换统一使用：

```powershell
Set-Location D:\LottoLuck
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\ops\Deploy-LottoLuck.ps1
```

脚本会在构建前读取当前健康容器的真实镜像 ID，构建并切换成功后把旧现网镜像标记为 `lottoluck:rollback`，保留新现网 `lottoluck:latest`，再删除该仓库的其他历史标签和未引用镜像。因此每次成功构建部署后只剩当前运行版本与一个回滚版本。若新容器未在超时内健康，脚本会自动恢复原现网镜像，且不会执行历史镜像清理。

只整理已有镜像、不重新构建时使用：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\ops\Deploy-LottoLuck.ps1 -CleanupOnly
```

首次整理如尚无标准 `lottoluck:rollback` 标签，必须明确指定已验证的回滚镜像，例如 `-RollbackSource lottoluck:<现有回滚标签>`。可先追加 `-WhatIf` 查看精确清理清单。清理范围严格限制为 `lottoluck` 仓库；不会执行全局 `docker image prune` / `docker builder prune`，也不会触碰 PostgreSQL 镜像、数据卷、其他项目镜像或 BuildKit 缓存。

`Dockerfile` 构建阶段强制运行类型检查与单元测试。构建产物带 `dist/release-manifest.json`，记录源码摘要、Node 版本及各资源 SHA-256；`/api/health` 返回版本和源码摘要。正式切换前仍需验证数据库备份、独立恢复、PostgreSQL 集成测试和受影响页面；候选验收不等于正式部署。

生成时，服务端根据最新官方期号确定下一目标期，把该期全部实购票展开为标准注并排除重复；新票也必须在复式展开后保持全局唯一。`/api/history` 保存前再次核对目标期与已购池，并在同一事务内保存最终票面和生成批次。换注创建新记录，通过父记录 ID 和票面版本保留关系，已购原记录保持原号码。

### 数据与认证约定

- 配置 `DATABASE_URL` 时，PostgreSQL 是认证与会话的权威存储。数据库不可用时初始化或操作失败，不回退到旧 JSON。
- 旧 JSON 只在首次创建数据库账户/设置时作为迁移输入。迁移标记在 `system_settings` 中；已有账户的空会话表不会重新导入旧会话。
- 无数据库的开发模式使用 `auth-state.json` 原子保存账户与会话；从旧 `auth.json` 和 `sessions.json` 一次性读取。原文件保留供受控回滚使用，可能过时。
- JSON 备份版本为 `2.0`，支持旧 `1.0` 和数组格式。预览新增、重复、冲突和无效记录；只导入新增 ID，不覆盖已存在历史。任何无效记录停止整批；写入异常回滚整批。导入上限 32 MB，保留原时间、来源和 JSONB 空值，记录迁移摘要。
- “同步近期开奖”更新近期窗口；“完整目录同步”分页抓取并校验总数、唯一期号和缺期，失败或部分完成均明确显示。上游不可用时继续返回本地已保存历史。
- 历史回测默认按开奖期号选择当期规则和公告奖金，另提供现行规则模拟；缺失金额显示待补齐，人工实得金额优先。规则、完整同步和 JSONB 迁移操作见 [数据与规则](docs/rules-and-data.md)。

### 2.3.0 运行与维护

工作台可选择“任意奖覆盖”“三等奖以上”“多奖并中”目标，并显示目标期、唯一标准注、同期开奖已购池、任意奖估算及精确的一至三等奖/一等奖组合概率。历史开奖频次不参与下一期概率加权。五个页面共享完整开奖快照，加载和认证失效统一处理。发布清单包含规则、策略、schema 与资源摘要，运行容器可执行 `npm run verify:artifact` 逐项核验。正式部署、概率验收与回滚材料见 [2.3.0 正式发布记录](docs/releases/2026-09-17-2.3.0-production.md)。

## 项目结构

```text
src/App.tsx                  # 路由与页面数据组合
src/features/                # 工作台、历史、走势、回测与设置
src/shared/ticket.ts          # 票面校验、版本与复制格式
src/server/routes/           # API 与异步错误处理
src/server/local-store.ts    # PostgreSQL 事务与数据持久化
src/server/history-backup.ts # 备份协议与导入校验
src/server/admin-auth.ts     # 管理员认证与会话
scripts/write-release-manifest.mjs
```

## 测试范围

常规检查：`npm run verify`。真实数据库回归：在独立的 `lottoluck_qa` 数据库设置 `TEST_DATABASE_URL`，执行 `npm run test:postgres`；未设置时默认测试会明确跳过数据库用例，专用命令则拒绝运行。

数据库测试为每个用例创建并删除独立 schema，覆盖备份往返、重复与冲突保留、导入中断、生成关联事务、密码变更中断、旧会话失效、设置写失败、异步 API 错误与离线开奖读取。React 状态测试覆盖等待保存、重抽版本、套餐冻结、锁定号码、失败恢复与完整分页。禁止将测试连接指向正式库。


### 2.5.0 精确覆盖（2026-10-20 已正式部署）

`coverage-objective-v4` 在相同票包、预算、锁定号码和目标期已购池下，用全部 21,425,712 种合法开奖结果的精确联合覆盖代替两两重叠近似评分。保留原来的 32 组候选，再尝试最多 24 次局部换号，只接受目标精确概率严格增加的结果。任意奖目标最大化已购池与新票的联合覆盖；三等奖以上目标按精确并集择优；多奖并中保留原有独立样本选号方式。新回执的任意奖为精确概率，旧历史回执继续标注估算。历史频次、卦象和 AI 评分不改变单注中奖概率。

复现实验：`COVERAGE_BASELINE_ROOT=<冻结的 v3 源码根目录> npm run validate:coverage -- <输出 JSON 路径>`。默认冻结快照位于 `releases/2.5.0-coverage-research-20261020/baseline`。实验覆盖全部八种票包、空已购池与含已购复式/锁定号码两种场景，每组八个预先固定的生成种子；另一套按球号数组枚举的参考程序核对完整组合空间，保留负向和零变化结果。

实验分别报告任意奖、多奖并中、固定奖盈利及回本概率。一、二等奖奖金浮动，因此盈利给出上下界，不填入假设奖金；奖池低于/达到 8 亿元分别计算，盈利要求回收严格大于投入。提高任意奖覆盖不保证盈利或多奖并中同时提高，也不改变固定奖期望回收。2026-10-20 已部署至正式 3010 端口，保留 2.4.1 镜像回滚。部署后实际生成、自动保存和独立复算概率回执均通过，另修复备用源取整奖池金额覆盖官方分精度值的问题；见 [2.5.0 正式发布验收](docs/releases/2026-10-20-2.5.0-production.md)。

本次空已购池对照结果（每种票包 8 个固定种子；均为基本投注；数值为整票概率的百分点变化）：

| 票包 | 旧版任意奖 | 2.5.0 任意奖 | 增加百分点 | 固定奖盈利概率变化（≥8亿档） |
| --- | ---: | ---: | ---: | ---: |
| 标准1注 | 6.670% | 6.670% | +0.000 | +0.000 |
| 标准5注 | 32.279% | 32.279% | +0.000 | +0.000 |
| 18元 | 46.557% | 46.806% | +0.249 | -0.357 |
| 28元 | 53.377% | 53.525% | +0.148 | -0.342 |
| 36元 | 61.954% | 62.496% | +0.542 | -0.114 |
| 58元 | 55.025% | 55.165% | +0.140 | -0.010 |
| 66元 | 59.866% | 60.340% | +0.475 | -0.093 |
| 88元 | 52.698% | 53.106% | +0.408 | -0.013 |

全部 128 对组合的目标联合覆盖均未下降，102 对严格增加。固定奖盈利概率是总盈利概率的下界；一、二等奖浮动奖金的影响范围在完整报告中单列。提高任意奖覆盖不能宣传为提高单注预测能力或增加期望收益。完整数字、种子、前后票面、两档奖池与盈利上下界见[精确对照 JSON](releases/2.5.0-coverage-research-20261020/comparison.json)，可审查改动见[源码补丁](releases/2.5.0-coverage-research-20261020/source-changes.patch)。
