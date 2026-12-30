import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {resolveKitRoot, resolveKitScopeDir} from '../../lib/kit-paths.js';
import {isWithinRoot, resolveForAuthorization, assertSafeProjectTarget as assertSafeProjectTargetShared} from '../../lib/security-boundary.js';
import {errorResponse, httpStatusForError} from '../../lib/interfaces/http/error-mapper.js';
import {createManifestDeploymentService} from '../../lib/application/manifest-deployment-service.js';
import {createGatewayStatusService} from '../../lib/application/gateway-status-service.js';
import {createLocalDaemonStatusService} from '../../lib/application/local-daemon-status-service.js';
import {createObservedSkillsBoundary} from './observed-skills-boundary.js';
import {createManagementSkillService} from '../../lib/application/management-skill-service.js';
import {createClientCompatibilityService} from '../../lib/application/client-compatibility-service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createAppContext(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const projectRoot = options.projectRoot || process.env.AGENTS_KIT_RESOURCE_DIR || path.resolve(__dirname, '../..');
  const kitRoot = options.kitRoot || resolveKitRoot(projectRoot);
  const manifestDeploymentService = createManifestDeploymentService({
    definitionsDir: options.definitionsDir || path.join(projectRoot, 'clients'),
    homeDir,
    ...(options.binaryObserver ? {binaryObserver: options.binaryObserver} : {}),
    ...(options.nativeInventoryObserver ? {nativeInventoryObserver: options.nativeInventoryObserver} : {}),
    planStoreRoot: path.join(kitRoot, '.deployment-plans')
  });

  function assertSafeProjectTarget(targetDir) {
    assertSafeProjectTargetShared({ targetDir, homeDir, projectRoot, kitRoot });
  }

  function sendApiError(req, res, error) {
    res.status(httpStatusForError(error)).json(errorResponse(error, req.requestId));
  }

  return {
    homeDir,
    projectRoot,
    kitRoot,
    compatibilityService: options.compatibilityService || createClientCompatibilityService({homeDir,
      definitionsDir: options.definitionsDir || path.join(projectRoot, 'clients'), resourceRoot: projectRoot,
      ...(options.binaryObserver ? {binaryObserver: options.binaryObserver} : {})}),
    managementSkillService: createManagementSkillService({homeDir, resourceRoot: projectRoot,
      cliPath: options.cliPath || (process.env.AGENTS_KIT_RESOURCE_DIR ? path.join(projectRoot, 'resources/cli.mjs') : path.join(projectRoot, 'bin/cli.js'))}),
    manifestDeploymentService: createObservedSkillsBoundary(manifestDeploymentService),
    gatewayStatusService: options.gatewayStatusService || createGatewayStatusService({homeDir, kitRoot,
      definitionsDir: options.definitionsDir || path.join(projectRoot, 'clients'),
      binaryObserver: options.binaryObserver, nativeInventoryObserver: options.nativeInventoryObserver}),
    localDaemonStatusService: options.localDaemonStatusService || createLocalDaemonStatusService(),
    resolveKitScopeDir,
    assertSafeProjectTarget,
    sendApiError
  };
}
