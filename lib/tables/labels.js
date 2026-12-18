// How a table reads everywhere staff or guests see it: Tables screen, QR
// labels, order lists and KOTs. Safe to import from client components.

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Natural order, so "Table 2" sorts before "Table 10". */
export const compareTableNames = (a, b) => collator.compare(a || "", b || "");

/** "dine-in", "room-service" or "takeaway", whichever shape the order stored it in. */
export function orderTypeKey(order) {
  const raw = String(
    (typeof order?.orderType === "object" ? order.orderType?.en : order?.orderType) || "dine-in"
  ).toLowerCase();
  if (raw.includes("room")) return "room-service";
  if (raw.includes("take")) return "takeaway";
  return "dine-in";
}

/** The table name stored on an order, from whichever field that flow used. */
export function getOrderTableName(order) {
  if (!order) return "";
  if (order.tableId && order.tableNumber) return String(order.tableNumber);
  const name =
    order.customerInfo?.table ||
    order.customerInfo?.tableNumber ||
    order.tableNumber ||
    order.table;
  return name ? String(name) : "";
}

/** "First Floor · T-01", or just "T-01" when the table has no floor. */
export function withFloor(name, floorName) {
  if (!name) return "";
  return floorName ? `${floorName} · ${name}` : name;
}

/** "First Floor · Table 01". Avoids "Table Table 01" when the name already says it. */
export function tableLabel(name, floorName) {
  if (!name) return "";
  const display = /^table\b/i.test(name) ? name : `Table ${name}`;
  return withFloor(display, floorName);
}

export function getOrderTableLabel(order) {
  return tableLabel(getOrderTableName(order), order?.floorName);
}

/** The URL printed in a table's QR code. The id never changes when names do. */
export function tableQrUrl(origin, tableId) {
  return `${origin}/customer/menu?tableId=${encodeURIComponent(String(tableId))}`;
}
