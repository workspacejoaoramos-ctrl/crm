import { canonicalEventSchema, type CanonicalEvent } from "@crm/core";

export const MAX_BATCH = 500;

export interface Rejection {
  index: number;
  transactionId?: string;
  errors: { path: string; message: string }[];
}

export interface ValidationOutcome {
  valid: CanonicalEvent[];
  rejected: Rejection[];
}

/** Validates raw items one by one: a bad item never blocks the good ones in the same batch. */
export function validateBatch(items: unknown[], brandId: string): ValidationOutcome {
  const valid: CanonicalEvent[] = [];
  const rejected: Rejection[] = [];
  items.forEach((item, index) => {
    const parsed = canonicalEventSchema.safeParse(item);
    const transactionId = typeof (item as { transactionId?: unknown })?.transactionId === "string"
      ? (item as { transactionId: string }).transactionId
      : undefined;
    if (!parsed.success) {
      rejected.push({
        index,
        transactionId,
        errors: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      });
      return;
    }
    if (parsed.data.brand !== brandId) {
      rejected.push({
        index,
        transactionId,
        errors: [{ path: "brand", message: "API key does not belong to this brand" }],
      });
      return;
    }
    valid.push(parsed.data);
  });
  return { valid, rejected };
}

/** Publishes validated events to the bus. Abstracted so the HTTP layer is testable without Kafka. */
export type Publisher = (events: CanonicalEvent[]) => Promise<void>;
