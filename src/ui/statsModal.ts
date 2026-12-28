import { FinishKind, MatchRecord } from '../match/types';
import {
  EntityScoreSeries,
  LeaderboardModeFilter,
  LeaderboardSortBy,
  buildIndividualLeaderboard,
  buildIndividualScoreSeries,
  buildTeamLeaderboard,
  buildTeamScoreSeries,
  computePlayerHeadToHead,
  computeTeamHeadToHead,
} from '../stats';

export type StatsTab = 'individual' | 'team' | 'h2h' | 'chart';

export interface StatsModalState {
  tab: StatsTab;
  filter: LeaderboardModeFilter;
  sortBy: LeaderboardSortBy;
  h2hKind: 'player' | 'team';
  h2hIdA: string;
  h2hIdB: string;
  chartKind: 'individual' | 'team';
  chartMetric: 'average' | 'total';
  hiddenSeriesIds: Set<string>;
}

export function createInitialStatsModalState(): StatsModalState {
  return {
    tab: 'individual',
    filter: 'all',
    sortBy: 'avg_score',
    h2hKind: 'player',
    h2hIdA: '',
    h2hIdB: '',
    chartKind: 'individual',
    chartMetric: 'average',
    hiddenSeriesIds: new Set<string>(),
  };
}

export interface RenderStatsModalParams {
  readonly records: readonly MatchRecord[];
  readonly state: StatsModalState;
  readonly onStateChange: () => void;
  readonly onClose: () => void;
}

const FINISH_LABELS: Record<FinishKind, string> = {
  normal: 'Normal',
  okey: 'Okey',
  pairs: 'Çift',
  okey_and_pairs: 'Çift+Okey',
  elden: 'Elden',
  elden_okey: 'Elden+Okey',
  elden_pairs: 'Elden+Çift',
  elden_okey_pairs: 'Elden+Çift+Okey',
  deck_empty: 'Deste',
};

// Kırmızı-yeşil çiftine dayanmayan renk körü dostu yüksek kontrastlı grafik stilleri
const CHART_STYLES: readonly {
  readonly color: string;
  readonly dash: string;
  readonly shape: 'circle' | 'triangle' | 'square' | 'diamond';
  readonly glyph: string;
}[] = [
  { color: '#56B4E9', dash: '', shape: 'circle', glyph: '●' },
  { color: '#F2B84B', dash: '8 4', shape: 'triangle', glyph: '▲' },
  { color: '#F4ECDC', dash: '2 4', shape: 'square', glyph: '■' },
  { color: '#CC79A7', dash: '10 4 2 4', shape: 'diamond', glyph: '◆' },
  { color: '#7CE0F9', dash: '5 3', shape: 'circle', glyph: '○' },
  { color: '#E8D27D', dash: '12 3 3 3', shape: 'square', glyph: '□' },
];

function fmtScore(n: number): string {
  const rounded = Math.round(n * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function fmtFinishes(counts: Readonly<Partial<Record<FinishKind, number>>>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(counts)) {
    if (!v || v <= 0) continue;
    const label = FINISH_LABELS[k as FinishKind] ?? k;
    parts.push(`${label}:${v}`);
  }
  return parts.length > 0 ? parts.join(' · ') : '—';
}

function renderRecentBadges(
  recent: readonly { readonly won: boolean; readonly score: number }[],
): string {
  if (recent.length === 0) return '—';
  return `<div class="recent-badges">${recent
    .map(
      (r) =>
        `<span class="recent-badge ${r.won ? 'recent-badge--win' : 'recent-badge--loss'}" title="${r.won ? 'Galibiyet' : 'Mağlubiyet'} (${r.score} puan)">${r.won ? '★' : '·'}</span>`,
    )
    .join('')}</div>`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderSvgChart(
  seriesList: readonly EntityScoreSeries[],
  state: StatsModalState,
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'stats-chart-wrap';

  const visible = seriesList.filter((s) => !state.hiddenSeriesIds.has(s.id));
  if (visible.length === 0) {
    wrap.innerHTML = `<div class="stats-empty">Grafikte göstermek için yukarıdan en az bir oyuncu veya takım seçin.</div>`;
    return wrap;
  }

  let maxMatches = 1;
  let minVal = Number.POSITIVE_INFINITY;
  let maxVal = Number.NEGATIVE_INFINITY;

  for (const s of visible) {
    if (s.points.length > maxMatches) maxMatches = s.points.length;
    for (const pt of s.points) {
      const v =
        state.chartMetric === 'average' ? pt.runningAverage : pt.cumulativeTotal;
      if (v < minVal) minVal = v;
      if (v > maxVal) maxVal = v;
    }
  }

  // 0 referansını görünür aralıkta tut
  minVal = Math.min(minVal, 0);
  maxVal = Math.max(maxVal, 0);
  if (minVal === maxVal) {
    minVal -= 100;
    maxVal += 100;
  }
  const padVal = (maxVal - minVal) * 0.12;
  const yMin = minVal - padVal;
  const yMax = maxVal + padVal;

  const W = 1140;
  const H = 430;
  const padL = 62;
  const padR = 172;
  const padT = 24;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const xOf = (matchIndex: number): number => {
    if (maxMatches <= 1) return padL + plotW / 2;
    return padL + ((matchIndex - 1) / (maxMatches - 1)) * plotW;
  };

  // Ters Y ekseni: AZ puan (eksi/düşük) = DAHA İYİ = YUKARI!
  const yOf = (val: number): number => {
    const ratio = (val - yMin) / (yMax - yMin);
    return padT + ratio * plotH;
  };

  const ticks = 5;
  let gridSvg = '';
  for (let i = 0; i <= ticks; i++) {
    const v = yMin + ((yMax - yMin) * i) / ticks;
    const y = yOf(v);
    gridSvg += `
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="rgba(244,236,220,0.14)" stroke-width="1" />
      <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#CBD5DF" font-size="11" font-weight="700">${fmtScore(v)}</text>
    `;
  }

  // 0 referans çizgisi
  const yZero = yOf(0);
  gridSvg += `
    <line x1="${padL}" y1="${yZero.toFixed(1)}" x2="${W - padR}" y2="${yZero.toFixed(1)}" stroke="rgba(244,236,220,0.45)" stroke-width="1.5" stroke-dasharray="4 4" />
  `;

  // X ekseni maç numaraları
  const xStep = Math.max(1, Math.ceil(maxMatches / 10));
  for (let m = 1; m <= maxMatches; m += xStep) {
    const x = xOf(m);
    gridSvg += `
      <text x="${x.toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="#CBD5DF" font-size="11" font-weight="700">${m}. Maç</text>
    `;
  }

  let seriesSvg = '';
  const endLabels: { y: number; text: string; color: string }[] = [];

  visible.forEach((s, idx) => {
    const st = CHART_STYLES[idx % CHART_STYLES.length]!;
    const coords = s.points.map((pt) => {
      const v =
        state.chartMetric === 'average' ? pt.runningAverage : pt.cumulativeTotal;
      return { x: xOf(pt.matchIndex), y: yOf(v), v, pt };
    });

    if (coords.length >= 2) {
      const pathD = coords
        .map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
        .join(' ');
      seriesSvg += `<path d="${pathD}" fill="none" stroke="${st.color}" stroke-width="2.6" ${st.dash ? `stroke-dasharray="${st.dash}"` : ''} stroke-linecap="round" stroke-linejoin="round" />`;
    }

    for (const c of coords) {
      const cx = c.x.toFixed(1);
      const cy = c.y.toFixed(1);
      if (st.shape === 'circle') {
        seriesSvg += `<circle cx="${cx}" cy="${cy}" r="4.2" fill="${st.color}" stroke="#162533" stroke-width="1.4"><title>${escapeHtml(s.label)} · ${c.pt.matchIndex}. maç: ${fmtScore(c.v)}</title></circle>`;
      } else if (st.shape === 'square') {
        seriesSvg += `<rect x="${(c.x - 3.8).toFixed(1)}" y="${(c.y - 3.8).toFixed(1)}" width="7.6" height="7.6" fill="${st.color}" stroke="#162533" stroke-width="1.4"><title>${escapeHtml(s.label)} · ${c.pt.matchIndex}. maç: ${fmtScore(c.v)}</title></rect>`;
      } else if (st.shape === 'triangle') {
        seriesSvg += `<polygon points="${cx},${(c.y - 5).toFixed(1)} ${(c.x - 4.6).toFixed(1)},${(c.y + 4).toFixed(1)} ${(c.x + 4.6).toFixed(1)},${(c.y + 4).toFixed(1)}" fill="${st.color}" stroke="#162533" stroke-width="1.2"><title>${escapeHtml(s.label)} · ${c.pt.matchIndex}. maç: ${fmtScore(c.v)}</title></polygon>`;
      } else {
        seriesSvg += `<polygon points="${cx},${(c.y - 5).toFixed(1)} ${(c.x + 5).toFixed(1)},${cy} ${cx},${(c.y + 5).toFixed(1)} ${(c.x - 5).toFixed(1)},${cy}" fill="${st.color}" stroke="#162533" stroke-width="1.2"><title>${escapeHtml(s.label)} · ${c.pt.matchIndex}. maç: ${fmtScore(c.v)}</title></polygon>`;
      }
    }

    const last = coords[coords.length - 1];
    if (last) {
      endLabels.push({
        y: last.y,
        text: `${st.glyph} ${s.label} (${fmtScore(last.v)})`,
        color: st.color,
      });
    }
  });

  // Çizgi sonu ad etiketlerinin üst üste binmesini önle
  endLabels.sort((a, b) => a.y - b.y);
  for (let i = 1; i < endLabels.length; i++) {
    const prev = endLabels[i - 1]!;
    const cur = endLabels[i]!;
    if (cur.y - prev.y < 15) {
      cur.y = prev.y + 15;
    }
  }
  for (const lbl of endLabels) {
    seriesSvg += `<text x="${W - padR + 8}" y="${(lbl.y + 4).toFixed(1)}" fill="${lbl.color}" font-size="11.5" font-weight="800">${escapeHtml(lbl.text)}</text>`;
  }

  wrap.innerHTML = `
    <div class="stats-chart-axis-hint">
      <span>▲ Daha iyi (düşük puan)</span>
      <span>${state.chartMetric === 'average' ? 'Maç başı ortalama puan gidişi' : 'Kümülatif toplam puan gidişi'}</span>
    </div>
    <svg class="stats-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="101 Okey Puan Grafiği">
      ${gridSvg}
      ${seriesSvg}
    </svg>
  `;

  return wrap;
}

export function renderStatsModal(params: RenderStatsModalParams): HTMLDivElement {
  const { records, state, onStateChange, onClose } = params;

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) onClose();
  });

  const card = document.createElement('div');
  card.className = 'modal-card modal-card--stats';

  // Başlık + Sekmeler
  const head = document.createElement('div');
  head.className = 'modal-card__head';

  const tabsWrap = document.createElement('div');
  tabsWrap.className = 'stats-tabs';
  const tabs: { id: StatsTab; label: string }[] = [
    { id: 'individual', label: 'Bireysel' },
    { id: 'team', label: 'Takım' },
    { id: 'h2h', label: 'Karşılaşma' },
    { id: 'chart', label: 'Puan Grafiği' },
  ];
  for (const t of tabs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `meld-panel__tab${state.tab === t.id ? ' meld-panel__tab--active' : ''}`;
    btn.textContent = t.label;
    btn.addEventListener('click', () => {
      state.tab = t.id;
      onStateChange();
    });
    tabsWrap.appendChild(btn);
  }

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn';
  closeBtn.textContent = 'Kapat';
  closeBtn.addEventListener('click', onClose);

  head.appendChild(tabsWrap);
  head.appendChild(closeBtn);
  card.appendChild(head);

  const body = document.createElement('div');
  body.className = 'stats-body';

  // --- 1) BİREYSEL TABLO ---
  if (state.tab === 'individual') {
    const toolbar = document.createElement('div');
    toolbar.className = 'stats-toolbar';

    const filterGroup = document.createElement('div');
    filterGroup.className = 'stats-btn-group';
    const filters: { id: LeaderboardModeFilter; label: string }[] = [
      { id: 'all', label: 'Tümü' },
      { id: 'unpaired', label: 'Eşsiz' },
      { id: 'paired', label: 'Eşli' },
    ];
    for (const f of filters) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn btn--sm${state.filter === f.id ? ' btn--primary' : ''}`;
      b.textContent = f.label;
      b.addEventListener('click', () => {
        state.filter = f.id;
        onStateChange();
      });
      filterGroup.appendChild(b);
    }

    const sortGroup = document.createElement('div');
    sortGroup.className = 'stats-btn-group';
    const sorts: { id: LeaderboardSortBy; label: string }[] = [
      { id: 'avg_score', label: 'Ort. Puan (Az iyi)' },
      { id: 'total_score', label: 'Toplam Puan' },
      { id: 'win_rate', label: 'Kazanma %' },
    ];
    for (const s of sorts) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn btn--sm${state.sortBy === s.id ? ' btn--primary' : ''}`;
      b.textContent = s.label;
      b.addEventListener('click', () => {
        state.sortBy = s.id;
        onStateChange();
      });
      sortGroup.appendChild(b);
    }

    toolbar.appendChild(filterGroup);
    toolbar.appendChild(sortGroup);
    body.appendChild(toolbar);

    const rows = buildIndividualLeaderboard(records, {
      filter: state.filter,
      sortBy: state.sortBy,
    });

    if (rows.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'stats-empty';
      empty.textContent =
        'Henüz tamamlanmış Kapışma maçı bulunmuyor. Bir Kapışma maçı bitirildiğinde sıralama burada görünür.';
      body.appendChild(empty);
    } else {
      const tableWrap = document.createElement('div');
      tableWrap.className = 'stats-table-wrap';
      const table = document.createElement('table');
      table.className = 'score-table stats-table';
      table.innerHTML = `
        <thead>
          <tr>
            <th>#</th>
            <th style="text-align:left">Oyuncu</th>
            <th>Ort. Puan</th>
            <th>Toplam</th>
            <th>Maç</th>
            <th>Galibiyet</th>
            <th>En İyi / Kötü</th>
            <th>Son 5</th>
            <th>Bitişler</th>
            <th>Ceza</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (r, idx) => `
            <tr>
              <td><strong>${idx + 1}</strong></td>
              <td style="text-align:left">
                <strong>${escapeHtml(r.displayName)}</strong>
                ${r.isBot ? '<span class="bot-tag">BOT</span>' : ''}
              </td>
              <td class="stats-avg-cell"><strong>${fmtScore(r.averageScore)}</strong></td>
              <td>${r.totalScore}</td>
              <td>${r.matches}</td>
              <td>${r.wins} (${Math.round(r.winRate)}%)</td>
              <td>${r.bestMatchScore} / ${r.worstMatchScore}</td>
              <td>${renderRecentBadges(r.recentMatches)}</td>
              <td class="stats-finishes-cell">${escapeHtml(fmtFinishes(r.finishCounts))}</td>
              <td>${r.totalPenalties > 0 ? `+${r.totalPenalties} (${r.penaltyCount})` : '0'}</td>
            </tr>
          `,
            )
            .join('')}
        </tbody>
      `;
      tableWrap.appendChild(table);
      body.appendChild(tableWrap);
    }
  }

  // --- 2) TAKIM TABLOSU ---
  if (state.tab === 'team') {
    const toolbar = document.createElement('div');
    toolbar.className = 'stats-toolbar';
    const note = document.createElement('span');
    note.className = 'stats-hint';
    note.textContent =
      'Eşli Kapışma maçlarında aynı ikilinin (Ali+Ayşe = Ayşe+Ali) takım ortalaması';
    toolbar.appendChild(note);

    const sortGroup = document.createElement('div');
    sortGroup.className = 'stats-btn-group';
    const sorts: { id: LeaderboardSortBy; label: string }[] = [
      { id: 'avg_score', label: 'Ort. Puan (Az iyi)' },
      { id: 'total_score', label: 'Toplam Puan' },
      { id: 'win_rate', label: 'Kazanma %' },
    ];
    for (const s of sorts) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn btn--sm${state.sortBy === s.id ? ' btn--primary' : ''}`;
      b.textContent = s.label;
      b.addEventListener('click', () => {
        state.sortBy = s.id;
        onStateChange();
      });
      sortGroup.appendChild(b);
    }
    toolbar.appendChild(sortGroup);
    body.appendChild(toolbar);

    const rows = buildTeamLeaderboard(records, { sortBy: state.sortBy });
    if (rows.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'stats-empty';
      empty.textContent = 'Henüz tamamlanmış eşli Kapışma maçı bulunmuyor.';
      body.appendChild(empty);
    } else {
      const tableWrap = document.createElement('div');
      tableWrap.className = 'stats-table-wrap';
      const table = document.createElement('table');
      table.className = 'score-table stats-table';
      table.innerHTML = `
        <thead>
          <tr>
            <th>#</th>
            <th style="text-align:left">Takım</th>
            <th>Ort. Puan</th>
            <th>Toplam</th>
            <th>Maç</th>
            <th>Galibiyet</th>
            <th>En İyi / Kötü</th>
            <th>Son 5</th>
            <th>Bitişler</th>
            <th>Ceza</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (r, idx) => `
            <tr>
              <td><strong>${idx + 1}</strong></td>
              <td style="text-align:left">
                <strong>${escapeHtml(r.displayNames[0])} + ${escapeHtml(r.displayNames[1])}</strong>
              </td>
              <td class="stats-avg-cell"><strong>${fmtScore(r.averageScore)}</strong></td>
              <td>${r.totalScore}</td>
              <td>${r.matches}</td>
              <td>${r.wins} (${Math.round(r.winRate)}%)</td>
              <td>${r.bestMatchScore} / ${r.worstMatchScore}</td>
              <td>${renderRecentBadges(r.recentMatches)}</td>
              <td class="stats-finishes-cell">${escapeHtml(fmtFinishes(r.finishCounts))}</td>
              <td>${r.totalPenalties > 0 ? `+${r.totalPenalties} (${r.penaltyCount})` : '0'}</td>
            </tr>
          `,
            )
            .join('')}
        </tbody>
      `;
      tableWrap.appendChild(table);
      body.appendChild(tableWrap);
    }
  }

  // --- 3) KARŞILAŞMA (HEAD-TO-HEAD) ---
  if (state.tab === 'h2h') {
    const toolbar = document.createElement('div');
    toolbar.className = 'stats-toolbar';

    const kindGroup = document.createElement('div');
    kindGroup.className = 'stats-btn-group';
    for (const k of [
      { id: 'player' as const, label: 'Oyuncu vs Oyuncu' },
      { id: 'team' as const, label: 'Takım vs Takım' },
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn btn--sm${state.h2hKind === k.id ? ' btn--primary' : ''}`;
      b.textContent = k.label;
      b.addEventListener('click', () => {
        state.h2hKind = k.id;
        state.h2hIdA = '';
        state.h2hIdB = '';
        onStateChange();
      });
      kindGroup.appendChild(b);
    }
    toolbar.appendChild(kindGroup);

    const hint = document.createElement('span');
    hint.className = 'stats-hint';
    hint.textContent =
      state.h2hKind === 'player'
        ? 'Eş olunan maçlar oyuncu karşılaşmasına dahil edilmez.'
        : 'İki takımın karşı karşıya geldiği eşli Kapışma maçları.';
    toolbar.appendChild(hint);
    body.appendChild(toolbar);

    const options =
      state.h2hKind === 'player'
        ? buildIndividualLeaderboard(records).map((r) => ({
            id: r.playerId,
            label: r.isBot ? `${r.displayName} (BOT)` : r.displayName,
          }))
        : buildTeamLeaderboard(records).map((r) => ({
            id: r.teamKey,
            label: `${r.displayNames[0]} + ${r.displayNames[1]}`,
          }));

    if (options.length < 2) {
      const empty = document.createElement('div');
      empty.className = 'stats-empty';
      empty.textContent =
        'Karşılaştırma için en az 2 oyuncu veya 2 takımın Kapışma maçı kaydı gerekir.';
      body.appendChild(empty);
    } else {
      if (!state.h2hIdA || !options.some((o) => o.id === state.h2hIdA)) {
        state.h2hIdA = options[0]!.id;
      }
      if (
        !state.h2hIdB ||
        state.h2hIdB === state.h2hIdA ||
        !options.some((o) => o.id === state.h2hIdB)
      ) {
        state.h2hIdB =
          options.find((o) => o.id !== state.h2hIdA)?.id ?? options[1]!.id;
      }

      const pickerRow = document.createElement('div');
      pickerRow.className = 'h2h-pickers';

      const selA = document.createElement('select');
      selA.className = 'settings-text-input';
      for (const o of options) {
        const opt = document.createElement('option');
        opt.value = o.id;
        opt.textContent = o.label;
        opt.selected = o.id === state.h2hIdA;
        selA.appendChild(opt);
      }
      selA.addEventListener('change', () => {
        state.h2hIdA = selA.value;
        onStateChange();
      });

      const vsEl = document.createElement('span');
      vsEl.className = 'h2h-vs';
      vsEl.textContent = 'VS';

      const selB = document.createElement('select');
      selB.className = 'settings-text-input';
      for (const o of options) {
        const opt = document.createElement('option');
        opt.value = o.id;
        opt.textContent = o.label;
        opt.selected = o.id === state.h2hIdB;
        selB.appendChild(opt);
      }
      selB.addEventListener('change', () => {
        state.h2hIdB = selB.value;
        onStateChange();
      });

      pickerRow.appendChild(selA);
      pickerRow.appendChild(vsEl);
      pickerRow.appendChild(selB);
      body.appendChild(pickerRow);

      const h2h =
        state.h2hKind === 'player'
          ? computePlayerHeadToHead(records, state.h2hIdA, state.h2hIdB)
          : computeTeamHeadToHead(records, state.h2hIdA, state.h2hIdB);

      if (h2h.sharedMatches === 0) {
        const empty = document.createElement('div');
        empty.className = 'stats-empty';
        empty.textContent = 'Seçilen iki taraf arasında karşılıklı Kapışma maçı bulunamadı.';
        body.appendChild(empty);
      } else {
        const diffAbs = Math.abs(h2h.scoreDiffAB);
        const leadText =
          h2h.scoreDiffAB < 0
            ? `${h2h.nameA}, toplamda ${diffAbs} puan daha az alarak önde`
            : h2h.scoreDiffAB > 0
              ? `${h2h.nameB}, toplamda ${diffAbs} puan daha az alarak önde`
              : 'Toplam puanlar tamamen eşit';

        const summary = document.createElement('div');
        summary.className = 'h2h-summary';
        summary.innerHTML = `
          <div class="h2h-card">
            <div class="h2h-card__name">${escapeHtml(h2h.nameA)}</div>
            <div class="h2h-card__wins">${h2h.winsA} Galibiyet</div>
            <div class="h2h-card__meta">Toplam: ${h2h.totalScoreA} · Ort: ${fmtScore(h2h.averageScoreA)}</div>
          </div>
          <div class="h2h-center">
            <strong>${h2h.sharedMatches} Ortak Maç</strong>
            <span>${h2h.ties > 0 ? `${h2h.ties} Beraberlik` : 'Az puan kazanır'}</span>
            <small>${escapeHtml(leadText)}</small>
          </div>
          <div class="h2h-card">
            <div class="h2h-card__name">${escapeHtml(h2h.nameB)}</div>
            <div class="h2h-card__wins">${h2h.winsB} Galibiyet</div>
            <div class="h2h-card__meta">Toplam: ${h2h.totalScoreB} · Ort: ${fmtScore(h2h.averageScoreB)}</div>
          </div>
        `;
        body.appendChild(summary);
      }
    }
  }

  // --- 4) PUAN GRAFİĞİ ---
  if (state.tab === 'chart') {
    const toolbar = document.createElement('div');
    toolbar.className = 'stats-toolbar';

    const kindGroup = document.createElement('div');
    kindGroup.className = 'stats-btn-group';
    for (const k of [
      { id: 'individual' as const, label: 'Bireysel' },
      { id: 'team' as const, label: 'Takım' },
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn btn--sm${state.chartKind === k.id ? ' btn--primary' : ''}`;
      b.textContent = k.label;
      b.addEventListener('click', () => {
        state.chartKind = k.id;
        state.hiddenSeriesIds.clear();
        onStateChange();
      });
      kindGroup.appendChild(b);
    }

    const metricGroup = document.createElement('div');
    metricGroup.className = 'stats-btn-group';
    for (const m of [
      { id: 'average' as const, label: 'Ortalama Puan' },
      { id: 'total' as const, label: 'Toplam Puan' },
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn btn--sm${state.chartMetric === m.id ? ' btn--primary' : ''}`;
      b.textContent = m.label;
      b.addEventListener('click', () => {
        state.chartMetric = m.id;
        onStateChange();
      });
      metricGroup.appendChild(b);
    }

    toolbar.appendChild(kindGroup);
    toolbar.appendChild(metricGroup);
    body.appendChild(toolbar);

    const seriesList =
      state.chartKind === 'individual'
        ? buildIndividualScoreSeries(records, { filter: state.filter })
        : buildTeamScoreSeries(records);

    if (seriesList.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'stats-empty';
      empty.textContent = 'Grafik çizmek için henüz Kapışma maçı kaydı bulunmuyor.';
      body.appendChild(empty);
    } else {
      const chips = document.createElement('div');
      chips.className = 'chart-legend-chips';
      seriesList.forEach((s, idx) => {
        const st = CHART_STYLES[idx % CHART_STYLES.length]!;
        const isHidden = state.hiddenSeriesIds.has(s.id);
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `chart-chip${isHidden ? ' chart-chip--off' : ''}`;
        chip.innerHTML = `<span style="color:${st.color}">${st.glyph}</span> ${escapeHtml(s.label)}`;
        chip.addEventListener('click', () => {
          if (state.hiddenSeriesIds.has(s.id)) state.hiddenSeriesIds.delete(s.id);
          else state.hiddenSeriesIds.add(s.id);
          onStateChange();
        });
        chips.appendChild(chip);
      });
      body.appendChild(chips);
      body.appendChild(renderSvgChart(seriesList, state));
    }
  }

  card.appendChild(body);
  backdrop.appendChild(card);
  return backdrop;
}
