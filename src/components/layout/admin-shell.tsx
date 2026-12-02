"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { clearSession, initials, readSession } from "@/lib/client";

const adminLinks = [
  { href: "/admin/dashboard", label: "Overview", icon: "▥" },
  { href: "/admin/tenants", label: "Workspaces", icon: "▤" },
  { href: "/admin/plans", label: "Subscription plans", icon: "◇" },
];

export function AdminShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [name, setName] = useState("Platform admin");
  const [theme, setTheme] = useState<"light" | "dark">("light");
  useEffect(() => {
    const session = readSession();
    if (!session?.user?.is_super_admin) {
      router.replace("/login");
      return;
    }
    setName(session.user.full_name ?? "Platform admin");
    const initialTheme = localStorage.getItem("daybook_theme") === "dark" ? "dark" : "light";
    setTheme(initialTheme);
    document.documentElement.dataset.theme = initialTheme;
  }, [router]);
  function signOut() {
    clearSession();
    void fetch("/api/v1/auth/logout", { method: "POST", credentials: "include" });
    router.replace("/login");
  }
  function toggleTheme() {
    const next = theme === "light" ? "dark" : "light";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    localStorage.setItem("daybook_theme", next);
  }
  return (
    <div className="app-layout">
      <aside className="sidebar">
        <Link className="brand" href="/admin/dashboard"><span className="brand-mark">D</span><span><span className="brand-name">daybook</span><br /><span className="brand-caption">Platform console</span></span></Link>
        <div className="workspace-card"><div className="workspace-label">ADMINISTRATION</div><div className="workspace-name">Global platform</div><div className="workspace-plan"><span className="badge blue">SUPER ADMIN</span></div></div>
        <div className="nav-group-title">PLATFORM</div>
        <nav className="nav-list" aria-label="Platform administration">{adminLinks.map((item) => <Link key={item.href} href={item.href} className={`nav-link ${pathname === item.href ? "active" : ""}`}><span className="nav-icon">{item.icon}</span>{item.label}</Link>)}</nav>
        <div className="sidebar-footer"><div className="profile-row"><div className="avatar">{initials(name)}</div><div style={{ flex: 1 }}><div className="profile-name">{name}</div><div className="profile-role">Super admin</div></div><button className="icon-button" title="Sign out" onClick={signOut}>↗</button></div></div>
      </aside>
      <div className="main-area"><header className="topbar"><div className="topbar-title">Daybook <span aria-hidden="true">/</span> Platform</div><div className="topbar-actions"><span className="badge blue">ADMIN CONSOLE</span><button type="button" className="icon-button" title="Toggle theme" aria-label="Toggle theme" onClick={toggleTheme}>{theme === "light" ? "☾" : "☀"}</button><div className="avatar">{initials(name)}</div></div></header><main className="page-content">{children}</main></div>
    </div>
  );
}
