import { API_URL } from '@/utils/constants';
import { telegramLoginHeaders } from '@/utils/telegramLogin';
import { configureRouteNames } from '@/utils/routeNames';
import { purgeStaleAdminTokens, readAdminToken, writeAdminToken } from '@/utils/adminTokenStorage';
import { configureRouteColors } from '@/pages/LocalTransportPage/routeColors';
import { DEFAULT_TRANSPORT_CITY, cityField, cityQuery } from '@/site/transportCity';
import type {
  Schedule,
  Booking,
  Availability,
  BookingFormData,
  ScheduleFormData,
  ViberListing,
  AdminViberListing,
  PoputkySearchResponse,
  ViberListingFormData,
  TelegramScenariosResponse,
  RideShareRequestFromSiteResponse,
  AnnounceDraftResponse,
  Person,
  ArchivePersonResponse,
  PersonDataArchiveSummary,
  PersonDataArchiveDetail,
  PersonWithCounts,
  TelegramUserSendError,
  RefreshPersonNamesResponse,
  CheckPersonUsernamesResponse,
  UserProfile,
  ViberAnalyticsSummaryResponse,
  ViberAnalyticsPromoScenariosResponse,
  SendPersonPromoResponse,
  BehaviorPromoScenarioKey,
  PhoneCheckAnalyzeResponse,
  PhoneLookupReport,
  PeopleList,
  PeopleOverview,
  PeopleCard,
  PeoplePlace,
  AdminReferralReport,
  PersonReferralDetails,
  ReferralBudgetStatus,
  ReferralInvitesPage,
  ReferralPersonSearchHit,
  ReferralRewardRow,
  RideCompletionProofRow,
  LunchDayPeople,
  LunchDaySummary,
  LunchMenuImportResult,
  LunchReparseReport,
  NotificationSettings,
  NotificationSettingsPatch,
  NotificationSettingsUsage,
  StickerScanStats,
  StickerScanResult,
  PassengerGiftState,
  StickerPeopleStats,
  PeopleWallSnapshot,
  RideWallSnapshot,
  StickerWallSnapshot,
  AdEventBody,
  AdWallSnapshot,
  StickerSide,
  StickerStatsDays,
  StickerReturnBody,
  ArrivalReportBody,
  ArrivalReportResult,
  ArrivalReportDays,
  ArrivalReportStats,
  WatchedSource,
  DeleteAccountResponse,
  RideConfig,
  RideView,
  RideFix,
  AdminRideRow,
  AdminRideDetail,
  RideSettingsView,
} from '@/types';
import type { TransportDataset } from './transportDataset';


/** Скільки чекати датасет транспорту, поки сторінка не перейде на локальну копію (Docs/transport-pwa-2026-10.md) */
export const TRANSPORT_DATASET_TIMEOUT_MS = 15_000;
class ApiClient {
  private baseUrl: string;
  private authToken: string | null = null;
  /** «Доведе»: токен пароля запрошених (X-Dovede-Token) — лише в памʼяті, сховище веде сторінка */
  private dovedeToken: string | null = null;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
    // Завантажуємо токен з localStorage при ініціалізації; токени під старими назвами ключа
    // стираються — так усі браузери виходять з адмінки без зміни пароля (utils/adminTokenStorage.ts)
    if (typeof window !== 'undefined') {
      purgeStaleAdminTokens();
      this.authToken = readAdminToken();
    }
  }

  setAuthToken(token: string | null) {
    this.authToken = token;
    if (typeof window !== 'undefined') {
      writeAdminToken(token);
    }
  }

  getAuthToken(): string | null {
    return this.authToken;
  }

  private async request<T>(
    endpoint: string,
    options?: RequestInit
  ): Promise<T> {
    const url = `${this.baseUrl}${endpoint}`;
    const headers = new Headers(options?.headers);
    // Тіло за замовчуванням JSON, але не ламаємо вже заданий Content-Type. Без тіла (GET) заголовка нема:
    // на крос-доменному API він робив кожен GET «непростим» — зайвий preflight перед датасетом транспорту
    if (options?.body != null && !headers.has('Content-Type') && !(options.body instanceof FormData)) {
      headers.set('Content-Type', 'application/json');
    }

    // Додаємо токен авторизації для адмін endpoints
    if (this.authToken) {
      headers.set('Authorization', this.authToken);
    }

    const response = await fetch(url, {
      ...options,
      headers,
    });

    if (!response.ok) {
      const text = await response.text();
      let errorMessage = `Помилка ${response.status}`;
      try {
        const error = text ? JSON.parse(text) : {};
        errorMessage = error.error || error.message || errorMessage;
        // Деталі валідації (напр. PUT /transport/dataset) — щоб адмін бачив, який запис зламаний
        if (Array.isArray(error.details) && error.details.length) {
          const shown = error.details.slice(0, 3).map(String).join('; ');
          const more = error.details.length > 3 ? ` (+${error.details.length - 3})` : '';
          errorMessage = `${errorMessage}: ${shown}${more}`;
        }
      } catch {
        if (text && text.length < 200) errorMessage = text;
      }
      // status — щоб викликач розрізняв, напр., 409 «датасет змінився» від решти помилок
      throw Object.assign(new Error(errorMessage), { status: response.status });
    }

    if (response.status === 204) {
      return undefined as T;
    }

    const text = await response.text();
    if (!text) return undefined as T;
    return JSON.parse(text) as T;
  }

  // Schedule endpoints
  async getSchedules(
    route?: string,
    opts?: { vehicleType?: string; date?: string; fromCode?: string; toCode?: string }
  ): Promise<Schedule[]> {
    const params = new URLSearchParams();
    if (route) params.set('route', route);
    if (opts?.vehicleType) params.set('vehicleType', opts.vehicleType);
    if (opts?.date) params.set('date', opts.date);
    if (opts?.fromCode) params.set('fromCode', opts.fromCode);
    if (opts?.toCode) params.set('toCode', opts.toCode);
    const qs = params.toString();
    return this.request<Schedule[]>(qs ? `/schedules?${qs}` : '/schedules');
  }

  async createSchedule(data: ScheduleFormData): Promise<Schedule> {
    return this.request<Schedule>('/schedules', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateSchedule(id: number, data: ScheduleFormData): Promise<Schedule> {
    return this.request<Schedule>(`/schedules/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  }

  async deleteSchedule(id: number): Promise<void> {
    return this.request<void>(`/schedules/${id}`, {
      method: 'DELETE',
    });
  }

  async getTripPoints(opts?: { appearInFromTo?: boolean; appearInPoputky?: boolean }): Promise<import('@/types').TripPoint[]> {
    const params = new URLSearchParams();
    if (opts?.appearInFromTo) params.set('appearInFromTo', 'true');
    if (opts?.appearInPoputky) params.set('appearInPoputky', 'true');
    const qs = params.toString();
    return this.request(`/trip-points${qs ? `?${qs}` : ''}`);
  }

  async getTripRoutes(opts?: { corridors?: boolean; variants?: boolean }): Promise<import('@/types').TripRoute[]> {
    const params = new URLSearchParams();
    if (opts?.corridors) params.set('corridors', 'true');
    if (opts?.variants) params.set('variants', 'true');
    const qs = params.toString();
    return this.request(qs ? `/trip-routes?${qs}` : '/trip-routes');
  }

  /** Unique OD pairs from TripRoutes (corridor terminals + along-variant stops). */
  async getOdPairs(): Promise<
    Array<{
      fromCode: string;
      toCode: string;
      fromNameUk: string;
      toNameUk: string;
      labelUk: string;
      corridorTripRouteId: number | null;
      sourceTripRouteId: number;
    }>
  > {
    return this.request('/od-pairs');
  }

  async createTripRoute(data: {
    startPointId: number;
    endPointId: number;
    viaPointIds?: number[];
    labelUk?: string;
    stopOffsets?: Array<{ pointId: number; departureOffsetMinutes: number | null }>;
  }): Promise<import('@/types').TripRoute> {
    return this.request('/trip-routes', { method: 'POST', body: JSON.stringify(data) });
  }

  async updateTripRoute(
    id: number,
    data: Partial<{
      startPointId: number;
      endPointId: number;
      viaPointIds: number[];
      labelUk: string;
      /** «Авто в дорозі, хв»; null — прибрати */
      carDurationMinutes: number | null;
      stopOffsets: Array<{ pointId: number; departureOffsetMinutes: number | null }>;
    }>
  ): Promise<import('@/types').TripRoute> {
    return this.request(`/trip-routes/${id}`, { method: 'PUT', body: JSON.stringify(data) });
  }

  async deleteTripRoute(id: number): Promise<void> {
    return this.request(`/trip-routes/${id}`, { method: 'DELETE' });
  }

  async rebindScheduleTripRoutes(): Promise<{
    updated: number;
    unchanged: number;
    errors: Array<{ id: number; error: string }>;
  }> {
    return this.request('/schedules-rebind-trip-routes', { method: 'POST', body: '{}' });
  }

  async previewScheduleTimetable(data?: {
    pages?: Array<{ url: string; html: string }>;
  }): Promise<import('@/types').TimetablePreviewResponse> {
    return this.request('/schedules/timetable-preview', {
      method: 'POST',
      body: JSON.stringify(data ?? {}),
    });
  }

  async applyScheduleTimetable(data: {
    previewToken: string;
    scheduleIds: number[];
  }): Promise<{ updated: number; conflicts: Array<{ scheduleId: number; error: string }> }> {
    return this.request('/schedules/timetable-apply', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async createTripPoint(data: {
    code: string;
    nameUk: string;
    requiredOnTrip?: boolean;
    appearInFromTo?: boolean;
    appearInPoputky?: boolean;
    hasLocalTransport?: boolean;
    sortOrder?: number;
    quickDirectPointIds?: number[];
  }): Promise<import('@/types').TripPoint> {
    return this.request('/trip-points', { method: 'POST', body: JSON.stringify(data) });
  }

  async updateTripPoint(
    id: number,
    data: Partial<{
      code: string;
      nameUk: string;
      requiredOnTrip: boolean;
      appearInFromTo: boolean;
      appearInPoputky: boolean;
      hasLocalTransport: boolean;
      sortOrder: number;
      quickDirectPointIds: number[];
    }>
  ): Promise<import('@/types').TripPoint> {
    return this.request(`/trip-points/${id}`, { method: 'PUT', body: JSON.stringify(data) });
  }

  async deleteTripPoint(id: number): Promise<void> {
    return this.request(`/trip-points/${id}`, { method: 'DELETE' });
  }

  /** Телефон підтримки для уточнення бронювання (з графіка; для напрямків з Києвом) */
  async getSchedulesSupportPhone(): Promise<{ supportPhone: string | null }> {
    return this.request<{ supportPhone: string | null }>('/schedules-support-phone');
  }

  /** Preferred availability lookup by schedule id (route string deprecated as SoT). */
  async checkAvailabilityByScheduleId(scheduleId: number, date: string): Promise<Availability> {
    return this.request<Availability>(
      `/schedules/by-id/${scheduleId}/availability?date=${encodeURIComponent(date)}`
    );
  }

  // Booking endpoints
  async getBookings(): Promise<Booking[]> {
    return this.request<Booking[]>('/bookings');
  }

  async createBooking(data: BookingFormData): Promise<Booking> {
    return this.request<Booking>('/bookings', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async deleteBooking(id: number): Promise<void> {
    return this.request<void>(`/bookings/${id}`, {
      method: 'DELETE',
    });
  }

  /** Скасувати бронювання від імені користувача (Telegram). */
  /** Скасувати своє бронювання: хто — з підписаного заголовка X-Telegram-Login (401 → увійти ще раз) */
  async cancelBookingByUser(id: number): Promise<{ success: boolean; message: string }> {
    return this.request<{ success: boolean; message: string }>(`/bookings/${id}/by-user`, {
      method: 'DELETE',
      headers: telegramLoginHeaders(),
    });
  }

  // Admin auth
  async adminLogin(password: string): Promise<{ token: string; success: boolean }> {
    return this.request<{ token: string; success: boolean }>('/admin/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
  }

  /** Помилки відправки через персональний акаунт (PRIVACY_PREMIUM_REQUIRED тощо) */
  async getTelegramUserSendErrors(): Promise<TelegramUserSendError[]> {
    return this.request<TelegramUserSendError[]>('/admin/telegram-user-send-errors');
  }

  /** Обнулити таблицю помилок user-sender */
  async clearTelegramUserSendErrors(): Promise<{ deleted: number }> {
    return this.request<{ deleted: number }>('/admin/telegram-user-send-errors', { method: 'DELETE' });
  }

  async checkAdminAuth(): Promise<{ authenticated: boolean }> {
    return this.request<{ authenticated: boolean }>('/admin/check');
  }

  /** Створити контакт (Person): телефон + ім'я. Якщо номер вже є — оновлює ім'я. */
  async createPerson(phone: string, fullName: string): Promise<{ id: number; phoneNormalized: string; fullName: string | null }> {
    return this.request<{ id: number; phoneNormalized: string; fullName: string | null }>('/admin/person', {
      method: 'POST',
      body: JSON.stringify({ phone: phone.trim(), fullName: fullName.trim() }),
    });
  }

  /** Список персон для управління даними. search — пошук по телефону або імені. */
  async getPersons(search?: string): Promise<PersonWithCounts[]> {
    const q = search?.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
    return this.request<PersonWithCounts[]>(`/admin/persons${q}`);
  }

  /** Оновити персону. При зміні телефону/імені оновлюються пов’язані Booking та ViberListing. telegramPromoSentAt/telegramReminderSentAt: null або '' — обнулити. */
  async updatePerson(id: number, data: { phone?: string; fullName?: string | null; telegramChatId?: string | null; telegramUserId?: string | null; telegramUsername?: string | null; telegramPromoSentAt?: string | null; telegramReminderSentAt?: string | null; phoneBlocked?: boolean; phoneBlockReason?: string | null }): Promise<Person> {
    return this.request<Person>(`/admin/persons/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  }

  /** Видалити персону разом із залежними записами (Booking, ViberListing, ViberRideEvent) за personId. */
  async deletePerson(id: number): Promise<{
    id: number;
    deleted: { bookings: number; viberListings: number; viberRideEvents: number };
  }> {
    return this.request<{
      id: number;
      deleted: { bookings: number; viberListings: number; viberRideEvents: number };
    }>(`/admin/persons/${id}`, {
      method: 'DELETE',
    });
  }

  /**
   * Архівувати всі дані персони: JSON-знімок в архів, робочі рядки видалити.
   * Person лишається носієм заборони і автоматично її отримує. reason — обовʼязкова.
   */
  async archivePersonData(id: number, reason: string): Promise<ArchivePersonResponse> {
    return this.request<ArchivePersonResponse>(`/admin/persons/${id}/archive`, {
      method: 'POST',
      body: JSON.stringify({ reason: reason.trim() }),
    });
  }

  /** Список архівів (без payload). search — телефон, імʼя або причина. */
  async getPersonDataArchives(search?: string): Promise<PersonDataArchiveSummary[]> {
    const q = search?.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
    return this.request<PersonDataArchiveSummary[]>(`/admin/person-archives${q}`);
  }

  /** Один архів разом із повним знімком. */
  async getPersonDataArchive(id: number): Promise<PersonDataArchiveDetail> {
    return this.request<PersonDataArchiveDetail>(`/admin/person-archives/${id}`);
  }

  /**
   * Перевірити номера: персони без telegramChatId — спробувати знайти @username через ResolvePhone і оновити
   * telegramUsername. Одна порція (новіші спершу); `beforeId` — `nextBeforeId` попередньої відповіді.
   */
  async checkPersonUsernames(beforeId?: number | null): Promise<CheckPersonUsernamesResponse> {
    return this.request<CheckPersonUsernamesResponse>('/admin/persons/check-usernames', {
      method: 'POST',
      body: JSON.stringify(beforeId ? { beforeId } : {}),
    });
  }

  /** Оновити імена персон: пошук через Telegram-бота (якщо підключений), ваш акаунт (send_message.py) та Opendatabot. onlyEmpty: true — лише персони без імені в базі. onlyLatin: true — лише персони з іменем латиницею (без кирилиці). */
  async refreshPersonNames(options?: { personIds?: number[]; onlyEmpty?: boolean; onlyLatin?: boolean }): Promise<RefreshPersonNamesResponse> {
    const body =
      options?.personIds?.length
        ? { personIds: options.personIds, onlyEmpty: options.onlyEmpty, onlyLatin: options.onlyLatin }
        : options
          ? { onlyEmpty: options.onlyEmpty, onlyLatin: options.onlyLatin }
          : {};
    return this.request<RefreshPersonNamesResponse>('/admin/persons/refresh-names', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  /** Персони для реклами: база = без Telegram бота. filter: no_telegram, no_communication, promo_not_found (не знайдено в Telegram). */
  async getChannelPromoPersons(filter: 'no_telegram' | 'no_communication' | 'promo_not_found' = 'no_telegram'): Promise<Array<{ id: number; phoneNormalized: string; fullName: string | null }>> {
    return this.request<Array<{ id: number; phoneNormalized: string; fullName: string | null }>>(`/admin/channel-promo-persons?filter=${encodeURIComponent(filter)}`);
  }

  /** Відправити рекламу каналу. limit — лише перші N; delaysMs — паузи в мс між відправками (напр. [5000,10000,15000,25000]). */
  async sendChannelPromo(options: {
    filter: 'no_telegram' | 'no_communication' | 'promo_not_found';
    limit?: number;
    delaysMs?: number[];
  }): Promise<{
    sent: Array<{ phone: string; fullName: string | null; via?: 'telegram' | 'sms' }>;
    notFound: Array<{ phone: string; fullName: string | null }>;
    smsSent?: number;
  }> {
    const { filter = 'no_telegram', limit, delaysMs } = options;
    return this.request<{
      sent: Array<{ phone: string; fullName: string | null; via?: 'telegram' | 'sms' }>;
      notFound: Array<{ phone: string; fullName: string | null }>;
      smsSent?: number;
    }>('/admin/send-channel-promo', {
      method: 'POST',
      body: JSON.stringify({ filter, limit, delaysMs }),
    });
  }

  /** Персони з Telegram ботом для нагадувань. filter: all, no_active_viber, no_reminder_7_days. */
  async getTelegramReminderPersons(
    filter: 'all' | 'no_active_viber' | 'no_reminder_7_days' = 'all'
  ): Promise<Array<{ id: number; phoneNormalized: string; fullName: string | null; telegramReminderSentAt: string | null }>> {
    return this.request<
      Array<{ id: number; phoneNormalized: string; fullName: string | null; telegramReminderSentAt: string | null }>
    >(`/admin/telegram-reminder-persons?filter=${encodeURIComponent(filter)}`);
  }

  /** Відправити Telegram-нагадування користувачам. Після відправки оновлюється telegramReminderSentAt. */
  async sendTelegramReminders(options: {
    filter: 'all' | 'no_active_viber' | 'no_reminder_7_days';
    limit?: number;
    delaysMs?: number[];
  }): Promise<{
    success: boolean;
    total: number;
    sent: number;
    failed: number;
    message: string;
    blocked: Array<{ id: number; phoneNormalized: string; fullName: string | null }>;
  }> {
    const { filter = 'all', limit, delaysMs } = options;
    return this.request<{
      success: boolean;
      total: number;
      sent: number;
      failed: number;
      message: string;
      blocked: Array<{ id: number; phoneNormalized: string; fullName: string | null }>;
    }>('/admin/send-telegram-reminders', {
      method: 'POST',
      body: JSON.stringify({ filter, limit, delaysMs }),
    });
  }

  /** Персональне промо «Приведи друга» (той самий фільтр, що й нагадування). */
  async sendReferralPromo(options: {
    filter: 'all' | 'no_active_viber' | 'no_reminder_7_days';
    limit?: number;
    delaysMs?: number[];
  }): Promise<{
    success: boolean;
    total: number;
    sent: number;
    failed: number;
    message: string;
    blocked: Array<{ id: number; phoneNormalized: string; fullName: string | null }>;
  }> {
    const { filter = 'all', limit, delaysMs } = options;
    return this.request<{
      success: boolean;
      total: number;
      sent: number;
      failed: number;
      message: string;
      blocked: Array<{ id: number; phoneNormalized: string; fullName: string | null }>;
    }>('/admin/send-referral-promo', {
      method: 'POST',
      body: JSON.stringify({ filter, limit, delaysMs }),
    });
  }

  /** Нагадати від особистого акаунта (тим, хто заблокував бота). Паузи між відправками: 2, 15, 25, 30 с (циклом). */
  async sendReminderViaUserAccount(phones: string[], delaysSec: number[] = [2, 15, 25, 30]): Promise<{
    success: boolean;
    sent: number;
    failed: number;
    message: string;
  }> {
    return this.request<{ success: boolean; sent: number; failed: number; message: string }>(
      '/admin/send-reminder-via-user-account',
      { method: 'POST', body: JSON.stringify({ phones, delaysSec }) }
    );
  }

  // Viber Listings endpoints
  /**
   * Контакт автора оголошення — окремим запитом, лише по кліку користувача.
   * На сторінці контакт не рендериться, тож у DOM його немає.
   */
  async getViberListingContact(id: number): Promise<{ contact: string }> {
    return this.request<{ contact: string }>(`/viber-listings/${id}/contact`);
  }

  /** Адмінка (з токеном отримує повний рядок). Сайт користується searchPoputky(). */
  async getViberListings(active?: boolean): Promise<AdminViberListing[]> {
    const endpoint = active !== undefined ? `/viber-listings?active=${active}` : '/viber-listings';
    return this.request<AdminViberListing[]>(endpoint);
  }

  /** Один запит на пошук головної: попутки + розклад на OD-пару + вільні місця. */
  async searchPoputky(opts: { from: string; to: string; date: string }): Promise<PoputkySearchResponse> {
    const params = new URLSearchParams({ from: opts.from, to: opts.to, date: opts.date });
    return this.request<PoputkySearchResponse>(`/poputky/search?${params.toString()}`);
  }

  async createViberListing(data: ViberListingFormData): Promise<AdminViberListing> {
    return this.request<AdminViberListing>('/viber-listings', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async createViberListingsBulk(rawMessages: string): Promise<{ 
    success: boolean; 
    created: number; 
    total: number; 
    listings: ViberListing[] 
  }> {
    return this.request('/viber-listings/bulk', {
      method: 'POST',
      body: JSON.stringify({ rawMessages }),
    });
  }

  async updateViberListing(id: number, data: Partial<AdminViberListing>): Promise<AdminViberListing> {
    return this.request<AdminViberListing>(`/viber-listings/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  }

  async deactivateViberListing(id: number): Promise<AdminViberListing> {
    return this.request<AdminViberListing>(`/viber-listings/${id}/deactivate`, {
      method: 'PATCH',
    });
  }

  async deleteViberListing(id: number): Promise<void> {
    return this.request<void>(`/viber-listings/${id}`, {
      method: 'DELETE',
    });
  }

  async cleanupOldViberListings(): Promise<{ success: boolean; deactivated: number; message: string }> {
    return this.request('/viber-listings/cleanup-old', {
      method: 'POST',
    });
  }

  /** Імпорт історичних записів з таблиці ViberRide у ViberRideEvent (аналітика). Тільки нові записи. */
  async importViberAnalytics(): Promise<{
    success: boolean;
    totalSource: number;
    alreadyImported: number;
    importedNow: number;
    message?: string;
    totalListings?: number;
    totalEvents?: number;
    deletedSourceOld?: number;
    sourceCleanupBefore?: string;
  }> {
    return this.request<{
      success: boolean;
      totalSource: number;
      alreadyImported: number;
      importedNow: number;
      message?: string;
      totalListings?: number;
      totalEvents?: number;
      deletedSourceOld?: number;
      sourceCleanupBefore?: string;
    }>('/admin/viber-analytics/import', {
      method: 'POST',
    });
  }

  /** Аналітика поведінки клієнтів за ViberRideEvent. Повертає список клієнтів з описом патернів. */
  async getViberAnalyticsSummary(options?: {
    page?: number;
    pageSize?: number;
    minRides?: number;
  }): Promise<ViberAnalyticsSummaryResponse> {
    const params: string[] = [];
    if (options?.page != null) params.push(`page=${encodeURIComponent(String(options.page))}`);
    if (options?.pageSize != null) params.push(`pageSize=${encodeURIComponent(String(options.pageSize))}`);
    if (options?.minRides != null) params.push(`minRides=${encodeURIComponent(String(options.minRides))}`);
    const query = params.length ? `?${params.join('&')}` : '';
    return this.request<ViberAnalyticsSummaryResponse>(`/admin/viber-analytics/summary${query}`);
  }

  /** Сценарії реклами для кнопок (ключі по профілю). */
  async getViberAnalyticsPromoScenarios(): Promise<ViberAnalyticsPromoScenariosResponse> {
    return this.request<ViberAnalyticsPromoScenariosResponse>('/admin/viber-analytics/promo-scenarios');
  }

  /** Відправити персональну рекламу клієнту з аналітики (через бота або особистий акаунт). */
  async sendViberAnalyticsPersonPromo(
    phoneNormalized: string,
    scenarioKey: BehaviorPromoScenarioKey,
    mainRoute?: string
  ): Promise<SendPersonPromoResponse> {
    return this.request<SendPersonPromoResponse>('/admin/viber-analytics/send-person-promo', {
      method: 'POST',
      body: JSON.stringify({ phoneNormalized, scenarioKey, mainRoute }),
    });
  }

  /** Аналіз телефонів через phonecheck.top (ігнорує "Данные не найдены", повертає результати для завантаження). */
  async analyzePhonesViaPhoneCheck(phones: string[]): Promise<PhoneCheckAnalyzeResponse> {
    return this.request<PhoneCheckAnalyzeResponse>('/admin/phonecheck/analyze', {
      method: 'POST',
      body: JSON.stringify({ phones }),
    });
  }

  /** Детальний пошук «хто це» за одним телефоном: база, Telegram, ФОП (Opendatabot), phonecheck. */
  async lookupPhone(phone: string): Promise<PhoneLookupReport> {
    return this.request<PhoneLookupReport>('/admin/phone-lookup', {
      method: 'POST',
      body: JSON.stringify({ phone: phone.trim() }),
    });
  }

  async getTelegramScenarios(): Promise<TelegramScenariosResponse> {
    return this.request<TelegramScenariosResponse>('/telegram/scenarios');
  }

  /** Запит на попутку з сайту: пасажир — з підписаного заголовка X-Telegram-Login (401 → увійти ще раз) */
  async createRideShareRequestFromSite(driverListingId: number): Promise<RideShareRequestFromSiteResponse> {
    return this.request<RideShareRequestFromSiteResponse>('/rideshare/request', {
      method: 'POST',
      headers: telegramLoginHeaders(),
      body: JSON.stringify({ driverListingId }),
    });
  }

  async createAnnounceDraft(params: { role: 'driver' | 'passenger'; from: string; to: string; date: string; time?: string; priceUah?: number; notes?: string }): Promise<AnnounceDraftResponse> {
    return this.request<AnnounceDraftResponse>('/poputky/announce-draft', {
      method: 'POST',
      body: JSON.stringify(params),
    });
  }

  // Профіль користувача (Telegram). Хто ця людина — з підписаного заголовка X-Telegram-Login
  // (utils/telegramLogin.ts), а не з telegramUserId: 401 означає «увійдіть через Telegram ще раз».
  async getUserProfile(): Promise<UserProfile> {
    return this.request<UserProfile>('/user/profile', { headers: telegramLoginHeaders() });
  }

  async updateProfileName(fullName: string | null): Promise<{ success: boolean; fullName: string | null }> {
    return this.request<{ success: boolean; fullName: string | null }>('/user/profile/name', {
      method: 'PUT',
      headers: telegramLoginHeaders(),
      body: JSON.stringify({ fullName }),
    });
  }

  /** «Завантажити мої дані» — файл JSON (Docs/transport-open-data-2026-10.md, фаза 4.1) */
  async exportUserData(): Promise<{ blob: Blob; filename: string }> {
    const response = await fetch(`${this.baseUrl}/user/export`, { headers: telegramLoginHeaders() });
    if (!response.ok) {
      let message = `Помилка ${response.status}`;
      try {
        const body = (await response.json()) as { error?: string };
        if (body.error) message = body.error;
      } catch {
        /* не JSON */
      }
      throw Object.assign(new Error(message), { status: response.status });
    }
    const disposition = response.headers.get('Content-Disposition') || '';
    const filename = /filename="([^"]+)"/.exec(disposition)?.[1] || 'malin-kiev-ua-my-data.json';
    return { blob: await response.blob(), filename };
  }

  /** «Видалити акаунт» — знеособлення на бекенді (person-erase.ts); підтвердження — на сторінці */
  async deleteUserAccount(): Promise<DeleteAccountResponse> {
    return this.request<DeleteAccountResponse>('/user', {
      method: 'DELETE',
      headers: telegramLoginHeaders(),
      body: JSON.stringify({ confirm: true }),
    });
  }

  /** Редагувати оголошення попутки (власником). */
  /** Редагувати своє оголошення: власник — з підписаного заголовка X-Telegram-Login (401 → увійти ще раз) */
  async updateViberListingByUser(
    id: number,
    data: Partial<Pick<ViberListing, 'route' | 'date' | 'departureTime' | 'seats' | 'notes' | 'priceUah'>>
  ): Promise<ViberListing> {
    return this.request<ViberListing>(`/viber-listings/${id}/by-user`, {
      method: 'PATCH',
      headers: telegramLoginHeaders(),
      body: JSON.stringify(data),
    });
  }

  /** Скасувати оголошення попутки (isActive: false) власником — той самий підпис у заголовку. */
  async deactivateViberListingByUser(id: number): Promise<ViberListing> {
    return this.request<ViberListing>(`/viber-listings/${id}/deactivate/by-user`, {
      method: 'PATCH',
      headers: telegramLoginHeaders(),
    });
  }

  // --- Реферальна програма (адмін) ---
  async getReferralReport(): Promise<AdminReferralReport> {
    return this.request<AdminReferralReport>('/admin/referrals/report');
  }

  async syncReferralApproved(): Promise<{ unlocked: number }> {
    return this.request('/admin/referrals/sync-approved', { method: 'POST' });
  }

  async setReferralBudget(
    budgetUah: number
  ): Promise<ReferralBudgetStatus & { releasedCount: number; releasedUah: number }> {
    return this.request('/admin/referrals/budget', {
      method: 'PATCH',
      body: JSON.stringify({ budgetUah }),
    });
  }

  async markReferralPayout(data: {
    personId: number;
    rewardIds?: number[];
    note?: string;
  }): Promise<{ updatedCount: number; amountUah: number; rewardIds: number[] }> {
    return this.request('/admin/referrals/payouts', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async undoReferralPayout(rewardIds: number[]): Promise<{ updatedCount: number; amountUah: number }> {
    return this.request('/admin/referrals/payouts/undo', {
      method: 'POST',
      body: JSON.stringify({ rewardIds }),
    });
  }

  async getReferralInvites(opts?: {
    skip?: number;
    take?: number;
    status?: string;
  }): Promise<ReferralInvitesPage> {
    const params = new URLSearchParams();
    if (opts?.skip != null) params.set('skip', String(opts.skip));
    if (opts?.take != null) params.set('take', String(opts.take));
    if (opts?.status) params.set('status', opts.status);
    const q = params.toString();
    return this.request(`/admin/referrals/invites${q ? `?${q}` : ''}`);
  }

  async searchReferralPersons(q: string): Promise<{ items: ReferralPersonSearchHit[] }> {
    return this.request(`/admin/referrals/persons/search?q=${encodeURIComponent(q)}`);
  }

  async getPersonReferralDetails(id: number): Promise<PersonReferralDetails> {
    return this.request(`/admin/referrals/persons/${id}`);
  }

  async patchReferralReward(
    id: number,
    data: { status: string; flagReason?: string | null; payoutNote?: string | null }
  ): Promise<ReferralRewardRow> {
    return this.request<ReferralRewardRow>(`/admin/referrals/rewards/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  async patchRideProof(
    id: number,
    data: { status: string; rejectionReason?: string | null }
  ): Promise<RideCompletionProofRow> {
    return this.request<RideCompletionProofRow>(`/admin/referrals/proofs/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  async getRideProof(id: number): Promise<RideCompletionProofRow> {
    return this.request<RideCompletionProofRow>(`/admin/referrals/proofs/${id}`);
  }

  /** CSV виплат (blob) — з авторизацією */
  async downloadReferralPayoutsCsv(): Promise<Blob> {
    const url = `${this.baseUrl}/admin/referrals/payouts.csv`;
    const headers = new Headers();
    if (this.authToken) headers.set('Authorization', this.authToken);
    const response = await fetch(url, { headers });
    if (!response.ok) {
      const text = await response.text();
      let msg = `Помилка ${response.status}`;
      try {
        const err = text ? JSON.parse(text) : {};
        if (err?.error) msg = err.error;
      } catch {
        /* ignore */
      }
      throw new Error(msg);
    }
    return response.blob();
  }

  /** Завантажити фото підтвердження (blob URL для <img>). Не забудьте URL.revokeObjectURL. */
  async fetchRideProofPhotoObjectUrl(proofId: number, kind: 'start' | 'end'): Promise<string> {
    const url = `${this.baseUrl}/admin/referrals/proofs/${proofId}/photo/${kind}`;
    const headers = new Headers();
    if (this.authToken) headers.set('Authorization', this.authToken);
    const response = await fetch(url, { headers });
    if (!response.ok) {
      const text = await response.text();
      let msg = `Помилка ${response.status}`;
      try {
        const err = text ? JSON.parse(text) : {};
        if (err?.error) msg = err.error;
      } catch {
        /* ignore */
      }
      throw new Error(msg);
    }
    const blob = await response.blob();
    return URL.createObjectURL(blob);
  }

  // --- Столова / обіди ---
  async getLunchToday(): Promise<LunchDaySummary> {
    return this.request<LunchDaySummary>('/admin/lunch/today');
  }

  async importLunchMenu(data: {
    rawJson?: string;
    items?: Array<{ name: string; price: number }>;
    postToGroup?: boolean;
  }): Promise<LunchMenuImportResult> {
    return this.request<LunchMenuImportResult>('/admin/lunch/menu', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async setLunchStatus(status: 'open' | 'ordering' | 'closed'): Promise<{
    ok: boolean;
    day: { id: number; date: string; status: string };
  }> {
    return this.request('/admin/lunch/status', {
      method: 'POST',
      body: JSON.stringify({ status }),
    });
  }

  async postLunchMenuToGroup(): Promise<{
    ok: boolean;
    queued?: boolean;
    preview: string;
    postError: string | null;
  }> {
    return this.request('/admin/lunch/post-menu', { method: 'POST' });
  }

  async reparseLunchToday(): Promise<{
    ok: boolean;
    reparse: LunchReparseReport;
    summary: LunchDaySummary;
  }> {
    return this.request('/admin/lunch/reparse', { method: 'POST' });
  }

  /** Порівняти моделі розпізнавання на фото й PDF дня (нічого не змінює); стан — getLunchOcrCompare. */
  async createLunchOcrCompare(body: { date?: string; models?: string[] }): Promise<{ job: import('@/types').LunchOcrCompareJob }> {
    return this.request('/admin/lunch/ocr-compare', { method: 'POST', body: JSON.stringify(body) });
  }

  async getLunchOcrCompare(id: number): Promise<{ job: import('@/types').LunchOcrCompareJob }> {
    return this.request(`/admin/lunch/ocr-compare/${id}`);
  }

  /** Хто писав у групі обідів сьогодні (з «Джури») і чи є в нього замовлення. */
  async getLunchDayPeople(): Promise<LunchDayPeople> {
    return this.request<LunchDayPeople>('/admin/lunch/day-people');
  }

  /** Розібрати повідомлення однієї людини за сьогодні; чужі замовлення не чіпає. */
  async reparseLunchPerson(
    who: { tgUserId: string } | { participantId: number },
    opts?: { notify?: boolean }
  ): Promise<{ ok: boolean; reparse: LunchReparseReport; summary: LunchDaySummary }> {
    return this.request('/admin/lunch/reparse-person', {
      method: 'POST',
      body: JSON.stringify({ ...who, notify: opts?.notify !== false }),
    });
  }

  /** Прибрати замовлення з дня (м'яко: status=cancelled). */
  async deleteLunchOrder(orderId: number): Promise<{ ok: boolean; summary: LunchDaySummary }> {
    return this.request(`/admin/lunch/orders/${orderId}`, { method: 'DELETE' });
  }

  /** Оплата + «✅ Оплатив» у нашій відповіді в групі (правка, як при ручному редагуванні). */
  async payLunchDebt(participantId: number, amountUah?: number): Promise<{
    ok: boolean;
    payment: { amountUah: number; ordered: number; paid: number; debt: number };
    summary: LunchDaySummary;
    telegramQueued?: boolean;
    telegramError?: string | null;
    hasReply?: boolean;
  }> {
    return this.request('/admin/lunch/pay', {
      method: 'POST',
      body: JSON.stringify(
        amountUah != null ? { participantId, amountUah } : { participantId }
      ),
    });
  }

  async postLunchTotals(): Promise<{
    ok: boolean;
    queued?: boolean;
    preview: string;
    postError: string | null;
  }> {
    return this.request('/admin/lunch/post-totals', { method: 'POST' });
  }

  async updateLunchOrder(
    orderId: number,
    data: {
      menuItemIds?: number[];
      lines?: Array<{ dishId?: number; menuItemId?: number; asWritten?: string; qty?: number }>;
      unmatchedText?: string | null;
      trayCount?: number | null;
    }
  ): Promise<{
    ok: boolean;
    summary: LunchDaySummary;
    telegramQueued?: boolean;
    telegramError?: string | null;
    hasReply?: boolean;
  }> {
    return this.request(`/admin/lunch/orders/${orderId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  async updateLunchDish(
    dishId: number,
    data: { priceUah?: number; trayRole?: string }
  ): Promise<{ ok: boolean; summary: LunchDaySummary }> {
    return this.request(`/admin/lunch/dishes/${dishId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  async addLunchDishSynonym(
    dishId: number,
    rawText: string
  ): Promise<{ ok: boolean; summary: LunchDaySummary }> {
    return this.request(`/admin/lunch/dishes/${dishId}/synonyms`, {
      method: 'POST',
      body: JSON.stringify({ rawText }),
    });
  }

  async deleteLunchDishSynonym(synonymId: number): Promise<{ ok: boolean; summary: LunchDaySummary }> {
    return this.request(`/admin/lunch/synonyms/${synonymId}`, { method: 'DELETE' });
  }

  async moveLunchDishSynonym(
    synonymId: number,
    dishId: number
  ): Promise<{ ok: boolean; summary: LunchDaySummary }> {
    return this.request(`/admin/lunch/synonyms/${synonymId}`, {
      method: 'PATCH',
      body: JSON.stringify({ dishId }),
    });
  }

  async updateLunchSettings(trayPriceUah: number): Promise<{ ok: boolean; summary: LunchDaySummary }> {
    return this.request('/admin/lunch/settings', {
      method: 'PATCH',
      body: JSON.stringify({ trayPriceUah }),
    });
  }

  // --- «Доведе» · доступ (пароль запрошених, DOVEDE_PUBLIC) і розуміння питання через Claude ---
  setDovedeToken(token: string | null) {
    this.dovedeToken = token;
  }

  /** Заголовок лише на запитах «Доведе»: на решті він робив би кожен GET «непростим» (зайвий preflight) */
  private dovedeHeaders(): Record<string, string> {
    return this.dovedeToken ? { 'X-Dovede-Token': this.dovedeToken } : {};
  }

  /** `open` — сторінка відкрита всім; `allowed` — цьому браузеру (токен пароля чи адміна) */
  async dovedeAccess(): Promise<{ open: boolean; allowed: boolean }> {
    return this.request('/dovede/access', { headers: this.dovedeHeaders(), cache: 'no-store' });
  }

  /** Пароль запрошених → токен; помилка несе `status` (401 невірний, 429 забагато спроб, 503 вхід вимкнено) */
  async dovedeLogin(password: string): Promise<{ token: string }> {
    return this.request('/dovede/login', { method: 'POST', body: JSON.stringify({ password }) });
  }

  /**
   * Текст питання → TripIntent від Claude. Будь-яка причина, з якої ШІ не відповів (вимкнено, немає ключа,
   * ліміт, збій, мережа, довше за `timeoutMs`), — це `null`: сторінка відповідає з місцевого розбору.
   */
  async dovedeUnderstand(
    text: string,
    local: import('@/pages/DovedePage/nlu/types').TripIntent,
    timeoutMs = 9000,
    /** Коростень чи Львів — свій промпт і зупинки на сервері; без міста — Малин */
    city?: 'Korosten' | 'Lviv',
  ): Promise<import('@/pages/DovedePage/nlu/types').DovedeUnderstanding | null> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await this.request('/dovede/understand', {
        method: 'POST',
        headers: this.dovedeHeaders(),
        body: JSON.stringify(city ? { text, local, city } : { text, local }),
        signal: ctrl.signal,
      });
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * «Доведе»: скільки авто їде між містами при виїзді о `times` («HH:MM», до шести). `source: 'traffic'` — із
   * заторами. Не відповів за `timeoutMs` чи помилка — `null`: сторінка бере сталий час.
   */
  async dovedeDriveTime(q: { from: string; to: string; date: string; times: string[] }, timeoutMs = 4000): Promise<import('@/types').DovedeDriveTime | null> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const p = new URLSearchParams({ from: q.from, to: q.to, date: q.date, times: q.times.join(',') });
      return await this.request(`/dovede/drive-time?${p.toString()}`, { headers: this.dovedeHeaders(), cache: 'no-store', signal: ctrl.signal });
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * «Доведе»: дорога містом (Київ, Житомир) від точки висадки до місця, названого словами. Сервер віддає її зі
   * своєї бази або питає Google і запамʼятовує. Немає відповіді, помилка чи не встиг за `timeoutMs` — `null`:
   * сторінка показує кнопку Google Maps.
   */
  async dovedeCityRoute(q: import('@/pages/DovedePage/compose/types').CityAsk, timeoutMs = 6000): Promise<import('@/pages/DovedePage/compose/types').CityRoute | null> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const p = new URLSearchParams({ city: q.city, from: q.from, to: q.to, date: q.date, time: q.time });
      const r = await this.request<{ ok: boolean } & Partial<import('@/pages/DovedePage/compose/types').CityRoute>>(`/dovede/city-route?${p.toString()}`, { headers: this.dovedeHeaders(), cache: 'no-store', signal: ctrl.signal });
      if (!r.ok || !Array.isArray(r.steps) || !r.steps.length || typeof r.minutes !== 'number' || !r.source) return null;
      return { source: r.source, fromLabel: r.fromLabel ?? '', toLabel: r.toLabel ?? '', steps: r.steps, minutes: r.minutes, fetchedAt: r.fetchedAt ?? '' };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Адмін: що «Доведе» вже знає про транспорт Києва й Житомира (маршрути, лінії, зупинки, попит, ліміт Google) */
  async getDovedeCity(): Promise<import('@/types').DovedeCityStats> {
    return this.request('/admin/dovede/city');
  }

  /** Адмін: один крок навчання зараз — оновити найзапитуваніші пари без свіжої відповіді */
  async dovedeCityLearn(): Promise<{ asked: number; learned: number }> {
    return this.request('/admin/dovede/city/learn', { method: 'POST' });
  }

  /** Адмін: заархівувати все, що прийшло з Google, або повернути з архіву. Нічого не видаляється */
  async dovedeCityArchive(action: 'archive' | 'restore'): Promise<{ action: string; routes: number; lines: number; stops: number }> {
    return this.request('/admin/dovede/city/archive', { method: 'POST', body: JSON.stringify({ action }) });
  }

  /** Адмін: усі налаштування «Доведе» — що діє, типове, що задано в адмінці */
  async getDovedeSettings(): Promise<{ items: import('@/types').DovedeSettingView[]; groups: Record<string, string> }> {
    return this.request('/admin/dovede/settings');
  }

  /** Адмін: одне налаштування; null — повернути типове. Понад `warnAbove` — лише з `confirm` (інакше 409) */
  async setDovedeSetting(key: string, value: number | boolean | null, confirm = false): Promise<import('@/types').DovedeSettingView> {
    return this.request('/admin/dovede/settings', { method: 'PUT', body: JSON.stringify({ key, value, ...(confirm ? { confirm: true } : {}) }) });
  }

  /** Адмін: усі збережені дороги одного місця (і в архіві) */
  async getDovedeCityPlaceRoutes(city: string, key: string): Promise<{ routes: import('@/types').DovedeCityPlaceRoute[] }> {
    return this.request(`/admin/dovede/city/place/routes?city=${encodeURIComponent(city)}&key=${encodeURIComponent(key)}`);
  }

  /** Адмін: що питають люди в місті (до 500 пар); `onlyUnanswered` — лише без відповіді */
  async getDovedeCityDemand(city: string, onlyUnanswered = false): Promise<{ demand: import('@/types').DovedeCityDemandRow[] }> {
    return this.request(`/admin/dovede/city/demand?city=${encodeURIComponent(city)}${onlyUnanswered ? '&only=unanswered' : ''}`);
  }

  /** Адмін: місця словами зі збереженими дорогами й місця в архіві */
  async getDovedeCityPlaces(): Promise<{ places: import('@/types').DovedeCityPlace[] }> {
    return this.request('/admin/dovede/city/places');
  }

  /** Адмін: прибрати одне місце в архів (сервер про нього не відповідає й Google не питає) або повернути. Нічого не видаляється */
  async dovedeCityPlaceArchive(city: string, key: string, action: 'archive' | 'restore'): Promise<{ action: string; city: string; key: string; routes: number }> {
    return this.request('/admin/dovede/city/place/archive', { method: 'POST', body: JSON.stringify({ city, key, action }) });
  }

  /** Адмін: обнулити лічильник попиту «Що питають найчастіше» (після самонавчання). Збережені дороги лишаються */
  async dovedeCityResetDemand(): Promise<{ reset: number }> {
    return this.request('/admin/dovede/city/demand/reset', { method: 'POST' });
  }

  /** Адмін: заготовки кампаній навчання міста з типовими точками, напрямками й годинами */
  async getDovedeCampaignPresets(): Promise<{ presets: import('@/types').DovedeCampaignPreset[] }> {
    return this.request('/admin/dovede/city/campaigns/presets');
  }

  /** Адмін: оцінка кампанії до старту — скільки запитів до Google; нічого не записує */
  async previewDovedeCampaign(input: { preset: string; city: string; options?: import('@/types').DovedeCampaignOptions }): Promise<import('@/types').DovedeCampaignPreview> {
    return this.request('/admin/dovede/city/campaigns/preview', { method: 'POST', body: JSON.stringify(input) });
  }

  /** Адмін: запустити кампанію з погодженим бюджетом (кількість запитів до Google усього й на добу) */
  async createDovedeCampaign(input: { preset: string; city: string; options?: import('@/types').DovedeCampaignOptions; budget: number; dailyBudget: number }): Promise<import('@/types').DovedeCampaign> {
    return this.request('/admin/dovede/city/campaigns', { method: 'POST', body: JSON.stringify(input) });
  }

  /** Адмін: міста навчання (реєстр на сервері) — для списків міст у вкладці */
  async getDovedeLearnCities(): Promise<{ cities: import('@/types').DovedeLearnCity[] }> {
    return this.request('/admin/dovede/city/cities');
  }

  /** Адмін: звіт якості — підозрілі дороги в базі (місто або обидва) */
  async getDovedeCityQuality(city?: string): Promise<import('@/types').DovedeQualityReport> {
    return this.request(`/admin/dovede/city/quality${city ? `?city=${city}` : ''}`);
  }

  /** Адмін: Київ — якими лініями возить Google і що з них є в наших даних */
  async getDovedeKyivLines(): Promise<import('@/types').DovedeKyivLines> {
    return this.request('/admin/dovede/city/lines?city=Kyiv');
  }

  /** Адмін: «Нормально» у звіті якості — місце більше не показується серед підозрілих (false — знову показувати) */
  async dovedeCityPlaceOk(city: string, key: string, ok: boolean): Promise<{ city: string; key: string; ok: boolean }> {
    return this.request('/admin/dovede/city/place/ok', { method: 'POST', body: JSON.stringify({ city, key, ok }) });
  }

  /** Адмін: кампанії (новіші вгорі) і облік Google за сьогодні */
  async getDovedeCampaigns(): Promise<import('@/types').DovedeCampaignList> {
    return this.request('/admin/dovede/city/campaigns');
  }

  /** Адмін: одна кампанія — питання за станами, місця за глибиною, останні відповіді */
  async getDovedeCampaign(id: number): Promise<import('@/types').DovedeCampaignDetail> {
    return this.request(`/admin/dovede/city/campaigns/${id}`);
  }

  /** Адмін: пауза, продовжити, скасувати, додати бюджету, сховати завершену */
  async dovedeCampaignAction(id: number, action: 'pause' | 'resume' | 'cancel' | 'extend' | 'archive', extra: { budget?: number; dailyBudget?: number } = {}): Promise<import('@/types').DovedeCampaign> {
    return this.request(`/admin/dovede/city/campaigns/${id}/action`, { method: 'POST', body: JSON.stringify({ action, ...extra }) });
  }

  /** Адмін: скільки днів збережена відповідь свіжа (1–365); далі сервер питає Google знову */
  async setDovedeCityFreshDays(freshDays: number): Promise<{ freshDays: number }> {
    return this.request('/admin/dovede/city/settings', { method: 'PUT', body: JSON.stringify({ freshDays }) });
  }

  /** Адмін: денний ліміт запитів до Google (0 – 1 000 000, понад 20 000 — лише з `confirm`); null — як у змінній середовища на сервері */
  async setDovedeCityDailyCap(dailyCap: number | null, confirm = false): Promise<{ dailyCap: number }> {
    return this.request('/admin/dovede/city/settings', { method: 'PUT', body: JSON.stringify({ dailyCap, ...(confirm ? { confirm: true } : {}) }) });
  }

  /** Адмін: примітки оголошень водіїв за період — для підрахунку «Звідки забирають попутки» */
  async getDovedePickups(days: import('@/types').DovedeLogDays = 90): Promise<import('@/types').DovedePickups> {
    return this.request(`/admin/dovede/pickups?days=${days}`);
  }

  /** Телефони «Зубастика», що діють (типові або з адмінки); без авторизації */
  async getZubastykPhones(): Promise<Array<{ digits: string; label: string; note?: string }>> {
    const r = await this.request<{ phones: Array<{ digits: string; label: string; note?: string }> }>('/site/zubastyk-phones');
    return r.phones;
  }

  /** Адмін: телефони «Зубастика» — що діє, змінено чи типові */
  async getAdminZubastykPhones(): Promise<{ phones: Array<{ digits: string; label: string; note?: string }>; changed: boolean; updatedAt: string | null; defaults: Array<{ digits: string; label: string; note?: string }> }> {
    return this.request('/admin/site/zubastyk-phones');
  }

  /** Адмін: задати телефони (`null` — повернути типові з коду) */
  async setZubastykPhones(phones: Array<{ phone: string; note?: string }> | null): Promise<{ phones: Array<{ digits: string; label: string; note?: string }>; changed: boolean; updatedAt: string | null; defaults: Array<{ digits: string; label: string; note?: string }> }> {
    return this.request('/admin/site/zubastyk-phones', { method: 'PUT', body: JSON.stringify(phones === null ? { reset: true } : { phones }) });
  }

  /** «Доведе»: дані сторінки, змінені в адмінці (лише змінені ключі); не вдалося — порожньо, діють типові з коду */
  async dovedePageData(): Promise<Record<string, unknown>> {
    try {
      const r = await this.request<{ values: Record<string, unknown> }>('/dovede/page-data', { headers: this.dovedeHeaders(), cache: 'no-store' });
      return r && typeof r.values === 'object' && r.values !== null ? r.values : {};
    } catch {
      return {};
    }
  }

  /** Адмін: дані сторінки «Доведе» — що змінено в адмінці (метро-замінник, години й тариф метро) */
  async getDovedePageData(): Promise<{ items: import('@/types').DovedePageDataItem[] }> {
    return this.request('/admin/dovede/page-data');
  }

  /** Адмін: змінити дані сторінки (`reset` — повернути типові з коду) */
  async setDovedePageData(key: string, value: unknown, reset = false): Promise<import('@/types').DovedePageDataItem> {
    return this.request('/admin/dovede/page-data', { method: 'PUT', body: JSON.stringify(reset ? { key, reset: true } : { key, value }) });
  }

  /** «Доведе»: синоніми з адмінки для розбору в браузері; не вдалося — порожньо (сторінка працює й без них) */
  async dovedeSynonyms(): Promise<import('@/pages/DovedePage/nlu/synonyms').Synonym[]> {
    try {
      const r = await this.request<{ synonyms: import('@/pages/DovedePage/nlu/synonyms').Synonym[] }>('/dovede/synonyms', { headers: this.dovedeHeaders(), cache: 'no-store' });
      return Array.isArray(r.synonyms) ? r.synonyms : [];
    } catch {
      return [];
    }
  }

  /** Адмін: синоніми «Доведе» — список, навчити (фраза → місце), забути */
  async getDovedeSynonyms(): Promise<{ synonyms: import('@/types').DovedeSynonymRow[] }> {
    return this.request('/admin/dovede/synonyms');
  }

  async saveDovedeSynonym(phrase: string, placeId: string): Promise<import('@/types').DovedeSynonymRow> {
    return this.request('/admin/dovede/synonyms', { method: 'POST', body: JSON.stringify({ phrase, placeId }) });
  }

  async deleteDovedeSynonym(id: number): Promise<{ ok: boolean }> {
    return this.request(`/admin/dovede/synonyms/${id}`, { method: 'DELETE' });
  }

  async getDovedeLog(days: import('@/types').DovedeLogDays = 7, only = ''): Promise<import('@/types').DovedeLog> {
    return this.request(`/admin/dovede/queries?days=${days}${only ? `&only=${encodeURIComponent(only)}` : ''}`);
  }

  // --- «Джура» · читання чатів ---
  async getDzhuraStatus(): Promise<import('@/types').DzhuraStatus> {
    return this.request('/admin/dzhura/status');
  }

  async getDzhuraChats(kind?: string): Promise<import('@/types').DzhuraChatRow[]> {
    const q = kind ? `?kind=${encodeURIComponent(kind)}` : '';
    return this.request(`/admin/dzhura/chats${q}`);
  }

  async updateDzhuraChat(
    id: number,
    patch: import('@/types').DzhuraChatPatch,
  ): Promise<import('@/types').DzhuraChatRow> {
    return this.request(`/admin/dzhura/chats/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  }

  async createDzhuraJob(body: import('@/types').DzhuraJobRequest): Promise<{ job: import('@/types').DzhuraJob }> {
    return this.request('/admin/dzhura/jobs', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  async getDzhuraJob(id: number): Promise<import('@/types').DzhuraJob> {
    return this.request(`/admin/dzhura/jobs/${id}`);
  }

  /** Збережені повідомлення чату: новіші першими, пошук по тексту/автору, курсор beforeId */
  async getDzhuraMessages(
    chatId: number,
    params: { q?: string; beforeId?: number | null; limit?: number; from?: string; to?: string } = {},
  ): Promise<import('@/types').DzhuraMessagesPage> {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.beforeId) qs.set('beforeId', String(params.beforeId));
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.from && params.to) {
      qs.set('from', params.from);
      qs.set('to', params.to);
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request(`/admin/dzhura/chats/${chatId}/messages${suffix}`);
  }

  /** Повернути невдалі дублі в «Обране» у чергу */
  async retryDzhuraQueue(): Promise<{ requeued: number }> {
    return this.request('/admin/dzhura/queue/retry-failed', { method: 'POST' });
  }

  /** JSON-експорт чату за період (доби Києва) — файл з авторизацією */
  async downloadDzhuraExport(chatId: number, from: string, to: string): Promise<{ blob: Blob; fileName: string }> {
    const url = `${this.baseUrl}/admin/dzhura/chats/${chatId}/export?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
    const headers = new Headers();
    if (this.authToken) headers.set('Authorization', this.authToken);
    const response = await fetch(url, { headers });
    if (!response.ok) {
      const text = await response.text();
      let msg = `Помилка ${response.status}`;
      try {
        const err = text ? JSON.parse(text) : {};
        if (err?.error) msg = err.error;
      } catch {
        /* ignore */
      }
      throw new Error(msg);
    }
    const disposition = response.headers.get('Content-Disposition') || '';
    const m = /filename="([^"]+)"/.exec(disposition);
    const fileName = m ? m[1] : `dzhura-chat-${chatId}-${from}_${to}.json`;
    return { blob: await response.blob(), fileName };
  }

  async getNotificationSettings(): Promise<NotificationSettings> {
    return this.request('/admin/notification-settings');
  }

  async getNotificationSettingsUsage(): Promise<NotificationSettingsUsage> {
    return this.request('/admin/notification-settings/usage');
  }

  /** Адмін: шаблони «✉️ Написати клієнту» під новим бронюванням у боті */
  async getBookingMessageTemplates(): Promise<import('@/types').BookingMessageTemplatesView> {
    return this.request('/admin/notification-settings/booking-messages');
  }

  /** Адмін: задати шаблони (`null` — повернути типові з коду) */
  async setBookingMessageTemplates(
    templates: Array<{ id?: string; title: string; text: string }> | null,
  ): Promise<import('@/types').BookingMessageTemplatesView> {
    return this.request('/admin/notification-settings/booking-messages', {
      method: 'PUT',
      body: JSON.stringify(templates === null ? { reset: true } : { templates }),
    });
  }

  async updateNotificationSettings(patch: NotificationSettingsPatch): Promise<NotificationSettings> {
    return this.request('/admin/notification-settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  }

  /**
   * Датасет міського транспорту. fresh — повз HTTP-кеш браузера (GET кешується на 5 хв): адмінка редагує
   * датасет і має бачити останній запис, інакше збереження відкотить чужі зміни (revision / 409).
   */
  async getTransportDataset(opts: { fresh?: boolean; city?: string } = {}): Promise<TransportDataset> {
    const city = opts.city ?? DEFAULT_TRANSPORT_CITY;
    // Таймаут: на «ніби є мережа» (lie-fi) запит інакше висить хвилинами, а сторінка має перейти на локальну копію
    const signal = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(TRANSPORT_DATASET_TIMEOUT_MS) : undefined;
    const dataset = await this.request<TransportDataset>(`/transport/dataset${cityQuery(city)}`, {
      ...(opts.fresh ? { cache: 'no-store' as const } : {}),
      ...(signal ? { signal } : {}),
    });
    // Номери маршрутів для показу («11/1») — для всіх, хто завантажує датасет (сайт, адмінка, стіна)
    configureRouteNames(dataset?.routes, city);
    configureRouteColors(dataset?.meta, city);
    return dataset;
  }

  /**
   * Відкриття табло з QR-наклейки (stickerScan.ts шле один раз за сесію при завантаженні табло). `sentAt` — час
   * телефона в мить відправки: разом з `occurredAt` каже серверу, скільки скан чекав у черзі офлайн, хоч би як ішов
   * годинник телефона. Без `occurredAt` воно серверу ні до чого.
   */
  async trackStickerScan(scan: { stopId: string; side: StickerSide; clientId?: string; city?: string; occurredAt?: string }): Promise<StickerScanResult> {
    return this.request('/transport/sticker-scans', {
      method: 'POST',
      body: JSON.stringify(scan.occurredAt ? { ...scan, sentAt: new Date().toISOString() } : scan),
    });
  }

  /** Людина, що колись прийшла з QR-наклейки, знову відкрила сайт (stickerReturn.ts, раз за сесію) */
  async trackStickerReturn(body: StickerReturnBody): Promise<{ ok: boolean; counted: boolean }> {
    return this.request('/transport/sticker-returns', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  /** Пасажир повідомляє факт прибуття рейсу на зупинку (довге натискання на час рейсу) */
  async reportArrival(body: ArrivalReportBody): Promise<ArrivalReportResult> {
    return this.request('/transport/arrival-reports', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  /** Адмін, «Люди»: список людей за фільтром (`query` — рядок запиту з peopleQuery, без «?») */
  async getPeople(query: string): Promise<PeopleList> {
    return this.request(`/admin/people${query ? `?${query}` : ''}`);
  }

  /** Адмін, «Люди»: плитки й розподіли першого візиту для того самого фільтра */
  async getPeopleOverview(query: string): Promise<PeopleOverview> {
    return this.request(`/admin/people/overview${query ? `?${query}` : ''}`);
  }

  /**
   * Слот акцій на табло зупинки й екран «Маячка» (`from: 'ride'`): людина лишає номер і погоджується на повідомлення про акції й нові функції.
   * Номер стає номером людини цього браузера в базі людей (Docs/people.md, «Номер із сайту»).
   */
  async leavePhone(body: { clientId: string; phone: string; stopId?: string; from?: 'ride'; city?: string; fbp?: string; fbc?: string }): Promise<{ ok: boolean }> {
    return this.request('/people/phone', { method: 'POST', body: JSON.stringify({ ...body, consent: true }) });
  }

  // ── «Маячок»: поїздка пасажира з GPS телефона (backend routes/transport-rides.ts) ──

  /** Чи може цей браузер почати поїздку (він же аварійний вимикач); адмін-токен відкриває доступ і без номера */
  async getRideConfig(clientId: string, city?: string): Promise<RideConfig> {
    const qs = new URLSearchParams({ clientId });
    if (city && city !== DEFAULT_TRANSPORT_CITY) qs.set('city', city);
    return this.request(`/transport/rides/config?${qs.toString()}`, { cache: 'no-store' });
  }

  /** Почати поїздку; повтор з тим самим `clientRideId` повертає ту саму поїздку і секрет */
  async startRide(body: {
    clientId: string;
    clientRideId: string;
    routeId: string;
    tripId?: string;
    stopId?: string;
    consent: true;
    /** «Мені вже є 14 років» на екрані згоди */
    age14: true;
    /** версія тексту згоди, який людина бачила */
    consentVersion: string;
    city?: string;
  }): Promise<{ ride: RideView; secret: string }> {
    return this.request('/transport/rides', { method: 'POST', body: JSON.stringify(body) });
  }

  /** Пакет точок GPS (найстаріші першими, не більше 240); відповідь — поїздка очима сторінки */
  async sendRidePoints(body: { rideId: number; secret: string; sentAt: number; fixes: RideFix[]; stillRidingAt?: number; city?: string }): Promise<{ ride: RideView }> {
    return this.request('/transport/rides/points', { method: 'POST', body: JSON.stringify(body) });
  }

  /** «Завершити поїздку»: мить натискання й останні точки */
  async endRide(body: { rideId: number; secret: string; pressedAt?: number; sentAt?: number; fixes?: RideFix[]; city?: string }): Promise<{ ride: RideView }> {
    return this.request('/transport/rides/end', { method: 'POST', body: JSON.stringify(body) });
  }

  /** Адмінка: останні поїздки міста */
  async getAdminRides(city: string, status?: 'active' | 'finalizing' | 'ended'): Promise<{ cityCode: string; rides: AdminRideRow[] }> {
    const qs = new URLSearchParams({ city });
    if (status) qs.set('status', status);
    return this.request(`/admin/transport/rides?${qs.toString()}`);
  }

  /** Адмінка: одна поїздка з планом (лінії маршруту) і треком */
  async getAdminRide(id: number, city: string): Promise<AdminRideDetail> {
    return this.request(`/admin/transport/rides/${id}?city=${encodeURIComponent(city)}`);
  }

  /** Адмінка, фаза 3 «у тіні»: що табло показало б із поїздок, що зараз на лінії, поруч із позначками */
  async getAdminTransportLive(city: string): Promise<import('@/types').AdminTransportLive> {
    return this.request(`/admin/transport/live?city=${encodeURIComponent(city)}`);
  }

  /** Адмінка: точність прогнозу з поїздок і з позначок проти GPS за `days` діб */
  async getRideAccuracy(city: string, days: number): Promise<import('@/types').RideAccuracyReport> {
    return this.request(`/admin/transport/rides/accuracy?city=${encodeURIComponent(city)}&days=${days}`);
  }

  /** Адмінка: знахідки графіка (поза графіком, стійкий зсув, рейс, якого не бачили) за `days` діб */
  async getRideFindings(city: string, days: number): Promise<import('@/types').RideFindingsReport> {
    return this.request(`/admin/transport/rides/findings?city=${encodeURIComponent(city)}&days=${days}`);
  }

  /** Адмінка «Маячка»: бали й виплати міста */
  async getRideRewards(city: string): Promise<import('@/types').AdminRideRewards> {
    return this.request(`/admin/transport/rides/rewards?city=${encodeURIComponent(city)}`);
  }

  /** Адмінка: виплату поповнено (`paid`) чи скасовано (`cancel`, бали повертаються в баланс); не чекає — 409 */
  async setRidePayout(id: number, action: 'paid' | 'cancel', city: string, note?: string): Promise<{ payout: unknown }> {
    return this.request(`/admin/transport/rides/payouts/${id}`, { method: 'POST', body: JSON.stringify({ action, city, ...(note ? { note } : {}) }) });
  }

  /** Адмінка: анулювати бали поїздки (`void`) чи повернути (`restore`) */
  async setRideReward(rideId: number, action: 'void' | 'restore', city: string, reason?: string): Promise<{ reward: unknown }> {
    return this.request(`/admin/transport/rides/${rideId}/reward`, { method: 'POST', body: JSON.stringify({ action, city, ...(reason ? { reason } : {}) }) });
  }

  async getRideSettings(): Promise<RideSettingsView> {
    return this.request('/admin/transport/rides/settings');
  }

  /** Записати `transport.rides` (`null` — усе типове); ключ, якого сервер не приймає, — 400 */
  async putRideSettings(value: Record<string, unknown> | null): Promise<RideSettingsView> {
    return this.request('/admin/transport/rides/settings', { method: 'PUT', body: JSON.stringify({ value }) });
  }

  /** Подарунок пасажирові № 1000 з наклейок: візит на табло — чи показати пропозицію (backend routes/passenger-gift.ts) */
  async checkPassengerGift(body: { clientId: string; city?: string; where?: 'site' }): Promise<{ gift: PassengerGiftState | null }> {
    return this.request('/transport/passenger-gift', { method: 'POST', body: JSON.stringify(body) });
  }

  /** Подарунок: сторінка зʼявилась на екрані — сервер рахує показ (і вперше каже власникові); `watched` — ролик досмотрено */
  async showPassengerGift(body: { clientId: string; watched: boolean; city?: string; where?: 'site' }): Promise<{ ok: boolean }> {
    return this.request('/transport/passenger-gift/shown', { method: 'POST', body: JSON.stringify(body) });
  }

  /** Подарунок: «Спершу розклад» — пропозиція повернеться на наступних візитах */
  async postponePassengerGift(body: { clientId: string; city?: string; where?: 'site' }): Promise<{ ok: boolean }> {
    return this.request('/transport/passenger-gift/later', { method: 'POST', body: JSON.stringify(body) });
  }

  /** Подарунок: номер для поповнення й чи хоче людина зустрітись */
  async claimPassengerGift(body: { clientId: string; phone: string; meet: boolean; city?: string; fbp?: string; fbc?: string }): Promise<{ ok: boolean }> {
    return this.request('/transport/passenger-gift/phone', { method: 'POST', body: JSON.stringify({ ...body, consent: true }) });
  }

  /** Адмін, «Люди»: усі місця бази (зупинки з назвами, заклади) — список фільтра «Місце» */
  async getPeoplePlaces(): Promise<{ places: PeoplePlace[] }> {
    return this.request('/admin/people/places');
  }

  /** Адмін, «Люди»: картка людини з повною історією */
  async getPeopleCard(id: number): Promise<PeopleCard> {
    return this.request(`/admin/people/${id}`);
  }

  /** Адмін, «Люди»: CSV аудиторії (хешовані номери відфільтрованих людей) для Google Ads або Meta */
  async downloadPeopleAudience(query: string, format: 'google' | 'meta'): Promise<{ blob: Blob; fileName: string }> {
    const url = `${this.baseUrl}/admin/people/audience.csv?${query ? `${query}&` : ''}format=${format}`;
    const headers = new Headers();
    if (this.authToken) headers.set('Authorization', this.authToken);
    const response = await fetch(url, { headers });
    if (!response.ok) throw new Error(`Помилка ${response.status}`);
    return { blob: await response.blob(), fileName: `people-${format}.csv` };
  }

  /**
   * Живе табло міста: поправка часу рейсів і попередження з позначок пасажирів. Сервер дозволяє кеш 15 с проксі, а
   * браузер іде повз свій кеш: одразу після власної позначки людина має побачити її на табло.
   */
  async getTransportLive(city?: string): Promise<import('@/types').TransportLive> {
    return this.request(`/transport/live${cityQuery(city)}`, { cache: 'no-store' });
  }

  /** Адмін: що показувати на живому табло міста (рядки для SettingRow) */
  async getTransportLiveSettings(city?: string): Promise<{ items: import('@/types').TransportLiveSettingView[] }> {
    return this.request(`/admin/transport/live/settings${cityQuery(city)}`);
  }

  /** Адмін: одне налаштування живого табло; `value: null` — типове */
  async setTransportLiveSetting(key: string, value: number | boolean | null, city?: string): Promise<import('@/types').TransportLiveSettingView> {
    return this.request(`/admin/transport/live/settings${cityQuery(city)}`, { method: 'PUT', body: JSON.stringify({ key, value }) });
  }

  /** Адмін: звіти про факт прибуття — зведення по рейсах на зупинках і останні звіти за `days` */
  async getArrivalReports(days: ArrivalReportDays = 30, city?: string): Promise<ArrivalReportStats> {
    return this.request(`/admin/transport/arrival-reports?days=${days}${cityQuery(city, '&')}`);
  }

  /** Адмін: видалити хибний звіт */
  async deleteArrivalReport(id: number, city?: string): Promise<{ ok: boolean }> {
    return this.request(`/admin/transport/arrival-reports/${id}${cityQuery(city)}`, { method: 'DELETE' });
  }

  /** Адмін: час у дорозі між зупинками за GPS-треками проти наших сегментів (лише читання) */
  /** Живий час за трекерами: що з кожним автобусом фіду зараз (Docs/korosten-live-roadmap.md) */
  async getTrackersLive(city: string): Promise<import('@/types').AdminTrackersLive> {
    return this.request(`/admin/transport/trackers/live?city=${encodeURIComponent(city)}`);
  }

  /** Точність живого часу за трекерами на записаних точках, `days` 1–30 */
  async getTrackerAccuracy(city: string, days = 7): Promise<import('@/types').TrackerAccuracyReport> {
    return this.request(`/admin/transport/trackers/accuracy?city=${encodeURIComponent(city)}&days=${days}`);
  }

  async getGpsRunTimes(city: string, days = 7): Promise<import('@/types').GpsRunTimesReport> {
    return this.request(`/admin/transport/gps/run-times?city=${encodeURIComponent(city)}&days=${days}`);
  }

  /** Адмін: зовнішні джерела розкладу (сторінка ради, data.gov.ua) і їхній останній побачений стан */
  async getWatchedSources(): Promise<{ sources: WatchedSource[] }> {
    return this.request('/admin/transport/sources');
  }

  /** Адмін: перевірити джерела зараз — те саме, що робить таймер на сервері */
  async checkWatchedSources(): Promise<{ sources: WatchedSource[] }> {
    return this.request('/admin/transport/sources/check', { method: 'POST' });
  }

  /** Адмін: «Переглянуто» — зміну джерела враховано */
  async acknowledgeWatchedSource(key: string): Promise<{ sources: WatchedSource[] }> {
    return this.request(`/admin/transport/sources/${encodeURIComponent(key)}/ack`, { method: 'POST' });
  }

  /** Адмін: статистика наклейок — відкриття по наклейках, по добах і годинах за `days`, облік друку */
  async getStickerScanStats(days: StickerStatsDays = 30, city?: string): Promise<StickerScanStats> {
    return this.request(`/admin/transport/sticker-scans?days=${days}${cityQuery(city, '&')}`);
  }

  /** Адмін: люди з наклейок — нові, постійні, перші зупинки (вкладка «Наклейки зупинок» → «Люди») */
  async getStickerPeople(days: StickerStatsDays = 30, city?: string): Promise<StickerPeopleStats> {
    return this.request(`/admin/transport/sticker-people?days=${days}${cityQuery(city, '&')}`);
  }

  /** Стіна наклейок, вкладка «Люди» — тим самим ключем стіни, що й GET /transport/sticker-wall */
  async getPeopleWall(key: string, city?: string): Promise<PeopleWallSnapshot> {
    return this.request(`/transport/sticker-wall/people?key=${encodeURIComponent(key)}${cityQuery(city, '&')}`);
  }

  /** Віджет на стіну: сьогоднішні зараховані поїздки «Маячка» (доступ за ключем посилання) */
  async getRideWall(key: string, city?: string): Promise<RideWallSnapshot> {
    return this.request(`/transport/sticker-wall/rides?key=${encodeURIComponent(key)}${cityQuery(city, '&')}`);
  }

  /** Віджет на стіну: сьогоднішні відкриття з QR + нові скани з id > after (доступ за ключем посилання) */
  async getStickerWall(key: string, after = 0, city?: string): Promise<StickerWallSnapshot> {
    return this.request(`/transport/sticker-wall?key=${encodeURIComponent(key)}&after=${after}${cityQuery(city, '&')}`);
  }

  /**
   * Облік реклами «Доведе» (ads/adEvents.ts через чергу outbox): «Доведе»-події йдуть із X-Dovede-Token — сервер
   * за ним (чи за токеном адміна) визначає, хто відкрив сторінку
   */
  async trackAdEvent(body: AdEventBody): Promise<{ ok: boolean; counted: boolean }> {
    return this.request('/ads/events', {
      method: 'POST',
      headers: body.placement === 'dovede' ? this.dovedeHeaders() : {},
      body: JSON.stringify(body),
    });
  }

  /** Вкладка «Реклама» на стіні наклейок: перегляди тизера й ролика «Доведе» (ключ стіни) */
  async getAdWall(key: string, city?: string): Promise<AdWallSnapshot> {
    return this.request(`/ads/wall?key=${encodeURIComponent(key)}${cityQuery(city, '&')}`);
  }

  /** Адмін: ключ посилання на віджет «Відкриття з QR» для телефона на стіні */
  async getStickerWallKey(): Promise<{ key: string }> {
    return this.request('/admin/transport/sticker-wall-key');
  }

  /** Адмін: друк або SVG наклейок зупинки — для статистики («наклейка є») */
  async recordStickerPrint(
    print: { stopId: string; sides: StickerSide[]; size: 'A5' | 'A4' },
    city?: string
  ): Promise<{ ok: boolean; count: number }> {
    return this.request('/admin/transport/sticker-prints', {
      method: 'POST',
      body: JSON.stringify({ ...print, ...cityField(city) }),
    });
  }

  /**
   * Повний датасет у базу. baseRevision — revision з GET, від якої редагувала вкладка: якщо датасет у базі
   * відтоді змінився (інша вкладка, перерахунок часу, скрипт), сервер відповідає 409 і нічого не пише.
   * Без baseRevision перевірки немає (скрипти).
   */
  async putTransportDataset(dataset: TransportDataset, baseRevision?: string | null, city?: string): Promise<{
    ok: boolean;
    counts: {
      stops: number;
      routes: number;
      routeStops: number;
      trips: number;
      segments: number;
      /** Варіантів шляху в усіх маршрутах (новий сервер) */
      variants?: number;
    };
    /** Мітка щойно збереженого датасету — наступний PUT шле її як baseRevision */
    revision?: string | null;
  }> {
    const body: Record<string, unknown> = { ...dataset };
    delete body.revision;
    if (baseRevision) body.baseRevision = baseRevision;
    return this.request(`/transport/dataset${cityQuery(city)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  }

  async recalculateTransportSegments(routeId?: string, city?: string): Promise<{
    ok: boolean;
    routes: string[];
    segmentsWritten: number;
    segmentsKept: number;
    osrmRequested: number;
    osrmFailed: number;
    corrections: string[];
  }> {
    return this.request(`/admin/transport/recalculate-segments${cityQuery(city)}`, {
      method: 'POST',
      body: JSON.stringify(routeId ? { routeId } : {}),
    });
  }
}

export const apiClient = new ApiClient(API_URL);
