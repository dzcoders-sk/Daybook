"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, readSession } from "@/lib/client";

export default function InvitePage() {
  const { code } = useParams<{ code: string }>();
  const router = useRouter();
  const [message, setMessage] = useState("Checking your invitation…");
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    if (!readSession()) {
      setMessage("Sign in or create an account to accept this workspace invitation.");
      return () => { active = false; };
    }
    api<{ accepted: boolean; status: string }>("team/invites/accept", {
      method: "POST",
      body: JSON.stringify({ code }),
    }).then((result) => {
      if (!active) return;
      setMessage(result.accepted ? "You joined the workspace." : "Your request is waiting for workspace admin approval.");
      window.setTimeout(() => router.replace("/app/books"), 1600);
    }).catch((cause: unknown) => {
      if (!active) return;
      setError(true);
      setMessage(cause instanceof Error ? cause.message : "This invitation could not be accepted.");
    });
    return () => { active = false; };
  }, [code, router]);

  const nextPath = `/invite/${encodeURIComponent(String(code))}`;
  return (
    <main className="auth-page" style={{ gridTemplateColumns: "1fr" }}>
      <section className="auth-panel" style={{ minHeight: "100vh" }}>
        <div className="auth-form-wrap" style={{ textAlign: "center" }}>
          <div className="brand" style={{ justifyContent: "center" }}>
            <span className="brand-mark">D</span><span className="brand-name">daybook</span>
          </div>
          <div className="empty-icon" style={{ marginTop: 32 }}>♙</div>
          <h2>{error ? "Invitation unavailable" : "Workspace invitation"}</h2>
          <p>{message}</p>
          {!readSession() && (
            <div style={{ display: "flex", justifyContent: "center", gap: 9 }}>
              <Link className="button" href={`/login?next=${encodeURIComponent(nextPath)}`}>Sign in to accept</Link>
              <Link className="button secondary" href={`/register?next=${encodeURIComponent(nextPath)}`}>Create account</Link>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
