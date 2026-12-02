"use client";

import { useEffect, useState } from "react";
import { api, formatMoney } from "@/lib/client";

type Overview = {
  tenants: { total: number; organizations: number; individuals: number; active: number; suspended: number };
  active_users: number;
  transactions_today: number;
  monthly_recurring_revenue: string;
};

export default function AdminDashboardPage() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api<Overview>("admin/overview").then(setOverview).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Could not load platform metrics."));
  }, []);
  return (
    <>
      <div className="page-heading"><div><div className="eyebrow">PLATFORM CONTROL CENTER</div><h1 className="page-title">Overview</h1><p className="page-subtitle">A high-level view of Daybook platform health.</p></div><span className="badge blue">GLOBAL</span></div>
      {error && <div className="alert error notice" role="alert">{error}</div>}
      <section className="stat-grid">
        <div className="card stat-card"><div className="stat-label">Total workspaces</div><div className="stat-value">{overview?.tenants.total ?? "—"}</div><div className="stat-foot">{overview?.tenants.organizations ?? "—"} organizations · {overview?.tenants.individuals ?? "—"} individuals</div></div>
        <div className="card stat-card"><div className="stat-label">Active workspaces</div><div className="stat-value positive">{overview?.tenants.active ?? "—"}</div><div className="stat-foot">{overview?.tenants.suspended ?? "—"} suspended</div></div>
        <div className="card stat-card"><div className="stat-label">Active users</div><div className="stat-value">{overview?.active_users ?? "—"}</div><div className="stat-foot">Across all active workspaces</div></div>
        <div className="card stat-card"><div className="stat-label">Monthly recurring revenue</div><div className="stat-value money">{overview ? formatMoney(overview.monthly_recurring_revenue) : "—"}</div><div className="stat-foot">Active paid subscriptions</div></div>
      </section>
      <div className="two-column">
        <section className="card"><div className="card-head"><div><h2 className="card-title">Platform activity</h2><p className="card-description">Today&apos;s ledger volume</p></div></div><div className="card-body"><div className="stat-value">{overview?.transactions_today ?? "—"} <span className="small-muted">transactions today</span></div><p className="small-muted">Volume excludes soft-deleted entries.</p></div></section>
        <section className="card"><div className="card-head"><div><h2 className="card-title">Administration</h2><p className="card-description">Platform-wide controls</p></div></div><div className="card-body"><div className="setting-list"><a href="/admin/tenants" className="setting-row"><div><div className="setting-title">Manage workspaces</div><div className="setting-sub">Inspect usage, suspend, or change plans</div></div><span>→</span></a><a href="/admin/plans" className="setting-row"><div><div className="setting-title">Manage subscription plans</div><div className="setting-sub">Pricing, limits, and feature gates</div></div><span>→</span></a></div></div></section>
      </div>
    </>
  );
}
