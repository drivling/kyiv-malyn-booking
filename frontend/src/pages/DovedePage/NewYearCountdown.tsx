import { useEffect, useState } from 'react';
import { NEW_YEAR_OPENING } from './newYearOpening';
import './NewYearCountdown.css';

const remaining = () => Math.max(0, Math.ceil((NEW_YEAR_OPENING - Date.now()) / 1000));

/** Відлік до публічного відкриття. Доступ він не змінює: у цю мить сторінку відкриває сервер (access.ts питає його) */
export function NewYearCountdown() {
  const [seconds, setSeconds] = useState(remaining);
  const finished = seconds === 0;

  useEffect(() => {
    if (finished) return;
    const timer = window.setInterval(() => setSeconds(remaining()), 1000);
    return () => window.clearInterval(timer);
  }, [finished]);

  if (finished) return null;
  const days = Math.floor(seconds / 86400);
  const clock = [Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');

  return (
    <div className="dv-newyear">
      <span aria-hidden="true">✦ </span>Відкриємось для всіх на Новий рік
      <strong role="timer">{days > 0 ? `${days} дн. ` : ''}{clock}</strong>
      1 січня о 00:25 за львівським часом 😉
    </div>
  );
}
