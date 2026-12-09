import type { CSSProperties } from 'react';
import { WallBadges } from './WallBadges';
import { WallFlapCounter } from './WallFlapCounter';
import { WallRideTalon } from './WallRideTalon';
import { WallTalon } from './WallTalon';
import { newcomerHeadline, partyTeam, passengerCountdown, plural, schemePalette, seeded, textOn, type Celebration, type WallRide, type WallTicket } from './stickerWall';

const PIECES = 30;
/** Тизер «Крапка»: біле тло, блакитна крапка, темно-бірюзовий текст (video/src/brand/tokens.ts, сторінка /dovede) */
const DOT = '#00aff5';
const INK = '#054752';
/** Штамп «щасливий» і щелепа компостера на талоні */
const STAMP_RED = '#c62828';
const DEVICE: Record<string, string> = { ios: 'iPhone', android: 'Android', desktop: 'компʼютер' };
const WHO: Record<string, string> = { admin: 'адмін', guest: 'гість із паролем' };

/** Підпис під талоном: що дивився, з чого, хто (адмін, гість, пасажир із наклейок), скільки квитків сьогодні */
function ticketMeta(t: WallTicket): string[] {
  return [
    t.watched ? 'досмотрів ролик' : 'ролик не завантажився',
    t.device ? DEVICE[t.device] ?? null : null,
    t.access ? WHO[t.access] ?? null : null,
    t.passenger ? `пасажир № ${t.passenger} з наклейок` : null,
  ].filter((x): x is string => !!x);
}

/** Підпис під талоном поїздки: зупинки, бали, скільки поїздок сьогодні й скільки людей зараз їде з Маячком */
function RideMeta({ ride }: { ride: WallRide }) {
  return (
    <p className="wall-cele-meta">
      {ride.stops} {plural(ride.stops, ['зупинка', 'зупинки', 'зупинок'])}
      {ride.points ? ` · +${ride.points} ${plural(ride.points, ['бал', 'бали', 'балів'])}` : ''} ·{' '}
      <span className="wall-cele-nowrap">
        поїздок сьогодні <b>{ride.today}</b>
      </span>
      {ride.riding > 0 ? ` · зараз їдуть ${ride.riding}` : ''}
    </p>
  );
}

/**
 * Святкування нового відкриття: екран заливає колір лінії зупинки, від центру розходяться кола
 * «як від QR», летять конфеті в кольорах схеми; назва зупинки, лінії, «+1» і скільки вже сьогодні.
 * Новий пасажир (`newcomer` — досмотрів тизер, тобто прийшов уперше) — відлуння самого тизера: біле тло, блакитна
 * крапка падає й тричі підскакує («тук-тук-тук» у wallSound.ts), «дзинь» — і кола «ви тут» від крапки.
 * Останні 20 новеньких перед круглою тисячею (№ 981–1000) — табло-лічильник: крапка підстрибує на ньому, і на третьому
 * приземленні пластинки перегортаються на номер новенького; на тисячі — перенос через усі й табло синіє.
 * Квиток (`ticket` — на /dovede подивилися ролик і прокомпостували талон) — той самий талон, що на сайті: компостер
 * пробиває три дірки, штамп «щасливий» («клац», «тук» і «дзинь» у wallSound.ts), тоді конфеті.
 * Поїздка «Маячка» (`ride` — зараховано): екран у кольорі лінії, талон поїздки — маячок блимає, компостер пробиває
 * зупинки, штамп «зараховано»; назва — «посадка → вихід».
 */
export function WallCelebration({ celebration: c }: { celebration: Celebration }) {
  const rnd = seeded(c.key);
  const newcomer = c.kind === 'newcomer';
  const ticket = c.kind === 'ticket' ? c.ticket ?? null : null;
  const ride = c.kind === 'ride' ? c.ride ?? null : null;
  const white = newcomer || c.kind === 'ticket';
  const palette = ticket
    ? [DOT, DOT, INK, STAMP_RED, '#ffd34d', ...schemePalette()]
    : newcomer
      ? [DOT, DOT, INK, ...c.lines.map((l) => l.color).filter((x): x is string => !!x), ...schemePalette()]
      : [c.color, ...c.lines.map((l) => l.color).filter((x): x is string => !!x), ...schemePalette(), '#ffffff'];
  const pieces = Array.from({ length: PIECES }, (_, i) => {
    const angle = rnd() * Math.PI * 2;
    const dist = 28 + rnd() * 34;
    return {
      i,
      style: {
        '--dx': `${Math.cos(angle) * dist}vw`,
        '--dy': `${Math.sin(angle) * dist}vh`,
        '--rot': `${Math.round(rnd() * 720 - 360)}deg`,
        '--delay': `${Math.round(rnd() * 350)}ms`,
        '--size': `${0.45 + rnd() * 0.7}em`,
        background: palette[Math.floor(rnd() * palette.length)],
        borderRadius: rnd() > 0.5 ? '50%' : '0.15em',
      } as CSSProperties,
    };
  });
  const fg = white ? INK : textOn(c.color);
  const special = white || c.kind === 'first' || c.kind === 'milestone' || c.kind === 'record' || c.kind === 'ride';
  // рубіж номера пасажира (10-й, 100-й…) — заголовок більший
  const milestone = newcomer && newcomerHeadline(c.passenger).milestone;
  const countdown = newcomer ? passengerCountdown(c.passenger) : null;
  return (
    <div
      className={`wall-cele wall-cele--${c.kind}${countdown ? ' wall-cele--countdown' : ''}`}
      style={{ '--c': white ? DOT : c.color, '--fg': fg } as CSSProperties}
      role="status"
      aria-live="assertive"
      aria-label={`${c.headline}: ${c.name}`}
    >
      <div className="wall-cele-bg" aria-hidden="true" />
      <div className="wall-cele-rings" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <div className="wall-cele-confetti" aria-hidden="true">
        {pieces.map((p) => (
          <span key={p.i} style={p.style} />
        ))}
      </div>
      <div className="wall-cele-body">
        <p className={`wall-cele-headline${special ? ' wall-cele-headline--special' : ''}${milestone ? ' wall-cele-headline--milestone' : ''}`}>{c.headline}</p>
        {ticket ? (
          <>
            <h2 className="wall-sr">Квиток «Доведе»</h2>
            <WallTalon ticket={ticket} />
            <p className="wall-cele-meta">
              {ticketMeta(ticket).join(' · ')} ·{' '}
              <span className="wall-cele-nowrap">
                квитків сьогодні <b>{ticket.today}</b>
              </span>
            </p>
          </>
        ) : ride ? (
          <>
            <WallRideTalon ride={ride} color={c.color} />
            <h2 className="wall-cele-name">{c.name}</h2>
            <RideMeta ride={ride} />
          </>
        ) : (
          <WallCeleBody c={c} newcomer={newcomer} />
        )}
      </div>
    </div>
  );
}

function WallCeleBody({ c, newcomer }: { c: Celebration; newcomer: boolean }) {
  const countdown = newcomer ? passengerCountdown(c.passenger) : null;
  // кожен сотий після тисячі — у команді вечірки (1100–2000: десятеро)
  const team = newcomer ? partyTeam(c.passenger) : null;
  const newToday = (
    <>
      нових сьогодні <b>{c.newToday ?? c.added}</b>
    </>
  );
  return (
    <>
      <h2 className="wall-cele-name">{c.name}</h2>
      <WallBadges lines={c.lines} max={8} />
      {countdown ? (
        <div className="wall-cele-counter" aria-hidden="true">
          <span className="wall-cele-dot" />
          <WallFlapCounter from={countdown.from} to={countdown.to} goal={countdown.left === 0} />
        </div>
      ) : newcomer ? (
        <div className="wall-cele-dot-stage" aria-hidden="true">
          <span className="wall-cele-dot" />
        </div>
      ) : (
        <div className="wall-cele-plus" aria-hidden="true">
          +{c.added}
        </div>
      )}
      <p className="wall-cele-meta">
        {countdown ? (
          countdown.left === 0 ? (
            <>
              {countdown.goal === 1000 ? 'тисяча людей прийшли з наклейок' : `${countdown.goal} людей прийшли з наклейок`}
              {team ? <> · у команді вечірки {team.from}–{team.to}: <b>{team.place}</b> з {team.size}</> : null} · {newToday}
            </>
          ) : (
            <>
              {countdown.goal === 1000 ? 'до тисячі' : `до № ${countdown.goal}`} — ще <b>{countdown.left}</b> · {newToday}
            </>
          )
        ) : team ? (
          <>
            у команді вечірки {team.from}–{team.to}: <b>{team.place}</b> з {team.size} · {newToday}
          </>
        ) : newcomer ? (
          <>
            {c.stopId ? 'уперше тут — досмотрів тизер «Доведе»' : 'досмотріли тизер «Доведе»'} · нових сьогодні{' '}
            <b>{c.newToday ?? c.added}</b>
          </>
        ) : c.stopId ? (
          <>
            сьогодні вже <b>{c.stopToday}</b> {plural(c.stopToday, ['відкриття', 'відкриття', 'відкриттів'])}
            {c.rank > 0 && <> · №{c.rank} серед зупинок</>} · усього {c.totalAfter}
          </>
        ) : (
          <>
            усього сьогодні <b>{c.totalAfter}</b>
          </>
        )}
        </p>
    </>
  );
}
