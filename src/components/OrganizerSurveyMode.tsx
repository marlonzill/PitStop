import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  ArrowLeft,
  CheckCircle2,
  Crosshair,
  FileSpreadsheet,
  FileText,
  Flag,
  Layers,
  List,
  MapPin,
  Package,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trash2,
  Users,
  X,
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
  formatElapsedMs,
  haversineMeters,
  recalculateRoadbookMultiSpeeds,
  roadbookSupportsAbcSpeeds,
} from '../utils/rallyEngine';
import { RALLY_CATEGORIES } from '../utils/rallyEventsStorage';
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
  const [eventName, setEventName] = useState(event.name);
  const [eventDate, setEventDate] = useState(event.date);
  const [eventLocation, setEventLocation] = useState(event.location || '');
  const [tulipas, setTulipas] = useState<RoadbookTulipa[]>(
    () => event.roadbook?.tulipas || []
  );
  const [pcs, setPcs] = useState<EventCheckPoint[]>(() => event.pcs || []);
  const [teams, setTeams] = useState<TeamRegistration[]>(() => event.teams || []);
  const [officialTrack, setOfficialTrack] = useState<
    Array<{ lat: number; lon: number; km: number; speedKmh?: number }>
  >(() => event.officialTrack || []);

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
      : { lat: -25.4284, lon: -49.2733 };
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
  const [showListDrawer, setShowListDrawer] = useState(false);

  // Parâmetros rápidos de inserção de Tulipa (suporte Médias A/B/C ou Única)
  const [speedMode, setSpeedMode] = useState<RoadbookSpeedMode>(() =>
    event.roadbook?.speedMode ||
    event.defaultSpeedMode ||
    (roadbookSupportsAbcSpeeds(event.roadbook) ? 'abc' : 'abc')
  );
  const [showQuickOptions, setShowQuickOptions] = useState(false);
  const [tAvg, setTAvg] = useState(48);
  const [tAvgB, setTAvgB] = useState(42);
  const [tAvgC, setTAvgC] = useState(36);
  const [tType, setTType] = useState<'V' | 'D' | 'N'>('V');
  const [tNeutralSec, setTNeutralSec] = useState(60);
  const [tNote, setTNote] = useState('');
  const [tResetsOdo, setTResetsOdo] = useState(false);
  const [tCalibrationMark, setTCalibrationMark] = useState(false);
  const [tDangerLevel, setTDangerLevel] = useState<0 | 1 | 2 | 3>(0);

  // Biblioteca completa + Compositor Interativo de Tulipas CBA
  const [showIconPicker, setShowIconPicker] = useState(false);
  const [showComposerModal, setShowComposerModal] = useState(false);
  const [editingTulipaIdx, setEditingTulipaIdx] = useState<number | null>(null);

  // Modal + PC
  const [showPcModal, setShowPcModal] = useState(false);
  const [pcStage, setPcStage] = useState('Prova 1');
  const [pcRadius, setPcRadius] = useState(15);
  const [pcDiscardable, setPcDiscardable] = useState(false);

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
    category: 'Graduado',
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
            if (!last || Math.abs(snap.odometerKm - last.km) >= 0.003 || haversineMeters(last.lat, last.lon, coord.lat, coord.lon) >= 4) {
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
      setTappedCoord({ lat: Number(ev.latlng.lat.toFixed(6)), lon: Number(ev.latlng.lng.toFixed(6)) });
    });

    // Ajusta enquadramento inicial caso já existam pontos na pista
    const allLatLngs: [number, number][] = [
      ...officialTrack.map((p) => [p.lat, p.lon] as [number, number]),
      ...tulipas.filter((t) => t.lat && t.lon).map((t) => [t.lat, t.lon] as [number, number]),
      ...pcs.map((p) => [p.lat, p.lon] as [number, number]),
    ];
    if (allLatLngs.length >= 2) {
      map.fitBounds(L.latLngBounds(allLatLngs), { padding: [40, 40], maxZoom: 17 });
      setAutoFollow(false);
    }

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      baseLayersRef.current = null;
      overlayLayerRef.current = null;
      carMarkerRef.current = null;
    };
  }, [activeSubTab]);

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

  // Renderiza polilinha da pista oficial, pinos arrastáveis de Tulipas, PCs com raio 15m e ponto tocado
  useEffect(() => {
    const overlay = overlayLayerRef.current;
    if (!overlay) return;
    overlay.clearLayers();

    // Linha oficial gravada (ou conectando tulipas se ainda não houver trilha)
    const polyPoints: [number, number][] =
      officialTrack.length >= 2
        ? officialTrack.map((p) => [p.lat, p.lon])
        : tulipas.filter((t) => t.lat && t.lon).map((t) => [t.lat, t.lon]);

    if (polyPoints.length >= 2) {
      L.polyline(polyPoints, {
        color: '#38BDF8',
        weight: 4,
        opacity: 0.9,
        dashArray: '8 6',
      }).addTo(overlay);
    }

    // Marcadores arrastáveis de Tulipas
    tulipas.forEach((t, idx) => {
      if (!Number.isFinite(t.lat) || !Number.isFinite(t.lon) || (t.lat === 0 && t.lon === 0)) return;
      const iconHtml = `
        <div style="display:flex;align-items:center;justify-content:center;min-width:26px;height:26px;padding:0 5px;border-radius:8px;background:#FBBF24;color:#090A0D;font-family:monospace;font-size:11px;font-weight:900;border:2px solid #090A0D;box-shadow:0 2px 6px rgba(0,0,0,0.65);">
          #${t.tulipa}
        </div>
      `;
      const marker = L.marker([t.lat, t.lon], {
        draggable: true,
        icon: L.divIcon({
          html: iconHtml,
          className: '',
          iconSize: [28, 26],
          iconAnchor: [14, 13],
        }),
      }).addTo(overlay);

      marker.bindPopup(
        `<div style="font-family:sans-serif;font-size:12px;">
          <strong>Tulipa #${t.tulipa}</strong> (${t.totalKm.toFixed(3)} km)<br/>
          <span>${t.notes || 'Sem observação'}</span><br/>
          <small>Arraste o pino para ajustar na curva da estrada.</small>
        </div>`
      );

      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        setTulipas((curr) =>
          curr.map((item, i) =>
            i === idx
              ? {
                  ...item,
                  lat: Number(pos.lat.toFixed(6)),
                  lon: Number(pos.lng.toFixed(6)),
                }
              : item
          )
        );
      });
    });

    // PCs com anel de raio 15m visível + bandeira vermelha arrastável
    pcs.forEach((pc) => {
      const radius = pc.radiusM > 0 ? pc.radiusM : 15;
      L.circle([pc.lat, pc.lon], {
        radius,
        color: '#EF4444',
        weight: 2,
        fillColor: '#EF4444',
        fillOpacity: 0.18,
      }).addTo(overlay);

      const pcHtml = `
        <div style="display:flex;align-items:center;gap:3px;padding:2px 6px;border-radius:8px;background:#DC2626;color:#FFFFFF;font-family:monospace;font-size:10px;font-weight:900;border:2px solid #FFFFFF;box-shadow:0 2px 6px rgba(0,0,0,0.75);">
          PC${pc.number}
        </div>
      `;
      const pcMarker = L.marker([pc.lat, pc.lon], {
        draggable: true,
        icon: L.divIcon({
          html: pcHtml,
          className: '',
          iconSize: [42, 22],
          iconAnchor: [21, 11],
        }),
      }).addTo(overlay);

      pcMarker.bindPopup(
        `<div style="font-family:sans-serif;font-size:12px;">
          <strong>PC ${pc.number} (${pc.stageName})</strong><br/>
          KM: ${pc.km.toFixed(3)} · Raio: ${radius}m<br/>
          Ideal: ${formatElapsedMs(pc.idealTimeMs)}
        </div>`
      );

      pcMarker.on('dragend', () => {
        const pos = pcMarker.getLatLng();
        setPcs((curr) =>
          curr.map((item) =>
            item.id === pc.id
              ? {
                  ...item,
                  lat: Number(pos.lat.toFixed(6)),
                  lon: Number(pos.lng.toFixed(6)),
                }
              : item
          )
        );
      });
    });

    // Ponto tocado no mapa para inserção manual
    if (tapMapToPlace && tappedCoord) {
      L.circleMarker([tappedCoord.lat, tappedCoord.lon], {
        radius: 9,
        color: '#F59E0B',
        weight: 3,
        fillColor: '#FEF08A',
        fillOpacity: 0.7,
      }).addTo(overlay);
    }
  }, [officialTrack, tulipas, pcs, tapMapToPlace, tappedCoord]);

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
      resetsOdometer?: boolean;
      isCalibrationMark?: boolean;
      dangerLevel?: 0 | 1 | 2 | 3;
    }
  ) => {
    const num = tulipas.length + 1;
    const prev = tulipas[tulipas.length - 1];
    // Se inserir por toque no mapa com GPS parado, estima incremento geodésico pela distância até a última tulipa
    let targetKm = Number(odoKm.toFixed(3));
    if (tapMapToPlace && tappedCoord && prev && !gpsRunning) {
      const distKm = haversineMeters(prev.lat, prev.lon, tappedCoord.lat, tappedCoord.lon) / 1000;
      targetKm = Number((prev.totalKm + distKm).toFixed(3));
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
    const effectiveNeutral = overrideMeta?.neutralSec ?? tNeutralSec;
    const noteFinal =
      overrideMeta?.notes?.trim() || tNote.trim() || `${catalogMeta?.label || 'Referência'} #${num}`;

    const nextTulipa: RoadbookTulipa = {
      tulipa: num,
      totalKm: targetKm,
      displayKm: targetKm,
      interKm,
      lat: activeInsertCoord.lat,
      lon: activeInsertCoord.lon,
      cap: null,
      idealTimeStr: formatElapsedMs(idealTimeMs),
      idealTimeMs,
      type: effectiveType,
      section: prev?.section || 1,
      speedMode,
      avgSpeedKmh: effectiveType === 'N' ? 0 : effectiveAvgA,
      avgSpeedKmhA: effectiveType === 'N' ? 0 : effectiveAvgA,
      avgSpeedKmhB: effectiveType === 'N' ? 0 : effectiveAvgB,
      avgSpeedKmhC: effectiveType === 'N' ? 0 : effectiveAvgC,
      tdnMs: effectiveType === 'N' && effectiveNeutral > 0 ? effectiveNeutral * 1000 : null,
      resetsOdometer: overrideMeta?.resetsOdometer ?? tResetsOdo,
      isCalibrationMark: overrideMeta?.isCalibrationMark ?? tCalibrationMark,
      dangerLevel: overrideMeta?.dangerLevel ?? tDangerLevel,
      tulipaIcon: iconKind,
      customTulipaSvg: customSvg,
      tulipaComposition: composition || { baseSymbol: iconKind, stamps: [] },
      notes: noteFinal,
    };

    setTulipas((curr) => recalculateRoadbookMultiSpeeds([...curr, nextTulipa], speedMode));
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
    setSavedToast(`Tulipa #${num} inserida em ${targetKm.toFixed(3)} km!`);
    window.setTimeout(() => setSavedToast(''), 1800);
  };

  const handleAddPc = () => {
    const number = pcs.length + 1;
    const prevT = tulipas[tulipas.length - 1];
    let km = Number(odoKm.toFixed(3));
    if (tapMapToPlace && tappedCoord && prevT && !gpsRunning) {
      km = Number(
        (prevT.totalKm + haversineMeters(prevT.lat, prevT.lon, tappedCoord.lat, tappedCoord.lon) / 1000).toFixed(3)
      );
    }
    const idealTimeMs = computeSurveyPcIdealTimeMs(tulipas, km);
    const nextPc: EventCheckPoint = {
      id: `pc_${Date.now().toString(36)}`,
      number,
      stageName: pcStage,
      km,
      lat: activeInsertCoord.lat,
      lon: activeInsertCoord.lon,
      radiusM: Math.max(5, Math.min(200, pcRadius)),
      idealTimeMs,
      discardable: pcDiscardable,
    };
    setPcs((curr) => [...curr, nextPc]);
    setShowPcModal(false);
    setSavedToast(`PC ${number} (${pcStage}) marcado com raio de ${nextPc.radiusM}m!`);
    window.setTimeout(() => setSavedToast(''), 2000);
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
    const syncedTulipas = recalculateRoadbookMultiSpeeds(tulipas, speedMode);
    const totalKm = syncedTulipas.length > 0 ? syncedTulipas[syncedTulipas.length - 1].totalKm : odoKm;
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
    () => formatElapsedMs(computeSurveyPcIdealTimeMs(tulipas, odoKm)),
    [tulipas, odoKm]
  );

  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* Cabeçalho Organizador */}
      <div className="shrink-0 px-3 py-2 bg-[var(--bg-surface)] border-b border-[var(--border-color)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] flex items-center gap-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Voltar
          </button>
          <div className="min-w-0">
            <div className="text-[10px] font-black uppercase tracking-wider text-amber-400">
              Mapa de Levantamento · Regularidade
            </div>
            <div className="text-xs font-bold text-[var(--text-primary)] truncate">{eventName}</div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="min-h-[38px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-extrabold text-white flex items-center gap-1"
          >
            <Save className="w-3.5 h-3.5" /> Salvar
          </button>
          <button
            type="button"
            onClick={() => onTestInCockpit(buildUpdatedEvent())}
            className="min-h-[38px] px-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-extrabold text-white flex items-center gap-1"
          >
            <Play className="w-3.5 h-3.5" /> Testar
          </button>
        </div>
      </div>

      {savedToast && (
        <div className="shrink-0 bg-emerald-600/20 border-b border-emerald-500/40 px-3 py-1.5 text-xs font-bold text-emerald-300 flex items-center gap-1.5">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> <span className="truncate">{savedToast}</span>
        </div>
      )}

      {/* Abas Levantamento | Duplas */}
      <div className="shrink-0 grid grid-cols-2 bg-[var(--bg-card)] border-b border-[var(--border-color)]">
        <button
          type="button"
          onClick={() => setActiveSubTab('levantamento')}
          className={`min-h-[40px] text-xs font-black uppercase tracking-wider border-b-2 ${
            activeSubTab === 'levantamento'
              ? 'border-amber-400 text-amber-300'
              : 'border-transparent text-[var(--text-secondary)]'
          }`}
        >
          Mapa & Levantamento ({tulipas.length} · {pcs.length} PCs)
        </button>
        <button
          type="button"
          onClick={() => setActiveSubTab('duplas')}
          className={`min-h-[40px] text-xs font-black uppercase tracking-wider border-b-2 flex items-center justify-center gap-1.5 ${
            activeSubTab === 'duplas'
              ? 'border-amber-400 text-amber-300'
              : 'border-transparent text-[var(--text-secondary)]'
          }`}
        >
          <Users className="w-3.5 h-3.5" /> Duplas & Evento ({teams.length})
        </button>
      </div>

      {activeSubTab === 'levantamento' ? (
        <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Mapa Fullscreen Leaflet */}
          <div ref={mapContainerRef} className="absolute inset-0 z-0 bg-[var(--bg-app)]" />

          {/* HUD Flutuante Superior: Odômetro WGS-84 + Controles do Mapa */}
          <div className="relative z-10 p-2 pointer-events-none space-y-1.5">
            <div className="pointer-events-auto rounded-2xl bg-[var(--bg-surface)]/92 backdrop-blur-md border border-[var(--border-color)] px-3 py-2 shadow-xl flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <div>
                  <div className="text-[9px] font-bold uppercase text-[var(--text-secondary)]">
                    KM WGS-84 ({hzMode === 'external_10hz' ? '10Hz' : '1Hz'})
                  </div>
                  <div className="text-xl font-mono tabular-nums font-black text-[var(--text-primary)] leading-none">
                    {odoKm.toFixed(3)} <span className="text-xs text-[var(--text-secondary)]">km</span>
                  </div>
                </div>
                <div className="h-7 w-px bg-[var(--border-color)]" />
                <div>
                  <div className="text-[9px] font-bold uppercase text-[var(--text-secondary)]">Vel.</div>
                  <div className="text-lg font-mono tabular-nums font-black text-amber-300 leading-none">
                    {Math.round(speedKmh)} <span className="text-[10px] text-[var(--text-secondary)]">km/h</span>
                  </div>
                </div>
                <div className="hidden sm:block h-7 w-px bg-[var(--border-color)]" />
                <div className="hidden sm:block">
                  <div className="text-[9px] font-bold uppercase text-[var(--text-secondary)]">Ideal</div>
                  <div className="text-sm font-mono tabular-nums font-bold text-emerald-300 leading-none">
                    {idealAtCursor}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setGpsRunning((r) => !r)}
                  className={`min-h-[36px] px-2.5 rounded-xl text-[11px] font-black uppercase flex items-center gap-1 ${
                    gpsRunning ? 'bg-amber-400 text-zinc-950' : 'bg-emerald-600 text-white'
                  }`}
                >
                  {gpsRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  {gpsRunning ? 'Pausar' : 'GPS'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    processorRef.current.resetAll(0);
                    setOdoKm(0);
                  }}
                  className="min-h-[36px] px-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[11px] font-bold text-[var(--text-primary)]"
                  title="Zerar odômetro de levantamento"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setMapStyle((s) => (s === 'satellite' ? 'streets' : 'satellite'))}
                  className="min-h-[36px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[11px] font-bold text-[var(--text-primary)] flex items-center gap-1"
                >
                  <Layers className="w-3.5 h-3.5 text-sky-400" />
                  {mapStyle === 'satellite' ? 'Satélite' : 'Ruas'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAutoFollow(true);
                    mapRef.current?.setView([lastCoord.lat, lastCoord.lon], 17, { animate: true });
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

            {/* Modo toque no mapa + lista recolhível */}
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setTapMapToPlace((v) => !v)}
                className={`pointer-events-auto min-h-[34px] px-3 rounded-xl text-[11px] font-bold border shadow-lg backdrop-blur-md flex items-center gap-1.5 ${
                  tapMapToPlace
                    ? 'bg-amber-400 text-zinc-950 border-amber-300'
                    : 'bg-[var(--bg-surface)]/90 text-[var(--text-primary)] border-[var(--border-color)]'
                }`}
              >
                <MapPin className="w-3.5 h-3.5" />
                {tapMapToPlace
                  ? tappedCoord
                    ? `Ponto no mapa: ${tappedCoord.lat.toFixed(4)}, ${tappedCoord.lon.toFixed(4)}`
                    : 'Toque no mapa p/ escolher o ponto'
                  : 'Inserir pelo GPS / Toque p/ editar mapa'}
              </button>

              <button
                type="button"
                onClick={() => setShowListDrawer((v) => !v)}
                className="pointer-events-auto min-h-[34px] px-3 rounded-xl bg-[var(--bg-surface)]/90 backdrop-blur-md border border-[var(--border-color)] text-[11px] font-bold text-[var(--text-primary)] flex items-center gap-1.5 shadow-lg"
              >
                <List className="w-3.5 h-3.5 text-amber-400" />
                Lista ({tulipas.length} Refs · {pcs.length} PCs)
              </button>
            </div>
          </div>

          {/* Drawer Recolhível de Lista de Tulipas & PCs */}
          {showListDrawer && (
            <div className="relative z-20 mx-2 mb-auto max-h-[42dvh] overflow-y-auto rounded-2xl bg-[var(--bg-surface)]/95 backdrop-blur-md border border-[var(--border-strong)] p-3 space-y-2.5 shadow-2xl">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase text-amber-300">
                  Pontos Levantados (Arraste os pinos no mapa para ajustar)
                </span>
                <button
                  type="button"
                  onClick={() => setShowListDrawer(false)}
                  className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {pcs.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] font-black uppercase text-rose-400">PCs ({pcs.length})</div>
                  {pcs.map((pc) => (
                    <div
                      key={pc.id}
                      className="flex items-center justify-between gap-2 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] px-2.5 py-1.5 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setAutoFollow(false);
                          mapRef.current?.setView([pc.lat, pc.lon], 17, { animate: true });
                        }}
                        className="flex items-center gap-2 text-left min-w-0 flex-1"
                      >
                        <span className="px-1.5 py-0.5 rounded bg-red-600/25 text-red-400 font-mono font-black">
                          PC {pc.number}
                        </span>
                        <span className="font-bold text-[var(--text-primary)] truncate">{pc.stageName}</span>
                        <span className="font-mono text-amber-300">{pc.km.toFixed(3)} km</span>
                        <span className="font-mono text-[var(--text-secondary)]">{formatElapsedMs(pc.idealTimeMs)}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPcs((curr) => curr.filter((x) => x.id !== pc.id))}
                        className="p-1 text-rose-400 hover:text-rose-300"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-1">
                <div className="text-[10px] font-black uppercase text-sky-400">
                  Tulipas ({tulipas.length})
                </div>
                {tulipas.map((t, idx) => (
                  <div
                    key={`${t.tulipa}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] px-2.5 py-1.5 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setAutoFollow(false);
                        mapRef.current?.setView([t.lat, t.lon], 17, { animate: true });
                      }}
                      className="flex items-center gap-2 text-left min-w-0 flex-1"
                    >
                      <TulipaDiagram
                        icon={inferTulipaIconFromRow(t)}
                        customSvg={t.customTulipaSvg}
                        composition={t.tulipaComposition}
                        size={34}
                      />
                      <div className="min-w-0">
                        <div className="font-mono font-black text-amber-300 text-[11px] flex flex-wrap items-center gap-1">
                          <span>
                            #{t.tulipa} · {t.totalKm.toFixed(3)} km · {t.type || 'V'}
                            {speedMode === 'abc' && t.type !== 'N'
                              ? ` A${Math.round(t.avgSpeedKmhA ?? t.avgSpeedKmh ?? 0)}/B${Math.round(t.avgSpeedKmhB ?? t.avgSpeedKmh ?? 0)}/C${Math.round(t.avgSpeedKmhC ?? t.avgSpeedKmh ?? 0)}`
                              : t.avgSpeedKmh
                                ? `${Math.round(t.avgSpeedKmh)}'`
                                : ''}
                          </span>
                          {t.resetsOdometer && (
                            <span className="px-1 rounded bg-zinc-950 text-white text-[9px]">0.000</span>
                          )}
                          {t.isCalibrationMark && (
                            <span className="px-1 rounded bg-zinc-950 text-amber-300 text-[9px]">AFER</span>
                          )}
                          {(t.dangerLevel || 0) > 0 && (
                            <DangerSkullsBadge level={t.dangerLevel} size={12} />
                          )}
                        </div>
                        <div className="truncate text-[var(--text-primary)] font-semibold">{t.notes}</div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingTulipaIdx(idx);
                        setShowComposerModal(true);
                      }}
                      className="px-2 py-1 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[10px] font-bold flex items-center gap-1 shrink-0"
                      title="Editar composição da tulipa"
                    >
                      <Pencil className="w-3 h-3" /> Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => setTulipas((curr) => curr.filter((_, i) => i !== idx))}
                      className="p-1 text-rose-400 hover:text-rose-300 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Barra Flutuante Inferior de Inserção Rápida 1-Toque (Tulipas Vetoriais + PC) */}
          <div className="mt-auto relative z-10 p-2 pointer-events-none space-y-1.5">
            {showQuickOptions && (
              <div className="pointer-events-auto rounded-2xl bg-[var(--bg-surface)]/95 backdrop-blur-md border border-[var(--border-color)] p-2.5 shadow-2xl space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-black uppercase text-amber-300">
                    Regime de Médias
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

                <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                  <div>
                    <label className="text-[9px] font-bold uppercase text-[var(--text-secondary)] block">Tipo</label>
                    <select
                      value={tType}
                      onChange={(e) => setTType(e.target.value as 'V' | 'D' | 'N')}
                      className="w-full min-h-[34px] px-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                    >
                      <option value="V">V (Média)</option>
                      <option value="D">D (Desloc.)</option>
                      <option value="N">N (Neutro)</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[9px] font-bold uppercase text-amber-300 block">
                      {speedMode === 'abc' ? 'Média A' : 'PMM km/h'}
                    </label>
                    <input
                      type="number"
                      value={tAvg}
                      onChange={(e) => setTAvg(Number(e.target.value) || 0)}
                      className="w-full min-h-[34px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono text-[var(--text-primary)]"
                    />
                  </div>
                  {speedMode === 'abc' && (
                    <>
                      <div>
                        <label className="text-[9px] font-bold uppercase text-sky-300 block">Média B</label>
                        <input
                          type="number"
                          value={tAvgB}
                          onChange={(e) => setTAvgB(Number(e.target.value) || 0)}
                          className="w-full min-h-[34px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono text-[var(--text-primary)]"
                        />
                      </div>
                      <div>
                        <label className="text-[9px] font-bold uppercase text-emerald-300 block">Média C</label>
                        <input
                          type="number"
                          value={tAvgC}
                          onChange={(e) => setTAvgC(Number(e.target.value) || 0)}
                          className="w-full min-h-[34px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono text-[var(--text-primary)]"
                        />
                      </div>
                    </>
                  )}
                  <div>
                    <label className="text-[9px] font-bold uppercase text-[var(--text-secondary)] block">Neutro (s)</label>
                    <input
                      type="number"
                      value={tNeutralSec}
                      onChange={(e) => setTNeutralSec(Number(e.target.value) || 0)}
                      className="w-full min-h-[34px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono text-[var(--text-primary)]"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setTResetsOdo((v) => !v)}
                      className={`px-2 py-1 rounded-lg text-[10px] font-mono font-black border ${
                        tResetsOdo
                          ? 'bg-zinc-950 text-white border-amber-400'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-color)]'
                      }`}
                    >
                      0.000
                    </button>
                    <button
                      type="button"
                      onClick={() => setTCalibrationMark((v) => !v)}
                      className={`px-2 py-1 rounded-lg text-[10px] font-black border ${
                        tCalibrationMark
                          ? 'bg-zinc-950 text-amber-300 border-amber-400'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-color)]'
                      }`}
                    >
                      AFER
                    </button>
                  </div>
                  <div className="flex items-center gap-1">
                    {([0, 1, 2, 3] as const).map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setTDangerLevel(lvl)}
                        className={`px-2 py-1 rounded-lg text-[10px] font-black border ${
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

                <input
                  type="text"
                  placeholder="Observação rápida para próxima tulipa..."
                  value={tNote}
                  onChange={(e) => setTNote(e.target.value)}
                  className="w-full min-h-[34px] px-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                />
              </div>
            )}

            <div className="pointer-events-auto rounded-2xl bg-[var(--bg-surface)]/92 backdrop-blur-md border border-[var(--border-color)] p-2 shadow-2xl space-y-2">
              <div className="flex items-center justify-between gap-2 px-1">
                <span className="text-[10px] font-black uppercase tracking-wider text-[var(--text-secondary)]">
                  {speedMode === 'abc'
                    ? `Inserir Tulipa · Médias A${tAvg} / B${tAvgB} / C${tAvgC}`
                    : `Inserir Tulipa · Média ${tAvg} km/h`}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowQuickOptions((v) => !v)}
                    className={`px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 border ${
                      showQuickOptions
                        ? 'bg-amber-400 text-zinc-950 border-amber-300'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-color)]'
                    }`}
                  >
                    <SlidersHorizontal className="w-3 h-3" /> PMM / Obs
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingTulipaIdx(null);
                      setShowComposerModal(true);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-500/50 text-amber-300 text-[10px] font-black flex items-center gap-1"
                  >
                    <Pencil className="w-3 h-3" /> Compor Tulipa
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {QUICK_SURVEY_TULIPAS.map((kind) => {
                  const meta = TULIPA_CATALOG.find((c) => c.kind === kind);
                  return (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => insertQuickTulipa(kind)}
                      className="shrink-0 flex flex-col items-center gap-0.5 rounded-xl bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] border border-[var(--border-color)] px-2 py-1.5 min-w-[54px] active:scale-95 transition"
                    >
                      <TulipaDiagram icon={kind} size={32} />
                      <span className="text-[9px] font-bold text-[var(--text-primary)] whitespace-nowrap">
                        {meta?.shortLabel || kind}
                      </span>
                    </button>
                  );
                })}

                <button
                  type="button"
                  onClick={() => setShowIconPicker(true)}
                  className="shrink-0 flex flex-col items-center justify-center gap-1 rounded-xl bg-sky-600/20 border border-sky-500/50 px-2.5 py-1.5 min-w-[60px] min-h-[56px] text-sky-400"
                >
                  <Plus className="w-4 h-4" />
                  <span className="text-[9px] font-black uppercase">Todas</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowPcModal(true)}
                  className="shrink-0 flex flex-col items-center justify-center gap-1 rounded-xl bg-[#E10600] hover:bg-[#FF1A14] px-3.5 py-1.5 min-w-[68px] min-h-[56px] text-white shadow-lg"
                >
                  <Flag className="w-4 h-4" />
                  <span className="text-[10px] font-black uppercase">+ PC</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* Aba Gestão de Duplas Inscritas por E-mail + Metadados do Evento */
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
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
                placeholder="Ex: Morretes / PR"
                className="w-full min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
              />
            </div>
          </div>

          {/* Exportar Documentos & Arquivos da Prova (3 PDFs Oficiais + Pacote .pitstop) */}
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
                {RALLY_CATEGORIES.map((c) => (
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
                onChange={(e) =>
                  setNewTeam({ ...newTeam, navigatorName: e.target.value })
                }
                className="min-h-[38px] px-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
              />
              <input
                type="email"
                placeholder="E-mail Navegador(a)"
                value={newTeam.navigatorEmail}
                onChange={(e) =>
                  setNewTeam({ ...newTeam, navigatorEmail: e.target.value })
                }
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

          <div className="space-y-1.5">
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
                  onClick={() =>
                    setTeams((curr) => curr.filter((x) => x.teamId !== t.teamId))
                  }
                  className="p-2 text-rose-400 hover:text-rose-300 shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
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

      {/* Compositor Interativo de Tulipas CBA (Via Base + Carimbos + Desenho Livre) */}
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
          editingTulipaIdx !== null ? (tulipas[editingTulipaIdx]?.type || 'V') : tType
        }
        initialAvgSpeedKmh={
          editingTulipaIdx !== null
            ? tulipas[editingTulipaIdx]?.avgSpeedKmh ?? tAvg
            : tAvg
        }
        initialAvgSpeedKmhA={
          editingTulipaIdx !== null
            ? tulipas[editingTulipaIdx]?.avgSpeedKmhA ?? tulipas[editingTulipaIdx]?.avgSpeedKmh ?? tAvg
            : tAvg
        }
        initialAvgSpeedKmhB={
          editingTulipaIdx !== null
            ? tulipas[editingTulipaIdx]?.avgSpeedKmhB ?? tAvgB
            : tAvgB
        }
        initialAvgSpeedKmhC={
          editingTulipaIdx !== null
            ? tulipas[editingTulipaIdx]?.avgSpeedKmhC ?? tAvgC
            : tAvgC
        }
        initialNeutralSec={
          editingTulipaIdx !== null && tulipas[editingTulipaIdx]?.tdnMs
            ? Math.round((tulipas[editingTulipaIdx]?.tdnMs || 0) / 1000)
            : tNeutralSec
        }
        initialResetsOdometer={
          editingTulipaIdx !== null ? Boolean(tulipas[editingTulipaIdx]?.resetsOdometer) : tResetsOdo
        }
        initialIsCalibrationMark={
          editingTulipaIdx !== null ? Boolean(tulipas[editingTulipaIdx]?.isCalibrationMark) : tCalibrationMark
        }
        initialDangerLevel={
          editingTulipaIdx !== null ? (tulipas[editingTulipaIdx]?.dangerLevel ?? 0) : tDangerLevel
        }
        onSave={(res) => {
          if (editingTulipaIdx !== null && tulipas[editingTulipaIdx]) {
            const targetIdx = editingTulipaIdx;
            setTulipas((curr) =>
              recalculateRoadbookMultiSpeeds(
                curr.map((item, i) =>
                  i === targetIdx
                    ? {
                        ...item,
                        tulipaIcon: res.tulipaIcon,
                        customTulipaSvg: res.customTulipaSvg,
                        tulipaComposition: res.tulipaComposition,
                        type: res.type,
                        speedMode,
                        avgSpeedKmh: res.type === 'N' ? 0 : res.avgSpeedKmh,
                        avgSpeedKmhA: res.type === 'N' ? 0 : res.avgSpeedKmhA,
                        avgSpeedKmhB: res.type === 'N' ? 0 : res.avgSpeedKmhB,
                        avgSpeedKmhC: res.type === 'N' ? 0 : res.avgSpeedKmhC,
                        tdnMs: res.type === 'N' && res.neutralSec > 0 ? res.neutralSec * 1000 : null,
                        resetsOdometer: res.resetsOdometer,
                        isCalibrationMark: res.isCalibrationMark,
                        dangerLevel: res.dangerLevel,
                        notes: res.notes || item.notes,
                      }
                    : item
                ),
                speedMode
              )
            );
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
              resetsOdometer: res.resetsOdometer,
              isCalibrationMark: res.isCalibrationMark,
              dangerLevel: res.dangerLevel,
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

      {/* Modal + PC */}
      {showPcModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-3">
          <div className="w-full max-w-sm bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-strong)] rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-black uppercase text-[var(--text-primary)] flex items-center gap-1.5">
                <MapPin className="w-4 h-4 text-rose-400" /> Marcar PC {pcs.length + 1}
              </h4>
              <button
                type="button"
                onClick={() => setShowPcModal(false)}
                className="p-1.5 text-[var(--text-secondary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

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
                  className="w-full min-h-[40px] px-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                >
                  <option value="Prova 1">Prova 1</option>
                  <option value="Prova 2">Prova 2</option>
                  <option value="Prova 3">Prova 3</option>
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
                  className="w-full min-h-[40px] px-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono text-[var(--text-primary)]"
                />
              </div>
            </div>

            <label className="flex items-center justify-between p-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)]">
              <span>PC descartável [ ]</span>
              <input
                type="checkbox"
                checked={pcDiscardable}
                onChange={(e) => setPcDiscardable(e.target.checked)}
                className="w-4 h-4 accent-amber-400"
              />
            </label>

            <button
              type="button"
              onClick={handleAddPc}
              className="w-full min-h-[44px] rounded-xl bg-[#E10600] hover:bg-[#FF1A14] text-xs font-black uppercase text-white"
            >
              Gravar PC {pcs.length + 1}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
