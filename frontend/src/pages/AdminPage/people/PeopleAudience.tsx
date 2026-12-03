import React, { useState } from 'react';
import { apiClient } from '@/api/client';
import type { PeopleOverview } from '@/types';
import { EmptyState, StatTile, StatTiles } from '../kit';
import { hashedPhonesCount, peopleCount } from './peopleText';

/**
 * Розділ «Аудиторія для реклами»: скільки відфільтрованих людей має номер (лише вони потрапляють у файл), чому
 * решта не потрапляє і звідки береться номер; файл із хешами SHA-256 для Google Ads або Meta.
 */
export const PeopleAudience: React.FC<{ overview: PeopleOverview | null; query: string; onError: (message: string) => void }> = ({ overview, query, onError }) => {
  const [exporting, setExporting] = useState('');

  const exportAudience = async (format: 'google' | 'meta') => {
    setExporting(format);
    try {
      const { blob, fileName } = await apiClient.downloadPeopleAudience(query, format);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Не вдалося вивантажити аудиторію');
    } finally {
      setExporting('');
    }
  };

  if (!overview) return <p className="people-muted">Завантаження…</p>;
  const { total, withPhone } = overview;
  const none = !withPhone;

  return (
    <div className="people-audience">
      <p className="people-audience-lead">
        Google Ads (Customer Match) і Meta (Custom Audience) знаходять людей за номером телефону, тому у файл потрапляють лише люди з номером. Номери у файлі — хеші SHA-256 у форматі платформи; сервер нікуди їх не надсилає, файл у рекламний кабінет
        завантажуєте ви.
      </p>

      <StatTiles label="Аудиторія за фільтром">
        <StatTile label="Людей за фільтром" value={total} />
        <StatTile label="З номером" value={withPhone} sub="підуть у файл" tone={none && total ? 'warn' : 'default'} />
        <StatTile label="Без номера" value={total - withPhone} sub="не підуть" />
      </StatTiles>

      {none ? (
        <EmptyState>
          {total
            ? `За цим фільтром ${peopleCount(total)} і жодного номера — вивантажувати нічого. Це анонімні відвідувачі: про них відомий лише id браузера, а його рекламні кабінети не приймають.`
            : 'За цим фільтром нікого немає.'}
        </EmptyState>
      ) : null}

      <div className="people-audience-actions">
        <button type="button" className="admin-kit-btn" disabled={none || !!exporting} onClick={() => exportAudience('google')}>
          {exporting === 'google' ? 'Готую…' : 'CSV для Google Ads'}
        </button>
        <button type="button" className="admin-kit-btn" disabled={none || !!exporting} onClick={() => exportAudience('meta')}>
          {exporting === 'meta' ? 'Готую…' : 'CSV для Meta'}
        </button>
        {!none ? <span className="people-muted">У файлі буде {hashedPhonesCount(withPhone)}.</span> : null}
      </div>

      <section className="people-panel">
        <h3>Звідки в людини береться номер</h3>
        <ul className="people-audience-how">
          <li>Людина сама лишила номер у слоті акцій на табло зупинки — і погодилась на повідомлення про акції й нові функції.</li>
          <li>Забронювала маршрутку на сайті — номер із форми бронювання стає номером цього браузера.</li>
          <li>Гість закладу лишив номер у замовленні, відгуку чи на касі — заклад (LiveShop) надсилає його разом із подією.</li>
          <li>Гостя закладу склеєно з відвідувачем сайту транспорту переходом із QR-меню — тоді номер із закладу стає номером і цієї людини.</li>
        </ul>
        <p className="people-muted">
          Решта людей з наклейок, реклами «Доведе» й «Факту прибуття» лишаються анонімними. Тих, хто лишив номер саме заради акцій, знаходить фільтр «Була подія → Залишив номер на
          табло».
        </p>
      </section>
    </div>
  );
};
