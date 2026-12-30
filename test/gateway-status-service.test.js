import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createGatewayStatusService} from '../lib/application/gateway-status-service.js';
import {gateway, readGatewayMetadata} from '../lib/infrastructure/gateway-metadata.js';

const document = {resource: gateway.resource, bearer_methods_supported: ['header'], tools_gateway: {
  schema_version: 1, connection_id: 'tools-gateway', device_proof: 'unsupported', authorization: 'per_request'
}};
test('public discovery contacts only the pinned resource without credentials or redirects', async () => {
  const calls = [];
  const result = await readGatewayMetadata(async (url, init) => { calls.push([url.href, init]); return Response.json(document); });
  assert.equal(result, 'recognized');
  const [[url, init]] = calls;
  assert.equal(url, 'https://tools-gateway.lynply.com/.well-known/oauth-protected-resource/mcp');
  assert.equal(init.redirect, 'error');
  assert.equal(init.credentials, 'omit');
  assert.deepEqual(init.headers, {accept: 'application/json'});
  assert.equal(init.body, undefined);
  assert.equal(init.cache, 'no-store');
  assert.ok(init.signal);
});

test('old, inconsistent, oversized and offline responses never count as support', async () => {
  for (const [response, state] of [
    [Response.json({...document, tools_gateway: undefined}), 'unsupported'],
    [Response.json({...document, resource: 'https://wrong.invalid/mcp'}), 'invalid'],
    [Response.json({...document, tools_gateway: {...document.tools_gateway, device_proof: 'supported'}}), 'invalid'],
    [Response.json({...document, extra: 'x'.repeat(18000)}), 'invalid'],
    [new Response('not json', {headers: {'content-type': 'application/json'}}), 'invalid'],
    [new Response('offline', {status: 502}), 'unavailable']
  ]) assert.equal(await readGatewayMetadata(async () => response), state);
  assert.equal(await readGatewayMetadata(async () => {throw new Error('secret');}), 'unavailable');
});

function fixture(t) {
  const homeDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kit-gateway-')));
  t.after(() => fs.rmSync(homeDir, {recursive: true, force: true}));
  const file = path.join(homeDir, '.codex/config.toml');
  fs.mkdirSync(path.dirname(file));
  const original = '[mcp_servers.tools-gateway]\nurl = "https://private.invalid"\n';
  fs.writeFileSync(file, original);
  const origin = {name: {type: 'user', file, profile: null}, version: 'sha256:' + 'a'.repeat(64)};
  const payload = {config: {mcp_servers: {'tools-gateway': {url: gateway.resource, enabled: true}}},
    layers: [], origins: {'mcp_servers.tools-gateway.url': origin, 'mcp_servers.tools-gateway.enabled': origin}};
  let reads = 0;
  const options = {homeDir, kitRoot: path.join(homeDir, 'kit'), definitionsDir: path.resolve('clients'),
    binaryObserver: () => ({binaryPath: '/reviewed/codex', sha256: '508388df35319042107560d095b271a98a512f59a542848c908b23ed1bad4b44'}),
    nativeInventoryObserver: async ({adapter}) => { reads++; assert.equal(adapter, 'codex-mcp-config-v1'); return payload; },
    readMetadata: async () => 'recognized'};
  return {homeDir, options, payload, reads: () => reads, file, original};
}

test('separate CLI and app results, no invocation, no settings edits or inferred device authorization', async t => {
  const f = fixture(t);
  const service = createGatewayStatusService(f.options);
  const [result, other] = await Promise.all([service.status(), service.status()]);
  assert.equal(result, other);
  assert.equal(f.reads(), 1);
  assert.deepEqual(result.clients, [
    {surface: 'cli', configuration: 'matched', reason: 'native_config'},
    {surface: 'desktop', configuration: 'detected', reason: 'unsupported_surface'}
  ]);
  assert.equal(result.deviceRequiredTools, 'blocked');
  for (const field of ['deviceRegistration', 'authentication', 'policyEnforcement']) assert.equal(result[field], 'unverified');
  const servers = f.payload.config.mcp_servers;
  for (const [value, state] of [
    [{command: 'private-command', enabled: true}, 'conflict'],
    [{url: 'https://private.invalid', enabled: true}, 'conflict'],
    [{url: gateway.resource, enabled: false}, 'disabled'],
    [{url: gateway.resource, enabled: true, http_headers: {Authorization: 'private-value'}}, 'unverified'],
    [undefined, 'missing']
  ]) {
    if (value) servers[gateway.id] = value; else delete servers[gateway.id];
    const next = await service.status();
    assert.equal(next.clients[0].configuration, state);
    assert.doesNotMatch(JSON.stringify(next), /private|\.codex|reviewed\/codex/);
  }
  assert.equal(fs.readFileSync(f.file, 'utf8'), f.original);
});

test('unreviewed builds are never executed and CLI accepts no target overrides', async t => {
  const f = fixture(t);
  const result = await createGatewayStatusService({...f.options, binaryObserver: () => null}).status();
  assert.equal(result.clients[0].configuration, 'detected');
  assert.equal(result.clients[0].reason, 'unreviewed_build');
  assert.equal(f.reads(), 0);
  const command = spawnSync(process.execPath, ['bin/cli.js', 'gateway-status', '--url', 'https://private.invalid'],
    {env: {HOME: f.homeDir, PATH: ''}, encoding: 'utf8'});
  assert.equal(command.status, 1);
  assert.match(command.stderr, /takes no arguments/);
});
