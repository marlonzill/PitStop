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
import {
  formatElapsedMs,
  formatIdealCentisMs,
  recalculateRoadbookMultiSpeeds,
  resolveEventCategories,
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
        text: `${opts.shareTitle || opts.filename} — PitStop Sports`,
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
  // Faixa superior PitStop Sports
  doc.setFillColor(18, 18, 22);
  doc.rect(10, 10, 190, 20, 'F');

  // Badge vermelho PitStop Sports
  doc.setFillColor(225, 6, 0);
  doc.roundedRect(13, 13, 36, 8, 1.5, 1.5, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('PITSTOP SPORTS', 31, 18.4, { align: 'center' });

  doc.setFontSize(7.5);
  doc.setTextColor(251, 191, 36);
  doc.text(opts.docTitle.toUpperCase(), 13, 26.8);

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(11);
  doc.text(opts.eventName.slice(0, 56), 53, 18.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(200, 205, 214);
  const metaLine = [opts.dateStr, opts.locationStr].filter(Boolean).join(' · ');
  doc.text(metaLine.slice(0, 70), 53, 24.5);

  if (opts.subtitleRight) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(251, 191, 36);
    doc.text(opts.subtitleRight, 197, 17.5, { align: 'right' });
  }

  return 32;
}

function stampPageNumbers(doc: jsPDF, generatedLabel: string): void {
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i += 1) {
    doc.setPage(i);
    // Paginação no canto superior direito do cabeçalho
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(255, 255, 255);
    doc.text(`Página ${i} de ${totalPages}`, 197, 26.8, { align: 'right' });

    // Rodapé discreto
    doc.setDrawColor(210, 214, 220);
    doc.setLineWidth(0.25);
    doc.line(10, 286, 200, 286);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(110, 115, 125);
    doc.text(
      `PitStop Sports · Rally de Regularidade · ${generatedLabel}`,
      10,
      290.5
    );
    doc.text(`Pág. ${i}/${totalPages}`, 200, 290.5, { align: 'right' });
  }
}

export async function exportRoadbookOfficialPdf(
  event: RallyEvent,
  options?: { speedMode?: RoadbookSpeedMode }
): Promise<void> {
  const rawTulipas = event.roadbook?.tulipas || [];
  const inferredMode: RoadbookSpeedMode =
    options?.speedMode ||
    event.roadbook?.speedMode ||
    event.defaultSpeedMode ||
    (roadbookSupportsAbcSpeeds(event.roadbook) ? 'abc' : 'single');

  const fullRecalc = recalculateRoadbookMultiSpeeds(rawTulipas, inferredMode);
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
    const notesUpper = (row.notes || `REFERÊNCIA #${row.tulipa}`).toUpperCase();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    const wrappedNotes = doc.splitTextToSize(notesUpper, colWidths[4] - 5) as string[];
    const hasDanger = (row.dangerLevel || 0) > 0;
    const neededNotesH = 8 + wrappedNotes.length * 3.8 + (hasDanger ? 6.5 : 1);
    const rowH = Math.max(33, Math.min(50, neededNotesH));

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

    // 1) COLUNA DISTÂNCIA (KM Parcial 11pt + KM Total 18.5pt em destaque + tarjas inferiores sem sobreposição)
    const distX = colX[0];
    const distW = colWidths[0];
    const partialVal = row.displayKm ?? row.interKm ?? 0;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(70, 75, 85);
    doc.text(partialVal.toFixed(3).replace('.', ','), distX + distW / 2, curY + 5.8, {
      align: 'center',
    });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18.5);
    doc.setTextColor(12, 12, 15);
    doc.text(row.totalKm.toFixed(3).replace('.', ','), distX + distW / 2, curY + 14.8, {
      align: 'center',
    });

    // Tarjas inferiores: AFER e 0.000
    if (row.resetsOdometer && row.isCalibrationMark) {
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
    } else if (row.resetsOdometer) {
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

    // 3) COLUNA MÉDIA (Limpa quando não há troca; caixa dividida compacta apenas nas trocas de média/regime)
    const medX = colX[2];
    const medW = colWidths[2];
    const rowType = row.type || 'V';
    if (rowType === 'N') {
      const boxW = medW - 6;
      const boxX = medX + 3;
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
      const neuSec = row.tdnMs ? Math.round(row.tdnMs / 1000) : 0;
      const neuMin = Math.floor(neuSec / 60);
      const neuRem = neuSec % 60;
      doc.setFont('courier', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(15, 23, 42);
      doc.text(
        `${String(neuMin).padStart(2, '0')}:${String(neuRem).padStart(2, '0')}`,
        medX + medW / 2,
        boxY + 11.8,
        { align: 'center' }
      );
    } else if (inferredMode === 'abc') {
      const spdA = Math.round(row.avgSpeedKmhA ?? row.avgSpeedKmh ?? 0);
      const spdB = Math.round(row.avgSpeedKmhB ?? row.avgSpeedKmh ?? 0);
      const spdC = Math.round(row.avgSpeedKmhC ?? row.avgSpeedKmh ?? 0);
      const prevA = prev ? Math.round(prev.avgSpeedKmhA ?? prev.avgSpeedKmh ?? 0) : -1;
      const prevB = prev ? Math.round(prev.avgSpeedKmhB ?? prev.avgSpeedKmh ?? 0) : -1;
      const prevC = prev ? Math.round(prev.avgSpeedKmhC ?? prev.avgSpeedKmh ?? 0) : -1;
      const changed =
        i === 0 ||
        prev?.type === 'N' ||
        (prev?.type || 'V') !== rowType ||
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
        prev?.type === 'N' ||
        (prev?.type || 'V') !== rowType ||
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

    // 4) COLUNA TEMPO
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
      const tA = row.idealTimeStrA || formatIdealCentisMs(row.idealTimeMsA ?? row.idealTimeMs ?? 0);
      const tB = row.idealTimeStrB || formatIdealCentisMs(row.idealTimeMsB ?? row.idealTimeMs ?? 0);
      const tC = row.idealTimeStrC || formatIdealCentisMs(row.idealTimeMsC ?? row.idealTimeMs ?? 0);
      const rowsTime = [
        { tag: 'A', val: tA, yOff: curY + 12.2 },
        { tag: 'B', val: tB, yOff: curY + 18.2 },
        { tag: 'C', val: tC, yOff: curY + 24.2 },
      ];
      rowsTime.forEach((rt) => {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7);
        doc.setTextColor(80, 84, 92);
        doc.text(rt.tag, tmpX + 3.2, rt.yOff);
        doc.setFont('courier', 'bold');
        doc.setFontSize(8.2);
        doc.setTextColor(12, 12, 16);
        doc.text(rt.val, tmpX + tmpW - 3, rt.yOff, { align: 'right' });
      });
    } else {
      const tSingle =
        row.idealTimeStr || formatIdealCentisMs(row.idealTimeMs ?? 0);
      doc.setFont('courier', 'bold');
      doc.setFontSize(9.8);
      doc.setTextColor(12, 12, 16);
      doc.text(tSingle, tmpX + tmpW / 2, curY + rowH / 2 + 3.5, { align: 'center' });
    }

    // 5) COLUNA OBSERVAÇÕES + CAVEIRAS DE PERIGO
    const obsX = colX[4];
    const obsW = colWidths[4];
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(18, 18, 22);
    doc.text(wrappedNotes.slice(0, 6), obsX + 2.5, curY + 5.6);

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

export async function exportResultsOfficialPdf(
  event: RallyEvent,
  dataloggers: DataloggerSubmission[]
): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const generatedStr = new Date().toLocaleString('pt-BR');
  const eventSubs = dataloggers.filter((d) => d.eventId === event.id);

  // Etapas únicas presentes no evento/apuracão (máx 4 colunas por largura A4)
  const stageSet = new Set<string>();
  event.pcs.forEach((pc) => {
    if (pc.stageName) stageSet.add(pc.stageName);
  });
  eventSubs.forEach((sub) => {
    Object.keys(sub.stageTotals || {}).forEach((st) => stageSet.add(st));
  });
  const stageNames = Array.from(stageSet).slice(0, 4);

  let curY = drawPitstopDocumentHeader(doc, {
    docTitle: 'Classificação & Resultados Oficiais',
    eventName: event.name,
    dateStr: event.date,
    locationStr: event.location,
    subtitleRight: `${eventSubs.length} duplas apuradas`,
  });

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
      curY = drawPitstopDocumentHeader(doc, {
        docTitle: 'Classificação & Resultados Oficiais',
        eventName: event.name,
        dateStr: event.date,
        locationStr: event.location,
        subtitleRight: `${eventSubs.length} duplas apuradas`,
      });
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
        curY = drawPitstopDocumentHeader(doc, {
          docTitle: 'Classificação & Resultados Oficiais',
          eventName: event.name,
          dateStr: event.date,
          locationStr: event.location,
          subtitleRight: `${eventSubs.length} duplas apuradas`,
        });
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
          String(val),
          stageStartX + sIdx * stageColW + stageColW / 2,
          curY + 6.5,
          { align: 'center' }
        );
      });

      doc.setFont('courier', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(180, 20, 20);
      doc.text(`${sub.totalPoints}`, 197, curY + 6.5, { align: 'right' });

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
