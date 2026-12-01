import { BadRequestException } from '@nestjs/common';

import { apiMessage } from '../../common/i18n/api-message';
import type { MembershipCharge } from '../entities/membership-charge.entity';

import type { VaultOrder } from './paypal-vault.provider';

export function validateOrder(charge: MembershipCharge, order: VaultOrder) {
  const unit = order.purchase_units?.[0];

  if (
    !order.id ||
    order.purchase_units?.length !== 1 ||
    unit?.custom_id !== charge.id ||
    unit?.invoice_id !== charge.id ||
    unit.amount?.currency_code !== charge.currency ||
    Math.round(Number(unit.amount.value) * 100) !== charge.amount
  )
    throw new BadRequestException(
      apiMessage('api.messages.order_does_not_match_the_charge'),
    );
}
