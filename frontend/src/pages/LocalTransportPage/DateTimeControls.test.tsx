/**
 * Блок «Коли» планувальника, табло і сторінки маршруту: рядок дня («Сьогодні» / «Завтра» / «Дата»)
 * і рядок часу («Виїзд» / «Прибуття», системне поле часу, «Зараз»). Усе вибране видно одразу.
 */
import { useState } from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DateTimeControls, type DateTimeValue } from './DateTimeControls';
import { nowClock, todayDateUrl, tomorrowDateUrl } from './dateUrl';

// Годинник зафіксовано (четвер, 10.12.2026, 21:40 за Києвом — вечір, коли «завтра о цій порі» вже без рейсів):
// «зараз» і «минулий час» у перевірках не залежать від того, коли й у якому часовому поясі запустили тести
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-10T19:40:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(window, 'gtag');
});

/** Блок зі станом, як на сторінці: зміни повертаються в props */
function Harness({ initial, onChange }: { initial: DateTimeValue; onChange: (next: DateTimeValue) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <DateTimeControls
      {...value}
      page="planner"
      onChange={(next) => {
        onChange(next);
        setValue(next);
      }}
    />
  );
}

describe('DateTimeControls', () => {
  it('two rows: the day segments and the time field are always there, with prefixed ids', () => {
    render(<DateTimeControls date={todayDateUrl()} time={nowClock()} page="board" idPrefix="lt-board" onChange={vi.fn()} />);
    const group = screen.getByRole('group', { name: 'Дата і час' });
    const days = within(group).getByRole('group', { name: 'День' });
    expect(within(days).getByRole('button', { name: 'Сьогодні' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(days).getByRole('button', { name: 'Завтра' })).toHaveAttribute('aria-pressed', 'false');
    const date = screen.getByLabelText('Дата');
    expect(date).toHaveAttribute('type', 'date');
    expect(date).toHaveAttribute('id', 'lt-board-date');
    const time = screen.getByLabelText('Час');
    expect(time).toHaveAttribute('type', 'time');
    expect(time).toHaveAttribute('id', 'lt-board-time');
    expect(time).toHaveValue(nowClock());
    // «Зараз» підсвічений, лише коли пошук справді на зараз
    expect(within(group).getByRole('button', { name: 'Зараз' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('«Зараз» is not lit for a chosen time today or for another day', () => {
    const { rerender } = render(<DateTimeControls date={todayDateUrl()} time="08:00" page="planner" onChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Сьогодні' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Зараз' })).toHaveAttribute('aria-pressed', 'false');
    rerender(<DateTimeControls date={tomorrowDateUrl()} time={nowClock()} page="planner" onChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Завтра' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Зараз' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('a far date is shown on the «Дата» segment and maps to the ISO value of the picker', () => {
    const onChange = vi.fn();
    render(<DateTimeControls date="01.03.26" time="07:00" page="planner" onChange={onChange} />);
    expect(screen.getByRole('button', { name: 'Сьогодні' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Завтра' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('нд 01.03')).toBeInTheDocument();
    const date = screen.getByLabelText('Дата');
    expect(date).toHaveValue('2026-03-01');
    expect(date).toHaveAttribute('id', 'lt-search-date');
    fireEvent.change(date, { target: { value: '2026-03-02' } });
    // інший день — від першого рейсу; час вибирають уже після дня
    expect(onChange).toHaveBeenLastCalledWith({ date: '02.03.26', time: '00:00' });
    fireEvent.change(screen.getByLabelText('Час'), { target: { value: '08:15' } });
    expect(onChange).toHaveBeenLastCalledWith({ date: '01.03.26', time: '08:15' });
  });

  it('a cleared date or time field changes nothing', () => {
    const onChange = vi.fn();
    render(<DateTimeControls date="01.03.26" time="07:00" page="planner" onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Дата'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Час'), { target: { value: '' } });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('«Завтра» from «now» shows the day from its first trip — not «tomorrow at the current time»', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness initial={{ date: todayDateUrl(), time: nowClock() }} onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Завтра' }));
    expect(onChange).toHaveBeenLastCalledWith({ date: tomorrowDateUrl(), time: '00:00' });
    expect(screen.getByRole('button', { name: 'Завтра' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Час')).toHaveValue('00:00');
  });

  it('picking a day drops the time: tomorrow from the first trip even after a time was set, today is «now»', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness initial={{ date: todayDateUrl(), time: nowClock() }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Час'), { target: { value: '08:00' } });
    await user.click(screen.getByRole('button', { name: 'Завтра' }));
    expect(onChange).toHaveBeenLastCalledWith({ date: tomorrowDateUrl(), time: '00:00' });
    // час на завтра вибирають після дня — і він тримається, поки день той самий
    fireEvent.change(screen.getByLabelText('Час'), { target: { value: '08:00' } });
    await user.click(screen.getByRole('button', { name: 'Завтра' }));
    expect(onChange).toHaveBeenLastCalledWith({ date: tomorrowDateUrl(), time: '08:00' });
    await user.click(screen.getByRole('button', { name: 'Сьогодні' }));
    expect(onChange).toHaveBeenLastCalledWith({ date: todayDateUrl(), time: '21:40' });
    expect(screen.getByRole('button', { name: 'Зараз' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('«today» is the Kyiv day: late evening abroad is already tomorrow in Kyiv', () => {
    // 22:30 UTC 10 грудня = 00:30 11 грудня в Києві
    vi.setSystemTime(new Date('2026-12-10T22:30:00Z'));
    render(<DateTimeControls date="11.12.26" time="00:30" page="planner" onChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Сьогодні' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Зараз' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('a time from a link without the leading zero still shows in the time field', () => {
    render(<DateTimeControls date="01.03.26" time="9:30" page="planner" onChange={vi.fn()} />);
    expect(screen.getByLabelText('Час')).toHaveValue('09:30');
  });

  it('typing a year in the date field: unfinished values are kept in the field and change nothing', () => {
    const onChange = vi.fn();
    render(<Harness initial={{ date: '01.03.26', time: '07:00' }} onChange={onChange} />);
    const date = screen.getByLabelText('Дата');
    fireEvent.change(date, { target: { value: '0002-03-05' } });
    expect(onChange).not.toHaveBeenCalled();
    expect(date).toHaveValue('0002-03-05');
    fireEvent.change(date, { target: { value: '2026-03-05' } });
    expect(onChange).toHaveBeenLastCalledWith({ date: '05.03.26', time: '00:00' });
    expect(date).toHaveValue('2026-03-05');
    // недописане й покинуте поле повертається до вибраного дня
    fireEvent.change(date, { target: { value: '0202-03-05' } });
    fireEvent.blur(date);
    expect(date).toHaveValue('2026-03-05');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('each control reports transport_date_chip with the page; the calendar — once per opening, not per keystroke', async () => {
    const user = userEvent.setup();
    const gtag = vi.fn();
    window.gtag = gtag;
    const onChange = vi.fn();
    render(<Harness initial={{ date: '01.03.26', time: '07:00' }} onChange={onChange} />);
    const custom = () => gtag.mock.calls.filter((c) => c[1] === 'transport_date_chip' && c[2].chip === 'custom').length;

    await user.click(screen.getByRole('button', { name: 'Завтра' }));
    expect(onChange).toHaveBeenLastCalledWith({ date: tomorrowDateUrl(), time: '00:00' });
    expect(gtag).toHaveBeenCalledWith('event', 'transport_date_chip', { chip: 'tomorrow', page: 'planner' });

    await user.click(screen.getByRole('button', { name: 'Зараз' }));
    expect(onChange).toHaveBeenLastCalledWith({ date: todayDateUrl(), time: '21:40' });
    expect(gtag).toHaveBeenCalledWith('event', 'transport_date_chip', { chip: 'now', page: 'planner' });

    await user.click(screen.getByRole('button', { name: 'Сьогодні' }));
    expect(gtag).toHaveBeenCalledWith('event', 'transport_date_chip', { chip: 'today', page: 'planner' });

    // стрілками по днях у відкритому полі: три зміни — одна подія
    const date = screen.getByLabelText('Дата');
    fireEvent.change(date, { target: { value: '2026-03-02' } });
    fireEvent.change(date, { target: { value: '2026-03-03' } });
    fireEvent.change(date, { target: { value: '2026-03-04' } });
    expect(onChange).toHaveBeenLastCalledWith({ date: '04.03.26', time: '00:00' });
    expect(custom()).toBe(1);
    // той самий день ще раз — не вибір
    fireEvent.change(date, { target: { value: '2026-03-04' } });
    expect(custom()).toBe(1);
    // поле закрили й відкрили знову — нова подія
    fireEvent.blur(date);
    fireEvent.change(date, { target: { value: '2026-03-09' } });
    expect(custom()).toBe(2);
  });
});

describe('DateTimeControls: departure or arrival', () => {
  it('planner: «Виїзд» / «Прибуття» say what the time means and report transport_arrive_by', async () => {
    const user = userEvent.setup();
    const gtag = vi.fn();
    window.gtag = gtag;
    const onArriveChange = vi.fn();
    const { rerender } = render(
      <DateTimeControls date="01.03.26" time="09:00" page="planner" onChange={vi.fn()} arrive={false} onArriveChange={onArriveChange} />
    );
    const mode = screen.getByRole('group', { name: 'Вказаний час — це' });
    expect(within(mode).getByRole('button', { name: 'Виїзд' })).toHaveAttribute('aria-pressed', 'true');
    const arrive = within(mode).getByRole('button', { name: 'Прибуття' });
    expect(arrive).toHaveAttribute('aria-pressed', 'false');

    // повторний тап по вже вибраному нічого не міняє
    await user.click(within(mode).getByRole('button', { name: 'Виїзд' }));
    expect(onArriveChange).not.toHaveBeenCalled();

    await user.click(arrive);
    expect(onArriveChange).toHaveBeenLastCalledWith(true);
    expect(gtag).toHaveBeenCalledWith('event', 'transport_arrive_by', { on: true });

    rerender(<DateTimeControls date="01.03.26" time="09:00" page="planner" onChange={vi.fn()} arrive onArriveChange={onArriveChange} />);
    expect(screen.getByRole('button', { name: 'Прибуття' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Виїзд' }));
    expect(onArriveChange).toHaveBeenLastCalledWith(false);
    expect(gtag).toHaveBeenCalledWith('event', 'transport_arrive_by', { on: false });
  });

  it('the board and the route page have no arrival switch; their own buttons sit in the rows', () => {
    render(
      <DateTimeControls
        date="01.03.26"
        time="09:00"
        page="board"
        onChange={vi.fn()}
        dayTrailing={<button type="button">Карта</button>}
        timeTrailing={<button type="button">Весь день</button>}
      />
    );
    expect(screen.queryByRole('button', { name: 'Прибуття' })).not.toBeInTheDocument();
    const group = screen.getByRole('group', { name: 'Дата і час' });
    expect(within(group).getByRole('button', { name: 'Карта' })).toBeInTheDocument();
    expect(within(group).getByRole('button', { name: 'Весь день' })).toBeInTheDocument();
  });
});
