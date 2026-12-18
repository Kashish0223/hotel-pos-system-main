import { getDatabase } from "@/lib/db-config";
import { deleteFloor, ensureTableIndexes, renameFloor } from "@/lib/tables/floors";
import { authErrorResponse, invalidBodyResponse, readJsonBody, requireStaff } from "@/lib/tables/route-auth";

export async function PATCH(request, { params }) {
  const auth = await requireStaff("edit_table");
  if (!auth.authorized) return authErrorResponse(auth);

  const body = await readJsonBody(request);
  if (!body) return invalidBodyResponse();

  try {
    const { id } = await params;
    const db = await getDatabase();
    await ensureTableIndexes(db);
    const { status, body: result } = await renameFloor(db, id, body.name);
    return Response.json(result, { status });
  } catch (error) {
    console.error("Error renaming floor:", error);
    return Response.json({ error: "Failed to rename floor" }, { status: 500 });
  }
}

export async function DELETE(request, { params }) {
  const auth = await requireStaff("delete_table");
  if (!auth.authorized) return authErrorResponse(auth);

  try {
    const { id } = await params;
    const db = await getDatabase();
    const { status, body: result } = await deleteFloor(db, id);
    return Response.json(result, { status });
  } catch (error) {
    console.error("Error deleting floor:", error);
    return Response.json({ error: "Failed to delete floor" }, { status: 500 });
  }
}
