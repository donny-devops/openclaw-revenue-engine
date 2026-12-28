import { PaymentRecord } from '../billing/types';
import { CustomerReputation, listCustomerReputations } from './reputation';

export interface BreakdownRow {
  key: string;
  payments: number;
  pending_cents: number;
  collected_cents: number;
}

export interface DailyRow {
  date: string; // YYYY-MM-DD (UTC)
  payments: number;
  collected_cents: number;
}

export interface ConversionStats {
  created: number;
  paid: number;
  failed_canceled: number;
  pending: number;
  conversion_rate: number;
}

export interface PaymentAnalytics {
  generated_at: string;
  currency: string;
  totals: {
    payments: number;
    pending_cents: number;
    collected_cents: number;
    failed_cents: number;
    collected_usd: number;
  };
  conversion: ConversionStats;
  by_lane: BreakdownRow[];
  by_service: BreakdownRow[];
  daily: DailyRow[];
  follow_ups: PaymentRecord[];
  customers: CustomerReputation[];
}

const round4 = (value: number): number => Number(value.toFixed(4));

const dayKeyUtc = (isoTimestamp: string): string => isoTimestamp.slice(0, 10);

function breakdown(records: PaymentRecord[], pick: (record: PaymentRecord) => string): BreakdownRow[] {
  const rows = new Map<string, BreakdownRow>();
  for (const record of records) {
    const key = pick(record);
    const row = rows.get(key) ?? { key, payments: 0, pending_cents: 0, collected_cents: 0 };
    row.payments += 1;
    if (record.status === 'paid') row.collected_cents += record.amount_cents;
    else if (record.status === 'pending') row.pending_cents += record.amount_cents;
    rows.set(key, row);
  }
  return Array.from(rows.values()).sort((a, b) => b.collected_cents - a.collected_cents || b.payments - a.payments);
}

/**
 * Operator-facing revenue analytics over the payment ledger: conversion
 * funnel, per-lane / per-service breakdowns, daily collection trend,
 * stale-checkout follow-up queue, and per-customer reputation. This powers
 * the roadmap items "real-time earnings dashboard", "analytics and
 * conversion tracking", "client reputation scoring", and "automated
 * follow-up workflows".
 */
export function buildPaymentAnalytics(records: PaymentRecord[], options: { followUpAfterMs?: number; nowMs?: number; customerLimit?: number } = {}): PaymentAnalytics {
  const nowMs = options.nowMs ?? Date.now();
  const followUpAfterMs = options.followUpAfterMs ?? 24 * 60 * 60 * 1000;
  const currency = records.find((record) => record.currency)?.currency ?? 'usd';

  const paid = records.filter((record) => record.status === 'paid');
  const pending = records.filter((record) => record.status === 'pending');
  const failedCanceled = records.filter((record) => record.status === 'failed' || record.status === 'canceled');
  const collectedCents = paid.reduce((sum, record) => sum + record.amount_cents, 0);

  const dailyMap = new Map<string, DailyRow>();
  for (const record of paid) {
    const key = dayKeyUtc(record.updated_at);
    const row = dailyMap.get(key) ?? { date: key, payments: 0, collected_cents: 0 };
    row.payments += 1;
    row.collected_cents += record.amount_cents;
    dailyMap.set(key, row);
  }
  const daily = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  const followUps = pending
    .filter((record) => nowMs - Date.parse(record.created_at) >= followUpAfterMs)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  const attempts = paid.length + failedCanceled.length;
  const customers = listCustomerReputations(records, { followUpAfterMs, nowMs, limit: options.customerLimit ?? 50 });

  return {
    generated_at: new Date(nowMs).toISOString(),
    currency,
    totals: {
      payments: records.length,
      pending_cents: pending.reduce((sum, record) => sum + record.amount_cents, 0),
      collected_cents: collectedCents,
      failed_cents: failedCanceled.reduce((sum, record) => sum + record.amount_cents, 0),
      collected_usd: round4(collectedCents / 100),
    },
    conversion: {
      created: attempts,
      paid: paid.length,
      failed_canceled: failedCanceled.length,
      pending: pending.length,
      conversion_rate: attempts > 0 ? round4(paid.length / attempts) : 0,
    },
    by_lane: breakdown(records, (record) => record.lane),
    by_service: breakdown(records, (record) => record.service),
    daily,
    follow_ups: followUps,
    customers,
  };
}
