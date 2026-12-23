// Guards the data folder: one process at a time, and a verified copy of the database before its schema changes.
import { closeSync, constants, copyFileSync, existsSync, fsyncSync, openSync, renameSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

export class DataFolderInUse extends Error {
  constructor(dir: string) { super('Another Continuum process is using ' + dir + '. Stop it, or set DATA_DIR to another folder.'); }
}

/**
 * Takes sole use of a data folder until the returned function is called.
 * The operating system holds the lock and drops it when the process ends for any reason, so a crash leaves nothing to clean up.
 */
export function ownFolder(dir: string, waitMs = 800): () => void {
  const lock = new DatabaseSync(join(dir, 'continuum.lock'));
  try {
    // The short wait lets a restarting server take over from the one that is closing.
    lock.exec('PRAGMA busy_timeout=' + waitMs + '; BEGIN EXCLUSIVE');
  } catch (error) {
    lock.close();
    if ((error as { errcode?: number }).errcode === 5) throw new DataFolderInUse(dir);
    throw error;
  }
  return () => lock.close();
}

/** Copies the database next to itself and checks the copy. Call it only while this process owns the folder. */
export function backUp(db: DatabaseSync, path: string, version: number, nowIso: string): string {
  // Recent writes live in the WAL file. This moves all of them into the main file, or reports that it could not.
  const { busy } = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get() as { busy: number };
  if (busy) throw new Error('The database is busy, so it could not be backed up. Nothing was changed.');
  const stem = path + '.v' + version + '-' + nowIso.replace(/[-:]|\.\d+/g, '');
  let target = stem + '.bak';
  for (let count = 2; existsSync(target); count++) target = stem + '-' + count + '.bak';
  const draft = target + '.partial';
  try {
    // VACUUM INTO would be shorter, but it may renumber the rows that the search index points to.
    copyFileSync(path, draft, constants.COPYFILE_EXCL);
    const file = openSync(draft, 'r+');
    try { fsyncSync(file); } finally { closeSync(file); }
    const copy = new DatabaseSync(draft);
    try {
      const sound = copy.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
      const saved = copy.prepare('SELECT version FROM schema_version').get() as { version: number };
      if (sound.integrity_check !== 'ok' || saved.version !== version) throw new Error('The database backup could not be verified. Nothing was changed.');
    } finally { copy.close(); }
    renameSync(draft, target);
    return target;
  } catch (error) {
    for (const suffix of ['', '-wal', '-shm']) rmSync(draft + suffix, { force: true });
    throw error;
  }
}
