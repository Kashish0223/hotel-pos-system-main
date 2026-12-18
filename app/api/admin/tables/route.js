import { getDatabase } from "@/lib/db-config"
import { attachFloorNames, createTable, ensureTableIndexes, tableFilterForFloor } from "@/lib/tables/floors"
import { authErrorResponse, invalidBodyResponse, readJsonBody, requireStaff } from "@/lib/tables/route-auth"

// ?floor=<floorId> | unassigned | all (default). Always returns an array so the
// dashboard's occupancy card keeps working.
export async function GET(request) {
  const auth = await requireStaff()
  if (!auth.authorized) return authErrorResponse(auth)

  try {
    const db = await getDatabase()
    const floor = new URL(request.url).searchParams.get("floor")
    const filter = await tableFilterForFloor(db, floor)
    if (!filter) {
      return Response.json({ error: "Unknown floor" }, { status: 400 })
    }

    const tables = await db.collection("tables").find(filter).sort({ tableNumber: 1 }).toArray()
    return Response.json(await attachFloorNames(db, tables))
  } catch (error) {
    console.error("Error fetching tables:", error)
    return Response.json({ error: "Failed to fetch tables" }, { status: 500 })
  }
}

// Single-table form. New tables must be placed on a floor.
export async function POST(request) {
  const auth = await requireStaff("add_table")
  if (!auth.authorized) return authErrorResponse(auth)

  const body = await readJsonBody(request)
  if (!body) return invalidBodyResponse()

  try {
    const db = await getDatabase()
    await ensureTableIndexes(db)
    const { status, body: result } = await createTable(db, body, auth.user.id)
    return Response.json(result, { status })
  } catch (error) {
    console.error("Error creating table:", error)
    return Response.json({ error: "Failed to create table" }, { status: 500 })
  }
}
