import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { apiClient } from '@/api/client';
import { gaTrackEvent } from '@/analytics/googleAnalytics';
import { metaBrowserIds, metaTrackEvent } from '@/analytics/metaPixel';
import { visitorId } from '@/analytics/visitorId';
import { PRIVACY_POLICY_PAGE_LINK } from '@/legal/sitePublic';
import { cityField } from '@/site/transportCity';
import type { PassengerGiftState } from '@/types';
import { markPhoneLeft, uaMobile } from '../promo/boardPromo';
import { markGiftClaimed, sawGiftVideo, whereField, type GiftWhere } from './passengerGift';
import './PassengerGiftSheet.css';

type Step = 'offer' | 'sending' | 'done';

/** Конфеті з крапок ролика: колір, місце, затримка — сталі, щоб кадр був той самий у всіх */
const DOTS = [
  { x: 8, d: 0, c: 'b', s: 14 },
  { x: 19, d: 0.5, c: 'p', s: 10 },
  { x: 31, d: 0.2, c: 'g', s: 12 },
  { x: 44, d: 0.8, c: 'b', s: 9 },
  { x: 57, d: 0.1, c: 'p', s: 14 },
  { x: 68, d: 0.6, c: 'b', s: 11 },
  { x: 79, d: 0.3, c: 'g', s: 9 },
  { x: 91, d: 0.9, c: 'b', s: 13 },
  { x: 14, d: 1.2, c: 'b', s: 8 },
  { x: 50, d: 1.4, c: 'g', s: 10 },
  { x: 85, d: 1.1, c: 'p', s: 12 },
] as const;

/**
 * Сторінка подарунка пасажирові № 1000 (passengerGift.ts): на весь екран поверх табло, у стилі ролика «Тисяча
 * крапок» (білий фон, темно-синій текст, блакитна крапка). Один екран: сума, поле номера, «давайте зустрінемось» і
 * дві кнопки — людина прийшла по розклад, тож «Спершу розклад» завжди поруч і закриває сторінку одразу.
 * `offer: 'again'` — повторна пропозиція на наступних візитах. Поки сторінка відкрита, табло (#root) недоступне, а фокус
 * стає на заголовок сторінки (читач екрана оголошує її; поле номера не фокусуємо — клавіатура телефона закрила б
 * пів екрана); після закриття фокус повертається туди, де був.
 * Щойно сторінка зʼявилась, вона каже про це серверу: показ рахується звідси, а не з відповіді «показати».
 * `where: 'site'` — сторінку відкрито не з табло, а деінде на сайті (SiteGiftOffer.tsx): сервер рахує це окремим
 * разовим показом.
 * У Meta — три події, як види в базі людей: `GiftOffer` (сторінку показано) і `GiftLater` (відклав) ідуть із браузера,
 * `GiftPhone` (дав номер) шле сервер разом із хешем номера (як `Lead` у слоті акцій) — текст погоджено з юристами, міняти не можна!
 */
export default function PassengerGiftSheet({
  gift,
  city,
  onClose,
  where = 'board',
}: {
  gift: PassengerGiftState;
  city: string;
  onClose: () => void;
  where?: GiftWhere;
}) {
  const [step, setStep] = useState<Step>('offer');
  const [phone, setPhone] = useState('');
  const [meet, setMeet] = useState(true);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const done = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const again = gift.offer === 'again';

  useEffect(() => {
    gaTrackEvent('transport_gift', { action: 'shown', offer: gift.offer ?? 'first' });
    metaTrackEvent('GiftOffer', { offer: gift.offer ?? 'first' }, true);
  }, [gift.offer]);

  // показ рахує сервер — і лише звідси; не дійшло — не біда: «відклав» і «дав номер» теж означають «бачив»
  useEffect(() => {
    const clientId = visitorId();
    if (clientId) void apiClient.showPassengerGift({ clientId, watched: sawGiftVideo(), ...cityField(city), ...whereField(where) }).catch(() => undefined);
  }, [city, where]);

  // табло під сторінкою недоступне для фокусу й читача екрана, а фокус — у сторінці: без цього він лишився б ніде
  // (те, на чому стояв, щойно стало inert). Після закриття, коли табло знову доступне, фокус повертається туди, де був
  useEffect(() => {
    const active = document.activeElement;
    const before = active instanceof HTMLElement && active !== document.body ? active : null;
    const root = document.getElementById('root');
    if (root) {
      root.inert = true;
      root.setAttribute('aria-hidden', 'true');
    }
    title.current?.focus({ preventScroll: true });
    return () => {
      if (root) {
        root.inert = false;
        root.removeAttribute('aria-hidden');
      }
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    if (step === 'done') done.current?.focus();
  }, [step]);

  const later = () => {
    gaTrackEvent('transport_gift', { action: 'later', offer: gift.offer ?? 'first' });
    metaTrackEvent('GiftLater', { offer: gift.offer ?? 'first' }, true);
    const clientId = visitorId();
    if (clientId) void apiClient.postponePassengerGift({ clientId, ...cityField(city), ...whereField(where) }).catch(() => undefined);
    onClose();
  };

  const latest = useRef({ step, later, onClose });
  latest.current = { step, later, onClose };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const cur = latest.current;
      if (cur.step === 'offer') cur.later();
      else if (cur.step === 'done') cur.onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clientId = visitorId();
    const normalized = uaMobile(phone);
    if (!normalized || !clientId) {
      setError('Перевірте номер: потрібен український мобільний, наприклад 067 123 45 67.');
      input.current?.focus();
      return;
    }
    setError('');
    setStep('sending');
    try {
      // подію `GiftPhone` у Meta шле сервер — з хешем цього номера; мітки пікселя з кук зводять її з цим браузером.
      // З браузера подія не йде, щоб у Meta не лишилась копія без номера
      await apiClient.claimPassengerGift({ clientId, phone: normalized, meet, ...cityField(city), ...metaBrowserIds() });
      markGiftClaimed();
      // номер уже є — слот акцій на табло більше не питає
      markPhoneLeft();
      gaTrackEvent('transport_gift', { action: 'sent', offer: gift.offer ?? 'first', meet });
      setStep('done');
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Не вдалося зберегти номер. Спробуйте ще раз.');
      setStep('offer');
    }
  };

  const sending = step === 'sending';
  const sum = `${gift.uah} ₴`;

  return createPortal(
    <div className="pgift" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="pgift__dots" aria-hidden="true">
        {DOTS.map((d, i) => (
          <span
            key={i}
            className={`pgift__confetti pgift__confetti--${d.c}`}
            style={{ left: `${d.x}%`, width: d.s, height: d.s, animationDelay: `${d.d}s` }}
          />
        ))}
      </div>
      <div className="pgift__card">
        <p className="pgift__eyebrow">
          <span className="pgift__dot" aria-hidden="true" />
          Пасажир № {gift.number}
        </p>

        {step === 'done' ? (
          <>
            <h2 id={titleId} className="pgift__title">
              Готово!
            </h2>
            <p className="pgift__lead">
              Поповнимо ваш рахунок на <b>{sum}</b> найближчим часом.
              {meet ? ' А ще зателефонуємо, щоб домовитися про зустріч і передати подарунок.' : ''}
            </p>
            <p className="pgift__lead">Дякуємо, що їздите з нами.</p>
            <button ref={done} type="button" className="pgift__cta" onClick={onClose}>
              До розкладу
            </button>
          </>
        ) : (
          <>
            <h2 id={titleId} ref={title} tabIndex={-1} className="pgift__title">
              {again ? 'Ваш подарунок досі чекає' : 'Тисячний пасажир — це ви!'}
            </h2>
            <p className="pgift__lead">
              {again
                ? 'Ви — тисячна людина, яка знайшла нас через наклейку на зупинці. Подарунок ми відклали для вас:'
                : 'Ви — тисячна людина, яка відсканувала нашу наклейку на зупинці. Дякуємо — і даруємо:'}
            </p>
            <div className="pgift__gift">
              <span className="pgift__sum">
                {gift.uah}
                <span className="pgift__cur">₴</span>
              </span>
              <span className="pgift__sum-note">
                на ваш мобільний — це <b>{gift.rides} поїздок</b> за наш рахунок
              </span>
            </div>

            <form className="pgift__form" onSubmit={submit} noValidate>
              <label className="pgift__label" htmlFor="pgift-phone">
                Номер, який поповнити
              </label>
              <input
                id="pgift-phone"
                ref={input}
                className="pgift__input"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="067 123 45 67"
                value={phone}
                disabled={sending}
                aria-invalid={error ? true : undefined}
                aria-describedby="pgift-fine"
                onChange={(e) => setPhone(e.target.value)}
              />
              {error ? (
                <p className="pgift__error" role="alert">
                  {error}
                </p>
              ) : null}
              <label className="pgift__meet">
                <input type="checkbox" checked={meet} disabled={sending} onChange={(e) => setMeet(e.target.checked)} />
                <span>
                  Ми підготували для вас ще один подарунок і хочемо передати його особисто. <b>Давайте зустрінемось</b>
                </span>
              </label>
              <button type="submit" className="pgift__cta" disabled={sending}>
                {sending ? 'Зберігаю…' : `Отримати ${sum}`}
              </button>
              <button type="button" className="pgift__later" onClick={later} disabled={sending}>
                {again ? 'Не зараз' : 'Спершу розклад'}
              </button>
              <p id="pgift-fine" className="pgift__fine">
                {again ? '' : 'Подарунок не згорить — нагадаємо згодом. '}
                Номер потрібен лише для подарунка: поповнимо рахунок, а якщо погодитесь на зустріч — зателефонуємо.{' '}
                <a href={PRIVACY_POLICY_PAGE_LINK} target="_blank" rel="noopener">
                  Політика конфіденційності
                </a>
              </p>
            </form>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
