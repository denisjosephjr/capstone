"""
app.py - IAS-DAS backend (FastAPI, hosted on Render).

Flow:
  1. Frontend uploads the file + inserts the submissions row (api.js already does this).
  2. Frontend then calls  POST /analyze  {"submission_id": "..."}  with the user's
     Supabase access token in the Authorization header.
  3. We verify the token, make sure the submission belongs to that user, compare it
     against the other submissions, and upsert a row in analysis_reports.
  4. The report page already reads analysis_reports, so it just works.

Secrets come ONLY from environment variables (Render dashboard). Nothing is hardcoded.
  SUPABASE_URL           e.g. https://xxxx.supabase.co
  SUPABASE_SERVICE_KEY   service_role key (server only - never put this in the frontend)
  ALLOWED_ORIGINS        comma-separated, e.g. https://capstone-bfrontend.vercel.app
"""
import os
import re
from datetime import datetime, timezone

import requests
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from similarity import compare

SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
SERVICE_KEY = os.environ.get("SUPABASE_SERVICE_KEY", "")
ORIGINS = [o.strip() for o in os.environ.get(
    "ALLOWED_ORIGINS", "https://capstone-bfrontend.vercel.app").split(",") if o.strip()]

MAX_CANDIDATES = 500
UUID_RE = re.compile(r"^[0-9a-fA-F-]{8,64}$")

app = FastAPI(title="IAS-DAS backend")
app.add_middleware(
    CORSMiddleware,
    allow_origins=ORIGINS,
    allow_methods=["POST", "GET", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


def _headers(extra=None):
    h = {"apikey": SERVICE_KEY, "Authorization": f"Bearer {SERVICE_KEY}"}
    if extra:
        h.update(extra)
    return h


def _rest(path, params=None):
    r = requests.get(f"{SUPABASE_URL}/rest/v1/{path}", headers=_headers(),
                     params=params, timeout=20)
    if not r.ok:
        raise HTTPException(502, f"Database read failed ({r.status_code}).")
    return r.json()


def _verify_user(authorization: str):
    """Ask Supabase who owns this access token. Returns the user's id."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Missing access token.")
    token = authorization.split(" ", 1)[1]
    r = requests.get(f"{SUPABASE_URL}/auth/v1/user",
                     headers={"apikey": SERVICE_KEY, "Authorization": f"Bearer {token}"},
                     timeout=15)
    if not r.ok:
        raise HTTPException(401, "Invalid or expired session.")
    return r.json()["id"]


class AnalyzeRequest(BaseModel):
    submission_id: str


@app.get("/health")
def health():
    return {"ok": True, "configured": bool(SUPABASE_URL and SERVICE_KEY)}


@app.post("/analyze")
def analyze(body: AnalyzeRequest, authorization: str = Header(default="")):
    if not (SUPABASE_URL and SERVICE_KEY):
        raise HTTPException(500, "Server is not configured.")
    if not UUID_RE.match(body.submission_id):
        raise HTTPException(400, "Bad submission id.")

    user_id = _verify_user(authorization)

    rows = _rest("submissions", {
        "submission_id": f"eq.{body.submission_id}",
        "select": "submission_id,user_id,class_id,source_code,file_type,"
                  "submitted_at,classes(class_name,is_personal)",
        "limit": "1",
    })
    if not rows:
        raise HTTPException(404, "Submission not found.")
    sub = rows[0]
    if str(sub["user_id"]) != str(user_id):
        raise HTTPException(403, "Not your submission.")

    code = sub.get("source_code")
    if not code:
        # pdf/docx: text extraction not built yet, leave the report "pending"
        return {"status": "skipped", "reason": "file type not text-readable yet"}

    cls = sub.get("classes") or {}
    params = {
        "select": "submission_id,class_id,source_code,submitted_at,classes(class_name,is_personal)",
        "submission_id": f"neq.{sub['submission_id']}",
        "user_id": f"neq.{sub['user_id']}",           # don't match against yourself
        "source_code": "not.is.null",
        "submitted_at": f"lt.{sub['submitted_at']}",   # only earlier work can be the source
        "order": "submitted_at.desc",
        "limit": str(MAX_CANDIDATES),
    }
    if not cls.get("is_personal"):
        params["class_id"] = f"eq.{sub['class_id']}"
    others_rows = _rest("submissions", params)

    others = []
    for i, o in enumerate(others_rows, 1):
        oc = o.get("classes") or {}
        if oc.get("is_personal"):
            continue  # personal self-checks are never used as a reference corpus
        others.append({
            "id": o["submission_id"],
            # anonymous on purpose: students must not see other students' identities
            "label": f"Earlier submission {i}",
            "class_name": oc.get("class_name", ""),
            "term": (o.get("submitted_at") or "")[:7],
            "code": o["source_code"],
        })

    overall, sources = compare(code, others)

    report = {
        "submission_id": sub["submission_id"],
        "similarity_score": overall,
        "distribution_json": {"sources": [
            {k: s[k] for k in ("label", "class_name", "term", "percent", "lines")}
            for s in sources[:4]
        ]},
        # AI-vs-human detection is not implemented yet (Taizo's agent plugs in here).
        "ai_vs_human_flag": "not_assessed",
        "notes": f"Compared against {len(others)} earlier submissions.",
        "analyzed_at": datetime.now(timezone.utc).isoformat(),
    }
    r = requests.post(
        f"{SUPABASE_URL}/rest/v1/analysis_reports?on_conflict=submission_id",
        headers=_headers({"Content-Type": "application/json",
                          "Prefer": "resolution=merge-duplicates,return=minimal"}),
        json=report, timeout=20)
    if not r.ok:
        raise HTTPException(502, f"Could not save report ({r.status_code}).")

    return {"status": "done", "similarity": overall, "matches": len(sources)}
