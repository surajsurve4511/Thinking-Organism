"""
Time Series Analysis & Changepoint Detection

Proper regime change detection using:
- CUSUM (Cumulative Sum) control charts
- Ruptures library for offline changepoint detection
- Exponentially weighted moving averages (EWMA)
- Seasonal decomposition for trend isolation

Replaces the naive "30% drop from average" check with
statistically grounded changepoint detection.
"""

import numpy as np
import pandas as pd
from scipy import stats
from typing import Dict, List, Optional, Tuple

try:
    import ruptures as rpt
    HAS_RUPTURES = True
except ImportError:
    HAS_RUPTURES = False

try:
    from statsmodels.tsa.seasonal import seasonal_decompose
    from statsmodels.tsa.holtwinters import ExponentialSmoothing
    HAS_STATSMODELS = True
except ImportError:
    HAS_STATSMODELS = False


def cusum_detection(
    values: np.ndarray,
    threshold: float = 5.0,
    drift: float = 0.5,
) -> Dict:
    """
    CUSUM (Cumulative Sum) control chart.
    
    Detects sustained shifts in process mean —
    much better than simple threshold comparison.
    
    drift: allowance for natural variation
    threshold: decision boundary for alarm
    """
    if len(values) < 10:
        return {"detected": False, "reason": "insufficient_data"}

    mean = np.mean(values)
    std = np.std(values)
    if std == 0:
        return {"detected": False, "reason": "zero_variance"}

    # Normalize
    z = (values - mean) / std

    # Upper and lower CUSUM
    s_pos = np.zeros(len(z))
    s_neg = np.zeros(len(z))

    for i in range(1, len(z)):
        s_pos[i] = max(0, s_pos[i - 1] + z[i] - drift)
        s_neg[i] = max(0, s_neg[i - 1] - z[i] - drift)

    # Detection
    alarm_up = np.where(s_pos > threshold)[0]
    alarm_down = np.where(s_neg > threshold)[0]

    detected = len(alarm_up) > 0 or len(alarm_down) > 0

    return {
        "detected": detected,
        "direction": "increase" if len(alarm_up) > 0 and len(alarm_down) == 0
                     else "decrease" if len(alarm_down) > 0 and len(alarm_up) == 0
                     else "both" if detected else "none",
        "first_alarm_index": int(min(
            alarm_up[0] if len(alarm_up) > 0 else len(values),
            alarm_down[0] if len(alarm_down) > 0 else len(values),
        )) if detected else None,
        "process_mean": round(float(mean), 4),
        "process_std": round(float(std), 4),
        "max_cusum_pos": round(float(s_pos.max()), 4),
        "max_cusum_neg": round(float(s_neg.max()), 4),
        "threshold": threshold,
    }


def offline_changepoint_detection(
    values: np.ndarray,
    model: str = "rbf",
    min_size: int = 5,
    penalty_value: float = None,
) -> Dict:
    """
    Offline changepoint detection using Ruptures library.
    
    Finds structural breaks in time series data —
    points where the statistical properties change.
    
    Models: 'rbf' (default), 'l2' (mean shift), 'clinear'
    """
    if not HAS_RUPTURES:
        return {"detected": False, "reason": "ruptures_not_installed"}

    if len(values) < min_size * 2:
        return {"detected": False, "reason": "insufficient_data"}

    # Auto-select penalty if not specified
    if penalty_value is None:
        penalty_value = np.log(len(values)) * np.var(values)

    try:
        algo = rpt.Pelt(model=model, min_size=min_size).fit(values.reshape(-1, 1))
        changepoints = algo.predict(pen=penalty_value)

        # Remove the last element (always = len)
        changepoints = [cp for cp in changepoints if cp < len(values)]

        return {
            "detected": len(changepoints) > 0,
            "changepoints": changepoints,
            "n_segments": len(changepoints) + 1,
            "segment_means": _segment_means(values, changepoints),
            "model": model,
            "penalty": round(penalty_value, 4),
        }
    except Exception as e:
        return {"detected": False, "reason": str(e)}


def _segment_means(values: np.ndarray, changepoints: List[int]) -> List[Dict]:
    """Compute mean and std for each segment."""
    boundaries = [0] + changepoints + [len(values)]
    segments = []
    for i in range(len(boundaries) - 1):
        segment = values[boundaries[i]:boundaries[i + 1]]
        segments.append({
            "start": boundaries[i],
            "end": boundaries[i + 1],
            "mean": round(float(np.mean(segment)), 4),
            "std": round(float(np.std(segment)), 4),
            "n": len(segment),
        })
    return segments


def ewma_anomaly_detection(
    values: np.ndarray,
    span: int = 7,
    n_sigma: float = 2.5,
) -> Dict:
    """
    Exponentially Weighted Moving Average anomaly detection.
    
    Flags values that deviate more than n_sigma from the EWMA.
    More recent values weighted more heavily.
    """
    if len(values) < span:
        return {"anomalies": [], "reason": "insufficient_data"}

    series = pd.Series(values)
    ewma = series.ewm(span=span).mean()
    ewma_std = series.ewm(span=span).std()

    upper = ewma + n_sigma * ewma_std
    lower = ewma - n_sigma * ewma_std

    anomalies = []
    for i in range(span, len(values)):
        if values[i] > upper.iloc[i] or values[i] < lower.iloc[i]:
            anomalies.append({
                "index": i,
                "value": round(float(values[i]), 4),
                "expected": round(float(ewma.iloc[i]), 4),
                "upper_bound": round(float(upper.iloc[i]), 4),
                "lower_bound": round(float(lower.iloc[i]), 4),
                "deviation_sigma": round(
                    abs(values[i] - ewma.iloc[i]) / (ewma_std.iloc[i] + 1e-8), 2
                ),
            })

    return {
        "anomalies": anomalies,
        "n_anomalies": len(anomalies),
        "current_ewma": round(float(ewma.iloc[-1]), 4),
        "current_value": round(float(values[-1]), 4),
        "span": span,
        "n_sigma": n_sigma,
    }


def trend_decomposition(
    values: np.ndarray,
    period: int = 7,
) -> Dict:
    """
    Seasonal decomposition to isolate trend from noise.
    
    Separates: trend + seasonal + residual
    Useful for: "Is reply rate actually declining, or is
    this just weekly seasonality?"
    """
    if not HAS_STATSMODELS:
        return {"decomposed": False, "reason": "statsmodels_not_installed"}

    if len(values) < period * 2:
        return {"decomposed": False, "reason": "insufficient_data_for_period"}

    try:
        series = pd.Series(values)
        result = seasonal_decompose(series, model="additive", period=period)

        trend = result.trend.dropna()

        # Trend direction via linear regression
        if len(trend) >= 3:
            x = np.arange(len(trend))
            slope, intercept, r_value, p_value, std_err = stats.linregress(x, trend.values)
            trend_direction = "increasing" if slope > 0 else "decreasing" if slope < 0 else "flat"
        else:
            slope, r_value, p_value = 0, 0, 1
            trend_direction = "insufficient_data"

        return {
            "decomposed": True,
            "trend_direction": trend_direction,
            "trend_slope": round(float(slope), 6),
            "trend_r_squared": round(float(r_value ** 2), 4),
            "trend_p_value": round(float(p_value), 6),
            "trend_significant": p_value < 0.05,
            "seasonal_strength": round(
                float(1 - np.var(result.resid.dropna()) / np.var(series - result.trend.fillna(0))),
                4
            ) if np.var(series - result.trend.fillna(0)) > 0 else 0,
            "current_trend_value": round(float(trend.iloc[-1]), 4) if len(trend) > 0 else None,
        }
    except Exception as e:
        return {"decomposed": False, "reason": str(e)}


def detect_regime_change(
    metrics: pd.DataFrame,
    metric_type: str = "reply_rate",
    methods: List[str] = None,
) -> Dict:
    """
    Multi-method regime change detection.
    
    Runs CUSUM, EWMA anomaly, and changepoint detection.
    A regime change is declared only if >= 2 methods agree.
    
    This is the proper replacement for the naive
    "30% drop from average" check.
    """
    if methods is None:
        methods = ["cusum", "ewma", "changepoint"]

    filtered = metrics[metrics["metric_type"] == metric_type] if "metric_type" in metrics.columns else metrics
    if filtered.empty or len(filtered) < 10:
        return {"detected": False, "reason": "insufficient_data", "methods_agree": 0}

    values = filtered["metric_value"].values.astype(float)
    results = {}
    detections = 0

    if "cusum" in methods:
        results["cusum"] = cusum_detection(values)
        if results["cusum"]["detected"]:
            detections += 1

    if "ewma" in methods:
        results["ewma"] = ewma_anomaly_detection(values)
        if results["ewma"]["n_anomalies"] > 2:
            detections += 1

    if "changepoint" in methods and HAS_RUPTURES:
        results["changepoint"] = offline_changepoint_detection(values)
        if results["changepoint"]["detected"]:
            detections += 1

    return {
        "detected": detections >= 2,
        "methods_agree": detections,
        "total_methods": len(methods),
        "results": results,
        "recommendation": "suspend_optimization" if detections >= 2 else "continue",
    }
