#!/usr/bin/env node
/**
 * Offline-capable migration runner.
 *
 * `prisma migrate deploy` is the primary path (used by Docker). It downloads Prisma's
 * schema engine binary on first use. In air-gapped environments where that download is
 * impossible, this script applies the same SQL files and records them in Prisma's
 * `_prisma_migrations` table with identical checksums, so the two tools stay compatible.
 */
import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(join(dirname(fileURLToPath(import.meta.url)), '../packages/database/package.json'));
const pg = require('pg');

const dir = join(dirname(fileURLToPath(import.meta.url)), '../packages/database/prisma/migrations');
const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is required'); process.exit(1); }

const client = new pg.Client({ connectionString: url });
await client.connect();
await client.query(`CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
  "id" VARCHAR(36) PRIMARY KEY NOT NULL,
  "checksum" VARCHAR(64) NOT NULL,
  "finished_at" TIMESTAMPTZ,
  "migration_name" VARCHAR(255) NOT NULL,
  "logs" TEXT,
  "rolled_back_at" TIMESTAMPTZ,
  "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "applied_steps_count" INTEGER NOT NULL DEFAULT 0
)`);
const { rows } = await client.query('SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL');
const applied = new Set(rows.map((r) => r.migration_name));
const names = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
let count = 0;
for (const name of names) {
  const file = join(dir, name, 'migration.sql');
  if (!existsSync(file) || applied.has(name)) continue;
  const sql = readFileSync(file, 'utf8');
  const checksum = createHash('sha256').update(sql).digest('hex');
  const id = randomUUID();
  await client.query('BEGIN');
  try {
    await client.query('INSERT INTO "_prisma_migrations" (id, checksum, migration_name, started_at) VALUES ($1,$2,$3,now())', [id, checksum, name]);
    await client.query(sql);
    await client.query('UPDATE "_prisma_migrations" SET finished_at = now(), applied_steps_count = 1 WHERE id = $1', [id]);
    await client.query('COMMIT');
    console.log(`applied ${name}`);
    count++;
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(`failed ${name}:`, err.message);
    process.exit(1);
  }
}
console.log(count ? `${count} migration(s) applied` : 'database is up to date');
await client.end();
