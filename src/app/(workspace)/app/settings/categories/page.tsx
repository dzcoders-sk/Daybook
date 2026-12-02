"use client";

import { useEffect, useState, type FormEvent } from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { api } from "@/lib/client";

type Category = { id: string; name: string; type: "INCOME" | "EXPENSE" | "BOTH"; color_hex: string; is_active: boolean };

export default function CategoriesPage() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function load() {
    try {
      const result = await api<{ data: Category[] }>("categories?include_archived=true");
      setCategories(result.data);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load categories.");
    }
  }
  useEffect(() => { void load(); }, []);

  async function createCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      await api("categories", { method: "POST", body: JSON.stringify({ name: form.get("name"), type: form.get("type"), color_hex: form.get("color_hex") }) });
      formElement.reset();
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not add category.");
    } finally { setSaving(false); }
  }

  async function setActive(category: Category) {
    try {
      await api(`categories/${category.id}`, { method: "PATCH", body: JSON.stringify({ is_active: !category.is_active }) });
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update category.");
    }
  }

  return (
    <>
      <div className="page-heading"><div><div className="eyebrow">WORKSPACE SETUP</div><h1 className="page-title">Categories</h1><p className="page-subtitle">Keep transactions organised around the way your business works.</p></div></div>
      {error && <div className="alert error notice" role="alert">{error}</div>}
      <div className="two-column">
        <section className="card"><div className="card-head"><div><h2 className="card-title">Income & expense categories</h2><p className="card-description">Inactive categories stay on historical transactions.</p></div></div>
          <div className="card-body">{categories.length ? <div className="setting-list">{categories.map((category) => <div className="setting-row" key={category.id}><div style={{ display: "flex", alignItems: "center", gap: 11 }}><span style={{ width: 10, height: 10, borderRadius: "50%", background: category.color_hex }} /><div><div className="setting-title">{category.name}</div><div className="setting-sub">{category.type.toLowerCase()} · {category.is_active ? "Available" : "Archived"}</div></div></div><button className={`button small ${category.is_active ? "secondary" : ""}`} onClick={() => setActive(category)}>{category.is_active ? "Archive" : "Restore"}</button></div>)}</div> : <EmptyState icon="◈" title="No categories yet" description="Add a category to make your ledger easier to understand." />}</div>
        </section>
        <section className="card"><div className="card-head"><div><h2 className="card-title">Add a category</h2><p className="card-description">Create labels for incoming or outgoing cash.</p></div></div><div className="card-body">
          <form onSubmit={createCategory} className="auth-form">
            <div className="field"><label htmlFor="category-name">Category name</label><input className="input" id="category-name" name="name" required maxLength={100} placeholder="e.g. Delivery income" /></div>
            <div className="field"><label htmlFor="category-type">Flow type</label><select className="select" id="category-type" name="type"><option value="INCOME">Cash in</option><option value="EXPENSE">Cash out</option><option value="BOTH">Both</option></select></div>
            <div className="field"><label htmlFor="category-color">Colour</label><input className="input" id="category-color" name="color_hex" type="color" defaultValue="#0F4C81" style={{ padding: 5, height: 42 }} /></div>
            <button type="submit" className="button" disabled={saving}>{saving ? "Adding…" : "Add category"}</button>
          </form>
        </div></section>
      </div>
    </>
  );
}
