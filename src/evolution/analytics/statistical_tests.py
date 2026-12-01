"""
Statistical Tests — Proper Hypothesis Testing

Replaces naive percentage comparisons with:
- Chi-squared tests for categorical comparisons (angle A vs B)
- Fisher's exact test for small samples
- Mann-Whitney U for continuous distributions (timing)
- Proportion z-tests with confidence intervals
- Bonferroni correction for multiple comparisons
- Effect size (Cohen's h) for practical significance
"""

import numpy as np
import pandas as pd
from scipy import stats
from typing import Dict, List, Tuple, Optional


def proportion_test(
    successes_a: int, total_a: int,
    successes_b: int, total_b: int,
    alpha: float = 0.05,
) -> Dict:
    """
    Two-proportion z-test.
    H0: p_a == p_b
    Returns p-value, confidence intervals, effect size (Cohen's h).
    """
    if total_a == 0 or total_b == 0:
        return {"significant": False, "reason": "zero_sample"}

    p_a = successes_a / total_a
    p_b = successes_b / total_b
    p_pool = (successes_a + successes_b) / (total_a + total_b)

    se = np.sqrt(p_pool * (1 - p_pool) * (1 / total_a + 1 / total_b))
    if se == 0:
        return {"significant": False, "reason": "zero_variance"}

    z_stat = (p_a - p_b) / se
    p_value = 2 * stats.norm.sf(abs(z_stat))

    # Confidence intervals for each proportion (Wilson score)
    ci_a = _wilson_ci(successes_a, total_a, alpha)
    ci_b = _wilson_ci(successes_b, total_b, alpha)

    # Cohen's h — effect size for proportions
    cohens_h = 2 * np.arcsin(np.sqrt(p_a)) - 2 * np.arcsin(np.sqrt(p_b))

    return {
        "p_a": round(p_a, 4),
        "p_b": round(p_b, 4),
        "difference": round(p_a - p_b, 4),
        "z_statistic": round(z_stat, 4),
        "p_value": round(p_value, 6),
        "significant": p_value < alpha,
        "ci_a": [round(x, 4) for x in ci_a],
        "ci_b": [round(x, 4) for x in ci_b],
        "cohens_h": round(cohens_h, 4),
        "effect_size": _interpret_cohens_h(abs(cohens_h)),
        "n_a": total_a,
        "n_b": total_b,
    }


def _wilson_ci(successes: int, total: int, alpha: float = 0.05) -> Tuple[float, float]:
    """Wilson score confidence interval — better than Wald for small samples."""
    if total == 0:
        return (0.0, 0.0)
    z = stats.norm.ppf(1 - alpha / 2)
    p = successes / total
    denom = 1 + z**2 / total
    center = (p + z**2 / (2 * total)) / denom
    spread = z * np.sqrt((p * (1 - p) + z**2 / (4 * total)) / total) / denom
    return (max(0, center - spread), min(1, center + spread))


def _interpret_cohens_h(h: float) -> str:
    if h < 0.2:
        return "negligible"
    elif h < 0.5:
        return "small"
    elif h < 0.8:
        return "medium"
    return "large"


def chi_squared_test(contingency_table: np.ndarray, alpha: float = 0.05) -> Dict:
    """
    Chi-squared test for independence.
    Input: 2D array where rows = groups, cols = [success, failure].
    Used for: comparing multiple angles simultaneously.
    """
    if contingency_table.shape[0] < 2 or contingency_table.min() < 0:
        return {"significant": False, "reason": "insufficient_groups"}

    # Check expected frequencies — use Fisher's if any < 5
    _, expected = stats.chi2_contingency(contingency_table)[:2], stats.chi2_contingency(contingency_table)[3]

    if expected.min() < 5:
        # For 2x2, use Fisher's exact
        if contingency_table.shape == (2, 2):
            return fishers_exact_test(contingency_table, alpha)
        # For larger, still run chi-squared but flag the issue
        chi2, p_value, dof, expected = stats.chi2_contingency(contingency_table)
        return {
            "chi2": round(chi2, 4),
            "p_value": round(p_value, 6),
            "dof": dof,
            "significant": p_value < alpha,
            "warning": "expected_frequencies_below_5",
            "cramers_v": round(_cramers_v(chi2, contingency_table), 4),
        }

    chi2, p_value, dof, expected = stats.chi2_contingency(contingency_table)
    return {
        "chi2": round(chi2, 4),
        "p_value": round(p_value, 6),
        "dof": dof,
        "significant": p_value < alpha,
        "cramers_v": round(_cramers_v(chi2, contingency_table), 4),
    }


def _cramers_v(chi2: float, table: np.ndarray) -> float:
    """Cramér's V — effect size for chi-squared."""
    n = table.sum()
    k = min(table.shape) - 1
    if n == 0 or k == 0:
        return 0.0
    return np.sqrt(chi2 / (n * k))


def fishers_exact_test(table_2x2: np.ndarray, alpha: float = 0.05) -> Dict:
    """Fisher's exact test for 2x2 tables (small samples)."""
    odds_ratio, p_value = stats.fisher_exact(table_2x2)
    return {
        "odds_ratio": round(odds_ratio, 4),
        "p_value": round(p_value, 6),
        "significant": p_value < alpha,
        "test": "fisher_exact",
    }


def mann_whitney_u(group_a: np.ndarray, group_b: np.ndarray, alpha: float = 0.05) -> Dict:
    """
    Mann-Whitney U test for comparing distributions.
    Non-parametric — doesn't assume normality.
    Used for: comparing reply timing, quality scores between groups.
    """
    if len(group_a) < 3 or len(group_b) < 3:
        return {"significant": False, "reason": "insufficient_samples"}

    u_stat, p_value = stats.mannwhitneyu(group_a, group_b, alternative="two-sided")

    # Rank-biserial correlation as effect size
    n1, n2 = len(group_a), len(group_b)
    r = 1 - (2 * u_stat) / (n1 * n2)

    return {
        "u_statistic": round(u_stat, 4),
        "p_value": round(p_value, 6),
        "significant": p_value < alpha,
        "rank_biserial_r": round(r, 4),
        "effect_size": _interpret_r(abs(r)),
        "median_a": round(float(np.median(group_a)), 4),
        "median_b": round(float(np.median(group_b)), 4),
        "n_a": n1,
        "n_b": n2,
    }


def _interpret_r(r: float) -> str:
    if r < 0.1:
        return "negligible"
    elif r < 0.3:
        return "small"
    elif r < 0.5:
        return "medium"
    return "large"


def bonferroni_correction(p_values: List[float], alpha: float = 0.05) -> Dict:
    """
    Bonferroni correction for multiple comparisons.
    Prevents false positives when running many tests.
    """
    m = len(p_values)
    if m == 0:
        return {"adjusted_alpha": alpha, "significant": []}

    adjusted_alpha = alpha / m
    significant = [p < adjusted_alpha for p in p_values]

    return {
        "original_alpha": alpha,
        "adjusted_alpha": round(adjusted_alpha, 6),
        "num_tests": m,
        "significant": significant,
        "num_significant": sum(significant),
    }


def bootstrap_confidence_interval(
    data: np.ndarray,
    statistic_fn=np.mean,
    n_bootstrap: int = 5000,
    alpha: float = 0.05,
) -> Dict:
    """
    Non-parametric bootstrap CI.
    Works for any statistic — mean, median, ratio.
    """
    if len(data) < 2:
        return {"ci": [0, 0], "point_estimate": 0}

    boot_stats = np.array([
        statistic_fn(np.random.choice(data, size=len(data), replace=True))
        for _ in range(n_bootstrap)
    ])

    ci_lower = np.percentile(boot_stats, 100 * alpha / 2)
    ci_upper = np.percentile(boot_stats, 100 * (1 - alpha / 2))

    return {
        "point_estimate": round(float(statistic_fn(data)), 4),
        "ci": [round(float(ci_lower), 4), round(float(ci_upper), 4)],
        "ci_width": round(float(ci_upper - ci_lower), 4),
        "n_bootstrap": n_bootstrap,
        "alpha": alpha,
    }


def compare_angles_statistically(
    angle_data: pd.DataFrame,
    reply_col: str = "reply_received",
    angle_col: str = "angle_type",
    alpha: float = 0.05,
) -> Dict:
    """
    Full statistical comparison of angle performance.
    
    1. Chi-squared omnibus test (are angles different at all?)
    2. Pairwise proportion tests with Bonferroni correction
    3. Effect sizes for each pair
    4. Bootstrap CIs for each angle's reply rate
    """
    angles = angle_data[angle_col].dropna().unique()
    if len(angles) < 2:
        return {"significant": False, "reason": "fewer_than_2_angles"}

    # Build contingency table
    contingency = []
    angle_stats = {}
    for angle in angles:
        mask = angle_data[angle_col] == angle
        successes = int(angle_data.loc[mask, reply_col].sum())
        total = int(mask.sum())
        contingency.append([successes, total - successes])
        angle_stats[angle] = {"successes": successes, "total": total}

    contingency = np.array(contingency)

    # Omnibus test
    omnibus = chi_squared_test(contingency, alpha)

    # Pairwise comparisons
    pairwise = {}
    p_values = []
    angle_list = list(angles)

    for i in range(len(angle_list)):
        for j in range(i + 1, len(angle_list)):
            a, b = angle_list[i], angle_list[j]
            result = proportion_test(
                angle_stats[a]["successes"], angle_stats[a]["total"],
                angle_stats[b]["successes"], angle_stats[b]["total"],
                alpha,
            )
            key = f"{a}_vs_{b}"
            pairwise[key] = result
            p_values.append(result.get("p_value", 1.0))

    # Bonferroni correction
    correction = bonferroni_correction(p_values, alpha)

    # Bootstrap CIs per angle
    bootstrap_cis = {}
    for angle in angles:
        mask = angle_data[angle_col] == angle
        replies = angle_data.loc[mask, reply_col].astype(float).values
        if len(replies) >= 5:
            bootstrap_cis[angle] = bootstrap_confidence_interval(replies)

    return {
        "omnibus": omnibus,
        "pairwise": pairwise,
        "bonferroni": correction,
        "bootstrap_cis": bootstrap_cis,
        "angle_stats": {
            a: {
                "reply_rate": round(s["successes"] / s["total"], 4) if s["total"] > 0 else 0,
                **s,
            }
            for a, s in angle_stats.items()
        },
    }
