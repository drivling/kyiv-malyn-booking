import { describe, expect, it } from 'vitest';
import { vehicleOf, vehicleText, vehiclesText } from './vehicle';
import { modeLabel } from '../ui/labels';

describe('вид транспорту з номера маршруту', () => {
  it('Львів: літера виду й нуль попереду — трамвай, тролейбус, автобус', () => {
    expect(vehicleOf('Т01')).toEqual({ word: 'трамвай', no: '1' });
    expect(vehicleOf('Тр22')).toEqual({ word: 'тролейбус', no: '22' });
    expect(vehicleOf('А08а')).toEqual({ word: 'автобус', no: '8а' });
    expect(vehicleText('Т06')).toBe('трамвай №6');
  });

  it('номери Малина й Коростеня — автобус, номер як є', () => {
    for (const no of ['5', '11/1', '5А', '2-Б']) expect(vehicleOf(no)).toEqual({ word: 'автобус', no });
    expect(vehiclesText(['5', '7'], ' → ', { capital: true })).toBe('Автобус №5 → №7');
    expect(modeLabel([], ['5', '11/1']).text).toBe('автобусом №5, №11/1');
    expect(modeLabel([], [], ['7']).text).toBe('автобусом, крім №7');
  });

  it('різні види одним рядком — кожен своїм словом', () => {
    expect(vehiclesText(['Т01', 'А43'], ' → ', { capital: true })).toBe('Трамвай №1 → автобус №43');
    expect(modeLabel([], ['Т01']).text).toBe('трамваєм №1');
    expect(modeLabel([], ['Тр22', 'Тр38']).text).toBe('тролейбусом №22, №38');
  });
});
