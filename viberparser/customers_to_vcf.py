"""Список клієнтів (номери телефонів) → контакти .vcf для телефону, щоб додати їх у групу Viber.

У Viber немає API, щоб додати людину в групу чи спільноту: додають лише з контактів телефону
(Viber на Mac бере контакти з телефону). Тому механізм такий: цей скрипт чистить номери і робить
один .vcf → його імпортують у контакти телефону → у Viber «Додати учасників» → відмітити.

    python3 viberparser/customers_to_vcf.py clients.csv
    python3 viberparser/customers_to_vcf.py clients.txt --prefix "TLS" --out ~/Desktop/clients.vcf

Вхід: .txt (номер на рядок, можна «номер;ім'я») або .csv з колонками телефону та, за бажанням,
імені (назви колонок шукаються: phone/телефон/номер, name/ім'я/имя/клієнт). Якщо в CSV є колонка
згоди (consent/згода/subscribe/розсилка), у файл потрапляють лише ті, у кого там так/yes/1/true.
Номери приводяться до +380XXXXXXXXX, дублікати й биті номери відкидаються (звіт — у консолі).
Усім контактам ставиться префікс імені (типово «The Live»), щоб їх легко знайти й потім видалити.

Результат — персональні дані клієнтів: не комітити (viberparser/exports/ у .gitignore).
"""
import argparse
import csv
import re
import sys
from pathlib import Path

EXPORT_DIR = Path(__file__).with_name("exports")
PHONE_KEYS = ("phone", "телефон", "номер", "tel", "mobile", "number")
NAME_KEYS = ("name", "ім'я", "імʼя", "имя", "клієнт", "клиент", "customer", "піб", "фио")
CONSENT_KEYS = ("consent", "згода", "согласие", "subscribe", "розсилка", "рассылка", "marketing")
YES = {"так", "да", "yes", "y", "1", "true", "+", "✓"}


def normalize_phone(raw):
    """Український мобільний → +380XXXXXXXXX, інакше None."""
    digits = re.sub(r"\D", "", raw or "")
    if len(digits) == 9:
        digits = "380" + digits
    elif len(digits) == 10 and digits.startswith("0"):
        digits = "38" + digits
    elif len(digits) == 11 and digits.startswith("80"):
        digits = "3" + digits
    if len(digits) == 12 and digits.startswith("380"):
        return "+" + digits
    return None


def _find(header, keys):
    for i, col in enumerate(header):
        low = (col or "").strip().lower()
        if any(k in low for k in keys):
            return i
    return None


def read_rows(path):
    """→ список (raw_phone, name) з .txt або .csv; рядки без згоди (якщо колонка є) пропускаються."""
    text = Path(path).read_text(encoding="utf-8-sig")
    lines = [l for l in text.splitlines() if l.strip()]
    if not lines:
        return [], 0
    sample = "\n".join(lines[:50])
    delim = next((c for c in ";\t," if c in sample), None)
    rows = list(csv.reader(lines, delimiter=delim)) if delim else [[l] for l in lines]
    header = rows[0]
    phone_i = _find(header, PHONE_KEYS)
    if phone_i is None:  # без заголовка: перша колонка — номер, друга — ім'я
        return [(r[0], r[1] if len(r) > 1 else "") for r in rows], 0
    name_i = _find(header, NAME_KEYS)
    consent_i = _find(header, CONSENT_KEYS)
    out, no_consent = [], 0
    for r in rows[1:]:
        if phone_i >= len(r):
            continue
        if consent_i is not None and (consent_i >= len(r) or r[consent_i].strip().lower() not in YES):
            no_consent += 1
            continue
        name = r[name_i] if name_i is not None and name_i < len(r) else ""
        out.append((r[phone_i], name))
    return out, no_consent


def clean(rows):
    seen, good, bad = set(), [], []
    for raw, name in rows:
        phone = normalize_phone(raw)
        if not phone:
            bad.append(raw)
            continue
        if phone in seen:
            continue
        seen.add(phone)
        good.append((phone, (name or "").strip()))
    return good, bad


def _esc(value):
    return value.replace("\\", "\\\\").replace(",", "\\,").replace(";", "\\;")


def to_vcf(contacts, prefix):
    cards = []
    for phone, name in contacts:
        full = f"{prefix} {name or phone}".strip()
        cards.append(
            "BEGIN:VCARD\r\nVERSION:3.0\r\n"
            f"N:{_esc(full)};;;;\r\nFN:{_esc(full)}\r\n"
            f"TEL;TYPE=CELL:{phone}\r\n"
            f"CATEGORIES:{_esc(prefix or 'Клієнти')}\r\n"
            "END:VCARD\r\n"
        )
    return "".join(cards)


def main():
    ap = argparse.ArgumentParser(description="Customers' phone list → .vcf for adding to a Viber group.")
    ap.add_argument("source", help=".csv or .txt with phone numbers")
    ap.add_argument("--prefix", default="The Live", help="Name prefix for every contact")
    ap.add_argument("--out", help="Output .vcf (default viberparser/exports/<source>.vcf)")
    args = ap.parse_args()

    rows, no_consent = read_rows(args.source)
    good, bad = clean(rows)
    out = Path(args.out).expanduser() if args.out else EXPORT_DIR / (Path(args.source).stem + ".vcf")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(to_vcf(good, args.prefix), encoding="utf-8")

    print(f"✅ Контактів у файлі: {len(good)} → {out}")
    if no_consent:
        print(f"⏭  Без згоди на розсилку (пропущено): {no_consent}")
    if bad:
        print(f"⚠️  Не схожі на український мобільний ({len(bad)}): " + ", ".join(bad[:10]) + (" …" if len(bad) > 10 else ""))
    print("Далі: відкрий .vcf на телефоні (AirDrop / пошта / iCloud) → імпорт у контакти → "
          "Viber → група → «Додати учасників».")


if __name__ == "__main__":
    sys.exit(main())
