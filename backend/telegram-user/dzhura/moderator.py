"""
Джура · модерація групи: раз на кілька хвилин дивиться в групи з `DzhuraChat.moderationMode` = 'drafts' або
'live', дешевим фільтром шукає наїзд на адміністрацію, сварку сусідів чи серйозний конфлікт і, коли назбиралось,
питає Claude (`moderation.decide`), чи втрутитися.
  * drafts — текст відповіді й попередження йде власникові в «Обране» (черга LunchOutboundMessage, target='saved'),
    у групу нічого;
  * live — (галочка «Модерація» в адмінці) Джура сама пише в групу від імені власника: натяк відповіддю на
    повідомлення людини, окремим повідомленням попередження; звіт — в «Обране». Перед відправкою ще раз
    перевіряє, що повідомлення на місці й адміністрація досі мовчить. DZHURA_MODERATION_LIVE=0 — лише чернетки;
  * серйозний конфлікт (поліція, погрози, сила) — у групу нічого в жодному режимі, лише сповіщення в «Обране».

Обмеження (як у правилі власника):
  * не одразу — через 12–15 хв: на повідомлення, старші за 12 хв (перевірка раз на 3 хв), і лише якщо
    адміністрація після нього мовчала;
  * одній людині — не частіше ніж через день (не вчора й не сьогодні); попередження за флуд — не частіше разу
    на 3 год на чат; речення про квитанції — через одне попередження, але не рідше разу на 10 днів;
  * після втручання чат годину не чіпаємо (одна сварка — одна відповідь);
  * у групу — не більше DZHURA_MODERATION_POSTS_PER_DAY (3) разів на добу, далі чернетки;
  * уночі (23:00–08:00) не перевіряємо; не більше DZHURA_MODERATION_DAILY_CAP запитів до моделі на чат за добу.

Задача `moderation_preview` {chatId, atTgMessageId} проганяє те саме «як було б» через 13 хв після вказаного
повідомлення — щоб перевірити правило на минулих суперечках. Без журналу, без «Обраного», без лімітів.
"""

from __future__ import annotations

import asyncio
import os
import sys
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Awaitable, Callable, Optional

from dzhura.moderation import (
    CONTEXT_HOURS,
    CONTEXT_MESSAGES,
    DELAY_MIN,
    SAMPLES_PER_PERSON,
    WINDOW_MIN,
    ModerationPlan,
    as_utc,
    decide,
    eligible_targets,
    format_alert,
    format_draft,
    model_name,
    parse_protected,
    quiet_hours,
    receipts_plan,
)
from dzhura.relay import message_link
from dzhura.responder import kyiv_day_start_utc

DEFAULT_CHECK_SEC = 180
DEFAULT_DAILY_CAP = 24
WARNING_COOLDOWN = timedelta(hours=3)
# Після втручання чат годину не чіпаємо: одна сварка — одна відповідь, а не по одній кожному учаснику
CHAT_COOLDOWN = timedelta(hours=1)
MAX_SAMPLED_PEOPLE = 8
# Одній людині — не частіше ніж через день: якщо відповідали вчора чи сьогодні, мовчимо
PERSON_GAP_DAYS = 2
DEFAULT_POSTS_PER_DAY = 3
POST_PAUSE_SEC = 4
MODES = ("drafts", "live")


def log(msg: str, *, err: bool = False) -> None:
    print(f"[dzhura] moderation {msg}", file=sys.stderr if err else sys.stdout, flush=True)


def moderation_switch_on() -> bool:
    """DZHURA_MODERATION_ENABLED=0 вимикає модерацію всюди, хоч би що стояло в чатах."""
    return (os.environ.get("DZHURA_MODERATION_ENABLED") or "1").strip().lower() not in ("0", "false", "no", "off")


def live_switch_on() -> bool:
    """DZHURA_MODERATION_LIVE=0 — у групу нічого не пишемо, чати з галочкою працюють як чернетки."""
    return (os.environ.get("DZHURA_MODERATION_LIVE") or "1").strip().lower() not in ("0", "false", "no", "off")


def _env_int(name: str, default: int, low: int = 0) -> int:
    try:
        return max(low, int(os.environ.get(name) or default))
    except ValueError:
        return default


class Moderator:
    def __init__(
        self,
        db: Any,
        cap: Any,
        *,
        decide_fn: Callable[..., Awaitable[ModerationPlan]] = decide,
        api_key: Optional[str] = None,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
        resolve_peer: Optional[Callable[[Any, int], Awaitable[Any]]] = None,
    ):
        self.db = db
        self.cap = cap
        self._decide = decide_fn
        self._sleep = sleep
        self._resolve_peer = resolve_peer
        key = api_key if api_key is not None else os.environ.get("ANTHROPIC_API_KEY")
        self.available = bool((key or "").strip()) and moderation_switch_on()
        # чат → найновіше повідомлення-кандидат, про яке вже питали модель (щоб не питати двічі)
        self._last_key: dict[int, int] = {}

    # ---------------- цикл ----------------

    async def loop(self) -> None:
        if not self.available:
            return
        every = _env_int("DZHURA_MODERATION_CHECK_SEC", DEFAULT_CHECK_SEC, 30)
        while True:
            try:
                await self.tick()
            except asyncio.CancelledError:
                raise
            except Exception as e:  # noqa: BLE001 — модерація не повинна валити слухача
                log(f"tick: {type(e).__name__}: {e}", err=True)
            await self._sleep(every)

    async def tick(self, now: Optional[datetime] = None) -> None:
        now = as_utc(now or datetime.now(timezone.utc))
        if quiet_hours(now):
            return
        for chat in list(self.cap.watched.values()):
            if chat.get("moderation_mode") not in MODES or chat.get("kind") not in ("group", "supergroup"):
                continue
            try:
                await self.check_chat(chat, now)
            except asyncio.CancelledError:
                raise
            except Exception as e:  # noqa: BLE001
                log(f"chat={chat.get('id')}: {type(e).__name__}: {e}", err=True)

    # ---------------- спільне: вікно, кандидати, зразки ----------------

    async def _prepare(self, chat: dict[str, Any], now: datetime):
        protected = parse_protected(chat.get("moderation_protected"))
        rows = await self.db.moderation_rows(chat["id"], now, CONTEXT_MESSAGES, CONTEXT_HOURS)
        related, eligible = eligible_targets(rows, protected, now)
        return protected, rows, related, eligible

    async def _receipts(self, chat_id: int, now: datetime) -> tuple[bool, list[str]]:
        return receipts_plan(await self.db.moderation_recent_warnings(chat_id), now)

    async def _ask(self, chat: dict[str, Any], now: datetime, protected, rows, related, eligible) -> ModerationPlan:
        people: list[int] = []
        names: dict[int, str] = {}
        for r in related:
            uid = r.get("sender_tg_id")
            if uid is not None and uid not in names:
                names[uid] = r.get("sender_name") or str(uid)
                people.append(uid)
        raw = await self.db.person_samples(
            chat["id"], people[:MAX_SAMPLED_PEOPLE], now - timedelta(minutes=WINDOW_MIN), SAMPLES_PER_PERSON
        )
        samples = {names[uid]: texts for uid, texts in raw.items() if uid in names}
        receipts_due, receipts_recent = await self._receipts(chat["id"], now)
        return await self._decide(
            rows,
            chat_title=chat.get("title") or "",
            protected=protected,
            note=chat.get("moderation_note"),
            eligible_ids={int(r["tg_message_id"]) for r in eligible},
            samples=samples,
            now=now,
            receipts_due=receipts_due,
            receipts_recent=receipts_recent,
        )

    # ---------------- перевірка чату: чернетка, допис у групу або сповіщення ----------------

    async def check_chat(self, chat: dict[str, Any], now: datetime) -> None:
        started = time.monotonic()
        protected, rows, related, eligible = await self._prepare(chat, now)
        if not related or not eligible:
            return
        key = max(int(r["tg_message_id"]) for r in eligible)
        if key <= self._last_key.get(chat["id"], 0):
            return
        self._last_key[chat["id"]] = key
        last_draft = await self.db.moderation_last_draft(chat["id"])
        if last_draft is not None and now - as_utc(last_draft) < CHAT_COOLDOWN:
            return
        day_start = kyiv_day_start_utc(now)
        if await self.db.moderation_calls_since(chat["id"], day_start) >= _env_int(
            "DZHURA_MODERATION_DAILY_CAP", DEFAULT_DAILY_CAP
        ):
            log(f"chat={chat['id']}: денний ліміт запитів вичерпано")
            return

        plan = await self._ask(chat, now, protected, rows, related, eligible)
        model = model_name()
        title = chat.get("title") or ""
        if plan.alert:
            target = next((r for r in rows if int(r["tg_message_id"]) == plan.target_message_id), None)
            inserted = await self.db.insert_moderation(
                chat["id"],
                "alert",
                reason=plan.reason,
                target_tg_message_id=plan.target_message_id or key,
                target_tg_user_id=(target or {}).get("sender_tg_id"),
                model=model,
                window_to_tg_message_id=key,
            )
            if inserted:
                link = message_link(chat.get("kind") or "", int(chat["tg_chat_id"]), plan.target_message_id or key)
                await self.db.enqueue_saved(format_alert(title, target, plan, link=link))
                log(f"chat={chat['id']} alert → #{plan.target_message_id or key}")
            return
        if not plan.intervene:
            await self.db.insert_moderation(chat["id"], "skip", reason=plan.reason, model=model, window_to_tg_message_id=key)
            log(f"chat={chat['id']} skip: {plan.reason}")
            return
        target = next(r for r in eligible if int(r["tg_message_id"]) == plan.target_message_id)
        uid = target.get("sender_tg_id")
        if uid is not None and await self.db.moderation_person_since(
            chat["id"], uid, day_start - timedelta(days=PERSON_GAP_DAYS - 1)
        ):
            await self.db.insert_moderation(
                chat["id"], "skip", reason="цій людині вчора чи сьогодні вже була відповідь", model=model,
                window_to_tg_message_id=key,
            )
            return
        last_warning = await self.db.moderation_last_warning(chat["id"])
        drop_warning = last_warning is not None and now - as_utc(last_warning) < WARNING_COOLDOWN
        warning = None if drop_warning else (plan.warning or None)
        live = chat.get("moderation_mode") == "live" and live_switch_on() and self._client() is not None
        if live and await self.db.moderation_posted_since(chat["id"], day_start) >= _env_int(
            "DZHURA_MODERATION_POSTS_PER_DAY", DEFAULT_POSTS_PER_DAY
        ):
            log(f"chat={chat['id']}: денний ліміт дописів у групу — чернетка")
            live = False
        if live and not await self._still_open(chat, plan.target_message_id, now + timedelta(seconds=time.monotonic() - started)):
            await self.db.insert_moderation(
                chat["id"], "skip", reason="поки модель думала, адміністрація відповіла або повідомлення зникло",
                model=model, window_to_tg_message_id=key,
            )
            return
        moderation_id = await self.db.insert_moderation(
            chat["id"],
            "posted" if live else "draft",
            reason=plan.reason,
            target_tg_message_id=plan.target_message_id,
            target_tg_user_id=uid,
            hint=plan.hint,
            warning=warning,
            model=model,
            window_to_tg_message_id=key,
        )
        if not moderation_id:
            return
        link = message_link(chat.get("kind") or "", int(chat["tg_chat_id"]), plan.target_message_id)
        if not live:
            await self.db.enqueue_saved(format_draft(title, target, plan, link=link, warning_dropped=drop_warning))
            log(f"chat={chat['id']} draft → #{plan.target_message_id}")
            return
        try:
            await self._post(chat, plan.target_message_id, plan.hint, warning)
        except Exception as e:  # noqa: BLE001 — не вийшло: в «Обране» чернеткою, щоб власник вирішив сам
            error = f"{type(e).__name__}: {e}"
            log(f"chat={chat['id']} не вдалося надіслати → #{plan.target_message_id}: {error}", err=True)
            await self.db.set_moderation_outcome(moderation_id, "failed", f"{plan.reason} · {error}")
            await self.db.enqueue_saved(format_draft(title, target, plan, link=link, warning_dropped=drop_warning))
            return
        await self.db.enqueue_saved(format_draft(title, target, plan, link=link, warning_dropped=drop_warning, sent=True))
        log(f"chat={chat['id']} posted → #{plan.target_message_id}")

    # ---------------- допис у групу (лише режим live) ----------------

    def _client(self) -> Any:
        return getattr(self.cap, "client", None)

    async def _still_open(self, chat: dict[str, Any], target_tg_message_id: int, now: datetime) -> bool:
        """Перед відправкою: повідомлення досі в журналі й не видалене, адміністрація після нього мовчить."""
        _, _, _, eligible = await self._prepare(chat, now)
        return any(int(r["tg_message_id"]) == int(target_tg_message_id) for r in eligible)

    async def _post(self, chat: dict[str, Any], target_tg_message_id: int, hint: str, warning: Optional[str]) -> None:
        """Натяк — відповіддю на повідомлення людини, попередження — окремим повідомленням. Текст як є, без markdown."""
        resolve = self._resolve_peer
        if resolve is None:
            from dzhura.restore import resolve_chat_peer as resolve  # тут: restore імпортує capture, а capture — нас

        client = self._client()
        peer = await resolve(client, int(chat["tg_chat_id"]))
        sent = await client.send_message(peer, hint, reply_to=int(target_tg_message_id), parse_mode=None, link_preview=False)
        await self._store(chat, sent)
        if warning:
            await self._sleep(POST_PAUSE_SEC)
            sent = await client.send_message(peer, warning, parse_mode=None, link_preview=False)
            await self._store(chat, sent)

    async def _store(self, chat: dict[str, Any], sent: Any) -> None:
        """Записати допис одразу й позначити як написаний Джурою (подія про нього може й не прийти)."""
        try:
            await self.cap.store_message(chat, sent, source="live", relay=False)
            await self.db.mark_auto_reply(chat["id"], int(sent.id))
        except Exception as e:  # noqa: BLE001 — повідомлення вже в чаті
            log(f"chat={chat['id']} не вдалося зберегти допис: {type(e).__name__}: {e}", err=True)

    # ---------------- перевірка правила на минулому (задача moderation_preview) ----------------

    async def preview(self, chat_id: int, at_tg_message_id: int) -> dict[str, Any]:
        if not self.available:
            raise RuntimeError("модерація вимкнена (немає ANTHROPIC_API_KEY або DZHURA_MODERATION_ENABLED=0)")
        chat = await self.db.get_chat_by_id(int(chat_id))
        if chat is None:
            raise ValueError(f"chat {chat_id} not found")
        full = next((c for c in self.cap.watched.values() if c["id"] == chat["id"]), None)
        if full is None:
            raise ValueError("чат не читається — увімкніть «Читати»")
        msg = await self.db.get_message_by_tg(chat["id"], int(at_tg_message_id))
        if msg is None:
            raise ValueError(f"повідомлення {at_tg_message_id} немає в журналі")
        now = as_utc(msg["sent_at"]) + timedelta(minutes=DELAY_MIN + 1)
        protected, rows, related, eligible = await self._prepare(full, now)
        result: dict[str, Any] = {
            "simulatedAt": now.isoformat(),
            "related": [int(r["tg_message_id"]) for r in related],
            "eligible": [int(r["tg_message_id"]) for r in eligible],
            "quietHours": quiet_hours(now),
        }
        if not related or not eligible:
            result.update(action="skip", reason="фільтр: ні наїзду на адміністрацію, ні сварки сусідів, або все ще свіже / вже з відповіддю")
            return result
        plan = await self._ask(full, now, protected, rows, related, eligible)
        result.update(
            action=plan.action,
            targetMessageId=plan.target_message_id,
            targetName=plan.target_name,
            hint=plan.hint,
            warning=plan.warning,
            reason=plan.reason,
            case=plan.case,
            receiptsDue=(await self._receipts(chat["id"], now))[0],
        )
        return result
