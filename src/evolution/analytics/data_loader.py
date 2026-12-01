"""
Data Loader — Supabase → pandas DataFrames

Loads raw pipeline data into clean DataFrames for
statistical analysis. The single source of truth for
the analytics engine.
"""

import os
import pandas as pd
import numpy as np
from supabase import create_client
from dotenv import load_dotenv

load_dotenv()

_client = None


def get_client():
    global _client
    if _client is None:
        url = os.environ["SUPABASE_URL"]
        key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
        _client = create_client(url, key)
    return _client


IST_OFFSET = pd.Timedelta(hours=5, minutes=30)


def load_messages(project_slug: str, since: str) -> pd.DataFrame:
    """Load sent messages with lead info."""
    client = get_client()
    resp = (
        client.table("lead_messages")
        .select(
            "id, lead_id, touchpoint_number, channel, angle_type, "
            "human_authenticity_score, personalization_level, "
            "status, sent_at, delivered_at, scheduled_at, "
            "reply_received, quality_gate_passed, quality_gate_details, "
            "created_at"
        )
        .eq("project_slug", project_slug)
        .gte("created_at", since)
        .neq("status", "QUEUED")
        .execute()
    )

    df = pd.DataFrame(resp.data)
    if df.empty:
        return df

    for col in ["sent_at", "delivered_at", "scheduled_at", "created_at"]:
        if col in df.columns:
            df[col] = pd.to_datetime(df[col], utc=True, errors="coerce")

    # Add IST columns
    if "sent_at" in df.columns:
        df["sent_at_ist"] = df["sent_at"] + IST_OFFSET
        df["send_hour_ist"] = df["sent_at_ist"].dt.hour
        df["send_dow_ist"] = df["sent_at_ist"].dt.dayofweek  # 0=Mon

    df["reply_received"] = df["reply_received"].fillna(False).astype(bool)
    return df


def load_leads(project_slug: str = None) -> pd.DataFrame:
    """Load leads with state."""
    client = get_client()
    query = client.table("leads").select(
        "id, business_name, city, current_state, business_type, "
        "pain_score, discovered_at, created_at"
    )
    if project_slug:
        query = query.eq("project_slug", project_slug)

    resp = query.execute()
    df = pd.DataFrame(resp.data)
    if not df.empty:
        for col in ["discovered_at", "created_at"]:
            if col in df.columns:
                df[col] = pd.to_datetime(df[col], utc=True, errors="coerce")
    return df


def load_signals(project_slug: str = None, since: str = None) -> pd.DataFrame:
    """Load lead signals."""
    client = get_client()
    query = client.table("lead_signals").select(
        "id, lead_id, signal_type, confidence_score, created_at"
    )
    if since:
        query = query.gte("created_at", since)
    resp = query.execute()
    df = pd.DataFrame(resp.data)
    if not df.empty:
        df["created_at"] = pd.to_datetime(df["created_at"], utc=True, errors="coerce")
    return df


def load_pipeline_metrics(project_slug: str, since: str) -> pd.DataFrame:
    """Load time-series pipeline metrics."""
    client = get_client()
    resp = (
        client.table("pipeline_metrics")
        .select("*")
        .eq("project_slug", project_slug)
        .gte("recorded_at", since)
        .order("recorded_at", desc=False)
        .execute()
    )
    df = pd.DataFrame(resp.data)
    if not df.empty:
        df["recorded_at"] = pd.to_datetime(df["recorded_at"], utc=True, errors="coerce")
    return df


def load_view(view_name: str) -> pd.DataFrame:
    """Load data from an analytics view."""
    client = get_client()
    resp = client.table(view_name).select("*").execute()
    return pd.DataFrame(resp.data)


def merge_messages_leads(
    messages: pd.DataFrame, leads: pd.DataFrame
) -> pd.DataFrame:
    """Merge messages with lead metadata."""
    if messages.empty or leads.empty:
        return messages
    return messages.merge(
        leads[["id", "business_name", "city", "current_state", "business_type", "pain_score"]],
        left_on="lead_id",
        right_on="id",
        how="left",
        suffixes=("", "_lead"),
    )
