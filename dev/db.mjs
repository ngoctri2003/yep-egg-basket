// In-memory PostgreSQL (PGlite) loaded with supabase/schema.sql, for local runs and tests.
// Emulates the Supabase roles so the same grants apply as in production.
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { createRpcRunner, prepareDatabase } from '../public/assets/rpc-runner.js';

const ROOT = new URL('..', import.meta.url);

export async function createDb({ pin, seed = false } = {}) {
  const db = new PGlite();
  const schemaSql = await readFile(new URL('supabase/schema.sql', ROOT), 'utf8');
  const data = seed ? JSON.parse(await readFile(new URL('dev/sample-data.json', ROOT), 'utf8')) : null;
  await prepareDatabase(db, { schemaSql, pin, data });
  return { db, rpc: createRpcRunner(db) };
}
