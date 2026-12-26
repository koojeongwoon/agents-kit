import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {FileTransaction} from './file-transaction.js';
import {compatibilityFailure} from '../domain/client-compatibility.js';

export class CompatibilityStore {
  constructor({homeDir}) {this.home = fs.realpathSync(homeDir); this.root = path.join(this.home, '.agents-kit/compatibility');}
  parents(directory, create = false) {
    const relative = path.relative(this.home, directory);
    if (relative.startsWith('..') || path.isAbsolute(relative)) compatibilityFailure('COMPATIBILITY_PATH_UNSAFE');
    let current = this.home;
    for (const part of relative.split(path.sep).filter(Boolean)) {
      current = path.join(current, part);
      let entry; try {entry = fs.lstatSync(current);} catch (error) {if (error.code !== 'ENOENT') throw error;}
      if (!entry && create) {fs.mkdirSync(current, {mode: 0o700}); entry = fs.lstatSync(current);}
      if (entry && (!entry.isDirectory() || entry.isSymbolicLink())) compatibilityFailure('COMPATIBILITY_PATH_UNSAFE');
    }
  }
  read(file, {optional = false, max = 4 * 1024 * 1024} = {}) {
    this.parents(path.dirname(file));
    let entry; try {entry = fs.lstatSync(file);} catch (error) {if (optional && error.code === 'ENOENT') return null; throw error;}
    if (!entry.isFile() || entry.isSymbolicLink() || entry.nlink !== 1 || entry.size > max || process.platform !== 'win32' && entry.mode & 0o077
      || typeof process.getuid === 'function' && entry.uid !== process.getuid()) compatibilityFailure('COMPATIBILITY_PATH_UNSAFE');
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      const opened = fs.fstatSync(fd);
      if (opened.ino !== entry.ino || opened.dev !== entry.dev || opened.size !== entry.size) compatibilityFailure('COMPATIBILITY_PATH_UNSAFE');
      const bytes = fs.readFileSync(fd), after = fs.lstatSync(file);
      if (after.ino !== opened.ino || after.dev !== opened.dev || after.isSymbolicLink() || after.mtimeMs !== opened.mtimeMs || after.size !== opened.size) compatibilityFailure('COMPATIBILITY_PATH_UNSAFE');
      return bytes;
    } finally {fs.closeSync(fd);}
  }
  write(file, value, exclusive = false) {
    this.parents(path.dirname(file), true);
    this.read(file, {optional: true});
    const transaction = new FileTransaction();
    try {transaction.write(file, value, {mode: 0o600, exclusiveTarget: exclusive}); transaction.commit();}
    catch (error) {transaction.rollback(); throw error;}
  }
  initialize() {
    this.parents(this.root, true);
    const key = path.join(this.root, 'integrity.key');
    if (!this.read(key, {optional: true})) {
      if (this.read(path.join(this.root, 'state.json'), {optional: true})) compatibilityFailure('COMPATIBILITY_STATE_INVALID');
      try {this.write(key, crypto.randomBytes(32), true);} catch (error) {if (error.code !== 'EEXIST') throw error; this.read(key);}
    }
    const file = path.join(this.root, 'config.json');
    if (!this.read(file, {optional: true})) {
      try {this.write(file, JSON.stringify({schemaVersion: 1, owner: 'agents-kit-compatibility', enabled: true}), true);} catch (error) {if (error.code !== 'EEXIST') throw error;}
    }
    return this.enabled();
  }
  enabled() {
    const bytes = this.read(path.join(this.root, 'config.json'), {optional: true});
    if (!bytes) return false;
    const value = JSON.parse(bytes);
    if (value.schemaVersion !== 1 || value.owner !== 'agents-kit-compatibility' || typeof value.enabled !== 'boolean') compatibilityFailure('COMPATIBILITY_STATE_INVALID');
    return value.enabled;
  }
  setEnabled(enabled) {
    if (typeof enabled !== 'boolean') compatibilityFailure('COMPATIBILITY_STATE_INVALID');
    this.initialize();
    this.write(path.join(this.root, 'config.json'), JSON.stringify({schemaVersion: 1, owner: 'agents-kit-compatibility', enabled}));
  }
  signature(payload) {
    const key = this.read(path.join(this.root, 'integrity.key'), {max: 32});
    if (key.length !== 32) compatibilityFailure('COMPATIBILITY_STATE_INVALID');
    return crypto.createHmac('sha256', key).update(JSON.stringify(payload)).digest('hex');
  }
  jobs() {
    const bytes = this.read(path.join(this.root, 'state.json'), {optional: true});
    if (!bytes) return {};
    const value = JSON.parse(bytes), expected = this.signature(value.payload);
    if (value.schemaVersion !== 1 || !/^[a-f0-9]{64}$/.test(value.signature || '')
      || !crypto.timingSafeEqual(Buffer.from(value.signature, 'hex'), Buffer.from(expected, 'hex'))
      || !value.payload?.jobs || typeof value.payload.jobs !== 'object' || Array.isArray(value.payload.jobs)
      || Object.keys(value.payload.jobs).some(key => !/^[a-f0-9]{64}$/.test(key))) compatibilityFailure('COMPATIBILITY_STATE_INVALID');
    return value.payload.jobs;
  }
  save(jobs) {
    const payload = {jobs};
    this.write(path.join(this.root, 'state.json'), JSON.stringify({schemaVersion: 1, payload, signature: this.signature(payload)}));
  }
  async lease(action) {
    this.parents(this.root, true);
    const file = path.join(this.root, 'worker.lock');
    const alive = pid => {if (!Number.isInteger(pid) || pid <= 0) return false; try {process.kill(pid, 0); return true;} catch (error) {return error.code !== 'ESRCH';}};
    let fd;
    try {fd = fs.openSync(file, 'wx', 0o600);} catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const previous = JSON.parse(this.read(file));
      if (alive(previous.pid) || alive(previous.workerPid)) return {busy: true};
      const identity = fs.lstatSync(file), checked = this.read(file);
      if (JSON.stringify(previous) !== checked.toString()) compatibilityFailure('COMPATIBILITY_LEASE_CHANGED');
      if (fs.lstatSync(file).ino !== identity.ino) compatibilityFailure('COMPATIBILITY_LEASE_CHANGED');
      fs.unlinkSync(file); fd = fs.openSync(file, 'wx', 0o600);
    }
    const identity = fs.fstatSync(fd), lease = {pid: process.pid, id: crypto.randomUUID()};
    const update = workerPid => {
      const current = fs.lstatSync(file);
      if (current.ino !== identity.ino || current.dev !== identity.dev) compatibilityFailure('COMPATIBILITY_LEASE_CHANGED');
      if (workerPid) lease.workerPid = workerPid;
      fs.ftruncateSync(fd, 0); fs.writeSync(fd, JSON.stringify(lease), 0, 'utf8');
    };
    try {update(); return await action(update);}
    finally {fs.closeSync(fd); try {const current = fs.lstatSync(file); if (current.ino === identity.ino && current.dev === identity.dev) fs.unlinkSync(file);} catch (error) {if (error.code !== 'ENOENT') throw error;}}
  }
}
