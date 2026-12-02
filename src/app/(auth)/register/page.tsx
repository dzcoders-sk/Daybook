"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiError, saveSession, type ClientSession } from "@/lib/client";

export default function RegisterPage() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [workspaceType, setWorkspaceType] = useState<"ORGANIZATION" | "INDIVIDUAL">("ORGANIZATION");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    const form = new FormData(event.currentTarget);
    const body = {
      full_name: String(form.get("full_name") ?? ""),
      email: String(form.get("email") ?? ""),
      phone: String(form.get("phone") ?? ""),
      password: String(form.get("password") ?? ""),
      workspace_type: workspaceType,
      workspace_name: String(form.get("workspace_name") ?? ""),
      currency: String(form.get("currency") ?? "INR"),
    };
    try {
      const response = await fetch("/api/v1/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });
      const data = await response.json() as ClientSession & { error?: { message?: string } };
      if (!response.ok) throw new ApiError(data.error?.message ?? "Could not create your account.", response.status);
      saveSession(data);
      const requestedPath = new URLSearchParams(window.location.search).get("next");
      const next = requestedPath?.startsWith("/") && !requestedPath.startsWith("//") ? requestedPath : null;
      router.replace(next ?? "/app/books");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create your account.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <aside className="auth-aside">
        <Link className="brand" href="/login" style={{ color: "white", padding: 0 }}>
          <span className="brand-mark" style={{ color: "#0f4c81", background: "#fff" }}>D</span>
          <span><span className="brand-name">daybook</span><br /><span className="brand-caption" style={{ color: "rgb(255 255 255 / 70%)" }}>Cash flow, clearly.</span></span>
        </Link>
        <div className="auth-aside-content">
          <div className="eyebrow" style={{ color: "#99f6e4" }}>A CLEARER WAY TO KEEP BOOKS</div>
          <h1>Start with a clean ledger.</h1>
          <p>Set up your workspace in minutes. Bring your books, team, and daily cash flow together as your business grows.</p>
          <div className="auth-feature-list">
            <div className="auth-feature"><span className="auth-feature-mark">✓</span>One daybook ready from day one</div>
            <div className="auth-feature"><span className="auth-feature-mark">✓</span>Separate personal and business workspaces</div>
            <div className="auth-feature"><span className="auth-feature-mark">✓</span>Start free, scale when you're ready</div>
          </div>
        </div>
        <div className="auth-footer">Exact balances. Clear history. Your control.</div>
      </aside>
      <section className="auth-panel">
        <div className="auth-form-wrap" style={{ maxWidth: 480 }}>
          <div className="eyebrow">GET STARTED</div>
          <h2>Create your workspace</h2>
          <p>No card required. Start with the free plan.</p>
          {error && <div className="alert error notice" role="alert">{error}</div>}
          <form className="auth-form" onSubmit={submit}>
            <div className="field">
              <label htmlFor="full_name">Your name</label>
              <input className="input" id="full_name" name="full_name" autoComplete="name" minLength={2} maxLength={120} required placeholder="Rohan Verma" />
            </div>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="email">Email</label>
                <input className="input" id="email" name="email" type="email" autoComplete="email" placeholder="you@business.com" />
              </div>
              <div className="field">
                <label htmlFor="phone">Phone</label>
                <input className="input" id="phone" name="phone" type="tel" autoComplete="tel" placeholder="+91 98765 43210" />
              </div>
            </div>
            <div className="field">
              <label htmlFor="password">Password</label>
              <input className="input" id="password" name="password" type="password" autoComplete="new-password" minLength={10} required placeholder="At least 10 characters" />
              <span className="field-hint">Use at least 10 characters.</span>
            </div>
            <div className="field">
              <label>Workspace type</label>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                {(["ORGANIZATION", "INDIVIDUAL"] as const).map((type) => (
                  <button type="button" key={type} onClick={() => setWorkspaceType(type)} className={`button ${workspaceType === type ? "" : "secondary"}`}>
                    {type === "ORGANIZATION" ? "Business / team" : "Just me"}
                  </button>
                ))}
              </div>
            </div>
            <div className="field">
              <label htmlFor="workspace_name">{workspaceType === "ORGANIZATION" ? "Business name" : "Workspace name"}</label>
              <input className="input" id="workspace_name" name="workspace_name" minLength={2} maxLength={160} required placeholder={workspaceType === "ORGANIZATION" ? "Verma Trading Co." : "Rohan's books"} />
            </div>
            <div className="field">
              <label htmlFor="currency">Base currency</label>
              <select className="select" id="currency" name="currency" defaultValue="INR">
                <option value="INR">Indian Rupee · INR</option><option value="USD">US Dollar · USD</option>
                <option value="EUR">Euro · EUR</option><option value="GBP">British Pound · GBP</option>
              </select>
            </div>
            <button type="submit" className="button" disabled={busy}>{busy ? "Creating workspace…" : "Create free workspace"} <span aria-hidden="true">→</span></button>
          </form>
          <div className="auth-bottom">Already have an account? <Link href="/login" className="text-link">Sign in</Link></div>
        </div>
      </section>
    </main>
  );
}
