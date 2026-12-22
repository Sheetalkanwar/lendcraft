import { env } from '../../../config/env';
import { BadRequestError } from '../../../common/errors/app-error';
import type { AutopayProvider } from './autopay-provider';
import { RazorpayAutopayProvider, StubAutopayProvider } from './stub.provider';

let cached: AutopayProvider | null = null;

/**
 * Selects the provider for existing mandate operations. New mandates are
 * guarded in AutopayService until Cashfree Subscriptions is implemented.
 */
export function getAutopayProvider(): AutopayProvider {
  if (cached) return cached;

  const code = (env.AUTOPAY_PROVIDER ?? 'STUB').toUpperCase();
  if (code === 'CASHFREE') {
    throw new BadRequestError('Cashfree Subscriptions provider is not configured yet.');
  }
  if (code === 'RAZORPAY') {
    cached = new RazorpayAutopayProvider();
  } else if (code === 'STUB') {
    cached = new StubAutopayProvider();
  } else {
    throw new BadRequestError(`Unsupported AutoPay provider: ${code}.`);
  }
  return cached;
}

export function resetAutopayProviderCache(): void {
  cached = null;
}
