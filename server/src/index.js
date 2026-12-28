/**
 * HTTP entrypoint for Plate Copilot server.
 */

import './sqliteWarning.js';
import { createApp } from './app.js';
import { isBackupConfigured, isGeminiConfigured, loadConfig } from './config.js';

const config = loadConfig();
const app = createApp({ config });

const server = app.listen(config.port, '0.0.0.0', () => {
  const mode = config.useVertexAi
    ? 'vertex-ai'
    : config.apiKey
      ? 'api-key'
      : config.backupApiKey
        ? 'backup-api-key'
        : 'api-key';
  const configured = isGeminiConfigured(config);
  const backupConfigured = isBackupConfigured(config);
  console.log(
    `Plate Copilot server listening on http://0.0.0.0:${config.port} (mode=${mode}, geminiConfigured=${configured}, backupConfigured=${backupConfigured})`
  );
});

export { app, server };
