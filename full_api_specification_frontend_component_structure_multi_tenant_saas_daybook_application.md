# Full REST API Specification & Frontend Component Structure

**Application:** Multi-Tenant SaaS Daybook (Cashbook / Daily Ledger) Platform

**Base URL:** `https://api.yourdomain.com/api/v1`

**Auth Header:** `Authorization: Bearer <access_token>`

**Idempotency Header (Mutations):** `Idempotency-Key: <client_generated_uuid_v4>`

## 1. REST API Specification

### 1.1 Global Conventions & Error Envelope

* **Content-Type:** `application/json` (except binary/CSV/PDF downloads and presigned S3 PUT uploads).

* **Monetary Values:** Returned and accepted as **decimal strings** (e.g., `"12500.50"`) to prevent IEEE-754 floating-point precision drift in JavaScript/JSON clients.

* **Timestamps:** ISO-8601 strings in UTC (e.g., `"2026-12-02T15:05:00Z"`).

* **Standard Error Response (`4xx` / `5xx`):**

```
{
  "error": {
    "code": "PLAN_LIMIT_EXCEEDED",
    "message": "Your FREE plan allows up to 2 active daybooks. Upgrade to add more.",
    "request_id": "req_01J8X9K2M4N6P8Q0",
    "details": [
      { "field": "max_books", "limit": 2, "current": 2 }
    ]
  }
}

```

### 1.2 Authentication & Workspace Context

#### `POST /auth/register`

Creates a new user and initializes a workspace for either an **Organization** (`type: "ORGANIZATION"`, role `"OWNER"`) or an **Individual User** (`type: "INDIVIDUAL"`, role `"INDIVIDUAL"`), provisioned on the `FREE` plan with a default `"Main Cash"` book.

* **Request Body:**

```
{
  "full_name": "Rohan Verma",
  "email": "rohan@vermatrading.in",
  "phone": "+919876543210",
  "password": "StrongPassword!23",
  "workspace_type": "ORGANIZATION",
  "workspace_name": "Verma Trading Co.",
  "currency": "INR"
}

```

* **Response (`201 Created`):** Returns `{ "access_token", "expires_in", "user", "active_tenant", "role", "plan" }` and sets an `HttpOnly; Secure; SameSite=Strict` refresh token cookie.

#### `POST /auth/login`

Unified login endpoint for all four roles (`SUPER_ADMIN`, `OWNER`/`ADMIN`, `STAFF`, `INDIVIDUAL`).

* **Request Body:** `{ "identifier": "rohan@vermatrading.in", "password": "StrongPassword!23" }` *(supports email or phone)*

* **Response (`200 OK`):**

```
{
  "access_token": "eyJhbGciOi...",
  "expires_in": 900,
  "route_target": "/app/books",
  "user": {
    "id": "usr_101",
    "full_name": "Rohan Verma",
    "is_super_admin": false
  },
  "memberships": [
    {
      "tenant_id": "tnt_501",
      "tenant_name": "Verma Trading Co.",
      "tenant_type": "ORGANIZATION",
      "role": "OWNER",
      "plan_code": "PRO"
    }
  ],
  "active_tenant_id": "tnt_501"
}

```

#### `POST /auth/switch-tenant`

Switches the active workspace for users belonging to multiple organizations or both an individual and organization workspace; re-issues the JWT with `active_tenant_id` and enforces PostgreSQL RLS context.

* **Request Body:** `{ "tenant_id": "tnt_502" }`

* **Response (`200 OK`):** Returns updated `access_token`, `tenant_role`, `book_permissions`, and `plan` entitlements.

#### `POST /auth/refresh` & `POST /auth/logout`

* `POST /auth/refresh`: Rotates the refresh token cookie and returns a new short-lived `access_token`.

* `POST /auth/logout`: Revokes the refresh token family in Redis/DB and clears the cookie (`204 No Content`).

#### `POST /auth/convert-to-organization`

Allows an `INDIVIDUAL` user to upgrade their solo workspace into an `ORGANIZATION` (`role` becomes `"OWNER"`) so they can invite team members without migrating ledger history.

* **Request Body:** `{ "organization_name": "Rohan Studio & Ledger" }`

* **Response (`200 OK`):** Updated tenant & membership object.

### 1.3 Daybooks (Multi-Book Management)

#### `GET /books`

Lists all daybooks accessible to the current user in the active workspace, along with their effective book permission (`OWNER` / `FULL_EDIT` / `ADD_ONLY` / `VIEW_ONLY`).

* **Query Params:** `?include_archived=false`

* **Response (`200 OK`):**

```
{
  "data": [
    {
      "id": "bk_01",
      "name": "Main Cash",
      "description": "Primary shop counter cash register",
      "opening_balance": "10000.00",
      "current_balance": "24350.00",
      "access_level": "FULL_EDIT",
      "is_archived": false,
      "updated_at": "2026-12-02T14:20:00Z"
    }
  ],
  "quota": { "used": 1, "limit": 2, "plan_code": "FREE" }
}

```

#### `POST /books`

Creates a new daybook (`OWNER`, `ADMIN`, or `INDIVIDUAL` only; checks `plan.max_books`).

* **Request Body:** `{ "name": "Branch B - Petty Cash", "description": "Daily local expenses", "opening_balance": "5000.00" }`

* **Response (`201 Created`):** Created book object.

#### `PATCH /books/:bookId` & `POST /books/:bookId/archive`

* `PATCH /books/:bookId`: Updates `name`, `description`, or `opening_balance` (recalculates `current_balance` atomically if `opening_balance` changes).

* `POST /books/:bookId/archive`: Sets `is_archived: true` (or `false` to restore).

### 1.4 Transactions, Attachments, Categories & Parties

#### `GET /books/:bookId/transactions`

Queries ledger transactions with filtering, sorting, pagination, and period opening/closing balance totals.

* **Query Params:**

  * `from` & `to` (ISO dates/timestamps, e.g., `2026-12-01T00:00:00Z` to `2026-12-02T23:59:59Z`)

  * `type`: `CASH_IN` | `CASH_OUT`

  * `payment_mode`: `CASH` | `UPI` | `BANK_TRANSFER` | `CARD` | `OTHER`

  * `category_id`: UUID

  * `party_id`: UUID

  * `created_by`: UUID (staff filter)

  * `q`: string (searches `remarks` and party name)

  * `page` (default `1`), `page_size` (default `25`, max `100`)

* **Response (`200 OK`):**

```
{
  "summary": {
    "opening_balance": "10000.00",
    "total_cash_in": "18500.00",
    "total_cash_out": "4150.00",
    "net_flow": "14350.00",
    "closing_balance": "24350.00"
  },
  "pagination": { "page": 1, "page_size": 25, "total_items": 42, "total_pages": 2 },
  "data": [
    {
      "id": "txn_881",
      "book_id": "bk_01",
      "type": "CASH_IN",
      "amount": "4500.00",
      "transaction_at": "2026-12-02T11:15:00Z",
      "payment_mode": "UPI",
      "category": { "id": "cat_12", "name": "Retail Sales", "color_hex": "#15803D" },
      "party": { "id": "pty_09", "name": "Ananya Enterprises", "party_type": "CUSTOMER" },
      "remarks": "Invoice #INV-409 settlement",
      "attachments": [
        { "id": "att_01", "file_name": "upi_receipt.jpg", "url": "https://cdn.yourdomain.com/..." }
      ],
      "created_by": { "id": "usr_102", "full_name": "Priya Nair", "role": "STAFF" },
      "updated_at": "2026-12-02T11:15:00Z"
    }
  ]
}

```

#### `POST /books/:bookId/transactions`

Creates a `CASH_IN` or `CASH_OUT` entry, locks the book row (`FOR UPDATE`), updates `current_balance`, and writes a `CREATE` record to `audit_logs`. Requires `ADD_ONLY` or `FULL_EDIT` (or `OWNER`/`ADMIN`/`INDIVIDUAL`).

* **Request Body:**

```
{
  "type": "CASH_OUT",
  "amount": "1250.00",
  "transaction_at": "2026-12-02T14:05:00Z",
  "payment_mode": "CASH",
  "category_id": "cat_21",
  "party_id": "pty_14",
  "remarks": "Packaging boxes & tape",
  "attachment_keys": ["tenants/tnt_501/receipts/99a1-box.jpg"]
}

```

* **Response (`201 Created`):** Created transaction object + updated `book_current_balance`.

#### `PATCH /transactions/:transactionId` & `DELETE /transactions/:transactionId`

* `PATCH`: Updates fields, adjusts `books.current_balance` by the net delta, and records `old_values` and `new_values` in `audit_logs` (`action: "UPDATE"`). Denied for `VIEW_ONLY` and `ADD_ONLY` staff.

* `DELETE`: Soft-deletes (`deleted_at = NOW()`), reverses the transaction's impact on `books.current_balance`, and records `action: "SOFT_DELETE"` in `audit_logs`. Denied for `VIEW_ONLY` and `ADD_ONLY` staff.

#### `POST /attachments/presign`

Generates a short-lived presigned upload URL for receipt/bill images or PDFs.

* **Request Body:** `{ "file_name": "bill.jpg", "mime_type": "image/jpeg", "file_size_bytes": 412800 }`

* **Response (`200 OK`):** `{ "upload_url": "https://s3.../...", "file_key": "tenants/tnt_501/receipts/...", "expires_in": 300 }`

#### `GET / POST / categories` & `GET / POST / PATCH / parties`

* Manage income/expense categories and customer/vendor contacts scoped to the active tenant.

* `GET /parties/:partyId/ledger` returns aggregate Cash In, Cash Out, net balance, and filtered transactions for a specific customer or vendor across one or all books.

### 1.5 Audit Logs, Reports & Exports

#### `GET /books/:bookId/audit-logs`

Returns immutable `CREATE`, `UPDATE`, and `SOFT_DELETE` entries (`OWNER`, `ADMIN`, or `INDIVIDUAL` only; filtered by plan retention window).

* **Query Params:** `?entity_id=<txn_uuid>&action=UPDATE&from=...&to=...&page=1`

* **Response (`200 OK`):** Paginated list of audit records with `performed_by`, `old_values`, `new_values`, `ip_address`, and `created_at`.

#### `GET /reports/summary`

Aggregates daily, weekly, or monthly metrics for dashboard charts.

* **Query Params:** `?book_id=bk_01&granularity=day&from=2026-11-01&to=2026-12-02` *(omit `book_id` to aggregate across all accessible books)*

* **Response (`200 OK`):** Returns headline totals (`total_cash_in`, `total_cash_out`, `net_cash_flow`), time-series array (`period`, `cash_in`, `cash_out`, `closing_balance`), and `category_breakdown`.

#### `POST /reports/export` & `GET /exports/:jobId`

Triggers synchronous download (for small datasets) or async worker generation (for large/PDF exports).

* **Request Body:**

```
{
  "format": "PDF",
  "book_id": "bk_01",
  "from": "2026-12-01T00:00:00Z",
  "to": "2026-12-02T23:59:59Z",
  "filters": { "payment_mode": "UPI" },
  "include_branding": true
}

```

* **Response (`200 OK` or `202 Accepted`):** Returns direct file stream/presigned URL or `{ "job_id": "exp_771", "status": "PROCESSING" }`, which client polls via `GET /exports/:jobId` until `status: "COMPLETED"` with `download_url`.

### 1.6 Team, Billing & Super Admin Endpoints

| Area | Method & Path | Role Access | Purpose | 
| ----- | ----- | ----- | ----- | 
| **Team** | `GET /team/members` | `OWNER`, `ADMIN` | List active, invited, and disabled workspace members and their roles. | 
| **Team** | `POST /team/invites` | `OWNER`, `ADMIN` | Create email/phone invite or shareable invite link (checks `plan.max_users`). | 
| **Team** | `POST /team/invites/accept` | Authenticated User | Accept an invite token/code and join the organization workspace. | 
| **Team** | `PUT /team/members/:userId/permissions` | `OWNER`, `ADMIN` | Assign role (`ADMIN`/`STAFF`) and per-book access (`VIEW_ONLY`, `ADD_ONLY`, `FULL_EDIT`). | 
| **Team** | `DELETE /team/members/:userId` | `OWNER`, `ADMIN` | Revoke/disable member access immediately. | 
| **Billing** | `GET /billing/plans` | Any | List available `FREE`, `STARTER`, `PRO`, `ENTERPRISE` plans and feature flags. | 
| **Billing** | `GET /billing/subscription` | `OWNER`, `ADMIN`, `INDIVIDUAL` | View current plan, usage counters (`books`, `users`), renewal date, and invoices. | 
| **Billing** | `POST /billing/checkout` | `OWNER`, `INDIVIDUAL` | Create Razorpay subscription or Stripe Checkout session. | 
| **Billing** | `POST /billing/cancel` | `OWNER`, `INDIVIDUAL` | Cancel auto-renewal at period end. | 
| **Webhooks** | `POST /webhooks/razorpay` & `/webhooks/stripe` | Gateway (HMAC verified) | Idempotent subscription lifecycle webhook handlers. | 
| **Super Admin** | `GET /admin/overview` | `SUPER_ADMIN` | Global MRR, total tenants (Org vs. Individual), active users, daily txn volume. | 
| **Super Admin** | `GET / PATCH /admin/tenants/:tenantId` | `SUPER_ADMIN` | Inspect tenant metadata/usage, suspend/unsuspend workspace, or override plan. | 
| **Super Admin** | `POST / PATCH /admin/plans/:planId` | `SUPER_ADMIN` | Create or update subscription plan pricing, seat/book limits, and feature flags. | 

## 2. Frontend Component Structure

Organized for a **Next.js (App Router) + TypeScript + Tailwind CSS** web application (with identical domain modules and state hooks reusable in a mobile client).

### 2.1 Route & Layout Hierarchy

```
src/
├── app/
│   ├── layout.tsx                        # Root layout: Inter + tabular-nums font vars, ThemeProvider, QueryClient
│   ├── (auth)/
│   │   ├── login/page.tsx                # Unified login (Org, Staff, Individual, Super Admin)
│   │   ├── register/page.tsx             # Organization or Individual workspace sign-up
│   │   └── invite/[code]/page.tsx        # Accept team invite link / token
│   ├── (app)/                            # Protected workspace shell (Owner, Admin, Staff, Individual)
│   │   ├── layout.tsx                    # AppShell: Sidebar, Topbar, WorkspaceSwitcher, PlanBanner
│   │   ├── books/
│   │   │   ├── page.tsx                  # Multi-book grid/list + Create Book modal
│   │   │   └── [bookId]/page.tsx         # Daybook Ledger workspace (Summary + Filters + Txn Table)
│   │   ├── parties/page.tsx              # Customer & Vendor directory + Party ledger drawer
│   │   ├── reports/page.tsx              # Charts, summaries & PDF/Excel export center
│   │   ├── team/page.tsx                 # Team members, invite generator & book permission matrix
│   │   └── settings/
│   │       ├── workspace/page.tsx        # Org/Individual profile, logo, currency, convert-to-org CTA
│   │       ├── categories/page.tsx       # Income/Expense category manager
│   │       └── billing/page.tsx          # Plans, usage limits, invoices & checkout
│   └── (admin)/                          # Protected Super Admin console (is_super_admin === true)
│       ├── layout.tsx                    # AdminShell
│       ├── dashboard/page.tsx            # Global SaaS KPIs & growth charts
│       ├── tenants/page.tsx              # Tenant directory, search, status & plan controls
│       └── plans/page.tsx                # Subscription plan & feature-flag editor

```

### 2.2 Core UI & Domain Component Tree

```
src/
├── components/
│   ├── ui/                               # Design-system primitives using semantic CSS tokens
│   │   ├── Button.tsx                    # Primary (#0F4C81), CashIn (#15803D), CashOut (#B91C1C), Ghost
│   │   ├── Badge.tsx                     # Role pills, status tags, payment mode chips
│   │   ├── Card.tsx                      # Surface (#FFFFFF) with subtle border (#E2E8F0)
│   │   ├── DataTable.tsx                 # Sortable/paginated table with tabular-nums alignment
│   │   ├── Drawer.tsx                    # Slide-over for transaction create/edit, details & audit diff
│   │   ├── Modal.tsx                     # Confirmations (delete, archive, suspend tenant), Create Book
│   │   ├── MoneyText.tsx                 # Enforces tabular-nums, currency symbol, +/- & Cash In/Out color
│   │   └── EmptyState.tsx                # Contextual empty states + primary action CTA
│   │
│   ├── layout/
│   │   ├── AppShell.tsx                  # Responsive sidebar (desktop) + bottom/drawer nav (mobile)
│   │   ├── TopBar.tsx                    # Active book title, quick search trigger, user menu
│   │   ├── WorkspaceSwitcher.tsx         # Switch between Orgs / Individual workspace + role badge
│   │   └── UpgradeBanner.tsx             # Shown when approaching seat/book limit or in billing grace period
│   │
│   ├── daybook/
│   │   ├── BalanceSummaryStrip.tsx       # Opening Balance, Cash In, Cash Out, Net Flow, Closing Balance
│   │   ├── LedgerFilterBar.tsx           # Date range presets, Cash In/Out toggle, mode, category, party, staff
│   │   ├── LedgerTable.tsx               # Main daily ledger rows, running/period balance, row quick actions
│   │   ├── TransactionFormDrawer.tsx     # Cash In / Cash Out form, date/time picker, category, party, receipt upload
│   │   ├── ReceiptUploader.tsx           # Presigned S3 upload dropzone/camera capture + preview thumbnails
│   │   └── AuditHistoryDrawer.tsx        # Timeline of CREATE / UPDATE / SOFT_DELETE with before/after diff
│   │
│   ├── parties/
│   │   ├── PartyList.tsx                 # Customers & vendors with net receivable/payable balance
│   │   └── PartyLedgerDrawer.tsx         # Filtered transactions & summary for selected party
│   │
│   ├── reports/
│   │   ├── CashFlowChart.tsx             # Daily/weekly/monthly Cash In vs. Cash Out bar/line chart
│   │   ├── CategoryBreakdownChart.tsx    # Top income/expense categories breakdown
│   │   └── ExportModal.tsx               # Choose PDF or CSV/XLSX, date range, branding toggle & download status
│   │
│   ├── team/
│   │   ├── MemberList.tsx                # Active/invited users, role selector, revoke button
│   │   ├── InviteMemberModal.tsx         # Email/phone invite form + shareable invite link generator
│   │   └── BookPermissionMatrix.tsx      # Grid mapping Staff members x Daybooks to VIEW/ADD/FULL_EDIT
│   │
│   └── billing/
│       ├── PlanComparisonGrid.tsx        # Tiered SaaS plans with monthly/yearly toggle
│       └── UsageQuotaBar.tsx             # Visual progress bars for Daybooks used & Team seats used
│
├── hooks/ & lib/
│   ├── api-client.ts                     # Axios/fetch wrapper with Bearer token injection & refresh queue
│   ├── rbac.ts                           # Client permission helpers (canEditTxn, canManageTeam, canViewAudit)
│   ├── format-money.ts                   # Currency & tabular decimal formatter (never uses JS floats for math)
│   └── use-idempotency.ts                # Generates & caches per-submission UUID keys for mutations

```

### 2.3 Key State & Permission Boundaries in the UI

* **Permission-Driven Rendering:** Components read `tenant_role` and `book_permissions[bookId]` from auth state via `rbac.ts`. A `STAFF` user with `ADD_ONLY` on a book sees the **"Add Cash In / Cash Out"** button, while edit/delete actions and the **Audit History** tab are hidden or disabled.

* **Optimistic & Idempotent Writes:** `TransactionFormDrawer` attaches a unique `Idempotency-Key` per form submission attempt, disables double-taps while pending, invalidates `['transactions', bookId]`, `['books']`, and `['reports-summary']` React Query caches on success, and surfaces clear inline quota errors when a free-plan limit is reached.