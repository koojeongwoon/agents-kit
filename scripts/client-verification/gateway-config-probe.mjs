import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {observeClientBinary} from '../../lib/infrastructure/client-binary-observer.js';
import {observeNativeInventory} from '../../lib/infrastructure/native-inventory-observer.js';
import {loadClientDefinitions} from '../../lib/infrastructure/client-definition-loader.js';
import {selectClientSurface, nativeInventoryForKind} from '../../lib/domain/client-definition.js';
import {parseNativeMcpInventory, checkNativeConnection} from '../../lib/adapters/native-mcp-inventory.js';

// Explicit metadata-only probe of an exact CLI binary against disposable settings.
// Never launch an MCP provider, start a thread, or use a real Gateway endpoint.
const definitionsDir = path.resolve(import.meta.dirname, '../../clients');
const profile = selectClientSurface(loadClientDefinitions({definitionsDir}).get('codex'), 'cli');
const reader = nativeInventoryForKind(profile, 'mcpServers');
const binary = observeClientBinary(profile);
assert.ok(binary && binary.sha256 === process.argv[2], 'Provide the reviewed Codex binary SHA-256');
const homeDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kit-gateway-probe-')));
const expected = {id: 'tools-gateway', resource: 'https://gateway.example.invalid/mcp'};
const config = path.join(homeDir, '.codex/config.toml');
const cwd = path.join(homeDir, 'project');
const projectConfig = path.join(cwd, '.codex/config.toml');
const results = [];
try {
  for (const dir of [path.dirname(config), path.dirname(projectConfig), path.join(cwd, '.git')]) fs.mkdirSync(dir, {recursive: true});
  const version = execFileSync(binary.binaryPath, ['--version'], {cwd, encoding: 'utf8', timeout: 5000,
    env: {PATH: process.env.PATH, HOME: homeDir, CODEX_HOME: path.dirname(config)}}).trim().replace(/^codex-cli /, '');
  const url = 'url = "' + expected.resource + '"\n';
  const section = '[mcp_servers.tools-gateway]\n';
  const trust = '[projects."' + cwd + '"]\ntrust_level = "trusted"\n';
  for (const [state, global, project] of [
    ['missing', '', ''], ['matched', section + url, ''],
    ['conflict', section + 'url = "https://other.invalid/mcp"\n', ''],
    ['disabled', section + url + 'enabled = false\n', ''],
    ['unverified', section + url + 'bearer_token_env_var = "SYNTHETIC_ONLY"\n', ''],
    ['disabled', section + url, section + 'enabled = false\n']
  ]) {
    fs.writeFileSync(config, trust + global, {mode: 0o600});
    fs.writeFileSync(projectConfig, project, {mode: 0o600});
    const response = await observeNativeInventory({homeDir, cwd, binaryPath: binary.binaryPath,
      adapter: reader.adapter, profile: {...profile, nativeInventory: reader}});
    const parsed = parseNativeMcpInventory(response, path.basename(config));
    assert.equal(checkNativeConnection(response, parsed, expected), state);
    assert.equal(fs.readFileSync(config, 'utf8'), trust + global);
    assert.equal(fs.readFileSync(projectConfig, 'utf8'), project);
    results.push({state, projectOverride: !!project});
  }
  assert.deepEqual(observeClientBinary(profile), binary);
  console.log(JSON.stringify({schemaVersion: 1, checkedAt: new Date().toISOString(), version, binarySha256: binary.sha256,
    platform: process.platform, arch: process.arch, isolatedHome: true, adapter: reader.adapter,
    settingsPreserved: true, toolCalls: 0, modelRequests: 0, providerDiscoveryRequests: 0, results}, null, 2));
} finally { fs.rmSync(homeDir, {recursive: true, force: true}); }
