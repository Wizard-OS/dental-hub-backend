import { Invoice } from '../invoices/entities/invoice.entity';
import { InvoicesService } from '../invoices/invoices.service';
import { InvoiceStatus } from '../invoices/InvoiceStatus/InvoiceStatus.enum';

import { Payment } from './entities/payment.entity';
import { PaymentsService } from './payments.service';

describe('Invoice status compatibility across reads and payment mutations', () => {
  const invoice = (status: InvoiceStatus) =>
    Object.assign(new Invoice(), {
      id: 'd077e528-f758-4fbd-86dc-f5b388ec107e',
      clinicId: 'clinic',
      status,
      totalAmount: '100.00',
      dueAt: new Date('2000-01-01'),
      payments: [],
    });

  it.each([
    InvoiceStatus.DRAFT,
    InvoiceStatus.SENT,
    InvoiceStatus.REJECTED,
    InvoiceStatus.EXPIRED,
  ])('preserves the existing %s difference', async (status) => {
    const readInvoice = invoice(status);
    const reads = new InvoicesService(
      { findOne: () => Promise.resolve(readInvoice) } as never,
      {} as never,
      {} as never,
      {} as never,
    );

    expect((await reads.findOne('clinic', readInvoice.id)).status).toBe(status);

    const paidInvoice = invoice(status);
    const payment = Object.assign(new Payment(), {
      id: readInvoice.id,
      invoiceId: readInvoice.id,
      amount: '100.00',
    });
    const payments = {
      find: () => Promise.resolve([payment]),
      findOne: () => Promise.resolve(payment),
      save: () => Promise.resolve(payment),
      createQueryBuilder: () => ({
        leftJoinAndSelect: () => ({
          where: () => ({
            andWhere: () => ({ getOne: () => Promise.resolve(payment) }),
          }),
        }),
      }),
    };
    const mutations = new PaymentsService(
      payments as never,
      {
        findOne: () => Promise.resolve(paidInvoice),
        save: () => Promise.resolve(paidInvoice),
      } as never,
      {} as never,
    );

    await mutations.void('clinic', payment.id, { reason: 'test' });
    expect(paidInvoice.status).toBe(InvoiceStatus.OVERDUE);
  });
});
