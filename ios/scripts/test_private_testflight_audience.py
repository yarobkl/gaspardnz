import hashlib
import os
import sys
import unittest
sys.path.insert(0,os.path.dirname(__file__))
from unittest.mock import patch
from private_testflight_audience import assess
def group(automatic=True):
    return {"attributes":{"isInternalGroup":True,"hasAccessToAllBuilds":automatic}}
def tester(id,first,last):
    return {"id":id,"attributes":{"firstName":first,"lastName":last}}
class Guard(unittest.TestCase):
    def setUp(self):
        names={hashlib.sha256(word.encode()).hexdigest() for word in ("alice","example")}
        self.guard=patch("private_testflight_audience.APPROVED_NAME_TOKENS",names)
        self.guard.start()
        self.addCleanup(self.guard.stop)
    def test_owner_only(self):
        self.assertEqual(assess([(group(),[tester("a","Alice","Example")])]),{"a"})
    def test_other_automatic_rejected(self):
        with self.assertRaises(ValueError):assess([(group(),[tester("a","Alice","Example"),tester("b","Other","Tester")])])
    def test_unknown_identity_rejected(self):
        with self.assertRaises(ValueError):assess([(group(),[tester("b","Other","Tester")])])
    def test_duplicate_identity_rejected(self):
        with self.assertRaises(ValueError):assess([(group(),[tester("a","Alice","Example"),tester("b","Alice","Example")])])
    def test_not_automatic_other(self):
        self.assertEqual(assess([(group(),[tester("a","Alice","Example")]),(group(False),[tester("b","Other","Tester")])]),{"a"})
if __name__=="__main__":unittest.main()
