import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import {parse, stringify} from 'yaml';
import {createClientCompatibilityService} from '../lib/application/client-compatibility-service.js';
import {createManifestDeploymentService} from '../lib/application/manifest-deployment-service.js';
import {CompatibilityStore} from '../lib/infrastructure/compatibility-store.js';
import {loadClientDefinitions} from '../lib/infrastructure/client-definition-loader.js';
import {readCompatibilityPolicy} from '../lib/infrastructure/compatibility-policy.js';
import {gradeCompatibilityReport} from '../lib/domain/client-compatibility.js';
import {resolveClientCapability} from '../lib/domain/client-definition.js';
import {automaticCompatibilityContext} from '../lib/infrastructure/compatibility-runtime-evidence.js';

const resourceRoot = path.resolve('.');
const evidence = JSON.parse(fs.readFileSync('docs/reconstruction/antigravity-1.5.3-common-skill-global-20261108.json', 'utf8'));
const query = {assetKind: 'skills', scope: 'global', surface: 'cli', platform: 'darwin', arch: 'arm64', clientVersion: '1.5.99',
  asset: {id: 'review', source: 'skill', definition: {schemaVersion: 1, format: 'agent-skills'}}};

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kit-auto-compatibility-')));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const homeDir = path.join(root, 'home'), definitionsDir = path.join(root, 'clients');
  fs.mkdirSync(homeDir); fs.cpSync('clients', definitionsDir, {recursive: true});
  const file = path.join(definitionsDir, 'antigravity.yaml'), raw = parse(fs.readFileSync(file, 'utf8'));
  raw.surfaces[0].runtimeEvidence = []; fs.writeFileSync(file, stringify(raw));
  let observed = {binaryPath: path.join(root, 'agy'), sha256: 'f'.repeat(64)}, now = Date.now(), calls = 0, run;
  fs.writeFileSync(observed.binaryPath, 'synthetic executable; never run');
  const binaryObserver = profile => profile?.detection?.commands?.includes('agy') ? observed : null;
  const publicReport = (job, recipe) => {
    const report = structuredClone(evidence);
    Object.assign(report, {scope: recipe.scope, resource: recipe.kind, platform: job.platform, arch: job.arch});
    Object.assign(report.clients[0], {version: job.version, binarySha256: job.binarySha256});
    for (const stage of Object.values(report.clients[0].stages)) {
      stage.binarySha256Before = job.binarySha256; stage.binarySha256After = job.binarySha256;
    }
    return report;
  };
  const options = {homeDir, definitionsDir, resourceRoot, binaryObserver, clock: () => now,
    pinBinary: async ({observed}) => ({binary: observed.binaryPath, version: '1.5.99'}),
    runner: async input => {calls++; if (run) return run(input); fs.writeFileSync(input.output, JSON.stringify(publicReport(input.job, input.recipe)), {mode: 0o600}); return {code: 0};}};
  const service = createClientCompatibilityService(options), store = new CompatibilityStore({homeDir});
  const input = {clientIds: ['antigravity'], capabilityIds: ['skills-global']};
  const resolve = () => resolveClientCapability(loadClientDefinitions({definitionsDir, homeDir}).get('antigravity'), {...query, platform: process.platform, arch: process.arch});
  return {root, homeDir, definitionsDir, options, service, store, input, resolve, publicReport,
    calls: () => calls, advance: ms => {now += ms;}, setRunner: value => {run = value;}, changeBinary: () => {observed = {...observed, sha256: 'a'.repeat(64)};}};
}

test('status is read-only; a detected build is verified, activated and reused by the actual deployment service', async t => {
  const f = fixture(t);
  assert.equal(f.service.status().enabled, false); assert.equal(fs.existsSync(f.store.root), false); assert.equal(f.calls(), 0);
  assert.equal(f.resolve().eligible, false);
  f.service.initialize();
  const initialRevision = f.service.status().revision;
  await f.service.reconcile(f.input);
  assert.equal(f.calls(), 1); assert.equal(f.resolve().eligible, true); assert.notEqual(f.service.status().revision, initialRevision);
  const scopeRoot = path.join(f.root, 'kit/global'); fs.mkdirSync(path.join(scopeRoot, 'skill'), {recursive: true});
  fs.writeFileSync(path.join(scopeRoot, 'skill/SKILL.md'), '---\nname: review\ndescription: Review\n---\nRead only.\n');
  fs.writeFileSync(path.join(scopeRoot, 'agent-kit.yaml'), stringify({schemaVersion: 1, kit: {id: 'auto-fixture'}, assets: {skills: [{id: 'review', scope: 'global', source: 'skill', definition: {schemaVersion: 1, format: 'agent-skills'}}]}}));
  const service = createManifestDeploymentService({homeDir: f.homeDir, definitionsDir: f.definitionsDir, binaryObserver: f.options.binaryObserver});
  const input = {scopeRoot, targetRoot: f.homeDir, scope: 'global', clientId: 'antigravity', surface: 'cli'};
  const plan = service.plan(input); assert.equal(plan.automatic, true, JSON.stringify(plan.blocked));
  assert.equal(plan.targetProfile.clientVersion, '1.5.99'); assert.equal(plan.targetProfile.versionSource, 'binary-sha256');
  const applied = service.apply({planId: plan.planId}); assert.ok(applied.transactionId);
  const before = fs.readFileSync(path.join(f.store.root, 'state.json'));
  await createClientCompatibilityService(f.options).reconcile(f.input);
  assert.equal(f.calls(), 1); assert.deepEqual(fs.readFileSync(path.join(f.store.root, 'state.json')), before);
  for (const patch of [{surface: 'desktop'}, {assetKind: 'mcp'}, {scope: 'project'}, {arch: 'unknown'}, {clientVersion: '1.5.100'}]) {
    const definition = loadClientDefinitions({definitionsDir: f.definitionsDir, homeDir: f.homeDir}).get('antigravity');
    assert.equal(resolveClientCapability(definition, {...query, ...patch}).eligible, false);
  }
});

test('partial verification activates only passing features and retries failures with backoff and changed login metadata', async t => {
  const f = fixture(t); f.service.initialize();
  f.setRunner(async input => {
    const report = f.publicReport(input.job, input.recipe);
    if (input.recipe.scope === 'project') {report.complete = false; report.clients[0].stages.applied.verification.modelBehavior.checks.responseMatched = 'failed'; report.clients[0].stages.applied.diagnostics.authenticationRequired = true;}
    fs.writeFileSync(input.output, JSON.stringify(report), {mode: 0o600}); return {code: report.complete ? 0 : 2};
  });
  const input = {...f.input, capabilityIds: ['skills-global', 'skills-project']};
  await f.service.reconcile(input); assert.equal(f.calls(), 2); assert.equal(f.resolve().eligible, true);
  assert.deepEqual(Object.values(f.store.jobs()).map(job => job.status).sort(), ['passed', 'waiting-auth']);
  await f.service.reconcile(input); assert.equal(f.calls(), 2);
  f.advance(900001); await f.service.reconcile(input); assert.equal(f.calls(), 3);
  const auth = path.join(f.homeDir, '.gemini/antigravity-cli/antigravity-oauth-token'); fs.mkdirSync(path.dirname(auth), {recursive: true}); fs.writeFileSync(auth, 'synthetic login metadata');
  await f.service.reconcile(input); assert.equal(f.calls(), 4);
});

test('changed binaries or policy never reuse a previous activation', async t => {
  const f = fixture(t); f.service.initialize(); await f.service.reconcile(f.input); assert.equal(f.resolve().eligible, true);
  f.changeBinary();
  assert.equal(f.service.status().clients.find(client => client.clientId === 'antigravity').features[0].status, 'pending');
  await f.service.reconcile(f.input); assert.equal(f.calls(), 2);
  const policyFile = path.join(f.definitionsDir, 'compatibility/recipes.json'), policy = JSON.parse(fs.readFileSync(policyFile)); policy.revision += '-new'; fs.writeFileSync(policyFile, JSON.stringify(policy));
  assert.equal(f.resolve().eligible, false);
  await f.service.reconcile(f.input); assert.equal(f.calls(), 3); assert.equal(f.resolve().eligible, true);
});

test('update during verification and incomplete restoration cannot activate a build', async t => {
  const f = fixture(t); f.service.initialize();
  f.setRunner(async input => {fs.writeFileSync(input.output, JSON.stringify(f.publicReport(input.job, input.recipe)), {mode: 0o600}); f.changeBinary(); return {code: 0};});
  await f.service.reconcile(f.input); assert.equal(f.resolve().eligible, false);
  assert.equal(Object.values(f.store.jobs())[0].reason, 'CLIENT_BINARY_CHANGED');
  f.setRunner(async input => {input.onSpawn(process.pid); const report = f.publicReport(input.job, input.recipe); report.clients[0].cleanupVerified = false; fs.writeFileSync(input.output, JSON.stringify(report), {mode: 0o600}); return {code: 2};});
  await f.service.reconcile(f.input); assert.ok(Object.values(f.store.jobs()).some(job => job.status === 'recovery-required'));
  const count = f.calls(); await f.service.reconcile(f.input); assert.equal(f.calls(), count); assert.equal(f.resolve().eligible, false);
});

test('duplicate coordinators serialize verification and completed orphan results are adopted without another model request', async t => {
  const f = fixture(t); f.service.initialize();
  let release; const pause = new Promise(resolve => {release = resolve;}); let started;
  const ready = new Promise(resolve => {started = resolve;});
  f.setRunner(async input => {started(); await pause; fs.writeFileSync(input.output, JSON.stringify(f.publicReport(input.job, input.recipe)), {mode: 0o600}); return {code: 0};});
  const first = f.service.reconcile(f.input); await ready;
  const second = await createClientCompatibilityService(f.options).reconcile(f.input); assert.equal(second.busy, true);
  release(); await first; assert.equal(f.calls(), 1);
  const jobs = f.store.jobs(), key = Object.keys(jobs)[0]; jobs[key].status = 'running'; delete jobs[key].activation; jobs[key].workerPid = 2147483000; f.store.save(jobs);
  await createClientCompatibilityService(f.options).reconcile(f.input); assert.equal(f.calls(), 1); assert.equal(f.resolve().eligible, true);
});

test('tampered state and symlinked state directories fail closed without touching their targets', async t => {
  const f = fixture(t); f.service.initialize(); await f.service.reconcile(f.input);
  const file = path.join(f.store.root, 'state.json'), value = JSON.parse(fs.readFileSync(file));
  Object.values(value.payload.jobs)[0].activation.version = '9.9.9'; fs.writeFileSync(file, JSON.stringify(value));
  assert.throws(() => f.store.jobs(), {code: 'COMPATIBILITY_STATE_INVALID'}); assert.equal(f.resolve().eligible, false);
  fs.rmSync(f.store.root, {recursive: true}); const external = path.join(f.root, 'external'); fs.mkdirSync(external); fs.symlinkSync(external, f.store.root);
  assert.throws(() => f.service.initialize(), {code: 'COMPATIBILITY_PATH_UNSAFE'}); assert.deepEqual(fs.readdirSync(external), []);
});

test('evidence grading rejects lying layer summaries, missing stages, copied credentials and wrong executable hashes', t => {
  const f = fixture(t), recipe = readCompatibilityPolicy({definitionsDir: f.definitionsDir, resourceRoot}).recipes[0];
  const job = {clientId: 'antigravity', version: '1.5.99', binarySha256: 'f'.repeat(64), platform: evidence.platform, arch: evidence.arch, policyDigest: 'd'.repeat(64)};
  assert.equal(gradeCompatibilityReport(f.publicReport(job, recipe), job, recipe).cleanupVerified, true);
  for (const mutate of [report => {delete report.clients[0].stages.updated;}, report => {report.isolation.credentialsCopied = true;},
    report => {report.clients[0].stages.applied.verification.execution.checks.binaryUnchanged = 'failed';},
    report => {report.clients[0].stages.applied.binarySha256After = '0'.repeat(64);},
    report => {report.clients[0].stages.applied.verification.nativeRecognition.checks.supportingFileRead = 'not-observed';}]) {
    const report = f.publicReport(job, recipe); mutate(report); assert.throws(() => gradeCompatibilityReport(report, job, recipe));
  }
});

test('the watcher discovers subsequent builds and activates them without an explicit check request', async t => {
  const f = fixture(t); f.service.initialize();
  const stop = f.service.watch({intervalMs: 15}); t.after(stop);
  const wait = async predicate => {const deadline = Date.now() + 3000; while (!predicate()) {assert.ok(Date.now() < deadline); await new Promise(resolve => setTimeout(resolve, 5));}};
  await wait(() => f.resolve().eligible); assert.ok(f.calls() >= 1);
  f.changeBinary();
  await wait(() => Object.values(f.store.jobs()).some(job => job.binarySha256 === 'a'.repeat(64) && job.status === 'passed'));
  stop(); assert.ok(f.calls() >= 2);
});

test('activation changes invalidate reviewed and saved deployment plans', async t => {
  const f = fixture(t); f.service.initialize(); await f.service.reconcile(f.input);
  const scopeRoot = path.join(f.root, 'kit/global'); fs.mkdirSync(path.join(scopeRoot, 'skill'), {recursive: true});
  fs.writeFileSync(path.join(scopeRoot, 'skill/SKILL.md'), '---\nname: review\ndescription: Review\n---\nReview.\n');
  fs.writeFileSync(path.join(scopeRoot, 'agent-kit.yaml'), stringify({schemaVersion: 1, kit: {id: 'plan-invalidation'}, assets: {skills: [{id: 'review', source: 'skill', scope: 'global', definition: {schemaVersion: 1, format: 'agent-skills'}}]}}));
  const service = createManifestDeploymentService({homeDir: f.homeDir, definitionsDir: f.definitionsDir, binaryObserver: f.options.binaryObserver});
  const input = {scopeRoot, targetRoot: f.homeDir, scope: 'global', clientId: 'antigravity', surface: 'cli'};
  const plan = service.plan(input), savedPlan = service.plan(input), saved = service.savePlan({planId: savedPlan.planId});
  const jobs = f.store.jobs(); for (const job of Object.values(jobs)) {job.status = 'failed'; delete job.activation;} f.store.save(jobs);
  assert.throws(() => service.apply({planId: plan.planId}), {code: 'STALE_DEPLOYMENT_PLAN'});
  assert.throws(() => service.resumeSavedPlan({planId: saved.planId, digest: saved.digest}), {code: 'STALE_SAVED_PLAN'});
});

test('disabled automatic checks retain validated records and never invoke a worker', async t => {
  const f = fixture(t); f.service.initialize(); f.service.setEnabled(false);
  await f.service.ensure(f.input); assert.equal(f.calls(), 0); assert.equal(f.service.status().enabled, false);
  f.service.initialize(); assert.equal(f.service.status().enabled, false);
});

test('a verifier blocked before any deployment does not quarantine unrelated automatic checks', async t => {
  const f = fixture(t); f.service.initialize();
  f.setRunner(async input => {
    input.onSpawn(process.pid); const report = f.publicReport(input.job, input.recipe);
    report.complete = false; report.clients[0].cleanupVerified = false; report.clients[0].preflight.automatic = false; report.clients[0].stages = {};
    fs.writeFileSync(input.output, JSON.stringify(report), {mode: 0o600}); return {code: 2};
  });
  await f.service.reconcile(f.input);
  assert.equal(Object.values(f.store.jobs())[0].status, 'failed'); assert.equal(f.resolve().eligible, false);
});

test('creating an initially absent home does not change an empty compatibility context or initialize state', t => {
  const f = fixture(t), homeDir = path.join(f.root, 'not-created-yet');
  const before = automaticCompatibilityContext({definitionsDir: f.definitionsDir, homeDir});
  assert.equal(fs.existsSync(homeDir), false); fs.mkdirSync(homeDir);
  assert.equal(automaticCompatibilityContext({definitionsDir: f.definitionsDir, homeDir}), before);
  assert.equal(fs.existsSync(path.join(homeDir, '.agents-kit')), false);
});
