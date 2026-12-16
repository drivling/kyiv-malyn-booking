import { apiClient } from '@/api/client';
import { metaBrowserIds } from '@/analytics/metaPixel';
import { visitorId } from '@/analytics/visitorId';
import { cityField } from '@/site/transportCity';
import { markPhoneLeft, uaMobile } from './boardPromo';

/** Набране — не український мобільний: поле підсвічується, на сервер нічого не йде */
export class PhoneFormatError extends Error {
  constructor() {
    super('Перевірте номер: потрібен український мобільний, наприклад 067 123 45 67.');
  }
}

/**
 * Зберегти номер, який людина лишила сама, — у слоті акцій (`board`) чи на екрані «Маячка» (`ride`). Згода в обох місцях
 * одна (PhoneConsent.tsx). Помилка — `Error` із текстом для людини.
 *
 * Подію `Lead` у Meta шле сервер — з хешем цього номера (backend people/meta-capi.ts); мітки пікселя з кук зводять її
 * з цим браузером. З браузера подія не йде, щоб не рахуватись двічі.
 */
export async function savePhone(raw: string, at: { from: 'board' | 'ride'; city: string; stopId?: string }): Promise<void> {
  const clientId = visitorId();
  const phone = uaMobile(raw);
  if (!phone || !clientId) throw new PhoneFormatError();
  try {
    await apiClient.leavePhone({
      clientId,
      phone,
      ...(at.stopId ? { stopId: at.stopId } : {}),
      ...(at.from === 'ride' ? { from: 'ride' as const } : {}),
      ...cityField(at.city),
      ...metaBrowserIds(),
    });
  } catch (err) {
    throw err instanceof Error && err.message ? err : new Error('Не вдалося зберегти номер. Спробуйте ще раз.');
  }
  markPhoneLeft();
}
