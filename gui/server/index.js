import {createControlPlaneApp} from './app.js';
import {createAppContext} from './context.js';

const port = Number.parseInt(process.env.AGENTS_KIT_GUI_PORT || '3710', 10);
const context = createAppContext();
try {context.managementSkillService.install();}
catch (error) {
  context.managementSkillStartupError = error.code || 'MANAGEMENT_SKILL_UNAVAILABLE';
  console.warn(`Agent Kit management skill: ${context.managementSkillStartupError}; existing files preserved.`);
}
const {app} = createControlPlaneApp({context});
const server = app.listen(port, '127.0.0.1', () => {
  console.log(`[agents-kit GUI Server] Running on http://localhost:${port}`);
  if (process.env.AGENTS_KIT_COMPATIBILITY_AUTO !== '0') {
    try {
      context.compatibilityService.initialize();
      const stop = context.compatibilityService.watch();
      server.once('close', stop);
    } catch (error) {console.warn(`Agent Kit compatibility: ${error.code || 'COMPATIBILITY_UNAVAILABLE'}`);}
  }
});

server.on('error', error => {
  if (error.code === 'EADDRINUSE') {
    console.warn(`Port ${port} is already in use by another GUI server instance.`);
    process.exit(0);
  }
  throw error;
});
