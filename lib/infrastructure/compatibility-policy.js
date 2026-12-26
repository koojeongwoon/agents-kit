import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {compatibilityDigest, compatibilityFailure, definitionCompatibilityDigest} from '../domain/client-compatibility.js';

export function compatibilityResourceRoot() {
  if (process.env.AGENTS_KIT_RESOURCE_DIR) return path.resolve(process.env.AGENTS_KIT_RESOURCE_DIR);
  const directory = path.dirname(fileURLToPath(import.meta.url));
  return [path.resolve(directory, '../..'), path.resolve(directory, '..')]
    .find(root => fs.existsSync(path.join(root, 'scripts/verify-global-skills.mjs'))) || path.resolve(directory, '../..');
}

const cachedFiles = new Map();
function componentHashes(root) {
  const result = [];
  function visit(directory) {
    for (const entry of fs.readdirSync(directory, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) compatibilityFailure('COMPATIBILITY_VERIFIER_UNSAFE');
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile() && /\.(?:m?js|json)$/.test(entry.name)) {
        const stat = fs.statSync(file), stamp = `${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
        let value = cachedFiles.get(file);
        if (value?.stamp !== stamp) {value = {stamp, digest: compatibilityDigest(fs.readFileSync(file, 'utf8'))}; cachedFiles.set(file, value);}
        result.push([path.relative(root, file), value.digest]);
      }
    }
  }
  visit(path.join(root, 'lib')); visit(path.join(root, 'scripts'));
  return result;
}

export function readCompatibilityPolicy({definitionsDir, resourceRoot = compatibilityResourceRoot()}) {
  const file = path.join(definitionsDir, 'compatibility/recipes.json');
  if (!fs.existsSync(file)) return null;
  const policy = JSON.parse(fs.readFileSync(file, 'utf8'));
  const expected = new Map([
    ['skills-global-common', ['skills-global', 'skills', 'global', 'skill-common-copy-v1', 'global-skills']],
    ['skills-project-common', ['skills-project', 'skills', 'project', 'skill-common-copy-v1', 'project-basic']],
    ['instructions-global-common', ['instructions-global', 'instructions', 'global', 'instructions-common-v1', 'global-instructions']],
    ['instructions-project-common', ['instructions-project', 'instructions', 'project', 'instructions-common-v1', 'project-basic']],
    ['mcp-global-basic', ['mcp-global', 'mcp', 'global', 'mcp-stdio-basic-v1', 'global-mcp']],
    ['mcp-project-basic', ['mcp-project', 'mcp', 'project', 'mcp-stdio-basic-v1', 'project-basic']],
    ['agents-global-basic', ['agents-global', 'agents', 'global', 'agent-role-basic-v1', 'agents']],
    ['agents-project-basic', ['agents-project', 'agents', 'project', 'agent-role-basic-v1', 'agents']]
  ]);
  if (policy.schemaVersion !== 1 || typeof policy.revision !== 'string' || !Array.isArray(policy.clients)
    || policy.clients.some(id => !['codex', 'antigravity'].includes(id)) || !Array.isArray(policy.recipes)
    || new Set(policy.recipes.map(recipe => recipe.id)).size !== policy.recipes.length) compatibilityFailure('INVALID_COMPATIBILITY_POLICY');
  for (const recipe of policy.recipes) {
    const shape = [recipe.capabilityId, recipe.kind, recipe.scope, recipe.resourceProfile, recipe.verifier];
    if (JSON.stringify(expected.get(recipe.id)) !== JSON.stringify(shape)
      || (recipe.kind === 'skills' ? recipe.strategy !== 'copy' : recipe.strategy !== undefined)
      || Object.keys(recipe).some(key => !['id', 'capabilityId', 'kind', 'scope', 'resourceProfile', 'verifier', 'strategy'].includes(key))) compatibilityFailure('INVALID_COMPATIBILITY_POLICY');
  }
  return {...policy, resourceRoot, digest: compatibilityDigest({policy, components: componentHashes(resourceRoot)})};
}

export const clientCompatibilityPolicyDigest = (policy, definition) => compatibilityDigest({policy: policy.digest, definition: definitionCompatibilityDigest(definition)});
