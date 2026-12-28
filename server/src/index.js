/**
 * HTTP entrypoint for Plate Copilot server.
 */

import { createApp } from './app.js';
import { isGeminiConfigured, loadConfig } from './config.js';

const config = loadConfig();
const app = createApp({ config });

const server = app.listen(config.port, '0.0.0.0', () => {
  const mode = config.useVertexAi ? 'vertex-ai' : 'api-key';
  const configured = isGeminiConfigured(config);
  console.log(
    `Plate Copilot server listening on http://0.0.0.0:${config.port} (mode=${mode}, geminiConfigured=${configured})`
  );
});

export { app, server };
