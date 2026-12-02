"use client";

import { useEffect, useState, type FormEvent } from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { api } from "@/lib/client";

type Permission = { book_id: string; access_level: string };
type Member = {
  id: string; full_name: string; email: string | null; phone: string | null;
  role: string; status: string; joined_at: string; book_permissions: Permission[];
};
type Book = { id: string; name: string };
type Invite = { invite_url: string; expires_at: string };

export default function TeamPage() {
  const [members, setMembers] = useState<Member[]>([]);
  const [books, setBooks] = useState<Book[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [modal, setModal] = useState(false);
  const [invite, setInvite] = useState<Invite | null>(null);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const [team, booksResult] = await Promise.all([
        api<{ data: Member[] }>("team/members"),
        api<{ data: Book[] }>("books"),
      ]);
      setMembers(team.data);
      setBooks(booksResult.data);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load team details.");
    } finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  async function createInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    const form = new FormData(event.currentTarget);
    const bookIds = form.getAll("books").map(String);
    try {
      const result = await api<Invite>("team/invites", {
        method: "POST",
        body: JSON.stringify({
          email: form.get("email") || undefined,
          phone: form.get("phone") || undefined,
          role: form.get("role"),
          default_book_access: form.get("access"),
          book_ids: bookIds,
          expires_in_days: Number(form.get("expires_in_days")),
          requires_approval: form.get("requires_approval") === "on",
        }),
      });
      setInvite(result);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create an invitation.");
    } finally { setSaving(false); }
  }

  async function updatePermission(member: Member, bookId: string, accessLevel: string) {
    const updated = member.book_permissions.filter((item) => item.book_id !== bookId);
    if (accessLevel !== "NONE") updated.push({ book_id: bookId, access_level: accessLevel });
    try {
      await api(`team/members/${member.id}/permissions`, {
        method: "PUT",
        body: JSON.stringify({ role: member.role === "STAFF" || member.role === "ADMIN" ? member.role : "STAFF", permissions: updated }),
      });
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update access.");
    }
  }

  async function approveMember(member: Member) {
    try {
      await api(`team/members/${member.id}/approve`, { method: "POST" });
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not approve this member.");
    }
  }

  async function revokeMember(member: Member) {
    if (!window.confirm(`Remove ${member.full_name} from this workspace?`)) return;
    try {
      await api(`team/members/${member.id}`, { method: "DELETE" });
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not remove this member.");
    }
  }

  async function copyInvite() {
    if (!invite) return;
    await navigator.clipboard.writeText(invite.invite_url);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  return (
    <>
      <div className="page-heading"><div><div className="eyebrow">PEOPLE & ACCESS</div><h1 className="page-title">Team & permissions</h1><p className="page-subtitle">Invite people and choose which books they can work with.</p></div><button className="button" onClick={() => { setModal(true); setInvite(null); }}>＋ Invite a member</button></div>
      {error && <div className="alert error notice" role="alert">{error}</div>}
      <section className="stat-grid">
        <div className="card stat-card"><div className="stat-label">Active members</div><div className="stat-value">{members.filter((item) => item.status === "ACTIVE").length}</div><div className="stat-foot">People with workspace access</div></div>
        <div className="card stat-card"><div className="stat-label">Invited / pending</div><div className="stat-value">{members.filter((item) => item.status === "INVITED").length}</div><div className="stat-foot">Waiting to join or be approved</div></div>
        <div className="card stat-card"><div className="stat-label">Daybooks</div><div className="stat-value">{books.length}</div><div className="stat-foot">Permission scope available</div></div>
        <div className="card stat-card"><div className="stat-label">Access model</div><div className="stat-value" style={{ fontSize: 17 }}>Book-level</div><div className="stat-foot">Set view, add, or full edit access</div></div>
      </section>
      <section className="card">
        <div className="card-head"><div><h2 className="card-title">Workspace members</h2><p className="card-description">Change roles or per-book access at any time.</p></div></div>
        <div className="card-body">
          {loading ? <div className="skeleton" /> : members.length ? <div className="table-wrap"><table className="data-table"><thead><tr><th>Member</th><th>Role</th><th>Status</th>{books.map((book) => <th key={book.id}>{book.name}</th>)}<th /></tr></thead><tbody>
            {members.map((member) => <tr key={member.id}>
              <td><span className="table-main">{member.full_name}</span><span className="table-sub">{member.email ?? member.phone ?? "No contact"}</span></td>
              <td><span className="badge">{member.role}</span></td>
              <td><span className={`badge ${member.status === "ACTIVE" ? "green" : "amber"}`}>{member.status}</span></td>
              {books.map((book) => {
                const permission = member.book_permissions.find((item) => item.book_id === book.id)?.access_level ?? "NONE";
                return <td key={book.id}>{member.role === "OWNER" ? <span className="badge blue">OWNER</span> : member.status === "ACTIVE" ? <select aria-label={`${book.name} access for ${member.full_name}`} className="select" style={{ minWidth: 105, minHeight: 31, padding: "5px 7px" }} value={permission} onChange={(event) => updatePermission(member, book.id, event.target.value)}><option value="NONE">No access</option><option value="VIEW_ONLY">View only</option><option value="ADD_ONLY">Add only</option><option value="FULL_EDIT">Full edit</option></select> : <span className="small-muted">—</span>}</td>;
              })}
              <td><div className="table-actions">{member.status === "INVITED" && <button className="button small" onClick={() => approveMember(member)}>Approve</button>}{member.role !== "OWNER" && <button className="button ghost small" onClick={() => revokeMember(member)}>Remove</button>}</div></td>
            </tr>)}
          </tbody></table></div> : <EmptyState icon="♙" title="Build your team" description="Invite a teammate and give them access to only the daybooks they need." action={<button className="button" onClick={() => setModal(true)}>Invite a member</button>} />}
        </div>
      </section>
      {modal && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setModal(false); }}>
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="invite-title">
            <div className="modal-head"><div><h2 id="invite-title">{invite ? "Invitation created" : "Invite a teammate"}</h2><p>{invite ? "Share this secure link with your teammate." : "Choose the right workspace access before they join."}</p></div><button className="icon-button" aria-label="Close dialog" onClick={() => setModal(false)}>×</button></div>
            <div className="modal-body">
              {invite ? <><div className="alert info"><span>↗</span><span>This link expires {new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(new Date(invite.expires_at))}.</span></div><div className="field" style={{ marginTop: 16 }}><label htmlFor="invite-link">Invite link</label><input id="invite-link" className="input" readOnly value={invite.invite_url} /></div><div className="modal-actions"><button className="button secondary" onClick={() => { setModal(false); setInvite(null); }}>Done</button><button className="button" onClick={copyInvite}>{copied ? "Copied" : "Copy invite link"}</button></div></> :
                <form id="invite-form" onSubmit={createInvite} className="form-grid">
                  <div className="field"><label htmlFor="invite-email">Email <span className="small-muted">or</span></label><input className="input" id="invite-email" name="email" type="email" placeholder="teammate@business.com" /></div>
                  <div className="field"><label htmlFor="invite-phone">Phone</label><input className="input" id="invite-phone" name="phone" type="tel" placeholder="+91 98765 43210" /></div>
                  <div className="field"><label htmlFor="invite-role">Workspace role</label><select className="select" id="invite-role" name="role"><option value="STAFF">Staff</option><option value="ADMIN">Admin</option></select></div>
                  <div className="field"><label htmlFor="invite-access">Default book access</label><select className="select" id="invite-access" name="access"><option value="ADD_ONLY">Add only</option><option value="VIEW_ONLY">View only</option><option value="FULL_EDIT">Full edit</option></select></div>
                  <div className="field span-2"><label>Assign daybooks</label><div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>{books.map((book) => <label key={book.id} className="small-muted" style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" name="books" value={book.id} />{book.name}</label>)}</div></div>
                  <div className="field"><label htmlFor="expires">Link expires in</label><select className="select" id="expires" name="expires_in_days"><option value="3">3 days</option><option value="7">7 days</option><option value="14">14 days</option><option value="30">30 days</option></select></div>
                  <label className="small-muted" style={{ display: "flex", gap: 7, alignItems: "center", alignSelf: "end", paddingBottom: 10 }}><input type="checkbox" name="requires_approval" /> Require admin approval</label>
                  <div className="modal-actions span-2"><button type="button" className="button secondary" onClick={() => setModal(false)}>Cancel</button><button type="submit" className="button" disabled={saving}>{saving ? "Creating…" : "Create invite link"}</button></div>
                </form>}
            </div>
          </section>
        </div>
      )}
    </>
  );
}
