#!/usr/bin/env python3
"""resolve_phone_user без Telegram: обмеження й помилки не видаються за «не знайдено».

Запуск (потрібен telethon): python3 -m unittest test_resolve_phone_user  (з backend/telegram-user)
"""

from __future__ import annotations

import asyncio
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

_HERE = Path(__file__).resolve().parent
if str(_HERE) not in sys.path:
    sys.path.insert(0, str(_HERE))

from telethon import errors as tg_errors  # noqa: E402

from send_message import resolve_phone_user  # noqa: E402


class _Client:
    """Відповідає на ResolvePhone по черзі з `answers` (виняток — кинути, інше — повернути)."""

    def __init__(self, *answers):
        self.answers = list(answers)
        self.asked: list[str] = []

    async def __call__(self, request):
        self.asked.append(request.phone)
        answer = self.answers.pop(0)
        if isinstance(answer, BaseException):
            raise answer
        return answer


def _run(client):
    return asyncio.run(resolve_phone_user(client, "380739551952"))


class ResolvePhoneUserTest(unittest.TestCase):
    def test_found_on_first_format(self) -> None:
        user = SimpleNamespace(first_name="Сергій", username="serg")
        client = _Client(SimpleNamespace(users=[user]))
        self.assertEqual(_run(client), (user, None))
        self.assertEqual(client.asked, ["+380739551952"])

    def test_not_occupied_is_not_an_error(self) -> None:
        not_here = tg_errors.PhoneNotOccupiedError(None)
        client = _Client(not_here, not_here, not_here)
        self.assertEqual(_run(client), (None, None))
        self.assertEqual(len(client.asked), 3)

    def test_flood_wait_stops_at_once_and_says_how_long(self) -> None:
        client = _Client(tg_errors.FloodWaitError(None, capture=7200))
        self.assertEqual(_run(client), (None, "flood_wait:7200"))
        self.assertEqual(len(client.asked), 1)

    def test_other_error_is_reported_when_nothing_found(self) -> None:
        client = _Client(RuntimeError("boom"), tg_errors.PhoneNotOccupiedError(None), SimpleNamespace(users=[]))
        self.assertEqual(_run(client), (None, "RuntimeError"))

    def test_later_format_wins_over_earlier_error(self) -> None:
        user = SimpleNamespace(first_name="Сергій", username="")
        client = _Client(RuntimeError("boom"), SimpleNamespace(users=[user]))
        self.assertEqual(_run(client), (user, None))


if __name__ == "__main__":
    unittest.main()
