import { afterEach } from 'node:test';
import { PGlite, type PGliteOptions } from '@electric-sql/pglite';

// Creating a Postgres data directory is the expensive part of a test database, so it happens once
// per process. Every test still gets its own database, loaded from that empty copy.
let empty: Promise<File | Blob> | undefined;
const open = new Set<PGlite>();

async function emptyDataDir() {
    const db = await PGlite.create(); // dumping before it is ready never settles
    const files = await db.dumpDataDir('none');
    await db.close();
    return files;
}

export async function newDatabase(options: PGliteOptions = {}) {
    const db = new PGlite({ ...options, loadDataDir: await (empty ??= emptyDataDir()) });
    open.add(db);
    return db;
}

// Each database holds a few hundred MB, so none outlives the test that opened it.
afterEach(async () => {
    for (const db of open) if (!db.closed) await db.close();
    open.clear();
});
