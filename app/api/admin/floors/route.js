import { getDatabase } from "@/lib/db-config";
import { createFloor, ensureTableIndexes, listFloors } from "@/lib/tables/floors";
import { authErrorResponse, invalidBodyResponse, readJsonBody, requireStaff } from "@/lib/tables/route-auth";

export async function GET() {
  const auth = await requireStaff();
  if (!auth.authorized) return authErrorResponse(auth);

  try {
    const db = await getDatabase();
    return Response.json(await listFloors(db));
  } catch (error) {
    console.error("Error fetching floors:", error);
    return Response.json({ error: "Failed to fetch floors" }, { status: 500 });
  }
}

export async function POST(request) {
  const auth = await requireStaff("add_table");
  if (!auth.authorized) return authErrorResponse(auth);

  const body = await readJsonBody(request);
  if (!body) return invalidBodyResponse();

  try {
    const db = await getDatabase();
    await ensureTableIndexes(db);
    const { status, body: result } = await createFloor(db, body.name, auth.user.id);
    return Response.json(result, { status });
  } catch (error) {
    console.error("Error creating floor:", error);
    return Response.json({ error: "Failed to create floor" }, { status: 500 });
  }
}
