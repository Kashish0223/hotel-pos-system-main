import { getDatabase } from "@/lib/db-config"
import { resolveTableRef } from "@/lib/tables/floors"

// Public: the guest menu calls this right after a QR scan, before any login.
// ?tableId=<id> for current labels, ?table=<name> for labels printed earlier.
// Returns only what the guest screen shows.
export async function GET(request) {
  const { searchParams } = new URL(request.url)
  const tableId = searchParams.get("tableId")
  const table = searchParams.get("table")

  if (!tableId && !table) {
    return Response.json({ error: "tableId or table is required" }, { status: 400 })
  }

  try {
    const db = await getDatabase()
    const resolved = await resolveTableRef(db, { tableId, table })
    if (!resolved) {
      return Response.json({ error: "Table not found" }, { status: 404 })
    }
    return Response.json({ table: resolved }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("Error resolving table:", error)
    return Response.json({ error: "Failed to look up table" }, { status: 500 })
  }
}
