import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {parse} from 'yaml';
import {CompatibilityStore} from '../infrastructure/compatibility-store.js';
import {readCompatibilityPolicy, clientCompatibilityPolicyDigest, compatibilityResourceRoot} from '../infrastructure/compatibility-policy.js';
import {loadClientDefinitions} from '../infrastructure/client-definition-loader.js';
import {observeClientBinary} from '../infrastructure/client-binary-observer.js';
import {pinCompatibilityBinary, runCompatibilityVerifier} from '../infrastructure/compatibility-verifier.js';
import {compatibilityDigest, compatibilityIdentity, gradeCompatibilityReport} from '../domain/client-compatibility.js';

export function createClientCompatibilityService({homeDir, definitionsDir, resourceRoot = compatibilityResourceRoot(),
  binaryObserver = observeClientBinary, runner = runCompatibilityVerifier, pinBinary = pinCompatibilityBinary,
  clock = () => Date.now(), maxAttempts = 3} = {}) {
  const store = new CompatibilityStore({homeDir});
  let running, lastError;
  const policy = () => readCompatibilityPolicy({definitionsDir, resourceRoot});
  const definition = id => parse(fs.readFileSync(path.join(definitionsDir, `${id}.yaml`), 'utf8'));
  const allowed = () => process.env.AGENTS_KIT_COMPATIBILITY_AUTO !== '0' && store.enabled();
  const iso = () => new Date(clock()).toISOString();
  const profileFor = (definitions, id) => definitions.get(id)?.surfaces?.find(surface => surface.id === 'cli');
  function authenticationStamp(clientId) {
    const files = clientId === 'codex' ? ['.codex/auth.json'] : ['.gemini/antigravity-cli/antigravity-oauth-token'];
    return files.map(file => {try {const entry = fs.statSync(path.join(homeDir, file)); return `${entry.ino}:${entry.mtimeMs}:${entry.size}`;} catch {return 'absent';}}).join('|');
  }
  function readReport(job) {
    if (!job.output || path.dirname(job.output) !== path.join(store.root, 'attempts', job.attemptId)) return null;
    const bytes = store.read(job.output, {optional: true});
    return bytes ? JSON.parse(bytes) : null;
  }
  function finish(jobs, key, job, recipe, report, current, currentPolicy, result) {
    job.completedAt = iso(); job.authStamp = authenticationStamp(job.clientId);
    const cleanup = report?.clients?.[0]?.cleanupVerified === true;
    const preflight = report?.clients?.[0]?.preflight;
    const stoppedBeforeMutation = ['global-skills', 'project-basic', 'global-instructions', 'agents'].includes(recipe.verifier)
      && preflight?.automatic === false && Object.keys(report.clients[0].stages || {}).length === 0;
    try {
      if (current?.sha256 !== job.binarySha256 || current?.binaryPath !== job.sourceBinary
        || clientCompatibilityPolicyDigest(currentPolicy, definition(job.clientId)) !== job.policyDigest) throw Object.assign(new Error(), {code: 'CLIENT_BINARY_CHANGED'});
      if (result?.code !== 0) throw Object.assign(new Error(), {code: result?.reason || 'COMPATIBILITY_VERIFICATION_FAILED'});
      job.activation = gradeCompatibilityReport(report, job, recipe);
      job.status = 'passed'; job.reason = 'COMPATIBILITY_VERIFIED'; delete job.nextRetryAt;
    } catch (error) {
      delete job.activation;
      const needsLogin = Object.values(report?.clients?.[0]?.stages || {}).some(stage => stage.diagnostics?.authenticationRequired);
      job.status = cleanup || stoppedBeforeMutation || !job.workerPid ? needsLogin ? 'waiting-auth' : 'failed' : 'recovery-required';
      job.reason = /^[A-Z_]+$/.test(error.code || '') ? error.code : 'COMPATIBILITY_EVIDENCE_INCOMPLETE';
      if (needsLogin) job.reason = 'COMPATIBILITY_AUTH_REQUIRED';
      job.nextRetryAt = new Date(clock() + Math.min(86400000, 900000 * 4 ** Math.max(0, job.attempts - 1))).toISOString();
    }
    jobs[key] = job; store.save(jobs);
  }
  async function check({clientIds, capabilityIds, limit = Infinity, verifyKnown = false} = {}) {
    if (!allowed()) return status();
    return store.lease(async updateLease => {
      const activePolicy = policy();
      if (!activePolicy) return status();
      const definitions = loadClientDefinitions({definitionsDir}), jobs = store.jobs();
      let attempts = 0;
      // A completed orphan worker can be adopted; unobserved cleanup cannot be guessed.
      for (const [key, job] of Object.entries(jobs).filter(([, job]) => job.status === 'running')) {
        const recipe = activePolicy.recipes.find(recipe => recipe.id === job.recipeId);
        if (!recipe) continue;
        const report = readReport(job), current = binaryObserver(profileFor(definitions, job.clientId));
        finish(jobs, key, job, recipe, report, current, activePolicy, {code: report?.complete ? 0 : 1, reason: 'COMPATIBILITY_WORKER_INTERRUPTED'});
      }
      if (Object.values(jobs).some(job => job.status === 'recovery-required')) return status();
      for (const clientId of activePolicy.clients.filter(id => !clientIds || clientIds.includes(id))) {
        const profile = profileFor(definitions, clientId);
        if (!profile) continue;
        const observed = binaryObserver(profile);
        if (!observed) continue;
        const digest = clientCompatibilityPolicyDigest(activePolicy, definition(clientId));
        let pinned;
        for (const recipe of activePolicy.recipes.filter(recipe => !capabilityIds || capabilityIds.includes(recipe.capabilityId))) {
          if (!allowed()) return status();
          if (attempts >= limit) return status();
          const capability = profile.capabilities.find(capability => capability.id === recipe.capabilityId);
          if (!capability || !['stable', 'version-dependent'].includes(capability.status) || capability.strategy === 'manual') continue;
          const seed = profile.runtimeEvidence.find(record => record.capabilityId === recipe.capabilityId && record.binarySha256 === observed.sha256
            && record.platform === process.platform && record.arch === process.arch && (!record.resourceProfile || record.resourceProfile === recipe.resourceProfile)
            && (record.strategy || capability.strategy) === (recipe.strategy || capability.strategy));
          if (seed && !verifyKnown) continue;
          const key = compatibilityIdentity({clientId, binarySha256: observed.sha256, recipeId: recipe.id, policyDigest: digest, platform: process.platform, arch: process.arch});
          const previous = jobs[key];
          if (previous?.status === 'passed') continue;
          const authChanged = previous?.status === 'waiting-auth' && previous.authStamp !== authenticationStamp(clientId);
          if (previous && !authChanged && (previous.attempts >= maxAttempts || Date.parse(previous.nextRetryAt) > clock())) continue;
          pinned ||= await pinBinary({store, observed, command: profile.detection.commands[0]});
          const attemptId = crypto.randomUUID(), directory = path.join(store.root, 'attempts', attemptId);
          store.parents(directory, true);
          const job = {clientId, recipeId: recipe.id, capabilityId: recipe.capabilityId, version: pinned.version, binarySha256: observed.sha256,
            sourceBinary: observed.binaryPath, policyDigest: digest, platform: process.platform, arch: process.arch,
            status: 'running', attempts: authChanged ? 1 : (previous?.attempts || 0) + 1, startedAt: iso(), attemptId, output: path.join(directory, 'report.json')};
          jobs[key] = job; store.save(jobs); attempts++;
          let result;
          try {result = await runner({recipe, job, binary: pinned.binary, output: job.output, resourceRoot, homeDir,
            onSpawn: pid => {job.workerPid = pid; store.save(jobs); updateLease(pid);}});}
          catch (error) {result = {code: null, reason: /^[A-Z_]+$/.test(error.code || '') ? error.code : 'COMPATIBILITY_VERIFICATION_FAILED'};}
          let report; try {report = readReport(job);} catch {}
          finish(jobs, key, job, recipe, report, binaryObserver(profile), policy(), result);
          if (job.status === 'recovery-required') return status();
        }
      }
      return status();
    });
  }
  function status() {
    try {
      const activePolicy = policy(), enabled = store.enabled(), jobs = store.jobs();
      const definitions = loadClientDefinitions({definitionsDir});
      const clients = (activePolicy?.clients || []).map(clientId => {
        const profile = profileFor(definitions, clientId), observed = profile && binaryObserver(profile);
        const digest = clientCompatibilityPolicyDigest(activePolicy, definition(clientId));
        const currentJobs = Object.values(jobs).filter(job => job.clientId === clientId && job.binarySha256 === observed?.sha256 && job.policyDigest === digest);
        return {clientId, installed: Boolean(observed), version: currentJobs[0]?.version || profile?.runtimeEvidence.find(record => record.binarySha256 === observed?.sha256)?.version || null,
          features: (activePolicy?.recipes || []).map(recipe => {
            const job = currentJobs.find(job => job.recipeId === recipe.id);
            const shipped = profile?.runtimeEvidence.some(record => record.capabilityId === recipe.capabilityId && record.binarySha256 === observed?.sha256 && record.platform === process.platform && record.arch === process.arch
              && (!record.resourceProfile || record.resourceProfile === recipe.resourceProfile));
            return {capabilityId: recipe.capabilityId, recipeId: recipe.id, status: job?.status || (shipped ? 'supported' : observed ? 'pending' : 'not-installed'),
              ...(job ? {reason: job.reason, attempts: job.attempts, nextRetryAt: job.nextRetryAt, completedAt: job.completedAt} : {})};
          })};
      });
      const accepted = Object.entries(jobs).filter(([, job]) => job.status === 'passed').map(([key, job]) => ({key, activation: job.activation}));
      const builds = clients.map(client => {const profile = profileFor(definitions, client.clientId); return {clientId: client.clientId, observed: profile ? binaryObserver(profile)?.sha256 : null};});
      return {schemaVersion: 1, enabled, automatic: true, checking: Boolean(running), clients, ...(lastError ? {code: lastError} : {}), revision: compatibilityDigest({accepted, builds, policy: activePolicy?.digest})};
    } catch (error) {return {schemaVersion: 1, enabled: false, automatic: true, checking: false, clients: [], revision: 'unavailable', code: error.code || 'COMPATIBILITY_STATE_INVALID'};}
  }
  const service = {initialize: () => store.initialize(), setEnabled: enabled => store.setEnabled(enabled), status,
    reconcile(input) {
      if (running) return input?.capabilityIds ? running.then(() => service.reconcile(input)) : running;
      lastError = undefined;
      running = check(input).catch(error => {lastError = error.code || 'COMPATIBILITY_UNAVAILABLE'; return status();}).finally(() => {running = undefined;});
      return running;
    },
    async ensure(input) {
      const deadline = clock() + 15 * 60 * 1000;
      let result;
      do {
        result = await service.reconcile(input);
        if (!result?.busy) return result;
        await new Promise(resolve => setTimeout(resolve, 1000));
      } while (clock() < deadline);
      return {...status(), code: 'COMPATIBILITY_BUSY'};
    },
    watch({intervalMs = 60000} = {}) {
      const tick = () => {void service.reconcile({limit: 1});};
      tick(); const timer = setInterval(tick, intervalMs); timer.unref(); return () => clearInterval(timer);
    }
  };
  return Object.freeze(service);
}
