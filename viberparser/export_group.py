"""Read-only вивантаження однієї групи з локальної бази ViberPC (viber.db) для аналізу.

Нічого не пише у viber.db (відкриває з mode=ro) і нікуди нічого не надсилає.
Автори знеособлені (A1, A2… ; «я» — власні повідомлення), номери телефонів не вивантажуються,
а схожі на телефон послідовності цифр у текстах замінюються на «[телефон]».

    python3 viberparser/export_group.py --list            # список чатів з кількістю повідомлень
    python3 viberparser/export_group.py --chat-id 42      # вивантажити чат 42
    python3 viberparser/export_group.py --chat-id 42 --days 180
    python3 viberparser/export_group.py --chat-id 42 --with-contacts   # + імена й номери

З --with-contacts у файлі є ім'я і номер кожного автора, список учасників групи з номерами
(скільки хто написав), а телефони в текстах не маскуються. Такий файл містить персональні дані
чужих людей: тримай його лише у себе, не комітити й не пересилати.

Файл пишеться у viberparser/exports/ (у .gitignore — НЕ комітити: це чужі тексти).
Шлях до бази — як у parser.py: аргумент --db, змінна VIBER_DB_PATH або DEFAULT_DB_PATH.
"""
import argparse
import json
import os
import re
import sqlite3
import sys
from collections import Counter
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, os.path.dirname(__file__))
from parser import DEFAULT_DB_PATH, get_connection, get_groups  # noqa: E402

EXPORT_DIR = Path(__file__).with_name("exports")
PHONE_RE = re.compile(r"(?<!\d)\+?\d[\d\s()\-]{7,}\d(?!\d)")
# Необов'язкові колонки Messages, які різні версії ViberPC мають або ні.
OPTIONAL_MESSAGE_COLUMNS = ("Type", "PayloadPath", "StickerID", "PGLikeCount", "Duration")


def mask_phones(text):
    return PHONE_RE.sub("[телефон]", text or "")


def to_datetime(ts):
    if ts is None:
        return None
    if ts > 10_000_000_000:  # мілісекунди
        ts = ts / 1000
    return datetime.fromtimestamp(ts)


def table_columns(conn, table):
    try:
        return {row[1] for row in conn.execute(f'PRAGMA table_info("{table}")')}
    except sqlite3.DatabaseError:
        return set()


def chat_name(conn, chat_id):
    row = conn.execute("SELECT Name FROM ChatInfo WHERE ChatID = ?", (chat_id,)).fetchone()
    return (row[0] if row else None) or "(без назви)"


def member_count(conn, chat_id):
    """Лише кількість учасників — без імен і номерів."""
    if "ChatID" not in table_columns(conn, "ChatRelation"):
        return None
    row = conn.execute("SELECT COUNT(DISTINCT ContactID) FROM ChatRelation WHERE ChatID = ?", (chat_id,)).fetchone()
    return row[0] if row else None


def read_contacts(conn, chat_id):
    """ContactID → {name, phone} для учасників чату (і для авторів, яких немає в ChatRelation)."""
    cols = table_columns(conn, "Contact")
    if "ContactID" not in cols:
        return {}
    name_parts = [f"NULLIF(ct.{c}, '')" for c in ("ClientName", "Name") if c in cols]
    name_sql = f"COALESCE({', '.join(name_parts)})" if name_parts else "NULL"
    phone_sql = "ct.Number" if "Number" in cols else "NULL"
    ids_sql = "SELECT ContactID FROM Events WHERE ChatID = ?"
    params = [chat_id]
    if "ChatID" in table_columns(conn, "ChatRelation"):
        ids_sql += " UNION SELECT ContactID FROM ChatRelation WHERE ChatID = ?"
        params.append(chat_id)
    rows = conn.execute(
        f"SELECT ct.ContactID, {name_sql}, {phone_sql} FROM Contact ct WHERE ct.ContactID IN ({ids_sql})",
        params,
    ).fetchall()
    return {cid: {"name": name, "phone": phone} for cid, name, phone in rows}


def chat_member_ids(conn, chat_id):
    if "ChatID" not in table_columns(conn, "ChatRelation"):
        return []
    return [r[0] for r in conn.execute("SELECT DISTINCT ContactID FROM ChatRelation WHERE ChatID = ?", (chat_id,))]


def read_events(conn, chat_id, since_ts=0):
    msg_cols = table_columns(conn, "Messages")
    extra = [c for c in OPTIONAL_MESSAGE_COLUMNS if c in msg_cols]
    extra_sql = "".join(f", m.{c}" for c in extra)
    rows = conn.execute(
        f"""
        SELECT e.EventID, e.TimeStamp, e.ContactID, e.Direction, m.Body{extra_sql}
        FROM Events e
        JOIN Messages m ON m.EventID = e.EventID
        WHERE e.ChatID = ? AND e.TimeStamp >= ?
        ORDER BY e.TimeStamp ASC, e.EventID ASC
        """,
        (chat_id, since_ts),
    ).fetchall()
    for row in rows:
        event_id, ts, contact_id, direction, body, *rest = row
        yield {
            "event_id": event_id,
            "ts": ts,
            "contact_id": contact_id,
            "outgoing": direction == 1,
            "body": body,
            **dict(zip(extra, rest)),
        }


def build_export(events, name, members=None, contacts=None, member_ids=None):
    """contacts=None — знеособлений файл; contacts={ContactID: {name, phone}} — з іменами й номерами."""
    aliases = {}
    alias_ids = {}
    messages = []
    for ev in events:
        if ev["outgoing"]:
            author = "я"
        else:
            key = ev["contact_id"]
            if key not in aliases:
                aliases[key] = f"A{len(aliases) + 1}"
                alias_ids[aliases[key]] = key
            author = aliases[key]
        dt = to_datetime(ev["ts"])
        text = (ev["body"] or "").strip() if contacts is not None else mask_phones(ev["body"]).strip()
        has_media = bool(ev.get("PayloadPath")) or bool(ev.get("StickerID"))
        if not text and not has_media:
            continue
        item = {
            "at": dt.isoformat(timespec="minutes") if dt else None,
            "author": author,
            "text": text,
            "media": has_media,
        }
        if contacts is not None and not ev["outgoing"]:
            info = contacts.get(ev["contact_id"], {})
            item["name"] = info.get("name")
            item["phone"] = info.get("phone")
        if ev.get("Type") is not None:
            item["type"] = ev["Type"]
        if ev.get("PGLikeCount"):
            item["likes"] = ev["PGLikeCount"]
        messages.append(item)

    per_author = Counter(m["author"] for m in messages)
    per_weekday = Counter(datetime.fromisoformat(m["at"]).strftime("%a") for m in messages if m["at"])
    per_hour = Counter(datetime.fromisoformat(m["at"]).hour for m in messages if m["at"])
    per_month = Counter(m["at"][:7] for m in messages if m["at"])
    lengths = sorted(len(m["text"]) for m in messages if m["text"])
    result = {
        "chat": name,
        "exported_at": datetime.now().isoformat(timespec="minutes"),
        "members": members,
        "summary": {
            "messages": len(messages),
            "authors": len(per_author),
            "with_media": sum(1 for m in messages if m["media"]),
            "median_length": lengths[len(lengths) // 2] if lengths else 0,
            "top_authors": per_author.most_common(10),
            "per_month": dict(sorted(per_month.items())),
            "per_weekday": dict(per_weekday),
            "per_hour": dict(sorted(per_hour.items())),
        },
        "messages": messages,
    }
    if contacts is not None:
        wrote = {alias_ids[a]: n for a, n in per_author.items() if a in alias_ids}
        people = []
        for cid in dict.fromkeys(list(member_ids or []) + list(wrote)):
            info = contacts.get(cid, {})
            alias = next((a for a, c in alias_ids.items() if c == cid), None)
            people.append({
                "author": alias,
                "name": info.get("name"),
                "phone": info.get("phone"),
                "messages": wrote.get(cid, 0),
                "member": cid in set(member_ids or []),
            })
        people.sort(key=lambda p: -p["messages"])
        result["people"] = people
    return result


def parse_args():
    ap = argparse.ArgumentParser(description="Read-only export of one ViberPC chat for analysis.")
    ap.add_argument("--db", default=os.getenv("VIBER_DB_PATH", DEFAULT_DB_PATH), help="Path to viber.db")
    ap.add_argument("--list", action="store_true", help="List chats and exit")
    ap.add_argument("--chat-id", type=int, help="ChatID to export")
    ap.add_argument("--days", type=int, default=0, help="Only the last N days (0 = all history)")
    ap.add_argument("--with-contacts", action="store_true",
                    help="Include names and phone numbers of authors and members (keep the file local)")
    ap.add_argument("--out", help="Output file (default viberparser/exports/chat-<id>-<date>.json)")
    return ap.parse_args()


def main():
    args = parse_args()
    conn = get_connection(Path(args.db).expanduser())

    if args.list or args.chat_id is None:
        for chat_id, name, count in get_groups(conn):
            print(f"{chat_id}: {name} ({count} повідомлень)")
        if args.chat_id is None:
            print("\nДалі: python3 viberparser/export_group.py --chat-id <ID>")
        return

    since = 0
    if args.days:
        since = int((datetime.now() - timedelta(days=args.days)).timestamp() * 1000)

    contacts = read_contacts(conn, args.chat_id) if args.with_contacts else None
    data = build_export(
        read_events(conn, args.chat_id, since),
        chat_name(conn, args.chat_id),
        member_count(conn, args.chat_id),
        contacts,
        chat_member_ids(conn, args.chat_id) if args.with_contacts else None,
    )
    suffix = "-contacts" if args.with_contacts else ""
    out = Path(args.out) if args.out else EXPORT_DIR / f"chat-{args.chat_id}-{datetime.now():%Y%m%d}{suffix}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    s = data["summary"]
    print(f"✅ «{data['chat']}»: {s['messages']} повідомлень, {s['authors']} авторів → {out}")
    if args.with_contacts:
        with_phone = sum(1 for p in data["people"] if p["phone"])
        print(f"📇 Людей у файлі: {len(data['people'])}, з номером: {with_phone}. "
              "Це персональні дані — файл лише для тебе, не пересилай і не коміть.")


if __name__ == "__main__":
    main()
