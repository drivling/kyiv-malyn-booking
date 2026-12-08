#!/usr/bin/env python3
"""
Відправка одного повідомлення від вашого Telegram-акаунта по номеру телефону або username.
Використовується для одноразового промо користувачам, які ще не в боті.

Виклик:
  python3 send_message.py <phone>                    — відправка по номеру телефону
  python3 send_message.py --report-name <phone>     — як вище + вивід @username в stdout (JSON) для оновлення Person.telegramUsername
  python3 send_message.py --username <user>         — відправка по @username (без @)
  python3 send_message.py --user-id <id> [--access-hash <hash>]
                                                    — відправка по числовому id (автор без username/номера, якого
                                                      ми бачили в групі); access_hash береться з DzhuraPerson,
                                                      інакше — з кешу сесії. Код 1, якщо написати не можна.
Текст повідомлення читається з stdin (UTF-8).

Тільки пошук по номеру (без відправки):
  python3 send_message.py --resolve <phone>
  Виводить у stdout ім'я (first_name + last_name) або порожньо. Код виходу 0 — знайдено, 1 — не знайдено.
  python3 send_message.py --resolve-username <phone>
  Виводить у stdout JSON {"phone":"...","telegramUsername":"..."} або порожньо. Код виходу 0 — знайдено, 1 — не знайдено.
  Для обох: код 3 — Telegram відмовив (обмеження FLOOD_WAIT, збій), у stderr «RESOLVE_ERROR <причина>».
  python3 send_message.py --resolve-json <phone>
  Виводить у stdout JSON {"name":"...","username":"...","error":null|"flood_wait:<с>"|"<помилка>"}, код 0.

Локальна перевірка форматів номерів (без Telegram):
  python3 send_message.py --test

Змінні середовища:
  TELEGRAM_USER_SESSION_PATH — шлях до файлу сесії (наприклад .../session_telegram_user)
  TELEGRAM_API_ID, TELEGRAM_API_HASH — з https://my.telegram.org/apps

Коди виходу:
  0 — повідомлення надіслано
  1 — користувача не знайдено або номер приховано в приватності
  2 — інша помилка
"""

import json
import os
import sys
import asyncio


def get_session_path():
    path = os.environ.get("TELEGRAM_USER_SESSION_PATH", "").strip()
    if not path:
        print("TELEGRAM_USER_SESSION_PATH не встановлено", file=sys.stderr)
        sys.exit(2)
    return path


def get_api_credentials():
    api_id = os.environ.get("TELEGRAM_API_ID", "").strip()
    api_hash = os.environ.get("TELEGRAM_API_HASH", "").strip()
    if not api_id or not api_hash:
        print("TELEGRAM_API_ID та TELEGRAM_API_HASH мають бути встановлені", file=sys.stderr)
        sys.exit(2)
    return int(api_id), api_hash


def normalize_phone(phone: str) -> str:
    """Нормалізація до міжнародного формату для Telegram: 380XXXXXXXXX (Україна)."""
    digits = "".join(c for c in phone if c.isdigit())
    if not digits:
        return ""
    if digits.startswith("0") and len(digits) == 10:
        # Україна: 0XX XXX XX XX -> 380 XX XXX XX XX
        digits = "380" + digits[1:]
    elif digits.startswith("0"):
        digits = "38" + digits
    elif not digits.startswith("38"):
        digits = "38" + digits
    return digits


def format_phone_telegram_style(phone: str) -> str:
    """Формат +380(XX)XXXXXXX для ResolvePhone (Україна)."""
    digits = "".join(c for c in phone if c.isdigit())
    if not digits.startswith("+"):
        digits = normalize_phone(digits) if digits else ""
    else:
        digits = digits.lstrip("+")
    if len(digits) == 12 and digits.startswith("380"):
        # 380501399910 -> +380(50)1399910
        return f"+380({digits[3:5]}){digits[5:]}"
    return ("+" + digits) if digits else ""


def get_phone_formats_for_resolve(phone_normalized: str):
    """Кілька форматів номера для ResolvePhone — API приймає по-різному залежно від номера."""
    if not phone_normalized or len(phone_normalized) < 12 or not phone_normalized.startswith("380"):
        return [("+" + phone_normalized) if phone_normalized else ""]
    p = phone_normalized
    return [
        "+" + p,  # E.164
        f"+380({p[3:5]}){p[5:]}",  # +380(50)1399910
        f"+380 {p[3:5]} {p[5:8]} {p[8:10]} {p[10:12]}",  # +380 50 139 99 10
    ]


async def connect_with_retry(client, attempts: int = 6, base_delay: float = 0.4) -> None:
    """Telethon-сесія — це SQLite-файл. Якщо його тимчасово тримає lunch.listener
    або інший короткий скрипт, connect() падає з 'database is locked'. Кілька спроб
    із наростаючою паузою зазвичай достатньо (бекенд і так серіалізує ці виклики)."""
    last_err = None
    for i in range(attempts):
        try:
            await client.connect()
            return
        except Exception as e:  # sqlite3.OperationalError та обгортки Telethon
            if "database is locked" not in str(e).lower():
                raise
            last_err = e
            await asyncio.sleep(min(base_delay * (2 ** i), 5.0))
    if last_err:
        raise last_err
    raise RuntimeError("connect failed")


async def resolve_phone_user(client, phone: str):
    """ResolvePhone по кількох форматах номера. Повертає (user | None, error | None).

    error — чому Telegram не відповів по суті: "flood_wait:<секунд>" (обмеження на пошук за номером: далі не
    пробуємо — кожен зайвий запит лише подовжує штраф) або назва іншої помилки. PhoneNotOccupied
    (номера немає в Telegram або його сховано налаштуваннями) — не помилка, а «не знайдено».
    Раніше всі винятки ковталися, і обмеження Telegram виглядало як «не знайдено» (08.12.2026).
    """
    from telethon import errors as tg_errors
    from telethon.tl.functions.contacts import ResolvePhoneRequest

    error = None
    for phone_for_api in get_phone_formats_for_resolve(phone):
        if not phone_for_api:
            continue
        try:
            result = await client(ResolvePhoneRequest(phone=phone_for_api))
        except tg_errors.FloodWaitError as e:
            return None, f"flood_wait:{int(getattr(e, 'seconds', 0) or 0)}"
        except tg_errors.PhoneNotOccupiedError:
            continue
        except Exception as e:  # noqa: BLE001
            error = type(e).__name__
            continue
        if result and result.users:
            return result.users[0], None
    return None, error


async def resolve_phone_info(phone_arg: str) -> dict:
    """Пошук контакту в Telegram по номеру: {"name", "username", "error"} (порожні рядки, error — None або текст)."""
    from telethon import TelegramClient

    info = {"name": "", "username": "", "error": None}
    phone = normalize_phone(phone_arg)
    if not phone:
        return info
    session_path = get_session_path()
    api_id, api_hash = get_api_credentials()
    client = TelegramClient(session_path, api_id, api_hash)
    try:
        await connect_with_retry(client)
        if not await client.is_user_authorized():
            info["error"] = "not_authorized"
            return info
        user, error = await resolve_phone_user(client, phone)
        info["error"] = error
        if user is not None:
            first = getattr(user, "first_name", "") or ""
            last = getattr(user, "last_name", "") or ""
            info["name"] = f"{first} {last}".strip()
            info["username"] = (getattr(user, "username", "") or "").strip()
        return info
    except Exception as e:  # noqa: BLE001
        info["error"] = type(e).__name__
        return info
    finally:
        await client.disconnect()


def exit_with_resolve_error(error) -> None:
    """Не знайдено: код 1. Telegram відмовив (обмеження, збій): код 3 і причина в stderr — бекенд її логує."""
    if error:
        print(f"RESOLVE_ERROR {error}", file=sys.stderr)
        sys.stderr.flush()
        sys.exit(3)
    sys.exit(1)


async def main():
    from telethon import TelegramClient

    if len(sys.argv) < 2:
        print("Використання: send_message.py <phone>", file=sys.stderr)
        sys.exit(2)

    phone_arg = sys.argv[1].strip()
    if not phone_arg:
        sys.exit(2)

    # Режим --resolve: тільки вивести ім'я по номеру
    if phone_arg in ("--resolve", "-r") and len(sys.argv) >= 3:
        resolve_phone = sys.argv[2].strip()
        if not resolve_phone:
            sys.exit(1)
        info = await resolve_phone_info(resolve_phone)
        if info["name"]:
            print(info["name"])
            sys.exit(0)
        exit_with_resolve_error(info["error"])

    # Режим --resolve-username: вивести @username по номеру (JSON)
    if phone_arg == "--resolve-username" and len(sys.argv) >= 3:
        resolve_phone = sys.argv[2].strip()
        if not resolve_phone:
            sys.exit(1)
        phone_norm = normalize_phone(resolve_phone)
        info = await resolve_phone_info(resolve_phone)
        if phone_norm and info["username"]:
            print(json.dumps({"phone": phone_norm, "telegramUsername": info["username"]}))
            sys.exit(0)
        exit_with_resolve_error(info["error"])

    # Режим --resolve-json: ім'я, @username і причину відмови одним запуском (детальний пошук за номером)
    if phone_arg == "--resolve-json" and len(sys.argv) >= 3:
        info = await resolve_phone_info(sys.argv[2].strip())
        print(json.dumps(info, ensure_ascii=False))
        sys.exit(0)

    # Режим --report-name: відправка по телефону + вивід @username в stdout для оновлення Person.telegramUsername
    report_name = False
    if phone_arg == "--report-name" and len(sys.argv) >= 3:
        report_name = True
        phone_arg = sys.argv[2].strip()

    # Режим --username: відправка по @username
    use_username = False
    username_arg = ""
    if phone_arg == "--username" and len(sys.argv) >= 3:
        use_username = True
        username_arg = sys.argv[2].strip().lstrip("@")
    # Режим --user-id: відправка по числовому id (+ опційний --access-hash)
    use_user_id = False
    user_id_arg = 0
    access_hash_arg = None
    if phone_arg == "--user-id" and len(sys.argv) >= 3:
        use_user_id = True
        try:
            user_id_arg = int(sys.argv[2].strip())
            if len(sys.argv) >= 5 and sys.argv[3] == "--access-hash":
                access_hash_arg = int(sys.argv[4].strip())
        except ValueError:
            print("Некоректний --user-id / --access-hash", file=sys.stderr)
            sys.exit(2)
    elif phone_arg.startswith("--") and not use_username:
        print("Використання: send_message.py <phone> або send_message.py --username <user> або send_message.py --user-id <id> або send_message.py --resolve <phone>", file=sys.stderr)
        sys.exit(2)

    message = sys.stdin.read()
    if not message or not message.strip():
        print("Порожнє повідомлення", file=sys.stderr)
        sys.exit(2)

    session_path = get_session_path()
    api_id, api_hash = get_api_credentials()
    client = TelegramClient(session_path, api_id, api_hash)

    try:
        await connect_with_retry(client)
        if not await client.is_user_authorized():
            print("Сесія не авторизована. Запустіть auth_session.py", file=sys.stderr)
            sys.exit(2)

        from telethon import errors as tg_errors

        max_retries = 3

        for attempt in range(max_retries):
            try:
                if use_user_id:
                    from telethon.tl.types import InputPeerUser

                    if access_hash_arg is not None:
                        peer = InputPeerUser(user_id_arg, access_hash_arg)
                    else:
                        try:
                            peer = await client.get_input_entity(user_id_arg)  # лише з кешу сесії
                        except ValueError:
                            print("Користувача немає в кеші сесії (потрібен access_hash)", file=sys.stderr)
                            sys.exit(1)
                    try:
                        await client.send_message(peer, message, parse_mode="html")
                    except (
                        tg_errors.UserPrivacyRestrictedError,
                        tg_errors.UserIsBlockedError,
                        tg_errors.InputUserDeactivatedError,
                        tg_errors.PeerIdInvalidError,
                    ) as e:
                        print(f"Написати неможливо: {type(e).__name__}", file=sys.stderr)
                        sys.exit(1)
                    except tg_errors.PeerFloodError:
                        print("PEER_FLOOD: Telegram обмежив розсилку з акаунта", file=sys.stderr)
                        sys.stderr.flush()
                        sys.exit(2)
                    sys.exit(0)
                if use_username:
                    if not username_arg:
                        print("Порожній username", file=sys.stderr)
                        sys.exit(2)
                    await client.send_message(username_arg, message, parse_mode="html")
                    sys.exit(0)
                else:
                    phone = normalize_phone(phone_arg)
                    if not phone:
                        print("Порожній номер після нормалізації", file=sys.stderr)
                        sys.exit(2)

                    # Пробуємо кілька форматів — API приймає по-різному (E.164, +380(XX), з пробілами)
                    user, resolve_error = await resolve_phone_user(client, phone)
                    if user is None and resolve_error and resolve_error.startswith("flood_wait:"):
                        print(f"RESOLVE_ERROR {resolve_error}: Telegram обмежив пошук за номером", file=sys.stderr)
                        sys.stderr.flush()
                        sys.exit(2)
                    if user is None:
                        suffix = f" ({resolve_error})" if resolve_error else ""
                        print(f"Користувача не знайдено або номер приховано (перепробовано всі формати){suffix}", file=sys.stderr)
                        sys.exit(1)
                    tg_username = (getattr(user, "username", "") or "").strip()
                    await client.send_message(user, message, parse_mode="html")
                    if report_name and tg_username:
                        print(json.dumps({"phone": phone, "telegramUsername": tg_username}))
                    sys.exit(0)
            except tg_errors.FloodWaitError as e:
                wait_sec = getattr(e, "seconds", None) or getattr(e, "value", 60)
                wait_sec = min(int(wait_sec), 300)  # не більше 5 хв
                if attempt < max_retries - 1:
                    print(f"FLOOD_WAIT_{wait_sec}: чекаємо {wait_sec} с, спроба {attempt + 1}/{max_retries}", file=sys.stderr)
                    await asyncio.sleep(wait_sec)
                else:
                    print(f"Помилка: {e} (FLOOD_WAIT після {max_retries} спроб)", file=sys.stderr)
                    sys.stderr.flush()
                    sys.exit(2)
            except Exception as e:
                # "Too many requests" може приходити не як FloodWaitError — чекаємо 60 с і повторюємо
                err_str = str(e).lower()
                if "too many requests" in err_str and attempt < max_retries - 1:
                    wait_sec = 60
                    print(f"Too many requests: чекаємо {wait_sec} с, спроба {attempt + 1}/{max_retries}", file=sys.stderr)
                    sys.stderr.flush()
                    await asyncio.sleep(wait_sec)
                else:
                    raise

    except Exception as e:
        if "banned" in str(e).lower():
            print("Номер заблоковано", file=sys.stderr)
        else:
            print(f"Помилка: {e}", file=sys.stderr)
        sys.stderr.flush()
        sys.exit(2)
    finally:
        await client.disconnect()


def test_phone_formats() -> bool:
    """Локальна перевірка normalize_phone та format_phone_telegram_style без Telegram."""
    cases = [
        # (вхід, очікуваний normalize_phone, очікуваний format_telegram)
        ("0501399910", "380501399910", "+380(50)1399910"),
        ("050 139 99 10", "380501399910", "+380(50)1399910"),
        ("+380501399910", "380501399910", "+380(50)1399910"),
        ("380501399910", "380501399910", "+380(50)1399910"),
        ("38 050 139 99 10", "380501399910", "+380(50)1399910"),
        ("0679551952", "380679551952", "+380(67)9551952"),
        ("+380 67 955 19 52", "380679551952", "+380(67)9551952"),
        ("0 50 1 3 9 9 9 1 0", "380501399910", "+380(50)1399910"),
    ]
    ok = 0
    for raw, expected_norm, expected_fmt in cases:
        norm = normalize_phone(raw)
        fmt = format_phone_telegram_style(norm)
        if norm == expected_norm and fmt == expected_fmt:
            ok += 1
            print(f"  OK  {raw!r} -> norm={norm!r} -> api={fmt!r}")
        else:
            print(f"  FAIL {raw!r} -> norm={norm!r} (expected {expected_norm!r}), api={fmt!r} (expected {expected_fmt!r})")
    print(f"\nРезультат: {ok}/{len(cases)} тестів пройдено")
    return ok == len(cases)


if __name__ == "__main__":
    if len(sys.argv) >= 2 and sys.argv[1].strip() in ("--test", "-t"):
        print("Перевірка форматів номерів (normalize_phone, format_phone_telegram_style):\n")
        success = test_phone_formats()
        sys.exit(0 if success else 1)
    asyncio.run(main())
