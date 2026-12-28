import { PaymentRecord } from '../billing/types';

export type CustomerTier = 'trusted' | 'standard' | 'at_risk' | 'new';

export interface CustomerReputation {
  customer_email: string;
  payments: number;
  paid: number;
  pending: number;
  failed_canceled: number;
  paid_cents: number;
  pending_cents: number;
  paid_rate: number;
  score: number;
  tier: CustomerTier;
  last_payment_at?: string;
  follow_up_recommended: boolean;
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/**
 * Deterministic 0–100 reputation score from payment history:
 *   - 40 pts paid conversion rate (paid / non-pending attempts)
 *   - 30 pts volume on a log scale ($0 → $10k)
 *   - 30 pts weighted by recency of the last payment
 * Failed/canceled attempts subtract proportionally via the paid rate.
 */
export function scoreCustomer(email: string, records: PaymentRecord[], followUpAfterMs = 24 * 60 * 60 * 1000, nowMs = Date.now()): CustomerReputation {
  const paid = records.filter((item) => item.status === 'paid');
  const pending = records.filter((item) => item.status === 'pending');
  const failedCanceled = records.filter((item) => item.status === 'failed' || item.status === 'canceled');
  const attempts = paid.length + failedCanceled.length;
  const paidRate = attempts > 0 ? paid.length / attempts : 0;
  const paidCents = paid.reduce((sum, item) => sum + item.amount_cents, 0);
  const pendingCents = pending.reduce((sum, item) => sum + item.amount_cents, 0);

  const ratePoints = 40 * clamp01(paidRate);
  const volumePoints = 30 * clamp01(Math.log10(paidCents / 100 + 1) / 4);
  const lastPaidAt = paid
    .map((item) => Date.parse(item.updated_at))
    .sort((a, b) => b - a)[0];
  const recencyPoints = lastPaidAt !== undefined
    ? 30 * clamp01(1 - (nowMs - lastPaidAt) / (180 * 24 * 60 * 60 * 1000))
    : 0;

  const score = Math.round(Math.min(100, ratePoints + volumePoints + recencyPoints));
  const tier: CustomerTier = records.length === 0 ? 'new' : score >= 70 ? 'trusted' : score >= 40 ? 'standard' : 'at_risk';

  const stalePending = pending.some((item) => nowMs - Date.parse(item.created_at) >= followUpAfterMs);
  const followUpRecommended = stalePending || (failedCanceled.length > 0 && paid.length === 0);

  return {
    customer_email: email,
    payments: records.length,
    paid: paid.length,
    pending: pending.length,
    failed_canceled: failedCanceled.length,
    paid_cents: paidCents,
    pending_cents: pendingCents,
    paid_rate: Number(paidRate.toFixed(4)),
    score,
    tier,
    last_payment_at: lastPaidAt !== undefined ? new Date(lastPaidAt).toISOString() : undefined,
    follow_up_recommended: followUpRecommended,
  };
}

export function listCustomerReputations(records: PaymentRecord[], options: { followUpAfterMs?: number; nowMs?: number; limit?: number } = {}): CustomerReputation[] {
  const byEmail = new Map<string, PaymentRecord[]>();
  for (const record of records) {
    if (!record.customer_email) continue;
    const key = record.customer_email.toLowerCase();
    const bucket = byEmail.get(key);
    if (bucket) bucket.push(record);
    else byEmail.set(key, [record]);
  }

  const reputations = Array.from(byEmail.entries()).map(([email, bucket]) =>
    scoreCustomer(email, bucket, options.followUpAfterMs, options.nowMs),
  );
  reputations.sort((a, b) => b.paid_cents - a.paid_cents || b.score - a.score);

  return options.limit !== undefined ? reputations.slice(0, options.limit) : reputations;
}
