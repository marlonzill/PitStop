import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { jsPDF } from 'jspdf';
import type {
  DataloggerSubmission,
  ParsedRoadbook,
  RallyCategory,
  RallyEvent,
  RoadbookSpeedMode,
  RoadbookTulipa,
  TeamRegistration,
} from '../types/rally';
import { TulipaDiagram, inferTulipaIconFromRow } from '../components/TulipaDiagram';
import { normalizeDataloggerSubmissionCba } from './dataloggerEngine';
import {
  calculateRoadbookIdealTimes,
  formatElapsedMs,
  formatIdealSingleHourCentisMs,
  formatTdnDurationLabel,
  getAferBannerLabel,
  getRaceMilestoneLabel,
  getTulipaTdnMsForTier,
  resolveEventCategories,
  resolveTulipaAferMode,
  roadbookSupportsAbcSpeeds,
} from './rallyEngine';
import { parseNavigationBuffer } from './roadbookFormats';

export interface PitstopEventPackageV1 {
  format: 'pitstop-event-v1';
  version: 1;
  exportedAtIso: string;
  event: RallyEvent;
}

export type UniversalRaceImportResult =
  | { kind: 'event_package'; event: RallyEvent }
  | { kind: 'roadbook'; roadbook: ParsedRoadbook };

function sanitizeFileSlug(raw: string): string {
  return (
    raw
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60) || 'pitstop_rally'
  );
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export async function saveOrShareGeneratedFile(opts: {
  filename: string;
  mimeType: string;
  data: Uint8Array | string;
  shareTitle?: string;
}): Promise<void> {
  const bytes =
    typeof opts.data === 'string'
      ? new TextEncoder().encode(opts.data)
      : opts.data;

  if (Capacitor.isNativePlatform()) {
    try {
      const base64 = uint8ArrayToBase64(bytes);
      const written = await Filesystem.writeFile({
        path: opts.filename,
        data: base64,
        directory: Directory.Cache,
        recursive: true,
      });
      await Share.share({
        title: opts.shareTitle || opts.filename,
        text: `${opts.shareTitle || opts.filename} — GUFO Rally`,
        url: written.uri,
        dialogTitle: 'Compartilhar arquivo oficial',
      });
      return;
    } catch {
      // Fallback para download Web caso Filesystem/Share falhe
    }
  }

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: opts.mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = opts.filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function loadImageFromSrc(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

const GUFO_EMBLEM_SRC = '/assets/aistudio/image_64fc9a1d_47558f03.jpg';
let cachedGufoEmblemPng: string | null = null;

async function ensureGufoEmblemPng(): Promise<string | null> {
  if (cachedGufoEmblemPng) return cachedGufoEmblemPng;
  try {
    const img = await loadImageFromSrc(GUFO_EMBLEM_SRC);
    const size = 160;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(img, 0, 0, size, size);
    cachedGufoEmblemPng = canvas.toDataURL('image/png');
    return cachedGufoEmblemPng;
  } catch {
    return null;
  }
}

async function rasterizeTulipaToPngDataUrl(
  row: RoadbookTulipa,
  cache: Map<string, string>
): Promise<string | null> {
  if (row.imageDataUrl) {
    const cached = cache.get(row.imageDataUrl);
    if (cached) return cached;
    try {
      const img = await loadImageFromSrc(row.imageDataUrl);
      const canvas = document.createElement('canvas');
      canvas.width = 192;
      canvas.height = 192;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, 192, 192);
        const scale = Math.min(180 / (img.width || 180), 180 / (img.height || 180));
        const dw = (img.width || 180) * scale;
        const dh = (img.height || 180) * scale;
        ctx.drawImage(img, (192 - dw) / 2, (192 - dh) / 2, dw, dh);
        const png = canvas.toDataURL('image/png');
        cache.set(row.imageDataUrl, png);
        return png;
      }
    } catch {
      // fallback to SVG diagram
    }
  }

  const cacheKey = JSON.stringify({
    icon: inferTulipaIconFromRow(row),
    custom: row.customTulipaSvg || null,
    comp: row.tulipaComposition || null,
  });
  const cachedSvg = cache.get(cacheKey);
  if (cachedSvg) return cachedSvg;

  const host = document.createElement('div');
  host.style.position = 'fixed';
  host.style.left = '-9999px';
  host.style.top = '-9999px';
  host.style.width = '192px';
  host.style.height = '192px';
  document.body.appendChild(host);

  const root = createRoot(host);
  try {
    flushSync(() => {
      root.render(
        React.createElement(TulipaDiagram, {
          icon: inferTulipaIconFromRow(row),
          customSvg: row.customTulipaSvg,
          composition: row.tulipaComposition,
          size: 192,
        })
      );
    });

    const svgEl = host.querySelector('svg');
    if (!svgEl) return null;
    svgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    svgEl.setAttribute('width', '192');
    svgEl.setAttribute('height', '192');
    const serialized = new XMLSerializer().serializeToString(svgEl);
    const svgBlob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
    const svgUrl = URL.createObjectURL(svgBlob);
    try {
      const img = await loadImageFromSrc(svgUrl);
      const canvas = document.createElement('canvas');
      canvas.width = 192;
      canvas.height = 192;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, 192, 192);
      ctx.drawImage(img, 0, 0, 192, 192);
      const png = canvas.toDataURL('image/png');
      cache.set(cacheKey, png);
      return png;
    } finally {
      URL.revokeObjectURL(svgUrl);
    }
  } catch {
    return null;
  } finally {
    root.unmount();
    host.remove();
  }
}

function drawSkullVector(doc: jsPDF, cx: number, cy: number, radius = 2.1): void {
  // Crânio preto + olhos brancos em alta definição vetorial
  doc.setFillColor(20, 20, 22);
  doc.circle(cx, cy - radius * 0.2, radius, 'F');
  doc.rect(cx - radius * 0.52, cy + radius * 0.4, radius * 1.04, radius * 0.65, 'F');
  doc.setFillColor(255, 255, 255);
  doc.circle(cx - radius * 0.36, cy - radius * 0.25, radius * 0.26, 'F');
  doc.circle(cx + radius * 0.36, cy - radius * 0.25, radius * 0.26, 'F');
  doc.setDrawColor(255, 255, 255);
  doc.setLineWidth(0.22);
  doc.line(cx - radius * 0.22, cy + radius * 0.55, cx - radius * 0.22, cy + radius * 1.0);
  doc.line(cx + radius * 0.22, cy + radius * 0.55, cx + radius * 0.22, cy + radius * 1.0);
}

function drawPitstopDocumentHeader(
  doc: jsPDF,
  opts: {
    docTitle: string;
    eventName: string;
    dateStr: string;
    locationStr?: string;
    subtitleRight?: string;
  }
): number {
  // Faixa superior GUFO Rally
  doc.setFillColor(16, 17, 22);
  doc.rect(10, 10, 190, 22, 'F');

  // Emblema oficial GUFO (cabeça com capacete e microfone)
  if (cachedGufoEmblemPng) {
    try {
      doc.addImage(cachedGufoEmblemPng, 'PNG', 12.5, 11.8, 12.6, 12.6);
    } catch {
      doc.setFillColor(225, 6, 0);
      doc.circle(18.8, 18.1, 6, 'F');
    }
  } else {
    doc.setFillColor(225, 6, 0);
    doc.circle(18.8, 18.1, 6, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.text('GUFO', 18.8, 19.1, { align: 'center' });
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('GUFO Rally', 27.5, 17.2);

  doc.setFontSize(6.2);
  doc.setTextColor(251, 191, 36);
  doc.text('ROTAS NA MEDIDA EXATA', 27.5, 21.1);

  doc.setFontSize(7.4);
  doc.setTextColor(251, 191, 36);
  doc.text(opts.docTitle.toUpperCase(), 13, 29.1);

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(10.5);
  doc.text(opts.eventName.slice(0, 44), 84, 17.6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(200, 205, 214);
  const metaLine = [opts.dateStr, opts.locationStr].filter(Boolean).join(' · ');
  doc.text(metaLine.slice(0, 56), 84, 23.2);

  if (opts.subtitleRight) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.setTextColor(251, 191, 36);
    doc.text(opts.subtitleRight, 197, 17.2, { align: 'right' });
  }

  return 34;
}

function stampPageNumbers(doc: jsPDF, generatedLabel: string): void {
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i += 1) {
    doc.setPage(i);
    // Paginação no canto superior direito do cabeçalho
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(255, 255, 255);
    doc.text(`Página ${i} de ${totalPages}`, 197, 29.1, { align: 'right' });

    // Rodapé discreto GUFO Rally
    doc.setDrawColor(210, 214, 220);
    doc.setLineWidth(0.25);
    doc.line(10, 286, 200, 286);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(110, 115, 125);
    doc.text(
      `GUFO Rally · Rotas na medida exata · ${generatedLabel}`,
      10,
      290.5
    );
    doc.text(`Pág. ${i}/${totalPages}`, 200, 290.5, { align: 'right' });
  }
}

type ObsBlockKind = 'stage_banner' | 'black_banner' | 'plain';

interface ObsRenderBlock {
  kind: ObsBlockKind;
  lines: string[];
}

function classifyObsSegment(segment: string, row: RoadbookTulipa): ObsBlockKind {
  if (/^\s*\[.*\]\s*$/.test(segment)) {
    return 'black_banner';
  }
  if (
    /\b(LARGADA\s+OFICIAL|FIM\s+DE\s+PROVA|IN[IÍ]CIO\s+DE\s+DESLOCAMENTO|FIM\s+DE\s+DESLOCAMENTO|IN[IÍ]CIO\s+DE\s+NEUTRO|FIM\s+DE\s+NEUTRO)\b/i.test(
      segment
    ) ||
    /\b(IN[IÍ]CIO|LARGADA)\s*(DA\s*)?(\d+[ªºa°]?\s*)?(PROVA|ETAPA|ESPECIAL)\b/i.test(segment) ||
    /^(PROVA|ETAPA)\s+\d+/i.test(segment.trim())
  ) {
    return 'stage_banner';
  }
  if (
    /\b(IN[IÍ]CIO\s*(DE\s*)?AFERI|FINAL\s*(DE\s*)?AFERI|FIM\s*(DE\s*)?AFERI|POSTE\s+COM\s+TRAFO|TRAFO|ZERAR\s+OD|MATA[- ]?BURRO|PONTE\s+ESTREITA|ATEN[CÇ][AÃ]O|PERIGO|PARE|STOP)\b/i.test(
      segment
    ) ||
    (row.isCalibrationMark && /AFERI/i.test(segment))
  ) {
    return 'black_banner';
  }
  return 'plain';
}

function buildObsRenderBlocks(
  doc: jsPDF,
  notesRaw: string,
  row: RoadbookTulipa,
  maxTextWidthMm: number
): ObsRenderBlock[] {
  const milestoneLabel = getRaceMilestoneLabel(row.raceMilestone);
  const aferMode = resolveTulipaAferMode(row);
  const aferBanner = aferMode === 'start' || aferMode === 'end' ? getAferBannerLabel(aferMode) : null;

  const normalized = (notesRaw || `REFERÊNCIA #${row.tulipa}`).toUpperCase().trim();
  const rawSegments = normalized
    .split(/\r?\n|\s*[|·]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);

  const prefixed: string[] = [];
  if (milestoneLabel && !rawSegments.some((s) => s.includes(milestoneLabel))) {
    prefixed.push(milestoneLabel);
  }
  if (aferBanner && !rawSegments.some((s) => s.includes(aferBanner))) {
    prefixed.push(aferBanner);
  }

  const combined = [...prefixed, ...rawSegments];
  const segments = combined.length > 0 ? combined : [`REFERÊNCIA #${row.tulipa}`];
  const blocks: ObsRenderBlock[] = [];
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.6);

  for (const seg of segments) {
    const kind = classifyObsSegment(seg, row);
    const cleaned = seg.replace(/^\[|\]$/g, '').trim();
    const lines = doc.splitTextToSize(cleaned, maxTextWidthMm) as string[];
    if (lines.length > 0) {
      blocks.push({ kind, lines });
    }
  }
  return blocks;
}

export async function exportRoadbookOfficialPdf(
  event: RallyEvent,
  options?: { speedMode?: RoadbookSpeedMode }
): Promise<void> {
  await ensureGufoEmblemPng();
  const rawTulipas = event.roadbook?.tulipas || [];
  const inferredMode: RoadbookSpeedMode =
    options?.speedMode ||
    event.roadbook?.speedMode ||
    event.defaultSpeedMode ||
    (roadbookSupportsAbcSpeeds(event.roadbook) ? 'abc' : 'single');

  const fullRecalc = calculateRoadbookIdealTimes(rawTulipas, inferredMode);
  const secretIndices = new Set(
    (event.pcs || [])
      .filter((p) => p.hiddenFromRoadbook && typeof p.sourceTulipaIndex === 'number')
      .map((p) => p.sourceTulipaIndex as number)
  );
  const visibleOnly = fullRecalc.filter(
    (t, idx) => !t.isHiddenSecretPc && !secretIndices.has(idx)
  );
  const tulipas = visibleOnly.map((t, idx) => {
    const prevVisible = idx > 0 ? visibleOnly[idx - 1] : null;
    const interKm = prevVisible
      ? Number(Math.max(0, t.totalKm - prevVisible.totalKm).toFixed(3))
      : 0;
    return {
      ...t,
      tulipa: idx + 1,
      interKm,
    };
  });

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const cache = new Map<string, string>();
  const pngList = await Promise.all(
    tulipas.map((row) => rasterizeTulipaToPngDataUrl(row, cache))
  );

  // Colunas oficiais (soma = 190mm, de x=10 a x=200)
  const colWidths = [30, 32, 28, 40, 60];
  const colX = [10, 40, 72, 100, 140];
  const headers = ['DISTÂNCIA', 'TULIPA', 'MÉDIA', 'TEMPO', 'OBSERVAÇÕES'];

  const drawTableHeader = (y: number): number => {
    doc.setFillColor(235, 237, 242);
    doc.setDrawColor(40, 40, 45);
    doc.setLineWidth(0.35);
    doc.rect(10, y, 190, 7, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(20, 20, 24);
    headers.forEach((h, idx) => {
      if (idx > 0) {
        doc.line(colX[idx], y, colX[idx], y + 7);
      }
      doc.text(h, colX[idx] + colWidths[idx] / 2, y + 4.7, { align: 'center' });
    });
    return y + 7;
  };

  let curY = drawPitstopDocumentHeader(doc, {
    docTitle: 'Livro de Bordo Oficial',
    eventName: event.name,
    dateStr: event.date,
    locationStr: event.location,
    subtitleRight:
      inferredMode === 'abc'
        ? 'Médias A (Grad/4x4) · B (Tur) · C (Nov)'
        : 'Média Única Oficial',
  });
  curY = drawTableHeader(curY);

  if (tulipas.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(80, 85, 95);
    doc.text('Nenhuma referência cadastrada na planilha deste evento.', 105, curY + 18, {
      align: 'center',
    });
  }

  for (let i = 0; i < tulipas.length; i += 1) {
    const row = tulipas[i];
    const prev = i > 0 ? tulipas[i - 1] : null;
    const isReset = Boolean(row.resetsOdometer || row.resetOdometer);
    const hasBothDistBadges = isReset && Boolean(row.isCalibrationMark);

    const obsBlocks = buildObsRenderBlocks(doc, row.notes || '', row, colWidths[4] - 7);
    const hasDanger = (row.dangerLevel || 0) > 0;
    const obsContentH = obsBlocks.reduce((sum, blk) => {
      const pad = blk.kind === 'plain' ? 1.5 : 3.2;
      return sum + blk.lines.length * 3.7 + pad;
    }, 5);
    const neededNotesH = obsContentH + (hasDanger ? 6.8 : 2.0);
    const minDistH = hasBothDistBadges ? 36.5 : 34.5;
    const rowH = Math.max(minDistH, Math.min(58, neededNotesH));

    if (curY + rowH > 282) {
      doc.addPage();
      curY = drawPitstopDocumentHeader(doc, {
        docTitle: 'Livro de Bordo Oficial',
        eventName: event.name,
        dateStr: event.date,
        locationStr: event.location,
        subtitleRight:
          inferredMode === 'abc'
            ? 'Médias A (Grad/4x4) · B (Tur) · C (Nov)'
            : 'Média Única Oficial',
      });
      curY = drawTableHeader(curY);
    }

    // Borda externa da linha
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(50, 52, 58);
    doc.setLineWidth(0.32);
    doc.rect(10, curY, 190, rowH, 'FD');
    for (let c = 1; c < 5; c += 1) {
      doc.line(colX[c], curY, colX[c], curY + rowH);
    }

    // 1) COLUNA DISTÂNCIA:
    //    Topo: KM Parcial (interKm, pequeno)
    //    Centro: KM Total do trecho (displayKm, negrito gigante 19pt)
    //    Base: tarja preta 0.000 (zeragem) / AFER (aferição)
    const distX = colX[0];
    const distW = colWidths[0];
    const partialVal = row.interKm ?? 0;
    const displayTotalVal = row.displayKm ?? row.totalKm ?? 0;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(75, 80, 90);
    doc.text(partialVal.toFixed(3), distX + distW / 2, curY + 5.6, {
      align: 'center',
    });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(19);
    doc.setTextColor(12, 12, 15);
    doc.text(displayTotalVal.toFixed(3), distX + distW / 2, curY + 15.2, {
      align: 'center',
    });

    if (isReset && row.isCalibrationMark) {
      doc.setFillColor(18, 18, 22);
      doc.rect(distX + 2, curY + rowH - 11.4, distW - 4, 4.8, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(255, 255, 255);
      doc.text('AFER', distX + distW / 2, curY + rowH - 7.9, { align: 'center' });

      doc.setFillColor(18, 18, 22);
      doc.rect(distX + 2, curY + rowH - 6.0, distW - 4, 4.8, 'F');
      doc.setFont('courier', 'bold');
      doc.setFontSize(7.8);
      doc.setTextColor(255, 255, 255);
      doc.text('0.000', distX + distW / 2, curY + rowH - 2.4, { align: 'center' });
    } else if (isReset) {
      doc.setFillColor(18, 18, 22);
      doc.rect(distX + 2, curY + rowH - 6.4, distW - 4, 5.2, 'F');
      doc.setFont('courier', 'bold');
      doc.setFontSize(8.2);
      doc.setTextColor(255, 255, 255);
      doc.text('0.000', distX + distW / 2, curY + rowH - 2.7, { align: 'center' });
    } else if (row.isCalibrationMark) {
      doc.setFillColor(18, 18, 22);
      doc.rect(distX + 2, curY + rowH - 6.4, distW - 4, 5.2, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.setTextColor(255, 255, 255);
      doc.text('AFER', distX + distW / 2, curY + rowH - 2.7, { align: 'center' });
    }

    // 2) COLUNA TULIPA (Diagrama SVG rasterizado + # no canto inferior direito)
    const tulX = colX[1];
    const tulW = colWidths[1];
    const imgSize = Math.min(tulW - 6, rowH - 5, 26);
    const png = pngList[i];
    if (png) {
      doc.addImage(
        png,
        'PNG',
        tulX + (tulW - imgSize) / 2,
        curY + (rowH - imgSize) / 2 - 0.5,
        imgSize,
        imgSize
      );
    }
    doc.setFillColor(255, 255, 255);
    doc.rect(tulX + tulW - 9.5, curY + rowH - 5.3, 8.8, 4.6, 'F');
    doc.setFont('courier', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(15, 15, 20);
    doc.text(`#${row.tulipa}`, tulX + tulW - 1.4, curY + rowH - 1.9, { align: 'right' });

    // 3) COLUNA MÉDIA (Limpa: exibida somente na Linha 1, em trocas de regime/média/bloco ou em N)
    const medX = colX[2];
    const medW = colWidths[2];
    const rowType = row.type || 'V';
    const prevType = prev ? prev.type || 'V' : null;

    if (rowType === 'N') {
      const nA = getTulipaTdnMsForTier(row, 'A');
      const nB = getTulipaTdnMsForTier(row, 'B');
      const nC = getTulipaTdnMsForTier(row, 'C');
      const lblA = formatTdnDurationLabel(nA);
      const lblB = formatTdnDurationLabel(nB);
      const lblC = formatTdnDurationLabel(nC);
      const hasDistinctAbc =
        inferredMode === 'abc' && (lblA !== lblB || lblB !== lblC);

      const boxW = medW - 6;
      const boxX = medX + 3;
      const headH = 5.0;

      if (hasDistinctAbc) {
        const tierH = 5.2;
        const boxH = headH + tierH * 3;
        const boxY = curY + (rowH - boxH) / 2;
        doc.setFillColor(246, 248, 250);
        doc.setDrawColor(50, 54, 62);
        doc.setLineWidth(0.32);
        doc.rect(boxX, boxY, boxW, boxH, 'FD');

        doc.setFillColor(30, 34, 42);
        doc.rect(boxX, boxY, boxW, headH, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.8);
        doc.setTextColor(255, 255, 255);
        doc.text('N', medX + medW / 2, boxY + 3.7, { align: 'center' });

        doc.setDrawColor(180, 185, 195);
        doc.setLineWidth(0.2);
        doc.line(boxX, boxY + headH + tierH, boxX + boxW, boxY + headH + tierH);
        doc.line(boxX, boxY + headH + tierH * 2, boxX + boxW, boxY + headH + tierH * 2);

        [
          { tag: 'A', val: lblA, yOff: boxY + headH + 3.8 },
          { tag: 'B', val: lblB, yOff: boxY + headH + tierH + 3.8 },
          { tag: 'C', val: lblC, yOff: boxY + headH + tierH * 2 + 3.8 },
        ].forEach((tr) => {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(6.6);
          doc.setTextColor(100, 106, 118);
          doc.text(tr.tag, boxX + 2.2, tr.yOff);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(9.2);
          doc.setTextColor(12, 14, 18);
          doc.text(tr.val, boxX + boxW - 2.4, tr.yOff, { align: 'right' });
        });
      } else {
        const boxH = 15;
        const boxY = curY + (rowH - boxH) / 2;
        doc.setFillColor(246, 248, 250);
        doc.setDrawColor(50, 54, 62);
        doc.setLineWidth(0.32);
        doc.rect(boxX, boxY, boxW, boxH, 'FD');
        doc.setFillColor(30, 34, 42);
        doc.rect(boxX, boxY, boxW, 5.2, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.8);
        doc.setTextColor(255, 255, 255);
        doc.text('N', medX + medW / 2, boxY + 3.8, { align: 'center' });
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10.5);
        doc.setTextColor(15, 23, 42);
        doc.text(lblA, medX + medW / 2, boxY + 11.8, { align: 'center' });
      }
    } else if (rowType === 'D') {
      const dA = getTulipaTdnMsForTier(row, 'A');
      const dB = getTulipaTdnMsForTier(row, 'B');
      const dC = getTulipaTdnMsForTier(row, 'C');
      const prevDA = prev ? getTulipaTdnMsForTier(prev, 'A') : null;
      const prevDB = prev ? getTulipaTdnMsForTier(prev, 'B') : null;
      const prevDC = prev ? getTulipaTdnMsForTier(prev, 'C') : null;

      const labelA =
        dA && dA > 0
          ? formatTdnDurationLabel(dA)
          : `${Math.round(row.avgSpeedKmhA ?? row.avgSpeedKmh ?? 0)}`;
      const labelB =
        dB && dB > 0
          ? formatTdnDurationLabel(dB)
          : `${Math.round(row.avgSpeedKmhB ?? row.avgSpeedKmh ?? 0)}`;
      const labelC =
        dC && dC > 0
          ? formatTdnDurationLabel(dC)
          : `${Math.round(row.avgSpeedKmhC ?? row.avgSpeedKmh ?? 0)}`;

      const changed =
        i === 0 ||
        prevType === 'N' ||
        prevType !== 'D' ||
        row.section !== prev?.section ||
        dA !== prevDA ||
        (inferredMode === 'abc' && (dB !== prevDB || dC !== prevDC));

      if (changed) {
        const boxW = medW - 6;
        const boxX = medX + 3;
        const headH = 5.0;

        if (inferredMode === 'abc') {
          const tierH = 5.2;
          const boxH = headH + tierH * 3;
          const boxY = curY + (rowH - boxH) / 2;

          doc.setFillColor(248, 250, 252);
          doc.setDrawColor(50, 54, 62);
          doc.setLineWidth(0.3);
          doc.rect(boxX, boxY, boxW, boxH, 'FD');

          doc.setFillColor(30, 34, 42);
          doc.rect(boxX, boxY, boxW, headH, 'F');
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(7.8);
          doc.setTextColor(255, 255, 255);
          doc.text('D', medX + medW / 2, boxY + 3.7, { align: 'center' });

          doc.setDrawColor(180, 185, 195);
          doc.setLineWidth(0.2);
          doc.line(boxX, boxY + headH + tierH, boxX + boxW, boxY + headH + tierH);
          doc.line(boxX, boxY + headH + tierH * 2, boxX + boxW, boxY + headH + tierH * 2);

          [
            { tag: 'A', val: labelA, yOff: boxY + headH + 3.8 },
            { tag: 'B', val: labelB, yOff: boxY + headH + tierH + 3.8 },
            { tag: 'C', val: labelC, yOff: boxY + headH + tierH * 2 + 3.8 },
          ].forEach((tr) => {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(6.6);
            doc.setTextColor(100, 106, 118);
            doc.text(tr.tag, boxX + 2.2, tr.yOff);
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9.5);
            doc.setTextColor(12, 14, 18);
            doc.text(tr.val, boxX + boxW - 2.4, tr.yOff, { align: 'right' });
          });
        } else {
          const boxH = 13.2;
          const boxY = curY + (rowH - boxH) / 2;
          doc.setFillColor(248, 250, 252);
          doc.setDrawColor(50, 54, 62);
          doc.setLineWidth(0.3);
          doc.rect(boxX, boxY, boxW, boxH, 'FD');
          doc.setFillColor(30, 34, 42);
          doc.rect(boxX, boxY, boxW, headH, 'F');
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(7.8);
          doc.setTextColor(255, 255, 255);
          doc.text('D', medX + medW / 2, boxY + 3.7, { align: 'center' });
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(11.5);
          doc.setTextColor(12, 14, 18);
          doc.text(labelA, medX + medW / 2, boxY + headH + 5.8, { align: 'center' });
        }
      }
    } else if (inferredMode === 'abc') {
      const spdA = Math.round(row.avgSpeedKmhA ?? row.avgSpeedKmh ?? 0);
      const spdB = Math.round(row.avgSpeedKmhB ?? row.avgSpeedKmh ?? 0);
      const spdC = Math.round(row.avgSpeedKmhC ?? row.avgSpeedKmh ?? 0);
      const prevA = prev ? Math.round(prev.avgSpeedKmhA ?? prev.avgSpeedKmh ?? 0) : -1;
      const prevB = prev ? Math.round(prev.avgSpeedKmhB ?? prev.avgSpeedKmh ?? 0) : -1;
      const prevC = prev ? Math.round(prev.avgSpeedKmhC ?? prev.avgSpeedKmh ?? 0) : -1;
      const changed =
        i === 0 ||
        prevType === 'N' ||
        prevType !== rowType ||
        row.section !== prev?.section ||
        spdA !== prevA ||
        spdB !== prevB ||
        spdC !== prevC;

      if (changed) {
        const boxW = medW - 6;
        const boxX = medX + 3;
        const headH = 5.0;
        const tierH = 5.2;
        const boxH = headH + tierH * 3;
        const boxY = curY + (rowH - boxH) / 2;

        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(50, 54, 62);
        doc.setLineWidth(0.3);
        doc.rect(boxX, boxY, boxW, boxH, 'FD');

        doc.setFillColor(30, 34, 42);
        doc.rect(boxX, boxY, boxW, headH, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.8);
        doc.setTextColor(255, 255, 255);
        doc.text(rowType, medX + medW / 2, boxY + 3.7, { align: 'center' });

        doc.setDrawColor(180, 185, 195);
        doc.setLineWidth(0.2);
        doc.line(boxX, boxY + headH + tierH, boxX + boxW, boxY + headH + tierH);
        doc.line(boxX, boxY + headH + tierH * 2, boxX + boxW, boxY + headH + tierH * 2);

        const tiers: Array<{ tag: string; spd: number; yOff: number }> = [
          { tag: 'A', spd: spdA, yOff: boxY + headH + 3.8 },
          { tag: 'B', spd: spdB, yOff: boxY + headH + tierH + 3.8 },
          { tag: 'C', spd: spdC, yOff: boxY + headH + tierH * 2 + 3.8 },
        ];
        tiers.forEach((tr) => {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(6.6);
          doc.setTextColor(100, 106, 118);
          doc.text(tr.tag, boxX + 2.2, tr.yOff);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(9.5);
          doc.setTextColor(12, 14, 18);
          doc.text(`${tr.spd}`, boxX + boxW - 2.4, tr.yOff, { align: 'right' });
        });
      }
    } else {
      const spd = Math.round(row.avgSpeedKmh ?? 0);
      const prevSpd = prev ? Math.round(prev.avgSpeedKmh ?? 0) : -1;
      const changed =
        i === 0 ||
        prevType === 'N' ||
        prevType !== rowType ||
        row.section !== prev?.section ||
        spd !== prevSpd;

      if (changed) {
        const boxW = medW - 6;
        const boxX = medX + 3;
        const headH = 5.0;
        const bodyH = 8.2;
        const boxH = headH + bodyH;
        const boxY = curY + (rowH - boxH) / 2;

        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(50, 54, 62);
        doc.setLineWidth(0.3);
        doc.rect(boxX, boxY, boxW, boxH, 'FD');

        doc.setFillColor(30, 34, 42);
        doc.rect(boxX, boxY, boxW, headH, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.8);
        doc.setTextColor(255, 255, 255);
        doc.text(rowType, medX + medW / 2, boxY + 3.7, { align: 'center' });

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(12);
        doc.setTextColor(12, 14, 18);
        doc.text(`${spd}`, medX + medW / 2, boxY + headH + 5.8, { align: 'center' });
      }
    }

    // 4) COLUNA TEMPO: Trecho sequencial no topo + 3 tempos acumulados (0:00:00.00)
    const tmpX = colX[3];
    const tmpW = colWidths[3];
    const sectionPrefix = row.type || 'V';
    const sectionNum = row.section ?? 1;
    doc.setFillColor(238, 240, 245);
    doc.rect(tmpX + 2, curY + 2, tmpW - 4, 5.2, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(25, 25, 30);
    doc.text(`${sectionPrefix} ${sectionNum}`, tmpX + tmpW / 2, curY + 5.7, {
      align: 'center',
    });

    if (inferredMode === 'abc') {
      const tA = formatIdealSingleHourCentisMs(row.idealTimeMsA ?? row.idealTimeMs ?? 0);
      const tB = formatIdealSingleHourCentisMs(row.idealTimeMsB ?? row.idealTimeMs ?? 0);
      const tC = formatIdealSingleHourCentisMs(row.idealTimeMsC ?? row.idealTimeMs ?? 0);
      const rowsTime = [
        { tag: 'A', val: tA, yOff: curY + 12.6 },
        { tag: 'B', val: tB, yOff: curY + 18.8 },
        { tag: 'C', val: tC, yOff: curY + 25.0 },
      ];
      rowsTime.forEach((rt) => {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7);
        doc.setTextColor(80, 84, 92);
        doc.text(rt.tag, tmpX + 3.2, rt.yOff);
        doc.setFont('courier', 'bold');
        doc.setFontSize(8.4);
        doc.setTextColor(12, 12, 16);
        doc.text(rt.val, tmpX + tmpW - 3, rt.yOff, { align: 'right' });
      });
    } else {
      const tSingle = formatIdealSingleHourCentisMs(row.idealTimeMs ?? 0);
      doc.setFont('courier', 'bold');
      doc.setFontSize(10.2);
      doc.setTextColor(12, 12, 16);
      doc.text(tSingle, tmpX + tmpW / 2, curY + rowH / 2 + 3.5, { align: 'center' });
    }

    // 5) COLUNA OBSERVAÇÕES: caixa alta + tarjas invertidas pretas + tarjas azuis/verdes + caveiras
    const obsX = colX[4];
    const obsW = colWidths[4];
    let textCursorY = curY + 3.4;
    const maxObsBottomY = curY + rowH - (hasDanger ? 7.8 : 2.0);

    for (const blk of obsBlocks) {
      const lineH = 3.7;
      const boxPadTop = blk.kind === 'plain' ? 0 : 1.3;
      const boxH = blk.lines.length * lineH + (blk.kind === 'plain' ? 0.5 : 2.2);
      if (textCursorY + boxH > maxObsBottomY + 1.5) break;

      if (blk.kind === 'stage_banner') {
        doc.setFillColor(3, 105, 161);
        doc.rect(obsX + 2, textCursorY, obsW - 4, boxH, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.6);
        doc.setTextColor(255, 255, 255);
        blk.lines.forEach((ln, li) => {
          doc.text(ln, obsX + obsW / 2, textCursorY + boxPadTop + 2.7 + li * lineH, {
            align: 'center',
          });
        });
        textCursorY += boxH + 1.4;
      } else if (blk.kind === 'black_banner') {
        doc.setFillColor(18, 18, 22);
        doc.rect(obsX + 2, textCursorY, obsW - 4, boxH, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.6);
        doc.setTextColor(255, 255, 255);
        blk.lines.forEach((ln, li) => {
          doc.text(ln, obsX + obsW / 2, textCursorY + boxPadTop + 2.7 + li * lineH, {
            align: 'center',
          });
        });
        textCursorY += boxH + 1.4;
      } else {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.6);
        doc.setTextColor(18, 18, 22);
        blk.lines.forEach((ln, li) => {
          doc.text(ln, obsX + 2.6, textCursorY + 2.8 + li * lineH);
        });
        textCursorY += blk.lines.length * lineH + 1.4;
      }
    }

    if (hasDanger && row.dangerLevel) {
      const level = row.dangerLevel;
      const skullY = curY + rowH - 4.2;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(180, 20, 20);
      doc.text(`PERIGO ${level}`, obsX + 2.5, skullY + 1);
      for (let s = 0; s < level; s += 1) {
        drawSkullVector(doc, obsX + obsW - 4.5 - s * 5.2, skullY, 2.0);
      }
    }

    curY += rowH;
  }

  stampPageNumbers(doc, new Date().toLocaleString('pt-BR'));
  const bytes = new Uint8Array(doc.output('arraybuffer'));
  await saveOrShareGeneratedFile({
    filename: `livro_bordo_${sanitizeFileSlug(event.name)}.pdf`,
    mimeType: 'application/pdf',
    data: bytes,
    shareTitle: `Livro de Bordo — ${event.name}`,
  });
}

export async function exportStartListOfficialPdf(event: RallyEvent): Promise<void> {
  await ensureGufoEmblemPng();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const generatedStr = new Date().toLocaleString('pt-BR');
  const confirmedTeams = (event.teams || []).filter(
    (t) => !t.registrationStatus || t.registrationStatus === 'confirmed'
  );

  let curY = drawPitstopDocumentHeader(doc, {
    docTitle: 'Lista Oficial de Largada',
    eventName: event.name,
    dateStr: event.date,
    locationStr: event.location,
    subtitleRight: `${confirmedTeams.length} duplas confirmadas`,
  });

  const drawGroupHeader = (cat: string, y: number): number => {
    doc.setFillColor(24, 24, 29);
    doc.rect(10, y, 190, 7.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(251, 191, 36);
    doc.text(`CATEGORIA ${cat.toUpperCase()}`, 13, y + 5.1);

    const thY = y + 7.5;
    doc.setFillColor(235, 237, 242);
    doc.setDrawColor(60, 62, 68);
    doc.setLineWidth(0.3);
    doc.rect(10, thY, 190, 6.5, 'FD');
    doc.setFontSize(7.5);
    doc.setTextColor(20, 20, 25);
    doc.text('Nº', 18, thY + 4.4, { align: 'center' });
    doc.text('LARGADA', 38, thY + 4.4, { align: 'center' });
    doc.text('PILOTO / NAVEGADOR', 55, thY + 4.4);
    doc.text('VEÍCULO', 148, thY + 4.4);
    return thY + 6.5;
  };

  let anyRendered = false;
  const orderedCategories = resolveEventCategories({ ...event, teams: confirmedTeams });

  for (const cat of orderedCategories) {
    const catTeams = confirmedTeams
      .filter((t) => t.category === cat)
      .slice()
      .sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));

    if (catTeams.length === 0) continue;
    anyRendered = true;

    if (curY + 22 > 280) {
      doc.addPage();
      curY = drawPitstopDocumentHeader(doc, {
        docTitle: 'Lista Oficial de Largada',
        eventName: event.name,
        dateStr: event.date,
        locationStr: event.location,
        subtitleRight: `${confirmedTeams.length} duplas confirmadas`,
      });
    }

    curY = drawGroupHeader(cat, curY);

    for (let i = 0; i < catTeams.length; i += 1) {
      const team = catTeams[i];
      const rowH = 9.5;
      if (curY + rowH > 280) {
        doc.addPage();
        curY = drawPitstopDocumentHeader(doc, {
          docTitle: 'Lista Oficial de Largada',
          eventName: event.name,
          dateStr: event.date,
          locationStr: event.location,
          subtitleRight: `${confirmedTeams.length} duplas confirmadas`,
        });
        curY = drawGroupHeader(cat, curY);
      }

      doc.setFillColor(i % 2 === 0 ? 255 : 248, i % 2 === 0 ? 255 : 249, i % 2 === 0 ? 255 : 252);
      doc.setDrawColor(190, 195, 205);
      doc.setLineWidth(0.25);
      doc.rect(10, curY, 190, rowH, 'FD');

      doc.setFont('courier', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(15, 15, 20);
      doc.text(team.carNumber, 18, curY + 6.2, { align: 'center' });

      doc.setTextColor(180, 20, 20);
      doc.text(team.startTime, 38, curY + 6.2, { align: 'center' });

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(20, 20, 26);
      doc.text(`${team.pilotName} / ${team.navigatorName}`.slice(0, 48), 55, curY + 6.2);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(65, 70, 80);
      doc.text((team.vehicle || 'Não informado').slice(0, 28), 148, curY + 6.2);

      curY += rowH;
    }

    curY += 5;
  }

  if (!anyRendered) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(80, 85, 95);
    doc.text('Nenhuma dupla inscrita neste evento.', 105, curY + 20, { align: 'center' });
  }

  stampPageNumbers(doc, generatedStr);
  const bytes = new Uint8Array(doc.output('arraybuffer'));
  await saveOrShareGeneratedFile({
    filename: `lista_largada_${sanitizeFileSlug(event.name)}.pdf`,
    mimeType: 'application/pdf',
    data: bytes,
    shareTitle: `Lista de Largada — ${event.name}`,
  });
}

export async function exportEntrantsListOfficialPdf(event: RallyEvent): Promise<void> {
  await ensureGufoEmblemPng();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const generatedStr = new Date().toLocaleString('pt-BR');
  const allTeams = event.teams || [];
  const confirmedCount = allTeams.filter(
    (t) => !t.registrationStatus || t.registrationStatus === 'confirmed'
  ).length;
  const pendingCount = allTeams.filter((t) => t.registrationStatus === 'pending').length;

  let curY = drawPitstopDocumentHeader(doc, {
    docTitle: 'Lista Geral de Inscritos',
    eventName: event.name,
    dateStr: event.date,
    locationStr: event.location,
    subtitleRight: `${confirmedCount} confirmadas${pendingCount > 0 ? ` · ${pendingCount} pend.` : ''}`,
  });

  const drawGroupHeader = (cat: string, y: number): number => {
    doc.setFillColor(24, 24, 29);
    doc.rect(10, y, 190, 7.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(251, 191, 36);
    doc.text(`CATEGORIA ${cat.toUpperCase()}`, 13, y + 5.1);

    const thY = y + 7.5;
    doc.setFillColor(235, 237, 242);
    doc.setDrawColor(60, 62, 68);
    doc.setLineWidth(0.3);
    doc.rect(10, thY, 190, 6.5, 'FD');
    doc.setFontSize(7.4);
    doc.setTextColor(20, 20, 25);
    doc.text('Nº', 18, thY + 4.4, { align: 'center' });
    doc.text('PILOTO / NAVEGADOR', 30, thY + 4.4);
    doc.text('VEÍCULO', 120, thY + 4.4);
    doc.text('STATUS', 197, thY + 4.4, { align: 'right' });
    return thY + 6.5;
  };

  let anyRendered = false;
  const orderedCategories = resolveEventCategories({ ...event, teams: allTeams });

  for (const cat of orderedCategories) {
    const catTeams = allTeams
      .filter((t) => t.category === cat)
      .slice()
      .sort((a, b) => Number(a.carNumber || 0) - Number(b.carNumber || 0));

    if (catTeams.length === 0) continue;
    anyRendered = true;

    if (curY + 22 > 280) {
      doc.addPage();
      curY = drawPitstopDocumentHeader(doc, {
        docTitle: 'Lista Geral de Inscritos',
        eventName: event.name,
        dateStr: event.date,
        locationStr: event.location,
        subtitleRight: `${confirmedCount} confirmadas`,
      });
    }

    curY = drawGroupHeader(cat, curY);

    for (let i = 0; i < catTeams.length; i += 1) {
      const team = catTeams[i];
      const rowH = 10.5;
      if (curY + rowH > 280) {
        doc.addPage();
        curY = drawPitstopDocumentHeader(doc, {
          docTitle: 'Lista Geral de Inscritos',
          eventName: event.name,
          dateStr: event.date,
          locationStr: event.location,
          subtitleRight: `${confirmedCount} confirmadas`,
        });
        curY = drawGroupHeader(cat, curY);
      }

      doc.setFillColor(i % 2 === 0 ? 255 : 248, i % 2 === 0 ? 255 : 249, i % 2 === 0 ? 255 : 252);
      doc.setDrawColor(190, 195, 205);
      doc.setLineWidth(0.25);
      doc.rect(10, curY, 190, rowH, 'FD');

      doc.setFont('courier', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(15, 15, 20);
      doc.text(team.carNumber || '-', 18, curY + 6.6, { align: 'center' });

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.4);
      doc.setTextColor(20, 20, 26);
      doc.text(`${team.pilotName} / ${team.navigatorName}`.slice(0, 44), 30, curY + 4.8);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(90, 95, 105);
      const emailInfo = [team.pilotEmail, team.navigatorEmail].filter(Boolean).join(' · ');
      doc.text((emailInfo || 'Sem e-mail').slice(0, 52), 30, curY + 8.8);

      doc.setFontSize(8);
      doc.setTextColor(45, 50, 60);
      doc.text((team.vehicle || 'Não informado').slice(0, 28), 120, curY + 6.6);

      const status = team.registrationStatus || 'confirmed';
      const statusLabel =
        status === 'pending' ? 'PENDENTE' : status === 'rejected' ? 'RECUSADA' : 'CONFIRMADA';
      if (status === 'confirmed') doc.setTextColor(5, 120, 75);
      else if (status === 'pending') doc.setTextColor(180, 105, 0);
      else doc.setTextColor(185, 28, 28);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.6);
      doc.text(statusLabel, 197, curY + 6.6, { align: 'right' });

      curY += rowH;
    }

    curY += 5;
  }

  if (!anyRendered) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(80, 85, 95);
    doc.text('Nenhuma dupla inscrita neste evento.', 105, curY + 20, { align: 'center' });
  }

  stampPageNumbers(doc, generatedStr);
  const bytes = new Uint8Array(doc.output('arraybuffer'));
  await saveOrShareGeneratedFile({
    filename: `lista_inscritos_${sanitizeFileSlug(event.name)}.pdf`,
    mimeType: 'application/pdf',
    data: bytes,
    shareTitle: `Lista Geral de Inscritos — ${event.name}`,
  });
}

export async function exportResultsOfficialPdf(
  event: RallyEvent,
  dataloggers: DataloggerSubmission[]
): Promise<void> {
  await ensureGufoEmblemPng();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const generatedStr = new Date().toLocaleString('pt-BR');
  const eventSubs = dataloggers
    .filter((d) => d.eventId === event.id)
    .map((d) => normalizeDataloggerSubmissionCba(d));

  // Etapas únicas presentes no evento/apuracão (máx 4 colunas por largura A4)
  const stageSet = new Set<string>();
  event.pcs.forEach((pc) => {
    if (pc.stageName) stageSet.add(pc.stageName);
  });
  eventSubs.forEach((sub) => {
    Object.keys(sub.stageTotals || {}).forEach((st) => stageSet.add(st));
  });
  const stageNames = Array.from(stageSet).slice(0, 4);

  const drawResultsHeader = () => {
    const baseY = drawPitstopDocumentHeader(doc, {
      docTitle: 'Classificação & Resultados Oficiais',
      eventName: event.name,
      dateStr: event.date,
      locationStr: event.location,
      subtitleRight: `${eventSubs.length} duplas apuradas`,
    });
    doc.setFillColor(245, 246, 250);
    doc.setDrawColor(210, 214, 220);
    doc.setLineWidth(0.25);
    doc.rect(10, baseY - 1, 190, 5.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(35, 38, 46);
    doc.text('Menor pontuação vence', 13, baseY + 2.8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(95, 100, 110);
    doc.text('Teto: 6.000 pts (>= 600s / NC) · Descartes (N-x) e (N-i)', 197, baseY + 2.8, {
      align: 'right',
    });
    return baseY + 6.5;
  };

  let curY = drawResultsHeader();

  const vehicleMap = new Map<string, string>();
  event.teams.forEach((t) => {
    if (t.vehicle) vehicleMap.set(t.teamId, t.vehicle);
  });

  const drawStandingsHeader = (cat: RallyCategory, y: number): number => {
    doc.setFillColor(24, 24, 29);
    doc.rect(10, y, 190, 7.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(251, 191, 36);
    doc.text(`CLASSIFICAÇÃO · ${cat.toUpperCase()}`, 13, y + 5.1);

    const thY = y + 7.5;
    doc.setFillColor(235, 237, 242);
    doc.setDrawColor(60, 62, 68);
    doc.setLineWidth(0.3);
    doc.rect(10, thY, 190, 6.5, 'FD');
    doc.setFontSize(7.2);
    doc.setTextColor(20, 20, 25);
    doc.text('POS', 15.5, thY + 4.4, { align: 'center' });
    doc.text('Nº', 26, thY + 4.4, { align: 'center' });
    doc.text('DUPLA / VEÍCULO', 34, thY + 4.4);

    const stageSpan = 72;
    const stageStartX = 112;
    const stageColW = stageNames.length > 0 ? stageSpan / stageNames.length : 0;
    stageNames.forEach((st, idx) => {
      doc.text(
        st.toUpperCase().slice(0, 9),
        stageStartX + idx * stageColW + stageColW / 2,
        thY + 4.4,
        { align: 'center' }
      );
    });
    doc.text('TOTAL PTS', 197, thY + 4.4, { align: 'right' });
    return thY + 6.5;
  };

  const orderedCategories = resolveEventCategories(
    event,
    eventSubs.map((s) => s.category)
  );
  let anyRendered = false;
  for (const cat of orderedCategories) {
    const rows = eventSubs
      .filter((s) => s.category === cat)
      .slice()
      .sort((a, b) => a.totalPoints - b.totalPoints);

    if (rows.length === 0) continue;
    anyRendered = true;

    if (curY + 24 > 280) {
      doc.addPage();
      curY = drawResultsHeader();
    }

    curY = drawStandingsHeader(cat, curY);

    const stageSpan = 72;
    const stageStartX = 112;
    const stageColW = stageNames.length > 0 ? stageSpan / stageNames.length : 0;

    for (let idx = 0; idx < rows.length; idx += 1) {
      const sub = rows[idx];
      const rowH = 10.5;
      if (curY + rowH > 280) {
        doc.addPage();
        curY = drawResultsHeader();
        curY = drawStandingsHeader(cat, curY);
      }

      doc.setFillColor(
        idx % 2 === 0 ? 255 : 248,
        idx % 2 === 0 ? 255 : 249,
        idx % 2 === 0 ? 255 : 252
      );
      doc.setDrawColor(190, 195, 205);
      doc.setLineWidth(0.25);
      doc.rect(10, curY, 190, rowH, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(idx === 0 ? 180 : 20, idx === 0 ? 110 : 20, 20);
      doc.text(`${idx + 1}º`, 15.5, curY + 6.5, { align: 'center' });

      doc.setFont('courier', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(20, 20, 26);
      doc.text(sub.carNumber, 26, curY + 6.5, { align: 'center' });

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.text(`${sub.pilotName} / ${sub.navigatorName}`.slice(0, 38), 34, curY + 4.8);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(95, 100, 110);
      doc.text(
        (vehicleMap.get(sub.teamId) || `Largada ${sub.startTime}`).slice(0, 38),
        34,
        curY + 8.6
      );

      doc.setFont('courier', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(35, 38, 46);
      stageNames.forEach((st, sIdx) => {
        const val = sub.stageTotals?.[st] ?? 0;
        doc.text(
          Math.round(val).toLocaleString('pt-BR'),
          stageStartX + sIdx * stageColW + stageColW / 2,
          curY + 6.5,
          { align: 'center' }
        );
      });

      doc.setFont('courier', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(180, 20, 20);
      doc.text(Math.round(sub.totalPoints).toLocaleString('pt-BR'), 197, curY + 6.5, {
        align: 'right',
      });

      curY += rowH;
    }

    curY += 5;
  }

  if (!anyRendered) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(80, 85, 95);
    doc.text('Nenhuma apuração de datalogger disponível para este evento.', 105, curY + 20, {
      align: 'center',
    });
  }

  stampPageNumbers(doc, generatedStr);
  const bytes = new Uint8Array(doc.output('arraybuffer'));
  await saveOrShareGeneratedFile({
    filename: `classificacao_oficial_${sanitizeFileSlug(event.name)}.pdf`,
    mimeType: 'application/pdf',
    data: bytes,
    shareTitle: `Resultados Oficiais — ${event.name}`,
  });
}

export async function exportPitstopEventPackage(event: RallyEvent): Promise<void> {
  const pkg: PitstopEventPackageV1 = {
    format: 'pitstop-event-v1',
    version: 1,
    exportedAtIso: new Date().toISOString(),
    event,
  };
  const json = JSON.stringify(pkg, null, 2);
  await saveOrShareGeneratedFile({
    filename: `${sanitizeFileSlug(event.name)}.pitstop`,
    mimeType: 'application/json',
    data: json,
    shareTitle: `Pacote da Prova — ${event.name}`,
  });
}

export async function parseUniversalRaceFile(
  buffer: ArrayBuffer,
  fileName: string
): Promise<UniversalRaceImportResult> {
  const lower = fileName.toLowerCase();

  if (lower.endsWith('.pitstop') || lower.endsWith('.json')) {
    try {
      const text = new TextDecoder('utf-8').decode(buffer).replace(/^\uFEFF/, '').trim();
      if (text.startsWith('{')) {
        const parsed = JSON.parse(text) as Partial<PitstopEventPackageV1> & Partial<RallyEvent>;
        if (parsed.format === 'pitstop-event-v1' && parsed.event && parsed.event.id) {
          return { kind: 'event_package', event: parsed.event };
        }
        if (parsed.id && Array.isArray(parsed.teams) && Array.isArray(parsed.pcs)) {
          return { kind: 'event_package', event: parsed as RallyEvent };
        }
      }
    } catch {
      // Se não for pacote JSON PitStop, tenta fluxo padrão de planilha abaixo
    }
  }

  const hint = lower.endsWith('.nbp')
    ? 'nbp'
    : lower.endsWith('.bin')
      ? 'bin'
      : lower.endsWith('.rbk')
        ? 'rbk'
        : lower.endsWith('.txt')
          ? 'txt'
          : 'auto';

  const roadbook = await parseNavigationBuffer(buffer, fileName, hint);
  return { kind: 'roadbook', roadbook };
}

export function generateSequentialStartTimes(
  teams: TeamRegistration[],
  firstStartTime: string,
  intervalSec: number,
  options?: {
    categoryOrder?: RallyCategory[];
    preserveOrder?: boolean;
  }
): TeamRegistration[] {
  const cleanMatch = firstStartTime.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  const hh = cleanMatch ? parseInt(cleanMatch[1], 10) : 9;
  const mm = cleanMatch ? parseInt(cleanMatch[2], 10) : 0;
  const ss = cleanMatch && cleanMatch[3] ? parseInt(cleanMatch[3], 10) : 0;
  const baseSec = hh * 3600 + mm * 60 + ss;
  const step = Math.max(10, Math.round(intervalSec || 60));

  let ordered: TeamRegistration[];
  if (options?.categoryOrder?.length || options?.preserveOrder) {
    const catOrder =
      options?.categoryOrder && options.categoryOrder.length > 0
        ? options.categoryOrder
        : resolveEventCategories({ categoryOrder: [], teams });
    ordered = [];
    for (const cat of catOrder) {
      ordered.push(...teams.filter((t) => t.category === cat));
    }
    const coveredIds = new Set(ordered.map((t) => t.teamId));
    ordered.push(...teams.filter((t) => !coveredIds.has(t.teamId)));
  } else {
    ordered = [...teams].sort((a, b) =>
      a.carNumber.localeCompare(b.carNumber, undefined, { numeric: true })
    );
  }

  return ordered.map((team, idx) => {
    const totalSec = (baseSec + idx * step) % 86400;
    const h = String(Math.floor(totalSec / 3600)).padStart(2, '0');
    const m = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
    const s = String(totalSec % 60).padStart(2, '0');
    return {
      ...team,
      startTime: `${h}:${m}:${s}`,
    };
  });
}

export function formatIdealSummaryPreview(ms: number): string {
  return ms > 0 ? formatElapsedMs(ms) : '00:00:00';
}
