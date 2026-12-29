import {afterEach, expect, it, vi} from 'vitest';

afterEach(() => { vi.restoreAllMocks(); vi.resetModules(); });

const result = {
  schemaVersion: 1, checkedAt: Date.now(), connectionId: 'tools-gateway', metadata: 'recognized',
  clients: [{surface: 'cli', configuration: 'matched', reason: 'native_config'},
    {surface: 'desktop', configuration: 'unverified', reason: 'unsupported_surface'}],
  authentication: 'unverified', policyEnforcement: 'unverified', deviceRegistration: 'unverified', deviceRequiredTools: 'blocked'
};

it('uses only the local authenticated status route with no target, credentials or command in the payload', async () => {
  const fetch = vi.spyOn(window, 'fetch').mockImplementation(async input => Response.json(
    String(input) === '/api/session' ? {token: 'local-test-token'} : result));
  const {fetchGatewayStatus} = await import('./gateway');
  expect(await fetchGatewayStatus()).toEqual(result);
  const [url, init] = fetch.mock.calls[1]!;
  expect(url).toBe('/api/gateway/status');
  expect(init?.method).toBe('POST');
  expect(init?.body).toBeUndefined();
  expect(new Headers(init?.headers).get('X-Agents-Kit-Token')).toBe('local-test-token');
});

it.each([{deviceRequiredTools: 'allowed'}, {authentication: 'verified'}, {schemaVersion: 2},
  {clients: [result.clients[0], {...result.clients[0], surface: 'desktop'}]}])(
  'rejects incompatible evidence instead of rendering authorization', async patch => {
    vi.spyOn(window, 'fetch').mockImplementation(async input => Response.json(
      String(input) === '/api/session' ? {token: 'local-test-token'} : {...result, ...patch}));
    const {fetchGatewayStatus} = await import('./gateway');
    await expect(fetchGatewayStatus()).rejects.toThrow('GATEWAY_STATUS_INVALID');
  });
