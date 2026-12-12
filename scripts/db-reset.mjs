#!/usr/bin/env node
// Drops and recreates the public schema, then applies migrations. Development only.
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

if (process.env.NODE_ENV === 'production') { console.error('Refusing to reset a production database'); process.exit(1); }
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'packages/database/package.json'));
const pg = require('pg');
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
await client.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
await client.end();
execFileSync(process.execPath, [join(root, 'scripts/db-migrate.mjs')], { stdio: 'inherit' });
