"use client";

/** One tab per floor, then Unassigned (when there are any) and All floors. */
export default function FloorTabs({ floors, unassignedCount, selected, onSelect }) {
  const total = floors.reduce((sum, f) => sum + f.tableCount, 0) + unassignedCount;
  const tabs = [
    ...floors.map((f) => ({ key: String(f._id), label: f.name, count: f.tableCount })),
    ...(unassignedCount > 0 || selected === "unassigned"
      ? [{ key: "unassigned", label: "Unassigned", count: unassignedCount }]
      : []),
    ...(floors.length > 0 ? [{ key: "all", label: "All floors", count: total }] : []),
  ];

  if (tabs.length === 0) return null;

  return (
    <div role="tablist" aria-label="Floors" className="scrollbar-hide -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
      {tabs.map((tab) => {
        const active = tab.key === selected;
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onSelect(tab.key)}
            className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded border px-3 py-2 text-xs font-medium transition-colors ${
              active
                ? "border-orange-500 bg-gradient-to-r from-orange-500 to-orange-600 text-white shadow"
                : "border-gray-200 bg-white text-gray-700 hover:border-orange-300 hover:text-orange-600"
            } ${tab.key === "unassigned" && !active ? "border-dashed" : ""}`}
          >
            {tab.label}
            <span className={`rounded px-1.5 text-[10px] ${active ? "bg-white/25" : "bg-gray-100 text-gray-600"}`}>
              {tab.count}
            </span>
          </button>
        );
      })}
    </div>
  );
}
