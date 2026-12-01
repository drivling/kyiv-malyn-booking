"""python3 -m unittest viberparser/test_customers_to_vcf.py"""
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(__file__))
import customers_to_vcf as cv  # noqa: E402


class CustomersTests(unittest.TestCase):
    def test_normalize(self):
        for raw in ("093 192 00 08", "+38 (093) 192-00-08", "380931920008", "80931920008", "931920008"):
            self.assertEqual(cv.normalize_phone(raw), "+380931920008", raw)
        for raw in ("12345", "+48 601 234 567", ""):
            self.assertIsNone(cv.normalize_phone(raw), raw)

    def write(self, text):
        f = tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False, encoding="utf-8")
        f.write(text)
        f.close()
        self.addCleanup(os.unlink, f.name)
        return f.name

    def test_csv_with_consent_and_dupes(self):
        path = self.write("Ім'я;Телефон;Згода на розсилку\nОлена;0931920008;так\nІра;093 192 00 08;так\n"
                          "Петро;0671234567;ні\nБитий;123;так\n")
        rows, no_consent = cv.read_rows(path)
        good, bad = cv.clean(rows)
        self.assertEqual(no_consent, 1)
        self.assertEqual(good, [("+380931920008", "Олена")])
        self.assertEqual(bad, ["123"])

    def test_plain_list_and_vcf(self):
        path = self.write("0931920008\n0671234567;Петро\n")
        good, _ = cv.clean(cv.read_rows(path)[0])
        vcf = cv.to_vcf(good, "The Live")
        self.assertEqual(vcf.count("BEGIN:VCARD"), 2)
        self.assertIn("FN:The Live Петро", vcf)
        self.assertIn("TEL;TYPE=CELL:+380671234567", vcf)


if __name__ == "__main__":
    unittest.main()
