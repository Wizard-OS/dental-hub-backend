import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';

import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';

import { apiMessage } from '../../common/i18n/api-message';
import { ClinicSubscription } from '../../membership/entities/clinic-subscription.entity';
import { SubscriptionStatus } from '../../membership/interfaces/subscription-status.enum';
import { MembershipService } from '../../membership/membership.service';
import { MembershipCharge } from '../entities/membership-charge.entity';

import { withBillingLock } from './billing-lock';
import { settleMembershipCharge } from './membership-charge-settlement';
import { MembershipPaymentMethodsService } from './membership-payment-methods.service';
import {
  BILLABLE_STATUSES,
  billingPeriodEnd,
} from './membership-renewal.policy';
import { PayPalVaultProvider, VaultOrder } from './paypal-vault.provider';
import { validateOrder } from './validate-membership-order';

@Injectable()
export class MembershipChargeProcessingService {
  constructor(
    private readonly db: DataSource,
    private readonly methods: MembershipPaymentMethodsService,
    private readonly provider: PayPalVaultProvider,
    private readonly membership: MembershipService,
  ) {}

  async processClinic(
    clinicId: string,
    reconcile?: { chargeId: string; orderId: string },
  ) {
    if (!this.provider.configured)
      throw new ServiceUnavailableException(
        apiMessage('api.messages.paypal_credentials_are_not_configured'),
      );

    await withBillingLock(this.db, clinicId, async (manager) => {
      const sub = await manager
        .getRepository(ClinicSubscription)
        .findOneBy({ clinicId });

      if (!sub)
        throw new NotFoundException(
          apiMessage('api.messages.membership_not_found'),
        );

      if (sub.billingMode !== 'vault')
        throw new BadRequestException(
          apiMessage('api.messages.not_a_saved_method_membership'),
        );

      const now = new Date();

      if (reconcile) {
        const charge = await manager
          .getRepository(MembershipCharge)
          .findOneBy({ id: reconcile.chargeId, clinicId });

        if (!charge)
          throw new NotFoundException(
            apiMessage('api.messages.charge_not_found'),
          );

        const order = await this.provider.getOrder(reconcile.orderId);

        validateOrder(charge, order);

        if (charge.providerOrderId && charge.providerOrderId !== order.id)
          throw new ConflictException(
            apiMessage('api.messages.charge_already_has_a_different_order'),
          );

        charge.providerOrderId = order.id;
        await manager.getRepository(MembershipCharge).save(charge);
        const reconciled =
          order.status === 'APPROVED' &&
          sub.providerSubscriptionId === charge.agreementId &&
          BILLABLE_STATUSES.includes(sub.status)
            ? await this.provider.captureOrder(order.id, charge.id)
            : order;

        await settleMembershipCharge(
          manager,
          sub,
          charge,
          reconciled === order ? order : await this.provider.getOrder(order.id),
        );

        return;
      }

      if (
        !BILLABLE_STATUSES.includes(sub.status) ||
        !sub.nextChargeAt ||
        sub.nextChargeAt > now
      )
        return;

      if (
        !sub.checkoutQuote ||
        !sub.billingAnchorAt ||
        !sub.providerSubscriptionId ||
        !sub.selectedPaymentMethodId
      )
        throw new BadRequestException(
          apiMessage('api.messages.incomplete_billing_agreement'),
        );

      const repo = manager.getRepository(MembershipCharge);
      let charge = await repo.findOneBy({
        agreementId: sub.providerSubscriptionId,
        cycle: sub.paidCycles,
      });

      if (!charge)
        charge = await repo.save(
          repo.create({
            clinicId,
            agreementId: sub.providerSubscriptionId,
            cycle: sub.paidCycles,
            amount:
              sub.paidCycles === 0
                ? sub.checkoutQuote.firstCharge
                : sub.checkoutQuote.renewalAmount,
            currency: 'USD',
            dueAt: sub.nextChargeAt,
            periodEnd: billingPeriodEnd(
              sub.billingAnchorAt,
              sub.checkoutQuote.interval,
              sub.paidCycles + 1,
            ),
            nextAttemptAt: now,
          }),
        );

      if (
        charge.status === 'paid' ||
        charge.status === 'refunded' ||
        charge.status === 'action_required' ||
        (charge.nextAttemptAt && charge.nextAttemptAt > now) ||
        charge.attempts >= 5
      )
        return;

      if (
        !charge.providerOrderId &&
        charge.firstAttemptAt &&
        now.getTime() - charge.firstAttemptAt.getTime() > 5 * 3600000
      ) {
        charge.status = 'action_required';
        charge.error = 'RECONCILIATION_REQUIRED';
        await repo.save(charge);

        return;
      }

      charge.firstAttemptAt ??= now;
      charge.attempts += 1;
      await repo.save(charge); // Durable before any financial request.
      try {
        let order: VaultOrder;

        if (charge.providerOrderId)
          order = await this.provider.getOrder(charge.providerOrderId);
        else {
          const method = await this.methods.requireMethod(
            manager,
            clinicId,
            sub.selectedPaymentMethodId,
          );

          await this.methods.verify(method);
          order = await this.provider.createOrder({
            chargeId: charge.id,
            amount: charge.amount,
            type: method.type,
            tokenId: method.providerTokenId,
          });
          validateOrder(charge, order);
          charge.providerOrderId = order.id;
          await repo.save(charge); // Persist the order before capturing it.
        }

        if (order.status === 'APPROVED') {
          const method = await this.methods.requireMethod(
            manager,
            clinicId,
            sub.selectedPaymentMethodId,
          );

          await this.methods.verify(method);
          await this.provider.captureOrder(order.id, charge.id, {
            type: method.type,
            tokenId: method.providerTokenId,
          });
          order = await this.provider.getOrder(order.id);
        }

        await settleMembershipCharge(manager, sub, charge, order);
      } catch {
        charge.status = charge.attempts >= 5 ? 'action_required' : 'failed';
        charge.error = 'PROVIDER_REQUEST_FAILED';
        charge.nextAttemptAt = new Date(
          now.getTime() + Math.min(60, 2 ** charge.attempts) * 60000,
        );
        await repo.save(charge);
        sub.status = SubscriptionStatus.pastDue;
        sub.providerStatus = 'VAULT_PAYMENT_FAILED';
        await manager.getRepository(ClinicSubscription).save(sub);
      }
    });

    return this.membership.getCurrent(clinicId);
  }

  async retry(clinicId: string, chargeId: string) {
    await withBillingLock(this.db, clinicId, async (manager) => {
      const charge = await manager
        .getRepository(MembershipCharge)
        .findOneBy({ id: chargeId, clinicId });

      if (!charge)
        throw new NotFoundException(
          apiMessage('api.messages.charge_not_found'),
        );

      const sub = await manager
        .getRepository(ClinicSubscription)
        .findOneByOrFail({ clinicId });

      if (
        sub.providerSubscriptionId !== charge.agreementId ||
        !BILLABLE_STATUSES.includes(sub.status)
      )
        throw new ConflictException(
          apiMessage('api.messages.the_agreement_is_no_longer_billable'),
        );

      if (['paid', 'refunded'].includes(charge.status))
        throw new ConflictException(
          apiMessage('api.messages.this_charge_cannot_be_retried'),
        );

      if (
        !charge.providerOrderId &&
        charge.firstAttemptAt &&
        Date.now() - charge.firstAttemptAt.getTime() > 5 * 3600000
      )
        throw new ConflictException(
          apiMessage(
            'api.messages.reconcile_the_provider_order_before_retrying_an_uncertain_payment',
          ),
        );

      charge.status = 'pending';
      charge.attempts = 0;
      charge.nextAttemptAt = new Date();
      await manager.getRepository(MembershipCharge).save(charge);
    });

    return this.processClinic(clinicId);
  }

  async handleProviderEvent(
    eventType: string,
    resource: Record<string, unknown>,
  ) {
    const related = resource.supplementary_data as
      { related_ids?: { order_id?: string } } | undefined;
    const orderId =
      eventType === 'CHECKOUT.ORDER.APPROVED'
        ? resource.id
        : related?.related_ids?.order_id;

    if (typeof orderId !== 'string') return;

    const order = await this.provider.getOrder(orderId);
    const id = order.purchase_units?.[0]?.custom_id;

    if (!id || !isUUID(id)) return;

    const charge = await this.db
      .getRepository(MembershipCharge)
      .findOneBy({ id });

    if (!charge) return; // An unrelated merchant order is not a membership.

    return this.processClinic(charge.clinicId, {
      chargeId: charge.id,
      orderId,
    });
  }
}
