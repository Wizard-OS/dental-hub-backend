import type { Invoice } from './entities/invoice.entity';
import { InvoiceStatus } from './InvoiceStatus/InvoiceStatus.enum';

export function computeLineTotal(qty: number, unitPrice: string) {
  return (qty * Number(unitPrice)).toFixed(2);
}

export function computeTotals(input: {
  subtotal: string;
  discount: string;
  tax: string;
  totalAmount: string;
  items?: { qty: number; unitPrice: string }[];
}) {
  const subtotalFromItems =
    input.items?.reduce(
      (acc, item) => acc + item.qty * Number(item.unitPrice),
      0,
    ) ?? Number(input.subtotal);

  const subtotal = subtotalFromItems.toFixed(2);
  const totalRaw =
    subtotalFromItems - Number(input.discount) + Number(input.tax);
  const totalAmount = totalRaw.toFixed(2);

  return {
    subtotal,
    totalAmount,
  };
}

export function resolveInvoiceStatus(invoice: Invoice) {
  if (
    [
      InvoiceStatus.CANCELLED,
      InvoiceStatus.DRAFT,
      InvoiceStatus.SENT,
      InvoiceStatus.REJECTED,
      InvoiceStatus.EXPIRED,
    ].includes(invoice.status)
  ) {
    return invoice;
  }

  const paidAmount = invoice.payments?.reduce(
    (acc, payment) => acc + (payment.voidedAt ? 0 : Number(payment.amount)),
    0,
  );

  const total = Number(invoice.totalAmount);

  if (paidAmount >= total && total > 0) {
    invoice.status = InvoiceStatus.PAID;

    return invoice;
  }

  if (paidAmount > 0 && paidAmount < total) {
    invoice.status = InvoiceStatus.PARTIALLY_PAID;

    return invoice;
  }

  if (invoice.status === InvoiceStatus.ACCEPTED) {
    return invoice;
  }

  if (invoice.dueAt && new Date(invoice.dueAt) < new Date()) {
    invoice.status = InvoiceStatus.OVERDUE;

    return invoice;
  }

  invoice.status = InvoiceStatus.PENDING;

  return invoice;
}
