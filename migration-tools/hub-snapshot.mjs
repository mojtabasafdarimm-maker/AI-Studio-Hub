import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';

const files = ['bots.json', 'groups.json', 'routines.json'];

// Publish independent snapshots. An interrupted write remains a partial file,
// and a snapshot from one machine never overwrites a snapshot from another.
export async function publishHubSnapshot(dataDir, destination, host = os.hostname()) {
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/i.test(host)) throw new Error('Invalid Hub host identifier.');
  const hostRoot = path.join(destination, host);
  const id = new Date().toISOString().replace(/[:.]/g, '-');
  const local = await fs.mkdtemp(path.join(os.tmpdir(), 'maus-snapshot-'));
  const complete = path.join(hostRoot, id);
  const partial = complete + '.partial';
  try {
    const live = new DatabaseSync(path.join(dataDir, 'messages.db'), { readOnly: true });
    try { await backup(live, path.join(local, 'messages.db')); } finally { live.close(); }
    const snapshot = new DatabaseSync(path.join(local, 'messages.db'));
    let count;
    try {
      if (snapshot.prepare('PRAGMA quick_check').get().quick_check !== 'ok') {
        throw new Error('Hub snapshot failed integrity verification.');
      }
      count = snapshot.prepare('SELECT COUNT(*) AS count FROM messages').get().count;
      snapshot.exec('PRAGMA journal_mode = DELETE');
    } finally { snapshot.close(); }
    for (const file of files) {
      const data = await fs.readFile(path.join(dataDir, file), 'utf8');
      JSON.parse(data);
      await fs.writeFile(path.join(local, file), data);
    }
    const manifest = { createdAt: new Date().toISOString(), host, messages: count, scope: 'chat and routine recovery' };
    await fs.writeFile(path.join(local, 'manifest.json'), JSON.stringify(manifest) + '\n');
    await fs.mkdir(hostRoot, { recursive: true });
    await fs.mkdir(partial);
    for (const file of ['messages.db', ...files, 'manifest.json']) {
      await fs.copyFile(path.join(local, file), path.join(partial, file));
    }
    await fs.rename(partial, complete);
    return { directory: complete, ...manifest };
  } finally {
    if (path.dirname(local) === os.tmpdir() && /^maus-snapshot-[\w-]+$/.test(path.basename(local))) {
      await fs.rm(local, { recursive: true, force: true });
    }
  }
}
