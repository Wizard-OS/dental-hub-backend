import { Payment } from '../payments/entities/payment.entity';

import { Invoice } from './entities/invoice.entity';
import {
  computeLineTotal,
  computeTotals,
  resolveInvoiceStatus,
} from './invoice-calculations';
import { InvoiceStatus } from './InvoiceStatus/InvoiceStatus.enum';

describe('Invoice calculations', () => {
  it('keeps the existing decimal rounding and computes discount and tax from item totals', () => {
    expect(computeLineTotal(3, '0.335')).toBe('1.01');
    expect(
      computeTotals({
        subtotal: '999',
        totalAmount: '999',
        discount: '2.00',
        tax: '1.50',
        items: [{ qty: 2, unitPrice: '10.25' }],
      }),
    ).toEqual({ subtotal: '20.50', totalAmount: '20.00' });
  });

  it('distinguishes an omitted item collection from an empty collection', () => {
    const input = {
      subtotal: '30',
      totalAmount: '30',
      discount: '0',
      tax: '0',
    };

    expect(computeTotals(input).subtotal).toBe('30.00');
    expect(computeTotals({ ...input, items: [] }).subtotal).toBe('0.00');
  });

  it.each([
    [InvoiceStatus.PENDING, '100', false, InvoiceStatus.PAID],
    [InvoiceStatus.PENDING, '25', false, InvoiceStatus.PARTIALLY_PAID],
    [InvoiceStatus.PENDING, '100', true, InvoiceStatus.OVERDUE],
    [InvoiceStatus.ACCEPTED, '0', false, InvoiceStatus.ACCEPTED],
    [InvoiceStatus.CANCELLED, '100', false, InvoiceStatus.CANCELLED],
    [InvoiceStatus.DRAFT, '100', false, InvoiceStatus.DRAFT],
  ])(
    'preserves %s with payment %s (voided=%s)',
    (status, amount, voided, expected) => {
      const invoice = Object.assign(new Invoice(), {
        status,
        totalAmount: '100.00',
        dueAt: new Date('2000-01-01'),
        payments: [
          Object.assign(new Payment(), {
            amount,
            voidedAt: voided ? new Date() : null,
          }),
        ],
      });

      expect(resolveInvoiceStatus(invoice)).toBe(invoice);
      expect(invoice.status).toBe(expected);
    },
  );
});
