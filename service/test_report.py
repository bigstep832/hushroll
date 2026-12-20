import unittest

from service.report import prompt


class PromptTests(unittest.TestCase):
    def test_private(self):
        for summary in (
            {"change_pct": 5, "over_budget": False, "name": "Alex"},
            {"change_pct": True, "over_budget": False},
            {"change_pct": 5, "over_budget": 0},
        ):
            with self.subTest(summary=summary), self.assertRaises(ValueError):
                prompt(summary)

    def test_valid(self):
        text = prompt({"change_pct": 5, "over_budget": False})
        self.assertTrue(text.endswith('{"change_pct": 5, "over_budget": false}'))
