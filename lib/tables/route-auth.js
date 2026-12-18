import { requireFinanceAuth } from "@/lib/finance/guards";

/**
 * Staff-only guard for table and floor routes. Reuses the shared JWT and
 * permission check; guest (customer) tokens never pass, even for reads.
 */
export async function requireStaff(permission) {
  const auth = await requireFinanceAuth(permission ? [permission] : []);
  if (auth.authorized && auth.user.role === "customer") {
    return { authorized: false, error: "Forbidden", status: 403 };
  }
  return auth;
}

export const authErrorResponse = (auth) =>
  Response.json({ error: auth.error }, { status: auth.status });

export async function readJsonBody(request) {
  try {
    const body = await request.json();
    return body && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

export const invalidBodyResponse = () =>
  Response.json({ error: "Request body must be a JSON object" }, { status: 400 });
