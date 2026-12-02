import { z } from "zod";

export const registerSchema = z.object({
  full_name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().optional().or(z.literal("")),
  phone: z.string().trim().min(7).max(30).optional().or(z.literal("")),
  password: z.string().min(10).max(128),
  workspace_type: z.enum(["ORGANIZATION", "INDIVIDUAL"]),
  workspace_name: z.string().trim().min(2).max(160),
  currency: z.string().length(3).default("INR"),
}).refine((value) => Boolean(value.email || value.phone), {
  message: "Add an email address or phone number.",
});

export const loginSchema = z.object({
  identifier: z.string().trim().min(1),
  password: z.string().min(1).max(128),
});

export const transactionSchema = z.object({
  type: z.enum(["CASH_IN", "CASH_OUT"]),
  amount: z.string().regex(/^\d{1,13}(\.\d{1,2})?$/),
  transaction_at: z.string().datetime({ offset: true }).optional(),
  payment_mode: z.enum(["CASH", "UPI", "BANK_TRANSFER", "CARD", "OTHER"]).default("CASH"),
  category_id: z.string().uuid().nullable().optional(),
  party_id: z.string().uuid().nullable().optional(),
  remarks: z.string().max(2000).nullable().optional(),
  attachment_keys: z.array(z.string().min(1).max(1024)).max(5).default([]),
});
