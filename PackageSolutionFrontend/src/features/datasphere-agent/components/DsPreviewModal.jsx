import React, { useMemo, useRef, useCallback, useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Search, ChevronUp, ChevronDown, GitCompare, ArrowUpCircle, ArrowDownCircle, Minus, Plus } from 'lucide-react';

// ─────────────────────────────────────────────────────────────────────────────
// DIFF ENGINE  —  Recursive Divide-and-Conquer
//
// Root cause of "5000+ modifications" bug:
//   Adding a column touches TWO places (definitions + businessLayerDefinitions).
//   When Python adds a key at the end of a dict, the PREVIOUS last entry gains a
//   trailing comma (e.g. `}` → `},`).  This creates two small change regions
//   separated by thousands of unchanged lines.  The simple prefix+suffix approach
//   includes those thousands of unchanged lines in the "middle", which exceeds
//   MAX_MID and falls back to block-diff → 5000+ false changes.
//
// Fix — recursive divide and conquer:
//   1. Strip identical prefix and suffix  (O(n) scans)
//   2. If middle is small → run LCS directly
//   3. If middle is large → find the longest "stable zone" (consecutive
//      identical lines shared by both sides) inside the middle and use it
//      as a split anchor.  Recurse on each sub-section.  Continue until
//      every chunk is small enough for direct LCS.
//
//   For a "add one column" edit each final chunk is ~5-15 lines even in a
//   6000-line file  →  perfect diff, instant speed.
// ─────────────────────────────────────────────────────────────────────────────

// Maximum lines for a direct O(m*n) LCS chunk.
const LCS_MAX = 300;
// Minimum length of a consecutive matching run to use as a split anchor.
const STABLE_MIN = 12;

// Run LCS on two small arrays and return aligned diff rows.
function lcsChunk(origChunk, currChunk) {
  const m = origChunk.length;
  const n = currChunk.length;
  if (m === 0 && n === 0) return { orig: [], curr: [] };

  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++)
      dp[i][j] = origChunk[i-1] === currChunk[j-1]
        ? dp[i-1][j-1] + 1
        : Math.max(dp[i-1][j], dp[i][j-1]);

  const oD = [], cD = [];
  let i = m, j = n;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && origChunk[i-1] === currChunk[j-1]) {
      oD.unshift({ text: origChunk[i-1], status: 'same' });
      cD.unshift({ text: currChunk[j-1], status: 'same' });
      i--; j--;
    } else if (j > 0 && (i === 0 || dp[i][j-1] >= dp[i-1][j])) {
      cD.unshift({ text: currChunk[j-1], status: 'added' });
      oD.unshift({ text: '', status: 'placeholder' });
      j--;
    } else {
      oD.unshift({ text: origChunk[i-1], status: 'removed' });
      cD.unshift({ text: '', status: 'placeholder' });
      i--;
    }
  }

  // Collapse adjacent removed+added → modified
  const fO = [], fC = [];
  let k = 0;
  while (k < oD.length) {
    const o = oD[k], c = cD[k], on = oD[k+1], cn = cD[k+1];
    if (o?.status === 'removed' && c?.status === 'placeholder' &&
        on?.status === 'placeholder' && cn?.status === 'added') {
      fO.push({ text: o.text, status: 'modified' });
      fC.push({ text: cn.text, status: 'modified' });
      k += 2;
    } else {
      fO.push(o);
      fC.push(c || { text: '', status: 'placeholder' });
      k++;
    }
  }
  return { orig: fO, curr: fC };
}

// Find the longest run of consecutive identical lines between origArr and currArr
// that is at least STABLE_MIN long.  Returns { oi, ci, len } or null.
function findStableZone(origArr, currArr) {
  // Build inverted index: line content → list of positions in currArr
  const currIdx = new Map();
  currArr.forEach((line, j) => {
    if (!currIdx.has(line)) currIdx.set(line, []);
    currIdx.get(line).push(j);
  });

  let best = null;
  const om = origArr.length;

  for (let oi = 0; oi < om; oi++) {
    const positions = currIdx.get(origArr[oi]);
    if (!positions) continue;
    for (const ci of positions) {
      // Count how long the run extends from (oi, ci)
      let len = 0;
      while (oi + len < origArr.length && ci + len < currArr.length &&
             origArr[oi + len] === currArr[ci + len]) len++;
      if (len >= STABLE_MIN && (!best || len > best.len)) {
        best = { oi, ci, len };
      }
    }
  }
  return best;
}

// Recursively diff origArr vs currArr, splitting on stable zones when the
// section is too large for direct LCS.
function recursiveDiff(origArr, currArr, depth = 0) {
  const m = origArr.length;
  const n = currArr.length;
  if (m === 0 && n === 0) return { orig: [], curr: [] };

  // Strip local prefix
  let pre = 0;
  while (pre < m && pre < n && origArr[pre] === currArr[pre]) pre++;

  // Strip local suffix
  let suf = 0;
  while (suf < m - pre && suf < n - pre &&
         origArr[m-1-suf] === currArr[n-1-suf]) suf++;

  const oMid = origArr.slice(pre, suf > 0 ? m - suf : m);
  const cMid = currArr.slice(pre, suf > 0 ? n - suf : n);

  const preRows = origArr.slice(0, pre).map(t => ({ text: t, status: 'same' }));
  const cPreRows = currArr.slice(0, pre).map(t => ({ text: t, status: 'same' }));
  const sufRows = origArr.slice(m - suf).map(t => ({ text: t, status: 'same' }));
  const cSufRows = currArr.slice(n - suf).map(t => ({ text: t, status: 'same' }));

  if (oMid.length === 0 && cMid.length === 0) {
    return { orig: [...preRows, ...sufRows], curr: [...cPreRows, ...cSufRows] };
  }

  // Small enough → direct LCS
  if (oMid.length <= LCS_MAX && cMid.length <= LCS_MAX) {
    const { orig: mo, curr: mc } = lcsChunk(oMid, cMid);
    return { orig: [...preRows, ...mo, ...sufRows], curr: [...cPreRows, ...mc, ...cSufRows] };
  }

  // Too large — find a stable zone anchor to split on
  if (depth < 8) {
    const zone = findStableZone(oMid, cMid);
    if (zone) {
      const { oi, ci, len } = zone;
      const sub1 = recursiveDiff(oMid.slice(0, oi), cMid.slice(0, ci), depth + 1);
      const stable = oMid.slice(oi, oi + len).map(t => ({ text: t, status: 'same' }));
      const sub2 = recursiveDiff(oMid.slice(oi + len), cMid.slice(ci + len), depth + 1);
      return {
        orig: [...preRows, ...sub1.orig, ...stable, ...sub2.orig, ...sufRows],
        curr: [...cPreRows, ...sub1.curr, ...stable, ...sub2.curr, ...cSufRows],
      };
    }
  }

  // No stable zone — block fallback (rare, only if the whole file truly changed)
  const oBlock = oMid.map(t => ({ text: t, status: 'removed' }));
  const cBlock = cMid.map(t => ({ text: t, status: 'added' }));
  while (oBlock.length < cBlock.length) oBlock.push({ text: '', status: 'placeholder' });
  while (cBlock.length < oBlock.length) cBlock.push({ text: '', status: 'placeholder' });
  return { orig: [...preRows, ...oBlock, ...sufRows], curr: [...cPreRows, ...cBlock, ...cSufRows] };
}


function computeLineDiff(originalStr, currentStr) {
  const origLines = (originalStr || '').split('\n');
  const currLines = (currentStr || '').split('\n');
  const { orig, curr } = recursiveDiff(origLines, currLines);
  return { origLines: orig, currLines: curr };
}



// ─────────────────────────────────────────────────────────────────────────────
// DIFF STATS
// ─────────────────────────────────────────────────────────────────────────────
function getDiffStats(origLines, currLines) {
  let added = 0, removed = 0, modified = 0;
  origLines.forEach(l => { if (l.status === 'removed') removed++; if (l.status === 'modified') modified++; });
  currLines.forEach(l => { if (l.status === 'added') added++; });
  return { added, removed, modified };
}

// ─────────────────────────────────────────────────────────────────────────────
// HTML ESCAPE + SEARCH HIGHLIGHT
// ─────────────────────────────────────────────────────────────────────────────
function escapeHtml(str) {
  return str.replace(/[&<>'"]/g, t => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[t] || t);
}

function highlightSearch(text, query) {
  if (!query) return escapeHtml(text);
  const escaped = escapeHtml(text);
  const regex = new RegExp(`(${query.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')})`, 'gi');
  return escaped.replace(regex, '<mark class="ds-search-mark">$1</mark>');
}

// ─────────────────────────────────────────────────────────────────────────────
// LINE COLOUR MAP
// ─────────────────────────────────────────────────────────────────────────────
const LINE_STYLES = {
  same:        { bg: 'transparent',              gutter: 'transparent',           sym: '',  symColor: 'transparent' },
  added:       { bg: 'rgba(34,197,94,0.13)',      gutter: 'rgba(34,197,94,0.35)',  sym: '+', symColor: '#22c55e' },
  removed:     { bg: 'rgba(239,68,68,0.13)',      gutter: 'rgba(239,68,68,0.35)', sym: '-', symColor: '#ef4444' },
  modified:    { bg: 'rgba(234,179,8,0.12)',      gutter: 'rgba(234,179,8,0.35)', sym: '~', symColor: '#eab308' },
  placeholder: { bg: 'rgba(100,100,100,0.04)',    gutter: 'transparent',           sym: '',  symColor: 'transparent' },
};

// ─────────────────────────────────────────────────────────────────────────────
// CODE PANEL — renders a column of diff lines as an HTML table
// ─────────────────────────────────────────────────────────────────────────────
const CodePanel = React.forwardRef(({ lines, searchQuery, panelClass }, ref) => (
  <div
    ref={ref}
    className={`ds-diff-panel ${panelClass}`}
    style={{
      flex: 1,
      overflowY: 'auto',
      overflowX: 'auto',
      fontFamily: "'JetBrains Mono', 'Fira Code', 'Cascadia Code', monospace",
      fontSize: 12,
      lineHeight: '20px',
      background: 'var(--bg-input)',
    }}
  >
    <table style={{ borderCollapse: 'collapse', width: '100%', tableLayout: 'fixed' }}>
      <colgroup>
        <col style={{ width: 34 }} />  {/* gutter */}
        <col style={{ width: 44 }} />  {/* line number */}
        <col />                         {/* code */}
      </colgroup>
      <tbody>
        {lines.map((line, idx) => {
          const s = LINE_STYLES[line.status] || LINE_STYLES.same;
          const isChange = line.status !== 'same' && line.status !== 'placeholder';
          const lineNum  = line.status !== 'placeholder' ? idx + 1 : '';
          const html     = line.status !== 'placeholder' ? highlightSearch(line.text, searchQuery) : '';

          return (
            <tr
              key={idx}
              style={{ background: s.bg }}
              {...(isChange ? { 'data-change': 'true' } : {})}
            >
              {/* Gutter */}
              <td style={{
                background: s.gutter,
                textAlign: 'center',
                color: s.symColor,
                fontWeight: 700,
                fontSize: 11,
                userSelect: 'none',
                verticalAlign: 'top',
                lineHeight: '20px',
              }}>
                {s.sym}
              </td>

              {/* Line number */}
              <td style={{
                color: 'var(--text-muted)',
                opacity: 0.45,
                textAlign: 'right',
                paddingRight: 10,
                paddingLeft: 4,
                userSelect: 'none',
                fontSize: 10,
                verticalAlign: 'top',
                lineHeight: '20px',
                whiteSpace: 'nowrap',
              }}>
                {lineNum}
              </td>

              {/* Code */}
              <td
                style={{
                  color: 'var(--text-primary)',
                  paddingLeft: 8,
                  paddingRight: 16,
                  whiteSpace: 'pre',
                  verticalAlign: 'top',
                  lineHeight: '20px',
                }}
                dangerouslySetInnerHTML={{ __html: html || '&nbsp;' }}
              />
            </tr>
          );
        })}
      </tbody>
    </table>
  </div>
));
CodePanel.displayName = 'CodePanel';

// ─────────────────────────────────────────────────────────────────────────────
// MAIN COMPONENT
// ─────────────────────────────────────────────────────────────────────────────
const DsPreviewModal = ({
  show,
  onClose,
  previewSearch,
  setPreviewSearch,
  debouncedSearch,
  matchCount,
  currentMatchIndex,
  onNextMatch,
  onPrevMatch,
  originalJsonString,
  currentJsonString,
  getHighlightedJSON,
}) => {
  // Diff
  const { origLines, currLines } = useMemo(
    () => computeLineDiff(originalJsonString, currentJsonString),
    [originalJsonString, currentJsonString],
  );
  const stats = useMemo(() => getDiffStats(origLines, currLines), [origLines, currLines]);

  // Change navigation list
  const changeLineIndices = useMemo(() => {
    const indices = [];
    const maxLen = Math.max(origLines.length, currLines.length);
    for (let i = 0; i < maxLen; i++) {
      const o = origLines[i];
      const c = currLines[i];
      if ((o && o.status !== 'same' && o.status !== 'placeholder') ||
          (c && c.status !== 'same' && c.status !== 'placeholder')) {
        indices.push(i);
      }
    }
    return indices;
  }, [origLines, currLines]);

  const [changeNavIndex, setChangeNavIndex] = useState(0);
  const [mobileTab, setMobileTab] = useState('original');

  // Refs
  const origPanelRef   = useRef(null);
  const currPanelRef   = useRef(null);
  const searchInputRef = useRef(null);
  const isSyncing      = useRef(false);

  // Synchronized scroll
  const syncScroll = useCallback((source, target) => {
    if (isSyncing.current) return;
    isSyncing.current = true;
    if (target) { target.scrollTop = source.scrollTop; target.scrollLeft = source.scrollLeft; }
    requestAnimationFrame(() => { isSyncing.current = false; });
  }, []);

  useEffect(() => {
    const orig = origPanelRef.current;
    const curr = currPanelRef.current;
    if (!orig || !curr) return;
    const onOrig = () => syncScroll(orig, curr);
    const onCurr = () => syncScroll(curr, orig);
    orig.addEventListener('scroll', onOrig, { passive: true });
    curr.addEventListener('scroll', onCurr, { passive: true });
    return () => { orig.removeEventListener('scroll', onOrig); curr.removeEventListener('scroll', onCurr); };
  }, [show, syncScroll]);

  // Scroll to a specific change row in both panels
  const scrollToChange = useCallback((idx) => {
    [origPanelRef.current, currPanelRef.current].forEach(panel => {
      if (!panel) return;
      const rows = panel.querySelectorAll('[data-change="true"]');
      const row  = rows[idx];
      if (row) {
        row.scrollIntoView({ behavior: 'smooth', block: 'center' });
        row.style.outline = '2px solid var(--blue-6)';
        setTimeout(() => { if (row) row.style.outline = ''; }, 1200);
      }
    });
  }, []);

  const handleNextChange = useCallback(() => {
    if (!changeLineIndices.length) return;
    const next = (changeNavIndex + 1) % changeLineIndices.length;
    setChangeNavIndex(next);
    scrollToChange(next);
  }, [changeNavIndex, changeLineIndices, scrollToChange]);

  const handlePrevChange = useCallback(() => {
    if (!changeLineIndices.length) return;
    const prev = (changeNavIndex - 1 + changeLineIndices.length) % changeLineIndices.length;
    setChangeNavIndex(prev);
    scrollToChange(prev);
  }, [changeNavIndex, changeLineIndices, scrollToChange]);

  // Focus search + reset on open
  useEffect(() => {
    if (show) {
      setTimeout(() => searchInputRef.current?.focus(), 150);
      setChangeNavIndex(0);
    }
  }, [show]);

  // Keyboard shortcuts
  useEffect(() => {
    if (!show) return;
    const handler = (e) => {
      if (e.key === 'Escape') onClose();
      if ((e.ctrlKey || e.metaKey) && e.key === 'f') { e.preventDefault(); searchInputRef.current?.focus(); }
      if (e.key === 'F3') { e.preventDefault(); e.shiftKey ? onPrevMatch() : onNextMatch(); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [show, onClose, onNextMatch, onPrevMatch]);

  const totalChanges = changeLineIndices.length;

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          key="ds-preview-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          style={{
            position: 'fixed', inset: 0,
            background: 'rgba(0,0,0,0.6)',
            backdropFilter: 'blur(8px)',
            WebkitBackdropFilter: 'blur(8px)',
            zIndex: 1000,
            display: 'flex',
            alignItems: 'stretch',
            justifyContent: 'center',
          }}
          onClick={e => { if (e.target === e.currentTarget) onClose(); }}
        >
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            transition={{ duration: 0.22, ease: [0.4, 0, 0.2, 1] }}
            style={{
              width: '100%', maxWidth: 1400, margin: '0 auto',
              height: '100vh', display: 'flex', flexDirection: 'column',
              background: 'var(--bg-modal)',
              border: '1px solid var(--border-modal)',
              boxShadow: 'var(--shadow-modal)',
              overflow: 'hidden',
            }}
            className="ds-preview-root"
          >

            {/* ── HEADER ── */}
            <div style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              padding: '0 16px', height: 52,
              borderBottom: '1px solid var(--border-glass)',
              background: 'var(--bg-strip)',
              flexShrink: 0, gap: 12, flexWrap: 'wrap',
            }}>
              {/* Title + stat chips */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <GitCompare size={18} style={{ color: 'var(--blue-6)', flexShrink: 0 }} />
                <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)', whiteSpace: 'nowrap' }}>
                  Change Preview
                </span>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} className="ds-diff-stats">
                  {stats.added > 0 && (
                    <span style={{ fontSize: 11, fontWeight: 600, color: '#22c55e', background: 'rgba(34,197,94,0.12)', borderRadius: 4, padding: '1px 7px', border: '1px solid rgba(34,197,94,0.25)' }}>
                      +{stats.added} added
                    </span>
                  )}
                  {stats.removed > 0 && (
                    <span style={{ fontSize: 11, fontWeight: 600, color: '#ef4444', background: 'rgba(239,68,68,0.12)', borderRadius: 4, padding: '1px 7px', border: '1px solid rgba(239,68,68,0.25)' }}>
                      -{stats.removed} removed
                    </span>
                  )}
                  {stats.modified > 0 && (
                    <span style={{ fontSize: 11, fontWeight: 600, color: '#eab308', background: 'rgba(234,179,8,0.12)', borderRadius: 4, padding: '1px 7px', border: '1px solid rgba(234,179,8,0.25)' }}>
                      ~{stats.modified} modified
                    </span>
                  )}
                  {totalChanges === 0 && (
                    <span style={{ fontSize: 11, color: 'var(--text-muted)', padding: '1px 7px' }}>No changes</span>
                  )}
                </div>
              </div>

              {/* Search + change nav + close */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                {/* Search */}
                <div
                  className="ds-search-bar"
                  style={{
                    display: 'flex', alignItems: 'center', position: 'relative',
                    height: 32, background: 'var(--bg-input)',
                    border: '1px solid var(--border-input)', borderRadius: 6, minWidth: 160,
                  }}
                >
                  <Search size={13} style={{ position: 'absolute', left: 8, color: 'var(--text-muted)' }} />
                  <input
                    ref={searchInputRef}
                    type="text"
                    placeholder="Search… (Ctrl+F)"
                    value={previewSearch}
                    onChange={e => setPreviewSearch(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') { e.shiftKey ? onPrevMatch() : onNextMatch(); }
                      if (e.key === 'Escape') setPreviewSearch('');
                    }}
                    style={{
                      width: '100%', height: '100%',
                      paddingLeft: 28, paddingRight: debouncedSearch ? 82 : 8,
                      fontSize: 12, color: 'var(--text-primary)',
                      background: 'transparent', border: 'none', outline: 'none', fontFamily: 'inherit',
                    }}
                  />
                  {debouncedSearch && (
                    <div style={{ position: 'absolute', right: 4, display: 'flex', alignItems: 'center', gap: 2 }}>
                      <span style={{ fontSize: 10, color: 'var(--text-muted)', marginRight: 2 }}>
                        {matchCount > 0 ? `${currentMatchIndex + 1}/${matchCount}` : '0/0'}
                      </span>
                      <button className="icon-btn" onClick={onPrevMatch} title="Prev match (Shift+F3)" style={{ width: 22, height: 22, minWidth: 22 }}>
                        <ChevronUp size={12} />
                      </button>
                      <button className="icon-btn" onClick={onNextMatch} title="Next match (F3)" style={{ width: 22, height: 22, minWidth: 22 }}>
                        <ChevronDown size={12} />
                      </button>
                    </div>
                  )}
                </div>

                {/* Change navigator */}
                {totalChanges > 0 && (
                  <div
                    className="ds-change-nav"
                    style={{
                      display: 'flex', alignItems: 'center', gap: 4,
                      padding: '0 8px', height: 32,
                      background: 'var(--bg-checked)',
                      border: '1px solid var(--blue-6)', borderRadius: 6,
                    }}
                  >
                    <button className="icon-btn" onClick={handlePrevChange} title="Previous change" style={{ width: 22, height: 22, minWidth: 22, color: 'var(--blue-6)' }}>
                      <ArrowUpCircle size={14} />
                    </button>
                    <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--blue-6)', whiteSpace: 'nowrap' }}>
                      {changeNavIndex + 1} / {totalChanges}
                    </span>
                    <button className="icon-btn" onClick={handleNextChange} title="Next change" style={{ width: 22, height: 22, minWidth: 22, color: 'var(--blue-6)' }}>
                      <ArrowDownCircle size={14} />
                    </button>
                  </div>
                )}

                {/* Close */}
                <button className="icon-btn" onClick={onClose} title="Close (Esc)"
                  style={{ width: 32, height: 32, minWidth: 32, borderRadius: 6 }}>
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* ── LEGEND BAR ── */}
            <div
              className="ds-legend-bar"
              style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                padding: '0 16px', height: 36,
                borderBottom: '1px solid var(--border-glass)',
                background: 'var(--bg-card)', flexShrink: 0, gap: 12, flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                {[
                  { color: '#ef4444', bg: 'rgba(239,68,68,0.4)', label: 'Removed' },
                  { color: '#eab308', bg: 'rgba(234,179,8,0.4)',  label: 'Modified' },
                  { color: '#22c55e', bg: 'rgba(34,197,94,0.4)',  label: 'Added' },
                ].map(({ color, bg, label }) => (
                  <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <div style={{ width: 10, height: 10, borderRadius: 2, background: bg, border: `1px solid ${color}` }} />
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{label}</span>
                  </div>
                ))}
              </div>
              <span className="ds-kb-hint" style={{ fontSize: 10, color: 'var(--text-muted)', opacity: 0.6 }}>
                Navigate changes · Ctrl+F Search · Esc Close
              </span>
            </div>

            {/* ── MOBILE TABS ── */}
            <div className="ds-mobile-tabs" style={{ display: 'none', flexShrink: 0 }}>
              {['original', 'updated'].map(tab => (
                <button
                  key={tab}
                  className={`ds-tab-btn${mobileTab === tab ? ' ds-tab-active' : ''}`}
                  onClick={() => setMobileTab(tab)}
                >
                  {tab.charAt(0).toUpperCase() + tab.slice(1)}
                </button>
              ))}
            </div>

            {/* ── PANELS ── */}
            <div
              className="ds-preview-panels"
              style={{ flex: 1, display: 'grid', gridTemplateColumns: '1fr 1fr', minHeight: 0, overflow: 'hidden' }}
            >
              {/* Original */}
              <div
                className={`ds-panel-wrapper${mobileTab === 'updated' ? ' ds-hide-mobile' : ''}`}
                style={{ display: 'flex', flexDirection: 'column', borderRight: '1px solid var(--border-glass)', minWidth: 0, overflow: 'hidden' }}
              >
                <div style={{ padding: '6px 16px', fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', background: 'var(--bg-strip)', borderBottom: '1px solid var(--border-glass)', flexShrink: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Minus size={13} style={{ color: '#ef4444' }} /> Original
                </div>
                <CodePanel ref={origPanelRef} lines={origLines} searchQuery={debouncedSearch} panelClass="ds-original-json-panel" />
              </div>

              {/* Updated */}
              <div
                className={`ds-panel-wrapper${mobileTab === 'original' ? ' ds-hide-mobile' : ''}`}
                style={{ display: 'flex', flexDirection: 'column', minWidth: 0, overflow: 'hidden' }}
              >
                <div style={{ padding: '6px 16px', fontSize: 12, fontWeight: 700, color: '#22c55e', background: 'rgba(34,197,94,0.06)', borderBottom: '1px solid rgba(34,197,94,0.2)', flexShrink: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Plus size={13} style={{ color: '#22c55e' }} /> Updated
                </div>
                <CodePanel ref={currPanelRef} lines={currLines} searchQuery={debouncedSearch} panelClass="ds-current-json-panel" />
              </div>
            </div>

            {/* ── FOOTER ── */}
            <div style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              padding: '0 16px', height: 36,
              borderTop: '1px solid var(--border-glass)',
              background: 'var(--bg-strip)', flexShrink: 0, gap: 8, flexWrap: 'wrap',
            }}>
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {origLines.filter(l => l.status !== 'placeholder').length} lines original
                &nbsp;·&nbsp;
                {currLines.filter(l => l.status !== 'placeholder').length} lines updated
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                {totalChanges > 0 && (
                  <>
                    <button onClick={handlePrevChange} style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '3px 10px', borderRadius: 5, background: 'var(--bg-input)', border: '1px solid var(--border-glass)', fontSize: 11, fontWeight: 600, color: 'var(--text-primary)', cursor: 'pointer' }}>
                      <ArrowUpCircle size={12} /> Prev change
                    </button>
                    <button onClick={handleNextChange} style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '3px 10px', borderRadius: 5, background: 'var(--blue-6)', border: '1px solid var(--blue-7)', fontSize: 11, fontWeight: 600, color: '#fff', cursor: 'pointer' }}>
                      Next change <ArrowDownCircle size={12} />
                    </button>
                  </>
                )}
                <button onClick={onClose} style={{ padding: '3px 12px', borderRadius: 5, background: 'var(--bg-input)', border: '1px solid var(--border-glass)', fontSize: 11, fontWeight: 600, color: 'var(--text-primary)', cursor: 'pointer' }}>
                  Close
                </button>
              </div>
            </div>

          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default DsPreviewModal;
