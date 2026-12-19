import unittest,sqlite3
from report import prompt,claim
class Checks(unittest.TestCase):
    def test_private(self):
        with self.assertRaises(ValueError):prompt(dict(change_pct=5,over_budget=False,name='Alex'))
    def test_valid(self):
        self.assertIn('5',prompt(dict(change_pct=5,over_budget=False)))
    def test_duplicate(self):
        db=sqlite3.connect(':memory:')
        claim(db,'a'*64)
        with self.assertRaises(sqlite3.IntegrityError):claim(db,'A'*64)
