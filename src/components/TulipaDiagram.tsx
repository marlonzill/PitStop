import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  EyeOff,
  Flag,
  Hand,
  Maximize2,
  Move,
  Pencil,
  RotateCw,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type {
  AferMode,
  CustomTulipaVectorData,
  RaceMilestoneKind,
  RoadbookTulipa,
  TulipaComposition,
  TulipaIconKind,
  TulipaLayerTransform,
  TulipaStamp,
  TulipaStampIconId,
} from '../types/rally';

export interface TulipaCatalogItem {
  kind: TulipaIconKind;
  label: string;
  shortLabel: string;
  category: 'direcao' | 'bifurcacao' | 'rotatoria' | 'obstaculo';
}

export interface TulipaStampCatalogItem {
  iconId: TulipaStampIconId;
  label: string;
  shortLabel: string;
  category: 'construcoes' | 'natureza_alertas';
}

export const TULIPA_CATALOG: TulipaCatalogItem[] = [
  { kind: 'start', label: 'Início / Largada', shortLabel: 'Início', category: 'direcao' },
  { kind: 'straight', label: 'Reto (Seguir em Frente)', shortLabel: 'Reto', category: 'direcao' },
  { kind: 'right', label: 'Direita 90°', shortLabel: 'Dir 90°', category: 'direcao' },
  { kind: 'left', label: 'Esquerda 90°', shortLabel: 'Esq 90°', category: 'direcao' },
  { kind: 'slight_right', label: 'Direita 45°', shortLabel: 'Dir 45°', category: 'direcao' },
  { kind: 'slight_left', label: 'Esquerda 45°', shortLabel: 'Esq 45°', category: 'direcao' },
  { kind: 'sharp_right', label: 'Cotovelo Direita', shortLabel: 'Cotov. D', category: 'direcao' },
  { kind: 'sharp_left', label: 'Cotovelo Esquerda', shortLabel: 'Cotov. E', category: 'direcao' },
  { kind: 's_right', label: 'S (Esse Direita)', shortLabel: 'S Dir', category: 'direcao' },
  { kind: 's_left', label: 'S (Esse Esquerda)', shortLabel: 'S Esq', category: 'direcao' },
  { kind: 'u_turn_right', label: 'Retorno (U) Direita', shortLabel: 'Ret. U D', category: 'direcao' },
  { kind: 'u_turn_left', label: 'Retorno (U) Esquerda', shortLabel: 'Ret. U E', category: 'direcao' },
  { kind: 'fork_y', label: 'Bifurcação em Y', shortLabel: 'Bif. Y', category: 'bifurcacao' },
  { kind: 'fork_right', label: 'Bifurcação Direita', shortLabel: 'Bif. D', category: 'bifurcacao' },
  { kind: 'fork_left', label: 'Bifurcação Esquerda', shortLabel: 'Bif. E', category: 'bifurcacao' },
  { kind: 'fork_asymmetric_right', label: 'Bifurcação Assimétrica Dir.', shortLabel: 'Bif. Assim. D', category: 'bifurcacao' },
  { kind: 'fork_asymmetric_left', label: 'Bifurcação Assimétrica Esq.', shortLabel: 'Bif. Assim. E', category: 'bifurcacao' },
  { kind: 't_right', label: 'Entroncamento em T (Dir)', shortLabel: 'T Dir', category: 'bifurcacao' },
  { kind: 't_left', label: 'Entroncamento em T (Esq)', shortLabel: 'T Esq', category: 'bifurcacao' },
  { kind: 't_both', label: 'Entroncamento em T (Frente)', shortLabel: 'T Centro', category: 'bifurcacao' },
  { kind: 'crossroads', label: 'Encruzilhada (+)', shortLabel: 'Cruz (+)', category: 'bifurcacao' },
  { kind: 'crossroads_x', label: 'Cruzamento em X', shortLabel: 'Cruz. X', category: 'bifurcacao' },
  { kind: 'cross_right', label: 'Encruzilhada p/ Direita', shortLabel: 'Cruz. D', category: 'bifurcacao' },
  { kind: 'cross_left', label: 'Encruzilhada p/ Esquerda', shortLabel: 'Cruz. E', category: 'bifurcacao' },
  { kind: 'secondary_right', label: 'Estradinha / Entr. Sec. Dir', shortLabel: 'Sec. Dir', category: 'bifurcacao' },
  { kind: 'secondary_left', label: 'Estradinha / Entr. Sec. Esq', shortLabel: 'Sec. Esq', category: 'bifurcacao' },
  { kind: 'dual_carriageway', label: 'Pista Dupla / Canteiro', shortLabel: 'P. Dupla', category: 'direcao' },
  { kind: 'roundabout', label: 'Rotatória / Trevo', shortLabel: 'Trevo', category: 'rotatoria' },
  { kind: 'roundabout_balloon', label: 'Balão / Retorno em Balão', shortLabel: 'Balão', category: 'rotatoria' },
  { kind: 'u_turn_balloon', label: 'Retorno 180° Balão', shortLabel: 'Ret. Balão', category: 'rotatoria' },
  { kind: 'roundabout_1', label: 'Rotatória 1ª Saída', shortLabel: 'Rot. 1ª', category: 'rotatoria' },
  { kind: 'roundabout_2', label: 'Rotatória 2ª Saída', shortLabel: 'Rot. 2ª', category: 'rotatoria' },
  { kind: 'roundabout_3', label: 'Rotatória 3ª Saída', shortLabel: 'Rot. 3ª', category: 'rotatoria' },
  { kind: 'bridge', label: 'Ponte / Pontilhão', shortLabel: 'Ponte', category: 'obstaculo' },
  { kind: 'narrow_bridge', label: 'Ponte Estreita', shortLabel: 'P. Estreita', category: 'obstaculo' },
  { kind: 'cattle_guard', label: 'Mata-Burro', shortLabel: 'M-Burro', category: 'obstaculo' },
  { kind: 'gate', label: 'Porteira / Cancela', shortLabel: 'Porteira', category: 'obstaculo' },
  { kind: 'water', label: 'Passagem Molhada / Rio', shortLabel: 'Riacho', category: 'obstaculo' },
  { kind: 'railroad', label: 'Trilho de Trem', shortLabel: 'Trilho', category: 'obstaculo' },
  { kind: 'steep_up', label: 'Subida Íngreme', shortLabel: 'Subida', category: 'obstaculo' },
  { kind: 'steep_down', label: 'Descida Íngreme', shortLabel: 'Descida', category: 'obstaculo' },
  { kind: 'danger', label: 'Perigo (!)', shortLabel: 'Perigo !', category: 'obstaculo' },
  { kind: 'neutral', label: 'Neutro / Posto Controle', shortLabel: 'Neutro', category: 'obstaculo' },
  { kind: 'finish', label: 'Fim de Prova / Chegada', shortLabel: 'Fim', category: 'obstaculo' },
];

export const TULIPA_STAMP_CATALOG: TulipaStampCatalogItem[] = [
  // Categoria B — Construções e Marcos da Estrada
  { iconId: 'house', label: 'Casa / Residência', shortLabel: 'Casa', category: 'construcoes' },
  { iconId: 'church', label: 'Igreja / Capelinha', shortLabel: 'Igreja', category: 'construcoes' },
  { iconId: 'shed', label: 'Galpão / Ginásio / Barracão', shortLabel: 'Galpão', category: 'construcoes' },
  { iconId: 'tower', label: 'Torre / Antena de Rádio', shortLabel: 'Torre', category: 'construcoes' },
  { iconId: 'school', label: 'Escola / Comunidade / Salão', shortLabel: 'Escola', category: 'construcoes' },
  { iconId: 'pole', label: 'Poste', shortLabel: 'Poste', category: 'construcoes' },
  { iconId: 'pole_trafo', label: 'Poste com Trafo', shortLabel: 'Poste Trafo', category: 'construcoes' },
  { iconId: 'bus_stop', label: 'Ponto de Ônibus', shortLabel: 'Ônibus', category: 'construcoes' },
  { iconId: 'cemetery', label: 'Cemitério (Cruzes)', shortLabel: 'Cemitério', category: 'construcoes' },
  { iconId: 'portico', label: 'Pórtico / Arco', shortLabel: 'Pórtico', category: 'construcoes' },
  { iconId: 'silo', label: 'Silo', shortLabel: 'Silo', category: 'construcoes' },
  { iconId: 'water_tank', label: "Caixa d'Água", shortLabel: "Cx d'Água", category: 'construcoes' },
  { iconId: 'fuel_station', label: 'Posto de Combustível', shortLabel: 'Posto', category: 'construcoes' },
  { iconId: 'sign', label: 'Placa de Sinalização / KM', shortLabel: 'Placa KM', category: 'construcoes' },
  { iconId: 'stop_sign', label: 'Placa PARE', shortLabel: 'PARE', category: 'construcoes' },
  { iconId: 'speed_60', label: 'Placa de Velocidade (60)', shortLabel: 'Placa 60', category: 'construcoes' },
  { iconId: 'fence', label: 'Cerca / Muro', shortLabel: 'Cerca', category: 'construcoes' },
  // Categoria C — Natureza, Obstáculos e Alertas
  { iconId: 'tree', label: 'Árvore Isolada', shortLabel: 'Árvore', category: 'natureza_alertas' },
  { iconId: 'trees', label: 'Eucaliptos / Mata / Pinus', shortLabel: 'Mata', category: 'natureza_alertas' },
  { iconId: 'araucaria', label: 'Araucária / Pinheiro Sul', shortLabel: 'Araucária', category: 'natureza_alertas' },
  { iconId: 'bridge', label: 'Ponte Madeira / Concreto', shortLabel: 'Ponte', category: 'natureza_alertas' },
  { iconId: 'narrow_bridge', label: 'Ponte Estreita', shortLabel: 'P. Estreita', category: 'natureza_alertas' },
  { iconId: 'cattle_guard', label: 'Mata-Burro', shortLabel: 'M-Burro', category: 'natureza_alertas' },
  { iconId: 'double_cattle_guard', label: 'Mata-Burro Duplo', shortLabel: 'M-Burro 2x', category: 'natureza_alertas' },
  { iconId: 'gate', label: 'Porteira / Cancela', shortLabel: 'Porteira', category: 'natureza_alertas' },
  { iconId: 'gate_open', label: 'Porteira Aberta', shortLabel: 'Port. Aberta', category: 'natureza_alertas' },
  { iconId: 'gate_closed', label: 'Porteira Fechada', shortLabel: 'Port. Fech.', category: 'natureza_alertas' },
  { iconId: 'speed_bump', label: 'Lombada / Onda Transversal', shortLabel: 'Lombada', category: 'natureza_alertas' },
  { iconId: 'electronic_bump', label: 'Lombada Eletrônica', shortLabel: 'Lomb. Eletr.', category: 'natureza_alertas' },
  { iconId: 'rocks_curve', label: 'Pedras na Curva / Cascalho', shortLabel: 'Pedras', category: 'natureza_alertas' },
  { iconId: 'ditch', label: 'Valeta / Bueiro', shortLabel: 'Valeta', category: 'natureza_alertas' },
  { iconId: 'erosion', label: 'Erosão / Cratera', shortLabel: 'Erosão', category: 'natureza_alertas' },
  { iconId: 'step_drop', label: 'Degrau / Vala', shortLabel: 'Degrau', category: 'natureza_alertas' },
  { iconId: 'water', label: 'Riacho / Rio / Lama', shortLabel: 'Riacho', category: 'natureza_alertas' },
  { iconId: 'railroad', label: 'Trilho de Trem', shortLabel: 'Trilho', category: 'natureza_alertas' },
  { iconId: 'steep_up', label: 'Subida Íngreme', shortLabel: 'Subida', category: 'natureza_alertas' },
  { iconId: 'steep_down', label: 'Descida Íngreme', shortLabel: 'Descida', category: 'natureza_alertas' },
  { iconId: 'danger_1', label: 'Perigo 1 (!)', shortLabel: 'Perigo !', category: 'natureza_alertas' },
  { iconId: 'danger_2', label: 'Perigo 2 (!!)', shortLabel: 'Perigo !!', category: 'natureza_alertas' },
  { iconId: 'danger_3', label: 'Perigo 3 (!!!)', shortLabel: 'Perigo !!!', category: 'natureza_alertas' },
  { iconId: 'skull_1', label: 'Caveira Perigo 1', shortLabel: 'Perigo ☠', category: 'natureza_alertas' },
  { iconId: 'skull_2', label: 'Caveiras Perigo 2', shortLabel: 'Perigo ☠☠', category: 'natureza_alertas' },
  { iconId: 'skull_3', label: 'Caveiras Perigo 3', shortLabel: 'Perigo ☠☠☠', category: 'natureza_alertas' },
];

export const QUICK_SURVEY_TULIPAS: TulipaIconKind[] = [
  'straight',
  'right',
  'left',
  'slight_right',
  'slight_left',
  'fork_y',
  't_right',
  'crossroads',
  'roundabout',
  'bridge',
  'cattle_guard',
  'danger',
  'neutral',
];

export type QuickPositionKey =
  | 'left_before'
  | 'right_before'
  | 'left_after'
  | 'right_after'
  | 'ahead'
  | 'on_road';

export const QUICK_POSITION_PRESETS: Array<{
  key: QuickPositionKey;
  label: string;
  x: number;
  y: number;
}> = [
  { key: 'left_before', label: 'Esq. Antes', x: 14, y: 47 },
  { key: 'right_before', label: 'Dir. Antes', x: 50, y: 47 },
  { key: 'left_after', label: 'Esq. Depois', x: 14, y: 17 },
  { key: 'right_after', label: 'Dir. Depois', x: 50, y: 17 },
  { key: 'ahead', label: 'Frente', x: 32, y: 15 },
  { key: 'on_road', label: 'Sobre a Via', x: 32, y: 34 },
];

export function inferTulipaIconFromRow(row?: Partial<RoadbookTulipa> | null): TulipaIconKind {
  if (!row) return 'straight';
  if (row.tulipaComposition?.baseSymbol) return row.tulipaComposition.baseSymbol;
  if (row.tulipaIcon) return row.tulipaIcon;
  if (row.type === 'N') return 'neutral';
  const txt = (row.notes || '').toUpperCase();
  if (/LARGAD|IN[IÍ]CIO/.test(txt)) return 'start';
  if (/CHEGAD|FINAL|FIM DE PROVA/.test(txt)) return 'finish';
  if (/PISTA DUPLA|CANTEIR/.test(txt)) return 'dual_carriageway';
  if (/MATA.?BURRO/.test(txt)) return 'cattle_guard';
  if (/PONTE|PONTILH/.test(txt)) return 'bridge';
  if (/PORTEIRA|COLCHET|CANCEL/.test(txt)) return 'gate';
  if (/RIO|MOLHAD|AGUA|ÁGUA|LAGO|RIACHO|LAMA/.test(txt)) return 'water';
  if (/TRILHO|FERROV/.test(txt)) return 'railroad';
  if (/ROTAT|TREVO|BALAO|BALÃO/.test(txt)) return 'roundabout';
  if (/PERIG|CUIDAD|VALET|BURAC|ATEN/.test(txt)) return 'danger';
  if (/RETORNO|180/.test(txt)) return /ESQ/.test(txt) ? 'u_turn_left' : 'u_turn_right';
  if (/BIFURC/.test(txt)) return /ESQ/.test(txt) ? 'fork_left' : /DIR/.test(txt) ? 'fork_right' : 'fork_y';
  if (/CRUZAM|ENCRUZ/.test(txt)) return /ESQ/.test(txt) ? 'cross_left' : /DIR/.test(txt) ? 'cross_right' : 'crossroads';
  if (/FECHAD|COTOV/.test(txt)) return /ESQ/.test(txt) ? 'sharp_left' : 'sharp_right';
  if (/45|SUAV/.test(txt)) return /ESQ/.test(txt) ? 'slight_left' : 'slight_right';
  if (/ESQUERD/.test(txt)) return 'left';
  if (/DIREIT/.test(txt)) return 'right';
  return 'straight';
}

function renderArrowTip(x: number, y: number, angleDeg: number): React.ReactElement {
  return (
    <polygon
      points="-5.5,-4.5 5.5,0 -5.5,4.5"
      fill="#000000"
      transform={`translate(${x},${y}) rotate(${angleDeg})`}
    />
  );
}

/**
 * Renderiza cada carimbo CBA vetorial (Categorias B e C) centrado em (0, 0)
 * em alto contraste preto/branco nítido sobre fundo branco oficial de planilha.
 */
export function renderStampSvgContent(iconId: TulipaStampIconId): React.ReactElement {
  switch (iconId) {
    // Categoria B — Construções e Marcos da Estrada
    case 'house':
      return (
        <g>
          <polygon points="0,-9 -8,-2 8,-2" fill="#000000" stroke="#000000" strokeWidth="1" strokeLinejoin="round" />
          <rect x="-6.5" y="-2" width="13" height="9" fill="#FFFFFF" stroke="#000000" strokeWidth="1.8" />
          <rect x="-2" y="1.5" width="4" height="5.5" fill="#000000" />
        </g>
      );
    case 'church':
      return (
        <g>
          {/* Cruz no topo */}
          <line x1="0" y1="-12" x2="0" y2="-6.5" stroke="#000000" strokeWidth="1.8" strokeLinecap="round" />
          <line x1="-2.5" y1="-9.8" x2="2.5" y2="-9.8" stroke="#000000" strokeWidth="1.8" strokeLinecap="round" />
          {/* Telhado/Torre */}
          <polygon points="0,-6.5 -7.5,0 7.5,0" fill="#FFFFFF" stroke="#000000" strokeWidth="1.8" strokeLinejoin="round" />
          <rect x="-6" y="0" width="12" height="8" fill="#FFFFFF" stroke="#000000" strokeWidth="1.8" />
          <path d="M-2,8 L-2,3.5 A2,2 0 0,1 2,3.5 L2,8 Z" fill="#000000" />
        </g>
      );
    case 'shed':
      return (
        <g>
          <path d="M-9.5,0 L-5,-6.5 L5,-6.5 L9.5,0 Z" fill="#FFFFFF" stroke="#000000" strokeWidth="1.8" strokeLinejoin="round" />
          <rect x="-9" y="0" width="18" height="7.5" fill="#FFFFFF" stroke="#000000" strokeWidth="1.8" />
          <line x1="-5" y1="0" x2="-5" y2="7.5" stroke="#000000" strokeWidth="1.2" />
          <line x1="0" y1="0" x2="0" y2="7.5" stroke="#000000" strokeWidth="1.2" />
          <line x1="5" y1="0" x2="5" y2="7.5" stroke="#000000" strokeWidth="1.2" />
        </g>
      );
    case 'tower':
      return (
        <g>
          <path d="M-5.5,9 L0,-7 L5.5,9" fill="none" stroke="#000000" strokeWidth="1.8" strokeLinejoin="round" />
          <line x1="-3.5" y1="3" x2="3.5" y2="3" stroke="#000000" strokeWidth="1.4" />
          <line x1="-2" y1="-1" x2="2" y2="-1" stroke="#000000" strokeWidth="1.4" />
          <circle cx="0" cy="-7" r="1.5" fill="#000000" />
          <path d="M-4,-9 A5,5 0 0,1 -4,-5 M4,-9 A5,5 0 0,0 4,-5" fill="none" stroke="#000000" strokeWidth="1.3" strokeLinecap="round" />
        </g>
      );
    case 'school':
      return (
        <g>
          {/* Bandeira no topo */}
          <line x1="0" y1="-11" x2="0" y2="-3" stroke="#000000" strokeWidth="1.5" />
          <polygon points="0,-11 6,-9 0,-7" fill="#000000" />
          <rect x="-8.5" y="-3" width="17" height="10" fill="#FFFFFF" stroke="#000000" strokeWidth="1.8" />
          <rect x="-5.5" y="0" width="3" height="3" fill="#000000" />
          <rect x="2.5" y="0" width="3" height="3" fill="#000000" />
          <line x1="-2" y1="7" x2="-2" y2="3.5" stroke="#000000" strokeWidth="2.5" />
          <line x1="2" y1="7" x2="2" y2="3.5" stroke="#000000" strokeWidth="2.5" />
        </g>
      );
    case 'pole':
      return (
        <g>
          <line x1="0" y1="-9" x2="0" y2="9" stroke="#000000" strokeWidth="2.2" strokeLinecap="round" />
          <line x1="-6" y1="-6.5" x2="6" y2="-6.5" stroke="#000000" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="-4.5" cy="-8" r="1.2" fill="#000000" />
          <circle cx="4.5" cy="-8" r="1.2" fill="#000000" />
        </g>
      );
    case 'pole_trafo':
      return (
        <g>
          <line x1="-2" y1="-10" x2="-2" y2="9.5" stroke="#000000" strokeWidth="2.3" strokeLinecap="round" />
          <line x1="-8" y1="-7.5" x2="5" y2="-7.5" stroke="#000000" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="-6.5" cy="-9.2" r="1.2" fill="#000000" />
          <circle cx="3.5" cy="-9.2" r="1.2" fill="#000000" />
          <rect x="-0.5" y="-3.5" width="7.5" height="8" rx="0.8" fill="#FFFFFF" stroke="#000000" strokeWidth="1.7" />
          <path d="M3.2,-2 L1.8,0.6 L3.7,0.6 L2.3,3.2" fill="none" stroke="#000000" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      );
    case 'bus_stop':
      return (
        <g>
          <path d="M-9.5,-5.5 L9.5,-5.5 L8,-8.5 L-8,-8.5 Z" fill="#000000" />
          <line x1="-7.5" y1="-5.5" x2="-7.5" y2="8.5" stroke="#000000" strokeWidth="1.8" strokeLinecap="round" />
          <line x1="7.5" y1="-5.5" x2="7.5" y2="8.5" stroke="#000000" strokeWidth="1.8" strokeLinecap="round" />
          <rect x="-4.5" y="-2" width="9" height="6.5" rx="1" fill="#FFFFFF" stroke="#000000" strokeWidth="1.6" />
          <line x1="-4.5" y1="1.2" x2="4.5" y2="1.2" stroke="#000000" strokeWidth="1.2" />
          <circle cx="-2.4" cy="5.2" r="1.1" fill="#000000" />
          <circle cx="2.4" cy="5.2" r="1.1" fill="#000000" />
        </g>
      );
    case 'cemetery':
      return (
        <g>
          <line x1="-10.5" y1="8.5" x2="10.5" y2="8.5" stroke="#000000" strokeWidth="1.6" strokeLinecap="round" />
          <line x1="-6" y1="0" x2="-6" y2="8.5" stroke="#000000" strokeWidth="1.7" strokeLinecap="round" />
          <line x1="-8.5" y1="2.8" x2="-3.5" y2="2.8" stroke="#000000" strokeWidth="1.6" strokeLinecap="round" />
          <line x1="0" y1="-6.5" x2="0" y2="8.5" stroke="#000000" strokeWidth="2.1" strokeLinecap="round" />
          <line x1="-3.5" y1="-2.5" x2="3.5" y2="-2.5" stroke="#000000" strokeWidth="2" strokeLinecap="round" />
          <line x1="6" y1="0" x2="6" y2="8.5" stroke="#000000" strokeWidth="1.7" strokeLinecap="round" />
          <line x1="3.5" y1="2.8" x2="8.5" y2="2.8" stroke="#000000" strokeWidth="1.6" strokeLinecap="round" />
        </g>
      );
    case 'portico':
      return (
        <g>
          <rect x="-10" y="-8.5" width="20" height="5" fill="#000000" />
          <line x1="-8.5" y1="-3.5" x2="-8.5" y2="8.5" stroke="#000000" strokeWidth="2.4" strokeLinecap="round" />
          <line x1="8.5" y1="-3.5" x2="8.5" y2="8.5" stroke="#000000" strokeWidth="2.4" strokeLinecap="round" />
          <line x1="-6" y1="-6" x2="6" y2="-6" stroke="#FFFFFF" strokeWidth="1.3" strokeDasharray="2 1.5" />
        </g>
      );
    case 'silo':
      return (
        <g>
          <polygon points="0,-10 -6,-4.5 6,-4.5" fill="#000000" stroke="#000000" strokeWidth="1" strokeLinejoin="round" />
          <rect x="-5.5" y="-4.5" width="11" height="9.5" fill="#FFFFFF" stroke="#000000" strokeWidth="1.8" />
          <line x1="-4" y1="5" x2="-5" y2="9" stroke="#000000" strokeWidth="1.8" strokeLinecap="round" />
          <line x1="4" y1="5" x2="5" y2="9" stroke="#000000" strokeWidth="1.8" strokeLinecap="round" />
          <line x1="-5.5" y1="0" x2="5.5" y2="0" stroke="#000000" strokeWidth="1.2" />
        </g>
      );
    case 'water_tank':
      return (
        <g>
          <rect x="-6.5" y="-9.5" width="13" height="8" rx="1.2" fill="#FFFFFF" stroke="#000000" strokeWidth="1.8" />
          <path d="M-6.5,-5.5 Q-3,-7 0,-5.5 T6.5,-5.5" fill="none" stroke="#000000" strokeWidth="1.3" />
          <line x1="-4.5" y1="-1.5" x2="-6.5" y2="9" stroke="#000000" strokeWidth="1.7" strokeLinecap="round" />
          <line x1="4.5" y1="-1.5" x2="6.5" y2="9" stroke="#000000" strokeWidth="1.7" strokeLinecap="round" />
          <line x1="-5.2" y1="3.5" x2="5.2" y2="3.5" stroke="#000000" strokeWidth="1.3" />
        </g>
      );
    case 'fuel_station':
      return (
        <g>
          <rect x="-6" y="-8.5" width="9.5" height="16.5" rx="1.2" fill="#FFFFFF" stroke="#000000" strokeWidth="1.8" />
          <rect x="-4" y="-6.2" width="5.5" height="4.5" fill="#000000" />
          <path d="M3.5,-4 L7,-4 L7,4.5 A1.5,1.5 0 0,1 4,4.5 L4,1" fill="none" stroke="#000000" strokeWidth="1.5" strokeLinecap="round" />
          <line x1="-8" y1="8" x2="8.5" y2="8" stroke="#000000" strokeWidth="1.8" strokeLinecap="round" />
        </g>
      );
    case 'sign':
      return (
        <g>
          <line x1="0" y1="1" x2="0" y2="9.5" stroke="#000000" strokeWidth="2" strokeLinecap="round" />
          <rect x="-8" y="-8.5" width="16" height="10" rx="1.5" fill="#FFFFFF" stroke="#000000" strokeWidth="1.8" />
          <text x="0" y="-1.5" textAnchor="middle" fontSize="6.5" fontWeight="900" fill="#000000" fontFamily="monospace">
            KM
          </text>
        </g>
      );
    case 'stop_sign':
      return (
        <g>
          <polygon
            points="-4.2,-9.5 4.2,-9.5 9.5,-4.2 9.5,4.2 4.2,9.5 -4.2,9.5 -9.5,4.2 -9.5,-4.2"
            fill="#000000"
            stroke="#000000"
            strokeWidth="1.2"
          />
          <text x="0" y="2.2" textAnchor="middle" fontSize="5.4" fontWeight="900" fill="#FFFFFF" fontFamily="sans-serif">
            PARE
          </text>
        </g>
      );
    case 'speed_60':
      return (
        <g>
          <circle cx="0" cy="0" r="9.5" fill="#FFFFFF" stroke="#000000" strokeWidth="2.3" />
          <circle cx="0" cy="0" r="7.2" fill="none" stroke="#000000" strokeWidth="0.9" />
          <text x="0" y="3.2" textAnchor="middle" fontSize="9.2" fontWeight="900" fill="#000000" fontFamily="sans-serif">
            60
          </text>
        </g>
      );
    case 'fence':
      return (
        <g>
          <line x1="-9" y1="-3.5" x2="9" y2="-3.5" stroke="#000000" strokeWidth="1.7" />
          <line x1="-9" y1="2.5" x2="9" y2="2.5" stroke="#000000" strokeWidth="1.7" />
          <line x1="-7" y1="-6.5" x2="-7" y2="7" stroke="#000000" strokeWidth="2.2" strokeLinecap="round" />
          <line x1="0" y1="-6.5" x2="0" y2="7" stroke="#000000" strokeWidth="2.2" strokeLinecap="round" />
          <line x1="7" y1="-6.5" x2="7" y2="7" stroke="#000000" strokeWidth="2.2" strokeLinecap="round" />
        </g>
      );

    // Categoria C — Natureza, Obstáculos e Alertas
    case 'tree':
      return (
        <g>
          <line x1="0" y1="2" x2="0" y2="9" stroke="#000000" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="0" cy="-2.5" r="5.5" fill="#FFFFFF" stroke="#000000" strokeWidth="1.9" />
          <circle cx="-3.5" cy="0" r="3.5" fill="#FFFFFF" stroke="#000000" strokeWidth="1.7" />
          <circle cx="3.5" cy="0" r="3.5" fill="#FFFFFF" stroke="#000000" strokeWidth="1.7" />
          <circle cx="0" cy="-1.5" r="4" fill="#FFFFFF" />
        </g>
      );
    case 'trees':
      return (
        <g>
          <polygon points="-6,-6 -9.5,3 -2.5,3" fill="#000000" />
          <line x1="-6" y1="3" x2="-6" y2="7.5" stroke="#000000" strokeWidth="1.6" />
          <polygon points="0,-9 -4,2 4,2" fill="#000000" />
          <line x1="0" y1="2" x2="0" y2="8" stroke="#000000" strokeWidth="1.8" />
          <polygon points="6,-6 2.5,3 9.5,3" fill="#000000" />
          <line x1="6" y1="3" x2="6" y2="7.5" stroke="#000000" strokeWidth="1.6" />
        </g>
      );
    case 'araucaria':
      return (
        <g>
          <line x1="0" y1="-6" x2="0" y2="9.5" stroke="#000000" strokeWidth="2.3" strokeLinecap="round" />
          <path d="M-9.5,-5.5 Q0,-9.5 9.5,-5.5" fill="none" stroke="#000000" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M-6.5,-2 Q0,-4.8 6.5,-2" fill="none" stroke="#000000" strokeWidth="2" strokeLinecap="round" />
          <ellipse cx="-8" cy="-5.2" rx="2.4" ry="1.4" fill="#000000" />
          <ellipse cx="0" cy="-7.6" rx="3" ry="1.6" fill="#000000" />
          <ellipse cx="8" cy="-5.2" rx="2.4" ry="1.4" fill="#000000" />
        </g>
      );
    case 'bridge':
      return (
        <g>
          <rect x="-8" y="-6.5" width="16" height="13" fill="#FFFFFF" />
          <path d="M-10,-8.5 L-6,-4.5 L-6,4.5 L-10,8.5 M10,-8.5 L6,-4.5 L6,4.5 L10,8.5" stroke="#000000" strokeWidth="2.3" fill="none" strokeLinecap="round" />
        </g>
      );
    case 'narrow_bridge':
      return (
        <g>
          <rect x="-6.5" y="-6.5" width="13" height="13" fill="#FFFFFF" />
          <path d="M-9,-9 L-4.2,-4.5 L-4.2,4.5 L-9,9 M9,-9 L4.2,-4.5 L4.2,4.5 L9,9" stroke="#000000" strokeWidth="2.5" fill="none" strokeLinecap="round" />
          <line x1="-4.2" y1="0" x2="4.2" y2="0" stroke="#000000" strokeWidth="1.3" strokeDasharray="1.5 1.5" />
        </g>
      );
    case 'cattle_guard':
      return (
        <g>
          <rect x="-9.5" y="-6.5" width="19" height="13" fill="#FFFFFF" stroke="#000000" strokeWidth="1.6" />
          <line x1="-8" y1="-3" x2="8" y2="-3" stroke="#000000" strokeWidth="1.8" />
          <line x1="-8" y1="0" x2="8" y2="0" stroke="#000000" strokeWidth="1.8" />
          <line x1="-8" y1="3" x2="8" y2="3" stroke="#000000" strokeWidth="1.8" />
        </g>
      );
    case 'double_cattle_guard':
      return (
        <g>
          <rect x="-9.5" y="-8.5" width="19" height="7" fill="#FFFFFF" stroke="#000000" strokeWidth="1.5" />
          <line x1="-8" y1="-6" x2="8" y2="-6" stroke="#000000" strokeWidth="1.5" />
          <line x1="-8" y1="-3.5" x2="8" y2="-3.5" stroke="#000000" strokeWidth="1.5" />
          <rect x="-9.5" y="1.5" width="19" height="7" fill="#FFFFFF" stroke="#000000" strokeWidth="1.5" />
          <line x1="-8" y1="4" x2="8" y2="4" stroke="#000000" strokeWidth="1.5" />
          <line x1="-8" y1="6.5" x2="8" y2="6.5" stroke="#000000" strokeWidth="1.5" />
        </g>
      );
    case 'gate':
      return (
        <g>
          <rect x="-10" y="-4" width="20" height="8" fill="#FFFFFF" stroke="#000000" strokeWidth="1.7" />
          <line x1="-10" y1="-4" x2="10" y2="4" stroke="#000000" strokeWidth="1.6" />
          <circle cx="-10" cy="0" r="2" fill="#000000" />
          <circle cx="10" cy="0" r="2" fill="#000000" />
        </g>
      );
    case 'gate_open':
      return (
        <g>
          <circle cx="-9" cy="3" r="2" fill="#000000" />
          <circle cx="9" cy="3" r="2" fill="#000000" />
          <path d="M-9,3 L-4,-6.5 M9,3 L4,-6.5" stroke="#000000" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M-3,-2 L3,-2" stroke="#000000" strokeWidth="1.2" strokeDasharray="1.5 1.5" />
        </g>
      );
    case 'gate_closed':
      return (
        <g>
          <rect x="-10" y="-5" width="20" height="10" fill="#000000" stroke="#000000" strokeWidth="1.5" />
          <line x1="-8" y1="-2" x2="8" y2="-2" stroke="#FFFFFF" strokeWidth="1.5" />
          <line x1="-8" y1="2" x2="8" y2="2" stroke="#FFFFFF" strokeWidth="1.5" />
          <circle cx="-10" cy="0" r="2.2" fill="#000000" stroke="#FFFFFF" strokeWidth="0.9" />
          <circle cx="10" cy="0" r="2.2" fill="#000000" stroke="#FFFFFF" strokeWidth="0.9" />
        </g>
      );
    case 'speed_bump':
      return (
        <g>
          <rect x="-10.5" y="-4.5" width="21" height="9" fill="#FFFFFF" />
          <path d="M-10,2.5 Q-6,-4.5 -2,2.5 Q2,-4.5 6,2.5 Q8.5,-1.5 10,2.5" fill="none" stroke="#000000" strokeWidth="2.4" strokeLinecap="round" />
          <line x1="-10" y1="5" x2="10" y2="5" stroke="#000000" strokeWidth="1.6" />
        </g>
      );
    case 'electronic_bump':
      return (
        <g>
          <rect x="-10" y="1" width="20" height="7" rx="1.2" fill="#FFFFFF" stroke="#000000" strokeWidth="1.6" />
          <path d="M-7.5,6 Q-3.5,1 0,6 Q3.5,1 7.5,6" fill="none" stroke="#000000" strokeWidth="1.8" />
          <line x1="0" y1="1" x2="0" y2="-7.5" stroke="#000000" strokeWidth="1.8" />
          <rect x="-3.5" y="-9.5" width="7" height="4" rx="0.8" fill="#000000" />
          <circle cx="0" cy="-7.5" r="1.2" fill="#FFFFFF" />
        </g>
      );
    case 'rocks_curve':
      return (
        <g>
          <polygon points="-8,6 -4,-2 1,6" fill="#000000" stroke="#000000" strokeWidth="1" strokeLinejoin="round" />
          <polygon points="0,6 4.5,-4.5 9,6" fill="#FFFFFF" stroke="#000000" strokeWidth="1.8" strokeLinejoin="round" />
          <circle cx="-6" cy="-4.5" r="1.4" fill="#000000" />
          <circle cx="-1" cy="-6.5" r="1.2" fill="#000000" />
          <circle cx="6.5" cy="-5.5" r="1.3" fill="#000000" />
        </g>
      );
    case 'ditch':
      return (
        <g>
          <rect x="-10" y="-5" width="20" height="10" fill="#FFFFFF" />
          <path d="M-10,-3 L-4,4 L4,-4 L10,3" fill="none" stroke="#000000" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      );
    case 'erosion':
      return (
        <g>
          <path d="M-10,-3 L-6,-3 L-3,6 L1,-1 L4,6 L7,-3 L10,-3" fill="none" stroke="#000000" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="-3" cy="-6" r="1.3" fill="#000000" />
          <circle cx="4" cy="-6" r="1.3" fill="#000000" />
        </g>
      );
    case 'step_drop':
      return (
        <g>
          <path d="M-10,-4 L0,-4 L0,4 L10,4" fill="none" stroke="#000000" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M4,-6 L4,-1 M2.2,-2.8 L4,-0.8 L5.8,-2.8" fill="none" stroke="#000000" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      );
    case 'water':
      return (
        <g>
          <path d="M-10,-2.5 Q-5,-6.5 0,-2.5 T10,-2.5" stroke="#000000" strokeWidth="2.2" fill="none" strokeLinecap="round" />
          <path d="M-10,3 Q-5,-1 0,3 T10,3" stroke="#000000" strokeWidth="2.2" fill="none" strokeLinecap="round" />
        </g>
      );
    case 'railroad':
      return (
        <g>
          <line x1="-10" y1="-2" x2="10" y2="2" stroke="#000000" strokeWidth="2" />
          <line x1="-10" y1="2" x2="10" y2="6" stroke="#000000" strokeWidth="2" />
          <line x1="-6" y1="-4.5" x2="-7.5" y2="5.5" stroke="#000000" strokeWidth="1.8" />
          <line x1="0" y1="-3" x2="-1.5" y2="7" stroke="#000000" strokeWidth="1.8" />
          <line x1="6" y1="-1.5" x2="4.5" y2="8.5" stroke="#000000" strokeWidth="1.8" />
        </g>
      );
    case 'steep_up':
      return (
        <g>
          <polygon points="-9,7 9,-6 9,7" fill="#FFFFFF" stroke="#000000" strokeWidth="1.9" strokeLinejoin="round" />
          <path d="M-6,1 L3,-5.5" stroke="#000000" strokeWidth="1.8" strokeLinecap="round" />
        </g>
      );
    case 'steep_down':
      return (
        <g>
          <polygon points="-9,-6 9,7 -9,7" fill="#FFFFFF" stroke="#000000" strokeWidth="1.9" strokeLinejoin="round" />
          <path d="M-3,-5.5 L6,1" stroke="#000000" strokeWidth="1.8" strokeLinecap="round" />
        </g>
      );
    case 'danger_1':
      return (
        <g>
          <polygon points="0,-9.5 9.5,7.5 -9.5,7.5" fill="#FFFFFF" stroke="#000000" strokeWidth="2.1" strokeLinejoin="round" />
          <text x="0" y="5.5" textAnchor="middle" fontSize="11" fontWeight="900" fill="#000000" fontFamily="sans-serif">
            !
          </text>
        </g>
      );
    case 'danger_2':
      return (
        <g>
          <polygon points="0,-10 10.5,8 -10.5,8" fill="#FFFFFF" stroke="#000000" strokeWidth="2.1" strokeLinejoin="round" />
          <text x="0" y="5.8" textAnchor="middle" fontSize="9.5" fontWeight="900" fill="#000000" fontFamily="sans-serif">
            !!
          </text>
        </g>
      );
    case 'danger_3':
      return (
        <g>
          <polygon points="0,-10.5 11.5,8.5 -11.5,8.5" fill="#000000" stroke="#000000" strokeWidth="1.6" strokeLinejoin="round" />
          <text x="0" y="6.2" textAnchor="middle" fontSize="9" fontWeight="900" fill="#FFFFFF" fontFamily="sans-serif">
            !!!
          </text>
        </g>
      );
    case 'skull_1':
      return (
        <g>
          <circle cx="0" cy="-2" r="6.2" fill="#FFFFFF" stroke="#000000" strokeWidth="1.8" />
          <rect x="-3.4" y="2.5" width="6.8" height="4.2" rx="1" fill="#FFFFFF" stroke="#000000" strokeWidth="1.6" />
          <circle cx="-2.2" cy="-2.2" r="1.4" fill="#000000" />
          <circle cx="2.2" cy="-2.2" r="1.4" fill="#000000" />
          <line x1="-1.5" y1="4.5" x2="-1.5" y2="6.7" stroke="#000000" strokeWidth="1.1" />
          <line x1="1.5" y1="4.5" x2="1.5" y2="6.7" stroke="#000000" strokeWidth="1.1" />
          <line x1="-8" y1="8.5" x2="8" y2="-7.5" stroke="#000000" strokeWidth="1.3" strokeLinecap="round" opacity="0.5" />
          <line x1="8" y1="8.5" x2="-8" y2="-7.5" stroke="#000000" strokeWidth="1.3" strokeLinecap="round" opacity="0.5" />
        </g>
      );
    case 'skull_2':
      return (
        <g>
          {[-5.2, 5.2].map((dx) => (
            <g key={dx} transform={`translate(${dx},0) scale(0.68)`}>
              <circle cx="0" cy="-2" r="6.2" fill="#FFFFFF" stroke="#000000" strokeWidth="2.1" />
              <rect x="-3.4" y="2.5" width="6.8" height="4.2" rx="1" fill="#FFFFFF" stroke="#000000" strokeWidth="1.9" />
              <circle cx="-2.2" cy="-2.2" r="1.5" fill="#000000" />
              <circle cx="2.2" cy="-2.2" r="1.5" fill="#000000" />
            </g>
          ))}
        </g>
      );
    case 'skull_3':
      return (
        <g>
          {[-7.2, 0, 7.2].map((dx) => (
            <g key={dx} transform={`translate(${dx},0) scale(0.55)`}>
              <circle cx="0" cy="-2" r="6.2" fill="#000000" stroke="#000000" strokeWidth="1.8" />
              <rect x="-3.4" y="2.5" width="6.8" height="4.2" rx="1" fill="#FFFFFF" stroke="#000000" strokeWidth="1.8" />
              <circle cx="-2.2" cy="-2.2" r="1.5" fill="#FFFFFF" />
              <circle cx="2.2" cy="-2.2" r="1.5" fill="#FFFFFF" />
            </g>
          ))}
        </g>
      );
  }
}

export const DangerSkullsBadge: React.FC<{ level?: 0 | 1 | 2 | 3; size?: number }> = ({
  level = 0,
  size = 16,
}) => {
  if (!level || level <= 0) return null;
  return (
    <span className="inline-flex items-center gap-0.5" title={`Perigo Nível ${level}`}>
      {Array.from({ length: level }).map((_, i) => (
        <svg key={i} width={size} height={size} viewBox="-10 -10 20 20" className="shrink-0">
          <circle cx="0" cy="-1.5" r="6" fill="#18181B" stroke="#FFFFFF" strokeWidth="1.2" />
          <rect x="-3.2" y="3" width="6.4" height="3.8" rx="0.8" fill="#18181B" stroke="#FFFFFF" strokeWidth="1.1" />
          <circle cx="-2.1" cy="-1.8" r="1.4" fill="#FFFFFF" />
          <circle cx="2.1" cy="-1.8" r="1.4" fill="#FFFFFF" />
        </svg>
      ))}
    </span>
  );
};

function renderBadgeSymbol(
  kind: 'bridge' | 'cattle_guard' | 'danger' | 'gate' | 'water',
  cx: number,
  cy: number,
  scale = 1
): React.ReactElement {
  const mapped: TulipaStampIconId = kind === 'danger' ? 'danger_1' : kind;
  return (
    <g transform={`translate(${cx},${cy}) scale(${scale})`}>
      {renderStampSvgContent(mapped)}
    </g>
  );
}

function formatLayerTransform(t?: TulipaLayerTransform): string | undefined {
  if (!t || (t.x === 0 && t.y === 0 && t.rotation === 0)) return undefined;
  return `translate(${t.x},${t.y}) rotate(${t.rotation}, 32, 32)`;
}

function renderBaseAltSvg(icon: TulipaIconKind): React.ReactNode {
  switch (icon) {
    case 'right':
      return <line x1="20" y1="30" x2="20" y2="12" stroke="#9CA3AF" strokeWidth="3" strokeLinecap="round" />;
    case 'left':
      return <line x1="44" y1="30" x2="44" y2="12" stroke="#9CA3AF" strokeWidth="3" strokeLinecap="round" />;
    case 'slight_right':
      return <line x1="24" y1="34" x2="24" y2="12" stroke="#9CA3AF" strokeWidth="3" strokeLinecap="round" />;
    case 'slight_left':
      return <line x1="40" y1="34" x2="40" y2="12" stroke="#9CA3AF" strokeWidth="3" strokeLinecap="round" />;
    case 'sharp_right':
      return <line x1="18" y1="22" x2="18" y2="10" stroke="#9CA3AF" strokeWidth="3" strokeLinecap="round" />;
    case 'sharp_left':
      return <line x1="46" y1="22" x2="46" y2="10" stroke="#9CA3AF" strokeWidth="3" strokeLinecap="round" />;
    case 'fork_right':
      return <line x1="32" y1="36" x2="14" y2="14" stroke="#9CA3AF" strokeWidth="3.2" strokeLinecap="round" />;
    case 'fork_left':
      return <line x1="32" y1="36" x2="50" y2="14" stroke="#9CA3AF" strokeWidth="3.2" strokeLinecap="round" />;
    case 'fork_y':
      return (
        <>
          <line x1="32" y1="36" x2="14" y2="14" stroke="#9CA3AF" strokeWidth="3" strokeLinecap="round" />
          <line x1="32" y1="36" x2="50" y2="14" stroke="#9CA3AF" strokeWidth="3" strokeLinecap="round" />
        </>
      );
    case 'fork_asymmetric_right':
      return <line x1="26" y1="34" x2="14" y2="14" stroke="#9CA3AF" strokeWidth="2.6" strokeLinecap="round" />;
    case 'fork_asymmetric_left':
      return <line x1="38" y1="34" x2="50" y2="14" stroke="#9CA3AF" strokeWidth="2.6" strokeLinecap="round" />;
    case 't_right':
      return <line x1="12" y1="24" x2="32" y2="24" stroke="#9CA3AF" strokeWidth="3" strokeLinecap="round" />;
    case 't_left':
      return <line x1="32" y1="24" x2="52" y2="24" stroke="#9CA3AF" strokeWidth="3" strokeLinecap="round" />;
    case 't_both':
      return <line x1="12" y1="34" x2="52" y2="34" stroke="#9CA3AF" strokeWidth="3" strokeLinecap="round" />;
    case 'crossroads':
      return <line x1="12" y1="32" x2="52" y2="32" stroke="#9CA3AF" strokeWidth="3" strokeLinecap="round" />;
    case 'crossroads_x':
      return <line x1="14" y1="50" x2="50" y2="14" stroke="#9CA3AF" strokeWidth="3" strokeLinecap="round" />;
    case 'cross_right':
      return (
        <>
          <line x1="12" y1="32" x2="32" y2="32" stroke="#9CA3AF" strokeWidth="3" strokeLinecap="round" />
          <line x1="32" y1="32" x2="32" y2="12" stroke="#9CA3AF" strokeWidth="3" strokeLinecap="round" />
        </>
      );
    case 'cross_left':
      return (
        <>
          <line x1="52" y1="32" x2="32" y2="32" stroke="#9CA3AF" strokeWidth="3" strokeLinecap="round" />
          <line x1="32" y1="32" x2="32" y2="12" stroke="#9CA3AF" strokeWidth="3" strokeLinecap="round" />
        </>
      );
    case 'secondary_right':
      return (
        <line
          x1="28"
          y1="32"
          x2="54"
          y2="32"
          stroke="#6B7280"
          strokeWidth="1.8"
          strokeDasharray="3 2"
          strokeLinecap="round"
        />
      );
    case 'secondary_left':
      return (
        <line
          x1="36"
          y1="32"
          x2="10"
          y2="32"
          stroke="#6B7280"
          strokeWidth="1.8"
          strokeDasharray="3 2"
          strokeLinecap="round"
        />
      );
    case 'dual_carriageway':
      return (
        <>
          <rect x="29" y="16" width="6" height="32" rx="3" fill="#E5E7EB" stroke="#4B5563" strokeWidth="1.6" />
          <line x1="22" y1="54" x2="22" y2="12" stroke="#9CA3AF" strokeWidth="2.8" strokeLinecap="round" />
        </>
      );
    case 'roundabout':
      return (
        <>
          <circle cx="32" cy="30" r="11" fill="none" stroke="#9CA3AF" strokeWidth="3" />
          <line x1="10" y1="30" x2="21" y2="30" stroke="#9CA3AF" strokeWidth="2.8" />
          <line x1="43" y1="30" x2="54" y2="30" stroke="#9CA3AF" strokeWidth="2.8" />
        </>
      );
    case 'roundabout_balloon':
      return (
        <>
          <circle cx="32" cy="24" r="10" fill="none" stroke="#9CA3AF" strokeWidth="2.8" />
          <line x1="12" y1="24" x2="22" y2="24" stroke="#9CA3AF" strokeWidth="2.4" strokeLinecap="round" />
          <line x1="42" y1="24" x2="52" y2="24" stroke="#9CA3AF" strokeWidth="2.4" strokeLinecap="round" />
        </>
      );
    case 'u_turn_balloon':
      return (
        <>
          <circle cx="32" cy="22" r="10" fill="none" stroke="#9CA3AF" strokeWidth="2.8" />
          <line x1="32" y1="12" x2="32" y2="7" stroke="#9CA3AF" strokeWidth="2.4" strokeLinecap="round" />
        </>
      );
    case 'roundabout_1':
      return (
        <>
          <circle cx="32" cy="30" r="11" fill="none" stroke="#9CA3AF" strokeWidth="3" />
          <line x1="32" y1="19" x2="32" y2="10" stroke="#9CA3AF" strokeWidth="2.8" />
        </>
      );
    case 'roundabout_2':
      return (
        <>
          <circle cx="32" cy="30" r="11" fill="none" stroke="#9CA3AF" strokeWidth="3" />
          <line x1="43" y1="30" x2="54" y2="30" stroke="#9CA3AF" strokeWidth="2.8" />
        </>
      );
    case 'roundabout_3':
      return <circle cx="32" cy="30" r="11" fill="none" stroke="#9CA3AF" strokeWidth="3" />;
    case 'railroad':
      return (
        <>
          <line x1="12" y1="28" x2="52" y2="38" stroke="#4B5563" strokeWidth="2.8" />
          <line x1="20" y1="26" x2="18" y2="34" stroke="#4B5563" strokeWidth="2.2" />
          <line x1="44" y1="32" x2="42" y2="40" stroke="#4B5563" strokeWidth="2.2" />
        </>
      );
    default:
      return null;
  }
}

function renderBaseMainSvg(icon: TulipaIconKind): React.ReactElement {
  switch (icon) {
    case 'start':
      return (
        <>
          <rect x="20" y="47" width="24" height="8" rx="2" fill="#FFFFFF" stroke="#000000" strokeWidth="2.2" />
          <text x="32" y="53" textAnchor="middle" fontSize="6" fontWeight="900" fill="#000000" fontFamily="monospace">
            START
          </text>
          <line x1="32" y1="47" x2="32" y2="14" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" />
          {renderArrowTip(32, 12, -90)}
        </>
      );
    case 'straight':
      return (
        <>
          <line x1="32" y1="54" x2="32" y2="14" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" />
          <circle cx="32" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(32, 12, -90)}
        </>
      );
    case 'right':
      return (
        <>
          <path d="M20,54 L20,30 L50,30" fill="none" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="20" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(52, 30, 0)}
        </>
      );
    case 'left':
      return (
        <>
          <path d="M44,54 L44,30 L14,30" fill="none" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="44" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(12, 30, 180)}
        </>
      );
    case 'slight_right':
      return (
        <>
          <path d="M24,54 L24,34 L48,14" fill="none" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="24" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(50, 12, -40)}
        </>
      );
    case 'slight_left':
      return (
        <>
          <path d="M40,54 L40,34 L16,14" fill="none" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="40" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(14, 12, -140)}
        </>
      );
    case 'sharp_right':
      return (
        <>
          <path d="M18,54 L18,22 L46,44" fill="none" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="18" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(48, 46, 38)}
        </>
      );
    case 'sharp_left':
      return (
        <>
          <path d="M46,54 L46,22 L18,44" fill="none" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="46" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(16, 46, 142)}
        </>
      );
    case 's_right':
      return (
        <>
          <path d="M22,54 L22,40 L42,26 L42,14" fill="none" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="22" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(42, 12, -90)}
        </>
      );
    case 's_left':
      return (
        <>
          <path d="M42,54 L42,40 L22,26 L22,14" fill="none" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="42" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(22, 12, -90)}
        </>
      );
    case 'u_turn_right':
      return (
        <>
          <path d="M20,54 L20,24 A12,12 0 0,1 44,24 L44,48" fill="none" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" />
          <circle cx="20" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(44, 51, 90)}
        </>
      );
    case 'u_turn_left':
      return (
        <>
          <path d="M44,54 L44,24 A12,12 0 0,0 20,24 L20,48" fill="none" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" />
          <circle cx="44" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(20, 51, 90)}
        </>
      );
    case 'fork_right':
      return (
        <>
          <path d="M32,54 L32,36 L49,14" fill="none" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="32" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(50, 12, -52)}
        </>
      );
    case 'fork_left':
      return (
        <>
          <path d="M32,54 L32,36 L15,14" fill="none" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="32" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(14, 12, -128)}
        </>
      );
    case 'fork_y':
      return (
        <>
          <line x1="32" y1="54" x2="32" y2="14" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" />
          <circle cx="32" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(32, 12, -90)}
        </>
      );
    case 'fork_asymmetric_right':
      return (
        <>
          <path d="M26,54 L26,34 L48,16" fill="none" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="26" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(50, 14, -39)}
        </>
      );
    case 'fork_asymmetric_left':
      return (
        <>
          <path d="M38,54 L38,34 L16,16" fill="none" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="38" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(14, 14, -141)}
        </>
      );
    case 't_right':
      return (
        <>
          <path d="M32,54 L32,24 L50,24" fill="none" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="32" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(52, 24, 0)}
        </>
      );
    case 't_left':
      return (
        <>
          <path d="M32,54 L32,24 L14,24" fill="none" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="32" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(12, 24, 180)}
        </>
      );
    case 't_both':
    case 'crossroads':
      return (
        <>
          <line x1="32" y1="54" x2="32" y2="14" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" />
          <circle cx="32" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(32, 12, -90)}
        </>
      );
    case 'crossroads_x':
      return (
        <>
          <line x1="14" y1="14" x2="48" y2="48" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" />
          <circle cx="14" cy="14" r="4.5" fill="#000000" />
          {renderArrowTip(50, 50, 45)}
        </>
      );
    case 'cross_right':
      return (
        <>
          <path d="M32,54 L32,32 L50,32" fill="none" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="32" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(52, 32, 0)}
        </>
      );
    case 'cross_left':
      return (
        <>
          <path d="M32,54 L32,32 L14,32" fill="none" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="32" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(12, 32, 180)}
        </>
      );
    case 'secondary_right':
      return (
        <>
          <line x1="28" y1="54" x2="28" y2="14" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" />
          <circle cx="28" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(28, 12, -90)}
        </>
      );
    case 'secondary_left':
      return (
        <>
          <line x1="36" y1="54" x2="36" y2="14" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" />
          <circle cx="36" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(36, 12, -90)}
        </>
      );
    case 'dual_carriageway':
      return (
        <>
          <line x1="42" y1="54" x2="42" y2="14" stroke="#000000" strokeWidth="4.5" strokeLinecap="round" />
          <circle cx="42" cy="54" r="4.2" fill="#000000" />
          {renderArrowTip(42, 12, -90)}
        </>
      );
    case 'roundabout':
      return (
        <>
          <path d="M32,54 L32,41 A11,11 0 0,0 43,30 A11,11 0 0,0 32,19 L32,12" fill="none" stroke="#000000" strokeWidth="4.4" strokeLinecap="round" />
          <circle cx="32" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(32, 10, -90)}
        </>
      );
    case 'roundabout_balloon':
      return (
        <>
          <path
            d="M32,55 L32,34 A10,10 0 1,1 42,24 A10,10 0 0,1 32,34 L32,50"
            fill="none"
            stroke="#000000"
            strokeWidth="4.3"
            strokeLinecap="round"
          />
          <circle cx="28" cy="54" r="4.2" fill="#000000" />
          {renderArrowTip(36, 51, 90)}
        </>
      );
    case 'u_turn_balloon':
      return (
        <>
          <path
            d="M37,54 L37,31 A10,10 0 1,0 27,31 L27,48"
            fill="none"
            stroke="#000000"
            strokeWidth="4.4"
            strokeLinecap="round"
          />
          <circle cx="37" cy="54" r="4.2" fill="#000000" />
          {renderArrowTip(27, 51, 90)}
        </>
      );
    case 'roundabout_1':
      return (
        <>
          <path d="M32,54 L32,41 A11,11 0 0,0 43,30 L52,30" fill="none" stroke="#000000" strokeWidth="4.4" strokeLinecap="round" />
          <circle cx="32" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(54, 30, 0)}
        </>
      );
    case 'roundabout_2':
      return (
        <>
          <path d="M32,54 L32,41 A11,11 0 0,0 32,19 L32,12" fill="none" stroke="#000000" strokeWidth="4.4" strokeLinecap="round" />
          <circle cx="32" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(32, 10, -90)}
        </>
      );
    case 'roundabout_3':
      return (
        <>
          <path d="M32,54 L32,41 A11,11 0 1,0 21,30 L12,30" fill="none" stroke="#000000" strokeWidth="4.4" strokeLinecap="round" />
          <circle cx="32" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(10, 30, 180)}
        </>
      );
    case 'bridge':
      return (
        <>
          <line x1="32" y1="54" x2="32" y2="14" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" />
          <circle cx="32" cy="54" r="4.5" fill="#000000" />
          {renderBadgeSymbol('bridge', 32, 33, 1.05)}
          {renderArrowTip(32, 12, -90)}
        </>
      );
    case 'narrow_bridge':
      return (
        <>
          <line x1="32" y1="54" x2="32" y2="14" stroke="#000000" strokeWidth="4.2" strokeLinecap="round" />
          <circle cx="32" cy="54" r="4.5" fill="#000000" />
          <g transform="translate(32,33) scale(1.1)">{renderStampSvgContent('narrow_bridge')}</g>
          {renderArrowTip(32, 12, -90)}
        </>
      );
    case 'cattle_guard':
      return (
        <>
          <line x1="32" y1="54" x2="32" y2="14" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" />
          <circle cx="32" cy="54" r="4.5" fill="#000000" />
          {renderBadgeSymbol('cattle_guard', 32, 33, 1.05)}
          {renderArrowTip(32, 12, -90)}
        </>
      );
    case 'gate':
      return (
        <>
          <line x1="32" y1="54" x2="32" y2="14" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" />
          <circle cx="32" cy="54" r="4.5" fill="#000000" />
          {renderBadgeSymbol('gate', 32, 33, 1.1)}
          {renderArrowTip(32, 12, -90)}
        </>
      );
    case 'water':
      return (
        <>
          <line x1="32" y1="54" x2="32" y2="14" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" />
          <circle cx="32" cy="54" r="4.5" fill="#000000" />
          {renderBadgeSymbol('water', 32, 33, 1.05)}
          {renderArrowTip(32, 12, -90)}
        </>
      );
    case 'railroad':
      return (
        <>
          <line x1="32" y1="54" x2="32" y2="14" stroke="#000000" strokeWidth="4.8" strokeLinecap="round" />
          <circle cx="32" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(32, 12, -90)}
        </>
      );
    case 'steep_up':
      return (
        <>
          <line x1="22" y1="54" x2="22" y2="14" stroke="#000000" strokeWidth="4.6" strokeLinecap="round" />
          <circle cx="22" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(22, 12, -90)}
          <path d="M34,48 L52,22 L52,48 Z" fill="#000000" />
        </>
      );
    case 'steep_down':
      return (
        <>
          <line x1="22" y1="54" x2="22" y2="14" stroke="#000000" strokeWidth="4.6" strokeLinecap="round" />
          <circle cx="22" cy="54" r="4.5" fill="#000000" />
          {renderArrowTip(22, 12, -90)}
          <path d="M34,22 L52,48 L34,48 Z" fill="#000000" />
        </>
      );
    case 'danger':
      return (
        <>
          <line x1="20" y1="54" x2="20" y2="14" stroke="#000000" strokeWidth="4.5" strokeLinecap="round" />
          <circle cx="20" cy="54" r="4.2" fill="#000000" />
          {renderArrowTip(20, 12, -90)}
          {renderBadgeSymbol('danger', 44, 34, 1.15)}
        </>
      );
    case 'neutral':
      return (
        <>
          <circle cx="32" cy="32" r="19" fill="#FFFFFF" stroke="#000000" strokeWidth="3.5" />
          <text x="32" y="39" textAnchor="middle" fontSize="22" fontWeight="900" fill="#000000" fontFamily="monospace">
            N
          </text>
        </>
      );
    case 'finish':
      return (
        <>
          <line x1="18" y1="54" x2="18" y2="12" stroke="#000000" strokeWidth="4.2" strokeLinecap="round" />
          <rect x="20" y="13" width="30" height="20" fill="#FFFFFF" stroke="#000000" strokeWidth="2.2" />
          <rect x="20" y="13" width="10" height="10" fill="#000000" />
          <rect x="40" y="13" width="10" height="10" fill="#000000" />
          <rect x="30" y="23" width="10" height="10" fill="#000000" />
          <circle cx="18" cy="54" r="4.2" fill="#000000" />
        </>
      );
  }
}

function renderBaseRoadSvg(
  icon: TulipaIconKind,
  baseTransform?: TulipaLayerTransform,
  altTransform?: TulipaLayerTransform
): React.ReactElement {
  const altNode = renderBaseAltSvg(icon);
  const altTf = formatLayerTransform(altTransform);
  const baseTf = formatLayerTransform(baseTransform);
  return (
    <>
      {altNode ? <g transform={altTf}>{altNode}</g> : null}
      <g transform={baseTf}>{renderBaseMainSvg(icon)}</g>
    </>
  );
}

function renderCustomPathLayer(
  mainPath: string,
  altPaths?: string[],
  baseTransform?: TulipaLayerTransform,
  altTransform?: TulipaLayerTransform,
  mainStrokes?: string[]
): React.ReactElement {
  const effectiveMainList =
    mainStrokes && mainStrokes.length > 0
      ? mainStrokes.filter(Boolean)
      : mainPath
        ? [mainPath]
        : [];
  const primaryPath = effectiveMainList[0] || '';
  const pts = primaryPath
    ? primaryPath
        .replace(/[ML]/gi, ' ')
        .trim()
        .split(/\s+/)
        .map((pair) => pair.split(',').map(Number))
        .filter((p) => p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    : [];
  const origin = pts[0] || [32, 54];
  const end = pts[pts.length - 1] || [32, 12];
  const prev = pts[Math.max(0, pts.length - 2)] || origin;
  const angle = (Math.atan2(end[1] - prev[1], end[0] - prev[0]) * 180) / Math.PI;
  const altTf = formatLayerTransform(altTransform);
  const baseTf = formatLayerTransform(baseTransform);

  return (
    <>
      <g transform={altTf}>
        {(altPaths || []).map((p, idx) => (
          <path
            key={`alt-${idx}`}
            d={p}
            fill="none"
            stroke="#9CA3AF"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
      </g>
      <g transform={baseTf}>
        {effectiveMainList.map((p, idx) => (
          <path
            key={`main-${idx}`}
            d={p}
            fill="none"
            stroke="#000000"
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
        {pts.length >= 1 && (
          <circle cx={origin[0]} cy={origin[1]} r="4.5" fill="#000000" />
        )}
        {pts.length >= 2 && renderArrowTip(end[0], end[1], angle)}
      </g>
    </>
  );
}

interface TulipaDiagramProps {
  icon?: TulipaIconKind;
  customSvg?: CustomTulipaVectorData;
  composition?: TulipaComposition;
  size?: number;
  className?: string;
}

export const TulipaDiagram: React.FC<TulipaDiagramProps> = ({
  icon = 'straight',
  customSvg,
  composition,
  size = 64,
  className = '',
}) => {
  const effectiveBase = composition?.baseSymbol || icon;
  const effectiveCustomMain = composition?.customPaths?.mainPath || customSvg?.mainPath || '';
  const effectiveCustomMainStrokes =
    composition?.customPaths?.mainStrokes || customSvg?.mainStrokes;
  const effectiveCustomAlts = composition?.customPaths?.altPaths || customSvg?.altPaths;
  const effectiveBaseTransform = composition?.baseTransform || customSvg?.baseTransform;
  const effectiveAltTransform = composition?.altTransform || customSvg?.altTransform;
  const stamps = composition?.stamps || [];
  const legacyBadges = !composition && customSvg?.badges ? customSvg.badges : [];
  const hasCustomVector =
    (effectiveCustomMainStrokes && effectiveCustomMainStrokes.length > 0) ||
    Boolean(effectiveCustomMain) ||
    Boolean(effectiveCustomAlts && effectiveCustomAlts.length > 0);

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={`shrink-0 rounded-md border-2 border-zinc-900 bg-white shadow-sm ${className}`}
    >
      <rect x="0" y="0" width="64" height="64" fill="#FFFFFF" />

      {hasCustomVector
        ? renderCustomPathLayer(
            effectiveCustomMain,
            effectiveCustomAlts,
            effectiveBaseTransform,
            effectiveAltTransform,
            effectiveCustomMainStrokes
          )
        : renderBaseRoadSvg(effectiveBase, effectiveBaseTransform, effectiveAltTransform)}

      {legacyBadges.map((b, idx) => (
        <React.Fragment key={`badge-${idx}`}>
          {renderBadgeSymbol(b.kind, b.x, b.y, 0.85)}
        </React.Fragment>
      ))}

      {stamps.map((st, idx) => (
        <g
          key={st.id || `st-${idx}`}
          transform={`translate(${st.x},${st.y}) rotate(${st.rotation || 0}) scale(${st.scale || 1})`}
        >
          {renderStampSvgContent(st.iconId)}
        </g>
      ))}
    </svg>
  );
};

interface TulipaComposerModalProps {
  open: boolean;
  title?: string;
  speedMode?: 'single' | 'abc';
  initialComposition?: TulipaComposition;
  initialIcon?: TulipaIconKind;
  initialCustomSvg?: CustomTulipaVectorData;
  initialNotes?: string;
  initialType?: 'V' | 'D' | 'N';
  initialAvgSpeedKmh?: number;
  initialAvgSpeedKmhA?: number;
  initialAvgSpeedKmhB?: number;
  initialAvgSpeedKmhC?: number;
  initialNeutralSec?: number;
  initialNeutralSecA?: number;
  initialNeutralSecB?: number;
  initialNeutralSecC?: number;
  initialDispMinA?: number;
  initialDispMinB?: number;
  initialDispMinC?: number;
  initialResetsOdometer?: boolean;
  initialIsCalibrationMark?: boolean;
  initialAferMode?: AferMode;
  initialRaceMilestone?: RaceMilestoneKind;
  initialDangerLevel?: 0 | 1 | 2 | 3;
  initialIsPc?: boolean;
  initialIsHiddenSecretPc?: boolean;
  initialPcStageName?: string;
  initialPcRadiusM?: number;
  initialPcLineAngleDeg?: number;
  initialInterKm?: number;
  initialTotalKm?: number;
  prevTotalKm?: number;
  enableDistanceEdit?: boolean;
  availableStages?: string[];
  onSave: (result: {
    tulipaIcon: TulipaIconKind;
    customTulipaSvg?: CustomTulipaVectorData;
    tulipaComposition: TulipaComposition;
    notes: string;
    type: 'V' | 'D' | 'N';
    avgSpeedKmh: number;
    avgSpeedKmhA: number;
    avgSpeedKmhB: number;
    avgSpeedKmhC: number;
    neutralSec: number;
    neutralSecA: number;
    neutralSecB: number;
    neutralSecC: number;
    tdnMs: number | null;
    tdnMsA: number | null;
    tdnMsB: number | null;
    tdnMsC: number | null;
    resetsOdometer: boolean;
    isCalibrationMark: boolean;
    aferMode: AferMode;
    raceMilestone: RaceMilestoneKind;
    dangerLevel: 0 | 1 | 2 | 3;
    isPc: boolean;
    isHiddenSecretPc: boolean;
    pcStageName: string;
    pcRadiusM: number;
    pcLineAngleDeg: number;
    interKm?: number;
    totalKm?: number;
  }) => void;
  onClose: () => void;
}

type ComposerTab = 'base' | 'construcoes' | 'natureza';
type CanvasMode = 'drag_stamps' | 'draw_main' | 'draw_alt';

function parsePathToViewBoxPoints(pathStr: string): Array<[number, number]> {
  return pathStr
    .replace(/[ML]/gi, ' ')
    .trim()
    .split(/\s+/)
    .map((pair) => pair.split(',').map(Number) as [number, number])
    .filter((p) => p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]));
}

function pointsToPathStr(pts: Array<[number, number]>): string {
  return pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`)
    .join(' ');
}

export const TulipaComposerModal: React.FC<TulipaComposerModalProps> = ({
  open,
  title = 'Compositor de Tulipa CBA',
  speedMode = 'abc',
  initialComposition,
  initialIcon = 'straight',
  initialCustomSvg,
  initialNotes = '',
  initialType = 'V',
  initialAvgSpeedKmh = 48,
  initialAvgSpeedKmhA,
  initialAvgSpeedKmhB,
  initialAvgSpeedKmhC,
  initialNeutralSec = 60,
  initialNeutralSecA,
  initialNeutralSecB,
  initialNeutralSecC,
  initialDispMinA = 10,
  initialDispMinB,
  initialDispMinC,
  initialResetsOdometer = false,
  initialIsCalibrationMark = false,
  initialAferMode,
  initialRaceMilestone = 'none',
  initialDangerLevel = 0,
  initialIsPc = false,
  initialIsHiddenSecretPc = false,
  initialPcStageName,
  initialPcRadiusM = 15,
  initialPcLineAngleDeg = 0,
  initialInterKm = 0,
  initialTotalKm = 0,
  prevTotalKm = 0,
  enableDistanceEdit = false,
  availableStages = ['Prova 1'],
  onSave,
  onClose,
}) => {
  const previewSvgRef = useRef<SVGSVGElement | null>(null);

  const [tab, setTab] = useState<ComposerTab>('base');
  const [canvasMode, setCanvasMode] = useState<CanvasMode>('drag_stamps');
  const [quickPosKey, setQuickPosKey] = useState<QuickPositionKey>('right_after');

  const [baseSymbol, setBaseSymbol] = useState<TulipaIconKind>(
    () => initialComposition?.baseSymbol || initialIcon || 'straight'
  );
  const [customMainStrokes, setCustomMainStrokes] = useState<Array<Array<[number, number]>>>(() => {
    const rawStrokes = initialComposition?.customPaths?.mainStrokes || initialCustomSvg?.mainStrokes;
    if (rawStrokes && rawStrokes.length > 0) {
      return rawStrokes.map(parsePathToViewBoxPoints).filter((s) => s.length >= 2);
    }
    const raw = initialComposition?.customPaths?.mainPath || initialCustomSvg?.mainPath;
    const pts = raw ? parsePathToViewBoxPoints(raw) : [];
    return pts.length >= 2 ? [pts] : [];
  });
  const [customAltStrokes, setCustomAltStrokes] = useState<Array<Array<[number, number]>>>(() => {
    const rawAlts = initialComposition?.customPaths?.altPaths || initialCustomSvg?.altPaths || [];
    return rawAlts.map(parsePathToViewBoxPoints).filter((s) => s.length >= 2);
  });
  const [strokeHistory, setStrokeHistory] = useState<Array<'main' | 'alt'>>([]);
  const [stamps, setStamps] = useState<TulipaStamp[]>(() => {
    if (initialComposition?.stamps) {
      return initialComposition.stamps.map((s, idx) => ({
        ...s,
        id: s.id || `st_${idx}_${Date.now()}`,
      }));
    }
    if (initialCustomSvg?.badges && initialCustomSvg.badges.length > 0) {
      return initialCustomSvg.badges.map((b, idx) => ({
        id: `legacy_${idx}`,
        iconId: b.kind === 'danger' ? 'danger_1' : b.kind,
        x: b.x,
        y: b.y,
        scale: 1,
        rotation: 0,
      }));
    }
    return [];
  });

  const [selectedStampId, setSelectedStampId] = useState<string | null>(null);
  const [draggingStampId, setDraggingStampId] = useState<string | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [drawingMainIdx, setDrawingMainIdx] = useState<number | null>(null);
  const [drawingAltIdx, setDrawingAltIdx] = useState<number | null>(null);

  const resolveInitialAfer = (): AferMode => {
    if (initialAferMode) return initialAferMode;
    if (initialIsCalibrationMark) return initialResetsOdometer ? 'end' : 'checkpoint';
    return 'none';
  };

  const [notes, setNotes] = useState(initialNotes);
  const [refType, setRefType] = useState<'V' | 'D' | 'N'>(initialType);
  const [avgSpeedKmh, setAvgSpeedKmh] = useState(initialAvgSpeedKmh);
  const [avgSpeedKmhA, setAvgSpeedKmhA] = useState(initialAvgSpeedKmhA ?? initialAvgSpeedKmh);
  const [avgSpeedKmhB, setAvgSpeedKmhB] = useState(
    initialAvgSpeedKmhB ?? Math.max(20, (initialAvgSpeedKmhA ?? initialAvgSpeedKmh) - 6)
  );
  const [avgSpeedKmhC, setAvgSpeedKmhC] = useState(
    initialAvgSpeedKmhC ?? Math.max(15, (initialAvgSpeedKmhA ?? initialAvgSpeedKmh) - 12)
  );
  const [neutralSec, setNeutralSec] = useState(initialNeutralSec);
  const [neutralSecA, setNeutralSecA] = useState(initialNeutralSecA ?? initialNeutralSec);
  const [neutralSecB, setNeutralSecB] = useState(initialNeutralSecB ?? initialNeutralSecA ?? initialNeutralSec);
  const [neutralSecC, setNeutralSecC] = useState(initialNeutralSecC ?? initialNeutralSecA ?? initialNeutralSec);
  const [dispMinA, setDispMinA] = useState(initialDispMinA);
  const [dispMinB, setDispMinB] = useState(initialDispMinB ?? initialDispMinA);
  const [dispMinC, setDispMinC] = useState(initialDispMinC ?? initialDispMinA);
  const [resetsOdometer, setResetsOdometer] = useState(initialResetsOdometer);
  const [isCalibrationMark, setIsCalibrationMark] = useState(initialIsCalibrationMark);
  const [aferMode, setAferMode] = useState<AferMode>(resolveInitialAfer);
  const [raceMilestone, setRaceMilestone] = useState<RaceMilestoneKind>(initialRaceMilestone);
  const [dangerLevel, setDangerLevel] = useState<0 | 1 | 2 | 3>(initialDangerLevel);
  const [isPc, setIsPc] = useState(initialIsPc);
  const [isHiddenSecretPc, setIsHiddenSecretPc] = useState(initialIsHiddenSecretPc);
  const [pcStageName, setPcStageName] = useState(
    initialPcStageName || availableStages[0] || 'Prova 1'
  );
  const [pcRadiusM, setPcRadiusM] = useState(initialPcRadiusM || 15);
  const [pcLineAngleDeg, setPcLineAngleDeg] = useState(initialPcLineAngleDeg || 0);
  const [interKmVal, setInterKmVal] = useState<number>(initialInterKm || 0);
  const [totalKmVal, setTotalKmVal] = useState<number>(initialTotalKm || 0);

  // Sync state whenever modal opens with a new target
  useEffect(() => {
    if (!open) return;
    setTab('base');
    setCanvasMode('drag_stamps');
    setBaseSymbol(initialComposition?.baseSymbol || initialIcon || 'straight');
    const rawMainStrokes =
      initialComposition?.customPaths?.mainStrokes || initialCustomSvg?.mainStrokes;
    const rawMain = initialComposition?.customPaths?.mainPath || initialCustomSvg?.mainPath;
    const parsedMains =
      rawMainStrokes && rawMainStrokes.length > 0
        ? rawMainStrokes.map(parsePathToViewBoxPoints).filter((s) => s.length >= 2)
        : rawMain
          ? [parsePathToViewBoxPoints(rawMain)].filter((s) => s.length >= 2)
          : [];
    setCustomMainStrokes(parsedMains);
    const rawAlts = initialComposition?.customPaths?.altPaths || initialCustomSvg?.altPaths || [];
    const parsedAlts = rawAlts.map(parsePathToViewBoxPoints).filter((s) => s.length >= 2);
    setCustomAltStrokes(parsedAlts);
    setStrokeHistory([
      ...parsedMains.map(() => 'main' as const),
      ...parsedAlts.map(() => 'alt' as const),
    ]);

    if (initialComposition?.stamps) {
      const cloned = initialComposition.stamps.map((s, idx) => ({
        ...s,
        id: s.id || `st_${idx}_${Date.now()}`,
      }));
      setStamps(cloned);
      setSelectedStampId(cloned[0]?.id || null);
    } else if (initialCustomSvg?.badges && initialCustomSvg.badges.length > 0) {
      const converted: TulipaStamp[] = initialCustomSvg.badges.map((b, idx) => ({
        id: `legacy_${idx}`,
        iconId: b.kind === 'danger' ? 'danger_1' : b.kind,
        x: b.x,
        y: b.y,
        scale: 1,
        rotation: 0,
      }));
      setStamps(converted);
      setSelectedStampId(converted[0]?.id || null);
    } else {
      setStamps([]);
      setSelectedStampId(null);
    }
    const baseA = initialAvgSpeedKmhA ?? initialAvgSpeedKmh;
    const baseNeuA = initialNeutralSecA ?? initialNeutralSec;
    const baseDispA = initialDispMinA ?? 10;
    const resolvedAfer: AferMode = initialAferMode
      ? initialAferMode
      : initialIsCalibrationMark
        ? initialResetsOdometer
          ? 'end'
          : 'checkpoint'
        : 'none';

    setNotes(initialNotes);
    setRefType(initialType);
    setAvgSpeedKmh(initialAvgSpeedKmh);
    setAvgSpeedKmhA(baseA);
    setAvgSpeedKmhB(initialAvgSpeedKmhB ?? Math.max(20, baseA - 6));
    setAvgSpeedKmhC(initialAvgSpeedKmhC ?? Math.max(15, baseA - 12));
    setNeutralSec(baseNeuA);
    setNeutralSecA(baseNeuA);
    setNeutralSecB(initialNeutralSecB ?? baseNeuA);
    setNeutralSecC(initialNeutralSecC ?? baseNeuA);
    setDispMinA(baseDispA);
    setDispMinB(initialDispMinB ?? baseDispA);
    setDispMinC(initialDispMinC ?? baseDispA);
    setResetsOdometer(initialResetsOdometer);
    setIsCalibrationMark(initialIsCalibrationMark || resolvedAfer !== 'none');
    setAferMode(resolvedAfer);
    setRaceMilestone(initialRaceMilestone || 'none');
    setDangerLevel(initialDangerLevel);
    setIsPc(initialIsPc);
    setIsHiddenSecretPc(Boolean(initialIsPc && initialIsHiddenSecretPc));
    setPcStageName(initialPcStageName || availableStages[0] || 'Prova 1');
    setPcRadiusM(initialPcRadiusM || 15);
    setPcLineAngleDeg(initialPcLineAngleDeg || 0);
    setInterKmVal(Number((initialInterKm ?? 0).toFixed(3)));
    setTotalKmVal(Number((initialTotalKm ?? 0).toFixed(3)));
  }, [
    open,
    initialComposition,
    initialIcon,
    initialCustomSvg,
    initialNotes,
    initialType,
    initialAvgSpeedKmh,
    initialAvgSpeedKmhA,
    initialAvgSpeedKmhB,
    initialAvgSpeedKmhC,
    initialNeutralSec,
    initialNeutralSecA,
    initialNeutralSecB,
    initialNeutralSecC,
    initialDispMinA,
    initialDispMinB,
    initialDispMinC,
    initialResetsOdometer,
    initialIsCalibrationMark,
    initialAferMode,
    initialRaceMilestone,
    initialDangerLevel,
    initialIsPc,
    initialIsHiddenSecretPc,
    initialPcStageName,
    initialPcRadiusM,
    initialPcLineAngleDeg,
    initialInterKm,
    initialTotalKm,
    availableStages,
  ]);

  const selectedStamp = useMemo(
    () => stamps.find((s) => s.id === selectedStampId) || null,
    [stamps, selectedStampId]
  );

  const customPathsData = useMemo(() => {
    const validMains = customMainStrokes.filter((s) => s.length >= 2).map(pointsToPathStr);
    const validAlts = customAltStrokes.filter((s) => s.length >= 2).map(pointsToPathStr);
    if (validMains.length === 0 && validAlts.length === 0) return undefined;
    return {
      mainPath: validMains[0] || '',
      mainStrokes: validMains,
      altPaths: validAlts,
    };
  }, [customMainStrokes, customAltStrokes]);

  const liveComposition = useMemo(
    (): TulipaComposition => ({
      baseSymbol,
      customPaths: customPathsData,
      stamps: stamps.map((s) => ({
        id: s.id,
        iconId: s.iconId,
        x: Number(s.x.toFixed(1)),
        y: Number(s.y.toFixed(1)),
        scale: s.scale,
        rotation: s.rotation,
      })),
    }),
    [baseSymbol, customPathsData, stamps]
  );

  if (!open) return null;

  const getViewBoxCoords = (e: React.PointerEvent<SVGSVGElement>): [number, number] => {
    const rect = previewSvgRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return [32, 32];
    const x = Math.max(4, Math.min(60, ((e.clientX - rect.left) / rect.width) * 64));
    const y = Math.max(4, Math.min(60, ((e.clientY - rect.top) / rect.height) * 64));
    return [Number(x.toFixed(1)), Number(y.toFixed(1))];
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const [vx, vy] = getViewBoxCoords(e);
    if (canvasMode === 'draw_main') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsDrawing(true);
      setCustomMainStrokes((prev) => {
        setDrawingMainIdx(prev.length);
        return [...prev, [[vx, vy]]];
      });
      setStrokeHistory((prev) => [...prev, 'main']);
      return;
    }
    if (canvasMode === 'draw_alt') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsDrawing(true);
      setCustomAltStrokes((prev) => {
        setDrawingAltIdx(prev.length);
        return [...prev, [[vx, vy]]];
      });
      setStrokeHistory((prev) => [...prev, 'alt']);
      return;
    }

    // drag_stamps mode: hit-test nearest stamp within 9 viewBox units
    let nearest: TulipaStamp | null = null;
    let bestDist = 10;
    for (let i = stamps.length - 1; i >= 0; i -= 1) {
      const st = stamps[i];
      const d = Math.hypot(vx - st.x, vy - st.y);
      if (d <= bestDist * (st.scale || 1)) {
        bestDist = d;
        nearest = st;
      }
    }
    if (nearest && nearest.id) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setSelectedStampId(nearest.id);
      setDraggingStampId(nearest.id);
    } else if (selectedStampId) {
      // Tapping empty spot moves selected stamp right there
      setStamps((prev) =>
        prev.map((s) => (s.id === selectedStampId ? { ...s, x: vx, y: vy } : s))
      );
    }
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const [vx, vy] = getViewBoxCoords(e);
    if (canvasMode === 'draw_main' && isDrawing && drawingMainIdx !== null) {
      setCustomMainStrokes((prev) =>
        prev.map((stroke, idx) => {
          if (idx !== drawingMainIdx) return stroke;
          const last = stroke[stroke.length - 1];
          if (!last || Math.hypot(vx - last[0], vy - last[1]) >= 2.0) {
            return [...stroke, [vx, vy]];
          }
          return stroke;
        })
      );
      return;
    }
    if (canvasMode === 'draw_alt' && isDrawing && drawingAltIdx !== null) {
      setCustomAltStrokes((prev) =>
        prev.map((stroke, idx) => {
          if (idx !== drawingAltIdx) return stroke;
          const last = stroke[stroke.length - 1];
          if (!last || Math.hypot(vx - last[0], vy - last[1]) >= 2.0) {
            return [...stroke, [vx, vy]];
          }
          return stroke;
        })
      );
      return;
    }
    if (canvasMode === 'drag_stamps' && draggingStampId) {
      setStamps((prev) =>
        prev.map((s) => (s.id === draggingStampId ? { ...s, x: vx, y: vy } : s))
      );
    }
  };

  const handleSvgPointerUp = () => {
    setDraggingStampId(null);
    setIsDrawing(false);
    setDrawingMainIdx(null);
    setDrawingAltIdx(null);
  };

  const handleUndoLastStroke = () => {
    if (strokeHistory.length > 0) {
      const lastKind = strokeHistory[strokeHistory.length - 1];
      setStrokeHistory((prev) => prev.slice(0, -1));
      if (lastKind === 'main') {
        setCustomMainStrokes((prev) => prev.slice(0, -1));
      } else {
        setCustomAltStrokes((prev) => prev.slice(0, -1));
      }
      return;
    }
    if (customAltStrokes.length > 0) {
      setCustomAltStrokes((prev) => prev.slice(0, -1));
    } else if (customMainStrokes.length > 0) {
      setCustomMainStrokes((prev) => prev.slice(0, -1));
    }
  };

  const handleClearAllStrokes = () => {
    setCustomMainStrokes([]);
    setCustomAltStrokes([]);
    setStrokeHistory([]);
    setCanvasMode('drag_stamps');
  };

  const handleAddStamp = (iconId: TulipaStampIconId) => {
    const preset = QUICK_POSITION_PRESETS.find((p) => p.key === quickPosKey) || QUICK_POSITION_PRESETS[3];
    // Slight stagger if another stamp is already on the exact same preset spot
    const sameSpotCount = stamps.filter(
      (s) => Math.hypot(s.x - preset.x, s.y - preset.y) < 5
    ).length;
    const offset = sameSpotCount * 4;
    const newId = `st_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const newStamp: TulipaStamp = {
      id: newId,
      iconId,
      x: Math.max(8, Math.min(56, preset.x + (preset.x > 32 ? -offset : offset))),
      y: Math.max(8, Math.min(56, preset.y + (preset.y > 32 ? -offset : offset))),
      scale: 1,
      rotation: 0,
    };
    setStamps((prev) => [...prev, newStamp]);
    setSelectedStampId(newId);
    setCanvasMode('drag_stamps');
  };

  const applyQuickPositionToSelected = (preset: (typeof QUICK_POSITION_PRESETS)[number]) => {
    setQuickPosKey(preset.key);
    if (!selectedStampId) return;
    setStamps((prev) =>
      prev.map((s) =>
        s.id === selectedStampId ? { ...s, x: preset.x, y: preset.y } : s
      )
    );
  };

  const updateSelectedStamp = (patch: Partial<TulipaStamp>) => {
    if (!selectedStampId) return;
    setStamps((prev) =>
      prev.map((s) => (s.id === selectedStampId ? { ...s, ...patch } : s))
    );
  };

  const basePrevKm = Math.max(0, prevTotalKm || 0);
  const updateFromInterKm = (rawInter: number) => {
    const safeInter = Math.max(
      0,
      Number((Number.isFinite(rawInter) ? rawInter : 0).toFixed(3))
    );
    setInterKmVal(safeInter);
    setTotalKmVal(Number((basePrevKm + safeInter).toFixed(3)));
  };

  const updateFromTotalKm = (rawTotal: number) => {
    const safeTotal = Math.max(
      basePrevKm,
      Number((Number.isFinite(rawTotal) ? rawTotal : basePrevKm).toFixed(3))
    );
    setTotalKmVal(safeTotal);
    setInterKmVal(Number(Math.max(0, safeTotal - basePrevKm).toFixed(3)));
  };

  const handleSaveComposition = () => {
    const customTulipaSvg: CustomTulipaVectorData | undefined = customPathsData
      ? {
          mainPath: customPathsData.mainPath,
          mainStrokes: customPathsData.mainStrokes,
          altPaths: customPathsData.altPaths,
        }
      : undefined;

    const effNeuA = Math.max(0, Math.round(neutralSecA));
    const effNeuB = speedMode === 'single' ? effNeuA : Math.max(0, Math.round(neutralSecB));
    const effNeuC = speedMode === 'single' ? effNeuA : Math.max(0, Math.round(neutralSecC));

    const effTdnMsA =
      refType === 'N'
        ? effNeuA * 1000
        : refType === 'D'
          ? Math.max(0, Math.round(dispMinA * 60_000))
          : null;
    const effTdnMsB =
      refType === 'N'
        ? effNeuB * 1000
        : refType === 'D'
          ? speedMode === 'single'
            ? effTdnMsA
            : Math.max(0, Math.round(dispMinB * 60_000))
          : null;
    const effTdnMsC =
      refType === 'N'
        ? effNeuC * 1000
        : refType === 'D'
          ? speedMode === 'single'
            ? effTdnMsA
            : Math.max(0, Math.round(dispMinC * 60_000))
          : null;

    const effResetsOdo = aferMode === 'end' ? true : aferMode === 'start' ? false : resetsOdometer;
    const effIsCalibration = aferMode !== 'none';

    onSave({
      tulipaIcon: baseSymbol,
      customTulipaSvg,
      tulipaComposition: liveComposition,
      notes: notes.trim(),
      type: refType,
      avgSpeedKmh: speedMode === 'abc' ? avgSpeedKmhA : avgSpeedKmh,
      avgSpeedKmhA,
      avgSpeedKmhB: speedMode === 'single' ? avgSpeedKmh : avgSpeedKmhB,
      avgSpeedKmhC: speedMode === 'single' ? avgSpeedKmh : avgSpeedKmhC,
      neutralSec: effNeuA,
      neutralSecA: effNeuA,
      neutralSecB: effNeuB,
      neutralSecC: effNeuC,
      tdnMs: effTdnMsA,
      tdnMsA: effTdnMsA,
      tdnMsB: effTdnMsB,
      tdnMsC: effTdnMsC,
      resetsOdometer: effResetsOdo,
      isCalibrationMark: effIsCalibration,
      aferMode,
      raceMilestone,
      dangerLevel,
      isPc,
      isHiddenSecretPc: isPc ? isHiddenSecretPc : false,
      pcStageName: pcStageName || availableStages[0] || 'Prova 1',
      pcRadiusM: Math.max(5, Math.min(200, pcRadiusM || 15)),
      pcLineAngleDeg: isPc ? pcLineAngleDeg : 0,
      interKm: enableDistanceEdit ? Number(interKmVal.toFixed(3)) : undefined,
      totalKm: enableDistanceEdit ? Number(totalKmVal.toFixed(3)) : undefined,
    });
  };

  const construcoesItems = TULIPA_STAMP_CATALOG.filter((i) => i.category === 'construcoes');
  const naturezaItems = TULIPA_STAMP_CATALOG.filter((i) => i.category === 'natureza_alertas');

  return (
    <div className="fixed inset-0 z-[85] flex items-end sm:items-center justify-center bg-black/85 p-0 sm:p-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] backdrop-blur-sm">
      <div className="flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xl">
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between gap-2 border-b border-[var(--border-color)] bg-[var(--bg-card)] px-4 py-3">
          <div className="min-w-0">
            <h3 className="text-sm font-black uppercase tracking-wider text-[var(--text-primary)] truncate">
              {title}
            </h3>
            <p className="text-[10px] text-[var(--text-secondary)]">
              Combine via base + carimbos posicionáveis · Arraste os ícones dentro do quadrado
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--border-color)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Corpo rolável responsivo */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
          {/* Topo: Preview ao Vivo + Controles de Posicionamento / Modo */}
          <div className="grid grid-cols-1 sm:grid-cols-[200px_1fr] gap-3 items-start">
            {/* Quadrado Preview Interativo (64x64 viewBox) */}
            <div className="flex flex-col items-center gap-1.5">
              <div className="relative rounded-xl border-2 border-zinc-600 bg-white p-1 shadow-inner">
                <svg
                  ref={previewSvgRef}
                  viewBox="0 0 64 64"
                  className={`h-44 w-44 sm:h-48 sm:w-48 touch-none select-none ${
                    canvasMode === 'drag_stamps' ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair'
                  }`}
                  onPointerDown={handleSvgPointerDown}
                  onPointerMove={handleSvgPointerMove}
                  onPointerUp={handleSvgPointerUp}
                  onPointerCancel={handleSvgPointerUp}
                >
                  <rect x="0" y="0" width="64" height="64" fill="#FFFFFF" />
                  {/* Grade discreta para alinhar marcos */}
                  <line x1="32" y1="0" x2="32" y2="64" stroke="#E5E7EB" strokeWidth="0.4" strokeDasharray="2 2" />
                  <line x1="0" y1="32" x2="64" y2="32" stroke="#E5E7EB" strokeWidth="0.4" strokeDasharray="2 2" />

                  {customPathsData || customMainStrokes.length > 0 || customAltStrokes.length > 0
                    ? renderCustomPathLayer(
                        customPathsData?.mainPath || '',
                        customPathsData?.altPaths || [],
                        undefined,
                        undefined,
                        customMainStrokes.map(pointsToPathStr)
                      )
                    : renderBaseRoadSvg(baseSymbol)}

                  {stamps.map((st) => {
                    const isSel = st.id === selectedStampId;
                    return (
                      <g
                        key={st.id}
                        transform={`translate(${st.x},${st.y}) rotate(${st.rotation || 0}) scale(${st.scale || 1})`}
                      >
                        {isSel && (
                          <circle
                            cx="0"
                            cy="0"
                            r="12"
                            fill="rgba(251, 191, 36, 0.16)"
                            stroke="#F59E0B"
                            strokeWidth="1.2"
                            strokeDasharray="2 1.5"
                          />
                        )}
                        {renderStampSvgContent(st.iconId)}
                      </g>
                    );
                  })}
                </svg>
              </div>

              {/* Ferramentas Diretas de Desenho Vetorial (Múltiplos Riscos Pretos e Cinzas + Mover Carimbos) */}
              <div className="w-full max-w-[200px] space-y-1.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] p-2">
                <button
                  type="button"
                  onClick={() => setCanvasMode('drag_stamps')}
                  className={`w-full min-h-[32px] px-2 rounded-lg text-[10px] font-black uppercase flex items-center justify-center gap-1.5 border ${
                    canvasMode === 'drag_stamps'
                      ? 'bg-amber-400 text-zinc-950 border-amber-300'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-color)]'
                  }`}
                >
                  <Hand className="w-3.5 h-3.5" /> Mover Carimbos
                </button>

                <button
                  type="button"
                  onClick={() => setCanvasMode('draw_main')}
                  className={`w-full min-h-[34px] px-2 rounded-lg text-[10px] font-black uppercase flex items-center justify-center gap-1.5 border ${
                    canvasMode === 'draw_main'
                      ? 'bg-zinc-950 text-white border-emerald-400 ring-1 ring-emerald-400'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-color)]'
                  }`}
                >
                  <Pencil className="w-3 h-3" /> + Risco Preto (Via Principal)
                </button>

                <button
                  type="button"
                  onClick={() => setCanvasMode('draw_alt')}
                  className={`w-full min-h-[34px] px-2 rounded-lg text-[10px] font-black uppercase flex items-center justify-center gap-1.5 border ${
                    canvasMode === 'draw_alt'
                      ? 'bg-zinc-600 text-white border-sky-400 ring-1 ring-sky-400'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-color)]'
                  }`}
                >
                  <Pencil className="w-3 h-3 text-zinc-300" /> + Risco Cinza (Saída Falsa)
                </button>

                <div className="grid grid-cols-2 gap-1 pt-0.5">
                  <button
                    type="button"
                    disabled={customMainStrokes.length === 0 && customAltStrokes.length === 0}
                    onClick={handleUndoLastStroke}
                    className="min-h-[30px] px-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[9px] font-black uppercase text-[var(--text-primary)] disabled:opacity-40 flex items-center justify-center gap-1"
                    title="Desfazer último risco desenhado"
                  >
                    <Undo2 className="w-3 h-3" /> Desfazer Risco
                  </button>
                  <button
                    type="button"
                    disabled={customMainStrokes.length === 0 && customAltStrokes.length === 0}
                    onClick={handleClearAllStrokes}
                    className="min-h-[30px] px-1.5 rounded-lg bg-rose-500/15 border border-rose-500/35 text-[9px] font-black uppercase text-rose-300 disabled:opacity-40 flex items-center justify-center gap-1"
                    title="Limpar todos os traços desenhados"
                  >
                    <Trash2 className="w-3 h-3" /> Limpar Traços
                  </button>
                </div>

                {(customMainStrokes.length > 0 || customAltStrokes.length > 0) && (
                  <div className="text-center text-[9px] font-mono font-bold text-emerald-300">
                    {customMainStrokes.length} preto(s) · {customAltStrokes.length} cinza(s)
                  </div>
                )}
              </div>
            </div>

            {/* Painel lateral de Posição 1-Toque, Escala, Rotação e Metadados */}
            <div className="space-y-2.5 min-w-0">
              {/* Posicionamento rápido em 1 toque */}
              <div className="p-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-1.5">
                <div className="flex items-center justify-between text-[10px] font-black uppercase text-[var(--text-secondary)]">
                  <span className="flex items-center gap-1">
                    <Move className="w-3 h-3 text-amber-400" />
                    Posição do Carimbo ({selectedStamp ? 'Mover selecionado' : 'Próximo toque'})
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {QUICK_POSITION_PRESETS.map((pos) => (
                    <button
                      key={pos.key}
                      type="button"
                      onClick={() => applyQuickPositionToSelected(pos)}
                      className={`min-h-[30px] px-1.5 rounded-lg text-[10px] font-bold border transition ${
                        quickPosKey === pos.key
                          ? 'bg-amber-400/20 border-amber-400 text-amber-300'
                          : 'bg-[var(--bg-elevated)] border-[var(--border-color)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      {pos.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Controles do Carimbo Selecionado */}
              <div className="p-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-black uppercase text-[var(--text-secondary)]">
                    Carimbos na Tulipa ({stamps.length})
                  </span>
                  {stamps.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setStamps((prev) => prev.slice(0, -1));
                          setSelectedStampId(null);
                        }}
                        className="text-[10px] font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-0.5"
                      >
                        <Undo2 className="w-3 h-3" /> Desfazer
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setStamps([]);
                          setSelectedStampId(null);
                        }}
                        className="text-[10px] font-bold text-rose-400 hover:text-rose-300"
                      >
                        Limpar
                      </button>
                    </div>
                  )}
                </div>

                {stamps.length === 0 ? (
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    Selecione um marco abaixo (Casa, Igreja, Árvore, Ponte, Perigo...) para carimbar.
                  </p>
                ) : (
                  <>
                    {/* Lista compacta dos carimbos ativos */}
                    <div className="flex flex-wrap gap-1">
                      {stamps.map((st, idx) => {
                        const meta = TULIPA_STAMP_CATALOG.find((c) => c.iconId === st.iconId);
                        const active = st.id === selectedStampId;
                        return (
                          <button
                            key={st.id || idx}
                            type="button"
                            onClick={() => {
                              setSelectedStampId(st.id || null);
                              setCanvasMode('drag_stamps');
                            }}
                            className={`px-2 py-1 rounded-lg text-[10px] font-bold border flex items-center gap-1 ${
                              active
                                ? 'bg-amber-400 text-zinc-950 border-amber-300'
                                : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-color)]'
                            }`}
                          >
                            <span>{meta?.shortLabel || st.iconId}</span>
                          </button>
                        );
                      })}
                    </div>

                    {selectedStamp && (
                      <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-[var(--border-color)]">
                        <div className="flex items-center gap-1">
                          <Maximize2 className="w-3 h-3 text-[var(--text-secondary)]" />
                          {[
                            { label: 'P', val: 0.75 },
                            { label: 'M', val: 1.0 },
                            { label: 'G', val: 1.35 },
                          ].map((sz) => (
                            <button
                              key={sz.label}
                              type="button"
                              onClick={() => updateSelectedStamp({ scale: sz.val })}
                              className={`min-w-[26px] h-7 rounded-md text-[10px] font-black border ${
                                Math.abs((selectedStamp.scale || 1) - sz.val) < 0.08
                                  ? 'bg-emerald-500 text-zinc-950 border-emerald-400'
                                  : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-color)]'
                              }`}
                            >
                              {sz.label}
                            </button>
                          ))}
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              updateSelectedStamp({
                                rotation: ((selectedStamp.rotation || 0) - 45 + 360) % 360,
                              })
                            }
                            className="h-7 px-2 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[10px] font-bold text-[var(--text-primary)]"
                          >
                            -45°
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateSelectedStamp({
                                rotation: ((selectedStamp.rotation || 0) + 45) % 360,
                              })
                            }
                            className="h-7 px-2 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[10px] font-bold text-[var(--text-primary)] flex items-center gap-0.5"
                          >
                            <RotateCw className="w-3 h-3" /> +45°
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setStamps((prev) => prev.filter((s) => s.id !== selectedStamp.id));
                              setSelectedStampId(null);
                            }}
                            className="h-7 px-2 rounded-md bg-rose-500/15 border border-rose-500/35 text-rose-400"
                            title="Remover carimbo selecionado"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Tipo (3 Botões Visuais 1-Toque), Metragem Exata, PMM (A/B/C ou Única) & Observação */}
              <div className="space-y-2">
                <div>
                  <label className="text-[9px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                    Tipo de Trecho
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        {
                          id: 'V',
                          label: 'V · Média',
                          activeClass: 'bg-amber-400 text-zinc-950 border-amber-300',
                        },
                        {
                          id: 'D',
                          label: 'D · Deslocamento',
                          activeClass: 'bg-sky-500 text-white border-sky-400',
                        },
                        {
                          id: 'N',
                          label: 'N · Neutro',
                          activeClass: 'bg-rose-600 text-white border-rose-400',
                        },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setRefType(opt.id)}
                        className={`min-h-[38px] px-2 rounded-xl border text-[11px] font-black transition-colors whitespace-nowrap ${
                          refType === opt.id
                            ? opt.activeClass
                            : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-strong)] hover:border-amber-400/50'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {enableDistanceEdit && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 p-2 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)]">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[9px] font-bold uppercase text-[var(--text-secondary)]">
                          KM Parcial
                        </label>
                        <span className="text-[9px] font-mono tabular-nums font-bold text-amber-300">
                          {Math.round(interKmVal * 1000)} m
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => updateFromInterKm(interKmVal - 0.001)}
                          className="min-h-[34px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[10px] font-mono font-black text-[var(--text-primary)] hover:border-amber-400/60"
                        >
                          -1m
                        </button>
                        <input
                          type="number"
                          step="0.001"
                          min={0}
                          value={interKmVal}
                          onChange={(e) => updateFromInterKm(parseFloat(e.target.value) || 0)}
                          className="w-full min-h-[34px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono tabular-nums font-bold text-[var(--text-primary)] text-center"
                        />
                        <button
                          type="button"
                          onClick={() => updateFromInterKm(interKmVal + 0.001)}
                          className="min-h-[34px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[10px] font-mono font-black text-[var(--text-primary)] hover:border-amber-400/60"
                        >
                          +1m
                        </button>
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[9px] font-bold uppercase text-[var(--text-secondary)]">
                          KM Total (km)
                        </label>
                        <span className="text-[9px] font-mono tabular-nums text-[var(--text-secondary)]">
                          Ant: {basePrevKm.toFixed(3)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => updateFromTotalKm(totalKmVal - 0.001)}
                          className="min-h-[34px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[10px] font-mono font-black text-[var(--text-primary)] hover:border-amber-400/60"
                        >
                          -1m
                        </button>
                        <input
                          type="number"
                          step="0.001"
                          min={basePrevKm}
                          value={totalKmVal}
                          onChange={(e) => updateFromTotalKm(parseFloat(e.target.value) || 0)}
                          className="w-full min-h-[34px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono tabular-nums font-bold text-[var(--text-primary)] text-center"
                        />
                        <button
                          type="button"
                          onClick={() => updateFromTotalKm(totalKmVal + 0.001)}
                          className="min-h-[34px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[10px] font-mono font-black text-[var(--text-primary)] hover:border-amber-400/60"
                        >
                          +1m
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  {refType === 'N' ? (
                    speedMode === 'single' ? (
                      <div>
                        <label className="text-[9px] font-bold uppercase text-sky-300 block mb-0.5">
                          Tempo de Neutro (seg)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={neutralSecA}
                          onChange={(e) => {
                            const v = Math.max(0, Number(e.target.value) || 0);
                            setNeutralSec(v);
                            setNeutralSecA(v);
                            setNeutralSecB(v);
                            setNeutralSecC(v);
                          }}
                          className="w-full min-h-[36px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono tabular-nums text-[var(--text-primary)]"
                        />
                      </div>
                    ) : (
                      <div className="grid grid-cols-3 gap-1.5">
                        <div>
                          <label className="text-[9px] font-bold uppercase text-amber-300 block mb-0.5">
                            Neutro A (s)
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={neutralSecA}
                            onChange={(e) => {
                              const v = Math.max(0, Number(e.target.value) || 0);
                              setNeutralSecA(v);
                              setNeutralSec(v);
                            }}
                            className="w-full min-h-[36px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono tabular-nums text-[var(--text-primary)]"
                          />
                        </div>
                        <div>
                          <label className="text-[9px] font-bold uppercase text-sky-300 block mb-0.5">
                            Neutro B (s)
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={neutralSecB}
                            onChange={(e) => setNeutralSecB(Math.max(0, Number(e.target.value) || 0))}
                            className="w-full min-h-[36px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono tabular-nums text-[var(--text-primary)]"
                          />
                        </div>
                        <div>
                          <label className="text-[9px] font-bold uppercase text-emerald-300 block mb-0.5">
                            Neutro C (s)
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={neutralSecC}
                            onChange={(e) => setNeutralSecC(Math.max(0, Number(e.target.value) || 0))}
                            className="w-full min-h-[36px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono tabular-nums text-[var(--text-primary)]"
                          />
                        </div>
                      </div>
                    )
                  ) : refType === 'D' ? (
                    speedMode === 'single' ? (
                      <div>
                        <label className="text-[9px] font-bold uppercase text-sky-300 block mb-0.5">
                          Tempo Fixo Deslocamento (min)
                        </label>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          value={dispMinA}
                          onChange={(e) => {
                            const v = Math.max(0, Number(e.target.value) || 0);
                            setDispMinA(v);
                            setDispMinB(v);
                            setDispMinC(v);
                          }}
                          className="w-full min-h-[36px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono tabular-nums text-[var(--text-primary)]"
                        />
                      </div>
                    ) : (
                      <div className="grid grid-cols-3 gap-1.5">
                        <div>
                          <label className="text-[9px] font-bold uppercase text-amber-300 block mb-0.5">
                            Desloc. A (min)
                          </label>
                          <input
                            type="number"
                            step="0.5"
                            min={0}
                            value={dispMinA}
                            onChange={(e) => setDispMinA(Math.max(0, Number(e.target.value) || 0))}
                            className="w-full min-h-[36px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono tabular-nums text-[var(--text-primary)]"
                          />
                        </div>
                        <div>
                          <label className="text-[9px] font-bold uppercase text-sky-300 block mb-0.5">
                            Desloc. B (min)
                          </label>
                          <input
                            type="number"
                            step="0.5"
                            min={0}
                            value={dispMinB}
                            onChange={(e) => setDispMinB(Math.max(0, Number(e.target.value) || 0))}
                            className="w-full min-h-[36px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono tabular-nums text-[var(--text-primary)]"
                          />
                        </div>
                        <div>
                          <label className="text-[9px] font-bold uppercase text-emerald-300 block mb-0.5">
                            Desloc. C (min)
                          </label>
                          <input
                            type="number"
                            step="0.5"
                            min={0}
                            value={dispMinC}
                            onChange={(e) => setDispMinC(Math.max(0, Number(e.target.value) || 0))}
                            className="w-full min-h-[36px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono tabular-nums text-[var(--text-primary)]"
                          />
                        </div>
                      </div>
                    )
                  ) : speedMode === 'single' ? (
                    <div>
                      <label className="text-[9px] font-bold uppercase text-[var(--text-secondary)] block mb-0.5">
                        PMM km/h
                      </label>
                      <input
                        type="number"
                        value={avgSpeedKmh}
                        onChange={(e) => {
                          const v = Number(e.target.value) || 0;
                          setAvgSpeedKmh(v);
                          setAvgSpeedKmhA(v);
                        }}
                        className="w-full min-h-[36px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono tabular-nums text-[var(--text-primary)]"
                      />
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-1.5">
                      <div>
                        <label className="text-[9px] font-bold uppercase text-amber-300 block mb-0.5">
                          Média A (km/h)
                        </label>
                        <input
                          type="number"
                          value={avgSpeedKmhA}
                          onChange={(e) => {
                            const v = Number(e.target.value) || 0;
                            setAvgSpeedKmhA(v);
                            setAvgSpeedKmh(v);
                          }}
                          className="w-full min-h-[36px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono tabular-nums text-[var(--text-primary)]"
                        />
                      </div>
                      <div>
                        <label className="text-[9px] font-bold uppercase text-sky-300 block mb-0.5">
                          Média B (km/h)
                        </label>
                        <input
                          type="number"
                          value={avgSpeedKmhB}
                          onChange={(e) => setAvgSpeedKmhB(Number(e.target.value) || 0)}
                          className="w-full min-h-[36px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono tabular-nums text-[var(--text-primary)]"
                        />
                      </div>
                      <div>
                        <label className="text-[9px] font-bold uppercase text-emerald-300 block mb-0.5">
                          Média C (km/h)
                        </label>
                        <input
                          type="number"
                          value={avgSpeedKmhC}
                          onChange={(e) => setAvgSpeedKmhC(Number(e.target.value) || 0)}
                          className="w-full min-h-[36px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-mono tabular-nums text-[var(--text-primary)]"
                        />
                      </div>
                    </div>
                  )}

                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Observação oficial da tulipa (ex: INÍCIO 1ª PROVA | Capelinha à direita)..."
                    className="w-full min-h-[36px] px-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                  />
                </div>

                {/* Selos Oficiais CBA: Marco de Prova, Regra AFER (3 opções), 0.000 e Caveiras */}
                <div className="space-y-2 pt-0.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] p-2">
                  <div>
                    <label className="text-[9px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                      Marco Oficial da Prova
                    </label>
                    <div className="flex flex-wrap gap-1">
                      {(
                        [
                          { id: 'none', label: 'Normal' },
                          { id: 'official_start', label: 'Início Oficial' },
                          { id: 'official_finish', label: 'Fim Oficial' },
                          { id: 'disp_start', label: 'Iníc. Desl.' },
                          { id: 'disp_end', label: 'Fim Desl.' },
                          { id: 'neutral_start', label: 'Iníc. Neutro' },
                          { id: 'neutral_end', label: 'Fim Neutro' },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setRaceMilestone(m.id);
                            if (m.id === 'disp_start') setRefType('D');
                            if (m.id === 'neutral_start') setRefType('N');
                          }}
                          className={`min-h-[28px] px-2 rounded-lg text-[10px] font-black border transition ${
                            raceMilestone === m.id
                              ? m.id === 'official_finish'
                                ? 'bg-rose-600 text-white border-rose-400'
                                : m.id === 'official_start'
                                  ? 'bg-emerald-500 text-zinc-950 border-emerald-400'
                                  : m.id === 'none'
                                    ? 'bg-[var(--bg-elevated)] border-amber-400 text-[var(--text-primary)]'
                                    : 'bg-sky-500 text-white border-sky-400'
                              : 'bg-[var(--bg-elevated)] border-[var(--border-color)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="text-[9px] font-bold uppercase text-[var(--text-secondary)] block mb-1">
                      Aferição de Odômetro (AFER)
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1">
                      {(
                        [
                          { id: 'none', label: 'Sem AFER' },
                          { id: 'start', label: 'Início Afer. (0.000)' },
                          { id: 'end', label: 'Fim Afer. (Zera Próx.)' },
                          { id: 'checkpoint', label: 'Conferência (AFER)' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setAferMode(opt.id);
                            if (opt.id === 'none') {
                              setIsCalibrationMark(false);
                            } else if (opt.id === 'start') {
                              setIsCalibrationMark(true);
                              setResetsOdometer(false);
                            } else if (opt.id === 'end') {
                              setIsCalibrationMark(true);
                              setResetsOdometer(true);
                            } else {
                              setIsCalibrationMark(true);
                            }
                          }}
                          className={`min-h-[30px] px-2 rounded-lg text-[10px] font-black border ${
                            aferMode === opt.id
                              ? opt.id === 'none'
                                ? 'bg-[var(--bg-elevated)] border-amber-400 text-[var(--text-primary)]'
                                : 'bg-zinc-950 text-amber-300 border-amber-400'
                              : 'bg-[var(--bg-elevated)] border-[var(--border-color)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => setResetsOdometer((v) => !v)}
                      className={`min-h-[30px] px-2.5 rounded-lg text-[10px] font-mono font-black border ${
                        resetsOdometer
                          ? 'bg-zinc-950 text-white border-amber-400'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-color)]'
                      }`}
                    >
                      0.000 ZERA ODÔMETRO
                    </button>
                    <div className="flex items-center gap-1">
                      <span className="text-[9px] font-bold uppercase text-[var(--text-secondary)]">
                        Perigo:
                      </span>
                      {([0, 1, 2, 3] as const).map((lvl) => (
                        <button
                          key={lvl}
                          type="button"
                          onClick={() => setDangerLevel(lvl)}
                          className={`min-h-[28px] px-2 rounded-lg text-[10px] font-black border ${
                            dangerLevel === lvl
                              ? lvl === 0
                                ? 'bg-[var(--bg-elevated)] border-amber-400 text-[var(--text-primary)]'
                                : 'bg-rose-600 border-rose-400 text-white'
                              : 'bg-[var(--bg-elevated)] border-[var(--border-color)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {lvl === 0 ? 'Não' : '☠'.repeat(lvl)}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Cards de Alto Contraste: É Posto de Controle (PC) & Ocultar da Planilha (PC Secreto) */}
                <div className="space-y-1.5 pt-0.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const next = !isPc;
                        setIsPc(next);
                        if (!next) setIsHiddenSecretPc(false);
                      }}
                      className={`w-full min-h-[52px] px-3 py-2 rounded-xl border flex items-center justify-between gap-2 text-left transition-colors ${
                        isPc
                          ? 'bg-rose-600/20 border-rose-500 text-rose-100'
                          : 'bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--text-primary)] hover:border-amber-400/50'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Flag
                          className={`w-4 h-4 shrink-0 ${
                            isPc ? 'text-rose-400' : 'text-amber-400'
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="text-[11px] font-black leading-tight">
                            É Posto de Controle (PC)
                          </div>
                          <div className="text-[9px] text-[var(--text-secondary)] leading-tight">
                            Ponto oficial de cronometragem
                          </div>
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[9px] font-black uppercase shrink-0 ${
                          isPc
                            ? 'bg-rose-600 text-white'
                            : 'bg-[var(--bg-card)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {isPc ? 'PC Ativo' : 'Desativado'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={!isPc}
                      onClick={() => setIsHiddenSecretPc((v) => !v)}
                      className={`w-full min-h-[52px] px-3 py-2 rounded-xl border flex items-center justify-between gap-2 text-left transition-colors ${
                        !isPc
                          ? 'bg-[var(--bg-elevated)]/40 border-[var(--border-color)]/50 opacity-50 cursor-not-allowed'
                          : isHiddenSecretPc
                            ? 'bg-red-600/25 border-red-500 text-red-100'
                            : 'bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--text-primary)] hover:border-red-400/50'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <EyeOff
                          className={`w-4 h-4 shrink-0 ${
                            isPc && isHiddenSecretPc
                              ? 'text-red-400'
                              : 'text-[var(--text-secondary)]'
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="text-[11px] font-black leading-tight">
                            Ocultar da Planilha (PC Secreto)
                          </div>
                          <div className="text-[9px] text-[var(--text-secondary)] leading-tight">
                            Não sai no PDF nem na planilha do competidor
                          </div>
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[9px] font-black uppercase shrink-0 ${
                          isPc && isHiddenSecretPc
                            ? 'bg-red-600 text-white'
                            : 'bg-[var(--bg-card)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {isPc && isHiddenSecretPc ? 'Secreto' : 'Visível'}
                      </span>
                    </button>
                  </div>

                  {isPc && (
                    <div className="space-y-1.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)] p-2">
                      <div className="grid grid-cols-2 gap-1.5">
                        <div>
                          <label className="text-[9px] font-bold uppercase text-[var(--text-secondary)] block mb-0.5">
                            Etapa do PC
                          </label>
                          <select
                            value={pcStageName}
                            onChange={(e) => setPcStageName(e.target.value)}
                            className="w-full min-h-[32px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[11px] text-[var(--text-primary)]"
                          >
                            {availableStages.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="text-[9px] font-bold uppercase text-[var(--text-secondary)] block mb-0.5">
                            Raio (m)
                          </label>
                          <input
                            type="number"
                            value={pcRadiusM}
                            onChange={(e) => setPcRadiusM(Number(e.target.value) || 15)}
                            className="w-full min-h-[32px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[11px] font-mono text-[var(--text-primary)]"
                          />
                        </div>
                      </div>
                      <div>
                        <div className="flex items-center justify-between text-[9px] font-bold uppercase text-[var(--text-secondary)] mb-0.5">
                          <span>Ângulo da Linha Vermelha</span>
                          <span className="font-mono text-rose-300">{pcLineAngleDeg}°</span>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setPcLineAngleDeg((d) => Math.max(-90, d - 15))}
                            className="min-h-[28px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[10px] font-black"
                          >
                            -15°
                          </button>
                          <input
                            type="range"
                            min={-90}
                            max={90}
                            step={5}
                            value={pcLineAngleDeg}
                            onChange={(e) => setPcLineAngleDeg(Number(e.target.value))}
                            className="flex-1 accent-rose-500"
                          />
                          <button
                            type="button"
                            onClick={() => setPcLineAngleDeg((d) => Math.min(90, d + 15))}
                            className="min-h-[28px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[10px] font-black"
                          >
                            +15°
                          </button>
                          <button
                            type="button"
                            onClick={() => setPcLineAngleDeg(0)}
                            className="min-h-[28px] px-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[10px] font-bold text-amber-300"
                          >
                            Auto
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* 3 Abas da Biblioteca CBA (A: Vias Base | B: Construções | C: Natureza & Alertas) */}
          <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-app)] overflow-hidden">
            <div className="grid grid-cols-3 border-b border-[var(--border-color)] bg-[var(--bg-card)]">
              <button
                type="button"
                onClick={() => setTab('base')}
                className={`min-h-[38px] px-2 text-[10px] sm:text-xs font-black uppercase border-b-2 ${
                  tab === 'base'
                    ? 'border-amber-400 text-amber-300 bg-amber-400/5'
                    : 'border-transparent text-[var(--text-secondary)]'
                }`}
              >
                A · Vias ({TULIPA_CATALOG.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('construcoes')}
                className={`min-h-[38px] px-2 text-[10px] sm:text-xs font-black uppercase border-b-2 ${
                  tab === 'construcoes'
                    ? 'border-amber-400 text-amber-300 bg-amber-400/5'
                    : 'border-transparent text-[var(--text-secondary)]'
                }`}
              >
                B · Marcos ({construcoesItems.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('natureza')}
                className={`min-h-[38px] px-2 text-[10px] sm:text-xs font-black uppercase border-b-2 ${
                  tab === 'natureza'
                    ? 'border-amber-400 text-amber-300 bg-amber-400/5'
                    : 'border-transparent text-[var(--text-secondary)]'
                }`}
              >
                C · Obstáculos ({naturezaItems.length})
              </button>
            </div>

            <div className="p-2.5 max-h-52 overflow-y-auto">
              {tab === 'base' && (
                <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5">
                  {TULIPA_CATALOG.map((item) => {
                    const active = !customPathsData && baseSymbol === item.kind;
                    return (
                      <button
                        key={item.kind}
                        type="button"
                        onClick={() => {
                          setBaseSymbol(item.kind);
                          setCustomMainStrokes([]);
                          setCustomAltStrokes([]);
                          setStrokeHistory([]);
                          setCanvasMode('drag_stamps');
                          if (item.kind === 'neutral') setRefType('N');
                        }}
                        className={`flex flex-col items-center gap-1 rounded-xl border p-1.5 transition ${
                          active
                            ? 'border-amber-400 bg-amber-400/15'
                            : 'border-[var(--border-color)] bg-[var(--bg-card)] hover:border-[var(--border-strong)]'
                        }`}
                      >
                        <TulipaDiagram icon={item.kind} size={40} />
                        <span className="line-clamp-1 text-center text-[9px] font-bold text-[var(--text-primary)]">
                          {item.shortLabel}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {tab === 'construcoes' && (
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                  {construcoesItems.map((item) => (
                    <button
                      key={item.iconId}
                      type="button"
                      onClick={() => handleAddStamp(item.iconId)}
                      className="flex flex-col items-center gap-1 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] hover:border-emerald-500/60 hover:bg-emerald-500/10 p-2 active:scale-95 transition"
                    >
                      <svg
                        width={36}
                        height={36}
                        viewBox="-14 -14 28 28"
                        className="rounded-md border border-zinc-400 bg-white"
                      >
                        {renderStampSvgContent(item.iconId)}
                      </svg>
                      <span className="text-center text-[10px] font-bold text-[var(--text-primary)] leading-tight">
                        + {item.shortLabel}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {tab === 'natureza' && (
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                  {naturezaItems.map((item) => (
                    <button
                      key={item.iconId}
                      type="button"
                      onClick={() => handleAddStamp(item.iconId)}
                      className="flex flex-col items-center gap-1 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] hover:border-emerald-500/60 hover:bg-emerald-500/10 p-2 active:scale-95 transition"
                    >
                      <svg
                        width={36}
                        height={36}
                        viewBox="-14 -14 28 28"
                        className="rounded-md border border-zinc-400 bg-white"
                      >
                        {renderStampSvgContent(item.iconId)}
                      </svg>
                      <span className="text-center text-[10px] font-bold text-[var(--text-primary)] leading-tight">
                        + {item.shortLabel}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Rodapé de Confirmação */}
        <div className="shrink-0 border-t border-[var(--border-color)] bg-[var(--bg-card)] px-3 py-2.5 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-4 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-xs font-bold text-[var(--text-primary)]"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleSaveComposition}
            className="min-h-[42px] px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-xs font-black uppercase tracking-wider text-zinc-950 flex items-center gap-1.5"
          >
            <Check className="w-4 h-4" />
            Salvar Tulipa na Planilha
          </button>
        </div>
      </div>
    </div>
  );
};

interface TulipaVectorEditorModalProps {
  open: boolean;
  initialCustomSvg?: CustomTulipaVectorData;
  onSave: (data: CustomTulipaVectorData) => void;
  onClose: () => void;
}

export const TulipaVectorEditorModal: React.FC<TulipaVectorEditorModalProps> = ({
  open,
  initialCustomSvg,
  onSave,
  onClose,
}) => (
  <TulipaComposerModal
    open={open}
    title="Compositor & Desenho Vetorial"
    initialCustomSvg={initialCustomSvg}
    onSave={(res) => {
      onSave(
        res.customTulipaSvg || {
          mainPath: 'M32,54 L32,14',
          altPaths: [],
        }
      );
    }}
    onClose={onClose}
  />
);

export const TulipaIconPickerModal: React.FC<{
  open: boolean;
  selectedIcon?: TulipaIconKind;
  onSelect: (kind: TulipaIconKind) => void;
  onOpenCustomDraw: () => void;
  onClose: () => void;
}> = ({ open, selectedIcon, onSelect, onOpenCustomDraw, onClose }) => {
  const [filter, setFilter] = useState<'all' | TulipaCatalogItem['category']>('all');
  if (!open) return null;

  const items = filter === 'all' ? TULIPA_CATALOG : TULIPA_CATALOG.filter((i) => i.category === filter);

  return (
    <div className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-black/85 p-0 sm:p-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] backdrop-blur-sm">
      <div className="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xl">
        <div className="shrink-0 flex items-center justify-between gap-2 border-b border-[var(--border-color)] px-4 py-3">
          <div>
            <h3 className="text-sm font-black uppercase tracking-wider text-[var(--text-primary)]">
              Biblioteca de Tulipas Vetoriais ({TULIPA_CATALOG.length})
            </h3>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Padrão CBA / Kraken Rally — selecione a via base ou abra o Compositor Completo.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[var(--border-color)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="shrink-0 px-4 py-2.5 border-b border-[var(--border-color)] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1">
            {[
              { id: 'all' as const, label: 'Todas' },
              { id: 'direcao' as const, label: 'Direções' },
              { id: 'bifurcacao' as const, label: 'Bifurc./T' },
              { id: 'rotatoria' as const, label: 'Rotatórias' },
              { id: 'obstaculo' as const, label: 'Obstáculos' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                  filter === tab.id
                    ? 'bg-emerald-500 text-zinc-950'
                    : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={onOpenCustomDraw}
            className="flex items-center gap-1.5 rounded-lg border border-amber-500/60 bg-amber-500/20 px-3 py-1.5 text-[11px] font-black text-amber-300"
          >
            <Pencil className="h-3.5 w-3.5" /> Compor / Desenhar
          </button>
        </div>

        <div className="grid flex-1 min-h-0 grid-cols-3 gap-2 overflow-y-auto p-4 sm:grid-cols-5">
          {items.map((item) => {
            const active = selectedIcon === item.kind;
            return (
              <button
                key={item.kind}
                type="button"
                onClick={() => onSelect(item.kind)}
                className={`flex flex-col items-center gap-1 rounded-xl border p-2 transition ${
                  active
                    ? 'border-emerald-400 bg-emerald-500/15'
                    : 'border-[var(--border-color)] bg-[var(--bg-card)] hover:border-[var(--border-strong)]'
                }`}
              >
                <TulipaDiagram icon={item.kind} size={46} />
                <span className="line-clamp-2 text-center text-[10px] font-bold leading-tight text-[var(--text-primary)]">
                  {item.shortLabel}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
