import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  Check,
  Layers,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  DEFAULT_ODOMETER_SETTINGS,
  DEFAULT_REGRESSIVE_SETTINGS,
  DEFAULT_ROADBOOK_SETTINGS,
  DEFAULT_TNAV_SETTINGS,
  getFactoryDefaultSlots,
  loadRegularityLayoutsStore,
  saveRegularityLayoutsStore,
  WIDGET_CATALOG,
  type LayoutSlotKey,
  type RegularityLayoutItem,
  type RegularityLayoutProfile,
  type RegularityLayoutsStore,
  type RegularityWidgetType,
} from '../utils/regularityLayout';
import {
  RegularityWidgetCard,
  type RegularityTelemetryLiveState,
  type RegularityWidgetCallbacks,
} from './RegularityWidgets';

interface RegularityLayoutEditorProps {
  slotKey: LayoutSlotKey;
  telemetry: RegularityTelemetryLiveState;
  callbacks?: RegularityWidgetCallbacks;
  isEditing: boolean;
  onExitEditing: () => void;
  onSlotKeyChange?: (nextSlot: LayoutSlotKey) => void;
}

function snapPercent(val: number, step = 2.5): number {
  return Math.round(val / step) * step;
}

export const RegularityLayoutEditor: React.FC<RegularityLayoutEditorProps> = ({
  slotKey,
  telemetry,
  callbacks,
  isEditing,
  onExitEditing,
  onSlotKeyChange,
}) => {
  const [store, setStore] = useState<RegularityLayoutsStore>(() =>
    loadRegularityLayoutsStore()
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');
  const [settingsItemId, setSettingsItemId] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<RegularityLayoutItem[][]>([]);
  const [snapGuides, setSnapGuides] = useState<{
    verticalPcts: number[];
    horizontalPcts: number[];
  }>({ verticalPcts: [], horizontalPcts: [] });

  const canvasRef = useRef<HTMLDivElement | null>(null);

  const activeProfile: RegularityLayoutProfile = useMemo(
    () =>
      store.profiles.find((p) => p.id === store.activeProfileId) || store.profiles[0],
    [store]
  );

  const items = activeProfile.slots[slotKey] || [];
  const selectedItem = items.find((it) => it.id === selectedId) || null;
  const settingsItem = items.find((it) => it.id === settingsItemId) || null;

  useEffect(() => {
    setUndoStack([]);
    setSelectedId(null);
    setSettingsItemId(null);
    setSnapGuides({ verticalPcts: [], horizontalPcts: [] });
  }, [slotKey, activeProfile.id]);

  const updateStore = (updater: (prev: RegularityLayoutsStore) => RegularityLayoutsStore) => {
    setStore((prev) => {
      const next = updater(prev);
      saveRegularityLayoutsStore(next);
      return next;
    });
  };

  const updateSlotItems = (
    updater: (prevItems: RegularityLayoutItem[]) => RegularityLayoutItem[]
  ) => {
    updateStore((prev) => ({
      ...prev,
      profiles: prev.profiles.map((prof) =>
        prof.id === activeProfile.id
          ? {
              ...prof,
              slots: {
                ...prof.slots,
                [slotKey]: updater(prof.slots[slotKey] || []),
              },
            }
          : prof
      ),
    }));
  };

  const pushUndoSnapshot = (snapshot: RegularityLayoutItem[]) => {
    const cloned = JSON.parse(JSON.stringify(snapshot)) as RegularityLayoutItem[];
    setUndoStack((prev) => [...prev.slice(-24), cloned]);
  };

  const handleUndo = () => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      updateSlotItems(() => last);
      return prev.slice(0, -1);
    });
  };

  // Drag (somente posição X/Y) com linhas guias rosa magnéticas
  const startDrag = (e: React.PointerEvent, item: RegularityLayoutItem) => {
    if (!isEditing) return;
    e.stopPropagation();
    setSelectedId(item.id);

    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const origX = item.x;
    const origY = item.y;
    const origSnapshot = items;
    let didMove = false;

    const otherItems = origSnapshot.filter((it) => it.id !== item.id);
    const vTargets = [
      0,
      50,
      100,
      ...otherItems.flatMap((it) => [it.x, it.x + it.w / 2, it.x + it.w]),
    ];
    const hTargets = [
      0,
      50,
      100,
      ...otherItems.flatMap((it) => [it.y, it.y + it.h / 2, it.y + it.h]),
    ];
    const SNAP_TOL = 1.8;

    const onMove = (mv: PointerEvent) => {
      const dxPct = ((mv.clientX - startX) / rect.width) * 100;
      const dyPct = ((mv.clientY - startY) / rect.height) * 100;
      if (Math.abs(mv.clientX - startX) > 2 || Math.abs(mv.clientY - startY) > 2) {
        didMove = true;
      }

      const rawX = Math.max(0, Math.min(100 - item.w, origX + dxPct));
      const rawY = Math.max(0, Math.min(100 - item.h, origY + dyPct));

      // Procura alinhamento horizontal (eixo X: esquerda, centro, direita)
      let bestX = rawX;
      let bestDistX = SNAP_TOL;
      const activeV: number[] = [];
      for (const t of vTargets) {
        // Esquerda
        if (Math.abs(rawX - t) <= bestDistX) {
          bestDistX = Math.abs(rawX - t);
          bestX = t;
          activeV.length = 0;
          activeV.push(t);
        }
        // Centro
        if (Math.abs(rawX + item.w / 2 - t) <= bestDistX) {
          bestDistX = Math.abs(rawX + item.w / 2 - t);
          bestX = t - item.w / 2;
          activeV.length = 0;
          activeV.push(t);
        }
        // Direita
        if (Math.abs(rawX + item.w - t) <= bestDistX) {
          bestDistX = Math.abs(rawX + item.w - t);
          bestX = t - item.w;
          activeV.length = 0;
          activeV.push(t);
        }
      }

      // Procura alinhamento vertical (eixo Y: topo, centro, base)
      let bestY = rawY;
      let bestDistY = SNAP_TOL;
      const activeH: number[] = [];
      for (const t of hTargets) {
        if (Math.abs(rawY - t) <= bestDistY) {
          bestDistY = Math.abs(rawY - t);
          bestY = t;
          activeH.length = 0;
          activeH.push(t);
        }
        if (Math.abs(rawY + item.h / 2 - t) <= bestDistY) {
          bestDistY = Math.abs(rawY + item.h / 2 - t);
          bestY = t - item.h / 2;
          activeH.length = 0;
          activeH.push(t);
        }
        if (Math.abs(rawY + item.h - t) <= bestDistY) {
          bestDistY = Math.abs(rawY + item.h - t);
          bestY = t - item.h;
          activeH.length = 0;
          activeH.push(t);
        }
      }

      const finalX = Number(
        Math.max(0, Math.min(100 - item.w, activeV.length > 0 ? bestX : snapPercent(rawX, 1))).toFixed(1)
      );
      const finalY = Number(
        Math.max(0, Math.min(100 - item.h, activeH.length > 0 ? bestY : snapPercent(rawY, 1))).toFixed(1)
      );

      setSnapGuides({ verticalPcts: activeV, horizontalPcts: activeH });
      updateSlotItems((list) =>
        list.map((x) => (x.id === item.id ? { ...x, x: finalX, y: finalY } : x))
      );
    };

    const onUp = () => {
      setSnapGuides({ verticalPcts: [], horizontalPcts: [] });
      if (didMove) {
        pushUndoSnapshot(origSnapshot);
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  // Resize exclusivo pelas alças de canto/borda
  const startResize = (
    e: React.PointerEvent,
    item: RegularityLayoutItem,
    axis: 'both' | 'right' | 'bottom' = 'both'
  ) => {
    if (!isEditing) return;
    e.stopPropagation();
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const origW = item.w;
    const origH = item.h;
    const origScale = item.fontScale || 1;
    const origSnapshot = items;
    let didResize = false;

    const onMove = (mv: PointerEvent) => {
      const dwPct = axis === 'bottom' ? 0 : ((mv.clientX - startX) / rect.width) * 100;
      const dhPct = axis === 'right' ? 0 : ((mv.clientY - startY) / rect.height) * 100;
      if (Math.abs(mv.clientX - startX) > 2 || Math.abs(mv.clientY - startY) > 2) {
        didResize = true;
      }
      const nextW =
        axis === 'bottom'
          ? origW
          : Number(Math.max(15, Math.min(100 - item.x, snapPercent(origW + dwPct))).toFixed(1));
      const nextH =
        axis === 'right'
          ? origH
          : Number(Math.max(8, Math.min(100 - item.y, snapPercent(origH + dhPct))).toFixed(1));
      const areaRatio = Math.sqrt((nextW * nextH) / Math.max(1, origW * origH));
      const nextFontScale = Number(
        Math.max(0.65, Math.min(2.2, origScale * areaRatio)).toFixed(2)
      );
      updateSlotItems((list) =>
        list.map((x) =>
          x.id === item.id ? { ...x, w: nextW, h: nextH, fontScale: nextFontScale } : x
        )
      );
    };

    const onUp = () => {
      if (didResize) {
        pushUndoSnapshot(origSnapshot);
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  // 4 Controles de Camada: +1 camada, -1 camada, Topo, Fundo
  const bringForward = (item: RegularityLayoutItem) => {
    pushUndoSnapshot(items);
    const higher = items
      .filter((it) => it.zIndex > item.zIndex)
      .sort((a, b) => a.zIndex - b.zIndex)[0];
    if (higher) {
      updateSlotItems((list) =>
        list.map((it) => {
          if (it.id === item.id) return { ...it, zIndex: higher.zIndex };
          if (it.id === higher.id) return { ...it, zIndex: item.zIndex };
          return it;
        })
      );
    } else {
      updateSlotItems((list) =>
        list.map((it) => (it.id === item.id ? { ...it, zIndex: it.zIndex + 1 } : it))
      );
    }
  };

  const sendBackward = (item: RegularityLayoutItem) => {
    pushUndoSnapshot(items);
    const lower = items
      .filter((it) => it.zIndex < item.zIndex)
      .sort((a, b) => b.zIndex - a.zIndex)[0];
    if (lower) {
      updateSlotItems((list) =>
        list.map((it) => {
          if (it.id === item.id) return { ...it, zIndex: lower.zIndex };
          if (it.id === lower.id) return { ...it, zIndex: item.zIndex };
          return it;
        })
      );
    } else {
      updateSlotItems((list) =>
        list.map((it) => (it.id === item.id ? { ...it, zIndex: Math.max(1, it.zIndex - 1) } : it))
      );
    }
  };

  const bringToFront = (item: RegularityLayoutItem) => {
    pushUndoSnapshot(items);
    const maxZ = items.reduce((m, it) => Math.max(m, it.zIndex), 1);
    updateSlotItems((list) =>
      list.map((it) => (it.id === item.id ? { ...it, zIndex: maxZ + 1 } : it))
    );
  };

  const sendToBack = (item: RegularityLayoutItem) => {
    pushUndoSnapshot(items);
    const minZ = items.reduce((m, it) => Math.min(m, it.zIndex), 1);
    updateSlotItems((list) =>
      list.map((it) =>
        it.id === item.id
          ? { ...it, zIndex: 1 }
          : { ...it, zIndex: minZ <= 1 ? it.zIndex + 1 : it.zIndex }
      )
    );
  };

  const removeItem = (itemId: string) => {
    pushUndoSnapshot(items);
    updateSlotItems((list) => list.filter((it) => it.id !== itemId));
    if (selectedId === itemId) setSelectedId(null);
    if (settingsItemId === itemId) setSettingsItemId(null);
  };

  const addItem = (type: RegularityWidgetType) => {
    const meta = WIDGET_CATALOG.find((c) => c.type === type);
    if (!meta) return;
    pushUndoSnapshot(items);
    const maxZ = items.reduce((m, it) => Math.max(m, it.zIndex), 1);
    const id = `w_${type}_${Date.now().toString(36)}`;
    const newItem: RegularityLayoutItem = {
      id,
      type,
      x: 10,
      y: 10,
      w: meta.defaultW,
      h: meta.defaultH,
      zIndex: maxZ + 1,
      fontScale: 1,
      settings:
        type === 'odometer'
          ? { odometer: { ...DEFAULT_ODOMETER_SETTINGS } }
          : type === 'tnav'
            ? { tnav: { ...DEFAULT_TNAV_SETTINGS } }
            : type === 'reg_ref' || type === 'reg_stage'
              ? { regressive: { ...DEFAULT_REGRESSIVE_SETTINGS } }
              : type === 'roadbook'
                ? { roadbook: { ...DEFAULT_ROADBOOK_SETTINGS } }
                : undefined,
    };
    updateSlotItems((list) => [...list, newItem]);
    setSelectedId(id);
    setShowAddModal(false);
  };

  const createProfile = () => {
    const trimmed = newProfileName.trim();
    if (!trimmed) return;
    const newProf: RegularityLayoutProfile = {
      id: `prof_${Date.now().toString(36)}`,
      name: trimmed,
      slots: JSON.parse(JSON.stringify(activeProfile.slots)),
    };
    updateStore((prev) => ({
      activeProfileId: newProf.id,
      profiles: [...prev.profiles, newProf],
    }));
    setNewProfileName('');
    setShowProfileModal(false);
  };

  const resetActiveSlotToDefault = () => {
    pushUndoSnapshot(items);
    const defaults = getFactoryDefaultSlots(activeProfile.id);
    updateSlotItems(() => JSON.parse(JSON.stringify(defaults[slotKey])));
    setSelectedId(null);
  };

  const slotLabel =
    slotKey === 'navigator_portrait'
      ? 'Navegador · Vertical'
      : slotKey === 'navigator_landscape'
        ? 'Navegador · Horizontal'
        : slotKey === 'pilot_portrait'
          ? 'Piloto · Vertical'
          : 'Piloto · Horizontal';

  const isDaylightProfile = activeProfile.surfaceMode === 'daylight';

  return (
    <div
      className={`relative w-full h-full flex flex-col overflow-hidden ${
        isDaylightProfile ? 'ps-daylight-surface' : ''
      }`}
    >
      {/* Barra superior do Modo de Edição */}
      {isEditing && (
        <div className="shrink-0 bg-[var(--bg-surface)] border-b border-amber-400/60 px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 z-30">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => setShowProfileModal(true)}
              className="min-h-[38px] px-2.5 rounded-lg bg-[var(--bg-elevated)] hover:opacity-90 text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5 border border-[var(--border-color)]"
            >
              <Layers className="w-3.5 h-3.5 text-amber-400" />
              <span className="truncate max-w-[140px]">{activeProfile.name}</span>
            </button>

            {onSlotKeyChange && (
              <select
                value={slotKey}
                onChange={(e) => onSlotKeyChange(e.target.value as LayoutSlotKey)}
                className="min-h-[38px] px-2 rounded-lg bg-[var(--bg-elevated)] text-xs font-bold text-amber-300 border border-[var(--border-color)]"
              >
                <option value="navigator_portrait">Navegador · Vertical</option>
                <option value="navigator_landscape">Navegador · Horizontal</option>
                <option value="pilot_portrait">Piloto · Vertical</option>
                <option value="pilot_landscape">Piloto · Horizontal</option>
              </select>
            )}
            {!onSlotKeyChange && (
              <span className="text-[11px] font-bold text-amber-300 px-2">
                {slotLabel}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={undoStack.length === 0}
              onClick={handleUndo}
              className={`min-h-[38px] px-2.5 rounded-lg border text-xs font-bold flex items-center gap-1 ${
                undoStack.length > 0
                  ? 'bg-[var(--bg-elevated)] hover:opacity-90 border-amber-400/50 text-amber-300'
                  : 'bg-[var(--bg-card)] border-[var(--border-color)] text-[var(--text-secondary)] opacity-45 cursor-not-allowed'
              }`}
              title="Desfazer última alteração"
            >
              <Undo2 className="w-3.5 h-3.5" /> Desfazer
            </button>
            <button
              type="button"
              onClick={() => setShowAddModal(true)}
              className="min-h-[38px] px-2.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-xs font-extrabold text-white flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> Adicionar item
            </button>
            <button
              type="button"
              onClick={resetActiveSlotToDefault}
              className="min-h-[38px] px-2.5 rounded-lg bg-[var(--bg-elevated)] hover:opacity-90 border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] flex items-center gap-1"
              title="Restaurar layout padrão"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Padrão
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedId(null);
                onExitEditing();
              }}
              className="min-h-[38px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-extrabold text-white flex items-center gap-1"
            >
              <Check className="w-3.5 h-3.5" /> Salvar
            </button>
          </div>
        </div>
      )}

      {/* Área livre do Cockpit */}
      <div
        ref={canvasRef}
        onClick={() => {
          if (isEditing) setSelectedId(null);
        }}
        className="relative flex-1 w-full min-h-0 overflow-hidden bg-[var(--bg-app)]"
        style={
          isEditing
            ? {
                backgroundImage: isDaylightProfile
                  ? 'radial-gradient(circle, rgba(9,10,13,0.16) 1px, transparent 1px)'
                  : 'radial-gradient(circle, rgba(148,163,184,0.22) 1px, transparent 1px)',
                backgroundSize: '20px 20px',
              }
            : undefined
        }
      >
        {items.map((item) => {
          const isSelected = isEditing && selectedId === item.id;
          return (
            <div
              key={item.id}
              onPointerDown={(e) => {
                if (isEditing) startDrag(e, item);
              }}
              onClick={(e) => {
                if (!isEditing) return;
                e.stopPropagation();
                setSelectedId(item.id);
              }}
              className={`absolute overflow-visible ${
                isEditing ? 'cursor-move touch-none' : ''
              } ${
                isSelected
                  ? 'ring-2 ring-amber-400 shadow-[0_0_24px_rgba(251,191,36,0.35)]'
                  : isEditing
                    ? 'ring-1 ring-white/25'
                    : ''
              }`}
              style={{
                left: `${item.x}%`,
                top: `${item.y}%`,
                width: `${item.w}%`,
                height: `${item.h}%`,
                zIndex: item.zIndex,
              }}
            >
              <div className="w-full h-full overflow-hidden">
                <RegularityWidgetCard
                  item={item}
                  telemetry={telemetry}
                  callbacks={callbacks}
                  isEditing={isEditing}
                />
              </div>

              {/* Alças Exclusivas de Redimensionamento (Borda Direita, Borda Inferior e Canto) */}
              {isSelected && (
                <>
                  <div
                    onPointerDown={(e) => startResize(e, item, 'right')}
                    className="absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 w-3.5 h-10 rounded-full bg-amber-400 border-2 border-zinc-950 shadow-lg cursor-ew-resize touch-none z-50"
                    title="Redimensionar largura"
                  />
                  <div
                    onPointerDown={(e) => startResize(e, item, 'bottom')}
                    className="absolute bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2 h-3.5 w-10 rounded-full bg-amber-400 border-2 border-zinc-950 shadow-lg cursor-ns-resize touch-none z-50"
                    title="Redimensionar altura"
                  />
                  <div
                    onPointerDown={(e) => startResize(e, item, 'both')}
                    className="absolute -right-2.5 -bottom-2.5 w-8 h-8 rounded-full bg-amber-400 border-2 border-zinc-950 shadow-xl flex items-center justify-center cursor-nwse-resize touch-none z-50"
                    title="Arraste para redimensionar caixa e fonte"
                  >
                    <span className="w-2.5 h-2.5 border-r-2 border-b-2 border-zinc-950" />
                  </div>
                </>
              )}
            </div>
          );
        })}

        {/* Barra Flutuante Branca sempre no topo absoluto (fora dos stacking contexts dos widgets) */}
        {(() => {
          const selectedItem = isEditing ? items.find((it) => it.id === selectedId) : undefined;
          if (!selectedItem) return null;
          const centerLeftPct = Math.max(10, Math.min(90, selectedItem.x + selectedItem.w / 2));
          const topCss =
            selectedItem.y > 14
              ? `calc(${selectedItem.y}% - 44px)`
              : selectedItem.y + selectedItem.h < 84
                ? `calc(${selectedItem.y + selectedItem.h}% + 6px)`
                : '8px';
          return (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              className="pointer-events-auto absolute -translate-x-1/2 bg-white text-zinc-900 rounded-xl shadow-2xl border border-zinc-200 px-1 py-1 flex items-center gap-0.5 z-[9999] max-w-[calc(100%-12px)] overflow-x-auto whitespace-nowrap"
              style={{
                left: `clamp(142px, ${centerLeftPct}%, calc(100% - 142px))`,
                top: topCss,
              }}
            >
              <button
                type="button"
                onClick={() => bringForward(selectedItem)}
                className="px-1.5 py-1.5 rounded-lg hover:bg-zinc-100 text-[10px] font-bold flex items-center gap-0.5"
                title="Mover para cima (+1 camada)"
              >
                <ArrowUp className="w-3.5 h-3.5" /> +1
              </button>
              <button
                type="button"
                onClick={() => sendBackward(selectedItem)}
                className="px-1.5 py-1.5 rounded-lg hover:bg-zinc-100 text-[10px] font-bold flex items-center gap-0.5"
                title="Mover para baixo (-1 camada)"
              >
                <ArrowDown className="w-3.5 h-3.5" /> -1
              </button>
              <button
                type="button"
                onClick={() => bringToFront(selectedItem)}
                className="px-1.5 py-1.5 rounded-lg hover:bg-zinc-100 text-[10px] font-bold flex items-center gap-0.5"
                title="Trazer para frente (Topo)"
              >
                <ArrowUpToLine className="w-3.5 h-3.5" /> Topo
              </button>
              <button
                type="button"
                onClick={() => sendToBack(selectedItem)}
                className="px-1.5 py-1.5 rounded-lg hover:bg-zinc-100 text-[10px] font-bold flex items-center gap-0.5"
                title="Enviar para trás (Fundo)"
              >
                <ArrowDownToLine className="w-3.5 h-3.5" /> Fundo
              </button>
              <div className="w-px h-4 bg-zinc-200 mx-0.5" />
              <button
                type="button"
                onClick={() => {
                  pushUndoSnapshot(items);
                  setSettingsItemId(selectedItem.id);
                }}
                className="px-2 py-1.5 rounded-lg hover:bg-zinc-100 text-[10px] font-bold text-sky-700 flex items-center gap-0.5"
                title="Ajustes do item"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" /> Ajustes
              </button>
              <button
                type="button"
                onClick={() => removeItem(selectedItem.id)}
                className="px-1.5 py-1.5 rounded-lg hover:bg-rose-50 text-[10px] font-bold text-rose-600 flex items-center gap-0.5"
                title="Remover item"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })()}

        {/* Linhas Guias Rosa (#EC4899) de Alinhamento Magnético */}
        {isEditing &&
          snapGuides.verticalPcts.map((pct, i) => (
            <div
              key={`vg-${i}-${pct}`}
              className="pointer-events-none absolute top-0 bottom-0 z-50 border-l-2 border-dashed border-pink-500 shadow-[0_0_8px_rgba(236,72,153,0.75)]"
              style={{ left: `${pct}%` }}
            />
          ))}
        {isEditing &&
          snapGuides.horizontalPcts.map((pct, i) => (
            <div
              key={`hg-${i}-${pct}`}
              className="pointer-events-none absolute left-0 right-0 z-50 border-t-2 border-dashed border-pink-500 shadow-[0_0_8px_rgba(236,72,153,0.75)]"
              style={{ top: `${pct}%` }}
            />
          ))}
      </div>

      {/* Modal "+ Adicionar item" */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
          <div className="w-full max-w-lg bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-t-2xl sm:rounded-2xl overflow-hidden max-h-[92dvh] flex flex-col shadow-2xl">
            <div className="shrink-0 px-4 py-3 border-b border-[var(--border-color)] flex items-center justify-between">
              <h3 className="text-sm font-black uppercase tracking-wider text-[var(--text-primary)]">
                + Adicionar Item ao Cockpit
              </h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-2 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 flex-1 min-h-0 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2">
              {WIDGET_CATALOG.map((w) => (
                <button
                  key={w.type}
                  type="button"
                  onClick={() => addItem(w.type)}
                  className="text-left p-3 min-h-[44px] rounded-xl bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] border border-[var(--border-color)] transition-colors"
                >
                  <div className="text-xs font-extrabold text-amber-300 uppercase">
                    {w.label}
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-snug">
                    {w.description}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Modal Layout da Tela (Galeria de 6 Perfis de Fábrica + Perfis Personalizados) */}
      {showProfileModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
          <div className="w-full max-w-4xl bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-t-2xl sm:rounded-2xl overflow-hidden flex flex-col max-h-[92dvh] shadow-2xl">
            <div className="shrink-0 px-4 py-3 border-b border-[var(--border-color)] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-black uppercase tracking-wider text-[var(--text-primary)]">
                  Layout da Tela · Galeria PitStop ({store.profiles.length} Perfis)
                </h3>
                <p className="text-[11px] text-[var(--text-secondary)]">
                  Escolha um dos 6 layouts profissionais de fábrica ou crie o seu próprio layout livre.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowProfileModal(false)}
                className="p-2 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 flex-1 min-h-0 overflow-y-auto space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {store.profiles.map((prof) => {
                  const isActive = prof.id === store.activeProfileId;
                  const portraitSlot = slotKey.startsWith('pilot') ? 'pilot_portrait' : 'navigator_portrait';
                  const landscapeSlot = slotKey.startsWith('pilot') ? 'pilot_landscape' : 'navigator_landscape';
                  const portraitItems = prof.slots[portraitSlot] || [];
                  const landscapeItems = prof.slots[landscapeSlot] || [];
                  const isProfDaylight = prof.surfaceMode === 'daylight';

                  return (
                    <div
                      key={prof.id}
                      className={`rounded-2xl border p-3 transition flex flex-col justify-between gap-2.5 ${
                        isActive
                          ? 'bg-amber-500/10 border-amber-400 shadow-[0_0_20px_rgba(251,191,36,0.18)]'
                          : 'bg-[var(--bg-card)] border-[var(--border-color)]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-black text-[var(--text-primary)] leading-tight">
                            {prof.name}
                          </div>
                          <div className="text-[10px] font-bold uppercase text-[var(--text-secondary)] mt-0.5">
                            {prof.builtIn ? 'Layout de Fábrica' : 'Layout Personalizado'}
                            {isProfDaylight ? ' · Sol Forte' : ''}
                            {prof.tallBottomBar ? ' · Botões Luvas' : ''}
                          </div>
                          {prof.description && (
                            <p className="text-[11px] text-[var(--text-secondary)] mt-1 leading-snug line-clamp-2">
                              {prof.description}
                            </p>
                          )}
                        </div>
                        {isActive && (
                          <span className="shrink-0 px-2 py-0.5 rounded bg-amber-400 text-zinc-950 text-[10px] font-black uppercase">
                            Ativo
                          </span>
                        )}
                      </div>

                      {/* Mini-Previews Visuais Vertical e Horizontal */}
                      <div className="flex items-center gap-3 justify-center py-1">
                        <div className="flex flex-col items-center gap-1">
                          <div
                            className={`relative w-14 h-24 rounded-md border overflow-hidden ${
                              isProfDaylight
                                ? 'border-zinc-400 bg-white'
                                : 'border-[var(--border-color)] bg-[var(--bg-app)]'
                            }`}
                          >
                            {portraitItems.map((it) => (
                              <div
                                key={it.id}
                                className={`absolute border ${
                                  it.type === 'tnav'
                                    ? 'border-amber-400 bg-amber-400/25'
                                    : isProfDaylight
                                      ? 'border-zinc-400 bg-zinc-200/80'
                                      : 'border-white/25 bg-zinc-700/70'
                                }`}
                                style={{
                                  left: `${it.x}%`,
                                  top: `${it.y}%`,
                                  width: `${it.w}%`,
                                  height: `${it.h}%`,
                                }}
                              />
                            ))}
                          </div>
                          <span className="text-[9px] font-bold uppercase text-[var(--text-secondary)]">
                            Vertical
                          </span>
                        </div>

                        <div className="flex flex-col items-center gap-1">
                          <div
                            className={`relative w-24 h-14 rounded-md border overflow-hidden ${
                              isProfDaylight
                                ? 'border-zinc-400 bg-white'
                                : 'border-[var(--border-color)] bg-[var(--bg-app)]'
                            }`}
                          >
                            {landscapeItems.map((it) => (
                              <div
                                key={it.id}
                                className={`absolute border ${
                                  it.type === 'tnav'
                                    ? 'border-amber-400 bg-amber-400/25'
                                    : isProfDaylight
                                      ? 'border-zinc-400 bg-zinc-200/80'
                                      : 'border-white/25 bg-zinc-700/70'
                                }`}
                                style={{
                                  left: `${it.x}%`,
                                  top: `${it.y}%`,
                                  width: `${it.w}%`,
                                  height: `${it.h}%`,
                                }}
                              />
                            ))}
                          </div>
                          <span className="text-[9px] font-bold uppercase text-[var(--text-secondary)]">
                            Horizontal
                          </span>
                        </div>
                      </div>

                      {/* Ações do Card */}
                      <div className="flex items-center gap-1.5 pt-1 border-t border-[var(--border-color)]">
                        <button
                          type="button"
                          onClick={() => {
                            updateStore((prev) => ({ ...prev, activeProfileId: prof.id }));
                            setShowProfileModal(false);
                          }}
                          className={`flex-1 min-h-[36px] rounded-lg text-[11px] font-black uppercase ${
                            isActive
                              ? 'bg-emerald-600 text-white'
                              : 'bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[var(--text-primary)]'
                          }`}
                        >
                          {isActive ? 'Selecionado' : 'Selecionar'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            updateStore((prev) => ({ ...prev, activeProfileId: prof.id }));
                            setShowProfileModal(false);
                          }}
                          className="min-h-[36px] px-2.5 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[11px] font-bold"
                        >
                          Editar
                        </button>
                        {!prof.builtIn && store.profiles.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              updateStore((prev) => {
                                const filtered = prev.profiles.filter((p) => p.id !== prof.id);
                                return {
                                  activeProfileId:
                                    prev.activeProfileId === prof.id
                                      ? filtered[0].id
                                      : prev.activeProfileId,
                                  profiles: filtered,
                                };
                              })
                            }
                            className="min-h-[36px] px-2 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-400"
                            title="Excluir layout"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="pt-3 border-t border-[var(--border-color)] flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={newProfileName}
                  onChange={(e) => setNewProfileName(e.target.value)}
                  placeholder="Nome do novo layout (ex: Noturno Piloto)"
                  className="flex-1 min-h-[42px] px-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-sm text-[var(--text-primary)]"
                />
                <button
                  type="button"
                  onClick={createProfile}
                  className="min-h-[42px] px-4 rounded-xl bg-amber-400 text-zinc-950 text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-4 h-4" /> Criar novo layout
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bottom Sheet de Ajustes do Item */}
      {settingsItem && (
        <WidgetSettingsBottomSheet
          item={settingsItem}
          onClose={() => setSettingsItemId(null)}
          onChange={(updatedItem) =>
            updateSlotItems((list) =>
              list.map((it) => (it.id === updatedItem.id ? updatedItem : it))
            )
          }
        />
      )}
    </div>
  );
};

const WidgetSettingsBottomSheet: React.FC<{
  item: RegularityLayoutItem;
  onClose: () => void;
  onChange: (next: RegularityLayoutItem) => void;
}> = ({ item, onClose, onChange }) => {
  const odoCfg = { ...DEFAULT_ODOMETER_SETTINGS, ...(item.settings?.odometer || {}) };
  const tnavCfg = { ...DEFAULT_TNAV_SETTINGS, ...(item.settings?.tnav || {}) };
  const regCfg = { ...DEFAULT_REGRESSIVE_SETTINGS, ...(item.settings?.regressive || {}) };
  const rbCfg = { ...DEFAULT_ROADBOOK_SETTINGS, ...(item.settings?.roadbook || {}) };

  const label = WIDGET_CATALOG.find((w) => w.type === item.type)?.label || item.type;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <div className="w-full max-w-xl bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-t-2xl sm:rounded-2xl max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl">
        <div className="shrink-0 px-4 py-3 border-b border-[var(--border-color)] flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400">
              Ajustes do Item
            </span>
            <h4 className="text-base font-black text-[var(--text-primary)]">{label}</h4>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-xl bg-emerald-600 text-white text-xs font-extrabold uppercase"
          >
            Concluir
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
        {/* Escala de Fonte Comum */}
        <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-1.5">
          <div className="flex justify-between text-xs font-bold text-[var(--text-primary)]">
            <span>Tamanho da Fonte</span>
            <span className="font-mono text-amber-300">
              {Math.round((item.fontScale || 1) * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={0.65}
            max={2.2}
            step={0.05}
            value={item.fontScale || 1}
            onChange={(e) =>
              onChange({ ...item, fontScale: Number(e.target.value) })
            }
            className="w-full accent-amber-400"
          />
        </div>

        {/* Ajustes específicos do Odômetro */}
        {item.type === 'odometer' && (
          <div className="space-y-3">
            <label className="flex items-center justify-between p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-sm font-semibold text-[var(--text-primary)]">
              <span>Ocultar 3ª casa decimal</span>
              <input
                type="checkbox"
                checked={odoCfg.hideThirdDecimal}
                onChange={(e) =>
                  onChange({
                    ...item,
                    settings: {
                      ...item.settings,
                      odometer: { ...odoCfg, hideThirdDecimal: e.target.checked },
                    },
                  })
                }
                className="w-5 h-5 accent-amber-400"
              />
            </label>
            <label className="flex items-center justify-between p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-sm font-semibold text-[var(--text-primary)]">
              <span>Exibir Odômetro Parcial</span>
              <input
                type="checkbox"
                checked={odoCfg.showPartial}
                onChange={(e) =>
                  onChange({
                    ...item,
                    settings: {
                      ...item.settings,
                      odometer: { ...odoCfg, showPartial: e.target.checked },
                    },
                  })
                }
                className="w-5 h-5 accent-amber-400"
              />
            </label>
            <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-2">
              <div className="text-xs font-bold uppercase text-[var(--text-secondary)]">
                Formato do Parcial
              </div>
              <div className="grid grid-cols-4 gap-2">
                {(['0.001', '0.01', '1m', '10m'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() =>
                      onChange({
                        ...item,
                        settings: {
                          ...item.settings,
                          odometer: { ...odoCfg, partialFormat: fmt },
                        },
                      })
                    }
                    className={`min-h-[40px] rounded-lg text-xs font-mono font-bold border ${
                      odoCfg.partialFormat === fmt
                        ? 'bg-amber-400 text-zinc-950 border-amber-300'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-color)]'
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Ajustes específicos do T.Nav */}
        {item.type === 'tnav' && (
          <div className="space-y-3">
            <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-2">
              <div className="text-xs font-bold uppercase text-[var(--text-secondary)]">
                Formato de Exibição
              </div>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { id: 'tenths', label: 'Décimos (0.0s)' },
                  { id: 'seconds', label: 'Segundos (0s)' },
                  { id: 'seconds_decimal', label: 'Centésimos (0.00s)' },
                  { id: 'min100', label: "Min. Centesimal (0.00')" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      onChange({
                        ...item,
                        settings: {
                          ...item.settings,
                          tnav: {
                            ...tnavCfg,
                            format: opt.id as typeof tnavCfg.format,
                          },
                        },
                      })
                    }
                    className={`min-h-[40px] px-2 rounded-lg text-xs font-bold border ${
                      tnavCfg.format === opt.id
                        ? 'bg-amber-400 text-zinc-950 border-amber-300'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-color)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Barra de Projeção Bidirecional */}
            <label className="flex items-center justify-between p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-sm font-semibold text-[var(--text-primary)]">
              <span>Exibir barra de projeção (Esquerda/Direita)</span>
              <input
                type="checkbox"
                checked={tnavCfg.showBar}
                onChange={(e) =>
                  onChange({
                    ...item,
                    settings: {
                      ...item.settings,
                      tnav: { ...tnavCfg, showBar: e.target.checked },
                    },
                  })
                }
                className="w-5 h-5 accent-amber-400"
              />
            </label>

            {tnavCfg.showBar && (
              <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-2.5">
                <div className="text-xs font-bold uppercase text-[var(--text-secondary)]">
                  Escala Máxima da Barra
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {([5, 10, 20, 60] as const).map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() =>
                        onChange({
                          ...item,
                          settings: {
                            ...item.settings,
                            tnav: { ...tnavCfg, barMaxSec: sec },
                          },
                        })
                      }
                      className={`min-h-[40px] rounded-lg text-xs font-mono font-bold border ${
                        tnavCfg.barMaxSec === sec
                          ? 'bg-amber-400 text-zinc-950 border-amber-300'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-color)]'
                      }`}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <label className="p-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-color)] flex items-center justify-between gap-2 text-[11px] font-bold text-[var(--text-primary)]">
                    <span>Barra Adiant. (-) Esq.</span>
                    <input
                      type="color"
                      value={tnavCfg.earlyBarColor}
                      onChange={(e) =>
                        onChange({
                          ...item,
                          settings: {
                            ...item.settings,
                            tnav: { ...tnavCfg, earlyBarColor: e.target.value },
                          },
                        })
                      }
                      className="w-8 h-7 rounded bg-transparent cursor-pointer"
                    />
                  </label>
                  <label className="p-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-color)] flex items-center justify-between gap-2 text-[11px] font-bold text-[var(--text-primary)]">
                    <span>Barra Atras. (+) Dir.</span>
                    <input
                      type="color"
                      value={tnavCfg.lateBarColor}
                      onChange={(e) =>
                        onChange({
                          ...item,
                          settings: {
                            ...item.settings,
                            tnav: { ...tnavCfg, lateBarColor: e.target.value },
                          },
                        })
                      }
                      className="w-8 h-7 rounded bg-transparent cursor-pointer"
                    />
                  </label>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)]">
                <label className="text-[11px] font-bold text-emerald-400 block mb-1">
                  Limite Adiantado (s)
                </label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="10"
                  value={tnavCfg.earlyThresholdSec}
                  onChange={(e) =>
                    onChange({
                      ...item,
                      settings: {
                        ...item.settings,
                        tnav: {
                          ...tnavCfg,
                          earlyThresholdSec: Math.max(0, Number(e.target.value) || 0),
                        },
                      },
                    })
                  }
                  className="w-full min-h-[40px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[var(--text-primary)] font-mono"
                />
              </div>
              <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)]">
                <label className="text-[11px] font-bold text-rose-400 block mb-1">
                  Limite Atrasado (s)
                </label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="10"
                  value={tnavCfg.lateThresholdSec}
                  onChange={(e) =>
                    onChange({
                      ...item,
                      settings: {
                        ...item.settings,
                        tnav: {
                          ...tnavCfg,
                          lateThresholdSec: Math.max(0, Number(e.target.value) || 0),
                        },
                      },
                    })
                  }
                  className="w-full min-h-[40px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[var(--text-primary)] font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <label className="p-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] flex flex-col items-center gap-1.5 text-[11px] font-bold text-[var(--text-secondary)]">
                <span>Fundo Adiant.</span>
                <input
                  type="color"
                  value={tnavCfg.earlyBgColor}
                  onChange={(e) =>
                    onChange({
                      ...item,
                      settings: {
                        ...item.settings,
                        tnav: { ...tnavCfg, earlyBgColor: e.target.value },
                      },
                    })
                  }
                  className="w-10 h-8 rounded bg-transparent cursor-pointer"
                />
              </label>
              <div className="p-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] flex flex-col items-center gap-1 text-[11px] font-bold text-[var(--text-secondary)]">
                <span>Zerado (0.0s)</span>
                <input
                  type="color"
                  value={
                    !tnavCfg.onTimeBgColor || tnavCfg.onTimeBgColor === 'auto'
                      ? '#FACC15'
                      : tnavCfg.onTimeBgColor
                  }
                  onChange={(e) =>
                    onChange({
                      ...item,
                      settings: {
                        ...item.settings,
                        tnav: { ...tnavCfg, onTimeBgColor: e.target.value },
                      },
                    })
                  }
                  className="w-10 h-7 rounded bg-transparent cursor-pointer"
                />
                <button
                  type="button"
                  onClick={() =>
                    onChange({
                      ...item,
                      settings: {
                        ...item.settings,
                        tnav: { ...tnavCfg, onTimeBgColor: '#FACC15' },
                      },
                    })
                  }
                  className="text-[10px] font-bold text-amber-300 underline"
                >
                  Amarelo Padrão
                </button>
              </div>
              <label className="p-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] flex flex-col items-center gap-1.5 text-[11px] font-bold text-[var(--text-secondary)]">
                <span>Fundo Atras.</span>
                <input
                  type="color"
                  value={tnavCfg.lateBgColor}
                  onChange={(e) =>
                    onChange({
                      ...item,
                      settings: {
                        ...item.settings,
                        tnav: { ...tnavCfg, lateBgColor: e.target.value },
                      },
                    })
                  }
                  className="w-10 h-8 rounded bg-transparent cursor-pointer"
                />
              </label>
            </div>
          </div>
        )}

        {/* Ajustes de Regressivos */}
        {(item.type === 'reg_ref' || item.type === 'reg_stage') && (
          <div className="space-y-3">
            <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-2">
              <div className="text-xs font-bold uppercase text-[var(--text-secondary)]">
                Precisão em Metros
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(['1m', '10m'] as const).map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() =>
                      onChange({
                        ...item,
                        settings: {
                          ...item.settings,
                          regressive: { ...regCfg, unit: u },
                        },
                      })
                    }
                    className={`min-h-[40px] rounded-lg text-xs font-bold border ${
                      regCfg.unit === u
                        ? 'bg-amber-400 text-zinc-950 border-amber-300'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-color)]'
                    }`}
                  >
                    De {u} em {u}
                  </button>
                ))}
              </div>
            </div>
            <label className="flex items-center justify-between p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-sm font-semibold text-[var(--text-primary)]">
              <span>Barra visual 50m</span>
              <input
                type="checkbox"
                checked={regCfg.showProgressBar}
                onChange={(e) =>
                  onChange({
                    ...item,
                    settings: {
                      ...item.settings,
                      regressive: { ...regCfg, showProgressBar: e.target.checked },
                    },
                  })
                }
                className="w-5 h-5 accent-amber-400"
              />
            </label>
          </div>
        )}

        {/* Ajustes da Planilha Digital */}
        {item.type === 'roadbook' && (
          <div className="space-y-3">
            <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-2">
              <div className="text-xs font-bold uppercase text-[var(--text-secondary)]">
                Posição das Observações
              </div>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'above', label: 'Acima' },
                  { id: 'side', label: 'Ao Lado' },
                  { id: 'none', label: 'Ocultar' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      onChange({
                        ...item,
                        settings: {
                          ...item.settings,
                          roadbook: {
                            ...rbCfg,
                            obsPlacement: opt.id as typeof rbCfg.obsPlacement,
                          },
                        },
                      })
                    }
                    className={`min-h-[40px] rounded-lg text-xs font-bold border ${
                      rbCfg.obsPlacement === opt.id
                        ? 'bg-amber-400 text-zinc-950 border-amber-300'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-color)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {rbCfg.obsPlacement === 'side' && (
              <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-2">
                <div className="flex justify-between text-xs font-bold text-[var(--text-primary)]">
                  <span>Largura da coluna de Observação</span>
                  <span className="font-mono text-amber-300">{rbCfg.obsWidthPct}%</span>
                </div>
                <input
                  type="range"
                  min={35}
                  max={80}
                  step={5}
                  value={rbCfg.obsWidthPct}
                  onChange={(e) =>
                    onChange({
                      ...item,
                      settings: {
                        ...item.settings,
                        roadbook: { ...rbCfg, obsWidthPct: Number(e.target.value) },
                      },
                    })
                  }
                  className="w-full accent-amber-400"
                />
              </div>
            )}

            {rbCfg.obsPlacement === 'above' && (
              <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-2">
                <div className="flex justify-between text-xs font-bold text-[var(--text-primary)]">
                  <span>Altura da faixa de Observação (Acima)</span>
                  <span className="font-mono text-amber-300">{rbCfg.obsAboveHeightPx ?? 36}px</span>
                </div>
                <input
                  type="range"
                  min={24}
                  max={84}
                  step={2}
                  value={rbCfg.obsAboveHeightPx ?? 36}
                  onChange={(e) =>
                    onChange({
                      ...item,
                      settings: {
                        ...item.settings,
                        roadbook: { ...rbCfg, obsAboveHeightPx: Number(e.target.value) },
                      },
                    })
                  }
                  className="w-full accent-amber-400"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-1.5">
                <div className="text-[11px] font-bold text-[var(--text-secondary)]">
                  Anteriores Visíveis
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {([0, 1, 2, 3] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() =>
                        onChange({
                          ...item,
                          settings: {
                            ...item.settings,
                            roadbook: { ...rbCfg, prevVisibleCount: n },
                          },
                        })
                      }
                      className={`min-h-[36px] rounded-lg text-xs font-mono font-bold border ${
                        rbCfg.prevVisibleCount === n
                          ? 'bg-amber-400 text-zinc-950 border-amber-300'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-color)]'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-1.5">
                <div className="text-[11px] font-bold text-[var(--text-secondary)]">
                  Próximas Visíveis
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {([1, 2, 3, 4] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() =>
                        onChange({
                          ...item,
                          settings: {
                            ...item.settings,
                            roadbook: { ...rbCfg, nextVisibleCount: n },
                          },
                        })
                      }
                      className={`min-h-[36px] rounded-lg text-xs font-mono font-bold border ${
                        rbCfg.nextVisibleCount === n
                          ? 'bg-amber-400 text-zinc-950 border-amber-300'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-color)]'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)]">
                <div className="flex justify-between text-[11px] font-bold text-[var(--text-secondary)] mb-1">
                  <span>Tamanho Anteriores</span>
                  <span className="font-mono text-amber-300">{rbCfg.prevScalePct}%</span>
                </div>
                <input
                  type="range"
                  min={60}
                  max={120}
                  step={5}
                  value={rbCfg.prevScalePct}
                  onChange={(e) =>
                    onChange({
                      ...item,
                      settings: {
                        ...item.settings,
                        roadbook: { ...rbCfg, prevScalePct: Number(e.target.value) },
                      },
                    })
                  }
                  className="w-full accent-amber-400"
                />
              </div>

              <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)]">
                <div className="flex justify-between text-[11px] font-bold text-[var(--text-secondary)] mb-1">
                  <span>Tamanho Próximas</span>
                  <span className="font-mono text-amber-300">{rbCfg.nextScalePct}%</span>
                </div>
                <input
                  type="range"
                  min={70}
                  max={130}
                  step={5}
                  value={rbCfg.nextScalePct}
                  onChange={(e) =>
                    onChange({
                      ...item,
                      settings: {
                        ...item.settings,
                        roadbook: { ...rbCfg, nextScalePct: Number(e.target.value) },
                      },
                    })
                  }
                  className="w-full accent-amber-400"
                />
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-1.5">
              <div className="flex justify-between text-xs font-bold text-[var(--text-primary)]">
                <span>Tamanho do Desenho da Tulipa</span>
                <span className="font-mono text-amber-300">{rbCfg.tulipaScalePct}%</span>
              </div>
              <input
                type="range"
                min={70}
                max={140}
                step={5}
                value={rbCfg.tulipaScalePct}
                onChange={(e) =>
                  onChange({
                    ...item,
                    settings: {
                      ...item.settings,
                      roadbook: { ...rbCfg, tulipaScalePct: Number(e.target.value) },
                    },
                  })
                }
                className="w-full accent-amber-400"
              />
            </div>

            <label className="flex items-center justify-between p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-sm font-semibold text-[var(--text-primary)]">
              <span>Mostrar Parcial na linha (+0.35)</span>
              <input
                type="checkbox"
                checked={rbCfg.showPartialOnRow}
                onChange={(e) =>
                  onChange({
                    ...item,
                    settings: {
                      ...item.settings,
                      roadbook: { ...rbCfg, showPartialOnRow: e.target.checked },
                    },
                  })
                }
                className="w-5 h-5 accent-amber-400"
              />
            </label>

            <label className="flex items-center justify-between p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-sm font-semibold text-[var(--text-primary)]">
              <span>Mostrar Nº da Referência (#1, #2...)</span>
              <input
                type="checkbox"
                checked={rbCfg.showRefNumberOnRow}
                onChange={(e) =>
                  onChange({
                    ...item,
                    settings: {
                      ...item.settings,
                      roadbook: { ...rbCfg, showRefNumberOnRow: e.target.checked },
                    },
                  })
                }
                className="w-5 h-5 accent-amber-400"
              />
            </label>

            <label className="flex items-center justify-between p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] text-sm font-semibold text-[var(--text-primary)]">
              <span>Mostrar Horário Ideal na tulipa (00:01:25)</span>
              <input
                type="checkbox"
                checked={rbCfg.showIdealTimeOnRow}
                onChange={(e) =>
                  onChange({
                    ...item,
                    settings: {
                      ...item.settings,
                      roadbook: { ...rbCfg, showIdealTimeOnRow: e.target.checked },
                    },
                  })
                }
                className="w-5 h-5 accent-amber-400"
              />
            </label>
          </div>
        )}
        </div>
      </div>
    </div>
  );
};
