// scripts/check-finance-duplicates.mjs
//
// READ-ONLY report of finance records that may have been saved twice.
//
// Until the finance routes were fixed, payments, credit notes, refunds, cash
// movements and shift open/close saved their record but answered with an
// error, and the screens send no idempotency key. A staff member who pressed
// the button again created a second record. This script lists likely repeats
// for a person to review. It never writes, updates or deletes anything.
//
// Usage:
//   node scripts/check-finance-duplicates.mjs                # uses MONGODB_URI / MONGODB_NAME (.env.local)
//   node scripts/check-finance-duplicates.mjs --window=15    # minutes between repeats (default 10)
//   node scripts/check-finance-duplicates.mjs --json         # machine-readable output
//   MONGODB_URI="mongodb+srv://..." MONGODB_NAME=hotel_pos node scripts/check-finance-duplicates.mjs
//
// Tip: for production, connect as a user that only has the `read` role.

import path from "node:path";
import dotenv from "dotenv";
import { MongoClient } from "mongodb";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [key, value] = arg.replace(/^--/, "").split("=");
    return [key, value ?? true];
  })
);
const WINDOW_MINUTES = Number(args.window || 10);
const uri = process.env.MONGODB_URI || "mongodb://localhost:27017/hotel_pos";
const dbName = process.env.MONGODB_NAME || "hotel_pos";

const rupees = (paise) => `₹${(Number(paise || 0) / 100).toFixed(2)}`;
const when = (date) => (date ? new Date(date).toISOString().replace("T", " ").slice(0, 19) : "?");
const maskUri = (value) => value.replace(/\/\/[^@/]*@/, "//<credentials>@");

/**
 * Groups records by `keyOf`, then within each group finds runs whose
 * timestamps are at most WINDOW_MINUTES apart. Each run of 2+ is a suspect.
 */
function repeatedWithinWindow(records, keyOf, timeOf) {
  const groups = new Map();
  for (const record of records) {
    const key = keyOf(record);
    if (key == null) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }

  const windowMs = WINDOW_MINUTES * 60 * 1000;
  const runs = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => new Date(timeOf(a)) - new Date(timeOf(b)));
    let run = [group[0]];
    for (let i = 1; i < group.length; i++) {
      const gap = new Date(timeOf(group[i])) - new Date(timeOf(run[run.length - 1]));
      if (gap <= windowMs) run.push(group[i]);
      else {
        if (run.length > 1) runs.push(run);
        run = [group[i]];
      }
    }
    if (run.length > 1) runs.push(run);
  }
  return runs;
}

async function main() {
  const client = await MongoClient.connect(uri, { readPreference: "secondaryPreferred" });
  const db = client.db(dbName);
  const all = (name, filter = {}) => db.collection(name).find(filter).toArray();

  const [bills, payments, creditNotes, refunds, sessions, movements] = await Promise.all([
    all("bills"),
    all("payments"),
    all("credit_notes", { status: { $ne: "voided" } }),
    all("refunds"),
    all("register_sessions"),
    all("cash_movements"),
  ]);
  const billById = new Map(bills.map((b) => [String(b._id), b]));
  const creditNoteById = new Map(creditNotes.map((c) => [String(c._id), c]));
  const sections = [];

  // 1. Payments: same bill, same amount, same tender, within the window.
  sections.push({
    title: "Payments recorded more than once",
    items: repeatedWithinWindow(
      payments,
      (p) => (p.invoiceId ? `${p.invoiceId}|${p.amountPaise}|${p.tender}` : null),
      (p) => p.recordedAt || p.createdAt
    ).map((run) => ({
      summary: `${run[0].invoiceNumber || run[0].billNumber || run[0].invoiceId}: ${run.length} × ${rupees(run[0].amountPaise)} ${run[0].tender || ""}`,
      records: run.map((p) => `${p.receiptNumber || p._id} at ${when(p.recordedAt || p.createdAt)} by ${p.recordedBy || "?"}`),
    })),
  });

  // 2. Bills paid more than their total.
  const paidByBill = new Map();
  for (const p of payments) {
    if (!p.invoiceId) continue;
    paidByBill.set(String(p.invoiceId), (paidByBill.get(String(p.invoiceId)) || 0) + Number(p.amountPaise || 0));
  }
  sections.push({
    title: "Bills with more paid than their total",
    items: [...paidByBill]
      .map(([id, paid]) => ({ bill: billById.get(id), paid }))
      .filter(({ bill, paid }) => bill && Number(bill.grandTotalPaise) > 0 && paid > Number(bill.grandTotalPaise))
      .map(({ bill, paid }) => ({
        summary: `${bill.billNumber}: paid ${rupees(paid)} against a total of ${rupees(bill.grandTotalPaise)}`,
        records: [],
      })),
  });

  // 3. Credit notes: same bill, same amount and reason, within the window.
  sections.push({
    title: "Credit notes issued more than once",
    items: repeatedWithinWindow(
      creditNotes,
      (c) => (c.invoiceId ? `${c.invoiceId}|${c.amountPaise}|${c.reasonCode}` : null),
      (c) => c.issuedAt || c.createdAt
    ).map((run) => ({
      summary: `${run[0].invoiceNumber || run[0].invoiceId}: ${run.length} × ${rupees(run[0].amountPaise)} (${run[0].reasonCode})`,
      records: run.map((c) => `${c.creditNoteNumber || c._id} at ${when(c.issuedAt || c.createdAt)} by ${c.issuedBy || "?"}`),
    })),
  });

  // 4. Refunds: same credit note, same amount and tender, within the window;
  //    and credit notes refunded beyond their amount.
  sections.push({
    title: "Refunds processed more than once",
    items: repeatedWithinWindow(
      refunds,
      (r) => (r.creditNoteId ? `${r.creditNoteId}|${r.amountPaise}|${r.tender}` : null),
      (r) => r.processedAt || r.createdAt
    ).map((run) => ({
      summary: `${run[0].creditNoteNumber || run[0].creditNoteId}: ${run.length} × ${rupees(run[0].amountPaise)} ${run[0].tender || ""}`,
      records: run.map((r) => `${r.refundNumber || r._id} at ${when(r.processedAt || r.createdAt)} by ${r.processedBy || "?"}`),
    })),
  });
  const refundedByNote = new Map();
  for (const r of refunds) {
    if (!r.creditNoteId) continue;
    refundedByNote.set(String(r.creditNoteId), (refundedByNote.get(String(r.creditNoteId)) || 0) + Number(r.amountPaise || 0));
  }
  sections.push({
    title: "Credit notes refunded beyond their amount",
    items: [...refundedByNote]
      .map(([id, refunded]) => ({ note: creditNoteById.get(id), refunded }))
      .filter(({ note, refunded }) => note && refunded > Number(note.amountPaise || 0))
      .map(({ note, refunded }) => ({
        summary: `${note.creditNoteNumber}: refunded ${rupees(refunded)} against ${rupees(note.amountPaise)}`,
        records: [],
      })),
  });

  // 5. Shifts: the open route refuses a second open shift, so a retry can't
  //    double-open; a race could, and would leave two open shifts.
  const openByRegister = new Map();
  for (const s of sessions.filter((s) => s.status === "open")) {
    if (!openByRegister.has(s.registerId)) openByRegister.set(s.registerId, []);
    openByRegister.get(s.registerId).push(s);
  }
  sections.push({
    title: "Registers with more than one open shift",
    items: [...openByRegister]
      .filter(([, list]) => list.length > 1)
      .map(([registerId, list]) => ({
        summary: `${registerId}: ${list.length} open shifts`,
        records: list.map((s) => `${s.sessionNumber || s._id} opened ${when(s.openedAt || s.createdAt)} by ${s.openedBy || "?"}`),
      })),
  });
  // 6. Cash movements: same shift, type and amount, within the window.
  sections.push({
    title: "Cash movements recorded more than once",
    items: repeatedWithinWindow(
      movements,
      (m) => (m.sessionId ? `${m.sessionId}|${m.type}|${m.amountPaise}` : null),
      (m) => m.createdAt
    ).map((run) => ({
      summary: `${run[0].sessionNumber || run[0].sessionId}: ${run.length} × ${run[0].type} ${rupees(run[0].amountPaise)}`,
      records: run.map((m) => `${m.movementNumber || m._id} at ${when(m.createdAt)} by ${m.recordedBy || "?"}`),
    })),
  });

  // 7. Orders that ended up on more than one bill.
  const billsByOrder = new Map();
  for (const bill of bills.filter((b) => !["void", "voided", "cancelled"].includes(String(b.status).toLowerCase()))) {
    for (const orderId of bill.orderIds || []) {
      const key = String(orderId);
      if (!billsByOrder.has(key)) billsByOrder.set(key, []);
      billsByOrder.get(key).push(bill);
    }
  }
  sections.push({
    title: "Orders billed more than once",
    items: [...billsByOrder]
      .filter(([, list]) => list.length > 1)
      .map(([orderId, list]) => ({
        summary: `order ${orderId}: ${list.length} bills`,
        records: list.map((b) => `${b.billNumber} at ${when(b.createdAt)} for ${rupees(b.grandTotalPaise)}`),
      })),
  });

  await client.close();

  const scanned = { bills: bills.length, payments: payments.length, creditNotes: creditNotes.length, refunds: refunds.length, shifts: sessions.length, cashMovements: movements.length };
  const suspects = sections.reduce((n, s) => n + s.items.length, 0);

  if (args.json) {
    console.log(JSON.stringify({ database: dbName, windowMinutes: WINDOW_MINUTES, scanned, suspects, sections }, null, 2));
    return;
  }

  console.log(`Finance duplicate check (read-only) — ${maskUri(uri)} / ${dbName}`);
  console.log(`Repeats counted when identical records are at most ${WINDOW_MINUTES} min apart.`);
  console.log(`Scanned: ${Object.entries(scanned).map(([k, v]) => `${v} ${k}`).join(", ")}\n`);
  for (const section of sections) {
    console.log(`${section.items.length ? "⚠" : "✓"} ${section.title}: ${section.items.length}`);
    for (const item of section.items) {
      console.log(`    ${item.summary}`);
      for (const line of item.records) console.log(`      - ${line}`);
    }
  }
  console.log(
    suspects
      ? `\n${suspects} item(s) to review. These are possible repeats, not proof: two genuine part-payments of the same amount look the same. Check each one before voiding anything.`
      : "\nNo likely duplicates found."
  );
}

main().catch((error) => {
  console.error("Duplicate check failed:", error.message);
  process.exit(1);
});
