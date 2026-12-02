# Software Design Document (SDD): Multi-Tenant SaaS Daybook Application

**Document Version:** 1.0  
**Status:** Draft / Ready for Engineering Review  
**Scope:** Multi-Tenant Cashbook & Daily Ledger SaaS Platform supporting Organizations, Teams, and Individual Users

---

## Table of Contents

1. [Executive Summary & System Overview](#1-executive-summary--system-overview)
2. [System Architecture & Multi-Tenancy Strategy](#2-system-architecture--multi-tenancy-strategy)
3. [Authentication, Roles & Permissions (RBAC)](#3-authentication-roles--permissions-rbac)
4. [Database Schema & Data Modeling](#4-database-schema--data-modeling)
5. [Core Functional Modules](#5-core-functional-modules)
6. [API Specification](#6-api-specification)
7. [Security, Data Isolation & Reliability](#7-security-data-isolation--reliability)
8. [Deployment & Observability](#8-deployment--observability)

---

## 1. Executive Summary & System Overview

The **Multi-Tenant SaaS Daybook Application** is a cloud-based cashbook and daily financial ledger platform designed for businesses, multi-branch organizations, accountants, freelancers, and individual users. It enables users to record daily *Cash In* and *Cash Out* transactions across multiple ledgers, track running balances, attach proof of receipts, enforce staff permissions, audit edits, generate reports, and subscribe to tiered SaaS plans.

### 1.1 Key Design Goals
* **Unified Multi-Tenancy:** Treat both multi-user organizations and solo individual workspaces as tenants under a single unified accounting engine so solo users can seamlessly scale into team workspaces without data migration.
* **Financial Integrity:** Use exact decimal arithmetic (`NUMERIC(15,2)`), transactional balance locking, idempotent writes, and append-only audit logs to prevent calculation drift and internal fraud.
* **Strict Tenant Isolation:** Guarantee zero cross-tenant data exposure using application-level context guards paired with PostgreSQL Row-Level Security (RLS).
* **Subscription-Driven Monetization:** Support tiered free and paid plans with automated recurring billing, feature gating, and usage limits.

---

## 2. System Architecture & Multi-Tenancy Strategy

### 2.1 High-Level Architecture
The platform follows a **Modular Monolith** architecture with background worker queues for asynchronous tasks (exports, notifications, scheduled backups, and billing webhooks). This keeps early-stage infrastructure cost-effective while maintaining clean domain boundaries (`Auth`, `Tenancy`, `Ledger`, `Reporting`, `Billing`, `Admin`) for future service extraction.

```text
+-----------------------------------------------------------------------+
|                           Client Applications                         |
|   [ Web App (Next.js / TypeScript) ]   [ Mobile App (Flutter / RN) ]  |
+-----------------------------------+-----------------------------------+
                                    | HTTPS / TLS 1.3
                                    v
+-----------------------------------------------------------------------+
|                       API Gateway / Reverse Proxy                     |
|              (Rate Limiting, TLS Termination, CORS, Routing)          |
+-----------------------------------+-----------------------------------+
                                    |
                                    v
+-----------------------------------------------------------------------+
|                    Core Application Backend (API)                     |
|  +--------------+  +--------------+  +--------------+  +------------+ |
|  | Auth & RBAC  |  | Daybook &    |  | Team &       |  | Billing &  | |
|  | Module       |  | Ledger Core  |  | Permissions  |  | Plan Guard | |
|  +--------------+  +--------------+  +--------------+  +------------+ |
+---------+--------------------------+--------------------------+-------+
          |                          |                          |
          | SQL (RLS Enforced)       | Cache / Pub-Sub / Queue  | Presigned / SDK
          v                          v                          v
+--------------------+     +--------------------+     +--------------------+
|   PostgreSQL 16+   |     |       Redis        |     | Object Storage     |
| (Primary DB, WAL   |     | (Sessions, Cache,  |     | (AWS S3 / R2 for   |
|  Archiving, RLS)   |     |  BullMQ/Celery)    |     |  Receipts/Exports) |
+--------------------+     +---------+----------+     +--------------------+
                                     |
                                     v
                           +--------------------+
                           |   Async Workers    |
                           | (PDF/XLSX Export,  |
                           |  Webhooks, Alerts) |
                           +--------------------+
```

### 2.2 Multi-Tenancy Model: Pooled Database with Row-Level Security (RLS)
* **Shared Schema, Isolated Rows:** All tenants share database tables, and every tenant-owned record carries a non-null `tenant_id` foreign key.
* **Individual vs. Organization:** A solo user is provisioned with a `Tenant` where `tenant_type = 'INDIVIDUAL'` and a `TenantMembership` where `role = 'INDIVIDUAL'`. An organization is provisioned with `tenant_type = 'ORGANIZATION'` and an initial `OWNER`.
* **Benefits:** Simpler schema migrations, efficient connection pooling, lower hosting costs, and effortless upgrade from an individual workspace to an organization workspace.

### 2.3 Recommended Technology Stack

| Layer | Recommended Tech | Purpose |
| :--- | :--- | :--- |
| **Web Frontend** | Next.js (React, TypeScript), Tailwind CSS | Fast dashboards, strict type safety, responsive UI. |
| **Mobile Frontend** | Flutter or React Native | On-the-go Cash In/Out entry and camera receipt capture. |
| **Backend API** | NestJS (Node.js/TS) or FastAPI (Python) | Modular structure, RBAC guards, input validation. |
| **Database** | PostgreSQL 16+ | ACID transactions, exact `NUMERIC` math, RLS, `JSONB` audit diffs. |
| **Cache & Queue** | Redis + BullMQ (or Celery) | Rate limiting, report caching, async exports, webhook retries. |
| **File Storage** | AWS S3 or Cloudflare R2 | Receipt/bill attachments and downloadable report files. |
| **Billing Providers** | Razorpay (UPI/India) & Stripe (Global) | Recurring subscriptions, invoices, and payment webhooks. |

---

## 3. Authentication, Roles & Permissions (RBAC)

### 3.1 Unified Authentication & Routing
All users sign in via a single authentication screen supporting **Email/Phone + Password** or **OTP verification**.

1. User submits credentials to `POST /api/v1/auth/login`.
2. Backend verifies credentials (Argon2id password verification or OTP check) and checks account status (`ACTIVE`, `SUSPENDED`).
3. Backend resolves the user's global role (`SUPER_ADMIN` vs. standard `USER`) and active workspace (`active_tenant_id`).
4. Backend issues:
   * **Access Token (JWT):** Short-lived (e.g., 15–60 minutes) containing user ID, global role, active tenant ID, tenant role, and plan tier.
   * **Refresh Token:** Longer-lived (e.g., 14–30 days), stored in an `HttpOnly`, `Secure`, `SameSite=Strict` cookie and rotated on refresh.
5. **Client Routing:**
   * If `global_role === 'SUPER_ADMIN'` $\rightarrow$ route to `/admin` (Platform Control Center).
   * Otherwise $\rightarrow$ route to `/app` (Daybook Workspace). Users with memberships in multiple organizations can switch active workspaces via `/auth/switch-tenant`.

### 3.2 Login Roles & Capabilities

| Role | Target User | Core Responsibilities & Access |
| :--- | :--- | :--- |
| **Super Admin** | SaaS Platform Owner | Manages subscription plans, pricing, active/suspended tenants, billing oversight, and global platform health/analytics. |
| **Organization Owner / Admin** | Business Founder, Managing Partner, Admin | Creates and configures the organization workspace, manages billing/plans, invites/removes staff, assigns book permissions, views all books and audit logs, and exports reports. |
| **Staff / Sub-User** | Accountant, Cashier, Store Manager | Accesses only daybooks explicitly assigned to them. Adds Cash In/Out entries and views/edits/exports based on assigned book-level permission (`VIEW_ONLY`, `ADD_ONLY`, or `FULL_EDIT`). Restricted from billing and organization-wide admin settings. |
| **Individual User** | Freelancer, Consultant, Solo Shopkeeper | Operates a single-person workspace with full control over their personal daybooks, categories, parties, reports, audit trail, and subscription. Can upgrade to invite team members when growing. |

### 3.3 Granular Book-Level Access for Staff
When an Organization Owner/Admin assigns a staff member to a daybook, they assign one of three access levels:
* **`VIEW_ONLY`**: Can view transactions, balances, and allowed reports; cannot create, edit, or delete entries.
* **`ADD_ONLY`**: Can view transactions and create new Cash In/Out entries; cannot modify or delete existing entries.
* **`FULL_EDIT`**: Can create, edit, and soft-delete entries in that specific daybook; every edit or deletion is recorded in the immutable audit log.

---

## 4. Database Schema & Data Modeling

### 4.1 Core Tables Overview

#### `tenants`
Stores organizations and individual workspaces.
* `id` (`UUID`, PK)
* `name` (`VARCHAR(150)`, NOT NULL)
* `type` (`VARCHAR(20)`, NOT NULL — `'ORGANIZATION'` | `'INDIVIDUAL'`)
* `currency_code` (`CHAR(3)`, NOT NULL, default `'INR'`)
* `business_address` (`TEXT`, nullable — used on paid PDF exports)
* `logo_url` (`TEXT`, nullable — used on paid PDF exports)
* `status` (`VARCHAR(20)`, NOT NULL, default `'ACTIVE'` — `'ACTIVE'` | `'SUSPENDED'`)
* `created_at`, `updated_at` (`TIMESTAMPTZ`, NOT NULL)

#### `users`
Stores platform user accounts.
* `id` (`UUID`, PK)
* `full_name` (`VARCHAR(120)`, NOT NULL)
* `email` (`VARCHAR(255)`, UNIQUE, nullable)
* `phone` (`VARCHAR(20)`, UNIQUE, nullable)
* `password_hash` (`TEXT`, nullable — nullable if OTP-only)
* `is_super_admin` (`BOOLEAN`, NOT NULL, default `false`)
* `is_active` (`BOOLEAN`, NOT NULL, default `true`)
* `last_login_at` (`TIMESTAMPTZ`, nullable)
* `created_at`, `updated_at` (`TIMESTAMPTZ`, NOT NULL)

#### `tenant_memberships`
Maps users to workspaces and defines their workspace role.
* `id` (`UUID`, PK)
* `tenant_id` (`UUID`, FK $\rightarrow$ `tenants.id`, NOT NULL)
* `user_id` (`UUID`, FK $\rightarrow$ `users.id`, NOT NULL)
* `role` (`VARCHAR(20)`, NOT NULL — `'OWNER'` | `'ADMIN'` | `'STAFF'` | `'INDIVIDUAL'`)
* `status` (`VARCHAR(20)`, NOT NULL, default `'ACTIVE'` — `'ACTIVE'` | `'INVITED'` | `'DISABLED'`)
* `joined_at` (`TIMESTAMPTZ`, nullable)
* `created_at` (`TIMESTAMPTZ`, NOT NULL)
* Unique constraint on `(tenant_id, user_id)`.

#### `books`
Represents individual daybooks/ledgers (e.g., Main Cash, Petty Cash, Bank Account, Branch A).
* `id` (`UUID`, PK)
* `tenant_id` (`UUID`, FK $\rightarrow$ `tenants.id`, NOT NULL)
* `name` (`VARCHAR(120)`, NOT NULL)
* `description` (`TEXT`, nullable)
* `opening_balance` (`NUMERIC(15,2)`, NOT NULL, default `0.00`)
* `current_balance` (`NUMERIC(15,2)`, NOT NULL, default `0.00`)
* `is_archived` (`BOOLEAN`, NOT NULL, default `false`)
* `created_by` (`UUID`, FK $\rightarrow$ `users.id`, NOT NULL)
* `created_at`, `updated_at` (`TIMESTAMPTZ`, NOT NULL)

#### `book_permissions`
Controls which staff users can access which books and at what permission level.
* `id` (`UUID`, PK)
* `tenant_id` (`UUID`, FK $\rightarrow$ `tenants.id`, NOT NULL)
* `book_id` (`UUID`, FK $\rightarrow$ `books.id`, NOT NULL)
* `user_id` (`UUID`, FK $\rightarrow$ `users.id`, NOT NULL)
* `permission_level` (`VARCHAR(20)`, NOT NULL — `'VIEW_ONLY'` | `'ADD_ONLY'` | `'FULL_EDIT'`)
* `created_at`, `updated_at` (`TIMESTAMPTZ`, NOT NULL)
* Unique constraint on `(book_id, user_id)`.

#### `categories`
Customizable income/expense categories per tenant (e.g., Sales, Salary, Rent, Travel, Utilities).
* `id` (`UUID`, PK)
* `tenant_id` (`UUID`, FK $\rightarrow$ `tenants.id`, NOT NULL)
* `name` (`VARCHAR(80)`, NOT NULL)
* `kind` (`VARCHAR(20)`, NOT NULL — `'CASH_IN'` | `'CASH_OUT'` | `'BOTH'`)
* `is_active` (`BOOLEAN`, NOT NULL, default `true`)
* `created_at` (`TIMESTAMPTZ`, NOT NULL)

#### `parties`
Customers, vendors, or counterparties linked to transactions.
* `id` (`UUID`, PK)
* `tenant_id` (`UUID`, FK $\rightarrow$ `tenants.id`, NOT NULL)
* `name` (`VARCHAR(150)`, NOT NULL)
* `phone` (`VARCHAR(20)`, nullable)
* `email` (`VARCHAR(255)`, nullable)
* `party_type` (`VARCHAR(20)`, NOT NULL — `'CUSTOMER'` | `'VENDOR'` | `'BOTH'`)
* `created_at`, `updated_at` (`TIMESTAMPTZ`, NOT NULL)

#### `transactions`
Stores daily Cash In and Cash Out ledger entries.
* `id` (`UUID`, PK)
* `tenant_id` (`UUID`, FK $\rightarrow$ `tenants.id`, NOT NULL)
* `book_id` (`UUID`, FK $\rightarrow$ `books.id`, NOT NULL)
* `entry_type` (`VARCHAR(20)`, NOT NULL — `'CASH_IN'` | `'CASH_OUT'`)
* `amount` (`NUMERIC(15,2)`, NOT NULL, CHECK `amount > 0`)
* `transaction_at` (`TIMESTAMPTZ`, NOT NULL — date and time of the financial event)
* `payment_mode` (`VARCHAR(30)`, NOT NULL — `'CASH'` | `'UPI'` | `'BANK_TRANSFER'` | `'CARD'` | `'OTHER'`)
* `category_id` (`UUID`, FK $\rightarrow$ `categories.id`, nullable)
* `party_id` (`UUID`, FK $\rightarrow$ `parties.id`, nullable)
* `notes` (`TEXT`, nullable)
* `created_by` (`UUID`, FK $\rightarrow$ `users.id`, NOT NULL)
* `updated_by` (`UUID`, FK $\rightarrow$ `users.id`, nullable)
* `deleted_by` (`UUID`, FK $\rightarrow$ `users.id`, nullable)
* `deleted_at` (`TIMESTAMPTZ`, nullable — soft delete timestamp)
* `created_at`, `updated_at` (`TIMESTAMPTZ`, NOT NULL)

#### `transaction_attachments`
Stores receipt/bill/invoice image references attached to transactions.
* `id` (`UUID`, PK)
* `tenant_id` (`UUID`, FK $\rightarrow$ `tenants.id`, NOT NULL)
* `transaction_id` (`UUID`, FK $\rightarrow$ `transactions.id`, NOT NULL)
* `storage_key` (`TEXT`, NOT NULL)
* `file_name` (`VARCHAR(255)`, NOT NULL)
* `mime_type` (`VARCHAR(100)`, NOT NULL)
* `file_size_bytes` (`INTEGER`, NOT NULL)
* `uploaded_by` (`UUID`, FK $\rightarrow$ `users.id`, NOT NULL)
* `created_at` (`TIMESTAMPTZ`, NOT NULL)

#### `audit_logs`
Append-only trail tracking creation, edits, and soft deletions on critical entities.
* `id` (`UUID`, PK)
* `tenant_id` (`UUID`, FK $\rightarrow$ `tenants.id`, NOT NULL)
* `entity_type` (`VARCHAR(50)`, NOT NULL — `'TRANSACTION'` | `'BOOK'` | `'MEMBER'`)
* `entity_id` (`UUID`, NOT NULL)
* `action` (`VARCHAR(20)`, NOT NULL — `'CREATE'` | `'UPDATE'` | `'SOFT_DELETE'`)
* `actor_user_id` (`UUID`, FK $\rightarrow$ `users.id`, NOT NULL)
* `before_data` (`JSONB`, nullable)
* `after_data` (`JSONB`, nullable)
* `ip_address` (`INET`, nullable)
* `user_agent` (`TEXT`, nullable)
* `created_at` (`TIMESTAMPTZ`, NOT NULL)

#### `invitations`
Manages email/phone invites and shareable workspace invite links.
* `id` (`UUID`, PK)
* `tenant_id` (`UUID`, FK $\rightarrow$ `tenants.id`, NOT NULL)
* `invite_type` (`VARCHAR(20)`, NOT NULL — `'DIRECT'` | `'LINK'`)
* `contact_value` (`VARCHAR(255)`, nullable — email or phone for direct invites)
* `token_hash` (`TEXT`, UNIQUE, NOT NULL)
* `assigned_role` (`VARCHAR(20)`, NOT NULL, default `'STAFF'`)
* `book_ids_json` (`JSONB`, NOT NULL, default `'[]'`)
* `default_permission` (`VARCHAR(20)`, NOT NULL, default `'ADD_ONLY'`)
* `requires_approval` (`BOOLEAN`, NOT NULL, default `false`)
* `status` (`VARCHAR(20)`, NOT NULL, default `'PENDING'` — `'PENDING'` | `'PENDING_APPROVAL'` | `'ACCEPTED'` | `'EXPIRED'` | `'REVOKED'`)
* `expires_at` (`TIMESTAMPTZ`, NOT NULL)
* `created_by` (`UUID`, FK $\rightarrow$ `users.id`, NOT NULL)
* `created_at` (`TIMESTAMPTZ`, NOT NULL)

#### `subscription_plans` & `tenant_subscriptions`
Defines SaaS tiers and tracks each workspace's active subscription.
* `subscription_plans`: `id` (`UUID`, PK), `code` (`VARCHAR(30)`, UNIQUE — `'FREE'`, `'PRO'`, `'BUSINESS'`), `name` (`VARCHAR(80)`), `monthly_price` (`NUMERIC(10,2)`), `annual_price` (`NUMERIC(10,2)`), `max_users` (`INTEGER`), `max_books` (`INTEGER`), `features_json` (`JSONB`), `is_active` (`BOOLEAN`).
* `tenant_subscriptions`: `id` (`UUID`, PK), `tenant_id` (`UUID`, FK $\rightarrow$ `tenants.id`), `plan_id` (`UUID`, FK $\rightarrow$ `subscription_plans.id`), `gateway` (`VARCHAR(20)` — `'RAZORPAY'` | `'STRIPE'` | `'MANUAL'`), `gateway_subscription_id` (`VARCHAR(150)`, nullable), `status` (`VARCHAR(20)` — `'TRIALING'` | `'ACTIVE'` | `'PAST_DUE'` | `'CANCELED'` | `'EXPIRED'`), `current_period_start` (`TIMESTAMPTZ`), `current_period_end` (`TIMESTAMPTZ`), `cancel_at_period_end` (`BOOLEAN`, default `false`), `created_at`, `updated_at` (`TIMESTAMPTZ`).

#### `webhook_events`
Ensures idempotent processing of payment gateway webhook payloads.
* `id` (`UUID`, PK)
* `gateway` (`VARCHAR(20)`, NOT NULL)
* `event_id` (`VARCHAR(150)`, UNIQUE, NOT NULL)
* `event_type` (`VARCHAR(100)`, NOT NULL)
* `payload_json` (`JSONB`, NOT NULL)
* `processed_at` (`TIMESTAMPTZ`, NOT NULL)

### 4.2 Key Indexes
```sql
CREATE INDEX idx_transactions_tenant_book_time
  ON transactions (tenant_id, book_id, transaction_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX idx_transactions_filters
  ON transactions (tenant_id, payment_mode, category_id, party_id, created_by)
  WHERE deleted_at IS NULL;

CREATE INDEX idx_audit_logs_tenant_entity
  ON audit_logs (tenant_id, entity_type, entity_id, created_at DESC);

CREATE INDEX idx_memberships_tenant_status
  ON tenant_memberships (tenant_id, status);
```

---

## 5. Core Functional Modules

### A. Daybook & Accounting Modules

#### 5.1 Multi-Book & Balance Calculation Engine
* **Multiple Ledgers:** Users can create distinct books (e.g., *Main Cash*, *Petty Cash*, *HDFC Current*, *Branch 01*) with an initial `opening_balance` and archive inactive books without losing history.
* **Balance Computation:**
  * For any filter window $[T_{\text{start}}, T_{\text{end}}]$:
    $$\text{Opening Balance} = \text{book.opening\_balance} + \sum_{t < T_{\text{start}}} \left(\text{CashIn}_t - \text{CashOut}_t\right)$$
    $$\text{Total Cash In} = \sum_{t \in [T_{\text{start}}, T_{\text{end}}]} \text{CashIn}_t, \quad \text{Total Cash Out} = \sum_{t \in [T_{\text{start}}, T_{\text{end}}]} \text{CashOut}_t$$
    $$\text{Closing Balance} = \text{Opening Balance} + \text{Total Cash In} - \text{Total Cash Out}$$
* **Atomic Balance Updates:** Creating, updating, or soft-deleting a transaction runs inside a database transaction that locks the target `book` row (`SELECT ... FOR UPDATE`) and recalculates/updates `books.current_balance` atomically.

#### 5.2 Transaction Entry, Receipt Attachments & Party Linking
* **Entry Fields:** Entry type (`CASH_IN` or `CASH_OUT`), positive `amount`, `transaction_at` (date & time), `payment_mode` (`CASH`, `UPI`, `BANK_TRANSFER`, `CARD`, `OTHER`), `category_id`, `party_id`, `notes`, and optional file attachments.
* **Receipt/Bill Uploads:**
  1. Client requests a presigned upload URL (`POST /api/v1/attachments/presign`) specifying file type and size (e.g., JPEG/PNG/PDF up to 5 MB).
  2. Client uploads directly to object storage via the presigned URL.
  3. Client attaches the returned `storage_key` when creating or updating the transaction.
* **Party Linking:** Linking a customer or vendor (`party_id`) allows users to view all Cash In/Out entries tied to that party and calculate net inflow/outflow with that party.

#### 5.3 Search, Filtering & Fraud-Prevention Audit Logs
* **Multi-Facet Filtering:** Users can filter entries by date range, search text in `notes` or party/category names, `entry_type`, `payment_mode`, `category_id`, `party_id`, and `created_by` (staff member).
* **Soft Deletes & Immutable Audit Trail:**
  * Deleting a transaction sets `deleted_at` and `deleted_by` rather than physically removing the row from `transactions`.
  * Every `CREATE`, `UPDATE`, and `SOFT_DELETE` writes a snapshot (`before_data` and `after_data`) plus `actor_user_id` and timestamp into `audit_logs` within the same DB transaction.
  * The application DB role is granted `INSERT` and `SELECT` on `audit_logs`, with `UPDATE` and `DELETE` revoked.

#### 5.4 Reports & Export Engine
* **Summary Dashboards:** Provides daily, weekly, and monthly Cash In, Cash Out, and Net Flow summaries alongside category-wise and payment-mode breakdowns.
* **Export Formats:**
  * **Excel / CSV:** Generates spreadsheet/CSV files containing filtered entries, opening/closing balance headers, and summary totals.
  * **PDF:** Generates formatted ledger statements; paid plans with branding enabled include the organization name, address, and logo, while free plans may include a subtle platform footer.
  * Small exports download immediately; large exports run asynchronously via background workers and notify the user when ready.

---

### B. SaaS & Multi-Tenancy Modules

#### 5.5 User & Team Management
* **Direct Invites (Email / Phone):** Admins send an invitation specifying role (`STAFF` or `ADMIN`), assigned books, and permission level (`VIEW_ONLY`, `ADD_ONLY`, or `FULL_EDIT`). Accepting links an existing user account or creates a new one and activates the membership.
* **Shareable Invite Links:** Admins can generate a workspace invite link with a configurable expiry, default permission level, and optional "Require Admin Approval" toggle (`PENDING_APPROVAL` until an Admin approves).
* **Seat Limit Check:** Inviting members checks current active + pending seats against `plan.max_users`.

#### 5.6 Subscription, Billing, Feature Gating & Backups
* **Tiered Plans:** Example structure:
  * **Free:** 1 user, up to 2 books, core daybook & basic exports, manual/standard retention.
  * **Pro / Business:** Multi-user teams, expanded/unlimited books, custom PDF branding, automated cloud backups, and priority support.
* **Payment Gateway & Webhooks:** Integrates Razorpay and/or Stripe for recurring monthly/annual billing. Webhook handlers verify cryptographic signatures, deduplicate via `webhook_events.event_id`, and update `tenant_subscriptions` status (`ACTIVE`, `PAST_DUE`, `CANCELED`).
* **Grace Period & Downgrade Handling:** If a renewal payment fails, the workspace enters `PAST_DUE` with a grace period before restricting creation of new books/users beyond free limits—without deleting existing ledger data.
* **Data Isolation & Backups:** Enforced via PostgreSQL RLS plus automated daily cloud database backups and point-in-time recovery.

---

## 6. API Specification

All endpoints are prefixed with `/api/v1` and require `Authorization: Bearer <access_token>` unless marked public.

### 6.1 Authentication & Workspace Context
* `POST /api/v1/auth/register` — Register a new user and create either an `ORGANIZATION` or `INDIVIDUAL` workspace.
* `POST /api/v1/auth/login` — Authenticate via email/phone + password or OTP; returns tokens, user profile, and accessible workspaces.
* `POST /api/v1/auth/refresh` — Rotate refresh token and issue a new access token.
* `POST /api/v1/auth/switch-tenant` — Switch `active_tenant_id` for users belonging to multiple workspaces.
* `POST /api/v1/auth/logout` — Revoke active refresh session.

### 6.2 Daybooks, Transactions & Attachments
* `GET /api/v1/books` — List books accessible to the current user in the active tenant (with balances).
* `POST /api/v1/books` — Create a new daybook (checks `plan.max_books` and `OWNER`/`ADMIN`/`INDIVIDUAL` role).
* `PATCH /api/v1/books/:bookId` — Update book metadata or archive/unarchive status.
* `GET /api/v1/books/:bookId/transactions` — Paginated, filtered ledger entries plus period opening, Cash In, Cash Out, and closing balances.
* `POST /api/v1/books/:bookId/transactions` — Create a Cash In or Cash Out entry (supports `Idempotency-Key` header).
* `PATCH /api/v1/transactions/:transactionId` — Edit an existing entry (enforces book permission and logs to `audit_logs`).
* `DELETE /api/v1/transactions/:transactionId` — Soft-delete an entry (enforces book permission, updates book balance, and logs to `audit_logs`).
* `POST /api/v1/attachments/presign` — Generate a short-lived presigned upload URL for receipt/bill files.

### 6.3 Parties, Categories, Audit Logs & Reports
* `GET / POST /api/v1/categories` — List or create income/expense categories.
* `GET / POST /api/v1/parties` — List or create customers/vendors; `GET /api/v1/parties/:partyId/ledger` returns party transaction history.
* `GET /api/v1/books/:bookId/audit-logs` — Query edit/delete history for a book (`OWNER`, `ADMIN`, or `INDIVIDUAL`).
* `GET /api/v1/reports/summary` — Fetch aggregated daily/weekly/monthly metrics and chart series.
* `POST /api/v1/reports/export` — Generate or queue a `PDF`, `XLSX`, or `CSV` export for a date range and filter set.

### 6.4 Team, Billing & Super Admin
* `GET /api/v1/team/members` — List workspace members and their roles/statuses.
* `POST /api/v1/team/invites` — Create a direct email/phone invite or a shareable invite link.
* `POST /api/v1/team/invites/:token/accept` — Accept an invitation.
* `PUT /api/v1/team/members/:userId/book-permissions` — Assign book-level permissions (`VIEW_ONLY`, `ADD_ONLY`, `FULL_EDIT`).
* `GET /api/v1/billing/plans` — List available subscription plans.
* `POST /api/v1/billing/checkout` — Initiate a subscription checkout session with Razorpay or Stripe.
* `POST /api/v1/webhooks/billing` — Public webhook receiver for payment gateway lifecycle events (signature-verified).
* `GET /api/v1/admin/overview` — Super Admin global SaaS metrics (MRR/ARR, active tenants, total users).
* `GET / PATCH /api/v1/admin/tenants` — Super Admin tenant directory, plan overrides, and account suspension controls.

---

## 7. Security, Data Isolation & Reliability

### 7.1 PostgreSQL Row-Level Security (RLS) Example
For every request, the backend sets the session variable `app.current_tenant_id` inside the DB transaction/session before executing queries:

```sql
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;

CREATE POLICY transactions_tenant_isolation ON transactions
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);
```
*(Super Admin platform endpoints use a dedicated maintenance/admin connection or bypass policy with explicit audit logging.)*

### 7.2 Additional Security & Reliability Controls
* **Transport & Storage Encryption:** TLS 1.3 for all API traffic; AES-256 encryption at rest for database storage and object buckets.
* **Idempotent Writes:** `POST /transactions` accepts an `Idempotency-Key` header stored in Redis (e.g., 24-hour TTL) so flaky mobile networks and double-taps do not create duplicate entries.
* **Input & Financial Validation:** Strict schema validation on all payloads; enforce `amount > 0` and decimal precision rules; reject negative or `NaN` amounts.
* **Rate Limiting:** Apply per-IP and per-user rate limits on login/OTP endpoints (brute-force protection) and export endpoints.
* **Backups & Disaster Recovery:** Automated daily database snapshots plus continuous WAL archiving for Point-in-Time Recovery (PITR), tested periodically via restore drills.

---

## 8. Deployment & Observability

### 8.1 Environment & CI/CD Pipeline
* **Environments:** `development`, `staging`, and `production` with isolated databases, object storage prefixes, and payment gateway sandbox/live keys.
* **CI/CD:** Automated linting, unit/integration tests, database migration checks (`up` and dry-run), and zero-downtime rolling deployments.

### 8.2 Monitoring, Logging & Alerting
* **Structured JSON Logs:** Include `request_id`, `tenant_id` (when applicable), `user_id`, `route`, `status_code`, and `latency_ms` while redacting passwords, tokens, and secrets.
* **Metrics & Alerts:** Track API error rates (`5xx`), p95/p99 latency, queue backlog depth, failed billing webhooks, and database CPU/storage/backup health with alerts routed to on-call channels.