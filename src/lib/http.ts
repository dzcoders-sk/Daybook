import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AuthError } from "@/lib/auth";

export function success(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, { status });
}

export function failure(
  error: unknown,
  statusOverride?: number,
): NextResponse {
  const requestId = `req_${randomUUID().replaceAll("-", "").slice(0, 20)}`;
  if (error instanceof AuthError) {
    return NextResponse.json(
      { error: { code: error.code, message: error.message, request_id: requestId } },
      { status: statusOverride ?? error.status },
    );
  }
  if (error instanceof ZodError) {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_REQUEST",
          message: error.issues[0]?.message ?? "The request contains invalid values.",
          request_id: requestId,
          details: error.issues.map((issue) => ({ field: issue.path.join("."), message: issue.message })),
        },
      },
      { status: 400 },
    );
  }
  if (error instanceof Error && "code" in error && error.code === "23505") {
    return NextResponse.json(
      { error: { code: "DUPLICATE_RESOURCE", message: "That value is already in use.", request_id: requestId } },
      { status: 409 },
    );
  }
  if (
    error instanceof Error &&
    "code" in error &&
    ["22P02", "22007", "22008", "23503", "23514"].includes(String(error.code))
  ) {
    return NextResponse.json(
      { error: { code: "INVALID_REQUEST", message: "One or more supplied values are invalid.", request_id: requestId } },
      { status: 400 },
    );
  }
  console.error(JSON.stringify({ request_id: requestId, error: error instanceof Error ? error.message : "Unknown error" }));
  const message = error instanceof Error ? error.message : "An unexpected error occurred.";
  return NextResponse.json(
    {
      error: {
        code: statusOverride === 400 ? "INVALID_REQUEST" : "INTERNAL_ERROR",
        message: statusOverride === 400 ? message : "The request could not be completed.",
        request_id: requestId,
      },
    },
    { status: statusOverride ?? 500 },
  );
}
