/**
 * Вид міського транспорту з номера маршруту. У фіді Львова номер несе літеру виду й нуль попереду: «Т01» — трамвай №1,
 * «Тр22» — тролейбус №22, «А08а» — автобус №8а (Docs/lviv-transport-2026-12.md). Номери Малина й Коростеня («5», «11/1»,
 * «5А») починаються з цифри — це автобус, номер як є.
 */
export type Vehicle = 'автобус' | 'трамвай' | 'тролейбус';

const WITH: Record<Vehicle, string> = { автобус: 'автобусом', трамвай: 'трамваєм', тролейбус: 'тролейбусом' };

export function vehicleOf(no: string): { word: Vehicle; no: string } {
  const m = /^(тр|т|а)0*(\d+\p{L}?)$/iu.exec(no.trim());
  if (!m) return { word: 'автобус', no };
  const kind = m[1].toLowerCase();
  return { word: kind === 'тр' ? 'тролейбус' : kind === 'т' ? 'трамвай' : 'автобус', no: m[2] };
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** «трамвай №1», «автобус №5» */
export function vehicleText(no: string): string {
  const v = vehicleOf(no);
  return `${v.word} №${v.no}`;
}

/**
 * Кілька маршрутів одним рядком: одного виду — «автобус №5 → №7» (як було), різних — «трамвай №1 → автобус №43».
 * `how: 'with'` — орудний відмінок («трамваєм №1, №6»).
 */
export function vehiclesText(nos: string[], sep: string, opts: { how?: 'with'; capital?: boolean } = {}): string {
  if (!nos.length) return '';
  const vs = nos.map(vehicleOf);
  const word = (w: Vehicle) => (opts.how === 'with' ? WITH[w] : w);
  const same = vs.every((v) => v.word === vs[0].word);
  const text = same ? `${word(vs[0].word)} №${vs.map((v) => v.no).join(`${sep}№`)}` : vs.map((v) => `${word(v.word)} №${v.no}`).join(sep);
  return opts.capital ? cap(text) : text;
}
