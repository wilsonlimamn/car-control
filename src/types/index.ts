export type CategoryType = 'motor' | 'freios' | 'eletrica' | 'pneus';

export type StatusType = 'ok' | 'warning' | 'expired';

export type TabType = 'home' | 'parts' | 'vehicle' | 'settings';

export interface Vehicle {
  id: number;
  name: string;
  plate: string;
  current_km: number;
  tank_capacity: number;
  fuel_level: number;
  avg_consumption: number;
  is_active: number;
}

export interface Part {
  id: number;
  vehicle_id: number;
  name: string;
  category: CategoryType;
  last_change_km: number;
  last_change_date: string; // YYYY-MM-DD
  next_change_km: number | null; // null = sem próxima troca por km
  next_change_date: string; // YYYY-MM-DD ou '' = sem próxima troca por data
}

export interface PartWithStats extends Part {
  wearPercent: number; // 0 - 100+ (maior avanço entre km e data)
  lifeRemainingPercent: number; // 100 - wearPercent (0 se vencida)
  status: StatusType; // ok | warning (Trocar em breve) | expired (Vencida)
  remainingKm: number; // sempre >= 0
  remainingDays: number; // sempre >= 0
  hasNextKm: boolean;
  hasNextDate: boolean;
  primaryMetric: 'km' | 'time';
  shortDueText: string; // "Faltam 350 km", "Faltam 20 dias", "Vencida há 12 dias", "Vencida há 300 km"
  targetDueDate: string; // next_change_date (YYYY-MM-DD ou '')
  dateAlertsPaused?: boolean;
}

export interface MaintenanceRecord {
  id: number;
  vehicle_id: number;
  part_name: string;
  change_km: number;
  change_date: string; // YYYY-MM-DD
}

export type ThemeType = 'amber' | 'emerald' | 'crimson' | 'cobalt' | 'violet' | 'navy';
export type BgStyleType = 'white' | 'gray' | 'gradient' | 'oled';
export type PanelStyleType = 'default' | 'rally' | 'scandi' | 'stealth';
export type StealthAccentType = 'phosphor' | 'amber' | 'crimson';

export type TripOrigin = 'auto' | 'manual';

export interface TripRecord {
  id: number;
  veiculo_id: number;
  inicio: string;
  fim: string | null;
  distancia_m: number;
  vel_max: number;
  vel_media: number;
  origem: TripOrigin;
}

export interface AppSettings {
  theme: ThemeType;
  bgStyle: BgStyleType;
  panelStyle: PanelStyleType;
  stealthAccent: StealthAccentType;
  autoStealthNight: boolean;
  autoStealthStartHour: number;
  autoStealthEndHour: number;
  githubRepo?: string;
  gpsEnabled: boolean;
  gpsCalibrationFactor: number;
  gpsLastKmAt?: string | null;
  gpsLastKmVehicleId?: number | null;
  autoUpdateEnabled: boolean;
  lastUpdateCheckAt?: string | null;
  lastAppUseAt?: string | null;
  lastFuelAt?: string | null;
  lastKmAdjustedAt?: string | null;
  alertWarningKm: number;
  alertWarningDays: number;
  schemaVersion?: number;
}
