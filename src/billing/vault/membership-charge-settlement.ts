import { EntityManager } from 'typeorm';

import { ClinicSubscription } from '../../membership/entities/clinic-subscription.entity';
import { MembershipPlanCode } from '../../membership/interfaces/membership-plan-code.enum';
import { SubscriptionStatus } from '../../membership/interfaces/subscription-status.enum';
import { MembershipCharge } from '../entities/membership-charge.entity';

import { BILLABLE_STATUSES } from './membership-renewal.policy';
import { VaultOrder } from './paypal-vault.provider';
import { validateOrder } from './validate-membership-order';

export async function settleMembershipCharge(
  manager: EntityManager,
  sub: ClinicSubscription,
  charge: MembershipCharge,
  order: VaultOrder,
) {
  validateOrder(charge, order);
  const captures = order.purchase_units![0].payments?.captures ?? [];
  const capture = captures.length === 1 ? captures[0] : undefined;

  if (charge.status === 'refunded') return;

  if (capture && ['REFUNDED', 'PARTIALLY_REFUNDED'].includes(capture.status)) {
    charge.status = 'refunded';
    charge.error = 'PAYMENT_REFUNDED';
    await manager.getRepository(MembershipCharge).save(charge);

    if (
      sub.providerSubscriptionId === charge.agreementId &&
      sub.paidCycles === charge.cycle + 1 &&
      BILLABLE_STATUSES.includes(sub.status)
    ) {
      sub.status = SubscriptionStatus.suspended;
      sub.providerStatus = 'VAULT_PAYMENT_REFUNDED';
      await manager.getRepository(ClinicSubscription).save(sub);
    }

    return;
  }

  if (charge.status === 'paid' && capture?.status === 'COMPLETED') return;

  if (
    order.status === 'COMPLETED' &&
    capture?.status === 'COMPLETED' &&
    capture.amount.currency_code === charge.currency &&
    Math.round(Number(capture.amount.value) * 100) === charge.amount
  ) {
    if (charge.status === 'paid') return;

    charge.status = 'paid';
    charge.providerCaptureId = capture.id;
    charge.paidAt = new Date();
    charge.error = null;
    charge.approvalUrl = null;
    charge.nextAttemptAt = null;
    await manager.transaction(async (tx) => {
      await tx.getRepository(MembershipCharge).save(charge);

      // A late capture can settle the ledger after cancellation, but never re-enable renewal.
      if (
        sub.providerSubscriptionId === charge.agreementId &&
        BILLABLE_STATUSES.includes(sub.status) &&
        sub.paidCycles === charge.cycle
      ) {
        sub.status = SubscriptionStatus.active;
        sub.planCode = MembershipPlanCode.premium;
        sub.providerStatus = 'VAULT_ACTIVE';
        sub.paidCycles += 1;
        sub.currentPeriodStart = charge.dueAt;
        sub.currentPeriodEnd = charge.periodEnd;
        sub.nextChargeAt = charge.periodEnd;
        await tx.getRepository(ClinicSubscription).save(sub);
      }
    });

    return;
  }

  charge.approvalUrl =
    order.links?.find((l) => ['payer-action', 'approve'].includes(l.rel))
      ?.href ?? null;
  charge.status = charge.approvalUrl ? 'action_required' : 'pending';
  charge.nextAttemptAt = new Date(Date.now() + 5 * 60000);
  charge.error = charge.approvalUrl
    ? 'PAYER_APPROVAL_REQUIRED'
    : 'PAYMENT_NOT_COMPLETED';
  await manager.getRepository(MembershipCharge).save(charge);

  if (
    sub.providerSubscriptionId === charge.agreementId &&
    BILLABLE_STATUSES.includes(sub.status)
  ) {
    sub.status = SubscriptionStatus.pastDue;
    sub.providerStatus = 'VAULT_PAYMENT_PENDING';
    await manager.getRepository(ClinicSubscription).save(sub);
  }
}
