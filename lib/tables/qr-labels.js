import QRCode from "qrcode";
import { tableQrUrl } from "./labels";

// Printable QR labels: one QR per table, each labelled with its floor and
// exact table name. Browser-only (canvas, window.open).

const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const slug = (value) =>
  String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "table";

/** Builds a QR data URL for every table, in the order given. */
export async function buildQrLabels(tables, origin = window.location.origin) {
  return Promise.all(
    tables.map(async (table) => {
      const url = tableQrUrl(origin, table._id);
      // Dark modules on white scan more reliably on printed stickers than brand orange.
      const qr = await QRCode.toDataURL(url, {
        width: 480,
        margin: 1,
        errorCorrectionLevel: "M",
        color: { dark: "#111827", light: "#ffffff" },
      });
      return {
        id: String(table._id),
        tableName: table.tableNumber,
        floorName: table.floorName || null,
        url,
        qr,
      };
    })
  );
}

const labelMarkup = (label) => `
  <section class="label">
    ${label.floorName ? `<div class="floor">${escapeHtml(label.floorName)}</div>` : ""}
    <div class="table">${escapeHtml(label.tableName)}</div>
    <img class="qr" src="${label.qr}" alt="QR code for ${escapeHtml(label.tableName)}" />
    <div class="hint">Scan to view the menu and order</div>
  </section>`;

/**
 * Writes a print-ready sheet into a window the caller opened synchronously in
 * its click handler (so pop-up blockers allow it), then prints.
 */
export function writeLabelSheet(win, labels, title) {
  const single = labels.length === 1;
  win.document.open();
  win.document.write(`<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
  @page { size: A4; margin: 10mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #111827; }
  .toolbar { display: flex; gap: 12px; align-items: center; justify-content: center; padding: 12px; font-size: 13px; }
  .toolbar button { padding: 6px 14px; border: 0; border-radius: 4px; background: #ea580c; color: #fff; cursor: pointer; }
  .sheet { display: grid; grid-template-columns: repeat(${single ? 1 : 2}, 1fr); gap: 6mm; justify-items: center; }
  .label { width: ${single ? "100mm" : "100%"}; border: 1px dashed #9ca3af; border-radius: 3mm; padding: 6mm 4mm; text-align: center; break-inside: avoid; page-break-inside: avoid; }
  .floor { font-size: 12pt; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #c2410c; }
  .table { font-size: 22pt; font-weight: 800; margin: 1mm 0 3mm; overflow-wrap: anywhere; }
  .qr { width: 55mm; height: 55mm; display: block; margin: 0 auto; }
  .hint { font-size: 9pt; color: #4b5563; margin-top: 2mm; }
  @media print { .toolbar { display: none; } }
</style>
</head>
<body>
  <div class="toolbar"><span>${labels.length} QR label${single ? "" : "s"}</span><button onclick="window.print()">Print</button></div>
  <main class="sheet">${labels.map(labelMarkup).join("")}</main>
  <script>window.addEventListener("load", function () { setTimeout(function () { window.print(); }, 200); });</script>
</body>
</html>`);
  win.document.close();
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

// Shrinks the font until the text fits on one line.
function fitText(ctx, text, weight, startSize, maxWidth) {
  let size = startSize;
  do {
    ctx.font = `${weight} ${size}px Arial, Helvetica, sans-serif`;
    size -= 2;
  } while (ctx.measureText(text).width > maxWidth && size > 12);
}

/** Downloads one label as a PNG: floor, table name, QR and a short hint. */
export async function downloadQrLabel(label) {
  const width = 600;
  const height = label.floorName ? 720 : 650;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "#d1d5db";
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, width - 4, height - 4);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";

  let y = 70;
  if (label.floorName) {
    ctx.fillStyle = "#c2410c";
    fitText(ctx, label.floorName.toUpperCase(), "bold", 32, width - 80);
    ctx.fillText(label.floorName.toUpperCase(), width / 2, y);
    y += 70;
  }
  ctx.fillStyle = "#111827";
  fitText(ctx, label.tableName, "800", 56, width - 80);
  ctx.fillText(label.tableName, width / 2, y);

  const qrSize = 440;
  const qr = await loadImage(label.qr);
  ctx.drawImage(qr, (width - qrSize) / 2, y + 30, qrSize, qrSize);

  ctx.fillStyle = "#4b5563";
  ctx.font = "24px Arial, Helvetica, sans-serif";
  ctx.fillText("Scan to view the menu and order", width / 2, height - 40);

  const link = document.createElement("a");
  link.download = `${label.floorName ? `${slug(label.floorName)}-` : ""}${slug(label.tableName)}-qr.png`;
  link.href = canvas.toDataURL("image/png");
  link.click();
}
