import {
  Activity,
  ArrowDownToLine,
  CheckCircle2,
  CircleSlash2,
  CircleDollarSign,
  Database,
  FolderKanban,
  Gauge,
  BarChart3,
  Info,
  RefreshCw,
  Search,
  TerminalSquare
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from "recharts";
import { api, ProjectSummary, QueryState, SessionRow, Summary, TimelinePoint } from "./api";

const COLORS = ["#2563eb", "#16a34a", "#f59e0b", "#dc2626", "#7c3aed", "#0891b2"];

type TrendKey = "totalTokens" | "cachedInputTokens" | "outputTokens" | "inputTokens" | "reasoningOutputTokens";

const trendSeries: Array<{ key: TrendKey; label: string; color: string }> = [
  { key: "totalTokens", label: "总量", color: "#2563eb" },
  { key: "cachedInputTokens", label: "缓存", color: "#0f9f8f" },
  { key: "outputTokens", label: "输出", color: "#93c5fd" },
  { key: "inputTokens", label: "输入", color: "#3b82f6" },
  { key: "reasoningOutputTokens", label: "推理", color: "#8b5cf6" }
];

const initialQuery: QueryState = {
  range: "30d",
  search: "",
  model: "",
  sort: "updated_desc",
  granularity: "day",
  page: 1,
  pageSize: 20
};

function formatTokens(value: number) {
  if (value >= 1_000_000_000) {
    return `${(value / 1_000_000_000).toFixed(2)}B`;
  }
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(2)}M`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1)}K`;
  }
  return String(value);
}

function tooltipTokens(value: unknown) {
  return formatTokens(Number(value ?? 0));
}

function formatDate(value: string) {
  if (!value) {
    return "-";
  }
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(value));
}

function formatBucketTick(value: string, granularity: string) {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }
  if (granularity === "hour") {
    return new Intl.DateTimeFormat("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).format(parsed);
  }
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit"
  }).format(parsed);
}

function formatBucketTooltip(value: string, granularity: string) {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: granularity === "hour" ? "2-digit" : undefined,
    minute: granularity === "hour" ? "2-digit" : undefined,
    hour12: false
  }).format(parsed);
}

function formatUsd(value: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: value >= 100 ? 0 : 2
  }).format(value);
}

function StatCard({
  title,
  value,
  detail,
  icon
}: {
  title: string;
  value: string;
  detail: string;
  icon: ReactNode;
}) {
  return (
    <section className="stat-card">
      <div className="stat-icon">{icon}</div>
      <div>
        <p>{title}</p>
        <strong>{value}</strong>
        <span>{detail}</span>
      </div>
    </section>
  );
}

function EmptyState({ text }: { text: string }) {
  return <div className="empty-state">{text}</div>;
}

export function App() {
  const [query, setQuery] = useState<QueryState>(initialQuery);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [timeline, setTimeline] = useState<TimelinePoint[]>([]);
  const [sessionTotal, setSessionTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [trendScale, setTrendScale] = useState<"linear" | "log">("linear");
  const [visibleTrend, setVisibleTrend] = useState<Record<TrendKey, boolean>>({
    totalTokens: true,
    cachedInputTokens: true,
    outputTokens: true,
    inputTokens: true,
    reasoningOutputTokens: true
  });

  async function load(nextQuery = query) {
    setLoading(true);
    setError("");
    try {
      const [summaryData, projectData, sessionData, timelineData] = await Promise.all([
        api.summary(nextQuery),
        api.projects(nextQuery),
        api.sessions(nextQuery),
        api.timeline(nextQuery)
      ]);
      setSummary(summaryData);
      setProjects(projectData.data);
      setSessions(sessionData.data);
      setSessionTotal(sessionData.total);
      setTimeline(timelineData.data);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load(query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query.range, query.model, query.sort, query.granularity, query.page, query.pageSize]);

  const composition = useMemo(() => {
    if (!summary) {
      return [];
    }
    return [
      { name: "输入", value: summary.usage.inputTokens },
      { name: "输出", value: summary.usage.outputTokens },
      { name: "缓存输入", value: summary.usage.cachedInputTokens },
      { name: "推理输出", value: summary.usage.reasoningOutputTokens }
    ].filter((item) => item.value > 0);
  }, [summary]);

  const trendChartData = useMemo(() => {
    if (trendScale === "linear") {
      return timeline;
    }
    return timeline.map((point) => ({
      ...point,
      totalTokens: point.totalTokens > 0 ? point.totalTokens : null,
      cachedInputTokens: point.cachedInputTokens > 0 ? point.cachedInputTokens : null,
      outputTokens: point.outputTokens > 0 ? point.outputTokens : null,
      inputTokens: point.inputTokens > 0 ? point.inputTokens : null,
      reasoningOutputTokens: point.reasoningOutputTokens > 0 ? point.reasoningOutputTokens : null
    }));
  }, [timeline, trendScale]);

  const periodTotal = useMemo(() => timeline.reduce((sum, point) => sum + point.totalTokens, 0), [timeline]);
  const uncachedInputTokens = Math.max((summary?.usage.inputTokens ?? 0) - (summary?.usage.cachedInputTokens ?? 0), 0);
  const topProjects = projects.slice(0, 8);
  const pageCount = Math.max(Math.ceil(sessionTotal / query.pageSize), 1);

  function updateQuery(patch: Partial<QueryState>) {
    setQuery((current) => ({ ...current, ...patch, page: patch.page ?? 1 }));
  }

  async function refresh(force = false) {
    setRefreshing(true);
    setError("");
    try {
      await api.refresh(force);
      await load(query);
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : "刷新失败");
    } finally {
      setRefreshing(false);
    }
  }

  function toggleTrend(key: TrendKey) {
    setVisibleTrend((current) => ({
      ...current,
      [key]: !current[key]
    }));
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div>
          <span className="eyebrow">Codex Local Analytics</span>
          <h1>Codex Token Monitor</h1>
          <p>本机解析 Codex 会话日志，按项目、时间和会话统计真实 token 使用量。</p>
        </div>
        <div className="top-actions">
          <a className="icon-button" href={api.exportUrl(query)} title="导出 CSV">
            <ArrowDownToLine size={18} />
            <span>导出</span>
          </a>
          <button className="icon-button" onClick={() => void refresh(false)} disabled={refreshing} title="增量刷新">
            <RefreshCw size={18} className={refreshing ? "spin" : ""} />
            <span>{refreshing ? "刷新中" : "刷新"}</span>
          </button>
        </div>
      </header>

      <section className="filters">
        <div className="search-box">
          <Search size={18} />
          <input
            value={query.search}
            placeholder="搜索项目、会话、路径或模型"
            onChange={(event) => setQuery((current) => ({ ...current, search: event.target.value, page: 1 }))}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                void load({ ...query, page: 1 });
              }
            }}
          />
        </div>
        <select value={query.range} onChange={(event) => updateQuery({ range: event.target.value })}>
          <option value="24h">最近 24 小时</option>
          <option value="7d">最近 7 天</option>
          <option value="30d">最近 30 天</option>
          <option value="all">全部时间</option>
        </select>
        <select value={query.model} onChange={(event) => updateQuery({ model: event.target.value })}>
          <option value="">全部模型</option>
          {summary?.models.map((model) => (
            <option value={model} key={model}>
              {model}
            </option>
          ))}
        </select>
        <select value={query.granularity} onChange={(event) => updateQuery({ granularity: event.target.value })}>
          <option value="day">按天</option>
          <option value="hour">按小时</option>
        </select>
        <button className="ghost-button" onClick={() => void load({ ...query, page: 1 })}>
          应用
        </button>
      </section>

      {error ? <div className="error-banner">{error}</div> : null}

      <section className="stat-grid">
        <StatCard
          title="总 Token"
          value={formatTokens(summary?.usage.totalTokens ?? 0)}
          detail={`${summary?.sessionCount ?? 0} 个会话`}
          icon={<Activity size={22} />}
        />
        <StatCard
          title="输入 Token"
          value={formatTokens(summary?.usage.inputTokens ?? 0)}
          detail="总输入量"
          icon={<TerminalSquare size={22} />}
        />
        <StatCard
          title="缓存命中"
          value={formatTokens(summary?.usage.cachedInputTokens ?? 0)}
          detail="已缓存输入"
          icon={<CheckCircle2 size={22} />}
        />
        <StatCard
          title="未命中 Token"
          value={formatTokens(uncachedInputTokens)}
          detail="输入 - 缓存"
          icon={<CircleSlash2 size={22} />}
        />
        <StatCard
          title="输出 Token"
          value={formatTokens(summary?.usage.outputTokens ?? 0)}
          detail={`推理 ${formatTokens(summary?.usage.reasoningOutputTokens ?? 0)}`}
          icon={<BarChart3 size={22} />}
        />
        <StatCard
          title="项目数量"
          value={String(summary?.projectCount ?? 0)}
          detail={`${summary?.scannedFileCount ?? 0} 个日志文件`}
          icon={<FolderKanban size={22} />}
        />
        <StatCard
          title="Codex 用量"
          value={`${summary?.rateLimit?.primaryUsedPercent ?? 0}%`}
          detail={`周窗口 ${summary?.rateLimit?.secondaryUsedPercent ?? 0}%`}
          icon={<Gauge size={22} />}
        />
        <StatCard
          title="索引时间"
          value={summary ? formatDate(summary.generatedAt) : "-"}
          detail={`解析错误 ${summary?.parseErrors ?? 0}`}
          icon={<Database size={22} />}
        />
        <StatCard
          title="已用费用"
          value={formatUsd(summary?.cost.totalUsd ?? 0)}
          detail={
            summary?.cost.fallbackSessionCount
              ? `${summary.cost.label}，${summary.cost.fallbackSessionCount} 个会话按近似模型`
              : summary?.cost.label ?? "OpenAI API 标准价估算"
          }
          icon={<CircleDollarSign size={22} />}
        />
      </section>

      <section className="dashboard-grid">
        <article className="panel wide-panel">
          <div className="trend-header">
            <div>
              <div className="trend-title-row">
                <h2>Token 消耗趋势</h2>
                <Info size={14} />
                <strong>{query.granularity === "hour" ? "每小时" : "每日"} 总量 {formatTokens(periodTotal)}</strong>
              </div>
              <div className="trend-legend">
                {trendSeries.map((series) => (
                  <button
                    className="legend-toggle"
                    type="button"
                    key={series.key}
                    onClick={() => toggleTrend(series.key)}
                    aria-pressed={visibleTrend[series.key]}
                  >
                    <span
                      className="legend-check"
                      data-active={visibleTrend[series.key]}
                      style={{ backgroundColor: visibleTrend[series.key] ? series.color : "transparent", borderColor: series.color }}
                    >
                      ✓
                    </span>
                    {series.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="trend-actions">
              <div className="trend-scale-toggle" aria-label="趋势时间粒度">
                <button className={query.granularity === "day" ? "active" : ""} onClick={() => updateQuery({ granularity: "day" })}>
                  日期
                </button>
                <button className={query.granularity === "hour" ? "active" : ""} onClick={() => updateQuery({ granularity: "hour" })}>
                  小时
                </button>
              </div>
              <div className="trend-scale-toggle" aria-label="趋势坐标模式">
                <button className={trendScale === "linear" ? "active" : ""} onClick={() => setTrendScale("linear")}>
                  绝对
                </button>
                <button className={trendScale === "log" ? "active" : ""} onClick={() => setTrendScale("log")}>
                  对数
                </button>
              </div>
            </div>
          </div>
          {loading ? (
            <EmptyState text="正在读取 Codex 日志..." />
          ) : timeline.length ? (
            <ResponsiveContainer width="100%" height={280}>
              <ComposedChart data={trendChartData} margin={{ top: 8, right: 18, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="tokenFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2563eb" stopOpacity={0.22} />
                    <stop offset="95%" stopColor="#2563eb" stopOpacity={0.03} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="bucket" minTickGap={28} tickFormatter={(value) => formatBucketTick(String(value), query.granularity)} />
                <YAxis
                  tickFormatter={formatTokens}
                  width={62}
                  scale={trendScale === "log" ? "log" : "linear"}
                  domain={trendScale === "log" ? [1, "auto"] : [0, "auto"]}
                />
                <Tooltip formatter={tooltipTokens} labelFormatter={(value) => formatBucketTooltip(String(value), query.granularity)} />
                {visibleTrend.totalTokens ? (
                  <Area
                    type="monotone"
                    dataKey="totalTokens"
                    name="总量"
                    stroke="#2563eb"
                    fill="url(#tokenFill)"
                    strokeWidth={3}
                    dot={false}
                    activeDot={{ r: 6, strokeWidth: 2 }}
                  />
                ) : null}
                {trendSeries
                  .filter((series) => series.key !== "totalTokens" && visibleTrend[series.key])
                  .map((series) => (
                    <Line
                      key={series.key}
                      type="monotone"
                      dataKey={series.key}
                      name={series.label}
                      stroke={series.color}
                      strokeWidth={2.4}
                      dot={false}
                      activeDot={{ r: 5, strokeWidth: 2 }}
                    />
                  ))}
              </ComposedChart>
            </ResponsiveContainer>
          ) : (
            <EmptyState text="当前筛选条件下没有趋势数据" />
          )}
        </article>

        <article className="panel">
          <div className="panel-header">
            <h2>Token 构成</h2>
            <span>usage</span>
          </div>
          {composition.length ? (
            <ResponsiveContainer width="100%" height={280}>
              <PieChart>
                <Pie data={composition} dataKey="value" nameKey="name" innerRadius={58} outerRadius={92} paddingAngle={3}>
                  {composition.map((entry, index) => (
                    <Cell key={entry.name} fill={COLORS[index % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip formatter={tooltipTokens} />
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <EmptyState text="没有构成数据" />
          )}
        </article>

        <article className="panel">
          <div className="panel-header">
            <h2>项目排行</h2>
            <span>top {topProjects.length}</span>
          </div>
          {topProjects.length ? (
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={topProjects} layout="vertical" margin={{ left: 18, right: 16 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" tickFormatter={formatTokens} />
                <YAxis dataKey="projectName" type="category" width={96} />
                <Tooltip formatter={tooltipTokens} />
                <Bar dataKey="usage.totalTokens" fill="#16a34a" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <EmptyState text="没有项目数据" />
          )}
        </article>
      </section>

      <section className="table-panel">
        <div className="panel-header">
          <h2>项目汇总</h2>
          <span>{projects.length} projects</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>项目</th>
                <th>会话</th>
                <th>模型</th>
                <th>输入</th>
                <th>输出</th>
                <th>总量</th>
                <th>更新</th>
              </tr>
            </thead>
            <tbody>
              {projects.slice(0, 20).map((project) => (
                <tr key={project.cwd || project.projectName}>
                  <td>
                    <strong>{project.projectName}</strong>
                    <span>{project.cwd || "Unknown cwd"}</span>
                  </td>
                  <td>{project.sessionCount}</td>
                  <td>{project.models.join(", ") || "-"}</td>
                  <td>{formatTokens(project.usage.inputTokens)}</td>
                  <td>{formatTokens(project.usage.outputTokens)}</td>
                  <td>{formatTokens(project.usage.totalTokens)}</td>
                  <td>{formatDate(project.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="table-panel">
        <div className="panel-header">
          <h2>会话明细</h2>
          <div className="table-tools">
            <select value={query.sort} onChange={(event) => updateQuery({ sort: event.target.value })}>
              <option value="updated_desc">最近更新</option>
              <option value="updated_asc">最早更新</option>
              <option value="tokens_desc">Token 从高到低</option>
              <option value="tokens_asc">Token 从低到高</option>
              <option value="project">项目名</option>
              <option value="title">会话标题</option>
            </select>
            <span>
              {query.page} / {pageCount}
            </span>
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>会话</th>
                <th>项目</th>
                <th>模型</th>
                <th>输入</th>
                <th>缓存</th>
                <th>输出</th>
                <th>推理</th>
                <th>总量</th>
                <th>更新</th>
              </tr>
            </thead>
            <tbody>
              {sessions.map((session) => (
                <tr key={session.id}>
                  <td>
                    <strong>{session.title}</strong>
                    <span>{session.id}</span>
                  </td>
                  <td>{session.projectName}</td>
                  <td>{session.model || "-"}</td>
                  <td>{formatTokens(session.usage.inputTokens)}</td>
                  <td>{formatTokens(session.usage.cachedInputTokens)}</td>
                  <td>{formatTokens(session.usage.outputTokens)}</td>
                  <td>{formatTokens(session.usage.reasoningOutputTokens)}</td>
                  <td>{formatTokens(session.usage.totalTokens)}</td>
                  <td>{formatDate(session.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="pager">
          <button disabled={query.page <= 1} onClick={() => updateQuery({ page: query.page - 1 })}>
            上一页
          </button>
          <button disabled={query.page >= pageCount} onClick={() => updateQuery({ page: query.page + 1 })}>
            下一页
          </button>
        </div>
      </section>
    </main>
  );
}
