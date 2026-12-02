CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(255) UNIQUE,
  phone VARCHAR(30) UNIQUE,
  password_hash TEXT NOT NULL,
  is_super_admin BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_user_contact CHECK (email IS NOT NULL OR phone IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS tenants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(160) NOT NULL,
  type VARCHAR(20) NOT NULL CHECK (type IN ('ORGANIZATION', 'INDIVIDUAL')),
  currency CHAR(3) NOT NULL DEFAULT 'INR',
  logo_url TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tenant_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role VARCHAR(20) NOT NULL CHECK (role IN ('OWNER', 'ADMIN', 'STAFF', 'INDIVIDUAL')),
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INVITED', 'DISABLED')),
  invited_by UUID REFERENCES users(id),
  joined_at TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, user_id)
);

CREATE TABLE IF NOT EXISTS refresh_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  active_tenant_id UUID REFERENCES tenants(id) ON DELETE SET NULL,
  token_hash TEXT NOT NULL UNIQUE,
  family_id UUID NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_refresh_user_family ON refresh_sessions(user_id, family_id);

CREATE TABLE IF NOT EXISTS platform_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  performed_by UUID NOT NULL REFERENCES users(id),
  action VARCHAR(80) NOT NULL,
  entity_type VARCHAR(50) NOT NULL,
  entity_id UUID,
  old_values JSONB,
  new_values JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS subscription_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(80) NOT NULL,
  price_monthly NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (price_monthly >= 0),
  price_yearly NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (price_yearly >= 0),
  max_users INT NOT NULL DEFAULT 1,
  max_books INT NOT NULL DEFAULT 2,
  features JSONB NOT NULL DEFAULT '{"pdf_branding":false,"auto_backup":false,"audit_history_days":30}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS books (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL,
  description TEXT,
  opening_balance NUMERIC(15, 2) NOT NULL DEFAULT 0,
  current_balance NUMERIC(15, 2) NOT NULL DEFAULT 0,
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, name)
);

CREATE TABLE IF NOT EXISTS book_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  book_id UUID NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  access_level VARCHAR(20) NOT NULL DEFAULT 'ADD_ONLY'
    CHECK (access_level IN ('VIEW_ONLY', 'ADD_ONLY', 'FULL_EDIT')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (book_id, user_id)
);

CREATE TABLE IF NOT EXISTS categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  type VARCHAR(20) NOT NULL DEFAULT 'BOTH' CHECK (type IN ('INCOME', 'EXPENSE', 'BOTH')),
  color_hex VARCHAR(7) NOT NULL DEFAULT '#0F4C81',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, name)
);

CREATE TABLE IF NOT EXISTS parties (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name VARCHAR(150) NOT NULL,
  phone VARCHAR(30),
  email VARCHAR(255),
  party_type VARCHAR(20) NOT NULL DEFAULT 'BOTH' CHECK (party_type IN ('CUSTOMER', 'VENDOR', 'BOTH')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  book_id UUID NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  type VARCHAR(20) NOT NULL CHECK (type IN ('CASH_IN', 'CASH_OUT')),
  amount NUMERIC(15, 2) NOT NULL CHECK (amount > 0),
  transaction_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  payment_mode VARCHAR(30) NOT NULL DEFAULT 'CASH'
    CHECK (payment_mode IN ('CASH', 'UPI', 'BANK_TRANSFER', 'CARD', 'OTHER')),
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

CREATE TABLE IF NOT EXISTS attachments (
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

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  entity_type VARCHAR(50) NOT NULL,
  entity_id UUID NOT NULL,
  action VARCHAR(20) NOT NULL CHECK (action IN ('CREATE', 'UPDATE', 'SOFT_DELETE')),
  performed_by UUID NOT NULL REFERENCES users(id),
  old_values JSONB,
  new_values JSONB,
  ip_address INET,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  invite_code VARCHAR(64) NOT NULL UNIQUE,
  invitee_email VARCHAR(255),
  invitee_phone VARCHAR(30),
  assigned_role VARCHAR(20) NOT NULL DEFAULT 'STAFF' CHECK (assigned_role IN ('ADMIN', 'STAFF')),
  default_book_access VARCHAR(20) NOT NULL DEFAULT 'ADD_ONLY'
    CHECK (default_book_access IN ('VIEW_ONLY', 'ADD_ONLY', 'FULL_EDIT')),
  assigned_book_ids UUID[] NOT NULL DEFAULT '{}',
  requires_approval BOOLEAN NOT NULL DEFAULT FALSE,
  max_uses INT NOT NULL DEFAULT 1,
  uses_count INT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
  plan_id UUID NOT NULL REFERENCES subscription_plans(id),
  provider VARCHAR(20) CHECK (provider IN ('RAZORPAY', 'STRIPE')),
  provider_customer_id VARCHAR(128),
  provider_subscription_id VARCHAR(128),
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELED', 'EXPIRED')),
  current_period_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  current_period_end TIMESTAMPTZ,
  cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS billing_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider VARCHAR(20) NOT NULL CHECK (provider IN ('RAZORPAY', 'STRIPE')),
  event_id VARCHAR(128) NOT NULL,
  event_type VARCHAR(100) NOT NULL,
  payload JSONB NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider, event_id)
);

CREATE TABLE IF NOT EXISTS export_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  requested_by UUID NOT NULL REFERENCES users(id),
  format VARCHAR(10) NOT NULL CHECK (format IN ('CSV', 'XLSX', 'PDF')),
  status VARCHAR(20) NOT NULL DEFAULT 'PROCESSING'
    CHECK (status IN ('PROCESSING', 'COMPLETED', 'FAILED')),
  download_url TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_memberships_user ON tenant_memberships(user_id, status);
CREATE INDEX IF NOT EXISTS idx_books_tenant ON books(tenant_id, is_archived);
CREATE INDEX IF NOT EXISTS idx_txn_book_time ON transactions(tenant_id, book_id, transaction_at DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_txn_filters ON transactions(tenant_id, payment_mode, category_id, party_id)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_txn_creator ON transactions(tenant_id, created_by, transaction_at DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_audit_tenant_entity ON audit_logs(tenant_id, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_platform_audit_entity ON platform_audit_logs(entity_type, entity_id, created_at DESC);

INSERT INTO subscription_plans (code, name, price_monthly, price_yearly, max_users, max_books, features)
VALUES
  ('FREE', 'Free', 0, 0, 1, 2, '{"pdf_branding":false,"auto_backup":false,"audit_history_days":30}'),
  ('STARTER', 'Starter', 499, 4990, 3, 5, '{"pdf_branding":true,"auto_backup":false,"audit_history_days":90}'),
  ('PRO', 'Pro', 999, 9990, 10, 25, '{"pdf_branding":true,"auto_backup":true,"audit_history_days":365}'),
  ('ENTERPRISE', 'Enterprise', 0, 0, 2147483647, 2147483647,
   '{"pdf_branding":true,"auto_backup":true,"audit_history_days":3650}')
ON CONFLICT (code) DO NOTHING;

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'tenants', 'tenant_memberships', 'books', 'book_permissions', 'categories',
    'parties', 'transactions', 'attachments', 'audit_logs', 'invitations',
    'subscriptions', 'export_jobs'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', table_name);
    IF table_name = 'tenants' THEN
      EXECUTE format(
        'CREATE POLICY tenant_isolation ON %I USING (id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid OR EXISTS (SELECT 1 FROM tenant_memberships m WHERE m.tenant_id = tenants.id AND m.user_id = NULLIF(current_setting(''app.current_user_id'', true), '''')::uuid AND m.status = ''ACTIVE'')) WITH CHECK (id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)',
        table_name
      );
    ELSIF table_name = 'tenant_memberships' THEN
      EXECUTE format(
        'CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid OR user_id = NULLIF(current_setting(''app.current_user_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)',
        table_name
      );
    ELSIF table_name = 'subscriptions' THEN
      EXECUTE format(
        'CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid OR EXISTS (SELECT 1 FROM tenant_memberships m WHERE m.tenant_id = subscriptions.tenant_id AND m.user_id = NULLIF(current_setting(''app.current_user_id'', true), '''')::uuid AND m.status = ''ACTIVE'')) WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)',
        table_name
      );
    ELSIF table_name = 'invitations' THEN
      EXECUTE format(
        'CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid OR invite_code = NULLIF(current_setting(''app.invite_code'', true), '''')) WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)',
        table_name
      );
    ELSE
      EXECUTE format(
        'CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)',
        table_name
      );
    END IF;
  END LOOP;
END $$;

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS user_isolation ON users;
CREATE POLICY user_isolation ON users
  USING (
    id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
    OR (
      NULLIF(current_setting('app.auth_identifier', true), '') IS NOT NULL
      AND (
        lower(COALESCE(email, '')) = lower(current_setting('app.auth_identifier', true))
        OR phone = current_setting('app.auth_identifier', true)
      )
    )
    OR (
      NULLIF(current_setting('app.current_tenant_id', true), '') IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM tenant_memberships m
        WHERE m.tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
          AND m.user_id = users.id
      )
    )
  )
  WITH CHECK (id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

ALTER TABLE refresh_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE refresh_sessions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS refresh_session_isolation ON refresh_sessions;
CREATE POLICY refresh_session_isolation ON refresh_sessions
  USING (
    user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
    OR token_hash = NULLIF(current_setting('app.current_refresh_hash', true), '')
  )
  WITH CHECK (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

REVOKE UPDATE, DELETE ON audit_logs FROM PUBLIC;
REVOKE ALL ON platform_audit_logs FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'daybook_app') THEN
    GRANT USAGE ON SCHEMA public TO daybook_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO daybook_app;
    GRANT SELECT, INSERT ON audit_logs TO daybook_app;
    REVOKE UPDATE, DELETE ON audit_logs FROM daybook_app;
    REVOKE ALL ON platform_audit_logs FROM daybook_app;
    REVOKE INSERT, UPDATE, DELETE ON subscription_plans FROM daybook_app;
    GRANT SELECT ON subscription_plans TO daybook_app;
    REVOKE ALL ON billing_webhook_events FROM daybook_app;
    REVOKE INSERT, UPDATE, DELETE ON users FROM daybook_app;
    GRANT INSERT (id, full_name, email, phone, password_hash) ON users TO daybook_app;
    GRANT UPDATE (last_login_at, updated_at) ON users TO daybook_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'daybook_admin') THEN
    GRANT USAGE ON SCHEMA public TO daybook_admin;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO daybook_admin;
    GRANT SELECT, INSERT ON platform_audit_logs TO daybook_admin;
    REVOKE UPDATE, DELETE ON platform_audit_logs FROM daybook_admin;
  END IF;
END $$;
