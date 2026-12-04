import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiClient } from '@/api/client';
import { gaTrackEvent } from '@/analytics/googleAnalytics';
import { metaBrowserIds } from '@/analytics/metaPixel';
import { visitorId } from '@/analytics/visitorId';
import { PRIVACY_POLICY_PAGE_LINK } from '@/legal/sitePublic';
import { cityField } from '@/site/transportCity';
import { isPrerendering } from '@/utils/prerender';
import { PHONE_LEFT_EVENT, dismissPhoneOffer, markPhoneLeft, shouldOfferPhone, uaMobile } from './boardPromo';
import './BoardPromoSlot.css';

type Step = 'teaser' | 'form' | 'sending' | 'done';

/**
 * Слот акцій на табло зупинки — пункт списку відправлень (`<li>`; там, де списку нема, — `as="div"`): коли показувати
 * нічого, у розмітці його нема. Зараз у ньому одна пропозиція: лишити номер, щоб першими дізнаватись про акції й нові
 * функції. Спершу це один рядок із кнопкою — табло лишається табло; форма з полем номера й текстом згоди
 * розгортається за натиском. Номер іде на сервер разом з анонімним id браузера (`POST /people/phone`) і стає
 * номером цієї людини в базі людей; у браузері лишається тільки позначка «вже лишив». Закрита пропозиція
 * повертається за 30 днів.
 *
 * Не показується: у статичному HTML (prerender), без localStorage (нема id браузера), тим, хто вже лишив номер або
 * недавно закрив пропозицію. Номер дали деінде, поки слот на екрані (сторінка подарунка, форма бронювання), — слот
 * ховається одразу (`PHONE_LEFT_EVENT`); власна подяка слоту після його ж форми лишається.
 */
export const BoardPromoSlot: React.FC<{ stopId: string; city: string; as?: 'li' | 'div' }> = ({ stopId, city, as: Wrap = 'li' }) => {
  const [visible, setVisible] = useState(false);
  const [step, setStep] = useState<Step>('teaser');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const shownFor = useRef<string | null>(null);

  // після монтування: статичний HTML і перший рендер клієнта мають збігатись
  useEffect(() => {
    if (isPrerendering() || !visitorId() || !shouldOfferPhone()) return;
    setVisible(true);
  }, []);

  useEffect(() => {
    if (!visible || shownFor.current === stopId) return;
    shownFor.current = stopId;
    gaTrackEvent('transport_promo_slot', { action: 'shown', stop: stopId });
  }, [visible, stopId]);

  useEffect(() => {
    if (step === 'form') input.current?.focus();
  }, [step]);

  // номер дали деінде — слот більше не питає; свою форму (надсилання й подяку) не чіпаємо
  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => {
    const onLeft = () => {
      if (stepRef.current !== 'sending' && stepRef.current !== 'done') setVisible(false);
    };
    window.addEventListener(PHONE_LEFT_EVENT, onLeft);
    return () => window.removeEventListener(PHONE_LEFT_EVENT, onLeft);
  }, []);

  if (!visible) return null;

  const open = () => {
    gaTrackEvent('transport_promo_slot', { action: 'open', stop: stopId });
    setStep('form');
  };

  const dismiss = () => {
    gaTrackEvent('transport_promo_slot', { action: 'dismiss', stop: stopId });
    dismissPhoneOffer();
    setVisible(false);
  };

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
      // подію `Lead` у Meta шле сервер — з хешем цього номера (backend people/meta-capi.ts); мітки пікселя з кук
      // зводять її з цим браузером. З браузера подія не йде, щоб не рахуватись двічі
      await apiClient.leavePhone({ clientId, phone: normalized, stopId, ...cityField(city), ...metaBrowserIds() });
      markPhoneLeft();
      gaTrackEvent('transport_promo_slot', { action: 'sent', stop: stopId });
      setStep('done');
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Не вдалося зберегти номер. Спробуйте ще раз.');
      setStep('form');
    }
  };

  if (step === 'done') {
    return (
      <Wrap className="lt-board-promo">
        <aside className="lt-promo lt-promo--done" aria-label="Акції й нові функції" role="status">
          <p className="lt-promo__title">Дякуємо! Номер збережено.</p>
          <p className="lt-promo__text">Напишемо, коли буде акція чи нова функція — не частіше, ніж це справді варто.</p>
        </aside>
      </Wrap>
    );
  }

  if (step === 'teaser') {
    return (
      <Wrap className="lt-board-promo">
        <aside className="lt-promo lt-promo--teaser" aria-label="Акції й нові функції">
          <p className="lt-promo__title">Акції й нові функції — дізнавайтесь першими</p>
          <button type="button" className="lt-promo__close" aria-label="Закрити пропозицію" onClick={dismiss}>
            ×
          </button>
          <button type="button" className="lt-promo__cta" onClick={open}>
            Залишити номер
          </button>
        </aside>
      </Wrap>
    );
  }

  const sending = step === 'sending';
  return (
    <Wrap className="lt-board-promo">
    <aside className="lt-promo lt-promo--form" aria-label="Акції й нові функції">
      <form onSubmit={submit} noValidate>
        <label className="lt-promo__title" htmlFor="lt-promo-phone">
          Ваш номер — розкажемо про акції й нові функції першими
        </label>
        <div className="lt-promo__row">
          <input
            id="lt-promo-phone"
            ref={input}
            className="lt-promo__input"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="067 123 45 67"
            value={phone}
            disabled={sending}
            aria-invalid={error ? true : undefined}
            aria-describedby="lt-promo-consent"
            onChange={(e) => setPhone(e.target.value)}
          />
          <button type="submit" className="lt-promo__cta" disabled={sending}>
            {sending ? 'Зберігаю…' : 'Залишити номер'}
          </button>
        </div>
        {error ? (
          <p className="lt-promo__error" role="alert">
            {error}
          </p>
        ) : null}
        <p id="lt-promo-consent" className="lt-promo__consent">
          Натискаючи «Залишити номер», ви погоджуєтесь отримувати від нас повідомлення про акції й нові функції. Відмовитись можна будь-коли —{' '}
          <Link to={PRIVACY_POLICY_PAGE_LINK}>як саме, у політиці конфіденційності</Link>.
        </p>
        <button type="button" className="lt-promo__later" onClick={dismiss} disabled={sending}>
          Не зараз
        </button>
      </form>
    </aside>
    </Wrap>
  );
};
