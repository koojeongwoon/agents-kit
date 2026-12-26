import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {loadManifestFile} from '../infrastructure/manifest-loader.js';
import {FileTransaction} from '../infrastructure/file-transaction.js';
import {domainError} from '../domain/errors.js';
import {isWithinRoot} from '../security-boundary.js';
import {managementSkillRegistrations} from '../domain/management-skill-registration.js';

const OWNER = 'agents-kit-management-skill';
const RECEIPT = '.agent-kit-owned.json';
const FILES = ['SKILL.md', 'scripts/agent-kit.mjs', 'installation.json'];
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const stat = file => {try {return fs.lstatSync(file);} catch (error) {if (error.code === 'ENOENT') return null; throw error;}};
const fail = code => {throw domainError(code, 'The global Agent Kit management skill was preserved; resolve its installation before retrying.');};

export function createManagementSkillService({homeDir, resourceRoot, cliPath, clock = () => Date.now(), onPhase = () => {}}) {
  const home = fs.realpathSync(homeDir), registrations = managementSkillRegistrations(home);
  // Keep target for callers of the original single-location interface.
  const target = registrations[0].target;
  const stateRoot = path.join(home, '.agents-kit/management-skill');
  const plans = new Map();
  function parents(file, create = false, created = []) {
    if (!isWithinRoot(file, home)) fail('MANAGEMENT_SKILL_PATH_UNSAFE');
    let current = home;
    for (const part of path.relative(home, file).split(path.sep).filter(Boolean)) {
      current = path.join(current, part);
      if (!stat(current) && create) {fs.mkdirSync(current, {mode: 0o700}); created.push(current);}
      const entry = stat(current);
      if (entry && (!entry.isDirectory() || entry.isSymbolicLink())) fail('MANAGEMENT_SKILL_PATH_UNSAFE');
    }
  }
  function read(file) {
    parents(path.dirname(file));
    const entry = stat(file);
    if (!entry?.isFile() || entry.isSymbolicLink() || entry.nlink !== 1 || entry.size > 1024 * 1024) fail('MANAGEMENT_SKILL_PATH_UNSAFE');
    return {bytes: fs.readFileSync(file), mode: entry.mode & 0o777};
  }
  function observe(target) {
    parents(path.dirname(target));
    const entry = stat(target);
    if (!entry) return {exists: false, fingerprint: 'absent', files: []};
    if (!entry.isDirectory() || entry.isSymbolicLink()) fail('MANAGEMENT_SKILL_PATH_UNSAFE');
    if (!stat(path.join(target, RECEIPT))) fail('MANAGEMENT_SKILL_OWNERSHIP_REQUIRED');
    const receiptFile = read(path.join(target, RECEIPT));
    let receipt; try {receipt = JSON.parse(receiptFile.bytes);} catch {fail('MANAGEMENT_SKILL_OWNERSHIP_REQUIRED');}
    if (receipt.owner !== OWNER || receipt.schemaVersion !== 1 || !Array.isArray(receipt.files)
      || receipt.files.length !== FILES.length || new Set(receipt.files.map(file => file.path)).size !== FILES.length
      || receipt.files.some(file => !FILES.includes(file.path) || !/^[a-f0-9]{64}$/.test(file.sha256))) fail('MANAGEMENT_SKILL_OWNERSHIP_REQUIRED');
    const files = receipt.files.map(file => {
      const current = read(path.join(target, file.path));
      if (hash(current.bytes) !== file.sha256 || current.mode !== file.mode) fail('MANAGEMENT_SKILL_MODIFIED');
      return {path: file.path, ...current};
    });
    return {exists: true, files: [...files, {path: RECEIPT, ...receiptFile}],
      fingerprint: hash(JSON.stringify({dev: entry.dev, ino: entry.ino, receipt: hash(receiptFile.bytes)}))};
  }
  function desired() {
    const loaded = loadManifestFile({scopeRoot: resourceRoot, manifestPath: path.join(resourceRoot, 'agent-kit-management.yaml'), resolveSources: false});
    const assets = Object.values(loaded.manifest.assets).flat(), asset = assets[0];
    if (assets.length !== 1 || asset.id !== 'agent-kit' || asset.kind !== 'skills' || asset.scope.type !== 'global' || asset.source !== 'skills/agent-kit') fail('INVALID_MANAGEMENT_SKILL_MANIFEST');
    if (registrations.some(registration => isWithinRoot(path.resolve(resourceRoot), registration.target)
      || isWithinRoot(path.resolve(cliPath), registration.target)) || !fs.statSync(cliPath).isFile()) fail('MANAGEMENT_SKILL_RUNTIME_UNAVAILABLE');
    const source = path.join(resourceRoot, asset.source);
    const files = FILES.map(relative => ({path: relative, mode: 0o644, bytes: relative === 'installation.json'
      ? Buffer.from(`${JSON.stringify({schemaVersion: 1, cliPath: path.resolve(cliPath)}, null, 2)}\n`)
      : fs.readFileSync(path.join(source, relative))}));
    const receipt = {schemaVersion: 1, owner: OWNER, assetId: asset.id, kitId: loaded.manifest.kit.id,
      files: files.map(file => ({path: file.path, sha256: hash(file.bytes), mode: file.mode}))};
    return [...files, {path: RECEIPT, mode: 0o600, bytes: Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`)}];
  }
  const fingerprint = files => hash(JSON.stringify(files.map(file => [file.path, file.mode, hash(file.bytes)])));
  const service = {
    target,
    status() {
      const entries = registrations.map(registration => {
        try {
          const current = observe(registration.target);
          if (!current.exists) return {...registration, status: 'not-installed'};
          const installation = JSON.parse(current.files.find(file => file.path === 'installation.json').bytes);
          const available = typeof installation.cliPath === 'string' && stat(installation.cliPath)?.isFile();
          return {...registration, status: available ? 'installed' : 'runtime-unavailable', cliPath: installation.cliPath};
        } catch (error) {return {...registration, status: 'blocked', code: error.code || 'MANAGEMENT_SKILL_UNAVAILABLE'};}
      });
      const blocked = entries.find(entry => entry.status === 'blocked');
      const status = blocked ? 'blocked' : entries.some(entry => entry.status === 'runtime-unavailable') ? 'runtime-unavailable'
        : entries.every(entry => entry.status === 'installed') ? 'installed'
          : entries.every(entry => entry.status === 'not-installed') ? 'not-installed' : 'partial';
      return {schemaVersion: 1, status, target, clientSelectionRequired: false, registrations: entries,
        ...(blocked ? {code: blocked.code} : {}), ...(entries[0].cliPath ? {cliPath: entries[0].cliPath} : {}), discoveryState: 'unverified'};
    },
    plan() {
      parents(stateRoot);
      const files = desired();
      const entries = registrations.map(registration => {
        const current = observe(registration.target);
        return {...registration, current, unchanged: current.exists && fingerprint(current.files) === fingerprint(files)};
      });
      const planId = crypto.randomUUID(), expires = clock() + 300000;
      plans.set(planId, {entries, files, expires});
      return {schemaVersion: 1, kind: 'management-skill-install', planId, automatic: true, expiresAt: new Date(expires).toISOString(),
        target, clientSelectionRequired: false, registrations,
        operations: entries.flatMap(entry => files.map(file => ({operation: entry.unchanged ? 'SKIP' : entry.current.exists ? 'UPDATE' : 'CREATE',
          registrationId: entry.id, target: path.join(entry.target, file.path), path: file.path})))};
    },
    apply({planId}) {
      const plan = plans.get(planId); plans.delete(planId);
      if (!plan || plan.expires < clock()) fail('DEPLOYMENT_PLAN_EXPIRED');
      const assertCurrent = () => {
        for (const entry of plan.entries) if (observe(entry.target).fingerprint !== entry.current.fingerprint) fail('STALE_MANAGEMENT_SKILL_PLAN');
      };
      assertCurrent();
      if (fingerprint(desired()) !== fingerprint(plan.files)) fail('STALE_MANAGEMENT_SKILL_PLAN');
      if (plan.entries.every(entry => entry.unchanged)) return {...service.status(), unchanged: true};
      const created = [], transaction = new FileTransaction();
      let lock, lockIdentity, backup;
      try {
        parents(stateRoot, true, created);
        lock = fs.openSync(path.join(stateRoot, 'install.lock'), 'wx', 0o600);
        lockIdentity = fs.fstatSync(lock);
        fs.writeFileSync(lock, JSON.stringify({pid: process.pid, planId}));
        const assertLock = () => {
          const current = stat(path.join(stateRoot, 'install.lock'));
          if (!current?.isFile() || current.dev !== lockIdentity.dev || current.ino !== lockIdentity.ino) fail('MANAGEMENT_SKILL_LOCK_CHANGED');
        };
        assertCurrent();
        if (plan.entries.some(entry => entry.current.exists && !entry.unchanged)) {
          const backups = path.join(stateRoot, 'backups'); parents(backups, true, created);
          backup = path.join(backups, planId); fs.mkdirSync(backup, {mode: 0o700});
          for (const entry of plan.entries.filter(entry => entry.current.exists && !entry.unchanged)) {
            const destination = entry.id === registrations[0].id ? backup : path.join(backup, 'registrations', entry.id);
            for (const file of entry.current.files) {
              parents(path.dirname(path.join(destination, file.path)), true, created);
              fs.writeFileSync(path.join(destination, file.path), file.bytes, {flag: 'wx', mode: file.mode});
            }
          }
        }
        onPhase('backup'); assertLock();
        assertCurrent();
        for (const entry of plan.entries.filter(entry => !entry.unchanged)) {
          if (!entry.current.exists) {
            parents(path.dirname(entry.target), true, created);
            fs.mkdirSync(entry.target, {mode: 0o755}); created.push(entry.target);
          }
          for (const file of plan.files) {
            assertLock(); parents(path.dirname(path.join(entry.target, file.path)), true, created);
            if (entry.current.exists) {
              const before = entry.current.files.find(previous => previous.path === file.path), current = read(path.join(entry.target, file.path));
              if (!before || hash(current.bytes) !== hash(before.bytes) || current.mode !== before.mode) fail('MANAGEMENT_SKILL_MODIFIED');
            }
            transaction.write(path.join(entry.target, file.path), file.bytes, {mode: file.mode, exclusiveTarget: !entry.current.exists});
            onPhase('file', file.path, entry.target);
          }
        }
        assertLock();
        for (const entry of plan.entries) observe(entry.target);
        transaction.commit();
        return {...service.status(), unchanged: false, ...(backup ? {backup} : {})};
      } catch (error) {transaction.rollback(); throw error;}
      finally {
        if (lock !== undefined) {
          fs.closeSync(lock);
          const current = stat(path.join(stateRoot, 'install.lock'));
          if (current?.dev === lockIdentity.dev && current.ino === lockIdentity.ino) fs.unlinkSync(path.join(stateRoot, 'install.lock'));
        }
        for (const directory of created.reverse()) {try {fs.rmdirSync(directory);} catch {/* Preserve populated directories. */}}
      }
    },
    install() {return service.apply({planId: service.plan().planId});}
  };
  return Object.freeze(service);
}
