import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createManagementSkillService} from '../lib/application/management-skill-service.js';
import {createClientCompatibilityService} from '../lib/application/client-compatibility-service.js';

const resourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try {
  const result = createManagementSkillService({homeDir: os.homedir(), resourceRoot, cliPath: path.join(resourceRoot, 'bin/cli.js')}).install();
  if (process.env.AGENTS_KIT_COMPATIBILITY_AUTO !== '0') createClientCompatibilityService({homeDir: os.homedir(), resourceRoot, definitionsDir: path.join(resourceRoot, 'clients')}).initialize();
  console.log(JSON.stringify({managementSkill: result}));
} catch (error) {
  console.error(`Agent Kit management skill installation blocked: ${error.code || error.message}. Existing files were preserved. Run agents-kit setup after resolving the conflict.`);
  process.exitCode = 1;
}
