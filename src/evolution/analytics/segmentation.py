"""
Lead Segmentation — Behavioral Clustering

Discovers natural segments in the lead population using
unsupervised learning. Replaces hand-coded business_type
categories with data-driven segments.

"We assumed restaurant owners and mess owners respond to
different angles. The data shows 4 natural segments that
cut across those categories — and they respond differently."
"""

import numpy as np
import pandas as pd
from sklearn.preprocessing import StandardScaler, LabelEncoder
from sklearn.cluster import KMeans, DBSCAN
from sklearn.metrics import silhouette_score, calinski_harabasz_score
from sklearn.decomposition import PCA
from typing import Dict, List, Optional


def segment_leads(
    leads: pd.DataFrame,
    signals: pd.DataFrame,
    messages: pd.DataFrame,
    n_clusters: int = None,
    max_clusters: int = 8,
) -> Dict:
    """
    Cluster leads by behavioral features.
    
    If n_clusters is None, automatically selects optimal k
    using silhouette score.
    """
    # Build feature matrix
    features = _build_feature_matrix(leads, signals, messages)

    if features.empty or len(features) < 10:
        return {"clustered": False, "reason": f"insufficient_data (n={len(features)})"}

    # Scale features
    scaler = StandardScaler()
    X_scaled = scaler.fit_transform(features.fillna(0))

    # Auto-select k if not specified
    if n_clusters is None:
        n_clusters = _find_optimal_k(X_scaled, max_clusters)

    # K-Means clustering
    kmeans = KMeans(n_clusters=n_clusters, random_state=42, n_init=10)
    labels = kmeans.fit_predict(X_scaled)

    # Evaluation metrics
    sil_score = silhouette_score(X_scaled, labels) if n_clusters > 1 else 0
    ch_score = calinski_harabasz_score(X_scaled, labels) if n_clusters > 1 else 0

    # PCA for visualization (2D projection)
    pca = PCA(n_components=min(2, X_scaled.shape[1]))
    X_pca = pca.fit_transform(X_scaled)

    # Segment profiles
    features["segment"] = labels
    segment_profiles = _build_segment_profiles(features, leads, messages)

    return {
        "clustered": True,
        "n_clusters": n_clusters,
        "n_leads": len(features),
        "silhouette_score": round(float(sil_score), 4),
        "calinski_harabasz_score": round(float(ch_score), 4),
        "pca_variance_explained": [round(float(v), 4) for v in pca.explained_variance_ratio_],
        "segment_profiles": segment_profiles,
        "segment_sizes": {
            str(k): int(v)
            for k, v in pd.Series(labels).value_counts().sort_index().items()
        },
        "feature_columns": list(features.columns),
    }


def _build_feature_matrix(
    leads: pd.DataFrame,
    signals: pd.DataFrame,
    messages: pd.DataFrame,
) -> pd.DataFrame:
    """Build numeric feature matrix from raw data."""
    features = pd.DataFrame(index=leads["id"])

    # Pain score
    if "pain_score" in leads.columns:
        features["pain_score"] = leads.set_index("id")["pain_score"]

    # Signal counts per type
    if not signals.empty:
        sig_counts = (
            signals.groupby(["lead_id", "signal_type"]).size()
            .unstack(fill_value=0)
            .add_prefix("sig_")
        )
        features = features.join(sig_counts, how="left")

        # Total signals and max confidence
        features["sig_total"] = signals.groupby("lead_id").size()
        features["sig_max_conf"] = signals.groupby("lead_id")["confidence_score"].max()

    # Message features
    if not messages.empty:
        tp1 = messages[messages["touchpoint_number"] == 1]
        if not tp1.empty:
            msg_feats = tp1.groupby("lead_id").agg({
                "human_authenticity_score": "first",
                "send_hour_ist": "first",
            }).rename(columns={
                "human_authenticity_score": "authenticity",
                "send_hour_ist": "send_hour",
            })
            features = features.join(msg_feats, how="left")

    # City encoding
    if "city" in leads.columns:
        le = LabelEncoder()
        city_encoded = le.fit_transform(leads["city"].fillna("UNKNOWN").astype(str))
        features["city_code"] = pd.Series(city_encoded, index=leads["id"]).values

    # Business type encoding
    if "business_type" in leads.columns:
        le = LabelEncoder()
        bt_encoded = le.fit_transform(leads["business_type"].fillna("UNKNOWN").astype(str))
        features["btype_code"] = pd.Series(bt_encoded, index=leads["id"]).values

    return features.fillna(0)


def _find_optimal_k(X: np.ndarray, max_k: int = 8) -> int:
    """Find optimal number of clusters using silhouette score."""
    if len(X) < max_k:
        max_k = len(X) // 2

    best_k = 2
    best_score = -1

    for k in range(2, min(max_k + 1, len(X))):
        kmeans = KMeans(n_clusters=k, random_state=42, n_init=10)
        labels = kmeans.fit_predict(X)
        score = silhouette_score(X, labels)
        if score > best_score:
            best_score = score
            best_k = k

    return best_k


def _build_segment_profiles(
    features: pd.DataFrame,
    leads: pd.DataFrame,
    messages: pd.DataFrame,
) -> Dict:
    """Characterize each segment — what makes it distinct."""
    profiles = {}

    for seg in sorted(features["segment"].unique()):
        mask = features["segment"] == seg
        seg_features = features[mask].drop(columns=["segment"])
        seg_lead_ids = features[mask].index

        # Feature means vs global means
        global_means = features.drop(columns=["segment"]).mean()
        seg_means = seg_features.mean()
        diff = seg_means - global_means

        # Top distinguishing features (largest absolute difference from global mean)
        distinguishing = diff.abs().sort_values(ascending=False).head(5)

        # Outcome data
        seg_leads = leads[leads["id"].isin(seg_lead_ids)]
        reply_rate = 0
        if not messages.empty:
            seg_msgs = messages[messages["lead_id"].isin(seg_lead_ids)]
            if len(seg_msgs) > 0:
                reply_rate = seg_msgs["reply_received"].mean()

        # Most common business types and cities
        top_cities = seg_leads["city"].value_counts().head(3).to_dict() if "city" in seg_leads.columns else {}
        top_btypes = seg_leads["business_type"].value_counts().head(3).to_dict() if "business_type" in seg_leads.columns else {}

        profiles[str(seg)] = {
            "size": int(mask.sum()),
            "reply_rate": round(float(reply_rate), 4),
            "distinguishing_features": {
                k: round(float(v), 4) for k, v in distinguishing.items()
            },
            "feature_means": {
                k: round(float(v), 4) for k, v in seg_means.items()
            },
            "top_cities": {str(k): int(v) for k, v in top_cities.items()},
            "top_business_types": {str(k): int(v) for k, v in top_btypes.items()},
        }

    return profiles
