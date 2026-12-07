import fs from 'node:fs';
import path from 'node:path';

export function disabledHubAccounts(file) {
  if (!file) return [];
  try {
    const ids = JSON.parse(fs.readFileSync(file, 'utf8'));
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
  return !disabledHubAccounts(file).includes(instanceId);
}

export function setHubAccountAllowed(file, instanceId, allowed) {
  const ids = new Set(disabledHubAccounts(file));
  if (allowed) ids.delete(instanceId);
  else ids.add(instanceId);

  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = file + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify([...ids].sort()));
  fs.renameSync(temporary, file);
}

export function hubAccountDisabledMessage(instanceId) {
  return `Account "${instanceId}" is turned off in Hub Allowances. Choose another account or turn it back on.`;
}
