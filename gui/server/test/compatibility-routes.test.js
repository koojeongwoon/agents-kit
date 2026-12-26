import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import request from 'supertest';
import {createControlPlaneApp} from '../app.js';
import {createAppContext} from '../context.js';

test('compatibility queries are read-only and waiting for a feature requires the mutation session and bounded identifiers', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kit-http-compatibility-'))); t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  let calls = 0;
  const compatibilityService = {status: () => ({schemaVersion: 1, enabled: true, revision: 'observed', clients: []}), ensure: async input => {calls++; assert.deepEqual(input, {clientIds: ['antigravity'], capabilityIds: ['skills-global']}); return {schemaVersion: 1, enabled: true, revision: 'passed', clients: []};}};
  const {app, apiToken} = createControlPlaneApp({context: createAppContext({homeDir: root, kitRoot: path.join(root, 'kit'), compatibilityService}), apiToken: 'a'.repeat(64), logRequest: () => {}});
  const response = await request(app).get('/api/compatibility').expect(200); assert.equal(response.headers['cache-control'], 'no-store'); assert.equal(calls, 0); assert.equal(fs.existsSync(path.join(root, '.agents-kit/compatibility')), false);
  const input = {clientId: 'antigravity', capabilityIds: ['skills-global']};
  await request(app).post('/api/compatibility/ensure').send(input).expect(403);
  for (const body of [{...input, capabilityIds: ['arbitrary-command']}, {...input, script: '/tmp/untrusted'}, {...input, clientId: '../escape'}]) {
    await request(app).post('/api/compatibility/ensure').set('X-Agents-Kit-Token', apiToken).send(body).expect(400);
  }
  assert.equal(calls, 0);
  await request(app).post('/api/compatibility/ensure').set('X-Agents-Kit-Token', apiToken).send(input).expect(200); assert.equal(calls, 1);
});
