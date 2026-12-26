import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {createManagementSkillService} from '../lib/application/management-skill-service.js';
import {managementSkillRegistrations} from '../lib/domain/management-skill-registration.js';
import {managementSkillTargetBlocks} from '../lib/security-boundary.js';

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kit-management-skill-')));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const homeDir = path.join(root, 'home'), resourceRoot = path.join(root, 'runtime');
  fs.mkdirSync(homeDir); fs.mkdirSync(resourceRoot);
  fs.copyFileSync('agent-kit-management.yaml', path.join(resourceRoot, 'agent-kit-management.yaml'));
  fs.cpSync('skills', path.join(resourceRoot, 'skills'), {recursive: true});
  const cliPath = path.join(resourceRoot, 'cli.mjs'); fs.writeFileSync(cliPath, 'console.log(JSON.stringify(process.argv.slice(2)));\n');
  const service = createManagementSkillService({homeDir, resourceRoot, cliPath});
  return {root, homeDir, resourceRoot, cliPath, service, target: service.target};
}

test('installation plans without client selection, preserves other shared skills, and runs outside the checkout', t => {
  const f = fixture(t), external = path.join(f.root, 'external'), ego = path.join(f.homeDir, '.agents/skills/ego-browser');
  fs.mkdirSync(external); fs.mkdirSync(path.dirname(ego), {recursive: true}); fs.symlinkSync(external, ego);
  const identity = fs.lstatSync(ego), plan = f.service.plan();
  assert.equal(plan.clientSelectionRequired, false); assert.equal(fs.existsSync(f.target), false);
  const installed = f.service.apply({planId: plan.planId}); assert.equal(installed.status, 'installed');
  assert.equal(fs.lstatSync(ego).ino, identity.ino); assert.equal(fs.readlinkSync(ego), external);
  assert.equal(fs.existsSync(path.join(f.homeDir, '.codex')), false); assert.equal(fs.existsSync(path.join(f.homeDir, '.claude/settings.json')), false);
  const result = spawnSync(process.execPath, [path.join(f.target, 'scripts/agent-kit.mjs'), 'status', '--asset', 'review'], {cwd: f.root, encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr); assert.deepEqual(JSON.parse(result.stdout), ['status', '--asset', 'review']);
  const before = fs.statSync(path.join(f.target, 'SKILL.md'));
  assert.equal(f.service.install().unchanged, true); assert.equal(fs.statSync(path.join(f.target, 'SKILL.md')).ino, before.ino);
});

test('owned updates retain an exclusive backup and unrelated user-added files', t => {
  const f = fixture(t); f.service.install();
  const before = fs.readFileSync(path.join(f.target, 'SKILL.md'));
  fs.writeFileSync(path.join(f.target, 'user-notes.txt'), 'preserve');
  fs.appendFileSync(path.join(f.resourceRoot, 'skills/agent-kit/SKILL.md'), '\nUpdated installation guidance.\n');
  const updated = f.service.install(); assert.equal(updated.unchanged, false);
  assert.deepEqual(fs.readFileSync(path.join(updated.backup, 'SKILL.md')), before);
  assert.equal(fs.readFileSync(path.join(f.target, 'user-notes.txt'), 'utf8'), 'preserve');
  assert.equal(f.service.status().status, 'installed');
});

test('unowned directories, symlinks, modified owned files and backup collisions are preserved', t => {
  const f = fixture(t); fs.mkdirSync(f.target, {recursive: true}); fs.writeFileSync(path.join(f.target, 'SKILL.md'), 'user skill');
  assert.throws(() => f.service.install(), {code: 'MANAGEMENT_SKILL_OWNERSHIP_REQUIRED'});
  assert.equal(fs.readFileSync(path.join(f.target, 'SKILL.md'), 'utf8'), 'user skill');
  fs.rmSync(f.target, {recursive: true}); fs.symlinkSync(path.join(f.root, 'external'), f.target);
  assert.throws(() => f.service.install(), {code: 'MANAGEMENT_SKILL_PATH_UNSAFE'}); assert.equal(fs.lstatSync(f.target).isSymbolicLink(), true);
  fs.unlinkSync(f.target); f.service.install();
  fs.appendFileSync(path.join(f.resourceRoot, 'skills/agent-kit/SKILL.md'), '\nnew\n');
  const plan = f.service.plan(), backup = path.join(f.homeDir, '.agents-kit/management-skill/backups', plan.planId);
  fs.mkdirSync(backup, {recursive: true}); fs.writeFileSync(path.join(backup, 'retained'), 'keep');
  assert.throws(() => f.service.apply({planId: plan.planId}), {code: 'EEXIST'});
  assert.equal(fs.readFileSync(path.join(backup, 'retained'), 'utf8'), 'keep');
  fs.appendFileSync(path.join(f.target, 'SKILL.md'), '\nUser edit\n');
  assert.throws(() => f.service.install(), {code: 'MANAGEMENT_SKILL_MODIFIED'});
  assert.match(fs.readFileSync(path.join(f.target, 'SKILL.md'), 'utf8'), /User edit/);
});

test('failed updates roll back owned files and stale plans never overwrite an external edit', t => {
  const f = fixture(t); f.service.install();
  const before = fs.readFileSync(path.join(f.target, 'SKILL.md'));
  fs.appendFileSync(path.join(f.resourceRoot, 'skills/agent-kit/SKILL.md'), '\nupdate\n');
  const failing = createManagementSkillService({...f, onPhase: phase => {if (phase === 'file') throw new Error('Injected write failure');}});
  assert.throws(() => failing.install(), /Injected/); assert.deepEqual(fs.readFileSync(path.join(f.target, 'SKILL.md')), before);
  assert.equal(f.service.status().status, 'installed');
  const stale = f.service.plan(); fs.appendFileSync(path.join(f.target, 'SKILL.md'), '\nManual change\n');
  assert.throws(() => f.service.apply({planId: stale.planId}), {code: 'MANAGEMENT_SKILL_MODIFIED'});
});

test('setup and read-only status work without creating a Kit or changing client settings', t => {
  const f = fixture(t), cli = path.resolve('bin/cli.js');
  const run = args => spawnSync(process.execPath, [cli, ...args], {encoding: 'utf8', env: {...process.env, HOME: f.homeDir, AGENTS_KIT_DIR: path.join(f.root, 'kit')}});
  let result = run(['setup', '--dry-run']); assert.equal(result.status, 0, result.stderr); assert.equal(fs.existsSync(f.target), false);
  result = run(['setup']); assert.equal(result.status, 0, result.stderr); assert.equal(fs.existsSync(path.join(f.target, 'SKILL.md')), true);
  result = run(['status']); assert.equal(result.status, 0, result.stderr);
  const status = JSON.parse(result.stdout); assert.equal(status.initialized, false); assert.equal(status.managementSkill.status, 'installed');
  assert.equal(fs.existsSync(path.join(f.root, 'kit')), false);
  result = run(['setup', '--client', 'codex']); assert.equal(result.status, 1); assert.match(result.stderr, /does not select clients/);
});

test('the npm installation lifecycle registers the shared skill without any client flags', t => {
  const f = fixture(t);
  const result = spawnSync('npm', ['run', 'postinstall', '--silent'], {cwd: path.resolve('.'), encoding: 'utf8', timeout: 20000,
    env: {...process.env, HOME: f.homeDir, npm_config_cache: path.join(f.root, 'npm-cache')}});
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).managementSkill.status, 'installed');
  assert.equal(fs.existsSync(path.join(f.target, 'SKILL.md')), true);
  assert.equal(fs.existsSync(path.join(f.homeDir, '.agents-kit/kit')), false);
  assert.equal(fs.existsSync(path.join(f.homeDir, '.claude/skills/agent-kit/SKILL.md')), true);
  assert.equal(fs.existsSync(path.join(f.homeDir, '.gemini/config/skills/agent-kit/SKILL.md')), true);
});

test('official paths are grouped once for all local app and CLI readers without changing user settings', t => {
  const f = fixture(t), paths = ['.agents/skills/agent-kit', '.claude/skills/agent-kit', '.gemini/config/skills/agent-kit'];
  const configs = ['.codex/config.toml', '.claude/settings.json', '.gemini/settings.json', '.gemini/config/mcp_config.json'];
  for (const file of configs) {fs.mkdirSync(path.dirname(path.join(f.homeDir, file)), {recursive: true}); fs.writeFileSync(path.join(f.homeDir, file), 'user-owned');}
  const plan = f.service.plan();
  assert.equal(plan.registrations.length, 3);
  assert.deepEqual(plan.registrations.map(entry => path.relative(f.homeDir, entry.target)), paths);
  assert.deepEqual(plan.registrations[0].clients.map(client => client.id), ['codex', 'gemini-cli']);
  assert.equal(plan.registrations[0].clients[0].surfaces.length, 3);
  assert.equal(plan.registrations[1].clients[0].surfaces.length, 2);
  assert.equal(plan.registrations[2].clients[0].surfaces.length, 3);
  assert.equal(new Set(plan.operations.map(operation => operation.target)).size, plan.operations.length);
  const installed = f.service.apply({planId: plan.planId});
  assert.equal(installed.discoveryState, 'unverified');
  assert.equal(installed.registrations.every(entry => entry.status === 'installed'), true);
  for (const relative of paths) {
    const command = spawnSync(process.execPath, [path.join(f.homeDir, relative, 'scripts/agent-kit.mjs'), 'status'], {cwd: f.root, encoding: 'utf8'});
    assert.equal(command.status, 0, command.stderr); assert.deepEqual(JSON.parse(command.stdout), ['status']);
    assert.deepEqual(fs.readFileSync(path.join(f.homeDir, relative, 'SKILL.md')), fs.readFileSync(path.join(f.target, 'SKILL.md')));
  }
  for (const file of configs) assert.equal(fs.readFileSync(path.join(f.homeDir, file), 'utf8'), 'user-owned');
});

test('single-path installations migrate and missing registrations are restored without rewriting existing files', t => {
  const f = fixture(t); f.service.install();
  const registrations = f.service.status().registrations;
  for (const entry of registrations.slice(1)) fs.rmSync(entry.target, {recursive: true});
  assert.equal(f.service.status().status, 'partial');
  const identity = fs.statSync(path.join(f.target, 'SKILL.md'));
  const plan = f.service.plan();
  assert.equal(plan.operations.filter(operation => operation.operation === 'SKIP').length, 4);
  const restored = f.service.apply({planId: plan.planId});
  assert.equal(restored.status, 'installed'); assert.equal(restored.unchanged, false);
  assert.equal(fs.statSync(path.join(f.target, 'SKILL.md')).ino, identity.ino);
  const identities = restored.registrations.map(entry => fs.statSync(path.join(entry.target, 'SKILL.md')).ino);
  assert.equal(f.service.install().unchanged, true);
  assert.deepEqual(f.service.status().registrations.map(entry => fs.statSync(path.join(entry.target, 'SKILL.md')).ino), identities);
});

test('a collision on another official path blocks every write and reports the affected registration', t => {
  const f = fixture(t), claude = path.join(f.homeDir, '.claude/skills/agent-kit');
  fs.mkdirSync(claude, {recursive: true}); fs.writeFileSync(path.join(claude, 'SKILL.md'), 'my skill');
  assert.throws(() => f.service.install(), {code: 'MANAGEMENT_SKILL_OWNERSHIP_REQUIRED'});
  assert.equal(fs.existsSync(f.target), false);
  const status = f.service.status(); assert.equal(status.status, 'blocked');
  assert.equal(status.registrations.find(entry => entry.id === 'claude-code').code, 'MANAGEMENT_SKILL_OWNERSHIP_REQUIRED');
  assert.equal(fs.readFileSync(path.join(claude, 'SKILL.md'), 'utf8'), 'my skill');
});

test('first installation and updates roll back all paths when a later registration fails', t => {
  const f = fixture(t), last = managementSkillRegistrations(f.homeDir).at(-1).target;
  const failing = createManagementSkillService({...f, onPhase: (phase, file, target) => {
    if (phase === 'file' && target === last) throw new Error('Later registration failed');
  }});
  assert.throws(() => failing.install(), /Later registration failed/);
  for (const entry of managementSkillRegistrations(f.homeDir)) assert.equal(fs.existsSync(entry.target), false);
  f.service.install();
  const before = f.service.status().registrations.map(entry => fs.readFileSync(path.join(entry.target, 'SKILL.md')));
  fs.appendFileSync(path.join(f.resourceRoot, 'skills/agent-kit/SKILL.md'), '\nUpdated all routes.\n');
  assert.throws(() => failing.install(), /Later registration failed/);
  assert.deepEqual(f.service.status().registrations.map(entry => fs.readFileSync(path.join(entry.target, 'SKILL.md'))), before);
  assert.equal(f.service.status().status, 'installed');
});

test('stale plans and unsafe parents on secondary routes preserve all registrations', t => {
  const f = fixture(t); f.service.install();
  const plan = f.service.plan(), claude = path.join(f.homeDir, '.claude/skills/agent-kit');
  fs.appendFileSync(path.join(claude, 'SKILL.md'), '\nManual edit\n');
  assert.throws(() => f.service.apply({planId: plan.planId}), {code: 'MANAGEMENT_SKILL_MODIFIED'});
  fs.rmSync(path.join(f.homeDir, '.claude'), {recursive: true});
  const external = path.join(f.root, 'external'); fs.mkdirSync(external); fs.symlinkSync(external, path.join(f.homeDir, '.claude'));
  assert.throws(() => f.service.install(), {code: 'MANAGEMENT_SKILL_PATH_UNSAFE'});
  assert.deepEqual(fs.readdirSync(external), []);
});

test('normal deployment and rollback reserve every management registration including parent paths', t => {
  const f = fixture(t);
  for (const {target} of managementSkillRegistrations(f.homeDir)) {
    for (const candidate of [target, path.join(target, 'SKILL.md'), path.dirname(target)]) {
      assert.equal(managementSkillTargetBlocks([{target: candidate}], f.homeDir)[0].reason, 'MANAGEMENT_SKILL_SELF_TARGET');
      assert.equal(managementSkillTargetBlocks([{target: path.join(f.homeDir, 'other'), previousTargets: [candidate]}], f.homeDir).length, 1);
    }
    assert.deepEqual(managementSkillTargetBlocks([{target: `${target}-user`}], f.homeDir), []);
  }
});

test('discovery registry rejects duplicate readers, traversal and unreviewed paths', () => {
  const client = {id: 'example', displayName: 'Example', skillRoot: '~/.example/skills', surfaces: ['CLI'], sources: ['https://example.com/skills']};
  for (const clients of [[client, client], [{...client, skillRoot: '~/.example/../skills'}], [{...client, skillRoot: '/tmp/skills'}], [{...client, sources: []}]]) {
    assert.throws(() => managementSkillRegistrations('/tmp/home', {schemaVersion: 1, clients}), {code: 'INVALID_MANAGEMENT_SKILL_REGISTRATIONS'});
  }
});
