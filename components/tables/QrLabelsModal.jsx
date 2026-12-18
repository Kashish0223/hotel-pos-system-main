"use client";

import { useEffect, useState } from "react";
import { Download, Printer } from "lucide-react";
import Modal from "./Modal";
import { buildQrLabels, downloadQrLabel, writeLabelSheet } from "@/lib/tables/qr-labels";

/**
 * Shows one QR label per table (floor + exact table name beside each code),
 * with download/print per table and one print sheet for all of them.
 */
export default function QrLabelsModal({ title, subtitle, tables, onClose }) {
  const [labels, setLabels] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    buildQrLabels(tables)
      .then((built) => {
        if (!cancelled) setLabels(built);
      })
      .catch(() => {
        if (!cancelled) setError("Couldn't generate the QR codes. Close this and try again.");
      });
    return () => {
      cancelled = true;
    };
  }, [tables]);

  const print = (list, sheetTitle) => {
    const win = window.open("", "_blank");
    if (!win) {
      setError("Your browser blocked the print window. Allow pop-ups for this site and try again.");
      return;
    }
    writeLabelSheet(win, list, sheetTitle);
  };

  const download = (label) =>
    downloadQrLabel(label).catch(() => setError(`Couldn't download the label for ${label.tableName}.`));

  const single = tables.length === 1;

  return (
    <Modal
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      size={single ? "md" : "xl"}
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-gray-300 px-4 py-2 text-xs font-medium text-gray-600 hover:bg-gray-50"
          >
            Close
          </button>
          {!single && (
            <button
              type="button"
              disabled={!labels}
              onClick={() => print(labels, title)}
              className="flex items-center justify-center gap-1 rounded bg-gradient-to-r from-orange-500 to-orange-600 px-4 py-2 text-xs font-medium text-white hover:from-orange-600 disabled:opacity-50"
            >
              <Printer className="h-3.5 w-3.5" /> Print all {tables.length} labels
            </button>
          )}
        </div>
      }
    >
      {error && (
        <p role="alert" className="mb-3 rounded border border-red-200 bg-red-50 p-2 text-xs text-red-700">
          {error}
        </p>
      )}
      {!labels && !error && <p className="py-10 text-center text-xs text-gray-500">Generating QR codes…</p>}
      {labels && (
        <ul className={`grid gap-3 ${single ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4"}`}>
          {labels.map((label) => (
            <li key={label.id} data-testid="qr-label" className="rounded border border-gray-200 p-3 text-center">
              {label.floorName ? (
                <p className="text-[11px] font-bold uppercase tracking-wide text-orange-700">{label.floorName}</p>
              ) : (
                <p className="text-[11px] uppercase tracking-wide text-gray-400">No floor</p>
              )}
              <p className="break-words text-sm font-bold text-gray-900">{label.tableName}</p>
              <img
                src={label.qr}
                alt={`QR code for ${label.floorName ? `${label.floorName}, ` : ""}${label.tableName}`}
                data-url={label.url}
                className={`mx-auto my-2 ${single ? "h-56 w-56" : "h-36 w-36"}`}
              />
              {single && <p className="mb-2 break-all text-[10px] text-gray-500">{label.url}</p>}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => download(label)}
                  className="flex flex-1 items-center justify-center gap-1 rounded bg-blue-600 px-2 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
                >
                  <Download className="h-3 w-3" /> Download
                </button>
                <button
                  type="button"
                  onClick={() => print([label], `${label.floorName ? `${label.floorName} · ` : ""}${label.tableName} QR`)}
                  className="flex flex-1 items-center justify-center gap-1 rounded bg-orange-500 px-2 py-1.5 text-xs font-medium text-white hover:bg-orange-600"
                >
                  <Printer className="h-3 w-3" /> Print
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
