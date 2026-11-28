import 'dotenv/config';
import pg from "pg";

const client = new pg.Client({
  connectionString: process.env.BOOTSTRAP_DATABASE_URL,
  ssl: { rejectUnauthorized: true },
  connectionTimeoutMillis: 8000
});

try {
  await client.connect();
  await client.query("SELECT 1");

  console.log("Supabase connection: SUCCESS");
} catch (error) {
  console.log("Supabase connection: FAILED");
  console.log("Error code:", error.code ?? "none");
  console.log("Error type:", error.name);
} finally {
  await client.end().catch(() => {});
}
