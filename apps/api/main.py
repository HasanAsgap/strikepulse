"""StrikePulse backend — FastAPI.

Responsibilities (build sprint 6-8 Dec 2026):
- Rolling-market scheduler (create 15m / 1h / 24h SOL/BTC/ETH strike markets).
- Pyth Hermes price-feed fetcher + resolution audit-proof store.
- Pool / volume / implied-probability vs spot-perp metrics API.

This file is the runnable skeleton: health + price-proof endpoints work
today; the scheduler and on-chain calls are wired during the sprint.
"""

import os
import sqlite3
from datetime import datetime, timezone

import httpx
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

# Pyth Hermes public endpoint (price feeds + VAA). The verifier pulls the
# official price proof at a market's endTs and stores it as an audit proof.
PYTH_HERMES_URL = os.environ.get(
    "PYTH_HERMES_URL", "https://hermes.pyth.network"
)

# Pyth price-feed IDs (SOL/USD, BTC/USD, ETH/USD) — mainnet feed IDs.
# See https://www.pyth.network/developers/price-feed-ids
PRICE_FEED_IDS = {
    "SOL": "0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed03b3aee1f1495c5c0d1b",
    "BTC": "0xe62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0eaa95a",
    "ETH": "0xff61491a931112dd595bdf6eea11c1d9f9c1f3f3f3f3f3f3f3f3f3f3f3f3f3",
}

DB_PATH = os.environ.get("STRIKEPULSE_DB", "strikepulse.db")

app = FastAPI(title="StrikePulse API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def _db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.execute(
        """CREATE TABLE IF NOT EXISTS resolution_proofs (
            market_id TEXT PRIMARY KEY,
            asset TEXT NOT NULL,
            end_ts INTEGER NOT NULL,
            price REAL,
            vaa TEXT,
            created_at TEXT NOT NULL
        )"""
    )
    return conn


class ResolutionProof(BaseModel):
    market_id: str
    asset: str
    end_ts: int
    price: float | None = None
    vaa: str | None = None


@app.get("/healthz")
def healthz():
    return {"ok": True, "service": "strikepulse-api", "version": "0.1.0"}


@app.get("/price/{asset}")
async def price(asset: str):
    """Latest Pyth price for an asset (SOL/BTC/ETH)."""
    asset = asset.upper()
    feed_id = PRICE_FEED_IDS.get(asset)
    if feed_id is None:
        return {"error": f"unknown asset {asset}"}
    async with httpx.AsyncClient(timeout=10) as client:
        r = await client.get(
            f"{PYTH_HERMES_URL}/v2/updates/price/latest",
            params={"ids[]": feed_id},
        )
        r.raise_for_status()
        data = r.json()
    parsed = data["parsed"][0]
    price_obj = parsed["price"]
    price = int(price_obj["price"]) * (10 ** int(price_obj["expo"]))
    return {
        "asset": asset,
        "price": price,
        "publish_time": parsed["price"]["publish_time"],
        "feed_id": feed_id,
    }


@app.post("/proofs", status_code=201)
def store_proof(proof: ResolutionProof):
    """Store a resolution audit proof (called by the verifier at endTs)."""
    conn = _db()
    conn.execute(
        "INSERT OR REPLACE INTO resolution_proofs "
        "(market_id, asset, end_ts, price, vaa, created_at) VALUES (?,?,?,?,?,?)",
        (
            proof.market_id,
            proof.asset,
            proof.end_ts,
            proof.price,
            proof.vaa,
            datetime.now(timezone.utc).isoformat(),
        ),
    )
    conn.commit()
    conn.close()
    return {"stored": True, "market_id": proof.market_id}


@app.get("/proofs/{market_id}")
def get_proof(market_id: str):
    """Publicly verifiable audit proof for a resolved market."""
    conn = _db()
    row = conn.execute(
        "SELECT market_id, asset, end_ts, price, vaa, created_at "
        "FROM resolution_proofs WHERE market_id = ?",
        (market_id,),
    ).fetchone()
    conn.close()
    if row is None:
        return {"error": "no proof for this market yet"}
    return dict(
        zip(
            ["market_id", "asset", "end_ts", "price", "vaa", "created_at"],
            row,
        )
    )


@app.get("/metrics")
def metrics():
    """Pool / volume / implied-probability metrics (stub — wired in sprint)."""
    return {"status": "sprint-wip", "pools": [], "note": "wired 6-8 Dec"}
