import type { IncomingHttpHeaders } from 'http';

import { Body, Controller, Headers, HttpStatus, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import {
  AuthClinic,
  ClinicPermissions,
  ClinicRoles,
  GetClinicId,
  GetClinicMembershipId,
} from '../auth/decorators';
import { Public } from '../auth/decorators/public.decorator';
import { ClinicPermission } from '../auth/interfaces';
import { ClinicMembershipRole } from '../clinic-memberships/interfaces/clinic-membership-role.enum';

import { BillingService } from './billing.service';
import { CreateBillingCheckoutDto } from './dto/create-billing-checkout.dto';

@ApiTags('Billing')
@Controller('billing')
export class BillingController {
  constructor(private readonly billingService: BillingService) {}

  @Post('checkout')
  @AuthClinic()
  @ClinicRoles(ClinicMembershipRole.owner, ClinicMembershipRole.admin)
  @ClinicPermissions(ClinicPermission.manageClinic)
  @ApiBearerAuth()
  @ApiSecurity('x-clinic-id')
  @ApiOperation({ summary: 'Crear checkout de suscripción Premium con PayPal' })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'URL de aprobación PayPal',
  })
  createCheckout(
    @GetClinicId() clinicId: string,
    @Body() dto: CreateBillingCheckoutDto,
    @GetClinicMembershipId() actorId: string,
  ) {
    return this.billingService.createCheckout(clinicId, dto, actorId);
  }

  @Public()
  @Post('webhooks/paypal')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Recibir webhooks de PayPal Billing' })
  @ApiResponse({ status: HttpStatus.CREATED, description: 'Webhook recibido' })
  handlePayPalWebhook(
    @Headers() headers: IncomingHttpHeaders,
    @Body() payload: unknown,
  ) {
    return this.billingService.handlePayPalWebhook(headers, payload);
  }
}
