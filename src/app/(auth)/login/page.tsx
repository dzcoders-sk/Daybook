"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiError, saveSession, type ClientSession } from "@/lib/client";

export default function LoginPage() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const response = await fetch("/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ identifier, password }),
      });
      const data = await response.json() as ClientSession & { error?: { message?: string } };
      if (!response.ok) throw new ApiError(data.error?.message ?? "Could not sign in.", response.status);
      saveSession(data);
      const requestedPath = new URLSearchParams(window.location.search).get("next");
      const next = requestedPath?.startsWith("/") && !requestedPath.startsWith("//") ? requestedPath : null;
      router.replace(next ?? data.route_target ?? "/app/books");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not sign in. Try again.");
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
          <div className="eyebrow" style={{ color: "#99f6e4" }}>YOUR BUSINESS, IN BALANCE</div>
          <h1>Know where every rupee goes.</h1>
          <p>One calm, clear place for your day-to-day cash flow—whether you work solo or with a team.</p>
          <div className="auth-feature-list">
            <div className="auth-feature"><span className="auth-feature-mark">↗</span>Track cash in and out across daybooks</div>
            <div className="auth-feature"><span className="auth-feature-mark">▤</span>Keep every entry connected to its source</div>
            <div className="auth-feature"><span className="auth-feature-mark">◉</span>Give your team just the access they need</div>
          </div>
        </div>
        <div className="auth-footer">Private by design · Built for everyday business</div>
      </aside>
      <section className="auth-panel">
        <div className="auth-form-wrap">
          <div className="eyebrow">WELCOME BACK</div>
          <h2>Sign in to Daybook</h2>
          <p>Your workspace is ready when you are.</p>
          {error && <div className="alert error notice" role="alert">{error}</div>}
          <form className="auth-form" onSubmit={submit}>
            <div className="field">
              <label htmlFor="identifier">Email or phone</label>
              <input className="input" id="identifier" autoComplete="username" value={identifier} onChange={(event) => setIdentifier(event.target.value)} placeholder="you@business.com" required />
            </div>
            <div className="field">
              <label htmlFor="password">Password</label>
              <input className="input" id="password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" required />
            </div>
            <button type="submit" className="button" disabled={busy}>{busy ? "Signing in…" : "Sign in"} <span aria-hidden="true">→</span></button>
          </form>
          <div className="auth-bottom">New to Daybook? <Link href="/register" className="text-link">Create an account</Link></div>
          <div className="divider">SECURE WORKSPACE ACCESS</div>
          <p className="small-muted" style={{ textAlign: "center" }}>Your ledger is private to your workspace and protected by role-based access.</p>
        </div>
      </section>
    </main>
  );
}
