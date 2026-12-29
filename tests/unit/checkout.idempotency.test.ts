import request from 'supertest';

import { resetCheckoutInFlight } from '../../src/billing/checkout';
import {
  createPayment,
  expireStalePendingPayments,
  getPayment,
  listPayments,
  markPaymentStatus,
  resetLedger,
} from '../../src/billing/ledger';
import { operatorAuthHeaders } from '../helpers/operatorAuth';

beforeAll(() => {
  process.env.STRIPE_SECRET_KEY = 'sk_test_checkout_idem_placeholder';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_checkout_idem_placeholder';
  process.env.GITHUB_WEBHOOK_SECRET = 'github_checkout_idem_placeholder';
  process.env.OPERATOR_API_KEY = 'test_operator_api_key';
  process.env.LOG_LEVEL = 'silent';
  process.env.NODE_ENV = 'test';
});

import app from '../../src/index';

describe('checkout idempotency', () => {
  beforeEach(() => {
    resetLedger();
    resetCheckoutInFlight();
  });

  it('reuses the same payment when the body idempotency_key repeats', async () => {
    const payload = {
      body: 'Please review my GitHub portfolio repository and README.',
      customer_email: 'buyer@example.com',
      idempotency_key: 'client-order-42',
    };
    const first = await request(app).post('/revenue/checkout').send(payload);
    const second = await request(app).post('/revenue/checkout').send(payload);

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.payment.id).toBe(first.body.payment.id);
    expect(second.body.checkout_url).toBe(first.body.checkout_url);
    expect(listPayments()).toHaveLength(1);
  });

  it('honors the Idempotency-Key header', async () => {
    const payload = {
      body: 'Audit my CI pipeline and GitHub Actions setup.',
      customer_email: 'header@example.com',
    };
    const first = await request(app).post('/revenue/checkout').set('Idempotency-Key', 'hdr-order-7').send(payload);
    const second = await request(app).post('/revenue/checkout').set('Idempotency-Key', 'hdr-order-7').send(payload);

    expect(first.status).toBe(201);
    expect(second.body.payment.id).toBe(first.body.payment.id);
    expect(listPayments()).toHaveLength(1);
  });

  it('rejects an empty Idempotency-Key header', async () => {
    const res = await request(app)
      .post('/revenue/checkout')
      .set('Idempotency-Key', '')
      .send({ body: 'Please triage my repository.', customer_email: 'a@example.com' });
    expect(res.status).toBe(400);
  });

  it('collecting a simulated payment twice is idempotent', async () => {
    const checkout = await request(app).post('/revenue/checkout').send({
      body: 'Run a DevSecOps hardening pass on my repo.',
      customer_email: 'collector@example.com',
    });
    const id = checkout.body.payment.id;

    const first = await request(app).post(`/revenue/payments/${id}/collect`).set(operatorAuthHeaders()).send();
    const second = await request(app).post(`/revenue/payments/${id}/collect`).set(operatorAuthHeaders()).send();

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body.payment.status).toBe('paid');
    expect(second.body.payment.id).toBe(id);
  });

  it('refuses to collect a canceled payment', async () => {
    const checkout = await request(app).post('/revenue/checkout').send({
      body: 'Quick question about my OpenClaw setup.',
      customer_email: 'cancel@example.com',
    });
    const id = checkout.body.payment.id;
    expireStalePendingPayments(0);

    const res = await request(app).post(`/revenue/payments/${id}/collect`).set(operatorAuthHeaders()).send();
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('canceled');
  });
});

describe('stale pending payment expiry', () => {
  beforeEach(() => {
    resetLedger();
    resetCheckoutInFlight();
  });

  it('cancels abandoned pending payments and leaves paid ones alone', () => {
    const stalePending = createPayment({
      lane: 'small-request',
      service: 'repo-triage',
      amount_cents: 1900,
      currency: 'usd',
      simulated: true,
    });
    const collected = createPayment({
      lane: 'detailed-request',
      service: 'repo-triage',
      amount_cents: 2900,
      currency: 'usd',
      simulated: true,
    });
    markPaymentStatus(collected.id, 'paid');

    const expired = expireStalePendingPayments(0, Date.now());
    expect(expired.map((payment) => payment.id)).toEqual([stalePending.id]);
    expect(getPayment(stalePending.id)?.status).toBe('canceled');
    expect(getPayment(stalePending.id)?.metadata.expired_reason).toBe('abandoned_checkout');
    expect(getPayment(collected.id)?.status).toBe('paid');
  });

  it('throws on a negative max age', () => {
    expect(() => expireStalePendingPayments(-1)).toThrow('maxAgeMs must be a non-negative finite number');
  });
});
