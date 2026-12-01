import { Injectable } from '@nestjs/common';

import { DataSource } from 'typeorm';

import { ClinicSubscription } from '../../membership/entities/clinic-subscription.entity';
import { MembershipCharge } from '../entities/membership-charge.entity';
import { BillingInterval } from '../interfaces/billing-interval.enum';

import { MembershipChargeProcessingService } from './membership-charge-processing.service';
import { MembershipEnrollmentService } from './membership-enrollment.service';
import { BILLABLE_STATUSES } from './membership-renewal.policy';
import { PayPalVaultProvider } from './paypal-vault.provider';

@Injectable()
export class MembershipRenewalsService {
  constructor(
    private readonly db: DataSource,
    private readonly provider: PayPalVaultProvider,
    private readonly enrollment: MembershipEnrollmentService,
    private readonly processing: MembershipChargeProcessingService,
  ) {}

  async charges(clinicId: string) {
    return this.db
      .getRepository(MembershipCharge)
      .find({ where: { clinicId }, order: { createdAt: 'DESC' }, take: 100 });
  }

  async processDue() {
    if (!this.provider.configured) return;

    const subs = await this.db
      .getRepository(ClinicSubscription)
      .createQueryBuilder('s')
      .leftJoin(
        MembershipCharge,
        'c',
        'c.agreementId = s.providerSubscriptionId AND c.cycle = s.paidCycles',
      )
      .where(
        's.billingMode = :mode AND s.status IN (:...statuses) AND s.nextChargeAt <= :now',
        { mode: 'vault', statuses: BILLABLE_STATUSES, now: new Date() },
      )
      .andWhere(
        '(c.id IS NULL OR (c.status IN (:...chargeStatuses) AND c.attempts < 5 AND (c.nextAttemptAt IS NULL OR c.nextAttemptAt <= :now)))',
        { chargeStatuses: ['pending', 'failed'] },
      )
      .orderBy('s.nextChargeAt', 'ASC')
      .take(50)
      .getMany();

    for (const sub of subs) {
      try {
        await this.processing.processClinic(sub.clinicId);
      } catch {
        /* This clinic remains due; other clinics must still be processed. */
      }
    }
  }

  start(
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
    return this.enrollment.start(clinicId, actorId, input);
  }

  cancel(clinicId: string) {
    return this.enrollment.cancel(clinicId);
  }

  processClinic(
    clinicId: string,
    reconcile?: { chargeId: string; orderId: string },
  ) {
    return this.processing.processClinic(clinicId, reconcile);
  }

  retry(clinicId: string, chargeId: string) {
    return this.processing.retry(clinicId, chargeId);
  }

  handleProviderEvent(eventType: string, resource: Record<string, unknown>) {
    return this.processing.handleProviderEvent(eventType, resource);
  }
}

export { billingPeriodEnd } from './membership-renewal.policy';
