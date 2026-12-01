/* ================================================================
   Datasphere Agent - API Service
   All backend calls centralised here.
   Timeouts and base URL are configured in src/config/apiConfig.js
================================================================ */

import axios from 'axios';
import { DS_API_BASE_URL, TIMEOUTS } from '../../../config/apiConfig';

const BASE = DS_API_BASE_URL;

/**
 * Upload one or more JSON files to the agent backend.
 * @param {File[]} files
 */
export const uploadFiles = async (files) => {
  const formData = new FormData();
  const list = Array.isArray(files) ? files : [files];
  list.forEach((f) => formData.append('files', f));
  const response = await axios.post(`${BASE}/upload`, formData, { timeout: TIMEOUTS.upload });
  return response.data;
};

/**
 * Send a natural-language instruction to the agent.
 * @param {string} instruction
 */
export const sendInstruction = async (instruction) => {
  const response = await axios.post(
    `${BASE}/instruct`,
    { instruction },
    { timeout: TIMEOUTS.instruct },
  );
  return response.data;
};

/**
 * Send an approved KPI plan to be applied to the JSON.
 * @param {Object} kpiPlan
 */
export const applyKpiPlan = async (kpiPlan) => {
  const response = await axios.post(
    `${BASE}/kpi-apply`,
    kpiPlan,
    { timeout: TIMEOUTS.kpiApply },
  );
  return response.data;
};

/**
 * Validate a HANA SQL formula before applying.
 * Returns { valid: bool, error: string|null, normalized: string }
 * @param {string} formula
 * @param {string} entityId  - The entity this formula will be added to
 */
export const validateFormula = async (formula, entityId) => {
  const response = await axios.post(
    `${BASE}/validate-formula`,
    { formula, entity_id: entityId },
    { timeout: TIMEOUTS.validateFormula },
  );
  return response.data;
};

/** Undo last action. */
export const undo = async () => {
  const response = await axios.post(`${BASE}/undo`, {}, { timeout: TIMEOUTS.undoRedo });
  return response.data;
};

/** Redo last undone action. */
export const redo = async () => {
  const response = await axios.post(`${BASE}/redo`, {}, { timeout: TIMEOUTS.undoRedo });
  return response.data;
};

/** Export the current JSON state (for download). */
export const exportJson = async () => {
  const response = await axios.get(`${BASE}/export?t=${Date.now()}`, { timeout: TIMEOUTS.export });
  return response.data;
};

/** Get the full state (original + current JSON) for preview. */
export const getState = async () => {
  const response = await axios.get(`${BASE}/state?t=${Date.now()}`, { timeout: TIMEOUTS.export });
  return response.data;
};

/* ================================================================
   Datasphere CLI Integration APIs
================================================================ */

/** Fetch system & CLI status (Node, CLI version, cache, secrets, supported types) */
export const getCliStatus = async () => {
  const response = await axios.get(`${BASE}/cli/status?t=${Date.now()}`, { timeout: TIMEOUTS.cliStatus });
  return response.data;
};

/** Initialize / refresh CLI config cache with tenant */
export const initCliCache = async () => {
  const response = await axios.post(`${BASE}/cli/init-cache`, {}, { timeout: TIMEOUTS.cliStatus });
  return response.data;
};

/** List deployed objects in space by type */
export const listCliObjects = async (spaceId = 'RADH_S3P', objectType = 'analytic-models') => {
  const response = await axios.get(
    `${BASE}/cli/objects?space_id=${encodeURIComponent(spaceId)}&object_type=${encodeURIComponent(objectType)}&t=${Date.now()}`,
    { timeout: TIMEOUTS.cliList }
  );
  return response.data;
};

/** Read object CSN from Datasphere and load into session */
export const readCliObject = async (spaceId, objectType, technicalName) => {
  const response = await axios.post(
    `${BASE}/cli/read`,
    { space_id: spaceId, object_type: objectType, technical_name: technicalName },
    { timeout: TIMEOUTS.cliRead }
  );
  return response.data;
};

/** Update / deploy active CSN session object to Datasphere via CLI */
export const updateCliObject = async (spaceId, objectType, technicalName, userIdentity = 'developer') => {
  const response = await axios.post(
    `${BASE}/cli/update`,
    { space_id: spaceId, object_type: objectType, technical_name: technicalName, user_identity: userIdentity },
    { timeout: TIMEOUTS.cliUpdate }
  );
  return response.data;
};

/** Rollback object to a previous backup CSN file */
export const rollbackCliObject = async (spaceId, objectType, technicalName, backupFilePath, userIdentity = 'developer') => {
  const response = await axios.post(
    `${BASE}/cli/rollback`,
    {
      space_id: spaceId,
      object_type: objectType,
      technical_name: technicalName,
      backup_file_path: backupFilePath,
      user_identity: userIdentity
    },
    { timeout: TIMEOUTS.cliRollback }
  );
  return response.data;
};
