// Health probe for Azure App Service / Front Door.
import db from "../db.server";

export const loader = async () => {
  try {
    await db.$queryRaw`SELECT 1`;
    return new Response("ok", { status: 200 });
  } catch {
    return new Response("db unavailable", { status: 503 });
  }
};
