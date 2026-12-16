export type RegularityWidgetType =
  | 'odometer'
  | 'tnav'
  | 'speed'
  | 'current_avg'
  | 'roadbook'
  | 'reg_stage'
  | 'reg_ref'
  | 'gps_clock'
  | 'gps_accuracy'
  | 'battery'
  | 'ref_number'
  | 'accumulated_km'
  | 'action_bar';

export type LayoutSlotKey =
  | 'navigator_portrait'
  | 'navigator_landscape'
  | 'pilot_portrait'
  | 'pilot_landscape';

export interface OdometerWidgetSettings {
  hideThirdDecimal: boolean;
  showPartial: boolean;
  partialFormat: '0.001' | '0.01' | '1m' | '10m';
}

export interface TnavWidgetSettings {
  format: 'tenths' | 'seconds' | 'seconds_decimal' | 'min100';
  earlyThresholdSec: number; // ex: -1.0 -> se diff <= -earlyThresholdSec => Adiantado
  lateThresholdSec: number;  // ex: 1.0  -> se diff >= lateThresholdSec  => Atrasado
  earlyBgColor: string;      // padrão verde vivo
  lateBgColor: string;       // padrão vermelho vivo
  onTimeBgColor: string;     // 'auto' ou '#090A0D' -> adapta ao tema / daylight
  showBar: boolean;
  barMaxSec: 5 | 10 | 20 | 60;
  earlyBarColor: string;     // padrão verde/ciano (esquerda)
  lateBarColor: string;      // padrão vermelho/laranja (direita)
}

export interface RegressiveWidgetSettings {
  unit: '1m' | '10m';
  showProgressBar: boolean;
}

export interface RoadbookWidgetSettings {
  obsPlacement: 'above' | 'side' | 'none';
  obsWidthPct: number;
  obsAboveHeightPx: number;
  prevScalePct: number;
  nextScalePct: number;
  tulipaScalePct: number;
  prevVisibleCount: 0 | 1 | 2 | 3;
  nextVisibleCount: 1 | 2 | 3 | 4;
  showPartialOnRow: boolean;
  showRefNumberOnRow: boolean;
  showIdealTimeOnRow: boolean;
}

export interface RegularityWidgetSettingsMap {
  odometer?: OdometerWidgetSettings;
  tnav?: TnavWidgetSettings;
  regressive?: RegressiveWidgetSettings;
  roadbook?: RoadbookWidgetSettings;
}

export interface RegularityLayoutItem {
  id: string;
  type: RegularityWidgetType;
  x: number; // % 0..95
  y: number; // % 0..95
  w: number; // % 10..100
  h: number; // % 8..100
  zIndex: number;
  fontScale: number; // 0.6 .. 2.2
  settings?: RegularityWidgetSettingsMap;
}

export interface RegularityLayoutProfile {
  id: string;
  name: string;
  description?: string;
  surfaceMode?: 'theme' | 'daylight';
  tallBottomBar?: boolean;
  builtIn?: boolean;
  slots: Record<LayoutSlotKey, RegularityLayoutItem[]>;
}

export interface RegularityLayoutsStore {
  schemaVersion?: number;
  activeProfileId: string;
  profiles: RegularityLayoutProfile[];
}

export const WIDGET_CATALOG: Array<{
  type: RegularityWidgetType;
  label: string;
  shortLabel: string;
  description: string;
  defaultW: number;
  defaultH: number;
}> = [
  { type: 'odometer', label: 'Odômetro', shortLabel: 'ODÔMETRO', description: 'KM Total gigante + parcial opcional', defaultW: 50, defaultH: 25 },
  { type: 'tnav', label: 'T.Nav (Ideal vs Real)', shortLabel: 'T.NAV', description: 'Diferença em tempo com barra bidirecional', defaultW: 50, defaultH: 25 },
  { type: 'speed', label: 'Velocidade', shortLabel: 'VELOCIDADE', description: 'Velocímetro atual em km/h', defaultW: 33.3, defaultH: 17 },
  { type: 'current_avg', label: 'Média Atual', shortLabel: 'ATUAL', description: 'PMM atual (ex: D100\' / V48) com destaque amarelo', defaultW: 33.4, defaultH: 17 },
  { type: 'roadbook', label: 'Planilha Digital', shortLabel: 'PLANILHA', description: 'Lista ao vivo de tulipas, parciais e observações', defaultW: 100, defaultH: 58 },
  { type: 'reg_stage', label: 'Regressivo Trecho', shortLabel: 'REG TRECHO', description: 'Distância restante até o fim do trecho/média', defaultW: 33.3, defaultH: 17 },
  { type: 'reg_ref', label: 'Regressivo Referência', shortLabel: 'REG REF', description: 'Metros regressivos + barra 50m para próxima tulipa', defaultW: 33.3, defaultH: 17 },
  { type: 'gps_clock', label: 'Relógio GPS', shortLabel: 'RELÓGIO', description: 'Hora oficial sincronizada com o GPS', defaultW: 33, defaultH: 12 },
  { type: 'gps_accuracy', label: 'Precisão GPS', shortLabel: 'GPS', description: 'Precisão em metros e taxa (1Hz / 10Hz)', defaultW: 33, defaultH: 12 },
  { type: 'battery', label: 'Nível de Bateria', shortLabel: 'BATERIA', description: 'Carga restante do aparelho (%)', defaultW: 28, defaultH: 11 },
  { type: 'ref_number', label: 'Número da Referência', shortLabel: 'REF Nº', description: 'Número da tulipa ativa no livro de bordo', defaultW: 28, defaultH: 12 },
  { type: 'accumulated_km', label: 'KM Acumulado', shortLabel: 'KM ACUM.', description: 'Quilometragem total ideal ou acumulada na prova', defaultW: 34, defaultH: 12 },
  { type: 'action_bar', label: 'Barra de Ação (-1 / REG / +1)', shortLabel: 'BOTÕES -1/REG/+1', description: 'Botões opcionais de ajuste rápido (-1m, REG e +1m)', defaultW: 100, defaultH: 11 },
];

export const DEFAULT_ODOMETER_SETTINGS: OdometerWidgetSettings = {
  hideThirdDecimal: false,
  showPartial: true,
  partialFormat: '0.001',
};

export const DEFAULT_TNAV_SETTINGS: TnavWidgetSettings = {
  format: 'tenths',
  earlyThresholdSec: 0.1,
  lateThresholdSec: 0.1,
  earlyBgColor: '#16A34A', // Verde vivo (Adiantado -)
  lateBgColor: '#DC2626',  // Vermelho vivo (Atrasado +)
  onTimeBgColor: '#FACC15', // Amarelo oficial na janela zero (-0.1s a +0.1s)
  showBar: true,
  barMaxSec: 10,
  earlyBarColor: '#10B981', // Verde esmeralda para esquerda (-)
  lateBarColor: '#EF4444',  // Vermelho para direita (+)
};

export const DEFAULT_REGRESSIVE_SETTINGS: RegressiveWidgetSettings = {
  unit: '1m',
  showProgressBar: true,
};

export const DEFAULT_ROADBOOK_SETTINGS: RoadbookWidgetSettings = {
  obsPlacement: 'side',
  obsWidthPct: 62,
  obsAboveHeightPx: 36,
  prevScalePct: 84,
  nextScalePct: 94,
  tulipaScalePct: 100,
  prevVisibleCount: 1,
  nextVisibleCount: 3,
  showPartialOnRow: true,
  showRefNumberOnRow: true,
  showIdealTimeOnRow: true,
};

const pilotFourBlocksPortrait = (prefix: string): RegularityLayoutItem[] => [
  {
    id: `${prefix}_p_odo`,
    type: 'odometer',
    x: 0,
    y: 0,
    w: 100,
    h: 25,
    zIndex: 1,
    fontScale: 1.25,
    settings: { odometer: { ...DEFAULT_ODOMETER_SETTINGS } },
  },
  {
    id: `${prefix}_p_tnav`,
    type: 'tnav',
    x: 0,
    y: 25,
    w: 100,
    h: 31,
    zIndex: 2,
    fontScale: 1.35,
    settings: { tnav: { ...DEFAULT_TNAV_SETTINGS } },
  },
  {
    id: `${prefix}_p_avg`,
    type: 'current_avg',
    x: 0,
    y: 56,
    w: 50,
    h: 44,
    zIndex: 3,
    fontScale: 1.3,
  },
  {
    id: `${prefix}_p_spd`,
    type: 'speed',
    x: 50,
    y: 56,
    w: 50,
    h: 44,
    zIndex: 4,
    fontScale: 1.3,
  },
];

const pilotFourBlocksLandscape = (prefix: string): RegularityLayoutItem[] => [
  {
    id: `${prefix}_l_odo`,
    type: 'odometer',
    x: 0,
    y: 0,
    w: 50,
    h: 48,
    zIndex: 1,
    fontScale: 1.3,
    settings: { odometer: { ...DEFAULT_ODOMETER_SETTINGS } },
  },
  {
    id: `${prefix}_l_tnav`,
    type: 'tnav',
    x: 50,
    y: 0,
    w: 50,
    h: 48,
    zIndex: 2,
    fontScale: 1.3,
    settings: { tnav: { ...DEFAULT_TNAV_SETTINGS } },
  },
  {
    id: `${prefix}_l_avg`,
    type: 'current_avg',
    x: 0,
    y: 48,
    w: 50,
    h: 52,
    zIndex: 3,
    fontScale: 1.3,
  },
  {
    id: `${prefix}_l_spd`,
    type: 'speed',
    x: 50,
    y: 48,
    w: 50,
    h: 52,
    zIndex: 4,
    fontScale: 1.3,
  },
];

export function createDefaultSlots(): Record<LayoutSlotKey, RegularityLayoutItem[]> {
  return {
    navigator_portrait: [
      {
        id: 'nav_p_odo',
        type: 'odometer',
        x: 0,
        y: 0,
        w: 50,
        h: 24,
        zIndex: 2,
        fontScale: 1,
        settings: { odometer: { ...DEFAULT_ODOMETER_SETTINGS } },
      },
      {
        id: 'nav_p_tnav',
        type: 'tnav',
        x: 50,
        y: 0,
        w: 50,
        h: 24,
        zIndex: 3,
        fontScale: 1,
        settings: { tnav: { ...DEFAULT_TNAV_SETTINGS } },
      },
      {
        id: 'nav_p_regref',
        type: 'reg_ref',
        x: 0,
        y: 24,
        w: 33.3,
        h: 16,
        zIndex: 4,
        fontScale: 1,
        settings: { regressive: { ...DEFAULT_REGRESSIVE_SETTINGS } },
      },
      {
        id: 'nav_p_avg',
        type: 'current_avg',
        x: 33.3,
        y: 24,
        w: 33.4,
        h: 16,
        zIndex: 5,
        fontScale: 1,
      },
      {
        id: 'nav_p_spd',
        type: 'speed',
        x: 66.7,
        y: 24,
        w: 33.3,
        h: 16,
        zIndex: 6,
        fontScale: 1,
      },
      {
        id: 'nav_p_rb',
        type: 'roadbook',
        x: 0,
        y: 40,
        w: 100,
        h: 49,
        zIndex: 1,
        fontScale: 1,
        settings: { roadbook: { ...DEFAULT_ROADBOOK_SETTINGS } },
      },
      {
        id: 'nav_p_actions',
        type: 'action_bar',
        x: 0,
        y: 89,
        w: 100,
        h: 11,
        zIndex: 7,
        fontScale: 1,
      },
    ],
    navigator_landscape: [
      {
        id: 'nav_l_odo',
        type: 'odometer',
        x: 0,
        y: 0,
        w: 24,
        h: 48,
        zIndex: 2,
        fontScale: 1,
        settings: { odometer: { ...DEFAULT_ODOMETER_SETTINGS } },
      },
      {
        id: 'nav_l_tnav',
        type: 'tnav',
        x: 24,
        y: 0,
        w: 24,
        h: 48,
        zIndex: 3,
        fontScale: 1,
        settings: { tnav: { ...DEFAULT_TNAV_SETTINGS } },
      },
      {
        id: 'nav_l_regref',
        type: 'reg_ref',
        x: 0,
        y: 48,
        w: 16,
        h: 52,
        zIndex: 4,
        fontScale: 0.95,
        settings: { regressive: { ...DEFAULT_REGRESSIVE_SETTINGS } },
      },
      {
        id: 'nav_l_avg',
        type: 'current_avg',
        x: 16,
        y: 48,
        w: 16,
        h: 52,
        zIndex: 5,
        fontScale: 0.95,
      },
      {
        id: 'nav_l_spd',
        type: 'speed',
        x: 32,
        y: 48,
        w: 16,
        h: 52,
        zIndex: 6,
        fontScale: 0.95,
      },
      {
        id: 'nav_l_rb',
        type: 'roadbook',
        x: 48,
        y: 0,
        w: 52,
        h: 86,
        zIndex: 1,
        fontScale: 1,
        settings: { roadbook: { ...DEFAULT_ROADBOOK_SETTINGS } },
      },
      {
        id: 'nav_l_actions',
        type: 'action_bar',
        x: 48,
        y: 86,
        w: 52,
        h: 14,
        zIndex: 7,
        fontScale: 1,
      },
    ],
    pilot_portrait: pilotFourBlocksPortrait('pil'),
    pilot_landscape: pilotFourBlocksLandscape('pil'),
  };
}

function createDaylightSlots(): Record<LayoutSlotKey, RegularityLayoutItem[]> {
  const base = createDefaultSlots();
  const applyDaylight = (items: RegularityLayoutItem[]): RegularityLayoutItem[] =>
    items.map((item) => ({
      ...item,
      id: `day_${item.id}`,
      fontScale: item.type === 'odometer' || item.type === 'tnav' ? Math.max(1.08, item.fontScale) : item.fontScale,
      settings:
        item.type === 'tnav'
          ? {
              ...item.settings,
              tnav: {
                ...DEFAULT_TNAV_SETTINGS,
                ...(item.settings?.tnav || {}),
                onTimeBgColor: '#FACC15',
                barMaxSec: 10,
              },
            }
          : item.settings,
    }));
  return {
    navigator_portrait: applyDaylight(base.navigator_portrait),
    navigator_landscape: applyDaylight(base.navigator_landscape),
    pilot_portrait: applyDaylight(base.pilot_portrait),
    pilot_landscape: applyDaylight(base.pilot_landscape),
  };
}

function createPilotGiantSlots(): Record<LayoutSlotKey, RegularityLayoutItem[]> {
  return {
    navigator_portrait: pilotFourBlocksPortrait('pg_nav'),
    navigator_landscape: pilotFourBlocksLandscape('pg_nav'),
    pilot_portrait: pilotFourBlocksPortrait('pg_pil'),
    pilot_landscape: pilotFourBlocksLandscape('pg_pil'),
  };
}

function createChronoStageSlots(): Record<LayoutSlotKey, RegularityLayoutItem[]> {
  return {
    navigator_portrait: [
      {
        id: 'chr_p_tnav',
        type: 'tnav',
        x: 0,
        y: 0,
        w: 54,
        h: 26,
        zIndex: 3,
        fontScale: 1.08,
        settings: { tnav: { ...DEFAULT_TNAV_SETTINGS, barMaxSec: 5 } },
      },
      {
        id: 'chr_p_odo',
        type: 'odometer',
        x: 54,
        y: 0,
        w: 46,
        h: 26,
        zIndex: 2,
        fontScale: 0.96,
        settings: { odometer: { ...DEFAULT_ODOMETER_SETTINGS } },
      },
      {
        id: 'chr_p_regstage',
        type: 'reg_stage',
        x: 0,
        y: 26,
        w: 50,
        h: 17,
        zIndex: 4,
        fontScale: 1,
        settings: { regressive: { ...DEFAULT_REGRESSIVE_SETTINGS } },
      },
      {
        id: 'chr_p_regref',
        type: 'reg_ref',
        x: 50,
        y: 26,
        w: 50,
        h: 17,
        zIndex: 5,
        fontScale: 1,
        settings: { regressive: { ...DEFAULT_REGRESSIVE_SETTINGS } },
      },
      {
        id: 'chr_p_rb',
        type: 'roadbook',
        x: 0,
        y: 43,
        w: 100,
        h: 46,
        zIndex: 1,
        fontScale: 0.95,
        settings: {
          roadbook: {
            ...DEFAULT_ROADBOOK_SETTINGS,
            prevVisibleCount: 0,
            nextVisibleCount: 2,
            tulipaScalePct: 92,
          },
        },
      },
      {
        id: 'chr_p_actions',
        type: 'action_bar',
        x: 0,
        y: 89,
        w: 100,
        h: 11,
        zIndex: 7,
        fontScale: 1,
      },
    ],
    navigator_landscape: [
      {
        id: 'chr_l_tnav',
        type: 'tnav',
        x: 0,
        y: 0,
        w: 48,
        h: 38,
        zIndex: 3,
        fontScale: 1.08,
        settings: { tnav: { ...DEFAULT_TNAV_SETTINGS, barMaxSec: 5 } },
      },
      {
        id: 'chr_l_odo',
        type: 'odometer',
        x: 0,
        y: 38,
        w: 48,
        h: 32,
        zIndex: 2,
        fontScale: 1,
        settings: { odometer: { ...DEFAULT_ODOMETER_SETTINGS } },
      },
      {
        id: 'chr_l_regstage',
        type: 'reg_stage',
        x: 0,
        y: 70,
        w: 24,
        h: 30,
        zIndex: 4,
        fontScale: 0.95,
        settings: { regressive: { ...DEFAULT_REGRESSIVE_SETTINGS } },
      },
      {
        id: 'chr_l_regref',
        type: 'reg_ref',
        x: 24,
        y: 70,
        w: 24,
        h: 30,
        zIndex: 5,
        fontScale: 0.95,
        settings: { regressive: { ...DEFAULT_REGRESSIVE_SETTINGS } },
      },
      {
        id: 'chr_l_rb',
        type: 'roadbook',
        x: 48,
        y: 0,
        w: 52,
        h: 86,
        zIndex: 1,
        fontScale: 0.95,
        settings: {
          roadbook: {
            ...DEFAULT_ROADBOOK_SETTINGS,
            prevVisibleCount: 0,
            nextVisibleCount: 3,
            tulipaScalePct: 94,
          },
        },
      },
      {
        id: 'chr_l_actions',
        type: 'action_bar',
        x: 48,
        y: 86,
        w: 52,
        h: 14,
        zIndex: 7,
        fontScale: 1,
      },
    ],
    pilot_portrait: pilotFourBlocksPortrait('chr_pil'),
    pilot_landscape: pilotFourBlocksLandscape('chr_pil'),
  };
}

function createEnduroUtvSlots(): Record<LayoutSlotKey, RegularityLayoutItem[]> {
  return {
    navigator_portrait: [
      {
        id: 'utv_p_odo',
        type: 'odometer',
        x: 0,
        y: 0,
        w: 48,
        h: 24,
        zIndex: 2,
        fontScale: 1.05,
        settings: { odometer: { ...DEFAULT_ODOMETER_SETTINGS, hideThirdDecimal: true } },
      },
      {
        id: 'utv_p_tnav',
        type: 'tnav',
        x: 48,
        y: 0,
        w: 52,
        h: 24,
        zIndex: 3,
        fontScale: 1.1,
        settings: { tnav: { ...DEFAULT_TNAV_SETTINGS, barMaxSec: 10 } },
      },
      {
        id: 'utv_p_rb',
        type: 'roadbook',
        x: 0,
        y: 24,
        w: 100,
        h: 64,
        zIndex: 1,
        fontScale: 1.12,
        settings: {
          roadbook: {
            ...DEFAULT_ROADBOOK_SETTINGS,
            prevVisibleCount: 0,
            nextVisibleCount: 2,
            tulipaScalePct: 125,
            nextScalePct: 105,
          },
        },
      },
      {
        id: 'utv_p_actions',
        type: 'action_bar',
        x: 0,
        y: 88,
        w: 100,
        h: 12,
        zIndex: 7,
        fontScale: 1.05,
      },
    ],
    navigator_landscape: [
      {
        id: 'utv_l_odo',
        type: 'odometer',
        x: 0,
        y: 0,
        w: 38,
        h: 48,
        zIndex: 2,
        fontScale: 1.1,
        settings: { odometer: { ...DEFAULT_ODOMETER_SETTINGS, hideThirdDecimal: true } },
      },
      {
        id: 'utv_l_tnav',
        type: 'tnav',
        x: 0,
        y: 48,
        w: 38,
        h: 52,
        zIndex: 3,
        fontScale: 1.12,
        settings: { tnav: { ...DEFAULT_TNAV_SETTINGS, barMaxSec: 10 } },
      },
      {
        id: 'utv_l_rb',
        type: 'roadbook',
        x: 38,
        y: 0,
        w: 62,
        h: 85,
        zIndex: 1,
        fontScale: 1.15,
        settings: {
          roadbook: {
            ...DEFAULT_ROADBOOK_SETTINGS,
            prevVisibleCount: 0,
            nextVisibleCount: 2,
            tulipaScalePct: 128,
          },
        },
      },
      {
        id: 'utv_l_actions',
        type: 'action_bar',
        x: 38,
        y: 85,
        w: 62,
        h: 15,
        zIndex: 7,
        fontScale: 1.05,
      },
    ],
    pilot_portrait: pilotFourBlocksPortrait('utv_pil'),
    pilot_landscape: pilotFourBlocksLandscape('utv_pil'),
  };
}

function createRaceDirectorSlots(): Record<LayoutSlotKey, RegularityLayoutItem[]> {
  return {
    navigator_portrait: [
      {
        id: 'dir_p_odo',
        type: 'odometer',
        x: 0,
        y: 0,
        w: 50,
        h: 23,
        zIndex: 2,
        fontScale: 0.96,
        settings: { odometer: { ...DEFAULT_ODOMETER_SETTINGS, hideThirdDecimal: false } },
      },
      {
        id: 'dir_p_clock',
        type: 'gps_clock',
        x: 50,
        y: 0,
        w: 50,
        h: 23,
        zIndex: 3,
        fontScale: 1.15,
      },
      {
        id: 'dir_p_acc',
        type: 'gps_accuracy',
        x: 0,
        y: 23,
        w: 50,
        h: 15,
        zIndex: 4,
        fontScale: 1.05,
      },
      {
        id: 'dir_p_spd',
        type: 'speed',
        x: 50,
        y: 23,
        w: 50,
        h: 15,
        zIndex: 5,
        fontScale: 1,
      },
      {
        id: 'dir_p_rb',
        type: 'roadbook',
        x: 0,
        y: 38,
        w: 100,
        h: 51,
        zIndex: 1,
        fontScale: 0.95,
        settings: {
          roadbook: {
            ...DEFAULT_ROADBOOK_SETTINGS,
            prevVisibleCount: 1,
            nextVisibleCount: 4,
            showPartialOnRow: true,
            showRefNumberOnRow: true,
            showIdealTimeOnRow: true,
          },
        },
      },
      {
        id: 'dir_p_actions',
        type: 'action_bar',
        x: 0,
        y: 89,
        w: 100,
        h: 11,
        zIndex: 7,
        fontScale: 1,
      },
    ],
    navigator_landscape: [
      {
        id: 'dir_l_odo',
        type: 'odometer',
        x: 0,
        y: 0,
        w: 44,
        h: 36,
        zIndex: 2,
        fontScale: 0.96,
        settings: { odometer: { ...DEFAULT_ODOMETER_SETTINGS } },
      },
      {
        id: 'dir_l_clock',
        type: 'gps_clock',
        x: 0,
        y: 36,
        w: 44,
        h: 32,
        zIndex: 3,
        fontScale: 1.1,
      },
      {
        id: 'dir_l_acc',
        type: 'gps_accuracy',
        x: 0,
        y: 68,
        w: 22,
        h: 32,
        zIndex: 4,
        fontScale: 0.95,
      },
      {
        id: 'dir_l_spd',
        type: 'speed',
        x: 22,
        y: 68,
        w: 22,
        h: 32,
        zIndex: 5,
        fontScale: 0.95,
      },
      {
        id: 'dir_l_rb',
        type: 'roadbook',
        x: 44,
        y: 0,
        w: 56,
        h: 86,
        zIndex: 1,
        fontScale: 0.95,
        settings: {
          roadbook: {
            ...DEFAULT_ROADBOOK_SETTINGS,
            prevVisibleCount: 1,
            nextVisibleCount: 4,
          },
        },
      },
      {
        id: 'dir_l_actions',
        type: 'action_bar',
        x: 44,
        y: 86,
        w: 56,
        h: 14,
        zIndex: 7,
        fontScale: 1,
      },
    ],
    pilot_portrait: [
      {
        id: 'dir_pil_p_odo',
        type: 'odometer',
        x: 0,
        y: 0,
        w: 100,
        h: 32,
        zIndex: 1,
        fontScale: 1.25,
        settings: { odometer: { ...DEFAULT_ODOMETER_SETTINGS } },
      },
      {
        id: 'dir_pil_p_clock',
        type: 'gps_clock',
        x: 0,
        y: 32,
        w: 100,
        h: 26,
        zIndex: 2,
        fontScale: 1.35,
      },
      {
        id: 'dir_pil_p_acc',
        type: 'gps_accuracy',
        x: 0,
        y: 58,
        w: 50,
        h: 42,
        zIndex: 3,
        fontScale: 1.2,
      },
      {
        id: 'dir_pil_p_spd',
        type: 'speed',
        x: 50,
        y: 58,
        w: 50,
        h: 42,
        zIndex: 4,
        fontScale: 1.2,
      },
    ],
    pilot_landscape: [
      {
        id: 'dir_pil_l_odo',
        type: 'odometer',
        x: 0,
        y: 0,
        w: 50,
        h: 50,
        zIndex: 1,
        fontScale: 1.2,
        settings: { odometer: { ...DEFAULT_ODOMETER_SETTINGS } },
      },
      {
        id: 'dir_pil_l_clock',
        type: 'gps_clock',
        x: 50,
        y: 0,
        w: 50,
        h: 50,
        zIndex: 2,
        fontScale: 1.25,
      },
      {
        id: 'dir_pil_l_acc',
        type: 'gps_accuracy',
        x: 0,
        y: 50,
        w: 50,
        h: 50,
        zIndex: 3,
        fontScale: 1.2,
      },
      {
        id: 'dir_pil_l_spd',
        type: 'speed',
        x: 50,
        y: 50,
        w: 50,
        h: 50,
        zIndex: 4,
        fontScale: 1.2,
      },
    ],
  };
}

const createLivroAbaixoSlots = (): Record<LayoutSlotKey, RegularityLayoutItem[]> => ({
  navigator_portrait: [
    {
      id: 'nav_p_odo',
      type: 'odometer',
      x: 0,
      y: 0,
      w: 50,
      h: 24,
      zIndex: 2,
      fontScale: 1,
      settings: { odometer: { ...DEFAULT_ODOMETER_SETTINGS } },
    },
    {
      id: 'nav_p_tnav',
      type: 'tnav',
      x: 50,
      y: 0,
      w: 50,
      h: 24,
      zIndex: 3,
      fontScale: 1,
      settings: { tnav: { ...DEFAULT_TNAV_SETTINGS } },
    },
    {
      id: 'nav_p_regref',
      type: 'reg_ref',
      x: 0,
      y: 24,
      w: 33.3,
      h: 16,
      zIndex: 4,
      fontScale: 1,
      settings: { regressive: { ...DEFAULT_REGRESSIVE_SETTINGS } },
    },
    {
      id: 'nav_p_avg',
      type: 'current_avg',
      x: 33.3,
      y: 24,
      w: 33.4,
      h: 16,
      zIndex: 5,
      fontScale: 1,
    },
    {
      id: 'nav_p_spd',
      type: 'speed',
      x: 66.7,
      y: 24,
      w: 33.3,
      h: 16,
      zIndex: 6,
      fontScale: 1,
    },
    {
      id: 'nav_p_rb',
      type: 'roadbook',
      x: 0,
      y: 40,
      w: 100,
      h: 60,
      zIndex: 1,
      fontScale: 1,
      settings: { roadbook: { ...DEFAULT_ROADBOOK_SETTINGS } },
    },
  ],
  navigator_landscape: [
    {
      id: 'nav_l_odo',
      type: 'odometer',
      x: 0,
      y: 0,
      w: 50,
      h: 24,
      zIndex: 2,
      fontScale: 1,
      settings: { odometer: { ...DEFAULT_ODOMETER_SETTINGS } },
    },
    {
      id: 'nav_l_tnav',
      type: 'tnav',
      x: 50,
      y: 0,
      w: 50,
      h: 24,
      zIndex: 3,
      fontScale: 1,
      settings: { tnav: { ...DEFAULT_TNAV_SETTINGS } },
    },
    {
      id: 'nav_l_regref',
      type: 'reg_ref',
      x: 0,
      y: 24,
      w: 33.3,
      h: 16,
      zIndex: 4,
      fontScale: 1,
      settings: { regressive: { ...DEFAULT_REGRESSIVE_SETTINGS } },
    },
    {
      id: 'nav_l_avg',
      type: 'current_avg',
      x: 33.3,
      y: 24,
      w: 33.4,
      h: 16,
      zIndex: 5,
      fontScale: 1,
    },
    {
      id: 'nav_l_spd',
      type: 'speed',
      x: 66.7,
      y: 24,
      w: 33.3,
      h: 16,
      zIndex: 6,
      fontScale: 1,
    },
    {
      id: 'nav_l_rb',
      type: 'roadbook',
      x: 0,
      y: 40,
      w: 100,
      h: 60,
      zIndex: 1,
      fontScale: 1,
      settings: { roadbook: { ...DEFAULT_ROADBOOK_SETTINGS } },
    },
  ],
  pilot_portrait: pilotFourBlocksPortrait('pil'),
  pilot_landscape: pilotFourBlocksLandscape('pil'),
});

const createSideBySideSlots = (): Record<LayoutSlotKey, RegularityLayoutItem[]> => {
  const split = (prefix: string): RegularityLayoutItem[] => [
    {
      id: `${prefix}_odo`,
      type: 'odometer',
      x: 0,
      y: 0,
      w: 44,
      h: 28,
      zIndex: 2,
      fontScale: 1,
      settings: { odometer: { ...DEFAULT_ODOMETER_SETTINGS } },
    },
    {
      id: `${prefix}_tnav`,
      type: 'tnav',
      x: 0,
      y: 28,
      w: 44,
      h: 28,
      zIndex: 3,
      fontScale: 1.05,
      settings: { tnav: { ...DEFAULT_TNAV_SETTINGS } },
    },
    {
      id: `${prefix}_avg`,
      type: 'current_avg',
      x: 0,
      y: 56,
      w: 44,
      h: 22,
      zIndex: 4,
      fontScale: 1,
    },
    {
      id: `${prefix}_spd`,
      type: 'speed',
      x: 0,
      y: 78,
      w: 44,
      h: 22,
      zIndex: 5,
      fontScale: 1,
    },
    {
      id: `${prefix}_rb`,
      type: 'roadbook',
      x: 44,
      y: 0,
      w: 56,
      h: 100,
      zIndex: 1,
      fontScale: 1,
      settings: {
        roadbook: {
          ...DEFAULT_ROADBOOK_SETTINGS,
          prevVisibleCount: 1,
          nextVisibleCount: 4,
        },
      },
    },
  ];
  return {
    navigator_portrait: split('sbs_np'),
    navigator_landscape: split('sbs_nl'),
    pilot_portrait: pilotFourBlocksPortrait('sbs_pp'),
    pilot_landscape: pilotFourBlocksLandscape('sbs_pl'),
  };
};

const createGiantRoadbookSlots = (): Record<LayoutSlotKey, RegularityLayoutItem[]> => {
  const layout = (prefix: string): RegularityLayoutItem[] => [
    {
      id: `${prefix}_odo`,
      type: 'odometer',
      x: 0,
      y: 0,
      w: 50,
      h: 25,
      zIndex: 2,
      fontScale: 1,
      settings: { odometer: { ...DEFAULT_ODOMETER_SETTINGS } },
    },
    {
      id: `${prefix}_tnav`,
      type: 'tnav',
      x: 50,
      y: 0,
      w: 50,
      h: 25,
      zIndex: 3,
      fontScale: 1.05,
      settings: { tnav: { ...DEFAULT_TNAV_SETTINGS } },
    },
    {
      id: `${prefix}_rb`,
      type: 'roadbook',
      x: 0,
      y: 25,
      w: 100,
      h: 75,
      zIndex: 1,
      fontScale: 1.08,
      settings: {
        roadbook: {
          ...DEFAULT_ROADBOOK_SETTINGS,
          prevVisibleCount: 1,
          nextVisibleCount: 4,
          tulipaScalePct: 118,
          nextScalePct: 100,
        },
      },
    },
  ];
  return {
    navigator_portrait: layout('grb_np'),
    navigator_landscape: layout('grb_nl'),
    pilot_portrait: pilotFourBlocksPortrait('grb_pp'),
    pilot_landscape: pilotFourBlocksLandscape('grb_pl'),
  };
};

export function buildFactoryProfiles(): RegularityLayoutProfile[] {
  return [
    {
      id: 'kraken_default',
      name: 'Livro Abaixo (Padrão)',
      description: 'Odômetro + T.NAV + Reg/Média/Vel em cima e Livro de Bordo ocupando a metade inferior.',
      surfaceMode: 'theme',
      builtIn: true,
      slots: createLivroAbaixoSlots(),
    },
    {
      id: 'gufo_side_by_side',
      name: 'Livro ao Lado (Tablet/Deitado)',
      description: 'Telemetria (Odômetro, T.NAV, Média, Vel) à esquerda e Livro de Bordo em altura total à direita.',
      surfaceMode: 'theme',
      builtIn: true,
      slots: createSideBySideSlots(),
    },
    {
      id: 'pitstop_pilot_giant',
      name: 'Sem Livro (Tela Limpa)',
      description: 'Oculta o Livro de Bordo e expande Odômetro, T.NAV, Média Atual e Velocidade em números gigantes.',
      surfaceMode: 'theme',
      builtIn: true,
      slots: createPilotGiantSlots(),
    },
    {
      id: 'gufo_giant_roadbook',
      name: 'Livro Gigante (Foco Planilha)',
      description: 'Barra superior compacta (Odômetro + T.NAV) e Livro de Bordo ampliado ocupando 75% da tela.',
      surfaceMode: 'theme',
      builtIn: true,
      slots: createGiantRoadbookSlots(),
    },
    {
      id: 'pitstop_nav_day',
      name: 'Modo Dia (Alto Contraste)',
      description: 'Fundo claro branco/gelo com letras e tulipas pretas nítidas + Livro de Bordo para sol forte.',
      surfaceMode: 'daylight',
      builtIn: true,
      slots: {
        ...createLivroAbaixoSlots(),
        navigator_portrait: createLivroAbaixoSlots().navigator_portrait.map((it) => ({
          ...it,
          id: `day_${it.id}`,
        })),
        navigator_landscape: createLivroAbaixoSlots().navigator_landscape.map((it) => ({
          ...it,
          id: `day_${it.id}`,
        })),
      },
    },
    {
      id: 'pitstop_enduro_utv',
      name: 'Solo / UTV (Com Botões -1/REG/+1)',
      description: 'Telemetria + Livro de Bordo + Barra de ação rápida -1m / REG / +1m ampliada para toque com luva.',
      surfaceMode: 'theme',
      tallBottomBar: true,
      builtIn: true,
      slots: createEnduroUtvSlots(),
    },
  ];
}

export function getFactoryDefaultSlots(
  profileId: string
): Record<LayoutSlotKey, RegularityLayoutItem[]> {
  const match = buildFactoryProfiles().find((p) => p.id === profileId);
  return match ? match.slots : createLivroAbaixoSlots();
}

const STORAGE_KEY = 'pitstop_regularity_layouts_v1';
const LAYOUT_UPDATED_EVENT = 'pitstop:regularity-layouts-updated';
const LAYOUT_SCHEMA_VERSION = 2;

export function getDefaultLayoutsStore(): RegularityLayoutsStore {
  return {
    schemaVersion: LAYOUT_SCHEMA_VERSION,
    activeProfileId: 'kraken_default',
    profiles: buildFactoryProfiles(),
  };
}

function normalizeWidgetItem(item: RegularityLayoutItem): RegularityLayoutItem {
  if (item.type === 'tnav') {
    const rawTnav = item.settings?.tnav;
    const isUntouchedLegacyDefault =
      rawTnav &&
      rawTnav.onTimeBgColor === 'auto' &&
      rawTnav.earlyThresholdSec === 0.3 &&
      rawTnav.lateThresholdSec === 0.3;
    return {
      ...item,
      settings: {
        ...item.settings,
        tnav: isUntouchedLegacyDefault
          ? {
              ...DEFAULT_TNAV_SETTINGS,
              ...rawTnav,
              earlyThresholdSec: 0.1,
              lateThresholdSec: 0.1,
              onTimeBgColor: '#FACC15',
            }
          : { ...DEFAULT_TNAV_SETTINGS, ...(rawTnav || {}) },
      },
    };
  }
  if (item.type === 'roadbook') {
    return {
      ...item,
      settings: {
        ...item.settings,
        roadbook: { ...DEFAULT_ROADBOOK_SETTINGS, ...(item.settings?.roadbook || {}) },
      },
    };
  }
  if (item.type === 'odometer') {
    return {
      ...item,
      settings: {
        ...item.settings,
        odometer: { ...DEFAULT_ODOMETER_SETTINGS, ...(item.settings?.odometer || {}) },
      },
    };
  }
  if (item.type === 'reg_ref' || item.type === 'reg_stage') {
    return {
      ...item,
      settings: {
        ...item.settings,
        regressive: { ...DEFAULT_REGRESSIVE_SETTINGS, ...(item.settings?.regressive || {}) },
      },
    };
  }
  return item;
}

export function loadRegularityLayoutsStore(): RegularityLayoutsStore {
  const defaults = getDefaultLayoutsStore();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<RegularityLayoutsStore>;
    if (!Array.isArray(parsed.profiles) || parsed.profiles.length === 0) {
      return defaults;
    }

    const factoryList = buildFactoryProfiles();
    const factoryById = new Map(factoryList.map((f) => [f.id, f]));
    const parsedById = new Map(parsed.profiles.map((p) => [p.id, p]));

    const isCurrentSchema = parsed.schemaVersion === LAYOUT_SCHEMA_VERSION;
    const mergedProfiles: RegularityLayoutProfile[] = factoryList.map((factory) => {
      const saved = parsedById.get(factory.id);
      if (!saved || !isCurrentSchema) return factory;
      return {
        id: factory.id,
        name: factory.name,
        description: factory.description,
        surfaceMode: factory.surfaceMode,
        tallBottomBar: factory.tallBottomBar,
        builtIn: true,
        slots: {
          navigator_portrait: (
            Array.isArray(saved.slots?.navigator_portrait)
              ? saved.slots.navigator_portrait
              : factory.slots.navigator_portrait
          ).map(normalizeWidgetItem),
          navigator_landscape: (
            Array.isArray(saved.slots?.navigator_landscape)
              ? saved.slots.navigator_landscape
              : factory.slots.navigator_landscape
          ).map(normalizeWidgetItem),
          pilot_portrait: (
            Array.isArray(saved.slots?.pilot_portrait)
              ? saved.slots.pilot_portrait
              : factory.slots.pilot_portrait
          ).map(normalizeWidgetItem),
          pilot_landscape: (
            Array.isArray(saved.slots?.pilot_landscape)
              ? saved.slots.pilot_landscape
              : factory.slots.pilot_landscape
          ).map(normalizeWidgetItem),
        },
      };
    });

    // Preserva perfis personalizados criados pelo usuário
    for (const p of parsed.profiles) {
      if (!p.id || factoryById.has(p.id)) continue;
      const baseSlots = createLivroAbaixoSlots();
      mergedProfiles.push({
        id: p.id,
        name: p.name || 'Perfil Personalizado',
        description: p.description,
        surfaceMode: p.surfaceMode || 'theme',
        tallBottomBar: Boolean(p.tallBottomBar),
        builtIn: false,
        slots: {
          navigator_portrait: (
            Array.isArray(p.slots?.navigator_portrait)
              ? p.slots.navigator_portrait
              : baseSlots.navigator_portrait
          ).map(normalizeWidgetItem),
          navigator_landscape: (
            Array.isArray(p.slots?.navigator_landscape)
              ? p.slots.navigator_landscape
              : baseSlots.navigator_landscape
          ).map(normalizeWidgetItem),
          pilot_portrait: (
            Array.isArray(p.slots?.pilot_portrait)
              ? p.slots.pilot_portrait
              : baseSlots.pilot_portrait
          ).map(normalizeWidgetItem),
          pilot_landscape: (
            Array.isArray(p.slots?.pilot_landscape)
              ? p.slots.pilot_landscape
              : baseSlots.pilot_landscape
          ).map(normalizeWidgetItem),
        },
      });
    }

    const activeProfileId = mergedProfiles.some((p) => p.id === parsed.activeProfileId)
      ? String(parsed.activeProfileId)
      : mergedProfiles[0].id;
    return { schemaVersion: LAYOUT_SCHEMA_VERSION, activeProfileId, profiles: mergedProfiles };
  } catch {
    return defaults;
  }
}

export function saveRegularityLayoutsStore(store: RegularityLayoutsStore): void {
  if (typeof window === 'undefined') return;
  try {
    const withVersion: RegularityLayoutsStore = {
      ...store,
      schemaVersion: LAYOUT_SCHEMA_VERSION,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(withVersion));
    window.dispatchEvent(new CustomEvent(LAYOUT_UPDATED_EVENT, { detail: withVersion }));
  } catch {
    // ignore
  }
}

export function subscribeRegularityLayouts(
  handler: (store: RegularityLayoutsStore) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const onEvt = (e: Event) => {
    const detail = (e as CustomEvent<RegularityLayoutsStore>).detail;
    handler(detail || loadRegularityLayoutsStore());
  };
  window.addEventListener(LAYOUT_UPDATED_EVENT, onEvt);
  return () => window.removeEventListener(LAYOUT_UPDATED_EVENT, onEvt);
}
