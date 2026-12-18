import { getDatabase } from "@/lib/db-config"
import { ensureTableIndexes, toObjectId, updateTable } from "@/lib/tables/floors"
import { authErrorResponse, invalidBodyResponse, readJsonBody, requireStaff } from "@/lib/tables/route-auth"

export async function PUT(request, { params }) {
  const auth = await requireStaff("edit_table")
  if (!auth.authorized) return authErrorResponse(auth)

  const body = await readJsonBody(request)
  if (!body) return invalidBodyResponse()

  try {
    const { id } = await params
    const db = await getDatabase()
    await ensureTableIndexes(db)
    const { status, body: result } = await updateTable(db, id, body)
    return Response.json(result, { status })
  } catch (error) {
    console.error("Error updating table:", error)
    return Response.json({ error: "Failed to update table" }, { status: 500 })
  }
}

export async function DELETE(request, { params }) {
  const auth = await requireStaff("delete_table")
  if (!auth.authorized) return authErrorResponse(auth)

  try {
    const { id } = await params
    const tableId = toObjectId(id)
    if (!tableId) {
      return Response.json({ error: "Invalid table id" }, { status: 400 })
    }

    const db = await getDatabase()
    const result = await db.collection("tables").deleteOne({ _id: tableId })
    if (result.deletedCount === 0) {
      return Response.json({ error: "Table not found" }, { status: 404 })
    }

    return Response.json({ success: true })
  } catch (error) {
    console.error("Error deleting table:", error)
    return Response.json({ error: "Failed to delete table" }, { status: 500 })
  }
}
