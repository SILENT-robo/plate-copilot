/**
 * Lazy-loaded runtime bundle for the voice/text command agent.
 * Keeps agent loop, executor, handlers, and audio recorder out of the initial load.
 */

export {
  buildCodeAnswer,
  buildTimeAwareSuggestions,
  confirmPendingAction,
  confirmPendingBatch,
  createActionLock,
  createConversationMemory,
  executeAgentActions,
  interceptPrivateCommand,
  needsPlanBeforeSwap,
  resolveAgentOutcomeScreen,
  runAgentLoop,
} from "../agent/index.js";
export {
  buildCommandContextForState,
  createAgentHandlers,
  mergeMealItems,
} from "./agentHandlers.js";
export {
  applyDraftCommand,
  confirmAgentCommandAction,
  processAgentCommandResponse,
  refreshOutcomeMeals,
  submitAgentCommand,
} from "./agentController.js";
export { createAudioRecorder } from "../lib/audioRecorder.js";
