"use client";

import { useEffect, useState, type FormEvent } from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { api, formatCents, formatMoney, parseCents } from "@/lib/client";

type Party = { id: string; name: string; phone: string | null; email: string | null; party_type: string; cash_in: string; cash_out: string; notes: string | null };
type PartyLedger = { summary: { cash_in: string; cash_out: string }; data: Array<{ id: string; type: string; amount: string; transaction_at: string; book_name: string; remarks: string | null }> };

export default function PartiesPage() {
  const [parties, setParties] = useState<Party[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState(false);
  const [selected, setSelected] = useState<Party | null>(null);
  const [ledger, setLedger] = useState<PartyLedger | null>(null);
  const [saving, setSaving] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const result = await api<{ data: Party[] }>("parties");
      setParties(result.data);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load contacts.");
    } finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  async function saveParty(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    const form = new FormData(event.currentTarget);
    try {
      const body = {
        name: form.get("name"),
        party_type: form.get("party_type"),
        phone: form.get("phone") || null,
        email: form.get("email") || null,
        notes: form.get("notes") || null,
      };
      await api(selected ? `parties/${selected.id}` : "parties", { method: selected ? "PATCH" : "POST", body: JSON.stringify(body) });
      setModal(false);
      setSelected(null);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this contact.");
    } finally { setSaving(false); }
  }

  async function showLedger(party: Party) {
    setSelected(party);
    try {
      const result = await api<PartyLedger>(`parties/${party.id}/ledger`);
      setLedger(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load this party ledger.");
    }
  }

  const filtered = parties.filter((party) => `${party.name} ${party.phone ?? ""} ${party.email ?? ""}`.toLowerCase().includes(search.toLowerCase()));
  return (
    <>
      <div className="page-heading"><div><div className="eyebrow">RELATIONSHIPS</div><h1 className="page-title">Customers & vendors</h1><p className="page-subtitle">Connect each transaction with the people behind it.</p></div><button className="button" onClick={() => { setSelected(null); setLedger(null); setModal(true); }}>＋ Add contact</button></div>
      {error && <div className="alert error notice" role="alert">{error}</div>}
      <section className="stat-grid">
        <div className="card stat-card"><div className="stat-label">All contacts</div><div className="stat-value">{parties.length}</div><div className="stat-foot">Customers, vendors, and partners</div></div>
        <div className="card stat-card"><div className="stat-label">Customers</div><div className="stat-value">{parties.filter((party) => ["CUSTOMER", "BOTH"].includes(party.party_type)).length}</div><div className="stat-foot">Customer relationships</div></div>
        <div className="card stat-card"><div className="stat-label">Vendors</div><div className="stat-value">{parties.filter((party) => ["VENDOR", "BOTH"].includes(party.party_type)).length}</div><div className="stat-foot">Supplier relationships</div></div>
        <div className="card stat-card"><div className="stat-label">Linked activity</div><div className="stat-value">{parties.filter((party) => parseCents(party.cash_in) !== 0n || parseCents(party.cash_out) !== 0n).length}</div><div className="stat-foot">Contacts with ledger entries</div></div>
      </section>
      <section className="card">
        <div className="card-head"><div><h2 className="card-title">Contact directory</h2><p className="card-description">{filtered.length} contact{filtered.length === 1 ? "" : "s"}</p></div><input className="input search-field" aria-label="Search contacts" placeholder="Search contacts…" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
        <div className="card-body">
          {loading ? <div className="skeleton" /> : filtered.length ? <div className="table-wrap"><table className="data-table"><thead><tr><th>Contact</th><th>Type</th><th>Cash in</th><th>Cash out</th><th className="align-right">Net flow</th><th /></tr></thead><tbody>
            {filtered.map((party) => {
              const net = parseCents(party.cash_in) - parseCents(party.cash_out);
              return <tr key={party.id}><td><span className="table-main">{party.name}</span><span className="table-sub">{party.phone || party.email || "No contact details"}</span></td><td><span className="badge">{party.party_type}</span></td><td className="money positive">{formatMoney(party.cash_in)}</td><td className="money negative">{formatMoney(party.cash_out)}</td><td className={`align-right money ${net < 0n ? "negative" : "positive"}`}>{formatCents(net)}</td><td><div className="table-actions"><button className="button secondary small" onClick={() => { setSelected(party); setLedger(null); setModal(true); }}>Edit</button><button className="button ghost small" onClick={() => showLedger(party)}>Ledger</button></div></td></tr>;
            })}
          </tbody></table></div> : <EmptyState icon="♧" title="No contacts yet" description="Add a customer or vendor to link them to your daybook entries." action={<button className="button" onClick={() => setModal(true)}>Add your first contact</button>} />}
        </div>
      </section>
      {modal && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setModal(false); }}>
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="party-form-title">
            <div className="modal-head"><div><h2 id="party-form-title">{selected ? "Edit contact" : "Add a contact"}</h2><p>Keep customer and vendor details alongside your ledger.</p></div><button className="icon-button" aria-label="Close dialog" onClick={() => setModal(false)}>×</button></div>
            <div className="modal-body"><form id="party-form" onSubmit={saveParty} className="form-grid">
              <div className="field span-2"><label htmlFor="party-name">Name</label><input className="input" id="party-name" name="name" required maxLength={150} defaultValue={selected?.name} /></div>
              <div className="field"><label htmlFor="party-type">Contact type</label><select className="select" id="party-type" name="party_type" defaultValue={selected?.party_type ?? "CUSTOMER"}><option value="CUSTOMER">Customer</option><option value="VENDOR">Vendor</option><option value="BOTH">Customer & vendor</option></select></div>
              <div className="field"><label htmlFor="party-phone">Phone</label><input className="input" id="party-phone" name="phone" type="tel" defaultValue={selected?.phone ?? ""} /></div>
              <div className="field span-2"><label htmlFor="party-email">Email</label><input className="input" id="party-email" name="email" type="email" defaultValue={selected?.email ?? ""} /></div>
              <div className="field span-2"><label htmlFor="party-notes">Notes</label><textarea className="textarea" id="party-notes" name="notes" defaultValue={selected?.notes ?? ""} /></div>
            </form><div className="modal-actions"><button className="button secondary" onClick={() => setModal(false)}>Cancel</button><button form="party-form" className="button" disabled={saving}>{saving ? "Saving…" : "Save contact"}</button></div></div>
          </section>
        </div>
      )}
      {selected && ledger && !modal && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) { setSelected(null); setLedger(null); } }}>
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="party-ledger-title"><div className="modal-head"><div><h2 id="party-ledger-title">{selected.name} ledger</h2><p>Across your accessible daybooks</p></div><button className="icon-button" aria-label="Close ledger" onClick={() => { setSelected(null); setLedger(null); }}>×</button></div>
            <div className="modal-body"><div style={{ display: "flex", gap: 20, marginBottom: 15 }}><div><div className="small-muted">CASH IN</div><strong className="positive money">{formatMoney(ledger.summary.cash_in)}</strong></div><div><div className="small-muted">CASH OUT</div><strong className="negative money">{formatMoney(ledger.summary.cash_out)}</strong></div></div>
              {ledger.data.length ? <div className="table-wrap"><table className="data-table"><thead><tr><th>Entry</th><th>Daybook</th><th className="align-right">Amount</th></tr></thead><tbody>{ledger.data.map((item) => <tr key={item.id}><td>{item.type === "CASH_IN" ? "Cash in" : "Cash out"}<span className="table-sub">{new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(new Date(item.transaction_at))}{item.remarks ? ` · ${item.remarks}` : ""}</span></td><td>{item.book_name}</td><td className={`align-right money ${item.type === "CASH_IN" ? "positive" : "negative"}`}>{formatMoney(item.amount)}</td></tr>)}</tbody></table></div> : <EmptyState title="No linked transactions" description="Transactions linked to this contact will appear here." />}</div>
          </section>
        </div>
      )}
    </>
  );
}
