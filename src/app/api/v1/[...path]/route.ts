import { randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  AuthError,
  clearRefreshCookie,
  createRefreshSession,
  hashToken,
  issueAccessToken,
  refreshTokenFromRequest,
  requireTenantUser,
  requireUser,
  setRefreshCookie,
} from "@/lib/auth";
import { query, queryAdmin, withAdminTransaction, withTransaction } from "@/lib/db";
import { failure, success } from "@/lib/http";
import { makePdf, makeXlsx, type ExportRow } from "@/lib/report-export";
import {
  razorpayPlanSchema,
  razorpayRequest,
  razorpaySubscriptionSchema,
  validRazorpayWebhookSignature,
} from "@/lib/razorpay";
import { createDownloadUrl, createUploadUrl, inspectUploadedFile } from "@/lib/storage";
import { loginSchema, registerSchema, transactionSchema } from "@/lib/validation";

type RouteContext = { params: Promise<{ path: string[] }> };
type TenantUser = Awaited<ReturnType<typeof requireTenantUser>>;
async function bodyJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new Error("Request body must be a JSON object.");
    }
    return body as Record<string, unknown>;
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error("Request body must contain valid JSON.");
    throw error;
  }
}

function assertRole(user: TenantUser, roles: string[]): void {
  if (!roles.includes(user.role ?? "")) {
    throw new AuthError("FORBIDDEN", "You do not have permission to perform this action.", 403);
  }
}

function cents(amount: string): bigint {
  const [whole, fraction = ""] = amount.split(".");
  const sign = whole.startsWith("-") ? -1n : 1n;
  return sign * (BigInt(whole.replace("-", "")) * 100n + BigInt((fraction + "00").slice(0, 2)));
}

function decimal(value: bigint): string {
  const sign = value < 0n ? "-" : "";
  const absolute = value < 0n ? -value : value;
  return `${sign}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
}

function signedAmount(type: string, amount: string): bigint {
  const value = cents(amount);
  return type === "CASH_IN" ? value : -value;
}

function validate<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw Object.assign(new Error(result.error.issues[0]?.message ?? "Invalid request."), { status: 400 });
  }
  return result.data;
}

async function register(request: Request): Promise<Response> {
  const input = validate(registerSchema, await bodyJson(request));
  const email = input.email?.toLowerCase() || null;
  const phone = input.phone || null;
  const userId = randomUUID();
  const tenantId = randomUUID();
  const user = await withTransaction(tenantId, async (client) => {
    const insertedUser = await client.query(
      `INSERT INTO users (id, full_name, email, phone, password_hash)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, full_name, email, phone, is_super_admin`,
      [userId, input.full_name, email, phone, await bcrypt.hash(input.password, 12)],
    );
    const role = input.workspace_type === "ORGANIZATION" ? "OWNER" : "INDIVIDUAL";
    await client.query(
      `INSERT INTO tenants (id, name, type, currency) VALUES ($1, $2, $3, $4)`,
      [tenantId, input.workspace_name, input.workspace_type, input.currency?.toUpperCase() ?? "INR"],
    );
    await client.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, role) VALUES ($1, $2, $3)`,
      [tenantId, userId, role],
    );
    await client.query(
      `INSERT INTO books (tenant_id, name, opening_balance, current_balance, created_by)
       VALUES ($1, 'Main Cash', 0, 0, $2)`,
      [tenantId, userId],
    );
    const plan = await client.query("SELECT id FROM subscription_plans WHERE code = 'FREE'");
    if (!plan.rows[0]) throw new Error("The FREE subscription plan has not been seeded.");
    await client.query(
      `INSERT INTO subscriptions (tenant_id, plan_id, status)
       VALUES ($1, $2, 'ACTIVE')`,
      [tenantId, plan.rows[0].id],
    );
    await client.query(
      `INSERT INTO categories (tenant_id, name, type, color_hex) VALUES
       ($1, 'Sales', 'INCOME', '#15803D'),
       ($1, 'Other income', 'INCOME', '#0D9488'),
       ($1, 'Supplies', 'EXPENSE', '#B91C1C'),
       ($1, 'Operating expense', 'EXPENSE', '#B45309')`,
      [tenantId],
    );
    return insertedUser.rows[0] as {
      id: string;
      full_name: string;
      email: string | null;
      phone: string | null;
      is_super_admin: boolean;
    };
  }, userId);
  const token = await issueAccessToken({
    userId,
    tenantId,
    role: input.workspace_type === "ORGANIZATION" ? "OWNER" : "INDIVIDUAL",
    isSuperAdmin: false,
  });
  const refresh = await createRefreshSession(userId, tenantId);
  const response = success({
    access_token: token,
    expires_in: 900,
    route_target: "/app/books",
    user,
    active_tenant: { id: tenantId, name: input.workspace_name, type: input.workspace_type, currency: input.currency?.toUpperCase() ?? "INR" },
    role: input.workspace_type === "ORGANIZATION" ? "OWNER" : "INDIVIDUAL",
    plan: { code: "FREE" },
  }, 201);
  return setRefreshCookie(response, refresh);
}

async function login(request: Request): Promise<Response> {
  const input = validate(loginSchema, await bodyJson(request));
  const identifier = input.identifier.toLowerCase();
  const result = await withTransaction(null, async (client) => {
    return client.query(
      `SELECT id, full_name, email, phone, password_hash, is_super_admin, is_active
       FROM users WHERE lower(email) = $1 OR phone = $2 LIMIT 1`,
      [identifier, input.identifier],
    );
  }, undefined, undefined, identifier);
  const user = result.rows[0] as {
    id: string;
    full_name: string;
    email: string | null;
    phone: string | null;
    password_hash: string;
    is_super_admin: boolean;
    is_active: boolean;
  } | undefined;
  if (!user || !user.is_active || !(await bcrypt.compare(input.password, user.password_hash))) {
    throw new AuthError("INVALID_CREDENTIALS", "The email/phone or password is incorrect.", 401);
  }
  await withTransaction(null, async (client) => {
    await client.query("UPDATE users SET last_login_at = NOW() WHERE id = $1", [user.id]);
  }, user.id);
  const memberships = await withTransaction(null, async (client) => {
    return client.query(
      `SELECT t.id AS tenant_id, t.name AS tenant_name, t.type AS tenant_type, t.currency, m.role,
              COALESCE(p.code, 'FREE') AS plan_code
       FROM tenant_memberships m
       JOIN tenants t ON t.id = m.tenant_id
       LEFT JOIN subscriptions s ON s.tenant_id = t.id
       LEFT JOIN subscription_plans p ON p.id = s.plan_id
       WHERE m.user_id = $1 AND m.status = 'ACTIVE' AND t.status = 'ACTIVE'
       ORDER BY m.created_at`,
      [user.id],
    );
  }, user.id);
  const active = memberships.rows[0] as {
    tenant_id: string;
    role: TenantUser["role"];
    tenant_name: string;
    tenant_type: string;
    currency: string;
    plan_code: string;
  } | undefined;
  const accessToken = await issueAccessToken({
    userId: user.id,
    tenantId: active?.tenant_id,
    role: active?.role,
    isSuperAdmin: user.is_super_admin,
  });
  const refresh = await createRefreshSession(user.id, active?.tenant_id);
  const response = success({
    access_token: accessToken,
    expires_in: 900,
    route_target: user.is_super_admin ? "/admin/dashboard" : "/app/books",
    user: {
      id: user.id,
      full_name: user.full_name,
      email: user.email,
      phone: user.phone,
      is_super_admin: user.is_super_admin,
    },
    memberships: memberships.rows,
    active_tenant_id: active?.tenant_id ?? null,
    active_tenant: active ? { id: active.tenant_id, name: active.tenant_name, type: active.tenant_type, currency: active.currency } : null,
  });
  return setRefreshCookie(response, refresh);
}

async function refresh(request: Request): Promise<Response> {
  const oldToken = refreshTokenFromRequest(request);
  if (!oldToken) throw new AuthError("REFRESH_REQUIRED", "Your session has expired. Sign in again.", 401);
  const outcome = await withTransaction(null, async (client) => {
    const tokenHash = hashToken(oldToken);
    await client.query("SELECT set_config('app.current_refresh_hash', $1, true)", [tokenHash]);
    const result = await client.query(
      `SELECT user_id, active_tenant_id, family_id, revoked_at, expires_at
       FROM refresh_sessions WHERE token_hash = $1`,
      [tokenHash],
    );
    if (!result.rows[0]) return null;
    const session = result.rows[0] as { user_id: string; active_tenant_id: string | null; family_id: string };
    await client.query("SELECT set_config('app.current_user_id', $1, true)", [session.user_id]);
    if (result.rows[0].revoked_at || new Date(result.rows[0].expires_at).getTime() <= Date.now()) {
      await client.query(
        `UPDATE refresh_sessions SET revoked_at = COALESCE(revoked_at, NOW())
         WHERE user_id = $1 AND family_id = $2`,
        [session.user_id, session.family_id],
      );
      return null;
    }
    const rotated = await client.query(
      `UPDATE refresh_sessions SET revoked_at = NOW()
       WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > NOW()
       RETURNING user_id, family_id`,
      [tokenHash],
    );
    if (!rotated.rows[0]) return null;
    const userResult = await client.query(
      `SELECT id, is_super_admin FROM users WHERE id = $1 AND is_active = TRUE`,
      [session.user_id],
    );
    if (!userResult.rows[0]) return null;
    const user = userResult.rows[0] as { id: string; is_super_admin: boolean };
    let active: { tenant_id: string; role: TenantUser["role"] } | undefined;
    if (!user.is_super_admin) {
      await client.query("SELECT set_config('app.current_user_id', $1, true)", [user.id]);
      const membership = await client.query(
        `SELECT m.tenant_id, m.role FROM tenant_memberships m
         JOIN tenants t ON t.id = m.tenant_id
         WHERE m.user_id = $1 AND m.status = 'ACTIVE' AND t.status = 'ACTIVE'
           AND ($2::uuid IS NULL OR m.tenant_id = $2)
         ORDER BY m.created_at LIMIT 1`,
        [user.id, session.active_tenant_id],
      );
      if (membership.rows[0]) {
        active = membership.rows[0] as typeof active;
      } else {
        const fallback = await client.query(
          `SELECT m.tenant_id, m.role FROM tenant_memberships m
           JOIN tenants t ON t.id = m.tenant_id
           WHERE m.user_id = $1 AND m.status = 'ACTIVE' AND t.status = 'ACTIVE'
           ORDER BY m.created_at LIMIT 1`,
          [user.id],
        );
        active = fallback.rows[0] as typeof active;
      }
    }
    const newToken = randomBytes(48).toString("base64url");
    await client.query(
      `INSERT INTO refresh_sessions (user_id, active_tenant_id, token_hash, family_id, expires_at)
       VALUES ($1, $2, $3, $4, NOW() + INTERVAL '30 days')`,
      [user.id, active?.tenant_id ?? null, hashToken(newToken), session.family_id],
    );
    return { user, active, newToken };
  });
  if (!outcome) throw new AuthError("INVALID_REFRESH", "Your session has expired. Sign in again.", 401);
  const active = outcome.active;
  const accessToken = await issueAccessToken({
    userId: outcome.user.id,
    tenantId: active?.tenant_id,
    role: active?.role,
    isSuperAdmin: outcome.user.is_super_admin,
  });
  return setRefreshCookie(success({ access_token: accessToken, expires_in: 900 }), outcome.newToken);
}

async function logout(request: Request): Promise<Response> {
  const token = refreshTokenFromRequest(request);
  if (token) {
    await withTransaction(null, async (client) => {
      const tokenHash = hashToken(token);
      await client.query("SELECT set_config('app.current_refresh_hash', $1, true)", [tokenHash]);
      const result = await client.query(
        "SELECT user_id, family_id FROM refresh_sessions WHERE token_hash=$1",
        [tokenHash],
      );
      if (!result.rows[0]) return;
      const session = result.rows[0] as { user_id: string; family_id: string };
      await client.query("SELECT set_config('app.current_user_id', $1, true)", [session.user_id]);
      await client.query(
        `UPDATE refresh_sessions SET revoked_at=COALESCE(revoked_at,NOW())
         WHERE user_id=$1 AND family_id=$2`,
        [session.user_id, session.family_id],
      );
    });
  }
  return clearRefreshCookie(new NextResponse(null, { status: 204 }));
}

async function switchTenant(request: Request): Promise<Response> {
  const claims = await requireUser(request);
  const body = await bodyJson(request);
  const tenantId = z.string().uuid().parse(body.tenant_id);
  const membership = await withTransaction(null, async (client) => {
    return client.query(
      `SELECT m.role, t.name, t.type, t.currency FROM tenant_memberships m
       JOIN tenants t ON t.id = m.tenant_id
       WHERE m.user_id = $1 AND m.tenant_id = $2 AND m.status = 'ACTIVE' AND t.status = 'ACTIVE'`,
      [claims.userId, tenantId],
    );
  }, claims.userId);
  if (!membership.rows[0]) throw new AuthError("WORKSPACE_ACCESS_DENIED", "You do not have access to that workspace.", 403);
  const item = membership.rows[0] as { role: TenantUser["role"]; name: string; type: string; currency: string };
  const accessToken = await issueAccessToken({
    userId: claims.userId,
    tenantId,
    role: item.role,
    isSuperAdmin: claims.isSuperAdmin,
  });
  const refreshToken = refreshTokenFromRequest(request);
  if (refreshToken) {
    await withTransaction(null, async (client) => {
      await client.query("SELECT set_config('app.current_user_id', $1, true)", [claims.userId]);
      await client.query(
        `UPDATE refresh_sessions SET active_tenant_id = $2
         WHERE token_hash = $1 AND user_id = $3 AND revoked_at IS NULL`,
        [hashToken(refreshToken), tenantId, claims.userId],
      );
    });
  }
  const entitlements = await withTransaction(tenantId, async (client) => {
    const [permissions, plan] = await Promise.all([
      client.query(
        "SELECT book_id, access_level FROM book_permissions WHERE tenant_id=$1 AND user_id=$2",
        [tenantId, claims.userId],
      ),
      client.query(
        `SELECT p.code, p.max_users, p.max_books, p.features
         FROM subscriptions s JOIN subscription_plans p ON p.id=s.plan_id
         WHERE s.tenant_id=$1`,
        [tenantId],
      ),
    ]);
    return { book_permissions: permissions.rows, plan: plan.rows[0] ?? null };
  });
  return success({
    access_token: accessToken,
    tenant_role: item.role,
    active_tenant: { id: tenantId, name: item.name, type: item.type, currency: item.currency },
    book_permissions: entitlements.book_permissions,
    plan: entitlements.plan,
  });
}

async function convertToOrganization(request: Request): Promise<Response> {
  const user = await requireTenantUser(request);
  assertRole(user, ["INDIVIDUAL"]);
  const { organization_name } = await bodyJson(request);
  const name = z.string().trim().min(2).max(160).parse(organization_name);
  await withTransaction(user.tenantId, async (client) => {
    await client.query("UPDATE tenants SET name = $1, type = 'ORGANIZATION', updated_at = NOW() WHERE id = $2", [name, user.tenantId]);
    await client.query("UPDATE tenant_memberships SET role = 'OWNER' WHERE tenant_id = $1 AND user_id = $2", [user.tenantId, user.userId]);
  });
  const accessToken = await issueAccessToken({ ...user, role: "OWNER" });
  return success({ access_token: accessToken, tenant: { id: user.tenantId, name, type: "ORGANIZATION" }, role: "OWNER" });
}

async function getBooks(request: Request): Promise<Response> {
  const user = await requireTenantUser(request);
  const includeArchived = new URL(request.url).searchParams.get("include_archived") === "true";
  return withTransaction(user.tenantId, async (client) => {
    const result = await client.query(
      `SELECT b.id, b.name, b.description, b.opening_balance::text, b.current_balance::text,
              b.is_archived, b.updated_at,
              CASE WHEN m.role IN ('OWNER','ADMIN','INDIVIDUAL') THEN 'FULL_EDIT'
                   ELSE COALESCE(bp.access_level, 'VIEW_ONLY') END AS access_level,
              (m.role IN ('OWNER','ADMIN','INDIVIDUAL')) AS can_view_audit
       FROM books b
       JOIN tenant_memberships m ON m.tenant_id = b.tenant_id AND m.user_id = $2
       LEFT JOIN book_permissions bp ON bp.book_id = b.id AND bp.user_id = $2
       WHERE b.tenant_id = $1 AND ($3::boolean OR b.is_archived = FALSE)
         AND (m.role IN ('OWNER','ADMIN','INDIVIDUAL') OR bp.user_id IS NOT NULL)
       ORDER BY b.is_archived, b.name`,
      [user.tenantId, user.userId, includeArchived],
    );
    const quota = await client.query(
      `SELECT COUNT(*) FILTER (WHERE NOT b.is_archived)::int AS used,
              p.max_books AS limit, p.code AS plan_code
       FROM books b CROSS JOIN subscriptions s
       JOIN subscription_plans p ON p.id = s.plan_id
       WHERE b.tenant_id = $1 AND s.tenant_id = $1
       GROUP BY p.max_books, p.code`,
      [user.tenantId],
    );
    return success({ data: result.rows, quota: quota.rows[0] ?? { used: 0, limit: 2, plan_code: "FREE" } });
  });
}

async function createBook(request: Request): Promise<Response> {
  const user = await requireTenantUser(request);
  assertRole(user, ["OWNER", "ADMIN", "INDIVIDUAL"]);
  const body = await bodyJson(request);
  const input = z.object({
    name: z.string().trim().min(1).max(120),
    description: z.string().max(2000).optional().nullable(),
    opening_balance: z.string().regex(/^-?\d{1,13}(\.\d{1,2})?$/).default("0.00"),
  }).parse(body);
  const created = await withTransaction(user.tenantId, async (client) => {
    const plan = await client.query(
      `SELECT p.max_books, p.code, COUNT(b.id) FILTER (WHERE NOT b.is_archived)::int AS used
       FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id
       LEFT JOIN books b ON b.tenant_id = s.tenant_id
       WHERE s.tenant_id = $1 GROUP BY p.max_books, p.code`,
      [user.tenantId],
    );
    const limits = plan.rows[0] as { max_books: number; code: string; used: number } | undefined;
    if (limits && limits.used >= limits.max_books) {
      throw new AuthError("PLAN_LIMIT_EXCEEDED", `Your ${limits.code} plan has reached its daybook limit.`, 403);
    }
    if (!limits) throw new Error("The workspace has no subscription plan.");
    const result = await client.query(
      `INSERT INTO books (tenant_id, name, description, opening_balance, current_balance, created_by)
       VALUES ($1, $2, $3, $4, $4, $5)
       RETURNING id, name, description, opening_balance::text, current_balance::text, is_archived, updated_at`,
      [user.tenantId, input.name, input.description ?? null, input.opening_balance, user.userId],
    );
    return result.rows[0];
  });
  return success(created, 201);
}

async function updateBook(request: Request, bookId: string, archive = false): Promise<Response> {
  const user = await requireTenantUser(request);
  assertRole(user, ["OWNER", "ADMIN", "INDIVIDUAL"]);
  const body = await bodyJson(request);
  const schema = archive
    ? z.object({ is_archived: z.boolean() })
    : z.object({
        name: z.string().trim().min(1).max(120).optional(),
        description: z.string().max(2000).nullable().optional(),
        opening_balance: z.string().regex(/^-?\d{1,13}(\.\d{1,2})?$/).optional(),
      });
  const input = schema.parse(body);
  const result = await withTransaction(user.tenantId, async (client) => {
    const old = await client.query("SELECT * FROM books WHERE id = $1 AND tenant_id = $2 FOR UPDATE", [bookId, user.tenantId]);
    if (!old.rows[0]) throw new AuthError("BOOK_NOT_FOUND", "Daybook not found.", 404);
    let opening = String(old.rows[0].opening_balance);
    if ("opening_balance" in input && input.opening_balance) {
      const priorOpening = cents(opening);
      const nextOpening = cents(input.opening_balance);
      const delta = nextOpening - priorOpening;
      const current = cents(String(old.rows[0].current_balance)) + delta;
      opening = input.opening_balance;
      const updated = await client.query(
        `UPDATE books SET name = COALESCE($3, name), description = COALESCE($4, description),
         opening_balance = $5, current_balance = $6, updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2
         RETURNING id, name, description, opening_balance::text, current_balance::text, is_archived, updated_at`,
        [bookId, user.tenantId, "name" in input ? input.name ?? null : null, "description" in input ? input.description ?? null : null, opening, decimal(current)],
      );
      return updated.rows[0];
    }
    const updated = await client.query(
      `UPDATE books SET
        name = COALESCE($3, name),
        description = CASE WHEN $4::boolean THEN $5 ELSE description END,
        is_archived = CASE WHEN $6::boolean THEN $7 ELSE is_archived END,
        updated_at = NOW()
       WHERE id = $1 AND tenant_id = $2
       RETURNING id, name, description, opening_balance::text, current_balance::text, is_archived, updated_at`,
      [
        bookId,
        user.tenantId,
        "name" in input ? input.name ?? null : null,
        !archive && "description" in input,
        !archive && "description" in input ? input.description ?? null : null,
        archive,
        archive ? (input as { is_archived: boolean }).is_archived : false,
      ],
    );
    return updated.rows[0];
  });
  return success(result);
}

async function bookPermission(client: import("pg").PoolClient, user: TenantUser, bookId: string): Promise<string> {
  const result = await client.query(
    `SELECT CASE WHEN m.role IN ('OWNER','ADMIN','INDIVIDUAL') THEN 'FULL_EDIT'
                 ELSE COALESCE(bp.access_level, 'NONE') END AS access_level
     FROM tenant_memberships m
     LEFT JOIN book_permissions bp ON bp.book_id = $1 AND bp.user_id = m.user_id
     WHERE m.tenant_id = $2 AND m.user_id = $3 AND m.status = 'ACTIVE'`,
    [bookId, user.tenantId, user.userId],
  );
  if (!result.rows[0] || result.rows[0].access_level === "NONE") {
    throw new AuthError("BOOK_ACCESS_DENIED", "You do not have access to this daybook.", 403);
  }
  return result.rows[0].access_level as string;
}

async function validateCategory(
  client: import("pg").PoolClient,
  tenantId: string,
  categoryId: string,
  transactionType: "CASH_IN" | "CASH_OUT",
): Promise<void> {
  const result = await client.query(
    "SELECT type, is_active FROM categories WHERE id=$1 AND tenant_id=$2",
    [categoryId, tenantId],
  );
  const category = result.rows[0] as { type: string; is_active: boolean } | undefined;
  if (!category || !category.is_active) {
    throw Object.assign(new Error("Choose an active category in this workspace."), { status: 400 });
  }
  const expectedType = transactionType === "CASH_IN" ? "INCOME" : "EXPENSE";
  if (category.type !== "BOTH" && category.type !== expectedType) {
    throw Object.assign(new Error("Category type does not match the transaction flow."), { status: 400 });
  }
}

async function listTransactions(request: Request, bookId: string): Promise<Response> {
  const user = await requireTenantUser(request);
  return withTransaction(user.tenantId, async (client) => {
    await bookPermission(client, user, bookId);
    const params = new URL(request.url).searchParams;
    const page = Math.max(1, Number(params.get("page") ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(params.get("page_size") ?? 25) || 25));
    const from = params.get("from");
    const to = params.get("to");
    const conditions = ["t.tenant_id = $1", "t.book_id = $2", "t.deleted_at IS NULL"];
    const values: unknown[] = [user.tenantId, bookId];
    const addFilter = (sql: string, value: string | null) => {
      if (value) {
        values.push(value);
        conditions.push(sql.replace("?", `$${values.length}`));
      }
    };
    addFilter("t.transaction_at >= ?::timestamptz", from);
    addFilter("t.transaction_at <= ?::timestamptz", to);
    addFilter("t.type = ?", params.get("type"));
    addFilter("t.payment_mode = ?", params.get("payment_mode"));
    addFilter("t.category_id = ?::uuid", params.get("category_id"));
    addFilter("t.party_id = ?::uuid", params.get("party_id"));
    addFilter("t.created_by = ?::uuid", params.get("created_by"));
    addFilter("(t.remarks ILIKE '%' || ? || '%' OR p.name ILIKE '%' || ? || '%')", params.get("q"));
    if (params.get("q")) {
      values.pop();
      values.push(params.get("q"));
      values.push(params.get("q"));
      conditions[conditions.length - 1] = `(t.remarks ILIKE '%' || $${values.length - 1} || '%' OR p.name ILIKE '%' || $${values.length} || '%')`;
    }
    const where = conditions.join(" AND ");
    const summary = await client.query(
      `SELECT
        COALESCE(SUM(amount) FILTER (WHERE type = 'CASH_IN' AND transaction_at >= $3::timestamptz AND transaction_at <= $4::timestamptz), 0)::text AS total_cash_in,
        COALESCE(SUM(amount) FILTER (WHERE type = 'CASH_OUT' AND transaction_at >= $3::timestamptz AND transaction_at <= $4::timestamptz), 0)::text AS total_cash_out,
        (SELECT opening_balance + COALESCE(SUM(CASE WHEN type = 'CASH_IN' THEN amount ELSE -amount END), 0)
         FROM books b LEFT JOIN transactions prior ON prior.book_id = b.id AND prior.tenant_id = b.tenant_id
           AND prior.deleted_at IS NULL AND prior.transaction_at < $3::timestamptz
         WHERE b.id = $2 AND b.tenant_id = $1 GROUP BY b.opening_balance) AS opening_balance
       FROM transactions WHERE tenant_id = $1 AND book_id = $2 AND deleted_at IS NULL`,
      [user.tenantId, bookId, from ?? "1970-01-01T00:00:00Z", to ?? "9999-12-31T23:59:59Z"],
    );
    const totals = summary.rows[0] as { opening_balance: string; total_cash_in: string; total_cash_out: string };
    const opening = cents(totals.opening_balance ?? "0");
    const income = cents(totals.total_cash_in ?? "0");
    const expense = cents(totals.total_cash_out ?? "0");
    const countResult = await client.query(
      `SELECT COUNT(*)::int AS total_items FROM transactions t LEFT JOIN parties p ON p.id = t.party_id WHERE ${where}`,
      values,
    );
    const count = Number((countResult.rows[0] as { total_items: number }).total_items);
    const dataValues = [...values, pageSize, (page - 1) * pageSize];
    const rows = await client.query(
      `SELECT t.id, t.book_id, t.type, t.amount::text, t.transaction_at, t.payment_mode,
              t.category_id, c.name AS category_name, c.color_hex AS category_color,
              t.party_id, p.name AS party_name, p.party_type, t.remarks, t.created_by,
              u.full_name AS created_by_name, t.updated_at,
              (b.opening_balance + COALESCE((
                SELECT SUM(CASE WHEN prior.type='CASH_IN' THEN prior.amount ELSE -prior.amount END)
                FROM transactions prior
                WHERE prior.tenant_id=t.tenant_id AND prior.book_id=t.book_id AND prior.deleted_at IS NULL
                  AND (prior.transaction_at, prior.created_at, prior.id) <= (t.transaction_at, t.created_at, t.id)
              ),0))::text AS running_balance,
              COALESCE((SELECT json_agg(json_build_object('id', a.id, 'file_name', a.file_name, 'file_key', a.file_key))
                FROM attachments a WHERE a.transaction_id = t.id), '[]'::json) AS attachments
       FROM transactions t
       JOIN books b ON b.id=t.book_id AND b.tenant_id=t.tenant_id
       LEFT JOIN categories c ON c.id = t.category_id
       LEFT JOIN parties p ON p.id = t.party_id
       LEFT JOIN users u ON u.id = t.created_by
       WHERE ${where}
       ORDER BY t.transaction_at DESC, t.created_at DESC
       LIMIT $${dataValues.length - 1} OFFSET $${dataValues.length}`,
      dataValues,
    );
    const net = income - expense;
    return success({
      summary: {
        opening_balance: decimal(opening),
        total_cash_in: decimal(income),
        total_cash_out: decimal(expense),
        net_flow: decimal(net),
        closing_balance: decimal(opening + net),
      },
      pagination: { page, page_size: pageSize, total_items: count, total_pages: Math.ceil(count / pageSize) },
      data: rows.rows.map((row) => ({
        ...row,
        category: row.category_id ? { id: row.category_id, name: row.category_name, color_hex: row.category_color } : null,
        party: row.party_id ? { id: row.party_id, name: row.party_name, party_type: row.party_type } : null,
        created_by: { id: row.created_by, full_name: row.created_by_name },
      })),
    });
  });
}

async function createTransaction(request: Request, bookId: string): Promise<Response> {
  const user = await requireTenantUser(request);
  const input = validate(transactionSchema, await bodyJson(request));
  const amount = input.amount;
  const idempotencyKey = request.headers.get("idempotency-key")?.trim() || null;
  if (idempotencyKey && (idempotencyKey.length < 16 || idempotencyKey.length > 128)) {
    throw Object.assign(new Error("Idempotency-Key must be between 16 and 128 characters."), { status: 400 });
  }
  const uploadedFiles = await Promise.all(
    (input.attachment_keys ?? []).map(async (fileKey) => {
      try {
        return { fileKey, metadata: await inspectUploadedFile(user.tenantId, fileKey) };
      } catch (error) {
        if (error instanceof Error && error.message === "S3-compatible object storage is not configured") {
          throw new AuthError("STORAGE_PROVIDER_UNAVAILABLE", error.message, 503);
        }
        throw Object.assign(error instanceof Error ? error : new Error("Could not verify uploaded receipt."), { status: 400 });
      }
    }),
  );
  const result = await withTransaction(user.tenantId, async (client) => {
    const level = await bookPermission(client, user, bookId);
    if (!["OWNER", "ADMIN", "INDIVIDUAL", "FULL_EDIT", "ADD_ONLY"].includes(level)) {
      throw new AuthError("BOOK_READ_ONLY", "You cannot add transactions to this daybook.", 403);
    }
    if (idempotencyKey) {
      const previous = await client.query(
        `SELECT id, book_id, type, amount::text, transaction_at, payment_mode, remarks
         FROM transactions WHERE tenant_id = $1 AND idempotency_key = $2`,
        [user.tenantId, idempotencyKey],
      );
      if (previous.rows[0]) {
        if (previous.rows[0].book_id !== bookId) {
          throw new AuthError("IDEMPOTENCY_KEY_REUSED", "This Idempotency-Key was already used for a different daybook.", 409);
        }
        return { ...previous.rows[0], replayed: true };
      }
    }
    const book = await client.query(
      "SELECT id FROM books WHERE id = $1 AND tenant_id = $2 AND is_archived = FALSE FOR UPDATE",
      [bookId, user.tenantId],
    );
    if (!book.rows[0]) throw new AuthError("BOOK_NOT_FOUND", "Daybook not found or archived.", 404);
    if (input.category_id) {
      await validateCategory(client, user.tenantId, input.category_id, input.type);
    }
    if (input.party_id) {
      const party = await client.query("SELECT id FROM parties WHERE id = $1 AND tenant_id = $2", [input.party_id, user.tenantId]);
      if (!party.rows[0]) throw Object.assign(new Error("Party does not belong to this workspace."), { status: 400 });
    }
    const tx = await client.query(
      `INSERT INTO transactions
        (tenant_id, book_id, type, amount, transaction_at, payment_mode, category_id, party_id, remarks,
         idempotency_key, created_by, updated_by)
       VALUES ($1,$2,$3,$4,COALESCE($5::timestamptz,NOW()),$6,$7,$8,$9,$10,$11,$11)
       ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
       RETURNING id, book_id, type, amount::text, transaction_at, payment_mode, category_id, party_id, remarks, updated_at`,
      [
        user.tenantId,
        bookId,
        input.type,
        amount,
        input.transaction_at ?? null,
        input.payment_mode,
        input.category_id ?? null,
        input.party_id ?? null,
        input.remarks ?? null,
        idempotencyKey,
        user.userId,
      ],
    );
    if (!tx.rows[0] && idempotencyKey) {
      const replay = await client.query(
        `SELECT id, book_id, type, amount::text, transaction_at, payment_mode, category_id, party_id, remarks
         FROM transactions WHERE tenant_id = $1 AND idempotency_key = $2`,
        [user.tenantId, idempotencyKey],
      );
      if (replay.rows[0]) {
        if (replay.rows[0].book_id !== bookId) {
          throw new AuthError("IDEMPOTENCY_KEY_REUSED", "This Idempotency-Key was already used for a different daybook.", 409);
        }
        return { ...replay.rows[0], replayed: true };
      }
    }
    for (const uploaded of uploadedFiles) {
      await client.query(
        `INSERT INTO attachments (tenant_id, transaction_id, file_key, file_name, mime_type, file_size_bytes, uploaded_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          user.tenantId, tx.rows[0].id, uploaded.fileKey, uploaded.metadata.file_name,
          uploaded.metadata.mime_type, uploaded.metadata.file_size_bytes, user.userId,
        ],
      );
    }
    const balanceDelta = decimal(signedAmount(input.type, amount));
    const bookBalance = await client.query(
      `UPDATE books SET current_balance = current_balance + $3::numeric, updated_at = NOW()
       WHERE id = $1 AND tenant_id = $2 RETURNING current_balance::text`,
      [bookId, user.tenantId, balanceDelta],
    );
    await client.query(
      `INSERT INTO audit_logs (tenant_id, entity_type, entity_id, action, performed_by, new_values)
       VALUES ($1, 'TRANSACTION', $2, 'CREATE', $3, $4::jsonb)`,
      [user.tenantId, tx.rows[0].id, user.userId, JSON.stringify(tx.rows[0])],
    );
    return { ...tx.rows[0], book_current_balance: bookBalance.rows[0].current_balance, replayed: false };
  });
  return success(result, 201);
}

async function modifyTransaction(request: Request, transactionId: string, remove: boolean): Promise<Response> {
  const user = await requireTenantUser(request);
  const input = remove ? null : validate(transactionSchema.partial(), await bodyJson(request));
  return withTransaction(user.tenantId, async (client) => {
    const found = await client.query(
      `SELECT * FROM transactions WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
      [transactionId, user.tenantId],
    );
    const old = found.rows[0] as Record<string, unknown> | undefined;
    if (!old) throw new AuthError("TRANSACTION_NOT_FOUND", "Transaction not found.", 404);
    const level = await bookPermission(client, user, String(old.book_id));
    if (!["OWNER", "ADMIN", "INDIVIDUAL", "FULL_EDIT"].includes(level)) {
      throw new AuthError("BOOK_READ_ONLY", "You do not have permission to edit or delete this transaction.", 403);
    }
    await client.query("SELECT id FROM books WHERE id = $1 AND tenant_id = $2 FOR UPDATE", [old.book_id, user.tenantId]);
    const updatedType = input?.type ?? String(old.type) as "CASH_IN" | "CASH_OUT";
    if (!remove && input?.category_id) {
      await validateCategory(client, user.tenantId, input.category_id, updatedType);
    }
    if (!remove && input?.party_id) {
      const party = await client.query("SELECT id FROM parties WHERE id=$1 AND tenant_id=$2", [input.party_id, user.tenantId]);
      if (!party.rows[0]) throw Object.assign(new Error("Party does not belong to this workspace."), { status: 400 });
    }
    if (remove) {
      await client.query(
        `UPDATE transactions SET deleted_at = NOW(), deleted_by = $3, updated_by = $3, updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [transactionId, user.tenantId, user.userId],
      );
      await client.query(
        `UPDATE books SET current_balance = current_balance - $3::numeric, updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [old.book_id, user.tenantId, decimal(signedAmount(String(old.type), String(old.amount)))],
      );
      await client.query(
        `INSERT INTO audit_logs (tenant_id, entity_type, entity_id, action, performed_by, old_values)
         VALUES ($1, 'TRANSACTION', $2, 'SOFT_DELETE', $3, $4::jsonb)`,
        [user.tenantId, transactionId, user.userId, JSON.stringify(old)],
      );
      return success({ id: transactionId, deleted: true });
    }
    const finalType = input?.type ?? String(old.type);
    const updatedAmount = input?.amount ?? String(old.amount);
    const delta = signedAmount(finalType, updatedAmount) - signedAmount(String(old.type), String(old.amount));
    const result = await client.query(
      `UPDATE transactions SET
         type = $3, amount = $4, transaction_at = COALESCE($5::timestamptz, transaction_at),
         payment_mode = $6, category_id = $7, party_id = $8, remarks = $9,
         updated_by = $10, updated_at = NOW()
       WHERE id = $1 AND tenant_id = $2
       RETURNING id, book_id, type, amount::text, transaction_at, payment_mode, category_id, party_id, remarks, updated_at`,
      [
        transactionId, user.tenantId, finalType, updatedAmount, input?.transaction_at ?? null,
        input?.payment_mode ?? old.payment_mode, input?.category_id === undefined ? old.category_id : input.category_id,
        input?.party_id === undefined ? old.party_id : input.party_id, input?.remarks === undefined ? old.remarks : input.remarks,
        user.userId,
      ],
    );
    const updated = result.rows[0];
    await client.query(
      `UPDATE books SET current_balance = current_balance + $3::numeric, updated_at = NOW()
       WHERE id = $1 AND tenant_id = $2`,
      [old.book_id, user.tenantId, decimal(delta)],
    );
    await client.query(
      `INSERT INTO audit_logs (tenant_id, entity_type, entity_id, action, performed_by, old_values, new_values)
       VALUES ($1, 'TRANSACTION', $2, 'UPDATE', $3, $4::jsonb, $5::jsonb)`,
      [user.tenantId, transactionId, user.userId, JSON.stringify(old), JSON.stringify(updated)],
    );
    return success(updated);
  });
}

async function listCategories(request: Request): Promise<Response> {
  const user = await requireTenantUser(request);
  const requested = new URL(request.url).searchParams.get("include_archived") === "true";
  const includeArchived = requested && ["OWNER", "ADMIN", "INDIVIDUAL"].includes(user.role ?? "");
  return withTransaction(user.tenantId, async (client) => {
    const result = await client.query(
      `SELECT id, name, type, color_hex, is_active FROM categories
       WHERE tenant_id = $1 AND ($2::boolean OR is_active=TRUE) ORDER BY type, name`,
      [user.tenantId, includeArchived],
    );
    return success({ data: result.rows });
  });
}

async function createCategory(request: Request): Promise<Response> {
  const user = await requireTenantUser(request);
  assertRole(user, ["OWNER", "ADMIN", "INDIVIDUAL"]);
  const input = z.object({
    name: z.string().trim().min(1).max(100),
    type: z.enum(["INCOME", "EXPENSE", "BOTH"]).default("BOTH"),
    color_hex: z.string().regex(/^#[0-9A-Fa-f]{6}$/).default("#0F4C81"),
  }).parse(await bodyJson(request));
  const created = await withTransaction(user.tenantId, async (client) => {
    const result = await client.query(
      `INSERT INTO categories (tenant_id, name, type, color_hex)
       VALUES ($1,$2,$3,$4) RETURNING id, name, type, color_hex, is_active`,
      [user.tenantId, input.name, input.type, input.color_hex],
    );
    return result.rows[0];
  });
  return success(created, 201);
}

async function listParties(request: Request): Promise<Response> {
  const user = await requireTenantUser(request);
  return withTransaction(user.tenantId, async (client) => {
    const result = await client.query(
      `SELECT p.id, p.name, p.phone, p.email, p.party_type, p.notes,
        COALESCE(SUM(t.amount) FILTER (WHERE t.type = 'CASH_IN'), 0)::text AS cash_in,
        COALESCE(SUM(t.amount) FILTER (WHERE t.type = 'CASH_OUT'), 0)::text AS cash_out
       FROM parties p LEFT JOIN transactions t
         ON t.party_id = p.id AND t.tenant_id = p.tenant_id AND t.deleted_at IS NULL
       LEFT JOIN books b ON b.id = t.book_id AND b.tenant_id = t.tenant_id
       WHERE p.tenant_id = $1
         AND ($2::text IN ('OWNER','ADMIN','INDIVIDUAL') OR t.book_id IS NULL
           OR EXISTS (SELECT 1 FROM book_permissions bp WHERE bp.book_id = t.book_id AND bp.user_id = $3))
         AND ($2::text IN ('OWNER','ADMIN','INDIVIDUAL') OR EXISTS (
           SELECT 1 FROM transactions visible
           WHERE visible.tenant_id=p.tenant_id AND visible.party_id=p.id AND visible.deleted_at IS NULL
             AND EXISTS (SELECT 1 FROM book_permissions bp WHERE bp.book_id=visible.book_id AND bp.user_id=$3)
         ))
       GROUP BY p.id ORDER BY p.name`,
      [user.tenantId, user.role, user.userId],
    );
    return success({ data: result.rows });
  });
}

async function createParty(request: Request): Promise<Response> {
  const user = await requireTenantUser(request);
  assertRole(user, ["OWNER", "ADMIN", "INDIVIDUAL"]);
  const input = z.object({
    name: z.string().trim().min(1).max(150),
    phone: z.string().max(30).optional().nullable(),
    email: z.string().email().optional().nullable(),
    party_type: z.enum(["CUSTOMER", "VENDOR", "BOTH"]).default("BOTH"),
    notes: z.string().max(2000).optional().nullable(),
  }).parse(await bodyJson(request));
  const created = await withTransaction(user.tenantId, async (client) => {
    const result = await client.query(
      `INSERT INTO parties (tenant_id, name, phone, email, party_type, notes)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, name, phone, email, party_type, notes`,
      [user.tenantId, input.name, input.phone ?? null, input.email ?? null, input.party_type, input.notes ?? null],
    );
    return result.rows[0];
  });
  return success(created, 201);
}

async function updateParty(request: Request, partyId: string): Promise<Response> {
  const user = await requireTenantUser(request);
  assertRole(user, ["OWNER", "ADMIN", "INDIVIDUAL"]);
  const input = z.object({
    name: z.string().trim().min(1).max(150).optional(),
    phone: z.string().max(30).nullable().optional(),
    email: z.string().email().nullable().optional(),
    party_type: z.enum(["CUSTOMER", "VENDOR", "BOTH"]).optional(),
    notes: z.string().max(2000).nullable().optional(),
  }).parse(await bodyJson(request));
  const result = await withTransaction(user.tenantId, async (client) => {
    const updated = await client.query(
      `UPDATE parties SET name = COALESCE($3, name), phone = CASE WHEN $4::boolean THEN $5 ELSE phone END,
        email = CASE WHEN $6::boolean THEN $7 ELSE email END, party_type = COALESCE($8, party_type),
        notes = CASE WHEN $9::boolean THEN $10 ELSE notes END, updated_at = NOW()
       WHERE id = $1 AND tenant_id = $2
       RETURNING id, name, phone, email, party_type, notes`,
      [
        partyId, user.tenantId, input.name ?? null, input.phone !== undefined, input.phone ?? null,
        input.email !== undefined, input.email ?? null, input.party_type ?? null, input.notes !== undefined,
        input.notes ?? null,
      ],
    );
    if (!updated.rows[0]) throw new AuthError("PARTY_NOT_FOUND", "Party not found.", 404);
    return updated.rows[0];
  });
  return success(result);
}

async function reportSummary(request: Request): Promise<Response> {
  const user = await requireTenantUser(request);
  const params = new URL(request.url).searchParams;
  const from = params.get("from") ?? new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();
  const to = params.get("to") ?? new Date().toISOString();
  const granularity = params.get("granularity") ?? "day";
  if (!["day", "week", "month"].includes(granularity)) throw Object.assign(new Error("Invalid granularity."), { status: 400 });
  const bookId = params.get("book_id");
  return withTransaction(user.tenantId, async (client) => {
    if (bookId) await bookPermission(client, user, bookId);
    const values: unknown[] = [user.tenantId, from, to];
    const bookFilter = bookId ? ` AND t.book_id = $${values.push(bookId)}` : "";
    const accessFilter = ` AND ($${values.push(user.role)}::text IN ('OWNER','ADMIN','INDIVIDUAL')
      OR EXISTS (SELECT 1 FROM book_permissions bp WHERE bp.book_id = t.book_id AND bp.user_id = $${values.push(user.userId)}))`;
    const bucket = granularity === "week" ? "week" : granularity;
    const totals = await client.query(
      `SELECT COALESCE(SUM(amount) FILTER (WHERE type = 'CASH_IN'), 0)::text AS total_cash_in,
              COALESCE(SUM(amount) FILTER (WHERE type = 'CASH_OUT'), 0)::text AS total_cash_out
       FROM transactions t
       WHERE t.tenant_id = $1 AND t.deleted_at IS NULL AND t.transaction_at >= $2::timestamptz
         AND t.transaction_at <= $3::timestamptz ${bookFilter} ${accessFilter}`,
      values,
    );
    const series = await client.query(
      `SELECT date_trunc('${bucket}', t.transaction_at) AS period,
              COALESCE(SUM(amount) FILTER (WHERE type = 'CASH_IN'),0)::text AS cash_in,
              COALESCE(SUM(amount) FILTER (WHERE type = 'CASH_OUT'),0)::text AS cash_out
       FROM transactions t
       WHERE t.tenant_id = $1 AND t.deleted_at IS NULL AND t.transaction_at >= $2::timestamptz
         AND t.transaction_at <= $3::timestamptz ${bookFilter} ${accessFilter}
       GROUP BY 1 ORDER BY 1`,
      values,
    );
    const categories = await client.query(
      `SELECT c.id, c.name, c.color_hex, t.type, SUM(t.amount)::text AS amount
       FROM transactions t JOIN categories c ON c.id = t.category_id
       WHERE t.tenant_id = $1 AND t.deleted_at IS NULL AND t.transaction_at >= $2::timestamptz
         AND t.transaction_at <= $3::timestamptz ${bookFilter} ${accessFilter}
       GROUP BY c.id, c.name, c.color_hex, t.type ORDER BY SUM(t.amount) DESC`,
      values,
    );
    const totalsRow = totals.rows[0] as { total_cash_in: string; total_cash_out: string };
    return success({
      total_cash_in: totalsRow.total_cash_in,
      total_cash_out: totalsRow.total_cash_out,
      net_cash_flow: decimal(cents(totalsRow.total_cash_in) - cents(totalsRow.total_cash_out)),
      series: series.rows,
      category_breakdown: categories.rows,
    });
  });
}

function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}

async function exportReport(request: Request): Promise<Response> {
  const user = await requireTenantUser(request);
  assertRole(user, ["OWNER", "ADMIN", "INDIVIDUAL"]);
  const input = z.object({
    format: z.enum(["CSV", "XLSX", "PDF"]),
    book_id: z.string().uuid().optional(),
    from: z.string().datetime({ offset: true }),
    to: z.string().datetime({ offset: true }),
    filters: z.object({
      payment_mode: z.enum(["CASH", "UPI", "BANK_TRANSFER", "CARD", "OTHER"]).optional(),
      type: z.enum(["CASH_IN", "CASH_OUT"]).optional(),
    }).optional(),
  }).parse(await bodyJson(request));
  const maxRows = input.format === "CSV" ? 50_000 : 5_000;
  const result = await withTransaction(user.tenantId, async (client) => {
    if (input.book_id) await bookPermission(client, user, input.book_id);
    const values: unknown[] = [user.tenantId, input.from, input.to];
    let bookFilter = "";
    if (input.book_id) bookFilter = ` AND t.book_id = $${values.push(input.book_id)}`;
    if (input.filters?.payment_mode) bookFilter += ` AND t.payment_mode = $${values.push(input.filters.payment_mode)}`;
    if (input.filters?.type) bookFilter += ` AND t.type = $${values.push(input.filters.type)}`;
    const accessFilter = ` AND ($${values.push(user.role)}::text IN ('OWNER','ADMIN','INDIVIDUAL')
      OR EXISTS (SELECT 1 FROM book_permissions bp WHERE bp.book_id=t.book_id AND bp.user_id=$${values.push(user.userId)}))`;
    values.push(maxRows + 1);
    const result = await client.query(
      `SELECT t.transaction_at, b.name AS book_name, t.type, t.amount::text, t.payment_mode,
              c.name AS category, p.name AS party, t.remarks, u.full_name AS created_by
       FROM transactions t
       JOIN books b ON b.id=t.book_id AND b.tenant_id=t.tenant_id
       LEFT JOIN categories c ON c.id=t.category_id
       LEFT JOIN parties p ON p.id=t.party_id
       LEFT JOIN users u ON u.id=t.created_by
       WHERE t.tenant_id=$1 AND t.deleted_at IS NULL
         AND t.transaction_at >= $2::timestamptz AND t.transaction_at <= $3::timestamptz
         ${bookFilter} ${accessFilter}
       ORDER BY t.transaction_at DESC LIMIT $${values.length}`,
      values,
    );
    const tenant = await client.query("SELECT name FROM tenants WHERE id=$1", [user.tenantId]);
    return { rows: result.rows as ExportRow[], workspaceName: String(tenant.rows[0]?.name ?? "Daybook") };
  });
  const { rows, workspaceName } = result;
  if (rows.length > maxRows) {
    throw new AuthError("EXPORT_TOO_LARGE", `${input.format} export exceeds the ${maxRows.toLocaleString()} row limit. Narrow the date range.`, 413);
  }
  if (input.format === "XLSX") {
    const bytes = await makeXlsx(rows, workspaceName, input.from.slice(0, 10), input.to.slice(0, 10));
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="daybook-${new Date().toISOString().slice(0, 10)}.xlsx"`,
        "Cache-Control": "private, no-store",
      },
    });
  }
  if (input.format === "PDF") {
    const bytes = await makePdf(rows, workspaceName, input.from.slice(0, 10), input.to.slice(0, 10));
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="daybook-${new Date().toISOString().slice(0, 10)}.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  }
  const headers = ["Date", "Daybook", "Flow", "Amount", "Payment mode", "Category", "Party", "Remarks", "Created by"];
  const body = [
    headers.map(csvCell).join(","),
    ...rows.map((row) => [
      new Date(row.transaction_at as string).toISOString(),
      row.book_name, row.type, row.amount, row.payment_mode, row.category, row.party, row.remarks, row.created_by,
    ].map(csvCell).join(",")),
  ].join("\r\n");
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="daybook-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}

async function teamMembers(request: Request): Promise<Response> {
  const user = await requireTenantUser(request);
  assertRole(user, ["OWNER", "ADMIN"]);
  return withTransaction(user.tenantId, async (client) => {
    const members = await client.query(
      `SELECT u.id, u.full_name, u.email, u.phone, m.role, m.status, m.joined_at,
         COALESCE(json_agg(json_build_object('book_id', bp.book_id, 'access_level', bp.access_level))
           FILTER (WHERE bp.book_id IS NOT NULL), '[]'::json) AS book_permissions
       FROM tenant_memberships m JOIN users u ON u.id = m.user_id
       LEFT JOIN book_permissions bp ON bp.user_id = u.id AND bp.tenant_id = m.tenant_id
       WHERE m.tenant_id = $1 GROUP BY u.id, m.role, m.status, m.joined_at ORDER BY u.full_name`,
      [user.tenantId],
    );
    return success({ data: members.rows });
  });
}

async function createInvite(request: Request): Promise<Response> {
  const user = await requireTenantUser(request);
  assertRole(user, ["OWNER", "ADMIN"]);
  const input = z.object({
    email: z.string().email().optional(),
    phone: z.string().min(7).max(30).optional(),
    role: z.enum(["ADMIN", "STAFF"]).default("STAFF"),
    default_book_access: z.enum(["VIEW_ONLY", "ADD_ONLY", "FULL_EDIT"]).default("ADD_ONLY"),
    book_ids: z.array(z.string().uuid()).default([]),
    expires_in_days: z.number().int().min(1).max(30).default(7),
    requires_approval: z.boolean().default(false),
  }).refine((value) => value.email || value.phone, "Provide an email or phone number.")
    .parse(await bodyJson(request));
  const code = randomBytes(24).toString("base64url");
  const invitation = await withTransaction(user.tenantId, async (client) => {
    const seats = await client.query(
      `SELECT p.max_users, p.code,
        ((SELECT COUNT(*) FROM tenant_memberships m WHERE m.tenant_id=s.tenant_id AND m.status IN ('ACTIVE','INVITED'))
        + (SELECT COUNT(*) FROM invitations i WHERE i.tenant_id=s.tenant_id AND i.expires_at>NOW() AND i.uses_count<i.max_uses))::int AS used
       FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id
       WHERE s.tenant_id = $1`,
      [user.tenantId],
    );
    const limit = seats.rows[0] as { max_users: number; code: string; used: number } | undefined;
    if (limit && limit.used >= limit.max_users) {
      throw new AuthError("PLAN_LIMIT_EXCEEDED", `Your ${limit.code} plan has reached its team member limit.`, 403);
    }
    const assigned = await client.query(
      "SELECT id FROM books WHERE tenant_id=$1 AND id=ANY($2::uuid[])",
      [user.tenantId, input.book_ids],
    );
    if (assigned.rows.length !== input.book_ids.length) {
      throw Object.assign(new Error("One or more assigned daybooks do not belong to this workspace."), { status: 400 });
    }
    const created = await client.query(
      `INSERT INTO invitations (tenant_id, invite_code, invitee_email, invitee_phone, assigned_role,
        default_book_access, assigned_book_ids, requires_approval, expires_at, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW() + ($9 || ' days')::interval,$10)
       RETURNING id, invite_code, expires_at, assigned_role`,
      [user.tenantId, code, input.email ?? null, input.phone ?? null, input.role, input.default_book_access, input.book_ids, input.requires_approval, input.expires_in_days, user.userId],
    );
    return created.rows[0];
  });
  return success({ ...invitation, invite_url: `${process.env.APP_URL ?? new URL(request.url).origin}/invite/${code}` }, 201);
}

async function acceptInvite(request: Request): Promise<Response> {
  const claims = await requireUser(request);
  const { code } = await bodyJson(request);
  const inviteCode = z.string().min(20).max(80).parse(code);
  const invite = await withTransaction(null, async (client) => {
    return client.query(
      `SELECT id, tenant_id, assigned_role, default_book_access, assigned_book_ids, invitee_email,
              invitee_phone, requires_approval
       FROM invitations WHERE invite_code = $1 AND expires_at > NOW() AND uses_count < max_uses`,
      [inviteCode],
    );
  }, claims.userId, inviteCode);
  if (!invite.rows[0]) throw new AuthError("INVITE_INVALID", "This invite link has expired or is no longer available.", 404);
  const item = invite.rows[0] as {
    id: string; tenant_id: string; assigned_role: string; default_book_access: string;
    assigned_book_ids: string[]; invitee_email: string | null; invitee_phone: string | null; requires_approval: boolean;
  };
  const account = await withTransaction(null, async (client) => {
    return client.query("SELECT email, phone FROM users WHERE id = $1", [claims.userId]);
  }, claims.userId);
  const accountInfo = account.rows[0] as { email: string | null; phone: string | null } | undefined;
  if (
    (item.invitee_email && item.invitee_email.toLowerCase() !== accountInfo?.email?.toLowerCase()) ||
    (item.invitee_phone && item.invitee_phone !== accountInfo?.phone)
  ) {
    throw new AuthError("INVITE_IDENTITY_MISMATCH", "Sign in with the email or phone address that received this invite.", 403);
  }
  await withTransaction(item.tenant_id, async (client) => {
    const membership = await client.query(
      `SELECT status FROM tenant_memberships WHERE tenant_id=$1 AND user_id=$2`,
      [item.tenant_id, claims.userId],
    );
    if (!membership.rows[0] || membership.rows[0].status === "DISABLED") {
      const limits = await client.query(
        `SELECT p.max_users,
          (SELECT COUNT(*) FROM tenant_memberships m
           WHERE m.tenant_id=s.tenant_id AND m.status IN ('ACTIVE','INVITED'))::int AS used
         FROM subscriptions s JOIN subscription_plans p ON p.id=s.plan_id
         WHERE s.tenant_id=$1`,
        [item.tenant_id],
      );
      const quota = limits.rows[0] as { max_users: number; used: number } | undefined;
      if (quota && quota.used >= quota.max_users) {
        throw new AuthError("PLAN_LIMIT_EXCEEDED", "This workspace has reached its team member limit.", 403);
      }
    }
    await client.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, role, status, invited_by)
       VALUES ($1, $2, $3, $4, (SELECT created_by FROM invitations WHERE id = $5))
       ON CONFLICT (tenant_id, user_id) DO UPDATE SET role = EXCLUDED.role, status = EXCLUDED.status`,
      [item.tenant_id, claims.userId, item.assigned_role, item.requires_approval ? "INVITED" : "ACTIVE", item.id],
    );
    for (const bookId of item.assigned_book_ids) {
      await client.query(
        `INSERT INTO book_permissions (tenant_id, book_id, user_id, access_level)
         VALUES ($1,$2,$3,$4) ON CONFLICT (book_id,user_id) DO UPDATE SET access_level = EXCLUDED.access_level`,
        [item.tenant_id, bookId, claims.userId, item.default_book_access],
      );
    }
    await client.query("UPDATE invitations SET uses_count = uses_count + 1 WHERE id = $1", [item.id]);
  });
  return success({ accepted: !item.requires_approval, status: item.requires_approval ? "PENDING_APPROVAL" : "ACTIVE" });
}

async function setPermissions(request: Request, targetUserId: string): Promise<Response> {
  const user = await requireTenantUser(request);
  assertRole(user, ["OWNER", "ADMIN"]);
  const { permissions, role } = z.object({
    role: z.enum(["ADMIN", "STAFF"]).optional(),
    permissions: z.array(z.object({
      book_id: z.string().uuid(),
      access_level: z.enum(["VIEW_ONLY", "ADD_ONLY", "FULL_EDIT"]),
    })).default([]),
  }).parse(await bodyJson(request));
  await withTransaction(user.tenantId, async (client) => {
    const membership = await client.query(
      "SELECT role FROM tenant_memberships WHERE tenant_id = $1 AND user_id = $2 AND status = 'ACTIVE'",
      [user.tenantId, targetUserId],
    );
    if (!membership.rows[0]) throw new AuthError("MEMBER_NOT_FOUND", "Team member not found.", 404);
    if (membership.rows[0].role === "OWNER") throw new AuthError("OWNER_PROTECTED", "The workspace owner cannot be modified.", 403);
    const assigned = await client.query(
      "SELECT id FROM books WHERE tenant_id=$1 AND id=ANY($2::uuid[])",
      [user.tenantId, permissions.map((permission) => permission.book_id)],
    );
    if (assigned.rows.length !== new Set(permissions.map((permission) => permission.book_id)).size) {
      throw Object.assign(new Error("One or more assigned daybooks do not belong to this workspace."), { status: 400 });
    }
    if (role) await client.query("UPDATE tenant_memberships SET role = $3 WHERE tenant_id = $1 AND user_id = $2", [user.tenantId, targetUserId, role]);
    await client.query("DELETE FROM book_permissions WHERE tenant_id=$1 AND user_id=$2", [user.tenantId, targetUserId]);
    for (const item of permissions) {
      await client.query(
        `INSERT INTO book_permissions (tenant_id, book_id, user_id, access_level)
         VALUES ($1,$2,$3,$4) ON CONFLICT (book_id,user_id) DO UPDATE SET access_level = EXCLUDED.access_level`,
        [user.tenantId, item.book_id, targetUserId, item.access_level],
      );
    }
  });
  return success({ updated: true });
}

async function removeMember(request: Request, targetUserId: string): Promise<Response> {
  const user = await requireTenantUser(request);
  assertRole(user, ["OWNER", "ADMIN"]);
  await withTransaction(user.tenantId, async (client) => {
    const result = await client.query(
      `UPDATE tenant_memberships SET status = 'DISABLED'
       WHERE tenant_id = $1 AND user_id = $2 AND role <> 'OWNER' RETURNING user_id`,
      [user.tenantId, targetUserId],
    );
    if (!result.rows[0]) throw new AuthError("MEMBER_NOT_FOUND", "Team member not found or protected.", 404);
    await client.query("DELETE FROM book_permissions WHERE tenant_id = $1 AND user_id = $2", [user.tenantId, targetUserId]);
  });
  return new NextResponse(null, { status: 204 });
}

async function approveMember(request: Request, targetUserId: string): Promise<Response> {
  const user = await requireTenantUser(request);
  assertRole(user, ["OWNER", "ADMIN"]);
  await withTransaction(user.tenantId, async (client) => {
    const target = await client.query(
      "SELECT status FROM tenant_memberships WHERE tenant_id=$1 AND user_id=$2",
      [user.tenantId, targetUserId],
    );
    if (!target.rows[0] || target.rows[0].status !== "INVITED") {
      throw new AuthError("PENDING_MEMBER_NOT_FOUND", "No pending invitation request was found.", 404);
    }
    const quota = await client.query(
      `SELECT p.max_users,
        (SELECT COUNT(*) FROM tenant_memberships m WHERE m.tenant_id=s.tenant_id AND m.status='ACTIVE')::int AS active_users
       FROM subscriptions s JOIN subscription_plans p ON p.id=s.plan_id
       WHERE s.tenant_id=$1`,
      [user.tenantId],
    );
    const limit = quota.rows[0] as { max_users: number; active_users: number } | undefined;
    if (limit && limit.active_users >= limit.max_users) {
      throw new AuthError("PLAN_LIMIT_EXCEEDED", "The current plan has no available team seats.", 403);
    }
    const result = await client.query(
      `UPDATE tenant_memberships SET status = 'ACTIVE', joined_at = NOW()
       WHERE tenant_id = $1 AND user_id = $2 AND status = 'INVITED' RETURNING user_id`,
      [user.tenantId, targetUserId],
    );
    if (!result.rows[0]) throw new AuthError("PENDING_MEMBER_NOT_FOUND", "No pending invitation request was found.", 404);
  });
  return success({ approved: true });
}

async function billingPlans(): Promise<Response> {
  const plans = await query(
    `SELECT code, name, price_monthly::text, price_yearly::text, max_users, max_books, features
     FROM subscription_plans WHERE is_active = TRUE ORDER BY price_monthly`,
  );
  return success({ data: plans.rows });
}

const razorpayPlanEnvironment: Record<string, Partial<Record<"monthly" | "yearly", string>>> = {
  STARTER: { monthly: "RAZORPAY_PLAN_STARTER_MONTHLY", yearly: "RAZORPAY_PLAN_STARTER_YEARLY" },
  PRO: { monthly: "RAZORPAY_PLAN_PRO_MONTHLY", yearly: "RAZORPAY_PLAN_PRO_YEARLY" },
};

function minorUnits(amount: string): number {
  const value = cents(amount);
  if (value <= 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new AuthError("INVALID_PLAN_PRICE", "The selected plan price is not supported for checkout.", 400);
  }
  return Number(value);
}

async function billingCheckout(request: Request): Promise<Response> {
  const user = await requireTenantUser(request);
  assertRole(user, ["OWNER", "INDIVIDUAL"]);
  const input = validate(z.object({
    plan_code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{2,32}$/),
    billing_cycle: z.enum(["monthly", "yearly"]).default("monthly"),
  }), await bodyJson(request));
  const planEnvironmentName = razorpayPlanEnvironment[input.plan_code]?.[input.billing_cycle];
  if (!planEnvironmentName) {
    throw new AuthError("RAZORPAY_PLAN_NOT_CONFIGURED", "Razorpay checkout is not available for this plan.", 400);
  }
  const razorpayPlanId = process.env[planEnvironmentName];
  if (!razorpayPlanId || !/^plan_[A-Za-z0-9]+$/.test(razorpayPlanId)) {
    throw new AuthError(
      "RAZORPAY_PLAN_NOT_CONFIGURED",
      `Set ${planEnvironmentName} to the matching plan ID from Razorpay.`,
      503,
    );
  }

  const checkout = await withTransaction(user.tenantId, async (client) => {
    const currentResult = await client.query(
      `SELECT s.provider, s.provider_subscription_id, s.status, p.code AS plan_code, t.currency
       FROM subscriptions s
       JOIN subscription_plans p ON p.id = s.plan_id
       JOIN tenants t ON t.id = s.tenant_id
       WHERE s.tenant_id = $1
       FOR UPDATE OF s`,
      [user.tenantId],
    );
    const current = currentResult.rows[0] as {
      provider: string | null;
      provider_subscription_id: string | null;
      status: string;
      plan_code: string;
      currency: string;
    } | undefined;
    if (!current) throw new AuthError("SUBSCRIPTION_NOT_FOUND", "Workspace subscription was not found.", 404);
    if (current.provider_subscription_id && !["CANCELED", "EXPIRED"].includes(current.status)) {
      throw new AuthError("CHECKOUT_ALREADY_PENDING", "A Razorpay subscription is already linked to this workspace.", 409);
    }
    if (current.plan_code !== "FREE" && !["CANCELED", "EXPIRED"].includes(current.status)) {
      throw new AuthError(
        "PLAN_CHANGE_UNAVAILABLE",
        "Cancel the current paid subscription before starting another plan.",
        409,
      );
    }

    const planResult = await client.query(
      `SELECT id, code, price_monthly::text, price_yearly::text
       FROM subscription_plans WHERE code = $1 AND is_active = TRUE`,
      [input.plan_code],
    );
    const plan = planResult.rows[0] as {
      id: string;
      code: string;
      price_monthly: string;
      price_yearly: string;
    } | undefined;
    if (!plan) throw new AuthError("PLAN_NOT_FOUND", "The selected plan is unavailable.", 404);
    const amount = input.billing_cycle === "monthly" ? plan.price_monthly : plan.price_yearly;
    const expectedAmount = minorUnits(amount);
    const providerPlan = await razorpayRequest(
      `/plans/${encodeURIComponent(razorpayPlanId)}`,
      razorpayPlanSchema,
    );
    const expectedPeriod = input.billing_cycle === "monthly" ? "monthly" : "yearly";
    if (
      providerPlan.period !== expectedPeriod ||
      providerPlan.interval !== 1 ||
      providerPlan.item.amount !== expectedAmount ||
      providerPlan.item.currency !== current.currency
    ) {
      throw new AuthError(
        "RAZORPAY_PLAN_MISMATCH",
        `The configured Razorpay plan must match ${plan.code}, ${expectedPeriod} billing, ${amount} ${current.currency}.`,
        503,
      );
    }

    const providerSubscription = await razorpayRequest(
      "/subscriptions",
      razorpaySubscriptionSchema,
      {
        method: "POST",
        body: {
          plan_id: providerPlan.id,
          quantity: 1,
          total_count: 100,
          customer_notify: true,
          expire_by: Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60,
          notes: {
            tenant_id: user.tenantId,
            plan_code: plan.code,
            billing_cycle: input.billing_cycle,
          },
        },
      },
    );
    await client.query(
      `UPDATE subscriptions
       SET provider = 'RAZORPAY', provider_subscription_id = $2,
           cancel_at_period_end = FALSE, updated_at = NOW()
       WHERE tenant_id = $1`,
      [user.tenantId, providerSubscription.id],
    );
    return { checkout_url: providerSubscription.short_url };
  });
  return success(checkout);
}

async function cancelBilling(request: Request): Promise<Response> {
  const user = await requireTenantUser(request);
  assertRole(user, ["OWNER", "INDIVIDUAL"]);
  const result = await withTransaction(user.tenantId, async (client) => {
    const subscriptionResult = await client.query(
      `SELECT provider, provider_subscription_id, status, cancel_at_period_end
       FROM subscriptions WHERE tenant_id = $1 FOR UPDATE`,
      [user.tenantId],
    );
    const subscription = subscriptionResult.rows[0] as {
      provider: string | null;
      provider_subscription_id: string | null;
      status: string;
      cancel_at_period_end: boolean;
    } | undefined;
    if (!subscription?.provider_subscription_id || subscription.provider !== "RAZORPAY") {
      throw new AuthError("SUBSCRIPTION_NOT_CANCELLABLE", "There is no active Razorpay subscription to cancel.", 409);
    }
    if (subscription.cancel_at_period_end) return { cancel_at_period_end: true };
    if (!["ACTIVE", "TRIALING", "PAST_DUE"].includes(subscription.status)) {
      throw new AuthError("SUBSCRIPTION_NOT_CANCELLABLE", "This subscription cannot be canceled.", 409);
    }
    await razorpayRequest(
      `/subscriptions/${encodeURIComponent(subscription.provider_subscription_id)}/cancel`,
      z.object({ id: z.string(), status: z.string() }),
      { method: "POST", body: { cancel_at_cycle_end: true } },
    );
    await client.query(
      `UPDATE subscriptions SET cancel_at_period_end = TRUE, updated_at = NOW()
       WHERE tenant_id = $1`,
      [user.tenantId],
    );
    return { cancel_at_period_end: true };
  });
  return success(result);
}

const razorpayWebhookSchema = z.object({
  event: z.string(),
  payload: z.object({
    subscription: z.object({
      entity: z.object({
        id: z.string(),
        notes: z.record(z.string(), z.unknown()).optional(),
        current_start: z.number().nullable().optional(),
        current_end: z.number().nullable().optional(),
      }).passthrough(),
    }).optional(),
  }).passthrough().optional(),
}).passthrough();

function webhookDate(seconds: number | null | undefined): Date | null {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return null;
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? null : date;
}

async function razorpayWebhook(request: Request): Promise<Response> {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) {
    throw new AuthError("RAZORPAY_WEBHOOK_NOT_CONFIGURED", "Set RAZORPAY_WEBHOOK_SECRET on the server.", 503);
  }
  const rawBody = await request.text();
  if (!validRazorpayWebhookSignature(rawBody, request.headers.get("x-razorpay-signature"), secret)) {
    throw new AuthError("INVALID_WEBHOOK_SIGNATURE", "Razorpay webhook signature is invalid.", 401);
  }
  const eventId = request.headers.get("x-razorpay-event-id");
  if (!eventId || eventId.length > 128) {
    throw new AuthError("INVALID_WEBHOOK_EVENT", "Razorpay event ID is missing or invalid.", 400);
  }
  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    throw new AuthError("INVALID_WEBHOOK_EVENT", "Razorpay webhook body is not valid JSON.", 400);
  }
  const parsed = razorpayWebhookSchema.safeParse(payload);
  if (!parsed.success) throw new AuthError("INVALID_WEBHOOK_EVENT", "Razorpay webhook payload is invalid.", 400);
  const event = parsed.data;
  const subscriptionEntity = event.payload?.subscription?.entity;
  const result = await withAdminTransaction(async (client) => {
    const insertedEvent = await client.query(
      `INSERT INTO billing_webhook_events (provider, event_id, event_type, payload)
       VALUES ('RAZORPAY', $1, $2, $3::jsonb)
       ON CONFLICT (provider, event_id) DO NOTHING
       RETURNING id`,
      [eventId, event.event, rawBody],
    );
    if (!insertedEvent.rows[0]) return { duplicate: true };

    const handledEvents = new Set([
      "subscription.activated",
      "subscription.charged",
      "subscription.halted",
      "subscription.paused",
      "subscription.resumed",
      "subscription.cancelled",
      "subscription.completed",
      "subscription.expired",
    ]);
    if (!handledEvents.has(event.event)) return { duplicate: false };
    if (!subscriptionEntity) throw new Error("Razorpay subscription event did not include a subscription entity.");

    const localResult = await client.query(
      `SELECT s.tenant_id
       FROM subscriptions s
       WHERE s.provider = 'RAZORPAY' AND s.provider_subscription_id = $1
       FOR UPDATE`,
      [subscriptionEntity.id],
    );
    const local = localResult.rows[0] as { tenant_id: string } | undefined;
    if (!local) throw new Error("Razorpay subscription is not linked to a Daybook workspace.");
    const noteTenantId = subscriptionEntity.notes?.tenant_id;
    if (typeof noteTenantId === "string" && noteTenantId !== local.tenant_id) {
      throw new Error("Razorpay subscription tenant does not match the linked workspace.");
    }

    const currentStart = webhookDate(subscriptionEntity.current_start);
    const currentEnd = webhookDate(subscriptionEntity.current_end);
    if (event.event === "subscription.activated" || event.event === "subscription.charged") {
      const planCode = subscriptionEntity.notes?.plan_code;
      if (typeof planCode !== "string") throw new Error("Razorpay subscription is missing its Daybook plan code.");
      const plan = await client.query("SELECT id FROM subscription_plans WHERE code = $1", [planCode]);
      if (!plan.rows[0]) throw new Error("Razorpay subscription references an unknown Daybook plan.");
      await client.query(
        `UPDATE subscriptions
         SET plan_id = $2, status = 'ACTIVE',
             current_period_start = COALESCE($3, current_period_start),
             current_period_end = COALESCE($4, current_period_end),
             cancel_at_period_end = FALSE, updated_at = NOW()
         WHERE provider = 'RAZORPAY' AND provider_subscription_id = $1`,
        [subscriptionEntity.id, plan.rows[0].id, currentStart, currentEnd],
      );
    } else if (event.event === "subscription.halted" || event.event === "subscription.paused") {
      await client.query(
        `UPDATE subscriptions SET status = 'PAST_DUE', updated_at = NOW()
         WHERE provider = 'RAZORPAY' AND provider_subscription_id = $1`,
        [subscriptionEntity.id],
      );
    } else if (event.event === "subscription.resumed") {
      await client.query(
        `UPDATE subscriptions SET status = 'ACTIVE', updated_at = NOW()
         WHERE provider = 'RAZORPAY' AND provider_subscription_id = $1`,
        [subscriptionEntity.id],
      );
    } else {
      const freePlan = await client.query("SELECT id FROM subscription_plans WHERE code = 'FREE'");
      if (!freePlan.rows[0]) throw new Error("The FREE subscription plan has not been seeded.");
      await client.query(
        `UPDATE subscriptions
         SET plan_id = $2, status = $3,
             current_period_end = COALESCE($4, current_period_end),
             cancel_at_period_end = FALSE, updated_at = NOW()
         WHERE provider = 'RAZORPAY' AND provider_subscription_id = $1`,
        [
          subscriptionEntity.id,
          freePlan.rows[0].id,
          event.event === "subscription.cancelled" ? "CANCELED" : "EXPIRED",
          currentEnd,
        ],
      );
    }
    return { duplicate: false };
  });
  return success({ received: true, duplicate: result.duplicate });
}

async function subscription(request: Request): Promise<Response> {
  const user = await requireTenantUser(request);
  assertRole(user, ["OWNER", "ADMIN", "INDIVIDUAL"]);
  return withTransaction(user.tenantId, async (client) => {
    const result = await client.query(
      `SELECT p.code AS plan_code, p.name AS plan_name, p.price_monthly::text, p.price_yearly::text,
        p.max_users, p.max_books, p.features, s.status, s.current_period_start, s.current_period_end,
        s.cancel_at_period_end,
        (s.provider = 'RAZORPAY' AND s.provider_subscription_id IS NOT NULL
          AND s.status IN ('ACTIVE', 'TRIALING', 'PAST_DUE')) AS can_cancel,
        (SELECT COUNT(*) FROM books b WHERE b.tenant_id = s.tenant_id AND b.is_archived = FALSE)::int AS books_used,
        (SELECT COUNT(*) FROM tenant_memberships m WHERE m.tenant_id = s.tenant_id AND m.status = 'ACTIVE')::int AS users_used
       FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id WHERE s.tenant_id = $1`,
      [user.tenantId],
    );
    return success(result.rows[0] ?? null);
  });
}

async function auditLogs(request: Request, bookId: string): Promise<Response> {
  const user = await requireTenantUser(request);
  assertRole(user, ["OWNER", "ADMIN", "INDIVIDUAL"]);
  return withTransaction(user.tenantId, async (client) => {
    const level = await bookPermission(client, user, bookId);
    if (!["OWNER", "ADMIN", "INDIVIDUAL", "FULL_EDIT"].includes(level)) {
      throw new AuthError("AUDIT_ACCESS_DENIED", "You cannot view audit history for this daybook.", 403);
    }
    const params = new URL(request.url).searchParams;
    const page = Math.max(1, Number(params.get("page") ?? 1) || 1);
    const rows = await client.query(
      `SELECT a.id, a.entity_type, a.entity_id, a.action, a.old_values, a.new_values, a.created_at,
              u.id AS user_id, u.full_name AS performed_by
       FROM audit_logs a JOIN users u ON u.id = a.performed_by
       WHERE a.tenant_id = $1 AND a.entity_type = 'TRANSACTION'
         AND EXISTS (SELECT 1 FROM transactions t WHERE t.id = a.entity_id AND t.book_id = $2)
         AND a.created_at >= NOW() - (
           COALESCE((SELECT (p.features->>'audit_history_days')::int FROM subscriptions s
             JOIN subscription_plans p ON p.id=s.plan_id WHERE s.tenant_id=$1),30)::text || ' days'
         )::interval
         AND ($3::uuid IS NULL OR a.entity_id = $3)
         AND ($4::text IS NULL OR a.action = $4)
       ORDER BY a.created_at DESC LIMIT 50 OFFSET $5`,
      [user.tenantId, bookId, params.get("entity_id"), params.get("action"), (page - 1) * 50],
    );
    return success({ data: rows.rows, page, page_size: 50 });
  });
}

async function workspaceSettings(request: Request, method: string): Promise<Response> {
  const user = await requireTenantUser(request);
  if (method === "GET") {
    return withTransaction(user.tenantId, async (client) => {
      const result = await client.query(
        `SELECT t.id, t.name, t.type, t.currency, t.logo_url, t.status, t.created_at,
                m.role, owner.full_name AS owner_name, owner.email AS owner_email
         FROM tenants t JOIN tenant_memberships m ON m.tenant_id = t.id AND m.user_id = $2
         LEFT JOIN users owner ON owner.id = (
           SELECT owner_membership.user_id FROM tenant_memberships owner_membership
           WHERE owner_membership.tenant_id = t.id AND owner_membership.role IN ('OWNER','INDIVIDUAL')
           ORDER BY owner_membership.created_at LIMIT 1
         )
         WHERE t.id = $1`,
        [user.tenantId, user.userId],
      );
      return success(result.rows[0] ?? null);
    });
  }
  assertRole(user, ["OWNER", "ADMIN", "INDIVIDUAL"]);
  const input = z.object({
    name: z.string().trim().min(2).max(160).optional(),
    currency: z.string().length(3).optional(),
    logo_url: z.string().url().nullable().optional(),
  }).parse(await bodyJson(request));
  const updated = await withTransaction(user.tenantId, async (client) => {
    const result = await client.query(
      `UPDATE tenants SET name = COALESCE($2, name), currency = COALESCE($3, currency),
        logo_url = CASE WHEN $4::boolean THEN $5 ELSE logo_url END, updated_at = NOW()
       WHERE id = $1 RETURNING id, name, type, currency, logo_url, status`,
      [user.tenantId, input.name ?? null, input.currency?.toUpperCase() ?? null, input.logo_url !== undefined, input.logo_url ?? null],
    );
    return result.rows[0];
  });
  return success(updated);
}

async function requireSuperAdmin(request: Request): Promise<{ userId: string }> {
  const claims = await requireUser(request);
  if (!claims.isSuperAdmin) throw new AuthError("FORBIDDEN", "Super Admin access is required.", 403);
  if (!process.env.DATABASE_ADMIN_URL) {
    throw new AuthError("ADMIN_DATABASE_REQUIRED", "Configure DATABASE_ADMIN_URL for platform administration.", 503);
  }
  const [role, result] = await Promise.all([
    queryAdmin("SELECT rolbypassrls FROM pg_roles WHERE rolname=current_user"),
    queryAdmin("SELECT id FROM users WHERE id = $1 AND is_super_admin = TRUE AND is_active = TRUE", [claims.userId]),
  ]);
  if (!(role.rows[0] as { rolbypassrls: boolean } | undefined)?.rolbypassrls) {
    throw new AuthError("ADMIN_DATABASE_REQUIRED", "DATABASE_ADMIN_URL must use a dedicated BYPASSRLS role.", 503);
  }
  if (!result.rows[0]) throw new AuthError("FORBIDDEN", "Super Admin access is no longer active.", 403);
  return { userId: claims.userId };
}

async function adminOverview(request: Request): Promise<Response> {
  const admin = await requireSuperAdmin(request);
  const [tenants, users, transactions, mrr] = await Promise.all([
    queryAdmin(`SELECT COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE type='ORGANIZATION')::int AS organizations,
      COUNT(*) FILTER (WHERE type='INDIVIDUAL')::int AS individuals,
      COUNT(*) FILTER (WHERE status='ACTIVE')::int AS active,
      COUNT(*) FILTER (WHERE status='SUSPENDED')::int AS suspended FROM tenants`),
    queryAdmin(`SELECT COUNT(*)::int AS total FROM users WHERE is_active = TRUE`),
    queryAdmin(`SELECT COUNT(*)::int AS total FROM transactions WHERE deleted_at IS NULL AND transaction_at >= date_trunc('day', NOW())`),
    queryAdmin(`SELECT COALESCE(SUM(p.price_monthly), 0)::text AS monthly_recurring_revenue
      FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id
      WHERE s.status IN ('ACTIVE','TRIALING')`),
  ]);
  return success({
    tenants: tenants.rows[0],
    active_users: (users.rows[0] as { total: number }).total,
    transactions_today: (transactions.rows[0] as { total: number }).total,
    monthly_recurring_revenue: (mrr.rows[0] as { monthly_recurring_revenue: string }).monthly_recurring_revenue,
    requested_by: admin.userId,
  });
}

async function adminTenants(request: Request, tenantId?: string): Promise<Response> {
  const admin = await requireSuperAdmin(request);
  if (request.method === "GET") {
    const search = new URL(request.url).searchParams.get("q");
    const result = tenantId
      ? await queryAdmin(
          `SELECT t.id, t.name, t.type, t.status, t.currency, t.created_at, p.code AS plan_code,
             workspace_owner.owner_name, workspace_owner.owner_email,
             (SELECT COUNT(*)::int FROM tenant_memberships m WHERE m.tenant_id=t.id AND m.status='ACTIVE') AS active_users,
             (SELECT COUNT(*)::int FROM books b WHERE b.tenant_id=t.id AND b.is_archived=FALSE) AS active_books
           FROM tenants t LEFT JOIN subscriptions s ON s.tenant_id=t.id LEFT JOIN subscription_plans p ON p.id=s.plan_id
           LEFT JOIN LATERAL (
             SELECT u.full_name AS owner_name, u.email AS owner_email
             FROM tenant_memberships m JOIN users u ON u.id=m.user_id
             WHERE m.tenant_id=t.id AND m.role IN ('OWNER','INDIVIDUAL')
             ORDER BY CASE WHEN m.status='ACTIVE' THEN 0 ELSE 1 END,
                      CASE WHEN m.role='OWNER' THEN 0 ELSE 1 END, m.created_at
             LIMIT 1
           ) workspace_owner ON TRUE
           WHERE t.id=$1`,
          [tenantId],
        )
      : await queryAdmin(
          `SELECT t.id, t.name, t.type, t.status, t.currency, t.created_at, p.code AS plan_code,
             workspace_owner.owner_name, workspace_owner.owner_email,
             (SELECT COUNT(*)::int FROM tenant_memberships m WHERE m.tenant_id=t.id AND m.status='ACTIVE') AS active_users,
             (SELECT COUNT(*)::int FROM books b WHERE b.tenant_id=t.id AND b.is_archived=FALSE) AS active_books
           FROM tenants t LEFT JOIN subscriptions s ON s.tenant_id=t.id LEFT JOIN subscription_plans p ON p.id=s.plan_id
           LEFT JOIN LATERAL (
             SELECT u.full_name AS owner_name, u.email AS owner_email
             FROM tenant_memberships m JOIN users u ON u.id=m.user_id
             WHERE m.tenant_id=t.id AND m.role IN ('OWNER','INDIVIDUAL')
             ORDER BY CASE WHEN m.status='ACTIVE' THEN 0 ELSE 1 END,
                      CASE WHEN m.role='OWNER' THEN 0 ELSE 1 END, m.created_at
             LIMIT 1
           ) workspace_owner ON TRUE
           WHERE ($1::text IS NULL OR t.name ILIKE '%' || $1 || '%')
           ORDER BY t.created_at DESC LIMIT 100`,
          [search],
        );
    if (tenantId && !result.rows[0]) throw new AuthError("TENANT_NOT_FOUND", "Workspace not found.", 404);
    return success(tenantId ? result.rows[0] : { data: result.rows });
  }
  if (!tenantId) throw new AuthError("TENANT_ID_REQUIRED", "A workspace ID is required.", 400);
  const input = z.object({
    status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
    plan_code: z.string().min(2).max(32).optional(),
  }).parse(await bodyJson(request));
  const old = await queryAdmin(
    `SELECT t.status, s.plan_id FROM tenants t LEFT JOIN subscriptions s ON s.tenant_id=t.id WHERE t.id=$1`,
    [tenantId],
  );
  if (!old.rows[0]) throw new AuthError("TENANT_NOT_FOUND", "Workspace not found.", 404);
  if (input.status) await queryAdmin("UPDATE tenants SET status=$2, updated_at=NOW() WHERE id=$1", [tenantId, input.status]);
  if (input.plan_code) {
    const plan = await queryAdmin("SELECT id FROM subscription_plans WHERE code=$1 AND is_active=TRUE", [input.plan_code]);
    if (!plan.rows[0]) throw new AuthError("PLAN_NOT_FOUND", "Active plan not found.", 404);
    await queryAdmin(
      `INSERT INTO subscriptions (tenant_id, plan_id, status) VALUES ($1,$2,'ACTIVE')
       ON CONFLICT (tenant_id) DO UPDATE SET plan_id=EXCLUDED.plan_id, status='ACTIVE', updated_at=NOW()`,
      [tenantId, plan.rows[0].id],
    );
  }
  await queryAdmin(
    `INSERT INTO platform_audit_logs (performed_by, action, entity_type, entity_id, old_values, new_values)
     VALUES ($1,$2,'TENANT',$3,$4::jsonb,$5::jsonb)`,
    [admin.userId, input.status ? "UPDATE_TENANT_STATUS" : "OVERRIDE_TENANT_PLAN", tenantId, JSON.stringify(old.rows[0]), JSON.stringify(input)],
  );
  return success({ updated: true });
}

async function adminPlans(request: Request, planId?: string): Promise<Response> {
  const admin = await requireSuperAdmin(request);
  if (request.method === "GET") {
    const result = await queryAdmin(
      `SELECT id, code, name, price_monthly::text, price_yearly::text, max_users, max_books, features, is_active
       FROM subscription_plans ORDER BY price_monthly, name`,
    );
    return success({ data: result.rows });
  }
  const input = z.object({
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{2,32}$/).optional(),
    name: z.string().trim().min(2).max(80).optional(),
    price_monthly: z.string().regex(/^\d{1,8}(\.\d{1,2})?$/).optional(),
    price_yearly: z.string().regex(/^\d{1,8}(\.\d{1,2})?$/).optional(),
    max_users: z.number().int().min(1).optional(),
    max_books: z.number().int().min(1).optional(),
    features: z.record(z.string(), z.union([z.boolean(), z.number(), z.string()])).optional(),
    is_active: z.boolean().optional(),
  }).parse(await bodyJson(request));
  let result;
  if (planId) {
    result = await queryAdmin(
      `UPDATE subscription_plans SET
        code=COALESCE($2,code), name=COALESCE($3,name), price_monthly=COALESCE($4,price_monthly),
        price_yearly=COALESCE($5,price_yearly), max_users=COALESCE($6,max_users),
        max_books=COALESCE($7,max_books), features=COALESCE($8,features), is_active=COALESCE($9,is_active)
       WHERE id=$1 RETURNING id, code, name, price_monthly::text, price_yearly::text, max_users, max_books, features, is_active`,
      [planId,input.code ?? null,input.name ?? null,input.price_monthly ?? null,input.price_yearly ?? null,input.max_users ?? null,input.max_books ?? null,input.features ? JSON.stringify(input.features) : null,input.is_active ?? null],
    );
    if (!result.rows[0]) throw new AuthError("PLAN_NOT_FOUND", "Plan not found.", 404);
  } else {
    if (!input.code || !input.name) throw Object.assign(new Error("Plan code and name are required."), { status: 400 });
    result = await queryAdmin(
      `INSERT INTO subscription_plans (code,name,price_monthly,price_yearly,max_users,max_books,features)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
       RETURNING id, code, name, price_monthly::text, price_yearly::text, max_users, max_books, features, is_active`,
      [input.code,input.name,input.price_monthly ?? "0",input.price_yearly ?? "0",input.max_users ?? 1,input.max_books ?? 2,JSON.stringify(input.features ?? {})],
    );
  }
  await queryAdmin(
    `INSERT INTO platform_audit_logs (performed_by, action, entity_type, entity_id, new_values)
     VALUES ($1,$2,'SUBSCRIPTION_PLAN',$3,$4::jsonb)`,
    [admin.userId, planId ? "UPDATE_PLAN" : "CREATE_PLAN", result.rows[0].id, JSON.stringify(result.rows[0])],
  );
  return success(result.rows[0], planId ? 200 : 201);
}

async function dispatch(request: Request, context: RouteContext): Promise<Response> {
  const { path } = await context.params;
  const parts = path ?? [];
  const method = request.method.toUpperCase();
  const url = new URL(request.url);

  if (parts[0] === "auth") {
    if (method === "POST" && parts[1] === "register") return register(request);
    if (method === "POST" && parts[1] === "login") return login(request);
    if (method === "POST" && parts[1] === "refresh") return refresh(request);
    if (method === "POST" && parts[1] === "logout") return logout(request);
    if (method === "POST" && parts[1] === "switch-tenant") return switchTenant(request);
    if (method === "POST" && parts[1] === "convert-to-organization") return convertToOrganization(request);
  }
  if (parts[0] === "team" && parts[1] === "invites" && parts[2] === "accept" && method === "POST") return acceptInvite(request);
  if (parts[0] === "books" && parts.length === 1) {
    if (method === "GET") return getBooks(request);
    if (method === "POST") return createBook(request);
  }
  if (parts[0] === "books" && parts.length === 2) {
    if (method === "PATCH") return updateBook(request, parts[1]);
  }
  if (parts[0] === "books" && parts.length === 3 && parts[2] === "archive" && method === "POST") {
    return updateBook(request, parts[1], true);
  }
  if (parts[0] === "books" && parts[2] === "transactions") {
    if (method === "GET") return listTransactions(request, parts[1]);
    if (method === "POST") return createTransaction(request, parts[1]);
  }
  if (parts[0] === "transactions" && parts.length === 2) {
    if (method === "PATCH") return modifyTransaction(request, parts[1], false);
    if (method === "DELETE") return modifyTransaction(request, parts[1], true);
  }
  if (parts[0] === "books" && parts[2] === "audit-logs" && method === "GET") return auditLogs(request, parts[1]);
  if (parts[0] === "categories") {
    if (method === "GET") return listCategories(request);
    if (method === "POST") return createCategory(request);
    if (method === "PATCH" && parts[1]) {
      const user = await requireTenantUser(request);
      assertRole(user, ["OWNER", "ADMIN", "INDIVIDUAL"]);
      const input = z.object({
        name: z.string().trim().min(1).max(100).optional(),
        type: z.enum(["INCOME", "EXPENSE", "BOTH"]).optional(),
        color_hex: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
        is_active: z.boolean().optional(),
      }).parse(await bodyJson(request));
      const result = await withTransaction(user.tenantId, async (client) => {
        const updated = await client.query(
          `UPDATE categories SET name=COALESCE($3,name), type=COALESCE($4,type),
            color_hex=COALESCE($5,color_hex), is_active=COALESCE($6,is_active)
           WHERE id=$1 AND tenant_id=$2 RETURNING id,name,type,color_hex,is_active`,
          [parts[1],user.tenantId,input.name ?? null,input.type ?? null,input.color_hex ?? null,input.is_active ?? null],
        );
        if (!updated.rows[0]) throw new AuthError("CATEGORY_NOT_FOUND", "Category not found.", 404);
        return updated.rows[0];
      });
      return success(result);
    }
  }
  if (parts[0] === "parties" && parts.length === 1) {
    if (method === "GET") return listParties(request);
    if (method === "POST") return createParty(request);
  }
  if (parts[0] === "parties" && parts.length === 2 && method === "PATCH") return updateParty(request, parts[1]);
  if (parts[0] === "parties" && parts.length === 3 && parts[2] === "ledger" && method === "GET") {
    const user = await requireTenantUser(request);
    return withTransaction(user.tenantId, async (client) => {
      const result = await client.query(
        `SELECT t.id, t.book_id, b.name AS book_name, t.type, t.amount::text, t.transaction_at,
                t.payment_mode, t.remarks
         FROM transactions t JOIN books b ON b.id = t.book_id AND b.tenant_id = t.tenant_id
         WHERE t.tenant_id = $1 AND t.party_id = $2 AND t.deleted_at IS NULL
           AND ($3::text IN ('OWNER','ADMIN','INDIVIDUAL')
             OR EXISTS (SELECT 1 FROM book_permissions bp WHERE bp.book_id=t.book_id AND bp.user_id=$4))
         ORDER BY t.transaction_at DESC`,
        [user.tenantId, parts[1], user.role, user.userId],
      );
      const sums = await client.query(
        `SELECT COALESCE(SUM(amount) FILTER (WHERE type='CASH_IN'),0)::text AS cash_in,
                COALESCE(SUM(amount) FILTER (WHERE type='CASH_OUT'),0)::text AS cash_out
         FROM transactions t WHERE tenant_id=$1 AND party_id=$2 AND deleted_at IS NULL
           AND ($3::text IN ('OWNER','ADMIN','INDIVIDUAL')
             OR EXISTS (SELECT 1 FROM book_permissions bp WHERE bp.book_id=t.book_id AND bp.user_id=$4))`,
        [user.tenantId, parts[1], user.role, user.userId],
      );
      return success({ summary: sums.rows[0], data: result.rows });
    });
  }
  if (parts[0] === "reports" && parts[1] === "summary" && method === "GET") return reportSummary(request);
  if (parts[0] === "reports" && parts[1] === "export" && method === "POST") {
    return exportReport(request);
  }
  if (parts[0] === "exports" && parts.length === 2 && method === "GET") {
    await requireTenantUser(request);
    return failure(new AuthError("EXPORT_NOT_FOUND", "Export job not found.", 404));
  }
  if (parts[0] === "team" && parts[1] === "members" && parts.length === 2) {
    if (method === "GET") return teamMembers(request);
  }
  if (parts[0] === "team" && parts[1] === "members" && parts.length === 3 && method === "DELETE") {
    return removeMember(request, parts[2]);
  }
  if (parts[0] === "team" && parts[1] === "members" && parts[3] === "approve" && method === "POST") {
    return approveMember(request, parts[2]);
  }
  if (parts[0] === "team" && parts[1] === "invites" && method === "POST") return createInvite(request);
  if (parts[0] === "team" && parts[1] === "members" && parts[3] === "permissions" && method === "PUT") {
    return setPermissions(request, parts[2]);
  }
  if (parts[0] === "billing" && parts[1] === "plans" && method === "GET") return billingPlans();
  if (parts[0] === "billing" && parts[1] === "subscription" && method === "GET") return subscription(request);
  if (parts[0] === "billing" && parts[1] === "webhook" && parts[2] === "razorpay" && method === "POST") {
    return razorpayWebhook(request);
  }
  if (parts[0] === "workspace" && parts.length === 1 && ["GET", "PATCH"].includes(method)) {
    return workspaceSettings(request, method);
  }
  if (parts[0] === "billing" && parts[1] === "checkout" && method === "POST") return billingCheckout(request);
  if (parts[0] === "billing" && parts[1] === "cancel" && method === "POST") return cancelBilling(request);
  if (parts[0] === "attachments" && parts[1] === "presign" && method === "POST") {
    const user = await requireTenantUser(request);
    const input = z.object({
      file_name: z.string().trim().min(1).max(255),
      mime_type: z.string().min(1).max(100),
      file_size_bytes: z.number().int().positive(),
    }).parse(await bodyJson(request));
    try {
      return success(await createUploadUrl(user.tenantId, input.file_name, input.mime_type, input.file_size_bytes));
    } catch (error) {
      if (error instanceof Error && error.message === "S3-compatible object storage is not configured") {
        throw new AuthError("STORAGE_PROVIDER_UNAVAILABLE", error.message, 503);
      }
      throw Object.assign(error instanceof Error ? error : new Error("Could not create receipt upload URL."), { status: 400 });
    }
  }
  if (parts[0] === "attachments" && parts.length === 2 && method === "GET") {
    const user = await requireTenantUser(request);
    const result = await withTransaction(user.tenantId, async (client) => {
      const attachment = await client.query(
        `SELECT a.file_key, t.book_id FROM attachments a
         JOIN transactions t ON t.id=a.transaction_id AND t.tenant_id=a.tenant_id
         WHERE a.id=$1 AND a.tenant_id=$2`,
        [parts[1], user.tenantId],
      );
      if (!attachment.rows[0]) throw new AuthError("ATTACHMENT_NOT_FOUND", "Attachment not found.", 404);
      await bookPermission(client, user, String(attachment.rows[0].book_id));
      return String(attachment.rows[0].file_key);
    });
    try {
      return success({ download_url: await createDownloadUrl(user.tenantId, result), expires_in: 60 });
    } catch (error) {
      if (error instanceof Error && error.message === "S3-compatible object storage is not configured") {
        throw new AuthError("STORAGE_PROVIDER_UNAVAILABLE", error.message, 503);
      }
      throw error;
    }
  }
  if (parts[0] === "admin" && parts[1] === "overview" && method === "GET") return adminOverview(request);
  if (parts[0] === "admin" && parts[1] === "tenants") {
    if (parts.length === 2 && ["GET"].includes(method)) return adminTenants(request);
    if (parts.length === 3 && ["GET", "PATCH"].includes(method)) return adminTenants(request, parts[2]);
  }
  if (parts[0] === "admin" && parts[1] === "plans") {
    if (parts.length === 2 && ["GET", "POST"].includes(method)) return adminPlans(request);
    if (parts.length === 3 && method === "PATCH") return adminPlans(request, parts[2]);
  }
  return failure(new AuthError("NOT_FOUND", `No API route for ${method} /api/v1/${parts.join("/")}.`, 404));
}

async function handler(request: Request, context: RouteContext): Promise<Response> {
  try {
    return await dispatch(request, context);
  } catch (error) {
    const status = error instanceof Error && "status" in error ? Number(error.status) : undefined;
    return failure(error, status);
  }
}

export const GET = handler;
export const POST = handler;
export const PATCH = handler;
export const PUT = handler;
export const DELETE = handler;
