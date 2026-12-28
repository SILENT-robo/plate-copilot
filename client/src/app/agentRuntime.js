/**
 * Lazy-loaded runtime bundle for the voice/text command agent.
 * Keeps agent loop, executor, handlers, and audio recorder out of the initial load.
 */

export {
  buildCodeAnswer,
  buildTimeAwareSuggestions,
  CANCELLED_MESSAGE,
  confirmPendingAction,
  confirmPendingBatch,
  createActionLock,
  createConversationMemory,
  executeAgentActions,
  interceptPrivateCommand,
  needsPlanBeforeSwap,
  resolveAgentOutcomeScreen,
  runAgentLoop,
  undoActionEntries,
} from "../agent/index.js";
export {
  buildCommandContextForState,
  createAgentHandlers,
  mergeMealItems,
} from "./agentHandlers.js";
export {
  applyDraftCommand,
  confirmAgentCommandAction,
  createCommandRunCancellation,
  processAgentCommandResponse,
  refreshOutcomeMeals,
  submitAgentCommand,
} from "./agentController.js";
export { createAudioRecorder } from "../lib/audioRecorder.js";
