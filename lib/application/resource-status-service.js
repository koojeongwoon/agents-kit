import {discoverAndLoadManifest} from '../infrastructure/manifest-loader.js';
import {domainError} from '../domain/errors.js';

// Reuse the planner's current source/ownership comparison without applying or
// collecting native/provider observations. Plans are discarded by the caller.
export function inspectResourceStatus({input, clients, plan, clock}) {
  let loaded;
  try {loaded = discoverAndLoadManifest({scopeRoot: input.scopeRoot, resolveSources: false, allowScopedPreview: true});}
  catch (error) {
    if (error.code === 'MANIFEST_REQUIRED') return {schemaVersion: 1, readOnly: true, initialized: false, resources: [], runtimeState: 'unverified'};
    throw error;
  }
  const all = Object.values(loaded.manifest.assets).flat();
  const ids = input.selectedAssetIds;
  if (ids !== undefined && (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length || ids.some(id => !all.some(asset => asset.id === id)))) {
    throw domainError('INVALID_DEPLOYMENT_SELECTION', 'Select registered resource IDs');
  }
  if (input.clientId && !clients.some(client => client.id === input.clientId)) throw domainError('CLIENT_DEFINITION_NOT_FOUND', 'Select a defined client');
  const targets = input.clientId ? clients.filter(client => client.id === input.clientId) : clients;
  const assets = all.filter(asset => asset.scope.type === input.scope && (!ids || ids.includes(asset.id)));
  return {schemaVersion: 1, readOnly: true, initialized: true, checkedAt: new Date(clock()).toISOString(), runtimeState: 'unverified',
    resources: assets.map(asset => ({assetId: asset.id, kind: asset.kind, displayName: asset.displayName || asset.id, scope: input.scope,
      applications: targets.map(client => {
        const target = {clientId: client.id, surface: input.surface || client.defaultSurface || null};
        try {
          const review = plan({...input, clientId: client.id, selectedAssetIds: [asset.id]});
          const own = review.operations.filter(operation => operation.assetId?.split(',').includes(asset.id) || operation.changes?.some(change => change.assetId === asset.id));
          const reasons = review.blocked.map(item => item.reason);
          const observedFiles = own.length > 0 && own.every(operation => operation.operation === 'SKIP');
          const onlyObservation = review.execution?.status === 'requires-observation' && reasons.every(reason => reason === 'DEPENDENCY_NATIVE_PREREQUISITES_UNVERIFIED');
          const state = observedFiles && (review.automatic || onlyObservation) ? 'applied' : review.automatic ? own.length ? 'pending' : 'unverified' : 'blocked';
          return {...target, state, reasons, runtimeState: 'unverified', operations: own.map(operation => ({operation: operation.operation, target: operation.target}))};
        } catch (error) {return {...target, state: 'blocked', reasons: [error.code || 'STATUS_UNAVAILABLE'], runtimeState: 'unverified'};}
      })}))};
}
