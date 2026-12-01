import { SubscriptionStatus } from '../../membership/interfaces/subscription-status.enum';
import { BillingInterval } from '../interfaces/billing-interval.enum';
export function billingPeriodEnd(
  anchor: Date,
  interval: BillingInterval,
  paidCycles: number,
) {
  const date = new Date(anchor);
  const day = date.getUTCDate();

  date.setUTCDate(1);
  date.setUTCMonth(
    date.getUTCMonth() +
      paidCycles * (interval === BillingInterval.yearly ? 12 : 1),
  );
  const lastDay = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
  ).getUTCDate();

  date.setUTCDate(Math.min(day, lastDay));

  return date;
}
export const BILLABLE_STATUSES = [
  SubscriptionStatus.trialing,
  SubscriptionStatus.active,
  SubscriptionStatus.pastDue,
  SubscriptionStatus.incomplete,
];
