"""python3 -m unittest viberparser/test_export_group.py"""
import os
import sqlite3
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(__file__))
import export_group as eg  # noqa: E402


def make_db(path):
    conn = sqlite3.connect(path)
    conn.executescript("""
        CREATE TABLE ChatInfo (ChatID INTEGER, Name TEXT);
        CREATE TABLE Contact (ContactID INTEGER, Number TEXT, Name TEXT, ClientName TEXT);
        CREATE TABLE ChatRelation (ChatID INTEGER, ContactID INTEGER);
        CREATE TABLE Events (EventID INTEGER, TimeStamp INTEGER, ChatID INTEGER, ContactID INTEGER, Direction INTEGER);
        CREATE TABLE Messages (EventID INTEGER, Body TEXT, PayloadPath TEXT);
        INSERT INTO ChatInfo VALUES (7, 'Відгуки');
        INSERT INTO Contact VALUES (1, '380501112233', 'Оля', ''), (2, '380671234567', 'Петро', '');
        INSERT INTO ChatRelation VALUES (7, 1), (7, 2), (7, 3);
        INSERT INTO Events VALUES
            (1, 1767225600000, 7, 1, 0),
            (2, 1767229200000, 7, 2, 0),
            (3, 1767232800000, 7, 1, 0),
            (4, 1767236400000, 7, 9, 1),
            (5, 1767240000000, 8, 1, 0);
        INSERT INTO Messages VALUES
            (1, 'Дуже дякую, дзвоніть +38 050 111 22 33', NULL),
            (2, '', '/tmp/photo.jpg'),
            (3, 'Ще раз дякую', NULL),
            (4, 'Дякуємо за відгук!', NULL),
            (5, 'інший чат', NULL);
    """)
    conn.commit()
    conn.close()


class ExportTests(unittest.TestCase):
    def test_export_is_anonymous_and_scoped_to_chat(self):
        with tempfile.TemporaryDirectory() as d:
            db = os.path.join(d, "viber.db")
            make_db(db)
            conn = eg.get_connection(eg.Path(db))
            data = eg.build_export(eg.read_events(conn, 7), eg.chat_name(conn, 7), eg.member_count(conn, 7))
        self.assertEqual(data["chat"], "Відгуки")
        self.assertEqual(data["members"], 3)
        self.assertEqual([m["author"] for m in data["messages"]], ["A1", "A2", "A1", "я"])
        self.assertTrue(data["messages"][1]["media"])
        self.assertIn("[телефон]", data["messages"][0]["text"])
        dump = repr(data)
        for secret in ("380501112233", "Оля", "Петро", "050 111"):
            self.assertNotIn(secret, dump)
        self.assertEqual(data["summary"]["authors"], 3)

    def test_with_contacts_keeps_names_phones_and_members(self):
        with tempfile.TemporaryDirectory() as d:
            db = os.path.join(d, "viber.db")
            make_db(db)
            conn = eg.get_connection(eg.Path(db))
            contacts = eg.read_contacts(conn, 7)
            data = eg.build_export(
                eg.read_events(conn, 7), eg.chat_name(conn, 7), eg.member_count(conn, 7),
                contacts, eg.chat_member_ids(conn, 7),
            )
        first = data["messages"][0]
        self.assertEqual((first["author"], first["name"], first["phone"]), ("A1", "Оля", "380501112233"))
        self.assertIn("+38 050 111 22 33", first["text"])
        self.assertNotIn("phone", data["messages"][3])  # власне повідомлення
        people = {p["name"]: p for p in data["people"]}
        self.assertEqual(people["Оля"]["messages"], 2)
        self.assertEqual(people["Петро"]["phone"], "380671234567")
        self.assertTrue(people["Петро"]["member"])
        self.assertNotIn("інший чат", repr(data))

    def test_default_export_has_no_people(self):
        with tempfile.TemporaryDirectory() as d:
            db = os.path.join(d, "viber.db")
            make_db(db)
            conn = eg.get_connection(eg.Path(db))
            data = eg.build_export(eg.read_events(conn, 7), eg.chat_name(conn, 7))
        self.assertNotIn("people", data)

    def test_mask_phones_keeps_prices_and_dates(self):
        self.assertEqual(eg.mask_phones("ціна 310 грн, 12.11"), "ціна 310 грн, 12.11")
        self.assertEqual(eg.mask_phones("тел 0931920008"), "тел [телефон]")


if __name__ == "__main__":
    unittest.main()
