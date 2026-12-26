import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {runCommand, readClientVersion} from '../../scripts/client-verification/process.mjs';
import {compatibilityFailure} from '../domain/client-compatibility.js';

export async function pinCompatibilityBinary({store, observed, command}) {
  const directory = path.join(store.root, 'binaries', observed.sha256, 'bin');
  const binary = path.join(directory, command);
  store.parents(directory, true);
  let entry; try {entry = fs.lstatSync(binary);} catch (error) {if (error.code !== 'ENOENT') throw error;}
  if (entry && (!entry.isFile() || entry.isSymbolicLink() || entry.nlink !== 1)) compatibilityFailure('COMPATIBILITY_PATH_UNSAFE');
  if (!entry) {
    const bytes = fs.readFileSync(observed.binaryPath);
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== observed.sha256) compatibilityFailure('CLIENT_BINARY_CHANGED');
    fs.writeFileSync(binary, bytes, {flag: 'wx', mode: 0o555});
    fs.chmodSync(binary, 0o555); fs.chmodSync(directory, 0o555);
  }
  if (crypto.createHash('sha256').update(fs.readFileSync(binary)).digest('hex') !== observed.sha256) compatibilityFailure('CLIENT_BINARY_CHANGED');
  const result = await runCommand(binary, ['--version'], {cwd: store.root,
    env: {PATH: process.env.PATH || '', HOME: store.home, AGY_CLI_DISABLE_AUTO_UPDATE: 'true'}, timeoutMs: 15000});
  const version = result.code === 0 && readClientVersion(result.stdout);
  if (!version) compatibilityFailure('COMPATIBILITY_VERSION_UNAVAILABLE');
  return {binary, version};
}

export function compatibilityVerifierCommand({recipe, clientId, binary, output, resourceRoot}) {
  let script, options;
  if (recipe.verifier === 'global-skills') {
    script = 'verify-global-skills.mjs'; options = ['--native-global', 'temporary-fixtures', '--stop-on-failure', 'true',
      ...(clientId === 'antigravity' ? ['--session-permission', 'fixture-skill'] : [])];
  } else if (recipe.verifier === 'global-mcp') {
    script = 'verify-global-mcp.mjs'; options = ['--native-global', 'temporary-fixtures', '--stop-on-failure', 'true'];
  } else if (recipe.verifier === 'agents') {
    script = 'verify-client-agents.mjs'; options = ['--scope', recipe.scope, '--stop-on-failure', 'true',
      ...(recipe.scope === 'global' ? ['--native-global', 'temporary-fixtures'] : []),
      ...(clientId === 'codex' ? ['--codex-transport', 'app-server'] : [])];
  } else if (['project-basic', 'global-instructions'].includes(recipe.verifier)) {
    script = 'verify-client-use.mjs'; options = ['--scope', recipe.scope, '--resources', recipe.kind, '--stop-on-failure', 'true',
      ...(recipe.scope === 'global' ? ['--native-global', 'temporary-fixtures'] : []),
      ...(recipe.kind === 'mcp' && clientId === 'antigravity' ? ['--session-permission', 'fixture-mcp'] : [])];
  } else compatibilityFailure('INVALID_COMPATIBILITY_POLICY');
  return [path.join(resourceRoot, 'scripts', script), '--client', clientId,
    clientId === 'codex' ? '--codex' : '--antigravity', binary, ...options, '--output', output];
}

export function runCompatibilityVerifier({recipe, job, binary, output, resourceRoot, homeDir, onSpawn, timeoutMs = 12 * 60 * 1000}) {
  return new Promise(resolve => {
    const args = compatibilityVerifierCommand({recipe, clientId: job.clientId, binary, output, resourceRoot});
    const child = spawn(process.execPath, args, {cwd: resourceRoot, detached: true, stdio: ['ignore', 'ignore', 'ignore'],
      env: {PATH: process.env.PATH || '', HOME: homeDir, CODEX_HOME: path.join(homeDir, '.codex'),
        TMPDIR: path.dirname(output), LANG: 'en_US.UTF-8', NO_COLOR: '1', AGY_CLI_DISABLE_AUTO_UPDATE: 'true', AGENTS_KIT_COMPATIBILITY_AUTO: '0'}});
    let timedOut = false;
    const stop = () => {try {process.kill(-child.pid, 'SIGKILL');} catch {child.kill('SIGKILL');}};
    const timer = setTimeout(() => {timedOut = true; stop();}, timeoutMs);
    child.once('error', () => {clearTimeout(timer); resolve({code: null, reason: 'COMPATIBILITY_VERIFIER_UNAVAILABLE'});});
    child.once('close', code => {clearTimeout(timer); stop(); resolve({code, reason: timedOut ? 'COMPATIBILITY_VERIFIER_TIMEOUT' : code === 0 ? 'OK' : 'COMPATIBILITY_VERIFICATION_FAILED'});});
    try {if (child.pid) onSpawn?.(child.pid);} catch (error) {stop(); clearTimeout(timer); resolve({code: null, reason: error.code || 'COMPATIBILITY_STATE_INVALID'});}
  });
}
