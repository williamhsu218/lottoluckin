# 大乐透猜猜猜

本地 PostgreSQL、Supabase 离线迁移归档、任意奖联合覆盖策略与 1,000 期回测说明见 [本地数据仓库与回测](docs/local-data-and-backtest.md)。

大乐透猜猜猜是一个基于 React + Vite 的大乐透号码生成和购买记录工具。它支持随机选号、走势分析、易经理数、历史开奖记录同步、购买记录回测和中奖结果估算。

> 仅供娱乐和个人记录使用，不构成任何购彩建议。

## 功能

- 多种彩票套餐：单式和常见复式组合
- 三种生成模式：随机漫步、任意奖联合覆盖、易经理数
- 开奖历史自动刷新：后端优先使用 Sporttery 接口，失败后回退到 500.com 抓取；Docker 版由本地 PostgreSQL 保存完整历史
- 购买记录：Docker 版只读写本地 PostgreSQL；数据库不可用时失败关闭，不切换 Supabase 或浏览器历史
- 中奖回测：按大乐透中奖等级规则展开复式票并计算命中结果
- 趋势图：历史开奖频率图表按需加载，降低首屏体积

## 技术栈

- React 19
- Vite 8
- TypeScript
- Tailwind CSS
- Express
- Netlify Functions
- Google Gemini 或 OpenAI-compatible LLM API
- Vitest

## 本地运行

```bash
npm install
npm run dev
```

默认服务地址是 `http://localhost:3000`。

## 环境变量

复制 `.env.example` 为 `.env.local` 或 `.env`，按需填写。

```bash
GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
GEMINI_MODEL_NAME="gemini-3.1-pro-preview"

LLM_API_URL=""
LLM_API_KEY=""
LLM_MODEL_NAME=""
```

AI 密钥只在服务端使用。前端会请求 `/api/ai/generate`，不会把 Gemini 或 LLM key 存入浏览器。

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

Netlify 部署时使用 `netlify.toml` 中的重定向：

- `/api/lottery/history` -> `/.netlify/functions/history`
- `/api/ai/generate` -> `/.netlify/functions/ai`

部署环境中配置 `GEMINI_API_KEY`，或者配置兼容 OpenAI 的 `LLM_API_URL`、`LLM_API_KEY`、`LLM_MODEL_NAME`。

走势分析生成时，`/api/ai/generate` 会在服务端刷新开奖历史并把本次实际使用的 `historyResults` 返回给前端，避免浏览器或云端缓存停留在旧期数。

## 项目结构

```text
src/
  App.tsx                  # 主界面和业务交互
  components/TrendChart.tsx # 按需加载的趋势图
  shared/lottery.ts        # 彩票套餐、组合展开、中奖等级规则
  shared/ai.ts             # AI prompt 和响应解析
  server/ai-service.ts     # Express AI 服务逻辑
  server/lottery-data.cjs  # 开奖历史和奖池抓取
netlify/functions/
  ai.js
  history.js
```

## 测试范围

当前单元测试覆盖：

- 组合展开
- 大乐透中奖等级映射
- 开奖历史响应解析与服务端刷新回退
- AI prompt 生成
- AI JSON/Markdown 响应解析

后续建议继续补充购买时间和开奖日匹配、奖金金额估算、本地 PostgreSQL 故障恢复测试。
