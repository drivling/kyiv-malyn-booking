import React, { useState } from 'react';
import { gaTrackEvent } from '@/analytics/googleAnalytics';
import { dateUrlToIso, isoToDateUrl, nowClock, parseDateUrl, todayDateUrl, tomorrowDateUrl } from './dateUrl';
import { clockMins, isNowPick, shortDayLabel, timeForDay } from './dateTimePick';

export interface DateTimeValue {
  /** `DD.MM.YY` — як у `?d=` */
  date: string;
  /** `HH:MM` — як у `?h=` */
  time: string;
}

interface DateTimeControlsProps extends DateTimeValue {
  /** Будь-яка зміна: день, поле часу або «Зараз». Завжди обидва значення разом. */
  onChange: (next: DateTimeValue) => void;
  /** Префікс для id полів (`{prefix}-date`, `{prefix}-time`) */
  idPrefix?: string;
  /** Для події `transport_date_chip` */
  page: 'planner' | 'board' | 'route';
  /** Лише планувальник: час — це прибуття, а не відправлення. Без onArriveChange перемикача немає. */
  arrive?: boolean;
  onArriveChange?: (arrive: boolean) => void;
  /** Кнопки сторінки в кінці рядка дня (планувальник на телефоні — «Карта») */
  dayTrailing?: React.ReactNode;
  /** Кнопки сторінки в кінці рядка часу (табло — «Весь день», «Поруч зі мною») */
  timeTrailing?: React.ReactNode;
}

/** Відкрити системний календар для прозорого поля дати (на компʼютері клік сам його не відкриває) */
function openPicker(input: HTMLInputElement) {
  try {
    input.showPicker?.();
  } catch {
    /* браузер відкриє сам або вже відкрив */
  }
}

/**
 * Блок «Коли»: два рядки, і все, що вибрано, завжди видно.
 * 1) день — «Сьогодні» / «Завтра» / «Дата» (системний календар);
 * 2) час — «Виїзд» / «Прибуття» (лише планувальник), системне поле часу і «Зараз».
 * Зміни застосовуються одразу; який час лишається після зміни дня — `timeForDay`.
 */
export const DateTimeControls: React.FC<DateTimeControlsProps> = ({
  date,
  time,
  onChange,
  idPrefix = 'lt-search',
  page,
  arrive = false,
  onArriveChange,
  dayTrailing,
  timeTrailing,
}) => {
  /** Людина сама змінила час у полі — такий час переходить і на інший день */
  const [timeEdited, setTimeEdited] = useState(false);
  const today = todayDateUrl();
  const tomorrow = tomorrowDateUrl();
  const isToday = date === today;
  const isTomorrow = date === tomorrow;
  const isOtherDay = !isToday && !isTomorrow && Boolean(parseDateUrl(date));

  const pickDay = (target: string, chip: 'today' | 'tomorrow' | 'custom') => {
    gaTrackEvent('transport_date_chip', { chip, page });
    const nextTime = timeForDay(target, { date, time }, timeEdited);
    // час замінили на «зараз» — він більше не «свій»
    if (target === today && nextTime !== time) setTimeEdited(false);
    onChange({ date: target, time: nextTime });
  };

  return (
    <div className="lt-when" role="group" aria-label="Дата і час">
      <div className="lt-when-row">
        <div className="lt-seg lt-when-days" role="group" aria-label="День">
          <button type="button" className="lt-seg-btn" aria-pressed={isToday} onClick={() => pickDay(today, 'today')}>
            Сьогодні
          </button>
          <button type="button" className="lt-seg-btn" aria-pressed={isTomorrow} onClick={() => pickDay(tomorrow, 'tomorrow')}>
            Завтра
          </button>
          <div className={`lt-seg-btn lt-seg-date${isOtherDay ? ' lt-seg-date--on' : ''}`}>
            {!isOtherDay && (
              <svg className="lt-seg-date-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden focusable="false">
                <rect x="1.75" y="3" width="12.5" height="11" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
                <path d="M1.75 6.5h12.5M5 1.5v3M11 1.5v3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            )}
            <span aria-hidden>{isOtherDay ? shortDayLabel(date) : 'Дата'}</span>
            <input
              id={`${idPrefix}-date`}
              type="date"
              className="lt-seg-date-input"
              aria-label="Дата"
              value={dateUrlToIso(date)}
              onClick={(e) => openPicker(e.currentTarget)}
              onChange={(e) => {
                // очищене поле — не вибір: лишаємо день, який був
                const picked = isoToDateUrl(e.target.value);
                if (picked) pickDay(picked, 'custom');
              }}
            />
          </div>
        </div>
        {dayTrailing}
      </div>
      <div className="lt-when-row">
        {onArriveChange && (
          <div className="lt-seg lt-when-mode" role="group" aria-label="Вказаний час — це">
            {(
              [
                { on: false, label: 'Виїзд' },
                { on: true, label: 'Прибуття' },
              ] as const
            ).map(({ on, label }) => (
              <button
                key={label}
                type="button"
                className="lt-seg-btn"
                aria-pressed={arrive === on}
                onClick={() => {
                  if (arrive === on) return;
                  gaTrackEvent('transport_arrive_by', { on });
                  onArriveChange(on);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <input
          id={`${idPrefix}-time`}
          type="time"
          className="lt-when-time"
          aria-label="Час"
          value={clockMins(time) != null ? time : ''}
          onChange={(e) => {
            // неповне значення (стерли години) — не вибір: поле повернеться до попереднього часу
            if (!e.target.value) return;
            setTimeEdited(true);
            onChange({ date, time: e.target.value });
          }}
        />
        <button
          type="button"
          className="lt-when-now"
          aria-pressed={isNowPick(date, time)}
          onClick={() => {
            gaTrackEvent('transport_date_chip', { chip: 'now', page });
            setTimeEdited(false);
            onChange({ date: todayDateUrl(), time: nowClock() });
          }}
        >
          Зараз
        </button>
        {timeTrailing}
      </div>
    </div>
  );
};
