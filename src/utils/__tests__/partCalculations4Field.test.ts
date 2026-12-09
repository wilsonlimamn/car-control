import { describe, expect, it } from 'vitest';
import type { Part } from '../../types';
import {
  brDateToIso,
  calculatePartStats,
  computeRepeatedNextDate,
  formatBrDateMask,
  formatKmWithDots,
  parseKmInput,
  validatePartFormFields,
} from '../calculations';

function makeBasePart(overrides: Partial<Part> = {}): Part {
  return {
    id: 1,
    vehicle_id: 1,
    name: 'Óleo do Motor',
    category: 'motor',
    last_change_km: 70000,
    last_change_date: '2026-06-01',
    next_change_km: 80000,
    next_change_date: '2026-12-01',
    ...overrides,
  };
}

describe('Máscaras e validações do cadastro de peças (4 campos)', () => {
  it('formata e valida datas dd/mm/aaaa e km com separador de milhar', () => {
    expect(formatBrDateMask('09122026')).toBe('09/12/2026');
    expect(formatBrDateMask('0912')).toBe('09/12');
    expect(brDateToIso('09/12/2026')).toBe('2026-12-09');
    expect(brDateToIso('31/02/2026')).toBeNull();
    expect(brDateToIso('09/12/26')).toBeNull();

    expect(parseKmInput('78.450')).toBe(78450);
    expect(parseKmInput('')).toBeNull();
    expect(formatKmWithDots(78450)).toBe('78.450');
    expect(formatKmWithDots('78450')).toBe('78.450');
  });

  it('exige pelo menos uma próxima troca (km ou data)', () => {
    const res = validatePartFormFields({
      name: 'Pastilhas de Freio',
      lastKmText: '70.000',
      lastDateBr: '01/06/2026',
      nextKmText: '',
      nextDateBr: '',
      currentVehicleKm: 75000,
      todayIso: '2026-10-01',
    });
    expect(res.valid).toBe(false);
    expect(res.error).toContain('pelo menos uma próxima troca');
  });

  it('aceita apenas próxima troca por km ou apenas por data', () => {
    const onlyKm = validatePartFormFields({
      name: 'Velas',
      lastKmText: '70.000',
      lastDateBr: '01/06/2026',
      nextKmText: '90.000',
      nextDateBr: '',
      currentVehicleKm: 75000,
      todayIso: '2026-10-01',
    });
    expect(onlyKm.valid).toBe(true);
    expect(onlyKm.parsedNextKm).toBe(90000);
    expect(onlyKm.parsedNextDateIso).toBe('');

    const onlyDate = validatePartFormFields({
      name: 'Fluido de Freio',
      lastKmText: '70.000',
      lastDateBr: '01/06/2026',
      nextKmText: '',
      nextDateBr: '01/06/2027',
      currentVehicleKm: 75000,
      todayIso: '2026-10-01',
    });
    expect(onlyDate.valid).toBe(true);
    expect(onlyDate.parsedNextKm).toBeNull();
    expect(onlyDate.parsedNextDateIso).toBe('2027-06-01');
  });

  it('bloqueia quando próxima troca em km ou data não é maior que a última troca', () => {
    const badKm = validatePartFormFields({
      name: 'Filtro de Ar',
      lastKmText: '80.000',
      lastDateBr: '01/06/2026',
      nextKmText: '79.000',
      nextDateBr: '',
      currentVehicleKm: 75000,
      todayIso: '2026-10-01',
    });
    expect(badKm.valid).toBe(false);
    expect(badKm.error).toContain('maior que a última troca');

    const badDate = validatePartFormFields({
      name: 'Filtro de Ar',
      lastKmText: '80.000',
      lastDateBr: '01/06/2026',
      nextKmText: '',
      nextDateBr: '01/06/2026',
      currentVehicleKm: 75000,
      todayIso: '2026-10-01',
    });
    expect(badDate.valid).toBe(false);
    expect(badDate.error).toContain('posterior à data da última troca');
  });

  it('emite aviso sem bloquear quando próxima troca já está vencida em relação ao veículo/hoje', () => {
    const alreadyOverdue = validatePartFormFields({
      name: 'Correia Dentada',
      lastKmText: '50.000',
      lastDateBr: '01/01/2025',
      nextKmText: '80.000',
      nextDateBr: '01/01/2026',
      currentVehicleKm: 82500,
      todayIso: '2026-12-09',
    });
    expect(alreadyOverdue.valid).toBe(true);
    expect(alreadyOverdue.error).toBeNull();
    expect(alreadyOverdue.warning).toContain('já está vencida');
  });
});

describe('computeRepeatedNextDate ("Troquei") e calculatePartStats (limites editáveis)', () => {
  it('reaproveita o mesmo intervalo em meses ou dias na renovação "Troquei"', () => {
    // 6 meses exatos: 01/01/2026 -> 01/07/2026 aplicado sobre 09/12/2026 = 09/06/2027
    expect(computeRepeatedNextDate('2026-01-01', '2026-07-01', '2026-12-09')).toBe('2027-06-09');
    // Intervalo em dias (45 dias): 01/10 -> 15/11 aplicado sobre 01/12 = 15/01/2027
    expect(computeRepeatedNextDate('2026-10-01', '2026-11-15', '2026-12-01')).toBe('2027-01-15');
    // Fim de mês preservado com clamp (31/01 + 1m -> 28/02)
    expect(computeRepeatedNextDate('2026-01-31', '2026-02-28', '2027-01-31')).toBe('2027-02-28');
  });

  it('usa o maior avanço percentual entre km e tempo e respeita limites editáveis de alerta', () => {
    const part = makeBasePart({
      last_change_km: 70000,
      next_change_km: 80000, // faixa 10.000 km
      last_change_date: '2026-01-01',
      next_change_date: '2026-12-31', // ~364 dias
    });

    // 79.200 km -> faltam 800 km (92% por km). Padrão 500 km -> 'ok'; limite 1000 km -> 'warning'
    const refDate = new Date(2026, 5, 1, 12, 0); // ~41% do tempo
    const withDefault = calculatePartStats(part, 79200, refDate, 500, 30);
    expect(withDefault.wearPercent).toBe(92);
    expect(withDefault.status).toBe('ok');
    expect(withDefault.shortDueText).toBe('Faltam 800 km');

    const with1000Km = calculatePartStats(part, 79200, refDate, 1000, 30);
    expect(with1000Km.status).toBe('warning');
    expect(with1000Km.shortDueText).toBe('Faltam 800 km');

    // Nunca retorna números negativos quando ultrapassa muito a próxima troca
    const veryExpired = calculatePartStats(part, 85400, refDate, 500, 30);
    expect(veryExpired.status).toBe('expired');
    expect(veryExpired.remainingKm).toBe(0);
    expect(veryExpired.shortDueText).toBe('Vencida há 5.400 km');
  });
});
