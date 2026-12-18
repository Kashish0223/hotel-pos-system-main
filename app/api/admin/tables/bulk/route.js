import { getDatabaseWithClient } from "@/lib/db-config";
import { createTableBatch, ensureTableIndexes } from "@/lib/tables/floors";
import { authErrorResponse, invalidBodyResponse, readJsonBody, requireStaff } from "@/lib/tables/route-auth";

// Creates one table per name, all on the floor chosen at the top of the form.
export async function POST(request) {
  const auth = await requireStaff("add_table");
  if (!auth.authorized) return authErrorResponse(auth);

  const body = await readJsonBody(request);
  if (!body) return invalidBodyResponse();

  try {
    const { client, db } = await getDatabaseWithClient();
    await ensureTableIndexes(db);
    const { status, body: result } = await createTableBatch({
      client,
      db,
      floorId: body.floorId,
      names: body.names,
      capacity: body.capacity,
      batchId: body.batchId,
      createdBy: auth.user.id,
    });
    return Response.json(result, { status });
  } catch (error) {
    console.error("Error creating tables:", error);
    return Response.json(
      { error: "Couldn't save the tables. Nothing was saved; try again." },
      { status: 500 }
    );
  }
}
