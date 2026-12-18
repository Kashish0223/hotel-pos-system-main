import { findDocuments, getDatabase } from "@/lib/db-config";
import { createTable, ensureTableIndexes } from "@/lib/tables/floors";
import { authErrorResponse, invalidBodyResponse, readJsonBody, requireStaff } from "@/lib/tables/route-auth";

export async function GET(request) {
  try {
        // const headerList = await headers();
        // const authHeader = headerList.get("Authorization");
        // // console.log("STaff get header:---",authHeader);
    
        // if (!authHeader || !authHeader.startsWith("Bearer ")) {
        //   return Response.json({ error: "No token provided" }, { status: 401 });
        // }
    
        // const token = authHeader.split("Bearer ")[1];
        // try {
        //   const verified = await jwtVerify(token, secret);
        //   const payload = verified.payload;
        //   if (!payload.role)
        //     return Response.json(
        //       { error: "Invalid token (missing role)" },
        //       { status: 401 }
        //     );
        // } catch (e) {
        //   // console.error("JWT verification failed:", e);
        //   return Response.json(
        //     { error: "Invalid or expired token" },
        //     { status: 401 }
        //   );
        // }
    
    // Check if there's a tableNumber query parameter
    const { searchParams } = new URL(request.url);
    const tableNumber = searchParams.get("tableNumber");
    
    let query = {};
    if (tableNumber) {
      query.tableNumber = tableNumber;
    }
    
    const tables = await findDocuments("tables", query, { tableNumber: 1 });
    
    return Response.json(tables);
  } catch (error) {
    return Response.json({ error: "Failed to fetch tables" }, { status: 500 });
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
    const { status, body: result } = await createTable(db, body, auth.user.id);
    return Response.json(result, { status });
  } catch (error) {
    return Response.json({ error: "Failed to create table" }, { status: 500 });
  }
}
