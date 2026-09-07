import React from 'react';
import ReactECharts from 'echarts-for-react';
import { Loader2 } from 'lucide-react';
import { useTheme } from '../../../context/ThemeContext';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4'];
const REGIONS = ['North America', 'Europe', 'Asia Pacific', 'Latin America', 'Middle East'];
const PRODUCTS = ['Product Alpha', 'Product Beta', 'Product Gamma', 'Product Delta', 'Product Epsilon', 'Product Zeta'];
const STAGES = ['Awareness', 'Interest', 'Consideration', 'Intent', 'Purchase'];

// Generates a smooth upward-trending series with slight noise
const trendSeries = (base, count, growth = 0.08, noise = 0.12) => {
  return Array.from({ length: count }, (_, i) => {
    const trend = base * Math.pow(1 + growth, i);
    const jitter = trend * noise * (Math.random() - 0.5);
    return Math.round(trend + jitter);
  });
};

const generateMockData = (dimensions, measures, type) => {
  if (dimensions.length === 0) dimensions = ['Category'];
  if (measures.length === 0) measures = ['Value'];

  const t = type.toLowerCase();

  // ── SANKEY ────────────────────────────────────────────────────────────────
  if (t === 'sankey') {
    return [
      { source: 'Direct',      target: 'Enterprise',  value: 420 },
      { source: 'Direct',      target: 'SMB',         value: 310 },
      { source: 'Partner',     target: 'Enterprise',  value: 280 },
      { source: 'Partner',     target: 'Mid-Market',  value: 190 },
      { source: 'Organic',     target: 'SMB',         value: 240 },
      { source: 'Organic',     target: 'Mid-Market',  value: 160 },
      { source: 'Enterprise',  target: 'Closed Won',  value: 580 },
      { source: 'SMB',         target: 'Closed Won',  value: 390 },
      { source: 'Mid-Market',  target: 'Closed Won',  value: 270 },
      { source: 'Enterprise',  target: 'Closed Lost', value: 120 },
    ];
  }

  // ── HEAT MAP ───────────────────────────────────────────────────────────────
  if (t === 'heat_map') {
    const xVals = MONTHS.slice(0, 6).map(m => m);
    const yVals = REGIONS.slice(0, 5);
    const data = [];
    yVals.forEach((_, j) => {
      xVals.forEach((_, i) => {
        // Simulate regional seasonality
        const base = 300 + j * 80 + i * 50;
        data.push([i, j, Math.round(base + Math.random() * 200)]);
      });
    });
    return { data, x: xVals, y: yVals };
  }

  // ── BOX PLOT ───────────────────────────────────────────────────────────────
  if (t === 'box_plot') {
    return [
      [620, 710, 790, 870, 980],
      [700, 760, 840, 920, 1050],
      [580, 680, 760, 830, 940],
      [650, 730, 810, 900, 1010],
      [690, 780, 850, 940, 1070],
    ];
  }

  // ── TREE MAP / MARIMEKKO ───────────────────────────────────────────────────
  if (t === 'tree_map' || t === 'marimekko') {
    return [
      { name: 'Technology',    value: 380, children: [{ name: 'SaaS', value: 200 }, { name: 'Hardware', value: 180 }] },
      { name: 'Finance',       value: 270, children: [{ name: 'Banking', value: 150 }, { name: 'Insurance', value: 120 }] },
      { name: 'Healthcare',    value: 210, children: [{ name: 'Pharma', value: 130 }, { name: 'Devices', value: 80 }] },
      { name: 'Retail',        value: 160, children: [{ name: 'Online', value: 100 }, { name: 'In-Store', value: 60 }] },
      { name: 'Manufacturing', value: 120 },
      { name: 'Energy',        value: 90 },
    ];
  }

  // ── WATERFALL ──────────────────────────────────────────────────────────────
  if (t === 'waterfall') {
    return [
      { name: 'Opening Balance', value: 8200 },
      { name: 'New Sales',       value: 3400 },
      { name: 'Upsells',         value: 1200 },
      { name: 'Refunds',         value: -620 },
      { name: 'Ops Cost',        value: -1800 },
      { name: 'Marketing',       value: -940 },
      { name: 'Closing Balance', value: 9440 },
    ];
  }

  // ── FUNNEL ────────────────────────────────────────────────────────────────
  if (t === 'funnel') {
    const d0 = dimensions[0] || 'Stage';
    const m0 = measures[0] || 'Conversion';
    return STAGES.map((s, i) => ({
      [d0]: s,
      [m0]: Math.round(10000 * Math.pow(0.62, i)),
    }));
  }

  // ── GAUGE ─────────────────────────────────────────────────────────────────
  if (t === 'gauge') {
    // Gauge uses fixed data — pass a placeholder array
    return [{ [dimensions[0] || 'Score']: 'KPI', [measures[0] || 'Value']: 74 }];
  }

  // ── RADAR ─────────────────────────────────────────────────────────────────
  if (t === 'radar') {
    const cats = ['Sales', 'Marketing', 'Operations', 'Support', 'R&D', 'Finance'];
    const d0 = dimensions[0] || 'Month';
    const makeRadarRow = (label, bases) => {
      const row = { [d0]: label };
      measures.forEach((m, i) => { row[m] = bases[i % bases.length] + Math.round(Math.random() * 100); });
      return row;
    };
    // Return 6 data points for the radar polygon
    return cats.map((c, i) => {
      const row = { [d0]: c };
      measures.forEach((m, mi) => { row[m] = 400 + (i * 60) + (mi * 80) + Math.round(Math.random() * 120); });
      return row;
    });
  }

  // ── BUBBLE / SCATTERPLOT / CLUSTER BUBBLE ──────────────────────────────────
  if (['bubble', 'scatterplot', 'cluster_bubble', 'scatter'].includes(t)) {
    const m0 = measures[0] || 'Revenue';
    const m1 = measures[1] || 'Profit';
    return PRODUCTS.map((p, i) => ({
      [dimensions[0] || 'Product']: p,
      [m0]: 200 + i * 140 + Math.round(Math.random() * 200),
      [m1]: 50 + i * 90 + Math.round(Math.random() * 150),
    }));
  }

  // ── HISTOGRAM ─────────────────────────────────────────────────────────────
  if (t === 'histogram') {
    const bins = ['0-200', '200-400', '400-600', '600-800', '800-1000', '1000+'];
    const freqs = [12, 38, 64, 48, 27, 11]; // bell-ish distribution
    return bins.map((b, i) => ({
      [dimensions[0] || 'Price Range']: b,
      [measures[0] || 'Frequency']: freqs[i],
    }));
  }

  // ── PIE / DONUT ───────────────────────────────────────────────────────────
  if (t === 'pie' || t === 'donut') {
    const slices = ['North America', 'Europe', 'Asia Pacific', 'Latin America', 'Middle East'];
    const vals   = [38, 27, 21, 9, 5]; // realistic regional splits that sum to 100
    return slices.map((s, i) => ({
      [dimensions[0] || 'Region']: s,
      [measures[0] || 'Sales']: vals[i],
    }));
  }

  // ── TABLE ─────────────────────────────────────────────────────────────────
  if (t === 'table') {
    const customers = ['Acme Corp', 'Global Tech', 'Pacific Rim', 'Euro Partners', 'Summit Ltd', 'Apex Industries'];
    return customers.map((c, i) => {
      const row = { [dimensions[0] || 'Customer']: c };
      if (dimensions[1]) row[dimensions[1]] = PRODUCTS[i % PRODUCTS.length];
      measures.forEach((m, mi) => {
        row[m] = mi === 0
          ? Math.round(10000 + Math.random() * 90000)
          : Math.round(20 + Math.random() * 480);
      });
      return row;
    });
  }

  // ── TIME SERIES / LINE / AREA / STACKED AREA ──────────────────────────────
  if (['time_series', 'line', 'area', 'stacked_area'].includes(t)) {
    const mths = MONTHS.slice(0, 12);
    return mths.map((m, i) => {
      const row = { [dimensions[0] || 'Month']: m };
      measures.forEach((meas, mi) => {
        // Each measure starts at a different base for visual separation
        row[meas] = trendSeries(300 + mi * 120, 12, 0.06, 0.15)[i];
      });
      return row;
    });
  }

  // ── COMBINATION / PARETO ──────────────────────────────────────────────────
  if (['combination_column_line', 'combination_stacked_column_line', 'pareto'].includes(t)) {
    const cats = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6'];
    const barVals  = [520, 740, 680, 860, 790, 930];
    const lineVals = [52, 72, 80, 87, 92, 97]; // cumulative % for pareto
    return cats.map((c, i) => {
      const row = { [dimensions[0] || 'Quarter']: c };
      row[measures[0] || 'Revenue'] = barVals[i];
      if (measures[1]) row[measures[1]] = lineVals[i];
      return row;
    });
  }

  // ── STACKED BAR / BAR-COLUMN / DEFAULT ────────────────────────────────────
  const categories =
    t.includes('time') || (dimensions[0] || '').toLowerCase() === 'month'
      ? MONTHS.slice(0, 6)
      : ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'];

  const mockPool = {
    CUSTOMER:      ['Acme Corp', 'Global Tech', 'Pacific Rim', 'Euro Partners', 'SMB Direct', 'Apex Industries'],
    PRODUCT:       ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta'],
    REGION:        ['North America', 'Europe', 'APAC', 'LATAM', 'MEA', 'Other'],
    STAGE:         STAGES,
    MONTH:         MONTHS.slice(0, 6),
    QUARTER:       ['Q1', 'Q2', 'Q3', 'Q4', 'Q1', 'Q2'],
    CATEGORY:      ['Technology', 'Finance', 'Healthcare', 'Retail', 'Energy', 'Manufacturing'],
    'PRICE RANGE': ['0-200', '200-400', '400-600', '600-800', '800-1k', '1k+'],
  };

  return categories.map((cat, idx) => {
    const row = {};
    dimensions.forEach((d, dIdx) => {
      if (!d || typeof d !== 'string') return;
      const key = d.toUpperCase();
      row[d] = mockPool[key]
        ? mockPool[key][idx % mockPool[key].length]
        : dIdx === 0
          ? cat
          : `Sub-${String.fromCharCode(65 + idx)}`;
    });

    measures.forEach((m, mIdx) => {
      if (!m || typeof m !== 'string') return;
      // Give each measure a distinct, growing baseline so stacked charts look natural
      const base = 200 + mIdx * 120;
      row[m] = trendSeries(base, 6, 0.07, 0.2)[idx];
    });

    return row;
  });
};


const SacWidgetRenderer = ({ widget, mockDataset }) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  
  // Theme styling overrides
  const textMainColor = isDark ? 'var(--text-primary)' : '#00144A';
  const textMutedColor = isDark ? 'var(--text-muted)' : '#64748b';
  const splitLineColor = isDark ? 'rgba(27,144,255,0.12)' : '#e2e8f0';
  const tooltipBg = isDark ? '#0f1938' : '#ffffff';
  const tooltipBorderColor = isDark ? 'rgba(77,177,255,0.3)' : '#cbd5e1';

  const { type, bindings } = widget;
  const t = type.toLowerCase();
  
  const dims = (bindings?.dimensions || []).filter(Boolean);
  let meas = (bindings?.measures || []).filter(Boolean);
  
  // EDGE CASE 3: Guarantee at least one measure and dimension to prevent map/axis crashes
  if (meas.length === 0) meas = ['Value'];
  if (dims.length === 0) dims.push('Category');
  
  // Vibrant theme-aligned colors
  const colors = ['#1B90FF', '#ec4899', '#10b981', '#f59e0b', '#8b5cf6', '#06b6d4', '#f43f5e', '#84cc16'];
  
  const [loading, setLoading] = React.useState(true);
  
  React.useEffect(() => {
    if (window.isExporting) {
      setLoading(false);
      return;
    }
    
    setLoading(true);
    const timer = setTimeout(() => {
      setLoading(false);
    }, 800 + Math.random() * 600); // Fast realistic loaders
    return () => clearTimeout(timer);
  }, [JSON.stringify(dims), JSON.stringify(meas), t]);

  const mockData = React.useMemo(() => {
    // Specialty types (sankey, heat_map, box_plot, tree_map, waterfall) use
    // the generator directly — their data shape is completely different from
    // a flat row array, so the real SAC dataset would never fit anyway.
    const specialtyTypes = ['sankey', 'heat_map', 'box_plot', 'tree_map', 'marimekko', 'waterfall', 'funnel', 'gauge', 'radar', 'histogram', 'bubble', 'cluster_bubble', 'scatterplot', 'scatter'];
    if (specialtyTypes.includes(t)) {
      return generateMockData(dims, meas, t);
    }

    // For standard chart types, try to use the real SAC dataset —
    // but only if at least one binding key actually exists in the data.
    let baseMock = mockDataset;
    if (mockDataset && !Array.isArray(mockDataset)) {
      const sourceModel = widget.dataSource?.modelId || widget.source_model;
      baseMock = (sourceModel && mockDataset[sourceModel])
        ? mockDataset[sourceModel]
        : Object.values(mockDataset)[0];
    }

    // Validate: does the candidate dataset actually contain our dimension / measure keys?
    const allKeys = [...dims, ...meas];
    const dataIsCompatible =
      Array.isArray(baseMock) &&
      baseMock.length > 0 &&
      allKeys.some(k => k in baseMock[0]);

    return dataIsCompatible ? baseMock : generateMockData(dims, meas, t);
  }, [JSON.stringify(dims), JSON.stringify(meas), t, mockDataset, widget.source_model]);


  if (loading) {
    return (
      <div style={{ display: 'flex', height: '100%', alignItems: 'center', justifyContent: 'center' }}>
        <Loader2 className="spin" size={24} color={colors[0]} />
      </div>
    );
  }

  // 1. TABLE
  if (t === 'table') {
    return (
      <div style={{ height: '100%', overflow: 'auto', paddingRight: '8px' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.82rem', whiteSpace: 'nowrap' }}>
          <thead style={{ position: 'sticky', top: 0, backgroundColor: 'var(--bg-card)', zIndex: 1 }}>
            <tr>
              {dims.map(d => <th key={d} style={{ padding: '10px 8px', borderBottom: '2px solid var(--border-glass)', color: 'var(--text-primary)', fontWeight: 700 }}>{d.replace(/([A-Z])/g, ' $1').trim()}</th>)}
              {meas.map(m => <th key={m} style={{ padding: '10px 8px', borderBottom: '2px solid var(--border-glass)', color: 'var(--text-primary)', fontWeight: 700 }}>{m.replace(/([A-Z])/g, ' $1').trim()}</th>)}
            </tr>
          </thead>
          <tbody>
            {mockData.map((row, i) => (
              <tr key={i} style={{ borderBottom: '1px solid var(--border-glass)' }}>
                {dims.map(d => <td key={d} style={{ padding: '8px', color: 'var(--text-muted)' }}>{row[d]}</td>)}
                {meas.map(m => <td key={m} style={{ padding: '8px', color: 'var(--text-primary)', fontWeight: 600 }}>{row[m] != null ? Number(row[m]).toLocaleString() : '-'}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  
  // 2. NUMERIC POINT (KPI CARD)
  if (t === 'numeric_point' || t === 'kpi_card') {
    const primaryMeasure = meas[0] || 'KPI';
    const value = (mockData && mockData.length > 0)
      ? mockData.reduce((acc, curr) => acc + (curr[primaryMeasure] || 0), 0)
      : 54320;
      
    const isCurrency = /(AMOUNT|REVENUE|PRICE|COST|SALES|PROFIT|TAX)/i.test(primaryMeasure);
    
    let displayValue;
    let suffix = '';
    if (isCurrency) {
      const inMillions = value / 1000000;
      displayValue = `$${inMillions.toFixed(2)}`;
      suffix = ' Million';
    } else {
      displayValue = value.toLocaleString();
    }

    return (
      <div style={{ 
        display: 'flex', flexDirection: 'column', alignItems: 'flex-start', justifyContent: 'center', 
        height: '100%', 
        backgroundColor: 'var(--bg-strip)',
        borderRadius: 'var(--r-md)',
        border: '1px solid var(--border-glass)',
        padding: '16px 20px',
        boxShadow: 'var(--shadow-strip)'
      }}>
        <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '8px' }}>
          {isCurrency ? 'in USD' : 'in Units'}
        </div>
        <div style={{ fontSize: '1.4rem', fontWeight: 800, color: 'var(--text-primary)', display: 'flex', alignItems: 'baseline' }}>
          <span>{displayValue}</span>
          {suffix && <span style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-muted)', marginLeft: '4px' }}>{suffix}</span>}
        </div>
      </div>
    );
  }

  // --- ECHARTS BASE CONFIGURATION ---
  let option = {
    animation: !window.isExporting,
    color: colors,
    textStyle: { color: textMainColor, fontFamily: 'Inter, sans-serif' },
    tooltip: { 
      trigger: 'axis',
      backgroundColor: tooltipBg,
      borderColor: tooltipBorderColor,
      borderWidth: 1,
      textStyle: { color: textMainColor }
    },
    legend: { bottom: 0, type: 'scroll', textStyle: { color: textMutedColor } },
    grid: { left: '3%', right: '4%', bottom: '15%', containLabel: true }
  };

  let chartData = mockData || [];
  if (Array.isArray(mockData) && dims.length > 0) {
    const grouped = mockData.reduce((acc, curr) => {
      const key = curr[dims[0]] || 'Unknown';
      if (!acc[key]) {
        acc[key] = { ...curr, [dims[0]]: key };
        meas.forEach(m => acc[key][m] = 0);
      }
      meas.forEach(m => {
        if (typeof curr[m] === 'number') acc[key][m] += curr[m];
      });
      return acc;
    }, {});
    chartData = Object.values(grouped);
  }

  const xData = (Array.isArray(chartData) && chartData[0] && dims[0] in chartData[0]) ? chartData.map(d => d[dims[0]]) : [];

  switch (t) {
    case 'bar_column':
    case 'histogram':
      option.xAxis = { 
        type: 'category', 
        data: xData,
        axisLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: textMutedColor }
      };
      option.yAxis = { 
        type: 'value',
        axisLine: { lineStyle: { color: splitLineColor } },
        splitLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: textMutedColor }
      };
      option.series = meas.map(m => ({
        name: m,
        type: 'bar',
        barCategoryGap: t === 'histogram' ? '0%' : '20%',
        colorBy: 'data',
        data: chartData.map(d => d[m])
      }));
      break;

    case 'stacked_bar_column':
      option.xAxis = { 
        type: 'category', 
        data: xData,
        axisLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: textMutedColor }
      };
      option.yAxis = { 
        type: 'value',
        axisLine: { lineStyle: { color: splitLineColor } },
        splitLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: textMutedColor }
      };
      option.series = meas.map(m => ({
        name: m,
        type: 'bar',
        stack: 'total',
        colorBy: 'data',
        data: chartData.map(d => d[m])
      }));
      break;

    case 'line':
    case 'time_series':
      option.xAxis = { 
        type: 'category', 
        data: xData, 
        boundaryGap: false,
        axisLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: textMutedColor }
      };
      option.yAxis = { 
        type: 'value',
        axisLine: { lineStyle: { color: splitLineColor } },
        splitLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: textMutedColor }
      };
      option.series = meas.map(m => ({
        name: m,
        type: 'line',
        smooth: true,
        colorBy: 'data',
        data: chartData.map(d => d[m])
      }));
      break;

    case 'area':
    case 'stacked_area':
      option.xAxis = { 
        type: 'category', 
        data: xData, 
        boundaryGap: false,
        axisLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: textMutedColor }
      };
      option.yAxis = { 
        type: 'value',
        axisLine: { lineStyle: { color: splitLineColor } },
        splitLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: textMutedColor }
      };
      option.series = meas.map(m => ({
        name: m,
        type: 'line',
        smooth: true,
        stack: t === 'stacked_area' ? 'total' : null,
        areaStyle: { opacity: 0.25 },
        colorBy: 'data',
        data: chartData.map(d => d[m])
      }));
      break;

    case 'combination_column_line':
    case 'combination_stacked_column_line':
    case 'pareto':
      option.xAxis = { 
        type: 'category', 
        data: xData,
        axisLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: textMutedColor }
      };
      option.yAxis = [
        { 
          type: 'value', 
          name: meas[0],
          axisLine: { lineStyle: { color: splitLineColor } },
          splitLine: { lineStyle: { color: splitLineColor } },
          axisLabel: { color: textMutedColor }
        },
        { 
          type: 'value', 
          name: meas[1] || 'Ratio', 
          alignTicks: true,
          axisLine: { lineStyle: { color: splitLineColor } },
          splitLine: { show: false },
          axisLabel: { color: textMutedColor }
        }
      ];
      option.series = meas.map((m, idx) => ({
        name: m,
        type: idx === 0 ? 'bar' : 'line',
        yAxisIndex: idx === 0 ? 0 : 1,
        smooth: idx !== 0,
        colorBy: 'data',
        stack: t.includes('stacked') && idx === 0 ? 'total' : null,
        data: chartData.map(d => d[m])
      }));
      break;

    case 'pie':
    case 'donut':
      option.tooltip = { 
        trigger: 'item',
        backgroundColor: tooltipBg,
        borderColor: tooltipBorderColor,
        borderWidth: 1,
        textStyle: { color: textMainColor }
      };
      option.xAxis = { show: false };
      option.yAxis = { show: false };
      option.legend = { show: true, bottom: 0, type: 'scroll', textStyle: { color: textMutedColor } };
      option.series = [{
        type: 'pie',
        radius: t === 'donut' ? ['35%', '55%'] : '55%',
        center: ['50%', '42%'],
        label: {
          show: true,
          color: textMainColor,
          formatter: (params) => {
            const name = params.name || '';
            return name.length > 12 ? name.substring(0, 12) + '...' : name;
          }
        },
        data: chartData.map(d => ({ name: d[dims[0]], value: d[meas[0]] }))
      }];
      break;

    case 'gauge':
      option.tooltip = { formatter: '{a} <br/>{b} : {c}%' };
      option.series = [{
        name: meas[0] || 'KPI',
        type: 'gauge',
        center: ['50%', '56%'],
        radius: '85%',
        progress: { show: true, width: 10 },
        axisLine: { lineStyle: { width: 10, color: [[1, splitLineColor]] } },
        axisTick: { show: false },
        splitLine: { length: 10, lineStyle: { width: 2, color: textMutedColor } },
        axisLabel: { distance: 15, fontSize: 10, color: textMutedColor },
        detail: { valueAnimation: true, formatter: '{value}%', fontSize: 24, offsetCenter: [0, '50%'], color: textMainColor },
        title: { offsetCenter: [0, '80%'], fontSize: 11, color: textMutedColor },
        data: [{ value: 75, name: dims[0] || 'Score' }]
      }];
      break;

    case 'bullet':
      option.xAxis = { 
        type: 'value', 
        max: 100,
        axisLine: { lineStyle: { color: splitLineColor } },
        splitLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: textMutedColor }
      };
      option.yAxis = { 
        type: 'category', 
        data: [meas[0] || 'KPI'],
        axisLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: textMutedColor }
      };
      option.series = [
        { name: 'Background', type: 'bar', itemStyle: { color: isDark ? '#1e293b' : '#e2e8f0' }, barWidth: '40%', data: [100], animation: false },
        { name: meas[0] || 'Actual', type: 'bar', barWidth: '20%', data: [75], z: 3 },
        { name: meas[1] || 'Target', type: 'scatter', symbol: 'rect', symbolSize: [5, 40], itemStyle: { color: textMainColor }, data: [85], z: 4 }
      ];
      break;

    case 'sankey': {
      let links;
      if (Array.isArray(mockData) && mockData.length > 0 && ('source' in mockData[0])) {
         links = mockData;
      } else {
         const d1 = dims[0] || 'Source';
         const d2 = dims[1] || dims[0] || 'Target';
         const m = meas[0] || 'Value';
         links = (Array.isArray(mockData) ? mockData : []).map(d => ({ source: String(d[d1]||'Unknown'), target: String(d[d2]||'Unknown'), value: d[m] || 0 }));
      }
      option.tooltip = { trigger: 'item', triggerOn: 'mousemove' };
      option.series = [{
        type: 'sankey',
        data: Array.from(new Set(links.flatMap(d => [d.source, d.target]))).map(name => ({ name, label: { color: textMainColor } })),
        links: links,
        emphasis: { focus: 'adjacency' },
        lineStyle: { color: 'gradient', curveness: 0.5 }
      }];
      break;
    }

    case 'radar':
      option.tooltip = { trigger: 'item' };
      option.radar = { 
        indicator: xData.map(d => ({ name: d, max: 1200 })),
        axisLine: { lineStyle: { color: splitLineColor } },
        splitLine: { lineStyle: { color: splitLineColor } },
        splitArea: { show: false }
      };
      option.series = [{
        type: 'radar',
        data: meas.map(m => ({
          name: m,
          value: chartData.map(d => d[m])
        }))
      }];
      break;

    case 'scatter':
    case 'scatterplot':
    case 'bubble':
    case 'cluster_bubble':
      option.tooltip = { trigger: 'item' };
      option.grid = { left: '8%', right: '8%', top: '15%', bottom: '15%', containLabel: true };
      option.xAxis = { 
        type: 'value', 
        name: meas[0], 
        scale: true,
        axisLine: { lineStyle: { color: splitLineColor } },
        splitLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: textMutedColor }
      };
      option.yAxis = { 
        type: 'value', 
        name: meas[1] || meas[0], 
        scale: true,
        axisLine: { lineStyle: { color: splitLineColor } },
        splitLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: textMutedColor }
      };
      option.series = [{
        type: 'scatter',
        clip: false,
        colorBy: 'data',
        itemStyle: { opacity: 0.75 },
        symbolSize: t.includes('bubble') ? (data) => Math.max(10, Math.min(60, Math.abs(data[1] || 0) / 100)) : 10,
        data: (Array.isArray(mockData) ? mockData : []).map(d => [d[meas[0]], d[meas[1] || meas[0]], dims[0] ? d[dims[0]] : ''])
      }];
      break;

    case 'funnel': {
      const funnelData = (Array.isArray(mockData) ? mockData : []).map(d => ({
        name: d[dims[0]] || 'Stage',
        value: d[meas[0]] || 0
      }));
      const fMax = Math.max(...funnelData.map(d => d.value), 1);
      option.tooltip = {
        trigger: 'item',
        formatter: (params) => `${params.name}<br/><b>${Number(params.value).toLocaleString()}</b>`
      };
      option.legend = { bottom: 0, type: 'scroll', textStyle: { color: textMutedColor } };
      option.series = [{
        name: meas[0] || 'Conversion',
        type: 'funnel',
        left: '8%', top: 30, bottom: 40, width: '84%',
        min: 0, max: fMax, minSize: '8%', maxSize: '100%',
        sort: 'descending',
        gap: 3,
        label: {
          show: true,
          position: 'inside',
          color: '#fff',
          fontWeight: 700,
          fontSize: 12,
          formatter: (params) => `${params.name}\n${Number(params.value).toLocaleString()}`
        },
        itemStyle: { borderColor: 'transparent', borderWidth: 0 },
        data: funnelData
      }];
      break;
    }

    case 'tree_map':
    case 'marimekko': {
      option.tooltip = { formatter: '{b}: {c}' };
      let treeData = mockData;
      if (Array.isArray(mockData) && mockData.length > 0 && !('children' in mockData[0]) && !('value' in mockData[0])) {
         treeData = chartData.map(d => ({ name: String(d[dims[0]]), value: d[meas[0]] }));
      }
      option.series = [{
        type: 'treemap',
        data: treeData,
        roam: false,
        nodeClick: false,
        breadcrumb: { show: false }
      }];
      break;
    }

    case 'heat_map': {
      // Our generator returns { data: [[xi,yi,val],...], x: [...], y: [...] }
      // Real SAC data (array of row objects) is blocked upstream for this type.
      const hmRaw = mockData && !Array.isArray(mockData) ? mockData : { data: [], x: [], y: [] };
      const hmData = hmRaw.data || [];
      const xVals  = hmRaw.x   || [];
      const yVals  = hmRaw.y   || [];
      const maxVal = hmData.length > 0 ? Math.max(...hmData.map(d => d[2]), 1) : 800;

      option.tooltip = {
        position: 'top',
        formatter: (params) => {
          const xLabel = xVals[params.value[0]] || params.value[0];
          const yLabel = yVals[params.value[1]] || params.value[1];
          return `${yLabel} / ${xLabel}<br/><b>${Number(params.value[2]).toLocaleString()}</b>`;
        }
      };
      option.grid = { left: '18%', right: '5%', top: '8%', bottom: '22%', containLabel: true };
      option.xAxis = {
        type: 'category',
        data: xVals,
        splitArea: { show: true, areaStyle: { color: isDark ? ['rgba(27,144,255,0.04)', 'rgba(27,144,255,0.08)'] : ['rgba(0,0,0,0.02)', 'rgba(0,0,0,0.05)'] } },
        axisLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: textMutedColor, fontSize: 11 }
      };
      option.yAxis = {
        type: 'category',
        data: yVals,
        splitArea: { show: true, areaStyle: { color: isDark ? ['rgba(27,144,255,0.04)', 'rgba(27,144,255,0.08)'] : ['rgba(0,0,0,0.02)', 'rgba(0,0,0,0.05)'] } },
        axisLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: textMutedColor, fontSize: 11 }
      };
      option.visualMap = {
        min: 0,
        max: maxVal,
        calculable: true,
        orient: 'horizontal',
        left: 'center',
        bottom: '2%',
        itemWidth: 14,
        itemHeight: 100,
        textStyle: { color: textMutedColor, fontSize: 10 },
        inRange: { color: isDark
          ? ['#0f172a', '#1e3a5f', '#1B90FF', '#60c8ff']
          : ['#eff6ff', '#bfdbfe', '#3b82f6', '#1d4ed8'] }
      };
      option.series = [{
        name: meas[0] || 'Sales',
        type: 'heatmap',
        data: hmData,
        label: {
          show: true,
          fontSize: 10,
          fontWeight: 600,
          formatter: (params) => {
            const val = params.value[2];
            return val >= 1000 ? (val / 1000).toFixed(1) + 'k' : val;
          }
        },
        emphasis: { itemStyle: { shadowBlur: 12, shadowColor: 'rgba(27,144,255,0.5)' } }
      }];
      break;
    }

    case 'box_plot':
      option.tooltip = { trigger: 'item', axisPointer: { type: 'shadow' } };
      option.xAxis = { 
        type: 'category', 
        boundaryGap: true, 
        nameGap: 30, 
        splitArea: { show: false }, 
        data: [`${dims[0] || 'Cat'} 1`, `${dims[0] || 'Cat'} 2`, `${dims[0] || 'Cat'} 3`, `${dims[0] || 'Cat'} 4`],
        axisLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: textMutedColor }
      };
      option.yAxis = { 
        type: 'value', 
        splitArea: { show: true },
        axisLine: { lineStyle: { color: splitLineColor } },
        splitLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: textMutedColor }
      };
      option.series = [{ 
        name: meas[0] || 'Value', 
        type: 'boxplot', 
        data: [
          [740, 850, 930, 980, 1070],
          [790, 830, 880, 940, 960],
          [740, 760, 800, 820, 920],
          [760, 810, 820, 850, 890]
        ] 
      }];
      break;

    case 'waterfall': {
      let wfNames, wfValues, bases;
      if (Array.isArray(mockData) && mockData.length > 0 && !('value' in mockData[0])) {
         wfNames = chartData.map(d => String(d[dims[0]]));
         wfValues = chartData.map(d => d[meas[0]] || 0);
      } else {
         wfNames = (Array.isArray(mockData) ? mockData : []).map(d => String(d.name || d[dims[0]]));
         wfValues = (Array.isArray(mockData) ? mockData : []).map(d => d.value !== undefined ? d.value : d[meas[0]]);
      }
      
      bases = [0];
      let current = 0;
      for(let i = 0; i < wfValues.length - 1; i++) {
         current += wfValues[i];
         bases.push(current > 0 ? current : 0);
      }

      option.tooltip = { trigger: 'axis', axisPointer: { type: 'shadow' } };
      option.xAxis = { 
        type: 'category', 
        splitLine: { show: false }, 
        data: wfNames,
        axisLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: textMutedColor }
      };
      option.yAxis = { 
        type: 'value',
        axisLine: { lineStyle: { color: splitLineColor } },
        splitLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: textMutedColor }
      };
      option.series = [
        { 
          name: 'Base', type: 'bar', stack: 'Total', 
          itemStyle: { borderColor: 'transparent', color: 'transparent' }, 
          emphasis: { itemStyle: { borderColor: 'transparent', color: 'transparent' } },
          data: bases
        },
        { 
          name: meas[0] || 'Value', type: 'bar', stack: 'Total', 
          label: { show: true, position: 'inside', color: '#fff' }, 
          data: wfValues.map(v => Math.abs(v))
        }
      ];
      break;
    }

    default:
      // EDGE CASE 4: Hallucinated chart type falls back to a safe bar chart
      const safeData = Array.isArray(mockData) ? mockData : [];
      option.xAxis = { 
        type: 'category', 
        data: xData,
        axisLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: textMutedColor }
      };
      option.yAxis = { 
        type: 'value',
        axisLine: { lineStyle: { color: splitLineColor } },
        splitLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: textMutedColor }
      };
      option.series = meas.map(m => ({
        name: m,
        type: 'bar',
        data: safeData.map(d => d[m])
      }));
      if (t !== 'bar' && t !== 'column' && t !== 'bar_column') {
        console.warn(`Unsupported chart type "${t}" received. Falling back to default bar chart.`);
      }
  }

  return <ReactECharts option={option} notMerge={true} lazyUpdate={true} style={{ height: '100%', width: '100%' }} opts={{ renderer: 'svg' }} />;
};

export default React.memo(SacWidgetRenderer, (prevProps, nextProps) => {
  return JSON.stringify(prevProps.widget) === JSON.stringify(nextProps.widget) &&
         prevProps.mockDataset === nextProps.mockDataset;
});
