import { formatINR } from "@/lib/finance/money";
import { isSplitPayment, tenderLabel } from "@/lib/finance/tenders";

const rupees = (paise) => `₹${formatINR(paise)}`;

/**
 * How a bill was paid: one line per payment, a "Split payment" badge when
 * more than one method was used, cash received/change, total and balance.
 * `payments` are bill receipts ({ tender, amountPaise, referenceNumber,
 * tenderDetails }) or per-method totals ({ method, amountPaise }).
 */
export default function PaymentBreakdown({ payments, balanceDuePaise, title = "Payment", className = "" }) {
  if (!payments?.length) return null;
  const split = isSplitPayment(payments);
  const paidPaise = payments.reduce((sum, p) => sum + Number(p.amountPaise || 0), 0);

  return (
    <div className={`text-sm ${className}`} data-testid="payment-breakdown">
      {(title || split) && (
        <div className="mb-1 flex items-center gap-2">
          {title && <span className="font-semibold text-gray-900">{title}</span>}
          {split && (
            <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[11px] font-semibold text-orange-700">Split payment</span>
          )}
        </div>
      )}
      <ul className="space-y-1">
        {payments.map((p, index) => {
          const change = p.tenderDetails?.changeGivenPaise;
          return (
            <li key={p.receiptNumber || `${p.method || p.tender}-${index}`}>
              <div className="flex justify-between gap-3">
                <span>
                  {tenderLabel(p.method || p.tender)}
                  {p.referenceNumber && <span className="text-gray-500"> · Ref {p.referenceNumber}</span>}
                </span>
                <span className="font-medium">{rupees(p.amountPaise)}</span>
              </div>
              {change > 0 && (
                <div className="text-xs text-gray-500">
                  Received {rupees(p.tenderDetails.cashTenderedPaise)} · change {rupees(change)}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {payments.length > 1 && (
        <div className="mt-1 flex justify-between border-t pt-1 font-semibold">
          <span>Total paid</span>
          <span>{rupees(paidPaise)}</span>
        </div>
      )}
      {balanceDuePaise > 0 && (
        <div className="flex justify-between font-semibold text-amber-700">
          <span>Balance due</span>
          <span>{rupees(balanceDuePaise)}</span>
        </div>
      )}
    </div>
  );
}
