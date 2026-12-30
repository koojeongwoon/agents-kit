import {gateway, readGatewayMetadata} from '../infrastructure/gateway-metadata.js';
import {loadClientDefinitions} from '../infrastructure/client-definition-loader.js';
import {observeClientBinary} from '../infrastructure/client-binary-observer.js';
import {observeNativeInventory} from '../infrastructure/native-inventory-observer.js';
import {observeResourceCatalog} from './observe-resource-catalog.js';
import {readResourceCatalog} from './resource-catalog-service.js';

export function createGatewayStatusService({homeDir, kitRoot, definitionsDir, binaryObserver = observeClientBinary,
  nativeInventoryObserver = observeNativeInventory, readMetadata = readGatewayMetadata, clock = Date.now}) {
  async function inspect(surface) {
    const input = {kitRoot, clientId: 'codex', surface, kind: 'mcpServers'};
    try {
      const definitions = loadClientDefinitions({definitionsDir, homeDir});
      const {nativeObservation, observations} = await observeResourceCatalog({
        input, definitions, homeDir, binaryObserver, nativeInventoryObserver, clock, expectedConnection: gateway,
        readCatalog: value => readResourceCatalog({...value, homeDir, definitions})
      });
      const configured = observations.some(item => item.kind === 'mcpServers' && item.surface === surface && item.id === gateway.id);
      if (nativeObservation.status !== 'observed') {
        return {surface, configuration: configured ? 'detected' : 'unverified',
          reason: nativeObservation.reason === 'CLIENT_BINARY_UNVERIFIED' ? 'unreviewed_build'
            : nativeObservation.reason === 'NATIVE_INVENTORY_UNSUPPORTED' ? 'unsupported_surface' : 'inventory_unavailable'};
      }
      return {surface, configuration: nativeObservation.connectionCheck, reason: 'native_config'};
    } catch { return {surface, configuration: 'unverified', reason: 'inventory_unavailable'}; }
  }

  let pending;
  return {
    status() {
      if (!pending) pending = (async () => {
        const [metadata, cli, desktop] = await Promise.all([readMetadata(), inspect('cli'), inspect('desktop')]);
        // Public discovery and configuration are never evidence of user login,
        // current IAM device registration or the outcome of an actual tool call.
        return {schemaVersion: 1, checkedAt: clock(), connectionId: gateway.id, metadata,
          clients: [cli, desktop], authentication: 'unverified', deviceRegistration: 'unverified',
          policyEnforcement: 'unverified', deviceRequiredTools: 'blocked'};
      })().finally(() => { pending = null; });
      return pending;
    }
  };
}
