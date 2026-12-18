"use client";

import { useRef, useState } from "react";
import { v4 as uuidv4 } from "uuid";
import Modal from "./Modal";
import {
  DEFAULT_CAPACITY,
  MAX_BATCH_SIZE,
  MAX_CAPACITY,
  MAX_TABLE_NAME_LENGTH,
  normalizeName,
  validateBatchNames,
} from "@/lib/tables/validation";

const pad = (n) => String(n).padStart(2, "0");

const resized = (names, count) =>
  names.length >= count ? names.slice(0, count) : [...names, ...Array(count - names.length).fill("")];

/**
 * Pick one floor, say how many tables, name each row, save once. Every table
 * in the batch lands on the chosen floor; the server saves all rows or none.
 */
export default function BulkCreateTablesModal({ floors, initialFloorId, authFetch, onCreated, onFloorMissing, onClose }) {
  const [floorId, setFloorId] = useState(initialFloorId || "");
  const [countInput, setCountInput] = useState("");
  const [names, setNames] = useState([]);
  const [capacity, setCapacity] = useState(String(DEFAULT_CAPACITY));
  const [prefix, setPrefix] = useState("Table ");
  const [pendingCount, setPendingCount] = useState(null);
  const [countError, setCountError] = useState(null);
  const [rowErrors, setRowErrors] = useState({});
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [savedRows, setSavedRows] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const attempt = useRef({ signature: null, batchId: null });
  // State updates land after the next render; the ref stops a second click in the same tick.
  const inFlight = useRef(false);
  const inputs = useRef([]);

  const floorName = floors.find((f) => String(f._id) === floorId)?.name;

  const applyCount = (count) => {
    setNames((prev) => resized(prev, count));
    setRowErrors((prev) => Object.fromEntries(Object.entries(prev).filter(([row]) => Number(row) <= count)));
    setPendingCount(null);
  };

  const handleCountChange = (value) => {
    setCountInput(value);
    setPendingCount(null);
    setCountError(null);
    if (value.trim() === "") return; // clearing the box keeps the rows

    const count = Number(value);
    if (!Number.isInteger(count) || count < 1) {
      setCountError("Enter a whole number of tables");
      return;
    }
    if (count > MAX_BATCH_SIZE) {
      setCountError(`You can create up to ${MAX_BATCH_SIZE} tables at a time`);
      return;
    }
    // Never drop rows that already have names without asking.
    if (count < names.length && names.slice(count).some((n) => n.trim())) {
      setPendingCount(count);
      return;
    }
    applyCount(count);
  };

  const setName = (index, value) => {
    setNames((prev) => prev.map((n, i) => (i === index ? value : n)));
    setRowErrors((prev) => {
      if (!prev[index + 1]) return prev;
      const next = { ...prev };
      delete next[index + 1];
      return next;
    });
  };

  // Pasting a list (one name per line) fills this row and the ones after it.
  const handlePaste = (index, e) => {
    const lines = e.clipboardData
      .getData("text")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length < 2) return;
    e.preventDefault();
    const needed = Math.min(Math.max(names.length, index + lines.length), MAX_BATCH_SIZE);
    setNames((prev) => {
      const next = resized(prev, needed);
      lines.slice(0, needed - index).forEach((line, offset) => {
        next[index + offset] = line;
      });
      return next;
    });
    setCountInput(String(needed));
    setRowErrors({});
  };

  const fillBlanks = () => {
    setNames((prev) => prev.map((n, i) => (n.trim() ? n : `${prefix}${pad(i + 1)}`)));
    setRowErrors({});
  };

  const focusRow = (row) => inputs.current[row - 1]?.focus();

  const submit = async (e) => {
    e.preventDefault();
    if (inFlight.current) return;
    setFormError(null);
    setSavedRows(null);
    setFieldErrors({});

    if (!floorId) {
      setFieldErrors({ floorId: "Select a floor" });
      return;
    }
    if (names.length === 0) {
      setCountError("Enter how many tables to create");
      return;
    }
    const capacityValue = Number(capacity);
    if (!Number.isInteger(capacityValue) || capacityValue < 1 || capacityValue > MAX_CAPACITY) {
      setFieldErrors({ capacity: `Seats must be a whole number from 1 to ${MAX_CAPACITY}` });
      return;
    }

    const { errors } = validateBatchNames(names);
    if (errors.length > 0) {
      setRowErrors(Object.fromEntries(errors.map((err) => [err.row, err.message])));
      setFormError("Fix the highlighted rows. Nothing was saved.");
      focusRow(errors[0].row);
      return;
    }

    const payload = { floorId, names: names.map(normalizeName), capacity: capacityValue };
    // The same batch id on a retry lets the server return what it already saved.
    const signature = JSON.stringify(payload);
    if (attempt.current.signature !== signature) {
      attempt.current = { signature, batchId: uuidv4() };
    }

    inFlight.current = true;
    setSubmitting(true);
    try {
      const { ok, status, data } = await authFetch("/api/admin/tables/bulk", {
        method: "POST",
        body: JSON.stringify({ ...payload, batchId: attempt.current.batchId }),
      });
      if (ok) {
        onCreated(data);
        return;
      }
      if (data.errors?.length) {
        setRowErrors(Object.fromEntries(data.errors.map((err) => [err.row, err.message])));
        focusRow(data.errors[0].row);
      }
      if (data.field && data.field !== "names") setFieldErrors({ [data.field]: data.error });
      if (data.savedRows) setSavedRows(data.savedRows);
      setFormError(data.error || "Couldn't save the tables.");
      if (status === 404 && data.field === "floorId") onFloorMissing?.();
    } catch {
      setFormError("Couldn't reach the server. Your rows are still here; press Create again to retry safely.");
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };

  const count = names.length;
  const filled = names.filter((n) => n.trim()).length;

  return (
    <Modal
      title="Create tables"
      subtitle="Each table gets its own QR code. All tables in this batch go on the floor you pick."
      onClose={onClose}
      busy={submitting}
      size="lg"
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[11px] text-gray-500">
            {count > 0 ? `${filled} of ${count} named` : "Enter how many tables you need"}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="flex-1 rounded border border-gray-300 px-4 py-2 text-xs font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-50 sm:flex-none"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="bulk-create-tables"
              disabled={submitting || count === 0 || pendingCount !== null}
              className="flex-1 rounded bg-gradient-to-r from-orange-500 to-orange-600 px-4 py-2 text-xs font-medium text-white hover:from-orange-600 disabled:opacity-50 sm:flex-none"
            >
              {submitting ? "Saving…" : count > 0 ? `Create ${count} table${count === 1 ? "" : "s"}` : "Create tables"}
            </button>
          </div>
        </div>
      }
    >
      <form id="bulk-create-tables" onSubmit={submit} noValidate>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="sm:col-span-1">
            <label htmlFor="bulk-floor" className="mb-1 block text-xs font-medium text-gray-700">
              Floor
            </label>
            <select
              id="bulk-floor"
              value={floorId}
              onChange={(e) => {
                setFloorId(e.target.value);
                setFieldErrors({});
                setRowErrors({});
                setFormError(null);
              }}
              className={`w-full rounded border px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-orange-500 ${
                fieldErrors.floorId ? "border-red-400" : "border-gray-300"
              }`}
            >
              <option value="">Select a floor</option>
              {floors.map((f) => (
                <option key={f._id} value={String(f._id)}>
                  {f.name}
                </option>
              ))}
            </select>
            {fieldErrors.floorId && <p className="mt-1 text-[11px] text-red-600">{fieldErrors.floorId}</p>}
          </div>
          <div>
            <label htmlFor="bulk-count" className="mb-1 block text-xs font-medium text-gray-700">
              How many tables?
            </label>
            <input
              id="bulk-count"
              type="number"
              inputMode="numeric"
              min="1"
              max={MAX_BATCH_SIZE}
              value={countInput}
              onChange={(e) => handleCountChange(e.target.value)}
              placeholder="e.g. 10"
              className={`w-full rounded border px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-orange-500 ${
                countError ? "border-red-400" : "border-gray-300"
              }`}
            />
            {countError && <p className="mt-1 text-[11px] text-red-600">{countError}</p>}
          </div>
          <div>
            <label htmlFor="bulk-capacity" className="mb-1 block text-xs font-medium text-gray-700">
              Seats per table
            </label>
            <input
              id="bulk-capacity"
              type="number"
              inputMode="numeric"
              min="1"
              max={MAX_CAPACITY}
              value={capacity}
              onChange={(e) => {
                setCapacity(e.target.value);
                setFieldErrors((prev) => ({ ...prev, capacity: undefined }));
              }}
              className={`w-full rounded border px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-orange-500 ${
                fieldErrors.capacity ? "border-red-400" : "border-gray-300"
              }`}
            />
            {fieldErrors.capacity && <p className="mt-1 text-[11px] text-red-600">{fieldErrors.capacity}</p>}
          </div>
        </div>

        {pendingCount !== null && (
          <div role="alert" className="mt-3 rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <p>
              Rows {pendingCount + 1}–{names.length} already have names. Remove those rows?
            </p>
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={() => applyCount(pendingCount)}
                className="rounded bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700"
              >
                Remove rows {pendingCount + 1}–{names.length}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingCount(null);
                  setCountInput(String(names.length));
                }}
                className="rounded border border-amber-300 px-3 py-1.5 text-xs text-amber-900 hover:bg-amber-100"
              >
                Keep them
              </button>
            </div>
          </div>
        )}

        {formError && (
          <div role="alert" className="mt-3 rounded border border-red-200 bg-red-50 p-3 text-xs text-red-700">
            <p>{formError}</p>
            {savedRows?.length > 0 && (
              <p className="mt-1">
                Saved: {savedRows.map((r) => `row ${r.row} (${r.name})`).join(", ")}. Remove the rows that were saved before
                trying again.
              </p>
            )}
          </div>
        )}

        {count > 0 && (
          <>
            <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
              <p className="text-xs font-medium text-gray-700">
                Table names{floorName ? ` on ${floorName}` : ""}
                <span className="ml-1 font-normal text-gray-500">(paste a list to fill several rows)</span>
              </p>
              <div className="flex items-center gap-2">
                <input
                  value={prefix}
                  onChange={(e) => setPrefix(e.target.value)}
                  aria-label="Name prefix for empty rows"
                  className="w-24 rounded border border-gray-300 px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-orange-500"
                />
                <button
                  type="button"
                  onClick={fillBlanks}
                  className="whitespace-nowrap rounded border border-gray-300 px-3 py-1.5 text-xs text-gray-700 hover:border-orange-300 hover:text-orange-600"
                >
                  Fill empty rows
                </button>
              </div>
            </div>

            <ol className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {names.map((name, index) => {
                const row = index + 1;
                const error = rowErrors[row];
                return (
                  <li key={index}>
                    <div className="flex items-center gap-2">
                      <span className="w-6 shrink-0 text-right text-[11px] text-gray-400">{row}</span>
                      <input
                        ref={(el) => {
                          inputs.current[index] = el;
                        }}
                        value={name}
                        maxLength={MAX_TABLE_NAME_LENGTH}
                        onChange={(e) => setName(index, e.target.value)}
                        onPaste={(e) => handlePaste(index, e)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            inputs.current[index + 1]?.focus();
                          }
                        }}
                        aria-label={`Table ${row} name`}
                        aria-invalid={Boolean(error)}
                        placeholder="Table name"
                        className={`w-full rounded border px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-orange-500 ${
                          error ? "border-red-400 bg-red-50" : "border-gray-300"
                        }`}
                      />
                    </div>
                    {error && <p className="ml-8 mt-0.5 text-[11px] text-red-600">{error}</p>}
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </form>
    </Modal>
  );
}
