import unittest

from fastapi.testclient import TestClient

from service.app import ORIGIN, app


class FoundationTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app, base_url=ORIGIN)
        self.headers = {"Origin": ORIGIN}
        self.order = {"summary": {"change_pct": 5, "over_budget": False}, "consent": True}

    def test_same_origin_frontend_and_health(self):
        for path in ("/", "/business/payroll", "/personal/wallet"):
            response = self.client.get(path)
            self.assertEqual(response.status_code, 200)
            self.assertIn('id="app"', response.text)
        for path in ("/pay.js", "/review-ui.js", "/ui.js", "/styles.css"):
            self.assertEqual(self.client.get(path).status_code, 200)
        health = self.client.get("/api/health")
        self.assertEqual(health.json(), {"ok": True, "mode": "testnet"})
        self.assertEqual(health.headers["cache-control"], "no-store")
        self.assertEqual(self.client.get("/api/config").json(), {
            "network": "testnet",
            "payment_mode": "manual",
            "report_fee_zats": 100000,
            "inference_configured": False,
            "payments_configured": False,
        })

    def test_write_guards(self):
        path = "/api/review/orders"
        for headers in ({}, {"Origin": "https://example.test"}):
            with self.subTest(headers=headers):
                response = self.client.post(path, json=self.order, headers=headers)
                self.assertEqual(response.json()["error"]["code"], "invalid_origin")
                self.assertNotIn("access-control-allow-origin", response.headers)
        response = self.client.post(path, data=self.order, headers=self.headers)
        self.assertEqual(response.json()["error"]["code"], "invalid_content_type")
        self.assertEqual(self.client.get("/api/health", headers={"Host": "example.test"}).status_code, 400)

    def test_consent_and_schema_are_strict_and_errors_are_redacted(self):
        path = "/api/review/orders"
        declined = self.client.post(path, json={**self.order, "consent": False}, headers=self.headers)
        self.assertEqual(declined.json()["error"]["code"], "consent_required")
        for summary in (
            {"change_pct": True, "over_budget": False},
            {"change_pct": "5", "over_budget": False},
            {"change_pct": 5, "over_budget": 1},
            {**self.order["summary"], "address": "private-marker"},
        ):
            with self.subTest(summary=summary):
                response = self.client.post(path, json={**self.order, "summary": summary}, headers=self.headers)
                self.assertEqual(response.status_code, 422)
                self.assertNotIn("private-marker", response.text)

    def test_unavailable_integrations_return_real_error(self):
        path = "/api/review/orders"
        order = path + "/unknown"
        responses = [
            self.client.post(path, json=self.order, headers=self.headers),
            self.client.get(order),
            self.client.post(order + "/refresh", json={}, headers=self.headers),
            self.client.post(order + "/generate", json={}, headers=self.headers),
            self.client.get(order + "/result"),
        ]
        for response in responses:
            self.assertEqual(response.status_code, 503)
            self.assertEqual(response.json()["error"]["code"], "not_configured")
