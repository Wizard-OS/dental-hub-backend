import type { Invoice } from '../invoices/entities/invoice.entity';
import { InvoiceStatus } from '../invoices/InvoiceStatus/InvoiceStatus.enum';

// Payment mutations intentionally differ from invoice reads for draft/sent/rejected/expired invoices.
export function applyPaymentInvoiceStatus(
  invoice: Invoice,
  paidAmount: number,
) {
  const total = Number(invoice.totalAmount);

  if (paidAmount >= total && total > 0) {
    invoice.status = InvoiceStatus.PAID;
  } else if (paidAmount > 0) {
    invoice.status = InvoiceStatus.PARTIALLY_PAID;
  } else if (invoice.status === InvoiceStatus.ACCEPTED) {
    invoice.status = InvoiceStatus.ACCEPTED;
  } else if (invoice.dueAt && new Date(invoice.dueAt) < new Date()) {
    invoice.status = InvoiceStatus.OVERDUE;
  } else {
    invoice.status = InvoiceStatus.PENDING;
  }
}
