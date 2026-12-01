#!/usr/bin/env python3
"""
Analytics Engine — Main Entry Point

The brain of the Evolution Node's analytical capability.
Called by the JS pipeline via subprocess.

Usage:
    python engine.py --project messmaster --pillar ANGLE --since 2026-01-01
    python engine.py --project messmaster --action lead_score
    python engine.py --project messmaster --action regime_change
    python engine.py --project messmaster --action segment
    python engine.py --project messmaster --action ab_test --experiment-id <uuid>

Input: CLI arguments + Supabase connection
Output: JSON to stdout (consumed by JS pipeline)
"""

import argparse
import json
import sys
import os
import numpy as np
import pandas as pd

# Add project root to path
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from data_loader import (
    load_messages, load_leads, load_signals,
    load_pipeline_metrics, load_view, merge_messages_leads,
)
from statistical_tests import (
    compare_angles_statistically, proportion_test,
    mann_whitney_u, bootstrap_confidence_interval,
)
from bandit import (
    build_bandit_from_data, contextual_bandits, regret_analysis,
)
from lead_scoring import prepare_features, train_lead_scorer
from time_series import detect_regime_change, trend_decomposition
from ab_testing import bayesian_ab_test, minimum_detectable_effect
from segmentation import segment_leads


class NumpyEncoder(json.JSONEncoder):
    """Handle numpy types in JSON serialization."""
    def default(self, obj):
        if isinstance(obj, (np.integer,)):
            return int(obj)
        if isinstance(obj, (np.floating,)):
            return float(obj)
        if isinstance(obj, np.ndarray):
            return obj.tolist()
        if isinstance(obj, np.bool_):
            return bool(obj)
        if isinstance(obj, pd.Timestamp):
            return obj.isoformat()
        return super().default(obj)


def run_pillar_analysis(project_slug: str, pillar: str, since: str) -> dict:
    """
    Run full statistical analysis for a pillar.
    Replaces the naive JS pillar modules.
    """
    messages = load_messages(project_slug, since)
    leads = load_leads(project_slug)

    if messages.empty:
        return {"error": "no_messages", "pillar": pillar}

    messages = merge_messages_leads(messages, leads)
    tp1 = messages[messages["touchpoint_number"] == 1].copy()

    if pillar == "ANGLE_PERFORMANCE":
        return _analyze_angles(tp1, messages, project_slug, since)
    elif pillar == "SIGNAL_QUALITY":
        return _analyze_signals(messages, leads, project_slug, since)
    elif pillar == "TIMING_CHANNEL":
        return _analyze_timing(messages, project_slug, since)
    elif pillar == "MESSAGE_QUALITY":
        return _analyze_quality(messages, project_slug, since)
    else:
        return {"error": f"unknown_pillar: {pillar}"}


def _analyze_angles(tp1: pd.DataFrame, all_msgs: pd.DataFrame,
                    project_slug: str, since: str) -> dict:
    """Pillar 1: Angle performance with proper statistics."""
    results = {"pillar": "ANGLE_PERFORMANCE", "findings": [], "recommendations": []}

    if tp1.empty or "angle_type" not in tp1.columns:
        results["error"] = "no_angle_data"
        return results

    # ── Chi-squared omnibus + pairwise proportion tests ──
    stat_comparison = compare_angles_statistically(tp1, "reply_received", "angle_type")
    results["statistical_tests"] = stat_comparison

    # ── Thompson Sampling bandit ──
    bandit = build_bandit_from_data(tp1, "angle_type", "reply_received")
    results["bandit"] = {
        "weights": bandit.get_weights(),
        "statistics": bandit.get_statistics(),
        "serialized": bandit.to_dict(),
    }

    # ── Contextual bandits by city ──
    if "city" in tp1.columns:
        ctx_bandits = contextual_bandits(tp1, "angle_type", "reply_received", ["city"])
        results["contextual_bandits"] = {
            ctx: {
                "weights": b.get_weights(),
                "statistics": b.get_statistics(),
            }
            for ctx, b in ctx_bandits.items()
        }

    # ── Contextual bandits by business_type ──
    if "business_type" in tp1.columns:
        bt_bandits = contextual_bandits(tp1, "angle_type", "reply_received", ["business_type"])
        results["business_type_bandits"] = {
            ctx: {
                "weights": b.get_weights(),
                "statistics": b.get_statistics(),
            }
            for ctx, b in bt_bandits.items()
        }

    # ── Regret analysis ──
    results["regret"] = regret_analysis(tp1, "angle_type", "reply_received")

    # ── Bootstrap CIs per angle ──
    for angle in tp1["angle_type"].dropna().unique():
        mask = tp1["angle_type"] == angle
        replies = tp1.loc[mask, "reply_received"].astype(float).values
        if len(replies) >= 5:
            ci = bootstrap_confidence_interval(replies)
            results["findings"].append({
                "type": "angle_bootstrap_ci",
                "angle": angle,
                "reply_rate": ci["point_estimate"],
                "ci_95": ci["ci"],
                "sample_size": len(replies),
            })

    # ── Recommendations from bandit weights ──
    weights = bandit.get_weights()
    if weights:
        sorted_weights = sorted(weights.items(), key=lambda x: x[1], reverse=True)
        if len(sorted_weights) >= 2:
            best = sorted_weights[0]
            worst = sorted_weights[-1]
            if best[1] > worst[1] * 2:
                stats_for_pair = bandit.get_statistics()
                results["recommendations"].append({
                    "type": "bandit_weight_update",
                    "source": "thompson_sampling",
                    "weights": weights,
                    "best_arm": best[0],
                    "best_weight": best[1],
                    "worst_arm": worst[0],
                    "worst_weight": worst[1],
                    "reasoning": (
                        f"Thompson Sampling: {best[0]} selection probability "
                        f"{best[1]:.1%} vs {worst[0]} at {worst[1]:.1%}"
                    ),
                    "confidence": "HIGH" if stats_for_pair[best[0]]["total_trials"] >= 30 else "MEDIUM",
                })

    results["sample_size"] = len(tp1)
    results["sufficient"] = len(tp1) >= 20
    return results


def _analyze_signals(messages: pd.DataFrame, leads: pd.DataFrame,
                     project_slug: str, since: str) -> dict:
    """Pillar 2: Signal quality with proper stats."""
    results = {"pillar": "SIGNAL_QUALITY", "findings": [], "recommendations": []}
    signals = load_signals(project_slug, since)

    if signals.empty:
        results["error"] = "no_signal_data"
        return results

    # Merge signal outcomes
    signal_outcomes = signals.merge(
        leads[["id", "current_state"]],
        left_on="lead_id", right_on="id", how="left",
    )

    POSITIVE = {"REPLIED", "HUMAN_HANDOVER", "CONVERTED"}
    NEGATIVE = {"DISQUALIFIED", "LOST"}

    signal_outcomes["positive"] = signal_outcomes["current_state"].isin(POSITIVE).astype(int)
    signal_outcomes["negative"] = signal_outcomes["current_state"].isin(NEGATIVE).astype(int)

    # ── Per-signal-type conversion rate with CIs ──
    for stype in signal_outcomes["signal_type"].dropna().unique():
        mask = signal_outcomes["signal_type"] == stype
        subset = signal_outcomes[mask]
        if len(subset) < 5:
            continue

        replies = subset["positive"].values
        ci = bootstrap_confidence_interval(replies)
        disqual_rate = subset["negative"].mean()

        results["findings"].append({
            "type": "signal_conversion",
            "signal_type": stype,
            "conversion_rate": ci["point_estimate"],
            "ci_95": ci["ci"],
            "disqual_rate": round(float(disqual_rate), 4),
            "sample_size": len(subset),
        })

        # High disqualification recommendation
        if disqual_rate > 0.7 and len(subset) >= 15:
            results["recommendations"].append({
                "type": "deprioritize_signal",
                "signal_type": stype,
                "disqual_rate": round(float(disqual_rate), 4),
                "ci": ci["ci"],
                "sample_size": len(subset),
                "reasoning": (
                    f"{stype}: {disqual_rate:.0%} disqualification rate "
                    f"(CI: [{ci['ci'][0]:.0%}, {ci['ci'][1]:.0%}])"
                ),
                "confidence": "HIGH" if len(subset) >= 30 else "MEDIUM",
            })

    # ── Confidence calibration ──
    for stype in signal_outcomes["signal_type"].dropna().unique():
        mask = signal_outcomes["signal_type"] == stype
        subset = signal_outcomes[mask]
        if len(subset) < 20:
            continue

        high_conf = subset[subset["confidence_score"] >= 0.7]["positive"].values
        low_conf = subset[subset["confidence_score"] < 0.5]["positive"].values

        if len(high_conf) >= 5 and len(low_conf) >= 5:
            mwu = mann_whitney_u(high_conf.astype(float), low_conf.astype(float))
            if mwu.get("significant") and mwu["median_a"] < mwu["median_b"]:
                results["findings"].append({
                    "type": "confidence_miscalibration",
                    "signal_type": stype,
                    "test": mwu,
                    "message": f"Confidence inversely correlated for {stype}",
                })

    results["sample_size"] = len(signal_outcomes)
    results["sufficient"] = len(signal_outcomes) >= 20
    return results


def _analyze_timing(messages: pd.DataFrame, project_slug: str, since: str) -> dict:
    """Pillar 3: Timing and channel with proper stats."""
    results = {"pillar": "TIMING_CHANNEL", "findings": [], "recommendations": []}
    sent = messages[messages["sent_at"].notna()].copy()

    if sent.empty:
        results["error"] = "no_sent_messages"
        return results

    # ── Hour-of-day analysis with proportion tests ──
    if "send_hour_ist" in sent.columns:
        hour_data = sent.groupby("send_hour_ist").agg(
            total=("reply_received", "size"),
            replied=("reply_received", "sum"),
        ).reset_index()

        hour_data["reply_rate"] = hour_data["replied"] / hour_data["total"]
        results["findings"].append({
            "type": "hour_performance",
            "data": hour_data.to_dict(orient="records"),
        })

        # Best vs worst hour comparison
        valid_hours = hour_data[hour_data["total"] >= 5]
        if len(valid_hours) >= 2:
            best = valid_hours.loc[valid_hours["reply_rate"].idxmax()]
            worst = valid_hours.loc[valid_hours["reply_rate"].idxmin()]
            test = proportion_test(
                int(best["replied"]), int(best["total"]),
                int(worst["replied"]), int(worst["total"]),
            )
            results["findings"].append({
                "type": "best_vs_worst_hour",
                "best_hour": int(best["send_hour_ist"]),
                "worst_hour": int(worst["send_hour_ist"]),
                "test": test,
            })

    # ── Channel comparison with Bayesian test ──
    if "channel" in sent.columns:
        channels = sent["channel"].unique()
        if len(channels) >= 2:
            for i, ch_a in enumerate(channels):
                for ch_b in channels[i+1:]:
                    a_data = sent[sent["channel"] == ch_a]
                    b_data = sent[sent["channel"] == ch_b]
                    if len(a_data) >= 5 and len(b_data) >= 5:
                        bayes = bayesian_ab_test(
                            int(a_data["reply_received"].sum()), len(a_data),
                            int(b_data["reply_received"].sum()), len(b_data),
                        )
                        results["findings"].append({
                            "type": "channel_bayesian_comparison",
                            "channel_a": str(ch_a),
                            "channel_b": str(ch_b),
                            "test": bayes,
                        })

    # ── Time series trend ──
    metrics = load_pipeline_metrics(project_slug, since)
    if not metrics.empty:
        reply_metrics = metrics[metrics.get("metric_type", "") == "reply_rate"]
        if len(reply_metrics) >= 14:
            trend = trend_decomposition(reply_metrics["metric_value"].values)
            results["findings"].append({"type": "reply_rate_trend", "trend": trend})

    # ── MDE for experiment planning ──
    overall_rate = sent["reply_received"].mean()
    if overall_rate > 0:
        mde = minimum_detectable_effect(overall_rate, len(sent) // 2)
        results["experiment_power"] = mde

    results["sample_size"] = len(sent)
    results["sufficient"] = len(sent) >= 20
    return results


def _analyze_quality(messages: pd.DataFrame, project_slug: str, since: str) -> dict:
    """Pillar 4: Message quality correlation."""
    results = {"pillar": "MESSAGE_QUALITY", "findings": [], "recommendations": []}
    sent = messages[messages["sent_at"].notna()].copy()

    if sent.empty or "human_authenticity_score" not in sent.columns:
        results["error"] = "no_quality_data"
        return results

    # ── Authenticity score vs reply rate ──
    scored = sent[sent["human_authenticity_score"].notna()].copy()
    if len(scored) >= 10:
        high = scored[scored["human_authenticity_score"] >= 9]
        medium = scored[(scored["human_authenticity_score"] >= 7) & (scored["human_authenticity_score"] < 9)]

        if len(high) >= 5 and len(medium) >= 5:
            test = proportion_test(
                int(high["reply_received"].sum()), len(high),
                int(medium["reply_received"].sum()), len(medium),
            )
            results["findings"].append({
                "type": "authenticity_vs_reply",
                "high_score_n": len(high),
                "medium_score_n": len(medium),
                "test": test,
            })

            if test["significant"] and test["p_a"] > test["p_b"]:
                results["recommendations"].append({
                    "type": "raise_quality_threshold",
                    "test_result": test,
                    "reasoning": (
                        f"Messages scoring 9-10 have {test['p_a']:.1%} reply rate vs "
                        f"{test['p_b']:.1%} for 7-8 (p={test['p_value']:.4f}, "
                        f"effect size: {test['effect_size']})"
                    ),
                    "confidence": "HIGH" if test["effect_size"] in ("medium", "large") else "MEDIUM",
                })

    # ── Correlation analysis ──
    if "human_authenticity_score" in scored.columns and len(scored) >= 15:
        from scipy.stats import spearmanr
        corr, p_val = spearmanr(
            scored["human_authenticity_score"],
            scored["reply_received"].astype(float),
        )
        results["findings"].append({
            "type": "authenticity_correlation",
            "spearman_r": round(float(corr), 4),
            "p_value": round(float(p_val), 6),
            "significant": p_val < 0.05,
            "interpretation": (
                "positive" if corr > 0.1 else
                "negative" if corr < -0.1 else
                "no_correlation"
            ),
        })

    results["sample_size"] = len(sent)
    results["sufficient"] = len(sent) >= 20
    return results


def run_lead_scoring(project_slug: str, since: str) -> dict:
    """Train lead scoring model and return feature importances."""
    messages = load_messages(project_slug, since)
    leads = load_leads(project_slug)
    signals = load_signals(project_slug, since)

    if messages.empty:
        messages = pd.DataFrame()

    X, y = prepare_features(leads, messages, signals)
    if X.empty:
        return {"trained": False, "reason": "no_terminal_leads"}

    return train_lead_scorer(X, y)


def run_regime_change(project_slug: str, since: str) -> dict:
    """Multi-method regime change detection."""
    metrics = load_pipeline_metrics(project_slug, since)
    if metrics.empty:
        return {"detected": False, "reason": "no_metrics"}

    return detect_regime_change(metrics)


def run_segmentation(project_slug: str, since: str) -> dict:
    """Behavioral lead segmentation."""
    messages = load_messages(project_slug, since)
    leads = load_leads(project_slug)
    signals = load_signals(project_slug, since)

    return segment_leads(leads, signals, messages)


def main():
    parser = argparse.ArgumentParser(description="Thinking Organism Analytics Engine")
    parser.add_argument("--project", "-p", default="messmaster")
    parser.add_argument("--pillar", choices=["ANGLE_PERFORMANCE", "SIGNAL_QUALITY",
                                              "TIMING_CHANNEL", "MESSAGE_QUALITY"])
    parser.add_argument("--action", choices=["pillar", "lead_score", "regime_change",
                                              "segment", "ab_test"])
    parser.add_argument("--since", default=None,
                        help="ISO date for data window start")
    parser.add_argument("--experiment-id", default=None)

    args = parser.parse_args()

    # Default since = 30 days ago
    if args.since is None:
        args.since = (pd.Timestamp.now(tz="UTC") - pd.Timedelta(days=30)).isoformat()

    action = args.action or "pillar"

    try:
        if action == "pillar" and args.pillar:
            result = run_pillar_analysis(args.project, args.pillar, args.since)
        elif action == "lead_score":
            result = run_lead_scoring(args.project, args.since)
        elif action == "regime_change":
            result = run_regime_change(args.project, args.since)
        elif action == "segment":
            result = run_segmentation(args.project, args.since)
        else:
            result = {"error": "specify --pillar or --action"}

        print(json.dumps(result, cls=NumpyEncoder, indent=2))

    except Exception as e:
        error_result = {"error": str(e), "type": type(e).__name__}
        print(json.dumps(error_result), file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
