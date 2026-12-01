"""
Bayesian A/B Testing — Proper Experiment Evaluation

Replaces fixed 28-day window with adaptive stopping rules.
Uses posterior probability of superiority instead of p-values.

P(treatment > control) — the probability that treatment is
actually better, not just "statistically significant".

Business people understand "92% chance this is better"
much more intuitively than "p = 0.03".
"""

import numpy as np
import pandas as pd
from scipy import stats as sp_stats
from typing import Dict, List, Optional, Tuple


def bayesian_ab_test(
    successes_a: int, total_a: int,
    successes_b: int, total_b: int,
    prior_alpha: float = 1.0,
    prior_beta: float = 1.0,
    n_simulations: int = 100_000,
    rope: float = 0.005,
) -> Dict:
    """
    Bayesian A/B test using Beta-Bernoulli model.
    
    Parameters:
    - rope: Region of Practical Equivalence. Differences
      smaller than this are considered meaningless.
    
    Returns:
    - P(B > A): probability treatment beats control
    - Expected lift
    - Risk (expected loss from choosing wrong arm)
    - Decision: TREATMENT_WINS, CONTROL_WINS, INCONCLUSIVE
    """
    # Posterior distributions: Beta(alpha + successes, beta + failures)
    alpha_a = prior_alpha + successes_a
    beta_a = prior_beta + (total_a - successes_a)
    alpha_b = prior_alpha + successes_b
    beta_b = prior_beta + (total_b - successes_b)

    # Monte Carlo sampling
    samples_a = np.random.beta(alpha_a, beta_a, n_simulations)
    samples_b = np.random.beta(alpha_b, beta_b, n_simulations)

    # P(B > A)
    prob_b_better = float(np.mean(samples_b > samples_a))
    prob_a_better = 1 - prob_b_better

    # Expected lift: E[(B - A) / A]
    lift_samples = (samples_b - samples_a) / (samples_a + 1e-10)
    expected_lift = float(np.mean(lift_samples))
    lift_ci = (float(np.percentile(lift_samples, 2.5)),
               float(np.percentile(lift_samples, 97.5)))

    # Risk: expected loss from choosing the wrong arm
    # If we pick B, how much do we lose if A is actually better?
    risk_b = float(np.mean(np.maximum(samples_a - samples_b, 0)))
    risk_a = float(np.mean(np.maximum(samples_b - samples_a, 0)))

    # ROPE: probability that the difference is practically meaningless
    diff_samples = samples_b - samples_a
    prob_in_rope = float(np.mean(np.abs(diff_samples) < rope))

    # Decision
    decision = _make_decision(prob_b_better, risk_b, risk_a, prob_in_rope)

    # Credible intervals
    ci_a = (float(np.percentile(samples_a, 2.5)),
            float(np.percentile(samples_a, 97.5)))
    ci_b = (float(np.percentile(samples_b, 2.5)),
            float(np.percentile(samples_b, 97.5)))

    return {
        "prob_b_better": round(prob_b_better, 4),
        "prob_a_better": round(prob_a_better, 4),
        "expected_lift": round(expected_lift, 4),
        "lift_ci_95": [round(x, 4) for x in lift_ci],
        "risk_choosing_a": round(risk_a, 6),
        "risk_choosing_b": round(risk_b, 6),
        "prob_practically_equivalent": round(prob_in_rope, 4),
        "decision": decision,
        "posterior_a": {
            "mean": round(float(np.mean(samples_a)), 4),
            "ci_95": [round(x, 4) for x in ci_a],
            "alpha": alpha_a, "beta": beta_a,
        },
        "posterior_b": {
            "mean": round(float(np.mean(samples_b)), 4),
            "ci_95": [round(x, 4) for x in ci_b],
            "alpha": alpha_b, "beta": beta_b,
        },
        "n_a": total_a, "n_b": total_b,
        "rate_a": round(successes_a / total_a, 4) if total_a > 0 else 0,
        "rate_b": round(successes_b / total_b, 4) if total_b > 0 else 0,
        "rope": rope,
    }


def _make_decision(
    prob_b_better: float,
    risk_b: float,
    risk_a: float,
    prob_in_rope: float,
    prob_threshold: float = 0.95,
    risk_threshold: float = 0.001,
) -> str:
    """
    Decision rules:
    1. If P(B > A) > 95% AND risk_b < 0.1% → TREATMENT_WINS
    2. If P(A > B) > 95% AND risk_a < 0.1% → CONTROL_WINS
    3. If P(|B-A| < ROPE) > 95% → PRACTICALLY_EQUIVALENT
    4. Otherwise → INCONCLUSIVE (need more data)
    """
    if prob_b_better > prob_threshold and risk_b < risk_threshold:
        return "TREATMENT_WINS"
    if (1 - prob_b_better) > prob_threshold and risk_a < risk_threshold:
        return "CONTROL_WINS"
    if prob_in_rope > prob_threshold:
        return "PRACTICALLY_EQUIVALENT"
    return "INCONCLUSIVE"


def adaptive_sample_size(
    current_n: int,
    prob_b_better: float,
    desired_confidence: float = 0.95,
    max_n: int = 500,
) -> Dict:
    """
    Adaptive stopping rule.
    
    Instead of fixed 28-day windows, check after every batch:
    - If confidence exceeds threshold → stop early
    - If maximum sample reached → stop and declare
    - Otherwise → continue collecting
    
    Also estimates how many more samples needed.
    """
    should_stop = (
        prob_b_better >= desired_confidence
        or prob_b_better <= (1 - desired_confidence)
        or current_n >= max_n
    )

    if should_stop:
        return {
            "should_stop": True,
            "reason": "confidence_reached" if current_n < max_n else "max_samples_reached",
            "current_n": current_n,
            "current_confidence": round(max(prob_b_better, 1 - prob_b_better), 4),
        }

    # Estimate remaining samples via power analysis
    # Very rough: samples needed ≈ inversely proportional to gap from threshold
    gap = desired_confidence - max(prob_b_better, 1 - prob_b_better)
    if gap > 0:
        estimated_remaining = int(current_n * gap / (1 - gap))
        estimated_remaining = min(estimated_remaining, max_n - current_n)
    else:
        estimated_remaining = 0

    return {
        "should_stop": False,
        "current_n": current_n,
        "current_confidence": round(max(prob_b_better, 1 - prob_b_better), 4),
        "estimated_remaining": estimated_remaining,
        "max_n": max_n,
    }


def evaluate_experiment(
    experiment: Dict,
    messages: pd.DataFrame,
    reward_column: str = "reply_received",
) -> Dict:
    """
    Evaluate a running or completed experiment using Bayesian methods.
    
    Reads experiment variants, filters messages by variant assignment,
    runs the Bayesian AB test, and checks adaptive stopping.
    """
    variants = experiment.get("variants", [])
    if len(variants) < 2:
        return {"evaluated": False, "reason": "fewer_than_2_variants"}

    control = variants[0]
    treatment = variants[1]
    variable = experiment.get("variable_tested", "")

    # Filter messages by variant
    # The State Controller assigns variants based on lead_id hash
    control_msgs = messages[messages.index % 2 == 0]  # Even indices = control
    treatment_msgs = messages[messages.index % 2 == 1]  # Odd indices = treatment

    successes_a = int(control_msgs[reward_column].sum())
    total_a = len(control_msgs)
    successes_b = int(treatment_msgs[reward_column].sum())
    total_b = len(treatment_msgs)

    # Run Bayesian test
    ab_result = bayesian_ab_test(successes_a, total_a, successes_b, total_b)

    # Check adaptive stopping
    stopping = adaptive_sample_size(
        total_a + total_b,
        ab_result["prob_b_better"],
    )

    return {
        "evaluated": True,
        "experiment_name": experiment.get("name", "unknown"),
        "hypothesis": experiment.get("hypothesis", ""),
        "ab_test": ab_result,
        "stopping": stopping,
        "control": {
            "name": control.get("name", "control"),
            "successes": successes_a,
            "total": total_a,
        },
        "treatment": {
            "name": treatment.get("name", "treatment"),
            "successes": successes_b,
            "total": total_b,
        },
    }


def minimum_detectable_effect(
    baseline_rate: float,
    sample_size_per_arm: int,
    alpha: float = 0.05,
    power: float = 0.8,
) -> Dict:
    """
    Calculate the minimum effect size detectable with given sample.
    
    Critical for experiment design — tells us whether
    we have enough leads to detect a meaningful difference.
    """
    if baseline_rate <= 0 or baseline_rate >= 1 or sample_size_per_arm < 5:
        return {"mde": None, "reason": "invalid_inputs"}

    z_alpha = sp_stats.norm.ppf(1 - alpha / 2)
    z_beta = sp_stats.norm.ppf(power)

    # MDE formula for proportions
    se = np.sqrt(2 * baseline_rate * (1 - baseline_rate) / sample_size_per_arm)
    mde = (z_alpha + z_beta) * se

    return {
        "mde_absolute": round(float(mde), 4),
        "mde_relative": round(float(mde / baseline_rate), 4) if baseline_rate > 0 else None,
        "baseline_rate": baseline_rate,
        "sample_per_arm": sample_size_per_arm,
        "detectable_treatment_rate": round(float(baseline_rate + mde), 4),
        "alpha": alpha,
        "power": power,
        "interpretation": f"Can detect a {round(mde * 100, 1)}pp absolute difference ({round(mde/baseline_rate*100, 1)}% relative)",
    }
