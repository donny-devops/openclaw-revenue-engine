import request from 'supertest';

import { PaymentRecord } from '../../src/billing/types';
import { resetCheckoutInFlight } from '../../src/billing/checkout';
import { resetLedger } from '../../src/billing/ledger';
import { buildPaymentAnalytics } from '../../src/revenue/analytics';
import { scoreCustomer } from '../../src/revenue/reputation';
import { operatorAuthHeaders } from '../helpers/operatorAuth';

beforeAll(() => {
  process.env.STRIPE_SECRET_KEY = 'sk_test_analytics_placeholder';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_analytics_placeholder';
  process.env.GITHUB_WEBHOOK_SECRET = 'github_analytics_placeholder';
  process.env.OPERATOR_API_KEY = 'test_operator_api_key';
  process.env.LOG_LEVEL = 'silent';
  process.env.NODE_ENV = 'test';
});

import app from '../../src/index';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-20T12:00:00.000Z');

const record = (overrides: Partial<PaymentRecord>): PaymentRecord => ({
  id: 'pay_fixture',
  status: 'pending',
  lane: 'standard',
  service: 'repo-triage',
  amount_cents: 1000,
  currency: 'usd',
  simulated: true,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  metadata: {},
  ...overrides,
});

describe('buildPaymentAnalytics', () => {
  it('computes funnel, breakdowns, daily trend, follow-ups, and customers', () => {
    const records = [
      record({ id: 'p1', status: 'paid', amount_cents: 2500, updated_at: '2026-12-20T09:00:00.000Z', customer_email: 'Good@Example.com' }),
      record({ id: 'p2', status: 'paid', amount_cents: 2500, updated_at: '2026-12-19T09:00:00.000Z', customer_email: 'good@example.com', lane: 'priority' }),
      record({ id: 'p3', status: 'failed', amount_cents: 1000, customer_email: 'flaky@example.com' }),
      record({ id: 'p4', status: 'pending', created_at: '2026-12-20T11:00:00.000Z', updated_at: '2026-12-20T11:00:00.000Z', customer_email: 'fresh@example.com' }),
      record({ id: 'p5', status: 'pending', created_at: '2026-12-18T09:00:00.000Z', updated_at: '2026-12-18T09:00:00.000Z', customer_email: 'slow@example.com' }),
    ];

    const analytics = buildPaymentAnalytics(records, { nowMs: NOW, followUpAfterMs: DAY_MS });

    expect(analytics.currency).toBe('usd');
    expect(analytics.totals).toEqual({
      payments: 5,
      pending_cents: 2000,
      collected_cents: 5000,
      failed_cents: 1000,
      collected_usd: 50,
    });
    expect(analytics.conversion).toEqual({
      created: 3,
      paid: 2,
      failed_canceled: 1,
      pending: 2,
      conversion_rate: 0.6667,
    });
    expect(analytics.by_lane.find((row) => row.key === 'standard')?.collected_cents).toBe(2500);
    expect(analytics.by_lane.find((row) => row.key === 'priority')?.collected_cents).toBe(2500);
    expect(analytics.by_lane.find((row) => row.key === 'priority')?.payments).toBe(1);
    expect(analytics.by_service).toHaveLength(1);
    expect(analytics.daily.map((row) => row.date)).toEqual(['2026-12-19', '2026-12-20']);
    expect(analytics.daily.find((row) => row.date === '2026-12-20')).toEqual({ date: '2026-12-20', payments: 1, collected_cents: 2500 });
    expect(analytics.follow_ups.map((payment) => payment.id)).toEqual(['p5']);
    const topCustomer = analytics.customers[0];
    expect(topCustomer.customer_email).toBe('good@example.com');
    expect(topCustomer.paid_cents).toBe(5000);
    expect(topCustomer.tier).toBe('trusted');
    expect(analytics.customers.find((c) => c.customer_email === 'slow@example.com')?.follow_up_recommended).toBe(true);
    expect(analytics.customers.find((c) => c.customer_email === 'fresh@example.com')?.follow_up_recommended).toBe(false);
  });

  it('returns zeros for an empty ledger', () => {
    const analytics = buildPaymentAnalytics([]);
    expect(analytics.totals).toEqual({
      payments: 0,
      pending_cents: 0,
      collected_cents: 0,
      failed_cents: 0,
      collected_usd: 0,
    });
    expect(analytics.conversion.conversion_rate).toBe(0);
    expect(analytics.by_lane).toEqual([]);
    expect(analytics.daily).toEqual([]);
    expect(analytics.follow_ups).toEqual([]);
    expect(analytics.customers).toEqual([]);
  });
});

describe('scoreCustomer', () => {
  it('marks failed-never-paid customers as at-risk follow-up candidates', () => {
    const reputation = scoreCustomer(
      'x@example.com',
      [record({ status: 'failed' })],
      DAY_MS,
      NOW,
    );
    expect(reputation.tier).toBe('at_risk');
    expect(reputation.paid_rate).toBe(0);
    expect(reputation.follow_up_recommended).toBe(true);
  });

  it('treats an unknown customer as new', () => {
    const reputation = scoreCustomer('new@example.com', [], DAY_MS, NOW);
    expect(reputation.tier).toBe('new');
    expect(reputation.score).toBe(0);
    expect(reputation.follow_up_recommended).toBe(false);
  });

  it('scores reliable payers higher than flaky ones', () => {
    const reliable = scoreCustomer(
      'reliable@example.com',
      [record({ status: 'paid', amount_cents: 5000, updated_at: '2026-12-20T08:00:00.000Z' })],
      DAY_MS,
      NOW,
    );
    const flaky = scoreCustomer(
      'flaky@example.com',
      [record({ status: 'failed' }), record({ status: 'failed' })],
      DAY_MS,
      NOW,
    );
    expect(reliable.score).toBeGreaterThan(flaky.score);
    expect(reliable.tier).toBe('trusted');
    expect(flaky.tier).toBe('at_risk');
  });
});

describe('GET /revenue/analytics', () => {
  beforeEach(() => {
    resetLedger();
    resetCheckoutInFlight();
  });

  it('requires operator authentication', async () => {
    const res = await request(app).get('/revenue/analytics');
    expect(res.status).toBe(401);
  });

  it('returns analytics over the live ledger', async () => {
    const checkout = await request(app).post('/revenue/checkout').send({
      body: 'Please review my GitHub portfolio repository and README.',
      customer_email: 'dash@example.com',
    });
    expect(checkout.status).toBe(201);
    const collect = await request(app)
      .post(`/revenue/payments/${checkout.body.payment.id}/collect`)
      .set(operatorAuthHeaders())
      .send();
    expect(collect.status).toBe(200);

    const res = await request(app).get('/revenue/analytics').set(operatorAuthHeaders());
    expect(res.status).toBe(200);
    expect(res.body.analytics.totals.payments).toBe(1);
    expect(res.body.analytics.totals.collected_cents).toBe(2900);
    expect(res.body.analytics.conversion.paid).toBe(1);
    expect(res.body.analytics.follow_ups).toEqual([]);
  });

  it('rejects an out-of-range follow_up_after_hours', async () => {
    const res = await request(app)
      .get('/revenue/analytics')
      .query({ follow_up_after_hours: 0 })
      .set(operatorAuthHeaders());
    expect(res.status).toBe(400);
  });
});

describe('MCP analytics tools', () => {
  beforeEach(() => {
    resetLedger();
    resetCheckoutInFlight();
  });

  it('lists the new tools', async () => {
    const res = await request(app).get('/mcp/tools');
    expect(res.status).toBe(200);
    const names = res.body.tools.map((tool: { name: string }) => tool.name);
    expect(names).toEqual(expect.arrayContaining(['get_analytics', 'list_payment_follow_ups']));
  });

  it('returns analytics via get_analytics', async () => {
    const res = await request(app).post('/mcp').set(operatorAuthHeaders()).send({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'get_analytics', arguments: {} },
    });
    expect(res.status).toBe(200);
    expect(res.body.result.structuredContent.analytics.totals.payments).toBe(0);
  });

  it('returns stale follow-ups via list_payment_follow_ups', async () => {
    await request(app).post('/revenue/checkout').send({
      body: 'Roadmap question about AI workflows.',
      customer_email: 'mcp@example.com',
    });
    const res = await request(app).post('/mcp').set(operatorAuthHeaders()).send({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'list_payment_follow_ups', arguments: { follow_up_after_hours: 1 } },
    });
    expect(res.status).toBe(200);
    expect(res.body.result.structuredContent.follow_ups).toEqual([]);
  });
});
