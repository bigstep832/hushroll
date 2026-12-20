import sqlite3
from pathlib import Path

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .overpay_review import ProviderError, configured_overpay
from .wallet_network import network_status
from .review_flow import generate_report, refresh_report
from .review_store import (
    FEE_ZATS as REVIEW_FEE_ZATS,
    ReviewError,
    address_pool,
    configured_store,
    database_path,
    public_order,
    unavailable,
)


ORIGIN = "http://127.0.0.1:8000"
WEB_ROOT = Path(__file__).resolve().parents[1] / "web"

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.get("/api/wallet/network")(network_status)


def error(status, code, message):
    return JSONResponse({"error": {"code": code, "message": message}}, status_code=status)


@app.middleware("http")
async def require_local_json(request, call_next):
    if request.method == "POST":
        if request.headers.getlist("origin") != [ORIGIN]:
            return error(400, "invalid_origin", "Use the local Hushroll page.")
        media_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
        if media_type != "application/json":
            return error(400, "invalid_content_type", "Send a JSON request.")
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1"])


@app.exception_handler(RequestValidationError)
async def invalid_request(_request, _exc):
    return error(422, "invalid_request", "Request fields do not match the Hushroll contract.")


class ReviewSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")
    change_pct: StrictInt = Field(ge=-100, le=999900)
    over_budget: StrictBool


class ReviewOrderRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    summary: ReviewSummary
    consent: StrictBool


class EmptyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")


@app.get("/api/health")
def health():
    return {"ok": True, "mode": "testnet"}


@app.exception_handler(ReviewError)
async def review_error(_request, exc):
    return error(exc.status, exc.code, str(exc))


@app.exception_handler(sqlite3.Error)
@app.exception_handler(OSError)
async def storage_error(_request, _exc):
    return error(503, "storage_unavailable", "Local review storage is temporarily unavailable.")


@app.get("/api/config")
def config():
    store_configured = database_path() is not None
    return {
        "network": "testnet",
        "payment_mode": "manual",
        "report_fee_zats": REVIEW_FEE_ZATS,
        "inference_configured": store_configured and configured_overpay() is not None,
        "payments_configured": store_configured and bool(address_pool()),
    }


@app.post("/api/review/orders")
def create_order(body: ReviewOrderRequest):
    if not body.consent:
        return error(400, "consent_required", "Approve sharing the review summary first.")
    store = configured_store()
    addresses = address_pool()
    provider = configured_overpay()
    if not addresses or provider is None:
        raise unavailable("The Testnet service wallet and Overpay must be configured before requesting payment.")
    try:
        provider.preflight()
    except ProviderError:
        return error(503, "provider_unavailable", "Overpay could not verify the report listing. No invoice was issued.")
    return public_order(store.create(body.summary.model_dump(), addresses))


@app.get("/api/review/orders/{order_id}")
def read_order(order_id: str):
    return public_order(configured_store().read(order_id))


@app.post("/api/review/orders/{order_id}/refresh")
def refresh(order_id: str, body: EmptyRequest):
    return public_order(refresh_report(configured_store(), order_id, configured_overpay()))


@app.post("/api/review/orders/{order_id}/generate")
def generate(order_id: str, body: EmptyRequest):
    return public_order(generate_report(configured_store(), order_id, configured_overpay()))


@app.get("/api/review/orders/{order_id}/result")
def result(order_id: str):
    order = configured_store().read(order_id)
    if order["state"] != "completed":
        raise ReviewError(400, "result_unavailable", "No completed report is available.")
    charge = order["charged_cents"]
    return {
        "id": order_id,
        "text": order["result_text"],
        "model": order["model"],
        "charged_cents": float(charge) if charge is not None else None,
    }


@app.get("/onboarding")
@app.get("/business")
@app.get("/business/{page}")
@app.get("/personal")
@app.get("/personal/{page}")
def desk_page():
    return FileResponse(WEB_ROOT / "index.html")


app.mount("/", StaticFiles(directory=WEB_ROOT, html=True))
