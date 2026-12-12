"""
Тести модерації Джури — без мережі, telethon і бази.

  cd backend/telegram-user && python3 -m dzhura.test_moderation
"""

from __future__ import annotations

import asyncio
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

_ROOT = Path(__file__).resolve().parent.parent
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

from dzhura.moderation import (  # noqa: E402
    ModerationPlan,
    about_admin,
    build_user_text,
    eligible_targets,
    format_draft,
    name_stems,
    parse_plan,
    parse_protected,
    quiet_hours,
    receipts_plan,
)
from dzhura.moderator import Moderator  # noqa: E402

IRADA, SOFIA, A, B = 111, 222, 333, 444
PROTECTED_RAW = [
    {"tgUserId": str(IRADA), "name": "Ирада", "role": "голова правління, адмін"},
    {"tgUserId": str(SOFIA), "name": "Софія", "role": "помічниця"},
    {"tgUserId": "не число"},
]
PROTECTED = parse_protected(PROTECTED_RAW)
# 06.08 19:44 за Києвом = 16:44 UTC
T0 = datetime(2026, 8, 6, 16, 44)


def row(mid, minutes, uid, text, *, name=None, reply=None, out=False, deleted=False):
    return {
        "tg_message_id": mid,
        "is_outgoing": out,
        "text": text,
        "media_kind": None,
        "reply_to_tg_message_id": reply,
        "sent_at": T0 + timedelta(minutes=minutes),
        "deleted_at": T0 if deleted else None,
        "sender_tg_id": uid,
        "sender_name": name or {IRADA: "Ирада", SOFIA: "Софія", A: "13942", B: "Маргарита"}.get(uid, str(uid)),
    }


def flood_rows():
    return [
        row(1, -200, A, "Голова правління заявку зробила.", name="Вікторія"),
        row(2, 0, A, "Зато у нас есть генератор. А председатель ушла в подполье."),
        row(3, 3, B, "уже в 2 раза повысили оплату и что?"),
        row(4, 31, B, "Де наш председатель?"),
        row(5, 50, B, "Так надо сейчас что то делать, у нас председатель есть или нет?"),
    ]


def test_protected_and_stems():
    assert [p["tg_user_id"] for p in PROTECTED] == [IRADA, SOFIA]
    stems = name_stems(PROTECTED)
    assert sorted(stems) == sorted(["іра", "ира", "соф"]), stems


def test_about_admin():
    rows = flood_rows() + [row(6, 51, A, "ок", reply=99), row(99, -10, IRADA, "Заявку подано")]
    by_tg = {r["tg_message_id"]: r for r in rows}
    ids = {IRADA, SOFIA}
    stems = name_stems(PROTECTED)
    assert about_admin(by_tg[2], by_tg, ids, stems)  # «председатель»
    assert not about_admin(by_tg[3], by_tg, ids, stems)
    assert about_admin(by_tg[6], by_tg, ids, stems)  # відповідь на повідомлення Ирады
    assert about_admin(row(7, 0, A, "Читайте пост Ираіди"), by_tg, ids, stems)
    assert about_admin(row(8, 0, A, "Ірадо, дякуємо"), by_tg, ids, stems)
    assert not about_admin(row(9, 0, A, "Будемо збирати гроші"), by_tg, ids, stems)  # «ира» всередині слова


def test_eligible_waits_and_respects_admin_reply():
    rows = flood_rows()
    now = T0 + timedelta(minutes=56)
    related, eligible = eligible_targets(rows, PROTECTED, now)
    assert [r["tg_message_id"] for r in related] == [2, 4, 5]
    # #5 ще свіже (6 хв), #2 і #4 — старші за 15 хв
    assert [r["tg_message_id"] for r in eligible] == [2, 4]
    # адміністрація відповіла після #2 — на #2 уже не відповідаємо, а #4 прийшло вже після її відповіді
    rows2 = rows + [row(10, 20, IRADA, "Я тут, заявку подала")]
    _, eligible2 = eligible_targets(rows2, PROTECTED, now)
    assert [r["tg_message_id"] for r in eligible2] == [4]
    # власник (вихідне) теж адміністрація
    rows3 = rows + [row(11, 40, None, "Добрий вечір", out=True)]
    _, eligible3 = eligible_targets(rows3, PROTECTED, now)
    assert [r["tg_message_id"] for r in eligible3] == []
    # видалене й наш імпорт не рахуються
    rows4 = rows + [row(12, 1, A, "председатель!", deleted=True), row(13, 1, 0, "председатель", name="Imported Message")]
    related4, _ = eligible_targets(rows4, PROTECTED, now)
    assert 12 not in [r["tg_message_id"] for r in related4] and 13 not in [r["tg_message_id"] for r in related4]
    # поріг 12 хв: #5 (о +50) через 11 хв ще ні, через 13 — так
    _, e11 = eligible_targets(rows, PROTECTED, T0 + timedelta(minutes=61))
    _, e13 = eligible_targets(rows, PROTECTED, T0 + timedelta(minutes=63))
    assert 5 not in [r["tg_message_id"] for r in e11] and 5 in [r["tg_message_id"] for r in e13]
    # старше 3 год — уже не актуальне
    _, eligible5 = eligible_targets(rows, PROTECTED, T0 + timedelta(hours=4))
    assert eligible5 == []


ELENA, KATE, SERHII, IVAN = 501, 502, 503, 504


def squabble_rows():
    """26.11 10:00–10:33 за Києвом (T0 тут — початок): питання по ділу, потім перехід на особистості."""
    return [
        row(101, 0, ELENA, "По какой причине исчезла горячая вода?", name="Elena"),
        row(102, 6, IVAN, "Бойлер встановіть і усі питання відпадуть", name="Ivan"),
        row(103, 15, KATE, "Специально вам отключили😄", name="Екатерина", reply=101),
        row(104, 24, ELENA, "Не умничайте! Спустите воды ведро и у вас будет гор вода.", name="Elena", reply=103),
        row(105, 27, KATE, "Я это уже сделала и без вас) Не разводите срач снова😂", name="Екатерина"),
        row(106, 28, SERHII, "А то без вас бы не розобралися)", name="Serhii", reply=104),
        row(107, 32, ELENA, "Если бы разобрались, то глупость бы не писали.", name="Elena", reply=106),
        row(108, 33, SERHII, "Кто бы говорил", name="Serhii", reply=107),
    ]


def test_squabble_channel():
    rows = squabble_rows()
    now = T0 + timedelta(minutes=46)  # 13 хв після останньої репліки
    related, eligible = eligible_targets(rows, PROTECTED, now)
    # питання по ділу (#101) і порада (#102) не гарячі; перепалка — так
    assert [r["tg_message_id"] for r in related] == [103, 104, 105, 106, 107, 108], related
    assert [r["tg_message_id"] for r in eligible] == [103, 104, 105, 106, 107, 108]
    # адміністрація втрутилась (Софія о +40) — відповідати вже ні на що
    _, e2 = eligible_targets(rows + [row(109, 40, SOFIA, "Сусіди, давайте поважати одне одного")], PROTECTED, now)
    assert e2 == []
    # спокійна суперечка по суті з відповідями туди-сюди, без різких слів — фільтр мовчить
    calm = [
        row(201, 0, ELENA, "На 4 этаже есть гор вода", name="Elena"),
        row(202, 2, KATE, "А на 8 нет", name="Екатерина", reply=201),
        row(203, 3, ELENA, "Значит насос", name="Elena", reply=202),
        row(204, 4, KATE, "Скорее стояк", name="Екатерина", reply=203),
    ]
    assert eligible_targets(calm, PROTECTED, T0 + timedelta(minutes=20)) == ([], [])
    # різкий лише один учасник — це не сварка
    alone = [
        row(301, 0, ELENA, "Это бред", name="Elena"),
        row(302, 1, ELENA, "Какой срач", name="Elena"),
        row(303, 2, ELENA, "Позор", name="Elena"),
    ]
    assert eligible_targets(alone, PROTECTED, T0 + timedelta(minutes=20)) == ([], [])
    # різкі слова — лише з початку слова: «процедура», «поступово», «доступом», «наступі» — ні
    from dzhura.moderation import CONFLICT_RE

    for ok in ("Не умничайте!", "глупость бы не писали", "Не разводите срач", "Кто бы говорил", "хамские нравоучения", "дура"):
        assert CONFLICT_RE.search(ok), ok
    for no in ("процедура", "поступово", "доступом", "на наступі", "Михаил", "графство"):
        assert not CONFLICT_RE.search(no), no
    assert eligible_targets(
        [row(401, 0, ELENA, "процедура", name="Elena"), row(402, 1, KATE, "процедура", name="K"), row(403, 2, IVAN, "процедура")],
        PROTECTED,
        T0 + timedelta(minutes=20),
    ) == ([], [])


def test_repeat_reproach_within_day():
    from dzhura.moderation import reproaches_today

    # T0 = 19:44 за Києвом; Олена докоряла голові о 16:24 (відповідь Ираді), Ирада відповіла, і о 19:44 — знову сама
    morning = row(601, -200, ELENA, "Не хамила, а получила ряд хамских нравоучений", name="Elena", reply=600)
    irada = row(600, -210, IRADA, "Объясняю про горячую воду")
    irada_after = row(602, -180, IRADA, "Случаев сбоя инвертора раньше не было")
    again = row(603, 0, ELENA, "Если бы было хорошо, не переизбирался бы председатель!", name="Elena")
    rows = [irada, morning, irada_after, again]
    now = T0 + timedelta(minutes=13)
    assert [m["tg_message_id"] for m in reproaches_today(rows, PROTECTED, now)[ELENA]] == [601, 603]
    related, eligible = eligible_targets(rows, PROTECTED, now)
    assert [r["tg_message_id"] for r in related] == [603] and [r["tg_message_id"] for r in eligible] == [603]
    text = build_user_text(rows, chat_title="ОСББ", protected=PROTECTED, note=None, eligible_ids={603}, samples={}, now=now)
    assert "Сьогодні вже не вперше" in text and "— Elena: #601 о 16:24, #603 о 19:44" in text, text
    # та сама репліка без ранкового докору — одна шпилька, моделі не питаємо
    assert eligible_targets([again], PROTECTED, now) == ([], [])
    # учорашнє не рахується (−22 год = 21:44 попереднього дня за Києвом)
    yesterday = row(604, -22 * 60, ELENA, "председатель опять молчит", name="Elena")
    assert eligible_targets([yesterday, again], PROTECTED, now) == ([], [])


def test_parse_plan_case_and_draft_title():
    plan = parse_plan(
        {"action": "intervene", "case": "neighbors", "target_message_id": 108, "target_name": "Serhii", "hint": "жарт",
         "warning": "⚠️", "reason": "сварка"},
        {108},
    )
    assert plan.intervene and plan.case == "neighbors"
    assert parse_plan({"action": "intervene", "case": "що завгодно", "target_message_id": 2, "hint": "x"}, {2}).case == "admin"
    html = format_draft("ОСББ", row(108, 33, SERHII, "Кто бы говорил", name="Serhii"), plan)
    assert "чернетка (сварка сусідів)" in html


def test_quiet_hours():
    assert quiet_hours(datetime(2026, 11, 23, 21, 30, tzinfo=timezone.utc))  # 23:30 Київ
    assert quiet_hours(datetime(2026, 11, 23, 5, 0, tzinfo=timezone.utc))  # 07:00 Київ
    assert not quiet_hours(datetime(2026, 11, 23, 6, 0, tzinfo=timezone.utc))  # 08:00 Київ


def test_parse_plan():
    ok = parse_plan('{"action":"intervene","target_message_id":2,"target_name":"13942","hint":"жарт","warning":"⚠️","reason":"флуд"}', {2, 4})
    assert ok.intervene and ok.target_message_id == 2 and ok.warning == "⚠️"
    assert not parse_plan({"action": "intervene", "target_message_id": 5, "hint": "x"}, {2, 4}).intervene
    assert not parse_plan({"action": "intervene", "target_message_id": 2, "hint": ""}, {2}).intervene
    assert parse_plan("не json").action == "skip"
    assert parse_plan({"action": "skip", "reason": "по ділу"}).reason == "по ділу"


def test_user_text_marks_and_admin():
    rows = flood_rows() + [row(20, -100, IRADA, "Оголошення")]
    text = build_user_text(
        rows,
        chat_title="ОСББ",
        protected=PROTECTED,
        note="Внески — це ліфти й прибирання.",
        eligible_ids={2},
        samples={"Маргарита": ["Свет есть?", "Ясно"]},
        now=T0 + timedelta(minutes=56),
    )
    assert "#2 [06.08 19:44] 13942 (можна відповісти):" in text
    assert "Ирада [адміністрація]" in text
    assert "Ирада — голова правління, адмін" in text
    assert "Підказка власника: Внески" in text
    assert "— Маргарита: Свет есть? | Ясно" in text


def test_format_draft_escapes():
    plan = ModerationPlan("intervene", 2, "13942", "В <подполье> & РТП", "⚠️ Попередження", "флуд")
    html = format_draft("ОСББ <4>", row(2, 0, A, "a<b>"), plan, link="https://t.me/c/1/2", warning_dropped=False)
    assert "ОСББ &lt;4&gt;" in html and "a&lt;b&gt;" in html and "В &lt;подполье&gt; &amp; РТП" in html
    assert '<a href="https://t.me/c/1/2">13942, 06.08 19:44</a>' in html
    assert "2. Окремим повідомленням" in html
    dropped = format_draft("ОСББ", row(2, 0, A, "a"), plan, warning_dropped=True)
    assert "Попередження за флуд пропущено" in dropped and "2. Окремим" not in dropped


class FakeDB:
    def __init__(self, rows):
        self.rows = rows
        self.log = []
        self.saved = []
        self.person_done = set()
        self.person_since = []
        self.last_warning = None
        self.last_draft = None
        self.warnings = []
        self.posted_today = 0
        self.outcomes = []
        self.marked = []

    async def moderation_rows(self, chat_id, until, limit, hours):
        u = until.replace(tzinfo=None) if until.tzinfo else until
        return [r for r in self.rows if r["sent_at"] <= u]

    async def person_samples(self, chat_id, ids, before, per_person):
        return {i: ["приклад"] for i in ids}

    async def moderation_calls_since(self, chat_id, since):
        return len(self.log)

    async def moderation_person_since(self, chat_id, uid, since):
        self.person_since.append(since)
        return uid in self.person_done

    async def moderation_recent_warnings(self, chat_id, limit=6):
        return self.warnings[:limit]

    async def moderation_posted_since(self, chat_id, since):
        return self.posted_today

    async def set_moderation_outcome(self, moderation_id, kind, reason):
        self.outcomes.append((moderation_id, kind, reason))

    async def mark_auto_reply(self, chat_id, tg_message_id):
        self.marked.append(tg_message_id)

    async def moderation_last_warning(self, chat_id):
        return self.last_warning

    async def moderation_last_draft(self, chat_id):
        drafts = [e for e in self.log if e[0] in ("draft", "posted", "alert")]
        return self.last_draft if not drafts else datetime(2099, 1, 1)

    async def insert_moderation(self, chat_id, kind, **kw):
        if kw.get("target_tg_message_id") is not None and any(
            e[1].get("target_tg_message_id") == kw["target_tg_message_id"] for e in self.log
        ):
            return None
        self.log.append((kind, kw))
        return len(self.log)

    async def enqueue_saved(self, html):
        self.saved.append(html)


CHAT = {
    "id": 7,
    "tg_chat_id": -1002639133974,
    "kind": "supergroup",
    "title": "ОСББ",
    "moderation_mode": "drafts",
    "moderation_note": "нотатка",
    "moderation_protected": PROTECTED_RAW,
}


def test_moderator_draft_flow():
    async def run():
        db = FakeDB(flood_rows())
        calls = []

        async def fake_decide(rows, **kw):
            calls.append(kw)
            return ModerationPlan("intervene", 2, "13942", "натяк", "⚠️ попередження", "тролінг + флуд")

        cap = type("Cap", (), {"watched": {CHAT["tg_chat_id"]: CHAT}})()
        m = Moderator(db, cap, decide_fn=fake_decide, api_key="sk-test")
        now = (T0 + timedelta(minutes=56)).replace(tzinfo=timezone.utc)
        await m.tick(now)
        assert len(calls) == 1 and calls[0]["eligible_ids"] == {2, 4}
        assert calls[0]["samples"] == {"13942": ["приклад"], "Маргарита": ["приклад"]}
        assert db.log[0][0] == "draft" and db.log[0][1]["target_tg_user_id"] == A
        assert len(db.saved) == 1 and "натяк" in db.saved[0] and "t.me/c/2639133974/2" in db.saved[0]
        # той самий набір кандидатів — модель удруге не питаємо
        await m.tick(now + timedelta(minutes=5))
        assert len(calls) == 1
        # уночі не перевіряємо
        db.rows.append(row(30, 70, B, "председатель где?"))
        await m.tick(datetime(2026, 8, 6, 21, 0, tzinfo=timezone.utc))
        assert len(calls) == 1

    asyncio.run(run())


def test_moderator_limits():
    async def run():
        db = FakeDB(flood_rows())
        db.person_done = {A}
        db.last_warning = T0 + timedelta(minutes=10)

        async def fake_decide(rows, **kw):
            return ModerationPlan("intervene", 2, "13942", "натяк", "⚠️", "флуд")

        cap = type("Cap", (), {"watched": {CHAT["tg_chat_id"]: CHAT}})()
        m = Moderator(db, cap, decide_fn=fake_decide, api_key="sk-test")
        await m.tick((T0 + timedelta(minutes=56)).replace(tzinfo=timezone.utc))
        assert db.log[0][0] == "skip" and "вже була відповідь" in db.log[0][1]["reason"] and not db.saved

        db2 = FakeDB(flood_rows())
        db2.last_warning = T0 + timedelta(minutes=10)  # попередження було 46 хв тому
        m2 = Moderator(db2, cap, decide_fn=fake_decide, api_key="sk-test")
        await m2.tick((T0 + timedelta(minutes=56)).replace(tzinfo=timezone.utc))
        assert db2.log[0][0] == "draft" and db2.log[0][1]["warning"] is None
        assert "пропущено" in db2.saved[0]

        db3 = FakeDB(flood_rows())

        async def skip_decide(rows, **kw):
            return ModerationPlan("skip", reason="по ділу")

        m3 = Moderator(db3, cap, decide_fn=skip_decide, api_key="sk-test")
        await m3.tick((T0 + timedelta(minutes=56)).replace(tzinfo=timezone.utc))
        assert db3.log[0][0] == "skip" and db3.log[0][1]["reason"] == "по ділу" and not db3.saved

        # без ключа — нічого
        m4 = Moderator(FakeDB(flood_rows()), cap, decide_fn=fake_decide, api_key="")
        assert not m4.available

    asyncio.run(run())


def test_moderator_chat_cooldown():
    async def run():
        db = FakeDB(flood_rows())
        db.last_draft = T0 + timedelta(minutes=20)  # втручались 36 хв тому
        calls = []

        async def fake_decide(rows, **kw):
            calls.append(1)
            return ModerationPlan("intervene", 2, "13942", "натяк", "⚠️", "флуд")

        cap = type("Cap", (), {"watched": {CHAT["tg_chat_id"]: CHAT}})()
        m = Moderator(db, cap, decide_fn=fake_decide, api_key="sk-test")
        await m.tick((T0 + timedelta(minutes=56)).replace(tzinfo=timezone.utc))
        assert calls == [] and db.saved == []
        # через годину після втручання — знову дивимось
        db.rows.append(row(40, 70, B, "Де председатель?"))
        db.last_draft = T0 - timedelta(minutes=10)
        await m.tick((T0 + timedelta(minutes=83)).replace(tzinfo=timezone.utc))
        assert calls == [1]

    asyncio.run(run())


def test_receipts_plan():
    now = datetime(2026, 12, 12, 12, 0, tzinfo=timezone.utc)
    assert receipts_plan([], now) == (True, [])
    with_r = "⚠️ Попередження за флуд: тримаймо чат для справ. Вчасно сплачені квитанції — це світло в під'їздах."
    without = "⚠️ Попередження за флуд: тримаймо чат для справ будинку."
    # минуле попередження було з квитанціями — цього разу без
    due, lines = receipts_plan([(now - timedelta(days=1), with_r)], now)
    assert not due and lines == ["Вчасно сплачені квитанції — це світло в під'їздах."]
    # минуле без, передостаннє з — цього разу так, і модель бачить старе формулювання
    due, lines = receipts_plan([(now - timedelta(days=1), without), (now - timedelta(days=3), with_r)], now)
    assert due and len(lines) == 1
    # про квитанції не згадували 10 днів — так, навіть якщо щойно було без них... і з ними
    due, _ = receipts_plan([(now - timedelta(days=11), with_r)], now)
    assert due


def test_serious_channel():
    rows = [
        row(1, 0, A, "42 кв, сегодня поступает заявление в полицию. Нам начали выбивать дверь!", name="Инна"),
        row(2, 8, B, "Вам звонили, вы не открыли, это вы неадекват"),
        row(3, 25, A, "Вы не звонили, у меня не работает звонок!", name="Инна"),
    ]
    related, eligible = eligible_targets(rows, PROTECTED, T0 + timedelta(minutes=40))
    assert {r["tg_message_id"] for r in related} == {1, 2}
    assert {r["tg_message_id"] for r in eligible} == {1, 2}
    # одна серйозна репліка без чужої гарячої — не привід
    related, _ = eligible_targets(rows[:1], PROTECTED, T0 + timedelta(minutes=40))
    assert related == []
    # нові різкі слова
    from dzhura.moderation import CONFLICT_RE

    for text in ("Уважение и совесть — не про тебя", "скандалы, дебоши и сплетни", "плітки розносите", "неадекватна"):
        assert CONFLICT_RE.search(text), text


def test_parse_plan_alert():
    p = parse_plan({"action": "alert", "target_message_id": 99, "target_name": "Инна", "hint": "x", "warning": "y",
                    "reason": "поліція й вибиті двері"}, {1})
    assert p.alert and not p.intervene and p.target_message_id == 99 and p.hint == "" and p.warning == ""
    assert "поліція" in p.reason


def _cap(chat, client=None):
    stored = []

    async def store_message(c, msg, *, source, relay):
        stored.append(msg.id)
        return (1, True)

    cap = type("Cap", (), {"watched": {chat["tg_chat_id"]: chat}, "client": client})()
    cap.store_message = store_message
    cap.stored = stored
    return cap


class FakeClient:
    def __init__(self, fail=False):
        self.sent = []
        self.fail = fail

    async def send_message(self, peer, text, **kw):
        if self.fail:
            raise RuntimeError("ChatWriteForbidden")
        self.sent.append((peer, text, kw))
        return type("Msg", (), {"id": 9000 + len(self.sent)})()


async def _peer(client, tg_chat_id):
    return f"peer:{tg_chat_id}"


async def _nosleep(_):
    return None


LIVE = dict(CHAT, moderation_mode="live")
NOW = (T0 + timedelta(minutes=56)).replace(tzinfo=timezone.utc)


def test_moderator_live_posts():
    async def run():
        db = FakeDB(flood_rows())
        client = FakeClient()
        cap = _cap(LIVE, client)

        async def fake_decide(rows, **kw):
            return ModerationPlan("intervene", 2, "13942", "натяк", "⚠️ попередження", "тролінг + флуд")

        m = Moderator(db, cap, decide_fn=fake_decide, api_key="sk-test", sleep=_nosleep, resolve_peer=_peer)
        await m.tick(NOW)
        assert db.log[0][0] == "posted"
        assert [t for _, t, _ in client.sent] == ["натяк", "⚠️ попередження"]
        assert client.sent[0][2]["reply_to"] == 2 and client.sent[0][2]["parse_mode"] is None
        assert "reply_to" not in client.sent[1][2]
        assert cap.stored == [9001, 9002] and db.marked == [9001, 9002]
        assert "надіслано" in db.saved[0] and "Надіслано в групу" in db.saved[0]
        # одній людині — не частіше ніж через день: питаємо журнал з початку вчорашньої київської доби
        assert db.person_since[0].replace(tzinfo=None) == datetime(2026, 8, 4, 21, 0)

    asyncio.run(run())


def test_moderator_live_guards():
    async def run():
        async def fake_decide(rows, **kw):
            return ModerationPlan("intervene", 2, "13942", "натяк", "⚠️", "флуд")

        # поки модель думала, відповіла адміністрація — нічого не шлемо
        db = FakeDB(flood_rows())
        client = FakeClient()

        async def slow_decide(rows, **kw):
            db.rows.append(row(50, 55, IRADA, "Я тут, заявку подано"))
            return await fake_decide(rows, **kw)

        m = Moderator(db, _cap(LIVE, client), decide_fn=slow_decide, api_key="sk-test", sleep=_nosleep, resolve_peer=_peer)
        await m.tick(NOW)
        assert client.sent == [] and db.log[0][0] == "skip" and "адміністрація відповіла" in db.log[0][1]["reason"]

        # ліміт дописів на добу — чернетка
        db = FakeDB(flood_rows())
        db.posted_today = 3
        client = FakeClient()
        m = Moderator(db, _cap(LIVE, client), decide_fn=fake_decide, api_key="sk-test", sleep=_nosleep, resolve_peer=_peer)
        await m.tick(NOW)
        assert client.sent == [] and db.log[0][0] == "draft" and "чернетка" in db.saved[0]

        # DZHURA_MODERATION_LIVE=0 — чернетка
        import os

        os.environ["DZHURA_MODERATION_LIVE"] = "0"
        try:
            db = FakeDB(flood_rows())
            client = FakeClient()
            m = Moderator(db, _cap(LIVE, client), decide_fn=fake_decide, api_key="sk-test", sleep=_nosleep, resolve_peer=_peer)
            await m.tick(NOW)
            assert client.sent == [] and db.log[0][0] == "draft"
        finally:
            del os.environ["DZHURA_MODERATION_LIVE"]

        # Telegram відмовив — failed у журналі, чернетка власникові
        db = FakeDB(flood_rows())
        m = Moderator(db, _cap(LIVE, FakeClient(fail=True)), decide_fn=fake_decide, api_key="sk-test", sleep=_nosleep,
                      resolve_peer=_peer)
        await m.tick(NOW)
        assert db.log[0][0] == "posted" and db.outcomes[0][1] == "failed" and "ChatWriteForbidden" in db.outcomes[0][2]
        assert "чернетка" in db.saved[0]

    asyncio.run(run())


def test_moderator_alert_and_receipts():
    async def run():
        db = FakeDB(flood_rows())
        db.warnings = [(T0 - timedelta(days=1), "⚠️ Попередження за флуд. Вчасно сплачені квитанції — тепла зима.")]
        client = FakeClient()
        seen = []

        async def alert_decide(rows, **kw):
            seen.append(kw)
            return ModerationPlan("alert", 4, "Маргарита", "", "", "погрози й поліція")

        m = Moderator(db, _cap(LIVE, client), decide_fn=alert_decide, api_key="sk-test", sleep=_nosleep, resolve_peer=_peer)
        await m.tick(NOW)
        assert client.sent == [] and db.log[0][0] == "alert" and db.log[0][1]["target_tg_message_id"] == 4
        assert "Серйозний конфлікт" in db.saved[0] and "погрози" in db.saved[0]
        # минуле попередження було з квитанціями — цього разу модель їх не додає
        assert seen[0]["receipts_due"] is False and seen[0]["receipts_recent"] == ["Вчасно сплачені квитанції — тепла зима."]

    asyncio.run(run())


def main():
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    failed = 0
    for t in tests:
        try:
            t()
            print(f"  OK   {t.__name__}")
        except AssertionError as e:
            failed += 1
            print(f"  FAIL {t.__name__}: {e}")
        except Exception as e:  # noqa: BLE001
            failed += 1
            print(f"  FAIL {t.__name__}: {type(e).__name__}: {e}")
    print(f"{len(tests) - failed}/{len(tests)} passed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
