# TokenMonitor

TokenMonitor 是一个本地 Codex token 使用量监控面板。它读取当前机器上的 Codex 会话日志，按项目、会话、模型和时间统计 token 消耗，并在浏览器中展示趋势图、项目排行、会话明细、费用估算和 CSV 导出。

应用默认只访问本机 `~/.codex` 目录，不会把日志、索引缓存或统计结果上传到外部服务。运行时生成的数据会写入项目内 `data/` 目录，该目录已在 `.gitignore` 中排除。

## 功能

- 统计输入、缓存输入、输出、推理输出和总 token。
- 按最近 24 小时、7 天、30 天或全部时间筛选数据。
- 支持模型筛选、关键词搜索、会话排序和分页。
- 展示 token 趋势、token 构成、项目排行和项目汇总。
- 读取 Codex rate limit 快照并展示当前窗口用量。
- 根据内置价格表估算 OpenAI API 使用成本。
- 支持导出当前筛选条件下的会话 CSV。

## 技术栈

- React 19 + Vite
- TypeScript
- Express
- Recharts
- Vitest

## 目录结构

```text
server/              Express API、Codex 日志索引和费用估算
server/__tests__/    后端索引与 API 测试
src/                 React 前端页面、样式和 API 客户端
data/                本地索引缓存和运行输出，默认不提交
dist/                前端构建产物，默认不提交
dist-server/         后端构建产物，默认不提交
```

## 安装

需要 Node.js 20 或更高版本。

```powershell
npm.cmd install
```

## 开发运行

```powershell
npm.cmd run dev
```

开发模式下：

- 前端地址：`http://127.0.0.1:5173`
- API 地址：`http://127.0.0.1:4321`

Vite 会把 `/api` 请求代理到后端服务。

## 生产构建与启动

```powershell
npm.cmd run build
npm.cmd start
```

默认访问地址：

```text
http://127.0.0.1:4321
```

可以通过环境变量调整监听地址：

```powershell
$env:HOST = "127.0.0.1"
$env:PORT = "4321"
npm.cmd start
```

## 测试

```powershell
npm.cmd run typecheck
npm.cmd test
```

## 数据来源

默认读取以下 Codex 文件：

```text
%USERPROFILE%\.codex\sessions/**/*.jsonl
%USERPROFILE%\.codex\archived_sessions/**/*.jsonl
%USERPROFILE%\.codex\session_index.jsonl
```

也可以通过 `CODEX_HOME` 指向其他 Codex 数据目录：

```powershell
$env:CODEX_HOME = "D:\path\to\.codex"
npm.cmd start
```

索引缓存会写入：

```text
data/token-index-cache.json
```

刷新时会根据日志文件大小、修改时间和读取偏移做增量解析。需要完全重扫时，可以在页面点击刷新，或调用：

```powershell
Invoke-RestMethod -Method Post "http://127.0.0.1:4321/api/refresh?force=1"
```

## API

- `GET /api/status`：索引状态。
- `POST /api/refresh`：增量刷新；加 `?force=1` 强制重建索引。
- `GET /api/summary`：总体用量、费用估算、模型列表和 rate limit。
- `GET /api/projects`：按项目聚合的 token 使用量。
- `GET /api/sessions`：会话明细，支持分页、筛选和排序。
- `GET /api/timeline`：按天或小时聚合的趋势数据。
- `GET /api/export.csv`：导出当前筛选条件下的会话 CSV。

## 隐私说明

TokenMonitor 面向本地使用。它会解析 Codex 会话日志中的会话标题、项目路径、模型名和 token 统计信息。请不要提交 `data/`、`.env`、`node_modules/` 或构建产物到仓库；这些路径已经在 `.gitignore` 中排除。
