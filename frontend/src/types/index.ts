export type Route = string;

// Спрощений напрямок для UI бронювання
export type Direction = 'Kyiv-Malyn' | 'Malyn-Kyiv' | 'Malyn-Zhytomyr' | 'Zhytomyr-Malyn' | 'Korosten-Malyn' | 'Malyn-Korosten';
// Синонім для сумісності зі старим кодом
export type BaseDirection = Direction;

export type VehicleType = 'marshrutka' | 'elektrichka';

export interface TripPoint {
  id: number;
  code: string;
  nameUk: string;
  requiredOnTrip: boolean;
  appearInFromTo: boolean;
  appearInPoputky: boolean;
  /** Чи є в місті локальний транспорт (розклад міських маршруток) */
  hasLocalTransport?: boolean;
  /** Curated ids for quick-pick chips «X ↔ this city» */
  quickDirectPointIds?: number[];
  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface TripRoute {
  id: number;
  slug: string;
  labelUk: string;
  startPointId: number;
  endPointId: number;
  corridorTripRouteId?: number | null;
  /** скільки легковик їде маршрутом, хв — для часу прибуття попуток у «Доведе» */
  carDurationMinutes?: number | null;
  startPoint?: TripPoint | null;
  endPoint?: TripPoint | null;
  stops?: Array<{
    id: number;
    pointId: number;
    position: number;
    role: string;
    departureOffsetMinutes?: number | null;
    point?: TripPoint;
  }>;
}

export interface Schedule {
  id: number;
  route: Route;
  departureTime: string;
  maxSeats: number;
  supportPhone: string | null;
  /** Ціна місця в грн; null якщо ще не задано */
  priceUah?: number | null;
  tripRouteId?: number;
  tripRoute?: TripRoute | null;
  startPointId?: number | null;
  endPointId?: number | null;
  startPoint?: TripPoint | null;
  endPoint?: TripPoint | null;
  viaPointIds?: number[];
  vehicleType?: VehicleType | string;
  boardingPlace?: string | null;
  alightingPlace?: string | null;
  tripNumber?: string | null;
  arrivalTime?: string | null;
  durationMinutes?: number | null;
  ticketPurchaseUrl?: string | null;
  /** URL сторінки розкладу (SW Railway) для парсера */
  timetableSourceUrl?: string | null;
  activeWeekdays?: number[];
  /** Окремі дати рейсу YYYY-MM-DD (святкові потяги); порожньо — рейс їздить за activeWeekdays */
  runDates?: string[] | null;
  createdAt: string;
  updatedAt: string;
}

export interface Booking {
  id: number;
  route: Route;
  date: string;
  departureTime: string;
  seats: number;
  name: string;
  phone: string;
  scheduleId: number | null;
  source?: 'schedule' | 'viber_match'; // schedule = маршрутка, viber_match = попутка (водій підтвердив)
  viberListingId?: number | null;
  createdAt: string;
  /** Лише у відповіді POST /bookings: «Зубастик» поки бронюється тільки за телефоном */
  phoneOnly?: boolean;
  notice?: string;
}

export interface Availability {
  scheduleId: number;
  maxSeats: number;
  bookedSeats: number;
  availableSeats: number;
  isAvailable: boolean;
}

export interface BookingFormData {
  /** Preferred identity for marshrutka bookings */
  scheduleId?: number;
  /** Denormalized slug snapshot / legacy clients */
  route?: Route;
  date: string;
  departureTime: string;
  seats: number;
  name: string;
  phone: string;
  telegramUserId?: string; // Опціонально - для прив'язки до Telegram
  /** Анонімний id браузера (visitorId.ts): номер із форми стає номером цієї людини в базі людей (Docs/people.md) */
  clientId?: string;
  /** Мітки пікселя Meta з кук (`metaBrowserIds`): подію бронювання в Meta шле сервер */
  fbp?: string;
  fbc?: string;
}

export interface ScheduleFormData {
  route?: Route;
  departureTime: string;
  maxSeats: number;
  supportPhone?: string;
  priceUah?: number | null;
  startPointId?: number;
  endPointId?: number;
  viaPointIds?: number[];
  /** Minutes after schedule departure for each stop point (shared on TripRouteStop). */
  stopOffsets?: Array<{ pointId: number; departureOffsetMinutes: number | null }>;
  vehicleType?: VehicleType | string;
  boardingPlace?: string | null;
  alightingPlace?: string | null;
  tripNumber?: string | null;
  arrivalTime?: string | null;
  durationMinutes?: number | null;
  ticketPurchaseUrl?: string | null;
  timetableSourceUrl?: string | null;
  activeWeekdays?: number[];
}

export type TimetableChangeStatus =
  | 'changed'
  | 'unchanged'
  | 'not_found'
  | 'ambiguous'
  | 'no_board_time';

export interface TimetablePatchFields {
  departureTime: string | null;
  arrivalTime: string | null;
  durationMinutes: number | null;
  activeWeekdays: number[];
  alightingPlace: string | null;
  daysNote: string | null;
}

export interface TimetableChangeRow {
  scheduleId: number;
  tripNumber: string;
  route: string;
  timetableSourceUrl: string;
  status: TimetableChangeStatus;
  before: TimetablePatchFields;
  after: TimetablePatchFields;
}

export interface TimetablePreviewResponse {
  previewToken: string;
  changes: TimetableChangeRow[];
  pageTrainsUnmatched: Array<{
    url: string;
    tripNumber: string;
    daysNote: string;
    destinationLabel: string;
  }>;
  errors: Array<{ url: string; error: string }>;
  summary: {
    changed: number;
    unchanged: number;
    notFound: number;
    ambiguous: number;
    errors: number;
  };
}

// Telegram User Data
export interface TelegramUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  auth_date: number;
  hash: string;
  phone?: string;
}

// User State
export type UserType = 'admin' | 'telegram';

export interface AdminUser {
  type: 'admin';
  token: string;
}

export interface TelegramUserState {
  type: 'telegram';
  user: TelegramUser;
  phone: string;
}

export type UserState = AdminUser | TelegramUserState | null;

// Viber Listings
export type ViberListingType = 'driver' | 'passenger';

/**
 * Публічна форма оголошення (сайт, пошук): без телефону й сирого тексту — контакт
 * приходить окремим кліком через /viber-listings/:id/contact. Повний рядок — AdminViberListing.
 */
export interface ViberListing {
  id: number;
  /** Лише в адмінських відповідях */
  rawMessage?: string;
  source?: string; // "Viber1" | "telegram1"
  /** Лише в адмінських відповідях: першоджерело в Telegram-групі (імпорт) */
  sourceChat?: string | null;
  sourceTopicId?: number | null;
  sourceMessageId?: number | null;
  /** Лише в адмінських відповідях: посилання на повідомлення в групі */
  sourceUrl?: string | null;
  senderName: string | null;
  listingType: ViberListingType;
  route: string;
  tripRouteId?: number | null;
  fromPointId?: number | null;
  toPointId?: number | null;
  date: string;
  departureTime: string | null;
  seats: number | null;
  /** Лише в адмінських відповідях та у власних оголошеннях користувача */
  phone?: string;
  notes: string | null;
  priceUah?: number | null;
  isActive: boolean;
  /** Коли автору надіслано підтвердження про публікацію (бот / акаунт / SMS). null — ще ні. */
  authorNotifiedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Повний рядок ViberListing — GET /viber-listings з адмін-токеном, create/update/deactivate. */
export type AdminViberListing = ViberListing & { rawMessage: string; phone: string };

/** GET /poputky/search — попутки + розклад + вільні місця одним запитом. */
export interface PoputkySearchResponse {
  from: { id: number; code: string; nameUk: string } | null;
  to: { id: number; code: string; nameUk: string } | null;
  date: string;
  listings: ViberListing[];
  schedules: Schedule[];
  availability: Record<number, Availability>;
}

export interface ViberListingFormData {
  rawMessage: string;
}

export interface TelegramScenarioItem {
  title: string;
  command: string;
  deepLink: string;
  webLink?: string;
}

export interface TelegramScenariosResponse {
  enabled: boolean;
  scenarios: {
    driver: TelegramScenarioItem;
    passenger: TelegramScenarioItem;
    view: TelegramScenarioItem;
  };
}

export interface RideShareRequestFromSiteResponse {
  success: boolean;
  requestId: number;
  message: string;
  driverNotified: boolean;
}

/** Відповідь API створення чернетки оголошення з сайту (передача даних у Telegram) */
export interface AnnounceDraftResponse {
  token: string;
  deepLink: string;
}

/** Персона (єдина база людей). Управління даними в адмінці. */
export interface Person {
  id: number;
  phoneNormalized: string;
  fullName: string | null;
  telegramChatId: string | null;
  telegramUserId: string | null;
  telegramUsername: string | null;
  telegramPromoSentAt: string | null;
  telegramReminderSentAt: string | null;
  telegramBotBlockedAt: string | null;
  smsOptOut: boolean;
  /** Адмін заборонив користуватися номером (скарга). null — дозволено. */
  phoneBlockedAt: string | null;
  phoneBlockReason: string | null;
  /** Остання спроба заблокованого номера зайти (рахуються вікна по 10 хв, не кожен клік). */
  blockedAttemptAt: string | null;
  blockedAttemptCount: number;
  /** Коли дані заархівовано й вичищено з робочих таблиць. */
  dataArchivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Скільки рядків прибрано з кожної таблиці під час архівації. */
export interface PersonArchiveCounts {
  bookings: number;
  viberListings: number;
  viberRideEvents: number;
  rideShareRequests: number;
  matchNotifications: number;
  rideCompletionProofs: number;
  referralInvites: number;
  referralRewardsDeleted: number;
  referralRewardsKeptPaid: number;
  referralRewardsFlagged: number;
  smsSendLogs: number;
  telegramUserSendErrors: number;
  pendingReferralCodes: number;
  /** «Маячок» (у старих архівах немає): поїздок без людини, точок треку видалено, виплат скасовано */
  rides?: number;
  ridePositions?: number;
  ridePayoutsCancelled?: number;
}

/** Рядок вкладки «Архів» (без payload — він великий). */
export interface PersonDataArchiveSummary {
  id: number;
  personId: number | null;
  phoneNormalized: string;
  fullName: string | null;
  reason: string;
  deletedCounts: PersonArchiveCounts;
  createdAt: string;
}

/** Архів разом із повним JSON-знімком. */
export interface PersonDataArchiveDetail extends PersonDataArchiveSummary {
  payload: unknown;
}

/** Відповідь POST /admin/persons/:id/archive */
export interface ArchivePersonResponse {
  archiveId: number;
  personId: number;
  phoneNormalized: string;
  archivedAt: string;
  counts: PersonArchiveCounts;
}

/** Помилка відправки через персональний акаунт (send_message.py) */
export interface TelegramUserSendError {
  id: number;
  contact: string;
  contactType: string;
  errorCode: number;
  errorText: string | null;
  createdAt: string;
}

export interface PersonWithCounts extends Person {
  _count: { bookings: number; viberListings: number };
}

/** Результат оновлення імен персон (пошук через Telegram бота або send_message.py). */
export interface RefreshPersonNamesChange {
  personId: number;
  phone: string;
  oldName: string | null;
  newName: string | null;
  source: 'bot' | 'user_account' | null;
}

export interface RefreshPersonNamesResponse {
  total: number;
  updated: number;
  skipped: number;
  errors?: string[];
  changes: RefreshPersonNamesChange[];
  /** Telegram обмежив пошук за номером — імена з вашого акаунта цього разу не шукались */
  telegramBlocked?: string;
}

/** Одна порція «Знайти @username» (POST /admin/persons/check-usernames). */
export interface CheckPersonUsernamesResponse {
  /** Перевірено в цій порції. */
  total: number;
  updated: number;
  /** Скільки ще чекає після цієї порції. */
  remaining: number;
  /** Курсор наступної порції (`beforeId`); null — перевірили всіх. */
  nextBeforeId: number | null;
  errors?: string[];
}

// Ключі сценаріїв реклами (поведінкові пропозиції з аналітики ViberRide)
export type BehaviorPromoScenarioKey =
  | 'driver_passengers'
  | 'driver_autocreate'
  | 'passenger_notify'
  | 'passenger_quick'
  | 'mixed_unified'
  | 'mixed_both';

// Аналітика поведінки клієнта на основі історичних ViberRide подій
export interface ViberClientBehavior {
  phoneNormalized: string;
  fullName: string | null;
  totalRides: number;
  firstRideDate: string | null;
  lastRideDate: string | null;
  routes: Array<{ route: string; count: number; share: number }>;
  weekdayStats: Array<{ weekday: number; count: number }>;
  timeOfDayStats: { morning: number; day: number; evening: number; night: number };
  behaviorSummary: string;
  recommendations: string[];
  hasTelegramBot: boolean;
  communicationFailed: boolean;
  profileRole: 'driver' | 'passenger' | 'mixed';
}

export interface ViberAnalyticsSummaryResponse {
  clients: ViberClientBehavior[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface ViberAnalyticsPromoScenariosResponse {
  scenarios: Array<{ key: BehaviorPromoScenarioKey; label: string; profiles: ('driver' | 'passenger' | 'mixed')[] }>;
  scenarioKeysByProfile: {
    driver: BehaviorPromoScenarioKey[];
    passenger: BehaviorPromoScenarioKey[];
    mixed: BehaviorPromoScenarioKey[];
  };
}

export interface SendPersonPromoResponse {
  success: boolean;
  sentVia: 'bot' | 'user';
  error?: string;
}

export interface PhoneCheckResult {
  phone: string;
  url: string;
  hasData: boolean;
  html?: string | null;
}

export interface PhoneCheckAnalyzeResponse {
  total: number;
  withData: number;
  results: PhoneCheckResult[];
}

/** Детальний звіт «хто це» за телефоном (адмінка → Дані). */
export interface PhoneLookupReport {
  phone: string;
  person: {
    id: number;
    phoneNormalized: string;
    fullName: string | null;
    telegramChatId: string | null;
    telegramUserId: string | null;
    telegramUsername: string | null;
    bookings: number;
    viberListings: number;
  } | null;
  telegram: {
    name: string | null;
    username: string | null;
    /** Чому Telegram не відповів по суті (`flood_wait:<с>`, сесія…); старий бекенд поля не має */
    error?: string | null;
  };
  opendatabot: {
    url: string;
    foundCountDeclared: number | null;
    entries: Array<{ type: string; name: string }>;
    shortName: string | null;
    error?: string;
  };
  phonecheck: {
    url: string;
    hasData: boolean;
  } | null;
  suggestedName: string | null;
  reportText: string;
}

/** Профіль користувача (GET /user/profile): персона, бронювання маршруток, оголошення попуток */
export interface UserProfilePerson {
  id: number;
  fullName: string | null;
  phoneNormalized: string;
  telegramUserId: string | null;
}

export interface UserProfile {
  person: UserProfilePerson | null;
  bookings: Booking[];
  passengerListings: ViberListing[];
  driverListings: ViberListing[];
}

/** Відповідь DELETE /user (backend/src/person-erase.ts) */
export interface DeleteAccountResponse {
  success: boolean;
  erasedAt: string;
  counts: Record<string, number | boolean>;
  /** Підсумок людині українською («скасовано майбутніх бронювань: 2; …») */
  summary: string;
}

/** Адмін: реферальна програма */
/** hold — чекає схвалення фото; approved — у черзі виплат; pending — легасі до введення hold */
export type ReferralRewardStatus = 'hold' | 'pending' | 'approved' | 'paid' | 'flagged';
export type RideProofStatus = 'awaiting_photos' | 'pending_review' | 'approved' | 'rejected' | 'flagged';

export interface ReferralPersonBrief {
  id?: number;
  fullName: string | null;
  phoneNormalized: string;
  telegramUsername?: string | null;
  telegramChatId?: string | null;
}

export interface ReferralRewardRow {
  id: number;
  referrerId: number;
  referredPersonId: number;
  rewardType: string;
  amountUah: number;
  status: ReferralRewardStatus | string;
  flagReason: string | null;
  payoutNote?: string | null;
  paidAt: string | null;
  createdAt: string;
  referrer: ReferralPersonBrief & { id: number };
  referredPerson: ReferralPersonBrief & { id: number };
  viberListing?: { id: number; route: string; date: string; listingType: string } | null;
  rideProof?: { id: number; route: string; rideDate: string; photoStartFileId: string | null; photoEndFileId: string | null } | null;
}

export interface ReferralPayoutPersonRow {
  personId: number;
  fullName: string | null;
  phoneNormalized: string;
  telegramUsername: string | null;
  payableUah: number;
  payableCount: number;
  /** Нараховано, але фото ще не схвалено — платити не можна */
  holdUah: number;
  holdCount: number;
  paidUah: number;
  flaggedUah: number;
  rewardIds: number[];
}

export interface RideProofLinkedReward {
  id: number;
  rewardType: string;
  amountUah: number;
  status: string;
  flagReason: string | null;
  referrerId: number;
  referrer: { id: number; fullName: string | null; phoneNormalized: string };
}

export interface RideCompletionProofRow {
  id: number;
  personId: number;
  route: string;
  rideDate: string;
  departureTime: string | null;
  photoStartFileId: string | null;
  photoEndFileId: string | null;
  status: RideProofStatus | string;
  rejectionReason: string | null;
  flagReason: string | null;
  person: ReferralPersonBrief;
  referralRewards?: RideProofLinkedReward[];
}

export interface ReferralBudgetStatus {
  budgetUah: number;
  committedUah: number;
  remainingUah: number;
  budgetHeldUah: number;
  budgetHeldCount: number;
  exceeded: boolean;
}

export interface ReferralInviteRow {
  id: number;
  inviteContact: string;
  inviteType: string;
  status: string;
  registrationBonusEligible?: boolean;
  createdAt: string;
  referrer: { fullName: string | null; phoneNormalized: string };
  referredPerson: { fullName: string | null; phoneNormalized: string } | null;
}

export interface ReferralInvitesPage {
  items: ReferralInviteRow[];
  total: number;
  skip: number;
  take: number;
}

export interface SharedTelegramAccountGroup {
  key: string;
  persons: Array<{
    id: number;
    fullName: string | null;
    phoneNormalized: string;
    telegramUsername: string | null;
    referredByPersonId: number | null;
    unpaidUah: number;
  }>;
  selfReferralPairs: Array<{ referredPersonId: number; referrerPersonId: number }>;
  unpaidUah: number;
}

export interface PersonReferralDetails {
  person: {
    id: number;
    fullName: string | null;
    phoneNormalized: string;
    telegramUsername: string | null;
    telegramChatId: string | null;
    telegramUserId: string | null;
    referralCode: string | null;
    referredByPerson: {
      id: number;
      fullName: string | null;
      phoneNormalized: string;
      telegramUsername: string | null;
    } | null;
  };
  rewards: Array<{
    id: number;
    rewardType: string;
    amountUah: number;
    status: string;
    flagReason: string | null;
    payoutNote: string | null;
    paidAt: string | null;
    referredPerson: { id: number; fullName: string | null; phoneNormalized: string };
    rideProof: { id: number; route: string; rideDate: string; status: string } | null;
  }>;
  invitedPersons: Array<{
    id: number;
    fullName: string | null;
    phoneNormalized: string;
    telegramUsername: string | null;
  }>;
  sharedAccountPersons: Array<{
    id: number;
    fullName: string | null;
    phoneNormalized: string;
  }>;
}

export interface ReferralPersonSearchHit {
  id: number;
  fullName: string | null;
  phoneNormalized: string;
  telegramUsername: string | null;
  referredByPerson: { id: number; fullName: string | null; phoneNormalized: string } | null;
  _count: { referredPersons: number; referralRewards: number };
}

export interface AdminReferralReport {
  summary: {
    totalRewards: number;
    onHoldCount: number;
    onHoldUah: number;
    paidCount: number;
    paidUah: number;
    flaggedCount: number;
    flaggedUah: number;
    referredPersonsCount: number;
    payablePeopleCount: number;
    payableUah: number;
    personWarnLimitUah: number;
    sharedTelegramGroupCount: number;
  };
  budget: ReferralBudgetStatus;
  payoutBalances: ReferralPayoutPersonRow[];
  flagged: ReferralRewardRow[];
  invites: ReferralInvitesPage;
  sharedTelegramGroups: SharedTelegramAccountGroup[];
  promoPhotoProofs: RideCompletionProofRow[];
}

// --- Столова / обіди ---

export interface LunchMenuItemRow {
  id: number;
  dishId?: number;
  name: string;
  priceUah: number;
  trayRole?: string;
}

export interface LunchDishSynonymRow {
  id: number;
  rawText: string;
  /** Нормалізований текст (за ним матчер порівнює); однаковий у двох страв = конфлікт */
  rawNorm?: string;
}

export interface LunchDishRow {
  id: number;
  name: string;
  priceUah: number;
  trayRole: string;
  synonyms: LunchDishSynonymRow[];
}

export interface LunchOrderRow {
  id: number;
  participantId: number;
  displayName: string;
  username: string | null;
  /** Повний оригінал повідомлення (не змінюється при ручному редагуванні) */
  rawText: string;
  /** Фрагменти, які автомат не зіставив з меню */
  unmatchedText: string | null;
  totalUah: number;
  trayCount: number;
  trayTotalUah: number;
  trayCountManual?: boolean;
  hasReply?: boolean;
  /** Людина написала, що віддасть готівкою */
  cashPromised?: boolean;
  paidUah: number;
  debtUah: number;
  lines: Array<{
    menuItemId: number | null;
    dishId?: number | null;
    /** Канонічна назва з меню (як у формі редагування) */
    menuItemName?: string | null;
    trayRole?: string | null;
    rawName: string;
    qty: number;
    unitPriceUah: number;
    lineTotalUah: number;
    unavailable?: boolean;
  }>;
}

export interface LunchDaySummary {
  date: string;
  day: {
    id: number;
    status: string;
    payeeCard: string | null;
    menuMessageId: string | null;
    updatedAt: string;
  } | null;
  trayPriceUah: number;
  dishes: LunchDishRow[];
  menuItems: LunchMenuItemRow[];
  orders: LunchOrderRow[];
  payments: Array<{
    id: number;
    displayName: string;
    amountUah: number;
    rawText: string;
    /** text — «оплатив 150» у чаті | admin — кнопка «Оплатив» | receipt — сума з чека | link — посилання на чек |
     *  claim — «скинула гроші» без суми й чека */
    source?: LunchPaymentSource;
    createdAt: string;
  }>;
  debts: LunchOrderRow[];
  totals: {
    orderUah: number;
    paidUah: number;
    debtUah: number;
  };
}

export type LunchPaymentSource = 'text' | 'admin' | 'receipt' | 'link' | 'claim';

/** Одна модель на одному фото/PDF у порівнянні моделей розпізнавання. */
export interface LunchOcrCompareResult {
  model: string;
  seconds: number;
  error: string | null;
  /** menu | receipt | other (немає, якщо модель впала) */
  kind?: string;
  /** скільки страв у меню */
  items?: number;
  /** сума з чека, грн */
  amountUah?: number | null;
  costUsd?: number | null;
  /** чи збіглось з еталонною (першою) моделлю */
  agree?: boolean;
  /** лише меню: чим відрізняється від еталонного */
  menuDiff?: { missing: string[]; extra: string[]; prices: Array<{ name: string; base: number; other: number }> };
}

export interface LunchOcrCompareReport {
  date: string;
  models: string[];
  baseline: string;
  media: Array<{ messageId: number; source: string; time: string; results: LunchOcrCompareResult[] }>;
  summary: Array<{
    model: string;
    media: number;
    menu: number;
    receipt: number;
    other: number;
    errors: number;
    agree: number;
    costUsd: number;
    seconds: number;
  }>;
  /** фото понад ліміт або завеликі */
  skipped: number;
}

export interface LunchOcrCompareJob {
  id: number;
  status: 'pending' | 'running' | 'done' | 'failed';
  params: { date?: string; models?: string[] } | null;
  result: LunchOcrCompareReport | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}

/** Що сталося з одним повідомленням під час розбору дня/людини. */
export interface LunchReparseDetail {
  messageId: number | null;
  name: string;
  text: string;
  /** order | payment | card | summary | skipped */
  outcome: string;
  reason: string;
}

export interface LunchReparseReport {
  scanned?: number;
  orders?: number;
  payments?: number;
  cards?: number;
  summaries?: number;
  skipped?: number;
  errors?: string[];
  details?: LunchReparseDetail[];
  /** лише розбір людини */
  person?: { tgUserId: string; name: string };
  source?: 'telegram' | 'dzhura' | 'none';
  messages?: number;
  warnings?: string[];
  replaced?: boolean;
  placeholder?: boolean;
  notified?: boolean;
  /** підтвердження — правка нашої попередньої відповіді в групі, а не нова */
  notifiedEdit?: boolean;
}

export interface LunchPersonMessage {
  tgMessageId: string;
  sentAt: string;
  editedAt: string | null;
  text: string;
  mediaKind: string | null;
}

/** Людина, що писала в групі обідів сьогодні (з бази «Джури»). */
export interface LunchPerson {
  tgUserId: string;
  name: string;
  username: string | null;
  isMe: boolean;
  participantId: number | null;
  orderId: number | null;
  hasOrder: boolean;
  orderTotalUah: number | null;
  messageCount: number;
  messages: LunchPersonMessage[];
}

export interface LunchDayPeople {
  date: string;
  /** false — чат обідів ще не потрапив у «Джуру» */
  available: boolean;
  people: LunchPerson[];
}

export interface LunchMenuImportResult {
  ok: boolean;
  day: { id: number; date: string; status: string };
  menuItems: Array<{ id: number; name: string; priceUah: number; nameNorm: string }>;
  notices?: Array<{ displayName: string; missingDishes: string[] }>;
  preview: string;
  posted: boolean;
  queued?: boolean;
  postError: string | null;
}

// --- «Джура» · фаза 0 (читання чатів Telegram у базу, /admin/dzhura) ---
export type DzhuraChatKind = 'group' | 'supergroup' | 'private' | 'channel';

/** Рядок чату з /admin/dzhura/chats. Telegram-id — рядки (BigInt на бекенді). */
export interface DzhuraChatRow {
  id: number;
  tgChatId: string;
  kind: DzhuraChatKind;
  title: string;
  username: string | null;
  membersCount: number | null;
  isLunchGroup: boolean;
  captureEnabled: boolean;
  relayToSaved: boolean;
  /** «Автовідповідь» (лише особисті чати): не відповіли за autoReplyDelaySec секунд — відповідає Claude */
  autoReplyEnabled: boolean;
  autoReplyDelaySec: number;
  autoReplyNote: string | null;
  /** «Модерація» (лише групи): drafts — чернетки відповіді на наїзди з флудом у «Обране», у групу нічого */
  moderationMode?: DzhuraModerationMode;
  moderationNote?: string | null;
  moderationProtected?: DzhuraProtectedPerson[];
  lastMessageAt: string | null;
  lastCapturedAt: string | null;
  dialogSyncedAt: string | null;
  messagesCount: number;
}

/** PATCH /admin/dzhura/chats/:id */
export interface DzhuraChatPatch {
  captureEnabled?: boolean;
  relayToSaved?: boolean;
  autoReplyEnabled?: boolean;
  autoReplyDelaySec?: number;
  autoReplyNote?: string | null;
  moderationMode?: DzhuraModerationMode;
  moderationNote?: string | null;
  moderationProtected?: DzhuraProtectedPerson[];
}

/** off — нічого; drafts — чернетки в «Обране»; live — Джура сама пише в групу. */
export type DzhuraModerationMode = 'off' | 'drafts' | 'live';

/** Адміністрація чату для модерації Джури: її не модеруємо */
export interface DzhuraProtectedPerson {
  tgUserId: string;
  name: string;
  role: string;
}

/** Черга дублів у «Обране» */
export interface DzhuraQueueStats {
  pending: number;
  retrying: number;
  failed24h: number;
}

export interface DzhuraStatus {
  listenerWanted: boolean;
  heartbeatAt: string | null;
  heartbeatFresh: boolean;
  dialogsSyncedAt: string | null;
  meTgUserId: string | null;
  queue: DzhuraQueueStats;
  /** чи є в бекенда ключ Claude (без нього автовідповідь не працює) */
  autoReplyAvailable: boolean;
}

/** Рядок збереженого повідомлення для перегляду в адмінці */
export interface DzhuraMessageRow {
  id: number;
  tgMessageId: string;
  sentAt: string;
  sender: { tgUserId: string; name: string; username: string | null } | null;
  isOutgoing: boolean;
  /** вихідне повідомлення написала автовідповідь, а не власник */
  isAutoReply: boolean;
  text: string;
  mediaKind: string | null;
  replyToTgMessageId: string | null;
  editedAt: string | null;
  deletedAt: string | null;
  source: string;
  reactions: Array<{ emoji: string; by: string | null; isMine: boolean }>;
  reactionsCounts: Record<string, number> | null;
}

export interface DzhuraMessagesPage {
  messages: DzhuraMessageRow[];
  nextBeforeId: number | null;
}

export type DzhuraJobType =
  | 'sync_dialogs'
  | 'backfill'
  | 'autoreply_preview'
  | 'avatars'
  | 'post_items'
  | 'import_history'
  | 'scan_ids'
  | 'moderation_preview';
export type DzhuraJobStatus = 'pending' | 'running' | 'done' | 'failed';

export interface DzhuraJob {
  id: number;
  type: DzhuraJobType;
  status: DzhuraJobStatus;
  params: Record<string, unknown> | null;
  progress: Record<string, unknown> | null;
  result: Record<string, unknown> | null;
  errorText: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export type DzhuraJobRequest =
  | { type: 'sync_dialogs' }
  | { type: 'backfill'; chatId: number; from: string; to: string }
  | { type: 'autoreply_preview'; chatId: number };

export type SmsMatchTypeThreshold = 'exact' | 'exact_approximate' | 'all';

/** Налаштування логіки сповіщень + платного SMS-фолбеку (токен ніколи не повертається). */
export interface NotificationSettings {
  id: number;
  smsFallbackEnabled: boolean;
  smsMatchEnabled: boolean;
  smsAuthorConfirmationEnabled: boolean;
  smsBookingReminderEnabled: boolean;
  smsInactivityReminderEnabled: boolean;
  smsChannelPromoEnabled: boolean;
  smsMatchTypeThreshold: SmsMatchTypeThreshold;
  smsDailyCap: number;
  smsMonthlyCap: number;
  turboSmsSender: string | null;
  hasToken: boolean;
  tokenHint: string | null;
  /** Особистий Telegram-акаунт (безкоштовно, перед SMS): збіги пар, підтвердження автору, листи за id */
  tgUserMatchEnabled: boolean;
  tgUserAuthorConfirmationEnabled: boolean;
  tgUserByIdEnabled: boolean;
  /** null — типове (змінна середовища або 20) */
  tgUserByIdDailyCap: number | null;
  updatedAt: string;
}

export type NotificationSettingsPatch = Partial<{
  smsFallbackEnabled: boolean;
  smsMatchEnabled: boolean;
  smsAuthorConfirmationEnabled: boolean;
  smsBookingReminderEnabled: boolean;
  smsInactivityReminderEnabled: boolean;
  smsChannelPromoEnabled: boolean;
  smsMatchTypeThreshold: SmsMatchTypeThreshold;
  smsDailyCap: number;
  smsMonthlyCap: number;
  turboSmsSender: string | null;
  /** Порожній рядок / маска → бекенд не чіпає наявний токен; null → очищення. */
  turboSmsToken: string | null;
  tgUserMatchEnabled: boolean;
  tgUserAuthorConfirmationEnabled: boolean;
  tgUserByIdEnabled: boolean;
  tgUserByIdDailyCap: number | null;
}>;

export interface SmsSendLogEntry {
  id: number;
  phoneNormalized: string;
  useCase: string;
  channel: string;
  status: string;
  segments: number | null;
  errorText: string | null;
  createdAt: string;
  sentAt: string | null;
}

/** Відправлено / не дійшло */
export interface SendTally {
  sent: number;
  failed: number;
}

/** Шаблон «✉️ Написати клієнту» (backend/src/booking-client-message.ts) */
export interface BookingMessageTemplate {
  id: string;
  title: string;
  text: string;
}

export interface BookingMessageTemplatesView {
  templates: BookingMessageTemplate[];
  /** змінено в адмінці; інакше — типові з коду */
  changed: boolean;
  updatedAt: string | null;
  defaults: BookingMessageTemplate[];
  /** підстановка → що це */
  placeholders: Record<string, string>;
}

export interface NotificationSettingsUsage {
  sentToday: number;
  capToday: number;
  sentThisMonth: number;
  capThisMonth: number;
  recent: SmsSendLogEntry[];
  /** SMS цього місяця за сценарієм (`useCase`); немає у старішого бекенда */
  smsByUseCase?: Record<string, SendTally>;
  /** Особистий Telegram-акаунт (журнал TelegramUserSendLog); немає у старішого бекенда */
  telegramUser?: {
    configured: boolean;
    today: SendTally;
    month: SendTally;
    /** match | authorConfirmation | promo | other — цього місяця */
    byPurpose: Record<string, SendTally>;
    byId: { enabled: boolean; lockedBy: string | null; cap: number; defaultCap: number; usedToday: number; flooded: boolean };
    recentErrors: Array<{ id: number; contactType: string; errorCode: number; errorText: string | null; createdAt: string }>;
  };
}

/** Наклейка зупинки: a | b — бік дороги, s — одна наклейка з обома боками (backend/src/sticker-scans.ts) */
export type StickerSide = 'a' | 'b' | 's';

/** GET /admin/transport/sticker-scans — відкриття табло з QR-наклейок */
export interface StickerScanStat {
  stopId: string;
  side: StickerSide;
  total: number;
  /** За сьогоднішню київську добу (немає у відповіді старішого бекенда) */
  today?: number;
  last7d: number;
  last30d: number;
  lastAt: string | null;
}

/** GET /transport/sticker-wall?key= — віджет «Відкриття з QR» на стіну (сьогодні за Києвом) */
export interface StickerWallSnapshot {
  now: string;
  /** Київська доба знімка (YYYY-MM-DD) */
  day: string;
  total: number;
  /** Учора до тієї самої години й хвилини */
  yesterdaySameTime: number;
  /** Сьогодні по годинах доби (0–23) */
  hourly: number[];
  stops: {
    stopId: string;
    today: number;
    lastHour: number;
    last3h: number;
    lastAt: string | null;
    hourly: number[];
  }[];
  /** Нові скани з id > after */
  events: { id: number; stopId: string; side: string; createdAt: string }[];
  lastId: number;
  /** Найкраща доба за 90 днів до сьогодні */
  bestDay: { day: string; count: number } | null;
}

/** POST /ads/events — подія перегляду реклами «Доведе» (ads/adEvents.ts) */
export interface AdEventBody {
  placement: 'sticker' | 'dovede';
  /** page і punched — лише dovede: відкрив сторінку з доступом / прокомпостував талон після ролика */
  event: 'shown' | 'started' | 'completed' | 'page' | 'punched';
  viewId: string;
  clientId?: string;
  video?: string;
  stopId?: string;
  city?: string;
}

type AdCounts = { shown: number; started: number; completed: number };

/** GET /ads/wall?key= — вкладка «Реклама» на стіні наклейок */
export interface AdWallSnapshot {
  now: string;
  day: string;
  sticker: { today: AdCounts; total: AdCounts; people: number };
  dovede: {
    /** punched — прокомпостували талон після ролика (з 2026-11-17; старий бекенд — немає) */
    today: AdCounts & { pages: number; punched?: number };
    total: AdCounts & { pages: number; punched?: number };
    access: { admin: number; guest: number; public: number };
    /** Ті самі входи, лише сьогодні (з 2026-11-17; старий бекенд — немає) */
    todayAccess?: { admin: number; guest: number; public: number };
    people: number;
  };
  views: {
    viewId: string;
    placement: 'sticker' | 'dovede';
    kind: 'view' | 'page';
    stopId: string | null;
    device: string | null;
    who: string | null;
    /** Номер пасажира з наклейок у місті стіни, якщо цей браузер приходив із наклейки */
    number?: number | null;
    seenBefore: number;
    access: string | null;
    at: string;
    started: boolean;
    completed: boolean;
    /** Лише «Доведе»: прокомпостував талон після ролика */
    punched?: boolean;
  }[];
}

/** Номер пасажира й коротка історія браузера — відповідь скану наклейки (backend sticker-people.ts) */
export interface PassengerSummary {
  number: number;
  scans: number;
  stops: number;
  firstStopId: string;
  firstAt: string;
  isNew: boolean;
}

/** Подарунок пасажирові з круглим номером (POST /transport/passenger-gift, backend passenger-gift.ts) */
export interface PassengerGiftState {
  number: number;
  /** Що показати зараз: `first` — після ролика, `again` — повторно на наступних візитах; null — нічого */
  offer: 'first' | 'again' | null;
  /** Номер уже дали */
  claimed: boolean;
  uah: number;
  rides: number;
}

export interface StickerScanResult {
  ok: boolean;
  counted: boolean;
  /** Не зараховано як стрибок: інша зупинка з цього браузера раніше ніж за 2 хв після попереднього скану */
  hop?: boolean;
  /** Лише коли скан ніс id браузера */
  person?: PassengerSummary;
}

/** Вкладка «Люди» на стіні наклейок (GET /transport/sticker-wall/people) */
export interface PeopleWallSnapshot {
  now: string;
  day: string;
  /** Людей у місті — це й номер останнього пасажира */
  total: number;
  today: { new: number; returned: number };
  yesterday: { new: number };
  returned7d: number;
  d90: { new: number; returned: number; multiStop: number; teaser: number };
  people: {
    number: number;
    who: string;
    firstStopId: string;
    lastStopId: string;
    stops: number;
    scans: number;
    scanDays: number;
    returns: number;
    isNew: boolean;
    kind: 'scan' | 'return';
    at: string;
    teaser: boolean;
  }[];
}

/** «Маячок» на стіні наклейок (GET /transport/sticker-wall/rides, backend rides/wall.ts): сьогоднішні поїздки міста */
export interface RideWallRide {
  id: number;
  routeId: string;
  routeNo: string;
  fromStopId: string | null;
  toStopId: string | null;
  stops: number;
  /** бали, коли нараховано; null — ні */
  points: number | null;
  endedAt: string;
}

export interface RideWallSnapshot {
  day: string;
  /** від стількох зупинок поїздку зараховано */
  minStops: number;
  today: { started: number; riding: number; counted: number };
  /** зараховані поїздки, що завершились сьогодні, старші першими */
  counted: RideWallRide[];
}

/** Підвкладка «Люди» в адмінці наклейок (GET /admin/transport/sticker-people) */
export interface StickerPeopleStats {
  days: StickerStatsDays;
  total: number;
  newInPeriod: number;
  returning: number;
  multiStop: number;
  teaser: number;
  daily: { day: string; count: number }[];
  firstStops: { stopId: string; count: number }[];
  people: {
    number: number;
    who: string;
    firstStopId: string;
    firstAt: string;
    lastAt: string;
    scans: number;
    stopIds: string[];
    scanDays: number;
    returns: number;
    teaser: boolean;
  }[];
}

/** Вікно графіків статистики наклейок, днів; 1 — сьогодні (київська доба від півночі) */
export type StickerStatsDays = 1 | 7 | 30 | 90;

export interface StickerScanStats {
  rows: StickerScanStat[];
  total: number;
  today?: number;
  last7d: number;
  last30d: number;
  days: StickerStatsDays;
  /** Відкриття по київських добах (YYYY-MM-DD) за вікно days */
  daily: { day: string; stopId: string; side: StickerSide; count: number }[];
  /** Відкриття по годинах доби (0–23, Київ) за вікно days */
  hourly: { hour: number; stopId: string; side: StickerSide; count: number }[];
  /** Друк / завантаження SVG наклейок в адмінці */
  printed: { stopId: string; side: StickerSide; count: number; lastAt: string | null }[];
  /** Люди з наклейок за анонімним id браузера (немає у відповіді старішого бекенда) */
  audience?: StickerAudience;
}

/** Люди з наклейок: сканували (різні id) і хто з них потім знову відкривав сайт */
export interface StickerAudience {
  scanners: number;
  returning: number;
  /** Повернень за вікно days */
  returns: number;
  /** reload — відновлена вкладка табло з utm_source=reload; tab — повернулись до відкритої вкладки; direct — інакше */
  byVia: { reload: number; tab?: number; direct: number };
  rows: { stopId: string; side: StickerSide; scanners: number; returning: number; returns: number }[];
}

/** POST /transport/sticker-returns */
export interface StickerReturnBody {
  /** Наклейка, з якої людина прийшла вперше */
  stopId: string;
  side: StickerSide;
  clientId: string;
  via: 'reload' | 'tab' | 'direct';
  /** Перший сегмент шляху: transport | mizhgorodski | home | … */
  page: string;
}

/** Факт прибуття міського автобуса від пасажира (backend/src/arrival-reports.ts) */
export type ArrivalReportKind = 'arrived' | 'missed';

/** POST /transport/arrival-reports */
export interface ArrivalReportBody {
  kind: ArrivalReportKind;
  routeId: string;
  tripId: string;
  direction: 'there' | 'back';
  stopId: string;
  /** Час рейсу на зупинці за розкладом, HH:MM */
  scheduledTime: string;
  source: 'route' | 'board';
  /** arrived: скільки хвилин тому приїхав (0–30) */
  minutesAgo?: number;
  /** missed: скільки хвилин людина чекала */
  waitedMin?: number;
  clientId?: string;
  /** Момент натискання (ISO, годинник телефона) — звіт із outbox може прийти через години */
  occurredAt?: string;
  /** Id запису в outbox: повтор із тим самим id не створює другого рядка */
  clientEventId?: string;
}

export interface ArrivalReportResult {
  ok: boolean;
  counted: boolean;
  /** Фактичний київський час (від occurredAt або годинника сервера); для missed — null */
  actualTime: string | null;
  delayMin: number | null;
  /**
   * Живе табло: `shown` — інші вже бачать позначку на табло, `other_bus` — схоже на інший автобус (табло не змінено),
   * `off` — показ позначок на табло вимкнено. Немає — старіший бекенд
   */
  live?: 'shown' | 'other_bus' | 'off';
}

/** Звідки живі дані: позначка пасажира «Факт прибуття», GPS-поїздка «Маячка» чи GPS-трекер самого автобуса */
export type TransportLiveSource = 'report' | 'rider' | 'vehicle';

/** GET /transport/live — поправка часу рейсів і попередження «автобуса не було» (backend/src/transport-live.ts) */
export interface TransportLive {
  asOf: string;
  trips: {
    serviceDate: string;
    tripId: string;
    routeId: string;
    /** запізнення рейсу, с (від'ємне — раніше), −300…1800 */
    delaySec: number;
    lastStopId: string;
    /** час рейсу на тій зупинці за розкладом, HH:MM */
    lastStopScheduled: string;
    lastStopAt: string;
    lastSeenAt: string;
    source: TransportLiveSource;
    /** лише GPS «Маячка»: `live` — дані свіжі, `recent` — «за GPS N хв тому» */
    freshness?: 'live' | 'recent';
    /** лише GPS: скільки пасажирів у цьому автобусі */
    riders?: number;
    /** лише GPS: пройдені зупинки з миттю проїзду — «проїхав о …» на кожній */
    passed?: TransportLiveStopAt[];
    /**
     * лише трекер: поправка вперед згасає — на зупинці, до якої від місця виміру (`fadeFrom`, час рейсу там за
     * розкладом, HH:MM) за розкладом t секунд, зсув × e^(−t / fadeSec)
     */
    fadeFrom?: string;
    fadeSec?: number;
  }[];
  warnings: {
    serviceDate: string;
    tripId: string;
    routeId: string;
    stopId: string;
    scheduledTime: string;
    at: string;
    waitedMin: number | null;
    source: TransportLiveSource;
  }[];
  /** рейси поза графіком за GPS пасажирів (фаза 5 «Маячка») */
  extra: TransportLiveExtra[];
  /** участь у «Маячку» відкрита кожному, хто лишив номер на сайті */
  ridesOpen: boolean;
}

/** Зупинка й мить на ній, ISO */
export interface TransportLiveStopAt {
  stopId: string;
  at: string;
}

/** Рейс поза графіком за GPS пасажирів: від останньої пройденої зупинки до кінця лінії */
export interface TransportLiveExtra {
  id: string;
  routeId: string;
  direction: 'there' | 'back';
  variantId: string | null;
  lastStopId: string;
  lastStopAt: string;
  lastSeenAt: string;
  freshness: 'live' | 'recent';
  riders: number;
  toStopId: string | null;
  /** наступні зупинки з розрахунковим часом */
  ahead: TransportLiveStopAt[];
  source: 'rider';
}

/** Рядок налаштування живого табло (форма `SettingRowData` адмінського `SettingRow`) */
export interface TransportLiveSettingView {
  key: 'arrivals.delay' | 'arrivals.missed' | 'arrivals.ttlMin' | 'trackers.delay';
  kind: 'int' | 'bool';
  label: string;
  help: string;
  unit?: string;
  min?: number;
  max?: number;
  value: number | boolean;
  default: number | boolean;
  defaultSource: 'env' | 'code';
  stored: number | boolean | null;
  updatedAt: string | null;
  lockedBy: string | null;
}

export type ArrivalReportDays = 1 | 7 | 30 | 90;

export interface ArrivalReportView {
  id: number;
  kind: ArrivalReportKind;
  routeId: string;
  tripId: string;
  direction: 'there' | 'back';
  stopId: string;
  serviceDate: string;
  scheduledTime: string;
  actualTime: string | null;
  delayMin: number | null;
  waitedMin: number | null;
  source: 'route' | 'board';
  clientId: string | null;
  /** Id запису в outbox браузера; null — надіслано одразу або старий клієнт */
  clientEventId?: string | null;
  createdAt: string;
  /** Мить події (натискання; з офлайн-черги — раніше за createdAt), ISO; null — старі позначки */
  occurredAt?: string | null;
  /** Живе табло: trip — про цей рейс, other_bus — найпевніше інший автобус; null — старі позначки */
  liveStatus?: 'trip' | 'other_bus' | null;
}

/** Зовнішнє джерело розкладу, за яким стежить бекенд (GET /admin/transport/sources) */
export interface WatchedSource {
  key: string;
  kind: 'html-tables' | 'ckan';
  cityCode: string;
  label: string;
  url: string;
  /** Дата зміни за даними самого джерела */
  modified: string | null;
  lastCheckedAt: string | null;
  lastChangedAt: string | null;
  acknowledgedAt: string | null;
  /** Є зміна, яку ще не позначено переглянутою */
  pending: boolean;
  /** Що змінилось востаннє: номери маршрутів або файли набору */
  changed: string[];
  /** Докладно, якщо джерело розбирається парсером: «№6: − 07:00–07:25 …», «№6: + 07:05–07:30 …» */
  changeLines?: string[];
  parts: number;
  failCount: number;
  lastError: string | null;
}

/** GET /admin/transport/arrival-reports — зведення по рейсах на зупинках і останні звіти */
export interface ArrivalReportStats {
  days: ArrivalReportDays;
  total: number;
  arrived: number;
  missed: number;
  summary: {
    routeId: string;
    direction: 'there' | 'back';
    stopId: string;
    scheduledTime: string;
    arrived: number;
    missed: number;
    /** Скільки «приїхав» схожі на інший автобус (поза вікном рейсу); немає — старіший бекенд */
    otherBus?: number;
    avgDelay: number | null;
    minDelay: number | null;
    maxDelay: number | null;
    days: number;
    lastAt: string;
  }[];
  recent: ArrivalReportView[];
}

// --- «Доведе» · журнал питань (GET /admin/dovede/queries) ---
export type DovedeLogDays = 1 | 7 | 30 | 90;
/** fail — ШІ не відповів; disagree — браузер і Claude зрозуміли по-різному; unknown — невпізнані слова; no_place — немає «звідки» чи «куди»; other — не про дорогу */
export type DovedeLogFlag = 'fail' | 'disagree' | 'unknown' | 'no_place' | 'other';

export interface DovedeLogItem {
  id: number;
  createdAt: string;
  text: string;
  status: string;
  aiCalled: boolean;
  agree: boolean | null;
  latencyMs: number | null;
  model: string | null;
  promptVersion: string | null;
  error: string | null;
  local: import('@/pages/DovedePage/nlu/types').TripIntent | null;
  ai: import('@/pages/DovedePage/nlu/types').TripIntent | null;
  flags: DovedeLogFlag[];
}

export interface DovedeLog {
  days: DovedeLogDays;
  since: string;
  enabled: boolean;
  hasKey: boolean;
  dailyCap: number;
  callsToday: number;
  truncated: boolean;
  summary: {
    total: number;
    aiCalls: number;
    aiOk: number;
    aiFailed: number;
    agreed: number;
    disagreed: number;
    withUnknown: number;
    noPlace: number;
    medianLatencyMs: number | null;
    tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
    byStatus: { status: string; count: number }[];
    topUnknown: { word: string; count: number; example: string }[];
  };
  /** скільки питань за період пройшло фільтр (у `items` — лише останні) */
  matched: number;
  items: DovedeLogItem[];
}

/** «Доведе» · час авто між містами (GET /dovede/drive-time): сталий з адмінки й за годинами виїзду */
export interface DovedeDriveTime {
  fixedMinutes: number;
  /** traffic — хоча б одну годину пораховано із заторами */
  source: 'traffic' | 'fixed';
  minutes: Record<string, number>;
}

/** «Доведе» · транспорт Києва й Житомира в нашій базі (GET /admin/dovede/city) */
export interface DovedeCityStats {
  enabled: boolean;
  /** знайдене пишеться в базу */
  store: boolean;
  hasKey: boolean;
  callsToday: number;
  dailyCap: number;
  /** скільки днів збережена відповідь вважається свіжою (власник міняє в адмінці) */
  freshDays: number;
  /** значення з коду, поки власник не задав свого */
  freshDaysDefault?: number;
  /** ліміт зі змінної середовища (або з коду), коли в адмінці свого немає */
  dailyCapDefault?: number;
  /** власник задав ліміт в адмінці */
  dailyCapFromAdmin?: boolean;
  /** з чого склались сьогоднішні запити до Google; скільки людям відмовили через ліміт чи квоту */
  today?: { people: number; learn: number; refused: number };
  /** пауза після відмови Google: quota — 429, denied — 401 / 403 */
  blocked?: { until: string; reason: 'quota' | 'denied' } | null;
  /** збережених відповідей з Google, старших за строк свіжості (людям не віддаються) */
  staleRoutes?: number;
  /** фонове навчання оновлює їх саме (DOVEDE_CITY_REFRESH) */
  refresh?: boolean;
  /** остання відмова Google від запуску сервера: статус (429 — квота, 403 — доступ) і його власний текст */
  googleError?: { at: string; status: number; message: string } | null;
  archivedRoutes: number;
  routes: Array<{ city: string; source: string; count: number }>;
  lines: Array<{ city: string; count: number }>;
  stops: Array<{ city: string; count: number }>;
  demand: Array<{ city: string; from: string; to: string; asked: number; answered: boolean; lastAskedAt: string }>;
  /** пари, які люди питали, а відповіді немає (до 100 найчастіших; ключі — для повторної спроби обходом) */
  unanswered?: Array<{ city: string; fromKey: string; toKey: string; from: string; to: string; asked: number }>;
}

/** «Доведе» · одна збережена дорога місця (GET /admin/dovede/city/place/routes) */
export interface DovedeCityPlaceRoute {
  from: string;
  to: string;
  /** to — від точки до місця, from — від місця */
  dir: 'to' | 'from';
  dayType: string;
  hour: number;
  minutes: number;
  source: string;
  hits: number;
  fetchedAt: string;
  archived: boolean;
  /** «BUS 37», «TRAM 12» */
  lines: string[];
}

/** «Доведе» · пара, яку питали люди (GET /admin/dovede/city/demand) */
export interface DovedeCityDemandRow {
  city: string;
  fromKey: string;
  toKey: string;
  from: string;
  to: string;
  asked: number;
  answered: boolean;
  lastAskedAt: string;
}

/** «Доведе» · дані сторінки, змінені в адмінці (GET /admin/dovede/page-data) */
export interface DovedePageDataItem {
  key: string;
  label: string;
  help: string;
  /** змінено в адмінці; інакше діє типове з коду сторінки */
  changed: boolean;
  value: unknown;
  updatedAt: string | null;
}

/** «Доведе» · одне налаштування з розділу «Налаштування» (GET /admin/dovede/settings) */
export interface DovedeSettingView {
  key: string;
  group: 'access' | 'ai' | 'google' | 'learning';
  kind: 'int' | 'bool';
  label: string;
  help: string;
  unit?: string;
  min?: number;
  max?: number;
  /** м'яка межа: понад неї адмінка попереджає, а сервер записує лише з `confirm: true` */
  warnAbove?: number;
  warn?: string;
  value: number | boolean;
  default: number | boolean;
  defaultSource: 'env' | 'code';
  stored: number | boolean | null;
  updatedAt: string | null;
  lockedBy: string | null;
}

/** «Доведе» · кампанії навчання міста (backend/src/dovede/city-campaign.ts) */
/** Код міста навчання — із сервера (`GET /admin/dovede/city/cities`), тому рядок, а не перелік */
export type DovedeCampaignCity = string;
/** Місто навчання: код, назва й родовий («до Києва») */
export interface DovedeLearnCity {
  code: string;
  name: string;
  genitive: string;
}
export type DovedeCampaignDir = 'to' | 'from';

/** Що власник може поміняти в заготовці; години — `weekday@09,saturday@11` */
export interface DovedeCampaignOptions {
  origins?: string[];
  dirs?: DovedeCampaignDir[];
  main?: string;
  extra?: string;
  maxDepth?: number;
  places?: string;
}

export interface DovedeCampaignPreset {
  id: string;
  title: string;
  help: string;
  /** власник пише свій список місць */
  custom: boolean;
  /** години — свої в кожного місця («Освіжити застаріле»), власник їх не вибирає */
  ownSlots?: boolean;
  /** звірка свого розкладу з Google: пари зупинок датасету, у звіті — вердикти */
  check?: boolean;
  cities: Array<{
    city: DovedeCampaignCity;
    name: string;
    origins: string[];
    dirs: DovedeCampaignDir[];
    main: string;
    extra: string;
    maxDepth: number;
    /** усі точки висадки міста */
    points: Array<{ id: string; label: string }>;
  }>;
}

export interface DovedeCampaignPlanView {
  city: DovedeCampaignCity;
  origins: Array<{ id: string; label: string }>;
  dirs: DovedeCampaignDir[];
  main: string;
  extra: string;
  maxDepth: number;
  seeds: number;
  ownSlots?: boolean;
  check?: boolean;
}

export type DovedeCheckVerdict = 'same' | 'google_faster' | 'ours_faster' | 'other_line' | 'walk' | 'none';

/** Звірка свого розкладу з Google: вердикти по парах зупинок */
export interface DovedeCheckReport {
  pairs: number;
  answered: number;
  counts: Record<DovedeCheckVerdict, number>;
  byRoute: Array<{ routeNo: string; pairs: number; same: number; googleFaster: number; oursFaster: number; other: number }>;
  /** пари, де не збігається */
  rows: Array<{
    verdict: DovedeCheckVerdict;
    from: string;
    to: string;
    /** наші маршрути пари й найменший наш час, хв */
    routes: string[];
    ours: number;
    /** наш маршрут, яким поїхав Google, наш і його час */
    routeNo?: string;
    ownMin?: number;
    googleMin?: number;
    googleLines?: string[];
  }>;
}

/** Звіт після завершення кампанії */
export interface DovedeCampaignReport {
  byDepth: Array<{ depth: number; places: number }>;
  noRoute: string[];
  noRoutePct?: number;
  /** назви з відповідей, які обхід відкинув як сміття */
  filtered?: Array<{ name: string; count: number }>;
  /** підозрілих доріг у місті на момент завершення */
  suspicious?: number | null;
  /** «Звірити свій розклад з Google» */
  check?: DovedeCheckReport;
}

/** «Доведе» · підозріле місце у звіті якості (GET /admin/dovede/city/quality) */
export interface DovedeQualityItem {
  city: DovedeCampaignCity;
  key: string;
  label: string;
  /** `line_not_running`, `rail_in_city` — лише місто зі своїм розкладом (Коростень); `kpt_not_running` — Київ */
  reasons: Array<{ code: 'next_to_point' | 'near_far_points' | 'asymmetric' | 'walk_only' | 'line_not_running' | 'rail_in_city' | 'kpt_not_running'; text: string }>;
  routes: Array<{ origin: string; originLabel: string; dir: DovedeCampaignDir; dayType: string; hour: number; minutes: number; rides: number; lines?: string[] }>;
}

/** «Доведе» · Київ: лінії Google у збережених відповідях проти наших даних (GET /admin/dovede/city/lines) */
export type DovedeLineKind = 'kpt' | 'taxi' | 'metro' | 'ring' | 'rail' | 'funicular' | 'none';
export interface DovedeKyivLines {
  roads: number;
  lines: Array<{ mode: string; line: string; kind: DovedeLineKind; rides: number; roads: number; name?: string }>;
  byKind: Record<DovedeLineKind, { lines: number; rides: number }>;
}

export interface DovedeQualityReport {
  items: DovedeQualityItem[];
  /** скільки місць перевірено й скільки власник визнав нормальними */
  places: number;
  okPlaces: number;
}

/** Оцінка до старту (POST /admin/dovede/city/campaigns/preview) */
export interface DovedeCampaignEstimate {
  places: number;
  asks: number;
  /** треба Google / уже знаємо / пропускаємо */
  google: number;
  free: number;
  skipped: number;
  extraSlots: number;
  maxDepth: number;
  /** запитів до Google усього — від і до */
  low: number;
  high: number;
  /** пропоновані бюджет і денна частка */
  budget: number;
  dailyBudget: number;
  days: number;
  cap: number;
  callsToday: number;
  reserve: number;
}

export interface DovedeCampaignPreview {
  title: string;
  plan: DovedeCampaignPlanView;
  estimate: DovedeCampaignEstimate;
}

export type DovedeCampaignStatus = 'running' | 'waiting' | 'paused' | 'done' | 'cancelled';

export interface DovedeCampaign {
  id: number;
  city: string;
  preset: string;
  title: string;
  status: DovedeCampaignStatus | string;
  /** cap | daily | quota | denied | errors | disabled */
  waitReason: string | null;
  waitUntil: string | null;
  /** finished | budget | cancelled */
  stopReason: string | null;
  budget: number;
  dailyBudget: number;
  googleCalls: number;
  spentToday: number;
  asked: number;
  ok: number;
  fromDb: number;
  noRoute: number;
  failed: number;
  places: number;
  /** питань у черзі */
  left: number;
  /** кампанія стоїть у черзі за цією (сервер веде одну за раз); null — іде сама або не активна */
  queuedBehind?: { id: number; title: string } | null;
  lastError: string | null;
  plan: DovedeCampaignPlanView;
  report: DovedeCampaignReport | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface DovedeCampaignDetail extends DovedeCampaign {
  asks: Record<string, number>;
  byDepth: Array<{ depth: number; places: number }>;
  recent: Array<{
    place: string;
    origin: string;
    dir: DovedeCampaignDir | string;
    depth: number;
    slot: string;
    status: string;
    source: string | null;
    minutes: number | null;
    google: boolean;
    added: number;
    at: string | null;
    /** звірка: вердикт по парі; null — відповіді ще немає */
    verdict?: DovedeCheckVerdict | null;
  }>;
}

export interface DovedeCampaignList {
  campaigns: DovedeCampaign[];
  google: { calls: number; cap: number; reserve: number };
}

/** «Доведе» · місце словами зі збереженими дорогами містом (GET /admin/dovede/city/places) */
export interface DovedeCityPlace {
  city: string;
  /** ключ у базі: слова людини малими літерами */
  key: string;
  label: string;
  /** збережені дороги з Google, які віддаємо */
  routes: number;
  archivedRoutes: number;
  /** найкоротша й найдовша збережена дорога, хв */
  minMinutes: number | null;
  maxMinutes: number | null;
  /** null — місце не в архіві */
  archivedAt: string | null;
}

/** «Доведе» · примітки оголошень водіїв за період (GET /admin/dovede/pickups) — без імен і телефонів */
export interface DovedePickups {
  days: number;
  total: number;
  routes: Array<{ route: string; total: number; withNote: number }>;
  notes: Array<{ route: string; note: string; count: number }>;
}

/** «Доведе» · синонім з адмінки: фраза, якою люди називають місце, → id місця */
export interface DovedeSynonymRow {
  id: number;
  phrase: string;
  placeId: string;
  createdAt: string;
}

/** «Час у дорозі за GPS» (backend/src/transport-gps-times.ts) */
export interface GpsRunSpan {
  fromStopId: string;
  toStopId: string;
  fromName: string;
  toName: string;
  meters: number;
  ourSec: number;
  gpsSec: number | null;
  passes: number;
  confidence: 'ok' | 'few' | 'none';
}
export interface GpsRunDirection {
  direction: 'there' | 'back';
  meters: number;
  ourSec: number;
  gpsSec: number | null;
  covered: number;
  timetableSec: number | null;
  passes: number;
  /** з них — проїзди між зупинками з поїздок «Маячка»; немає — старіший бекенд */
  riderPasses?: number;
  spans: GpsRunSpan[];
}
export interface GpsRunRoute {
  routeId: string;
  routeNo: string;
  points: number;
  directions: GpsRunDirection[];
}
export interface GpsRunTimesReport {
  cityCode: string;
  days: number;
  points: number;
  /** завершених поїздок «Маячка» за період; немає — старіший бекенд */
  rides?: number;
  from: string | null;
  to: string | null;
  revision: string | null;
  routes: GpsRunRoute[];
  unknownRouteNos: string[];
  /** звірка хвилин з Google (остання кампанія «Звірити свій розклад з Google»); null — її ще не було */
  timeCheck?: GpsTimeCheck | null;
}

/** Час ділянки трьома джерелами (backend/src/transport-time-check.ts): GPS головний, Google — друга думка */
export interface GpsTimeCandidate {
  routeNo: string;
  direction: 'there' | 'back';
  from: string;
  to: string;
  ourMin: number;
  gpsMin: number | null;
  googleMin: number | null;
  /** recalc — GPS і Google разом проти нас; gps — так каже GPS; ok — GPS підтверджує нас; google_only — GPS нема, Google інакше */
  verdict: 'recalc' | 'gps' | 'ok' | 'google_only';
  weak: boolean;
}

export interface GpsTimeCheck {
  campaignId: number;
  finishedAt: string | null;
  candidates: GpsTimeCandidate[];
}

/** Вкладка «Люди» (/admin/people, Docs/people.md): людина єдиної бази в списку */
export interface PeopleRow {
  id: number;
  firstSeenAt: string;
  firstSource: string;
  firstKind: string;
  firstPlaceType: string | null;
  firstPlaceId: string | null;
  firstPlaceName: string | null;
  firstCity: string | null;
  lastSeenAt: string;
  events: number;
  activeDays: number;
  sources: string[];
  kinds: string[];
  cities: string[];
  personId: number | null;
  fullName: string | null;
  phone: string | null;
  /** Номер пасажира транспорту в кожному місті, де людина сканувала наклейки (людина в базі — `id`, наскрізний) */
  passengers: Array<{ city: string; number: number }>;
}

export interface PeopleList {
  total: number;
  rows: PeopleRow[];
}

/** Плитки й розподіли першого візиту (київський час) для того самого фільтра, що й список */
export interface PeopleOverview {
  total: number;
  withPhone: number;
  crossService: number;
  returning: number;
  byHour: number[];
  byWeekday: number[];
  byDay: Array<{ day: string; n: number }>;
  byFirstKind: Array<{ kind: string; n: number }>;
  byFirstPlace: Array<{ placeType: string | null; placeId: string; placeName: string | null; city?: string | null; n: number }>;
  kinds: string[];
  sources: string[];
  cities: string[];
}

/** Місце бази людей (зупинка з назвою з датасету міста чи заклад) і скільки людей там були — список фільтра «Місце» */
export interface PeoplePlace {
  placeType: string | null;
  placeId: string;
  placeName: string | null;
  city: string | null;
  people: number;
}

export interface PeopleEventItem {
  id: number;
  source: string;
  kind: string;
  occurredAt: string;
  cityCode: string | null;
  placeType: string | null;
  placeId: string | null;
  placeName: string | null;
  detail: Record<string, unknown> | null;
}

/** Картка людини: підсумки, ідентифікатори (id браузера — лише початок), номер, історія найновішими першими */
export interface PeopleCard extends Omit<PeopleRow, 'fullName' | 'phone' | 'events'> {
  /** Скільки подій у людини всього (історія нижче — до 1000 останніх) */
  eventCount: number;
  person: { id: number; fullName: string | null; phoneNormalized: string; telegramUsername: string | null } | null;
  identities: Array<{ source: string; externalId: string; linkedVia: string; createdAt: string }>;
  events: PeopleEventItem[];
  eventsShown: number;
}

// ── «Маячок»: поїздка пасажира з GPS телефона (backend routes/transport-rides.ts) ─────────────────────────────

/** Чи може цей браузер почати поїздку: `GET /transport/rides/config` (він же аварійний вимикач) */
export interface RideConfig {
  enabled: boolean;
  allowed: boolean;
  /** чому ні: `off` — вимкнено, `phone` — браузер не лишав номера, `testers` — номер не у списку, `blocked` — відключено */
  reason: 'off' | 'phone' | 'testers' | 'blocked' | null;
  consentVersion?: string;
  sendEverySec?: number;
  minStops?: number;
  /** правила балів (фаза 4) */
  reward?: RideRewardRules;
  /** баланс людини й зарахованих сьогодні поїздок; null — номер невідомий */
  points?: { balance: number; todayCredited: number } | null;
}

export interface RideRewardRules {
  tiers: Array<{ minStops: number; points: number }>;
  dailyLimit: number;
  payoutPoints: number;
  payoutUah: number;
}

/** credited — нараховано; short — замало зупинок; daily — денний ліміт; budget — бюджет місяця; trip — межа на рейс; blocked; void */
export type RideRewardStatus = 'credited' | 'short' | 'daily' | 'budget' | 'trip' | 'blocked' | 'void';

/** Що завершена поїздка дала в балах (backend rides/rewards.ts RewardView) */
export interface RideReward {
  status: RideRewardStatus;
  points: number;
  /** баланс людини на мить запиту (не «одразу після поїздки») */
  balance: number;
  payoutPoints: number;
  payoutUah: number;
  /** виплата, яку створила саме ця поїздка (дотягла до порогу); лише за нею екран обіцяє поповнення */
  payout?: { points: number; uah: number; status: 'due' | 'paid' } | null;
}

export type RidePhase = 'waiting' | 'riding' | 'ended';
export type RideEndReason = 'alighted' | 'off_route' | 'stalled' | 'silent' | 'no_boarding' | 'user' | 'expired' | 'replaced';

/** Поїздка очима сторінки: без координат і без секрету */
export interface RideView {
  rideId: number;
  status: 'active' | 'ended';
  phase: RidePhase;
  endReason: RideEndReason | null;
  routeId: string;
  startedAt: string;
  endedAt: string | null;
  stopsCounted: number;
  minStops: number;
  board: { stopId: string | null; at: string; seated: boolean } | null;
  line: { key: string; direction: 'there' | 'back'; variantId: string | null } | null;
  lastStopId: string | null;
  nextStopId: string | null;
  trip: { tripId: string; serviceDate: string; status: string } | null;
  /**
   * «Схоже, ви вийшли»: сервер бачить вихід на `stopId`, але тримає поїздку до `until` (автобус міг повзти в заторі).
   * `at` — мить, коли вихід підтвердився; «Ні, я ще їду» відповідає саме на нього; `since` — коли сервер уперше його
   * побачив (від неї рахується строк `until`). Старий сервер поля не має.
   */
  alighting?: { stopId: string; at: string; since?: string; until: string } | null;
  sendEverySec: number;
  /** бали завершеної поїздки людини з номером (фаза 4); поки триває — null */
  reward?: RideReward | null;
}

/** Точка GPS у пакеті: `t` — годинник телефона, мс */
export interface RideFix {
  t: number;
  lat: number;
  lng: number;
  acc?: number;
}

export interface AdminRideLeg {
  key: string;
  direction: 'there' | 'back';
  variantId: string | null;
  startAt: string;
  endAt: string;
  stops: number;
  binding: string;
  tripId: string | null;
  serviceDate: string | null;
  lateMin: number | null;
}

/** Рядок списку поїздок в адмінці (`GET /admin/transport/rides`) */
export interface AdminRideRow {
  cityCode: string;
  id: number;
  clientId: string;
  personId: number | null;
  routeId: string;
  routeNo: string;
  pickedTripId: string | null;
  boardStopId: string | null;
  datasetRevision: string | null;
  consentVersion: string;
  status: 'active' | 'finalizing' | 'ended';
  phase: RidePhase;
  endReason: RideEndReason | null;
  startedAt: string;
  lastBatchAt: string | null;
  endRequestedAt: string | null;
  /** людина відповіла «Ні, я ще їду» на «Схоже, ви вийшли» (остання відповідь) */
  stillRidingAt?: string | null;
  /** поїздка ще жива, а сервер уже бачить вихід — чекає відповіді чи строку */
  alighting?: { stopId: string; at: string } | null;
  endedAt: string | null;
  rawPurgedAt: string | null;
  fixCount: number;
  stopsCounted: number;
  /** що поїздка дала в балах; null — без нагороди (власник без номера, ще не завершено) */
  reward?: { status: RideRewardStatus; points: number; voidReason: string | null } | null;
  fromStopId: string | null;
  toStopId: string | null;
  legs: AdminRideLeg[];
}

/** Ланцюжок плану поїздки: точки лінії маршруту з координатами (технічні — без зупинки) */
export interface AdminRidePlanChain {
  key: string;
  direction: 'there' | 'back';
  variantId: string | null;
  ids: string[];
  technical: boolean[];
  lat: number[];
  lng: number[];
}

/** Одна поїздка з планом і треком (`GET /admin/transport/rides/:id`) */
export interface AdminRideDetail {
  ride: AdminRideRow;
  summary: unknown;
  plan: { chains?: AdminRidePlanChain[] } | null;
  track: Array<{ at: string; lat: number; lng: number; speed: number; accuracy: number | null }>;
}

/** Налаштування `transport.rides`: `value` — що записав власник, `config` — що діє */
/** Правила балів у налаштуванні `transport.rides` (backend rides/config.ts `RideRewardConfig`) */
export interface RideRewardSetting {
  tiers: Array<{ minStops: number; points: number }>;
  dailyLimit: number;
  /** балів на місяць у місті на всіх; null — без межі */
  monthlyBudget: number | null;
  payoutPoints: number;
  payoutUah: number;
  /** оплачуваних поїздок на один рейс; null — без межі */
  perTripLimit: number | null;
}

export interface RideSettingsView {
  value: Record<string, unknown>;
  config: {
    enabled: boolean;
    access: 'testers' | 'phone';
    testers: string[];
    /** відключені номери: поїздки не стартують, бали не нараховуються (фаза 4) */
    blocked: string[];
    cities: string[];
    /** `alightHoldSec` — строк питання «Схоже, ви вийшли», с (старий сервер поля не має) */
    session: { sendEverySec: number; maxRideSec: number; maxFixes: number; lateBatchSec: number; alightHoldSec?: number };
    reward: RideRewardSetting;
    /** фаза 5: час рейсів за GPS пасажирів — на публічному табло */
    publicDelays?: boolean;
    /** фаза 5: рейси поза графіком — на публічному табло */
    publicUnscheduled?: boolean;
    unscheduledConfidence?: RideUnscheduledConfidence;
  };
  defaults: RideSettingsView['config'];
  updatedAt: string | null;
}

export type RidePayoutStatus = 'due' | 'paid' | 'cancelled';

/** Коли показувати рейс поза графіком: ніколи / після двох зупинок, двох пасажирів чи вже баченого рейсу / одразу */
export type RideUnscheduledConfidence = 'off' | 'two_stops' | 'immediate';

/** Адмінка «Маячка»: бали й виплати міста (backend rides/rewards.ts `rewardsOverview`) */
export interface AdminRideRewards {
  cityCode: string;
  /** київський місяць `YYYY-MM` */
  month: string;
  rules: RideRewardSetting;
  budget: { used: number; limit: number | null };
  people: Array<{
    personId: number;
    phone: string | null;
    name: string | null;
    blocked: boolean;
    /** поїздок із рядком нарахування */
    rides: number;
    /** із них зараховано */
    credited: number;
    /** балів зараховано */
    earned: number;
    /** балів у виплатах `paid` */
    paid: number;
    /** балів у виплатах, що чекають */
    due: number;
    balance: number;
    lastAt: string;
  }>;
  payouts: Array<{ id: number; personId: number; phone: string | null; seq: number; points: number; uah: number; status: RidePayoutStatus; note: string | null; createdAt: string; paidAt: string | null }>;
  recent: Array<{ rideId: number; personId: number; phone: string | null; day: string; status: RideRewardStatus; points: number; stops: number; voidReason: string | null; createdAt: string }>;
  truncated: boolean;
}

/* ── «Маячок», фаза 3 «у тіні» (backend/src/rides/live.ts, accuracy.ts, findings.ts) ── */

export type RideFreshness = 'live' | 'recent' | 'stale';

/** Рейс із розкладу, час якого табло виправило б за поїздками */
export interface AdminLiveRiderTrip {
  serviceDate: string;
  tripId: string;
  routeId: string;
  delaySec: number;
  lastStopId: string | null;
  lastStopScheduled: string | null;
  lastSeenAt: string;
  freshness: RideFreshness;
  source: 'rider';
  rideIds: number[];
  riders: number;
}

/** Поїздка, якої табло не показало б: непевна привʼязка або суперечить іншому пасажирові */
export interface AdminLiveHeld {
  rideId: number;
  routeId: string;
  serviceDate: string;
  tripId: string;
  delaySec: number;
  lastSeenAt: string;
  freshness: RideFreshness;
  reason: 'ambiguous' | 'conflict';
  other: { tripId: string; serviceDate: string } | { rideId: number } | null;
  gapM: number | null;
}

/** Рейс поза графіком: від останньої пройденої зупинки до кінця лінії */
export interface AdminLiveExtra {
  rideIds: number[];
  routeId: string;
  direction: 'there' | 'back';
  variantId: string | null;
  lastStopId: string;
  lastStopAt: string;
  lastSeenAt: string;
  freshness: RideFreshness;
  stopsWithDwell: number;
  riders: number;
  /** такий самий рейс уже бачили в цей тип дня (знахідки графіка; фаза 5) */
  seenBefore?: boolean;
  /** показали б людям за порогом упевненості */
  shown: boolean;
}

/** GET /admin/transport/live — що табло показало б із поїздок поруч із позначками «Факт прибуття» */
export interface AdminTransportLive {
  cityCode: string;
  asOf: string;
  rides: { trips: AdminLiveRiderTrip[]; held: AdminLiveHeld[]; extra: AdminLiveExtra[] };
  reports: Pick<TransportLive, 'trips' | 'warnings'>;
  /** що з цього бачать люди зараз */
  shown: { reportsDelay: boolean; reportsMissed: boolean; ridesDelays: boolean; ridesUnscheduled: boolean; unscheduledConfidence: 'off' | 'two_stops' | 'immediate' };
}

export interface RideErrorStats {
  n: number;
  maeSec: number | null;
  p90Sec: number | null;
  biasSec: number | null;
}

export type RideHorizonBucket = '0-5' | '5-10' | '10-20' | '20+';

export interface RideAccuracyRow {
  bucket: RideHorizonBucket | 'all';
  model: RideErrorStats;
  schedule: RideErrorStats;
}

export interface RideAccuracyTable {
  rows: RideAccuracyRow[];
  total: RideAccuracyRow;
  /** прогноз точніший за розклад; null — пар замало */
  better: boolean | null;
}

/** GET /admin/transport/rides/accuracy */
export interface RideAccuracyReport {
  cityCode: string;
  days: number;
  truncated: boolean;
  rides: number;
  legs: number;
  ride: RideAccuracyTable;
  reports: RideAccuracyTable;
  agreement: RideErrorStats & { pairs: Array<{ serviceDate: string; tripId: string; stopId: string; rideId: number; diffSec: number }> };
}

/** Живий час за трекерами (Docs/korosten-live-roadmap.md): що з автобусом фіду зараз */
export type TrackerState = 'trip' | 'ambiguous' | 'conflict' | 'unscheduled' | 'standing' | 'off_line' | 'unknown_route';

export interface AdminTrackerVehicle {
  vehicleId: string;
  /** держномер — лише в адмінці */
  plate: string;
  /** номер маршруту з фіду, як є */
  routeNo: string;
  routeId: string | null;
  state: TrackerState;
  lastPointAt: string;
  chainKey: string | null;
  direction: 'there' | 'back' | null;
  serviceDate: string | null;
  tripId: string | null;
  /** відправлення рейсу за розкладом, HH:MM */
  tripDeparture: string | null;
  delaySec: number | null;
  cost: number | null;
  runnerUp: { tripId: string; serviceDate: string } | null;
  lastStopId: string | null;
  lastStopAt: string | null;
  lastSeenAt: string | null;
  freshness: RideFreshness | null;
  movingPoints: number;
  conflictWith: string | null;
}

/** Рейс із поправкою за трекером — те, що табло показало б */
export interface TrackerTrip {
  serviceDate: string;
  tripId: string;
  routeId: string;
  delaySec: number;
  lastStopId: string;
  lastStopScheduled: string;
  lastStopAt: string;
  lastSeenAt: string;
  freshness: 'live' | 'recent';
  /** час рейсу за розкладом у місці виміру зсуву, HH:MM, і стала згасання поправки вперед, с */
  fadeFrom: string;
  fadeSec: number;
  passed: TransportLiveStopAt[];
  source: 'vehicle';
}

/** Вердикт звіту точності для одного маршруту: чи йде він на табло */
export interface TrackerBoardRoute {
  routeId: string;
  /** прогноз точніший за розклад; null — пар замало */
  better: boolean | null;
  pairs: number;
}

/** Показ часу з трекерів на табло міста: перемикач `trackers.delay` і маршрути, які пускає звіт за 7 діб */
export interface TrackerBoard {
  enabled: boolean;
  /** коли пораховано вердикт, ISO */
  at: string;
  days: number;
  /** id маршрутів, які йдуть на табло */
  shown: string[];
  routes: TrackerBoardRoute[];
  /** звіт не порахувався — на табло нічого з трекерів */
  failed: boolean;
}

/** GET /admin/transport/trackers/live */
export interface AdminTrackersLive {
  cityCode: string;
  asOf: string;
  revision: string | null;
  trips: TrackerTrip[];
  vehicles: AdminTrackerVehicle[];
  board: TrackerBoard;
}

export interface TrackerDelayStats {
  n: number;
  medianSec: number | null;
  p10Sec: number | null;
  p90Sec: number | null;
}

/** Частка пар, де автобус прийшов раніше за показане більш ніж на хвилину, % */
export interface TrackerEarlierShare {
  model: number | null;
  schedule: number | null;
}

export interface TrackerRouteAccuracy {
  routeId: string;
  movingPoints: number;
  trip: number;
  ambiguous: number;
  unscheduled: number;
  delay: TrackerDelayStats;
  table: RideAccuracyTable;
  earlier: TrackerEarlierShare;
}

/** GET /admin/transport/trackers/accuracy */
export interface TrackerAccuracyReport {
  cityCode: string;
  days: number;
  from: string | null;
  to: string | null;
  revision: string | null;
  points: number;
  vehicles: number;
  vehicleDays: number;
  unknownRouteNos: string[];
  movingPoints: number;
  states: { trip: number; ambiguous: number; unscheduled: number };
  delay: TrackerDelayStats;
  table: RideAccuracyTable;
  earlier: TrackerEarlierShare;
  routes: TrackerRouteAccuracy[];
}

export type FindingDayType = 'weekday' | 'saturday' | 'sunday';

export interface UnscheduledFinding {
  kind: 'unscheduled';
  dayType: FindingDayType;
  routeId: string;
  chainKey: string;
  direction: 'there' | 'back';
  variantId: string | null;
  departure: string;
  earliest: string;
  latest: string;
  dates: string[];
  sightings: number;
  rides: number;
  reports: number;
  rideIds: number[];
  nearest: { tripId: string; departure: string; diffMin: number } | null;
}

export interface ShiftFinding {
  kind: 'shift';
  dayType: FindingDayType;
  routeId: string;
  tripId: string;
  direction: 'there' | 'back' | null;
  departure: string | null;
  medianMin: number;
  minMin: number;
  maxMin: number;
  dates: string[];
  rides: number;
  reports: number;
  suggested: string | null;
}

export interface NotSeenFinding {
  kind: 'not_seen';
  dayType: FindingDayType;
  routeId: string;
  tripId: string;
  direction: 'there' | 'back' | null;
  departure: string | null;
  dates: string[];
  reports: number;
}

/** GET /admin/transport/rides/findings — знахідки графіка */
export interface RideFindingsReport {
  cityCode: string;
  days: number;
  rides: number;
  reports: number;
  truncated: boolean;
  unscheduled: UnscheduledFinding[];
  shifts: ShiftFinding[];
  notSeen: NotSeenFinding[];
}
