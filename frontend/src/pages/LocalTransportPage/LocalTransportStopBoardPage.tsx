import { TransportFooter } from './TransportFooter';
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { stopRedirectTarget } from './stopRedirects';
import { Combobox } from '@/components/Combobox';
import { usePageSeo } from '@/hooks';
import { gaTrackEvent } from '@/analytics/googleAnalytics';
import type { TransportData } from './types';
import { buildRoutesFromData, buildStopDepartures, formatMinsClock } from './stopDepartures';
import { buildSortedStopIds, displayNameForStopKey, getStopsCatalog, resolveStopIdInList } from './stopCatalog';
import { routeChainSources, variantChain } from './routeVariants';
import { LocalTransportSubNav } from './LocalTransportSubNav';
import { BoardPromoSlot } from './promo/BoardPromoSlot';
import { PROMO_AFTER_CARDS, hasLeftPhone } from './promo/boardPromo';
import { isVerifiedRoute, verifiedRouteIds } from './routeTiming';
import { buildRouteLines, routeStopChain } from './routeGeometry';
import { schemeFor } from './scheme/registry';
import { routeColorStyle } from './routeColors';
import { routesAtNode, routesAtStop, schemeNodeForStop, stopsOfNode } from './schemeStops';
import { LocalTransportSchemeMini } from './LocalTransportSchemeMini';
import { buildSchemeUrl } from './schemeMini';
import { nowClock, parseDateUrl, todayDateUrl } from './dateUrl';
import { serviceDayForDate } from './journey/buildTimetable';
import { getKyivDateString, getKyivMinutesNow, searchDateKyivOffsetDays } from './kyivTime';
import {
  hasRiderData,
  hasVehicleData,
  liveAt,
  liveExtrasAt,
  liveExtraText,
  liveSourceText,
  liveStateText,
  passedText,
  liveWarningAt,
  liveWarningText,
  type LiveAt,
  type LiveExtraAt,
  type LiveWarningAt,
} from './live/transportLive';
import { useTransportLive } from './live/useTransportLive';
import { VehicleLiveAbout } from './live/VehicleLiveAbout';
import { useTransportDataset } from './dataset/useTransportDataset';
import { TransportStatusBar } from './TransportStatusBar';
import { datasetToLocalViewModel } from './dataset/datasetAdapter';
import { hiddenTransportRouteIds } from '@/api/transportDataset';
// Плоский ESM, спільний із prerender-transport-stops.mjs (як site-hosts.mjs)
import { relatedPagesForStop } from '../../../scripts/stop-related-pages.mjs';
import { stopFallbackDescription, stopHubFaq, stopPageTitle, stopRoutesFaq } from '../../../scripts/stop-page-copy.mjs';
import { configureSegmentDurations } from './segmentDurations';
import { getStopArticle, stopArticlePlainText } from '@/content/stops';
import { RouteMap } from './RouteMap';
import { DateTimeControls } from './DateTimeControls';
import { formatDistance, useNearestStops } from './useNearestStops';
import { onPassengerReply, parseStickerCampaign, useStickerScan } from './stickerScan';
import { passengerAdFor, stickerAdFor } from '@/ads/stickerAd';
import { readStickerPassport } from './stickerPassport';
import { askPassengerGift, giftIntroFor, shouldAskGift } from './gift/passengerGift';
import { siteTransportCity } from '@/site/transportCity';
import type { PassengerGiftState } from '@/types';
import { ArrivalReportSheet } from './ArrivalReportSheet';
import { isReportableStopId, type ArrivalTarget } from './arrivalReport';
import { useLongPress } from './useLongPress';
import { RideCardButton, RideOtherBus, RideScreenHost } from './ride/RideEntry';
import { inRideWindow, rideOtherSlotIndex, useRideEntry } from './ride/useRideEntry';
import type { RideTarget } from './ride/rideSession';
import type { RideView } from '@/types';
import { isPrerendering } from '@/utils/prerender';
import { routeNo } from '@/utils/routeNames';
import { transportProfile } from '@/site/transportCity';
import './LocalTransportPage.css';

/**
 * Підпис під міні-схемою: зупинка поза схемою, зупинка-вузол або зупинка з вузла, що обʼєднує кілька
 * фізичних зупинок (тоді підсвічено лінії всього вузла).
 */
function schemeMiniNote(node: { name: string; size: number; stops: string[] } | null, routeIds: string[]): string {
  const lines = routeIds.map((id) => `№${routeNo(id)}`).join(', ');
  if (!node) return `Зупинка між вузлами схеми — підсвічено лінії, що проходять через неї: ${lines}.`;
  if (node.size > 1) {
    const list = node.stops.length > 1 ? ` обʼєднує зупинки ${node.stops.join(', ')}` : '';
    return `Вузол «${node.name}»${list} — підсвічено лінії всього вузла${lines ? `: ${lines}` : ''}.`;
  }
  return lines ? `Ваша зупинка позначена на схемі, підсвічено її лінії: ${lines}.` : 'Ваша зупинка позначена на схемі.';
}

/** Порядок ліній як у легенді схеми; маршрути поза схемою — за номером у кінці (місто без схеми — лише за номером) */
function lineComparator(order: Map<string, number>): (a: string, b: string) => number {
  return (a, b) => (order.get(a) ?? 999) - (order.get(b) ?? 999) || a.localeCompare(b, 'uk', { numeric: true });
}


/**
 * Браузерний `<input type="time">`: HH:mm:ss; Safari/локалі — крапка замість двокрапки; Unicode.
 * Для стану й URL завжди `HH:mm`.
 */
function normalizeTimeInput(s: string): string {
  if (!s?.trim()) return '';
  let x = s.trim();
  x = x.replace(/[\u200B-\u200D\uFEFF]/g, '');
  x = x.replace(/[\uFF10-\uFF19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xff10 + 0x30));
  x = x.replace(/\s/g, '');
  let m = x.match(/^(\d{1,2})[\u003A\uFF1A\uFE55\uFF0E.](\d{2})(?::\d{2})?/);
  if (!m && /^\d{4}$/.test(x)) {
    m = [x, x.slice(0, 2), x.slice(2)] as unknown as RegExpMatchArray;
  }
  if (!m) return '';
  const h = Math.min(23, Math.max(0, parseInt(m[1], 10)));
  const min = Math.min(59, Math.max(0, parseInt(m[2], 10)));
  return `${h.toString().padStart(2, '0')}:${min.toString().padStart(2, '0')}`;
}

/** Хвилини з опівночі (опорний час для табло). */
function parseClockToMins(s: string): number {
  const t = normalizeTimeInput(s);
  if (t) {
    const m = t.match(/^(\d{1,2}):(\d{2})$/);
    if (m) return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
  }
  const digits = s.replace(/\D/g, '');
  if (digits.length >= 3 && digits.length <= 4) {
    const pad = digits.length === 3 ? `0${digits}` : digits;
    const h = Math.min(23, parseInt(pad.slice(0, 2), 10));
    const min = Math.min(59, parseInt(pad.slice(2), 10));
    if (!Number.isNaN(h) && !Number.isNaN(min)) return h * 60 + min;
  }
  return 0;
}

/** Час відправлення зі зупинки в хвилинах від півночі (цілі хв — дроби лише в сирих даних). */
function roundedDepartureMins(mins: number): number {
  return Math.round(mins);
}

/** «12 хв», «1 год 5 хв» — підпис відліку до відправлення (як у планувальнику) */
function formatWaitMins(mins: number): string {
  if (mins < 60) return `${mins} хв`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h} год ${m} хв` : `${h} год`;
}

/** Ролик після скану наклейки — тизер «Доведе» чи привітання на вокзалі (ads/stickerAd.ts) — окремим чанком, лише коли його показуємо */
const StickerAdIntro = lazy(() => import('@/ads/StickerAdIntro'));

/** Поки чанк тизера вантажиться — білий екран замість табло, щоб воно не блимнуло перед роликом */
/** Сторінка подарунка пасажирові № 1000 (gift/passengerGift.ts) — окремим чанком, лише для нього */
const PassengerGiftSheet = lazy(() => import('./gift/PassengerGiftSheet'));

const AD_COVER: React.CSSProperties = { position: 'fixed', inset: 0, zIndex: 2147483000, background: '#fff' };

/**
 * Табло зупинки. Хто прийшов скануванням наклейки й ще не бачив ролик цієї зупинки (міні-тизер «Доведе», на вокзалі —
 * привітання), спершу дивиться його (8 с) — табло під ним уже вантажиться й відкривається колом, коли ролик закінчиться. Рішення — з першої адреси: скан
 * одразу переписує `utm_source=sticker` на `reload` (stickerScan.ts). Пасажир № 1000 свого міста дізнається про це з
 * відповіді на скан, коли тизер уже на екрані (зазвичай ще на білому першому кадрі): ролик підміняється «Тисячею
 * крапок» (stickerAd.ts, `PASSENGER_VIDEOS`), а якщо ролика не було — він зʼявляється над табло. Після ролика
 * тисячний бачить сторінку подарунка (gift/PassengerGiftSheet.tsx), а відклавши її — знову на наступних візитах.
 * Подарунок не випереджає ролик: тисячний, що не додивився його й відкрив табло не з наклейки, спершу бачить ролик
 * (`giftIntroFor`); не завантажився — подарунок усе одно буде.
 */
export const LocalTransportStopBoardPage: React.FC = () => {
  const { search } = useLocation();
  const [firstSearch] = useState(search);
  const [ad, setAd] = useState(() => stickerAdFor(search) ?? giftIntroFor(siteTransportCity()));
  const [showAd, setShowAd] = useState(ad != null);
  // подарунок пасажирові № 1000: після ролика (чи одразу, якщо ролика нема) — спитати сервер, чи показати сторінку
  const [gift, setGift] = useState<PassengerGiftState | null>(null);
  const [giftTick, setGiftTick] = useState(0);
  const giftAsked = useRef(false);
  useEffect(() => {
    const stopId = parseStickerCampaign(firstSearch)?.stopId;
    if (!stopId) return;
    return onPassengerReply((person) => {
      const video = passengerAdFor(person.number);
      // номер прийшов зі сканом: паспорт уже знає його — перевірити подарунок
      setGiftTick((t) => t + 1);
      if (!video) return;
      setAd((cur) => (cur?.video === video ? cur : { stopId, video }));
      setShowAd(true);
    });
  }, [firstSearch]);
  useEffect(() => {
    if (showAd || giftAsked.current) return;
    const city = siteTransportCity();
    if (!shouldAskGift(readStickerPassport()?.number, city)) return;
    giftAsked.current = true;
    // без скасування при перезапуску ефекту: запит один на відкриття табло
    void askPassengerGift(city).then((g) => {
      // сервер не відповів — показ не витрачено: спитаємо ще раз, коли повернеться мережа (або з наступного відкриття)
      if (g === undefined) giftAsked.current = false;
      else if (g?.offer) setGift(g);
    });
  }, [showAd, giftTick]);
  useEffect(() => {
    const again = () => setGiftTick((t) => t + 1);
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, []);
  return (
    <>
      <StopBoard />
      {gift && !showAd ? (
        <Suspense fallback={null}>
          <PassengerGiftSheet gift={gift} city={siteTransportCity()} onClose={() => setGift(null)} />
        </Suspense>
      ) : null}
      {showAd && ad ? (
        <Suspense fallback={<div style={AD_COVER} aria-hidden="true" />}>
          {/* key: підміна ролика — новий перегляд (свій облік, свій «бачив») */}
          <StickerAdIntro key={ad.video} stopId={ad.stopId} video={ad.video} onDone={() => setShowAd(false)} />
        </Suspense>
      ) : null}
    </>
  );
};

const StopBoard: React.FC = () => {
  const { stopSlug } = useParams<{ stopSlug?: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // QR наклейки на зупинці → подія GA4 + лічильник в адмінці
  useStickerScan(searchParams.toString());

  const { dataset, loading, error, reload, source, online, dataAsOf } = useTransportDataset();
  // назви міста, домен, схема — з профілю міста цієї сторінки (у перегляді адміна — міста перегляду)
  const profile = useMemo(() => transportProfile(), []);
  const copyCity = useMemo(() => ({ genitive: profile.nameGenitive, locative: profile.nameLocative, domain: profile.domain }), [profile]);
  const hubFaq = useMemo(() => stopHubFaq(copyCity), [copyCity]);
  /** Схема маршрутів міста (null — нема): порядок ліній, вузли, міні-схема під табло */
  const scheme = useMemo(() => (profile.hasScheme ? schemeFor(profile.cityCode) : null), [profile]);
  const compareLineIds = useMemo(() => lineComparator(new Map((scheme?.routes ?? []).map((r, i) => [r.id, i]))), [scheme]);
  /** Пересадкові та кінцеві вузли схеми — більші маркери з постійним підписом на карті (орієнтири — звичайні зупинки) */
  const nodeStopIds = useMemo(() => (scheme?.nodes ?? []).filter((n) => n.kind !== 'waypoint').map((n) => n.id), [scheme]);
  const viewModel = useMemo(() => {
    if (!dataset) return null;
    const vm = datasetToLocalViewModel(dataset);
    // Синхронно, у тому ж рендері: ефект спрацював би вже після першого розкладу, і той рахувався б
    // зі старими тривалостями сегментів (а перерендера після цього може й не бути).
    configureSegmentDurations(vm.segmentDurations, vm.defaultSec);
    return vm;
  }, [dataset]);
  const data: TransportData | null = viewModel?.data ?? null;

  const dParam = searchParams.get('d') ?? '';
  const hParam = searchParams.get('h') ?? '';
  const lineParam = searchParams.get('line') ?? '';

  const [searchDate, setSearchDate] = useState(() => dParam || todayDateUrl());
  const [searchTime, setSearchTime] = useState(() => {
    const fromUrl = hParam ? normalizeTimeInput(hParam) : '';
    return fromUrl || nowClock();
  });

  /**
   * Текст у полі «Зупинка» — окремо від обраної зупинки. URL, заголовок, title/canonical і
   * розклад міняються лише після вибору зі списку (як `resolvedFrom` у планувальнику), а не на
   * кожне натискання клавіші.
   */
  const [stopInput, setStopInput] = useState<string | null>(null);
  /** Показати повний день замість «з обраного часу» */
  const [showFullDay, setShowFullDay] = useState(false);
  /**
   * Кнопка «⋯» на картці відправлення або довге натискання → аркуш дій (ArrivalReportSheet): «Я їду цим» (коли можна),
   * «Автобус тут», «Автобуса не було»
   */
  const [arrivalTarget, setArrivalTarget] = useState<ArrivalTarget | null>(null);
  /** рейс аркуша, яким цей браузер може поїхати з Маячком просто зараз; null — без «Я їду цим» */
  const [arrivalRide, setArrivalRide] = useState<RideTarget | null>(null);
  const closeArrival = useCallback(() => {
    setArrivalTarget(null);
    setArrivalRide(null);
  }, []);
  const longPress = useLongPress();
  /** Оновлення «через N хв» раз на хвилину (київський час) */
  const [nowTick, setNowTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setNowTick((t) => t + 1), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const kyivNowMins = useMemo(() => getKyivMinutesNow(), [nowTick]);

  useEffect(() => {
    if (dParam) setSearchDate(dParam);
  }, [dParam]);

  useEffect(() => {
    if (!hParam) return;
    const n = normalizeTimeInput(hParam);
    if (n) setSearchTime(n);
  }, [hParam]);

  const routes = useMemo(() => (data ? buildRoutesFromData(data) : []), [data]);
  const { stopsByRoute, variantsByRoute } = routeChainSources(data);
  const stopsCatalog = useMemo(() => getStopsCatalog(data), [data]);
  const stops = useMemo(
    () => buildSortedStopIds(routes, stopsByRoute, stopsCatalog, variantsByRoute),
    [routes, stopsByRoute, stopsCatalog, variantsByRoute]
  );

  /** «Маячок»: поїздка з GPS телефона — кнопки бачать лише ті, кому сервер дозволив (ride/RideEntry.tsx) */
  const rideEntry = useRideEntry(profile.cityCode);
  const rideStopName = useCallback((id: string) => displayNameForStopKey(id, stopsCatalog), [stopsCatalog]);
  const rideLineStops = useCallback(
    (routeId: string, line: NonNullable<RideView['line']>) => {
      const variant = line.variantId ? variantsByRoute?.[routeId]?.find((v) => v.id === line.variantId) : undefined;
      const ids = variant ? variantChain(variant, { markersOnly: true }) : routeStopChain(stopsByRoute, routeId, line.direction, { markersOnly: true });
      return ids.map((id) => ({ id, name: displayNameForStopKey(id, stopsCatalog) }));
    },
    [stopsByRoute, variantsByRoute, stopsCatalog]
  );

  /** Координати лише зупинок зі списку табло — щоб «Поруч зі мною» завжди відкривало табло зупинки */
  const boardStopsCoords = useMemo(() => {
    const src = viewModel?.coords.stops;
    if (!src) return null;
    const out: Record<string, [number, number]> = {};
    for (const id of stops) if (src[id]) out[id] = src[id];
    return out;
  }, [viewModel, stops]);
  const {
    geoLoading,
    geoError,
    nearestStops,
    findNearest,
    clear: clearNearestStops,
  } = useNearestStops(boardStopsCoords, { page: 'board' });

  const decodedSlug = stopSlug ? decodeURIComponent(stopSlug) : '';
  const matchedStopId = useMemo(() => {
    if (!decodedSlug || !stops.length) return '';
    const id = resolveStopIdInList(decodedSlug, stops, stopsCatalog);
    return id && stops.includes(id) ? id : '';
  }, [decodedSlug, stops, stopsCatalog]);

  /** Старий id злитої/видаленої зупинки з `meta.stopRedirects` → чинна (Navigate replace нижче) */
  const redirectedStopId = useMemo(
    () => (decodedSlug && !matchedStopId && dataset ? stopRedirectTarget(dataset.meta, decodedSlug, stops) : null),
    [decodedSlug, matchedStopId, dataset, stops]
  );

  /** Обрана зупинка — це зупинка з URL (джерело істини); порожній slug → табло без зупинки. */
  const selectedStop = matchedStopId;
  /** Вузол схеми, якому належить обрана зупинка (вузол = кілька фізичних зупинок), або null */
  const schemeNode = useMemo(() => schemeNodeForStop(selectedStop, scheme), [selectedStop, scheme]);
  /** Лінії схеми через обрану зупинку (через весь вузол, якщо вона його частина) — для міні-схеми під табло */
  const schemeRouteIds = useMemo(() => {
    if (!dataset || !selectedStop) return [];
    return schemeNode ? routesAtNode(dataset, schemeNode, scheme) : routesAtStop(dataset, selectedStop, scheme);
  }, [dataset, selectedStop, schemeNode, scheme]);
  /** Назва вузла і назви його зупинок (лише ті, що є в датасеті) — для підпису під міні-схемою */
  const schemeNodeInfo = useMemo(
    () =>
      schemeNode && dataset
        ? { name: schemeNode.name, size: schemeNode.stopIds.length, stops: stopsOfNode(dataset, schemeNode, scheme).map((s) => s.name) }
        : null,
    [schemeNode, dataset, scheme]
  );
  const stopInputResolved = stopInput ? resolveStopIdInList(stopInput, stops, stopsCatalog) : '';
  /** У полі є текст, що не відповідає жодній зупинці (людина ще друкує) */
  const stopInputUnresolved = stopInput != null && stopInput !== '' && !stopInputResolved;

  useEffect(() => {
    setShowFullDay(false);
    setStopInput(null);
  }, [matchedStopId]);

  const referenceMins = useMemo(() => parseClockToMins(searchTime), [searchTime]);

  /** Зсув обраної дати поїздки від «сьогодні» за календарем Києва (для відліку та текстів). */
  const travelDayOffsetDays = useMemo(() => searchDateKyivOffsetDays(searchDate), [searchDate]);

  /**
   * Лише для **день поїздки = сьогодні (Київ)** і не «весь день»: база = max(зараз у Києві, орієнтовний час).
   * Для майбутнього дня відлік = зміщення по датах + час відправлення − зараз у Києві.
   */
  const countdownBaselineMins = useMemo(() => {
    if (travelDayOffsetDays !== 0 || showFullDay) return kyivNowMins;
    return Math.max(kyivNowMins, referenceMins);
  }, [travelDayOffsetDays, showFullDay, kyivNowMins, referenceMins]);


  /** Тип дня обраної дати: рейси лише по буднях / лише у вихідні в інший день на табло не потрапляють */
  const serviceDay = useMemo(() => {
    const d = parseDateUrl(searchDate);
    return d ? serviceDayForDate(d) : undefined;
  }, [searchDate]);

  const scheduledDepartures = useMemo(() => {
    if (!selectedStop || !stopsByRoute) return [];
    return buildStopDepartures(selectedStop, routes, stopsByRoute, stopsCatalog, variantsByRoute, serviceDay);
  }, [selectedStop, routes, stopsByRoute, stopsCatalog, variantsByRoute, serviceDay]);

  /**
   * Живе табло (live/transportLive.ts): позначки пасажирів зсувають час саме свого рейсу на цій зупинці й далі за
   * маршрутом. Лише на сьогодні; порядок і фільтр «з обраного часу» — за показаним часом, тож рейс, що за графіком
   * «вже вирушив», а насправді запізнюється, лишається на табло.
   */
  const liveToday = travelDayOffsetDays === 0 && !isPrerendering() && Boolean(selectedStop);
  const live = useTransportLive(siteTransportCity(), liveToday);
  const departures = useMemo(() => {
    const serviceDate = getKyivDateString();
    const nowMs = Date.now();
    const rows = scheduledDepartures.map((r) => {
      const scheduledMins = roundedDepartureMins(r.departureMins);
      const opts = { tripId: r.tripId, serviceDate, stopId: selectedStop, scheduledMins, nowMs };
      const at: LiveAt | null = live ? liveAt(live, opts) : null;
      const warning: LiveWarningAt | null = live ? liveWarningAt(live, opts) : null;
      return { ...r, live: at, warning, shownMins: at ? at.shownMins : scheduledMins };
    });
    return live ? [...rows].sort((a, b) => a.shownMins - b.shownMins) : rows;
    // nowTick — щохвилини оновити «N хв тому»
  }, [scheduledDepartures, live, selectedStop, nowTick]);

  /** Усі маршрути з відправленнями на зупинці за день — чіпи-фільтри під заголовком */
  const lineIdsAtStop = useMemo(
    () => [...new Set(departures.map((r) => r.routeId))].sort(compareLineIds),
    [departures, compareLineIds]
  );
  /** Фільтр за лінією з `?line=` (лише коли така лінія справді проходить через зупинку) */
  const lineFilter = lineIdsAtStop.includes(lineParam) ? lineParam : '';

  const selectedStopTitle = useMemo(
    () => (selectedStop ? displayNameForStopKey(selectedStop, stopsCatalog) : ''),
    [selectedStop, stopsCatalog]
  );

  /**
   * Статична стаття про зупинку без ненадійних (прихованих) маршрутів у чипах/описі. Стаття без власного списку
   * маршрутів (згенерована з джерел — Коростень) показує маршрути з відправленнями за день.
   */
  const stopArticle = useMemo(() => {
    const found = getStopArticle(selectedStop);
    const article = found && !found.routeIds && lineIdsAtStop.length ? { ...found, routeIds: lineIdsAtStop } : found;
    if (!article?.routeIds?.length || !dataset) return article;
    const hidden = hiddenTransportRouteIds(dataset);
    if (hidden.size === 0) return article;
    return { ...article, routeIds: article.routeIds.filter((r) => !hidden.has(r)) };
  }, [selectedStop, dataset, lineIdsAtStop]);

  const stopSeo = useMemo(() => {
    if (selectedStop && selectedStopTitle) {
      const routeIds = [
        ...new Set(scheduledDepartures.map((d) => d.routeId)),
      ].sort((a, b) => Number(a) - Number(b) || String(a).localeCompare(String(b)));
      const sample = scheduledDepartures
        .slice()
        .sort((a, b) => a.departureMins - b.departureMins)
        .slice(0, 8)
        .map((d) => `${formatMinsClock(Math.round(d.departureMins))} №${routeNo(d.routeId)}`);
      const faq = [
        stopRoutesFaq(selectedStopTitle, routeIds.map(routeNo), selectedStop, copyCity),
        {
          q: `О котрій найближчі рейси з «${selectedStopTitle}»?`,
          a: sample.length
            ? `Приклади з розкладу: ${sample.join('; ')}. Повний список — на сторінці табло.`
            : 'Оберіть дату й час на сторінці табло, щоб побачити відправлення.',
        },
        ...hubFaq.slice(1),
      ];
      // Тексти — з номерами для показу («11/1»), а не з id
      const description = stopArticle
        ? stopArticlePlainText({ ...stopArticle, routeIds: stopArticle.routeIds?.map(routeNo) }, copyCity)
        : stopFallbackDescription(selectedStopTitle, routeIds.map(routeNo), copyCity);
      return {
        title: stopPageTitle(selectedStopTitle, copyCity),
        canonicalUrl: `${profile.siteUrl}/transport/stop/${encodeURIComponent(selectedStop)}`,
        description,
        jsonLdId: `transport-stop-jsonld-${selectedStop}`,
        jsonLd: {
          '@context': 'https://schema.org',
          '@graph': [
            {
              '@type': 'BreadcrumbList',
              itemListElement: [
                {
                  '@type': 'ListItem',
                  position: 1,
                  name: `Транспорт ${profile.nameGenitive}`,
                  item: `${profile.siteUrl}/transport`,
                },
                {
                  '@type': 'ListItem',
                  position: 2,
                  name: selectedStopTitle,
                  item: `${profile.siteUrl}/transport/stop/${encodeURIComponent(selectedStop)}`,
                },
              ],
            },
            {
              '@type': 'FAQPage',
              mainEntity: faq.map((item) => ({
                '@type': 'Question',
                name: item.q,
                acceptedAnswer: { '@type': 'Answer', text: item.a },
              })),
            },
            ...(scheduledDepartures.length
              ? [
                  {
                    '@type': 'ItemList',
                    name: `Відправлення зі зупинки ${selectedStopTitle}`,
                    numberOfItems: Math.min(scheduledDepartures.length, 40),
                    itemListElement: scheduledDepartures
                      .slice()
                      .sort((a, b) => a.departureMins - b.departureMins)
                      .slice(0, 40)
                      .map((d, i) => ({
                        '@type': 'ListItem',
                        position: i + 1,
                        name: `${formatMinsClock(Math.round(d.departureMins))} · №${routeNo(d.routeId)} → ${d.destination}`,
                      })),
                  },
                ]
              : []),
          ],
        },
      };
    }

    return {
      title: `Табло зупинок ${profile.nameGenitive} — розклад відправлень | ${profile.domain}`,
      canonicalUrl: `${profile.siteUrl}/transport/stop`,
      description: `Розклад з будь-якої зупинки міського транспорту ${profile.nameGenitive}: наступні маршрутки в усіх напрямках. Оберіть зупинку на ${profile.domain}/transport/stop.`,
      jsonLdId: 'transport-stop-hub-jsonld',
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: hubFaq.map((item) => ({
          '@type': 'Question',
          name: item.q,
          acceptedAnswer: { '@type': 'Answer', text: item.a },
        })),
      },
    };
  }, [selectedStop, selectedStopTitle, scheduledDepartures, stopArticle, profile, copyCity, hubFaq]);

  usePageSeo(stopSeo);

  /** За замовчуванням — лише рейси з обраного часу або пізніше (як «наступні відправлення»). */
  const visibleDepartures = useMemo(() => {
    const byLine = lineFilter ? departures.filter((r) => r.routeId === lineFilter) : departures;
    if (!byLine.length || showFullDay) return byLine;
    return byLine.filter((r) => r.shownMins >= referenceMins);
  }, [departures, lineFilter, showFullDay, referenceMins]);

  /**
   * «Маячок», фаза 5: рейси поза графіком за GPS пасажирів, що ще під'їдуть сюди, — окремі картки серед рейсів за
   * часом. Той самий фільтр маршруту й «з обраного часу», що й у рейсів розкладу.
   */
  const extraDepartures = useMemo((): LiveExtraAt[] => {
    if (!live || !selectedStop) return [];
    return liveExtrasAt(live, { stopId: selectedStop, nowMs: Date.now() })
      .filter((x) => !lineFilter || x.routeId === lineFilter)
      .filter((x) => showFullDay || x.shownMins >= referenceMins)
      .sort((a, b) => a.shownMins - b.shownMins);
    // nowTick — щохвилини оновити «N хв тому»
  }, [live, selectedStop, lineFilter, showFullDay, referenceMins, nowTick]);

  /** Пояснення під картками: на табло є час від GPS пасажирів */
  const showRiderAbout = hasRiderData(visibleDepartures, extraDepartures);
  const showVehicleAbout = hasVehicleData(visibleDepartures);

  /** Підсвітка: у режимі «з часу» — перший рядок; у «весь день» — перший ≥ часу. */
  const highlightIndex = useMemo(() => {
    if (!visibleDepartures.length) return -1;
    if (!showFullDay) return 0;
    const idx = visibleDepartures.findIndex((r) => r.shownMins >= referenceMins);
    return idx >= 0 ? idx : -1;
  }, [visibleDepartures, showFullDay, referenceMins]);

  /**
   * «Маячок»: де стоїть блок «Сідаєте в автобус?». Поки жодна картка не має кнопки «Я їду цим» (до рейсу ще далеко),
   * він під найближчими рейсами — інакше людина з доступом не бачить «Маячка» взагалі; далі — під усіма картками.
   */
  const ridesHere = rideEntry.allowed && travelDayOffsetDays === 0;
  const rideOtherAfterIndex = useMemo(() => {
    if (!ridesHere) return null;
    return rideOtherSlotIndex({
      anyInWindow: visibleDepartures.some((r) => inRideWindow(roundedDepartureMins(r.departureMins), kyivNowMins)),
      count: visibleDepartures.length,
      firstUpcoming: highlightIndex,
      after: PROMO_AFTER_CARDS,
    });
  }, [ridesHere, visibleDepartures, kyivNowMins, highlightIndex]);

  const syncUrl = (stop: string, date: string, time: string, line = '') => {
    const params = new URLSearchParams();
    if (date) params.set('d', date.trim());
    const hNorm = normalizeTimeInput(time);
    if (hNorm) params.set('h', hNorm);
    if (line) params.set('line', line);
    const search = params.toString() ? `?${params.toString()}` : '';
    const pathname = stop ? `/transport/stop/${encodeURIComponent(stop)}` : '/transport/stop';
    navigate({ pathname, search }, { replace: true });
  };

  const handleStopChange = (v: string) => {
    const id = v ? resolveStopIdInList(v, stops, stopsCatalog) : '';
    if (id && stops.includes(id)) {
      // Вибір зі списку → URL (а з нього — заголовок, розклад, SEO)
      setStopInput(null);
      if (id !== selectedStop) syncUrl(id, searchDate, searchTime);
      return;
    }
    setStopInput(v);
  };

  /** Лише кнопка «×»: табло без зупинки; стирання тексту клавіатурою нічого не навігує */
  const handleStopClear = () => {
    setStopInput(null);
    syncUrl('', searchDate, searchTime);
  };

  /**
   * Дата/час застосовуються одразу, без «Застосувати» (як у планувальнику): URL — replace з
   * невеликим debounce, щоб набір часу не спамив навігацією.
   */
  const dateTimeSyncTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (dateTimeSyncTimer.current) window.clearTimeout(dateTimeSyncTimer.current);
    },
    []
  );
  const handleDateTimeChange = ({ date, time }: { date: string; time: string }) => {
    const t = normalizeTimeInput(time) || time;
    setShowFullDay(false);
    setSearchDate(date);
    setSearchTime(t);
    if (dateTimeSyncTimer.current) window.clearTimeout(dateTimeSyncTimer.current);
    if (!parseDateUrl(date) || !normalizeTimeInput(t)) return;
    dateTimeSyncTimer.current = window.setTimeout(() => syncUrl(selectedStop, date, t, lineFilter), 300);
  };

  /** Чіп лінії під заголовком: фільтр карток, стан у `?line=` (повторний тап знімає) */
  const toggleLine = (id: string) => {
    const on = lineFilter !== id;
    gaTrackEvent('transport_line_filter', { stop: selectedStop, line: id, on });
    syncUrl(selectedStop, searchDate, searchTime, on ? id : '');
  };

  /** Зупинка з геолокації або з маркера на карті → табло цієї зупинки */
  const openStopBoard = (id: string) => {
    clearNearestStops();
    setStopInput(null);
    if (id !== selectedStop) syncUrl(id, searchDate, searchTime);
  };

  const mapCoordsData = useMemo(
    () => (viewModel ? { center: viewModel.coords.center, stops: viewModel.coords.stops } : null),
    [viewModel]
  );
  /** Полілінії всіх перевірених маршрутів у кольорах схеми — огляд міста на карті табло */
  const overviewLines = useMemo(
    () => {
      const byRoute = viewModel?.data.supplement?.stops?.stops_by_route;
      return viewModel ? buildRouteLines(viewModel.coords.stops, byRoute, verifiedRouteIds(Object.keys(byRoute ?? {}))) : [];
    },
    [viewModel]
  );

  const fareAmount =
    typeof data?.supplement?.fare?.amount === 'number' ? data.supplement.fare.amount : null;

  /** Підзаголовок секції відправлень: дата, проїзд, режим («з HH:MM» або «весь день») */
  const boardMeta = [
    'Відправлення',
    parseDateUrl(searchDate) ? searchDate : '',
    fareAmount != null ? `проїзд ${fareAmount} ₴` : '',
    showFullDay ? 'весь день' : `з ${searchTime}`,
  ]
    .filter(Boolean)
    .join(' · ');

  if (loading) {
    return (
      <div className="lt-page lt-layout">
        <div className="lt-container">
          <p className="lt-loading">Завантаження...</p>
        </div>
      </div>
    );
  }

  // Помилка мережі з копією на руках — табло працює, про неї каже TransportStatusBar
  if (!data) {
    return (
      <div className="lt-page lt-layout">
        <div className="lt-container">
          <div className="lt-error">
            <p>{error || 'Дані не завантажені'}</p>
            <button type="button" className="lt-print-btn lt-error-retry" onClick={() => void reload()}>
              Спробувати ще раз
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (redirectedStopId) {
    const search = searchParams.toString();
    return <Navigate to={`/transport/stop/${encodeURIComponent(redirectedStopId)}${search ? `?${search}` : ''}`} replace />;
  }

  /** Відлік до показаного часу — лише сьогодні за Києвом, як на картках планувальника */
  const waitOf = (shownMins: number): { label: string; mod: string } => {
    if (travelDayOffsetDays !== 0) return { label: 'відправлення', mod: '' };
    let deltaMins = shownMins - countdownBaselineMins;
    if (deltaMins < 0 && countdownBaselineMins >= 22 * 60 && shownMins < 4 * 60) deltaMins += 24 * 60;
    if (deltaMins > 0) return { label: `через ${formatWaitMins(deltaMins)}`, mod: 'lt-board-card__wait--soon' };
    if (deltaMins === 0) return { label: 'зараз', mod: 'lt-board-card__wait--now' };
    return { label: 'вже вирушив', mod: '' };
  };

  /**
   * Картка рейсу поза графіком («Маячок», фаза 5): «≈» перед часом, без закресленого графіка, без «⋯» (у розкладі цього
   * рейсу немає — позначати нічого). Веде на сторінку маршруту з цією зупинкою й напрямком.
   */
  const renderExtra = (x: LiveExtraAt) => {
    const clock = formatMinsClock(x.shownMins);
    const dest = x.toStopId ? displayNameForStopKey(x.toStopId, stopsCatalog) : '';
    const wait = waitOf(x.shownMins);
    const text = liveExtraText(x);
    const qs = new URLSearchParams({ stop: selectedStop, dir: x.direction });
    if (searchDate) qs.set('d', searchDate);
    return (
      <li key={`extra-${x.id}`}>
        <Link
          className="lt-board-card lt-board-card--extra"
          to={`/transport/route/${x.routeId}?${qs.toString()}`}
          aria-label={[`Маршрут ${routeNo(x.routeId)}`, `поза графіком, очікується приблизно о ${clock}`, dest, text].filter(Boolean).join(', ')}
          onClick={() => gaTrackEvent('transport_board_card_click', { route_id: x.routeId, dir: x.direction, extra: true })}
        >
          <div className="lt-board-card__time" aria-hidden>
            <span className="lt-board-card__clock">≈ {clock}</span>
            <span className={`lt-board-card__wait ${wait.mod}`}>{wait.label}</span>
          </div>
          <div className="lt-board-card__body">
            <span className={`lt-board-card__route-num ${isVerifiedRoute(x.routeId) ? 'lt-board-card__route-num--verified' : ''}`} style={routeColorStyle(x.routeId)}>
              №{routeNo(x.routeId)}
            </span>
            {dest ? (
              <span className="lt-board-card__destination">
                <span aria-hidden>→ </span>
                {dest}
              </span>
            ) : null}
            <span className={`lt-board-card__live lt-board-card__live--extra ${x.stale ? 'lt-board-card__live--stale' : ''}`}>
              <span className={`lt-live-dot ${x.stale ? 'lt-live-dot--stale' : ''}`} aria-hidden />
              {text}
            </span>
          </div>
        </Link>
      </li>
    );
  };

  /**
   * Пояснення-запрошення під картками, коли на табло є час від GPS пасажирів: звідки цей час і як зробити так само.
   * Тим, кому сервер дозволив поїздки, — «⋯ → Я їду цим»; решті — «залиште номер», лише коли участь відкрито всім.
   */
  const riderInvite = rideEntry.allowed
    ? ' Їдете автобусом? Натисніть «⋯» на його картці → «Я їду цим».'
    : live?.ridesOpen && !hasLeftPhone()
      ? ' Хочете так само? Залиште номер на табло — і зможете вмикати «Маячок» у своєму автобусі.'
      : '';
  const riderAbout = (
    <p className="lt-live-about">
      <span className="lt-live-dot" aria-hidden />
      <span>
        Час із позначкою «за GPS» уточнює пасажир із «Маячком» у цьому автобусі.{riderInvite}
      </span>
    </p>
  );
  /** Пояснення під картками, коли на табло є час із трекерів автобусів: звідки він (CC BY — з назвою джерела) і чому далі менший */
  const vehicleAbout = <VehicleLiveAbout source={profile.liveSource} />;

  return (
    <div className="lt-page lt-layout lt-page--stop-board">
      <div className="lt-container lt-split-layout">
        <div className="lt-panel">
          <header className="lt-header">
            <h1 className="lt-title">
              {selectedStopTitle ? `Зупинка «${selectedStopTitle}»` : 'Табло зупинок'}
            </h1>
            <p className="lt-subtitle">
              {selectedStopTitle ? `${profile.name} · розклад відправлень` : `${profile.name} · місцевий транспорт`}
            </p>
            {selectedStop && lineIdsAtStop.length > 0 && (
              <div className="lt-line-chips" role="group" aria-label="Маршрути через зупинку">
                {lineIdsAtStop.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="lt-chip lt-line-chip"
                    style={routeColorStyle(id)}
                    aria-pressed={lineFilter === id}
                    onClick={() => toggleLine(id)}
                    title={lineFilter === id ? 'Показати всі маршрути' : `Лише маршрут №${routeNo(id)}`}
                  >
                    №{routeNo(id)}
                  </button>
                ))}
              </div>
            )}
          </header>

          <LocalTransportSubNav searchDate={searchDate} searchTime={searchTime} fromStopId={selectedStop || undefined} />
          <TransportStatusBar online={online} source={source} dataAsOf={dataAsOf} error={error} onRetry={() => void reload()} />

          <div className="lt-search lt-stop-board-search">
            <div className="lt-from-to-block">
              <div className="lt-from-to-row lt-stop-board-row">
                <div className="lt-from-to-cell lt-from-to-cell--from">
                  <label className="lt-from-to-label lt-from-to-label--with-icon" htmlFor="lt-stop-board-stop">
                    <span className="lt-from-to-dot lt-from-to-dot--from" aria-hidden /> Зупинка
                  </label>
                  <Combobox
                    id="lt-stop-board-stop"
                    label=""
                    options={[
                      { value: '', label: '— Оберіть зупинку —' },
                      ...stops.map((s: string) => ({ value: s, label: displayNameForStopKey(s, stopsCatalog) })),
                    ]}
                    value={stopInput ?? selectedStop}
                    onChange={handleStopChange}
                    onClear={handleStopClear}
                    placeholder={profile.legacyStopNames[0] ? `Наприклад ${profile.legacyStopNames[0]}` : stops[0] ? `Наприклад ${displayNameForStopKey(stops[0], stopsCatalog)}` : 'Назва зупинки'}
                    emptyMessage="Зупинок не знайдено"
                    clearable
                  />
                  {stopInputUnresolved && (
                    <p className="lt-routes-hint lt-routes-hint--inline" role="status">
                      Оберіть зупинку зі списку.
                    </p>
                  )}
                </div>
              </div>
              <div className="lt-search-chips">
                <DateTimeControls
                  idPrefix="lt-board"
                  page="board"
                  date={searchDate}
                  time={searchTime}
                  onChange={handleDateTimeChange}
                  timeTrailing={
                    <>
                      <button
                        type="button"
                        className="lt-chip"
                        aria-pressed={showFullDay}
                        disabled={!selectedStop}
                        onClick={() => {
                          gaTrackEvent('transport_full_day', { stop: selectedStop, on: !showFullDay });
                          setShowFullDay(!showFullDay);
                        }}
                        title="Усі відправлення з 00:00, а не лише з обраного часу"
                      >
                        Весь день
                      </button>
                      <button
                        type="button"
                        className="lt-chip"
                        onClick={findNearest}
                        disabled={geoLoading}
                        aria-busy={geoLoading}
                        aria-label="Знайти найближчі зупинки за геолокацією"
                        title="Найближчі зупинки за вашою геолокацією"
                      >
                        {geoLoading ? 'Шукаємо…' : 'Поруч зі мною'}
                      </button>
                    </>
                  }
                />
              </div>
                {/* Live-region завжди в DOM: скрінрідер озвучує помилку геолокації */}
                <p className="lt-geo-error" role="status" aria-live="polite">
                  {geoError}
                </p>
                {nearestStops && nearestStops.length > 0 && (
                  <div className="lt-geo-results" aria-live="polite">
                    <div className="lt-nearest">
                      <p className="lt-nearest-title">Найближчі зупинки:</p>
                      <ul className="lt-nearest-list">
                        {nearestStops.map(({ name, distance }) => (
                          <li key={name} className="lt-nearest-item-row">
                            <button type="button" className="lt-nearest-item" onClick={() => {
                                gaTrackEvent('transport_nearest_pick', { page: 'board', stop: name, distance_m: Math.round(distance) });
                                openStopBoard(name);
                              }}>
                              {displayNameForStopKey(name, stopsCatalog)} — {formatDistance(distance)}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}
            </div>
          </div>

          {!selectedStop ? (
            <p className="lt-empty lt-stop-board-empty">Оберіть зупинку, щоб побачити розклад відправлень.</p>
          ) : departures.length === 0 ? (
            <p className="lt-empty">Для цієї зупинки немає розкладу в даних.</p>
          ) : visibleDepartures.length === 0 && !showFullDay ? (
            <section className="lt-stop-board" aria-label="Відправлення">
              <p className="lt-stop-board-meta">{boardMeta}</p>
              <p className="lt-stop-board-none">
                Після {searchTime} на цій зупинці{lineFilter ? ` маршрут №${routeNo(lineFilter)}` : ''} в розкладі немає відправлень.
              </p>
              <button type="button" className="lt-btn lt-stop-board-show-all" onClick={() => {
                  gaTrackEvent('transport_full_day', { stop: selectedStop, on: true });
                  setShowFullDay(true);
                }}>
                Показати весь день
              </button>
              {extraDepartures.length ? <ul className="lt-board-cards">{extraDepartures.map(renderExtra)}</ul> : null}
              {showRiderAbout ? riderAbout : null}
              {ridesHere ? (
                <RideOtherBus routeIds={lineIdsAtStop} onPick={(routeId) => rideEntry.start({ routeId, stopId: selectedStop }, 'other')} />
              ) : null}
              {/* рейсів на сьогодні вже нема, а людина на табло є — слот акцій і тут */}
              <BoardPromoSlot as="div" stopId={selectedStop} city={profile.cityCode} />
            </section>
          ) : (
            <section className="lt-stop-board" aria-label="Відправлення">
              <p className="lt-stop-board-meta">{boardMeta}</p>
              {travelDayOffsetDays === 0 && !isPrerendering() && isReportableStopId(selectedStop) ? (
                <p className="lt-arrival-tip">Автобус приїхав не за розкладом або не приїхав? Натисніть «⋯» на картці — позначимо факт.</p>
              ) : null}
              <ul className="lt-board-cards">
                {visibleDepartures.map((row, i) => {
                  const promoAfterIndex = Math.min(PROMO_AFTER_CARDS, visibleDepartures.length) - 1;
                  const isNext = highlightIndex >= 0 && i === highlightIndex;
                  const depMins = roundedDepartureMins(row.departureMins);
                  const depClock = formatMinsClock(depMins);
                  const shownClock = formatMinsClock(row.shownMins);
                  const moved = row.live !== null && row.live.state !== 'passed' && row.shownMins !== depMins;
                  // GPS «Маячка» вже не свіжий: час той самий, але звичайним кольором і з порожньою крапкою
                  const liveMod = row.live ? (row.live.stale ? 'stale' : row.live.state) : '';
                  const qs = new URLSearchParams();
                  qs.set('stop', selectedStop);
                  qs.set('dir', row.direction);
                  qs.set('time', depClock);
                  if (searchDate) qs.set('d', searchDate);
                  qs.set('h', depClock);
                  const toRoute = `/transport/route/${row.routeId}?${qs.toString()}`;
                  // Відлік лише для сьогоднішньої дати (за Києвом), як на картках планувальника
                  const { label: waitLabel, mod: waitMod } =
                    row.live?.state === 'passed' ? { label: passedText(shownClock, row.live.source), mod: '' } : waitOf(row.shownMins);
                  // рядок для aria-label: час проїзду за трекером — словами «приблизно»
                  const liveLine = row.live
                    ? `${row.live.state === 'passed' ? passedText(shownClock, row.live.source, true) : liveStateText(row.live)} · ${liveSourceText(row.live)}`
                    : '';
                  const warningLine = row.warning ? `⚠ ${liveWarningText(row.warning, displayNameForStopKey(row.warning.stopId, stopsCatalog))}` : '';
                  const canRide = rideEntry.allowed && travelDayOffsetDays === 0 && inRideWindow(depMins, kyivNowMins);
                  const rideTarget: RideTarget = { routeId: row.routeId, tripId: row.tripId, stopId: selectedStop, destination: row.destination };
                  const canAct = travelDayOffsetDays === 0 && !isPrerendering() && isReportableStopId(selectedStop);
                  const openActions = (via: 'button' | 'hold') => {
                    gaTrackEvent('transport_arrival_open', { route_id: row.routeId, source: 'board', via });
                    setArrivalRide(canRide ? rideTarget : null);
                    setArrivalTarget({
                      routeId: row.routeId,
                      tripId: row.tripId,
                      direction: row.direction,
                      stopId: selectedStop,
                      scheduledTime: depClock,
                      stopName: selectedStopTitle,
                      destination: row.destination,
                      source: 'board',
                    });
                  };
                  const aria = [
                    `Маршрут ${routeNo(row.routeId)}`,
                    moved ? `за розкладом ${depClock}, очікується ${shownClock}` : `відправлення ${depClock}`,
                    row.destination,
                    liveLine,
                    warningLine,
                  ]
                    .filter(Boolean)
                    .join(', ');
                  return (
                    <React.Fragment key={`${row.tripId}-${depMins}-${i}`}>
                    {extraDepartures
                      .filter((x) => x.shownMins <= row.shownMins && (i === 0 || x.shownMins > visibleDepartures[i - 1].shownMins))
                      .map(renderExtra)}
                    <li>
                      <Link
                        className={`lt-board-card lt-long-press ${isNext ? 'lt-board-card--next' : ''}`}
                        to={toRoute}
                        aria-label={aria}
                        onClick={() => gaTrackEvent('transport_board_card_click', { route_id: row.routeId, dir: row.direction })}
                        {...(isReportableStopId(selectedStop) ? longPress(() => openActions('hold')) : {})}
                      >
                        <div className="lt-board-card__time" aria-hidden>
                          <span className={`lt-board-card__clock ${moved && !row.live?.stale ? `lt-board-card__clock--${row.live?.state}` : ''}`}>
                            {row.live?.state === 'passed' ? depClock : shownClock}
                            {moved ? <s className="lt-board-card__sched">{depClock}</s> : null}
                          </span>
                          <span className={`lt-board-card__wait ${waitMod}`}>{waitLabel}</span>
                        </div>
                        <div className="lt-board-card__body">
                          <span
                            className={`lt-board-card__route-num ${isVerifiedRoute(row.routeId) ? 'lt-board-card__route-num--verified' : ''}`}
                            style={routeColorStyle(row.routeId)}
                          >
                            №{routeNo(row.routeId)}
                          </span>
                          <span className="lt-board-card__destination">
                            <span aria-hidden>→ </span>
                            {row.destination}
                          </span>
                          {row.live ? (
                            <span className={`lt-board-card__live lt-board-card__live--${liveMod}`}>
                              <span className={`lt-live-dot ${row.live.stale ? 'lt-live-dot--stale' : ''}`} aria-hidden />
                              {row.live.state === 'passed' ? liveSourceText(row.live) : liveLine}
                            </span>
                          ) : null}
                          {warningLine ? <span className="lt-board-card__warn">{warningLine}</span> : null}
                        </div>
                      </Link>
                      {canAct ? (
                        <button
                          type="button"
                          className="lt-board-card__more"
                          aria-haspopup="dialog"
                          aria-label={`Дії з рейсом №${routeNo(row.routeId)} о ${depClock}: ${canRide ? 'я їду цим, ' : ''}автобус тут, автобуса не було`}
                          onClick={() => openActions('button')}
                        >
                          <span aria-hidden>⋯</span>
                        </button>
                      ) : null}
                      {canRide ? <RideCardButton routeId={row.routeId} onClick={() => rideEntry.start(rideTarget, 'card')} /> : null}
                    </li>
                    {/* Слот акцій: під найближчими відправленнями, не над ними (promo/BoardPromoSlot.tsx) */}
                    {i === promoAfterIndex ? <BoardPromoSlot stopId={selectedStop} city={profile.cityCode} /> : null}
                    {/* «Маячок», поки кнопки нема на жодній картці: під найближчими рейсами, а не під усім днем */}
                    {i === rideOtherAfterIndex ? (
                      <RideOtherBus as="li" soon routeIds={lineIdsAtStop} onPick={(routeId) => rideEntry.start({ routeId, stopId: selectedStop }, 'other')} />
                    ) : null}
                    </React.Fragment>
                  );
                })}
                {extraDepartures.filter((x) => !visibleDepartures.length || x.shownMins > visibleDepartures[visibleDepartures.length - 1].shownMins).map(renderExtra)}
              </ul>
              {showVehicleAbout ? vehicleAbout : null}
              {showRiderAbout ? riderAbout : null}
              {ridesHere && rideOtherAfterIndex === null ? (
                <RideOtherBus routeIds={lineIdsAtStop} onPick={(routeId) => rideEntry.start({ routeId, stopId: selectedStop }, 'other')} />
              ) : null}
              {rideEntry.note ? <p className="lt-ride-note">{rideEntry.note}</p> : null}
              <ArrivalReportSheet
                target={arrivalTarget}
                isToday={travelDayOffsetDays === 0}
                onClose={closeArrival}
                onRide={
                  arrivalRide
                    ? () => {
                        const ride = arrivalRide;
                        closeArrival();
                        rideEntry.start(ride, 'sheet');
                      }
                    : null
                }
              />
            </section>
          )}

          {scheme && selectedStop && (schemeRouteIds.length > 0 || schemeNode) && (
            <LocalTransportSchemeMini
              scheme={scheme}
              source="board"
              routeIds={schemeRouteIds}
              stopIds={schemeNode ? [schemeNode.id] : []}
              href={buildSchemeUrl({ stop: selectedStop, date: searchDate, time: searchTime })}
              label={`Відкрити схему маршрутів: зупинка «${selectedStopTitle}»`}
              note={schemeMiniNote(schemeNodeInfo, schemeRouteIds)}
            />
          )}

          {stopArticle ? (
            <section className="lt-stop-article" aria-labelledby="lt-stop-article-h">
              <h2 id="lt-stop-article-h" className="lt-aeo-title">
                Про зупинку
              </h2>
              {stopArticle.place ? (
                <div className="lt-stop-article-body">
                  <p className="lt-stop-article-p">
                    Зупинка <strong className="lt-stop-article-name">«{stopArticle.name}»</strong> у {profile.nameLocative} —{' '}
                    {stopArticle.place}.
                  </p>
                  {stopArticle.routeIds && stopArticle.routeIds.length > 0 ? (
                    <div className="lt-stop-article-routes">
                      <span className="lt-stop-article-routes-label">Маршрути:</span>
                      <ul className="lt-stop-article-route-list">
                        {stopArticle.routeIds.map((r) => (
                          <li key={r}>
                            <Link
                              className="lt-stop-article-route"
                              style={routeColorStyle(r)}
                              to={`/transport/route/${encodeURIComponent(r)}`}
                            >
                              №{routeNo(r)}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {stopArticle.coords ? (
                    <p className="lt-stop-article-p lt-stop-article-coords">
                      <span className="lt-stop-article-coords-label">Координати</span>
                      <code className="lt-stop-article-coords-value">
                        {stopArticle.coords[0].toFixed(5)}, {stopArticle.coords[1].toFixed(5)}
                      </code>
                      <a
                        className="lt-stop-article-coords-map"
                        href={`https://www.openstreetmap.org/?mlat=${stopArticle.coords[0]}&mlon=${stopArticle.coords[1]}#map=17/${stopArticle.coords[0]}/${stopArticle.coords[1]}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        на карті
                      </a>
                    </p>
                  ) : null}
                </div>
              ) : stopArticle.lead ? (
                <p className="lt-stop-article-lead">{stopArticle.lead}</p>
              ) : null}
              {stopArticle.tips && stopArticle.tips.length > 0 ? (
                <ul className="lt-stop-article-tips">
                  {stopArticle.tips.map((tip) => (
                    <li key={tip}>{tip}</li>
                  ))}
                </ul>
              ) : null}
              {relatedPagesForStop(selectedStop).length > 0 ? (
                <ul className="lt-stop-article-tips">
                  {relatedPagesForStop(selectedStop).map((link) => (
                    <li key={link.to}>
                      <Link to={link.to}>{link.label}</Link>
                    </li>
                  ))}
                </ul>
              ) : null}
              <aside className="lt-stop-article-howto" aria-label="Як користуватися">
                <p>
                  Розклад — у картках вище. Маршрут до іншої зупинки — у{' '}
                  <Link to={selectedStop ? `/transport?from=${encodeURIComponent(selectedStop)}` : '/transport'}>
                    планері «Звідки → Куди»
                  </Link>
                  .
                </p>
              </aside>
            </section>
          ) : null}

          <section className="lt-aeo" aria-labelledby="lt-stop-aeo-faq">
            <h2 id="lt-stop-aeo-faq" className="lt-aeo-title">
              Часті питання
            </h2>
            <dl className="lt-aeo-faq">
              {(selectedStopTitle
                ? [
                    stopRoutesFaq(selectedStopTitle, [...new Set(departures.map((d) => routeNo(d.routeId)))], selectedStop, copyCity),
                    hubFaq[1],
                  ]
                : hubFaq
              ).map((item) => (
                <div key={item.q} className="lt-aeo-faq__item">
                  <dt>{item.q}</dt>
                  <dd>{item.a}</dd>
                </div>
              ))}
            </dl>
            <p className="lt-aeo-more">
              Планер <Link to="/transport">Звідки → Куди</Link>
              {selectedStop ? (
                <>
                  {' · '}
                  <Link to={`/transport?from=${encodeURIComponent(selectedStop)}`}>
                    Звідси в планер
                  </Link>
                </>
              ) : null}
              {' · '}
              <Link to="/mizhgorodski">Міжміські</Link>
            </p>
          </section>

          <TransportFooter profile={profile} />
          <RideScreenHost entry={rideEntry} city={profile.cityCode} stopName={rideStopName} lineStops={rideLineStops} />
        </div>
        <div className="lt-map-column">
          {/* Усі зупинки міста, обрана — підсвічена; тап по маркеру відкриває табло цієї зупинки */}
          <RouteMap
            stopNames={stops}
            markerStopNames={stops}
            fromStopName={selectedStop || undefined}
            routeLines={overviewLines}
            nodeStopIds={nodeStopIds}
            onStopMarkerClick={openStopBoard}
            coordsData={mapCoordsData}
            resolveStopLabel={(k) => displayNameForStopKey(k, stopsCatalog)}
          />
        </div>
      </div>
    </div>
  );
};
