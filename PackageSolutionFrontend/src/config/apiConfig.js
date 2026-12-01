/* ================================================================
   API Configuration - edit all timeouts and base URL here.
   No need to hunt across individual service files.
================================================================ */

/**
 * Base URL for the DS Agent backend.
 * Priority: VITE_DS_AGENT_API_URL env var -> localhost dev -> production relative.
 */
export const DS_API_BASE_URL = (() => {
  if (import.meta.env.VITE_DS_AGENT_API_URL) return import.meta.env.VITE_DS_AGENT_API_URL;
  return import.meta.env.DEV ? 'http://localhost:8000/api/ds' : '/api/ds';
})();

/**
 * Timeouts (milliseconds). Increase if your backend is slow on large files.
 * All overridable via VITE_ environment variables in .env.local
 */
export const TIMEOUTS = {
  /** File upload - large JSON can take longer to parse on the server */
  upload: Number(import.meta.env.VITE_TIMEOUT_UPLOAD ?? 60000),
  /** Natural-language instruction - LLM chain can take up to ~45s on fallback tiers */
  instruct: Number(import.meta.env.VITE_TIMEOUT_INSTRUCT ?? 45000),
  /** KPI plan apply */
  kpiApply: Number(import.meta.env.VITE_TIMEOUT_KPI_APPLY ?? 30000),
  /** Formula validation call */
  validateFormula: Number(import.meta.env.VITE_TIMEOUT_VALIDATE ?? 10000),
  /** Undo / Redo - always local operations, should be instant */
  undoRedo: Number(import.meta.env.VITE_TIMEOUT_UNDO_REDO ?? 10000),
  /** Export / state fetch */
  export: Number(import.meta.env.VITE_TIMEOUT_EXPORT ?? 15000),
  /** Datasphere CLI status check - 30s allowance */
  cliStatus: Number(import.meta.env.VITE_TIMEOUT_CLI_STATUS ?? 30000),
  /** Datasphere CLI list objects - allow 90s for remote cloud authentication */
  cliList: Number(import.meta.env.VITE_TIMEOUT_CLI_LIST ?? 90000),
  /** Datasphere CLI read object - allow 120s for CSN retrieval */
  cliRead: Number(import.meta.env.VITE_TIMEOUT_CLI_READ ?? 120000),
  /** Datasphere CLI update / deploy */
  cliUpdate: Number(import.meta.env.VITE_TIMEOUT_CLI_UPDATE ?? 180000),
  /** Datasphere CLI rollback */
  cliRollback: Number(import.meta.env.VITE_TIMEOUT_CLI_ROLLBACK ?? 180000),
};

