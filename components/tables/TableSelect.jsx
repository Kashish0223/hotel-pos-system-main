"use client";

import { useMemo } from "react";
import { compareTableNames, withFloor } from "@/lib/tables/labels";

const LEGACY = "__legacy";

/**
 * Table picker for staff screens. Tables are grouped by floor and labelled
 * "First Floor · Table 01", so the same name on two floors can't be mixed up.
 * `legacyName` keeps an older order's typed table visible when it isn't in
 * the list.
 */
export default function TableSelect({ floors, tables, value, legacyName, onChange, onOpen, loading = false, id, className }) {
  const groups = useMemo(() => {
    const byFloor = new Map(floors.map((f) => [String(f._id), { key: String(f._id), label: f.name, tables: [] }]));
    const noFloor = { key: "none", label: "No floor", tables: [] };
    for (const table of tables) {
      const group = table.floorName ? byFloor.get(String(table.floorId)) : null;
      (group || noFloor).tables.push(table);
    }
    return [...byFloor.values(), noFloor]
      .filter((g) => g.tables.length > 0)
      .map((g) => ({ ...g, tables: g.tables.sort((a, b) => compareTableNames(a.tableNumber, b.tableNumber)) }));
  }, [floors, tables]);

  const legacy = !value && legacyName ? legacyName : null;

  return (
    <select
      id={id}
      aria-label="Table"
      disabled={loading}
      // Hover or focus comes just before the list opens: a cheap moment to refresh it.
      onPointerEnter={onOpen}
      onFocus={onOpen}
      value={value || (legacy ? LEGACY : "")}
      onChange={(e) => {
        if (e.target.value === LEGACY) return;
        onChange(tables.find((t) => String(t._id) === e.target.value) || null);
      }}
      className={className}
    >
      <option value="">{loading ? "Loading tables…" : "Select table"}</option>
      {legacy && <option value={LEGACY}>{legacy} (not in table list)</option>}
      {groups.map((group) => (
        <optgroup key={group.key} label={group.label}>
          {group.tables.map((table) => (
            <option key={table._id} value={String(table._id)}>
              {withFloor(table.tableNumber, table.floorName)}
              {table.status && table.status !== "available" ? ` (${table.status})` : ""}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
