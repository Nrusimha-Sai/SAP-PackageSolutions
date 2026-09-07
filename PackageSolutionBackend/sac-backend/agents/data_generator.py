"""
Analytical mock dataset generator.

Produces statistically rich, pattern-driven data for every chart type
without any hardcoded domain values. Everything is inferred from:
  - FieldMetadata (role, semantic_type, data_type, technical_name, sample_values)
  - Live data preview (value distributions, ranges, existing dimension members)

Patterns generated:
  - TIME fields:  monotonic sequence with realistic gaps
  - DIMENSION fields: Pareto-weighted members so charts are not flat
  - MEASURE fields:
      * currency/amount  → log-normal, with a clear growth trend if time present
      * quantity/count   → Poisson-like integer distribution
      * ratio/rate/%     → Beta distribution clipped to [0, 100]
      * other numeric    → normal around live-sample mean
  - Multi-measure correlations: a second measure is derived from the first
    (e.g. a cost measure rises with a revenue measure) so scatter/bubble
    charts show real correlation structure.
"""

from __future__ import annotations

import math
import random
import re
import string
from datetime import date, timedelta
from typing import Any, Dict, List, Optional, Tuple

from utils.models import FieldMetadata

# ──────────────────────────────────────────────────────────────────────────────
# Helpers
# ──────────────────────────────────────────────────────────────────────────────

def _safe_float(v: Any) -> Optional[float]:
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def _log_normal(mu: float, sigma: float = 0.4) -> float:
    """Draw from log-normal parameterised by desired mean."""
    # Convert mean to ln-space parameters
    ln_mu = math.log(mu) - 0.5 * sigma ** 2
    return math.exp(random.gauss(ln_mu, sigma))


def _poisson(lam: float) -> int:
    """Knuth Poisson sampler (exact for small lam)."""
    L = math.exp(-lam)
    k, p = 0, 1.0
    while p > L:
        k += 1
        p *= random.random()
    return k - 1


def _beta_sample(alpha: float = 2.0, beta: float = 5.0, scale: float = 100.0) -> float:
    """Beta-distributed value in [0, scale] – good for ratios/percentages."""
    x = random.betavariate(alpha, beta)
    return round(x * scale, 2)


def _pareto_weights(n: int, alpha: float = 1.5) -> List[float]:
    """
    Pareto / power-law weights so that a few dimension members dominate,
    making bar/pie charts look realistic instead of flat.
    """
    raw = [1.0 / (i + 1) ** alpha for i in range(n)]
    total = sum(raw)
    return [w / total for w in raw]


# ──────────────────────────────────────────────────────────────────────────────
# Dimension value pool builder
# ──────────────────────────────────────────────────────────────────────────────

def _build_dimension_pool(
    field: FieldMetadata,
    live_data: List[Dict[str, Any]],
    target_size: int = 12,
) -> List[str]:
    """
    Build a rich set of dimension values for a field, always using live sample
    values as the primary source and expanding if needed.
    """
    name = field.technical_name
    name_lower = name.lower()

    # Collect live values first
    live_vals = []
    for row in live_data:
        v = row.get(name)
        if v is not None:
            live_vals.append(str(v))

    unique_live = list(dict.fromkeys(live_vals))  # preserve order, deduplicate

    # Use sample_values from metadata if more informative
    if field.sample_values:
        for sv in field.sample_values:
            if sv not in unique_live:
                unique_live.append(sv)

    # If we already have enough, return them
    if len(unique_live) >= target_size:
        return unique_live[:target_size]

    # Otherwise, generate plausible synthetic extensions using the live values
    # as a naming template (avoids any hardcoding).
    if unique_live:
        prefix = unique_live[0]  # use first live value as a style guide
        # Detect if it's numeric-looking
        if re.match(r"^\d+$", prefix.strip()):
            # Numeric IDs – extend numerically
            base = int(prefix.strip())
            for i in range(1, target_size + 5):
                candidate = str(base + i * 10)
                if candidate not in unique_live:
                    unique_live.append(candidate)
                if len(unique_live) >= target_size:
                    break
        else:
            # Alphanumeric labels – append letter suffixes
            for ch in string.ascii_uppercase:
                candidate = f"{prefix}_{ch}"
                if candidate not in unique_live:
                    unique_live.append(candidate)
                if len(unique_live) >= target_size:
                    break
    else:
        # Absolutely no live data – derive neutral labels from the field name
        label = name.replace("_", " ").title()
        for i in range(1, target_size + 1):
            unique_live.append(f"{label} {i}")

    return unique_live[:target_size]


# ──────────────────────────────────────────────────────────────────────────────
# Measure statistics builder
# ──────────────────────────────────────────────────────────────────────────────

def _build_measure_stats(
    field: FieldMetadata,
    live_data: List[Dict[str, Any]],
) -> Dict[str, float]:
    """
    Derive mean, std-dev, min, max from live data.
    Falls back to semantic-type-driven defaults.
    """
    name = field.technical_name
    numeric_vals = [_safe_float(row.get(name)) for row in live_data]
    numeric_vals = [v for v in numeric_vals if v is not None]

    if numeric_vals:
        mn = min(numeric_vals)
        mx = max(numeric_vals)
        mean = sum(numeric_vals) / len(numeric_vals)
        variance = sum((v - mean) ** 2 for v in numeric_vals) / len(numeric_vals)
        std = math.sqrt(variance) if variance > 0 else mean * 0.25
    else:
        # Semantic-type driven sensible defaults (no hardcoded values)
        sem = field.semantic_type or ""
        if "currency" in sem or "amount" in sem or "value" in sem:
            mean, std, mn, mx = 500_000, 300_000, 1_000, 5_000_000
        elif "quantity" in sem or "count" in sem:
            mean, std, mn, mx = 250, 150, 1, 2_000
        elif "ratio" in sem or "rate" in sem or "%" in (field.technical_name + sem):
            mean, std, mn, mx = 45, 20, 0, 100
        else:
            mean, std, mn, mx = 10_000, 5_000, 100, 100_000

    return {"mean": mean, "std": std, "min": mn, "max": mx}


# ──────────────────────────────────────────────────────────────────────────────
# Time sequence builder
# ──────────────────────────────────────────────────────────────────────────────

def _build_time_sequence(
    field: FieldMetadata,
    live_data: List[Dict[str, Any]],
    num_rows: int,
) -> List[str]:
    """
    Create a realistic ordered time sequence inferred from live data.
    Supports: fiscal year (4-digit int), date strings, year-month patterns.
    """
    name = field.technical_name
    live_vals = [row.get(name) for row in live_data if row.get(name) is not None]
    name_lower = name.lower()

    # Detect fiscal-year-style integers (e.g. "2024")
    if all(re.match(r"^\d{4}$", str(v).strip()) for v in live_vals) if live_vals else False:
        years = sorted(set(int(str(v).strip()) for v in live_vals))
        base = min(years)
        # Extend backwards to fill num_rows
        sequence = [str(base - i) for i in range(num_rows - 1, -1, -1)]
        return sequence

    # Detect YYYY-MM or YYYY/MM
    if live_vals and re.match(r"^\d{4}[-/]\d{2}$", str(live_vals[0]).strip()):
        sep = "-" if "-" in str(live_vals[0]) else "/"
        parts = str(live_vals[0]).split(sep)
        base_year, base_month = int(parts[0]), int(parts[1])
        sequence = []
        for i in range(num_rows - 1, -1, -1):
            total_months = base_month - i - 1
            yr = base_year + total_months // 12
            mo = total_months % 12 + 1
            sequence.append(f"{yr}{sep}{mo:02d}")
        return sequence

    # Generic date fallback: generate daily dates ending today
    try:
        end = date.today()
        return [(end - timedelta(days=(num_rows - 1 - i))).isoformat() for i in range(num_rows)]
    except Exception:
        return [str(2020 + i) for i in range(num_rows)]


# ──────────────────────────────────────────────────────────────────────────────
# Single measure value sampler
# ──────────────────────────────────────────────────────────────────────────────

def _sample_measure(
    field: FieldMetadata,
    stats: Dict[str, float],
    trend_factor: float = 1.0,   # >1 means this row is later in time (growth)
    correlation_base: Optional[float] = None,  # if set, derive value from this
) -> float:
    """
    Generate one realistic measure value respecting the field's semantic type.
    """
    sem = (field.semantic_type or "").lower()
    mean = stats["mean"] * trend_factor
    mn, mx = stats["min"], stats["max"]

    if correlation_base is not None:
        # Derive a correlated value: scale + noise
        ratio = random.gauss(0.65, 0.08)   # ~65% correlation with some noise
        val = correlation_base * ratio * (mean / max(stats["mean"], 1))
        val = abs(val) + random.uniform(0, mean * 0.05)
        return round(_clamp(val, mn * 0.5, mx * 1.5), 2)

    if "ratio" in sem or "rate" in sem or "%" in field.technical_name:
        val = _beta_sample(2.0, 3.0, 100.0)
        return round(_clamp(val, 0, 100), 2)

    if "quantity" in sem or "count" in sem or "qty" in field.technical_name.lower():
        lam = max(1.0, mean)
        val = _poisson(lam)
        return float(_clamp(val, max(0, mn), mx * 2))

    if "currency" in sem or any(k in field.technical_name.lower() for k in ["amount", "cost", "revenue", "spend", "price", "value"]):
        val = _log_normal(mean, sigma=0.5)
        return round(_clamp(val, max(0, mn * 0.1), mx * 3.0), 2)

    # Generic numeric: normal distribution
    val = random.gauss(mean, stats["std"] * 0.4)
    return round(_clamp(val, mn * 0.5, mx * 1.5), 2)


# ──────────────────────────────────────────────────────────────────────────────
# Public API
# ──────────────────────────────────────────────────────────────────────────────

def generate_mock_dataset(
    fields: List[FieldMetadata],
    live_data: List[Dict[str, Any]],
    num_rows: int = 80,
) -> List[Dict[str, Any]]:
    """
    Generate a rich, analytically interesting mock dataset.

    Strategy
    --------
    1. Seed with up to 10 real live rows (exact values preserved).
    2. Build dimension pools and measure statistics from the live sample.
    3. Synthesise remaining rows with:
        - Pareto-weighted dimension sampling (realistic skew)
        - Trend-adjusted measure values (growth over time if time dim present)
        - Correlated secondary measures (for scatter/bubble charts)
        - Appropriate distributions per semantic type
    """
    if not live_data:
        return []

    measures = [f for f in fields if f.role.value == "measure"]
    dimensions = [f for f in fields if f.role.value == "dimension"]
    time_fields = [f for f in fields if f.role.value == "time"]

    # ── Build lookup tables ──────────────────────────────────────────────────

    dim_pools: Dict[str, List[str]] = {}
    dim_weights: Dict[str, List[float]] = {}
    for d in dimensions:
        pool = _build_dimension_pool(d, live_data, target_size=12)
        dim_pools[d.technical_name] = pool
        dim_weights[d.technical_name] = _pareto_weights(len(pool))

    measure_stats: Dict[str, Dict[str, float]] = {
        m.technical_name: _build_measure_stats(m, live_data)
        for m in measures
    }

    time_sequences: Dict[str, List[str]] = {}
    for t in time_fields:
        time_sequences[t.technical_name] = _build_time_sequence(t, live_data, num_rows)

    # ── Determine if we should inject a time-based trend ────────────────────
    has_time = bool(time_fields)

    # ── Phase 1: seed with real live rows ───────────────────────────────────
    dataset: List[Dict[str, Any]] = []
    real_rows_used = 0

    for real_row in live_data[:10]:
        row: Dict[str, Any] = {}
        for f in fields:
            fn = f.technical_name
            v = real_row.get(fn)
            if v is not None:
                if f.role.value == "measure":
                    row[fn] = _safe_float(v) or 0.0
                else:
                    row[fn] = str(v)
            else:
                # Fill missing fields in real rows
                if f.role.value == "time":
                    seq = time_sequences.get(fn, [])
                    row[fn] = seq[0] if seq else "2024"
                elif f.role.value == "dimension":
                    pool = dim_pools.get(fn, [fn])
                    weights = dim_weights.get(fn)
                    row[fn] = random.choices(pool, weights=weights, k=1)[0]
                elif f.role.value == "measure":
                    stats = measure_stats.get(fn, {"mean": 1000, "std": 200, "min": 0, "max": 5000})
                    row[fn] = _sample_measure(f, stats)
        dataset.append(row)
        real_rows_used += 1

    # ── Phase 2: synthesise the remaining rows ───────────────────────────────
    remaining = max(0, num_rows - real_rows_used)

    # Pre-select the "primary" measure for correlation (largest mean)
    primary_measure = (
        max(measures, key=lambda m: measure_stats[m.technical_name]["mean"])
        if measures else None
    )

    for i in range(remaining):
        row: Dict[str, Any] = {}
        progress = i / max(remaining - 1, 1)   # 0.0 → 1.0 across the rows

        # ── Time fields: use the sequence directly ──────────────────────────
        for t in time_fields:
            seq = time_sequences[t.technical_name]
            idx = min(i, len(seq) - 1)
            row[t.technical_name] = seq[idx]

        # ── Trend factor for time-aware growth (±40% over the full range) ──
        trend_factor = 1.0
        if has_time:
            # S-curve growth: slow start, fast middle, plateau at end
            trend_factor = 0.7 + 0.6 / (1 + math.exp(-8 * (progress - 0.5)))

        # ── Dimension fields: Pareto-weighted random pick ───────────────────
        for d in dimensions:
            fn = d.technical_name
            pool = dim_pools.get(fn, [fn])
            weights = dim_weights.get(fn)
            row[fn] = random.choices(pool, weights=weights, k=1)[0]

        # ── Measure fields ──────────────────────────────────────────────────
        primary_val: Optional[float] = None

        for m in measures:
            fn = m.technical_name
            stats = measure_stats.get(fn, {"mean": 1000, "std": 200, "min": 0, "max": 5000})
            is_primary = (primary_measure and fn == primary_measure.technical_name)

            if is_primary or primary_val is None:
                val = _sample_measure(m, stats, trend_factor=trend_factor)
                if is_primary:
                    primary_val = val
            else:
                # Secondary measures: correlated with primary for analytical interest
                val = _sample_measure(m, stats, trend_factor=trend_factor, correlation_base=primary_val)

            row[fn] = val

        dataset.append(row)

    # ── Shuffle so real rows are not always first ────────────────────────────
    # But keep time-ordered data grouped: sort by time field if present
    if time_fields:
        tf = time_fields[0].technical_name
        dataset.sort(key=lambda r: str(r.get(tf, "")))

    return dataset
