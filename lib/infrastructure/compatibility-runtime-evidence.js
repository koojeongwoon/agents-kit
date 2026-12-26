import fs from 'node:fs';
import {CompatibilityStore} from './compatibility-store.js';
import {readCompatibilityPolicy, clientCompatibilityPolicyDigest} from './compatibility-policy.js';
import {compatibilityDigest, compatibilityIdentity} from '../domain/client-compatibility.js';

export function automaticRuntimeEvidence({definition, definitionsDir, homeDir, policy}) {
  if (!homeDir || definition.schemaVersion !== 2) return [];
  try {
    policy ||= readCompatibilityPolicy({definitionsDir});
    if (!policy?.clients.includes(definition.id)) return [];
    const store = new CompatibilityStore({homeDir}), jobs = store.jobs();
    const digest = clientCompatibilityPolicyDigest(policy, definition);
    return Object.entries(jobs).flatMap(([key, job]) => {
      const recipe = policy.recipes.find(recipe => recipe.id === job.recipeId), record = job.activation;
      if (!recipe || job.status !== 'passed' || job.policyDigest !== digest || !record
        || key !== compatibilityIdentity(job) || record.policyDigest !== digest || record.clientId !== definition.id
        || record.binarySha256 !== job.binarySha256 || record.version !== job.version
        || record.platform !== job.platform || record.arch !== job.arch || record.recipeId !== recipe.id
        || record.capabilityId !== recipe.capabilityId || record.resourceProfile !== recipe.resourceProfile
        || record.strategy !== recipe.strategy || !record.fullLifecycleConfirmed || !record.cleanupVerified) return [];
      return [{capabilityId: record.capabilityId, version: record.version, platform: record.platform, arch: record.arch,
        verifiedAt: job.completedAt.slice(0, 10), source: `local-compatibility:${key}`, binarySha256: record.binarySha256,
        resourceProfile: record.resourceProfile, ...(record.strategy ? {strategy: record.strategy} : {})}];
    });
  } catch {return []; /* Invalid or unavailable local evidence never weakens shipped policy. */}
}

export function automaticCompatibilityContext({definitionsDir, homeDir}) {
  if (!homeDir) return '';
  try {
    const policy = readCompatibilityPolicy({definitionsDir});
    if (!policy) return '';
    const jobs = fs.existsSync(homeDir) ? new CompatibilityStore({homeDir}).jobs() : {};
    const accepted = Object.entries(jobs).filter(([, job]) => job.status === 'passed').map(([key, job]) => ({key, activation: job.activation}));
    return compatibilityDigest({accepted, policy: policy.digest});
  } catch {return 'invalid-local-compatibility-state';}
}
