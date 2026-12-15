import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Compass,
  Crosshair,
  FileSpreadsheet,
  FileText,
  Flag,
  Gauge,
  Layers,
  Map as MapIcon,
  MapPin,
  Package,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Timer,
  Trash2,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  CustomTulipaVectorData,
  DataloggerSubmission,
  EventCheckPoint,
  ParsedRoadbook,
  RallyCategory,
  RallyEvent,
  RoadbookSpeedMode,
  RoadbookTulipa,
  TeamRegistration,
  TulipaComposition,
  TulipaIconKind,
} from '../types/rally';
import { computeSurveyPcIdealTimeMs } from '../utils/dataloggerEngine';
import { GnssHybridProcessor } from '../utils/gnssHybridEngine';
import { createPitStopOfflineTileLayer } from '../utils/leafletOfflineLayer';
import {
  exportPitstopEventPackage,
  exportResultsOfficialPdf,
  exportRoadbookOfficialPdf,
  exportStartListOfficialPdf,
} from '../utils/officialExports';
import {
  calculateRoadbookIdealTimes,
  formatIdealSingleHourCentisMs,
  formatTdnDurationLabel,
  getTulipaTdnMsForTier,
  haversineMeters,
  resolveEventCategories,
  roadbookSupportsAbcSpeeds,
} from '../utils/rallyEngine';
import { playToneBeep } from '../utils/voiceAlertEngine';
import {
  DangerSkullsBadge,
  QUICK_SURVEY_TULIPAS,
  TULIPA_CATALOG,
  TulipaComposerModal,
  TulipaDiagram,
  TulipaIconPickerModal,
  inferTulipaIconFromRow,
} from './TulipaDiagram';

interface OrganizerSurveyModeProps {
  event: RallyEvent;
  calibrationPct: number;
  creatorEmail?: string;
  dataloggers?: DataloggerSubmission[];
  onSaveEvent: (updated: RallyEvent) => Promise<void>;
  onTestInCockpit: (event: RallyEvent) => void;
  onBack: () => void;
}

const DEFAULT_STAGE_FALLBACK = 'Prova 1';

function computeRoadNormalSegment(
  lat: number,
  lon: number,
  polyPoints: Array<[number, number]>,
  halfWidthMeters = 18
): [[number, number], [number, number]] {
  // Find segment bearing nearest to (lat, lon)
  let bearingLat = 1;
  let bearingLon = 0;
  const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));

  if (polyPoints.length >= 2) {
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < polyPoints.length - 1; i++) {
      const a = polyPoints[i];
      const b = polyPoints[i + 1];
      const midLat = (a[0] + b[0]) / 2;
      const midLon = (a[1] + b[1]) / 2;
      const d = haversineMeters(lat, lon, midLat, midLon);
      if (d < bestDist) {
        const dLat = b[0] - a[0];
        const dLon = (b[1] - a[1]) * cosLat;
        const len = Math.hypot(dLat, dLon);
        if (len > 1e-7) {
          bestDist = d;
          bearingLat = dLat / len;
          bearingLon = dLon / len;
        }
      }
    }
  }

  // Normal vector perpendicular to road bearing
  const normLat = -bearingLon;
  const normLon = bearingLat;
  const metersPerDegLat = 111320;
  const dLatDeg = (normLat * halfWidthMeters) / metersPerDegLat;
  const dLonDeg = (normLon * halfWidthMeters) / (metersPerDegLat * cosLat);
  return [
    [lat - dLatDeg, lon - dLonDeg],
    [lat + dLatDeg, lon + dLonDeg],
  ];
}

function mergeLegacyPcsIntoTulipas(
  rawTulipas: RoadbookTulipa[],
  rawPcs: EventCheckPoint[],
  mode: RoadbookSpeedMode
): RoadbookTulipa[] {
  const list = rawTulipas.map((t) => ({ ...t }));
  const pcs = rawPcs || [];

  pcs.forEach((pc) => {
    // 1) Already explicitly linked by sourceTulipaIndex
    if (
      typeof pc.sourceTulipaIndex === 'number' &&
      list[pc.sourceTulipaIndex] &&
      Math.abs(list[pc.sourceTulipaIndex].totalKm - pc.km) < 0.05
    ) {
      list[pc.sourceTulipaIndex] = {
        ...list[pc.sourceTulipaIndex],
        isPc: true,
        isHiddenSecretPc:
          list[pc.sourceTulipaIndex].isHiddenSecretPc ?? Boolean(pc.hiddenFromRoadbook),
        pcStageName: list[pc.sourceTulipaIndex].pcStageName || pc.stageName,
        pcRadiusM: list[pc.sourceTulipaIndex].pcRadiusM || pc.radiusM || 15,
        pcDiscardable: list[pc.sourceTulipaIndex].pcDiscardable ?? Boolean(pc.discardable),
      };
      return;
    }

    // 2) Match nearest existing tulipa within 20m / 0.020km
    let matchIdx = -1;
    let bestDelta = Number.POSITIVE_INFINITY;
    list.forEach((t, idx) => {
      const kmDelta = Math.abs(t.totalKm - pc.km);
      const geoDist =
        t.lat && t.lon && pc.lat && pc.lon ? haversineMeters(t.lat, t.lon, pc.lat, pc.lon) : 9999;
      if ((kmDelta <= 0.015 || geoDist <= 18) && !t.isPc && kmDelta < bestDelta) {
        bestDelta = kmDelta;
        matchIdx = idx;
      }
    });

    if (matchIdx >= 0) {
      list[matchIdx] = {
        ...list[matchIdx],
        isPc: true,
        isHiddenSecretPc: list[matchIdx].isHiddenSecretPc ?? Boolean(pc.hiddenFromRoadbook),
        pcStageName: list[matchIdx].pcStageName || pc.stageName,
        pcRadiusM: list[matchIdx].pcRadiusM || pc.radiusM || 15,
        pcDiscardable: list[matchIdx].pcDiscardable ?? Boolean(pc.discardable),
      };
      return;
    }

    // 3) Insert standalone PC as a unified reference at its exact KM
    let refPrev: RoadbookTulipa | undefined;
    for (const t of list) {
      if (t.totalKm <= pc.km) refPrev = t;
    }
    const inserted: RoadbookTulipa = {
      tulipa: list.length + 1,
      totalKm: Number(pc.km.toFixed(3)),
      displayKm: Number(pc.km.toFixed(3)),
      interKm: 0,
      lat: pc.lat,
      lon: pc.lon,
      cap: null,
      idealTimeStr: formatIdealSingleHourCentisMs(pc.idealTimeMs),
      idealTimeMs: pc.idealTimeMs,
      type: refPrev?.type === 'N' ? 'V' : refPrev?.type || 'V',
      section: refPrev?.section || 1,
      speedMode: mode,
      avgSpeedKmh: refPrev?.avgSpeedKmhA ?? refPrev?.avgSpeedKmh ?? 45,
      avgSpeedKmhA: refPrev?.avgSpeedKmhA ?? refPrev?.avgSpeedKmh ?? 45,
      avgSpeedKmhB: refPrev?.avgSpeedKmhB ?? refPrev?.avgSpeedKmh ?? 40,
      avgSpeedKmhC: refPrev?.avgSpeedKmhC ?? refPrev?.avgSpeedKmh ?? 35,
      tulipaIcon: 'straight',
      notes: pc.hiddenFromRoadbook ? `PC Secreto ${pc.number}` : `PC ${pc.number} · ${pc.stageName}`,
      isPc: true,
      isHiddenSecretPc: Boolean(pc.hiddenFromRoadbook),
      pcStageName: pc.stageName,
      pcRadiusM: pc.radiusM || 15,
      pcDiscardable: Boolean(pc.discardable),
    };
    list.push(inserted);
  });

  list.sort((a, b) => a.totalKm - b.totalKm);
  return calculateRoadbookIdealTimes(list, mode);
}

function derivePcsFromTulipas(
  list: RoadbookTulipa[],
  defaultStageName: string
): EventCheckPoint[] {
  const result: EventCheckPoint[] = [];
  list.forEach((t, idx) => {
    if (!t.isPc) return;
    const number = result.length + 1;
    result.push({
      id: `pc_ref_${idx}_${Math.round(t.totalKm * 1000)}`,
      number,
      stageName: t.pcStageName || defaultStageName,
      km: Number(t.totalKm.toFixed(3)),
      lat: t.lat,
      lon: t.lon,
      radiusM: t.pcRadiusM && t.pcRadiusM > 0 ? t.pcRadiusM : 15,
      idealTimeMs: computeSurveyPcIdealTimeMs(list, t.totalKm, 'A'),
      discardable: Boolean(t.pcDiscardable),
      hiddenFromRoadbook: Boolean(t.isHiddenSecretPc),
      sourceTulipaIndex: idx,
    });
  });
  return result;
}

export const OrganizerSurveyMode: React.FC<OrganizerSurveyModeProps> = ({
  event,
  calibrationPct,
  creatorEmail,
  dataloggers = [],
  onSaveEvent,
  onTestInCockpit,
  onBack,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'levantamento' | 'duplas'>('levantamento');
  const [mobilePane, setMobilePane] = useState<'map' | 'roadbook'>('map');
  const [roadbookFilter, setRoadbookFilter] = useState<'all' | 'pcs'>('all');
  const [isVerifyingRoadbook, setIsVerifyingRoadbook] = useState(false);
  const [verifyIdx, setVerifyIdx] = useState(0);
  const [verifyAutoLap, setVerifyAutoLap] = useState(false);
  const verifyClosestGeoMRef = useRef<{ idx: number; minGeoM: number } | null>(null);
  const verifyRowRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const initialMode: RoadbookSpeedMode =
    event.roadbook?.speedMode ||
    event.defaultSpeedMode ||
    (roadbookSupportsAbcSpeeds(event.roadbook) ? 'abc' : 'abc');

  const [eventName, setEventName] = useState(event.name);
  const [eventDate, setEventDate] = useState(event.date);
  const [eventLocation, setEventLocation] = useState(event.location || '');
  const [tulipas, setTulipas] = useState<RoadbookTulipa[]>(() =>
    mergeLegacyPcsIntoTulipas(event.roadbook?.tulipas || [], event.pcs || [], initialMode)
  );
  const [teams, setTeams] = useState<TeamRegistration[]>(() => event.teams || []);
  const [officialTrack, setOfficialTrack] = useState<
    Array<{ lat: number; lon: number; km: number; speedKmh?: number }>
  >(() => event.officialTrack || []);

  const availableStages = useMemo(() => {
    if (event.stages && event.stages.length > 0) {
      return event.stages.map((s) => s.name);
    }
    const existing = Array.from(
      new Set([
        ...(event.pcs || []).map((p) => p.stageName).filter(Boolean),
        ...tulipas.map((t) => t.pcStageName || '').filter(Boolean),
      ])
    );
    return existing.length > 0 ? existing : [DEFAULT_STAGE_FALLBACK];
  }, [event.stages, event.pcs, tulipas]);

  const pcs = useMemo(
    () => derivePcsFromTulipas(tulipas, availableStages[0] || DEFAULT_STAGE_FALLBACK),
    [tulipas, availableStages]
  );

  // Odômetro de levantamento WGS-84
  const processorRef = useRef(new GnssHybridProcessor(calibrationPct));
  const [gpsRunning, setGpsRunning] = useState(false);
  const [odoKm, setOdoKm] = useState(() => {
    const lastT = event.roadbook?.tulipas?.[event.roadbook.tulipas.length - 1];
    return lastT ? lastT.totalKm : 0;
  });
  const [speedKmh, setSpeedKmh] = useState(0);
  const [lastCoord, setLastCoord] = useState<{ lat: number; lon: number }>(() => {
    const first =
      event.officialTrack?.[0] ||
      event.roadbook?.tulipas?.[0] ||
      event.pcs?.[0];
    return first
      ? { lat: first.lat, lon: first.lon }
      : { lat: -27.67286, lon: -52.3512 };
  });
  const [hzMode, setHzMode] = useState<'internal_1hz' | 'external_10hz'>('internal_1hz');
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState('');

  // Estado interativo do Mapa
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayersRef = useRef<{ streets: L.GridLayer; satellite: L.GridLayer } | null>(null);
  const overlayLayerRef = useRef<L.LayerGroup | null>(null);
  const carMarkerRef = useRef<L.CircleMarker | null>(null);

  const [mapStyle, setMapStyle] = useState<'streets' | 'satellite'>('satellite');
  const [autoFollow, setAutoFollow] = useState(true);
  const [tapMapToPlace, setTapMapToPlace] = useState(false);
  const [tappedCoord, setTappedCoord] = useState<{ lat: number; lon: number } | null>(null);

  // Parâmetros rápidos de inserção de Tulipa (suporte Médias A/B/C ou Única)
  const [speedMode, setSpeedMode] = useState<RoadbookSpeedMode>(() =>
    event.roadbook?.speedMode ||
    event.defaultSpeedMode ||
    (roadbookSupportsAbcSpeeds(event.roadbook) ? 'abc' : 'abc')
  );
  const [showQuickOptions, setShowQuickOptions] = useState(false);
  const [showSpeedChangeBar, setShowSpeedChangeBar] = useState(false);
  const [showDisplacementBar, setShowDisplacementBar] = useState(false);
  const [showNeutralBar, setShowNeutralBar] = useState(false);
  const [tAvg, setTAvg] = useState(48);
  const [tAvgB, setTAvgB] = useState(42);
  const [tAvgC, setTAvgC] = useState(36);
  const [tDispMinA, setTDispMinA] = useState(6);
  const [tDispMinB, setTDispMinB] = useState(10);
  const [tDispMinC, setTDispMinC] = useState(15);
  const [tType, setTType] = useState<'V' | 'D' | 'N'>('V');
  const [tNeutralSec, setTNeutralSec] = useState(90);
  const [tNeutralSecB, setTNeutralSecB] = useState(90);
  const [tNeutralSecC, setTNeutralSecC] = useState(90);
  const [tNote, setTNote] = useState('');
  const [tResetsOdo, setTResetsOdo] = useState(false);
  const [tCalibrationMark, setTCalibrationMark] = useState(false);
  const [tDangerLevel, setTDangerLevel] = useState<0 | 1 | 2 | 3>(0);

  // Biblioteca completa + Compositor Interativo de Tulipas CBA
  const [showIconPicker, setShowIconPicker] = useState(false);
  const [showComposerModal, setShowComposerModal] = useState(false);
  const [editingTulipaIdx, setEditingTulipaIdx] = useState<number | null>(null);

  // Modal + PC Unificado
  const [showPcModal, setShowPcModal] = useState(false);
  const [pcStage, setPcStage] = useState(() => availableStages[0] || DEFAULT_STAGE_FALLBACK);
  const [pcRadius, setPcRadius] = useState(15);
  const [pcDiscardable, setPcDiscardable] = useState(false);
  const [pcSecretHidden, setPcSecretHidden] = useState(false);

  const eventCategories = useMemo(() => resolveEventCategories(event), [event]);

  // Nova Dupla
  const [newTeam, setNewTeam] = useState<{
    carNumber: string;
    category: RallyCategory;
    vehicle: string;
    pilotName: string;
    pilotEmail: string;
    navigatorName: string;
    navigatorEmail: string;
    startTime: string;
  }>({
    carNumber: '',
    category: eventCategories[0] || 'Graduado',
    vehicle: '',
    pilotName: '',
    pilotEmail: '',
    navigatorName: '',
    navigatorEmail: '',
    startTime: '09:05:00',
  });
  const [exportingKind, setExportingKind] = useState<string | null>(null);

  useEffect(() => {
    processorRef.current.setCalibrationPct(calibrationPct);
  }, [calibrationPct]);

  // GPS live watcher + gravação automática do officialTrack
  useEffect(() => {
    if (!gpsRunning || typeof navigator === 'undefined' || !navigator.geolocation) return;
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const snap = processorRef.current.ingestFix({
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          timestampMs: pos.timestamp || Date.now(),
          accuracyM: pos.coords.accuracy ?? null,
          speedMs: pos.coords.speed ?? null,
          source: 'internal',
        });
        setOdoKm(snap.odometerKm);
        setSpeedKmh(snap.speedKmh);
        setHzMode(snap.hzMode);
        if (snap.lastLat !== null && snap.lastLon !== null) {
          const coord = { lat: snap.lastLat, lon: snap.lastLon };
          setLastCoord(coord);
          setOfficialTrack((prev) => {
            const last = prev[prev.length - 1];
            if (
              !last ||
              Math.abs(snap.odometerKm - last.km) >= 0.003 ||
              haversineMeters(last.lat, last.lon, coord.lat, coord.lon) >= 4
            ) {
              return [
                ...prev,
                {
                  lat: Number(coord.lat.toFixed(6)),
                  lon: Number(coord.lon.toFixed(6)),
                  km: Number(snap.odometerKm.toFixed(3)),
                  speedKmh: Number(snap.speedKmh.toFixed(1)),
                },
              ];
            }
            return prev;
          });
        }
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 0, timeout: 5000 }
    );
    const drTimer = window.setInterval(() => {
      const snap = processorRef.current.stepDeadReckoning(Date.now(), true);
      setOdoKm(snap.odometerKm);
      setSpeedKmh(snap.speedKmh);
    }, 50);

    return () => {
      navigator.geolocation.clearWatch(watchId);
      window.clearInterval(drTimer);
    };
  }, [gpsRunning]);

  // Inicializa Leaflet Map quando na aba Levantamento
  useEffect(() => {
    if (activeSubTab !== 'levantamento') return;
    const el = mapContainerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [lastCoord.lat, lastCoord.lon],
      zoom: 16,
      zoomControl: false,
      attributionControl: false,
    });

    const streets = createPitStopOfflineTileLayer('streets', 18);
    const satellite = createPitStopOfflineTileLayer('satellite', 18);
    baseLayersRef.current = { streets, satellite };
    if (mapStyle === 'satellite') {
      satellite.addTo(map);
    } else {
      streets.addTo(map);
    }

    const overlay = L.layerGroup().addTo(map);
    overlayLayerRef.current = overlay;

    const car = L.circleMarker([lastCoord.lat, lastCoord.lon], {
      radius: 8,
      color: '#FFFFFF',
      weight: 3,
      fillColor: '#10B981',
      fillOpacity: 1,
    }).addTo(map);
    carMarkerRef.current = car;

    map.on('dragstart', () => {
      setAutoFollow(false);
    });

    map.on('click', (ev: L.LeafletMouseEvent) => {
      setTappedCoord({
        lat: Number(ev.latlng.lat.toFixed(6)),
        lon: Number(ev.latlng.lng.toFixed(6)),
      });
    });

    const allLatLngs: [number, number][] = [
      ...officialTrack.map((p) => [p.lat, p.lon] as [number, number]),
      ...tulipas.filter((t) => t.lat && t.lon).map((t) => [t.lat, t.lon] as [number, number]),
      ...pcs.map((p) => [p.lat, p.lon] as [number, number]),
    ];
    if (allLatLngs.length >= 2) {
      map.fitBounds(L.latLngBounds(allLatLngs), { padding: [36, 36], maxZoom: 17 });
      setAutoFollow(false);
    }

    mapRef.current = map;
    const resizeTimer = window.setTimeout(() => map.invalidateSize(), 150);
    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapRef.current = null;
      baseLayersRef.current = null;
      overlayLayerRef.current = null;
      carMarkerRef.current = null;
    };
  }, [activeSubTab]);

  // Recalcula tamanho do mapa ao alternar aba no celular
  useEffect(() => {
    if (activeSubTab === 'levantamento' && mobilePane === 'map' && mapRef.current) {
      const t = window.setTimeout(() => mapRef.current?.invalidateSize(), 120);
      return () => window.clearTimeout(t);
    }
  }, [activeSubTab, mobilePane]);

  // Alterna camada Satélite / Ruas
  useEffect(() => {
    const map = mapRef.current;
    const layers = baseLayersRef.current;
    if (!map || !layers) return;
    if (mapStyle === 'satellite') {
      if (map.hasLayer(layers.streets)) map.removeLayer(layers.streets);
      if (!map.hasLayer(layers.satellite)) layers.satellite.addTo(map);
    } else {
      if (map.hasLayer(layers.satellite)) map.removeLayer(layers.satellite);
      if (!map.hasLayer(layers.streets)) layers.streets.addTo(map);
    }
  }, [mapStyle]);

  // Atualiza marcador do carro & auto-follow
  useEffect(() => {
    const map = mapRef.current;
    const car = carMarkerRef.current;
    if (!map || !car) return;
    car.setLatLng([lastCoord.lat, lastCoord.lon]);
    if (autoFollow) {
      map.panTo([lastCoord.lat, lastCoord.lon], { animate: true, duration: 0.25 });
    }
  }, [lastCoord, autoFollow]);

  // Recálculo instantâneo em cascata (polilinha, WGS-84 e tempos A/B/C + PCs) ao arrastar qualquer pino no mapa
  const handleDragTulipaPin = (idx: number, newLat: number, newLon: number) => {
    const fixedLat = Number(newLat.toFixed(6));
    const fixedLon = Number(newLon.toFixed(6));
    const oldT = tulipas[idx];
    if (!oldT) return;

    const updatedCoords = tulipas.map((item, i) =>
      i === idx ? { ...item, lat: fixedLat, lon: fixedLon } : { ...item }
    );

    // Recalcula distâncias WGS-84 acumuladas em cascata preservando o trecho GPS prévio quando existir
    const rebuilt: RoadbookTulipa[] = [];
    let runningKm = 0;
    for (let i = 0; i < updatedCoords.length; i++) {
      const curr = updatedCoords[i];
      if (i === 0) {
        runningKm = 0;
      } else {
        const prev = updatedCoords[i - 1];
        const origCurr = tulipas[i];
        const origPrev = tulipas[i - 1];
        const touched = i === idx || i === idx + 1;
        if (touched || officialTrack.length <= updatedCoords.length + 3) {
          const segKm =
            curr.lat && curr.lon && prev.lat && prev.lon
              ? haversineMeters(prev.lat, prev.lon, curr.lat, curr.lon) / 1000
              : Math.max(0, (origCurr?.totalKm ?? 0) - (origPrev?.totalKm ?? 0));
          runningKm += segKm;
        } else {
          // Mantém o delta exato medido pelo track GPS nos trechos não movidos
          const origSegKm = Math.max(0, (origCurr?.totalKm ?? 0) - (origPrev?.totalKm ?? 0));
          runningKm += origSegKm;
        }
      }
      rebuilt.push({
        ...curr,
        totalKm: Number(runningKm.toFixed(3)),
      });
    }

    const cascaded = calculateRoadbookIdealTimes(rebuilt, speedMode);
    setTulipas(cascaded);

    // Atualiza a polilinha da pista oficial para refletir o pino arrastado
    setOfficialTrack((prevTrack) => {
      if (prevTrack.length <= cascaded.length + 3) {
        return cascaded
          .filter((t) => t.lat && t.lon)
          .map((t) => ({
            lat: t.lat,
            lon: t.lon,
            km: t.totalKm,
            speedKmh: (t.avgSpeedKmhA ?? t.avgSpeedKmh) ?? undefined,
          }));
      }
      let bestTrackIdx = -1;
      let bestDist = 120;
      prevTrack.forEach((pt, ti) => {
        const d = haversineMeters(oldT.lat, oldT.lon, pt.lat, pt.lon);
        if (d < bestDist) {
          bestDist = d;
          bestTrackIdx = ti;
        }
      });
      if (bestTrackIdx >= 0) {
        return prevTrack.map((pt, ti) =>
          ti === bestTrackIdx ? { ...pt, lat: fixedLat, lon: fixedLon } : pt
        );
      }
      return cascaded
        .filter((t) => t.lat && t.lon)
        .map((t) => ({
          lat: t.lat,
          lon: t.lon,
          km: t.totalKm,
          speedKmh: (t.avgSpeedKmhA ?? t.avgSpeedKmh) ?? undefined,
        }));
    });

    if (cascaded.length > 0) {
      setOdoKm(cascaded[cascaded.length - 1].totalKm);
    }
    setSavedToast(
      `Ref #${cascaded[idx]?.tulipa || idx + 1} movida · Cascata recalculada (${cascaded[cascaded.length - 1]?.totalKm.toFixed(3) || '0.000'} km)!`
    );
    window.setTimeout(() => setSavedToast(''), 2000);
  };

  // Renderiza polilinha da pista oficial, pinos numerados + destaques 0.000/AFER e linha transversal vermelha dos PCs
  useEffect(() => {
    const overlay = overlayLayerRef.current;
    if (!overlay) return;
    overlay.clearLayers();

    const polyPoints: [number, number][] =
      officialTrack.length >= 2
        ? officialTrack.map((p) => [p.lat, p.lon])
        : tulipas.filter((t) => t.lat && t.lon).map((t) => [t.lat, t.lon]);

    if (polyPoints.length >= 2) {
      L.polyline(polyPoints, {
        color: '#38BDF8',
        weight: 4,
        opacity: 0.92,
      }).addTo(overlay);
    }

    // Mapeia índice da tulipa -> número do PC
    const pcNumberByIndex = new Map<number, EventCheckPoint>();
    pcs.forEach((pc) => {
      if (typeof pc.sourceTulipaIndex === 'number') {
        pcNumberByIndex.set(pc.sourceTulipaIndex, pc);
      }
    });

    // Pinos numerados (1, 2, 3...) + Linha transversal vermelha nos PCs
    tulipas.forEach((t, idx) => {
      if (!Number.isFinite(t.lat) || !Number.isFinite(t.lon) || (t.lat === 0 && t.lon === 0)) {
        return;
      }
      const pcInfo = pcNumberByIndex.get(idx);

      if (pcInfo) {
        const radius = pcInfo.radiusM > 0 ? pcInfo.radiusM : 15;
        L.circle([t.lat, t.lon], {
          radius,
          color: '#EF4444',
          weight: 1.5,
          fillColor: '#EF4444',
          fillOpacity: 0.14,
        }).addTo(overlay);

        const crossSeg = computeRoadNormalSegment(t.lat, t.lon, polyPoints, 19);
        L.polyline(crossSeg, {
          color: '#EF4444',
          weight: 5,
          opacity: 0.96,
        }).addTo(overlay);
      }

      const badgeTags: string[] = [];
      if (pcInfo) {
        badgeTags.push(
          `<span style="background:#DC2626;color:#FFFFFF;padding:1px 4px;border-radius:4px;font-size:8px;font-weight:900;border:1px solid #FFFFFF;">PC ${pcInfo.number}${t.isHiddenSecretPc ? '·SEC' : ''}</span>`
        );
      }
      if (t.resetsOdometer) {
        badgeTags.push(
          '<span style="background:#090A0D;color:#FFFFFF;padding:1px 4px;border-radius:4px;font-size:8px;font-weight:900;border:1px solid #FBBF24;">0.000</span>'
        );
      }
      if (t.isCalibrationMark) {
        badgeTags.push(
          '<span style="background:#090A0D;color:#FBBF24;padding:1px 4px;border-radius:4px;font-size:8px;font-weight:900;border:1px solid #FBBF24;">AFER</span>'
        );
      }
      const pinBg = pcInfo
        ? '#DC2626'
        : t.type === 'N'
          ? '#0EA5E9'
          : t.type === 'D'
            ? '#E5E7EB'
            : '#FBBF24';
      const pinColor = pcInfo || t.type === 'N' ? '#FFFFFF' : '#090A0D';

      const iconHtml = `
        <div style="display:flex;flex-direction:column;align-items:center;gap:2px;">
          <div style="display:flex;align-items:center;justify-content:center;min-width:24px;height:24px;padding:0 5px;border-radius:9999px;background:${pinBg};color:${pinColor};font-family:monospace;font-size:11px;font-weight:900;border:2px solid #090A0D;box-shadow:0 2px 6px rgba(0,0,0,0.7);">
            ${t.tulipa}
          </div>
          ${badgeTags.length > 0 ? `<div style="display:flex;gap:2px;white-space:nowrap;">${badgeTags.join('')}</div>` : ''}
        </div>
      `;

      const marker = L.marker([t.lat, t.lon], {
        draggable: true,
        icon: L.divIcon({
          html: iconHtml,
          className: '',
          iconSize: [72, badgeTags.length > 0 ? 40 : 26],
          iconAnchor: [36, 13],
        }),
      }).addTo(overlay);

      marker.bindPopup(
        `<div style="font-family:sans-serif;font-size:12px;">
          <strong>#${t.tulipa} · ${t.type || 'V'} ${t.section ?? 1}${pcInfo ? ` · PC ${pcInfo.number}` : ''}</strong> (${t.totalKm.toFixed(3)} km)<br/>
          <span>${t.notes || 'Sem observação'}</span><br/>
          ${pcInfo ? `<small style="color:#DC2626;font-weight:bold;">Ideal PC: ${formatIdealSingleHourCentisMs(pcInfo.idealTimeMs)}${t.isHiddenSecretPc ? ' · PC SECRETO (Oculto no Livro)' : ''}</small><br/>` : ''}
          <small>Arraste o pino na estrada para recalcular distâncias e tempos em cascata.</small>
        </div>`
      );

      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        handleDragTulipaPin(idx, pos.lat, pos.lng);
      });
    });

    if (tapMapToPlace && tappedCoord) {
      L.circleMarker([tappedCoord.lat, tappedCoord.lon], {
        radius: 9,
        color: '#F59E0B',
        weight: 3,
        fillColor: '#FEF08A',
        fillOpacity: 0.7,
      }).addTo(overlay);
    }
  }, [officialTrack, tulipas, pcs, tapMapToPlace, tappedCoord, speedMode]);

  const activeInsertCoord = tapMapToPlace && tappedCoord ? tappedCoord : lastCoord;

  const insertQuickTulipa = (
    iconKind: TulipaIconKind,
    customSvg?: CustomTulipaVectorData,
    composition?: TulipaComposition,
    overrideMeta?: {
      notes?: string;
      type?: 'V' | 'D' | 'N';
      avgSpeedKmh?: number;
      avgSpeedKmhA?: number;
      avgSpeedKmhB?: number;
      avgSpeedKmhC?: number;
      neutralSec?: number;
      neutralSecA?: number;
      neutralSecB?: number;
      neutralSecC?: number;
      tdnMs?: number | null;
      tdnMsA?: number | null;
      tdnMsB?: number | null;
      tdnMsC?: number | null;
      resetsOdometer?: boolean;
      isCalibrationMark?: boolean;
      dangerLevel?: 0 | 1 | 2 | 3;
      isPc?: boolean;
      isHiddenSecretPc?: boolean;
      pcStageName?: string;
      pcRadiusM?: number;
      pcDiscardable?: boolean;
      totalKmOverride?: number;
    }
  ) => {
    const num = tulipas.length + 1;
    const prev = tulipas[tulipas.length - 1];
    let targetKm =
      typeof overrideMeta?.totalKmOverride === 'number'
        ? Number(Math.max(prev?.totalKm ?? 0, overrideMeta.totalKmOverride).toFixed(3))
        : Number(odoKm.toFixed(3));
    if (
      typeof overrideMeta?.totalKmOverride !== 'number' &&
      tapMapToPlace &&
      tappedCoord &&
      prev &&
      !gpsRunning
    ) {
      const distKm = haversineMeters(prev.lat, prev.lon, tappedCoord.lat, tappedCoord.lon) / 1000;
      targetKm = Number((prev.totalKm + distKm).toFixed(3));
      setOdoKm(targetKm);
    } else if (typeof overrideMeta?.totalKmOverride === 'number') {
      setOdoKm(targetKm);
    }
    const interKm = prev ? Number(Math.max(0, targetKm - prev.totalKm).toFixed(3)) : targetKm;
    const idealTimeMs = computeSurveyPcIdealTimeMs(tulipas, targetKm, 'A');
    const catalogMeta = TULIPA_CATALOG.find((c) => c.kind === iconKind);
    const effectiveType: 'V' | 'D' | 'N' =
      overrideMeta?.type || (iconKind === 'neutral' ? 'N' : tType);
    const effectiveAvgA = overrideMeta?.avgSpeedKmhA ?? overrideMeta?.avgSpeedKmh ?? tAvg;
    const effectiveAvgB =
      speedMode === 'single' ? effectiveAvgA : overrideMeta?.avgSpeedKmhB ?? tAvgB;
    const effectiveAvgC =
      speedMode === 'single' ? effectiveAvgA : overrideMeta?.avgSpeedKmhC ?? tAvgC;

    const effectiveNeuA = overrideMeta?.neutralSecA ?? overrideMeta?.neutralSec ?? tNeutralSec;
    const effectiveNeuB =
      speedMode === 'single'
        ? effectiveNeuA
        : overrideMeta?.neutralSecB ?? overrideMeta?.neutralSec ?? tNeutralSecB;
    const effectiveNeuC =
      speedMode === 'single'
        ? effectiveNeuA
        : overrideMeta?.neutralSecC ?? overrideMeta?.neutralSec ?? tNeutralSecC;

    const tdnMsA =
      overrideMeta?.tdnMsA !== undefined
        ? overrideMeta.tdnMsA
        : effectiveType === 'N'
          ? Math.max(0, Math.round(effectiveNeuA * 1000))
          : effectiveType === 'D'
            ? Math.max(0, Math.round(tDispMinA * 60_000))
            : null;
    const tdnMsB =
      overrideMeta?.tdnMsB !== undefined
        ? overrideMeta.tdnMsB
        : effectiveType === 'N'
          ? Math.max(0, Math.round(effectiveNeuB * 1000))
          : effectiveType === 'D'
            ? speedMode === 'single'
              ? tdnMsA
              : Math.max(0, Math.round(tDispMinB * 60_000))
            : null;
    const tdnMsC =
      overrideMeta?.tdnMsC !== undefined
        ? overrideMeta.tdnMsC
        : effectiveType === 'N'
          ? Math.max(0, Math.round(effectiveNeuC * 1000))
          : effectiveType === 'D'
            ? speedMode === 'single'
              ? tdnMsA
              : Math.max(0, Math.round(tDispMinC * 60_000))
            : null;

    const noteFinal =
      overrideMeta?.notes?.trim() ||
      tNote.trim() ||
      (overrideMeta?.isPc
        ? overrideMeta.isHiddenSecretPc
          ? `PC Secreto ${pcs.length + 1}`
          : `PC ${pcs.length + 1}`
        : `${catalogMeta?.label || 'Referência'} #${num}`);

    const nextTulipa: RoadbookTulipa = {
      tulipa: num,
      totalKm: targetKm,
      displayKm: targetKm,
      interKm,
      lat: activeInsertCoord.lat,
      lon: activeInsertCoord.lon,
      cap: null,
      idealTimeStr: formatIdealSingleHourCentisMs(idealTimeMs),
      idealTimeMs,
      type: effectiveType,
      section: prev?.section || 1,
      speedMode,
      avgSpeedKmh: effectiveType === 'N' ? 0 : effectiveAvgA,
      avgSpeedKmhA: effectiveType === 'N' ? 0 : effectiveAvgA,
      avgSpeedKmhB: effectiveType === 'N' ? 0 : effectiveAvgB,
      avgSpeedKmhC: effectiveType === 'N' ? 0 : effectiveAvgC,
      tdnMs: tdnMsA,
      tdnMsA,
      tdnMsB,
      tdnMsC,
      resetsOdometer: overrideMeta?.resetsOdometer ?? tResetsOdo,
      isCalibrationMark: overrideMeta?.isCalibrationMark ?? tCalibrationMark,
      dangerLevel: overrideMeta?.dangerLevel ?? tDangerLevel,
      tulipaIcon: iconKind,
      customTulipaSvg: customSvg,
      tulipaComposition: composition || { baseSymbol: iconKind, stamps: [] },
      notes: noteFinal,
      isPc: Boolean(overrideMeta?.isPc),
      isHiddenSecretPc: Boolean(overrideMeta?.isPc && overrideMeta?.isHiddenSecretPc),
      pcStageName: overrideMeta?.pcStageName || availableStages[0] || DEFAULT_STAGE_FALLBACK,
      pcRadiusM: overrideMeta?.pcRadiusM || 15,
      pcDiscardable: Boolean(overrideMeta?.pcDiscardable),
    };

    setTulipas((curr) => calculateRoadbookIdealTimes([...curr, nextTulipa], speedMode));
    setOfficialTrack((curr) => [
      ...curr,
      {
        lat: activeInsertCoord.lat,
        lon: activeInsertCoord.lon,
        km: targetKm,
        speedKmh: effectiveType === 'N' ? 0 : effectiveAvgA,
      },
    ]);
    setTNote('');
    setTResetsOdo(false);
    setTCalibrationMark(false);
    setTDangerLevel(0);
    setSavedToast(
      overrideMeta?.isPc
        ? `PC ${pcs.length + 1} inserido na Ref #${num} (${targetKm.toFixed(3)} km)!`
        : `Ref #${num} inserida em ${targetKm.toFixed(3)} km!`
    );
    window.setTimeout(() => setSavedToast(''), 1800);
  };

  // Ações rápidas 1-toque da Barra de Regularidade
  const handleOneTapSpeedChange = () => {
    setTType('V');
    setShowDisplacementBar(false);
    setShowNeutralBar(false);
    setShowSpeedChangeBar((v) => !v);
  };

  const handleConfirmSpeedChangeInsert = () => {
    setTType('V');
    insertQuickTulipa('straight', undefined, undefined, {
      type: 'V',
      avgSpeedKmhA: tAvg,
      avgSpeedKmhB: tAvgB,
      avgSpeedKmhC: tAvgC,
      tdnMs: null,
      tdnMsA: null,
      tdnMsB: null,
      tdnMsC: null,
      notes:
        tNote.trim() ||
        (speedMode === 'abc'
          ? `TROCA DE MÉDIA · A${tAvg} / B${tAvgB} / C${tAvgC}`
          : `TROCA DE MÉDIA · ${tAvg} KM/H`),
    });
    setShowSpeedChangeBar(false);
  };

  const handleOneTapDisplacement = () => {
    setTType('D');
    setShowSpeedChangeBar(false);
    setShowNeutralBar(false);
    setShowDisplacementBar((v) => !v);
  };

  const handleConfirmDisplacementInsert = () => {
    setTType('D');
    const msA = Math.max(0, Math.round(tDispMinA * 60_000));
    const msB = speedMode === 'single' ? msA : Math.max(0, Math.round(tDispMinB * 60_000));
    const msC = speedMode === 'single' ? msA : Math.max(0, Math.round(tDispMinC * 60_000));
    insertQuickTulipa('straight', undefined, undefined, {
      type: 'D',
      tdnMs: msA,
      tdnMsA: msA,
      tdnMsB: msB,
      tdnMsC: msC,
      notes:
        tNote.trim() ||
        (speedMode === 'abc'
          ? `DESLOCAMENTO · ${formatTdnDurationLabel(msA)} / ${formatTdnDurationLabel(msB)} / ${formatTdnDurationLabel(msC)}`
          : `DESLOCAMENTO · ${formatTdnDurationLabel(msA)}`),
    });
    setShowDisplacementBar(false);
  };

  const handleOneTapNeutral = () => {
    setTType('N');
    setShowSpeedChangeBar(false);
    setShowDisplacementBar(false);
    setShowNeutralBar((v) => !v);
  };

  const handleConfirmNeutralInsert = () => {
    setTType('N');
    const msA = Math.max(0, Math.round(tNeutralSec * 1000));
    const msB = speedMode === 'single' ? msA : Math.max(0, Math.round(tNeutralSecB * 1000));
    const msC = speedMode === 'single' ? msA : Math.max(0, Math.round(tNeutralSecC * 1000));
    insertQuickTulipa('neutral', undefined, undefined, {
      type: 'N',
      neutralSec: tNeutralSec,
      neutralSecA: tNeutralSec,
      neutralSecB: speedMode === 'single' ? tNeutralSec : tNeutralSecB,
      neutralSecC: speedMode === 'single' ? tNeutralSec : tNeutralSecC,
      tdnMs: msA,
      tdnMsA: msA,
      tdnMsB: msB,
      tdnMsC: msC,
      notes:
        tNote.trim() ||
        (speedMode === 'abc' && (msA !== msB || msB !== msC)
          ? `NEUTRO ${formatTdnDurationLabel(msA)} / ${formatTdnDurationLabel(msB)} / ${formatTdnDurationLabel(msC)}`
          : `NEUTRO ${formatTdnDurationLabel(msA)}`),
    });
    setShowNeutralBar(false);
  };

  const handleOneTapResetOdo = () => {
    insertQuickTulipa('straight', undefined, undefined, {
      type: tType,
      resetsOdometer: true,
      notes: tNote.trim() || 'ZERAR ODÔMETRO PARCIAL (0.000)',
    });
  };

  const handleOneTapCalibrationMark = () => {
    insertQuickTulipa('straight', undefined, undefined, {
      type: tType,
      isCalibrationMark: true,
      notes: tNote.trim() || 'MARCA DE AFERIÇÃO (AFER)',
    });
  };

  const handleAddPc = () => {
    const number = pcs.length + 1;
    insertQuickTulipa('straight', undefined, undefined, {
      type: tType === 'N' ? 'V' : tType,
      notes:
        tNote.trim() ||
        (pcSecretHidden ? `PC Secreto ${number} (${pcStage})` : `PC ${number} · ${pcStage}`),
      isPc: true,
      isHiddenSecretPc: pcSecretHidden,
      pcStageName: pcStage,
      pcRadiusM: Math.max(5, Math.min(200, pcRadius)),
      pcDiscardable,
    });
    setShowPcModal(false);
    setPcSecretHidden(false);
  };

  const handleAddTeam = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTeam.carNumber.trim() || !newTeam.pilotName.trim() || !newTeam.navigatorName.trim()) {
      return;
    }
    const cleanCar = newTeam.carNumber.trim();
    const created: TeamRegistration = {
      teamId: `PS-${cleanCar.replace(/[^A-Z0-9]/gi, '').toUpperCase()}`,
      eventId: event.id,
      carNumber: cleanCar,
      category: newTeam.category,
      vehicle: newTeam.vehicle.trim() || undefined,
      pilotName: newTeam.pilotName.trim(),
      pilotEmail: newTeam.pilotEmail.trim().toLowerCase(),
      navigatorName: newTeam.navigatorName.trim(),
      navigatorEmail: newTeam.navigatorEmail.trim().toLowerCase(),
      startTime: newTeam.startTime.trim() || '09:00:00',
      registrationStatus: 'confirmed',
    };
    setTeams((curr) => [...curr, created]);
    setNewTeam((prev) => ({
      ...prev,
      carNumber: '',
      vehicle: '',
      pilotName: '',
      pilotEmail: '',
      navigatorName: '',
      navigatorEmail: '',
    }));
  };

  const buildUpdatedEvent = (): RallyEvent => {
    const syncedTulipas = calculateRoadbookIdealTimes(tulipas, speedMode);
    const totalKm =
      syncedTulipas.length > 0 ? syncedTulipas[syncedTulipas.length - 1].totalKm : odoKm;
    const roadbook: ParsedRoadbook = {
      id: event.roadbook?.id || `rb_${event.id}`,
      eventName: eventName.trim() || event.name,
      fileName: event.roadbook?.fileName || `${event.id}.nbp`,
      sourceFormat: 'SURVEY',
      speedMode,
      tulipas: syncedTulipas,
      countV: syncedTulipas.filter((t) => t.type === 'V').length,
      countD: syncedTulipas.filter((t) => t.type === 'D').length,
      countN: syncedTulipas.filter((t) => t.type === 'N').length,
      totalKm: Number(totalKm.toFixed(3)),
    };
    return {
      ...event,
      name: eventName.trim() || event.name,
      date: eventDate,
      location: eventLocation.trim() || event.location,
      createdByEmail: event.createdByEmail || creatorEmail,
      defaultSpeedMode: speedMode,
      roadbookId: roadbook.id,
      roadbook,
      officialTrack,
      pcs,
      teams,
      updatedAtIso: new Date().toISOString(),
    };
  };

  const handleExportOfficial = async (
    kind: 'roadbook' | 'startlist' | 'results' | 'pitstop'
  ) => {
    setExportingKind(kind);
    try {
      const snapshot = buildUpdatedEvent();
      if (kind === 'roadbook') {
        await exportRoadbookOfficialPdf(snapshot, { speedMode });
        setSavedToast('PDF do Livro de Bordo Oficial gerado!');
      } else if (kind === 'startlist') {
        await exportStartListOfficialPdf(snapshot);
        setSavedToast('PDF da Lista de Largada Oficial gerado!');
      } else if (kind === 'results') {
        await exportResultsOfficialPdf(snapshot, dataloggers);
        setSavedToast('PDF da Classificação Oficial gerado!');
      } else {
        await exportPitstopEventPackage(snapshot);
        setSavedToast('Pacote Digital .pitstop exportado!');
      }
      window.setTimeout(() => setSavedToast(''), 2500);
    } finally {
      setExportingKind(null);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const updated = buildUpdatedEvent();
      await onSaveEvent(updated);
      setSavedToast('Evento, mapa, planilha, PCs e duplas salvos!');
      window.setTimeout(() => setSavedToast(''), 2500);
    } finally {
      setSaving(false);
    }
  };

  const idealAtCursor = useMemo(
    () => formatIdealSingleHourCentisMs(computeSurveyPcIdealTimeMs(tulipas, odoKm)),
    [tulipas, odoKm]
  );

  const verifyTarget = isVerifyingRoadbook ? tulipas[verifyIdx] ?? null : null;
  const verifyMetrics = useMemo(() => {
    if (!verifyTarget) {
      return { odoDiffM: 0, geoDistM: null as number | null, signedDeltaM: 0, inWindow: false };
    }
    const odoDiffM = Math.round((odoKm - verifyTarget.totalKm) * 1000);
    const hasCoords = Boolean(verifyTarget.lat && verifyTarget.lon);
    const geoDistM = hasCoords
      ? Math.round(
          haversineMeters(lastCoord.lat, lastCoord.lon, verifyTarget.lat, verifyTarget.lon)
        )
      : null;

    if (odoDiffM >= -50 && odoDiffM <= 20) {
      return { odoDiffM, geoDistM, signedDeltaM: odoDiffM, inWindow: true };
    }
    if (geoDistM !== null && geoDistM <= 50) {
      const signed =
        odoKm >= verifyTarget.totalKm ? Math.min(20, geoDistM) : -Math.min(50, geoDistM);
      return { odoDiffM, geoDistM, signedDeltaM: signed, inWindow: true };
    }
    return { odoDiffM, geoDistM, signedDeltaM: odoDiffM, inWindow: false };
  }, [lastCoord.lat, lastCoord.lon, odoKm, verifyTarget]);

  const confirmVerifyTulipa = (targetIndex: number, deltaMeters: number) => {
    const target = tulipas[targetIndex];
    if (!target) return;
    const nowIso = new Date().toISOString();
    setTulipas((prev) =>
      prev.map((item, i) =>
        i === targetIndex
          ? { ...item, verifiedDeltaM: deltaMeters, verifiedAtIso: nowIso }
          : item
      )
    );
    playToneBeep(1180, 0.14, 0.28, 'triangle');
    setSavedToast(
      `Tulipa #${target.tulipa} conferida (${deltaMeters > 0 ? `+${deltaMeters}` : deltaMeters}m)`
    );
    window.setTimeout(() => setSavedToast(''), 2000);
    verifyClosestGeoMRef.current = null;
    setVerifyIdx((curr) => Math.min(Math.max(0, tulipas.length - 1), curr + 1));
  };

  useEffect(() => {
    if (!isVerifyingRoadbook || !verifyAutoLap || !gpsRunning || !verifyTarget) return;
    if (
      verifyTarget.verifiedDeltaM !== undefined &&
      verifyTarget.verifiedDeltaM !== null
    ) {
      return;
    }

    // 1) Cruzou 0m pelo odômetro dentro da janela [0..+20m]
    if (verifyMetrics.odoDiffM >= 0 && verifyMetrics.odoDiffM <= 20) {
      confirmVerifyTulipa(verifyIdx, verifyMetrics.odoDiffM);
      return;
    }

    // 2) Cruzou ponto de máxima aproximação GNSS dentro de 18m
    if (verifyMetrics.geoDistM !== null && verifyMetrics.geoDistM <= 25) {
      const prev = verifyClosestGeoMRef.current;
      if (!prev || prev.idx !== verifyIdx) {
        verifyClosestGeoMRef.current = { idx: verifyIdx, minGeoM: verifyMetrics.geoDistM };
      } else if (verifyMetrics.geoDistM < prev.minGeoM) {
        prev.minGeoM = verifyMetrics.geoDistM;
      } else if (prev.minGeoM <= 15 && verifyMetrics.geoDistM >= prev.minGeoM + 3) {
        confirmVerifyTulipa(verifyIdx, verifyMetrics.signedDeltaM);
      }
    }
  }, [gpsRunning, isVerifyingRoadbook, verifyAutoLap, verifyIdx, verifyMetrics, verifyTarget]);

  useEffect(() => {
    if (!isVerifyingRoadbook) return;
    const rowEl = verifyRowRefs.current.get(verifyIdx);
    rowEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [isVerifyingRoadbook, verifyIdx]);

  const verifiedCount = useMemo(
    () =>
      tulipas.filter(
        (t) => t.verifiedDeltaM !== undefined && t.verifiedDeltaM !== null
      ).length,
    [tulipas]
  );

  const toggleVerificationMode = () => {
    if (isVerifyingRoadbook) {
      setIsVerifyingRoadbook(false);
      verifyClosestGeoMRef.current = null;
      return;
    }
    setActiveSubTab('levantamento');
    const firstPending = tulipas.findIndex(
      (t) => t.verifiedDeltaM === undefined || t.verifiedDeltaM === null
    );
    const startIdx = firstPending >= 0 ? firstPending : 0;
    setVerifyIdx(startIdx);
    verifyClosestGeoMRef.current = null;
    setIsVerifyingRoadbook(true);
    setGpsRunning(true);
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* Cabeçalho Organizador */}
      <div className="shrink-0 px-3 py-2 bg-[var(--bg-surface)] border-b border-[var(--border-color)]">
        <div className="mx-auto w-full max-w-7xl flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="min-h-[40px] px-2.5 rounded-xl bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] flex items-center gap-1 whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Voltar
            </button>
            <div className="min-w-0">
              <div className="text-[10px] font-black uppercase tracking-wider text-amber-400">
                Levantamento de Pista · Regularidade
              </div>
              <div className="text-xs font-bold text-[var(--text-primary)] truncate">
                {eventName}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={tulipas.length === 0}
              onClick={toggleVerificationMode}
              className={`min-h-[40px] px-3 rounded-xl text-xs font-extrabold flex items-center gap-1 whitespace-nowrap border transition ${
                isVerifyingRoadbook
                  ? 'bg-amber-400 text-zinc-950 border-amber-300'
                  : 'bg-[var(--bg-elevated)] hover:border-emerald-400 text-emerald-300 border-emerald-500/40'
              } disabled:opacity-40`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {isVerifyingRoadbook ? 'Sair Conferência' : 'Conferir Planilha'}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="min-h-[40px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-extrabold text-white flex items-center gap-1 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" /> Salvar
            </button>
            <button
              type="button"
              onClick={() => onTestInCockpit(buildUpdatedEvent())}
              className="min-h-[40px] px-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-extrabold text-white flex items-center gap-1 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" /> Testar
            </button>
          </div>
        </div>
      </div>

      {savedToast && (
        <div className="shrink-0 bg-emerald-600/20 border-b border-emerald-500/40 px-3 py-1.5 text-xs font-bold text-emerald-300">
          <div className="mx-auto w-full max-w-7xl flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span className="truncate">{savedToast}</span>
          </div>
        </div>
      )}

      {/* Abas Levantamento | Duplas */}
      <div className="shrink-0 bg-[var(--bg-card)] border-b border-[var(--border-color)]">
        <div className="mx-auto w-full max-w-7xl grid grid-cols-2">
          <button
            type="button"
            onClick={() => setActiveSubTab('levantamento')}
            className={`min-h-[42px] text-xs font-black uppercase tracking-wider border-b-2 ${
              activeSubTab === 'levantamento'
                ? 'border-amber-400 text-amber-300'
                : 'border-transparent text-[var(--text-secondary)]'
            }`}
          >
            Mapa & Livro de Bordo ({tulipas.length} · {pcs.length} PCs)
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('duplas')}
            className={`min-h-[42px] text-xs font-black uppercase tracking-wider border-b-2 flex items-center justify-center gap-1.5 ${
              activeSubTab === 'duplas'
                ? 'border-amber-400 text-amber-300'
                : 'border-transparent text-[var(--text-secondary)]'
            }`}
          >
            <Users className="w-3.5 h-3.5" /> Duplas & PDFs ({teams.length})
          </button>
        </div>
      </div>

      {activeSubTab === 'levantamento' ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Toggle Mobile: Mapa | Livro de Bordo */}
          <div className="md:hidden shrink-0 grid grid-cols-2 bg-[var(--bg-surface)] border-b border-[var(--border-color)]">
            <button
              type="button"
              onClick={() => setMobilePane('map')}
              className={`min-h-[40px] text-[11px] font-black uppercase flex items-center justify-center gap-1.5 border-b-2 ${
                mobilePane === 'map'
                  ? 'border-sky-400 text-sky-400 bg-sky-500/10'
                  : 'border-transparent text-[var(--text-secondary)]'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" /> Mapa Satélite
            </button>
            <button
              type="button"
              onClick={() => setMobilePane('roadbook')}
              className={`min-h-[40px] text-[11px] font-black uppercase flex items-center justify-center gap-1.5 border-b-2 ${
                mobilePane === 'roadbook'
                  ? 'border-amber-400 text-amber-300 bg-amber-400/10'
                  : 'border-transparent text-[var(--text-secondary)]'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" /> Livro de Bordo ({tulipas.length})
            </button>
          </div>

          {/* Banner Ativo de Conferência de Planilha (-50m a +20m + AutoLap) */}
          {isVerifyingRoadbook && verifyTarget && (
            <div className="shrink-0 bg-emerald-950/85 border-b border-emerald-500/45 px-3 py-2 text-white">
              <div className="mx-auto w-full max-w-7xl flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        verifyClosestGeoMRef.current = null;
                        setVerifyIdx((i) => Math.max(0, i - 1));
                      }}
                      className="min-h-[34px] px-2 rounded-lg bg-black/40 border border-white/20 text-xs font-black"
                      title="Referência anterior"
                    >
                      ‹
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        verifyClosestGeoMRef.current = null;
                        setVerifyIdx((i) => Math.min(Math.max(0, tulipas.length - 1), i + 1));
                      }}
                      className="min-h-[34px] px-2 rounded-lg bg-black/40 border border-white/20 text-xs font-black"
                      title="Próxima referência"
                    >
                      ›
                    </button>
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-1.5 py-0.5 rounded bg-emerald-400 text-zinc-950 font-mono text-[10px] font-black uppercase">
                        Conferindo #{verifyTarget.tulipa}
                      </span>
                      <span className="font-mono text-xs font-black text-amber-300 tabular-nums">
                        KM {verifyTarget.totalKm.toFixed(3)}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-black tabular-nums ${
                          verifyMetrics.inWindow
                            ? 'bg-emerald-500 text-zinc-950 animate-pulse'
                            : 'bg-black/45 text-zinc-200 border border-white/15'
                        }`}
                      >
                        {verifyMetrics.signedDeltaM === 0
                          ? 'NO PONTO (0m)'
                          : verifyMetrics.signedDeltaM < 0
                            ? `${verifyMetrics.signedDeltaM}m (Faltam ${Math.abs(verifyMetrics.signedDeltaM)}m)`
                            : `+${verifyMetrics.signedDeltaM}m após`}
                      </span>
                    </div>
                    <div className="text-[11px] text-emerald-100/85 truncate">
                      {verifyTarget.notes || 'Sem observação'} · Conferidas: {verifiedCount}/{tulipas.length}
                      {verifyMetrics.geoDistM !== null ? ` · Dist GPS ${verifyMetrics.geoDistM}m` : ''}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      processorRef.current.setOdometerKm(verifyTarget.totalKm);
                      setOdoKm(verifyTarget.totalKm);
                      setSavedToast(`Odômetro sincronizado na #${verifyTarget.tulipa} (${verifyTarget.totalKm.toFixed(3)} km)`);
                      window.setTimeout(() => setSavedToast(''), 2000);
                    }}
                    className="min-h-[36px] px-2.5 rounded-xl bg-black/45 border border-white/20 text-[11px] font-bold text-white"
                    title="Ajustar odômetro do carro exatamente ao KM desta referência"
                  >
                    Sinc. Odo
                  </button>

                  <button
                    type="button"
                    onClick={() => setVerifyAutoLap((v) => !v)}
                    className={`min-h-[36px] px-2.5 rounded-xl text-[11px] font-black uppercase border ${
                      verifyAutoLap
                        ? 'bg-amber-400 text-zinc-950 border-amber-300'
                        : 'bg-black/45 text-zinc-200 border-white/20'
                    }`}
                  >
                    AutoLap: {verifyAutoLap ? 'ON' : 'OFF'}
                  </button>

                  <button
                    type="button"
                    onClick={() => confirmVerifyTulipa(verifyIdx, verifyMetrics.signedDeltaM)}
                    className={`min-h-[36px] px-3.5 rounded-xl text-xs font-black uppercase shadow-md ${
                      verifyMetrics.inWindow
                        ? 'bg-emerald-400 text-zinc-950 ring-2 ring-white'
                        : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                    }`}
                  >
                    Conferir ({verifyMetrics.signedDeltaM > 0 ? `+${verifyMetrics.signedDeltaM}` : verifyMetrics.signedDeltaM}m)
                  </button>

                  {verifiedCount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setTulipas((prev) =>
                          prev.map((item) => ({
                            ...item,
                            verifiedDeltaM: null,
                            verifiedAtIso: undefined,
                          }))
                        )
                      }
                      className="min-h-[36px] px-2.5 rounded-xl bg-rose-500/20 border border-rose-400/40 text-[11px] font-bold text-rose-200"
                    >
                      Limpar
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Split-Screen Principal (Mapa à Esquerda | Livro de Bordo Vivo à Direita) */}
          <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[1.15fr_0.85fr] overflow-hidden">
            {/* PAINEL ESQUERDO: Mapa Satélite Interativo */}
            <div
              className={`relative min-h-0 flex-col overflow-hidden border-r border-[var(--border-color)] ${
                mobilePane === 'map' ? 'flex' : 'hidden md:flex'
              }`}
            >
              <div ref={mapContainerRef} className="absolute inset-0 z-0 bg-[var(--bg-app)]" />

              {/* HUD Superior do Mapa */}
              <div className="relative z-10 p-2 pointer-events-none space-y-1.5">
                <div className="pointer-events-auto rounded-2xl bg-[var(--bg-surface)]/92 backdrop-blur-md border border-[var(--border-color)] px-3 py-2 shadow-xl flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <div>
                      <div className="text-[9px] font-bold uppercase text-[var(--text-secondary)]">
                        KM WGS-84 ({hzMode === 'external_10hz' ? '10Hz' : '1Hz'})
                      </div>
                      <div className="text-lg font-mono tabular-nums font-black text-[var(--text-primary)] leading-none">
                        {odoKm.toFixed(3)}{' '}
                        <span className="text-[11px] text-[var(--text-secondary)]">km</span>
                      </div>
                    </div>
                    <div className="h-6 w-px bg-[var(--border-color)]" />
                    <div>
                      <div className="text-[9px] font-bold uppercase text-[var(--text-secondary)]">
                        Vel.
                      </div>
                      <div className="text-base font-mono tabular-nums font-black text-amber-300 leading-none">
                        {Math.round(speedKmh)}{' '}
                        <span className="text-[10px] text-[var(--text-secondary)]">km/h</span>
                      </div>
                    </div>
                    <div className="hidden sm:block h-6 w-px bg-[var(--border-color)]" />
                    <div className="hidden sm:block">
                      <div className="text-[9px] font-bold uppercase text-[var(--text-secondary)]">
                        Ideal
                      </div>
                      <div className="text-xs font-mono tabular-nums font-bold text-emerald-300 leading-none">
                        {idealAtCursor}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setGpsRunning((r) => !r)}
                      className={`min-h-[36px] px-2.5 rounded-xl text-[11px] font-black uppercase flex items-center gap-1 ${
                        gpsRunning ? 'bg-amber-400 text-zinc-950' : 'bg-emerald-600 text-white'
                      }`}
                    >
                      {gpsRunning ? (
                        <Pause className="w-3.5 h-3.5" />
                      ) : (
                        <Play className="w-3.5 h-3.5" />
                      )}
                      {gpsRunning ? 'Pausar' : 'GPS'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        processorRef.current.resetAll(0);
                        setOdoKm(0);
                      }}
                      className="min-h-[36px] px-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[var(--text-primary)]"
                      title="Zerar odômetro do GPS"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setMapStyle((s) => (s === 'satellite' ? 'streets' : 'satellite'))
                      }
                      className="min-h-[36px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[11px] font-bold text-[var(--text-primary)] flex items-center gap-1"
                    >
                      <Layers className="w-3.5 h-3.5 text-sky-400" />
                      <span className="hidden sm:inline">
                        {mapStyle === 'satellite' ? 'Satélite' : 'Ruas'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => mapRef.current?.zoomIn()}
                      className="min-h-[36px] px-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[var(--text-primary)]"
                      title="Aproximar mapa"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => mapRef.current?.zoomOut()}
                      className="min-h-[36px] px-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[var(--text-primary)]"
                      title="Afastar mapa"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAutoFollow(true);
                        mapRef.current?.setView([lastCoord.lat, lastCoord.lon], 17, {
                          animate: true,
                        });
                      }}
                      className={`min-h-[36px] px-2 rounded-xl text-[11px] font-bold border ${
                        autoFollow
                          ? 'bg-sky-600 border-sky-500 text-white'
                          : 'bg-[var(--bg-elevated)] border-[var(--border-color)] text-[var(--text-secondary)]'
                      }`}
                      title="Centralizar no carro"
                    >
                      <Crosshair className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setTapMapToPlace((v) => !v)}
                  className={`pointer-events-auto min-h-[34px] px-3 rounded-xl text-[11px] font-bold border shadow-lg backdrop-blur-md flex items-center gap-1.5 max-w-full truncate ${
                    tapMapToPlace
                      ? 'bg-amber-400 text-zinc-950 border-amber-300'
                      : 'bg-[var(--bg-surface)]/90 text-[var(--text-primary)] border-[var(--border-color)]'
                  }`}
                >
                  <MapPin className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {tapMapToPlace
                      ? tappedCoord
                        ? `Marcando no mapa: ${tappedCoord.lat.toFixed(4)}, ${tappedCoord.lon.toFixed(4)}`
                        : 'Toque em qualquer ponto do mapa para inserir'
                      : 'Inserir pelo GPS · Ativar toque no mapa'}
                  </span>
                </button>
              </div>
            </div>

            {/* PAINEL DIREITO: Livro de Bordo Vivo em Tempo Real */}
            <div
              className={`min-h-0 flex-col bg-[var(--bg-app)] overflow-hidden ${
                mobilePane === 'roadbook' ? 'flex' : 'hidden md:flex'
              }`}
            >
              <div className="shrink-0 px-3 py-2 bg-[var(--bg-surface)] border-b border-[var(--border-color)] flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-amber-300">
                  <BookOpen className="w-4 h-4" />
                  <span>Livro de Bordo & PCs</span>
                </div>
                <div className="flex items-center gap-1">
                  {(
                    [
                      { id: 'all', label: `Todas (${tulipas.length})` },
                      { id: 'pcs', label: `Só PCs (${pcs.length})` },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setRoadbookFilter(tab.id)}
                      className={`px-2 py-1 rounded-lg text-[10px] font-black uppercase border ${
                        roadbookFilter === tab.id
                          ? 'bg-amber-400 text-zinc-950 border-amber-300'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-color)]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-1.5">
                {(() => {
                  const pcByIdx = new Map<number, EventCheckPoint>();
                  pcs.forEach((pc) => {
                    if (typeof pc.sourceTulipaIndex === 'number') {
                      pcByIdx.set(pc.sourceTulipaIndex, pc);
                    }
                  });
                  const visibleEntries = tulipas
                    .map((t, idx) => ({ t, idx, pc: pcByIdx.get(idx) }))
                    .filter((entry) => (roadbookFilter === 'pcs' ? Boolean(entry.pc) : true));

                  if (visibleEntries.length === 0) {
                    return (
                      <div className="p-6 text-center text-xs text-[var(--text-secondary)] rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)]">
                        {roadbookFilter === 'pcs'
                          ? 'Nenhum PC marcado ainda. Use + PC ou marque "É Posto de Controle (PC)" dentro de qualquer referência.'
                          : 'Nenhuma referência inserida. Use os botões abaixo ou toque no mapa para montar a planilha.'}
                      </div>
                    );
                  }

                  return visibleEntries.map(({ t, idx, pc }) => {
                    const interVal = t.interKm ?? 0;
                    const displayTotalVal = t.displayKm ?? t.totalKm ?? 0;
                    const spdA = Math.round(t.avgSpeedKmhA ?? t.avgSpeedKmh ?? 0);
                    const spdB = Math.round(t.avgSpeedKmhB ?? t.avgSpeedKmh ?? 0);
                    const spdC = Math.round(t.avgSpeedKmhC ?? t.avgSpeedKmh ?? 0);
                    const tdnA = getTulipaTdnMsForTier(t, 'A');
                    const tdnB = getTulipaTdnMsForTier(t, 'B');
                    const tdnC = getTulipaTdnMsForTier(t, 'C');
                    const tA = formatIdealSingleHourCentisMs(t.idealTimeMsA ?? t.idealTimeMs ?? 0);
                    const tB = formatIdealSingleHourCentisMs(t.idealTimeMsB ?? t.idealTimeMs ?? 0);
                    const tC = formatIdealSingleHourCentisMs(t.idealTimeMsC ?? t.idealTimeMs ?? 0);

                    const isVerifyTargetRow = isVerifyingRoadbook && verifyIdx === idx;
                    const hasVerified =
                      t.verifiedDeltaM !== undefined && t.verifiedDeltaM !== null;
                    const vDelta = hasVerified ? Number(t.verifiedDeltaM) : 0;

                    return (
                      <div
                        key={`${t.tulipa}-${idx}`}
                        ref={(el) => {
                          if (el) verifyRowRefs.current.set(idx, el);
                          else verifyRowRefs.current.delete(idx);
                        }}
                        onClick={() => {
                          if (isVerifyingRoadbook) {
                            verifyClosestGeoMRef.current = null;
                            setVerifyIdx(idx);
                          }
                          setAutoFollow(false);
                          mapRef.current?.setView([t.lat, t.lon], 17, { animate: true });
                        }}
                        className={`rounded-xl bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] border p-2 flex items-center gap-2.5 cursor-pointer transition ${
                          isVerifyTargetRow
                            ? 'border-emerald-400 ring-2 ring-emerald-400/70 bg-emerald-500/10'
                            : pc
                              ? 'border-rose-500/45'
                              : 'border-[var(--border-color)]'
                        }`}
                      >
                        {/* Coluna KM Parcial (topo) + KM Total Trecho (grande) + 0.000/AFER */}
                        <div className="w-16 shrink-0 flex flex-col items-center text-center border-r border-[var(--border-color)] pr-2">
                          <span className="text-[10px] font-mono tabular-nums font-bold text-[var(--text-secondary)]">
                            {interVal.toFixed(3)}
                          </span>
                          <span className="text-sm font-mono tabular-nums font-black text-[var(--text-primary)] leading-tight">
                            {displayTotalVal.toFixed(3)}
                          </span>
                          {t.resetsOdometer && (
                            <span className="mt-0.5 px-1 py-0.5 rounded bg-zinc-950 text-white border border-amber-400/60 font-mono text-[8px] font-black leading-none">
                              0.000
                            </span>
                          )}
                          {t.isCalibrationMark && (
                            <span className="mt-0.5 px-1 py-0.5 rounded bg-zinc-950 text-amber-300 border border-amber-400/60 text-[8px] font-black leading-none">
                              AFER
                            </span>
                          )}
                        </div>

                        {/* Diagrama da Tulipa */}
                        <div className="shrink-0 relative">
                          <TulipaDiagram
                            icon={inferTulipaIconFromRow(t)}
                            customSvg={t.customTulipaSvg}
                            composition={t.tulipaComposition}
                            size={46}
                          />
                          <span className="absolute -bottom-1 -right-1 px-1 rounded bg-zinc-950 text-white font-mono text-[9px] font-black border border-white/25">
                            #{t.tulipa}
                          </span>
                        </div>

                        {/* Código Sequencial, PC, Médias/Tempos & Notas */}
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1">
                            {hasVerified && (
                              <span
                                className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-black border ${
                                  Math.abs(vDelta) <= 5
                                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50'
                                    : Math.abs(vDelta) <= 15
                                      ? 'bg-amber-500/20 text-amber-300 border-amber-500/50'
                                      : 'bg-rose-500/20 text-rose-300 border-rose-500/50'
                                }`}
                              >
                                ✓ {vDelta > 0 ? `+${vDelta}` : vDelta}m
                              </span>
                            )}
                            {pc && (
                              <span className="px-1.5 py-0.5 rounded bg-red-600 text-white font-mono text-[10px] font-black">
                                PC {pc.number}
                              </span>
                            )}
                            {pc && t.isHiddenSecretPc && (
                              <span className="px-1.5 py-0.5 rounded bg-zinc-950 text-rose-300 border border-rose-500/60 text-[9px] font-black uppercase">
                                Secreto
                              </span>
                            )}
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-black ${
                                t.type === 'N'
                                  ? 'bg-sky-500/20 text-sky-300'
                                  : t.type === 'D'
                                    ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-color)]'
                                    : 'bg-amber-400/20 text-amber-300'
                              }`}
                            >
                              {t.type || 'V'} {t.section ?? 1}
                            </span>
                            {t.type === 'N' ? (
                              <span className="text-[10px] font-mono font-bold text-sky-300">
                                {speedMode === 'abc' &&
                                (tdnA !== tdnB || tdnB !== tdnC)
                                  ? `${formatTdnDurationLabel(tdnA)}/${formatTdnDurationLabel(tdnB)}/${formatTdnDurationLabel(tdnC)}`
                                  : formatTdnDurationLabel(tdnA)}
                              </span>
                            ) : t.type === 'D' ? (
                              <span className="text-[10px] font-mono font-bold text-sky-300">
                                {tdnA && tdnA > 0
                                  ? speedMode === 'abc'
                                    ? `${formatTdnDurationLabel(tdnA)}/${formatTdnDurationLabel(tdnB)}/${formatTdnDurationLabel(tdnC)}`
                                    : formatTdnDurationLabel(tdnA)
                                  : speedMode === 'abc'
                                    ? `${spdA}/${spdB}/${spdC} km/h`
                                    : `${spdA} km/h`}
                              </span>
                            ) : speedMode === 'abc' ? (
                              <span className="text-[10px] font-mono font-bold text-[var(--text-secondary)]">
                                {spdA}/{spdB}/{spdC} km/h
                              </span>
                            ) : (
                              <span className="text-[10px] font-mono font-bold text-[var(--text-secondary)]">
                                {spdA} km/h
                              </span>
                            )}
                            {(t.dangerLevel || 0) > 0 && (
                              <DangerSkullsBadge level={t.dangerLevel} size={12} />
                            )}
                          </div>
                          <div className="text-[11px] font-semibold text-[var(--text-primary)] line-clamp-2 leading-snug">
                            {t.notes}
                          </div>
                          <div className="text-[9px] font-mono tabular-nums text-emerald-300/90 truncate">
                            {speedMode === 'abc' ? `A ${tA} · B ${tB} · C ${tC}` : `Tempo ${tA}`}
                          </div>
                          {pc && (
                            <div className="text-[10px] font-mono text-rose-300">
                              Ideal PC: {formatIdealSingleHourCentisMs(pc.idealTimeMs)} · {pc.stageName} · Raio {pc.radiusM}m
                            </div>
                          )}
                        </div>

                        {/* Ações Diretas: Editar / Excluir */}
                        <div
                          className="flex flex-col gap-1 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setEditingTulipaIdx(idx);
                              setShowComposerModal(true);
                            }}
                            className="p-1.5 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-300"
                            title="Editar referência / PC"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setTulipas((curr) =>
                                calculateRoadbookIdealTimes(
                                  curr.filter((_, i) => i !== idx),
                                  speedMode
                                )
                              )
                            }
                            className="p-1.5 rounded-lg bg-rose-500/15 border border-rose-500/35 text-rose-400"
                            title="Excluir referência"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
            </div>
          </div>

          {/* BARRA INFERIOR DE AÇÕES 1-TOQUE DE REGULARIDADE */}
          <div className="shrink-0 bg-[var(--bg-surface)] border-t border-[var(--border-color)] p-2 space-y-1.5">
            {/* Popover Inline de Troca de Média (V) */}
            {showSpeedChangeBar && (
              <div className="mx-auto max-w-5xl rounded-xl bg-[var(--bg-card)] border border-amber-400/50 p-2.5 flex flex-wrap items-end gap-2">
                <div>
                  <label className="text-[9px] font-bold uppercase text-amber-300 block">
                    {speedMode === 'abc' ? 'Média A' : 'PMM km/h'}
                  </label>
                  <input
                    type="number"
                    value={tAvg}
                    onChange={(e) => setTAvg(Number(e.target.value) || 0)}
                    className="w-20 min-h-[36px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono font-bold text-[var(--text-primary)]"
                  />
                </div>
                {speedMode === 'abc' && (
                  <>
                    <div>
                      <label className="text-[9px] font-bold uppercase text-sky-300 block">
                        Média B
                      </label>
                      <input
                        type="number"
                        value={tAvgB}
                        onChange={(e) => setTAvgB(Number(e.target.value) || 0)}
                        className="w-20 min-h-[36px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono font-bold text-[var(--text-primary)]"
                      />
                    </div>
                    <div>
                      <label className="text-[9px] font-bold uppercase text-emerald-300 block">
                        Média C
                      </label>
                      <input
                        type="number"
                        value={tAvgC}
                        onChange={(e) => setTAvgC(Number(e.target.value) || 0)}
                        className="w-20 min-h-[36px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono font-bold text-[var(--text-primary)]"
                      />
                    </div>
                  </>
                )}
                <button
                  type="button"
                  onClick={handleConfirmSpeedChangeInsert}
                  className="min-h-[36px] px-3 rounded-lg bg-amber-400 text-zinc-950 text-xs font-black uppercase"
                >
                  Inserir Troca (V)
                </button>
                <button
                  type="button"
                  onClick={() => setShowSpeedChangeBar(false)}
                  className="min-h-[36px] px-2.5 rounded-lg bg-[var(--bg-elevated)] text-xs font-bold text-[var(--text-secondary)]"
                >
                  Fechar
                </button>
              </div>
            )}

            {/* Popover Inline de Deslocamento (D) */}
            {showDisplacementBar && (
              <div className="mx-auto max-w-5xl rounded-xl bg-[var(--bg-card)] border border-sky-400/50 p-2.5 flex flex-wrap items-end gap-2">
                <div>
                  <label className="text-[9px] font-bold uppercase text-amber-300 block">
                    {speedMode === 'abc' ? 'Desloc. A (min)' : 'Tempo Fixo (min)'}
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min={0}
                    value={tDispMinA}
                    onChange={(e) => setTDispMinA(Math.max(0, Number(e.target.value) || 0))}
                    className="w-24 min-h-[36px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono font-bold text-[var(--text-primary)]"
                  />
                </div>
                {speedMode === 'abc' && (
                  <>
                    <div>
                      <label className="text-[9px] font-bold uppercase text-sky-300 block">
                        Desloc. B (min)
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min={0}
                        value={tDispMinB}
                        onChange={(e) => setTDispMinB(Math.max(0, Number(e.target.value) || 0))}
                        className="w-24 min-h-[36px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono font-bold text-[var(--text-primary)]"
                      />
                    </div>
                    <div>
                      <label className="text-[9px] font-bold uppercase text-emerald-300 block">
                        Desloc. C (min)
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min={0}
                        value={tDispMinC}
                        onChange={(e) => setTDispMinC(Math.max(0, Number(e.target.value) || 0))}
                        className="w-24 min-h-[36px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono font-bold text-[var(--text-primary)]"
                      />
                    </div>
                  </>
                )}
                <button
                  type="button"
                  onClick={handleConfirmDisplacementInsert}
                  className="min-h-[36px] px-3 rounded-lg bg-sky-500 text-white text-xs font-black uppercase"
                >
                  Inserir Desloc. (D)
                </button>
                <button
                  type="button"
                  onClick={() => setShowDisplacementBar(false)}
                  className="min-h-[36px] px-2.5 rounded-lg bg-[var(--bg-elevated)] text-xs font-bold text-[var(--text-secondary)]"
                >
                  Fechar
                </button>
              </div>
            )}

            {/* Popover Inline de Neutro (N) */}
            {showNeutralBar && (
              <div className="mx-auto max-w-5xl rounded-xl bg-[var(--bg-card)] border border-sky-400/50 p-2.5 flex flex-wrap items-end gap-2">
                <div>
                  <label className="text-[9px] font-bold uppercase text-amber-300 block">
                    {speedMode === 'abc' ? 'Neutro A (seg)' : 'Neutro (seg)'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={tNeutralSec}
                    onChange={(e) => setTNeutralSec(Math.max(0, Number(e.target.value) || 0))}
                    className="w-24 min-h-[36px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono font-bold text-[var(--text-primary)]"
                  />
                </div>
                {speedMode === 'abc' && (
                  <>
                    <div>
                      <label className="text-[9px] font-bold uppercase text-sky-300 block">
                        Neutro B (seg)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={tNeutralSecB}
                        onChange={(e) => setTNeutralSecB(Math.max(0, Number(e.target.value) || 0))}
                        className="w-24 min-h-[36px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono font-bold text-[var(--text-primary)]"
                      />
                    </div>
                    <div>
                      <label className="text-[9px] font-bold uppercase text-emerald-300 block">
                        Neutro C (seg)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={tNeutralSecC}
                        onChange={(e) => setTNeutralSecC(Math.max(0, Number(e.target.value) || 0))}
                        className="w-24 min-h-[36px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono font-bold text-[var(--text-primary)]"
                      />
                    </div>
                  </>
                )}
                <button
                  type="button"
                  onClick={handleConfirmNeutralInsert}
                  className="min-h-[36px] px-3 rounded-lg bg-sky-500 text-white text-xs font-black uppercase"
                >
                  Inserir Neutro (N)
                </button>
                <button
                  type="button"
                  onClick={() => setShowNeutralBar(false)}
                  className="min-h-[36px] px-2.5 rounded-lg bg-[var(--bg-elevated)] text-xs font-bold text-[var(--text-secondary)]"
                >
                  Fechar
                </button>
              </div>
            )}

            {/* Painel Expandido PMM / Obs */}
            {showQuickOptions && (
              <div className="mx-auto max-w-5xl rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-black uppercase text-amber-300">
                    Configurações da Próxima Referência
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setSpeedMode('abc')}
                      className={`px-2 py-1 rounded-lg text-[10px] font-black border ${
                        speedMode === 'abc'
                          ? 'bg-amber-400 text-zinc-950 border-amber-300'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-color)]'
                      }`}
                    >
                      Médias A / B / C
                    </button>
                    <button
                      type="button"
                      onClick={() => setSpeedMode('single')}
                      className={`px-2 py-1 rounded-lg text-[10px] font-black border ${
                        speedMode === 'single'
                          ? 'bg-amber-400 text-zinc-950 border-amber-300'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-color)]'
                      }`}
                    >
                      Média Única
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-5 gap-1.5">
                  <div className="sm:col-span-3">
                    <label className="text-[9px] font-bold uppercase text-[var(--text-secondary)] block">
                      Observação
                    </label>
                    <input
                      type="text"
                      placeholder="Ex: INÍCIO 1ª PROVA | Ponte estreita após mata-burro..."
                      value={tNote}
                      onChange={(e) => setTNote(e.target.value)}
                      className="w-full min-h-[34px] px-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                    />
                  </div>
                  <div className="sm:col-span-2 flex items-end gap-1">
                    {([0, 1, 2, 3] as const).map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setTDangerLevel(lvl)}
                        className={`flex-1 min-h-[34px] rounded-lg text-[10px] font-black border ${
                          tDangerLevel === lvl
                            ? lvl === 0
                              ? 'bg-[var(--bg-elevated)] border-amber-400 text-[var(--text-primary)]'
                              : 'bg-rose-600 border-rose-400 text-white'
                            : 'bg-[var(--bg-elevated)] border-[var(--border-color)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {lvl === 0 ? 'S/ Perigo' : '☠'.repeat(lvl)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Botões Principais 1-Toque */}
            <div className="mx-auto max-w-7xl flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => {
                  setEditingTulipaIdx(null);
                  setShowComposerModal(true);
                }}
                className="shrink-0 min-h-[42px] px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-black uppercase flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" /> + Tulipa
              </button>

              <button
                type="button"
                onClick={handleOneTapSpeedChange}
                className={`shrink-0 min-h-[42px] px-3 rounded-xl text-xs font-black uppercase flex items-center gap-1 border whitespace-nowrap ${
                  showSpeedChangeBar
                    ? 'bg-amber-500/25 border-amber-400 text-amber-300'
                    : 'bg-[var(--bg-card)] border-[var(--border-strong)] text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                }`}
              >
                <Gauge className="w-3.5 h-3.5 text-amber-400" /> + Troca de Média (V)
              </button>

              <button
                type="button"
                onClick={handleOneTapDisplacement}
                className={`shrink-0 min-h-[42px] px-3 rounded-xl text-xs font-black uppercase flex items-center gap-1 border whitespace-nowrap ${
                  showDisplacementBar
                    ? 'bg-sky-500/25 border-sky-400 text-sky-300'
                    : 'bg-[var(--bg-card)] border-[var(--border-strong)] text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                }`}
              >
                <Compass className="w-3.5 h-3.5 text-sky-300" /> + Deslocamento (D)
              </button>

              <button
                type="button"
                onClick={handleOneTapNeutral}
                className={`shrink-0 min-h-[42px] px-3 rounded-xl text-xs font-black uppercase flex items-center gap-1 border whitespace-nowrap ${
                  showNeutralBar
                    ? 'bg-sky-500/35 border-sky-400 text-white'
                    : 'bg-sky-500/15 hover:bg-sky-500/25 border-sky-400/40 text-sky-300'
                }`}
              >
                <Timer className="w-3.5 h-3.5" /> + Neutro (N)
              </button>

              <button
                type="button"
                onClick={handleOneTapResetOdo}
                className="shrink-0 min-h-[42px] px-3 rounded-xl bg-zinc-950 hover:opacity-90 border border-zinc-500 text-xs font-mono font-black text-white flex items-center gap-1 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5 text-amber-300" /> Zerar (0.000)
              </button>

              <button
                type="button"
                onClick={handleOneTapCalibrationMark}
                className="shrink-0 min-h-[42px] px-3 rounded-xl bg-zinc-950 hover:opacity-90 border border-amber-400/70 text-xs font-black text-amber-300 whitespace-nowrap"
              >
                Aferição (AFER)
              </button>

              <button
                type="button"
                onClick={() => setShowPcModal(true)}
                className="shrink-0 min-h-[42px] px-3.5 rounded-xl bg-[#E10600] hover:bg-[#FF1A14] text-xs font-black uppercase text-white flex items-center gap-1 whitespace-nowrap"
              >
                <Flag className="w-3.5 h-3.5" /> + PC
              </button>

              <button
                type="button"
                onClick={() => setShowQuickOptions((v) => !v)}
                className={`shrink-0 min-h-[42px] px-2.5 rounded-xl text-xs font-bold border flex items-center gap-1 whitespace-nowrap ${
                  showQuickOptions
                    ? 'bg-amber-400 text-zinc-950 border-amber-300'
                    : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-color)]'
                }`}
                title="Opções de Neutro, Perigo e Observação"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Faixa Rápida de Setas 1-Toque */}
            <div className="mx-auto max-w-7xl flex items-center gap-1.5 overflow-x-auto">
              {QUICK_SURVEY_TULIPAS.map((kind) => {
                const meta = TULIPA_CATALOG.find((c) => c.kind === kind);
                return (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => insertQuickTulipa(kind)}
                    className="shrink-0 flex items-center gap-1.5 rounded-xl bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] border border-[var(--border-color)] px-2 py-1 active:scale-95 transition"
                  >
                    <TulipaDiagram icon={kind} size={24} />
                    <span className="text-[10px] font-bold text-[var(--text-primary)] whitespace-nowrap">
                      {meta?.shortLabel || kind}
                    </span>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setShowIconPicker(true)}
                className="shrink-0 min-h-[34px] px-2.5 rounded-xl bg-sky-600/20 border border-sky-500/40 text-sky-400 text-[10px] font-black uppercase whitespace-nowrap"
              >
                + Todas Vias
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* Aba Gestão de Duplas Inscritas por E-mail + Metadados + PDFs */
        <div className="flex-1 overflow-y-auto p-3 sm:p-4">
          <div className="mx-auto w-full max-w-5xl space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-3 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)]">
              <div>
                <label className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                  Nome do Evento
                </label>
                <input
                  type="text"
                  value={eventName}
                  onChange={(e) => setEventName(e.target.value)}
                  className="w-full min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                  Data do Evento
                </label>
                <input
                  type="date"
                  value={eventDate}
                  onChange={(e) => setEventDate(e.target.value)}
                  className="w-full min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                  Local / Cidade
                </label>
                <input
                  type="text"
                  value={eventLocation}
                  onChange={(e) => setEventLocation(e.target.value)}
                  placeholder="Ex: Erechim / RS"
                  className="w-full min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                />
              </div>
            </div>

            <div className="p-3 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-2">
              <div className="text-xs font-black uppercase tracking-wider text-emerald-300">
                Exportar Documentos & Arquivos da Prova
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <button
                  type="button"
                  disabled={exportingKind === 'roadbook'}
                  onClick={() => void handleExportOfficial('roadbook')}
                  className="min-h-[40px] px-2.5 rounded-xl bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-color)] text-[11px] font-extrabold text-amber-300 flex items-center justify-center gap-1.5"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                  <span>PDF Livro de Bordo</span>
                </button>
                <button
                  type="button"
                  disabled={exportingKind === 'startlist'}
                  onClick={() => void handleExportOfficial('startlist')}
                  className="min-h-[40px] px-2.5 rounded-xl bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-color)] text-[11px] font-extrabold text-[var(--text-primary)] flex items-center justify-center gap-1.5"
                >
                  <Users className="w-3.5 h-3.5 shrink-0 text-sky-400" />
                  <span>PDF Lista de Largada</span>
                </button>
                <button
                  type="button"
                  disabled={exportingKind === 'results'}
                  onClick={() => void handleExportOfficial('results')}
                  className="min-h-[40px] px-2.5 rounded-xl bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-color)] text-[11px] font-extrabold text-[var(--text-primary)] flex items-center justify-center gap-1.5"
                >
                  <FileText className="w-3.5 h-3.5 shrink-0 text-rose-400" />
                  <span>PDF Resultados</span>
                </button>
                <button
                  type="button"
                  disabled={exportingKind === 'pitstop'}
                  onClick={() => void handleExportOfficial('pitstop')}
                  className="min-h-[40px] px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-[11px] font-black text-white flex items-center justify-center gap-1.5"
                >
                  <Package className="w-3.5 h-3.5 shrink-0" />
                  <span>Exportar .pitstop</span>
                </button>
              </div>
            </div>

            <form
              onSubmit={handleAddTeam}
              className="p-3 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-2"
            >
              <div className="text-xs font-black uppercase text-amber-300">
                + Cadastrar Dupla (Vínculo por E-mail)
              </div>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="text"
                  placeholder="Nº Carro"
                  value={newTeam.carNumber}
                  onChange={(e) => setNewTeam({ ...newTeam, carNumber: e.target.value })}
                  className="min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                />
                <select
                  value={newTeam.category}
                  onChange={(e) =>
                    setNewTeam({ ...newTeam, category: e.target.value as RallyCategory })
                  }
                  className="min-h-[38px] px-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                >
                  {eventCategories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="Largada HH:MM:SS"
                  value={newTeam.startTime}
                  onChange={(e) => setNewTeam({ ...newTeam, startTime: e.target.value })}
                  className="min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono text-[var(--text-primary)]"
                />
              </div>
              <input
                type="text"
                placeholder="Veículo (ex: Troller T4 3.2)"
                value={newTeam.vehicle}
                onChange={(e) => setNewTeam({ ...newTeam, vehicle: e.target.value })}
                className="w-full min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Nome Piloto(a)"
                  value={newTeam.pilotName}
                  onChange={(e) => setNewTeam({ ...newTeam, pilotName: e.target.value })}
                  className="min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                />
                <input
                  type="email"
                  placeholder="E-mail Piloto(a)"
                  value={newTeam.pilotEmail}
                  onChange={(e) => setNewTeam({ ...newTeam, pilotEmail: e.target.value })}
                  className="min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                />
                <input
                  type="text"
                  placeholder="Nome Navegador(a)"
                  value={newTeam.navigatorName}
                  onChange={(e) => setNewTeam({ ...newTeam, navigatorName: e.target.value })}
                  className="min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                />
                <input
                  type="email"
                  placeholder="E-mail Navegador(a)"
                  value={newTeam.navigatorEmail}
                  onChange={(e) => setNewTeam({ ...newTeam, navigatorEmail: e.target.value })}
                  className="min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                />
              </div>
              <button
                type="submit"
                className="w-full min-h-[40px] rounded-xl bg-amber-400 text-zinc-950 text-xs font-black uppercase"
              >
                Adicionar Dupla ao Evento
              </button>
            </form>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
              {teams.map((t) => (
                <div
                  key={t.teamId}
                  className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-black text-[var(--text-primary)]">
                      Nº {t.carNumber} · {t.category} · Largada {t.startTime}
                      {t.vehicle ? ` · ${t.vehicle}` : ''}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)] truncate">
                      Piloto: {t.pilotName} ({t.pilotEmail || 'sem e-mail'})
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)] truncate">
                      Nav: {t.navigatorName} ({t.navigatorEmail || 'sem e-mail'})
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTeams((curr) => curr.filter((x) => x.teamId !== t.teamId))}
                    className="p-2 text-rose-400 hover:text-rose-300 shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Biblioteca Completa de Vias Base */}
      <TulipaIconPickerModal
        open={showIconPicker}
        onSelect={(kind) => {
          setShowIconPicker(false);
          insertQuickTulipa(kind);
        }}
        onOpenCustomDraw={() => {
          setShowIconPicker(false);
          setEditingTulipaIdx(null);
          setShowComposerModal(true);
        }}
        onClose={() => setShowIconPicker(false)}
      />

      {/* Compositor Interativo de Tulipas CBA */}
      <TulipaComposerModal
        open={showComposerModal}
        speedMode={speedMode}
        title={
          editingTulipaIdx !== null && tulipas[editingTulipaIdx]
            ? `Editar Tulipa #${tulipas[editingTulipaIdx].tulipa}`
            : `Compor Nova Tulipa #${tulipas.length + 1}`
        }
        initialComposition={
          editingTulipaIdx !== null ? tulipas[editingTulipaIdx]?.tulipaComposition : undefined
        }
        initialIcon={
          editingTulipaIdx !== null
            ? inferTulipaIconFromRow(tulipas[editingTulipaIdx])
            : 'straight'
        }
        initialCustomSvg={
          editingTulipaIdx !== null ? tulipas[editingTulipaIdx]?.customTulipaSvg : undefined
        }
        initialNotes={
          editingTulipaIdx !== null ? tulipas[editingTulipaIdx]?.notes || '' : tNote
        }
        initialType={
          editingTulipaIdx !== null ? tulipas[editingTulipaIdx]?.type || 'V' : tType
        }
        initialAvgSpeedKmh={
          editingTulipaIdx !== null ? tulipas[editingTulipaIdx]?.avgSpeedKmh ?? tAvg : tAvg
        }
        initialAvgSpeedKmhA={
          editingTulipaIdx !== null
            ? tulipas[editingTulipaIdx]?.avgSpeedKmhA ??
              tulipas[editingTulipaIdx]?.avgSpeedKmh ??
              tAvg
            : tAvg
        }
        initialAvgSpeedKmhB={
          editingTulipaIdx !== null ? tulipas[editingTulipaIdx]?.avgSpeedKmhB ?? tAvgB : tAvgB
        }
        initialAvgSpeedKmhC={
          editingTulipaIdx !== null ? tulipas[editingTulipaIdx]?.avgSpeedKmhC ?? tAvgC : tAvgC
        }
        initialNeutralSec={
          editingTulipaIdx !== null && tulipas[editingTulipaIdx]?.type === 'N'
            ? Math.round((getTulipaTdnMsForTier(tulipas[editingTulipaIdx], 'A') ?? 60_000) / 1000)
            : tNeutralSec
        }
        initialNeutralSecA={
          editingTulipaIdx !== null && tulipas[editingTulipaIdx]?.type === 'N'
            ? Math.round((getTulipaTdnMsForTier(tulipas[editingTulipaIdx], 'A') ?? 60_000) / 1000)
            : tNeutralSec
        }
        initialNeutralSecB={
          editingTulipaIdx !== null && tulipas[editingTulipaIdx]?.type === 'N'
            ? Math.round((getTulipaTdnMsForTier(tulipas[editingTulipaIdx], 'B') ?? 60_000) / 1000)
            : tNeutralSecB
        }
        initialNeutralSecC={
          editingTulipaIdx !== null && tulipas[editingTulipaIdx]?.type === 'N'
            ? Math.round((getTulipaTdnMsForTier(tulipas[editingTulipaIdx], 'C') ?? 60_000) / 1000)
            : tNeutralSecC
        }
        initialDispMinA={
          editingTulipaIdx !== null && tulipas[editingTulipaIdx]?.type === 'D'
            ? Number((((getTulipaTdnMsForTier(tulipas[editingTulipaIdx], 'A') ?? 600_000) / 60_000)).toFixed(2))
            : tDispMinA
        }
        initialDispMinB={
          editingTulipaIdx !== null && tulipas[editingTulipaIdx]?.type === 'D'
            ? Number((((getTulipaTdnMsForTier(tulipas[editingTulipaIdx], 'B') ?? 600_000) / 60_000)).toFixed(2))
            : tDispMinB
        }
        initialDispMinC={
          editingTulipaIdx !== null && tulipas[editingTulipaIdx]?.type === 'D'
            ? Number((((getTulipaTdnMsForTier(tulipas[editingTulipaIdx], 'C') ?? 600_000) / 60_000)).toFixed(2))
            : tDispMinC
        }
        initialResetsOdometer={
          editingTulipaIdx !== null
            ? Boolean(tulipas[editingTulipaIdx]?.resetsOdometer)
            : tResetsOdo
        }
        initialIsCalibrationMark={
          editingTulipaIdx !== null
            ? Boolean(tulipas[editingTulipaIdx]?.isCalibrationMark)
            : tCalibrationMark
        }
        initialDangerLevel={
          editingTulipaIdx !== null ? tulipas[editingTulipaIdx]?.dangerLevel ?? 0 : tDangerLevel
        }
        initialIsPc={
          editingTulipaIdx !== null ? Boolean(tulipas[editingTulipaIdx]?.isPc) : false
        }
        initialIsHiddenSecretPc={
          editingTulipaIdx !== null ? Boolean(tulipas[editingTulipaIdx]?.isHiddenSecretPc) : false
        }
        initialPcStageName={
          editingTulipaIdx !== null
            ? tulipas[editingTulipaIdx]?.pcStageName || availableStages[0] || DEFAULT_STAGE_FALLBACK
            : availableStages[0] || DEFAULT_STAGE_FALLBACK
        }
        initialPcRadiusM={
          editingTulipaIdx !== null ? tulipas[editingTulipaIdx]?.pcRadiusM || 15 : 15
        }
        enableDistanceEdit
        prevTotalKm={
          editingTulipaIdx !== null
            ? editingTulipaIdx > 0
              ? tulipas[editingTulipaIdx - 1]?.totalKm ?? 0
              : 0
            : tulipas.length > 0
              ? tulipas[tulipas.length - 1].totalKm
              : 0
        }
        initialTotalKm={
          editingTulipaIdx !== null
            ? tulipas[editingTulipaIdx]?.totalKm ?? 0
            : Number(odoKm.toFixed(3))
        }
        initialInterKm={
          editingTulipaIdx !== null
            ? editingTulipaIdx > 0
              ? Number(
                  Math.max(
                    0,
                    (tulipas[editingTulipaIdx]?.totalKm ?? 0) -
                      (tulipas[editingTulipaIdx - 1]?.totalKm ?? 0)
                  ).toFixed(3)
                )
              : tulipas[editingTulipaIdx]?.totalKm ?? 0
            : tulipas.length > 0
              ? Number(Math.max(0, odoKm - tulipas[tulipas.length - 1].totalKm).toFixed(3))
              : Number(odoKm.toFixed(3))
        }
        availableStages={availableStages}
        onSave={(res) => {
          if (editingTulipaIdx !== null && tulipas[editingTulipaIdx]) {
            const targetIdx = editingTulipaIdx;
            const prevRowKm = targetIdx > 0 ? tulipas[targetIdx - 1]?.totalKm ?? 0 : 0;
            const oldTotalKm = tulipas[targetIdx].totalKm;
            const nextTotalKm =
              typeof res.totalKm === 'number'
                ? Number(Math.max(prevRowKm, res.totalKm).toFixed(3))
                : oldTotalKm;
            const deltaKm = Number((nextTotalKm - oldTotalKm).toFixed(3));

            setTulipas((curr) => {
              const updatedList = curr.map((item, i) => {
                if (i === targetIdx) {
                  return {
                    ...item,
                    tulipaIcon: res.tulipaIcon,
                    customTulipaSvg: res.customTulipaSvg,
                    tulipaComposition: res.tulipaComposition,
                    type: res.type,
                    speedMode,
                    totalKm: nextTotalKm,
                    interKm: Number(Math.max(0, nextTotalKm - prevRowKm).toFixed(3)),
                    avgSpeedKmh: res.type === 'N' ? 0 : res.avgSpeedKmh,
                    avgSpeedKmhA: res.type === 'N' ? 0 : res.avgSpeedKmhA,
                    avgSpeedKmhB: res.type === 'N' ? 0 : res.avgSpeedKmhB,
                    avgSpeedKmhC: res.type === 'N' ? 0 : res.avgSpeedKmhC,
                    tdnMs: res.tdnMs,
                    tdnMsA: res.tdnMsA,
                    tdnMsB: res.tdnMsB,
                    tdnMsC: res.tdnMsC,
                    resetsOdometer: res.resetsOdometer,
                    resetOdometer: res.resetsOdometer,
                    isCalibrationMark: res.isCalibrationMark,
                    dangerLevel: res.dangerLevel,
                    isPc: res.isPc,
                    isHiddenSecretPc: res.isPc ? res.isHiddenSecretPc : false,
                    pcStageName: res.pcStageName,
                    pcRadiusM: res.pcRadiusM,
                    notes: res.notes || item.notes,
                  };
                }
                if (i > targetIdx && deltaKm !== 0) {
                  const shifted = Number(Math.max(prevRowKm, item.totalKm + deltaKm).toFixed(3));
                  return {
                    ...item,
                    totalKm: shifted,
                  };
                }
                return item;
              });
              const cascaded = calculateRoadbookIdealTimes(updatedList, speedMode);
              if (deltaKm !== 0 && cascaded.length > 0) {
                setOdoKm(cascaded[cascaded.length - 1].totalKm);
              }
              return cascaded;
            });
            setSavedToast(`Tulipa #${tulipas[targetIdx].tulipa} atualizada!`);
            window.setTimeout(() => setSavedToast(''), 1800);
          } else {
            insertQuickTulipa(res.tulipaIcon, res.customTulipaSvg, res.tulipaComposition, {
              notes: res.notes,
              type: res.type,
              avgSpeedKmh: res.avgSpeedKmh,
              avgSpeedKmhA: res.avgSpeedKmhA,
              avgSpeedKmhB: res.avgSpeedKmhB,
              avgSpeedKmhC: res.avgSpeedKmhC,
              neutralSec: res.neutralSec,
              neutralSecA: res.neutralSecA,
              neutralSecB: res.neutralSecB,
              neutralSecC: res.neutralSecC,
              tdnMs: res.tdnMs,
              tdnMsA: res.tdnMsA,
              tdnMsB: res.tdnMsB,
              tdnMsC: res.tdnMsC,
              resetsOdometer: res.resetsOdometer,
              isCalibrationMark: res.isCalibrationMark,
              dangerLevel: res.dangerLevel,
              isPc: res.isPc,
              isHiddenSecretPc: res.isHiddenSecretPc,
              pcStageName: res.pcStageName,
              pcRadiusM: res.pcRadiusM,
              totalKmOverride: res.totalKm,
            });
          }
          setShowComposerModal(false);
          setEditingTulipaIdx(null);
        }}
        onClose={() => {
          setShowComposerModal(false);
          setEditingTulipaIdx(null);
        }}
      />

      {/* Modal + PC Unificado */}
      {showPcModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
          <div className="w-full max-w-sm max-h-[92dvh] flex flex-col overflow-hidden bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-strong)] rounded-t-2xl sm:rounded-2xl shadow-2xl">
            <div className="shrink-0 flex items-center justify-between px-4 py-3 border-b border-[var(--border-color)]">
              <h4 className="text-sm font-black uppercase text-[var(--text-primary)] flex items-center gap-1.5">
                <MapPin className="w-4 h-4 text-rose-400" /> Marcar PC {pcs.length + 1} na Planilha
              </h4>
              <button
                type="button"
                onClick={() => setShowPcModal(false)}
                className="p-2 text-[var(--text-secondary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
              <div className="text-xs font-mono text-amber-300 bg-[var(--bg-card)] p-2.5 rounded-xl border border-[var(--border-color)]">
                KM: {odoKm.toFixed(3)} · Tempo Ideal: {idealAtCursor}
                <div className="text-[10px] text-[var(--text-secondary)] mt-0.5">
                  Coord: {activeInsertCoord.lat.toFixed(5)}, {activeInsertCoord.lon.toFixed(5)}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                    Etapa
                  </label>
                  <select
                    value={pcStage}
                    onChange={(e) => setPcStage(e.target.value)}
                    className="w-full min-h-[44px] px-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                  >
                    {availableStages.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                    Raio (metros)
                  </label>
                  <input
                    type="number"
                    value={pcRadius}
                    onChange={(e) => setPcRadius(Number(e.target.value) || 15)}
                    className="w-full min-h-[44px] px-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono text-[var(--text-primary)]"
                  />
                </div>
              </div>

              <label className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] cursor-pointer">
                <span>Ocultar no Livro Impresso e Digital (PC Secreto)</span>
                <input
                  type="checkbox"
                  checked={pcSecretHidden}
                  onChange={(e) => setPcSecretHidden(e.target.checked)}
                  className="w-4 h-4 accent-red-500 shrink-0"
                />
              </label>

              <label className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] cursor-pointer">
                <span>PC descartável</span>
                <input
                  type="checkbox"
                  checked={pcDiscardable}
                  onChange={(e) => setPcDiscardable(e.target.checked)}
                  className="w-4 h-4 accent-amber-400 shrink-0"
                />
              </label>
            </div>

            <div className="shrink-0 px-4 py-3 border-t border-[var(--border-color)]">
              <button
                type="button"
                onClick={handleAddPc}
                className="w-full min-h-[46px] rounded-xl bg-[#E10600] hover:bg-[#FF1A14] text-xs font-black uppercase text-white"
              >
                Gravar PC {pcs.length + 1} na Planilha
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
