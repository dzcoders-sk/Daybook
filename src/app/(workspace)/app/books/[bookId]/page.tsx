"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { api, formatMoney } from "@/lib/client";

type Book = { id: string; name: string; description: string | null; current_balance: string; access_level: string; is_archived: boolean; can_view_audit: boolean };
type Category = { id: string; name: string; type: string; color_hex: string };
type Party = { id: string; name: string; party_type: string };
type Entry = {
  id: string; type: "CASH_IN" | "CASH_OUT"; amount: string; transaction_at: string;
  running_balance: string;
  payment_mode: string; category: { name: string; color_hex: string } | null;
  party: { name: string } | null; remarks: string | null; created_by: { full_name: string };
  attachments?: Array<{ id: string; file_name: string; file_key: string }>;
};
type LedgerResponse = {
  summary: { opening_balance: string; total_cash_in: string; total_cash_out: string; net_flow: string; closing_balance: string };
  pagination: { page: number; total_items: number; total_pages: number };
  data: Entry[];
};
type AuditEntry = { action: string; performed_by: string; created_at: string; old_values: unknown; new_values: unknown };

function localDateStart(): string {
  const date = new Date();
  date.setDate(1);
  date.setHours(0, 0, 0, 0);
  return date.toISOString().slice(0, 16);
}
function localDateNow(): string {
  const date = new Date(Date.now() - new Date().getTimezoneOffset() * 60000);
  return date.toISOString().slice(0, 16);
}

export default function LedgerPage() {
  const { bookId } = useParams<{ bookId: string }>();
  const [book, setBook] = useState<Book | null>(null);
  const [ledger, setLedger] = useState<LedgerResponse | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [parties, setParties] = useState<Party[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [from, setFrom] = useState(localDateStart);
  const [to, setTo] = useState(localDateNow);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [paymentFilter, setPaymentFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [partyFilter, setPartyFilter] = useState("");
  const [page, setPage] = useState(1);
  const [modal, setModal] = useState<"create" | "edit" | "audit" | null>(null);
  const [selected, setSelected] = useState<Entry | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [attachments, setAttachments] = useState<Array<{ key: string; name: string }>>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const canEdit = ["OWNER", "ADMIN", "INDIVIDUAL", "FULL_EDIT"].includes(book?.access_level ?? "");
  const canAdd = canEdit || book?.access_level === "ADD_ONLY";

  const load = useCallback(async () => {
    if (!bookId) return;
    setLoading(true);
    setError("");
    try {
      const [booksResult, ledgerResult, categoryResult, partyResult] = await Promise.all([
        api<{ data: Book[] }>("books"),
        api<LedgerResponse>(`books/${bookId}/transactions?${new URLSearchParams({
          from: new Date(from).toISOString(),
          to: new Date(to).toISOString(),
          ...(search ? { q: search } : {}),
          ...(typeFilter ? { type: typeFilter } : {}),
          ...(paymentFilter ? { payment_mode: paymentFilter } : {}),
          ...(categoryFilter ? { category_id: categoryFilter } : {}),
          ...(partyFilter ? { party_id: partyFilter } : {}),
          page: String(page),
        })}`),
        api<{ data: Category[] }>("categories"),
        api<{ data: Party[] }>("parties"),
      ]);
      setBook(booksResult.data.find((item) => item.id === bookId) ?? null);
      setLedger(ledgerResult);
      setCategories(categoryResult.data);
      setParties(partyResult.data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load this ledger.");
    } finally {
      setLoading(false);
    }
  }, [bookId, from, to, search, typeFilter, paymentFilter, categoryFilter, partyFilter, page]);

  useEffect(() => { void load(); }, [load]);

  const sortedEntries = useMemo(() => ledger?.data ?? [], [ledger]);

  async function submitTransaction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!bookId) return;
    setSaving(true);
    setError("");
    const form = new FormData(event.currentTarget);
    const body = {
      type: String(form.get("type")),
      amount: String(form.get("amount")),
      transaction_at: new Date(String(form.get("transaction_at"))).toISOString(),
      payment_mode: String(form.get("payment_mode")),
      category_id: String(form.get("category_id") || "") || null,
      party_id: String(form.get("party_id") || "") || null,
      remarks: String(form.get("remarks") || "") || null,
      attachment_keys: attachments.map((attachment) => attachment.key),
    };
    try {
      if (modal === "edit" && selected) {
        await api(`transactions/${selected.id}`, { method: "PATCH", body: JSON.stringify(body) });
      } else {
        await api(`books/${bookId}/transactions`, {
          method: "POST",
          headers: { "Idempotency-Key": crypto.randomUUID() },
          body: JSON.stringify(body),
        });
      }
      setModal(null);
      setSelected(null);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this transaction.");
    } finally {
      setSaving(false);
    }
  }

  async function uploadReceipts(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!files.length) return;
    if (attachments.length + files.length > 5) {
      setError("Attach up to five receipts to a transaction.");
      return;
    }
    setUploading(true);
    setError("");
    try {
      for (const file of files) {
        const signed = await api<{ upload_url: string; file_key: string }>("attachments/presign", {
          method: "POST",
          body: JSON.stringify({ file_name: file.name, mime_type: file.type, file_size_bytes: file.size }),
        });
        const uploaded = await fetch(signed.upload_url, {
          method: "PUT",
          headers: { "Content-Type": file.type },
          body: file,
        });
        if (!uploaded.ok) throw new Error(`Could not upload ${file.name} (${uploaded.status}).`);
        setAttachments((current) => [...current, { key: signed.file_key, name: file.name }]);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not upload receipt.");
    } finally {
      setUploading(false);
    }
  }

  async function openReceipt(attachmentId: string) {
    try {
      const result = await api<{ download_url: string }>(`attachments/${attachmentId}`);
      const anchor = document.createElement("a");
      anchor.href = result.download_url;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      anchor.click();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open this receipt.");
    }
  }

  async function deleteEntry(entry: Entry) {
    if (!window.confirm(`Delete this ${entry.type === "CASH_IN" ? "cash in" : "cash out"} entry of ${formatMoney(entry.amount)}? It will remain in the audit history.`)) return;
    try {
      await api(`transactions/${entry.id}`, { method: "DELETE" });
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete the entry.");
    }
  }

  async function openAudit() {
    if (!bookId) return;
    try {
      const result = await api<{ data: AuditEntry[] }>(`books/${bookId}/audit-logs`);
      setAudit(result.data);
      setModal("audit");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load audit history.");
    }
  }

  const currentEntryDate = selected ? new Date(new Date(selected.transaction_at).getTime() - new Date(selected.transaction_at).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : localDateNow();

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow"><Link className="text-link" href="/app/books">DAYBOOKS</Link> / LEDGER</div>
          <h1 className="page-title">{book?.name ?? "Daybook ledger"}</h1>
          <p className="page-subtitle">{book?.description || "Track every cash movement in this ledger."}</p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          {book?.can_view_audit && <button className="button secondary" onClick={openAudit}>◷ Audit history</button>}
          {canAdd && <button className="button" onClick={() => { setSelected(null); setAttachments([]); setModal("create"); }}>＋ Add entry</button>}
        </div>
      </div>
      {error && <div className="alert error notice" role="alert">{error}</div>}
      <section className="stat-grid" aria-label="Period ledger summary">
        <div className="card stat-card"><div className="stat-label">Opening balance</div><div className="stat-value money">{formatMoney(ledger?.summary.opening_balance)}</div><div className="stat-foot">Balance before selected period</div></div>
        <div className="card stat-card"><div className="stat-label">Cash in <span className="badge green">IN</span></div><div className="stat-value money positive">{formatMoney(ledger?.summary.total_cash_in)}</div><div className="stat-foot">Money received in this period</div></div>
        <div className="card stat-card"><div className="stat-label">Cash out <span className="badge red">OUT</span></div><div className="stat-value money negative">{formatMoney(ledger?.summary.total_cash_out)}</div><div className="stat-foot">Money paid in this period</div></div>
        <div className="card stat-card"><div className="stat-label">Closing balance</div><div className="stat-value money">{formatMoney(ledger?.summary.closing_balance)}</div><div className="stat-foot">Net flow <span className={ledger?.summary.net_flow.startsWith("-") ? "negative" : "positive"}>{formatMoney(ledger?.summary.net_flow)}</span></div></div>
      </section>
      <section className="card">
        <div className="card-head">
          <div><h2 className="card-title">Transactions</h2><p className="card-description">{ledger?.pagination.total_items ?? 0} entries · sorted by newest first</p></div>
          <div className="small-muted">Access: <strong>{book?.access_level?.replace("_", " ") ?? "—"}</strong></div>
        </div>
        <div className="card-body">
          <div className="toolbar">
            <input aria-label="From date" className="input filter-select" type="datetime-local" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} />
            <input aria-label="To date" className="input filter-select" type="datetime-local" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} />
            <select className="select filter-select" aria-label="Transaction type" value={typeFilter} onChange={(event) => { setTypeFilter(event.target.value); setPage(1); }}>
              <option value="">All flows</option><option value="CASH_IN">Cash in</option><option value="CASH_OUT">Cash out</option>
            </select>
            <select className="select filter-select" aria-label="Payment mode" value={paymentFilter} onChange={(event) => { setPaymentFilter(event.target.value); setPage(1); }}>
              <option value="">All modes</option><option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK_TRANSFER">Bank transfer</option><option value="CARD">Card</option><option value="OTHER">Other</option>
            </select>
            <select className="select filter-select" aria-label="Category" value={categoryFilter} onChange={(event) => { setCategoryFilter(event.target.value); setPage(1); }}>
              <option value="">All categories</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
            </select>
            <select className="select filter-select" aria-label="Customer or vendor" value={partyFilter} onChange={(event) => { setPartyFilter(event.target.value); setPage(1); }}>
              <option value="">All contacts</option>{parties.map((party) => <option key={party.id} value={party.id}>{party.name}</option>)}
            </select>
            <input aria-label="Search transactions" className="input search-field" placeholder="Search notes or party…" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
          </div>
          {loading ? <div className="skeleton" /> : sortedEntries.length ? (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Transaction</th><th>Category / party</th><th>Payment</th><th>Added by</th><th className="align-right">Amount</th><th className="align-right">Balance after</th><th aria-label="Actions" /></tr></thead>
                <tbody>
                  {sortedEntries.map((entry) => (
                    <tr key={entry.id}>
                      <td><span className={`badge ${entry.type === "CASH_IN" ? "green" : "red"}`}>{entry.type === "CASH_IN" ? "↑ IN" : "↓ OUT"}</span><span className="table-sub">{new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(entry.transaction_at))}</span>{entry.remarks && <span className="table-sub">{entry.remarks}</span>}</td>
                      <td><span className="table-main">{entry.category?.name ?? "Uncategorised"}</span><span className="table-sub">{entry.party?.name ?? "No party linked"}</span>{Boolean(entry.attachments?.length) && <span className="table-sub"><button className="text-link" style={{ border: 0, background: "transparent", padding: 0 }} onClick={() => openReceipt(entry.attachments?.[0]?.id ?? "")}>▧ {entry.attachments?.length} receipt{entry.attachments?.length === 1 ? "" : "s"}</button></span>}</td>
                      <td>{entry.payment_mode.replace("_", " ")}</td>
                      <td>{entry.created_by.full_name}</td>
                      <td className={`align-right money table-main ${entry.type === "CASH_IN" ? "positive" : "negative"}`}>{entry.type === "CASH_IN" ? "+" : "−"}{formatMoney(entry.amount)}</td>
                      <td className="align-right money table-main">{formatMoney(entry.running_balance)}</td>
                      <td><div className="table-actions">{canEdit && <button className="button secondary small" onClick={() => { setSelected(entry); setAttachments([]); setModal("edit"); }}>Edit</button>}{canEdit && <button className="button ghost small" aria-label="Delete transaction" onClick={() => deleteEntry(entry)}>×</button>}</div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <EmptyState icon="↕" title="No transactions in this period" description="Change the date filters or record your first cash movement." action={canAdd ? <button className="button" onClick={() => setModal("create")}>Add your first entry</button> : undefined} />}
          {ledger && ledger.pagination.total_pages > 1 && <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: 16 }} className="small-muted"><span>Page {ledger.pagination.page} of {ledger.pagination.total_pages} · {ledger.pagination.total_items} entries</span><div style={{ display: "flex", gap: 7 }}><button className="button secondary small" disabled={page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}>← Previous</button><button className="button secondary small" disabled={page >= ledger.pagination.total_pages} onClick={() => setPage((current) => Math.min(ledger.pagination.total_pages, current + 1))}>Next →</button></div></div>}
        </div>
      </section>
      {modal === "create" || modal === "edit" ? (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setModal(null); }}>
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="transaction-form-title">
            <div className="modal-head"><div><h2 id="transaction-form-title">{modal === "edit" ? "Edit transaction" : "Record a transaction"}</h2><p>Amounts are kept exact to the nearest paise.</p></div><button className="icon-button" aria-label="Close dialog" onClick={() => setModal(null)}>×</button></div>
            <div className="modal-body">
              <form id="transaction-form" onSubmit={submitTransaction} className="form-grid">
                <div className="field"><label htmlFor="entry-type">Flow</label><select className="select" id="entry-type" name="type" defaultValue={selected?.type ?? "CASH_IN"}><option value="CASH_IN">↑ Cash in</option><option value="CASH_OUT">↓ Cash out</option></select></div>
                <div className="field"><label htmlFor="entry-amount">Amount</label><input className="input" id="entry-amount" name="amount" inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" min="0.01" required defaultValue={selected?.amount ?? ""} placeholder="0.00" /></div>
                <div className="field"><label htmlFor="entry-date">Date and time</label><input className="input" id="entry-date" name="transaction_at" type="datetime-local" required defaultValue={currentEntryDate} /></div>
                <div className="field"><label htmlFor="entry-payment">Payment mode</label><select className="select" id="entry-payment" name="payment_mode" defaultValue={selected?.payment_mode ?? "CASH"}><option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK_TRANSFER">Bank transfer</option><option value="CARD">Card</option><option value="OTHER">Other</option></select></div>
                <div className="field"><label htmlFor="entry-category">Category</label><select className="select" id="entry-category" name="category_id" defaultValue=""><option value="">Uncategorised</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></div>
                <div className="field"><label htmlFor="entry-party">Customer / vendor</label><select className="select" id="entry-party" name="party_id" defaultValue=""><option value="">No party linked</option>{parties.map((party) => <option key={party.id} value={party.id}>{party.name} · {party.party_type.toLowerCase()}</option>)}</select></div>
                <div className="field span-2"><label htmlFor="entry-remarks">Notes</label><textarea className="textarea" id="entry-remarks" name="remarks" maxLength={2000} defaultValue={selected?.remarks ?? ""} placeholder="Add a note or reference number…" /></div>
                <div className="field span-2"><label htmlFor="entry-receipts">Receipts <span className="small-muted">(JPEG, PNG, WebP or PDF · max 5 MB each)</span></label><input className="input" id="entry-receipts" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple onChange={uploadReceipts} disabled={uploading || attachments.length >= 5} /><span className="field-hint">{attachments.length ? attachments.map((attachment) => attachment.name).join(", ") : "Attach up to five bills or receipts."}{uploading ? " · Uploading…" : ""}</span></div>
              </form>
              <div className="modal-actions"><button className="button secondary" onClick={() => setModal(null)}>Cancel</button><button className="button" type="submit" form="transaction-form" disabled={saving || uploading}>{saving ? "Saving…" : uploading ? "Uploading receipt…" : modal === "edit" ? "Save changes" : "Save transaction"}</button></div>
            </div>
          </section>
        </div>
      ) : null}
      {modal === "audit" && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setModal(null); }}>
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="audit-title">
            <div className="modal-head"><div><h2 id="audit-title">Audit history</h2><p>Recorded changes for this daybook.</p></div><button className="icon-button" aria-label="Close dialog" onClick={() => setModal(null)}>×</button></div>
            <div className="modal-body">
              {audit.length ? <div className="setting-list">{audit.map((entry, index) => <div key={`${entry.created_at}-${index}`} className="setting-row"><div><div className="setting-title">{entry.action.replace("_", " ")} · {entry.performed_by}</div><div className="setting-sub">{new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(entry.created_at))}</div></div><span className="badge blue">IMMUTABLE</span></div>)}</div> : <EmptyState icon="◷" title="No audit events yet" description="New entries, edits, and deletions will appear here." />}
            </div>
          </section>
        </div>
      )}
    </>
  );
}
