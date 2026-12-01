import React, { useState, useEffect } from 'react';
import { getCliStatus, listCliObjects, readCliObject } from '../services/dsAgentApi';
import { Terminal, Database, Server, RefreshCw, X, AlertTriangle, CheckCircle, Search, ArrowRight, Loader2 } from 'lucide-react';

export const DatasphereCLIFetchModal = ({ isOpen, onClose, onSuccess }) => {
  const [spaceId, setSpaceId] = useState('RADH_S3P');
  const [objectType, setObjectType] = useState('analytic-models');
  const [technicalName, setTechnicalName] = useState('');
  
  const [cliStatus, setCliStatus] = useState(null);
  const [checkingStatus, setCheckingStatus] = useState(false);
  
  const [availableObjects, setAvailableObjects] = useState([]);
  const [fetchingList, setFetchingList] = useState(false);
  const [loadingRead, setLoadingRead] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  // Fetch CLI status on open
  useEffect(() => {
    if (isOpen) {
      checkCliStatus();
    } else {
      resetModalState();
    }
  }, [isOpen]);

  const resetModalState = () => {
    setErrorMsg('');
    setStatusMsg('');
    setAvailableObjects([]);
    setTechnicalName('');
  };

  const checkCliStatus = async () => {
    setCheckingStatus(true);
    setErrorMsg('');
    try {
      const data = await getCliStatus();
      setCliStatus(data);
      if (data.supported_object_types && data.supported_object_types.length > 0) {
        if (!data.supported_object_types.includes(objectType)) {
          setObjectType(data.supported_object_types[0]);
        }
      }
    } catch (err) {
      console.error('CLI Status Error:', err);
      const detail = err.response?.data?.detail || err.message || 'Network Error';
      setErrorMsg(`Could not communicate with backend CLI service (${detail}). Ensure backend server is running on http://localhost:8000.`);
    } finally {
      setCheckingStatus(false);
    }
  };


  const handleFetchList = async () => {
    if (!spaceId.trim()) {
      setErrorMsg('Please enter a valid Datasphere Space ID.');
      return;
    }
    setFetchingList(true);
    setErrorMsg('');
    setStatusMsg(`Discovering ${objectType} in space ${spaceId}...`);
    try {
      const res = await listCliObjects(spaceId, objectType);
      if (res.success && res.objects) {
        setAvailableObjects(res.objects);
        setStatusMsg(`Found ${res.objects.length} ${objectType} in space ${spaceId}.`);
      } else {
        setErrorMsg(res.error || 'No objects returned from space.');
      }
    } catch (err) {
      console.error('List Objects Error:', err);
      setErrorMsg(err.response?.data?.detail || err.message || 'Failed to fetch object list from Datasphere.');
    } finally {
      setFetchingList(false);
    }
  };

  const handleFetchAndLoad = async () => {
    const targetName = technicalName.trim();
    if (!targetName) {
      setErrorMsg('Please enter or select an Object Technical Name.');
      return;
    }

    setLoadingRead(true);
    setErrorMsg('');
    setStatusMsg(`Connecting to Datasphere CLI: Reading CSN definition for '${targetName}'...`);

    try {
      const res = await readCliObject(spaceId, objectType, targetName);
      
      if (res.csn_data) {
        // Convert the fetched CLI CSN data into a File object.
        // This File will be sent to POST /api/ds/upload — the SAME endpoint used by GitHub imports.
        // This guarantees identical state initialization, graph building, and lineage rendering.
        const jsonStr = JSON.stringify(res.csn_data, null, 2);
        const fileName = targetName.toLowerCase().endsWith('.json') ? targetName : `${targetName}.json`;
        const fileToUpload = new File([jsonStr], fileName, { type: 'application/json' });

        setStatusMsg(`✅ Successfully fetched '${targetName}' — loading into canvas...`);
        setTimeout(() => {
          if (onSuccess) {
            onSuccess({
              file: fileToUpload,
              fileName,
              technical_name: res.technical_name || targetName,
              space_id: res.space_id,
              object_type: res.object_type,
            });
          }
          onClose();
        }, 400);
      } else {
        setErrorMsg('Object fetched, but returned no CSN schema content.');
      }
    } catch (err) {
      console.error('Read Object Error:', err);
      setErrorMsg(err.response?.data?.detail || err.message || `Failed to read '${targetName}' via CLI.`);
    } finally {
      setLoadingRead(false);
    }
  };

  if (!isOpen) return null;

  const supportedTypes = cliStatus?.supported_object_types || ['analytic-models', 'views'];

  return (
    <div className="ds-modal-overlay">
      <div className="ds-cli-modal-card">
        {/* Modal Header */}
        <div className="ds-cli-modal-header">
          <div className="ds-cli-modal-title">
            <div className="ds-cli-icon-badge">
              <Terminal size={20} className="ds-cli-icon" />
            </div>
            <div>
              <h3>Fetch Directly from SAP Datasphere</h3>
              <p className="ds-cli-subtitle">Use @sap/datasphere-cli to fetch live CSN JSON directly from tenant</p>
            </div>
          </div>
          <button className="ds-cli-close-btn" onClick={onClose} aria-label="Close modal">
            <X size={18} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="ds-cli-modal-body">
          {/* CLI Prerequisites Banner */}
          <div className="ds-cli-status-banner">
            <div className="ds-cli-status-left">
              <Server size={16} />
              <span>Tenant Environment:</span>
              <strong className="ds-cli-host-label">{cliStatus?.host || 'https://bdcds.us10.hcs.cloud.sap'}</strong>
            </div>

            <div className="ds-cli-badges">
              {checkingStatus ? (
                <span className="ds-badge ds-badge-pending">
                  <Loader2 size={12} className="ds-spin" /> Checking...
                </span>
              ) : cliStatus?.status_ok ? (
                <>
                  <span className="ds-badge ds-badge-success" title={`Node: ${cliStatus.node_version}`}>
                    <CheckCircle size={12} /> CLI Ready ({cliStatus.cli_version})
                  </span>
                  <span className="ds-badge ds-badge-success">
                    <CheckCircle size={12} /> Secrets Active
                  </span>
                </>
              ) : cliStatus ? (
                <>
                  {cliStatus.cli_installed ? (
                    <span className="ds-badge ds-badge-success">
                      <CheckCircle size={12} /> CLI Ready ({cliStatus.cli_version})
                    </span>
                  ) : (
                    <span className="ds-badge ds-badge-danger">
                      <AlertTriangle size={12} /> CLI Not Installed
                    </span>
                  )}
                  {cliStatus.secrets_file_exists ? (
                    <span className="ds-badge ds-badge-success">
                      <CheckCircle size={12} /> Secrets Active
                    </span>
                  ) : (
                    <span className="ds-badge ds-badge-danger">
                      <AlertTriangle size={12} /> Secrets File Missing
                    </span>
                  )}
                </>
              ) : (
                <span className="ds-badge ds-badge-danger">
                  <AlertTriangle size={12} /> Backend Offline
                </span>
              )}
            </div>
          </div>



          {/* Form Fields */}
          <div className="ds-cli-form-grid">
            {/* Space ID */}
            <div className="ds-form-group">
              <label htmlFor="cli-space-id">
                <Database size={14} /> Datasphere Space ID
              </label>
              <input
                id="cli-space-id"
                type="text"
                className="ds-input"
                value={spaceId}
                onChange={(e) => setSpaceId(e.target.value)}
                placeholder="e.g. RADH_S3P"
              />
              <span className="ds-input-hint">Technical Space in Datasphere (e.g. RADH_S3P)</span>
            </div>

            {/* Object Type */}
            <div className="ds-form-group">
              <label htmlFor="cli-object-type">
                <Terminal size={14} /> Object Type
              </label>
              <select
                id="cli-object-type"
                className="ds-select"
                value={objectType}
                onChange={(e) => {
                  setObjectType(e.target.value);
                  setAvailableObjects([]);
                }}
              >
                {supportedTypes.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <span className="ds-input-hint">Verified tenant object types</span>
            </div>
          </div>

          {/* List Fetch Section */}
          <div className="ds-cli-discover-section">
            <div className="ds-cli-discover-header">
              <label htmlFor="cli-tech-name">
                <Search size={14} /> Technical Name
              </label>
              <button
                type="button"
                className="ds-btn ds-btn-secondary ds-btn-sm"
                onClick={handleFetchList}
                disabled={fetchingList || checkingStatus}
              >
                {fetchingList ? (
                  <>
                    <Loader2 size={13} className="ds-spin" /> Fetching list...
                  </>
                ) : (
                  <>
                    <RefreshCw size={13} /> Fetch Available {objectType}
                  </>
                )}
              </button>
            </div>

            <div className="ds-input-with-select">
              <input
                id="cli-tech-name"
                type="text"
                className="ds-input"
                value={technicalName}
                onChange={(e) => setTechnicalName(e.target.value)}
                placeholder="e.g. ZFI_AM_TrialBalance or select from dropdown"
              />
              {availableObjects.length > 0 && (
                <select
                  className="ds-select ds-select-overlay"
                  onChange={(e) => {
                    if (e.target.value) setTechnicalName(e.target.value);
                  }}
                  defaultValue=""
                >
                  <option value="" disabled>
                    Select fetched object ({availableObjects.length})...
                  </option>
                  {availableObjects.map((obj, i) => {
                    const name = typeof obj === 'string' ? obj : obj.name || obj.technicalName || JSON.stringify(obj);
                    return (
                      <option key={i} value={name}>
                        {name}
                      </option>
                    );
                  })}
                </select>
              )}
            </div>
          </div>

          {/* Messages & Alerts */}
          {statusMsg && (
            <div className="ds-cli-info-alert">
              <CheckCircle size={15} />
              <span>{statusMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="ds-cli-error-alert" style={{ flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong>Execution Failed:</strong>
                  <p style={{ margin: '4px 0 0 0' }}>{errorMsg}</p>
                </div>
              </div>

              {(!cliStatus || errorMsg.includes('communicate')) && (
                <button
                  type="button"
                  className="ds-btn ds-btn-secondary ds-btn-sm"
                  onClick={checkCliStatus}
                  disabled={checkingStatus}
                  style={{ alignSelf: 'flex-start', marginTop: 4 }}
                >
                  <RefreshCw size={12} className={checkingStatus ? "ds-spin" : ""} /> Retry Backend Connection
                </button>
              )}

              {cliStatus && !cliStatus.cli_installed && (
                <div style={{ padding: '8px 10px', background: 'rgba(0,0,0,0.1)', borderRadius: 6, fontSize: 12 }}>
                  💡 <strong>Quick Fix:</strong> Open your terminal and run:<br />
                  <code style={{ background: 'rgba(0,0,0,0.2)', padding: '2px 6px', borderRadius: 4, display: 'inline-block', marginTop: 4 }}>
                    npm install -g @sap/datasphere-cli
                  </code>
                  <br />
                  Then restart your Python backend (<code style={{ background: 'rgba(0,0,0,0.2)', padding: '2px 6px', borderRadius: 4 }}>python main.py</code>).
                </div>
              )}
            </div>
          )}


        </div>

        {/* Modal Footer */}
        <div className="ds-cli-modal-footer">
          <button className="ds-btn ds-btn-ghost" onClick={onClose} disabled={loadingRead}>
            Cancel
          </button>
          <button
            className="ds-btn ds-btn-primary"
            onClick={handleFetchAndLoad}
            disabled={loadingRead || fetchingList || !technicalName.trim()}
          >
            {loadingRead ? (
              <>
                <Loader2 size={16} className="ds-spin" /> Fetching CSN via CLI...
              </>
            ) : (
              <>
                Fetch & Load into Canvas <ArrowRight size={16} />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
