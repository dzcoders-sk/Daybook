# Complete Design & Architecture Blueprint: Multi-Tenant SaaS Daybook Application

**Version:** 1.0  
**Scope:** Color Theme & Design Tokens, Typography System, PostgreSQL Database Schema, and End-to-End SaaS System Design (Organizations, Teams & Individual Users)

---

## 1. Color Theme & Design Tokens

A financial daybook is used daily—often rapidly on mobile or desktop—so the color system prioritizes **high legibility**, **zero-ambiguity cash-flow signifiers**, and **low eye fatigue** during long reconciliation sessions.

### 1.1 Semantic & Brand Palette

| Token Name | Hex Code | Role & Usage Rules |
| :--- | :--- | :--- |
| `--color-brand-primary` | `#0F4C81` | Primary CTAs, active navigation indicators, workspace switcher accents, and brand identity. |
| `--color-brand-primary-hover` | `#0A365C` | Hover/pressed state for primary buttons and interactive links. |
| `--color-brand-accent` | `#0D9488` | Secondary highlights, badges, plan upgrade callouts, and export actions. |
| `--color-cash-in` | `#15803D` | **Cash In / Income / Positive Balance:** Amounts received, `+` badges, income bars, and positive net flow. |
| `--color-cash-in-bg` | `#DCFCE7` | Soft pill/row tint behind "Cash In" tags and positive delta indicators. |
| `--color-cash-out` | `#B91C1C` | **Cash Out / Expense / Outflow:** Amounts paid, `-` badges, expense bars, and negative flow alerts. |
| `--color-cash-out-bg` | `#FEE2E2` | Soft pill/row tint behind "Cash Out" tags and expense badges. |
| `--color-warning` | `#B45309` | Grace-period billing alerts, unverified receipts, or near-limit plan warnings. |
| `--color-warning-bg` | `#FEF3C7` | Soft warning banner and badge background. |
| `--color-info` | `#1D4ED8` | Informational notices, audit log badges, and sync status hints. |
| `--color-info-bg` | `#DBEAFE` | Soft informational callout background. |

### 1.2 Neutral Surfaces, Borders & Text (Light Mode Default)

| Token Name | Hex Code | Usage |
| :--- | :--- | :--- |
| `--color-bg-app` | `#F8FAFC` | Main application canvas behind cards and tables. |
| `--color-bg-surface` | `#FFFFFF` | Cards, ledger tables, modals, drawers, and form containers. |
| `--color-bg-subtle` | `#F1F5F9` | Table headers, secondary buttons, filter pills, and zebra/hover rows. |
| `--color-border-default` | `#E2E8F0` | Card outlines, table row dividers, and standard input borders. |
| `--color-border-strong` | `#CBD5E1` | Focused neutral borders, splitters, and summary total top-lines. |
| `--color-text-primary` | `#0F172A` | Primary headings, ledger descriptions, and key balances (high contrast $> 12:1$). |
| `--color-text-secondary` | `#475569` | Subtitles, metadata labels, timestamps, and secondary table columns. |
| `--color-text-muted` | `#64748B` | Placeholders, helper text, and disabled/muted captions. |

### 1.3 CSS Custom Properties & Dark Mode Tokens

```css
:root {
  --color-brand-primary: #0F4C81;
  --color-brand-primary-hover: #0A365C;
  --color-brand-accent: #0D9488;

  --color-cash-in: #15803D;
  --color-cash-in-bg: #DCFCE7;
  --color-cash-out: #B91C1C;
  --color-cash-out-bg: #FEE2E2;

  --color-warning: #B45309;
  --color-warning-bg: #FEF3C7;
  --color-info: #1D4ED8;
  --color-info-bg: #DBEAFE;

  --color-bg-app: #F8FAFC;
  --color-bg-surface: #FFFFFF;
  --color-bg-subtle: #F1F5F9;

  --color-border-default: #E2E8F0;
  --color-border-strong: #CBD5E1;

  --color-text-primary: #0F172A;
  --color-text-secondary: #475569;
  --color-text-muted: #64748B;
}

[data-theme="dark"] {
  --color-brand-primary: #38BDF8;
  --color-brand-primary-hover: #7DD3FC;
  --color-brand-accent: #2DD4BF;

  --color-cash-in: #4ADE80;
  --color-cash-in-bg: rgba(74, 222, 128, 0.14);
  --color-cash-out: #F87171;
  --color-cash-out-bg: rgba(248, 113, 113, 0.14);

  --color-warning: #FBBF24;
  --color-warning-bg: rgba(251, 191, 36, 0.14);
  --color-info: #60A5FA;
  --color-info-bg: rgba(96, 165, 250, 0.14);

  --color-bg-app: #0B1120;
  --color-bg-surface: #111827;
  --color-bg-subtle: #1E293B;

  --color-border-default: #1F2937;
  --color-border-strong: #334155;

  --color-text-primary: #F8FAFC;
  --color-text-secondary: #CBD5E1;
  --color-text-muted: #94A3B8;
}
```

### 1.4 Accessibility Rules
* **Never Rely on Color Alone:** Pair every "Cash In" and "Cash Out" figure with a clear label (`IN` / `OUT` or `+` / `-`) and directional icon so color-blind users can scan ledgers effortlessly.
* **Contrast Ratios:** Maintain at least $4.5:1$ contrast for normal text and $3:1$ for large text/UI components across both light and dark modes.

---

## 2. Typography & Font System

Financial interfaces fail when digits bounce horizontally as numbers change or when currency columns fail to align vertically.

### 2.1 Recommended Font Stack & Tabular Numerals
* **UI & Headings (`--font-sans`):** `Inter` (with system fallback `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`).
* **Tabular Figures (`tabular-nums`):** Always apply `font-variant-numeric: tabular-nums; font-feature-settings: "tnum" 1, "lnum" 1;` to monetary balances, transaction amounts, dates/times, and reference IDs so columns align cleanly down the decimal point.

### 2.2 Type Scale & Hierarchy

| Style Role | Size / Line-Height | Weight | Tracking & Alignment | Where Used |
| :--- | :--- | :--- | :--- | :--- |
| **Balance Hero** | `32px` (`2rem`) / `40px` (`1.25`) | `700` (Bold) | `-0.02em`, `tabular-nums`, right-aligned in summary cards | Closing Balance, Net Cash Flow headline |
| **Page Title (`H1`)** | `24px` (`1.5rem`) / `32px` (`1.33`) | `700` (Bold) | `-0.015em` | Book view header, Reports, Team, Billing |
| **Section Title (`H2`)** | `18px` (`1.125rem`) / `24px` (`1.33`) | `600` (SemiBold) | `-0.01em` | Card headers, modal titles, audit sections |
| **Card / Subheading (`H3`)** | `15px` (`0.9375rem`) / `22px` (`1.47`) | `600` (SemiBold) | `0em` | Filter groups, permission rows, plan cards |
| **Body / Ledger Row** | `14px` (`0.875rem`) / `20px` (`1.43`) | `400`–`500` | `0em`, amounts right-aligned (`tabular-nums`) | Transaction table rows, form inputs, remarks |
| **Caption / Meta** | `12px` (`0.75rem`) / `16px` (`1.33`) | `500` (Medium) | `0.01em` | Timestamps, payment mode tags, helper text |
| **Micro Badge / Eyebrow** | `11px` (`0.6875rem`) / `14px` (`1.27`) | `600` (SemiBold) | `0.04em` (uppercase) | Role pills (`OWNER`, `STAFF`), status tags |

---

## 3. Database Schema & Data Integrity Rules

Designed for **PostgreSQL 16+** with multi-tenant isolation, exact decimal arithmetic, soft deletes, and an immutable audit trail.

### 3.1 Core Entity Relationship Overview

```text
tenants (1) ────< (N) tenant_memberships (N) >──── (1) users
   │                                                      │
   ├──< (N) books ────< (N) transactions ────< (N) attachments
   │          │                 │
   │          │                 ├──> (0..1) categories
   │          │                 └──> (0..1) parties
   │          └──< (N) book_permissions
   │
   ├──< (N) invitations
   ├──< (N) audit_logs
   └──< (1) subscriptions >──── (1) subscription_plans
```

### 3.2 Complete PostgreSQL DDL Schema

```sql
-- Extensions
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Custom ENUM Types
CREATE TYPE tenant_type_enum AS ENUM ('ORGANIZATION', 'INDIVIDUAL');
CREATE TYPE tenant_status_enum AS ENUM ('ACTIVE', 'SUSPENDED');
CREATE TYPE membership_role_enum AS ENUM ('OWNER', 'ADMIN', 'STAFF', 'INDIVIDUAL');
CREATE TYPE membership_status_enum AS ENUM ('ACTIVE', 'INVITED', 'DISABLED');
CREATE TYPE book_access_enum AS ENUM ('VIEW_ONLY', 'ADD_ONLY', 'FULL_EDIT');
CREATE TYPE txn_type_enum AS ENUM ('CASH_IN', 'CASH_OUT');
CREATE TYPE payment_mode_enum AS ENUM ('CASH', 'UPI', 'BANK_TRANSFER', 'CARD', 'OTHER');
CREATE TYPE category_type_enum AS ENUM ('INCOME', 'EXPENSE', 'BOTH');
CREATE TYPE party_type_enum AS ENUM ('CUSTOMER', 'VENDOR', 'BOTH');
CREATE TYPE audit_action_enum AS ENUM ('CREATE', 'UPDATE', 'SOFT_DELETE');
CREATE TYPE sub_provider_enum AS ENUM ('RAZORPAY', 'STRIPE');
CREATE TYPE sub_status_enum AS ENUM ('TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELED', 'EXPIRED');

-- 1. Tenants (Organizations & Individual Workspaces)
CREATE TABLE tenants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(160) NOT NULL,
    type tenant_type_enum NOT NULL DEFAULT 'INDIVIDUAL',
    currency CHAR(3) NOT NULL DEFAULT 'INR',
    logo_url TEXT,
    status tenant_status_enum NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Users (Global Identity)
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name VARCHAR(120) NOT NULL,
    email VARCHAR(255) UNIQUE,
    phone VARCHAR(30) UNIQUE,
    password_hash TEXT NOT NULL,
    is_super_admin BOOLEAN NOT NULL DEFAULT FALSE,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_user_contact CHECK (email IS NOT NULL OR phone IS NOT NULL)
);

-- 3. Tenant Memberships (User <-> Workspace Role Mapping)
CREATE TABLE tenant_memberships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role membership_role_enum NOT NULL,
    status membership_status_enum NOT NULL DEFAULT 'ACTIVE',
    invited_by UUID REFERENCES users(id),
    joined_at TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, user_id)
);

-- 4. Invitations (Email/Phone & Shareable Links)
CREATE TABLE invitations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    invite_code VARCHAR(64) NOT NULL UNIQUE,
    invitee_email VARCHAR(255),
    invitee_phone VARCHAR(30),
    assigned_role membership_role_enum NOT NULL DEFAULT 'STAFF',
    default_book_access book_access_enum NOT NULL DEFAULT 'ADD_ONLY',
    assigned_book_ids UUID[] NOT NULL DEFAULT '{}',
    requires_approval BOOLEAN NOT NULL DEFAULT FALSE,
    max_uses INT NOT NULL DEFAULT 1,
    uses_count INT NOT NULL DEFAULT 0,
    expires_at TIMESTAMPTZ NOT NULL,
    created_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Daybooks / Cashbooks
CREATE TABLE books (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    description TEXT,
    opening_balance NUMERIC(15, 2) NOT NULL DEFAULT 0.00,
    current_balance NUMERIC(15, 2) NOT NULL DEFAULT 0.00,
    is_archived BOOLEAN NOT NULL DEFAULT FALSE,
    created_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, name)
);

-- 6. Book-Level Granular Permissions for Staff
CREATE TABLE book_permissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    book_id UUID NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    access_level book_access_enum NOT NULL DEFAULT 'ADD_ONLY',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (book_id, user_id)
);

-- 7. Categories (Income / Expense / Both)
CREATE TABLE categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    type category_type_enum NOT NULL DEFAULT 'BOTH',
    color_hex VARCHAR(7) DEFAULT '#0F4C81',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, name)
);

-- 8. Parties (Customers & Vendors)
CREATE TABLE parties (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    phone VARCHAR(30),
    party_type party_type_enum NOT NULL DEFAULT 'BOTH',
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Transactions (Daily Cash In / Cash Out Ledger)
CREATE TABLE transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    book_id UUID NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    type txn_type_enum NOT NULL,
    amount NUMERIC(15, 2) NOT NULL CHECK (amount > 0),
    transaction_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    payment_mode payment_mode_enum NOT NULL DEFAULT 'CASH',
    category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    party_id UUID REFERENCES parties(id) ON DELETE SET NULL,
    remarks TEXT,
    idempotency_key VARCHAR(128),
    created_by UUID NOT NULL REFERENCES users(id),
    updated_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ,
    deleted_by UUID REFERENCES users(id),
    UNIQUE (tenant_id, idempotency_key)
);

-- 10. Attachments (Bill, Invoice, Receipt Images)
CREATE TABLE attachments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    file_key TEXT NOT NULL,
    file_name VARCHAR(255) NOT NULL,
    mime_type VARCHAR(100) NOT NULL,
    file_size_bytes INT NOT NULL CHECK (file_size_bytes > 0),
    uploaded_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. Audit Logs (Immutable Edit/Delete Trail)
CREATE TABLE audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    entity_type VARCHAR(50) NOT NULL,
    entity_id UUID NOT NULL,
    action audit_action_enum NOT NULL,
    performed_by UUID NOT NULL REFERENCES users(id),
    old_values JSONB,
    new_values JSONB,
    ip_address INET,
    user_agent TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. Subscription Plans & Tenant Subscriptions
CREATE TABLE subscription_plans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(32) NOT NULL UNIQUE,
    name VARCHAR(80) NOT NULL,
    price_monthly NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    price_yearly NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    max_users INT NOT NULL DEFAULT 1,
    max_books INT NOT NULL DEFAULT 2,
    features JSONB NOT NULL DEFAULT '{"pdf_branding": false, "auto_backup": false, "audit_history_days": 30}'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
    plan_id UUID NOT NULL REFERENCES subscription_plans(id),
    provider sub_provider_enum,
    provider_customer_id VARCHAR(128),
    provider_subscription_id VARCHAR(128),
    status sub_status_enum NOT NULL DEFAULT 'ACTIVE',
    current_period_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    current_period_end TIMESTAMPTZ,
    cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE billing_webhook_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    provider sub_provider_enum NOT NULL,
    event_id VARCHAR(128) NOT NULL,
    event_type VARCHAR(100) NOT NULL,
    payload JSONB NOT NULL,
    processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (provider, event_id)
);

-- Performance Indexes
CREATE INDEX idx_memberships_user ON tenant_memberships(user_id, status);
CREATE INDEX idx_books_tenant ON books(tenant_id, is_archived);
CREATE INDEX idx_txn_book_time ON transactions(tenant_id, book_id, transaction_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_txn_filters ON transactions(tenant_id, payment_mode, category_id, party_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_txn_creator ON transactions(tenant_id, created_by, transaction_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_audit_tenant_entity ON audit_logs(tenant_id, entity_id, created_at DESC);
```

### 3.3 Row-Level Security (RLS) & Audit Immutability
* **Row-Level Security:** Enable RLS on tenant-scoped tables using `tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid`.
* **Immutable Audit Trail:** Grant `SELECT, INSERT` on `audit_logs` to the application DB role, and explicitly `REVOKE UPDATE, DELETE ON audit_logs FROM app_user;` so historical fraud logs cannot be tampered with.

---

## 4. End-to-End System Design

### 4.1 High-Level Architecture & Request Lifecycle

```text
+-----------------------------------------------------------------------+
|                           CLIENT LAYER                                |
|  Web App (Next.js / React)          Mobile App (Flutter / React Native) |
+-----------------------------------+-----------------------------------+
                                    | HTTPS (TLS 1.3) + Bearer JWT
                                    v
+-----------------------------------------------------------------------+
|                       EDGE & API GATEWAY                              |
|  Rate Limiting (Redis) | CORS | Request ID | Auth & Tenant Guard     |
+-----------------------------------+-----------------------------------+
                                    |
        +---------------------------+---------------------------+
        |                                                       |
        v                                                       v
+-----------------------------------+     +-----------------------------------+
|      CORE APPLICATION API         |     |       ASYNC WORKER QUEUE          |
|  - Auth & RBAC Policy Engine      |     |  - Bulk PDF / Excel Report Gen    |
|  - Ledger & Balance Service       |---->|  - Scheduled Cloud Backup Exports |
|  - Audit Interceptor              |     |  - Invite SMS/Email/Push Alerts   |
|  - Plan & Billing Service         |     |  - Billing Webhook Retries        |
+---+---------------+---------------+     +-----------------+-----------------+
    |               |                                       |
    |               +--------------------+                  |
    v                                    v                  v
+-----------------------+    +-----------------------+  +-----------------------+
|   PostgreSQL 16+      |    |      Redis 7+         |  |   Object Storage      |
|  - Multi-Tenant RLS   |    |  - Idempotency Keys   |  |  (S3 / Cloudflare R2) |
|  - ACID Ledger Txns   |    |  - Summary Cache      |  |  - Receipt Photos     |
|  - Daily + WAL Backups|    |  - Rate Limit Counters|  |  - Exported Reports   |
+-----------------------+    +-----------------------+  +-----------------------+
```

### 4.2 Onboarding & Role Routing Flows

1. **Organization Sign-Up:** Creates a `tenants` row (`type = 'ORGANIZATION'`), a `users` row, a `tenant_memberships` row (`role = 'OWNER'`), a default `"Main Cash"` book, and a `subscriptions` row on the `FREE` plan. Owners can invite `STAFF` or `ADMIN` via email/phone or a shareable link and assign per-book access (`VIEW_ONLY`, `ADD_ONLY`, `FULL_EDIT`).
2. **Individual User Sign-Up:** Creates a `tenants` row (`type = 'INDIVIDUAL'`), a `tenant_memberships` row (`role = 'INDIVIDUAL'`), and a default daybook. Supports one-click upgrade to an Organization workspace when adding team members.
3. **Super Admin Access:** Authenticates via `/login` (`is_super_admin = TRUE` with MFA) and routes to `/admin` to manage `subscription_plans`, inspect global metrics, and suspend abusive/fraudulent tenants.

### 4.3 Critical Accounting & Concurrency Workflows

#### A. Atomic Balance Calculation & Race-Condition Prevention
1. Check `Idempotency-Key` in Redis (`SET key locked NX EX 86400`); if already completed, return the cached HTTP response immediately.
2. Open a database transaction (`BEGIN`).
3. Lock the target book row: `SELECT id, current_balance FROM books WHERE id = $1 AND tenant_id = $2 FOR UPDATE;`.
4. Compute the net balance delta (`+amount` for `CASH_IN`, `-amount` for `CASH_OUT`; reverse old delta before applying new delta on `PATCH`, or reverse delta on soft-delete).
5. Insert/update `transactions`, update `books.current_balance`, and append a row to `audit_logs` (`CREATE`, `UPDATE`, or `SOFT_DELETE`).
6. `COMMIT` and invalidate Redis dashboard summary keys for `(tenant_id, book_id)`.

#### B. Period Opening & Closing Balance Formula
For any filtered date range $[T_{\text{start}}, T_{\text{end}}]$:
$$\text{Opening Balance} = \text{book.opening\_balance} + \sum_{\substack{t < T_{\text{start}} \\ \text{deleted\_at IS NULL}}} \bigl(\text{cash\_in}(t) - \text{cash\_out}(t)\bigr)$$
$$\text{Closing Balance} = \text{Opening Balance} + \text{Total Cash In}_{[T_{\text{start}}, T_{\text{end}}]} - \text{Total Cash Out}_{[T_{\text{start}}, T_{\text{end}}]}$$

#### C. Receipt Attachment Upload Pipeline
1. Client calls `POST /api/v1/attachments/presign` with `file_name`, `mime_type`, and `file_size_bytes`.
2. Backend validates file type/size and returns a short-lived presigned upload URL for `tenants/{tenant_id}/receipts/{uuid}.{ext}`.
3. Client uploads directly to S3/R2 and submits the resulting `file_key` with the transaction payload.

### 4.4 Subscription Lifecycle, Gating & Reliability
* **Feature Gating:** Enforces `subscription_plans.max_books`, `max_users`, and `features` JSON flags (`pdf_branding`, `auto_backup`) before executing write/export actions.
* **Webhook Processing:** Verifies Razorpay/Stripe signatures, records `event_id` in `billing_webhook_events` for idempotency, and updates `subscriptions.status` (`ACTIVE`, `PAST_DUE`, `CANCELED`) with a grace period before locking new resource creation on failed renewals.
* **Backup & Disaster Recovery:** Automated daily PostgreSQL snapshots + continuous WAL archiving for Point-in-Time Recovery (PITR), encrypted at rest (AES-256) and in transit (TLS 1.3).