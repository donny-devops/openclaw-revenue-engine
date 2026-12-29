import { assignAgents } from '../agents/orchestrator';
import { classifyPaidRequest } from '../revenue/serviceCatalog';
import { ClassifiedPaidRequest, PaidRequestInput } from '../revenue/types';
import { optionalEnv } from '../lib/env';
import { createPayment, findPaymentByIdempotencyKey, getPayment, markPaymentStatus } from './ledger';
import { PaymentRecord } from './types';
import { getStripe, isSimulatedStripe } from './stripeClient';

export interface CheckoutRequest extends PaidRequestInput {
  customer_email: string;
  success_url?: string;
  cancel_url?: string;
  idempotency_key?: string;
}

export interface CheckoutResult {
  payment: PaymentRecord;
  classification: ClassifiedPaidRequest;
  checkout_url: string;
  simulated: boolean;
}

const checkoutInFlight = new Map<string, Promise<CheckoutResult>>();

export function resetCheckoutInFlight(): void {
  checkoutInFlight.clear();
}

const defaultSuccessUrl = (): string =>
  optionalEnv('STRIPE_SUCCESS_URL', 'http://localhost:3000/revenue/payments/{CHECKOUT_SESSION_ID}');

const defaultCancelUrl = (): string =>
  optionalEnv('STRIPE_CANCEL_URL', 'http://localhost:3000/revenue/checkout/canceled');

function replayCompletedCheckout(input: CheckoutRequest, payment: PaymentRecord): CheckoutResult {
  const checkoutUrl = payment.checkout_url;
  if (!checkoutUrl) {
    throw new Error('Cannot replay checkout without checkout_url');
  }
  const classification = classifyPaidRequest(input);
  const agentPlan = assignAgents(classification.service.slug);
  const replayed = { ...classification, assigned_agent: agentPlan.primary, agent_plan: agentPlan };
  return {
    payment,
    classification: replayed,
    checkout_url: checkoutUrl,
    simulated: payment.simulated,
  };
}

async function executeLaneCheckout(input: CheckoutRequest): Promise<CheckoutResult> {
  const classification = classifyPaidRequest(input);
  const agentPlan = assignAgents(classification.service.slug);
  const simulated = isSimulatedStripe();
  const amountCents = Math.round(classification.estimated_revenue * 100);
  const currency = classification.currency.toLowerCase();

  const payment = createPayment({
    lane: classification.lane.slug,
    service: classification.service.slug,
    amount_cents: amountCents,
    currency,
    customer_email: input.customer_email,
    simulated,
    idempotency_key: input.idempotency_key,
    metadata: {
      agent: agentPlan.primary.slug,
      source: input.source ?? 'api',
    },
  });

  const replayed = { ...classification, assigned_agent: agentPlan.primary, agent_plan: agentPlan };
  if (payment.checkout_url) {
    // Idempotent replay: the original checkout already exists, return it
    // instead of creating a duplicate (e.g. a second Stripe session).
    return {
      payment,
      classification: replayed,
      checkout_url: payment.checkout_url,
      simulated: payment.simulated,
    };
  }

  if (simulated) {
    const checkoutUrl = `${optionalEnv('PUBLIC_BASE_URL', 'http://localhost:3000')}/revenue/payments/${payment.id}`;
    const updated = markPaymentStatus(payment.id, 'pending', {
      checkout_url: checkoutUrl,
      stripe_session_id: `cs_sim_${payment.id}`,
    });
    return {
      payment: updated,
      classification: replayed,
      checkout_url: checkoutUrl,
      simulated: true,
    };
  }

  const stripe = getStripe();
  const successUrl = input.success_url ?? defaultSuccessUrl();
  const session = await stripe.checkout.sessions.create(
    {
      mode: 'payment',
      customer_email: input.customer_email,
      success_url: successUrl.includes('{CHECKOUT_SESSION_ID}')
        ? successUrl
        : `${successUrl}?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: input.cancel_url ?? defaultCancelUrl(),
      client_reference_id: payment.id,
      metadata: {
        payment_id: payment.id,
        lane: classification.lane.slug,
        service: classification.service.slug,
        agent: agentPlan.primary.slug,
      },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency,
            unit_amount: amountCents,
            product_data: {
              name: `${classification.service.name} (${classification.lane.name})`,
              description: classification.input_summary,
            },
          },
        },
      ],
    },
    input.idempotency_key ? { idempotencyKey: input.idempotency_key } : undefined,
  );

  if (!session.url) {
    throw new Error('Stripe did not return a checkout URL');
  }

  const updated = markPaymentStatus(payment.id, 'pending', {
    checkout_url: session.url,
    stripe_session_id: session.id,
  });

  return {
    payment: updated,
    classification: replayed,
    checkout_url: session.url,
    simulated: false,
  };
}

export async function createLaneCheckout(input: CheckoutRequest): Promise<CheckoutResult> {
  if (!input.customer_email?.trim()) {
    throw new Error('customer_email is required');
  }

  const key = input.idempotency_key;
  if (key) {
    const existing = findPaymentByIdempotencyKey(key);
    if (existing?.checkout_url) {
      return replayCompletedCheckout(input, existing);
    }
    const pending = checkoutInFlight.get(key);
    if (pending) {
      return pending;
    }
  }

  const started = executeLaneCheckout(input);
  if (key) {
    checkoutInFlight.set(key, started);
  }
  try {
    return await started;
  } finally {
    if (key) {
      checkoutInFlight.delete(key);
    }
  }
}

export function simulatePaymentCollection(paymentId: string): PaymentRecord {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Simulated collection is disabled in production');
  }
  const payment = getPayment(paymentId);
  if (!payment) {
    throw new Error(`Unknown payment: ${paymentId}`);
  }
  if (!payment.simulated) {
    throw new Error('Only simulated payments can be completed locally');
  }
  if (payment.status === 'paid') {
    return payment;
  }
  if (payment.status !== 'pending') {
    throw new Error(`Cannot collect payment in status: ${payment.status}`);
  }
  return markPaymentStatus(paymentId, 'paid');
}
