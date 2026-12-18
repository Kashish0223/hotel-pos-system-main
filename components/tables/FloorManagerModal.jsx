"use client";

import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import Modal from "./Modal";
import { MAX_FLOOR_NAME_LENGTH } from "@/lib/tables/validation";

/**
 * Add, rename and remove floors. Removing is blocked while a floor still has
 * tables; the server enforces the same rule.
 */
export default function FloorManagerModal({ floors, authFetch, permissions, onChanged, onClose, confirm }) {
  const [newName, setNewName] = useState("");
  const [addError, setAddError] = useState(null);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState("");
  const [rowMessage, setRowMessage] = useState({});
  const [busyId, setBusyId] = useState(null);

  const setMessage = (id, message) => setRowMessage((prev) => ({ ...prev, [id]: message }));

  const addFloor = async (e) => {
    e.preventDefault();
    if (adding) return;
    setAdding(true);
    setAddError(null);
    try {
      const { ok, data } = await authFetch("/api/admin/floors", {
        method: "POST",
        body: JSON.stringify({ name: newName }),
      });
      if (!ok) {
        setAddError(data.error || "Couldn't add the floor");
        return;
      }
      setNewName("");
      await onChanged({ added: data.floor });
    } catch {
      setAddError("Couldn't reach the server. Try again.");
    } finally {
      setAdding(false);
    }
  };

  const saveRename = async (floor) => {
    setBusyId(floor._id);
    setMessage(floor._id, null);
    try {
      const { ok, data } = await authFetch(`/api/admin/floors/${floor._id}`, {
        method: "PATCH",
        body: JSON.stringify({ name: editName }),
      });
      if (!ok) {
        setMessage(floor._id, { tone: "error", text: data.error || "Couldn't rename the floor" });
        return;
      }
      setEditingId(null);
      await onChanged({});
    } catch {
      setMessage(floor._id, { tone: "error", text: "Couldn't reach the server. Try again." });
    } finally {
      setBusyId(null);
    }
  };

  const removeFloor = async (floor) => {
    setBusyId(floor._id);
    setMessage(floor._id, null);
    try {
      const { ok, data } = await authFetch(`/api/admin/floors/${floor._id}`, { method: "DELETE" });
      if (!ok) {
        setMessage(floor._id, { tone: "error", text: data.error || "Couldn't remove the floor" });
        return;
      }
      await onChanged({ removedId: String(floor._id) });
    } catch {
      setMessage(floor._id, { tone: "error", text: "Couldn't reach the server. Try again." });
    } finally {
      setBusyId(null);
    }
  };

  const askRemove = (floor) => {
    if (floor.tableCount > 0) {
      setMessage(floor._id, {
        tone: "warning",
        text: `${floor.name} has ${floor.tableCount} table${floor.tableCount === 1 ? "" : "s"}. Move them to another floor (Edit on each table) or delete them, then remove the floor.`,
      });
      return;
    }
    confirm(`Remove ${floor.name}?`, "The floor has no tables. This can't be undone.", () => removeFloor(floor));
  };

  return (
    <Modal title="Manage floors" subtitle="Floors group your tables. Add as many as you need." onClose={onClose} size="md">
      {floors.length === 0 && <p className="mb-4 text-xs text-gray-500">No floors yet. Add your first floor below.</p>}

      <ul className="divide-y divide-gray-100 rounded border border-gray-200">
        {floors.map((floor) => {
          const editing = editingId === floor._id;
          const message = rowMessage[floor._id];
          return (
            <li key={floor._id} className="px-3 py-2">
              {editing ? (
                <form
                  className="flex flex-col gap-2 sm:flex-row sm:items-center"
                  onSubmit={(e) => {
                    e.preventDefault();
                    saveRename(floor);
                  }}
                >
                  <input
                    autoFocus
                    value={editName}
                    maxLength={MAX_FLOOR_NAME_LENGTH}
                    onChange={(e) => setEditName(e.target.value)}
                    aria-label={`New name for ${floor.name}`}
                    className="flex-1 rounded border border-gray-300 px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-orange-500"
                  />
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={busyId === floor._id}
                      className="flex-1 rounded bg-orange-500 px-3 py-2 text-xs font-medium text-white hover:bg-orange-600 disabled:opacity-50 sm:flex-none"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="flex-1 rounded border border-gray-300 px-3 py-2 text-xs text-gray-600 hover:bg-gray-50 sm:flex-none"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-gray-900">{floor.name}</p>
                    <p className="text-[11px] text-gray-500">
                      {floor.tableCount} table{floor.tableCount === 1 ? "" : "s"}
                    </p>
                  </div>
                  {permissions.canRename && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(floor._id);
                        setEditName(floor.name);
                        setMessage(floor._id, null);
                      }}
                      className="flex items-center gap-1 rounded border border-gray-200 px-2 py-1.5 text-xs text-gray-700 hover:border-orange-300 hover:text-orange-600"
                    >
                      <Pencil className="h-3 w-3" /> Rename
                    </button>
                  )}
                  {permissions.canDelete && (
                    <button
                      type="button"
                      onClick={() => askRemove(floor)}
                      disabled={busyId === floor._id}
                      className="flex items-center gap-1 rounded border border-gray-200 px-2 py-1.5 text-xs text-red-600 hover:border-red-300 disabled:opacity-50"
                    >
                      <Trash2 className="h-3 w-3" /> Remove
                    </button>
                  )}
                </div>
              )}
              {message && (
                <p
                  role="alert"
                  className={`mt-2 rounded px-2 py-1.5 text-[11px] ${
                    message.tone === "warning" ? "bg-amber-50 text-amber-800" : "bg-red-50 text-red-700"
                  }`}
                >
                  {message.text}
                </p>
              )}
            </li>
          );
        })}
      </ul>

      {permissions.canAdd && (
        <form onSubmit={addFloor} className="mt-4">
          <label htmlFor="new-floor-name" className="mb-1 block text-xs font-medium text-gray-700">
            Add a floor
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id="new-floor-name"
              value={newName}
              maxLength={MAX_FLOOR_NAME_LENGTH}
              onChange={(e) => {
                setNewName(e.target.value);
                setAddError(null);
              }}
              placeholder="e.g. First Floor, Rooftop"
              className="flex-1 rounded border border-gray-300 px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-orange-500"
            />
            <button
              type="submit"
              disabled={adding || !newName.trim()}
              className="flex items-center justify-center gap-1 rounded bg-gradient-to-r from-orange-500 to-orange-600 px-4 py-2 text-xs font-medium text-white hover:from-orange-600 disabled:opacity-50"
            >
              <Plus className="h-3 w-3" /> {adding ? "Adding…" : "Add floor"}
            </button>
          </div>
          {addError && (
            <p role="alert" className="mt-1 text-[11px] text-red-600">
              {addError}
            </p>
          )}
        </form>
      )}
    </Modal>
  );
}
