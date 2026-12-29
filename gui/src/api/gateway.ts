import {apiFetch} from './client';

const configurations = ['matched', 'missing', 'disabled', 'conflict', 'detected', 'unverified'] as const;
const reasons = ['native_config', 'unsupported_surface', 'unreviewed_build', 'inventory_unavailable'] as const;
const metadataStates = ['recognized', 'unsupported', 'unavailable', 'invalid'] as const;
export interface GatewayStatus {
  schemaVersion: 1;
  checkedAt: number;
  connectionId: 'tools-gateway';
  metadata: typeof metadataStates[number];
  clients: Array<{surface: 'cli' | 'desktop'; configuration: typeof configurations[number]; reason: typeof reasons[number]}>;
  authentication: 'unverified';
  deviceRegistration: 'unverified';
  policyEnforcement: 'unverified';
  deviceRequiredTools: 'blocked';
}

export async function fetchGatewayStatus(): Promise<GatewayStatus> {
  const response = await apiFetch('/api/gateway/status', {method: 'POST', signal: AbortSignal.timeout(22000)});
  if (!response.ok) throw new Error('GATEWAY_STATUS_UNAVAILABLE');
  const data = await response.json();
  if (data?.schemaVersion !== 1 || data.connectionId !== 'tools-gateway' || !Number.isSafeInteger(data.checkedAt)
    || !metadataStates.includes(data.metadata) || data.authentication !== 'unverified'
    || data.deviceRegistration !== 'unverified' || data.policyEnforcement !== 'unverified' || data.deviceRequiredTools !== 'blocked'
    || !Array.isArray(data.clients) || data.clients.length !== 2
    || !['cli', 'desktop'].every((surface, index) => {
      const client = data.clients[index];
      return client?.surface === surface && configurations.includes(client.configuration) && reasons.includes(client.reason)
        && !(surface === 'desktop' && client.reason === 'native_config')
        && (client.reason === 'native_config' || ['detected', 'unverified'].includes(client.configuration));
    })) throw new Error('GATEWAY_STATUS_INVALID');
  return data;
}
