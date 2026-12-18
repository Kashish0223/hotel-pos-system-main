import { getDatabase } from "@/lib/db-config"
import { ObjectId } from "mongodb"
import { TABLE_STATUSES, ensureTableIndexes, toObjectId, updateTable } from "@/lib/tables/floors"
import { authErrorResponse, invalidBodyResponse, readJsonBody, requireStaff } from "@/lib/tables/route-auth"


export const dynamic = "force-dynamic"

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
    const db = await getDatabase()
    const resolvedParams = await params
    const id = toObjectId(resolvedParams.id)
    if (!id) {
      return Response.json({ error: "Invalid table id" }, { status: 400 })
    }

    await db.collection("tables").deleteOne({ _id: id })

    return Response.json({ success: true })
  } catch (error) {
    console.error("Error deleting table:", error)
    return Response.json({ error: "Failed to delete table" }, { status: 500 })
  }
}

export async function GET(request, { params }) {
  try {
    const db = await getDatabase()
    // const { id } = params
    const resolvedParams = await params
    const id = resolvedParams.id

    const table = await db.collection("tables").findOne({ _id: new ObjectId(id) })

    if (!table) {
      return Response.json({ error: "Table not found" }, { status: 404 })
    }

    return Response.json(table)
  } catch (error) {
    console.error("Error fetching table:", error)
    return Response.json({ error: "Failed to fetch table" }, { status: 500 })
  }
}

// The guest menu marks its table occupied/available. That is all this route
// may change; names and floors go through the staff routes.
export async function PATCH(request, { params }) {
  try {
    const data = await readJsonBody(request)
    if (!data || !TABLE_STATUSES.includes(data.status)) {
      return Response.json({ error: "Only a valid table status can be updated here" }, { status: 400 })
    }

    const resolvedParams = await params
    const id = toObjectId(resolvedParams.id)
    if (!id) {
      return Response.json({ error: "Invalid table id" }, { status: 400 })
    }

    const db = await getDatabase()
    await db.collection("tables").updateOne(
      { _id: id },
      {
        $set: {
          status: data.status,
          updatedAt: new Date(),
        },
      },
    )

    return Response.json({ success: true })
  } catch (error) {
    console.error("Error updating table status:", error)
    return Response.json({ error: "Failed to update table status" }, { status: 500 })
  }
}
