import path from 'node:path';
import definitions from '../../clients/management-skills/registrations.json' with {type: 'json'};
import {domainError} from './errors.js';

// Bootstrap discovery routes do not grant resource deployment or runtime support.
// Bundle the reviewed data into the CLI/backend so both use identical routes.
export function managementSkillRegistrations(homeDir, registry = definitions) {
  const invalid = () => {throw domainError('INVALID_MANAGEMENT_SKILL_REGISTRATIONS', 'Management skill registrations require reviewed local discovery paths');};
  if (registry?.schemaVersion !== 1 || !Array.isArray(registry.clients) || !registry.clients.length) invalid();
  const groups = new Map(), ids = new Set();
  for (const client of registry.clients) {
    if (!client || !/^[a-z][a-z0-9-]*$/.test(client.id) || ids.has(client.id)
      || typeof client.displayName !== 'string' || !client.displayName.trim()
      || typeof client.skillRoot !== 'string' || !/^~\/\.[a-z0-9-]+\/(?:[a-z0-9-]+\/)*skills$/.test(client.skillRoot)
      || !Array.isArray(client.surfaces) || !client.surfaces.length || client.surfaces.some(value => typeof value !== 'string' || !value.trim())
      || !Array.isArray(client.sources) || !client.sources.length || client.sources.some(value => typeof value !== 'string' || !value.startsWith('https://'))) invalid();
    ids.add(client.id);
    const target = path.join(homeDir, client.skillRoot.slice(2), 'agent-kit');
    const group = groups.get(target) || {id: client.id, target, clients: []};
    group.clients.push({...client, surfaces: [...client.surfaces], sources: [...client.sources]});
    groups.set(target, group);
  }
  return Object.freeze([...groups.values()].map(group => Object.freeze({...group,
    clients: Object.freeze(group.clients.map(client => Object.freeze({...client,
      surfaces: Object.freeze(client.surfaces), sources: Object.freeze(client.sources)})))})));
}
