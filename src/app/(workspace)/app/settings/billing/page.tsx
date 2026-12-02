"use client";

import { useEffect, useState } from "react";
import { api, formatMoney } from "@/lib/client";

type Plan = { code: string; name: string; price_monthly: string; price_yearly: string; max_users: number; max_books: number; features: Record<string, unknown> };
type Subscription = { plan_code: string; plan_name: string; status: string; max_users: number; max_books: number; users_used: number; books_used: number; price_monthly: string; price_yearly: string; cancel_at_period_end: boolean } | null;

export default function BillingPage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [subscription, setSubscription] = useState<Subscription>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      api<{ data: Plan[] }>("billing/plans"),
      api<Subscription>("billing/subscription"),
    ]).then(([planResult, sub]) => { setPlans(planResult.data); setSubscription(sub); })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Could not load billing information."))
      .finally(() => setLoading(false));
  }, []);

  async function checkout(planCode: string) {
    try {
      await api("billing/checkout", { method: "POST", body: JSON.stringify({ plan_code: planCode, billing_cycle: "monthly" }) });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Checkout could not be started.");
    }
  }

  async function cancel() {
    if (!window.confirm("Cancel auto-renewal at the end of the current billing period?")) return;
    try {
      await api("billing/cancel", { method: "POST", body: JSON.stringify({}) });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Cancellation could not be processed.");
    }
  }

  return (
    <>
      <div className="page-heading"><div><div className="eyebrow">YOUR SUBSCRIPTION</div><h1 className="page-title">Plans & billing</h1><p className="page-subtitle">Choose the right room for your books and team to grow.</p></div></div>
      {error && <div className="alert error notice" role="alert">{error}</div>}
      {subscription && <section className="card" style={{ marginBottom: 20 }}><div className="card-head"><div><h2 className="card-title">Current plan · {subscription.plan_name}</h2><p className="card-description">Your workspace is on the {subscription.plan_code} plan.</p></div><span className={`badge ${subscription.status === "ACTIVE" ? "green" : "amber"}`}>{subscription.status}</span></div><div className="card-body"><div className="two-column"><div><div className="setting-title">Daybooks</div><div className="quota"><div className="quota-track"><div className="quota-fill" style={{ width: `${Math.min(100, subscription.books_used / Math.max(1, subscription.max_books) * 100)}%` }} /></div><div className="quota-caption"><span>{subscription.books_used} used</span><span>{subscription.max_books} available</span></div></div></div><div><div className="setting-title">Team seats</div><div className="quota"><div className="quota-track"><div className="quota-fill" style={{ width: `${Math.min(100, subscription.users_used / Math.max(1, subscription.max_users) * 100)}%` }} /></div><div className="quota-caption"><span>{subscription.users_used} used</span><span>{subscription.max_users} available</span></div></div></div></div>{subscription.cancel_at_period_end && <div className="alert notice" style={{ marginTop: 16 }}>Your subscription is set to end at the current period boundary.</div>}<div style={{ display: "flex", justifyContent: "flex-end", marginTop: 15 }}><button className="button ghost small" onClick={cancel}>Cancel renewal</button></div></div></section>}
      <div className="plan-grid">
        {plans.map((plan) => {
          const current = subscription?.plan_code === plan.code;
          return <section className={`card plan-card ${plan.code === "PRO" ? "featured" : ""}`} key={plan.code}>
            <div className="eyebrow">{plan.code}</div><h2 className="card-title">{plan.name}</h2>
            <div className="plan-price money">{Number(plan.price_monthly) === 0 ? "Free" : formatMoney(plan.price_monthly)}{Number(plan.price_monthly) > 0 && <span className="plan-period"> / month</span>}</div>
            <div className="plan-period">For your day-to-day books</div>
            <ul className="plan-feature-list"><li>{plan.max_books >= 1000000 ? "Unlimited" : plan.max_books} daybooks</li><li>{plan.max_users >= 1000000 ? "Unlimited" : plan.max_users} team members</li><li>{plan.features.pdf_branding ? "Branded exports" : "Standard exports"}</li><li>{plan.features.auto_backup ? "Automated backups" : "Manual data management"}</li></ul>
            <button className={`button ${current ? "secondary" : ""}`} style={{ width: "100%" }} disabled={current || loading} onClick={() => checkout(plan.code)}>{current ? "Current plan" : plan.code === "FREE" ? "Use free plan" : "Choose plan"}</button>
          </section>;
        })}
      </div>
      <div className="alert info" style={{ marginTop: 19 }}><span>◈</span><span>Paid plan checkout is enabled after a Razorpay or Stripe account is configured. Existing ledger data is never deleted if a plan changes.</span></div>
    </>
  );
}
