"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client";

type Tenant = { id: string; name: string; owner_name: string | null; owner_email: string | null; type: string; status: string; currency: string; created_at: string; plan_code: string | null; active_users: number; active_books: number };
type Plan = { code: string; name: string };

export default function TenantsPage() {
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  async function load() {
    try {
      const [tenantResult, planResult] = await Promise.all([
        api<{ data: Tenant[] }>(`admin/tenants${search ? `?q=${encodeURIComponent(search)}` : ""}`),
        api<{ data: Plan[] }>("admin/plans"),
      ]);
      setTenants(tenantResult.data);
      setPlans(planResult.data);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load workspaces.");
    }
  }
  useEffect(() => { void load(); }, [search]);
  async function patchTenant(tenant: Tenant, changes: { status?: string; plan_code?: string }) {
    try {
      await api(`admin/tenants/${tenant.id}`, { method: "PATCH", body: JSON.stringify(changes) });
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update workspace.");
    }
  }
  return (
    <>
      <div className="page-heading"><div><div className="eyebrow">PLATFORM DIRECTORY</div><h1 className="page-title">Workspaces</h1><p className="page-subtitle">Review accounts, plan usage, and workspace status.</p></div></div>
      {error && <div className="alert error notice" role="alert">{error}</div>}
      <section className="card"><div className="card-head"><div><h2 className="card-title">Tenant directory</h2><p className="card-description">{tenants.length} workspaces shown</p></div><input className="input search-field" aria-label="Search workspaces" placeholder="Search by workspace…" value={search} onChange={(event) => setSearch(event.target.value)} /></div><div className="card-body">
        <div className="table-wrap"><table className="data-table"><thead><tr><th>Workspace</th><th>Owner</th><th>Type</th><th>Plan</th><th>Usage</th><th>Status</th><th>Created</th><th /></tr></thead><tbody>
          {tenants.map((tenant) => <tr key={tenant.id}><td><span className="table-main">{tenant.name}</span><span className="table-sub tabular">{tenant.id}</span></td><td><span className="table-main">{tenant.owner_name ?? "Unknown"}</span><span className="table-sub">{tenant.owner_email ?? "No email"}</span></td><td>{tenant.type}</td><td><select className="select" aria-label={`Plan for ${tenant.name}`} value={tenant.plan_code ?? "FREE"} onChange={(event) => patchTenant(tenant, { plan_code: event.target.value })}>{plans.map((plan) => <option key={plan.code} value={plan.code}>{plan.name}</option>)}</select></td><td>{tenant.active_books} books · {tenant.active_users} users</td><td><span className={`badge ${tenant.status === "ACTIVE" ? "green" : "red"}`}>{tenant.status}</span></td><td>{new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(new Date(tenant.created_at))}</td><td><button className={`button small ${tenant.status === "ACTIVE" ? "secondary" : ""}`} onClick={() => patchTenant(tenant, { status: tenant.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE" })}>{tenant.status === "ACTIVE" ? "Suspend" : "Restore"}</button></td></tr>)}
          {!tenants.length && <tr><td colSpan={8} style={{ textAlign: "center", color: "var(--color-text-muted)", padding: 35 }}>No workspaces found.</td></tr>}
        </tbody></table></div>
      </div></section>
    </>
  );
}
