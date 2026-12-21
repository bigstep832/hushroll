"""Overpay buyer API transport. Each reservation permits one POST."""

import json
import os
import re
from decimal import Decimal
from http.client import HTTPException
from urllib.error import URLError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

from .report import prompt

BASE_URL = "https://overpay.com/api/v1"
ORDER_ID = re.compile(r"[A-Za-z0-9_-]{1,128}")
PENDING = {"pending", "awaiting_seller", "submitting", "processing", "placed", "shipping"}
FAILED = {"failed", "cancelled", "rejected"}


class ProviderError(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def provider_id(order):
    value = order.get("id")
    if not isinstance(value, str) or not ORDER_ID.fullmatch(value):
        raise ProviderError("Missing Overpay order identifier.")
    return value


def interpret_order(order):
    status = order.get("fulfillment_status")
    if not isinstance(status, str):
        raise ProviderError("Unknown Overpay order status.")
    if status in FAILED or order.get("payment_status") in ("cancelled", "expired"):
        return ("failed",)
    if status in PENDING:
        return None
    if status != "delivered" or order.get("payment_status") != "paid":
        raise ProviderError("Unknown Overpay order status.")
    content = order.get("delivered_content")
    if not isinstance(content, str):
        raise ProviderError("Overpay delivered no inline result.")
    if order.get("delivered_content_type") == "text/plain":
        result = {"description": content}
    else:
        try:
            result = json.loads(content, parse_float=Decimal)
        except ValueError:
            raise ProviderError("Overpay delivered an unreadable result.") from None
    if not isinstance(result, dict):
        raise ProviderError("Overpay delivered an unreadable result.")
    if result.get("error") or result.get("reason_code") or result.get("required_authorization_cents"):
        return ("failed",)
    text = result.get("description")
    if not isinstance(text, str) or not text.strip():
        raise ProviderError("Overpay delivered no usable report text.")
    model = result.get("model") or order.get("variant_key")
    model = model if isinstance(model, str) and model.strip() else None
    charge = order.get("settled_amount_cents")
    if charge is None:
        charge = result.get("charged_cents", order.get("captured_cents"))
    if type(charge) not in (int, Decimal) or not Decimal(charge).is_finite() or not 0 <= charge < 10**9:
        charge = None
    return "completed", text, model, str(charge) if charge is not None else None


class Overpay:
    def __init__(self, token, listing_id, model, cap_cents):
        self.token = token
        self.listing_id = listing_id
        self.model = model
        self.cap_cents = cap_cents
        self.opener = build_opener(NoRedirect())

    def _request(self, path, *, payload=None, idempotency_key=None, authenticated=True):
        headers = {"Accept": "application/json"}
        if authenticated:
            if not self.token:
                raise ProviderError("Overpay authentication is not configured.")
            headers["Authorization"] = f"Bearer {self.token}"
        body = None
        if payload is not None:
            headers["Content-Type"] = "application/json"
            headers["Idempotency-Key"] = idempotency_key
            body = json.dumps(payload).encode("utf-8")
        request = Request(BASE_URL + path, data=body, headers=headers)
        try:
            with self.opener.open(request, timeout=10) as response:
                raw = response.read(1_000_001)
            if len(raw) > 1_000_000:
                raise ProviderError("Overpay returned an oversized response.")
            envelope = json.loads(raw, parse_float=Decimal)
        except (URLError, OSError, HTTPException, ValueError):
            raise ProviderError("Overpay request did not return a usable response.") from None
        if not isinstance(envelope, dict) or "data" not in envelope:
            raise ProviderError("Overpay returned an invalid envelope.")
        return envelope["data"]

    def preflight(self):
        listing = self._request(f"/listings/{self.listing_id}", authenticated=False)
        if (not isinstance(listing, dict) or listing.get("id") != self.listing_id
                or listing.get("pricing_mode") != "metered" or listing.get("variant_field") != "model"):
            raise ProviderError("Expected a metered inference listing with model variants.")
        variants = listing.get("variants")
        if not isinstance(variants, list):
            raise ProviderError("Overpay listing did not declare model variants.")
        variant = next((item for item in variants if isinstance(item, dict) and item.get("key") == self.model), None)
        if variant is None:
            raise ProviderError("The configured model is missing from the listing.")
        minimum = variant.get("min_authorization_cents")
        maximum = variant.get("max_authorization_cents")
        if minimum is None:
            minimum = listing.get("min_authorization_cents")
        if maximum is None:
            maximum = listing.get("max_authorization_cents")
        if ((minimum is not None and (type(minimum) is not int or self.cap_cents < minimum))
                or (maximum is not None and (type(maximum) is not int or self.cap_cents > maximum))):
            raise ProviderError("The authorization ceiling is outside the listing bounds.")

    def place(self, order):
        session = order["request_key"]
        data = self._request("/orders", idempotency_key=session, payload={
            "listing_id": self.listing_id,
            "buyer_note": json.dumps({
                "model": self.model,
                "prompt": prompt({"change_pct": order["change_pct"], "over_budget": bool(order["over_budget"])}),
            }),
            "authorization_cents": self.cap_cents,
            "pay": "merchant_credits",
            "client_session_id": session,
        })
        if not isinstance(data, dict):
            raise ProviderError("Overpay did not return an order.")
        return data

    def read(self, identifier):
        if not ORDER_ID.fullmatch(identifier):
            raise ProviderError("Invalid Overpay order identifier.")
        order = self._request(f"/orders/{identifier}")
        if not isinstance(order, dict) or provider_id(order) != identifier:
            raise ProviderError("Overpay returned a different order.")
        return order

    def find(self, session):
        orders = self._request("/orders?" + urlencode({"client_session_id": session, "limit": 2}))
        if not isinstance(orders, list) or len(orders) > 1:
            raise ProviderError("Overpay returned ambiguous order records.")
        if not orders:
            return None
        order = orders[0]
        if not isinstance(order, dict) or order.get("client_session_id") != session:
            raise ProviderError("Overpay returned a different session.")
        return provider_id(order)


def configured_overpay(*, catalog_only=False):
    token = "" if catalog_only else os.environ.get("OVERPAY_TOKEN", "").strip()
    model = os.environ.get("OVERPAY_MODEL", "").strip()
    listing_id = os.environ.get("OVERPAY_LISTING_ID", "").strip()
    try:
        cap_cents = int(os.environ.get("OVERPAY_AUTHORIZATION_CENTS", ""))
    except ValueError:
        return None
    if (token or catalog_only) and model and ORDER_ID.fullmatch(listing_id) and cap_cents > 0:
        return Overpay(token, listing_id, model, cap_cents)
    return None
