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

// Годинник зафіксовано (четвер, 10.12.2026, 21:40 — вечір, коли «завтра о цій порі» вже без рейсів):
// «зараз» і «минулий час» у перевірках не залежать від того, о котрій запустили тести
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 10, 21, 40));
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
    expect(onChange).toHaveBeenLastCalledWith({ date: '02.03.26', time: '07:00' });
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

  it('a time the person set moves to tomorrow; back on today a past time becomes «now»', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness initial={{ date: todayDateUrl(), time: nowClock() }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Час'), { target: { value: '08:00' } });
    await user.click(screen.getByRole('button', { name: 'Завтра' }));
    expect(onChange).toHaveBeenLastCalledWith({ date: tomorrowDateUrl(), time: '08:00' });
    await user.click(screen.getByRole('button', { name: 'Сьогодні' }));
    expect(onChange).toHaveBeenLastCalledWith({ date: todayDateUrl(), time: '21:40' });
    expect(screen.getByRole('button', { name: 'Зараз' })).toHaveAttribute('aria-pressed', 'true');
    // час уже не «свій»: ще раз «Завтра» — знову від першого рейсу
    await user.click(screen.getByRole('button', { name: 'Завтра' }));
    expect(onChange).toHaveBeenLastCalledWith({ date: tomorrowDateUrl(), time: '00:00' });
  });

  it('from another day «Завтра» keeps the time, «Зараз» resets both; each reports transport_date_chip with the page', async () => {
    const user = userEvent.setup();
    const gtag = vi.fn();
    window.gtag = gtag;
    const onChange = vi.fn();
    render(<DateTimeControls date="01.03.26" time="07:00" page="board" onChange={onChange} />);

    await user.click(screen.getByRole('button', { name: 'Завтра' }));
    expect(onChange).toHaveBeenLastCalledWith({ date: tomorrowDateUrl(), time: '07:00' });
    expect(gtag).toHaveBeenCalledWith('event', 'transport_date_chip', { chip: 'tomorrow', page: 'board' });

    await user.click(screen.getByRole('button', { name: 'Зараз' }));
    expect(onChange).toHaveBeenLastCalledWith({ date: todayDateUrl(), time: '21:40' });
    expect(gtag).toHaveBeenCalledWith('event', 'transport_date_chip', { chip: 'now', page: 'board' });

    await user.click(screen.getByRole('button', { name: 'Сьогодні' }));
    expect(gtag).toHaveBeenCalledWith('event', 'transport_date_chip', { chip: 'today', page: 'board' });

    fireEvent.change(screen.getByLabelText('Дата'), { target: { value: '2026-03-02' } });
    expect(gtag).toHaveBeenCalledWith('event', 'transport_date_chip', { chip: 'custom', page: 'board' });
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
