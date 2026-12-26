import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {parse} from 'yaml';
import {resourcePathFixture} from './helpers/resource-path-fixture.js';

function fixture(t) {
  const f = resourcePathFixture(t, {scope: 'global'}), source = path.join(f.root, 'selected-skill');
  fs.mkdirSync(source); fs.writeFileSync(path.join(source, 'SKILL.md'), '---\nname: selected\ndescription: Selected skill\n---\nReview the selected changes.\n');
  return {...f, source, registration: {...f.input, kind: 'skills', assetId: 'selected', sourcePath: source}};
}

test('common registration preserves the original and uses the same selected deployment/status/rollback services', t => {
  const f = fixture(t), manifest = path.join(f.scopeRoot, 'agent-kit.yaml'), before = fs.readFileSync(manifest), original = fs.readFileSync(path.join(f.source, 'SKILL.md'));
  const plan = f.service.planRegistration(f.registration); assert.equal(plan.automatic, true); assert.deepEqual(fs.readFileSync(manifest), before);
  f.service.applyRegistration({planId: plan.planId});
  const raw = parse(fs.readFileSync(manifest, 'utf8')), asset = raw.assets.skills.find(asset => asset.id === 'selected');
  assert.deepEqual(asset.definition, {schemaVersion: 1, format: 'agent-skills'}); assert.equal(raw.management?.resources?.selected, undefined);
  assert.deepEqual(fs.readFileSync(path.join(f.scopeRoot, asset.source, 'SKILL.md')), original);
  const request = {...f.input, selectedAssetIds: ['selected']};
  assert.equal(f.service.resourceStatus(request).resources[0].applications[0].state, 'pending');
  const apply = f.service.plan(request); assert.equal(apply.automatic, true, JSON.stringify(apply.blocked));
  const applied = f.service.apply({planId: apply.planId});
  assert.equal(f.service.resourceStatus(request).resources[0].applications[0].state, 'applied');
  const rollback = f.service.planRollback({...f.input, transactionId: applied.transactionId}); f.service.rollback({planId: rollback.planId});
  assert.equal(f.service.resourceStatus(request).resources[0].applications[0].state, 'pending');
  assert.deepEqual(fs.readFileSync(path.join(f.source, 'SKILL.md')), original); f.preserved();
});

test('changed sources, literal secrets, duplicate IDs and unsafe sources never commit registration', t => {
  const f = fixture(t), manifest = path.join(f.scopeRoot, 'agent-kit.yaml'), before = fs.readFileSync(manifest);
  const plan = f.service.planRegistration(f.registration); fs.appendFileSync(path.join(f.source, 'SKILL.md'), '\nExternal change\n');
  assert.throws(() => f.service.applyRegistration({planId: plan.planId}), {code: 'IMPORT_SOURCE_CHANGED'}); assert.deepEqual(fs.readFileSync(manifest), before);
  assert.throws(() => f.service.planRegistration({...f.registration, assetId: 'review'}), {code: 'DUPLICATE_ASSET_ID'});
  fs.writeFileSync(path.join(f.source, 'credentials.txt'), 'api_key = literal-not-a-reference\n');
  assert.throws(() => f.service.planRegistration(f.registration), {code: 'LITERAL_SECRET'});
  fs.unlinkSync(path.join(f.source, 'credentials.txt')); fs.symlinkSync('/external/unknown', path.join(f.source, 'foreign'));
  assert.throws(() => f.service.planRegistration(f.registration)); assert.deepEqual(fs.readFileSync(manifest), before); f.preserved();
});

test('typed Agent registration validates definitions and declared tool dependencies', t => {
  const f = fixture(t), asset = {id: 'portable-agent', kind: 'agents', definition: {schemaVersion: 1, permissions: 'client-default', description: 'Portable role', instructions: 'Review selected changes.'}};
  const plan = f.service.planRegistration({...f.input, asset}); f.service.applyRegistration({planId: plan.planId});
  const review = f.service.plan({...f.input, selectedAssetIds: ['portable-agent']}); assert.equal(review.automatic, true, JSON.stringify(review.blocked));
  assert.throws(() => f.service.planRegistration({...f.input, asset: {...asset, id: 'broken', requires: {tools: [{id: 'missing.search'}]}}}));
});

test('instruction files and typed MCP definitions use the common contracts and preserve existing settings', t => {
  const f = fixture(t), source = path.join(f.root, 'shared-instructions.md'), before = fs.readFileSync(f.mcp);
  fs.writeFileSync(source, '# Shared instructions\nReview the requested scope.\n');
  f.service.applyRegistration({planId: f.service.planRegistration({...f.input, assetId: 'shared-instructions', kind: 'instructions', sourcePath: source}).planId});
  const asset = {id: 'shared-tools', kind: 'mcpServers', definition: {schemaVersion: 1, transport: 'stdio', executableId: 'node', args: ['shared-tools.js']},
    provides: {tools: [{id: 'shared.lookup', nativeName: 'lookup'}]}};
  f.service.applyRegistration({planId: f.service.planRegistration({...f.input, asset}).planId});
  const review = f.service.plan({...f.input, selectedAssetIds: ['shared-instructions', 'shared-tools']});
  assert.equal(review.automatic, true, JSON.stringify(review.blocked));
  assert.deepEqual(fs.readFileSync(f.mcp), before);
  f.service.apply({planId: review.planId});
  assert.match(fs.readFileSync(f.mcp, 'utf8'), /model = "keep"/);
  assert.match(fs.readFileSync(f.mcp, 'utf8'), /shared-tools/);
  assert.equal(fs.readFileSync(source, 'utf8'), '# Shared instructions\nReview the requested scope.\n');
  f.preserved();
});

test('ordinary resource application cannot overwrite the shared management skill', t => {
  const f = fixture(t);
  const file = path.join(f.source, 'SKILL.md'); fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('name: selected', 'name: agent-kit'));
  f.service.applyRegistration({planId: f.service.planRegistration({...f.registration, assetId: 'agent-kit'}).planId});
  const review = f.service.plan({...f.input, selectedAssetIds: ['agent-kit']});
  assert.equal(review.automatic, false);
  assert.ok(review.blocked.some(item => item.reason === 'MANAGEMENT_SKILL_SELF_TARGET'));
  assert.throws(() => f.service.apply({planId: review.planId}));
  assert.equal(fs.existsSync(path.join(f.homeDir, '.agents/skills/agent-kit')), false);
});

test('explicit target selection preserves other targets and existing selected resources', t => {
  const f = fixture(t); f.raw.targets = {codex: {assetIds: ['review']}}; f.write();
  f.service.applyRegistration({planId: f.service.planRegistration(f.registration).planId});
  assert.throws(() => f.service.plan({...f.input, selectedAssetIds: ['selected']}), {code: 'INVALID_DEPLOYMENT_SELECTION'});
  const input = {...f.input, selectedAssetIds: ['selected']};
  f.service.applyTargetSelection({planId: f.service.planTargetSelection(input).planId});
  const doc = parse(fs.readFileSync(path.join(f.scopeRoot, 'agent-kit.yaml'), 'utf8'));
  assert.deepEqual(doc.targets.codex.assetIds, ['review', 'selected']);
  assert.equal(f.service.plan(input).automatic, true);
  assert.deepEqual(fs.readFileSync(path.join(f.source, 'SKILL.md')), fs.readFileSync(path.join(f.scopeRoot, doc.assets.skills.find(asset => asset.id === 'selected').source, 'SKILL.md')));
});

test('installed skill CLI registers, selects, applies only one asset and reports its current status outside the checkout', t => {
  const f = fixture(t), repository = path.join(f.root, 'cli-repository'); fs.mkdirSync(path.join(repository, 'bin'), {recursive: true});
  fs.copyFileSync('bin/cli.js', path.join(repository, 'bin/cli.js')); fs.writeFileSync(path.join(repository, 'package.json'), '{"type":"module"}');
  fs.symlinkSync(path.resolve('lib'), path.join(repository, 'lib')); fs.symlinkSync(f.definitionsDir, path.join(repository, 'clients'));
  fs.copyFileSync('agent-kit-management.yaml', path.join(repository, 'agent-kit-management.yaml')); fs.cpSync('skills', path.join(repository, 'skills'), {recursive: true});
  const run = (entry, args) => {const result = spawnSync(process.execPath, [entry, ...args], {cwd: f.root, encoding: 'utf8', timeout: 20000, env: {...process.env, HOME: f.homeDir}}); assert.equal(result.status, 0, result.stderr); return result.stdout;};
  run(path.join(repository, 'bin/cli.js'), ['setup']);
  const entry = path.join(f.homeDir, '.agents/skills/agent-kit/scripts/agent-kit.mjs');
  run(entry, ['register', '--kit', f.kitRoot, '--kind', 'skills', '--source', f.source, '--asset', 'selected']);
  const selected = ['--kit', f.kitRoot, '--assets', 'selected', '--client', 'codex', '--client-version', '0.0.1-test'];
  run(entry, ['select', ...selected]);
  const preview = JSON.parse(run(entry, ['apply', ...selected, '--dry-run'])); assert.equal(preview.automatic, true); assert.ok(preview.operations.every(operation => operation.assetId === 'selected'));
  run(entry, ['apply', ...selected]);
  const status = JSON.parse(run(entry, ['status', ...selected])); assert.equal(status.resources.length, 1); assert.equal(status.resources[0].applications[0].state, 'applied'); assert.equal(status.runtimeState, 'unverified'); f.preserved();
});
