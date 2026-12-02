"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { api, clearSession, initials, readSession, saveSession, type ClientSession } from "@/lib/client";

const links = [
  { title: "WORKSPACE", items: [
    { href: "/app/books", label: "Daybooks", icon: "▤" },
    { href: "/app/parties", label: "Customers & vendors", icon: "♧" },
    { href: "/app/reports", label: "Reports", icon: "▥" },
  ] },
  { title: "MANAGE", items: [
    { href: "/app/team", label: "Team & access", icon: "♙" },
    { href: "/app/settings/categories", label: "Categories", icon: "◈" },
    { href: "/app/settings/workspace", label: "Workspace settings", icon: "⚙" },
    { href: "/app/settings/billing", label: "Plans & billing", icon: "◇" },
  ] },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [session, setSession] = useState<ClientSession | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">("light");

  useEffect(() => {
    const current = readSession();
    if (!current) {
      router.replace("/login");
      return;
    }
    setSession(current);
    const savedTheme = localStorage.getItem("daybook_theme");
    const initialTheme = savedTheme === "dark" ? "dark" : "light";
    setTheme(initialTheme);
    document.documentElement.dataset.theme = initialTheme;
  }, [router]);

  const workspaceName = useMemo(() => {
    const activeId = session?.active_tenant?.id ?? session?.active_tenant_id;
    const membership = session?.memberships?.find((item) => item.tenant_id === activeId);
    return session?.active_tenant?.name ?? membership?.tenant_name ?? "Your workspace";
  }, [session]);

  async function signOut() {
    try {
      await api("auth/logout", { method: "POST" });
    } finally {
      clearSession();
      router.replace("/login");
    }
  }

  async function switchWorkspace(tenantId: string) {
    setSwitching(true);
    try {
      const result = await api<{ access_token: string; active_tenant: { id: string; name: string; type: string }; tenant_role: string }>(
        "auth/switch-tenant",
        { method: "POST", body: JSON.stringify({ tenant_id: tenantId }) },
      );
      if (!session) return;
      const updated = { ...session, access_token: result.access_token, active_tenant: result.active_tenant, active_tenant_id: tenantId, role: result.tenant_role };
      saveSession(updated);
      setSession(updated);
      router.refresh();
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Could not switch workspace.");
    } finally {
      setSwitching(false);
      setMenuOpen(false);
    }
  }

  function toggleTheme() {
    const next = theme === "light" ? "dark" : "light";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    localStorage.setItem("daybook_theme", next);
  }

  if (!session) return <div className="loading-screen">Loading your workspace…</div>;
  const role = session.role ?? session.memberships?.find((item) => item.tenant_id === (session.active_tenant?.id ?? session.active_tenant_id))?.role ?? "MEMBER";
  const userName = session.user?.full_name ?? "Daybook user";
  const canManage = ["OWNER", "ADMIN", "INDIVIDUAL"].includes(role);
  const visibleLinks = canManage ? links : [links[0]];
  const mobileLinks = links[0].items;

  return (
    <div className="app-layout">
      <aside className="sidebar">
        <Link className="brand" href="/app/books">
          <span className="brand-mark">D</span>
          <span><span className="brand-name">daybook</span><br /><span className="brand-caption">Cash flow, clearly.</span></span>
        </Link>
        <div className="workspace-card">
          <div className="workspace-label">Active workspace</div>
          <button type="button" className="switcher" onClick={() => setMenuOpen(!menuOpen)} aria-expanded={menuOpen}>
            <div className="workspace-name">{workspaceName} <span aria-hidden="true">⌄</span></div>
            <div className="workspace-plan"><span className="badge">{role}</span><span>{session.memberships?.find((item) => item.tenant_id === (session.active_tenant?.id ?? session.active_tenant_id))?.plan_code ?? "FREE"} plan</span></div>
          </button>
          {menuOpen && (
            <div style={{ marginTop: 10, display: "grid", gap: 5 }}>
              {session.memberships?.map((membership) => (
                <button key={membership.tenant_id} disabled={switching} className="button secondary small" onClick={() => switchWorkspace(membership.tenant_id)}>
                  {membership.tenant_name}
                </button>
              ))}
            </div>
          )}
        </div>
        {visibleLinks.map((group) => (
          <div key={group.title}>
            <div className="nav-group-title">{group.title}</div>
            <nav className="nav-list" aria-label={group.title}>
              {group.items.map((item) => (
                <Link key={item.href} href={item.href} className={`nav-link ${pathname === item.href || (item.href !== "/app/books" && pathname.startsWith(item.href)) ? "active" : ""}`}>
                  <span className="nav-icon" aria-hidden="true">{item.icon}</span>{item.label}
                </Link>
              ))}
            </nav>
          </div>
        ))}
        <div className="sidebar-footer">
          <div className="profile-row">
            <div className="avatar">{initials(userName)}</div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="profile-name" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{userName}</div>
              <div className="profile-role">{role.replace("_", " ").toLowerCase()}</div>
            </div>
            <button type="button" className="icon-button" title="Sign out" onClick={signOut}>↗</button>
          </div>
        </div>
      </aside>
      <div className="main-area">
        <header className="topbar">
          <div className="topbar-title">Workspace <span aria-hidden="true">/</span> {workspaceName}</div>
          <div className="topbar-actions">
            <span className="topbar-date">{new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(new Date())}</span>
            <button type="button" className="icon-button" title={theme === "light" ? "Switch to dark theme" : "Switch to light theme"} aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"} onClick={toggleTheme}>{theme === "light" ? "☾" : "☀"}</button>
            <div className="avatar" aria-label={userName}>{initials(userName)}</div>
          </div>
        </header>
        <main className="page-content">{children}</main>
      </div>
      <nav className="mobile-nav" aria-label="Mobile navigation">
        {mobileLinks.map((item) => (
          <Link key={item.href} href={item.href} className={`nav-link ${pathname === item.href ? "active" : ""}`}>
            <span className="nav-icon" aria-hidden="true">{item.icon}</span>{item.label}
          </Link>
        ))}
        {canManage && <Link href="/app/settings/workspace" className={`nav-link ${pathname.includes("settings") ? "active" : ""}`}>
          <span className="nav-icon" aria-hidden="true">⚙</span>Settings
        </Link>}
      </nav>
    </div>
  );
}
