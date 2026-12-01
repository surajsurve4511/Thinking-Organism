"""
Multi-Armed Bandit — Thompson Sampling for Angle Selection

Instead of fixed angle weights that update weekly,
Thompson Sampling maintains Beta distributions per angle
and samples from them to make probabilistic selections.

This is the proper solution to the exploration-exploitation
tradeoff: it automatically explores undersampled angles
while exploiting angles known to perform well.

Used by: Strategist (angle selection), State Controller (channel routing)
"""

import numpy as np
import pandas as pd
import json
from typing import Dict, List, Optional, Tuple


class ThompsonSampler:
    """
    Thompson Sampling with Beta-Bernoulli model.
    
    For each arm (angle/channel), maintains:
    - alpha: successes + 1 (Beta prior)
    - beta: failures + 1 (Beta prior)
    
    Selection: sample from Beta(alpha, beta) for each arm,
    pick the arm with highest sample.
    """

    def __init__(self, arms: List[str], prior_alpha: float = 1.0, prior_beta: float = 1.0):
        self.arms = {
            arm: {"alpha": prior_alpha, "beta": prior_beta, "total": 0, "successes": 0}
            for arm in arms
        }

    def update(self, arm: str, success: bool):
        """Update posterior with observed outcome."""
        if arm not in self.arms:
            self.arms[arm] = {"alpha": 1.0, "beta": 1.0, "total": 0, "successes": 0}
        self.arms[arm]["total"] += 1
        if success:
            self.arms[arm]["alpha"] += 1
            self.arms[arm]["successes"] += 1
        else:
            self.arms[arm]["beta"] += 1

    def sample(self) -> str:
        """Sample from posterior and return best arm."""
        samples = {
            arm: np.random.beta(params["alpha"], params["beta"])
            for arm, params in self.arms.items()
        }
        return max(samples, key=samples.get)

    def get_weights(self, n_samples: int = 10000) -> Dict[str, float]:
        """
        Monte Carlo estimate of selection probability per arm.
        This is what gets written to the config as angle_weights.
        """
        wins = {arm: 0 for arm in self.arms}
        for _ in range(n_samples):
            samples = {
                arm: np.random.beta(params["alpha"], params["beta"])
                for arm, params in self.arms.items()
            }
            winner = max(samples, key=samples.get)
            wins[winner] += 1

        total = sum(wins.values())
        return {arm: round(count / total, 4) for arm, count in wins.items()}

    def get_statistics(self) -> Dict[str, Dict]:
        """Return posterior statistics for each arm."""
        result = {}
        for arm, params in self.arms.items():
            a, b = params["alpha"], params["beta"]
            mean = a / (a + b)
            var = (a * b) / ((a + b) ** 2 * (a + b + 1))
            # 95% credible interval
            ci_lower = float(np.percentile(
                np.random.beta(a, b, size=10000), 2.5
            ))
            ci_upper = float(np.percentile(
                np.random.beta(a, b, size=10000), 97.5
            ))
            result[arm] = {
                "alpha": a,
                "beta": b,
                "posterior_mean": round(mean, 4),
                "posterior_std": round(np.sqrt(var), 4),
                "credible_interval_95": [round(ci_lower, 4), round(ci_upper, 4)],
                "total_trials": params["total"],
                "successes": params["successes"],
                "empirical_rate": round(params["successes"] / params["total"], 4) if params["total"] > 0 else 0,
            }
        return result

    def to_dict(self) -> Dict:
        """Serialize for storage in config."""
        return {arm: {"alpha": p["alpha"], "beta": p["beta"]} for arm, p in self.arms.items()}

    @classmethod
    def from_dict(cls, data: Dict) -> "ThompsonSampler":
        """Deserialize from config."""
        sampler = cls(list(data.keys()))
        for arm, params in data.items():
            sampler.arms[arm]["alpha"] = params["alpha"]
            sampler.arms[arm]["beta"] = params["beta"]
        return sampler


def build_bandit_from_data(
    messages: pd.DataFrame,
    arm_column: str = "angle_type",
    reward_column: str = "reply_received",
    prior_alpha: float = 1.0,
    prior_beta: float = 1.0,
) -> ThompsonSampler:
    """
    Build a Thompson Sampler from historical message data.
    
    Each row in the DataFrame is a trial.
    arm_column identifies the arm pulled.
    reward_column is the binary outcome.
    """
    arms = messages[arm_column].dropna().unique().tolist()
    sampler = ThompsonSampler(arms, prior_alpha, prior_beta)

    for _, row in messages.iterrows():
        arm = row[arm_column]
        if pd.isna(arm):
            continue
        success = bool(row[reward_column])
        sampler.update(arm, success)

    return sampler


def contextual_bandits(
    messages: pd.DataFrame,
    arm_column: str = "angle_type",
    reward_column: str = "reply_received",
    context_columns: List[str] = None,
) -> Dict[str, ThompsonSampler]:
    """
    Contextual bandits — separate bandit per context group.
    
    Example contexts: city, business_type
    Creates separate Thompson Samplers for each unique
    combination of context values.
    
    This is what enables: "PAIN_MIRROR is best for restaurants
    in Pune, but FRESH_START is best for dhaba in tier-2 cities"
    """
    if context_columns is None:
        context_columns = ["city"]

    bandits = {}
    for context_vals, group in messages.groupby(context_columns, dropna=False):
        if isinstance(context_vals, str):
            context_key = context_vals
        else:
            context_key = "|".join(str(v) for v in context_vals)

        if len(group) < 5:
            continue  # Not enough data for this context

        bandits[context_key] = build_bandit_from_data(
            group, arm_column, reward_column
        )

    return bandits


def regret_analysis(
    messages: pd.DataFrame,
    arm_column: str = "angle_type",
    reward_column: str = "reply_received",
) -> Dict:
    """
    Compute cumulative regret — how much reward was lost
    by not always picking the best arm.
    
    Lower regret = better exploration-exploitation balance.
    Used to evaluate whether the bandit is converging.
    """
    arms = messages[arm_column].dropna().unique()
    arm_rates = {}
    for arm in arms:
        mask = messages[arm_column] == arm
        total = mask.sum()
        if total > 0:
            arm_rates[arm] = messages.loc[mask, reward_column].mean()
        else:
            arm_rates[arm] = 0

    if not arm_rates:
        return {"total_regret": 0, "avg_regret": 0}

    best_rate = max(arm_rates.values())

    cumulative_regret = 0
    for _, row in messages.iterrows():
        arm = row[arm_column]
        if pd.isna(arm):
            continue
        reward = float(row[reward_column])
        regret = best_rate - arm_rates.get(arm, 0)
        cumulative_regret += regret

    n = len(messages)
    return {
        "total_regret": round(cumulative_regret, 4),
        "avg_regret_per_trial": round(cumulative_regret / n, 4) if n > 0 else 0,
        "best_arm": max(arm_rates, key=arm_rates.get),
        "best_rate": round(best_rate, 4),
        "arm_rates": {a: round(r, 4) for a, r in arm_rates.items()},
        "n_trials": n,
    }
