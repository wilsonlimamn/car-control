import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  accumulateCalibratedOdometer,
  calculateCalibrationFactor,
  clampCalibrationFactor,
  computeAverageSpeedKmh,
  createInitialAccumulatorState,
  evaluateSavedTripOnStartup,
  haversineMeters,
  processGpsPoint,
} from '../gpsMath';
import { GpsPoint, PersistedActiveTrip } from '../types';

function pt(
  lat: number,
  lon: number,
  timestamp: number,
  accuracy = 8,
  speed: number | null = 12
): GpsPoint {
  return { lat, lon, accuracy, speed, timestamp };
}

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('gpsMath — motor de cálculo GPS', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('calcula distância de Haversine com coordenadas conhecidas', () => {
    // Praça da Sé -> Av. Paulista (MASP), São Paulo (~2,60 km em linha reta)
    const distSp = haversineMeters(-23.55052, -46.633308, -23.561414, -46.655882);
    expect(distSp).toBeGreaterThan(2550);
    expect(distSp).toBeLessThan(2660);

    // 0.001 grau de latitude no equador ≈ 111,19 m
    const distEq = haversineMeters(0, 0, 0.001, 0);
    expect(distEq).toBeCloseTo(111.19, 1);

    // Mesmo ponto = 0
    expect(haversineMeters(-23.55, -46.63, -23.55, -46.63)).toBe(0);
  });

  it('descarta pontos com precisão ruim (accuracy > 30 m)', () => {
    const state = createInitialAccumulatorState(pt(-23.55, -46.63, 1000, 10, 10));
    const badAcc = processGpsPoint(state, pt(-23.5505, -46.63, 5000, 31, 10));
    expect(badAcc.accepted).toBe(false);
    expect(badAcc.reason).toBe('poor_accuracy');
    expect(badAcc.state.distanceM).toBe(0);

    // accuracy === 30 m é aceito
    const borderAcc = processGpsPoint(state, pt(-23.5505, -46.63, 5000, 30, 10));
    expect(borderAcc.accepted).toBe(true);
    expect(borderAcc.addedMeters).toBeGreaterThan(50);
  });

  it('evita "andar parado" descartando deriva menor que max(accuracy, 10 m) com velocidade < 1 m/s', () => {
    const anchor = pt(0, 0, 1000, 15, 0.2);
    const state = createInitialAccumulatorState(anchor);

    // Deslocamento ~12 m (< max(15, 10) = 15 m) com speed 0.4 m/s (< 1 m/s) -> descarta
    const drift1 = processGpsPoint(state, pt(0.000108, 0, 6000, 15, 0.4));
    expect(drift1.accepted).toBe(false);
    expect(drift1.reason).toBe('stationary_drift');
    expect(drift1.state.distanceM).toBe(0);

    // Accuracy pequena (5 m), deslocamento 8 m (< max(5, 10) = 10 m) com speed 0.3 -> descarta
    const drift2 = processGpsPoint(state, pt(0.000072, 0, 6000, 5, 0.3));
    expect(drift2.accepted).toBe(false);
    expect(drift2.reason).toBe('stationary_drift');
  });

  it('descarta salto impossível (> 70 m/s), velocidade informada > 70 m/s e timestamp fora de ordem', () => {
    const state = createInitialAccumulatorState(pt(0, 0, 10000, 10, 10));

    // Salto de ~1.11 km em 5 segundos (~222 m/s > 70 m/s)
    const jump = processGpsPoint(state, pt(0.01, 0, 15000, 10, 15));
    expect(jump.accepted).toBe(false);
    expect(jump.reason).toBe('impossible_jump');
    expect(jump.state.distanceM).toBe(0);

    // Velocidade informada > 70 m/s
    const overspeed = processGpsPoint(state, pt(0.0005, 0, 15000, 10, 75));
    expect(overspeed.accepted).toBe(false);
    expect(overspeed.reason).toBe('speed_too_high');

    // Timestamp antigo ou igual
    const stale = processGpsPoint(state, pt(0.0005, 0, 9000, 10, 10));
    expect(stale.accepted).toBe(false);
    expect(stale.reason).toBe('stale_timestamp');

    const equalTs = processGpsPoint(state, pt(0.0005, 0, 10000, 10, 10));
    expect(equalTs.accepted).toBe(false);
    expect(equalTs.reason).toBe('stale_timestamp');
  });

  it('acumula distância em metros inteiros preservando o resto fracionário sem perda', () => {
    const stepLat = 0.00014;
    let state = createInitialAccumulatorState(pt(0, 0, 1000, 5, 5));

    const exactStepM = haversineMeters(0, 0, stepLat, 0);
    expect(exactStepM).toBeGreaterThan(15.5);
    expect(exactStepM).toBeLessThan(15.7);

    let sumRaw = 0;
    for (let i = 1; i <= 5; i++) {
      const next = pt(stepLat * i, 0, 1000 + i * 3000, 5, 5.2);
      sumRaw += haversineMeters(stepLat * (i - 1), 0, stepLat * i, 0);
      const res = processGpsPoint(state, next);
      expect(res.accepted).toBe(true);
      state = res.state;
    }

    expect(Number.isInteger(state.distanceM)).toBe(true);
    expect(state.distanceM + state.remainderM).toBeCloseTo(sumRaw, 3);
    expect(state.distanceM).toBe(Math.floor(sumRaw));
    expect(state.remainderM).toBeGreaterThan(0.5);
  });

  it('respeita os limites exatos do fator de calibração (0,95 e 1,10) e valores fora do intervalo', () => {
    // Limites exatos aceitos sem alteração
    expect(clampCalibrationFactor(0.95)).toBe(0.95);
    expect(clampCalibrationFactor(1.1)).toBe(1.1);
    expect(clampCalibrationFactor(1.03)).toBe(1.03);

    // Valores fora do intervalo são limitados ou voltam ao padrão 1,00 quando inválidos
    expect(clampCalibrationFactor(0.949)).toBe(0.95);
    expect(clampCalibrationFactor(0.5)).toBe(0.95);
    expect(clampCalibrationFactor(1.101)).toBe(1.1);
    expect(clampCalibrationFactor(2.5)).toBe(1.1);
    expect(clampCalibrationFactor(0)).toBe(1.0);
    expect(clampCalibrationFactor(-1.2)).toBe(1.0);
    expect(clampCalibrationFactor(Number.NaN)).toBe(1.0);
    expect(clampCalibrationFactor(Number.POSITIVE_INFINITY)).toBe(1.0);

    // calculateCalibrationFactor no limite exato e fora dos limites
    const exactMin = calculateCalibrationFactor(1000, 1095, 100); // 0.95 exato
    expect(exactMin.valid).toBe(true);
    expect(exactMin.factor).toBe(0.95);
    expect(exactMin.clamped).toBe(false);

    const exactMax = calculateCalibrationFactor(1000, 1110, 100); // 1.10 exato
    expect(exactMax.valid).toBe(true);
    expect(exactMax.factor).toBe(1.1);
    expect(exactMax.clamped).toBe(false);

    const clampedHigh = calculateCalibrationFactor(1000, 1060, 50); // 1.20 -> 1.10
    expect(clampedHigh.valid).toBe(true);
    expect(clampedHigh.factor).toBe(1.1);
    expect(clampedHigh.clamped).toBe(true);

    const clampedLow = calculateCalibrationFactor(1000, 1040, 50); // 0.80 -> 0.95
    expect(clampedLow.valid).toBe(true);
    expect(clampedLow.factor).toBe(0.95);
    expect(clampedLow.clamped).toBe(true);

    // Incremento de odômetro a cada 1 km e arredondamento no fim da viagem
    const step1 = accumulateCalibratedOdometer(0, 600, 1.05, false); // 630 m -> 0 km
    expect(step1.kmToAdd).toBe(0);
    expect(step1.remainingCalibratedM).toBeCloseTo(630, 1);

    const step2 = accumulateCalibratedOdometer(step1.remainingCalibratedM, 500, 1.05, false); // 1155 m -> +1 km
    expect(step2.kmToAdd).toBe(1);
    expect(step2.remainingCalibratedM).toBeCloseTo(155, 1);

    // Odômetro acumulado nunca diminui mesmo com entrada negativa ou zero
    const negativeDelta = accumulateCalibratedOdometer(200, -5000, 1.0, false);
    expect(negativeDelta.kmToAdd).toBe(0);
    expect(negativeDelta.remainingCalibratedM).toBe(200);
  });

  it('retoma viagem salva com menos de 5 min e finaliza com mais de 5 min', () => {
    const baseTime = 1100000;
    const saved: PersistedActiveTrip = {
      tripDbId: 42,
      vehicleId: 1,
      inicioIso: '2026-01-01T10:00:00.000Z',
      startedAtMs: 1000000,
      origem: 'auto',
      distanciaM: 2450,
      remainderM: 0.4,
      calibratedBufferM: 650,
      velMaxKmh: 62.5,
      lastPoint: pt(-23.55, -46.63, baseTime, 10, 12),
      lastMoveAtMs: baseTime,
      lastUpdateAtMs: baseTime,
      calibrationFactor: 1.0,
    };

    // Menos de 5 minutos (4 min 59 s) com GPS ligado -> retoma
    const lessThan5Min = evaluateSavedTripOnStartup(saved, baseTime + (5 * 60 - 1) * 1000, true);
    expect(lessThan5Min.action).toBe('resume');

    // Exatos 5 minutos -> retoma
    const exact5Min = evaluateSavedTripOnStartup(saved, baseTime + 5 * 60 * 1000, true);
    expect(exact5Min.action).toBe('resume');

    // Mais de 5 minutos (5 min 1 s) -> finaliza e consolida 650 m (>= 500 m) em +1 km
    const over5Min = evaluateSavedTripOnStartup(saved, baseTime + (5 * 60 + 1) * 1000, true);
    expect(over5Min.action).toBe('finalize');
    if (over5Min.action === 'finalize') {
      expect(over5Min.kmToAdd).toBe(1);
    }

    // GPS desligado -> finaliza imediatamente mesmo antes de 5 min
    const offDecision = evaluateSavedTripOnStartup(saved, baseTime + 10000, false);
    expect(offDecision.action).toBe('finalize');

    expect(computeAverageSpeedKmh(10000, 0, 1800 * 1000)).toBe(20);
  });

  it('odômetro no banco nunca diminui e edição manual do km zera o buffer pendente', async () => {
    const memStorage = createMemoryStorage();
    const wasmBytes = fs.readFileSync(path.resolve(process.cwd(), 'public/sql-wasm.wasm'));

    vi.stubGlobal('localStorage', memStorage);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).includes('sql-wasm.wasm')) {
          return new Response(wasmBytes, { status: 200 });
        }
        return new Response('', { status: 404 });
      })
    );

    const dbMod = await import('../../db/sqlite');
    const trackerMod = await import('../gpsTracker');

    await dbMod.initDatabase();
    const vehicle = await dbMod.createVehicle('Civic Teste', 'GPS-0001', 50000, 50, 11);

    // Garante que applyGpsKmIncrement nunca diminui o odômetro (0 ou negativo)
    const afterZero = await dbMod.applyGpsKmIncrement(vehicle.id, 0, '2026-03-01T10:00:00.000Z');
    expect(afterZero).toBe(50000);

    const afterNegative = await dbMod.applyGpsKmIncrement(vehicle.id, -15, '2026-03-01T10:01:00.000Z');
    expect(afterNegative).toBe(50000);

    const afterPositive = await dbMod.applyGpsKmIncrement(vehicle.id, 3, '2026-03-01T10:02:00.000Z');
    expect(afterPositive).toBe(50003);

    // Simula buffer pendente de 850 m acumulado antes de uma edição manual
    memStorage.setItem('car_control_gps_pending_km_m_v1', '850');
    memStorage.setItem(
      'car_control_gps_active_trip_v1',
      JSON.stringify({
        tripDbId: null,
        vehicleId: vehicle.id,
        inicioIso: '2026-03-01T10:03:00.000Z',
        startedAtMs: Date.now() - 30000,
        origem: 'auto',
        distanciaM: 850,
        remainderM: 0,
        calibratedBufferM: 850,
        velMaxKmh: 40,
        lastPoint: null,
        lastMoveAtMs: Date.now(),
        lastUpdateAtMs: Date.now(),
        calibrationFactor: 1.0,
      } satisfies PersistedActiveTrip)
    );

    await dbMod.updateSetting('gpsEnabled', '1');
    await trackerMod.gpsTracker.init(vehicle.id);

    // Edição manual para 50500 km deve zerar o buffer pendente e limpar selo GPS
    await dbMod.updateVehicleKm(vehicle.id, 50500);

    expect(memStorage.getItem('car_control_gps_pending_km_m_v1')).toBe('0');
    const savedRaw = memStorage.getItem('car_control_gps_active_trip_v1');
    expect(savedRaw).not.toBeNull();
    const savedParsed = JSON.parse(savedRaw!) as PersistedActiveTrip;
    expect(savedParsed.calibratedBufferM).toBe(0);

    const updatedVehicle = await dbMod.getActiveVehicle();
    expect(updatedVehicle?.current_km).toBe(50500);
    expect(trackerMod.gpsTracker.getSnapshot().lastKmUpdateAt).toBeNull();

    // Encerrar viagem com o buffer zerado (sem novos deslocamentos) não soma +1 km residual
    await trackerMod.gpsTracker.stopManualTrip();
    const finalVehicle = await dbMod.getActiveVehicle();
    expect(finalVehicle?.current_km).toBe(50500);
  });

  it('desconta combustível do tanque e reduz autonomia nos incrementos de GPS e edição manual opt-in', async () => {
    const memStorage = createMemoryStorage();
    const wasmBytes = fs.readFileSync(path.resolve(process.cwd(), 'public/sql-wasm.wasm'));

    vi.stubGlobal('localStorage', memStorage);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).includes('sql-wasm.wasm')) {
          return new Response(wasmBytes, { status: 200 });
        }
        return new Response('', { status: 404 });
      })
    );

    const dbMod = await import('../../db/sqlite');
    await dbMod.initDatabase();

    // Veículo com tanque 50 L, consumo 11 km/L e 25 L atuais
    const vehicle = await dbMod.createVehicle('Onix Teste', 'AUT-1234', 10000, 50, 11, 25);

    // +11 km via GPS deve consumir exatamente 1,0 L (11 / 11) -> 24 L
    const km1 = await dbMod.applyGpsKmIncrement(vehicle.id, 11, '2026-03-01T11:00:00.000Z');
    expect(km1).toBe(10011);
    const vAfterGps = await dbMod.getActiveVehicle();
    expect(vAfterGps?.fuel_level).toBe(24);

    // Edição manual sem descontar combustível preserva os 24 L
    await dbMod.updateVehicleKm(vehicle.id, 10033, false);
    const vManualKeep = await dbMod.getActiveVehicle();
    expect(vManualKeep?.current_km).toBe(10033);
    expect(vManualKeep?.fuel_level).toBe(24);

    // Edição manual com deductFuel = true (+22 km a 11 km/L) desconta 2,0 L -> 22 L
    await dbMod.updateVehicleKm(vehicle.id, 10055, true);
    const vManualDeduct = await dbMod.getActiveVehicle();
    expect(vManualDeduct?.current_km).toBe(10055);
    expect(vManualDeduct?.fuel_level).toBe(22);

    // Incremento GPS maior que o restante no tanque limita o combustível em 0 (nunca negativo)
    await dbMod.applyGpsKmIncrement(vehicle.id, 500, '2026-03-01T12:00:00.000Z');
    const vClamped = await dbMod.getActiveVehicle();
    expect(vClamped?.fuel_level).toBe(0);
  });
});
