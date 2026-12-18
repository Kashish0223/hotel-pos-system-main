import { formatINR, toPaise } from "./money.js";

// Payment methods ("tenders") and the rules for paying one bill with several
// of them, e.g. ₹1000 UPI + ₹600 cash. Shared by the payment screen and the
// finance routes, so both reject the same mistakes with the same message.
//
// Each tender becomes its own payment record with its own receipt number;
// the cash drawer counts only the cash ones.

export const TENDERS = [
  { key: "cash", label: "Cash" },
  { key: "upi", label: "UPI" },
  { key: "card", label: "Card" },
  { key: "debtor", label: "Customer credit (ledger)" },
];

// Names older screens stored before the list above existed.
const ALIASES = {
  creditcard: "card",
  debitcard: "card",
  credit_card: "card",
  debit_card: "card",
  "online-card": "card",
  "online-upi": "upi",
};

export const MAX_TENDERS = 5;
export const MAX_REFERENCE_LENGTH = 60;

export function normalizeTender(method) {
  const key = String(method ?? "").trim().toLowerCase();
  if (TENDERS.some((t) => t.key === key)) return key;
  return ALIASES[key] || null;
}

export const tenderLabel = (method) =>
  TENDERS.find((t) => t.key === normalizeTender(method))?.label || String(method || "Other");

/** Bucket for drawer and report totals: cash, upi, card, debtor or other. */
export const tenderBucket = (method) => normalizeTender(method) || "other";

const rupees = (paise) => `₹${formatINR(paise)}`;

function amountPaiseOf(raw) {
  if (raw?.amountPaise !== undefined && raw.amountPaise !== null && raw.amountPaise !== "") {
    return Math.round(Number(raw.amountPaise));
  }
  try {
    return toPaise(raw?.amount);
  } catch {
    return NaN;
  }
}

// Cash given and change returned, kept only when they make sense.
function cashDetails(method, amountPaise, details) {
  if (method !== "cash" || !details) return null;
  const tenderedPaise = Math.round(Number(details.cashTenderedPaise));
  if (!Number.isFinite(tenderedPaise) || tenderedPaise < amountPaise) return null;
  return { cashTenderedPaise: tenderedPaise, changeGivenPaise: tenderedPaise - amountPaise };
}

/**
 * Checks the tenders for one payment. `balanceDuePaise` is what the bill
 * still owes; the tenders may cover part of it but never more.
 * Returns { tenders, totalPaise } or { error }.
 */
export function validateTenders(rawTenders, balanceDuePaise) {
  if (!Array.isArray(rawTenders) || rawTenders.length === 0) {
    return { error: "Add at least one payment method" };
  }
  if (rawTenders.length > MAX_TENDERS) {
    return { error: `Use at most ${MAX_TENDERS} payment methods in one payment` };
  }

  const tenders = [];
  let totalPaise = 0;
  for (const [index, raw] of rawTenders.entries()) {
    const line = rawTenders.length > 1 ? `Payment ${index + 1}: ` : "";
    const method = normalizeTender(raw?.method);
    if (!method) {
      return { error: `${line}unknown payment method "${raw?.method ?? ""}". Use cash, UPI, card or customer credit.` };
    }
    const amountPaise = amountPaiseOf(raw);
    if (!Number.isFinite(amountPaise) || amountPaise <= 0) {
      return { error: `${line}enter an amount greater than zero` };
    }
    const reference = raw.referenceNumber != null ? String(raw.referenceNumber).trim() : "";
    tenders.push({
      method,
      amountPaise,
      referenceNumber: reference ? reference.slice(0, MAX_REFERENCE_LENGTH) : null,
      details: cashDetails(method, amountPaise, raw.details),
    });
    totalPaise += amountPaise;
  }

  if (balanceDuePaise !== undefined && totalPaise > balanceDuePaise) {
    return { error: `Total ${rupees(totalPaise)} is more than the ${rupees(balanceDuePaise)} due` };
  }
  return { tenders, totalPaise };
}

/** "cash", or "Split (upi, cash)" when one payment used several methods. */
export function paymentMethodLabel(tenders) {
  if (!tenders?.length) return "";
  if (tenders.length === 1) return tenders[0].method;
  return `Split (${[...new Set(tenders.map((t) => t.method))].join(", ")})`;
}

/** "UPI ₹1000.00 + Cash ₹600.00" for receipts and confirmations. */
export function describeTenders(tenders) {
  return (tenders || [])
    .map((t) => `${tenderLabel(t.method || t.tender)} ${rupees(t.amountPaise)}`)
    .join(" + ");
}

/**
 * Amount per method across a bill's payments, in the order first used:
 * [{ method: "upi", amountPaise: 100000 }, { method: "cash", amountPaise: 60000 }].
 * Accepts payment records ({ tender }) or tenders ({ method }).
 */
export function tenderTotals(payments) {
  const totals = new Map();
  for (const p of payments || []) {
    const raw = p.method || p.tender;
    const method = normalizeTender(raw) || String(raw || "other");
    totals.set(method, (totals.get(method) || 0) + Number(p.amountPaise || 0));
  }
  return [...totals].map(([method, amountPaise]) => ({ method, amountPaise }));
}

/** True when a bill was paid with more than one method (e.g. UPI + cash). */
export const isSplitPayment = (payments) => tenderTotals(payments).length > 1;
