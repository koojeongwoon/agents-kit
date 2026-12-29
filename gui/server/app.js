import crypto from 'node:crypto';
import cors from 'cors';
import express from 'express';
import {createMutationTokenMiddleware, createOriginValidator} from '../../lib/gui-security.js';
import {sendServerError} from '../../lib/interfaces/http/error-mapper.js';
import {createAppContext} from './context.js';
import {createDeployRouter} from './routes/deploy.js';
import {createDaemonRouter} from './routes/daemon.js';

export function createControlPlaneApp({
  context = createAppContext(),
  apiToken = crypto.randomBytes(32).toString('hex'),
  logRequest = event => console.info(JSON.stringify(event))
} = {}) {
  const app = express();

  app.use(cors({
    origin: createOriginValidator(),
    allowedHeaders: ['Content-Type', 'X-Agents-Kit-Token']
  }));
  app.use(express.json({limit: '2mb'}));
  app.use((req, res, next) => {
    const requestId = crypto.randomUUID();
    const startedAt = Date.now();
    req.requestId = requestId;
    res.set('X-Request-Id', requestId);
    res.on('finish', () => {
      logRequest({
        event: 'http_request',
        requestId,
        method: req.method,
        route: req.path,
        status: res.statusCode,
        durationMs: Date.now() - startedAt
      });
    });
    next();
  });

  app.get('/api/session', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({token: apiToken});
  });
  app.use('/api', createMutationTokenMiddleware(apiToken));
  app.get('/api/compatibility', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(context.compatibilityService.status());
  });
  app.post('/api/compatibility/ensure', async (req, res) => {
    const {clientId, capabilityIds} = req.body;
    if (Object.keys(req.body).some(key => !['clientId', 'capabilityIds'].includes(key))
      || typeof clientId !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(clientId)
      || !Array.isArray(capabilityIds) || !capabilityIds.length || capabilityIds.length > 8
      || capabilityIds.some(id => typeof id !== 'string' || !/^(skills|instructions|mcp|agents)-(global|project)$/.test(id))) {
      return res.status(400).json({code: 'INVALID_COMPATIBILITY_REQUEST'});
    }
    try {res.json(await context.compatibilityService.ensure({clientIds: [clientId], capabilityIds}));}
    catch (error) {context.sendApiError(req, res, error);}
  });
  app.post('/api/gateway/status', async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (Object.keys(req.query).length || (req.body && (Array.isArray(req.body) || Object.keys(req.body).length))) {
      return res.status(400).json({code: 'GATEWAY_STATUS_INPUT_NOT_ALLOWED'});
    }
    try { res.json(await context.gatewayStatusService.status()); } catch (error) { next(error); }
  });
  app.get('/api/management-skill', (req, res) => {
    res.json({...context.managementSkillService.status(), ...(context.managementSkillStartupError ? {startupErrorCode: context.managementSkillStartupError} : {})});
  });
  app.use(createDeployRouter(context));
  app.use(createDaemonRouter(context));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    return sendServerError(res, error);
  });

  return {app, apiToken};
}
