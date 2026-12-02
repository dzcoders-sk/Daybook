import { createHash, randomBytes, randomUUID } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { query, withTransaction } from "@/lib/db";

const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const REFRESH_TOKEN_TTL_DAYS = 30;

export type AuthClaims = {
  userId: string;
  tenantId?: string;
  role?: "OWNER" | "ADMIN" | "STAFF" | "INDIVIDUAL";
  isSuperAdmin: boolean;
};

function signingKey(): Uint8Array {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("JWT_SECRET must be configured with at least 32 characters");
  }
  return new TextEncoder().encode(secret);
}

export async function issueAccessToken(claims: AuthClaims): Promise<string> {
  return new SignJWT({
    tenant_id: claims.tenantId,
    tenant_role: claims.role,
    is_super_admin: claims.isSuperAdmin,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(claims.userId)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(signingKey());
}

export async function verifyAccessToken(token: string): Promise<AuthClaims> {
  const { payload } = await jwtVerify(token, signingKey(), { algorithms: ["HS256"] });
  if (typeof payload.sub !== "string" || typeof payload.is_super_admin !== "boolean") {
    throw new Error("Invalid access token claims");
  }
  return {
    userId: payload.sub,
    tenantId: typeof payload.tenant_id === "string" ? payload.tenant_id : undefined,
    role:
      payload.tenant_role === "OWNER" ||
      payload.tenant_role === "ADMIN" ||
      payload.tenant_role === "STAFF" ||
      payload.tenant_role === "INDIVIDUAL"
        ? payload.tenant_role
        : undefined,
    isSuperAdmin: payload.is_super_admin,
  };
}

export function getBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header?.startsWith("Bearer ")) return null;
  return header.slice(7);
}

export async function requireUser(request: Request): Promise<AuthClaims> {
  const token = getBearerToken(request);
  if (!token) throw new AuthError("UNAUTHENTICATED", "Sign in to continue.", 401);
  let claims: AuthClaims;
  try {
    claims = await verifyAccessToken(token);
  } catch {
    throw new AuthError("INVALID_TOKEN", "Your session has expired. Sign in again.", 401);
  }
  const result = await withTransaction(null, async (client) => {
    return client.query("SELECT is_active, is_super_admin FROM users WHERE id = $1", [claims.userId]);
  }, claims.userId);
  const account = result.rows[0] as { is_active: boolean; is_super_admin: boolean } | undefined;
  if (!account?.is_active) {
    throw new AuthError("ACCOUNT_INACTIVE", "This account is no longer active.", 403);
  }
  return { ...claims, isSuperAdmin: account.is_super_admin };
}

export async function requireTenantUser(request: Request): Promise<AuthClaims & { tenantId: string }> {
  const claims = await requireUser(request);
  if (!claims.tenantId || !claims.role) {
    throw new AuthError("WORKSPACE_REQUIRED", "Select a workspace to continue.", 403);
  }
  const membership = await withTransaction(claims.tenantId, async (client) => {
    const result = await client.query(
      `SELECT m.role, m.status, t.status AS tenant_status
       FROM tenant_memberships m
       JOIN tenants t ON t.id = m.tenant_id
       WHERE m.user_id = $1 AND m.tenant_id = $2`,
      [claims.userId, claims.tenantId],
    );
    return result.rows[0] as { role: AuthClaims["role"]; status: string; tenant_status: string } | undefined;
  });
  if (!membership || membership.status !== "ACTIVE") {
    throw new AuthError("MEMBERSHIP_INACTIVE", "Your workspace access is no longer active.", 403);
  }
  if (membership.tenant_status !== "ACTIVE") {
    throw new AuthError("TENANT_SUSPENDED", "This workspace has been suspended.", 403);
  }
  return { ...claims, role: membership.role, tenantId: claims.tenantId };
}

export async function createRefreshSession(
  userId: string,
  activeTenantId?: string,
  familyId = randomUUID(),
): Promise<string> {
  const token = randomBytes(48).toString("base64url");
  await withTransaction(null, async (client) => {
    await client.query(
      `INSERT INTO refresh_sessions (user_id, active_tenant_id, token_hash, family_id, expires_at)
       VALUES ($1, $2, $3, $4, NOW() + INTERVAL '${REFRESH_TOKEN_TTL_DAYS} days')`,
      [userId, activeTenantId ?? null, hashToken(token), familyId],
    );
  }, userId);
  return token;
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function setRefreshCookie(response: Response, token: string): Response {
  const secure = process.env.COOKIE_SECURE === "true" || process.env.NODE_ENV === "production";
  response.headers.append(
    "Set-Cookie",
    `daybook_refresh=${token}; HttpOnly; SameSite=Strict; Path=/api/v1/auth; Max-Age=${REFRESH_TOKEN_TTL_DAYS * 86400}${secure ? "; Secure" : ""}`,
  );
  return response;
}

export function clearRefreshCookie(response: Response): Response {
  const secure = process.env.COOKIE_SECURE === "true" || process.env.NODE_ENV === "production";
  response.headers.append(
    "Set-Cookie",
    `daybook_refresh=; HttpOnly; SameSite=Strict; Path=/api/v1/auth; Max-Age=0${secure ? "; Secure" : ""}`,
  );
  return response;
}

export function refreshTokenFromRequest(request: Request): string | undefined {
  const cookie = request.headers.get("cookie");
  if (!cookie) return undefined;
  const item = cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith("daybook_refresh="));
  return item?.slice("daybook_refresh=".length);
}

export class AuthError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "AuthError";
  }
}
