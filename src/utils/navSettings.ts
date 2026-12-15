import { useCallback, useEffect, useState } from 'react';
import {
  generatePairingRoomCode,
  generatePairingRoomPin,
  normalizeRoomCode,
  normalizeRoomPin,
  type BondedBluetoothDevice,
  type PairingRole,
  type PairingTransportMode,
} from './pairingClient';

/**
 * Chave mestra do sistema de Conta & Assinatura PRO.
 * - false: libera 100% das funções PRO sem exigir login ou chamadas /api/auth/*.
 * - true: reativa login, verificação de assinatura e bloqueios FREE/PRO.
 */
export const ENABLE_SUBSCRIPTION_GATE = false;

export type HighlightTheme = 'yellow' | 'blue' | 'green';
export type SensorMode = 'gps' | 'blue';
export type VoiceUnit = 'meters' | 'seconds';
export type AlertStyle = 'voice' | 'beep_short' | 'beep_long' | 'vibration';
export type ScreenOrientationLock = 'auto' | 'portrait' | 'landscape';
export type AppThemeId =
  | 'pitstop'
  | 'pitstop_xl'
  | 'pitstop_red_light'
  | 'pitstop_light'
  | 'pitstop_light_xl'
  | 'subaru'
  | 'martini'
  | 'castrol'
  | 'gulf'
  | 'old_vdo'
  | 'old_terratrip'
  | 'fueltech'
  | 'night'
  | 'carbon_titanium'
  | 'porsche_gt'
  | 'aston_green'
  | 'audi_quattro'
  | 'midnight_cobalt'
  | 'dakar_stealth'
  | 'daylight_pro'
  | 'rally_paper';

export interface AppThemeOption {
  id: AppThemeId;
  name: string;
  tag: string;
  scalePct: number;
  description: string;
  bg: string;
  surface: string;
  card: string;
  accent: string;
  accent2: string;
  text: string;
  muted: string;
  border: string;
  fontClass: string;
  darkAccentText?: boolean;
  thinTypography?: boolean;
}

export const APP_THEME_OPTIONS: AppThemeOption[] = [
  // 1-4: Oficiais PitStop (4)
  {
    id: 'pitstop',
    name: 'PitStop Original',
    tag: 'Oficial · Escuro',
    scalePct: 100,
    description: 'Preto carbono (#090A0D), cartões #181B22 e vermelho racing PitStop (#E10600).',
    bg: '#090A0D',
    surface: '#111318',
    card: '#181B22',
    accent: '#E10600',
    accent2: '#FF2A2A',
    text: '#F4F4F5',
    muted: '#A1A1AA',
    border: 'rgba(255,255,255,0.10)',
    fontClass: 'font-mono',
  },
  {
    id: 'pitstop_xl',
    name: 'PitStop Original XL',
    tag: 'Oficial · XL 120%',
    scalePct: 120,
    description: 'Paleta oficial PitStop (#090A0D / #E10600) com mostradores e menus ampliados em 120%.',
    bg: '#090A0D',
    surface: '#0E1015',
    card: '#14171E',
    accent: '#E10600',
    accent2: '#FF2A2A',
    text: '#FFFFFF',
    muted: '#CBD5E1',
    border: 'rgba(255,255,255,0.16)',
    fontClass: 'font-mono',
  },
  {
    id: 'pitstop_red_light',
    name: 'PitStop Red Light',
    tag: 'Oficial · Claro',
    scalePct: 100,
    description: 'Fundo gelo (#F4F6F8), cartões brancos (#FFFFFF), bordas #E2E8F0, texto #0F172A e vermelho PitStop (#DC2626).',
    bg: '#F4F6F8',
    surface: '#FFFFFF',
    card: '#FFFFFF',
    accent: '#DC2626',
    accent2: '#B91C1C',
    text: '#0F172A',
    muted: '#475569',
    border: '#E2E8F0',
    fontClass: 'font-mono',
  },
  {
    id: 'pitstop_light',
    name: 'PitStop Light',
    tag: 'Oficial · Claro',
    scalePct: 100,
    description: 'Tema claro oficial PitStop (#F5F7FA), cartões brancos e vermelho racing (#E10600).',
    bg: '#F5F7FA',
    surface: '#FFFFFF',
    card: '#FFFFFF',
    accent: '#E10600',
    accent2: '#C80500',
    text: '#090A0D',
    muted: '#475569',
    border: '#E2E8F0',
    fontClass: 'font-mono',
  },
  {
    id: 'pitstop_light_xl',
    name: 'PitStop Light XL',
    tag: 'Claro · XL 120%',
    scalePct: 120,
    description: 'Tema claro oficial PitStop em escala 120% para leitura imediata sob sol forte.',
    bg: '#F5F7FA',
    surface: '#FFFFFF',
    card: '#FFFFFF',
    accent: '#E10600',
    accent2: '#C80500',
    text: '#090A0D',
    muted: '#334155',
    border: '#CBD5E1',
    fontClass: 'font-mono',
  },

  // 5-12: Clássicos de Rally & Instrumentação Escuros (8)
  {
    id: 'subaru',
    name: 'Subaru WRX Rally',
    tag: 'Clássico · Escuro',
    scalePct: 100,
    description: 'Azul-marinho profundo de especial (#07142C) com dourado fosco (#C9A227) de painel WRC.',
    bg: '#07142C',
    surface: '#0C1E40',
    card: '#122954',
    accent: '#C9A227',
    accent2: '#E3BE4B',
    text: '#F8FAFC',
    muted: '#93B4E8',
    border: 'rgba(201,162,39,0.22)',
    fontClass: 'font-mono',
    darkAccentText: true,
  },
  {
    id: 'martini',
    name: 'Martini Racing',
    tag: 'Clássico · Escuro',
    scalePct: 100,
    description: 'Azul-noite escuro (#091120) com listras em vermelho (#D62839) e azul-celeste (#4EA8DE).',
    bg: '#091120',
    surface: '#101D34',
    card: '#162745',
    accent: '#D62839',
    accent2: '#4EA8DE',
    text: '#F8FAFC',
    muted: '#94B8E0',
    border: 'rgba(78,168,222,0.20)',
    fontClass: 'font-mono',
  },
  {
    id: 'castrol',
    name: "Castrol TOM's",
    tag: 'Clássico · Escuro',
    scalePct: 100,
    description: 'Verde-corrida escuro (#061812) com detalhes em vermelho (#D62828) e branco puro.',
    bg: '#061812',
    surface: '#0A241B',
    card: '#0F3025',
    accent: '#D62828',
    accent2: '#F8FAFC',
    text: '#F2FBF6',
    muted: '#8CC4AA',
    border: 'rgba(248,250,252,0.14)',
    fontClass: 'font-mono',
  },
  {
    id: 'gulf',
    name: 'Gulf Heritage',
    tag: 'Clássico · Escuro',
    scalePct: 100,
    description: 'Azul-ardósia escuro (#0C1924) combinado com laranja Gulf suave (#DC7633) e azul-aço.',
    bg: '#0C1924',
    surface: '#122434',
    card: '#182F44',
    accent: '#DC7633',
    accent2: '#6EB5D9',
    text: '#F0F7FC',
    muted: '#8AB4CC',
    border: 'rgba(110,181,217,0.20)',
    fontClass: 'font-mono',
    darkAccentText: true,
  },
  {
    id: 'old_vdo',
    name: 'Old VDO Green',
    tag: 'Painel · Clássico',
    scalePct: 100,
    description: 'Preto fosco (#0B0D0B) com verde-esmeralda suave (#2EC27E) de instrumentação analógica clássica.',
    bg: '#0B0D0B',
    surface: '#101410',
    card: '#151B15',
    accent: '#2EC27E',
    accent2: '#68D99F',
    text: '#E6F5EC',
    muted: '#7EAB8F',
    border: 'rgba(46,194,126,0.20)',
    fontClass: "font-['Share_Tech_Mono']",
    darkAccentText: true,
  },
  {
    id: 'old_terratrip',
    name: 'Old Terratrip',
    tag: 'Painel · Odômetro',
    scalePct: 100,
    description: 'Grafite escuro (#15120F) e âmbar quente (#D97706) fiel aos odômetros clássicos de rally.',
    bg: '#15120F',
    surface: '#1B1713',
    card: '#221D18',
    accent: '#D97706',
    accent2: '#F59E0B',
    text: '#FAF3EB',
    muted: '#C29A70',
    border: 'rgba(217,119,6,0.22)',
    fontClass: "font-['Share_Tech_Mono']",
    darkAccentText: true,
  },
  {
    id: 'fueltech',
    name: 'FuelTech Pro OLED',
    tag: 'OLED · Técnico',
    scalePct: 100,
    description: 'Preto puro OLED (#000000) com azul técnico (#0284C7) e branco de alta leitura.',
    bg: '#000000',
    surface: '#070B12',
    card: '#0E1522',
    accent: '#0284C7',
    accent2: '#F8FAFC',
    text: '#F8FAFC',
    muted: '#94A3B8',
    border: 'rgba(56,189,248,0.18)',
    fontClass: "font-['Barlow_Condensed']",
  },
  {
    id: 'night',
    name: 'Rally Noturno (Night Stage)',
    tag: 'Noturno · Suave',
    scalePct: 100,
    description: 'Preto-avermelhado de baixa luminosidade (#0A0506) para preservar a visão noturna na cabine.',
    bg: '#0A0506',
    surface: '#110809',
    card: '#180C0E',
    accent: '#991B1B',
    accent2: '#C2410C',
    text: '#DFC5C1',
    muted: '#947470',
    border: 'rgba(153,27,27,0.24)',
    fontClass: 'font-mono',
  },

  // 13-18: Novos Temas Escuros Modernos e Sóbrios — Fontes Finas (6)
  {
    id: 'carbon_titanium',
    name: 'Carbon Titanium',
    tag: 'Moderno · Fino',
    scalePct: 100,
    description: 'Grafite chumbo fosco (#121417) com cinza titânio, branco gelo e tipografia fina.',
    bg: '#121417',
    surface: '#181B20',
    card: '#20242B',
    accent: '#94A3B8',
    accent2: '#EEF2F6',
    text: '#EEF2F6',
    muted: '#8B95A5',
    border: 'rgba(238,242,246,0.10)',
    fontClass: "font-['Inter']",
    darkAccentText: true,
    thinTypography: true,
  },
  {
    id: 'porsche_gt',
    name: 'Porsche GT Dark',
    tag: 'Moderno · Fino',
    scalePct: 100,
    description: 'Preto-ardósia (#0D0E12) com dourado champanhe (#C5A059), prata e letras finas.',
    bg: '#0D0E12',
    surface: '#13151B',
    card: '#1A1D25',
    accent: '#C5A059',
    accent2: '#D1D5DB',
    text: '#F1F3F5',
    muted: '#9CA3AF',
    border: 'rgba(197,160,89,0.16)',
    fontClass: "font-['Inter']",
    darkAccentText: true,
    thinTypography: true,
  },
  {
    id: 'aston_green',
    name: 'Aston British Green',
    tag: 'Moderno · Fino',
    scalePct: 100,
    description: 'Verde-inglês muito escuro (#07130F) com verde-menta claro (#7EC8A0) e dourado sutil.',
    bg: '#07130F',
    surface: '#0C1D17',
    card: '#122720',
    accent: '#7EC8A0',
    accent2: '#C9A86A',
    text: '#ECF5F0',
    muted: '#84A895',
    border: 'rgba(126,200,160,0.14)',
    fontClass: "font-['Inter']",
    darkAccentText: true,
    thinTypography: true,
  },
  {
    id: 'audi_quattro',
    name: 'Audi Quattro Sport',
    tag: 'Moderno · Fino',
    scalePct: 100,
    description: 'Cinza-carvão quente (#151313) com vermelho-tijolo (#B83B32), branco e traço limpo.',
    bg: '#151313',
    surface: '#1D1A1A',
    card: '#262222',
    accent: '#B83B32',
    accent2: '#F2EFE9',
    text: '#F5F3F2',
    muted: '#A39997',
    border: 'rgba(242,239,233,0.10)',
    fontClass: "font-['Inter']",
    thinTypography: true,
  },
  {
    id: 'midnight_cobalt',
    name: 'Midnight Cobalt',
    tag: 'Moderno · Fino',
    scalePct: 100,
    description: 'Azul-petróleo profundo (#07121E) com azul-gelo suave (#7AAAD8) e leitura serena.',
    bg: '#07121E',
    surface: '#0C1B2B',
    card: '#12253A',
    accent: '#7AAAD8',
    accent2: '#BAE6FD',
    text: '#ECF4FC',
    muted: '#7B9AB8',
    border: 'rgba(122,170,216,0.15)',
    fontClass: "font-['Inter']",
    darkAccentText: true,
    thinTypography: true,
  },
  {
    id: 'dakar_stealth',
    name: 'Dakar Stealth',
    tag: 'Moderno · Fino',
    scalePct: 100,
    description: 'Marrom-grafite escuro (#14110E) com areia dourado (#C8A46B) e bordas discretas.',
    bg: '#14110E',
    surface: '#1B1713',
    card: '#231E19',
    accent: '#C8A46B',
    accent2: '#E5CE9E',
    text: '#F5EFE6',
    muted: '#A69885',
    border: 'rgba(200,164,107,0.15)',
    fontClass: "font-['Inter']",
    darkAccentText: true,
    thinTypography: true,
  },

  // 19-20: Claros Essenciais para Sol Forte (2 extras além dos 2 PitStop Light)
  {
    id: 'daylight_pro',
    name: 'Daylight Pro',
    tag: 'Claro · Sol Forte',
    scalePct: 100,
    description: 'Branco fosco (#F3F5F7), cartões nítidos e vermelho de alto contraste para sol direto.',
    bg: '#F3F5F7',
    surface: '#FFFFFF',
    card: '#FFFFFF',
    accent: '#C8102E',
    accent2: '#9E0B22',
    text: '#0F172A',
    muted: '#475569',
    border: 'rgba(15,23,42,0.16)',
    fontClass: 'font-mono',
  },
  {
    id: 'rally_paper',
    name: 'Rally Paper',
    tag: 'Claro · Planilha',
    scalePct: 108,
    description: 'Papel off-white de planilha (#F6F2E9) com azul-caneta (#1E40AF) e vermelho de marcação.',
    bg: '#F6F2E9',
    surface: '#FFFFFF',
    card: '#FFFFFF',
    accent: '#1E40AF',
    accent2: '#C8102E',
    text: '#18181B',
    muted: '#52525B',
    border: 'rgba(24,24,27,0.16)',
    fontClass: 'font-mono',
  },
];

const VALID_APP_THEME_IDS = new Set<AppThemeId>(APP_THEME_OPTIONS.map((t) => t.id));

const LEGACY_APP_THEME_MAP: Record<string, AppThemeId> = {
  gt: 'carbon_titanium',
  neo: 'carbon_titanium',
  neo_xl: 'pitstop_xl',
  solar: 'daylight_pro',
  daylight_xl: 'pitstop_light_xl',
  solar_yellow_xl: 'rally_paper',
  gulf_racing_xl: 'pitstop_light_xl',
  toxic_volt_xl: 'old_vdo',
  hyper_orange_xl: 'dakar_stealth',
  electric_magenta_xl: 'audi_quattro',
  cyberpunk: 'audi_quattro',
  neon_cyan: 'midnight_cobalt',
  neon_amber: 'old_terratrip',
  neon_lime: 'aston_green',
  neon_red: 'night',
  futuristic_hud: 'midnight_cobalt',
  cyber_plasma: 'porsche_gt',
};

export interface PilotDisplayOptions {
  showDistance: boolean;
  showOdometer: boolean;
  showSpeed: boolean;
  showTargetSpeed: boolean;
  showTnav: boolean;
  showColorBar: boolean;
  showDeltaMeters: boolean;
  showClock: boolean;
  showDesenho: boolean;
  showCap: boolean;
  showObs: boolean;
}

export interface ShortcutBindings {
  syncHere: string;
  odoPlus: string;
  odoMinus: string;
  nextTulipa: string;
  prevTulipa: string;
  toggleRun: string;
}

export interface PairingSettings {
  enabled: boolean;
  role: PairingRole;
  roomCode: string;
  roomPin: string;
  transportMode: PairingTransportMode;
  bluetoothDevices: BondedBluetoothDevice[];
  bluetoothDeviceName?: string;
}

export interface CalibrationPassRecord {
  id: string;
  officialM: number;
  measuredM: number;
  suggestedW: number;
}

export interface VoiceTriggerPreferences {
  proximityCountdown: boolean;
  startCountdownBeeps: boolean;
  speedChange: boolean;
  resetAndNeutral: boolean;
  readObservation: boolean;
}

export interface PitStopNavSettings {
  raceDate: string;
  startTimeStr: string;
  clockOffsetMs: number;
  calibrationPct: number;
  sensorMode: SensorMode;
  wBaseValue: number;
  transitionAdvanceM: number;
  activeRowLine: 1 | 2;
  reducePassedRow: boolean;
  showPassedTick: boolean;
  highlightTheme: HighlightTheme;
  voiceEnabled: boolean;
  voiceUnit: VoiceUnit;
  voiceThresholds: number[];
  voiceRate: number;
  voiceTestText: string;
  voiceTriggers: VoiceTriggerPreferences;
  alertStyle: AlertStyle;
  pilotDisplay: PilotDisplayOptions;
  shortcuts: ShortcutBindings;
  pairing: PairingSettings;
  wPasses: CalibrationPassRecord[];
  baseServerUrl: string;
  screenOrientation: ScreenOrientationLock;
  goproAutoRecOnStart: boolean;
  appTheme: AppThemeId;
}

const STORAGE_KEY = 'pitstop_nav_settings_v1';
const SETTINGS_EVENT = 'pitstop:nav-settings-updated';

function getTodayDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getDefaultTime(): string {
  const now = new Date();
  return [
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0'),
  ].join(':');
}

export function getDefaultPilotDisplay(): PilotDisplayOptions {
  return {
    showDistance: true,
    showOdometer: true,
    showSpeed: true,
    showTargetSpeed: true,
    showTnav: true,
    showColorBar: true,
    showDeltaMeters: false,
    showClock: false,
    showDesenho: true,
    showCap: true,
    showObs: true,
  };
}

export function getDefaultShortcuts(): ShortcutBindings {
  return {
    syncHere: 'Enter',
    odoPlus: 'ArrowUp',
    odoMinus: 'ArrowDown',
    nextTulipa: 'ArrowRight',
    prevTulipa: 'ArrowLeft',
    toggleRun: ' ',
  };
}

export function getDefaultNavSettings(): PitStopNavSettings {
  return {
    raceDate: getTodayDate(),
    startTimeStr: getDefaultTime(),
    clockOffsetMs: 0,
    calibrationPct: 100.0,
    sensorMode: 'gps',
    wBaseValue: 4000,
    transitionAdvanceM: 5,
    activeRowLine: 2,
    reducePassedRow: true,
    showPassedTick: true,
    highlightTheme: 'yellow',
    voiceEnabled: true,
    voiceUnit: 'meters',
    voiceThresholds: [100, 50, 20],
    voiceRate: 1.15,
    voiceTestText: 'Em cinquenta metros, curva à direita, média quarenta e cinco.',
    voiceTriggers: {
      proximityCountdown: true,
      startCountdownBeeps: true,
      speedChange: true,
      resetAndNeutral: true,
      readObservation: true,
    },
    alertStyle: 'voice',
    pilotDisplay: getDefaultPilotDisplay(),
    shortcuts: getDefaultShortcuts(),
    pairing: {
      enabled: false,
      role: 'navigator',
      roomCode: generatePairingRoomCode(),
      roomPin: generatePairingRoomPin(),
      transportMode: 'auto',
      bluetoothDevices: [],
    },
    wPasses: [],
    baseServerUrl: '',
    screenOrientation: 'auto',
    goproAutoRecOnStart: false,
    appTheme: 'pitstop',
  };
}

export function getNavSettings(): PitStopNavSettings {
  const defaults = getDefaultNavSettings();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PitStopNavSettings>;
    const alertStyle: AlertStyle =
      parsed.alertStyle === 'beep_short' ||
      parsed.alertStyle === 'beep_long' ||
      parsed.alertStyle === 'vibration'
        ? parsed.alertStyle
        : 'voice';
    const transportMode: PairingTransportMode =
      parsed.pairing?.transportMode === 'bluetooth_spp' ||
      parsed.pairing?.transportMode === 'wifi_ws'
        ? parsed.pairing.transportMode
        : 'auto';
    const rawDevices = Array.isArray(parsed.pairing?.bluetoothDevices)
      ? parsed.pairing!.bluetoothDevices.filter(
          (d): d is BondedBluetoothDevice =>
            Boolean(d && typeof d.address === 'string' && d.address.trim())
        )
      : [];
    return {
      ...defaults,
      ...parsed,
      activeRowLine: parsed.activeRowLine === 1 ? 1 : 2,
      highlightTheme:
        parsed.highlightTheme === 'blue' || parsed.highlightTheme === 'green'
          ? parsed.highlightTheme
          : 'yellow',
      sensorMode: parsed.sensorMode === 'blue' ? 'blue' : 'gps',
      voiceUnit: parsed.voiceUnit === 'seconds' ? 'seconds' : 'meters',
      alertStyle,
      pilotDisplay: {
        ...defaults.pilotDisplay,
        ...(parsed.pilotDisplay || {}),
      },
      shortcuts: {
        ...defaults.shortcuts,
        ...(parsed.shortcuts || {}),
      },
      pairing: {
        enabled: Boolean(parsed.pairing?.enabled),
        role: parsed.pairing?.role === 'pilot' ? 'pilot' : 'navigator',
        roomCode:
          normalizeRoomCode(parsed.pairing?.roomCode || '') || defaults.pairing.roomCode,
        roomPin:
          normalizeRoomPin(parsed.pairing?.roomPin || '') || defaults.pairing.roomPin,
        transportMode,
        bluetoothDevices: rawDevices.slice(0, 3),
        bluetoothDeviceName: parsed.pairing?.bluetoothDeviceName || '',
      },
      wPasses: Array.isArray(parsed.wPasses) ? parsed.wPasses.slice(0, 6) : [],
      screenOrientation:
        parsed.screenOrientation === 'portrait' || parsed.screenOrientation === 'landscape'
          ? parsed.screenOrientation
          : 'auto',
      goproAutoRecOnStart: Boolean(parsed.goproAutoRecOnStart),
      appTheme:
        parsed.appTheme && VALID_APP_THEME_IDS.has(parsed.appTheme as AppThemeId)
          ? (parsed.appTheme as AppThemeId)
          : parsed.appTheme && typeof parsed.appTheme === 'string' && LEGACY_APP_THEME_MAP[parsed.appTheme]
            ? LEGACY_APP_THEME_MAP[parsed.appTheme]
            : 'pitstop',
      voiceThresholds:
        Array.isArray(parsed.voiceThresholds) && parsed.voiceThresholds.length > 0
          ? parsed.voiceThresholds
              .map((n) => Number(n))
              .filter((n) => Number.isFinite(n) && n > 0)
              .sort((a, b) => b - a)
          : defaults.voiceThresholds,
      voiceRate:
        typeof parsed.voiceRate === 'number' && Number.isFinite(parsed.voiceRate)
          ? Math.max(0.8, Math.min(2.0, parsed.voiceRate))
          : defaults.voiceRate,
      voiceTestText:
        typeof parsed.voiceTestText === 'string' && parsed.voiceTestText.trim()
          ? parsed.voiceTestText
          : defaults.voiceTestText,
      voiceTriggers: {
        ...defaults.voiceTriggers,
        ...(parsed.voiceTriggers || {}),
      },
    };
  } catch {
    return defaults;
  }
}

export function applyAppThemeToDocument(themeId: AppThemeId): void {
  if (typeof document === 'undefined') return;
  const resolvedTheme =
    VALID_APP_THEME_IDS.has(themeId)
      ? themeId
      : LEGACY_APP_THEME_MAP[String(themeId)] ?? 'pitstop';
  document.documentElement.setAttribute('data-theme', resolvedTheme);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    const colorMap: Record<AppThemeId, string> = {
      pitstop: '#090A0D',
      pitstop_xl: '#090A0D',
      pitstop_red_light: '#F4F6F8',
      pitstop_light: '#F5F7FA',
      pitstop_light_xl: '#F5F7FA',
      subaru: '#07142C',
      martini: '#091120',
      castrol: '#061812',
      gulf: '#0C1924',
      old_vdo: '#0B0D0B',
      old_terratrip: '#15120F',
      fueltech: '#000000',
      night: '#0A0506',
      carbon_titanium: '#121417',
      porsche_gt: '#0D0E12',
      aston_green: '#07130F',
      audi_quattro: '#151313',
      midnight_cobalt: '#07121E',
      dakar_stealth: '#14110E',
      daylight_pro: '#F3F5F7',
      rally_paper: '#F6F2E9',
    };
    metaTheme.setAttribute('content', colorMap[resolvedTheme]);
  }
}

if (typeof window !== 'undefined') {
  applyAppThemeToDocument(getNavSettings().appTheme);
}

export function updateNavSettings(
  patch: Partial<PitStopNavSettings> | ((prev: PitStopNavSettings) => PitStopNavSettings)
): PitStopNavSettings {
  const current = getNavSettings();
  const next = typeof patch === 'function' ? patch(current) : { ...current, ...patch };
  applyAppThemeToDocument(next.appTheme);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(SETTINGS_EVENT, { detail: next }));
  } catch {
    // Ignore quota errors
  }
  return next;
}

export function useNavSettings(): [
  PitStopNavSettings,
  (patch: Partial<PitStopNavSettings> | ((prev: PitStopNavSettings) => PitStopNavSettings)) => void
] {
  const [settings, setSettings] = useState<PitStopNavSettings>(() => getNavSettings());

  useEffect(() => {
    const onUpdate = (e: Event) => {
      const detail = (e as CustomEvent<PitStopNavSettings>).detail;
      if (detail) {
        setSettings(detail);
      } else {
        setSettings(getNavSettings());
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        setSettings(getNavSettings());
      }
    };
    window.addEventListener(SETTINGS_EVENT, onUpdate);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(SETTINGS_EVENT, onUpdate);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const update = useCallback(
    (patch: Partial<PitStopNavSettings> | ((prev: PitStopNavSettings) => PitStopNavSettings)) => {
      const saved = updateNavSettings(patch);
      setSettings(saved);
    },
    []
  );

  return [settings, update];
}

export function wValueFromCalibrationPct(
  calibrationPct: number,
  wBaseValue = 4000
): number {
  const safeBase = wBaseValue > 0 ? wBaseValue : 4000;
  return Math.round(safeBase * (calibrationPct / 100));
}

export function calibrationPctFromWValue(
  wValue: number,
  wBaseValue = 4000
): number {
  const safeBase = wBaseValue > 0 ? wBaseValue : 4000;
  if (!Number.isFinite(wValue) || wValue <= 0) return 100;
  return Number(Math.min(130, Math.max(70, (wValue / safeBase) * 100)).toFixed(2));
}
