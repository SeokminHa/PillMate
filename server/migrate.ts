import * as fs from "node:fs";
import * as path from "node:path";
import { pool } from "./db";

// Additive only. `drizzle-kit push` is avoided because it wants to drop the
// connect-pg-simple `session` table.
const STATEMENTS = [
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS managed boolean NOT NULL DEFAULT false`,
  `ALTER TABLE medications ADD COLUMN IF NOT EXISTS archived_at timestamp`,
  `CREATE TABLE IF NOT EXISTS care_links (
    id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
    caregiver_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    patient_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at timestamp NOT NULL DEFAULT now()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS care_links_pair_idx ON care_links (caregiver_id, patient_id)`,
  `CREATE TABLE IF NOT EXISTS pairing_codes (
    code varchar PRIMARY KEY,
    patient_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind text NOT NULL,
    expires_at timestamptz NOT NULL,
    used_at timestamptz
  )`,
  `CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint text PRIMARY KEY,
    user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    p256dh text NOT NULL,
    auth text NOT NULL,
    created_at timestamp NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS reminder_events (
    id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
    medication_id varchar NOT NULL REFERENCES medications(id) ON DELETE CASCADE,
    date text NOT NULL,
    scheduled_time text NOT NULL,
    stage integer NOT NULL,
    recipient_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at timestamp NOT NULL DEFAULT now()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS reminder_events_once_idx
    ON reminder_events (medication_id, date, scheduled_time, stage, recipient_id)`,
  `CREATE TABLE IF NOT EXISTS app_settings (key text PRIMARY KEY, value text NOT NULL)`,
];

async function createSchemaIfEmpty(): Promise<void> {
  const { rows } = await pool.query(`SELECT to_regclass('public.users') AS users`);
  if (rows[0].users) return;
  const file = path.resolve(process.cwd(), "migrations", "0000_init.sql");
  await pool.query(`BEGIN; ${fs.readFileSync(file, "utf-8")}; COMMIT;`);
}

export async function migrate(): Promise<void> {
  await createSchemaIfEmpty();
  for (const statement of STATEMENTS) await pool.query(statement);
}

export async function getOrCreateSetting(key: string, create: () => string): Promise<string> {
  await pool.query(
    `INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING`,
    [key, create()],
  );
  const { rows } = await pool.query(`SELECT value FROM app_settings WHERE key = $1`, [key]);
  return rows[0].value;
}
