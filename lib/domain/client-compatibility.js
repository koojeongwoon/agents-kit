import crypto from 'node:crypto';
import {summarizeVerification, verificationStage, VERIFICATION_STAGES} from './verification-evidence.js';
import {domainError} from './errors.js';

export const compatibilityDigest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const compatibilityFailure = code => {throw domainError(code, 'Client compatibility could not be verified; existing resources were preserved.');};

export function definitionCompatibilityDigest(definition) {
  const value = structuredClone(definition);
  for (const surface of value.surfaces || []) surface.runtimeEvidence = [];
  return compatibilityDigest(value);
}

export function compatibilityIdentity({clientId, binarySha256, recipeId, policyDigest, platform, arch}) {
  return compatibilityDigest({clientId, binarySha256, recipeId, policyDigest, platform, arch});
}

// Never promote a report's own success boolean without grading all public layers.
export function gradeCompatibilityReport(report, job, recipe) {
  const invalid = () => compatibilityFailure('COMPATIBILITY_EVIDENCE_INCOMPLETE');
  if (!report || report.schemaVersion !== 1 || report.complete !== true || report.checkOnly || report.platform !== job.platform || report.arch !== job.arch
    || report.surface !== 'cli' || report.scope !== recipe.scope || report.isolation?.credentialsCopied === true
    || report.isolation?.userSettingsWritten === true || !Array.isArray(report.clients) || report.clients.length !== 1) invalid();
  const client = report.clients[0];
  if (client.clientId !== job.clientId || client.version !== job.version || client.binarySha256 !== job.binarySha256
    || client.blocker || client.cleanupVerified !== true) invalid();
  const kinds = report.resources || [report.resource];
  if (!kinds.includes(recipe.kind) && !(recipe.kind === 'skills' && kinds.includes('skill'))) invalid();
  const stages = {};
  for (const name of VERIFICATION_STAGES) {
    const stage = client.stages?.[name];
    if (!stage || stage.confirmed !== true || stage.binaryUnchanged === false || stage.unexpectedTools === true || !stage.verification) invalid();
    if (stage.binarySha256Before !== undefined && stage.binarySha256Before !== job.binarySha256
      || stage.binarySha256After !== undefined && stage.binarySha256After !== job.binarySha256) invalid();
    const input = {};
    for (const layer of ['deployment', 'nativeRecognition', 'modelBehavior', 'execution']) {
      const proof = stage.verification[layer];
      if (layer === 'nativeRecognition' && proof?.status === 'not-applicable' && recipe.kind === 'instructions') {input[layer] = null; continue;}
      if (!proof?.checks) invalid();
      input[layer] = Object.fromEntries(Object.entries(proof.checks).map(([key, value]) => [key, value === 'passed' ? true : value === 'failed' ? false : value]));
    }
    for (const key of ['recoveryClear', 'bytesMatch', 'modesMatch', 'ownershipMatch']) if (input.deployment[key] !== true) invalid();
    for (const key of ['responseParsed', 'responseMatched', 'turnCompleted']) if (input.modelBehavior[key] !== true) invalid();
    for (const key of ['processCompleted', 'binaryUnchanged', 'allowedToolsOnly']) if (input.execution[key] !== true) invalid();
    const required = ['baseline', 'removed'].includes(name) ? ['noUnexpectedInvocation']
      : ({skills: ['supportingFileRead'], mcp: ['toolResultMatched'], agents: ['roleInvoked', 'childCompleted'], instructions: []})[recipe.kind];
    for (const key of required) if (input.nativeRecognition?.[key] !== true) invalid();
    const present = !['baseline', 'removed'].includes(name);
    if (!present && (stage.skillFileRead || stage.mcpToolCalled || stage.spawned)) invalid();
    if (present && recipe.kind === 'skills' && stage.skillFileRead !== true) invalid();
    if (recipe.kind === 'instructions' && stage.skillFileRead === true) invalid();
    if (present && recipe.kind === 'mcp' && stage.mcpToolCalled !== true) invalid();
    if (present && recipe.kind === 'agents' && !(stage.spawned && stage.roleObserved && stage.childMarkerReturned && stage.completedChildMarker)) invalid();
    stages[name] = verificationStage(input);
  }
  if (!summarizeVerification(stages, {cleanup: true}).fullLifecycleConfirmed) invalid();
  return {schemaVersion: 1, clientId: job.clientId, version: job.version, binarySha256: job.binarySha256,
    platform: job.platform, arch: job.arch, recipeId: recipe.id, capabilityId: recipe.capabilityId,
    resourceProfile: recipe.resourceProfile, ...(recipe.strategy ? {strategy: recipe.strategy} : {}),
    policyDigest: job.policyDigest, fullLifecycleConfirmed: true, cleanupVerified: true};
}
