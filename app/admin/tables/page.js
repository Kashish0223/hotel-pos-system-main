"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Layers, Pencil, Plus, Printer, QrCode, Trash2, Users } from "lucide-react";
import { useAuth } from "@/lib/auth";
import AdminHeader from "@/components/AdminHeader";
import { useAlert } from "../../../context/AlertContext";
import { useAuthToken } from "@/lib/useAuthToken";
import { compareTableNames } from "@/lib/tables/labels";
import FloorTabs from "@/components/tables/FloorTabs";
import FloorManagerModal from "@/components/tables/FloorManagerModal";
import BulkCreateTablesModal from "@/components/tables/BulkCreateTablesModal";
import TableFormModal from "@/components/tables/TableFormModal";
import QrLabelsModal from "@/components/tables/QrLabelsModal";

const SELECTED_FLOOR_KEY = "tables.selectedFloor";

const getTableStatusColor = (status) => {
  switch (status) {
    case "available":
      return "bg-green-100 text-green-800 border-green-200";
    case "occupied":
      return "bg-red-100 text-red-800 border-red-200";
    case "reserved":
      return "bg-blue-100 text-blue-800 border-blue-200";
    case "maintenance":
      return "bg-yellow-100 text-yellow-800 border-yellow-200";
    default:
      return "bg-gray-100 text-gray-800 border-gray-200";
  }
};

const getTableTypeIcon = (type) => {
  switch (type) {
    case "vip":
      return "👑";
    case "outdoor":
      return "🌿";
    default:
      return "🍽️";
  }
};

const readStoredFloor = () => {
  try {
    return localStorage.getItem(SELECTED_FLOOR_KEY);
  } catch {
    return null;
  }
};

// Keeps the preferred tab if it still exists, else the first floor.
const pickTab = (preferred, { floors, unassignedCount }) => {
  const valid = (key) =>
    key === "all"
      ? floors.length > 0
      : key === "unassigned"
        ? unassignedCount > 0
        : floors.some((f) => String(f._id) === key);
  if (preferred && valid(preferred)) return preferred;
  if (floors.length > 0) return String(floors[0]._id);
  return unassignedCount > 0 ? "unassigned" : null;
};

export default function AdminTablesManagement() {
  const { user, hasPermission } = useAuth();
  const token = useAuthToken();
  const { showAlert } = useAlert();
  const can = (permission) => hasPermission(user, permission);

  const [floors, setFloors] = useState([]);
  const [unassignedCount, setUnassignedCount] = useState(0);
  const [floorsLoaded, setFloorsLoaded] = useState(false);
  const [selected, setSelected] = useState(null); // floor id | "unassigned" | "all"
  // Tables are stored with the tab they were loaded for, so a slow response
  // for one floor can never show up under another.
  const [loaded, setLoaded] = useState({ key: null, tables: [] });
  const [tablesVersion, setTablesVersion] = useState(0);
  const [loadError, setLoadError] = useState(null);

  const [showFloorManager, setShowFloorManager] = useState(false);
  const [bulkFloorId, setBulkFloorId] = useState(null);
  const [tableForm, setTableForm] = useState(null); // { table } for edit, { floorId } for add
  const [labelSet, setLabelSet] = useState(null); // { title, subtitle, tables }

  const authFetch = useCallback(
    async (url, options = {}) => {
      const response = await fetch(url, {
        ...options,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...options.headers },
      });
      const data = await response.json().catch(() => ({}));
      return { ok: response.ok, status: response.status, data };
    },
    [token]
  );

  const loadFloors = useCallback(async () => {
    const { ok, data } = await authFetch("/api/admin/floors");
    if (!ok) throw new Error(data.error || "Couldn't load floors");
    setFloors(data.floors);
    setUnassignedCount(data.unassignedCount);
    setFloorsLoaded(true);
    return data;
  }, [authFetch]);

  useEffect(() => {
    if (!token) return;
    loadFloors()
      .then((data) => setSelected((current) => current || pickTab(readStoredFloor(), data)))
      .catch((error) => setLoadError(error.message));
  }, [token, loadFloors]);

  useEffect(() => {
    if (!selected) return;
    try {
      localStorage.setItem(SELECTED_FLOOR_KEY, selected);
    } catch {
      // Remembering the tab is a convenience only.
    }
  }, [selected]);

  const requestSeq = useRef(0);
  useEffect(() => {
    if (!token || !selected) return;
    const seq = ++requestSeq.current;
    setLoadError(null);
    authFetch(`/api/admin/tables?floor=${encodeURIComponent(selected)}`)
      .then(({ ok, data }) => {
        if (seq !== requestSeq.current) return;
        if (!ok) throw new Error(data.error || "Couldn't load tables");
        setLoaded({ key: selected, tables: data });
      })
      .catch((error) => {
        if (seq !== requestSeq.current) return;
        setLoaded({ key: selected, tables: [] });
        setLoadError(error.message);
      });
  }, [token, selected, tablesVersion, authFetch]);

  const refresh = useCallback(
    async (nextTab) => {
      const data = await loadFloors();
      setSelected((current) => pickTab(nextTab ?? current, data));
      setTablesVersion((v) => v + 1);
    },
    [loadFloors]
  );

  const loading = Boolean(selected) && loaded.key !== selected;
  const tables = loaded.key === selected ? loaded.tables : [];
  const selectedFloor = floors.find((f) => String(f._id) === selected);
  const creatableFloorId = selectedFloor ? String(selectedFloor._id) : floors[0] ? String(floors[0]._id) : "";

  const groups = useMemo(() => {
    const sorted = [...tables].sort((a, b) => compareTableNames(a.tableNumber, b.tableNumber));
    if (selected !== "all") {
      return [{ key: selected, title: selectedFloor?.name || "Unassigned", floorId: selectedFloor?._id, tables: sorted }];
    }
    const byFloor = new Map(
      floors.map((f) => [String(f._id), { key: String(f._id), title: f.name, floorId: f._id, tables: [] }])
    );
    const unassigned = { key: "unassigned", title: "Unassigned", tables: [] };
    for (const table of sorted) {
      const group = table.floorName ? byFloor.get(String(table.floorId)) : null;
      (group || unassigned).tables.push(table);
    }
    return [...byFloor.values(), unassigned].filter((g) => g.tables.length > 0);
  }, [tables, selected, selectedFloor, floors]);

  const canManageFloors = can("add_table") || can("edit_table") || can("delete_table");

  const openCreateTables = (floorId) => {
    if (floors.length === 0) {
      setShowFloorManager(true);
      return;
    }
    setBulkFloorId(floorId || creatableFloorId);
  };

  const handleBatchCreated = async ({ floor, tables: created, replayed }) => {
    setBulkFloorId(null);
    // Land on the floor the tables were actually saved to.
    await refresh(String(floor._id));
    setLabelSet({
      title: `${created.length} table${created.length === 1 ? "" : "s"} ${replayed ? "already saved" : "created"} on ${floor.name}`,
      subtitle: "Each table has its own QR code. Print them all at once or one by one.",
      tables: created,
    });
  };

  const handleTableSaved = async (table) => {
    const isNew = !tableForm?.table;
    setTableForm(null);
    await refresh(isNew && table?.floorId ? String(table.floorId) : undefined);
  };

  const handleFloorsChanged = async ({ added, removedId }) => {
    const next = added ? String(added._id) : removedId === selected ? null : undefined;
    await refresh(next);
  };

  const confirm = (title, message, onYes) =>
    showAlert("question", title, message, [{ text: "Yes", onPress: onYes }, { text: "No" }]);

  const handleDelete = (table) =>
    confirm(
      "Delete this table?",
      `${table.floorName ? `${table.floorName} · ` : ""}${table.tableNumber} will be removed. Its printed QR code will stop working.`,
      async () => {
        const { ok, data } = await authFetch(`/api/admin/tables/${table._id}`, { method: "DELETE" });
        if (!ok) {
          showAlert("error", "Couldn't delete table", data.error || "Try again.", [{ text: "Okay" }]);
          return;
        }
        await refresh();
      }
    );

  const showLabels = (title, list, subtitle) => setLabelSet({ title, subtitle, tables: list });

  const headerActions = (
    <div className="flex w-full flex-wrap gap-2 sm:w-auto">
      {canManageFloors && (
        <button
          onClick={() => setShowFloorManager(true)}
          className="flex flex-1 items-center justify-center gap-1 rounded border border-orange-300 bg-white px-4 py-2 text-xs font-medium text-orange-600 hover:bg-orange-50 sm:flex-none"
        >
          <Layers className="h-3.5 w-3.5" /> Manage floors
        </button>
      )}
      {can("add_table") && (
        <button
          onClick={() => openCreateTables()}
          className="flex flex-1 items-center justify-center gap-1 rounded bg-gradient-to-r from-orange-500 to-orange-600 px-4 py-2 text-xs font-medium text-white shadow-lg hover:from-orange-600 sm:flex-none"
        >
          <Plus className="h-3.5 w-3.5" /> Create tables
        </button>
      )}
    </div>
  );

  return (
    hasPermission(user, "view_table") && (
      <div className="min-h-screen bg-gray-50">
        <AdminHeader
          title="Table Management"
          subtitle="Organise tables by floor and print a QR code for each table"
          breadcrumbs={[{ label: "Dashboard", href: "/" }, { label: "Table Management" }]}
          actionButton={headerActions}
        />

        <div className="mx-auto max-w-full space-y-4 bg-gray-50 px-4 py-5 lg:px-8">
          <FloorTabs floors={floors} unassignedCount={unassignedCount} selected={selected} onSelect={setSelected} />

          {loadError && (
            <p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              {loadError}
            </p>
          )}

          {floorsLoaded && !selected && (
            <div className="mx-auto max-w-md rounded bg-white p-8 text-center shadow">
              <Layers className="mx-auto mb-3 h-8 w-8 text-orange-500" />
              <h2 className="text-sm font-semibold text-gray-900">Set up your floors first</h2>
              <p className="mt-1 text-xs text-gray-500">
                Add floors such as Ground Floor or Rooftop, then create the tables on each one.
              </p>
              {canManageFloors && (
                <button
                  onClick={() => setShowFloorManager(true)}
                  className="mt-4 rounded bg-gradient-to-r from-orange-500 to-orange-600 px-4 py-2 text-xs font-medium text-white"
                >
                  Add floors
                </button>
              )}
            </div>
          )}

          {loading && (
            <div className="py-16 text-center">
              <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-4 border-orange-500 border-t-transparent"></div>
              <p className="text-xs text-gray-500">Loading tables…</p>
            </div>
          )}

          {!loading && selected && tables.length === 0 && !loadError && (
            <div className="mx-auto max-w-md rounded bg-white p-8 text-center shadow" data-testid="empty-floor">
              <h2 className="text-sm font-semibold text-gray-900">
                {selectedFloor
                  ? `No tables on ${selectedFloor.name} yet`
                  : selected === "unassigned"
                    ? "No unassigned tables"
                    : "No tables yet"}
              </h2>
              <p className="mt-1 text-xs text-gray-500">
                {selectedFloor
                  ? "Create all the tables for this floor in one go. Each one gets its own QR code."
                  : selected === "unassigned"
                    ? "Every table has been assigned to a floor."
                    : "Pick a floor and create its tables."}
              </p>
              {selectedFloor && can("add_table") && (
                <button
                  onClick={() => openCreateTables(String(selectedFloor._id))}
                  className="mt-4 rounded bg-gradient-to-r from-orange-500 to-orange-600 px-4 py-2 text-xs font-medium text-white"
                >
                  Create tables
                </button>
              )}
            </div>
          )}

          {!loading &&
            groups
              .filter((g) => g.tables.length > 0)
              .map((group) => (
                <section key={group.key} aria-label={group.title} data-testid="floor-group">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-gray-900">
                      {group.title}
                      <span className="ml-2 text-xs font-normal text-gray-500">
                        {group.tables.length} table{group.tables.length === 1 ? "" : "s"}
                      </span>
                    </h2>
                    <div className="flex gap-2">
                      {group.floorId && can("add_table") && (
                        <button
                          onClick={() => openCreateTables(String(group.floorId))}
                          className="flex items-center gap-1 rounded border border-gray-200 bg-white px-3 py-1.5 text-xs text-gray-700 hover:border-orange-300 hover:text-orange-600"
                        >
                          <Plus className="h-3 w-3" /> Add tables
                        </button>
                      )}
                      <button
                        onClick={() => showLabels(`QR labels · ${group.title}`, group.tables)}
                        className="flex items-center gap-1 rounded border border-gray-200 bg-white px-3 py-1.5 text-xs text-gray-700 hover:border-orange-300 hover:text-orange-600"
                      >
                        <Printer className="h-3 w-3" /> Print QR labels
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                    {group.tables.map((table) => (
                      <div key={table._id} data-testid="table-card" className="rounded bg-white p-5 shadow-lg transition-shadow hover:shadow-xl">
                        <div className="mb-3 flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center">
                            <span className="mr-2 text-sm">{getTableTypeIcon(table.type)}</span>
                            <div className="min-w-0">
                              <h3 className="truncate text-sm font-medium text-gray-900">{table.tableNumber}</h3>
                              <p className={`text-xs ${table.floorName ? "text-gray-600" : "text-amber-700"}`}>
                                {table.floorName || "No floor assigned"}
                                {table.location ? ` · ${table.location}` : ""}
                              </p>
                            </div>
                          </div>
                          <span className={`rounded border px-1 py-0 text-xs font-medium ${getTableStatusColor(table.status || "Unknown")}`}>
                            {(table.status || "Unknown").toLowerCase()}
                          </span>
                        </div>

                        <div className="mb-4 flex items-center gap-4 text-xs text-gray-600">
                          <span className="flex items-center gap-1">
                            <Users className="h-3.5 w-3.5" /> {table.capacity ?? "—"} seats
                          </span>
                          <span className="capitalize">{table.type || "regular"}</span>
                        </div>

                        <div className="flex gap-2">
                          <button
                            onClick={() => showLabels(`${table.floorName ? `${table.floorName} · ` : ""}${table.tableNumber}`, [table])}
                            className="flex flex-1 items-center justify-center gap-1 rounded bg-gradient-to-r from-red-500 to-orange-500 px-3 py-2 text-xs font-medium text-white hover:from-red-600 hover:to-orange-600"
                          >
                            <QrCode className="h-3.5 w-3.5" /> QR Code
                          </button>
                          {can("edit_table") && (
                            <button
                              onClick={() => setTableForm({ table })}
                              className={`flex flex-1 items-center justify-center gap-1 rounded px-3 py-2 text-xs font-medium text-white ${
                                table.floorName ? "bg-orange-500 hover:bg-orange-600" : "bg-amber-600 hover:bg-amber-700"
                              }`}
                            >
                              <Pencil className="h-3.5 w-3.5" /> {table.floorName ? "Edit" : "Assign floor"}
                            </button>
                          )}
                          {can("delete_table") && (
                            <button
                              onClick={() => handleDelete(table)}
                              aria-label={`Delete ${table.tableNumber}`}
                              className="rounded bg-red-600 px-3 py-2 text-white hover:bg-red-700"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              ))}

          {can("add_table") && floors.length > 0 && (
            <p className="text-center text-xs text-gray-500">
              Need just one?{" "}
              <button onClick={() => setTableForm({ floorId: creatableFloorId })} className="font-medium text-orange-600 hover:underline">
                Add a single table
              </button>
            </p>
          )}
        </div>

        {showFloorManager && (
          <FloorManagerModal
            floors={floors}
            authFetch={authFetch}
            permissions={{ canAdd: can("add_table"), canRename: can("edit_table"), canDelete: can("delete_table") }}
            onChanged={handleFloorsChanged}
            onClose={() => setShowFloorManager(false)}
            confirm={confirm}
          />
        )}

        {bulkFloorId !== null && (
          <BulkCreateTablesModal
            floors={floors}
            initialFloorId={bulkFloorId}
            authFetch={authFetch}
            onCreated={handleBatchCreated}
            onFloorMissing={() => refresh()}
            onClose={() => setBulkFloorId(null)}
          />
        )}

        {tableForm && (
          <TableFormModal
            floors={floors}
            table={tableForm.table}
            defaultFloorId={tableForm.floorId}
            authFetch={authFetch}
            onSaved={handleTableSaved}
            onClose={() => setTableForm(null)}
          />
        )}

        {labelSet && (
          <QrLabelsModal
            title={labelSet.title}
            subtitle={labelSet.subtitle}
            tables={labelSet.tables}
            onClose={() => setLabelSet(null)}
          />
        )}
      </div>
    )
  );
}
