import {
  AppSettings,
  BgStyleType,
  CategoryType,
  MaintenanceRecord,
  PanelStyleType,
  Part,
  StealthAccentType,
  ThemeType,
  Vehicle,
} from '../types';
import {
  addToIsoDate,
  calculatePartStats,
  DEFAULT_ALERT_WARNING_DAYS,
  DEFAULT_ALERT_WARNING_KM,
  formatNumber,
  isoToBrDate,
} from '../utils/calculations';
import { clampHour, normalizePanelStyle, normalizeStealthAccent } from '../utils/panelStyle';

export const DB_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS vehicles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    plate TEXT,
    current_km INTEGER NOT NULL DEFAULT 0,
    tank_capacity REAL NOT NULL DEFAULT 50,
    fuel_level REAL NOT NULL DEFAULT 35,
    avg_consumption REAL NOT NULL DEFAULT 10.5,
    is_active INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS parts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    vehicle_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    interval_km INTEGER NOT NULL DEFAULT 10000,
    interval_months INTEGER NOT NULL DEFAULT 12,
    last_change_km INTEGER NOT NULL DEFAULT 0,
    last_change_date TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS maintenance_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    vehicle_id INTEGER NOT NULL,
    part_name TEXT NOT NULL,
    change_km INTEGER NOT NULL,
    change_date TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  INSERT OR IGNORE INTO settings (key, value) VALUES ('theme', 'navy');
  INSERT OR IGNORE INTO settings (key, value) VALUES ('bgStyle', 'gradient');
  INSERT OR IGNORE INTO settings (key, value) VALUES ('panelStyle', 'default');
  INSERT OR IGNORE INTO settings (key, value) VALUES ('stealthAccent', 'phosphor');
  INSERT OR IGNORE INTO settings (key, value) VALUES ('autoStealthNight', '0');
  INSERT OR IGNORE INTO settings (key, value) VALUES ('autoStealthStartHour', '18');
  INSERT OR IGNORE INTO settings (key, value) VALUES ('autoStealthEndHour', '6');
`;

export const DEFAULT_PARTS_TEMPLATE: [string, CategoryType, number, number][] = [
  ['Óleo do Motor', 'motor', 10000, 6],
  ['Filtro de Óleo', 'motor', 10000, 6],
  ['Filtro de Ar do Motor', 'motor', 15000, 12],
  ['Filtro de Combustível', 'motor', 15000, 12],
  ['Correia Dentada', 'motor', 30000, 36],
  ['Velas de Ignição', 'motor', 40000, 36],
  ['Pastilhas de Freio Dianteiras', 'freios', 25000, 24],
  ['Fluido de Freio (DOT 4)', 'freios', 20000, 24],
  ['Bateria 12V', 'eletrica', 0, 30],
  ['Palhetas do Limpador', 'eletrica', 0, 12],
  ['Alinhamento', 'pneus', 10000, 6],
  ['Pneus (Rodízio & Balanceamento)', 'pneus', 10000, 6],
  ['Pneus (Troca Completa)', 'pneus', 40000, 24],
];

export interface SamplePartSeed {
  name: string;
  category: CategoryType;
  last_change_km: number;
  last_change_date: string;
  next_change_km: number | null;
  next_change_date: string;
}

export function buildSampleDataset(): {
  vehicle: Omit<Vehicle, 'id'>;
  parts: SamplePartSeed[];
  history: [string, number, string][];
} {
  const currentKm = 78450;
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  const pastMonthsDate = (months: number): string => addToIsoDate(todayIso, -months, 0);

  return {
    vehicle: {
      name: 'Civic Touring 1.5 Turbo',
      plate: 'BRA-2E19',
      current_km: currentKm,
      tank_capacity: 56,
      fuel_level: 38,
      avg_consumption: 11.8,
      is_active: 1,
    },
    parts: [
      {
        name: 'Óleo do Motor',
        category: 'motor',
        last_change_km: 71000,
        last_change_date: pastMonthsDate(6),
        next_change_km: 81000,
        next_change_date: addToIsoDate(pastMonthsDate(6), 12, 0),
      },
      {
        name: 'Filtro de Óleo',
        category: 'motor',
        last_change_km: 71000,
        last_change_date: pastMonthsDate(6),
        next_change_km: 81000,
        next_change_date: addToIsoDate(pastMonthsDate(6), 12, 0),
      },
      {
        name: 'Filtro de Ar do Motor',
        category: 'motor',
        last_change_km: 66000,
        last_change_date: pastMonthsDate(10),
        next_change_km: 81000,
        next_change_date: addToIsoDate(pastMonthsDate(10), 12, 0),
      },
      {
        name: 'Filtro de Combustível',
        category: 'motor',
        last_change_km: 64200,
        last_change_date: pastMonthsDate(11),
        next_change_km: 79200,
        next_change_date: addToIsoDate(pastMonthsDate(11), 12, 0),
      },
      {
        name: 'Velas de Ignição',
        category: 'motor',
        last_change_km: 55000,
        last_change_date: pastMonthsDate(18),
        next_change_km: 95000,
        next_change_date: addToIsoDate(pastMonthsDate(18), 36, 0),
      },
      {
        name: 'Correia Dentada / Acessórios',
        category: 'motor',
        last_change_km: 40000,
        last_change_date: pastMonthsDate(28),
        next_change_km: 100000,
        next_change_date: addToIsoDate(pastMonthsDate(28), 48, 0),
      },
      {
        name: 'Líquido de Arrefecimento',
        category: 'motor',
        last_change_km: 62000,
        last_change_date: pastMonthsDate(14),
        next_change_km: 102000,
        next_change_date: addToIsoDate(pastMonthsDate(14), 24, 0),
      },
      {
        name: 'Pastilhas de Freio Dianteiras',
        category: 'freios',
        last_change_km: 62500,
        last_change_date: pastMonthsDate(16),
        next_change_km: 87500,
        next_change_date: addToIsoDate(pastMonthsDate(16), 24, 0),
      },
      {
        name: 'Discos de Freio Dianteiros',
        category: 'freios',
        last_change_km: 40000,
        last_change_date: pastMonthsDate(26),
        next_change_km: 90000,
        next_change_date: addToIsoDate(pastMonthsDate(26), 36, 0),
      },
      {
        name: 'Fluido de Freio (DOT 4)',
        category: 'freios',
        last_change_km: 60000,
        last_change_date: pastMonthsDate(22),
        next_change_km: 80000,
        next_change_date: addToIsoDate(pastMonthsDate(22), 24, 0),
      },
      {
        name: 'Bateria 12V',
        category: 'eletrica',
        last_change_km: 45000,
        last_change_date: pastMonthsDate(32),
        next_change_km: null,
        next_change_date: addToIsoDate(pastMonthsDate(32), 30, 0),
      },
      {
        name: 'Palhetas do Limpador',
        category: 'eletrica',
        last_change_km: 72000,
        last_change_date: pastMonthsDate(6),
        next_change_km: null,
        next_change_date: addToIsoDate(pastMonthsDate(6), 12, 0),
      },
      {
        name: 'Alinhamento',
        category: 'pneus',
        last_change_km: currentKm,
        last_change_date: todayIso,
        next_change_km: currentKm + 10000,
        next_change_date: addToIsoDate(todayIso, 6, 0),
      },
      {
        name: 'Pneus (Rodízio & Balanceamento)',
        category: 'pneus',
        last_change_km: 69200,
        last_change_date: pastMonthsDate(5),
        next_change_km: 79200,
        next_change_date: addToIsoDate(pastMonthsDate(5), 6, 0),
      },
      {
        name: 'Pneus (Troca Completa)',
        category: 'pneus',
        last_change_km: 48000,
        last_change_date: pastMonthsDate(24),
        next_change_km: 98000,
        next_change_date: addToIsoDate(pastMonthsDate(24), 48, 0),
      },
    ],
    history: [
      ['Óleo do Motor & Filtro', 71000, pastMonthsDate(6)],
      ['Pastilhas de Freio', 62500, pastMonthsDate(16)],
      ['Velas de Ignição', 55000, pastMonthsDate(18)],
    ],
  };
}

export function normalizeSettingsMap(map: Record<string, string>): AppSettings {
  const defaultRepo =
    (import.meta.env.VITE_GITHUB_REPO as string | undefined) || 'wilsonlimamn/car-control';

  const rawTheme = map.theme || 'amber';
  const theme: ThemeType = (rawTheme === 'lime' ? 'navy' : rawTheme) as ThemeType;

  const rawBg = map.bgStyle || 'gradient';
  let bgStyle: BgStyleType = 'gradient';
  if (rawBg === 'atmosphere') bgStyle = 'gradient';
  else if (rawBg === 'carbon' || rawBg === 'midnight') bgStyle = 'gray';
  else if (rawBg === 'white' || rawBg === 'gray' || rawBg === 'gradient' || rawBg === 'oled') {
    bgStyle = rawBg;
  }

  const githubRepo = map.githubRepo || defaultRepo;
  const gpsEnabled = map.gpsEnabled === '1' || map.gpsEnabled === 'true';

  const parsedFactor = Number(map.gpsCalibrationFactor);
  const gpsCalibrationFactor =
    Number.isFinite(parsedFactor) && parsedFactor > 0
      ? Math.min(1.1, Math.max(0.95, parsedFactor))
      : 1.0;

  const gpsLastKmAt = map.gpsLastKmAt && map.gpsLastKmAt.trim() ? map.gpsLastKmAt.trim() : null;
  const parsedLastVeh = map.gpsLastKmVehicleId ? Number(map.gpsLastKmVehicleId) : NaN;
  const gpsLastKmVehicleId = Number.isFinite(parsedLastVeh) && parsedLastVeh > 0 ? parsedLastVeh : null;

  const autoUpdateEnabled =
    map.autoUpdateEnabled !== '0' && map.autoUpdateEnabled !== 'false';
  const lastUpdateCheckAt =
    map.lastUpdateCheckAt && map.lastUpdateCheckAt.trim() ? map.lastUpdateCheckAt.trim() : null;
  const lastAppUseAt =
    map.lastAppUseAt && map.lastAppUseAt.trim() ? map.lastAppUseAt.trim() : null;
  const lastFuelAt =
    map.lastFuelAt && map.lastFuelAt.trim() ? map.lastFuelAt.trim() : null;
  const lastKmAdjustedAt =
    map.lastKmAdjustedAt && map.lastKmAdjustedAt.trim() ? map.lastKmAdjustedAt.trim() : null;

  const parsedWarnKm = map.alertWarningKm !== undefined ? Number(map.alertWarningKm) : NaN;
  const alertWarningKm =
    Number.isFinite(parsedWarnKm) && parsedWarnKm >= 0
      ? Math.round(parsedWarnKm)
      : DEFAULT_ALERT_WARNING_KM;

  const parsedWarnDays = map.alertWarningDays !== undefined ? Number(map.alertWarningDays) : NaN;
  const alertWarningDays =
    Number.isFinite(parsedWarnDays) && parsedWarnDays >= 0
      ? Math.round(parsedWarnDays)
      : DEFAULT_ALERT_WARNING_DAYS;

  const parsedSchema = map.schema_version ? Number(map.schema_version) : NaN;
  const schemaVersion = Number.isFinite(parsedSchema) && parsedSchema > 0 ? parsedSchema : undefined;

  const panelStyle: PanelStyleType = normalizePanelStyle(map.panelStyle);
  const stealthAccent: StealthAccentType = normalizeStealthAccent(map.stealthAccent);
  const autoStealthNight = map.autoStealthNight === '1' || map.autoStealthNight === 'true';
  const autoStealthStartHour = clampHour(map.autoStealthStartHour, 18);
  const autoStealthEndHour = clampHour(map.autoStealthEndHour, 6);

  return {
    theme,
    bgStyle,
    panelStyle,
    stealthAccent,
    autoStealthNight,
    autoStealthStartHour,
    autoStealthEndHour,
    githubRepo,
    gpsEnabled,
    gpsCalibrationFactor,
    gpsLastKmAt,
    gpsLastKmVehicleId,
    autoUpdateEnabled,
    lastUpdateCheckAt,
    lastAppUseAt,
    lastFuelAt,
    lastKmAdjustedAt,
    alertWarningKm,
    alertWarningDays,
    schemaVersion,
  };
}

export function hasSqliteMagicHeader(bytes: Uint8Array): boolean {
  if (!bytes || bytes.length < 16) return false;
  const header = 'SQLite format 3\0';
  for (let i = 0; i < header.length; i++) {
    if (bytes[i] !== header.charCodeAt(i)) return false;
  }
  return true;
}

export function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    parts.push(String.fromCharCode.apply(null, Array.from(slice)));
  }
  return btoa(parts.join(''));
}

export function base64ToUint8(base64: string): Uint8Array {
  const clean = base64.replace(/^data:[^;]+;base64,/, '').trim();
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function buildCsvReport(
  vehicle: Vehicle,
  parts: Part[],
  history: MaintenanceRecord[],
  warningKm = DEFAULT_ALERT_WARNING_KM,
  warningDays = DEFAULT_ALERT_WARNING_DAYS
): string {
  const lines: string[] = [];
  const BOM = '\uFEFF';

  lines.push('RELATÓRIO DE MANUTENÇÃO - AUTO EM DIA (CAR CONTROL)');
  lines.push(
    `Veículo;${vehicle.name};Placa;${vehicle.plate};Odômetro Atual;${formatNumber(vehicle.current_km)} km;Gerado em;${new Date().toLocaleString('pt-BR')}`
  );
  lines.push('');
  lines.push('STATUS DAS PEÇAS CADASTRADAS');
  lines.push(
    'Peça;Categoria;Última Troca KM;Última Troca Data;Próxima Troca KM;Próxima Troca Data;Progresso %;Prazo;Status'
  );

  for (const p of parts) {
    const stats = calculatePartStats(p, vehicle.current_km, undefined, warningKm, warningDays);
    const statusText =
      stats.status === 'expired'
        ? 'Vencida'
        : stats.status === 'warning'
        ? 'Trocar em breve'
        : 'Em dia';

    lines.push(
      `"${p.name}";"${p.category}";${p.last_change_km};"${isoToBrDate(p.last_change_date) || p.last_change_date}";"${p.next_change_km ?? ''}";"${isoToBrDate(p.next_change_date) || ''}";${stats.wearPercent}%;"${stats.shortDueText}";"${statusText}"`
    );
  }

  lines.push('');
  lines.push('HISTÓRICO DE TROCAS REALIZADAS');
  lines.push('ID;Peça;KM no Momento da Troca;Data da Troca');

  for (const h of history) {
    lines.push(`${h.id};"${h.part_name}";${h.change_km} km;"${isoToBrDate(h.change_date) || h.change_date}"`);
  }

  return BOM + lines.join('\r\n');
}
