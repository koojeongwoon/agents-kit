#!/usr/bin/env node
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';

try {
  const installation = JSON.parse(fs.readFileSync(new URL('../installation.json', import.meta.url), 'utf8'));
  if (installation.schemaVersion !== 1 || typeof installation.cliPath !== 'string' || !fs.statSync(installation.cliPath).isFile()) {
    throw new Error('The installed Agent Kit CLI is unavailable; run Agent Kit setup again.');
  }
  const result = spawnSync(process.execPath, [installation.cliPath, ...process.argv.slice(2)], {stdio: 'inherit'});
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} catch (error) {
  console.error(error.message); process.exitCode = 1;
}
