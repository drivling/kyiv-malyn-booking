#!/usr/bin/env python3
"""Старт слухача Джури: діалоги синхронізуються ДО gap-fill. Запуск: python3 -m dzhura.test_capture_start

Свіжа Telethon-сесія (після деплою чи рестарту) ще не знає access_hash приватних чатів; без iter_dialogs
gap-fill падав «Could not find the input entity for PeerUser» і пропущене за паузу губилося (08.12.2026).
"""

from __future__ import annotations

import asyncio
import sys
import unittest
from pathlib import Path
from unittest import mock

_ROOT = Path(__file__).resolve().parent.parent
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

from dzhura import jobs  # noqa: E402
from dzhura.capture import Capture  # noqa: E402


class _Stop(Exception):
    pass


class _FakeDB:
    async def ensure_lunch_chat(self, *_a):
        return None

    async def fail_stale_running_jobs(self, *_a):
        return 0

    async def watched_chats(self):
        return {}

    async def heartbeat(self, *_a):
        return None


def _capture() -> Capture:
    cap = Capture.__new__(Capture)
    cap.db = _FakeDB()
    cap.client = object()
    cap.me_id = 1
    cap.lunch_group_id = -1
    cap.lunch_group_title = "lunch"
    cap.watched = {}
    return cap


async def _run_first_iteration(cap: Capture, sync, gap) -> None:
    async def stop_sleep(_sec):
        raise _Stop

    with mock.patch.object(jobs, "sync_dialogs", sync), mock.patch.object(jobs, "gap_fill_all", gap), mock.patch(
        "dzhura.capture.asyncio.sleep", stop_sleep
    ):
        try:
            await cap.maintenance_loop()
        except _Stop:
            pass


class CaptureStartTest(unittest.TestCase):
    def test_dialogs_before_gap_fill(self) -> None:
        order: list[str] = []

        async def sync(*_a):
            order.append("dialogs")
            return {"dialogs": 0, "chats": 0}

        async def gap(*_a):
            order.append("gap-fill")

        asyncio.run(_run_first_iteration(_capture(), sync, gap))
        self.assertEqual(order, ["dialogs", "gap-fill"])

    def test_gap_fill_runs_even_if_dialogs_sync_fails(self) -> None:
        order: list[str] = []

        async def sync(*_a):
            order.append("dialogs")
            raise RuntimeError("network")

        async def gap(*_a):
            order.append("gap-fill")

        asyncio.run(_run_first_iteration(_capture(), sync, gap))
        self.assertEqual(order, ["dialogs", "gap-fill"])


if __name__ == "__main__":
    unittest.main()
