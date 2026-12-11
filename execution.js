// Megan persistent execution engine.
//
// This module is the stable public entry point for the execution system. The
// implementation now lives in ./src/desktop (capability-aware desktop agent), which
// replaced the earlier allow-listed-only layer. Everything previously exported from
// this file is re-exported here unchanged so existing callers keep working.
export {
  SAFE_ACTIONS,
  CLOUD_ACTIONS,
  normalizeExecutionInput,
  validateExecutionInput,
  canTransitionExecution,
  handleDesktopApi as handleExecutionApi,
  runExecutionScheduler,
  deviceIsOnline,
  firstSensitiveStep
} from "./src/desktop/api.js";
