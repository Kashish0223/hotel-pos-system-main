import test from "node:test";
import assert from "node:assert/strict";
import {
  describeTenders,
  isSplitPayment,
  normalizeTender,
  paymentMethodLabel,
  tenderBucket,
  tenderTotals,
  validateTenders,
} from "../../lib/finance/tenders.js";

test("₹1600 bill: ₹1000 UPI + ₹600 cash settles it exactly", () => {
  const { tenders, totalPaise, error } = validateTenders(
    [
      { method: "upi", amount: "1000", referenceNumber: "  UTR123  " },
      { method: "cash", amount: 600, details: { cashTenderedPaise: 70000 } },
    ],
    160000
  );
  assert.equal(error, undefined);
  assert.equal(totalPaise, 160000);
  assert.deepEqual(tenders, [
    { method: "upi", amountPaise: 100000, referenceNumber: "UTR123", details: null },
    { method: "cash", amountPaise: 60000, referenceNumber: null, details: { cashTenderedPaise: 70000, changeGivenPaise: 10000 } },
  ]);
  assert.equal(paymentMethodLabel(tenders), "Split (upi, cash)");
  assert.equal(describeTenders(tenders), "UPI ₹1000.00 + Cash ₹600.00");
});

test("a part-payment is allowed; paying more than is due is not", () => {
  assert.equal(validateTenders([{ method: "card", amountPaise: 50000 }], 160000).totalPaise, 50000);
  assert.equal(
    validateTenders([{ method: "upi", amount: 1000 }, { method: "cash", amount: 700 }], 160000).error,
    "Total ₹1700.00 is more than the ₹1600.00 due"
  );
});

test("each line needs a known method and a positive amount, and errors name the line", () => {
  assert.match(validateTenders([{ method: "cash", amount: 100 }, { method: "btc", amount: 50 }], 100000).error, /^Payment 2: unknown payment method "btc"/);
  assert.equal(validateTenders([{ method: "cash", amount: 0 }], 100000).error, "enter an amount greater than zero");
  assert.equal(validateTenders([{ method: "cash", amount: "abc" }], 100000).error, "enter an amount greater than zero");
  assert.equal(validateTenders([], 100000).error, "Add at least one payment method");
  assert.match(validateTenders(Array.from({ length: 6 }, () => ({ method: "cash", amount: 1 })), 100000).error, /at most 5/);
});

test("cash change is only kept when the cash given covers the amount", () => {
  const short = validateTenders([{ method: "cash", amount: 600, details: { cashTenderedPaise: 50000 } }], 160000);
  assert.equal(short.tenders[0].details, null);
  const upi = validateTenders([{ method: "upi", amount: 600, details: { cashTenderedPaise: 70000 } }], 160000);
  assert.equal(upi.tenders[0].details, null);
});

test("older method names count in the right bucket", () => {
  assert.equal(normalizeTender("CreditCard"), "card");
  assert.equal(normalizeTender("debitcard"), "card");
  assert.equal(normalizeTender(" UPI "), "upi");
  assert.equal(normalizeTender("n/c"), null);
  assert.equal(tenderBucket("creditcard"), "card");
  assert.equal(tenderBucket("btc"), "other");
  assert.equal(validateTenders([{ method: "creditcard", amount: 10 }], 100000).tenders[0].method, "card");
});

test("per-method totals across part-payments say whether a bill was split", () => {
  const payments = [
    { tender: "upi", amountPaise: 50000 },
    { tender: "cash", amountPaise: 60000 },
    { tender: "UPI", amountPaise: 50000 },
  ];
  assert.deepEqual(tenderTotals(payments), [
    { method: "upi", amountPaise: 100000 },
    { method: "cash", amountPaise: 60000 },
  ]);
  assert.equal(isSplitPayment(payments), true);
  assert.equal(isSplitPayment([{ tender: "cash", amountPaise: 1 }, { tender: "cash", amountPaise: 2 }]), false);
  assert.equal(describeTenders(tenderTotals(payments)), "UPI ₹1000.00 + Cash ₹600.00");
});
