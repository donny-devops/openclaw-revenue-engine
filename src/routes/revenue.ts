import { Router, Request, Response } from 'express';
import { z } from 'zod';

import { listEnabledAgents } from '../agents/orchestrator';
import { createLaneCheckout, simulatePaymentCollection } from '../billing/checkout';
import { getEarningsSnapshot, getPayment, listPayments } from '../billing/ledger';
import { requireOperatorAuth } from '../middleware/auth';
import { loadOpenClawConfig } from '../revenue/config';
import { buildPaymentAnalytics } from '../revenue/analytics';
import {
  classifyPaidRequest,
  getRevenueSummary,
  listRevenueLanes,
  listRevenueServices,
} from '../revenue/serviceCatalog';
import { saraPlusRouter } from './saraPlus';

const paidRequestSchema = z.object({
  title: z.string().optional(),
  body: z.string().min(1),
  lane: z.string().optional(),
  service: z.string().optional(),
  customer_email: z.email().optional(),
  source: z.string().optional(),
});

const checkoutSchema = paidRequestSchema.extend({
  customer_email: z.email(),
  success_url: z.url().optional(),
  cancel_url: z.url().optional(),
  idempotency_key: z.string().min(1).max(128).optional(),
});

const idempotencyKeyHeader = z.string().min(1).max(128);

const followUpHoursQuery = z.coerce.number().int().min(1).max(720).optional();

const paymentIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);

function readPaymentId(raw: string | string[] | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  const parsed = paymentIdSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

const revenueRouter = Router();
revenueRouter.use('/sara-plus', saraPlusRouter);

const isInputError = (message: string): boolean => {
  return (
    message.includes('required') ||
    message.includes('Unknown or disabled') ||
    message.includes('max_input_chars')
  );
};

revenueRouter.get('/summary', (_req: Request, res: Response) => {
  res.json({
    summary: getRevenueSummary(),
    earnings: getEarningsSnapshot(),
  });
});

revenueRouter.get('/lanes', (_req: Request, res: Response) => {
  res.json({ lanes: listRevenueLanes() });
});

revenueRouter.get('/services', (_req: Request, res: Response) => {
  res.json({ services: listRevenueServices() });
});

revenueRouter.get('/agents', (_req: Request, res: Response) => {
  res.json({ agents: listEnabledAgents() });
});

revenueRouter.get('/openclaw', (_req: Request, res: Response) => {
  res.json({ openclaw: loadOpenClawConfig() });
});

revenueRouter.post('/classify', (req: Request, res: Response) => {
  const parsed = paidRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid paid request payload', details: z.flattenError(parsed.error) });
    return;
  }

  try {
    res.json({ classification: classifyPaidRequest(parsed.data) });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown revenue classification error';
    const status = isInputError(message) ? 400 : 500;
    res.status(status).json({ error: status === 400 ? message : 'Revenue configuration error' });
  }
});

revenueRouter.post('/checkout', async (req: Request, res: Response) => {
  const parsed = checkoutSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid checkout payload', details: z.flattenError(parsed.error) });
    return;
  }

  const headerKey = req.header('idempotency-key');
  const headerParsed = headerKey === undefined ? undefined : idempotencyKeyHeader.safeParse(headerKey);
  if (headerParsed !== undefined && !headerParsed.success) {
    res.status(400).json({ error: 'Invalid Idempotency-Key header', details: z.flattenError(headerParsed.error) });
    return;
  }

  try {
    const checkout = await createLaneCheckout({
      ...parsed.data,
      idempotency_key: parsed.data.idempotency_key ?? headerParsed?.data,
    });
    res.status(201).json(checkout);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown checkout error';
    const status = isInputError(message) || message.includes('customer_email') ? 400 : 502;
    res.status(status).json({ error: status === 400 ? message : 'Checkout provider error' });
  }
});

revenueRouter.use(requireOperatorAuth);

revenueRouter.get('/earnings', (_req: Request, res: Response) => {
  res.json({ earnings: getEarningsSnapshot() });
});

revenueRouter.get('/payments', (_req: Request, res: Response) => {
  res.json({ payments: listPayments() });
});

revenueRouter.get('/analytics', (req: Request, res: Response) => {
  const hoursParsed = followUpHoursQuery.safeParse(req.query.follow_up_after_hours ?? undefined);
  if (!hoursParsed.success) {
    res.status(400).json({ error: 'follow_up_after_hours must be an integer between 1 and 720' });
    return;
  }
  const followUpAfterMs = hoursParsed.data !== undefined ? hoursParsed.data * 60 * 60 * 1000 : undefined;
  res.json({ analytics: buildPaymentAnalytics(listPayments(), { followUpAfterMs }) });
});

revenueRouter.get('/payments/:id', (req: Request, res: Response) => {
  const id = readPaymentId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid payment id' });
    return;
  }
  const payment = getPayment(id);
  if (!payment) {
    res.status(404).json({ error: 'Payment not found' });
    return;
  }
  res.json({ payment });
});

if (process.env.NODE_ENV !== 'production') {
  revenueRouter.post('/payments/:id/collect', (req: Request, res: Response) => {
    const id = readPaymentId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid payment id' });
      return;
    }
    try {
      const payment = simulatePaymentCollection(id);
      res.json({ payment });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown collection error';
      const status = message.includes('production') ? 403 : message.includes('Unknown') ? 404 : 400;
      res.status(status).json({ error: message });
    }
  });
}

export { revenueRouter };
