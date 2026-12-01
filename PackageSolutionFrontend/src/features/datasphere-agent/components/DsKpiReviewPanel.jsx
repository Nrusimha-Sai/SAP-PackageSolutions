import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  Check, X, LayoutDashboard, Calculator, Hash, AlertTriangle, CheckCircle, 
  Loader, Lightbulb, Database, Code, Search, Sparkles, RefreshCw, Eye, Sun, Moon,
  Copy, FileCode, AlertOctagon, ClipboardCheck
} from 'lucide-react';
import { validateFormula } from '../services/dsAgentApi';
import { useTheme } from '../../../context/ThemeContext';

// Helper: Extract up to 2 sentences or clean summary from reasoning (max 2 lines)
const formatMaxTwoLines = (text) => {
  if (!text) return '';
  const sentences = text.match(/[^.!?]+[.!?]+/g);
  if (sentences && sentences.length > 0) {
    return sentences.slice(0, 2).join(' ').trim();
  }
  return text.trim();
};

// Helper: Tokenize HANA SQL formula into Syntax and Column tokens
const parseFormulaTokens = (formula) => {
  if (!formula) return [];
  const regex = /"([^"]+)"/g;
  const tokens = [];
  let lastIndex = 0;
  let match;
  let colIndex = 0;

  while ((match = regex.exec(formula)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({
        type: 'syntax',
        text: formula.slice(lastIndex, match.index),
      });
    }
    tokens.push({
      type: 'column',
      columnName: match[1],
      colIndex: colIndex++, // index of column occurrence
    });
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < formula.length) {
    tokens.push({
      type: 'syntax',
      text: formula.slice(lastIndex),
    });
  }

  return tokens;
};

// Helper: Colorize SQL syntax keywords, functions, operators, and literals with crisp contrast
const renderSyntaxText = (text, isDark) => {
  const parts = text.split(/(\bCASE\b|\bWHEN\b|\bTHEN\b|\bELSE\b|\bEND\b|\bNULL\b|\bOVER\b|\bPARTITION\b|\bBY\b|\bIN\b|\bDISTINCT\b|\bSUM\b|\bAVG\b|\bCOUNT\b|\bMIN\b|\bMAX\b|\bABS\b|\bNULLIF\b|\bAND\b|\bOR\b|\bNOT\b|\d+(?:\.\d+)?|[=<>+\-*/(),])/gi);
  
  return parts.map((part, i) => {
    const upper = part.toUpperCase();
    // Keywords
    if (['CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'NULL', 'IN', 'AND', 'OR', 'NOT'].includes(upper)) {
      return <span key={i} style={{ color: isDark ? '#60a5fa' : '#2563eb', fontWeight: 800 }}>{part}</span>;
    }
    // Functions
    if (['SUM', 'AVG', 'COUNT', 'MIN', 'MAX', 'ABS', 'NULLIF', 'OVER', 'PARTITION', 'BY', 'DISTINCT'].includes(upper)) {
      return <span key={i} style={{ color: isDark ? '#c084fc' : '#7c3aed', fontWeight: 800 }}>{part}</span>;
    }
    // Numbers
    if (/^\d+(\.\d+)?$/.test(part)) {
      return <span key={i} style={{ color: isDark ? '#fde047' : '#b45309', fontWeight: 700 }}>{part}</span>;
    }
    // Operators
    if (/^[=<>+\-*/]+$/.test(part)) {
      return <span key={i} style={{ color: isDark ? '#93c5fd' : '#0f172a', fontWeight: 800, padding: '0 3px' }}>{part}</span>;
    }
    // Punctuation
    if (['(', ')', ','].includes(part)) {
      return <span key={i} style={{ color: isDark ? '#8da2c4' : '#475569', fontWeight: 700 }}>{part}</span>;
    }
    // Standard text / whitespace
    return <span key={i} style={{ color: isDark ? '#cbd5e1' : '#1e293b', fontWeight: 500 }}>{part}</span>;
  });
};

export default function DsKpiReviewPanel({ show, plan, graphData, onApprove, onReject }) {
  const themeContext = useTheme();
  const theme = themeContext?.theme || (typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme')) || 'light';
  const toggleTheme = themeContext?.toggleTheme;
  const isDark = theme === 'dark';

  const [editedPlan, setEditedPlan] = useState(plan);
  const [validationState, setValidationState] = useState({});
  const [editMode, setEditMode] = useState({}); // { [eIdx_mIdx]: boolean }
  const [showRawSql, setShowRawSql] = useState({}); // { [eIdx_mIdx]: boolean }
  const [fieldFilter, setFieldFilter] = useState({}); // { [eIdx_mIdx]: 'all'|'Measure'|'Dimension' }
  const [fieldSearch, setFieldSearch] = useState({}); // { [eIdx_mIdx]: string }
  const [activeDropTarget, setActiveDropTarget] = useState(null); // string e.g. "0_0_colName_0"
  const [replaceNotice, setReplaceNotice] = useState(null); // { key, text }
  const [isApplying, setIsApplying] = useState(false);
  const [sqlViewMode, setSqlViewMode] = useState({}); // { [eIdx_mIdx]: true } — converted to SQL View
  const [graphicalViolations, setGraphicalViolations] = useState({}); // { [eIdx_mIdx]: [string] }
  const [copiedKey, setCopiedKey] = useState(null); // key of measure whose SQL was just copied

  // Dynamic color palette adapting to light / dark theme
  const colors = isDark ? {
    modalBg: '#090f20',
    modalBorder: 'rgba(27, 144, 255, 0.22)',
    headerBg: '#0e1730',
    headerBorder: 'rgba(27, 144, 255, 0.15)',
    bodyBg: '#060a17',
    cardBg: '#0d152b',
    cardBorder: 'rgba(27, 144, 255, 0.18)',
    textPrimary: '#eaf0ff',
    textSecondary: '#5bbfff',
    textMuted: '#8da2c4',
    inputBg: '#080d1e',
    inputBorder: 'rgba(27, 144, 255, 0.25)',
    studioBg: '#080d1e',
    studioBorder: 'rgba(27, 144, 255, 0.25)',
    toolbarBg: '#0e1730',
    canvasBg: '#060a17',
    hintBg: '#0e1730',
    paletteBg: '#0b1328',
    paletteBorder: 'rgba(27, 144, 255, 0.2)',
    tabContainerBg: '#060a17',
    tabActiveBg: '#16254a',
    tabActiveText: '#5bbfff',
    tabInactiveText: '#8da2c4',
    chipMeasureBg: 'rgba(37, 99, 235, 0.2)',
    chipMeasureBorder: 'rgba(96, 165, 250, 0.45)',
    chipMeasureText: '#93c5fd',
    chipDimensionBg: 'rgba(16, 185, 129, 0.2)',
    chipDimensionBorder: 'rgba(52, 211, 153, 0.45)',
    chipDimensionText: '#6ee7b7',
    dragOverBg: 'rgba(14, 165, 233, 0.35)',
    dragOverBorder: '#38bdf8',
    footerBg: '#0e1730',
    footerBorder: 'rgba(27, 144, 255, 0.15)',
  } : {
    modalBg: '#ffffff',
    modalBorder: '#e2e8f0',
    headerBg: '#ffffff',
    headerBorder: '#e2e8f0',
    bodyBg: '#f8fafc',
    cardBg: '#ffffff',
    cardBorder: '#e2e8f0',
    textPrimary: '#00144A',
    textSecondary: '#0070F2',
    textMuted: '#64748b',
    inputBg: '#ffffff',
    inputBorder: '#cbd5e1',
    studioBg: '#ffffff',
    studioBorder: '#cbd5e1',
    toolbarBg: '#f8fafc',
    canvasBg: '#ffffff',
    hintBg: '#f8fafc',
    paletteBg: '#f8fafc',
    paletteBorder: '#e2e8f0',
    tabContainerBg: '#e2e8f0',
    tabActiveBg: '#ffffff',
    tabActiveText: '#0070F2',
    tabInactiveText: '#64748b',
    chipMeasureBg: '#eff6ff',
    chipMeasureBorder: '#93c5fd',
    chipMeasureText: '#1d4ed8',
    chipDimensionBg: '#f0fdf4',
    chipDimensionBorder: '#86efac',
    chipDimensionText: '#15803d',
    dragOverBg: '#eff6ff',
    dragOverBorder: '#0070F2',
    footerBg: '#ffffff',
    footerBorder: '#e2e8f0',
  };

  useEffect(() => {
    if (show && plan) {
      setEditedPlan(JSON.parse(JSON.stringify(plan)));
      setValidationState({});
      // By default open the field drawer on the right so the user immediately sees available fields
      const initialEditState = {};
      plan.entities?.forEach((ent, eIdx) => {
        ent.measures?.forEach((_, mIdx) => {
          initialEditState[`${eIdx}_${mIdx}`] = true;
        });
      });
      setEditMode(initialEditState);
    }
  }, [show, plan]);

  if (!show || !editedPlan) return null;

  const handleMeasureChange = (entityIndex, measureIndex, field, value) => {
    const updated = JSON.parse(JSON.stringify(editedPlan));
    updated.entities[entityIndex].measures[measureIndex][field] = value;
    setEditedPlan(updated);
    // Reset validation whenever formula changes
    if (field === 'formula') {
      setValidationState(prev => {
        const next = { ...prev };
        if (next[entityIndex]) next[entityIndex] = { ...next[entityIndex], [measureIndex]: { status: 'idle' } };
        return next;
      });
    }
  };

  // Replace ONLY the single dragged-onto occurrence of targetColumn at targetColIndex
  const handleReplaceSingleToken = (entityIndex, measureIndex, targetColIndex, targetColumn, newColumnName) => {
    const currentFormula = editedPlan.entities[entityIndex].measures[measureIndex].formula || '';
    const tokens = parseFormulaTokens(currentFormula);
    
    let newFormula = '';
    for (const token of tokens) {
      if (token.type === 'syntax') {
        newFormula += token.text;
      } else if (token.type === 'column') {
        if (token.colIndex === targetColIndex) {
          newFormula += `"${newColumnName}"`;
        } else {
          newFormula += `"${token.columnName}"`;
        }
      }
    }

    handleMeasureChange(entityIndex, measureIndex, 'formula', newFormula);

    setReplaceNotice({
      key: `${entityIndex}_${measureIndex}`,
      text: `Replaced occurrence #${targetColIndex + 1} ("${targetColumn}") → "${newColumnName}"`
    });
    setTimeout(() => setReplaceNotice(null), 3000);
  };

  // Append field to formula
  const handleAppendField = (entityIndex, measureIndex, colName) => {
    const current = editedPlan.entities[entityIndex].measures[measureIndex].formula || '';
    const appendText = current.endsWith(' ') || current === '' ? `"${colName}"` : ` "${colName}"`;
    handleMeasureChange(entityIndex, measureIndex, 'formula', current + appendText);

    setReplaceNotice({
      key: `${entityIndex}_${measureIndex}`,
      text: `Appended "${colName}"`
    });
    setTimeout(() => setReplaceNotice(null), 2500);
  };

  const handleValidate = async (entityIndex, measureIndex) => {
    const entity = editedPlan.entities[entityIndex];
    const measure = entity.measures[measureIndex];
    const key = `${entityIndex}_${measureIndex}`;

    setValidationState(prev => ({
      ...prev,
      [entityIndex]: { ...(prev[entityIndex] || {}), [measureIndex]: { status: 'loading' } }
    }));

    try {
      const result = await validateFormula(measure.formula, entity.based_on);

      // Capture graphical view constraint violations
      if (result.graphical_violations && result.graphical_violations.length > 0) {
        setGraphicalViolations(prev => ({ ...prev, [key]: result.graphical_violations }));
      } else {
        setGraphicalViolations(prev => { const n = { ...prev }; delete n[key]; return n; });
      }

      setValidationState(prev => ({
        ...prev,
        [entityIndex]: {
          ...(prev[entityIndex] || {}),
          [measureIndex]: {
            status: result.valid ? 'valid' : 'invalid',
            errors: result.errors || [],
            warnings: result.warnings || [],
          }
        }
      }));
    } catch {
      setValidationState(prev => ({
        ...prev,
        [entityIndex]: {
          ...(prev[entityIndex] || {}),
          [measureIndex]: { status: 'invalid', errors: ['Validation service unavailable.'], warnings: [] }
        }
      }));
    }
  };

  // Generate a SQL View CREATE statement for measures that broke Graphical View
  // Generate a SQL View CREATE statement for measures that broke Graphical View
  const generateSqlViewCode = (entity) => {
    const entityId = entity.based_on || entity.technical_name;
    
    // Explicitly list columns to avoid SELECT *
    const node = graphData?.nodes?.find(n => n.id === entity.based_on);
    const elements = node?.data?.elements || [];
    const selectColumns = elements.length > 0
      ? elements.map(e => `    "${e.name}"`).join(',\n')
      : '    *';

    // Include all measures from the entity
    const measuresSql = (entity.measures || []).map(m => {
      const colName = m.technical_name || 'CALCULATED_COL';
      const formula = m.formula || '';
      return `    ${formula} AS "${colName}"`;
    }).join(',\n');

    return (
`-- SQL View: ${entity.business_name || entity.technical_name}
-- Converted from Graphical View due to unsupported operations
CREATE VIEW "${entity.technical_name}_SQL_V" AS
SELECT
${selectColumns}${measuresSql ? ',\n' + measuresSql : ''}
FROM "${entityId}";`
    );
  };

  // Copy SQL to clipboard
  const handleCopySql = (key, sqlCode) => {
    navigator.clipboard.writeText(sqlCode).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2500);
    });
  };

  // Check if any measure requires an SQL View (complex operation / OVER)
  const isSqlViewRequired = editedPlan.entities?.some(entity =>
    entity.measures?.some(measure =>
      /OVER\s*\(/i.test(measure.formula || '')
    )
  ) || Object.keys(graphicalViolations).some(k => graphicalViolations[k]?.length > 0);

  // Check if every formula is valid before allowing Apply
  const hasBlockingFormulas = editedPlan.entities?.some((entity, eIdx) =>
    entity.measures?.some((_, mIdx) => {
      const status = validationState[eIdx]?.[mIdx]?.status;
      return status !== 'valid';
    })
  );

  // Approve & Apply is disabled if any formula is unvalidated/invalid OR if SQL View is required for complex operations
  const isApproveDisabled = hasBlockingFormulas || isSqlViewRequired || isApplying;

  const handleApprove = async () => {
    setIsApplying(true);
    try { await onApprove(editedPlan); }
    finally { setIsApplying(false); }
  };

  const getValidationStatusBadge = (eIdx, mIdx) => {
    const st = validationState[eIdx]?.[mIdx];
    if (!st || st.status === 'idle') {
      return (
        <span style={{ fontSize: 11, padding: '3px 8px', borderRadius: 6, background: isDark ? '#141f38' : '#f1f5f9', color: isDark ? '#8da2c4' : '#64748b', border: `1px solid ${isDark ? 'rgba(27,144,255,0.2)' : '#e2e8f0'}`, display: 'flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
          <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#94a3b8' }} /> Needs Validation
        </span>
      );
    }
    if (st.status === 'loading') {
      return (
        <span style={{ fontSize: 11, padding: '3px 8px', borderRadius: 6, background: isDark ? 'rgba(37,99,235,0.2)' : '#eff6ff', color: isDark ? '#60a5fa' : '#0070F2', border: `1px solid ${isDark ? 'rgba(96,165,250,0.4)' : '#bfdbfe'}`, display: 'flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
          <Loader size={11} className="spin" /> Checking syntax...
        </span>
      );
    }
    if (st.status === 'valid') {
      return (
        <span style={{ fontSize: 11, padding: '3px 8px', borderRadius: 6, background: isDark ? 'rgba(16,185,129,0.18)' : '#f0fdf4', color: isDark ? '#34d399' : '#15803d', border: `1px solid ${isDark ? 'rgba(52,211,153,0.35)' : '#bbf7d0'}`, display: 'flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
          <CheckCircle size={12} style={{ color: isDark ? '#34d399' : '#16a34a' }} /> Valid HANA Formula
        </span>
      );
    }
    return (
      <span style={{ fontSize: 11, padding: '3px 8px', borderRadius: 6, background: isDark ? 'rgba(239,68,68,0.18)' : '#fef2f2', color: isDark ? '#f87171' : '#b91c1c', border: `1px solid ${isDark ? 'rgba(248,113,113,0.35)' : '#fecaca'}`, display: 'flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
        <AlertTriangle size={12} style={{ color: isDark ? '#f87171' : '#dc2626' }} /> Invalid Syntax
      </span>
    );
  };

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 1000,
      background: isDark ? 'rgba(0, 0, 0, 0.75)' : 'rgba(0, 20, 74, 0.45)', backdropFilter: 'blur(8px)',
      display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '16px 12px',
      overflowY: 'auto',
    }}>
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 12 }}
        style={{
          margin: 'auto',
          background: colors.modalBg,
          border: `1px solid ${colors.modalBorder}`,
          borderRadius: 14,
          width: '100%',
          maxWidth: 1120,
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: isDark 
            ? '0 25px 50px -12px rgba(0, 0, 0, 0.85), 0 0 0 1px rgba(27, 144, 255, 0.15)' 
            : '0 25px 50px -12px rgba(0, 20, 74, 0.25), 0 0 0 1px rgba(0, 20, 74, 0.05)',
          overflow: 'hidden',
          transition: 'background 0.2s ease, border-color 0.2s ease',
        }}
      >
        {/* Header */}
        <div style={{ padding: '14px 22px', borderBottom: `1px solid ${colors.headerBorder}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: colors.headerBg, flexShrink: 0 }}>
          <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: editedPlan.is_error ? '#dc2626' : colors.textPrimary, display: 'flex', alignItems: 'center', gap: 9 }}>
            {editedPlan.is_error ? <AlertTriangle size={20} style={{ color: '#dc2626' }} /> : <LayoutDashboard size={20} style={{ color: isDark ? '#60a5fa' : '#0070F2' }} />}
            {editedPlan.is_error ? 'Formula Validation Error' : 'Generated KPI Plan — Review & Edit'}
          </h3>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {toggleTheme && (
              <button
                onClick={toggleTheme}
                title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
                style={{
                  background: isDark ? '#141e38' : '#f1f5f9',
                  border: `1px solid ${isDark ? 'rgba(27,144,255,0.25)' : '#cbd5e1'}`,
                  color: isDark ? '#fde047' : '#475569',
                  cursor: 'pointer',
                  borderRadius: 6,
                  padding: '5px 9px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                  fontSize: 12,
                  fontWeight: 600,
                  transition: 'all 0.15s ease'
                }}
              >
                {isDark ? <Sun size={15} /> : <Moon size={15} />}
                <span>{isDark ? 'Light' : 'Dark'}</span>
              </button>
            )}
            <button 
              onClick={onReject} 
              style={{ 
                background: isDark ? '#141e38' : '#f1f5f9', 
                border: `1px solid ${isDark ? 'rgba(27,144,255,0.25)' : '#cbd5e1'}`, 
                color: colors.textMuted, 
                cursor: 'pointer', borderRadius: 6, padding: '5px 8px', display: 'flex', alignItems: 'center',
                transition: 'all 0.15s ease'
              }}
              title="Close"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div style={{
          padding: '16px 22px',
          overflowY: 'auto',
          flex: '1 1 0%',
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          background: colors.bodyBg,
          scrollbarWidth: 'thin',
          scrollbarColor: isDark ? 'rgba(59, 130, 246, 0.4) #060a17' : '#cbd5e1 #f8fafc',
        }}>
          {/* Reasoning Summary Bar (Max 2 Lines) */}
          <div style={{
            background: editedPlan.is_error ? (isDark ? 'rgba(220,38,38,0.15)' : '#fef2f2') : (isDark ? 'rgba(0, 112, 242, 0.12)' : '#eff6ff'),
            padding: '9px 14px',
            borderRadius: 7,
            border: `1px solid ${editedPlan.is_error ? '#fecaca' : (isDark ? 'rgba(0, 112, 242, 0.3)' : '#bfdbfe')}`,
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: 12,
          }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, minWidth: 0, flex: 1 }}>
              <Sparkles size={14} style={{ color: isDark ? '#60a5fa' : '#0070F2', flexShrink: 0, marginTop: 2 }} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: editedPlan.is_error ? '#dc2626' : (isDark ? '#60a5fa' : '#0070F2'), marginRight: 6 }}>
                  Reasoning:
                </span>
                <span 
                  title={editedPlan.reasoning}
                  style={{ 
                    fontSize: 12, 
                    color: editedPlan.is_error ? '#ef4444' : (isDark ? '#eaf0ff' : '#1e40af'), 
                    fontWeight: 500,
                    display: '-webkit-box',
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                    lineHeight: 1.45,
                  }}
                >
                  {formatMaxTwoLines(editedPlan.reasoning)}
                </span>
              </div>
            </div>
            <span style={{ fontSize: 11, color: colors.textMuted, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 4, marginTop: 2 }}>
              💡 Drag fields from right panel into formula
            </span>
          </div>

          {/* Entities */}
          {!editedPlan.is_error && editedPlan.entities.map((entity, eIdx) => {
            const node = graphData?.nodes?.find(n => n.id === entity.technical_name || n.id === entity.based_on);
            const allElements = node?.data?.elements || [];

            return (
              <div key={eIdx} style={{ flexShrink: 0, background: colors.cardBg, border: `1px solid ${colors.cardBorder}`, borderRadius: 10, overflow: 'hidden', boxShadow: isDark ? '0 2px 8px rgba(0,0,0,0.4)' : '0 1px 3px rgba(0, 20, 74, 0.04)' }}>
                {/* Entity header */}
                <div style={{ padding: '12px 18px', borderBottom: `1px solid ${colors.cardBorder}`, background: isDark ? '#111d38' : '#f8fafc', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 2 }}>
                      <h3 style={{ fontSize: 15, fontWeight: 700, color: colors.textPrimary, margin: 0 }}>{entity.business_name}</h3>
                      <span style={{ fontSize: 11, padding: '2px 8px', background: isDark ? '#1d4ed8' : '#0070F2', color: 'white', borderRadius: 4, fontWeight: 700, letterSpacing: '0.3px' }}>{entity.entity_type}</span>
                    </div>
                    <div style={{ fontSize: 12, color: colors.textMuted }}>
                      Technical: <code style={{ color: colors.textPrimary, fontWeight: 600, background: isDark ? '#0b1224' : '#f1f5f9', padding: '1px 5px', borderRadius: 4 }}>{entity.technical_name}</code>
                      {' • '} Based on: <code style={{ color: colors.textPrimary, fontWeight: 600, background: isDark ? '#0b1224' : '#f1f5f9', padding: '1px 5px', borderRadius: 4 }}>{entity.based_on}</code>
                    </div>
                  </div>
                </div>

                <div style={{ padding: '16px 18px' }}>
                  {/* Measures */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                    {entity.measures.map((measure, mIdx) => {
                      const vs = validationState[eIdx]?.[mIdx];
                      const key = `${eIdx}_${mIdx}`;
                      const isPaletteOpen = editMode[key] !== false; // default open
                      const isRaw = showRawSql[key];
                      const tokens = parseFormulaTokens(measure.formula);
                      const currentFilter = fieldFilter[key] || 'all';
                      const currentSearch = (fieldSearch[key] || '').toLowerCase().trim();

                      // Filter logic: correctly maps 'Measure' and 'Dimension'
                      const filteredElements = allElements.filter(el => {
                        if (currentFilter === 'Measure' && el.type !== 'Measure') return false;
                        if (currentFilter === 'Dimension' && el.type === 'Measure') return false;
                        if (currentSearch && !el.name.toLowerCase().includes(currentSearch) && !el.label?.toLowerCase().includes(currentSearch)) return false;
                        return true;
                      });

                      const measureCount = allElements.filter(e => e.type === 'Measure').length;
                      const dimensionCount = allElements.filter(e => e.type !== 'Measure').length;

                      const borderColor = !vs || vs.status === 'idle' ? colors.cardBorder
                        : vs.status === 'loading' ? (isDark ? '#3b82f6' : '#0070F2')
                        : vs.status === 'valid' ? '#10b981' : '#ef4444';

                      return (
                        <div key={mIdx} style={{ background: colors.cardBg, borderRadius: 10, padding: 14, border: `1px solid ${borderColor}`, boxShadow: isDark ? 'none' : '0 1px 3px rgba(0,0,0,0.02)', transition: 'all 0.2s ease' }}>
                          {/* Top Name Row */}
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginBottom: 12 }}>
                            <div>
                              <label style={{ fontSize: 11, fontWeight: 700, color: colors.textMuted, display: 'block', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                                Business Name
                              </label>
                              <input
                                value={measure.business_name}
                                onChange={e => handleMeasureChange(eIdx, mIdx, 'business_name', e.target.value)}
                                style={{ width: '100%', background: colors.inputBg, border: `1px solid ${colors.inputBorder}`, color: colors.textPrimary, padding: '7px 11px', borderRadius: 6, fontSize: 13, fontWeight: 500, outline: 'none' }}
                              />
                            </div>
                            <div>
                              <label style={{ fontSize: 11, fontWeight: 700, color: colors.textMuted, display: 'block', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                                Technical Column ID
                              </label>
                              <input
                                value={measure.technical_name}
                                onChange={e => handleMeasureChange(eIdx, mIdx, 'technical_name', e.target.value.toUpperCase())}
                                style={{ width: '100%', background: colors.inputBg, border: `1px solid ${colors.inputBorder}`, color: colors.textPrimary, padding: '7px 11px', borderRadius: 6, fontFamily: 'ui-monospace, monospace', fontSize: 13, fontWeight: 600, outline: 'none' }}
                              />
                            </div>
                          </div>

                          {/* ── 2-COLUMN STUDIO LAYOUT: Left (Formula Editor) + Right (Available Fields List) ── */}
                          <div style={{
                            display: 'grid',
                            gridTemplateColumns: isPaletteOpen ? 'minmax(0, 1fr) 290px' : '1fr',
                            gap: 12,
                            alignItems: 'stretch',
                            transition: 'all 0.2s ease'
                          }}>
                            {/* LEFT COLUMN: Formula Studio */}
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
                              <div style={{
                                background: colors.studioBg,
                                border: `1px solid ${colors.studioBorder}`,
                                borderRadius: 8,
                                overflow: 'hidden',
                                boxShadow: isDark ? '0 2px 8px rgba(0,0,0,0.4)' : '0 1px 4px rgba(0, 20, 74, 0.04)',
                              }}>
                                {/* Studio Header Toolbar */}
                                <div style={{
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                  padding: '8px 12px',
                                  background: colors.toolbarBg,
                                  borderBottom: `1px solid ${colors.studioBorder}`,
                                }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <div style={{
                                      display: 'flex', alignItems: 'center', gap: 4, padding: '3px 7px',
                                      borderRadius: 5, background: isDark ? 'rgba(37, 99, 235, 0.2)' : '#eff6ff',
                                      border: `1px solid ${isDark ? 'rgba(96, 165, 250, 0.35)' : '#bfdbfe'}`,
                                      fontSize: 11, fontWeight: 700, color: isDark ? '#60a5fa' : '#0070F2', letterSpacing: '0.5px'
                                    }}>
                                      <Code size={12} /> HANA SQL
                                    </div>
                                    {getValidationStatusBadge(eIdx, mIdx)}
                                  </div>

                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                    <button
                                      onClick={() => setShowRawSql(p => ({ ...p, [key]: !p[key] }))}
                                      title="Toggle between Visual Interactive Chips and Raw SQL"
                                      style={{
                                        background: isRaw ? (isDark ? '#16254a' : '#eff6ff') : colors.cardBg,
                                        border: `1px solid ${isRaw ? (isDark ? '#3b82f6' : '#bfdbfe') : colors.inputBorder}`,
                                        color: isRaw ? (isDark ? '#60a5fa' : '#0070F2') : colors.textMuted,
                                        borderRadius: 5, padding: '4px 9px', fontSize: 11, fontWeight: 700,
                                        cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 5,
                                        boxShadow: isDark ? 'none' : '0 1px 2px rgba(0,0,0,0.04)', transition: 'all 0.15s ease'
                                      }}
                                    >
                                      {isRaw ? <Eye size={12} /> : <Code size={12} />}
                                      {isRaw ? 'Visual Editor' : 'Raw SQL'}
                                    </button>

                                    <button
                                      onClick={() => setEditMode(p => ({ ...p, [key]: !isPaletteOpen }))}
                                      style={{
                                        background: isPaletteOpen ? (isDark ? '#16254a' : '#eff6ff') : colors.cardBg,
                                        border: `1px solid ${isPaletteOpen ? (isDark ? '#3b82f6' : '#bfdbfe') : colors.inputBorder}`,
                                        color: isPaletteOpen ? (isDark ? '#60a5fa' : '#0070F2') : colors.textMuted,
                                        borderRadius: 5, padding: '4px 9px', fontSize: 11, fontWeight: 700,
                                        cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 5,
                                        boxShadow: isDark ? 'none' : '0 1px 2px rgba(0,0,0,0.04)', transition: 'all 0.15s ease'
                                      }}
                                    >
                                      <Database size={12} /> {isPaletteOpen ? 'Hide Fields' : 'Show Fields'}
                                    </button>

                                    <button
                                      onClick={() => handleValidate(eIdx, mIdx)}
                                      disabled={vs?.status === 'loading'}
                                      style={{
                                        padding: '4px 14px', borderRadius: 5, fontSize: 12, fontWeight: 700,
                                        background: 'linear-gradient(135deg, #0070F2, #0057D2)', color: 'white', border: 'none',
                                        cursor: vs?.status === 'loading' ? 'not-allowed' : 'pointer',
                                        opacity: vs?.status === 'loading' ? 0.7 : 1,
                                        boxShadow: '0 2px 8px rgba(0, 112, 242, 0.35)',
                                        display: 'flex', alignItems: 'center', gap: 5, transition: 'all 0.2s ease'
                                      }}
                                    >
                                      {vs?.status === 'loading' ? <Loader size={12} className="spin" /> : <Check size={13} />}
                                      {vs?.status === 'loading' ? 'Checking...' : 'Validate'}
                                    </button>
                                  </div>
                                </div>

                                {/* Replacement Notice Banner */}
                                <AnimatePresence>
                                  {replaceNotice && replaceNotice.key === key && (
                                    <motion.div
                                      initial={{ opacity: 0, y: -6, height: 0 }}
                                      animate={{ opacity: 1, y: 0, height: 'auto' }}
                                      exit={{ opacity: 0, y: -6, height: 0 }}
                                      style={{
                                        background: isDark ? 'rgba(0, 112, 242, 0.2)' : '#eff6ff',
                                        borderBottom: `1px solid ${isDark ? 'rgba(0, 112, 242, 0.4)' : '#bfdbfe'}`,
                                        padding: '6px 12px',
                                        display: 'flex', alignItems: 'center', gap: 7,
                                        fontSize: 11, color: isDark ? '#60a5fa' : '#1e40af', fontWeight: 600,
                                      }}
                                    >
                                      <Sparkles size={13} style={{ color: isDark ? '#60a5fa' : '#0070F2' }} />
                                      <span>{replaceNotice.text}</span>
                                    </motion.div>
                                  )}
                                </AnimatePresence>

                                {/* 1. VISUAL INTERACTIVE FORMULA TOKENS */}
                                {!isRaw ? (
                                  <div
                                    onDragOver={(e) => { e.preventDefault(); }}
                                    onDrop={(e) => {
                                      e.preventDefault();
                                      let newCol = '';
                                      try {
                                        const raw = e.dataTransfer.getData('application/json');
                                        if (raw) newCol = JSON.parse(raw).name;
                                      } catch {}
                                      if (!newCol) newCol = e.dataTransfer.getData('text/plain').replace(/"/g, '').trim();
                                      if (newCol) handleAppendField(eIdx, mIdx, newCol);
                                    }}
                                    style={{
                                      minHeight: 120,
                                      padding: '12px 14px',
                                      background: colors.canvasBg,
                                      display: 'flex',
                                      flexWrap: 'wrap',
                                      alignItems: 'center',
                                      gap: 4,
                                      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                                      fontSize: 13,
                                      lineHeight: 1.9,
                                    }}
                                  >
                                    {tokens.length === 0 && (
                                      <span style={{ color: colors.textMuted, fontSize: 13, fontStyle: 'italic' }}>
                                        No formula defined. Drag and drop fields from the right panel or toggle Raw SQL.
                                      </span>
                                    )}

                                    {tokens.map((token, tIdx) => {
                                      if (token.type === 'syntax') {
                                        return (
                                          <span key={tIdx} style={{ whiteSpace: 'pre-wrap', fontSize: 13 }}>
                                            {renderSyntaxText(token.text, isDark)}
                                          </span>
                                        );
                                      }

                                      const targetId = `${key}_${token.columnName}_${token.colIndex}`;
                                      const isDragOver = activeDropTarget === targetId;
                                      const elMeta = allElements.find(e => e.name === token.columnName);
                                      const isMeasure = elMeta ? elMeta.type === 'Measure' : true;

                                      return (
                                        <motion.span
                                          key={tIdx}
                                          draggable
                                          whileHover={{ scale: 1.02 }}
                                          onDragStart={(e) => {
                                            e.dataTransfer.setData('application/json', JSON.stringify({ name: token.columnName, type: isMeasure ? 'Measure' : 'Dimension' }));
                                            e.dataTransfer.setData('text/plain', `"${token.columnName}"`);
                                            e.dataTransfer.effectAllowed = 'copyMove';
                                          }}
                                          onDragOver={(e) => {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            setActiveDropTarget(targetId);
                                          }}
                                          onDragLeave={(e) => {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            setActiveDropTarget(null);
                                          }}
                                          onDrop={(e) => {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            setActiveDropTarget(null);
                                            let newCol = '';
                                            try {
                                              const raw = e.dataTransfer.getData('application/json');
                                              if (raw) newCol = JSON.parse(raw).name;
                                            } catch {}
                                            if (!newCol) {
                                              newCol = e.dataTransfer.getData('text/plain').replace(/"/g, '').trim();
                                            }
                                            if (newCol) {
                                              // REPLACE ONLY THIS SPECIFIC OCCURRENCE
                                              handleReplaceSingleToken(eIdx, mIdx, token.colIndex, token.columnName, newCol);
                                            }
                                          }}
                                          style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: 5,
                                            margin: '2px 3px',
                                            padding: '3px 8px',
                                            borderRadius: 5,
                                            background: isDragOver
                                              ? colors.dragOverBg
                                              : isMeasure
                                                ? colors.chipMeasureBg
                                                : colors.chipDimensionBg,
                                            border: isDragOver
                                              ? `2px dashed ${colors.dragOverBorder}`
                                              : isMeasure
                                                ? `1px solid ${colors.chipMeasureBorder}`
                                                : `1px solid ${colors.chipDimensionBorder}`,
                                            boxShadow: isDragOver 
                                              ? (isDark ? '0 0 16px rgba(56, 189, 248, 0.5)' : '0 0 0 3px rgba(0, 112, 242, 0.25), 0 4px 12px rgba(0, 112, 242, 0.15)') 
                                              : (isDark ? 'none' : '0 1px 2px rgba(0, 20, 74, 0.04)'),
                                            transform: isDragOver ? 'scale(1.05)' : 'scale(1)',
                                            color: isDragOver 
                                              ? (isDark ? '#38bdf8' : '#0070F2') 
                                              : isMeasure 
                                                ? colors.chipMeasureText 
                                                : colors.chipDimensionText,
                                            fontSize: 12,
                                            fontWeight: 700,
                                            cursor: 'grab',
                                            transition: 'all 0.15s ease',
                                            userSelect: 'none',
                                            position: 'relative',
                                          }}
                                          title={`Drag another field onto this chip to replace ONLY occurrence #${token.colIndex + 1} of "${token.columnName}"`}
                                        >
                                          {isMeasure ? <Calculator size={11} style={{ color: isDark ? '#60a5fa' : '#2563eb' }} /> : <Hash size={11} style={{ color: isDark ? '#34d399' : '#16a34a' }} />}
                                          <span>"{token.columnName}"</span>
                                          <RefreshCw size={9} style={{ opacity: 0.5, marginLeft: 2 }} />

                                          {isDragOver && (
                                            <span style={{
                                              fontSize: 9,
                                              background: '#0070F2',
                                              color: '#ffffff',
                                              padding: '1px 5px',
                                              borderRadius: 3,
                                              fontWeight: 800,
                                              marginLeft: 3,
                                              letterSpacing: '0.4px',
                                              textTransform: 'uppercase'
                                            }}>
                                              Replace #{token.colIndex + 1}
                                            </span>
                                          )}
                                        </motion.span>
                                      );
                                    })}
                                  </div>
                                ) : (
                                  /* 2. RAW SQL TEXTAREA */
                                  <textarea
                                    value={measure.formula}
                                    onChange={e => handleMeasureChange(eIdx, mIdx, 'formula', e.target.value)}
                                    rows={4}
                                    style={{
                                      width: '100%',
                                      background: colors.canvasBg,
                                      border: 'none',
                                      color: colors.textPrimary,
                                      padding: '12px 14px',
                                      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                                      fontSize: 13,
                                      lineHeight: 1.6,
                                      resize: 'vertical',
                                      outline: 'none',
                                      boxShadow: 'inset 0 1px 2px rgba(0,0,0,0.02)'
                                    }}
                                  />
                                )}

                                {/* Hint bar below formula */}
                                <div style={{
                                  padding: '7px 12px',
                                  background: colors.hintBg,
                                  borderTop: `1px solid ${colors.studioBorder}`,
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                  fontSize: 11,
                                  color: colors.textMuted
                                }}>
                                  <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                                    <Lightbulb size={12} style={{ color: isDark ? '#60a5fa' : '#0070F2' }} />
                                    <span>Drag from right list onto a chip to replace only that occurrence.</span>
                                  </span>
                                  <span style={{ fontWeight: 600, color: colors.textPrimary }}>
                                    {tokens.filter(t => t.type === 'column').length} columns referenced
                                  </span>
                                </div>
                              </div>

                              {/* Validation Errors & Warnings */}
                              {vs?.errors?.length > 0 && (
                                <div style={{ padding: '8px 12px', background: isDark ? 'rgba(239,68,68,0.15)' : '#fef2f2', borderRadius: 6, border: `1px solid ${isDark ? 'rgba(248,113,113,0.35)' : '#fecaca'}` }}>
                                  {vs.errors.map((e, i) => (
                                    <div key={i} style={{ fontSize: 11, color: isDark ? '#f87171' : '#dc2626', display: 'flex', alignItems: 'flex-start', gap: 6, marginBottom: 2 }}>
                                      <AlertTriangle size={12} style={{ marginTop: 2, flexShrink: 0 }} />
                                      <span style={{ fontWeight: 500 }}>{e}</span>
                                    </div>
                                  ))}
                                </div>
                              )}

                              {vs?.warnings?.length > 0 && (
                                <div style={{ padding: '8px 12px', background: isDark ? 'rgba(245,158,11,0.15)' : '#fffbeb', borderRadius: 6, border: `1px solid ${isDark ? 'rgba(251,191,36,0.35)' : '#fde68a'}` }}>
                                  {vs.warnings.map((w, i) => (
                                    <div key={i} style={{ fontSize: 11, color: isDark ? '#fbbf24' : '#b45309', display: 'flex', alignItems: 'flex-start', gap: 6, marginBottom: 2 }}>
                                      <AlertTriangle size={12} style={{ marginTop: 2, flexShrink: 0 }} />
                                      <span style={{ fontWeight: 500 }}>{w}</span>
                                    </div>
                                  ))}
                                </div>
                              )}

                              {/* ── GRAPHICAL VIEW CONSTRAINT WARNING & SQL VIEW ── */}
                              {((graphicalViolations[key]?.length > 0) || /OVER\s*\(/i.test(measure.formula) || sqlViewMode[key]) && (() => {
                                const isValidated = vs?.status === 'valid';
                                const sqlCode = isValidated ? generateSqlViewCode(entity, measure) : '';
                                return (
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                                    {/* Warning Message */}
                                    <motion.div
                                      initial={{ opacity: 0, y: -6 }}
                                      animate={{ opacity: 1, y: 0 }}
                                      style={{
                                        padding: '10px 14px',
                                        background: isDark ? 'rgba(245, 158, 11, 0.12)' : '#fffbeb',
                                        borderRadius: 8,
                                        border: `1px solid ${isDark ? 'rgba(251, 191, 36, 0.4)' : '#fde68a'}`,
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: 9,
                                      }}
                                    >
                                      <AlertOctagon size={16} style={{ color: isDark ? '#fbbf24' : '#d97706', flexShrink: 0 }} />
                                      <span style={{ fontSize: 12, fontWeight: 600, color: isDark ? '#fbbf24' : '#b45309', lineHeight: 1.4 }}>
                                        ⚠️ These complex operations cannot be done in Graphical View, so an SQL View is required.
                                        {!isValidated && ' Validate the formula to generate the SQL View.'}
                                      </span>
                                    </motion.div>

                                    {/* ── SQL VIEW CODE PANEL (Generated ONLY when validated) ── */}
                                    {isValidated && (
                                      <motion.div
                                        initial={{ opacity: 0, y: 6 }}
                                        animate={{ opacity: 1, y: 0 }}
                                        style={{
                                          background: isDark ? '#0b1224' : '#ffffff',
                                          borderRadius: 8,
                                          border: `1px solid ${isDark ? 'rgba(96, 165, 250, 0.25)' : '#cbd5e1'}`,
                                          overflow: 'hidden',
                                          boxShadow: isDark ? '0 4px 16px rgba(0,0,0,0.5)' : '0 2px 8px rgba(0,20,74,0.06)',
                                          display: 'flex',
                                          flexDirection: 'column',
                                          maxHeight: 250,
                                          flexShrink: 0,
                                        }}
                                      >
                                        {/* SQL View Header */}
                                        <div style={{
                                          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                                          padding: '8px 12px',
                                          background: isDark ? '#111d38' : '#f1f5f9',
                                          borderBottom: `1px solid ${isDark ? 'rgba(96, 165, 250, 0.2)' : '#e2e8f0'}`,
                                          flexShrink: 0,
                                        }}>
                                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                            <FileCode size={13} style={{ color: isDark ? '#fbbf24' : '#d97706' }} />
                                            <span style={{ fontSize: 11, fontWeight: 700, color: isDark ? '#fde047' : '#92400e', letterSpacing: '0.4px' }}>SQL VIEW</span>
                                            <span style={{
                                              fontSize: 9, padding: '1px 6px', borderRadius: 3,
                                              background: isDark ? 'rgba(245, 158, 11, 0.2)' : '#fef3c7',
                                              color: isDark ? '#fbbf24' : '#b45309',
                                              fontWeight: 700, letterSpacing: '0.5px',
                                              border: `1px solid ${isDark ? 'rgba(245, 158, 11, 0.3)' : '#fcd34d'}`
                                            }}>VALIDATED & GENERATED</span>
                                          </div>
                                          <button
                                            onClick={() => handleCopySql(key, sqlCode)}
                                            style={{
                                              background: isDark ? 'rgba(96, 165, 250, 0.15)' : '#e0f2fe',
                                              border: `1px solid ${isDark ? 'rgba(96, 165, 250, 0.3)' : '#bae6fd'}`,
                                              color: isDark ? '#93c5fd' : '#0369a1',
                                              cursor: 'pointer', borderRadius: 4, padding: '3px 8px', display: 'flex', alignItems: 'center', gap: 4,
                                              fontSize: 10, fontWeight: 600, transition: 'all 0.15s ease'
                                            }}
                                            title="Copy SQL to Clipboard"
                                          >
                                            {copiedKey === key ? <Check size={11} style={{ color: isDark ? '#34d399' : '#15803d' }} /> : <Copy size={11} />}
                                            <span style={{ color: copiedKey === key ? (isDark ? '#34d399' : '#15803d') : 'inherit' }}>
                                              {copiedKey === key ? 'Copied!' : 'Copy'}
                                            </span>
                                          </button>
                                        </div>

                                        {/* SQL Code Block with Scrollbar & Light/Dark Syntax Highlighting */}
                                        <pre style={{
                                          margin: 0, padding: '14px 16px',
                                          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                                          fontSize: 12, lineHeight: 1.7,
                                          color: isDark ? '#e2e8f0' : '#0f172a',
                                          background: isDark ? '#060a17' : '#f8fafc',
                                          overflowX: 'auto',
                                          overflowY: 'auto',
                                          flex: 1,
                                          minHeight: 0,
                                          whiteSpace: 'pre',
                                          scrollbarWidth: 'thin',
                                          scrollbarColor: isDark ? '#3b82f6 #0b1224' : '#94a3b8 #f1f5f9',
                                        }}>
                                          {sqlCode.split('\n').map((line, li) => {
                                            const highlighted = line
                                              .replace(/\b(CREATE VIEW|SELECT|FROM|AS)\b/g, (m) => `%%KW%%${m}%%/KW%%`)
                                              .replace(/\b(CASE|WHEN|THEN|ELSE|END|NULL|AND|OR|IN)\b/gi, (m) => `%%KW%%${m}%%/KW%%`)
                                              .replace(/\b(SUM|AVG|COUNT|MIN|MAX|ABS|NULLIF|OVER|PARTITION BY|DISTINCT)\b/gi, (m) => `%%FN%%${m}%%/FN%%`)
                                              .replace(/"([^"]+)"/g, (m, col) => `%%COL%%"${col}"%%/COL%%`);

                                            const parts = highlighted.split(/(%%KW%%.*?%%\/KW%%|%%FN%%.*?%%\/FN%%|%%COL%%.*?%%\/COL%%)/g);

                                            return (
                                              <div key={li} style={{ display: 'flex' }}>
                                                <span style={{ color: isDark ? '#475569' : '#94a3b8', minWidth: 28, textAlign: 'right', marginRight: 16, userSelect: 'none', fontSize: 11 }}>{li + 1}</span>
                                                <span>
                                                  {parts.map((part, pi) => {
                                                    if (part.startsWith('%%KW%%')) {
                                                      return <span key={pi} style={{ color: isDark ? '#60a5fa' : '#2563eb', fontWeight: 800 }}>{part.replace(/%%\/?KW%%/g, '')}</span>;
                                                    }
                                                    if (part.startsWith('%%FN%%')) {
                                                      return <span key={pi} style={{ color: isDark ? '#c084fc' : '#7c3aed', fontWeight: 800 }}>{part.replace(/%%\/?FN%%/g, '')}</span>;
                                                    }
                                                    if (part.startsWith('%%COL%%')) {
                                                      return <span key={pi} style={{ color: isDark ? '#34d399' : '#15803d', fontWeight: 700 }}>{part.replace(/%%\/?COL%%/g, '')}</span>;
                                                    }
                                                    if (part.trimStart().startsWith('--')) {
                                                      return <span key={pi} style={{ color: isDark ? '#64748b' : '#64748b', fontStyle: 'italic' }}>{part}</span>;
                                                    }
                                                    return <span key={pi} style={{ color: isDark ? '#e2e8f0' : '#0f172a' }}>{part}</span>;
                                                  })}
                                                </span>
                                              </div>
                                            );
                                          })}
                                        </pre>
                                      </motion.div>
                                    )}
                                  </div>
                                );
                              })()}

                              {vs?.status === 'valid' && !sqlViewMode[key] && (
                                <div style={{ fontSize: 11, color: isDark ? '#34d399' : '#15803d', display: 'flex', alignItems: 'center', gap: 5, fontWeight: 500 }}>
                                  <CheckCircle size={13} style={{ color: isDark ? '#34d399' : '#16a34a' }} /> Formula verified and valid for HANA Analytic Model.
                                  {vs.warnings?.length > 0 && <span style={{ color: isDark ? '#fbbf24' : '#b45309' }}>({vs.warnings.length} warning{vs.warnings.length > 1 ? 's' : ''})</span>}
                                </div>
                              )}

                              {vs?.status === 'valid' && sqlViewMode[key] && (
                                <div style={{ fontSize: 11, color: isDark ? '#fbbf24' : '#d97706', display: 'flex', alignItems: 'center', gap: 5, fontWeight: 500 }}>
                                  <FileCode size={13} style={{ color: isDark ? '#fbbf24' : '#d97706' }} /> Converted to SQL View. Copy the SQL code above and create an SQL View in Datasphere.
                                </div>
                              )}

                              {measure.description && (
                                <div style={{ fontSize: 11, color: colors.textMuted, fontStyle: 'italic', display: 'flex', alignItems: 'center', gap: 5 }}>
                                  <span>📝</span> {measure.description}
                                </div>
                              )}
                            </div>

                            {/* RIGHT COLUMN: Available Fields (List Layout) */}
                            <AnimatePresence>
                              {isPaletteOpen && (
                                <motion.div
                                  initial={{ opacity: 0, x: 14 }}
                                  animate={{ opacity: 1, x: 0 }}
                                  exit={{ opacity: 0, x: 14 }}
                                  style={{
                                    background: colors.paletteBg,
                                    borderRadius: 8,
                                    border: `1px solid ${colors.paletteBorder}`,
                                    overflow: 'hidden',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    minHeight: 220,
                                    maxHeight: 330,
                                    boxShadow: isDark ? '0 2px 8px rgba(0,0,0,0.4)' : '0 1px 3px rgba(0, 20, 74, 0.04)',
                                  }}
                                >
                                  {/* List Header */}
                                  <div style={{
                                    padding: '8px 10px',
                                    borderBottom: `1px solid ${colors.paletteBorder}`,
                                    background: colors.toolbarBg,
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: 6,
                                  }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                                        <Database size={12} style={{ color: isDark ? '#60a5fa' : '#0070F2' }} />
                                        <span style={{ fontSize: 11, fontWeight: 700, color: colors.textPrimary }}>Available Fields</span>
                                        <span style={{ fontSize: 10, color: colors.textMuted, fontWeight: 500 }}>({allElements.length})</span>
                                      </div>
                                    </div>

                                    {/* Search input */}
                                    <div style={{ position: 'relative', width: '100%' }}>
                                      <Search size={11} style={{ position: 'absolute', left: 7, top: 6, color: colors.textMuted }} />
                                      <input
                                        value={fieldSearch[key] || ''}
                                        onChange={e => setFieldSearch(p => ({ ...p, [key]: e.target.value }))}
                                        placeholder="Filter fields..."
                                        style={{
                                          width: '100%', background: colors.inputBg, border: `1px solid ${colors.inputBorder}`,
                                          borderRadius: 4, color: colors.textPrimary, padding: '3px 20px 3px 22px', fontSize: 10,
                                          outline: 'none', fontWeight: 500, boxSizing: 'border-box'
                                        }}
                                      />
                                      {fieldSearch[key] && (
                                        <button onClick={() => setFieldSearch(p => ({ ...p, [key]: '' }))} style={{ position: 'absolute', right: 5, top: 5, background: 'none', border: 'none', color: colors.textMuted, cursor: 'pointer', padding: 0 }}>
                                          <X size={11} />
                                        </button>
                                      )}
                                    </div>

                                    {/* Filter Segmented Control Tabs */}
                                    <div style={{ display: 'flex', background: colors.tabContainerBg, padding: 2, borderRadius: 4, width: '100%' }}>
                                      <button
                                        onClick={() => setFieldFilter(p => ({ ...p, [key]: 'all' }))}
                                        style={{
                                          flex: 1, textAlign: 'center',
                                          background: currentFilter === 'all' ? colors.tabActiveBg : 'transparent',
                                          color: currentFilter === 'all' ? colors.tabActiveText : colors.tabInactiveText,
                                          boxShadow: currentFilter === 'all' ? (isDark ? 'none' : '0 1px 2px rgba(0,0,0,0.06)') : 'none',
                                          border: 'none', borderRadius: 3, padding: '2px 0', fontSize: 9, fontWeight: 700, cursor: 'pointer'
                                        }}
                                      >
                                        All ({allElements.length})
                                      </button>
                                      <button
                                        onClick={() => setFieldFilter(p => ({ ...p, [key]: 'Measure' }))}
                                        style={{
                                          flex: 1, textAlign: 'center',
                                          background: currentFilter === 'Measure' ? colors.tabActiveBg : 'transparent',
                                          color: currentFilter === 'Measure' ? colors.tabActiveText : colors.tabInactiveText,
                                          boxShadow: currentFilter === 'Measure' ? (isDark ? 'none' : '0 1px 2px rgba(0,0,0,0.06)') : 'none',
                                          border: 'none', borderRadius: 3, padding: '2px 0', fontSize: 9, fontWeight: 700, cursor: 'pointer'
                                        }}
                                      >
                                        Measures ({measureCount})
                                      </button>
                                      <button
                                        onClick={() => setFieldFilter(p => ({ ...p, [key]: 'Dimension' }))}
                                        style={{
                                          flex: 1, textAlign: 'center',
                                          background: currentFilter === 'Dimension' ? colors.tabActiveBg : 'transparent',
                                          color: currentFilter === 'Dimension' ? colors.tabActiveText : colors.tabInactiveText,
                                          boxShadow: currentFilter === 'Dimension' ? (isDark ? 'none' : '0 1px 2px rgba(0,0,0,0.06)') : 'none',
                                          border: 'none', borderRadius: 3, padding: '2px 0', fontSize: 9, fontWeight: 700, cursor: 'pointer'
                                        }}
                                      >
                                        Dimensions ({dimensionCount})
                                      </button>
                                    </div>
                                  </div>

                                  {/* Field Vertical List */}
                                  <div style={{
                                    flex: 1,
                                    minHeight: 0,
                                    overflowY: 'auto',
                                    padding: '5px 6px',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: 4,
                                  }}>
                                    {filteredElements.length === 0 ? (
                                      <span style={{ fontSize: 10, color: colors.textMuted, padding: '12px 6px', textAlign: 'center' }}>
                                        No fields matching "{fieldSearch[key]}".
                                      </span>
                                    ) : (
                                      filteredElements.map(el => {
                                        const isM = el.type === 'Measure';
                                        return (
                                          <motion.div
                                            key={el.name}
                                            draggable
                                            whileHover={{ scale: 1.01, x: 2 }}
                                            whileTap={{ scale: 0.98 }}
                                            onDragStart={(e) => {
                                              e.dataTransfer.setData('application/json', JSON.stringify({ name: el.name, type: isM ? 'Measure' : 'Dimension', label: el.label }));
                                              e.dataTransfer.setData('text/plain', `"${el.name}"`);
                                              e.dataTransfer.effectAllowed = 'copyMove';
                                            }}
                                            onClick={() => handleAppendField(eIdx, mIdx, el.name)}
                                            style={{
                                              fontSize: 11,
                                              fontWeight: 600,
                                              padding: '5px 8px',
                                              borderRadius: 5,
                                              background: isDark 
                                                ? (isM ? 'rgba(37, 99, 235, 0.12)' : 'rgba(16, 185, 129, 0.12)') 
                                                : '#ffffff',
                                              border: `1px solid ${isDark ? (isM ? 'rgba(96, 165, 250, 0.3)' : 'rgba(52, 211, 153, 0.3)') : (isM ? '#bfdbfe' : '#bbf7d0')}`,
                                              color: isDark ? (isM ? '#93c5fd' : '#6ee7b7') : (isM ? '#1d4ed8' : '#15803d'),
                                              cursor: 'grab',
                                              display: 'flex',
                                              alignItems: 'center',
                                              justifyContent: 'space-between',
                                              gap: 6,
                                              userSelect: 'none',
                                              boxShadow: isDark ? 'none' : '0 1px 2px rgba(0, 20, 74, 0.03)',
                                              transition: 'all 0.12s ease',
                                            }}
                                            title={`${el.label || el.name} (${isM ? 'Measure' : 'Dimension'}) — Drag onto formula token to replace, or click to append`}
                                          >
                                            <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0, overflow: 'hidden' }}>
                                              <span style={{ opacity: 0.4, color: colors.textMuted, fontSize: 10, cursor: 'grab' }}>⠿</span>
                                              {isM ? <Calculator size={11} style={{ color: isDark ? '#60a5fa' : '#2563eb', flexShrink: 0 }} /> : <Hash size={11} style={{ color: isDark ? '#34d399' : '#16a34a', flexShrink: 0 }} />}
                                              <span style={{ color: colors.textPrimary, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontSize: 11 }}>
                                                {el.name}
                                              </span>
                                            </div>
                                            <span style={{
                                              fontSize: 8,
                                              padding: '1px 4px',
                                              borderRadius: 3,
                                              background: isDark 
                                                ? (isM ? 'rgba(59, 130, 246, 0.25)' : 'rgba(16, 185, 129, 0.25)')
                                                : (isM ? '#dbeafe' : '#dcfce7'),
                                              color: isDark
                                                ? (isM ? '#bfdbfe' : '#a7f3d0')
                                                : (isM ? '#1e40af' : '#166534'),
                                              fontWeight: 800,
                                              letterSpacing: '0.3px',
                                              flexShrink: 0,
                                            }}>
                                              {isM ? 'MEASURE' : 'DIM'}
                                            </span>
                                          </motion.div>
                                        );
                                      })
                                    )}
                                  </div>
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div style={{ padding: '12px 22px', borderTop: `1px solid ${colors.footerBorder}`, background: colors.footerBg, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexShrink: 0 }}>
          <p style={{ fontSize: 12, color: colors.textMuted, margin: 0, fontWeight: 500 }}>
            {editedPlan.is_error 
              ? '⛔ Please fix the formula in your chat instruction and try again.'
              : (hasBlockingFormulas
                  ? '⛔ Please validate all formulas before applying.'
                  : (isSqlViewRequired
                      ? '⛔ Complex operations detected (SQL View required). Direct Approve & Apply is disabled.'
                      : '✅ All formulas verified. Ready to apply to Datasphere model.'))}
          </p>
          <div style={{ display: 'flex', gap: 12 }}>
            <button
              onClick={onReject}
              style={{ padding: '7px 16px', background: isDark ? '#141e38' : '#f8fafc', border: `1px solid ${colors.inputBorder}`, color: colors.textMuted, borderRadius: 6, cursor: 'pointer', fontWeight: 600, fontSize: 12, transition: 'all 0.15s ease' }}
            >
              {editedPlan.is_error ? 'Close' : 'Cancel'}
            </button>
            {!editedPlan.is_error && (
              <button
                onClick={handleApprove}
                disabled={isApproveDisabled}
                style={{
                  padding: '7px 20px',
                  background: isApproveDisabled ? (isDark ? '#334155' : '#94a3b8') : 'linear-gradient(135deg, #10b981, #059669)',
                  border: 'none', color: 'white', borderRadius: 6,
                  cursor: isApproveDisabled ? 'not-allowed' : 'pointer',
                  fontWeight: 700, fontSize: 12, display: 'flex', alignItems: 'center', gap: 7,
                  boxShadow: isApproveDisabled ? 'none' : '0 2px 10px rgba(16, 185, 129, 0.35)',
                  opacity: isApproveDisabled ? 0.65 : 1,
                  transition: 'all 0.2s ease',
                }}
                title={isSqlViewRequired ? "Approve & Apply is disabled because Graphical View does not support complex window operations" : "Apply to Datasphere model"}
              >
                {isApplying ? <Loader size={15} className="spin" /> : <Check size={16} />}
                {isApplying ? 'Applying...' : 'Approve & Apply'}
              </button>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
}
