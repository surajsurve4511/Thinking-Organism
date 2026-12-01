"""
Lead Scoring Model — Predictive Conversion Probability

Trains a Gradient Boosted Classifier to predict which leads
will convert, using features extracted from the full pipeline.

This replaces the Researcher's static pain_score with a
learned probability based on actual conversion outcomes.

Also provides feature importance — which factors actually
drive conversion. This is the Evolution Node's most valuable
output to the Strategist and Oracle.
"""

import numpy as np
import pandas as pd
from sklearn.ensemble import GradientBoostingClassifier, RandomForestClassifier
from sklearn.model_selection import StratifiedKFold, cross_val_score
from sklearn.preprocessing import LabelEncoder, StandardScaler
from sklearn.metrics import (
    roc_auc_score, precision_recall_curve, average_precision_score,
    classification_report,
)
from sklearn.inspection import permutation_importance
from typing import Dict, List, Optional, Tuple
import json


POSITIVE_STATES = {"REPLIED", "HUMAN_HANDOVER", "CONVERTED"}
NEGATIVE_STATES = {"DISQUALIFIED", "LOST", "DORMANT"}


def prepare_features(
    leads: pd.DataFrame,
    messages: pd.DataFrame,
    signals: pd.DataFrame,
) -> Tuple[pd.DataFrame, pd.Series]:
    """
    Feature engineering from raw pipeline data.
    
    Features:
    - Signal profile: count per signal_type, max confidence
    - Business profile: city (encoded), business_type (encoded)
    - Message quality: human_authenticity_score, personalization_level
    - Timing: send_hour, send_dow
    - Pipeline velocity: hours from discovery to contact
    - Pain score from Researcher
    """
    # Filter to leads with terminal outcomes
    terminal_leads = leads[
        leads["current_state"].isin(POSITIVE_STATES | NEGATIVE_STATES)
    ].copy()

    if terminal_leads.empty:
        return pd.DataFrame(), pd.Series(dtype=float)

    # Target variable
    terminal_leads["converted"] = terminal_leads["current_state"].isin(POSITIVE_STATES).astype(int)

    # ── Signal features ──
    if not signals.empty:
        signal_counts = (
            signals.groupby(["lead_id", "signal_type"])
            .size()
            .unstack(fill_value=0)
            .add_prefix("signal_count_")
        )
        signal_max_conf = (
            signals.groupby("lead_id")["confidence_score"]
            .max()
            .rename("signal_max_confidence")
        )
        signal_total = (
            signals.groupby("lead_id")
            .size()
            .rename("signal_total_count")
        )
        terminal_leads = terminal_leads.merge(signal_counts, left_on="id", right_index=True, how="left")
        terminal_leads = terminal_leads.merge(signal_max_conf, left_on="id", right_index=True, how="left")
        terminal_leads = terminal_leads.merge(signal_total, left_on="id", right_index=True, how="left")

    # ── Message features (TP1 only) ──
    if not messages.empty:
        tp1 = messages[messages["touchpoint_number"] == 1].copy()
        if not tp1.empty:
            msg_features = tp1.groupby("lead_id").agg({
                "human_authenticity_score": "first",
                "send_hour_ist": "first",
                "send_dow_ist": "first",
                "angle_type": "first",
                "channel": "first",
            }).rename(columns={
                "human_authenticity_score": "msg_authenticity",
                "send_hour_ist": "send_hour",
                "send_dow_ist": "send_dow",
            })
            terminal_leads = terminal_leads.merge(msg_features, left_on="id", right_index=True, how="left")

    # ── Encode categoricals ──
    le_cols = {}
    for col in ["city", "business_type", "angle_type", "channel"]:
        if col in terminal_leads.columns:
            le = LabelEncoder()
            mask = terminal_leads[col].notna()
            if mask.any():
                terminal_leads.loc[mask, f"{col}_encoded"] = le.fit_transform(
                    terminal_leads.loc[mask, col].astype(str)
                )
                le_cols[col] = le

    # ── Select features ──
    feature_cols = [
        c for c in terminal_leads.columns
        if c.startswith("signal_count_")
        or c in [
            "signal_max_confidence", "signal_total_count", "pain_score",
            "msg_authenticity", "send_hour", "send_dow",
            "city_encoded", "business_type_encoded",
            "angle_type_encoded", "channel_encoded",
        ]
    ]

    feature_cols = [c for c in feature_cols if c in terminal_leads.columns]

    X = terminal_leads[feature_cols].fillna(0).astype(float)
    y = terminal_leads["converted"]

    return X, y


def train_lead_scorer(
    X: pd.DataFrame,
    y: pd.Series,
    n_estimators: int = 100,
    max_depth: int = 4,
) -> Dict:
    """
    Train gradient boosted classifier with cross-validation.
    
    Returns model performance metrics, feature importances,
    and the trained model for scoring new leads.
    """
    if len(X) < 20 or y.nunique() < 2:
        return {
            "trained": False,
            "reason": f"insufficient_data (n={len(X)}, classes={y.nunique()})",
        }

    # Stratified k-fold cross-validation
    n_splits = min(5, int(y.value_counts().min()))
    if n_splits < 2:
        n_splits = 2

    model = GradientBoostingClassifier(
        n_estimators=n_estimators,
        max_depth=max_depth,
        learning_rate=0.1,
        subsample=0.8,
        random_state=42,
    )

    cv = StratifiedKFold(n_splits=n_splits, shuffle=True, random_state=42)

    # AUC-ROC cross-validation
    try:
        auc_scores = cross_val_score(model, X, y, cv=cv, scoring="roc_auc")
    except ValueError:
        auc_scores = np.array([0.5])

    # Train final model on all data
    model.fit(X, y)

    # Feature importance (impurity-based)
    feature_importance = pd.Series(
        model.feature_importances_,
        index=X.columns,
    ).sort_values(ascending=False)

    # Permutation importance (more reliable)
    try:
        perm_imp = permutation_importance(
            model, X, y, n_repeats=10, random_state=42, scoring="roc_auc"
        )
        perm_importance = pd.Series(
            perm_imp.importances_mean,
            index=X.columns,
        ).sort_values(ascending=False)
    except Exception:
        perm_importance = feature_importance

    # Predicted probabilities for calibration check
    y_prob = model.predict_proba(X)[:, 1]

    return {
        "trained": True,
        "n_samples": len(X),
        "n_positive": int(y.sum()),
        "n_negative": int((1 - y).sum()),
        "class_balance": round(y.mean(), 4),
        "cv_auc_mean": round(float(auc_scores.mean()), 4),
        "cv_auc_std": round(float(auc_scores.std()), 4),
        "cv_auc_scores": [round(float(s), 4) for s in auc_scores],
        "feature_importance_impurity": {
            k: round(float(v), 4)
            for k, v in feature_importance.head(15).items()
        },
        "feature_importance_permutation": {
            k: round(float(v), 4)
            for k, v in perm_importance.head(15).items()
        },
        "top_3_features": list(perm_importance.head(3).index),
        "avg_predicted_probability": round(float(y_prob.mean()), 4),
    }


def find_optimal_threshold(y_true: np.ndarray, y_prob: np.ndarray) -> Dict:
    """Find the probability threshold that maximizes F1."""
    precision, recall, thresholds = precision_recall_curve(y_true, y_prob)
    f1_scores = 2 * (precision[:-1] * recall[:-1]) / (precision[:-1] + recall[:-1] + 1e-8)
    best_idx = np.argmax(f1_scores)

    return {
        "optimal_threshold": round(float(thresholds[best_idx]), 4),
        "precision_at_threshold": round(float(precision[best_idx]), 4),
        "recall_at_threshold": round(float(recall[best_idx]), 4),
        "f1_at_threshold": round(float(f1_scores[best_idx]), 4),
        "average_precision": round(float(average_precision_score(y_true, y_prob)), 4),
    }
