import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "@shared/schema";

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
});

// `timestamp` columns carry no zone, so now() must be written in UTC.
pool.on("connect", (client) => {
  client.query("SET TIME ZONE 'UTC'").catch(() => {});
});

// Without a listener, a dropped idle connection would crash the whole server.
pool.on("error", (err) => {
  console.error("Database connection lost:", err.message);
});

export const db = drizzle(pool, { schema });
export { pool };
