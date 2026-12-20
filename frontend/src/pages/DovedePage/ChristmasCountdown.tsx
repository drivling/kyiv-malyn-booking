import { useEffect, useState } from 'react';
import './ChristmasCountdown.css';

// Одноразовий відлік. У грудні Львів і Київ живуть за UTC+2.
const christmas = Date.parse('2026-12-25T00:25:00+02:00');
const remaining = () => Math.max(0, Math.ceil((christmas - Date.now()) / 1000));

export function ChristmasCountdown() {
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
    <div className="dv-christmas">
      <span aria-hidden="true">✦ </span>До Різдва
      <strong role="timer">{days > 0 ? `${days} дн. ` : ''}{clock}</strong>
      25 грудня о 00:25 за львівським часом 😉
    </div>
  );
}
