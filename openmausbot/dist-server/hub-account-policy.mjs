import fs from 'node:fs';
import path from 'node:path';

export function disabledHubAccounts(file) {
  if (!file) return [];
  try {
    const raw = fs.readFileSync(file, 'utf8').trim();
    if (!raw) return [];
    const ids = JSON.parse(raw);
    if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) {
      throw new Error('Invalid Hub account settings');
    }
    return ids;
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

export function isHubAccountAllowed(file, instanceId) {
  if (!instanceId) return true;
  return !disabledHubAccounts(file).includes(instanceId);
}

export function setHubAccountAllowed(file, instanceId, allowed) {
  const ids = new Set(disabledHubAccounts(file));
  if (allowed) ids.delete(instanceId);
  else ids.add(instanceId);

  fs.mkdirSync(path.dirname(file), { recursive: true });
  const sorted = [...ids].sort();
  const payload = JSON.stringify(sorted, null, 2);
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temporary, payload, 'utf8');
  try {
    fs.renameSync(temporary, file);
  } catch {
    try {
      fs.writeFileSync(file, payload, 'utf8');
    } finally {
      try { fs.unlinkSync(temporary); } catch {}
    }
  }
  return sorted;
}

export function hubAccountDisabledMessage(instanceId) {
  return `Account "${instanceId}" is turned off in Hub Allowances. Choose another account or turn it back on.`;
}
