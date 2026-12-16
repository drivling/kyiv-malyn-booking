import { Link } from 'react-router-dom';
import { PRIVACY_POLICY_PAGE_LINK } from '@/legal/sitePublic';

/**
 * Згода під полем номера — одна для слота акцій і для екрана «Маячка»: номер просимо для всіх нових функцій разом.
 * Новий текст — нова `PHONE_CONSENT_VERSION` (backend/src/people/site-phone.ts). Кнопка форми має зватися «Залишити номер».
 * `newTab` — посилання не забирає людину з екрана поїздки.
 */
export function PhoneConsent({ newTab = false }: { newTab?: boolean }) {
  return (
    <>
      Натискаючи «Залишити номер», ви погоджуєтесь отримувати від нас повідомлення про акції й нові функції. Відмовитись можна будь-коли —{' '}
      <Link to={PRIVACY_POLICY_PAGE_LINK} {...(newTab ? { target: '_blank', rel: 'noopener' } : {})}>
        як саме, у політиці конфіденційності
      </Link>
      .
    </>
  );
}
