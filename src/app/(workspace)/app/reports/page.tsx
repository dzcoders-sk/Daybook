"use client";

import { useEffect, useMemo, useState } from "react";
import { api, download, formatMoney } from "@/lib/client";

type Summary = {
  total_cash_in: string;
  total_cash_out: string;
  net_cash_flow: string;
  series: Array<{ period: string; cash_in: string; cash_out: string }>;
  category_breakdown: Array<{ id: string; name: string; color_hex: string; type: string; amount: string }>;
};

function firstDayOfMonth(): string {
  const date = new Date();
  return new Date(date.getFullYear(), date.getMonth(), 1).toISOString().slice(0, 10);
}

export default function ReportsPage() {
  const [from, setFrom] = useState(firstDayOfMonth);
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [granularity, setGranularity] = useState("day");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    const fromDate = new Date(`${from}T00:00:00`).toISOString();
    const toDate = new Date(`${to}T23:59:59`).toISOString();
    api<Summary>(`reports/summary?${new URLSearchParams({ from: fromDate, to: toDate, granularity })}`)
      .then((result) => { if (active) setSummary(result); })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : "Could not load reports."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [from, to, granularity]);

  const chartData = useMemo(() => summary?.series.slice(-14) ?? [], [summary]);
  const maxBar = Math.max(1, ...chartData.flatMap((item) => [Number(item.cash_in), Number(item.cash_out)]));

  async function exportReport(format: "CSV" | "XLSX" | "PDF") {
    setError("");
    try {
      const file = await download("reports/export", {
        method: "POST",
        body: JSON.stringify({ format, from: new Date(`${from}T00:00:00`).toISOString(), to: new Date(`${to}T23:59:59`).toISOString(), include_branding: true }),
      });
      const url = URL.createObjectURL(file);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `daybook-${from}-${to}.${format.toLowerCase()}`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Export could not be started.");
    }
  }

  return (
    <>
      <div className="page-heading">
        <div><div className="eyebrow">INSIGHTS</div><h1 className="page-title">Reports</h1><p className="page-subtitle">Understand the rhythm of money moving through your books.</p></div>
        <div style={{ display: "flex", gap: 7 }}>
          <button className="button secondary small" onClick={() => exportReport("CSV")}>Export CSV</button>
          <button className="button secondary small" onClick={() => exportReport("XLSX")}>Export XLSX</button>
          <button className="button small" onClick={() => exportReport("PDF")}>Export PDF <span aria-hidden="true">↓</span></button>
        </div>
      </div>
      {error && <div className="alert error notice" role="alert">{error}</div>}
      <div className="toolbar">
        <label className="field" style={{ width: 160 }}><span className="field-hint">FROM</span><input className="input" type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
        <label className="field" style={{ width: 160 }}><span className="field-hint">TO</span><input className="input" type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
        <label className="field" style={{ width: 150 }}><span className="field-hint">GROUP BY</span><select className="select" value={granularity} onChange={(event) => setGranularity(event.target.value)}><option value="day">Daily</option><option value="week">Weekly</option><option value="month">Monthly</option></select></label>
      </div>
      <section className="stat-grid">
        <div className="card stat-card"><div className="stat-label">Total cash in</div><div className="stat-value positive money">{loading ? "—" : formatMoney(summary?.total_cash_in)}</div><div className="stat-foot">Funds received in selected range</div></div>
        <div className="card stat-card"><div className="stat-label">Total cash out</div><div className="stat-value negative money">{loading ? "—" : formatMoney(summary?.total_cash_out)}</div><div className="stat-foot">Funds paid in selected range</div></div>
        <div className="card stat-card"><div className="stat-label">Net cash flow</div><div className={`stat-value money ${summary?.net_cash_flow.startsWith("-") ? "negative" : "positive"}`}>{loading ? "—" : formatMoney(summary?.net_cash_flow)}</div><div className="stat-foot">Cash in less cash out</div></div>
        <div className="card stat-card"><div className="stat-label">Reporting period</div><div className="stat-value" style={{ fontSize: 17 }}>{new Intl.DateTimeFormat("en-IN", { month: "short", day: "numeric" }).format(new Date(`${from}T12:00:00`))} – {new Intl.DateTimeFormat("en-IN", { month: "short", day: "numeric" }).format(new Date(`${to}T12:00:00`))}</div><div className="stat-foot">Across all accessible daybooks</div></div>
      </section>
      <div className="two-column">
        <section className="card">
          <div className="card-head"><div><h2 className="card-title">Cash flow</h2><p className="card-description">Income and expenses over time</p></div><span className="badge blue">{granularity.toUpperCase()}</span></div>
          <div className="card-body">
            {loading ? <div className="skeleton" /> : chartData.length ? (
              <>
                <div className="chart-bars" role="img" aria-label="Cash in and cash out comparison chart">
                  {chartData.map((item) => {
                    const income = Math.max(2, Number(item.cash_in) / maxBar * 100);
                    const expense = Math.max(2, Number(item.cash_out) / maxBar * 100);
                    return <div key={item.period} className="chart-column" title={`In ${formatMoney(item.cash_in)} · Out ${formatMoney(item.cash_out)}`}><div className="chart-bar-pair"><div className="chart-bar" style={{ height: `${income}%` }} /><div className="chart-bar out" style={{ height: `${expense}%` }} /></div><div className="chart-label">{new Intl.DateTimeFormat("en-IN", { month: "short", day: granularity === "day" ? "numeric" : undefined }).format(new Date(item.period))}</div></div>;
                  })}
                </div>
                <div className="legend"><span className="legend-item"><span className="legend-dot" />Cash in</span><span className="legend-item"><span className="legend-dot out" />Cash out</span></div>
              </>
            ) : <div className="empty-state"><div className="empty-icon">▥</div><h3 className="empty-title">No activity for these dates</h3><p className="empty-copy">Try another date range to see cash flow trends.</p></div>}
          </div>
        </section>
        <section className="card">
          <div className="card-head"><div><h2 className="card-title">Category breakdown</h2><p className="card-description">Where cash is coming from and going to</p></div></div>
          <div className="card-body">
            {loading ? <div className="skeleton" /> : summary?.category_breakdown.length ? (
              <div className="setting-list">
                {summary.category_breakdown.slice(0, 8).map((item) => <div key={`${item.id}-${item.type}`} className="setting-row"><div style={{ display: "flex", alignItems: "center", gap: 10 }}><span style={{ width: 9, height: 9, borderRadius: "50%", background: item.color_hex }} /><div><div className="setting-title">{item.name}</div><div className="setting-sub">{item.type === "CASH_IN" ? "Cash in" : "Cash out"}</div></div></div><strong className={`money ${item.type === "CASH_IN" ? "positive" : "negative"}`}>{formatMoney(item.amount)}</strong></div>)}
              </div>
            ) : <div className="empty-state"><div className="empty-icon">◈</div><h3 className="empty-title">No categories to show</h3><p className="empty-copy">Categorise transactions to understand your spending.</p></div>}
          </div>
        </section>
      </div>
    </>
  );
}
