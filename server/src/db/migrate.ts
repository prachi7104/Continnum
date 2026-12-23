// Installs the schema and applies later versions inside the caller's write transaction.
import { readFileSync } from 'node:fs';

type Database = { exec(sql: string): void; prepare(sql: string): { get(): unknown } };
// Each entry moves the schema up one version. schema.sql stays at version 1, so new and existing databases take the same path.
const migrations = [
  // Version 2 stores the claims, baselines, provenance and failure of a comparison next to its rows.
  "ALTER TABLE comparisons ADD COLUMN details_json TEXT NOT NULL DEFAULT '{}'",
];
export const schemaVersion = migrations.length + 1;

/** The version of an existing database that a migration would change. */
export function outdated(db: Database): number | undefined {
  if (!db.prepare("SELECT name FROM sqlite_master WHERE name = 'schema_version'").get()) return undefined;
  const version = (db.prepare('SELECT version FROM schema_version').get() as { version: number } | undefined)?.version;
  return version && version < schemaVersion ? version : undefined;
}

export function migrate(db: Database) {
  if (!db.prepare("SELECT name FROM sqlite_master WHERE name = 'schema_version'").get()) {
    db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  }
  const version = (db.prepare('SELECT version FROM schema_version').get() as { version: number } | undefined)?.version;
  if (!version || version > schemaVersion) throw new Error('Unsupported database schema version');
  for (const step of migrations.slice(version - 1)) db.exec(step);
  if (version < schemaVersion) db.exec('UPDATE schema_version SET version=' + schemaVersion);
}
