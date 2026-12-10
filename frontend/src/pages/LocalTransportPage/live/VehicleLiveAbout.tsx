import type { TransportProfile } from '@/site/transportCity';

/**
 * Пояснення всюди, де людина бачить час із трекерів автобусів (табло зупинки, сторінка маршруту): звідки він (дані
 * ради — CC BY, тож із назвою джерела), чому на дальших зупинках поправка менша і чому час проїзду — з «≈».
 */
export function VehicleLiveAbout({ source }: { source: TransportProfile['liveSource'] }) {
  return (
    <p className="lt-live-about">
      <span className="lt-live-dot" aria-hidden />
      <span>
        Час «за GPS автобуса» — від трекера в самому автобусі
        {source ? (
          <>
            {' '}
            (дані:{' '}
            <a href={source.href} target="_blank" rel="noopener noreferrer">
              {source.label}
            </a>
            )
          </>
        ) : null}
        . На дальших зупинках поправка менша: автобус часто наздоганяє розклад. Час проїзду зупинок приблизний: трекер
        шле місце раз на кілька хвилин.
      </span>
    </p>
  );
}
