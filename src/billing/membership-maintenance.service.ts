import { Injectable, Logger } from '@nestjs/common';

import { DataSource } from 'typeorm';

import { getEnv } from '../config/env';
import { ClinicSubscription } from '../membership/entities/clinic-subscription.entity';

import { BillingService } from './billing.service';
import { MembershipRemindersService } from './notifications/membership-reminders.service';
import { MembershipRenewalsService } from './vault/membership-renewals.service';

@Injectable()
export class MembershipMaintenanceService {
  private readonly logger = new Logger('MembershipWorker');

  constructor(
    private readonly db: DataSource,
    private readonly billing: BillingService,
    private readonly renewals: MembershipRenewalsService,
    private readonly reminders: MembershipRemindersService,
  ) {}

  async tick() {
    await this.renewals.processDue();

    if (getEnv('PAYPAL_CLIENT_ID') && getEnv('PAYPAL_CLIENT_SECRET')) {
      const subscriptions = await this.db
        .getRepository(ClinicSubscription)
        .createQueryBuilder('s')
        .where('s.billingMode = :mode AND s.billingProvider = :provider', {
          mode: 'subscription',
          provider: 'paypal',
        })
        .andWhere('s.status IN (:...statuses)', {
          statuses: [
            'trialing',
            'active',
            'incomplete',
            'past_due',
            'suspended',
          ],
        })
        .andWhere(
          '(s.lastWebhookProcessedAt IS NULL OR s.lastWebhookProcessedAt < :cutoff)',
          { cutoff: new Date(Date.now() - 5 * 60000) },
        )
        .orderBy('s.lastWebhookProcessedAt', 'ASC', 'NULLS FIRST')
        .take(50)
        .getMany();

      for (const sub of subscriptions) {
        try {
          await this.billing.confirm(sub.clinicId);
        } catch {
          this.logger.warn(`Could not reconcile membership ${sub.id}`);
        }
      }
    }

    await this.reminders.processDue();
  }
}
