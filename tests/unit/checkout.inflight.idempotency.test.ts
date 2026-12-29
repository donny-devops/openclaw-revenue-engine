import { createLaneCheckout, resetCheckoutInFlight } from '../../src/billing/checkout';
import { listPayments, resetLedger } from '../../src/billing/ledger';
import { resetStripeClient } from '../../src/billing/stripeClient';

const mockCreateSession = jest.fn();

jest.mock('stripe', () =>
  jest.fn().mockImplementation(() => ({
    checkout: {
      sessions: {
        create: (...args: unknown[]) => mockCreateSession(...args),
      },
    },
    webhooks: { constructEvent: jest.fn() },
  })),
);

beforeAll(() => {
  process.env.STRIPE_SECRET_KEY = 'sk_test_live_checkout_key_123456';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_live_checkout_placeholder';
  process.env.GITHUB_WEBHOOK_SECRET = 'github_live_checkout_placeholder';
  process.env.OPERATOR_API_KEY ??= 'test_operator_api_key';
  process.env.LOG_LEVEL = 'silent';
});

describe('in-flight live Stripe checkout idempotency', () => {
  beforeEach(() => {
    resetLedger();
    resetCheckoutInFlight();
    resetStripeClient();
    mockCreateSession.mockReset();
    process.env.STRIPE_MODE = 'live';
    process.env.NODE_ENV = 'test';
    process.env.STRIPE_SECRET_KEY = 'sk_test_live_checkout_key_123456';
  });

  afterEach(() => {
    process.env.STRIPE_MODE = 'simulated';
    process.env.NODE_ENV = 'test';
  });

  it('coalesces concurrent live checkouts that share an idempotency key', async () => {
    let entered = 0;
    let releaseBothEntered: () => void;
    const bothEntered = new Promise<void>((resolve) => {
      releaseBothEntered = resolve;
    });

    mockCreateSession.mockImplementation(() =>
      bothEntered.then(() => ({
        id: 'cs_live_once',
        url: 'https://checkout.stripe.com/c/pay/cs_live_once',
      })),
    );

    const input = {
      body: 'Please review my GitHub portfolio repository and README.',
      customer_email: 'buyer@example.com',
      idempotency_key: 'order-42',
    };

    const startCheckout = () => {
      const started = createLaneCheckout(input);
      entered += 1;
      if (entered === 2) {
        releaseBothEntered();
      }
      return started;
    };

    const [first, second] = await Promise.all([startCheckout(), startCheckout()]);

    expect(mockCreateSession).toHaveBeenCalledTimes(1);
    expect(mockCreateSession).toHaveBeenCalledWith(expect.any(Object), { idempotencyKey: 'order-42' });
    expect(first.payment.id).toBe(second.payment.id);
    expect(first.checkout_url).toBe(second.checkout_url);
    expect(first.checkout_url).toBe('https://checkout.stripe.com/c/pay/cs_live_once');
    expect(listPayments()).toHaveLength(1);
  });
});
