"""Coordinate the paid flow without holding SQLite locks across provider calls."""

from .overpay_review import ProviderError, interpret_order, provider_id
from .review_store import ReviewError, unavailable

from .wallet_receipt import reconcile_receipt

ACTIVE = {"generating", "needs_reconciliation"}


def apply_provider_order(store, order, provider_order):
    order_id = order["id"]
    result = interpret_order(provider_order)
    if result is None:
        return store.read(order_id)
    return store.finish(order_id, *result, expected_provider=provider_id(provider_order), request_key=order["request_key"])


def verify_inference(provider):
    if provider is None:
        raise unavailable("Overpay inference is not configured.")
    try:
        provider.preflight()
    except ProviderError:
        raise ReviewError(502, "provider_unavailable", "The Overpay listing could not be verified.") from None


def generate_report(store, order_id, provider, *, automated=False):
    order = store.read(order_id)
    if order["state"] in ACTIVE | {"completed", "failed"}:
        return store.reconcile_if_stale(order_id)
    if order["state"] != "payment_confirmed":
        raise ReviewError(400, "payment_required", "Confirmed service payment required.")
    if provider is None:
        raise unavailable("Overpay inference is not configured.")
    try:
        provider.preflight()
    except ProviderError:
        raise ReviewError(502, "provider_unavailable", "The Overpay listing could not be verified.") from None
    reconcile_receipt(store, order)
    terms = (provider.model, provider.listing_id, provider.cap_cents) if automated else None
    order, reserved = store.reserve(order_id, terms)
    if not reserved:
        return order

    return submit_reserved(store, order, provider)


def retry_failed(store, order_id, provider, previous_id, authorized_cents):
    order = store.read(order_id)
    if order["state"] != "failed" or order["provider_order_id"] != previous_id:
        raise ReviewError(409, "retry_conflict", "Only the current failed attempt can be retried.")
    if provider is None or type(authorized_cents) is not int or not 0 < provider.cap_cents <= authorized_cents:
        raise ReviewError(400, "authorization_required", "Authorize the new Overpay spending ceiling.")
    try:
        previous = provider.read(previous_id)
        if provider_id(previous) != previous_id or interpret_order(previous) != ("failed",):
            raise ReviewError(409, "retry_conflict", "The provider has not confirmed failure.")
    except ProviderError:
        raise ReviewError(502, "provider_unavailable", "Could not verify the failed attempt.") from None
    verify_inference(provider)
    reconcile_receipt(store, order)
    reserved = store.reserve_retry(order_id, previous_id, provider.cap_cents)
    return submit_reserved(store, reserved, provider)


def submit_reserved(store, order, provider):
    order_id = order["id"]
    try:
        paid = provider.place({**dict(order), "id": store.provider_session(order_id)})
        store.record_provider_id(order_id, provider_id(paid), request_key=order["request_key"])
        return apply_provider_order(store, order, paid)
    except (ProviderError, ReviewError):
        return store.mark_uncertain(order_id, request_key=order["request_key"])


def refresh_report(store, order_id, provider):
    order = store.read(order_id)
    if order["state"] in {"awaiting_payment", "expired"}:
        return reconcile_receipt(store, order)
    order = store.reconcile_if_stale(order_id)
    if provider is None or order["state"] not in ACTIVE:
        return store.read(order_id)
    identifier = order["provider_order_id"]
    if identifier is None and order["state"] != "needs_reconciliation":
        return order
    try:
        if identifier is None:
            identifier = provider.find(store.provider_session(order_id))
            if identifier is None:
                return store.read(order_id)
            store.record_provider_id(order_id, identifier, request_key=order["request_key"])
        return apply_provider_order(store, order, provider.read(identifier))
    except (ProviderError, ReviewError):
        # A failed GET cannot change the paid outcome or authorize another POST.
        raise ReviewError(502, "provider_unavailable", "Could not refresh the existing Overpay order.") from None
