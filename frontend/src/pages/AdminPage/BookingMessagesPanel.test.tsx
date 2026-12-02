/** Шаблони «✉️ Написати клієнту»: завантаження, перегляд з підстановками, перевірка, збереження, скидання. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BookingMessageTemplatesView } from '@/types';

const api = vi.hoisted(() => ({
  getBookingMessageTemplates: vi.fn(),
  setBookingMessageTemplates: vi.fn(),
}));
vi.mock('@/api/client', () => ({ apiClient: api }));

import { BookingMessagesPanel } from './BookingMessagesPanel';

const PLACEHOLDERS = { клієнт: "ім'я", маршрут: 'маршрут', дата: 'дата', час: 'час', місць: 'місць', бронь: 'номер', телефон: 'телефон' };
const VIEW: BookingMessageTemplatesView = {
  templates: [{ id: 'nocall', title: 'Не додзвонились', text: '{клієнт}, передзвоніть: {телефон}' }],
  changed: false,
  updatedAt: null,
  defaults: [],
  placeholders: PLACEHOLDERS,
};

beforeEach(() => {
  vi.clearAllMocks();
  api.getBookingMessageTemplates.mockResolvedValue(VIEW);
});

describe('BookingMessagesPanel', () => {
  it('показує шаблон і як його побачить клієнт', async () => {
    render(<BookingMessagesPanel />);
    expect(await screen.findByDisplayValue('Не додзвонились')).toBeInTheDocument();
    expect(screen.getByLabelText('Так побачить клієнт: шаблон 1')).toHaveTextContent('Коваль Олена, передзвоніть: 093 192 00 08');
    expect(screen.getByText('типові з коду')).toBeInTheDocument();
  });

  it('невідома підстановка блокує збереження', async () => {
    const user = userEvent.setup();
    render(<BookingMessagesPanel />);
    const text = await screen.findByLabelText('Текст шаблону 1');
    await user.clear(text);
    await user.type(text, 'Привіт {{name}');
    expect(screen.getByText('невідома підстановка {name}')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Зберегти шаблони' })).toBeDisabled();
  });

  it('новий шаблон зберігається разом зі старим (id старого лишається)', async () => {
    const user = userEvent.setup();
    api.setBookingMessageTemplates.mockResolvedValue({ ...VIEW, changed: true, updatedAt: '2026-12-01T10:00:00Z' });
    render(<BookingMessagesPanel />);
    await screen.findByDisplayValue('Не додзвонились');
    expect(screen.getByRole('button', { name: 'Зберегти шаблони' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: '+ додати шаблон' }));
    await user.type(screen.getByLabelText('Назва кнопки 2'), 'Затримка');
    await user.type(screen.getByLabelText('Текст шаблону 2'), 'Автобус затримується на 15 хв');
    await user.click(screen.getByRole('button', { name: 'Зберегти шаблони' }));
    expect(api.setBookingMessageTemplates).toHaveBeenCalledWith([
      { id: 'nocall', title: 'Не додзвонились', text: '{клієнт}, передзвоніть: {телефон}' },
      { title: 'Затримка', text: 'Автобус затримується на 15 хв' },
    ]);
    expect(await screen.findByRole('status')).toHaveTextContent('Збережено');
  });

  it('скидання до типових — після підтвердження', async () => {
    const user = userEvent.setup();
    api.getBookingMessageTemplates.mockResolvedValue({ ...VIEW, changed: true });
    api.setBookingMessageTemplates.mockResolvedValue(VIEW);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<BookingMessagesPanel />);
    await user.click(await screen.findByRole('button', { name: 'Скинути до типових з коду' }));
    expect(api.setBookingMessageTemplates).toHaveBeenCalledWith(null);
  });
});
