import { useEffect, useRef, useState } from "react";
import { Activity, ArrowDown, ArrowUp, Cpu, HardDrive, ListTree, LoaderCircle, MemoryStick, Network, RefreshCw, Server, ShieldX } from "lucide-react";
import type { Backend } from "../lib/backend";
import { asBackendError } from "../lib/backend";
import { formatBytes } from "../lib/utils";
import type { MonitorSnapshot, SessionTab } from "../types";

interface ServerMonitorProps {
  backend: Backend;
  tab?: SessionTab;
}

interface RatePoint {
  rx: number;
  tx: number;
}

const POLL_MS = 2600;

function formatRate(value: number | null): string {
  if (value === null) return "…";
  return formatBytes(value) + "/s";
}

function formatMemoryPercent(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0%";
  if (value >= 1) return value.toFixed(1) + "%";
  if (value >= 0.01) return value.toFixed(2) + "%";
  return "<0.01%";
}

function formatUptime(seconds?: number | null): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "—";
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  if (days > 0) return days + "天 " + hours + "小时";
  if (hours > 0) return hours + "小时 " + mins + "分";
  return mins + "分钟";
}

function formatClock(timestamp?: number): string {
  if (!timestamp) return "—";
  return new Date(timestamp).toLocaleTimeString("zh-CN", { hour12: false });
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function percentLevel(value: number): "low" | "mid" | "high" {
  if (value >= 85) return "high";
  if (value >= 65) return "mid";
  return "low";
}

function Sparkline({ history }: { history: RatePoint[] }) {
  if (history.length === 0) {
    return <div className="monitor-spark-empty">正在采样网络速率…</div>;
  }
  const width = 260;
  const height = 40;
  const padding = 3;
  const source = history.length === 1 ? [history[0], history[0]] : history;
  const max = Math.max(1, ...source.flatMap((point) => [point.rx, point.tx]));
  const line = (key: "rx" | "tx") =>
    source
      .map((point, index) => {
        const x = padding + (index / (source.length - 1)) * (width - padding * 2);
        const y = height - padding - (point[key] / max) * (height - padding * 2);
        return x.toFixed(1) + "," + y.toFixed(1);
      })
      .join(" ");
  return (
    <svg className="monitor-spark" viewBox={"0 0 " + width + " " + height} preserveAspectRatio="none" aria-label="网络速率趋势">
      <line x1="0" y1={height - 1} x2={width} y2={height - 1} className="monitor-spark-base" />
      <polyline points={line("tx")} className="monitor-spark-tx" />
      <polyline points={line("rx")} className="monitor-spark-rx" />
    </svg>
  );
}

export function ServerMonitor({ backend, tab }: ServerMonitorProps) {
  const [snapshot, setSnapshot] = useState<MonitorSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [rates, setRates] = useState<RatePoint | null>(null);
  const [history, setHistory] = useState<RatePoint[]>([]);
  const [sortBy, setSortBy] = useState<"cpu" | "mem">("cpu");
  const [refreshTick, setRefreshTick] = useState(0);
  const previousRef = useRef<{ timestamp: number; rxBytes: number; txBytes: number } | null>(null);

  const sessionId = tab && tab.kind === "ssh" && tab.status === "connected" ? tab.sessionId : null;

  useEffect(() => {
    if (!sessionId) {
      setSnapshot(null);
      setError(null);
      setLoading(false);
      setRates(null);
      setHistory([]);
      return;
    }
    let cancelled = false;
    let timer: number | null = null;
    setLoading(true);
    setError(null);
    setSnapshot(null);
    setRates(null);
    setHistory([]);
    previousRef.current = null;

    const poll = async () => {
      try {
        const next = await backend.monitorSnapshot(sessionId);
        if (cancelled) return;
        const previous = previousRef.current;
        if (previous && next.timestamp > previous.timestamp) {
          const seconds = Math.max(0.2, (next.timestamp - previous.timestamp) / 1000);
          const rx = Math.max(0, next.network.rxBytes - previous.rxBytes) / seconds;
          const tx = Math.max(0, next.network.txBytes - previous.txBytes) / seconds;
          const point = { rx, tx };
          setRates(point);
          setHistory((prev) => [...prev.slice(-29), point]);
        }
        previousRef.current = {
          timestamp: next.timestamp,
          rxBytes: next.network.rxBytes,
          txBytes: next.network.txBytes,
        };
        setSnapshot(next);
        setError(null);
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        setError(asBackendError(err).message);
        setLoading(false);
      } finally {
        if (!cancelled) {
          timer = window.setTimeout(() => void poll(), POLL_MS);
        }
      }
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [backend, sessionId, refreshTick]);

  if (!sessionId) {
    return (
      <div className="sftp-placeholder">
        <div className="sftp-placeholder-icon"><Activity size={26} /></div>
        <h3>服务器状态</h3>
        <p>连接到 SSH 会话后，可以在这里查看 CPU、内存、磁盘、网络与进程占用。</p>
      </div>
    );
  }

  if (loading && !snapshot) {
    return (
      <div className="monitor-panel">
        <div className="sftp-state">
          <LoaderCircle size={22} className="spin" />
          <p>正在读取服务器状态…</p>
        </div>
      </div>
    );
  }

  if (error && !snapshot) {
    return (
      <div className="monitor-panel">
        <div className="sftp-state sftp-state-error">
          <div className="sftp-state-icon"><ShieldX size={24} /></div>
          <strong>无法读取服务器状态</strong>
          <p>{error}</p>
          <button className="btn btn-secondary btn-sm" onClick={() => setRefreshTick((value) => value + 1)}>
            <RefreshCw size={13} /> 重试
          </button>
        </div>
      </div>
    );
  }

  if (!snapshot) return null;

  const cpu = clampPercent(snapshot.cpu.usagePercent);
  const memoryPercent = clampPercent(snapshot.memory.usedPercent);
  const ranked = [...snapshot.processes]
    .sort((a, b) => (sortBy === "cpu" ? b.cpuPercent - a.cpuPercent : b.memPercent - a.memPercent))
    .slice(0, 6);
  const maxMetric = Math.max(...ranked.map((p) => (sortBy === "cpu" ? p.cpuPercent : p.memPercent)), 1);
  const currentRates = rates ?? { rx: 0, tx: 0 };
  const peakRate = Math.max(currentRates.rx, currentRates.tx, ...history.flatMap((point) => [point.rx, point.tx]));

  return (
    <div className="monitor-panel">
      <div className="monitor-meta">
        <div className="monitor-host" title={tab?.subtitle}>
          <Server size={13} />
          <span>{snapshot.hostname || tab?.title || "远程主机"}</span>
        </div>
        <div className="monitor-meta-sub">
          <span>运行 {formatUptime(snapshot.uptimeSeconds)}</span>
          {snapshot.loadAvg && snapshot.loadAvg.length >= 3 && (
            <span>负载 {snapshot.loadAvg.slice(0, 3).map((value) => value.toFixed(2)).join(" / ")}</span>
          )}
        </div>
      </div>

      {error && (
        <div className="monitor-warning">
          <ShieldX size={13} />
          <span>刷新失败：{error}（{formatClock(snapshot.timestamp)} 的数据）</span>
        </div>
      )}

      <div className="monitor-toolbar">
        <span className="monitor-updated">
          <span className="monitor-live-dot" /> 每 2.6 秒刷新 · 更新于 {formatClock(snapshot.timestamp)}
        </span>
        <button
          type="button"
          className="icon-btn icon-btn-sm"
          onClick={() => setRefreshTick((value) => value + 1)}
          title="立即刷新状态"
          aria-label="刷新服务器状态"
        >
          <RefreshCw size={13} className={loading ? "spin" : ""} />
        </button>
      </div>

      <div className="monitor-grid">
        <article className="monitor-card is-cpu">
          <div className="monitor-card-head">
            <span className="monitor-card-icon"><Cpu size={14} /></span>
            <span>CPU 使用率</span>
            <strong className="monitor-card-value">{cpu.toFixed(0)}%</strong>
          </div>
          <div className="monitor-bar">
            <span data-level={percentLevel(cpu)} style={{ width: cpu + "%" }} />
          </div>
          <div className="monitor-card-sub" title={snapshot.cpu.model ?? undefined}>
            {snapshot.cpu.cores} 核{snapshot.cpu.model ? " · " + snapshot.cpu.model : ""}
          </div>
        </article>

        <article className="monitor-card is-memory">
          <div className="monitor-card-head">
            <span className="monitor-card-icon"><MemoryStick size={14} /></span>
            <span>内存占用</span>
            <strong className="monitor-card-value">{memoryPercent.toFixed(0)}%</strong>
          </div>
          <div className="monitor-bar">
            <span data-level={percentLevel(memoryPercent)} style={{ width: memoryPercent + "%" }} />
          </div>
          <div className="monitor-card-sub" title={"已用 " + formatBytes(snapshot.memory.usedBytes) + " / " + formatBytes(snapshot.memory.totalBytes)}>
            已用 {formatBytes(snapshot.memory.usedBytes)} / {formatBytes(snapshot.memory.totalBytes)}
          </div>
          {snapshot.memory.swapTotalBytes > 0 && (
            <div className="monitor-card-sub">
              Swap {formatBytes(snapshot.memory.swapUsedBytes)} / {formatBytes(snapshot.memory.swapTotalBytes)}
            </div>
          )}
        </article>

        <article className="monitor-card is-net">
          <div className="monitor-card-head">
            <span className="monitor-card-icon"><Network size={14} /></span>
            <span>网络</span>
            <span className="monitor-net-total">
              累计 <ArrowDown size={11} /> {formatBytes(snapshot.network.rxBytes)} <ArrowUp size={11} /> {formatBytes(snapshot.network.txBytes)}
            </span>
          </div>
          <div className="monitor-net-rates">
            <div className="monitor-net-rate is-rx">
              <span className="monitor-net-arrow"><ArrowDown size={13} /></span>
              <div>
                <span className="monitor-net-label">下载速率</span>
                <strong>{formatRate(rates ? rates.rx : null)}</strong>
              </div>
            </div>
            <div className="monitor-net-rate is-tx">
              <span className="monitor-net-arrow"><ArrowUp size={13} /></span>
              <div>
                <span className="monitor-net-label">上传速率</span>
                <strong>{formatRate(rates ? rates.tx : null)}</strong>
              </div>
            </div>
            {rates === null && <span className="monitor-net-sampling">首次采样，稍后显示实时速率</span>}
          </div>
          <Sparkline history={history} />
          <div className="monitor-net-legend">
            <span><i className="is-rx" /> 下载</span>
            <span><i className="is-tx" /> 上传</span>
            <span className="monitor-net-legend-total">峰值 {formatBytes(peakRate)}/s</span>
          </div>
        </article>
      </div>

      <section className="monitor-section">
        <div className="monitor-section-head">
          <div className="monitor-section-title"><HardDrive size={14} /> 磁盘占用</div>
          <span className="monitor-section-hint">
            {snapshot.disks.length} 个挂载点{snapshot.disks.length > 4 ? " · 滚轮查看全部" : ""}
          </span>
        </div>
        {snapshot.disks.length === 0 ? (
          <div className="monitor-empty">未获取到磁盘信息</div>
        ) : (
          <div className="monitor-disk-list">
            {snapshot.disks.map((disk) => {
              const usedPercent = clampPercent(disk.usedPercent);
              return (
                <div className="monitor-disk" key={disk.mount + disk.filesystem}>
                  <div className="monitor-disk-line">
                    <span className="monitor-disk-mount" title={disk.filesystem + " → " + disk.mount}>{disk.mount}</span>
                    <span className="monitor-disk-percent">{usedPercent.toFixed(1)}%</span>
                  </div>
                  <div className="monitor-bar">
                    <span data-level={percentLevel(usedPercent)} style={{ width: usedPercent + "%" }} />
                  </div>
                  <div className="monitor-disk-sub">
                    {formatBytes(disk.usedBytes)} / {formatBytes(disk.totalBytes)} · 可用 {formatBytes(disk.availableBytes)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="monitor-section">
        <div className="monitor-section-head">
          <div className="monitor-section-title"><ListTree size={14} /> 进程占用排行</div>
          <div className="monitor-sort" role="group" aria-label="进程排行排序">
            <button type="button" className={sortBy === "cpu" ? "is-active" : ""} onClick={() => setSortBy("cpu")}>CPU</button>
            <button type="button" className={sortBy === "mem" ? "is-active" : ""} onClick={() => setSortBy("mem")}>内存</button>
          </div>
        </div>
        {ranked.length === 0 ? (
          <div className="monitor-empty">服务器未返回进程列表（可能缺少 ps 命令或权限不足）</div>
        ) : (
          <div className="monitor-proc-list">
            {ranked.map((process, index) => {
              const metric = sortBy === "cpu" ? process.cpuPercent : process.memPercent;
              return (
                <div className="monitor-proc" key={process.pid}>
                  <span className={"monitor-proc-rank" + (index < 3 ? " is-top" : "")}>{index + 1}</span>
                  <div className="monitor-proc-main">
                    <div className="monitor-proc-line">
                      <span className="monitor-proc-name" title={process.name}>{process.name}</span>
                      <span className="monitor-proc-value">
                        {sortBy === "mem" ? formatMemoryPercent(metric) : metric.toFixed(1) + "%"}
                      </span>
                    </div>
                    <div className="monitor-proc-sub">
                      PID {process.pid} · CPU {process.cpuPercent.toFixed(1)}% · 内存 {formatMemoryPercent(process.memPercent)} · {formatBytes(process.rssBytes)}
                    </div>
                    <div className="monitor-bar monitor-bar-thin">
                      <span data-level={sortBy === "mem" ? percentLevel(process.memPercent * 2) : percentLevel(process.cpuPercent * 2)} style={{ width: clampPercent((metric / maxMetric) * 100) + "%" }} />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
