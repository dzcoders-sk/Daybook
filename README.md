# Daybook

A multi-tenant cashbook and daily ledger web application built with Next.js, TypeScript, and PostgreSQL. The product follows the three supplied specifications: the software design document, REST API/frontend structure, and architecture blueprint.

## Run locally

Requirements: Node.js 20+, npm, and PostgreSQL 16+.

1. Create a PostgreSQL database and dedicated application roles. `daybook_app` must not own the tables; `daybook_admin` is a separately protected platform-operations role with `BYPASSRLS` and the table privileges required by the admin API. For example, run as a database administrator and replace the placeholders using a secret manager:

   ```sql
   CREATE ROLE daybook_app LOGIN NOBYPASSRLS PASSWORD '<app-secret>';
   CREATE ROLE daybook_admin LOGIN BYPASSRLS PASSWORD '<admin-secret>';
   GRANT CONNECT ON DATABASE daybook TO daybook_app, daybook_admin;
   ```

   Apply the schema as the schema owner (not either runtime role). To grant platform-admin access to a user, set `users.is_super_admin = TRUE` through a controlled administrative procedure; the application role cannot change that column.
2. Apply [`database/schema.sql`](./database/schema.sql) using the schema owner. It creates the tables, indexes, seed plans, RLS policies, and conditional grants for those roles.
3. Copy `.env.example` to `.env.local` and set `DATABASE_URL`, `DATABASE_ADMIN_URL`, and a random `JWT_SECRET` of at least 32 characters.
4. Install and start:

   ```powershell
   npm install
   npm run dev
   ```

5. Open `http://localhost:3000` and create an organization or individual workspace.

Keep the schema-owner and admin credentials out of the web process where possible. `DATABASE_URL` should use the restricted `daybook_app` role; the global admin API uses only `DATABASE_ADMIN_URL`. Production connections should use TLS and a managed secret store.

## Implemented

- Organization and individual registration, email/phone password login, rotating HttpOnly refresh cookies, tenant switching, and individual-to-organization conversion.
- PostgreSQL row-level tenant isolation, decimal-string amounts, atomic book balance updates, transaction idempotency, soft deletes, and append-only audit records.
- Daybook creation and limits; transaction create/edit/delete; date, type, payment, category, party, and text filters; pagination; contact directory; category management; team invitations and book permissions.
- Workspace reports and synchronous CSV (up to 50,000 rows), PDF, and XLSX (up to 5,000 rows) exports; admin overview, tenant controls, plan controls, and platform audit records.
- Configurable S3-compatible receipt upload/download using short-lived signed URLs. Receipts are limited to JPEG, PNG, WebP, or PDF and 5 MB each.
- Responsive web UI, permission-aware navigation, light/dark theme, and INR/default workspace-currency formatting.

## Provider-dependent features

Receipt upload requires all `S3_*` values and bucket CORS allowing `PUT` from `APP_URL` with the `Content-Type` header. The API verifies uploaded objects before attaching them to a ledger entry.

Razorpay recurring checkout uses server-side `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, and plan IDs for each supported paid plan and billing cycle. Create Razorpay plans matching the Daybook prices (Starter: ₹499/month or ₹4,990/year; Pro: ₹999/month or ₹9,990/year), then set `RAZORPAY_PLAN_STARTER_MONTHLY`, `RAZORPAY_PLAN_STARTER_YEARLY`, `RAZORPAY_PLAN_PRO_MONTHLY`, and `RAZORPAY_PLAN_PRO_YEARLY` to their Razorpay plan IDs. Configure a Razorpay webhook at `/api/v1/billing/webhook/razorpay` for `subscription.activated`, `subscription.charged`, `subscription.halted`, `subscription.paused`, `subscription.resumed`, `subscription.cancelled`, `subscription.completed`, and `subscription.expired`; use the webhook secret generated in Razorpay, not the API key secret. The webhook uses `DATABASE_ADMIN_URL` to update subscriptions. Test with Razorpay test-mode keys, plans, and webhook before switching all four settings to live mode. Razorpay subscriptions are created for 100 billing cycles, and unpaid checkout links expire after seven days. Do not expose provider credentials or the admin database role to the browser.

Stripe checkout, asynchronous large-report jobs, email/SMS delivery, malware scanning, rate limiting, MFA/OTP login, Redis caching/queues, and automated backup scheduling still need their provider/worker integrations.

## Validation

```powershell
npm run typecheck
npm run build
npm audit
```

The REST API is mounted at `/api/v1`. Monetary values in API payloads are decimal strings; IDs and access are scoped to the authenticated tenant and, for staff, assigned daybooks.
