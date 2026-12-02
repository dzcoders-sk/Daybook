"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { api, readSession, saveSession } from "@/lib/client";

type Workspace = { id: string; name: string; type: string; currency: string; logo_url: string | null; status: string; role: string; owner_name: string; owner_email: string | null };

export default function WorkspaceSettingsPage() {
  const router = useRouter();
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [converting, setConverting] = useState(false);

  async function load() {
    try { setWorkspace(await api<Workspace>("workspace")); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load workspace settings."); }
  }
  useEffect(() => { void load(); }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const updated = await api<Workspace>("workspace", {
        method: "PATCH",
        body: JSON.stringify({ name: form.get("name"), currency: form.get("currency") }),
      });
      setWorkspace((current) => current ? { ...current, ...updated } : updated);
      const session = readSession();
      if (session?.active_tenant) {
        session.active_tenant.name = updated.name;
        session.active_tenant.currency = updated.currency;
        saveSession(session);
      }
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2500);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save workspace settings.");
    } finally { setSaving(false); }
  }

  async function convert() {
    const name = window.prompt("Choose a name for your organization workspace:", workspace?.name ?? "");
    if (!name) return;
    setConverting(true);
    setError("");
    try {
      const result = await api<{ access_token: string; tenant: { id: string; name: string; type: string }; role: string }>(
        "auth/convert-to-organization",
        { method: "POST", body: JSON.stringify({ organization_name: name }) },
      );
      const session = readSession();
      if (session) {
        saveSession({ ...session, access_token: result.access_token, active_tenant: result.tenant, role: result.role });
      }
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not convert this workspace.");
    } finally { setConverting(false); }
  }

  const canEdit = ["OWNER", "ADMIN", "INDIVIDUAL"].includes(workspace?.role ?? "");
  return (
    <>
      <div className="page-heading"><div><div className="eyebrow">PREFERENCES</div><h1 className="page-title">Workspace settings</h1><p className="page-subtitle">Manage the details and defaults for this workspace.</p></div></div>
      {error && <div className="alert error notice" role="alert">{error}</div>}
      {saved && <div className="alert info notice" role="status">Workspace settings saved.</div>}
      <div className="two-column">
        <section className="card"><div className="card-head"><div><h2 className="card-title">Workspace profile</h2><p className="card-description">Your daybooks and team belong to this workspace.</p></div><span className="badge">{workspace?.type ?? "…"}</span></div><div className="card-body">
          {workspace && <form onSubmit={save} className="auth-form">
            <div className="field"><label htmlFor="workspace-name">Workspace name</label><input id="workspace-name" name="name" className="input" defaultValue={workspace.name} disabled={!canEdit} required minLength={2} maxLength={160} /></div>
            <div className="field"><label htmlFor="workspace-currency">Base currency</label><select id="workspace-currency" name="currency" className="select" defaultValue={workspace.currency} disabled={!canEdit}><option value="INR">Indian Rupee · INR</option><option value="USD">US Dollar · USD</option><option value="EUR">Euro · EUR</option><option value="GBP">British Pound · GBP</option></select><span className="field-hint">Used for displaying balances and reports.</span></div>
            <div className="field"><label>Workspace owner</label><div className="input" style={{ display: "flex", alignItems: "center", color: "var(--color-text-secondary)" }}>{workspace.owner_name} {workspace.owner_email ? `· ${workspace.owner_email}` : ""}</div></div>
            {canEdit && <button className="button" type="submit" disabled={saving}>{saving ? "Saving…" : "Save changes"}</button>}
          </form>}
        </div></section>
        <div style={{ display: "grid", gap: 15, alignContent: "start" }}>
          <section className="card"><div className="card-head"><div><h2 className="card-title">Workspace security</h2><p className="card-description">Your data stays scoped to this workspace.</p></div></div><div className="card-body"><div className="setting-list"><div className="setting-row"><div><div className="setting-title">Tenant isolation</div><div className="setting-sub">Private records, enforced at the database layer</div></div><span className="badge green">ON</span></div><div className="setting-row"><div><div className="setting-title">Change history</div><div className="setting-sub">Transaction edits are recorded in an audit trail</div></div><span className="badge green">ON</span></div></div></div></section>
          {workspace?.type === "INDIVIDUAL" && <section className="card"><div className="card-head"><div><h2 className="card-title">Growing into a team?</h2><p className="card-description">Convert this workspace to an organization without moving your ledger history.</p></div></div><div className="card-body"><button className="button secondary" onClick={convert} disabled={converting}>{converting ? "Converting…" : "Convert to organization"} →</button></div></section>}
          <section className="card"><div className="card-head"><div><h2 className="card-title">Workspace status</h2><p className="card-description">Current account state</p></div></div><div className="card-body"><span className={`badge ${workspace?.status === "ACTIVE" ? "green" : "amber"}`}>{workspace?.status ?? "Loading"}</span><p className="small-muted">Need to change billing or add team access? Visit <button className="text-link" style={{ border: 0, background: "transparent" }} onClick={() => router.push("/app/settings/billing")}>Plans & billing</button>.</p></div></section>
        </div>
      </div>
    </>
  );
}
