import { jsonResponse } from "../utils/response.js";

export async function handleHealth(request, env) {
  let databaseStatus = "unbound";

  if (env?.DB) {
    try {
      const row = await env.DB.prepare("SELECT 1 AS healthy").first();
      databaseStatus = row?.healthy === 1 ? "ready" : "unexpected_result";
    } catch {
      databaseStatus = "error";
    }
  }

  return jsonResponse(
    {
      ok: true,
      service: "thetintedpass-api",
      phase: "3a",
      status: "healthy",
      database: databaseStatus,
      timestamp: new Date().toISOString(),
    },
    { status: 200, request, env }
  );
}
