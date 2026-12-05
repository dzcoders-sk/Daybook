import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { AuthError } from "@/lib/auth";

const razorpayErrorSchema = z.object({
  error: z.object({ description: z.string().optional() }).optional(),
});

export const razorpayPlanSchema = z.object({
  id: z.string(),
  period: z.string(),
  interval: z.number(),
  item: z.object({
    amount: z.number(),
    currency: z.string(),
  }),
});

export const razorpaySubscriptionSchema = z.object({
  id: z.string(),
  status: z.string(),
  short_url: z.string().url(),
  current_start: z.number().nullable().optional(),
  current_end: z.number().nullable().optional(),
  notes: z.record(z.string(), z.unknown()).optional(),
});

export type RazorpayCredentials = { keyId: string; keySecret: string };

export function razorpayCredentials(): RazorpayCredentials {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) {
    throw new AuthError(
      "RAZORPAY_NOT_CONFIGURED",
      "Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET on the server to enable checkout.",
      503,
    );
  }
  return { keyId, keySecret };
}

export async function razorpayRequest<T extends z.ZodType>(
  path: string,
  schema: T,
  options: { method?: "GET" | "POST"; body?: Record<string, unknown> } = {},
): Promise<z.infer<T>> {
  const { keyId, keySecret } = razorpayCredentials();
  const response = await fetch(`https://api.razorpay.com/v1${path}`, {
    method: options.method ?? "GET",
    headers: {
      Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const providerError = razorpayErrorSchema.safeParse(body);
    throw new AuthError(
      "RAZORPAY_REQUEST_FAILED",
      providerError.success && providerError.data.error?.description
        ? `Razorpay request failed: ${providerError.data.error.description}`
        : "Razorpay could not complete the request.",
      502,
    );
  }
  const result = schema.safeParse(body);
  if (!result.success) throw new Error("Razorpay returned an unexpected response.");
  return result.data;
}

export function validRazorpayWebhookSignature(
  body: string,
  signature: string | null,
  secret: string,
): boolean {
  if (!signature || !/^[\da-f]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(body).digest();
  const received = Buffer.from(signature, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}
