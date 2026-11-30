import unittest
from similarity import compare

ORIGINAL = """
def bubble_sort(items):
    # sort the list in place
    n = len(items)
    for i in range(n):
        for j in range(0, n - i - 1):
            if items[j] > items[j + 1]:
                items[j], items[j + 1] = items[j + 1], items[j]
    return items

def total(values):
    s = 0
    for v in values:
        s += v
    return s
"""

# same logic, every identifier renamed, comments changed, constants tweaked
RENAMED = """
def order_numbers(arr):
    # totally different comment
    size = len(arr)
    for a in range(size):
        for b in range(0, size - a - 1):
            if arr[b] > arr[b + 1]:
                arr[b], arr[b + 1] = arr[b + 1], arr[b]
    return arr

def add_all(nums):
    acc = 0
    for x in nums:
        acc += x
    return acc
"""

UNRELATED = """
import json
class Inventory:
    def __init__(self, path):
        with open(path) as fh:
            self.data = json.load(fh)
    def find(self, name):
        return [i for i in self.data if i["name"].startswith(name)]
    def count(self):
        return len(self.data)
"""

def src(code, i=1):
    return [{"id": f"s{i}", "label": f"Earlier submission {i}",
             "class_name": "CS 3210", "term": "2026-11", "code": code}]

class T(unittest.TestCase):
    def test_exact_copy_is_100(self):
        score, srcs = compare(ORIGINAL, src(ORIGINAL))
        self.assertEqual(score, 100.0)
        self.assertTrue(srcs and srcs[0]["lines"])

    def test_renamed_copy_is_caught(self):
        score, srcs = compare(RENAMED, src(ORIGINAL))
        self.assertGreaterEqual(score, 80.0, score)

    def test_unrelated_is_low(self):
        score, _ = compare(UNRELATED, src(ORIGINAL))
        self.assertLessEqual(score, 15.0, score)

    def test_two_sources_reported_separately(self):
        both = src(ORIGINAL, 1) + src(UNRELATED, 2)
        mixed = ORIGINAL + "\n" + UNRELATED
        score, srcs = compare(mixed, both)
        self.assertEqual(len(srcs), 2)
        self.assertGreaterEqual(score, 90.0)

    def test_empty_and_tiny(self):
        self.assertEqual(compare("", src(ORIGINAL)), (0.0, []))
        self.assertEqual(compare("x=1", src(ORIGINAL)), (0.0, []))

if __name__ == "__main__":
    unittest.main(verbosity=2)
