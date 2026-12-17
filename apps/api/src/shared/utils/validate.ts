import type { z } from "zod";
import { AppError } from "../errors/app-error.js";

export function parseBody<T extends z.ZodTypeAny>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    const detail = firstIssue
      ? `${firstIssue.path.join(".") || "body"}: ${firstIssue.message}`
      : "Invalid request payload.";
    throw new AppError(detail, 400, "VALIDATION_ERROR");
  }
  return result.data;
}
