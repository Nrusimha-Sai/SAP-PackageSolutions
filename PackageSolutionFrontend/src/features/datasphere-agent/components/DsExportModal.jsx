import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  FiX, FiGithub, FiEye, FiEyeOff, FiCheckCircle, FiAlertCircle, 
  FiExternalLink, FiTerminal, FiDatabase, FiRefreshCw, FiShield, FiAlertTriangle 
} from 'react-icons/fi';
import { getCliStatus, updateCliObject, rollbackCliObject } from '../services/dsAgentApi';

const DS_BACKEND_URL = import.meta.env.VITE_DS_AGENT_API_URL || (import.meta.env.DEV ? 'http://localhost:8000/api/ds' : '/api/ds');

/* ── Build a direct GitHub file URL from the repo URL + file path ── */
const buildFileUrl = (repoUrl, filePath) => {
  try {
    const base = repoUrl.replace(/\/$/, '').replace(/\.git$/, '');
    return `${base}/blob/main/${filePath.replace(/^\//, '')}`;
  } catch {
    return repoUrl;
  }
};

const DsExportModal = ({ isOpen, onClose, originalFilename }) => {
  const [activeTab, setActiveTab] = useState('cli'); // 'cli' | 'github'

  // CLI State
  const [spaceId, setSpaceId] = useState('RADH_S3P');
  const [objectType, setObjectType] = useState('analytic-models');
  const [technicalName, setTechnicalName] = useState('');
  const [userIdentity, setUserIdentity] = useState('developer@yash.com');
  const [cliStatus, setCliStatus] = useState(null);
  const [cliDeployStatus, setCliDeployStatus] = useState('idle'); // idle | backing_up | updating | verifying | success | error
  const [cliResult, setCliResult] = useState(null);
  const [cliErrorMsg, setCliErrorMsg] = useState('');
  
  // Rollback state
  const [showRollbackUI, setShowRollbackUI] = useState(false);
  const [rollbackConfirmed, setRollbackConfirmed] = useState(false);

  // GitHub State
  const [targetRepoUrl, setTargetRepoUrl] = useState('');
  const [targetToken, setTargetToken] = useState('');
  const [projectName, setProjectName] = useState('DatasphereAgent-Updations');
  const [showToken, setShowToken] = useState(false);
  const [ghStatus, setGhStatus] = useState('idle');
  const [ghResultData, setGhResultData] = useState(null);
  const [ghErrorMsg, setGhErrorMsg] = useState('');

  // Extract technical name default from originalFilename if available
  useEffect(() => {
    if (originalFilename) {
      const cleanName = originalFilename.replace(/\.json$/i, '');
      setTechnicalName(cleanName);
    }
  }, [originalFilename]);

  // Load CLI status on modal open
  useEffect(() => {
    if (isOpen) {
      checkStatus();
    } else {
      handleReset();
    }
  }, [isOpen]);

  const checkStatus = async () => {
    try {
      const statusData = await getCliStatus();
      setCliStatus(statusData);
    } catch (e) {
      console.error('CLI Status Error:', e);
    }
  };

  const handleReset = () => {
    setCliDeployStatus('idle');
    setCliResult(null);
    setCliErrorMsg('');
    setShowRollbackUI(false);
    setRollbackConfirmed(false);
    setGhStatus('idle');
    setGhResultData(null);
    setGhErrorMsg('');
  };

  const handleClose = () => {
    if (cliDeployStatus === 'updating' || ghStatus === 'loading') return;
    handleReset();
    onClose();
  };

  /* ────────────────────── CLI UPDATE & DEPLOY ────────────────────── */
  const handleCliDeploy = async () => {
    if (!technicalName.trim()) {
      setCliErrorMsg('Please enter the Object Technical Name to update in Datasphere.');
      setCliDeployStatus('error');
      return;
    }

    setCliDeployStatus('updating');
    setCliErrorMsg('');
    setCliResult(null);

    try {
      const res = await updateCliObject(
        spaceId.trim() || 'RADH_S3P',
        objectType,
        technicalName.trim(),
        userIdentity.trim() || 'developer'
      );

      if (res.success) {
        setCliResult(res);
        setCliDeployStatus('success');
      } else {
        setCliErrorMsg(res.error || 'CLI update failed.');
        setCliDeployStatus('error');
      }
    } catch (err) {
      console.error('CLI Deploy Error:', err);
      setCliErrorMsg(err.response?.data?.detail || err.message || 'CLI deployment execution failed.');
      setCliDeployStatus('error');
    }
  };

  /* ────────────────────── CLI ROLLBACK ────────────────────── */
  const handleCliRollback = async () => {
    if (!cliResult?.backup_path) {
      setCliErrorMsg('No backup file path available for rollback.');
      return;
    }
    if (!rollbackConfirmed) {
      setCliErrorMsg('You must check the risk confirmation checkbox before rolling back.');
      return;
    }

    setCliDeployStatus('updating');
    setCliErrorMsg('');

    try {
      const res = await rollbackCliObject(
        spaceId.trim() || 'RADH_S3P',
        objectType,
        technicalName.trim(),
        cliResult.backup_path,
        userIdentity.trim() || 'developer'
      );

      if (res.success) {
        setCliResult(res);
        setCliDeployStatus('success');
        setShowRollbackUI(false);
        setRollbackConfirmed(false);
      } else {
        setCliErrorMsg(res.error || 'CLI rollback failed.');
        setCliDeployStatus('error');
      }
    } catch (err) {
      console.error('CLI Rollback Error:', err);
      setCliErrorMsg(err.response?.data?.detail || err.message || 'Rollback execution failed.');
      setCliDeployStatus('error');
    }
  };

  /* ────────────────────── GITHUB EXPORT ────────────────────── */
  const handleGithubExport = async () => {
    if (!targetRepoUrl.trim()) {
      setGhErrorMsg('Please enter the target GitHub repository URL.');
      setGhStatus('error');
      return;
    }
    if (!targetToken.trim()) {
      setGhErrorMsg('Please enter the target GitHub access token.');
      setGhStatus('error');
      return;
    }
    if (!projectName.trim()) {
      setGhErrorMsg('Please enter a project (folder) name.');
      setGhStatus('error');
      return;
    }

    setGhStatus('loading');
    setGhResultData(null);
    setGhErrorMsg('');

    try {
      const res = await fetch(`${DS_BACKEND_URL}/export-to-github`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target_repo_url: targetRepoUrl.trim(),
          target_token: targetToken.trim(),
          original_filename: originalFilename || 'DatasphereExport.json',
          project_name: projectName.trim(),
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setGhErrorMsg(data.detail || `Export failed (HTTP ${res.status}).`);
        setGhStatus('error');
        return;
      }

      setGhResultData(data);
      setGhStatus('success');
    } catch (err) {
      setGhErrorMsg(err.message || 'Network error. Is the backend running?');
      setGhStatus('error');
    }
  };

  /* ── Input styling matching global theme tokens ── */
  const inputStyle = {
    height: 42,
    padding: '0 14px',
    background: 'var(--bg-input)',
    border: '1px solid var(--border-input)',
    borderRadius: 8,
    color: 'var(--text-primary)',
    fontSize: 14,
    outline: 'none',
    width: '100%',
    boxSizing: 'border-box',
    fontFamily: 'inherit',
    transition: 'border-color 0.15s',
  };

  const labelStyle = {
    fontSize: 12,
    fontWeight: 600,
    color: 'var(--text-muted)',
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
    marginBottom: 6,
    display: 'block',
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <motion.div
        key="backdrop"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={handleClose}
        style={{
          position: 'fixed', inset: 0,
          background: 'var(--bg-overlay, rgba(0,16,48,0.65))',
          backdropFilter: 'blur(8px)',
          WebkitBackdropFilter: 'blur(8px)',
          zIndex: 800,
        }}
      />

      <motion.div
        key="modal"
        initial={{ opacity: 0, scale: 0.96, y: 16 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 16 }}
        transition={{ type: 'spring', stiffness: 380, damping: 32 }}
        style={{
          position: 'fixed',
          top: '50%', left: '50%',
          transform: 'translate(-50%, -50%)',
          zIndex: 900,
          width: 'min(620px, 94vw)',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--bg-modal)',
          border: '1px solid var(--border-modal)',
          borderRadius: 'var(--r-xl)',
          boxShadow: 'var(--shadow-modal)',
          backdropFilter: 'var(--blur)',
          WebkitBackdropFilter: 'var(--blur)',
          overflow: 'hidden',
          color: 'var(--text-primary)',
        }}
      >
        {/* Modal Header */}
        <div style={{
          padding: '20px 24px 16px 24px',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          borderBottom: '1px solid var(--border-glass)',
          background: 'var(--bg-strip)',
        }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: 'var(--text-primary)' }}>
              Export / Deploy Updated CSN Objects
            </h3>
            <p style={{ margin: '4px 0 0 0', fontSize: 12, color: 'var(--text-muted)' }}>
              Choose to deploy directly to SAP Datasphere via CLI or push to GitHub
            </p>
          </div>
          <button
            onClick={handleClose}
            style={{
              width: 32, height: 32, borderRadius: '50%', border: '1px solid var(--border-glass)',
              background: 'var(--bg-card)', color: 'var(--text-muted)', cursor: 'pointer',
              display: 'flex', alignItems: 'center', justifyContent: 'center'
            }}
          >
            <FiX size={16} />
          </button>
        </div>

        {/* Tab Selection */}
        <div style={{
          display: 'flex',
          background: 'var(--bg-strip)',
          borderBottom: '1px solid var(--border-glass)',
          padding: '0 24px',
          gap: 12,
        }}>
          <button
            className={`ds-tab-btn ${activeTab === 'cli' ? 'ds-tab-active' : ''}`}
            onClick={() => setActiveTab('cli')}
            style={{
              display: 'flex', alignItems: 'center', gap: 8, padding: '12px 16px',
              borderBottom: activeTab === 'cli' ? '2px solid var(--blue-6)' : '2px solid transparent',
              color: activeTab === 'cli' ? 'var(--blue-6)' : 'var(--text-muted)',
              fontWeight: 600, fontSize: 13, background: 'none', border: 'none', cursor: 'pointer',
            }}
          >
            <FiTerminal size={15} /> SAP Datasphere CLI Direct
          </button>
          <button
            className={`ds-tab-btn ${activeTab === 'github' ? 'ds-tab-active' : ''}`}
            onClick={() => setActiveTab('github')}
            style={{
              display: 'flex', alignItems: 'center', gap: 8, padding: '12px 16px',
              borderBottom: activeTab === 'github' ? '2px solid var(--blue-6)' : '2px solid transparent',
              color: activeTab === 'github' ? 'var(--blue-6)' : 'var(--text-muted)',
              fontWeight: 600, fontSize: 13, background: 'none', border: 'none', cursor: 'pointer',
            }}
          >
            <FiGithub size={15} /> GitHub Repository Push
          </button>
        </div>

        {/* Modal Body */}
        <div style={{ padding: 24, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 20 }}>
          {/* TAB 1: DATASPHERE CLI DEPLOYMENT */}
          {activeTab === 'cli' && (
            <>
              {/* Security Audit Warning */}
              <div style={{
                padding: '12px 16px', borderRadius: 'var(--r-md)',
                background: 'var(--ds-warning-bg)', border: '1px solid var(--ds-warning-light)',
                color: 'var(--ds-warning)', fontSize: 13, display: 'flex', gap: 10, alignItems: 'flex-start'
              }}>
                <FiShield size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong>Live Tenant Deployment Warning:</strong>
                  <p style={{ margin: '4px 0 0 0', fontSize: 12, opacity: 0.9 }}>
                    Updating will overwrite object definitions in space <strong>{spaceId}</strong>. A live backup of the current object in Datasphere is automatically created prior to update.
                  </p>
                </div>
              </div>

              {/* Form Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                <div>
                  <label style={labelStyle}>Datasphere Space ID</label>
                  <input
                    type="text"
                    style={inputStyle}
                    value={spaceId}
                    onChange={(e) => setSpaceId(e.target.value)}
                    placeholder="e.g. RADH_S3P"
                  />
                </div>

                <div>
                  <label style={labelStyle}>Object Type</label>
                  <select
                    style={inputStyle}
                    value={objectType}
                    onChange={(e) => setObjectType(e.target.value)}
                  >
                    {(cliStatus?.supported_object_types || ['analytic-models', 'views']).map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label style={labelStyle}>Object Technical Name</label>
                <input
                  type="text"
                  style={inputStyle}
                  value={technicalName}
                  onChange={(e) => setTechnicalName(e.target.value)}
                  placeholder="e.g. ZFI_AM_TrialBalance"
                />
              </div>

              <div>
                <label style={labelStyle}>Developer User Identity (Audit Trail)</label>
                <input
                  type="text"
                  style={inputStyle}
                  value={userIdentity}
                  onChange={(e) => setUserIdentity(e.target.value)}
                  placeholder="e.g. nrusimha.kunda@yash.com"
                />
              </div>

              {/* Deploy Outcome Banner */}
              {cliDeployStatus === 'success' && cliResult && (
                <div style={{
                  padding: 16, borderRadius: 'var(--r-md)',
                  background: 'var(--ds-success-bg)', border: '1px solid var(--ds-success)',
                  color: 'var(--ds-success)', fontSize: 13, display: 'flex', flexDirection: 'column', gap: 10
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
                    <FiCheckCircle size={18} /> {cliResult.message}
                  </div>
                  {cliResult.verification && (
                    <div style={{ fontSize: 12, opacity: 0.9 }}>
                      Verification Status: <strong>{cliResult.verification.verification_message}</strong>
                    </div>
                  )}
                  {cliResult.backup_path && (
                    <div style={{ fontSize: 11, fontFamily: 'monospace', opacity: 0.8 }}>
                      Live Backup: {cliResult.backup_path}
                    </div>
                  )}

                  {/* Option to trigger Rollback */}
                  <div style={{ marginTop: 6, borderTop: '1px solid rgba(5,150,105,0.2)', paddingTop: 10 }}>
                    <button
                      type="button"
                      className="ds-btn ds-btn-secondary ds-btn-sm"
                      onClick={() => setShowRollbackUI(!showRollbackUI)}
                    >
                      <FiRefreshCw size={12} /> {showRollbackUI ? 'Hide Rollback Option' : 'Need to Rollback to Previous Backup?'}
                    </button>
                  </div>
                </div>
              )}

              {/* Rollback UI Section */}
              {showRollbackUI && (
                <div style={{
                  padding: 16, borderRadius: 'var(--r-md)',
                  background: 'var(--ds-danger-bg)', border: '1px solid var(--ds-danger)',
                  display: 'flex', flexDirection: 'column', gap: 12
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--ds-danger)', fontWeight: 700, fontSize: 13 }}>
                    <FiAlertTriangle size={16} /> Rollback Hazard Warning
                  </div>
                  <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)' }}>
                    Redeploying a persisted view may delete its data persistence or interrupt active persistence jobs.
                  </p>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, cursor: 'pointer', color: 'var(--text-primary)' }}>
                    <input
                      type="checkbox"
                      checked={rollbackConfirmed}
                      onChange={(e) => setRollbackConfirmed(e.target.checked)}
                    />
                    I understand the risks of redeploying the backup file.
                  </label>
                  <button
                    className="ds-btn ds-btn-danger ds-btn-sm"
                    onClick={handleCliRollback}
                    disabled={!rollbackConfirmed || cliDeployStatus === 'updating'}
                  >
                    Execute Rollback via CLI
                  </button>
                </div>
              )}

              {cliErrorMsg && (
                <div style={{
                  padding: 14, borderRadius: 'var(--r-md)',
                  background: 'var(--ds-danger-bg)', border: '1px solid var(--ds-danger)',
                  color: 'var(--ds-danger)', fontSize: 13, display: 'flex', gap: 8, alignItems: 'center'
                }}>
                  <FiAlertCircle size={16} />
                  <span>{cliErrorMsg}</span>
                </div>
              )}
            </>
          )}

          {/* TAB 2: GITHUB EXPORT */}
          {activeTab === 'github' && (
            <>
              <div>
                <label style={labelStyle}>Target GitHub Repo URL</label>
                <input
                  type="text"
                  style={inputStyle}
                  value={targetRepoUrl}
                  onChange={(e) => setTargetRepoUrl(e.target.value)}
                  placeholder="https://github.com/org/repository"
                />
              </div>

              <div>
                <label style={labelStyle}>GitHub Access Token (PAT)</label>
                <div style={{ position: 'relative' }}>
                  <input
                    type={showToken ? 'text' : 'password'}
                    style={{ ...inputStyle, paddingRight: 40 }}
                    value={targetToken}
                    onChange={(e) => setTargetToken(e.target.value)}
                    placeholder="ghp_xxxxxxxxxxxx"
                  />
                  <button
                    type="button"
                    onClick={() => setShowToken(!showToken)}
                    style={{
                      position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)',
                      background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer'
                    }}
                  >
                    {showToken ? <FiEyeOff size={16} /> : <FiEye size={16} />}
                  </button>
                </div>
              </div>

              <div>
                <label style={labelStyle}>Target Folder Name</label>
                <input
                  type="text"
                  style={inputStyle}
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="DatasphereAgent-Updations"
                />
              </div>

              {ghStatus === 'success' && ghResultData && (
                <div style={{
                  padding: 14, borderRadius: 'var(--r-md)',
                  background: 'var(--ds-success-bg)', border: '1px solid var(--ds-success)',
                  color: 'var(--ds-success)', fontSize: 13, display: 'flex', alignItems: 'center', justifyContent: 'space-between'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <FiCheckCircle size={18} /> Pushed file: {ghResultData.pushed_file}
                  </div>
                  <a
                    href={buildFileUrl(targetRepoUrl, ghResultData.pushed_file)}
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: 'var(--ds-success)', display: 'flex', alignItems: 'center', gap: 4, fontWeight: 600 }}
                  >
                    View <FiExternalLink size={14} />
                  </a>
                </div>
              )}

              {ghErrorMsg && (
                <div style={{
                  padding: 14, borderRadius: 'var(--r-md)',
                  background: 'var(--ds-danger-bg)', border: '1px solid var(--ds-danger)',
                  color: 'var(--ds-danger)', fontSize: 13, display: 'flex', gap: 8, alignItems: 'center'
                }}>
                  <FiAlertCircle size={16} />
                  <span>{ghErrorMsg}</span>
                </div>
              )}
            </>
          )}
        </div>

        {/* Modal Footer */}
        <div style={{
          padding: '16px 24px', borderTop: '1px solid var(--border-glass)',
          background: 'var(--bg-strip)', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 12
        }}>
          <button className="ds-btn ds-btn-ghost" onClick={handleClose} disabled={cliDeployStatus === 'updating' || ghStatus === 'loading'}>
            Cancel
          </button>

          {activeTab === 'cli' ? (
            <button
              className="ds-btn ds-btn-primary"
              onClick={handleCliDeploy}
              disabled={cliDeployStatus === 'updating' || !technicalName.trim()}
            >
              {cliDeployStatus === 'updating' ? 'Updating & Deploying via CLI...' : 'Update & Deploy via Datasphere CLI (RADH_S3P)'}
            </button>
          ) : (
            <button
              className="ds-btn ds-btn-primary"
              onClick={handleGithubExport}
              disabled={ghStatus === 'loading' || !targetRepoUrl.trim() || !targetToken.trim()}
            >
              {ghStatus === 'loading' ? 'Exporting to GitHub...' : 'Push to GitHub Repository'}
            </button>
          )}
        </div>
      </motion.div>
    </AnimatePresence>
  );
};

export default DsExportModal;
