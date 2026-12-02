"use client";

export type ClientSession = {
  access_token: string;
  user?: {
    id?: string;
    full_name?: string;
    email?: string | null;
    phone?: string | null;
    is_super_admin?: boolean;
  };
  memberships?: Array<{
    tenant_id: string;
    tenant_name: string;
    tenant_type: string;
    role: string;
    plan_code: string;
    currency?: string;
  }>;
  active_tenant?: { id: string; name: string; type: string; currency?: string };
  active_tenant_id?: string | null;
  role?: string;
  route_target?: string;
};

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const SESSION_KEY = "daybook_session";

export function saveSession(session: ClientSession): void {
  if (typeof window === "undefined") return;
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function readSession(): ClientSession | null {
  if (typeof window === "undefined") return null;
  const raw = sessionStorage.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ClientSession;
  } catch {
    sessionStorage.removeItem(SESSION_KEY);
    return null;
  }
}

export function clearSession(): void {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(SESSION_KEY);
}

async function performRequest<T>(path: string, init: RequestInit, token?: string): Promise<T> {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(`/api/v1/${path.replace(/^\/+/, "")}`, {
    ...init,
    headers,
    credentials: "include",
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as {
      error?: { message?: string; code?: string };
    } | null;
    throw new ApiError(body?.error?.message ?? `Request failed (${response.status}).`, response.status, body?.error?.code);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

async function performDownload(path: string, init: RequestInit, token?: string): Promise<Blob> {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(`/api/v1/${path.replace(/^\/+/, "")}`, {
    ...init,
    headers,
    credentials: "include",
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { message?: string; code?: string } } | null;
    throw new ApiError(body?.error?.message ?? `Request failed (${response.status}).`, response.status, body?.error?.code);
  }
  return response.blob();
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const session = readSession();
  try {
    return await performRequest<T>(path, init, session?.access_token);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401 || path.startsWith("auth/")) throw error;
    const refreshed = await performRequest<{ access_token: string }>("auth/refresh", { method: "POST" });
    const current = readSession();
    if (!current) throw new ApiError("Your session has expired. Sign in again.", 401);
    current.access_token = refreshed.access_token;
    saveSession(current);
    return performRequest<T>(path, init, current.access_token);
  }
}

export async function download(path: string, init: RequestInit = {}): Promise<Blob> {
  const session = readSession();
  try {
    return await performDownload(path, init, session?.access_token);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401 || path.startsWith("auth/")) throw error;
    const refreshed = await performRequest<{ access_token: string }>("auth/refresh", { method: "POST" });
    const current = readSession();
    if (!current) throw new ApiError("Your session has expired. Sign in again.", 401);
    current.access_token = refreshed.access_token;
    saveSession(current);
    return performDownload(path, init, current.access_token);
  }
}

function activeCurrency(): string {
  const session = readSession();
  const tenantId = session?.active_tenant?.id ?? session?.active_tenant_id;
  return session?.active_tenant?.currency ??
    session?.memberships?.find((membership) => membership.tenant_id === tenantId)?.currency ??
    "INR";
}

export function formatMoney(value: string | number | null | undefined, currency?: string): string {
  const amount = String(value ?? "0");
  const currencyCode = currency ?? activeCurrency();
  const match = /^(-?)(\d+)(?:\.(\d{0,2}))?$/.exec(amount);
  if (!match) return `${currencyCode} ${amount}`;
  const [, sign, whole, fraction = ""] = match;
  const groupedWhole = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(BigInt(whole));
  const template = new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: currencyCode,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).formatToParts(0);
  const currencyPart = template.find((part) => part.type === "currency")?.value ?? currencyCode;
  const decimalPart = template.find((part) => part.type === "decimal")?.value ?? ".";
  const signPart = sign ? "-" : "";
  return `${signPart}${currencyPart}${groupedWhole}${decimalPart}${fraction.padEnd(2, "0")}`;
}

export function parseCents(value: string | number | null | undefined): bigint {
  const match = /^(-?)(\d+)(?:\.(\d{0,2}))?$/.exec(String(value ?? "0"));
  if (!match) throw new Error("Invalid monetary amount.");
  const [, sign, whole, fraction = ""] = match;
  const amount = BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
  return sign ? -amount : amount;
}

export function formatCents(value: bigint, currency?: string): string {
  const sign = value < 0n ? "-" : "";
  const absolute = value < 0n ? -value : value;
  const amount = `${sign}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
  return formatMoney(amount, currency);
}

export function initials(name?: string): string {
  return (name ?? "Daybook")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}
