"use client";

import { useRef, useState } from "react";
import Modal from "./Modal";
import {
  DEFAULT_CAPACITY,
  MAX_CAPACITY,
  MAX_LOCATION_LENGTH,
  MAX_TABLE_NAME_LENGTH,
  TABLE_STATUSES,
  TABLE_TYPES,
} from "@/lib/tables/validation";

const TYPE_LABELS = { regular: "Regular", vip: "VIP", outdoor: "Outdoor" };
const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Add one table, or edit one. New tables need a floor; a table without one
 * (from before floors existed) can be assigned here.
 */
export default function TableFormModal({ floors, table, defaultFloorId, authFetch, onSaved, onClose }) {
  const isEdit = Boolean(table);
  const unassigned = isEdit && !table.floorName;
  const initial = {
    floorId: isEdit ? (table.floorName ? String(table.floorId) : "") : defaultFloorId || "",
    tableNumber: table?.tableNumber || "",
    capacity: String(table?.capacity ?? DEFAULT_CAPACITY),
    location: table?.location || "",
    type: table?.type || "regular",
    status: table?.status || "available",
  };
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);

  const set = (field) => (e) => {
    setForm((prev) => ({ ...prev, [field]: e.target.value }));
    setErrors((prev) => ({ ...prev, [field]: undefined }));
  };

  const submit = async (e) => {
    e.preventDefault();
    if (inFlight.current) return;
    setFormError(null);
    if (!form.floorId && !unassigned) {
      setErrors({ floorId: "Select a floor" });
      return;
    }

    // Edits send only what changed, so older values (e.g. a "booked" status
    // from seed data) are left alone unless staff change them.
    const body = {};
    for (const field of Object.keys(form)) {
      if (!isEdit || form[field] !== initial[field]) body[field] = form[field];
    }
    if (body.capacity !== undefined) body.capacity = Number(body.capacity);

    inFlight.current = true;
    setSaving(true);
    try {
      const { ok, data } = await authFetch(isEdit ? `/api/admin/tables/${table._id}` : "/api/admin/tables", {
        method: isEdit ? "PUT" : "POST",
        body: JSON.stringify(body),
      });
      if (!ok) {
        if (data.errors?.length) {
          setErrors(Object.fromEntries(data.errors.map((err) => [err.field, err.message])));
        }
        setFormError(data.error || "Couldn't save the table");
        return;
      }
      onSaved(data.table);
    } catch {
      setFormError("Couldn't reach the server. Try again.");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  const field = (id, label, input, error) => (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-gray-700">
        {label}
      </label>
      {input}
      {error && <p className="mt-1 text-[11px] text-red-600">{error}</p>}
    </div>
  );
  const inputClass = (error) =>
    `w-full rounded border px-4 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-orange-500 ${
      error ? "border-red-400" : "border-gray-300"
    }`;

  return (
    <Modal
      title={isEdit ? (unassigned ? "Edit table · assign a floor" : "Edit table") : "Add a single table"}
      onClose={onClose}
      busy={saving}
      size="md"
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded border border-gray-300 px-4 py-2 text-xs font-medium text-gray-600 hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="table-form"
            disabled={saving}
            className="rounded bg-gradient-to-r from-orange-500 to-orange-600 px-4 py-2 text-xs font-medium text-white hover:from-orange-600 disabled:opacity-50"
          >
            {saving ? "Saving…" : isEdit ? "Update table" : "Add table"}
          </button>
        </div>
      }
    >
      <form id="table-form" onSubmit={submit} noValidate className="space-y-4">
        {formError && (
          <p role="alert" className="rounded border border-red-200 bg-red-50 p-2 text-xs text-red-700">
            {formError}
          </p>
        )}
        {field(
          "table-floor",
          "Floor",
          <select id="table-floor" value={form.floorId} onChange={set("floorId")} className={inputClass(errors.floorId)}>
            <option value="">{unassigned ? "Unassigned (choose later)" : "Select a floor"}</option>
            {floors.map((f) => (
              <option key={f._id} value={String(f._id)}>
                {f.name}
              </option>
            ))}
          </select>,
          errors.floorId
        )}
        {field(
          "table-name",
          "Table name",
          <input
            id="table-name"
            value={form.tableNumber}
            maxLength={MAX_TABLE_NAME_LENGTH}
            onChange={set("tableNumber")}
            placeholder="e.g. Table 01, T1, Window 3"
            className={inputClass(errors.tableNumber)}
          />,
          errors.tableNumber
        )}
        <div className="grid grid-cols-2 gap-3">
          {field(
            "table-capacity",
            "Seats",
            <input
              id="table-capacity"
              type="number"
              inputMode="numeric"
              min="1"
              max={MAX_CAPACITY}
              value={form.capacity}
              onChange={set("capacity")}
              className={inputClass(errors.capacity)}
            />,
            errors.capacity
          )}
          {field(
            "table-type",
            "Table type",
            <select id="table-type" value={form.type} onChange={set("type")} className={inputClass(errors.type)}>
              {TABLE_TYPES.map((type) => (
                <option key={type} value={type}>
                  {TYPE_LABELS[type]}
                </option>
              ))}
            </select>,
            errors.type
          )}
        </div>
        {field(
          "table-location",
          "Location (optional)",
          <input
            id="table-location"
            value={form.location}
            maxLength={MAX_LOCATION_LENGTH}
            onChange={set("location")}
            placeholder="e.g. Window side, Near bar"
            className={inputClass(errors.location)}
          />,
          errors.location
        )}
        {field(
          "table-status",
          "Status",
          <select id="table-status" value={form.status} onChange={set("status")} className={inputClass(errors.status)}>
            {!TABLE_STATUSES.includes(initial.status) && <option value={initial.status}>{capitalize(initial.status)}</option>}
            {TABLE_STATUSES.map((status) => (
              <option key={status} value={status}>
                {capitalize(status)}
              </option>
            ))}
          </select>,
          errors.status
        )}
      </form>
    </Modal>
  );
}
