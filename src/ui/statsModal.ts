import { MatchRecord } from '../match/types';
import { escapeHtml } from './html';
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
  individualFilter: LeaderboardModeFilter;
  individualSortBy: LeaderboardSortBy;
  teamSortBy: LeaderboardSortBy;
  h2hKind: 'player' | 'team';
  h2hIdA: string;
  h2hIdB: string;
  chartKind: 'individual' | 'team';
  chartMetric: 'avg' | 'total';
  hiddenSeriesIds: Set<string>;
}

export function createInitialStatsModalState(): StatsModalState {
  return {
    tab: 'individual',
    individualFilter: 'all',
    individualSortBy: 'avg_score',
    teamSortBy: 'avg_score',
    h2hKind: 'player',
    h2hIdA: '',
    h2hIdB: '',
    chartKind: 'individual',
    chartMetric: 'avg',
    hiddenSeriesIds: new Set<string>(),
  };
}

export interface RenderStatsModalParams {
  readonly records: readonly MatchRecord[];
  readonly state: StatsModalState;
  readonly providerLabel?: string | null;
  readonly onStateChange: () => void;
  readonly onClose: () => void;
}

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

function renderSvgChart(
  seriesList: readonly EntityScoreSeries[],
  state: StatsModalState,
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'stats-chart-wrap';

  const visible = seriesList.filter((s) => !state.hiddenSeriesIds.has(s.id));
  if (visible.length === 0) {
    wrap.innerHTML = `<div class="stats-empty">Grafikte göstermek için en az bir oyuncu seçin.</div>`;
    return wrap;
  }

  const useTotal = state.chartMetric === 'total';
  let maxMatches = 1;
  let minVal = Number.POSITIVE_INFINITY;
  let maxVal = Number.NEGATIVE_INFINITY;

  for (const s of visible) {
    if (s.points.length > maxMatches) maxMatches = s.points.length;
    for (const pt of s.points) {
      const v = useTotal ? pt.cumulativeTotal : pt.runningAverage;
      if (v < minVal) minVal = v;
      if (v > maxVal) maxVal = v;
    }
  }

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

  // Ters Y ekseni: en düşük ortalama puan en YUKARIDA (fewer is higher)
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
      <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#CBD5DF" font-size="12" font-weight="700">${fmtScore(v)}</text>
    `;
  }

  const yZero = yOf(0);
  gridSvg += `
    <line x1="${padL}" y1="${yZero.toFixed(1)}" x2="${W - padR}" y2="${yZero.toFixed(1)}" stroke="rgba(244,236,220,0.45)" stroke-width="1.5" stroke-dasharray="4 4" />
  `;

  const xStep = Math.max(1, Math.ceil(maxMatches / 10));
  for (let m = 1; m <= maxMatches; m += xStep) {
    const x = xOf(m);
    gridSvg += `
      <text x="${x.toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="#CBD5DF" font-size="12" font-weight="700">${m}. Maç</text>
    `;
  }

  let seriesSvg = '';
  const endLabels: { y: number; text: string; color: string }[] = [];

  visible.forEach((s, idx) => {
    const st = CHART_STYLES[idx % CHART_STYLES.length]!;
    const coords = s.points.map((pt) => {
      const val = useTotal ? pt.cumulativeTotal : pt.runningAverage;
      return {
        x: xOf(pt.matchIndex),
        y: yOf(val),
        v: val,
        pt,
      };
    });

    if (coords.length >= 2) {
      const pathD = coords
        .map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
        .join(' ');
      seriesSvg += `<path d="${pathD}" fill="none" stroke="${st.color}" stroke-width="2.8" ${st.dash ? `stroke-dasharray="${st.dash}"` : ''} stroke-linecap="round" stroke-linejoin="round" />`;
    }

    for (const c of coords) {
      const cx = c.x.toFixed(1);
      const cy = c.y.toFixed(1);
      const metricTag = useTotal ? 'toplam' : 'ort';
      if (st.shape === 'circle') {
        seriesSvg += `<circle cx="${cx}" cy="${cy}" r="4.5" fill="${st.color}" stroke="#162533" stroke-width="1.4"><title>${escapeHtml(s.label)} · ${c.pt.matchIndex}. maç ${metricTag}: ${fmtScore(c.v)}</title></circle>`;
      } else if (st.shape === 'square') {
        seriesSvg += `<rect x="${(c.x - 4).toFixed(1)}" y="${(c.y - 4).toFixed(1)}" width="8" height="8" fill="${st.color}" stroke="#162533" stroke-width="1.4"><title>${escapeHtml(s.label)} · ${c.pt.matchIndex}. maç ${metricTag}: ${fmtScore(c.v)}</title></rect>`;
      } else if (st.shape === 'triangle') {
        seriesSvg += `<polygon points="${cx},${(c.y - 5.5).toFixed(1)} ${(c.x - 5).toFixed(1)},${(c.y + 4.5).toFixed(1)} ${(c.x + 5).toFixed(1)},${(c.y + 4.5).toFixed(1)}" fill="${st.color}" stroke="#162533" stroke-width="1.2"><title>${escapeHtml(s.label)} · ${c.pt.matchIndex}. maç ${metricTag}: ${fmtScore(c.v)}</title></polygon>`;
      } else {
        seriesSvg += `<polygon points="${cx},${(c.y - 5.5).toFixed(1)} ${(c.x + 5.5).toFixed(1)},${cy} ${cx},${(c.y + 5.5).toFixed(1)} ${(c.x - 5.5).toFixed(1)},${cy}" fill="${st.color}" stroke="#162533" stroke-width="1.2"><title>${escapeHtml(s.label)} · ${c.pt.matchIndex}. maç ${metricTag}: ${fmtScore(c.v)}</title></polygon>`;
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

  endLabels.sort((a, b) => a.y - b.y);
  for (let i = 1; i < endLabels.length; i++) {
    const prev = endLabels[i - 1]!;
    const cur = endLabels[i]!;
    if (cur.y - prev.y < 16) cur.y = prev.y + 16;
  }
  for (const lbl of endLabels) {
    seriesSvg += `<text x="${W - padR + 8}" y="${(lbl.y + 4).toFixed(1)}" fill="${lbl.color}" font-size="12.5" font-weight="800">${escapeHtml(lbl.text)}</text>`;
  }

  wrap.innerHTML = `
    <div class="stats-chart-axis-hint">
      <span>▲ Daha iyi (${useTotal ? 'düşük toplam puan' : 'düşük ortalama puan'})</span>
      <span>${useTotal ? 'Maç maç kümülatif toplam puan gidişi' : 'Maç başı ortalama puan gidişi'}</span>
    </div>
    <svg class="stats-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="colokey101 Puan Grafiği">
      ${gridSvg}
      ${seriesSvg}
    </svg>
  `;

  return wrap;
}

export function renderStatsModal(params: RenderStatsModalParams): HTMLDivElement {
  const { records, state, providerLabel, onStateChange, onClose } = params;

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) onClose();
  });

  const card = document.createElement('div');
  card.className = 'modal-card modal-card--stats';

  const head = document.createElement('div');
  head.className = 'modal-card__head';

  const tabsWrap = document.createElement('div');
  tabsWrap.className = 'stats-tabs';
  const tabs: { id: StatsTab; label: string }[] = [
    { id: 'individual', label: 'Genel Sıralama' },
    { id: 'team', label: 'Takım' },
    { id: 'h2h', label: 'Karşılaşma' },
    { id: 'chart', label: 'Grafik' },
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
  if (providerLabel) {
    const provTag = document.createElement('span');
    provTag.className = 'account-badge';
    provTag.textContent = providerLabel;
    head.appendChild(provTag);
  }
  head.appendChild(closeBtn);
  card.appendChild(head);

  const body = document.createElement('div');
  body.className = 'stats-body';

  // --- 1) GENEL SIRALAMA (FİLTRE + SIRALAMA SEÇENEKLERİYLE) ---
  if (state.tab === 'individual') {
    const toolbar = document.createElement('div');
    toolbar.className = 'stats-toolbar';

    const filterGroup = document.createElement('div');
    filterGroup.className = 'stats-btn-group';
    for (const f of [
      { id: 'all' as const, label: 'Tümü' },
      { id: 'unpaired' as const, label: 'Eşsiz' },
      { id: 'paired' as const, label: 'Eşli' },
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn btn--sm${state.individualFilter === f.id ? ' btn--primary' : ''}`;
      b.textContent = f.label;
      b.addEventListener('click', () => {
        state.individualFilter = f.id;
        onStateChange();
      });
      filterGroup.appendChild(b);
    }

    const sortGroup = document.createElement('div');
    sortGroup.className = 'stats-btn-group';
    for (const sOpt of [
      { id: 'avg_score' as const, label: 'Ortalama' },
      { id: 'total_score' as const, label: 'Toplam' },
      { id: 'win_rate' as const, label: 'Galibiyet %' },
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn btn--sm${state.individualSortBy === sOpt.id ? ' btn--primary' : ''}`;
      b.textContent = sOpt.label;
      b.addEventListener('click', () => {
        state.individualSortBy = sOpt.id;
        onStateChange();
      });
      sortGroup.appendChild(b);
    }

    toolbar.appendChild(filterGroup);
    toolbar.appendChild(sortGroup);
    body.appendChild(toolbar);

    const rows = buildIndividualLeaderboard(records, {
      filter: state.individualFilter,
      sortBy: state.individualSortBy,
    });

    if (rows.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'stats-empty';
      empty.textContent =
        'Henüz tamamlanmış Kapışma maçı yok. En düşük ortalama puana sahip oyuncu en üstte yer alır.';
      body.appendChild(empty);
    } else {
      const tableWrap = document.createElement('div');
      tableWrap.className = 'stats-table-wrap';
      const table = document.createElement('table');
      table.className = 'score-table stats-table stats-table--simple';
      table.innerHTML = `
        <thead>
          <tr>
            <th>#</th>
            <th style="text-align:left">Oyuncu</th>
            <th>Ortalama Puan</th>
            <th>Toplam Puan</th>
            <th>Maç</th>
            <th>Galibiyet</th>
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

  // --- 2) TAKIM SIRALAMASI ---
  if (state.tab === 'team') {
    const toolbar = document.createElement('div');
    toolbar.className = 'stats-toolbar';

    const sortGroup = document.createElement('div');
    sortGroup.className = 'stats-btn-group';
    for (const sOpt of [
      { id: 'avg_score' as const, label: 'Ortalama' },
      { id: 'total_score' as const, label: 'Toplam' },
      { id: 'win_rate' as const, label: 'Galibiyet %' },
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn btn--sm${state.teamSortBy === sOpt.id ? ' btn--primary' : ''}`;
      b.textContent = sOpt.label;
      b.addEventListener('click', () => {
        state.teamSortBy = sOpt.id;
        onStateChange();
      });
      sortGroup.appendChild(b);
    }
    toolbar.appendChild(sortGroup);
    body.appendChild(toolbar);

    const rows = buildTeamLeaderboard(records, { sortBy: state.teamSortBy });
    if (rows.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'stats-empty';
      empty.textContent = 'Henüz tamamlanmış eşli Kapışma maçı yok.';
      body.appendChild(empty);
    } else {
      const tableWrap = document.createElement('div');
      tableWrap.className = 'stats-table-wrap';
      const table = document.createElement('table');
      table.className = 'score-table stats-table stats-table--simple';
      table.innerHTML = `
        <thead>
          <tr>
            <th>#</th>
            <th style="text-align:left">Takım</th>
            <th>Ortalama Puan</th>
            <th>Toplam Puan</th>
            <th>Maç</th>
            <th>Galibiyet</th>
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

  // --- 3) KARŞILAŞMA ---
  if (state.tab === 'h2h') {
    const toolbar = document.createElement('div');
    toolbar.className = 'stats-toolbar';

    const kindGroup = document.createElement('div');
    kindGroup.className = 'stats-btn-group';
    for (const k of [
      { id: 'player' as const, label: 'Oyuncu' },
      { id: 'team' as const, label: 'Takım' },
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

    const metricGroup = document.createElement('div');
    metricGroup.className = 'stats-btn-group';
    for (const mOpt of [
      { id: 'avg' as const, label: 'Ortalama' },
      { id: 'total' as const, label: 'Toplam' },
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn btn--sm${state.chartMetric === mOpt.id ? ' btn--primary' : ''}`;
      b.textContent = mOpt.label;
      b.addEventListener('click', () => {
        state.chartMetric = mOpt.id;
        onStateChange();
      });
      metricGroup.appendChild(b);
    }
    toolbar.appendChild(metricGroup);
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
      empty.textContent = 'Karşılaşma için en az 2 kayıtlı oyuncu veya takım gerekir.';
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
        empty.textContent = 'Seçilen iki taraf arasında ortak Kapışma maçı yok.';
        body.appendChild(empty);
      } else {
        const diffAbs = Math.abs(h2h.scoreDiffAB);
        const leadText =
          h2h.scoreDiffAB < 0
            ? `${h2h.nameA}, ${diffAbs} puan daha az alarak önde`
            : h2h.scoreDiffAB > 0
              ? `${h2h.nameB}, ${diffAbs} puan daha az alarak önde`
              : 'Toplam puanlar eşit';

        const summary = document.createElement('div');
        summary.className = 'h2h-summary';
        summary.innerHTML = `
          <div class="h2h-card">
            <div class="h2h-card__name">${escapeHtml(h2h.nameA)}</div>
            <div class="h2h-card__wins">${h2h.winsA} Galibiyet</div>
            <div class="h2h-card__meta">Ort: ${fmtScore(h2h.averageScoreA)} · Toplam: ${h2h.totalScoreA}</div>
          </div>
          <div class="h2h-center">
            <strong>${h2h.sharedMatches} Ortak Maç</strong>
            <small>${escapeHtml(leadText)}</small>
          </div>
          <div class="h2h-card">
            <div class="h2h-card__name">${escapeHtml(h2h.nameB)}</div>
            <div class="h2h-card__wins">${h2h.winsB} Galibiyet</div>
            <div class="h2h-card__meta">Ort: ${fmtScore(h2h.averageScoreB)} · Toplam: ${h2h.totalScoreB}</div>
          </div>
        `;
        body.appendChild(summary);
      }
    }
  }

  // --- 4) GRAFİK ---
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
    toolbar.appendChild(kindGroup);

    const metricGroup = document.createElement('div');
    metricGroup.className = 'stats-btn-group';
    for (const mOpt of [
      { id: 'avg' as const, label: 'Ortalama' },
      { id: 'total' as const, label: 'Toplam' },
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn btn--sm${state.chartMetric === mOpt.id ? ' btn--primary' : ''}`;
      b.textContent = mOpt.label;
      b.addEventListener('click', () => {
        state.chartMetric = mOpt.id;
        onStateChange();
      });
      metricGroup.appendChild(b);
    }
    toolbar.appendChild(metricGroup);
    body.appendChild(toolbar);

    const seriesList =
      state.chartKind === 'individual'
        ? buildIndividualScoreSeries(records)
        : buildTeamScoreSeries(records);

    if (seriesList.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'stats-empty';
      empty.textContent = 'Grafik için henüz Kapışma maçı kaydı yok.';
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
