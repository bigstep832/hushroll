from pathlib import Path

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt
from starlette.middleware.trustedhost import TrustedHostMiddleware


ORIGIN = "http://127.0.0.1:8000"
REVIEW_FEE_ZATS = 100_000
WEB_ROOT = Path(__file__).resolve().parents[1] / "web"

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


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


@app.get("/api/config")
def config():
    return {
        "network": "testnet",
        "payment_mode": "manual",
        "report_fee_zats": REVIEW_FEE_ZATS,
        "inference_configured": False,
        "payments_configured": False,
    }


def review_unavailable():
    return error(503, "not_configured", "Paid reviews are not configured.")


@app.post("/api/review/orders")
def create_order(body: ReviewOrderRequest):
    if not body.consent:
        return error(400, "consent_required", "Approve sharing the review summary first.")
    return review_unavailable()


@app.get("/api/review/orders/{order_id}")
@app.post("/api/review/orders/{order_id}/refresh")
@app.get("/api/review/orders/{order_id}/result")
def read_order(order_id: str):
    return review_unavailable()


@app.post("/api/review/orders/{order_id}/generate")
def generate(order_id: str, body: EmptyRequest):
    return review_unavailable()


@app.get("/onboarding")
@app.get("/business")
@app.get("/business/{page}")
@app.get("/personal")
@app.get("/personal/{page}")
def desk_page():
    return FileResponse(WEB_ROOT / "index.html")


app.mount("/", StaticFiles(directory=WEB_ROOT, html=True))
