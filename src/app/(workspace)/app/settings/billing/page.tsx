"use client";

import { useEffect, useState } from "react";
import { api, formatMoney } from "@/lib/client";

type Plan = { code: string; name: string; price_monthly: string; price_yearly: string; max_users: number; max_books: number; features: Record<string, unknown> };
type Subscription = { plan_code: string; plan_name: string; status: string; max_users: number; max_books: number; users_used: number; books_used: number; price_monthly: string; price_yearly: string; cancel_at_period_end: boolean; can_cancel: boolean } | null;

export default function BillingPage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [subscription, setSubscription] = useState<Subscription>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [checkoutPending, setCheckoutPending] = useState(false);
  const [cancelPending, setCancelPending] = useState(false);
  const [billingCycle, setBillingCycle] = useState<"monthly" | "yearly">("monthly");

  useEffect(() => {
    Promise.all([
      api<{ data: Plan[] }>("billing/plans"),
      api<Subscription>("billing/subscription"),
    ]).then(([planResult, sub]) => { setPlans(planResult.data); setSubscription(sub); })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Could not load billing information."))
      .finally(() => setLoading(false));
  }, []);

  async function checkout(planCode: string) {
    setCheckoutPending(true);
    setError("");
    try {
      const result = await api<{ checkout_url: string }>("billing/checkout", {
        method: "POST",
        body: JSON.stringify({ plan_code: planCode, billing_cycle: billingCycle }),
      });
      window.location.assign(result.checkout_url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Checkout could not be started.");
      setCheckoutPending(false);
    }
  }

  async function cancel() {
    if (!window.confirm("Cancel auto-renewal at the end of the current billing period?")) return;
    setCancelPending(true);
    setError("");
    try {
      await api("billing/cancel", { method: "POST", body: JSON.stringify({}) });
      setSubscription((current) => current ? { ...current, cancel_at_period_end: true } : current);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Cancellation could not be processed.");
    } finally {
      setCancelPending(false);
    }
  }

  return (
    <>
      <div className="page-heading"><div><div className="eyebrow">YOUR SUBSCRIPTION</div><h1 className="page-title">Plans & billing</h1><p className="page-subtitle">Choose the right room for your books and team to grow.</p></div></div>
      {error && <div className="alert error notice" role="alert">{error}</div>}
      {subscription && <section className="card" style={{ marginBottom: 20 }}><div className="card-head"><div><h2 className="card-title">Current plan · {subscription.plan_name}</h2><p className="card-description">Your workspace is on the {subscription.plan_code} plan.</p></div><span className={`badge ${subscription.status === "ACTIVE" ? "green" : "amber"}`}>{subscription.status}</span></div><div className="card-body"><div className="two-column"><div><div className="setting-title">Daybooks</div><div className="quota"><div className="quota-track"><div className="quota-fill" style={{ width: `${Math.min(100, subscription.books_used / Math.max(1, subscription.max_books) * 100)}%` }} /></div><div className="quota-caption"><span>{subscription.books_used} used</span><span>{subscription.max_books} available</span></div></div></div><div><div className="setting-title">Team seats</div><div className="quota"><div className="quota-track"><div className="quota-fill" style={{ width: `${Math.min(100, subscription.users_used / Math.max(1, subscription.max_users) * 100)}%` }} /></div><div className="quota-caption"><span>{subscription.users_used} used</span><span>{subscription.max_users} available</span></div></div></div></div>{subscription.cancel_at_period_end && <div className="alert notice" style={{ marginTop: 16 }}>Your subscription is set to end at the current period boundary.</div>}{subscription.can_cancel && !subscription.cancel_at_period_end && <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 15 }}><button className="button ghost small" disabled={cancelPending} onClick={cancel}>{cancelPending ? "Cancelling..." : "Cancel renewal"}</button></div>}</div></section>}
      <div className="field" style={{ maxWidth: 220, marginBottom: 20 }}><label htmlFor="billing-cycle">Billing cycle</label><select className="select" id="billing-cycle" value={billingCycle} onChange={(event) => setBillingCycle(event.target.value === "yearly" ? "yearly" : "monthly")}><option value="monthly">Monthly</option><option value="yearly">Yearly</option></select></div>
      <div className="plan-grid">
        {plans.map((plan) => {
          const current = subscription?.plan_code === plan.code;
          const price = billingCycle === "monthly" ? plan.price_monthly : plan.price_yearly;
          return <section className={`card plan-card ${plan.code === "PRO" ? "featured" : ""}`} key={plan.code}>
            <div className="eyebrow">{plan.code}</div><h2 className="card-title">{plan.name}</h2>
            <div className="plan-price money">{Number(price) === 0 ? "Free" : formatMoney(price)}{Number(price) > 0 && <span className="plan-period"> / {billingCycle === "monthly" ? "month" : "year"}</span>}</div>
            <div className="plan-period">For your day-to-day books</div>
            <ul className="plan-feature-list"><li>{plan.max_books >= 1000000 ? "Unlimited" : plan.max_books} daybooks</li><li>{plan.max_users >= 1000000 ? "Unlimited" : plan.max_users} team members</li><li>{plan.features.pdf_branding ? "Branded exports" : "Standard exports"}</li><li>{plan.features.auto_backup ? "Automated backups" : "Manual data management"}</li></ul>
            <button className={`button ${current ? "secondary" : ""}`} style={{ width: "100%" }} disabled={current || loading || checkoutPending || Number(price) === 0} onClick={() => checkout(plan.code)}>{current ? "Current plan" : Number(price) === 0 ? "Free plan" : checkoutPending ? "Opening checkout..." : "Choose plan"}</button>
          </section>;
        })}
      </div>
      <div className="alert info" style={{ marginTop: 19 }}><span>◈</span><span>Paid plans use recurring Razorpay billing. Your plan changes after Razorpay confirms payment; existing ledger data is never deleted.</span></div>
    </>
  );
}
