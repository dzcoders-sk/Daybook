"use client";

import { useEffect, useState, type FormEvent } from "react";
import { api, formatMoney } from "@/lib/client";

type Plan = { id: string; code: string; name: string; price_monthly: string; price_yearly: string; max_users: number; max_books: number; features: Record<string, unknown>; is_active: boolean };

export default function AdminPlansPage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function load() {
    try { setPlans((await api<{ data: Plan[] }>("admin/plans")).data); setError(""); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load subscription plans."); }
  }
  useEffect(() => { void load(); }, []);

  async function update(plan: Plan, changes: Partial<Plan>) {
    try {
      await api(`admin/plans/${plan.id}`, { method: "PATCH", body: JSON.stringify(changes) });
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not update plan."); }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      await api("admin/plans", {
        method: "POST",
        body: JSON.stringify({
          code: form.get("code"), name: form.get("name"),
          price_monthly: form.get("price_monthly"), price_yearly: form.get("price_yearly"),
          max_users: Number(form.get("max_users")), max_books: Number(form.get("max_books")),
          features: { pdf_branding: form.get("pdf_branding") === "on", auto_backup: form.get("auto_backup") === "on", audit_history_days: Number(form.get("audit_history_days")) },
        }),
      });
      formElement.reset();
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create plan.");
    } finally { setSaving(false); }
  }

  return (
    <>
      <div className="page-heading"><div><div className="eyebrow">MONETIZATION</div><h1 className="page-title">Subscription plans</h1><p className="page-subtitle">Manage the product limits and feature access for each tier.</p></div></div>
      {error && <div className="alert error notice" role="alert">{error}</div>}
      <section className="card" style={{ marginBottom: 18 }}><div className="card-head"><div><h2 className="card-title">Current plans</h2><p className="card-description">Changes are recorded in the platform audit trail.</p></div></div><div className="card-body"><div className="plan-grid">{plans.map((plan) => <article key={plan.id} className={`card plan-card ${plan.is_active ? "" : ""}`}><div style={{ display: "flex", justifyContent: "space-between" }}><span className="badge blue">{plan.code}</span><button className={`button small ${plan.is_active ? "secondary" : ""}`} onClick={() => update(plan, { is_active: !plan.is_active })}>{plan.is_active ? "Active" : "Inactive"}</button></div><h2 className="card-title" style={{ marginTop: 13 }}>{plan.name}</h2><div className="plan-price money">{Number(plan.price_monthly) === 0 ? "Free / custom" : formatMoney(plan.price_monthly)}</div><div className="plan-period">Monthly · {formatMoney(plan.price_yearly)} yearly</div><div className="setting-list" style={{ marginTop: 15 }}><div className="setting-row"><span className="small-muted">Books</span><strong>{plan.max_books}</strong></div><div className="setting-row"><span className="small-muted">Seats</span><strong>{plan.max_users}</strong></div><div className="setting-row"><span className="small-muted">PDF branding</span><strong>{String(plan.features.pdf_branding ?? false)}</strong></div><div className="setting-row"><span className="small-muted">Auto backup</span><strong>{String(plan.features.auto_backup ?? false)}</strong></div></div><div className="field" style={{ marginTop: 12 }}><label htmlFor={`price-${plan.id}`}>Update monthly price</label><div style={{ display: "flex", gap: 7 }}><input className="input" id={`price-${plan.id}`} type="number" min="0" step="0.01" defaultValue={plan.price_monthly} /><button className="button small" onClick={(event) => { const input = event.currentTarget.previousElementSibling as HTMLInputElement | null; if (input) void update(plan, { price_monthly: input.value }); }}>Save</button></div></div></article>)}</div></div></section>
      <section className="card"><div className="card-head"><div><h2 className="card-title">Create a plan</h2><p className="card-description">Create a new tier with explicit usage limits.</p></div></div><div className="card-body"><form onSubmit={create} className="form-grid">
        <div className="field"><label htmlFor="plan-code">Code</label><input id="plan-code" name="code" className="input" required maxLength={32} placeholder="BUSINESS" /></div>
        <div className="field"><label htmlFor="plan-name">Plan name</label><input id="plan-name" name="name" className="input" required maxLength={80} /></div>
        <div className="field"><label htmlFor="plan-monthly">Monthly price</label><input id="plan-monthly" name="price_monthly" className="input" required inputMode="decimal" defaultValue="0.00" /></div>
        <div className="field"><label htmlFor="plan-yearly">Annual price</label><input id="plan-yearly" name="price_yearly" className="input" required inputMode="decimal" defaultValue="0.00" /></div>
        <div className="field"><label htmlFor="plan-seats">Max users</label><input id="plan-seats" name="max_users" className="input" type="number" min="1" defaultValue="1" required /></div>
        <div className="field"><label htmlFor="plan-books">Max daybooks</label><input id="plan-books" name="max_books" className="input" type="number" min="1" defaultValue="2" required /></div>
        <div className="field"><label htmlFor="plan-retention">Audit history days</label><input id="plan-retention" name="audit_history_days" className="input" type="number" min="1" defaultValue="30" required /></div>
        <div style={{ display: "flex", alignItems: "end", gap: 14, paddingBottom: 10 }}><label className="small-muted"><input type="checkbox" name="pdf_branding" /> PDF branding</label><label className="small-muted"><input type="checkbox" name="auto_backup" /> Auto backup</label></div>
        <div className="span-2"><button className="button" type="submit" disabled={saving}>{saving ? "Creating…" : "Create plan"}</button></div>
      </form></div></section>
    </>
  );
}
