"""Coordinate the paid flow without holding SQLite locks across provider calls."""

from .overpay_review import ProviderError, interpret_order, provider_id
from .review_store import ReviewError, unavailable

ACTIVE = {"generating", "needs_reconciliation"}


def apply_provider_order(store, order_id, provider_order):
    result = interpret_order(provider_order)
    if result is None:
        return store.read(order_id)
    return store.finish(order_id, *result, expected_provider=provider_id(provider_order))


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
    terms = (provider.model, provider.listing_id, provider.cap_cents) if automated else None
    order, reserved = store.reserve(order_id, terms)
    if not reserved:
        return order

    try:
        paid = provider.place({**dict(order), "id": store.provider_session(order_id)})
        store.record_provider_id(order_id, provider_id(paid))
        return apply_provider_order(store, order_id, paid)
    except (ProviderError, ReviewError):
        return store.mark_uncertain(order_id)


def refresh_report(store, order_id, provider):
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
            store.record_provider_id(order_id, identifier)
        return apply_provider_order(store, order_id, provider.read(identifier))
    except (ProviderError, ReviewError):
        # A failed GET cannot change the paid outcome or authorize another POST.
        raise ReviewError(502, "provider_unavailable", "Could not refresh the existing Overpay order.") from None
