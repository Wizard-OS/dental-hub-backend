import { BillingProvider } from '../membership/interfaces/billing-provider.enum';
import { MembershipPlanCode } from '../membership/interfaces/membership-plan-code.enum';
import { SubscriptionStatus } from '../membership/interfaces/subscription-status.enum';
import { MembershipService } from '../membership/membership.service';

import { BillingCheckoutService } from './billing-checkout.service';
import { BillingSubscriptionService } from './billing-subscription.service';
import { BillingSubscriptionReconciliationService } from './billing-subscription-reconciliation.service';
import { BillingInterval } from './interfaces/billing-interval.enum';
import type {
  CreatedProviderSubscription,
  CreateProviderSubscriptionInput,
} from './interfaces/billing-provider-adapter.interface';
import { membershipQuote } from './membership-offer';

type BeginProviderSubscriptionInput = Parameters<
  MembershipService['beginProviderSubscription']
>[0];

describe('Membership checkout lifecycle', () => {
  let service: BillingCheckoutService;
  let subscriptionService: BillingSubscriptionService;
  let current: Record<string, unknown>;
  let membership: {
    ensureSubscription: jest.Mock;
    reserveProviderCheckout: jest.Mock;
    beginProviderSubscription: jest.Mock<
      Promise<unknown>,
      [BeginProviderSubscriptionInput]
    >;
    getCurrent: jest.Mock;
    activateProviderSubscription: jest.Mock;
    markProviderSubscription: jest.Mock;
  };
  let provider: {
    createSubscription: jest.Mock<
      Promise<CreatedProviderSubscription>,
      [CreateProviderSubscriptionInput]
    >;
    getSubscription: jest.Mock;
    cancelSubscription: jest.Mock;
  };
  let details: Record<string, unknown>;
  const dto = {
    planCode: MembershipPlanCode.premium,
    interval: BillingInterval.yearly,
    startTrial: true,
    promotionCode: 'BIENVENIDA10',
  };

  beforeEach(() => {
    current = {
      planCode: 'free',
      providerSubscriptionId: null,
      licenseIssuedAt: null,
      trialStartedAt: null,
    };
    details = {
      clinicId: 'clinic',
      providerSubscriptionId: 'I-123',
      providerPlanId: 'P-1',
      providerStatus: 'ACTIVE',
      currentPeriodStart: new Date('2026-09-10T00:00:00Z'),
      currentPeriodEnd: new Date('2026-09-24T00:00:00Z'),
    };
    membership = {
      ensureSubscription: jest.fn().mockResolvedValue(current),
      reserveProviderCheckout: jest.fn((input: Record<string, unknown>) => {
        if (current.providerSubscriptionId) {
          return Promise.reject(new Error('A checkout is already pending'));
        }

        if (input.trialRequested && current.trialStartedAt) {
          return Promise.reject(
            new Error('The clinic has already used its trial'),
          );
        }

        return Promise.resolve({
          requestId: 'stable-provider-request',
          quote: input.checkoutQuote,
        });
      }),
      beginProviderSubscription: jest.fn<
        Promise<unknown>,
        [BeginProviderSubscriptionInput]
      >((input: BeginProviderSubscriptionInput) =>
        Promise.resolve(Object.assign(current, input)),
      ),
      getCurrent: jest.fn(() => Promise.resolve({ status: current.status })),
      activateProviderSubscription: jest.fn(() =>
        Promise.resolve({
          clinicId: 'clinic',
          issuedLicenseKey: null,
        }),
      ),
      markProviderSubscription: jest.fn(),
    };
    provider = {
      createSubscription: jest
        .fn<
          Promise<CreatedProviderSubscription>,
          [CreateProviderSubscriptionInput]
        >()
        .mockResolvedValue({
          provider: BillingProvider.paypal,
          providerSubscriptionId: 'I-123',
          providerPlanId: 'P-1',
          providerStatus: 'APPROVAL_PENDING',
          approvalUrl: 'https://paypal.example/approve',
        }),
      getSubscription: jest.fn(() => Promise.resolve(details)),
      cancelSubscription: jest.fn(),
    };
    const savedMethods = {
      list: jest.fn().mockResolvedValue({
        methods: [],
        selectionMode: 'saved_methods',
      }),
    };
    const renewals = {
      processClinic: jest.fn(),
      cancel: jest.fn(),
      start: jest.fn().mockResolvedValue({ status: 'trialing' }),
    };
    const reconciliation = new BillingSubscriptionReconciliationService(
      membership as never,
    );

    service = new BillingCheckoutService(
      membership as never,
      provider as never,
      savedMethods as never,
      renewals as never,
    );
    subscriptionService = new BillingSubscriptionService(
      membership as never,
      provider as never,
      renewals as never,
      reconciliation,
    );
  });
  const linked = () =>
    Object.assign(current, {
      billingProvider: 'paypal',
      providerSubscriptionId: 'I-123',
      providerPlanId: 'P-1',
      checkoutQuote: membershipQuote(BillingInterval.yearly, 'BIENVENIDA10'),
    });

  it('persists the quote and returns approval_required without activating Premium', async () => {
    expect(await service.createCheckout('clinic', dto)).toMatchObject({
      status: 'approval_required',
      quote: { firstCharge: 9000 },
    });
    const beginInput = membership.beginProviderSubscription.mock.calls[0]?.[0];

    expect(beginInput?.checkoutQuote?.totalToday).toBe(0);
    expect(provider.createSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: 'stable-provider-request' }),
    );
    expect(membership.activateProviderSubscription).not.toHaveBeenCalled();
  });
  it('blocks sequential duplicate checkouts before calling the provider twice', async () => {
    await service.createCheckout('clinic', dto);
    await expect(service.createCheckout('clinic', dto)).rejects.toThrow();
    expect(provider.createSubscription).toHaveBeenCalledTimes(1);
  });
  it('rejects reuse of trial and ignores no discount silently', async () => {
    current.trialStartedAt = new Date();
    await expect(service.createCheckout('clinic', dto)).rejects.toThrow();
    current.trialStartedAt = null;
    await expect(
      service.createCheckout('clinic', { ...dto, startTrial: false }),
    ).rejects.toThrow();
    expect(provider.createSubscription).not.toHaveBeenCalled();
  });
  it('does not persist an approved membership when the provider fails', async () => {
    provider.createSubscription.mockRejectedValue(new Error('unavailable'));
    await expect(service.createCheckout('clinic', dto)).rejects.toThrow();
    expect(membership.beginProviderSubscription).not.toHaveBeenCalled();
  });

  it('retries a failed provider call with the same idempotency key', async () => {
    provider.createSubscription.mockRejectedValueOnce(new Error('timeout'));
    await expect(service.createCheckout('clinic', dto)).rejects.toThrow(
      'timeout',
    );

    provider.createSubscription.mockResolvedValueOnce({
      provider: BillingProvider.paypal,
      providerSubscriptionId: 'I-123',
      providerPlanId: 'P-1',
      providerStatus: 'APPROVAL_PENDING',
      approvalUrl: 'https://paypal.example/approve',
    });
    await service.createCheckout('clinic', dto);

    const firstRequestId =
      provider.createSubscription.mock.calls[0]?.[0].requestId;
    const retryRequestId =
      provider.createSubscription.mock.calls[1]?.[0].requestId;

    expect(retryRequestId).toBe(firstRequestId);
  });
  it('confirms provider ownership and persists the original 14 day dates', async () => {
    linked();
    await subscriptionService.confirm('clinic', 'I-123');
    expect(membership.activateProviderSubscription).toHaveBeenCalledWith(
      expect.objectContaining({
        trialStartedAt: new Date('2026-09-10T00:00:00Z'),
        trialEndsAt: new Date('2026-09-24T00:00:00Z'),
      }),
    );
  });
  it('restores only the linked subscription and never trusts an arbitrary id', async () => {
    linked();
    await expect(
      subscriptionService.confirm('clinic', 'I-OTHER'),
    ).rejects.toThrow();
    expect(provider.getSubscription).not.toHaveBeenCalled();
    await subscriptionService.confirm('clinic');
    expect(provider.getSubscription).toHaveBeenCalledWith('I-123');
  });
  it.each(['clinicId', 'providerPlanId'])(
    'rejects provider mismatch: %s',
    (field) => {
      linked();
      details[field] = 'another';

      return expect(subscriptionService.confirm('clinic')).rejects.toThrow();
    },
  );
  it('does not activate approval-pending subscriptions', async () => {
    linked();
    details.providerStatus = 'APPROVAL_PENDING';
    await subscriptionService.confirm('clinic');
    expect(membership.activateProviderSubscription).not.toHaveBeenCalled();
    expect(membership.markProviderSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ status: SubscriptionStatus.incomplete }),
    );
  });
  it('cancels in the provider before changing local state', async () => {
    linked();
    provider.cancelSubscription.mockRejectedValueOnce(new Error('unavailable'));
    await expect(subscriptionService.cancel('clinic')).rejects.toThrow();
    expect(membership.markProviderSubscription).not.toHaveBeenCalled();
    await subscriptionService.cancel('clinic');
    expect(membership.markProviderSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ status: SubscriptionStatus.canceled }),
    );
  });
  it('routes saved-method checkout to the recurring service only with actor and consent', async () => {
    const saved = {
      ...dto,
      paymentMethodId: 'saved',
      requestId: 'request',
      acceptRecurringBilling: true as const,
    };

    await expect(service.createCheckout('clinic', saved)).rejects.toThrow();
    await expect(
      service.createCheckout('clinic', saved, 'actor'),
    ).resolves.toMatchObject({ status: 'trialing' });
    expect(provider.createSubscription).not.toHaveBeenCalled();
  });
  it('loads saved payment methods in the requested clinic', async () => {
    await expect(service.paymentMethods('clinic')).resolves.toMatchObject({
      methods: [],
      selectionMode: 'saved_methods',
    });
  });
});
