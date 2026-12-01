import { randomUUID } from 'crypto';

import {
  BadRequestException,
  ConflictException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

import { DataSource } from 'typeorm';

import { apiMessage } from '../../common/i18n/api-message';
import { ClinicSubscription } from '../../membership/entities/clinic-subscription.entity';
import { ClinicSubscriptionAuditLog } from '../../membership/entities/clinic-subscription-audit-log.entity';
import { BillingProvider } from '../../membership/interfaces/billing-provider.enum';
import { MembershipPlanCode } from '../../membership/interfaces/membership-plan-code.enum';
import { SubscriptionStatus } from '../../membership/interfaces/subscription-status.enum';
import { MembershipService } from '../../membership/membership.service';
import { MembershipEnrollment } from '../entities/membership-enrollment.entity';
import { MembershipPaymentMethod } from '../entities/membership-payment-method.entity';
import { BillingInterval } from '../interfaces/billing-interval.enum';
import { membershipQuote } from '../membership-offer';

import { withBillingLock } from './billing-lock';
import {
  MembershipPaymentMethodsService,
  methodSummary,
} from './membership-payment-methods.service';
import { BILLABLE_STATUSES } from './membership-renewal.policy';
import { PayPalVaultProvider } from './paypal-vault.provider';

@Injectable()
export class MembershipEnrollmentService {
  constructor(
    private readonly db: DataSource,
    private readonly methods: MembershipPaymentMethodsService,
    private readonly provider: PayPalVaultProvider,
    private readonly membership: MembershipService,
  ) {}

  async start(
    clinicId: string,
    actorId: string,
    input: {
      interval: BillingInterval;
      promotionCode?: string | null;
      paymentMethodId: string;
      requestId: string;
      acceptRecurringBilling: boolean;
      startTrial?: boolean;
    },
  ) {
    if (!this.provider.configured)
      throw new ServiceUnavailableException(
        apiMessage('api.messages.paypal_credentials_are_not_configured'),
      );

    if (!input.acceptRecurringBilling)
      throw new BadRequestException(
        apiMessage('api.messages.recurring_billing_consent_is_required'),
      );

    await this.membership.ensureSubscription(clinicId);
    await withBillingLock(this.db, clinicId, async (manager) => {
      const repo = manager.getRepository(ClinicSubscription);
      const sub = await repo.findOneByOrFail({ clinicId });

      if (sub.checkoutRequestId === input.requestId) {
        if (
          sub.selectedPaymentMethodId !== input.paymentMethodId ||
          sub.checkoutQuote?.interval !== input.interval ||
          sub.checkoutQuote.promotionCode !==
            (input.promotionCode?.trim().toUpperCase() || null) ||
          (input.startTrial !== undefined &&
            input.startTrial !== Boolean(sub.checkoutQuote.trialDays))
        )
          throw new ConflictException(
            apiMessage(
              'api.messages.request_id_already_used_with_different_checkout_options',
            ),
          );

        return;
      }

      if (
        await manager
          .getRepository(MembershipEnrollment)
          .existsBy({ clinicId, requestId: input.requestId })
      )
        throw new ConflictException(
          apiMessage(
            'api.messages.request_id_belongs_to_a_previous_enrollment',
          ),
        );

      if (
        (sub.providerSubscriptionId &&
          BILLABLE_STATUSES.concat(SubscriptionStatus.suspended).includes(
            sub.status,
          )) ||
        sub.planCode === MembershipPlanCode.premium
      )
        throw new ConflictException(
          apiMessage('api.messages.a_membership_already_exists'),
        );

      const eligible =
        !sub.trialStartedAt && !sub.licenseIssuedAt && !sub.recurringConsentAt;
      const trial = input.startTrial ?? eligible;

      if (trial && !eligible)
        throw new ConflictException(
          apiMessage('api.messages.the_clinic_has_already_used_its_trial'),
        );

      if (input.promotionCode && (!eligible || !trial))
        throw new BadRequestException(
          apiMessage('api.messages.welcome_promotion_requires_the_first_trial'),
        );

      const quote = membershipQuote(input.interval, input.promotionCode, trial);
      const method = await this.methods.requireMethod(
        manager,
        clinicId,
        input.paymentMethodId,
      );

      await this.methods.verify(method);
      const now = new Date();
      const previousPlanCode = sub.planCode;

      sub.billingMode = 'vault';
      sub.billingProvider = BillingProvider.paypal;
      sub.providerSubscriptionId = `V-${randomUUID()}`;
      sub.providerPlanId = null;
      sub.providerCustomerId = method.providerCustomerId;
      sub.checkoutRequestId = input.requestId;
      sub.checkoutQuote = quote;
      sub.selectedPaymentMethodId = method.id;
      sub.paymentMethodSummary = methodSummary(method);
      sub.recurringConsentAt = now;
      sub.recurringConsentMembershipId = actorId;
      sub.billingAnchorAt = trial
        ? new Date(now.getTime() + 14 * 86400000)
        : now;
      sub.nextChargeAt = sub.billingAnchorAt;
      sub.paidCycles = 0;

      if (trial) {
        sub.trialStartedAt = now;
        sub.trialEndsAt = sub.billingAnchorAt;
      }

      sub.currentPeriodStart = now;
      sub.currentPeriodEnd = sub.billingAnchorAt;
      sub.planCode = trial
        ? MembershipPlanCode.premium
        : MembershipPlanCode.free;
      sub.status = trial
        ? SubscriptionStatus.trialing
        : SubscriptionStatus.incomplete;
      sub.providerStatus = trial ? 'VAULT_TRIALING' : 'VAULT_PAYMENT_PENDING';
      sub.cancelAtPeriodEnd = false;
      sub.reminderDueAt = trial
        ? new Date(sub.billingAnchorAt.getTime() - 2 * 86400000)
        : null;
      sub.reminderSentAt = null;
      sub.reminderFirstAttemptAt = null;
      sub.reminderNextAttemptAt = sub.reminderDueAt;
      sub.reminderAttempts = 0;
      sub.reminderError = null;
      sub.reminderMessage = null;
      sub.reminderProviderId = null;
      await manager.transaction(async (tx) => {
        await tx
          .getRepository(MembershipPaymentMethod)
          .update({ clinicId, isDefault: true }, { isDefault: false });
        await tx
          .getRepository(MembershipPaymentMethod)
          .update({ clinicId, id: method.id }, { isDefault: true });
        await tx.getRepository(ClinicSubscription).save(sub);
        await tx.getRepository(MembershipEnrollment).save({
          clinicId,
          requestId: input.requestId,
          agreementId: sub.providerSubscriptionId!,
        });
        await tx.getRepository(ClinicSubscriptionAuditLog).save({
          clinicId,
          previousPlanCode,
          nextPlanCode: sub.planCode,
          changedByMembershipId: actorId,
          reason:
            'Recurring billing consent accepted; saved payment method enrollment',
        });
      });
    });
    const membership = await this.membership.getCurrent(clinicId);

    return {
      status:
        membership.status === SubscriptionStatus.incomplete
          ? 'payment_pending'
          : membership.status,
      membership,
    };
  }

  async cancel(clinicId: string) {
    await withBillingLock(this.db, clinicId, async (manager) => {
      const sub = await manager
        .getRepository(ClinicSubscription)
        .findOneByOrFail({ clinicId });

      if (sub.billingMode !== 'vault')
        throw new BadRequestException(
          apiMessage('api.messages.not_a_saved_method_membership'),
        );

      sub.status = SubscriptionStatus.canceled;
      sub.planCode = MembershipPlanCode.free;
      sub.cancelAtPeriodEnd = false;
      sub.nextChargeAt = null;
      sub.reminderDueAt = null;
      sub.reminderNextAttemptAt = null;
      sub.providerStatus = 'VAULT_CANCELED';
      await manager.getRepository(ClinicSubscription).save(sub);
    });

    return this.membership.getCurrent(clinicId);
  }
}
