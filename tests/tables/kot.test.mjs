import test from "node:test";
import assert from "node:assert/strict";
import { buildKotHtml } from "../../lib/kot.js";
import { PLACEHOLDER_ADDRESS, PLACEHOLDER_PHONE } from "../../lib/restaurant-info.js";

const settings = { general: { restaurantName: "Spice <Garden>", gst: "24ABCDE1234F1Z5", fssai: "123" } };
const item = { name: "Paneer Tikka", price: 340, quantity: 2, tax: 5 };

const placeLine = (html) => html.match(/<div>(Table|Room) : [^<]*<\/div>/)?.[0] ?? null;

test("guest QR order prints its floor and table", () => {
  const html = buildKotHtml(
    { _id: "665f00000000000000000abc", orderType: "dine-in", tableId: "t1", tableNumber: "Table 01", floorName: "Second Floor", customerInfo: { tableNumber: "Table 01" }, items: [item] },
    settings
  );
  assert.equal(placeLine(html), "<div>Table : Second Floor · Table 01</div>");
});

test("staff order without a floor prints just the table; room service prints the room; takeaway prints neither", () => {
  assert.equal(placeLine(buildKotHtml({ _id: "x", orderType: "dine-in", customerInfo: { table: "A1" }, items: [item] }, settings)), "<div>Table : A1</div>");
  assert.equal(placeLine(buildKotHtml({ _id: "x", orderType: "room-service", customerInfo: { room: "204" }, items: [item] }, settings)), "<div>Room : 204</div>");
  assert.equal(placeLine(buildKotHtml({ _id: "x", orderType: { en: "Takeaway" }, customerInfo: { table: "A1" }, items: [item] }, settings)), null);
});

test("totals, tax split, settings and escaping", () => {
  const html = buildKotHtml(
    { _id: "x", orderType: "dine-in", tableNumber: "<b>T1</b>", items: [item, { name: { en: "Naan", ja: "ナン" }, price: 50, quantity: 1, tax: 5 }] },
    settings
  );
  assert.match(html, /<span>Subtotal :<\/span>\s*<span>730\.00<\/span>/);
  assert.match(html, /CGST \(2\.5%\)<\/span>\s*<span>18\.25<\/span>/);
  assert.match(html, /<span>Total :<\/span>\s*<span>767\.00<\/span>/);
  assert.match(html, />Naan</);
  assert.match(html, /Spice &lt;Garden&gt;/);
  assert.match(html, /24ABCDE1234F1Z5/);
  assert.ok(!html.includes("<b>T1</b>"), "table names are escaped");
});

test("header uses the address and phone from Settings, else the placeholders", () => {
  const order = { _id: "x", orderType: "takeaway", items: [item] };

  const placeholder = buildKotHtml(order, { general: { restaurantName: "Cafe" } });
  assert.ok(placeholder.includes(PLACEHOLDER_ADDRESS) && placeholder.includes(PLACEHOLDER_PHONE));
  assert.ok(!placeholder.includes("JALISANA") && !placeholder.includes("951625"), "old demo address is gone");

  const own = buildKotHtml(order, { general: { address: "12 MG Road, Pune", phone: "+91 98220 11111" } });
  assert.ok(own.includes("12 MG Road, Pune") && own.includes("+91 98220 11111"));
  assert.ok(!own.includes(PLACEHOLDER_ADDRESS));
});
