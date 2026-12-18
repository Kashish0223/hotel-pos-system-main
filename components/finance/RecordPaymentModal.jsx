"use client";

import { useMemo, useRef, useState } from "react";
import { CheckCircle2, Loader, Plus, Trash2, X } from "lucide-react";
import { formatINR, toPaise } from "@/lib/finance/money";
import { MAX_TENDERS, TENDERS, describeTenders, validateTenders } from "@/lib/finance/tenders";
import { createIdempotentAction, postWithIdempotency } from "@/lib/finance/idempotent-post";

const rupees = (paise) => `₹${formatINR(paise)}`;

const safePaise = (value) => {
  try {
    return toPaise(value);
  } catch {
    return 0;
  }
};

const REFERENCE_HINT = {
  upi: "UPI ref / UTR (optional)",
  card: "Card approval code or last 4 digits (optional)",
};

let rowSeq = 0;
const newRow = (method, amountPaise) => ({
  id: ++rowSeq,
  method,
  amount: amountPaise > 0 ? formatINR(amountPaise) : "",
  reference: "",
  cashGiven: "",
});

/** What the bill still owes, from whichever fields this bill carries. */
export function amountDuePaise(bill) {
  if (bill?.balanceDuePaise !== undefined && bill?.balanceDuePaise !== null) return Math.round(bill.balanceDuePaise);
  if (bill?.grandTotalPaise !== undefined) return Math.round(bill.grandTotalPaise);
  return safePaise(bill?.totalAmount || bill?.grandTotal || 0);
}

/**
 * Takes one payment for a bill, in one method or split across several
 * (e.g. ₹1000 UPI + ₹600 cash). Each line becomes its own receipt; only the
 * cash lines reach the cash drawer. A retry after a lost response reuses the
 * idempotency key, so the payment is never recorded twice.
 */
export default function RecordPaymentModal({ bill, token, onClose, onPaid }) {
  const duePaise = amountDuePaise(bill);
  const [rows, setRows] = useState(() => [newRow("cash", duePaise)]);
  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const action = useRef(createIdempotentAction());

  const enteredPaise = useMemo(() => rows.reduce((sum, r) => sum + safePaise(r.amount), 0), [rows]);
  const remainingPaise = duePaise - enteredPaise;

  const update = (id, changes) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...changes } : r)));
    setError(null);
  };

  const addRow = () => {
    const used = new Set(rows.map((r) => r.method));
    const next = ["cash", "upi", "card"].find((m) => !used.has(m)) || "cash";
    setRows((prev) => [...prev, newRow(next, Math.max(0, remainingPaise))]);
    setError(null);
  };

  const removeRow = (id) => setRows((prev) => prev.filter((r) => r.id !== id));

  // Puts whatever is still unallocated (or the overflow) on this line.
  const fillRest = (row) => update(row.id, { amount: formatINR(Math.max(0, safePaise(row.amount) + remainingPaise)) });

  const toTenders = () =>
    rows.map((r) => ({
      method: r.method,
      amountPaise: safePaise(r.amount),
      referenceNumber: r.reference || null,
      details: r.method === "cash" && r.cashGiven ? { cashTenderedPaise: safePaise(r.cashGiven) } : null,
    }));

  const submit = async (e) => {
    e.preventDefault();
    if (inFlight.current) return;

    const checked = validateTenders(toTenders(), duePaise);
    if (checked.error) {
      setError(checked.error);
      return;
    }

    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const res = await postWithIdempotency(
        action.current,
        "/api/finance/payments",
        { invoiceId: bill._id, tenders: checked.tenders },
        token
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Payment could not be recorded");
        return;
      }
      onPaid?.(data, checked.tenders);
    } catch {
      setError("Couldn't confirm the payment. Check the connection and press Record again with the same details; it won't be recorded twice.");
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };

  const status =
    remainingPaise === 0
      ? { tone: "text-green-700 bg-green-50 border-green-200", text: `Fully paid: ${describeTenders(rows.map((r) => ({ method: r.method, amountPaise: safePaise(r.amount) })))}` }
      : remainingPaise > 0
        ? { tone: "text-amber-800 bg-amber-50 border-amber-200", text: `${rupees(remainingPaise)} will still be due (part payment)` }
        : { tone: "text-red-700 bg-red-50 border-red-200", text: `${rupees(-remainingPaise)} more than the amount due` };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-60 p-4" role="dialog" aria-modal="true" aria-label="Record payment">
      <div className="flex max-h-[92vh] w-full max-w-lg flex-col rounded-xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b px-6 py-4">
          <h2 className="text-xl font-bold text-gray-900">Record Payment</h2>
          <button onClick={onClose} disabled={submitting} aria-label="Close" className="text-gray-500 hover:text-gray-700 disabled:opacity-40">
            <X size={20} />
          </button>
        </div>

        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate>
          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
            <div className="rounded-lg bg-gray-50 p-4 text-sm">
              <div className="flex justify-between py-1">
                <span className="text-gray-600">Invoice:</span>
                <span className="font-semibold">{bill.billNumber || bill._id}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-gray-600">Customer:</span>
                <span>{bill.customerName || "Guest"}</span>
              </div>
              <div className="mt-2 flex justify-between border-t pt-2 text-base font-bold text-gray-900">
                <span>Amount due:</span>
                <span className="text-orange-600" data-testid="amount-due">{rupees(duePaise)}</span>
              </div>
            </div>

            <ol className="space-y-3">
              {rows.map((row, index) => {
                const amountPaise = safePaise(row.amount);
                const cashGivenPaise = safePaise(row.cashGiven);
                return (
                  <li key={row.id} className="rounded-lg border border-gray-200 p-3" data-testid="tender-row">
                    <div className="flex items-center gap-2">
                      <select
                        value={row.method}
                        onChange={(e) => update(row.id, { method: e.target.value, reference: "", cashGiven: "" })}
                        aria-label={`Payment ${index + 1} method`}
                        className="min-w-0 flex-1 rounded-lg border bg-white p-2 text-sm focus:ring-2 focus:ring-orange-500"
                      >
                        {TENDERS.map((t) => (
                          <option key={t.key} value={t.key}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                      <div className="flex min-w-0 flex-1 items-center rounded-lg border focus-within:ring-2 focus-within:ring-orange-500">
                        <span className="pl-2 text-sm text-gray-500">₹</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          step="0.01"
                          min="0"
                          value={row.amount}
                          onChange={(e) => update(row.id, { amount: e.target.value })}
                          aria-label={`Payment ${index + 1} amount`}
                          className="w-full min-w-0 rounded-lg border-0 bg-transparent p-2 text-sm font-semibold focus:outline-none focus:ring-0"
                        />
                      </div>
                      {rows.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeRow(row.id)}
                          aria-label={`Remove payment ${index + 1}`}
                          className="p-1 text-gray-400 hover:text-red-600"
                        >
                          <Trash2 size={16} />
                        </button>
                      )}
                    </div>

                    {REFERENCE_HINT[row.method] && (
                      <input
                        type="text"
                        value={row.reference}
                        maxLength={60}
                        onChange={(e) => update(row.id, { reference: e.target.value })}
                        placeholder={REFERENCE_HINT[row.method]}
                        aria-label={`Payment ${index + 1} reference`}
                        className="mt-2 w-full rounded-lg border p-2 text-sm focus:ring-2 focus:ring-orange-500"
                      />
                    )}

                    {row.method === "cash" && (
                      <div className="mt-2 grid grid-cols-2 gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2">
                        <input
                          type="number"
                          inputMode="decimal"
                          step="0.01"
                          min="0"
                          value={row.cashGiven}
                          onChange={(e) => update(row.id, { cashGiven: e.target.value })}
                          placeholder="Cash received"
                          aria-label={`Payment ${index + 1} cash received`}
                          className="rounded border bg-white p-2 text-sm"
                        />
                        <div className="self-center text-sm font-semibold text-green-700" data-testid="change-due">
                          {row.cashGiven && cashGivenPaise >= amountPaise
                            ? `Return ${rupees(cashGivenPaise - amountPaise)}`
                            : row.cashGiven
                              ? "Less than this amount"
                              : ""}
                        </div>
                      </div>
                    )}

                    {remainingPaise !== 0 && (
                      <button
                        type="button"
                        onClick={() => fillRest(row)}
                        className="mt-2 text-xs font-medium text-orange-600 hover:underline"
                      >
                        {remainingPaise > 0 ? `Add remaining ${rupees(remainingPaise)} here` : "Reduce to fit the amount due"}
                      </button>
                    )}
                  </li>
                );
              })}
            </ol>

            {rows.length < MAX_TENDERS && (
              <button
                type="button"
                onClick={addRow}
                className="flex items-center gap-1 text-sm font-medium text-orange-600 hover:text-orange-700"
              >
                <Plus size={16} /> Add another method (split payment)
              </button>
            )}

            <p role="status" className={`rounded-lg border p-2 text-sm font-medium ${status.tone}`} data-testid="payment-status">
              {status.text}
            </p>

            {error && (
              <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-700">
                {error}
              </p>
            )}
          </div>

          <div className="flex gap-3 border-t px-6 py-4">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="flex-1 rounded-lg bg-gray-200 py-2.5 text-sm font-medium text-gray-800 hover:bg-gray-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || enteredPaise <= 0 || remainingPaise < 0}
              className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-green-600 py-2.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50"
            >
              {submitting ? <Loader className="h-4 w-4 animate-spin" /> : <CheckCircle2 size={16} />}
              Record {rupees(Math.max(0, enteredPaise))}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
