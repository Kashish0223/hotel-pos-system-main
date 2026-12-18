import { getOrderTableName, orderTypeKey, withFloor } from "./tables/labels.js";
import { restaurantContact } from "./restaurant-info.js";

// Kitchen order ticket (80mm). Printed by the POS when an order is placed and
// from the Orders screen for any order, including guest QR orders.
// Browser-only: printing goes through a hidden iframe.

const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// QR orders can store names per language ({ en, ja }).
const itemName = (name) =>
  name && typeof name === "object" ? name.en || Object.values(name)[0] || "Unknown" : name || "Unknown";

const formatPrice = (val) => Number(val || 0).toFixed(2);

const formatDateTime = () => {
  const date = new Date();
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const year = date.getFullYear();
  let hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const ampm = hours >= 12 ? "PM" : "AM";
  hours = hours % 12 || 12;
  return `${day}-${month}-${year} ${hours}:${minutes} ${ampm}`;
};

/** "Table : First Floor · Table 01", "Room : 204", or "" for takeaway. */
function placeLine(order) {
  const type = orderTypeKey(order);
  if (type === "room-service") {
    return order.customerInfo?.room ? `Room : ${escapeHtml(order.customerInfo.room)}` : "";
  }
  const tableName = getOrderTableName(order);
  return type === "dine-in" && tableName ? `Table : ${escapeHtml(withFloor(tableName, order.floorName))}` : "";
}

export function buildKotHtml(order, settings) {
  const general = settings?.general || {};
  const companyName = general.restaurantName || "Hotel-POS";
  const { address: companyAddress, phone: companyPhone } = restaurantContact(settings);
  const companyEmail = general.email || "contact@hotel-pos.com";
  const id = String(order._id || "");
  const saleNo = order.saleNo || order.billNumber || id.slice(-10) || "N/A";
  const deliveryCallNo = order.deliveryCallNo || id.slice(-2) || "38";
  const tableLine = placeLine(order);

  const lines = order.items.map((i) => {
    const qty = Number(i.quantity || 1);
    const rate = Number(i.price || 0);
    const taxAmount = (rate * qty * Number(i.tax || 0)) / 100;
    return { name: itemName(i.name), qty, rate, taxAmount, total: rate * qty + taxAmount };
  });
  const subtotal = lines.reduce((sum, l) => sum + l.rate * l.qty, 0);
  const totalItemTax = lines.reduce((sum, l) => sum + l.taxAmount, 0);
  const grandTotal = subtotal + totalItemTax;
  // Item tax is split evenly into CGST/SGST, at the first item's rate.
  const itemTaxPercent = order.items.length > 0 ? Number(order.items[0].tax || 0) : 0;
  const halfPercent = (itemTaxPercent / 2).toFixed(1);

  const itemsHTML = lines
    .map(
      (l) => `
        <tr>
          <td style="padding:2px 0;">${escapeHtml(l.name)}</td>
          <td style="text-align:center;">${l.qty}</td>
          <td style="text-align:right;">${formatPrice(l.rate)}</td>
          <td style="text-align:right;">${formatPrice(l.taxAmount)}</td>
          <td style="text-align:right;">${formatPrice(l.total)}</td>
        </tr>`
    )
    .join("");

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  <title>GST Invoice - KOT</title>
  <style>
    body { font-family: monospace; font-size: 11px; width: 80mm; margin: 0 auto; padding: 5px 8px; line-height: 1.3; }
    .center { text-align: center; }
    .bold { font-weight: bold; }
    .small { font-size: 9px; border-bottom:1px solid #000 }
    table { width: 100%; border-collapse: collapse; margin-top: 5px; }
    th { border-bottom: 1px solid #000; }
    th, td { padding: 1px 0; }
    th:nth-child(2), td:nth-child(2) { text-align: center; width: 10%; }
    th:nth-child(3), td:nth-child(3), th:nth-child(4), td:nth-child(4), th:nth-child(5), td:nth-child(5) { text-align: right; width: 15%; }
    .totals, .tax-summary { margin-top: 4px; border-top: 1px solid #000; padding-top: 2px; }
    .totals, .gst-summary { margin-top: 4px; border-top: 1px solid #000; padding-top: 2px; }
    .totals div, .tax-summary div { display: flex; justify-content: space-between; margin: 2px 0; font-size: 10px; }
    .totals div, .gst-summary div { font-size: 10px; }
    .footer { margin-top: 10px; font-size: 9px; text-align: center; line-height: 1.4; }
  </style>
</head>
<body>
  <div class="center" style="line-height:1.3;border-bottom:1px solid #000; margin-bottom:6px;">
    <div class="bold" style="font-size:13px;">${escapeHtml(companyName)}</div>
    <div style="font-size:10px;">${escapeHtml(companyAddress)}</div>
    <div class="center small">☎ ${escapeHtml(companyPhone)} |✉️ ${escapeHtml(companyEmail)}</div>
  </div>

  <div class="small">
    <div>Date : ${formatDateTime()}</div>
    <div>Sale No : ${escapeHtml(saleNo)}</div>
    ${tableLine ? `<div>${tableLine}</div>` : ""}
  </div>

  <table>
    <thead>
      <tr>
        <th>Item</th>
        <th>Qty</th>
        <th>Rate</th>
        <th>Tax</th>
        <th>Total</th>
      </tr>
    </thead>
    <tbody>
      ${itemsHTML}
    </tbody>
  </table>

  <div class="totals">
    <div>
      <span>Subtotal :</span>
      <span>${formatPrice(subtotal)}</span>
    </div>
  </div>

  ${totalItemTax > 0 ? `
    <div class="tax-summary">
      <div class="bold">Tax Collection Summary</div>
      <div>
        <span>CGST (${halfPercent}%)</span>
        <span>${formatPrice(totalItemTax / 2)}</span>
      </div>
      <div>
        <span>SGST (${halfPercent}%)</span>
        <span>${formatPrice(totalItemTax / 2)}</span>
      </div>
      <div class="bold">
        <span>Total Tax :</span>
        <span>${formatPrice(totalItemTax)}</span>
      </div>
    </div>
  ` : ""}

  <div class="totals">
    <div>
      <span>Total :</span>
      <span>${formatPrice(Math.round(grandTotal))}</span>
    </div>
  </div>

  <div class="gst-summary small">
    <div><span>GST No :</span><span>${escapeHtml(general.gst || "")}</span></div>
  </div>

  <div class="footer">
    <div>FSSAI : ${escapeHtml(general.fssai || "")}</div>
    <div>Delivery Call No : ${escapeHtml(deliveryCallNo)}</div>
  </div>
</body>
</html>`;
}

/** Prints the KOT through a hidden iframe. Returns false when there is nothing to print. */
export function printKot(order, settings) {
  if (!order || !Array.isArray(order.items) || order.items.length === 0) return false;
  const html = buildKotHtml(order, settings);

  const iframe = document.createElement("iframe");
  Object.assign(iframe.style, { position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0" });
  document.body.appendChild(iframe);

  iframe.onload = () => {
    const doc = iframe.contentDocument || iframe.contentWindow.document;
    doc.open();
    doc.write(html);
    doc.close();

    setTimeout(() => {
      iframe.contentWindow.focus();
      iframe.contentWindow.print();
      setTimeout(() => document.body.removeChild(iframe), 1000);
    }, 600);
  };
  iframe.src = "about:blank";
  return true;
}
