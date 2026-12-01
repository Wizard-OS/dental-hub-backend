import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';

import { getEnv } from '../config/env';

import { MembershipMaintenanceService } from './membership-maintenance.service';

@Injectable()
export class MembershipWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private timer?: NodeJS.Timeout;
  private active?: Promise<void>;
  private readonly logger = new Logger('MembershipWorker');

  constructor(private readonly maintenance: MembershipMaintenanceService) {}

  onApplicationBootstrap() {
    if (
      getEnv('BILLING_WORKER_ENABLED') === 'false' ||
      getEnv('NODE_ENV') === 'test'
    )
      return;

    this.timer = setInterval(() => {
      void this.runOnce();
    }, 60000);
    this.timer.unref();
    void this.runOnce();
  }

  async onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);

    await this.active;
  }

  runOnce() {
    if (this.active) return this.active;

    this.active = this.maintenance
      .tick()
      .catch(() => {
        this.logger.error(
          'Membership worker failed; durable jobs will be retried',
        );
      })
      .finally(() => {
        this.active = undefined;
      });

    return this.active;
  }
}
