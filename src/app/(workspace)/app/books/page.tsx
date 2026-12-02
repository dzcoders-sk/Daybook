"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { api, formatCents, formatMoney, parseCents } from "@/lib/client";

type Book = {
  id: string;
  name: string;
  description: string | null;
  opening_balance: string;
  current_balance: string;
  is_archived: boolean;
  access_level: string;
};
type BooksResponse = { data: Book[]; quota: { used: number; limit: number; plan_code: string } };

export default function BooksPage() {
  const [books, setBooks] = useState<Book[]>([]);
  const [quota, setQuota] = useState<BooksResponse["quota"] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const result = await api<BooksResponse>(`books?include_archived=${showArchived}`);
      setBooks(result.data);
      setQuota(result.quota);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load daybooks.");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void load(); }, [showArchived]);

  async function createBook(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreating(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      await api("books", {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({
          name: form.get("name"),
          description: form.get("description"),
          opening_balance: form.get("opening_balance") || "0.00",
        }),
      });
      setOpen(false);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create daybook.");
    } finally {
      setCreating(false);
    }
  }

  const total = books.filter((book) => !book.is_archived).reduce((sum, book) => {
    return sum + parseCents(book.current_balance);
  }, 0n);
  const activeCount = books.filter((book) => !book.is_archived).length;

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">YOUR WORKSPACE</div>
          <h1 className="page-title">Daybooks</h1>
          <p className="page-subtitle">A clear view of every cash account and ledger.</p>
        </div>
        <button className="button" onClick={() => setOpen(true)} disabled={quota ? quota.used >= quota.limit : false}>
          <span aria-hidden="true">＋</span> New daybook
        </button>
      </div>
      {error && <div className="alert error notice" role="alert">{error}</div>}
      {quota && quota.used >= quota.limit && (
        <div className="alert notice"><span>◈</span><span>You&apos;re using {quota.used} of {quota.limit} daybooks on the {quota.plan_code} plan. <Link className="text-link" href="/app/settings/billing">View plans</Link></span></div>
      )}
      <section className="stat-grid" aria-label="Daybook totals">
        <div className="card stat-card"><div className="stat-label">Active daybooks</div><div className="stat-value">{activeCount}</div><div className="stat-foot">Across this workspace</div></div>
        <div className="card stat-card"><div className="stat-label">Combined balance</div><div className="stat-value money">{formatCents(total)}</div><div className="stat-foot">Current balances, all daybooks</div></div>
        <div className="card stat-card"><div className="stat-label">Plan usage</div><div className="stat-value">{quota ? `${quota.used} / ${quota.limit}` : "—"}</div><div className="stat-foot">{quota?.plan_code ?? "Loading"} daybook allowance</div></div>
        <div className="card stat-card"><div className="stat-label">Workspace setup</div><div className="stat-value positive">Ready</div><div className="stat-foot">Your ledger is up to date</div></div>
      </section>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", margin: "27px 0 13px" }}>
        <div><h2 className="card-title">All daybooks</h2><p className="card-description">Choose a ledger to see its transactions.</p></div>
        <label className="small-muted" style={{ display: "flex", gap: 7, alignItems: "center" }}>
          <input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} /> Include archived
        </label>
      </div>
      {loading ? <div className="book-grid">{[1, 2, 3].map((item) => <div key={item} className="skeleton" />)}</div> :
        books.length ? (
          <div className="book-grid">
            {books.map((book) => (
              <Link key={book.id} href={`/app/books/${book.id}`} className="card book-card">
                <div className="book-top"><span className="book-icon">▤</span><span className={`badge ${book.is_archived ? "amber" : "green"}`}>{book.is_archived ? "ARCHIVED" : book.access_level.replace("_", " ")}</span></div>
                <h3 className="book-name">{book.name}</h3>
                <div className="book-description">{book.description || "No description added"}</div>
                <div className={`book-balance money ${BigInt(book.current_balance.split(".")[0] ?? "0") < 0n ? "negative" : ""}`}>{formatMoney(book.current_balance)}</div>
                <div className="book-bottom"><span>Opening {formatMoney(book.opening_balance)}</span><span>Open ledger →</span></div>
              </Link>
            ))}
          </div>
        ) : (
          <div className="card"><EmptyState icon="▤" title="Your daybooks start here" description="Create separate ledgers for your main cash, petty cash, bank accounts, or branches." action={<button className="button" onClick={() => setOpen(true)}>Create a daybook</button>} /></div>
        )}
      {open && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="create-book-title">
            <div className="modal-head"><div><h2 id="create-book-title">Create a daybook</h2><p>Start a new cash ledger in this workspace.</p></div><button className="icon-button" aria-label="Close dialog" onClick={() => setOpen(false)}>×</button></div>
            <div className="modal-body">
              <form id="create-book-form" onSubmit={createBook} className="form-grid">
                <div className="field span-2"><label htmlFor="book-name">Daybook name</label><input className="input" id="book-name" name="name" required maxLength={120} placeholder="e.g. Petty cash" /></div>
                <div className="field span-2"><label htmlFor="book-description">Description <span className="small-muted">(optional)</span></label><input className="input" id="book-description" name="description" maxLength={2000} placeholder="What does this ledger track?" /></div>
                <div className="field span-2"><label htmlFor="opening-balance">Opening balance</label><input className="input" id="opening-balance" name="opening_balance" inputMode="decimal" pattern="-?[0-9]+([.][0-9]{1,2})?" defaultValue="0.00" required /></div>
              </form>
              <div className="modal-actions"><button className="button secondary" onClick={() => setOpen(false)}>Cancel</button><button className="button" type="submit" form="create-book-form" disabled={creating}>{creating ? "Creating…" : "Create daybook"}</button></div>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
