# Аналітика розділу /transport — події GA4

Усі події йдуть через `gaTrackEvent` (`frontend/src/analytics/googleAnalytics.ts`): no-op без
`window.gtag` (ініціалізується в `index.html`) і на `/admin*`. Параметри — лише службові id
(зупинки `st_…`, номери маршрутів, id вузлів схеми) та категорії; назв зупинок, координат чи
іншого особистого — ніколи. Юніт-тести стаблять `window.gtag = vi.fn()` і перевіряють, що в
параметрах немає назв зупинок. Нова взаємодія → подія в цій таблиці + тест.

**Місто (`transport_city`, з 2026-11-17).** На сайті іншого міста (korosten.kiev.ua) і в перегляді адміна
`?city=…` кожна подія `transport_*` автоматично отримує `transport_city` — код міста (`Korosten`); додає
`withTransportCity` у `gaTrackEvent`, викликам нічого передавати не треба. У Малина параметра нема: його події ті самі,
що й раніше, і в звітах «(not set)» = Малин. Щоб параметр був у звітах, власник раз реєструє його в GA4: Admin → Custom
definitions → Create custom dimension, scope «Event», parameter `transport_city`. Перегляди сторінок розрізняє й без
нього `page_location` (домен).

| Подія | Коли | Параметри |
|---|---|---|
| `transport_search` | планер: пара «Звідки → Куди» визначилась (поле, URL, карта, вузол, ⇅) | `from`, `to` — id зупинки або `geo` / `point` (координати не йдуть), `direct_routes` (скільки ліній возить без пересадки), `journeys` (скільки поїздок за день), `best_transfers` (мінімум пересадок, `-1` — поїздок немає) |
| `transport_no_route` | та сама пара без жодної поїздки (ні прямої, ні з пересадкою) | `from`, `to` (як у `transport_search`) |
| `transport_swap` | ⇅ у формі планера / на смужці карти | `source: form \| map` |
| `transport_date_chip` | блок «Коли»: «Зараз», сегменти «Сьогодні» / «Завтра», дата з календаря (сегмент «Дата»; `custom` — раз на одне відкриття поля, а не на кожну зміну дня в ньому) | `chip: now \| today \| tomorrow \| custom`, `page: planner \| route \| board` |
| `transport_journey_open` | розгорнуто картку поїздки у видачі планера (`journey/JourneyResults.tsx`) | `transfers`, `legs` |
| `transport_journey_leg_click` | «Розклад маршруту №…» у розгорнутій картці поїздки | `route_id` |
| `transport_arrive_by` | перемикач «Виїзд» / «Прибуття» (час пошуку — прибуття) | `on` |
| `transport_point_pick` | точка замість зупинки: «Звідси — моє місцезнаходження» після геолокації або клік по карті | `slot: from \| to`, `source: geo \| map` |
| `transport_geo` | результат геолокації («Поруч зі мною») | `result: ok \| denied \| error \| unsupported`, `page` |
| `transport_nearest_pick` | вибір зупинки зі списку найближчих (планер → «Звідки», табло → відкрити табло) | `page`, `stop`, `distance_m` |
| `transport_quick_node` | чіп вузла схеми у швидкому старті планера | `node_id`, `kind: hub \| terminal`, `slot: from \| to` |
| `transport_map_open` | чіп «Карта» на телефоні (overlay) | `page: planner \| route`, `has_pair` |
| `transport_map_pick` | «Звідси» / «Сюди» / «Часто їду в…» у картці зупинки на карті | `page`, `slot: from \| to` |
| `transport_timeline_pick` | тап по зупинці таймлайну на сторінці маршруту, «Скинути» | `route_id`, `action: from \| to \| restart \| clear_from \| clear_to \| reset` |
| `transport_departure_pick` | чіп стрічки відправлень або рядок повного розкладу | `route_id`, `dir`, `source: strip \| table` |
| `transport_timetable_toggle` | чіп «Повний розклад» | `route_id`, `open` |
| `transport_direction` | «Туди / Назад» або ⇅ на карті маршруту | `route_id`, `dir`, `source: toggle \| map` |
| `transport_print` | «Друк» на сторінці маршруту | `route_id` |
| `transport_scheme_open` | міні-схема (посилання на сторінку схеми) | `source: planner \| route \| board` |
| `transport_line_filter` | чіп лінії під назвою зупинки на табло | `stop`, `line`, `on` |
| `transport_full_day` | «Весь день» / «Показати весь день» на табло | `stop`, `on` |
| `transport_board_card_click` | картка відправлення на табло | `route_id`, `dir`; `extra: true` — картка рейсу поза графіком за GPS пасажирів («Маячок», фаза 5) |
| `transport_scheme_route` | чіп або лінія маршруту на сторінці схеми | `route_id`, `on` |
| `transport_scheme_stop` | зупинка на схемі → табло | `stop` |
| `transport_sticker_open` | табло відкрито з QR наклейки на зупинці (раз за сесію на наклейку; не стара вкладка, яку браузер перезавантажив чи відновив на вже знайомій паспорту зупинці; скан, який сервер потім відсіяв як стрибок між зупинками, подію вже надіслав) | `stop`, `side: a \| b \| s` |
| `transport_sticker_return` | людина, що колись прийшла з QR-наклейки, знову на сайті після перерви ≥ 30 хв (`stickerReturn.ts`) | `stop`, `side` — перша наклейка людини, `via: reload \| tab \| direct` |
| `transport_arrival_open` | довге натискання на чіп часу (сторінка маршруту) або картку табло чи кнопка «⋯» на картці табло — відкрито «Факт прибуття» (аркуш дій) | `route_id`, `source: route \| board`; на табло — `via: button \| hold` |
| `transport_arrival_report` | позначку «автобус тут» / «автобуса не було» записано | `route_id`, `kind: arrived \| missed`, `source: route \| board` |
| `transport_pwa_install` | «Встановити» у смужці стану транспорту — відповідь системного діалогу встановлення (`Docs/transport-pwa-2026-10.md`) | `result: accepted \| dismissed` |
| `transport_data_download` | «Завантажити розклад (GTFS)» / «Дані у JSON» у блоці «Дані відкриті» на `/transport/scheme` (`Docs/transport-open-data-2026-10.md`) | `format: gtfs \| json` |
| `transport_prefs` | «Налаштування на цьому пристрої» у тому самому блоці (`transportPrefs.ts`, фаза 4.3): файл збережено, відновлено з файлу, очищено дані на пристрої | `action: export \| import \| clear`, `count` (частих зупинок у файлі / прибраних ключів) |
| `transport_promo_slot` | слот акцій на табло зупинки (`promo/BoardPromoSlot.tsx`, `Docs/people.md` «Номер із сайту»): показано, розгорнуто форму номера, номер збережено, пропозицію закрито. Сам номер у GA не йде | `action: shown \| open \| sent \| dismiss`, `stop` |
| `transport_passenger_hundredth` | кожен сотий пасажир із наклейок (№ 100, 200 … міста; `LocalTransportPage/hundredthPassenger.ts`, `Docs/stop-stickers.md` «Кожен сотий»): відповідь на скан принесла такий номер, раз на браузер | `passenger`, `city` |
| `transport_gift` | сторінка подарунка пасажирові № 1000 (`gift/PassengerGiftSheet.tsx`, `Docs/stop-stickers.md` «Подарунок тисячному»): показано, відклав («Спершу розклад» / «Не зараз»), номер збережено. Сам номер у GA не йде | `action: shown \| later \| sent`, `offer: first \| again`, `meet` (лише `sent`) |
| `transport_ride` | «Маячок» — поїздка з GPS телефона (`ride/RideEntry.tsx`, `ride/RideScreen.tsx`, `Docs/transport-rides-roadmap.md`): відкрито екран поїздки з табло (`open`), екран попросив номер (`phone_ask`) і номер збережено (`phone_sent`; сам номер у GA не йде), сервер почав поїздку (`start`), поїздка скінчилась (`end`), старт не вдався (`fail`). Координат, зупинок, часу й номера поїздки в GA немає | `action: open \| phone_ask \| phone_sent \| start \| end \| fail`, `route_id`; `open` — `source: card \| sheet \| other` (`sheet` — «Я їду цим» в аркуші дій картки); `start` — `picked` (обрано картку рейсу); `end` — `reason` (`alighted`, `user`, `silent`, `off_route`, `stalled`, `no_boarding`, `expired`, `replaced`, `lost`, `cancelled`), `stops`; `fail` — `reason: access \| route \| limit \| network \| consent \| invalid` (`consent` — вкладка показала старий текст згоди) |
| `transport_ad_view` | повноекранний ролик перед табло зупинки після скану наклейки (`src/ads/adEvents.ts`: тизер «Доведе», вітання міста, «Тисяча крапок»): показано, почали дивитись, додивились. З «Доведе» подія не йде (сторінка не відстежується) | `action: shown \| started \| completed`, `video` (назва ролика), `stop` |
| `booking_submit` | заявку на маршрутку з модалки бронювання прийнято сервером (`MizhgorodskiPage/BusBookingModal.tsx`). Номер і імʼя в GA не йдуть; з «Доведе» подія не йде | `route` (код рейсу), `seats` |
| `transport_outbox` | запис із табло пройшов через чергу без мережі (`src/pwa/outbox.ts`, `Docs/transport-offline-writes-2026-10.md`): став у чергу, надіслано з черги, сервер відкинув (4xx), викинуто після 10 спроб | `kind: sticker-scan \| sticker-return \| arrival-report`, `result: queued \| sent \| rejected \| dropped` |

Перегляди сторінок — `page_view` з `GoogleAnalyticsTracker` (SPA-навігація), окремо від цієї таблиці.

Піксель Meta (`src/analytics/metaPixel.ts`; id пікселя власника `META_PIXEL_ID` лежить у коді й працює лише в
продакшен-збірці, змінна збірки `VITE_META_PIXEL_ID` його підміняє або вимикає значенням `off`) отримує `PageView` —
один на сторінку (зміна шляху; зміна рядка запиту не рахується) — і ті самі дії, з яких складається історія людини в
адмінці «Люди». Власна подія зветься як вид події в базі людей, лише ВеликимиЛітерами:

| Подія Meta | Вид у базі людей | Коли | Параметри |
|---|---|---|---|
| `StickerScan` | `sticker_scan` | разом із `transport_sticker_open` | `stop` |
| `StickerReturn` | `sticker_return` | разом із `transport_sticker_return` | `stop`, `via` |
| `AdShown` / `AdStarted` / `AdCompleted` | `ad_shown` / `ad_started` / `ad_completed` | ролик перед табло (разом із `transport_ad_view`) і вступний ролик «Доведе» | `placement: sticker \| dovede`, `video`, `stop` |
| `AdPage` / `AdPunched` | `ad_page` / `ad_punched` | відкрив «Доведе» з доступом / прокомпостував талон | `placement: dovede`, `video` |
| `ArrivalReport` | `arrival_report` | разом із `transport_arrival_report` | `kind`, `route`, `stop` |
| `HundredthPassenger` | `passenger_hundredth` (подію пише сервер) | кожен сотий пасажир із наклейок (разом із `transport_passenger_hundredth`), раз на браузер | `passenger`, `city` |
| `GiftOffer` / `GiftLater` | `gift_offer` / `gift_later` | сторінка подарунка пасажирові № 1000 (разом із `transport_gift`): показано / відклав | `offer: first \| again` |
| `Lead` (стандартна, **з сервера**) | `phone_left` | людина лишила номер у слоті акцій | `content_name: board_phone` |
| `Schedule` (стандартна, **з сервера**) | `booking` | заявку з модалки бронювання збережено (у GA — `booking_submit`) | `content_name: bus_booking`, `route`, `seats` |
| `RideCompleted` (**з сервера**) | `ride` | поїздку «Маячка» завершено, і вона дійшла до першого рівня балів (не коротка, не заблокована) | — (порожні; без маршруту й зупинок) |

`Lead`, `Schedule` і `GiftPhone` — події, в яких людина сама назвала номер, тож їх шле не піксель у браузері, а наш сервер
(Conversions API, `backend/src/people/meta-capi.ts` `siteMetaEvent`; `POST /people/phone`, `POST /bookings` і
`POST /transport/passenger-gift/phone`, після
відповіді людині): разом із подією йде хеш номера (SHA-256, `user_data.ph`) — за ним кабінет Meta сам збирає
аудиторію «бронювали» / «лишили номер», якій можна показати акцію. Ще в події: хеш id браузера сайту (`external_id`,
той самий, що в подіях закладів), назва браузера (`client_user_agent`), власні мітки пікселя з кук `_fbp` / `_fbc`
(браузер передає їх серверу в тілі цих запитів — `metaBrowserIds`) і `event_source_url` — лише домен сайту.
Сам номер, імʼя, дата й час поїздки, IP-адреса й сам id браузера в Meta не йдуть; заблокований і технічний номер —
ніколи. Працює лише з `META_CAPI_TOKEN` на сервері: без токена бронювання й номери в Meta не потрапляють зовсім
(з браузера їх не шлемо, щоб подія не рахувалась двічі й не лишалась у Meta копією без номера).

`RideCompleted` — поїздка «Маячка», що дійшла до першого рівня балів (власник, 2026-12-08: «надсилати без місця»). Шле її
сервер, коли завершує поїздку (`backend/src/rides/store.ts` `sendRideToMeta` → `sendSiteEvent`): браузера в ту мить
може й не бути, тож `action_source: other`, без `_fbp` / `_fbc` і назви браузера; `user_data.ph` — хеш номера людини,
`external_id` — хеш id браузера, `event_id` — `ride:<місто>:<id>`. Параметрів нема: ні маршруту, ні зупинок, ні часу,
ні координат. Іде й тоді, коли бали не зарахував ліміт (доба, рейс, бюджет місяця): людина однаково проїхала. Не йде
коротка поїздка, поїздка заблокованого номера й анульована.

Автоподії пікселя (натиски кнопок, метадані сторінок) вимкнено. Адмінка не відстежується зовсім. «Доведе» — без
скрипта Meta, без `PageView` і без адреси сторінки (у ній текст питання): названі події звідти йдуть одним
запитом-маячком, у якому є лише назва події та параметри (`metaBeaconUrl`); Meta впізнає людину за власною cookie,
тож у Safari такий маячок нічого не дає. У GA з «Доведе» не йде нічого (`gaShouldTrackPath`). З браузера в Meta не
йдуть номер, імʼя, назви зупинок і наш id браузера (хеш номера — лише з сервера, див. вище). Той самий піксель отримує ще перше відкриття меню закладу зі сторінки
склейки `hop.html` (подія `MenuHop` з хешем id браузера; з вітрини магазину LiveShop — `StoreHop` з кодом магазину) і, з сервера, дії гостей закладів — з відомим номером або з
браузером, що пройшов склейку: `Docs/people.md`, «Meta: скани меню й дії гостей закладів». Нова подія в базі людей = рядок у цій таблиці й виклик `metaTrackEvent` там, де вона стається (подія з номером — із сервера, `siteMetaEvent`).
`transport_sticker_open`, `transport_sticker_return` і `transport_arrival_report` фіксують дію людини в момент дії —
і тоді, коли запис лише став у чергу без мережі; чи дійшов він до бази, видно з `transport_outbox`.

Переходи з наклейок на зупинках (`/admin/stickers`, `Docs/stop-stickers.md`): QR веде на табло
`/transport/stop/<id>?utm_source=sticker&utm_medium=qr&utm_campaign=<id>-<a|b|s>`, тож у звітах GA4
«Джерело / канал» вони видні як `sticker / qr`, а кампанія — конкретна наклейка (`st_0015-a`:
зупинка й бік). Те саме відкриття табло пише в базу (`StickerScan`, `POST /transport/sticker-scans`)
— лічильники «Відкриття з QR» в адмінці «Наклейки зупинок» не залежать від блокувальників GA.
