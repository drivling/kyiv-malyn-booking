import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { gaTrackEvent } from '@/analytics/googleAnalytics';
import type { RideConfig } from '@/types';
import { PhoneConsent } from '../promo/PhoneConsent';
import { PhoneFormatError, savePhone } from '../promo/savePhone';
import { loadRideConfig } from './rideAccess';
import { DEFAULT_RIDE_RULES, payoutText, phoneRefusedText } from './rideText';

/**
 * Крок «номер» на екрані поїздки: «Маячок» видно всім, а користуватись ним поки може лише той, хто лишив номер (номер —
 * наша заміна входу, кодом його не перевіряємо). Просимо саме тут, коли людина вже захотіла їхати, і кажемо навіщо.
 * Форма й згода ті самі, що в слоті акцій (promo/savePhone.ts, promo/PhoneConsent.tsx); закрита тут пропозиція слот акцій
 * не ховає, і навпаки.
 *
 * Номер збережено — сервер питаємо знову (`PHONE_LEFT_EVENT` → `useRideAccess`), і екран сам переходить до згоди:
 * `gate` стає null. Сервер однаково не пускає — кажемо це тут, з тим самим полем.
 */
export function RidePhoneStep({
  top,
  city,
  routeId,
  stopId,
  config,
  onClose,
}: {
  top: ReactNode;
  city: string;
  routeId: string;
  stopId?: string;
  config: RideConfig | null;
  onClose: () => void;
}) {
  const [phone, setPhone] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const consentId = useId();
  const errorId = useId();

  useEffect(() => {
    gaTrackEvent('transport_ride', { action: 'phone_ask', route_id: routeId });
  }, [routeId]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (sending) return;
    setError('');
    setSending(true);
    try {
      await savePhone(phone, { from: 'ride', city, stopId });
      gaTrackEvent('transport_ride', { action: 'phone_sent', route_id: routeId });
      const fresh = await loadRideConfig(city);
      if (fresh && !fresh.allowed) setError(phoneRefusedText(fresh.reason));
    } catch (err) {
      setError(err instanceof Error ? err.message : '');
      if (err instanceof PhoneFormatError) input.current?.focus();
    }
    setSending(false);
  };

  return (
    <form className="ride__form" onSubmit={(e) => void submit(e)} noValidate>
      {top}
      <p className="ride__lead">Ваш телефон підкаже іншим пасажирам, де зараз автобус.</p>
      <ul className="ride__facts">
        <li><b>Потрібен номер.</b> Поки що «Маячком» можуть користуватися лише пасажири, які залишили номер телефону. Питаємо один раз.</li>
        <li><b>Навіщо.</b> На нього рахуємо бали: {payoutText(config?.reward ?? DEFAULT_RIDE_RULES).replace(' ₴', '\u00a0₴')}.</li>
        <li><b>Що далі.</b> Умови поїздки: місце телефона записуємо лише після «Почати». Участь — від 14 років.</li>
      </ul>
      <div className="ride__phone">
        <label htmlFor={inputId}>Ваш номер телефону</label>
        <input
          id={inputId}
          ref={input}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="067 123 45 67"
          value={phone}
          readOnly={sending}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${errorId} ${consentId}` : consentId}
          onChange={(e) => setPhone(e.target.value)}
        />
        {error ? <p id={errorId} className="ride__alert" role="alert">{error}</p> : null}
        <p id={consentId} className="ride__note">
          <PhoneConsent newTab />
        </p>
      </div>
      <div className="ride__actions">
        <button type="submit" className="ride__btn ride__btn--primary" disabled={sending}>{sending ? 'Зберігаю…' : 'Залишити номер'}</button>
        <button type="button" className="ride__btn" onClick={onClose}>Не зараз</button>
      </div>
    </form>
  );
}
