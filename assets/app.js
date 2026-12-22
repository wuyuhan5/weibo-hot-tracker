(function () {
  const ALL_SLOTS = Array.from({ length: 16 }, (_, i) => {
    const h = i + 9;
    return `${String(h).padStart(2, '0')}:00`;
  });

  const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  const state = {
    index: null,
    currentDate: '',
    dayData: null,
    activeTab: 'hourly',
    selectedSlot: '',
    matrixOnlyCollected: true,
    selectedTopic: '',
    summarySort: 'duration',
    searchQuery: '',
    dayCache: {},
  };

  const els = {
    themeToggle: document.getElementById('themeToggle'),
    prevDateBtn: document.getElementById('prevDateBtn'),
    nextDateBtn: document.getElementById('nextDateBtn'),
    dateSelect: document.getElementById('dateSelect'),
    kpiProgress: document.getElementById('kpiProgress'),
    kpiProgressSub: document.getElementById('kpiProgressSub'),
    kpiLongest: document.getElementById('kpiLongest'),
    kpiLongestSub: document.getElementById('kpiLongestSub'),
    kpiPeak: document.getElementById('kpiPeak'),
    kpiPeakSub: document.getElementById('kpiPeakSub'),
    tabBtns: Array.from(document.querySelectorAll('.tab-btn')),
    panels: {
      hourly: document.getElementById('panel-hourly'),
      matrix: document.getElementById('panel-matrix'),
      summary: document.getElementById('panel-summary'),
    },
    timeStrip: document.getElementById('timeStrip'),
    slotMeta: document.getElementById('slotMeta'),
    rankList: document.getElementById('rankList'),
    matrixToggle: document.getElementById('matrixToggle'),
    trajectoryBanner: document.getElementById('trajectoryBanner'),
    matrixTableWrap: document.getElementById('matrixTableWrap'),
    summarySearch: document.getElementById('summarySearch'),
    sortPills: Array.from(document.querySelectorAll('.sort-pill')),
    summaryList: document.getElementById('summaryList'),
    footerUpdated: document.getElementById('footerUpdated'),
  };

  function safeStorageGet(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function safeStorageSet(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // ignore storage restrictions
    }
  }

  function initTheme() {
    const saved = safeStorageGet('weibo_tracker_theme');
    const prefersDark =
      window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const theme = saved || (prefersDark ? 'dark' : 'light');
    applyTheme(theme);
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    if (els.themeToggle) {
      els.themeToggle.setAttribute(
        'aria-label',
        theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'
      );
      els.themeToggle.innerHTML =
        theme === 'dark'
          ? '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>'
          : '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';
    }
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatHot(num) {
    const n = Number(num) || 0;
    if (n >= 10000) {
      return `${(n / 10000).toFixed(1)}万`;
    }
    return n > 0 ? String(n) : '—';
  }

  function formatDateLabel(isoDate) {
    const parts = isoDate.split('-').map(Number);
    if (parts.length !== 3) return isoDate;
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    const wd = WEEKDAYS[d.getDay()] || '';
    return `${parts[0]}年${parts[1]}月${parts[2]}日 · ${wd}`;
  }

  function sourceLabel(src) {
    if (!src) return '自动采集';
    if (src.includes('weibo_official')) return '微博公开接口';
    if (src.includes('rebang')) return '实时聚合源';
    if (src.includes('weibotop')) return '实时归档源';
    return src;
  }

  async function fetchJson(path) {
    const res = await fetch(`${path}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  async function loadIndex() {
    try {
      const idx = await fetchJson('./data/index.json');
      if (idx && Array.isArray(idx.dates) && idx.dates.length > 0) {
        return idx;
      }
    } catch {
      // Fallback to embedded seed when opened offline or in sandbox preview
    }
    if (window.__INITIAL_DATA__ && window.__INITIAL_DATA__.index) {
      return window.__INITIAL_DATA__.index;
    }
    return { dates: [], latest_date: '', updated_at: '' };
  }

  async function loadDay(dateStr) {
    if (state.dayCache[dateStr]) return state.dayCache[dateStr];
    try {
      const data = await fetchJson(`./data/${dateStr}.json`);
      state.dayCache[dateStr] = data;
      return data;
    } catch {
      if (
        window.__INITIAL_DATA__ &&
        window.__INITIAL_DATA__.days &&
        window.__INITIAL_DATA__.days[dateStr]
      ) {
        const data = window.__INITIAL_DATA__.days[dateStr];
        state.dayCache[dateStr] = data;
        return data;
      }
      return { date: dateStr, slots: {}, updated_at: '' };
    }
  }

  function getCollectedSlots(dayData) {
    const slots = (dayData && dayData.slots) || {};
    return ALL_SLOTS.filter((s) => slots[s] && Array.isArray(slots[s].items) && slots[s].items.length > 0);
  }

  function aggregateDailyTopics(dayData) {
    const slots = (dayData && dayData.slots) || {};
    const map = new Map();
    const collected = getCollectedSlots(dayData);

    collected.forEach((slotKey) => {
      const items = slots[slotKey].items || [];
      items.forEach((item) => {
        const key = item.title;
        if (!map.has(key)) {
          map.set(key, {
            title: item.title,
            url: item.url || `https://s.weibo.com/weibo?q=${encodeURIComponent('#' + item.title + '#')}`,
            label: item.label || '',
            hours: [],
            ranks: {},
            bestRank: item.rank,
            peakHot: Number(item.hot) || 0,
            firstSlot: slotKey,
          });
        }
        const rec = map.get(key);
        rec.hours.push(slotKey);
        rec.ranks[slotKey] = item.rank;
        if (item.rank < rec.bestRank) rec.bestRank = item.rank;
        if ((Number(item.hot) || 0) > rec.peakHot) rec.peakHot = Number(item.hot) || 0;
        if (!rec.label && item.label) rec.label = item.label;
      });
    });

    return Array.from(map.values());
  }

  function renderDateControls() {
    const dates = (state.index && state.index.dates) || [];
    els.dateSelect.innerHTML = dates
      .map(
        (d) =>
          `<option value="${escapeHtml(d)}" ${d === state.currentDate ? 'selected' : ''}>${escapeHtml(
            formatDateLabel(d)
          )}</option>`
      )
      .join('');

    const idx = dates.indexOf(state.currentDate);
    els.prevDateBtn.disabled = idx < 0 || idx >= dates.length - 1;
    els.nextDateBtn.disabled = idx <= 0;
  }

  function renderKpis() {
    const collected = getCollectedSlots(state.dayData);
    const topics = aggregateDailyTopics(state.dayData);

    els.kpiProgress.textContent = `${collected.length} / 16`;
    els.kpiProgressSub.textContent =
      collected.length > 0
        ? `最新 ${collected[collected.length - 1]}`
        : '等待首次抓取';

    if (topics.length === 0) {
      els.kpiLongest.textContent = '—';
      els.kpiLongestSub.textContent = '暂无数据';
      els.kpiPeak.textContent = '—';
      els.kpiPeakSub.textContent = '暂无数据';
      return;
    }

    const byDuration = [...topics].sort(
      (a, b) => b.hours.length - a.hours.length || a.bestRank - b.bestRank || b.peakHot - a.peakHot
    );
    const longest = byDuration[0];
    els.kpiLongest.textContent = longest.title;
    els.kpiLongest.title = longest.title;
    els.kpiLongestSub.textContent = `在榜 ${longest.hours.length} 小时 · 最高 #${longest.bestRank}`;

    const byHeat = [...topics].sort((a, b) => b.peakHot - a.peakHot);
    const peak = byHeat[0];
    els.kpiPeak.textContent = formatHot(peak.peakHot);
    els.kpiPeakSub.textContent = peak.title;
    els.kpiPeakSub.title = peak.title;
  }

  function renderHourlyView() {
    const slots = (state.dayData && state.dayData.slots) || {};
    const collected = getCollectedSlots(state.dayData);

    if (!state.selectedSlot || !ALL_SLOTS.includes(state.selectedSlot)) {
      state.selectedSlot = collected.length > 0 ? collected[collected.length - 1] : '09:00';
    }

    els.timeStrip.innerHTML = ALL_SLOTS.map((slot) => {
      const hasData = Boolean(slots[slot] && slots[slot].items && slots[slot].items.length);
      const isActive = slot === state.selectedSlot;
      return `<button type="button" class="slot-pill tabular ${hasData ? '' : 'empty'} ${
        isActive ? 'active' : ''
      }" data-slot="${slot}">
        <span class="slot-dot"></span>
        <span>${slot}</span>
      </button>`;
    }).join('');

    const activePill = els.timeStrip.querySelector('.slot-pill.active');
    if (activePill && typeof activePill.scrollIntoView === 'function') {
      activePill.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }

    const current = slots[state.selectedSlot];
    if (!current || !current.items || current.items.length === 0) {
      els.slotMeta.innerHTML = `<span>${state.selectedSlot} 尚无采集记录</span><span class="meta-badge">过滤置顶与广告</span>`;
      els.rankList.innerHTML = `<div class="empty-state">
        <div>${state.selectedSlot} 暂未采集到数据</div>
        <div class="empty-state-sub">北京时间 09:00–24:00 每小时自动记录纯自然 Top 10</div>
      </div>`;
      return;
    }

    const curPos = collected.indexOf(state.selectedSlot);
    const prevSlotKey = curPos > 0 ? collected[curPos - 1] : null;
    const prevRankMap = new Map();
    if (prevSlotKey && slots[prevSlotKey]) {
      slots[prevSlotKey].items.forEach((it) => prevRankMap.set(it.title, it.rank));
    }

    els.slotMeta.innerHTML = `
      <span class="tabular">采集于 ${escapeHtml(current.fetched_at || state.selectedSlot)}</span>
      <span class="meta-badge">${escapeHtml(sourceLabel(current.source))} · 自然 Top 10</span>
    `;

    const maxHot = Math.max(...current.items.map((it) => Number(it.hot) || 0), 1);

    els.rankList.innerHTML = current.items
      .map((item) => {
        const rankStr = String(item.rank).padStart(2, '0');
        const topClass = item.rank <= 3 ? `top-${item.rank}` : '';
        const pct = Math.max(8, Math.round(((Number(item.hot) || 0) / maxHot) * 100));
        const tagHtml = item.label
          ? `<span class="topic-tag">${escapeHtml(item.label)}</span>`
          : '';

        let deltaHtml = '<span class="delta-badge delta-same tabular">—</span>';
        if (prevSlotKey) {
          if (!prevRankMap.has(item.title)) {
            deltaHtml = '<span class="delta-badge delta-new">NEW</span>';
          } else {
            const diff = prevRankMap.get(item.title) - item.rank;
            if (diff > 0) {
              deltaHtml = `<span class="delta-badge delta-up tabular">↑${diff}</span>`;
            } else if (diff < 0) {
              deltaHtml = `<span class="delta-badge delta-down tabular">↓${Math.abs(diff)}</span>`;
            }
          }
        }

        const href =
          item.url || `https://s.weibo.com/weibo?q=${encodeURIComponent('#' + item.title + '#')}`;

        return `<a class="rank-card" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">
          <div class="rank-num tabular ${topClass}">${rankStr}</div>
          <div class="rank-body">
            <div class="rank-title-row">
              <span class="rank-title">${escapeHtml(item.title)}</span>
              ${tagHtml}
            </div>
            <div class="heat-row">
              <div class="heat-track"><div class="heat-fill" style="width:${pct}%"></div></div>
              <span class="heat-val tabular">${formatHot(item.hot)}</span>
            </div>
          </div>
          <div class="rank-right">
            ${deltaHtml}
          </div>
        </a>`;
      })
      .join('');
  }

  function renderTrajectoryBanner() {
    if (!state.selectedTopic) {
      els.trajectoryBanner.classList.remove('visible');
      els.trajectoryBanner.innerHTML = '';
      return;
    }
    const topics = aggregateDailyTopics(state.dayData);
    const topic = topics.find((t) => t.title === state.selectedTopic);
    if (!topic) {
      els.trajectoryBanner.classList.remove('visible');
      return;
    }

    const rankSeq = topic.hours.map((h) => `${h.slice(0, 2)}时 #${topic.ranks[h]}`).join(' → ');
    els.trajectoryBanner.classList.add('visible');
    els.trajectoryBanner.innerHTML = `
      <div class="traj-head">
        <div class="traj-title">${escapeHtml(topic.title)}</div>
        <button type="button" class="traj-close" id="clearTrajectoryBtn">清除高亮</button>
      </div>
      <div class="traj-meta tabular">
        <span>在榜 <strong>${topic.hours.length}</strong> 小时</span>
        <span>峰值 <strong>${formatHot(topic.peakHot)}</strong></span>
        <span>轨迹：${escapeHtml(rankSeq)}</span>
        <a class="traj-link" href="${escapeHtml(topic.url)}" target="_blank" rel="noopener noreferrer">去微博查看 ↗</a>
      </div>
    `;
  }

  function renderMatrixView() {
    const slots = (state.dayData && state.dayData.slots) || {};
    const collected = getCollectedSlots(state.dayData);

    els.matrixToggle.classList.toggle('active', state.matrixOnlyCollected);
    els.matrixToggle.textContent = state.matrixOnlyCollected
      ? `仅看已采集 (${collected.length})`
      : '显示全部 16 时段';

    const columns = state.matrixOnlyCollected && collected.length > 0 ? collected : ALL_SLOTS;

    renderTrajectoryBanner();

    if (collected.length === 0) {
      els.matrixTableWrap.innerHTML = `<div class="empty-state">当天尚无采集记录，暂无走势矩阵</div>`;
      return;
    }

    const headCells = columns
      .map((s) => `<th class="tabular">${s}</th>`)
      .join('');

    const rowsHtml = Array.from({ length: 10 }, (_, idx) => {
      const rank = idx + 1;
      const tds = columns
        .map((slotKey) => {
          const slotObj = slots[slotKey];
          const item = slotObj && slotObj.items ? slotObj.items.find((it) => it.rank === rank) : null;
          if (!item) {
            return `<td class="matrix-cell empty-cell">—</td>`;
          }
          const isSelected = state.selectedTopic && state.selectedTopic === item.title;
          return `<td class="matrix-cell ${isSelected ? 'selected' : ''}" data-topic="${escapeHtml(
            item.title
          )}">
            <div class="matrix-cell-title">${escapeHtml(item.title)}</div>
            <div class="matrix-cell-hot tabular">${formatHot(item.hot)}</div>
          </td>`;
        })
        .join('');

      return `<tr>
        <td class="matrix-rank-col tabular">#${rank}</td>
        ${tds}
      </tr>`;
    }).join('');

    const selectionClass = state.selectedTopic ? 'has-selection' : '';
    els.matrixTableWrap.innerHTML = `
      <table class="matrix-table ${selectionClass}">
        <thead>
          <tr>
            <th class="matrix-rank-col">名次</th>
            ${headCells}
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    `;
  }

  function renderSummaryView() {
    const collectedSet = new Set(getCollectedSlots(state.dayData));
    let topics = aggregateDailyTopics(state.dayData);

    const q = state.searchQuery.trim().toLowerCase();
    if (q) {
      topics = topics.filter((t) => t.title.toLowerCase().includes(q));
    }

    if (state.summarySort === 'duration') {
      topics.sort(
        (a, b) => b.hours.length - a.hours.length || a.bestRank - b.bestRank || b.peakHot - a.peakHot
      );
    } else if (state.summarySort === 'heat') {
      topics.sort((a, b) => b.peakHot - a.peakHot || a.bestRank - b.bestRank);
    } else if (state.summarySort === 'rank') {
      topics.sort(
        (a, b) => a.bestRank - b.bestRank || b.hours.length - a.hours.length || b.peakHot - a.peakHot
      );
    }

    els.sortPills.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.sort === state.summarySort);
    });

    if (topics.length === 0) {
      els.summaryList.innerHTML = `<div class="empty-state">
        <div>${q ? '没有匹配的热搜词条' : '当天尚无汇总数据'}</div>
      </div>`;
      return;
    }

    els.summaryList.innerHTML = topics
      .map((topic, i) => {
        const presentSet = new Set(topic.hours);
        const bars = ALL_SLOTS.map((slot) => {
          let cls = 'presence-seg';
          if (presentSet.has(slot)) cls += ' present';
          else if (collectedSet.has(slot)) cls += ' collected';
          return `<span class="${cls}" title="${slot}"></span>`;
        }).join('');

        return `<a class="summary-card" href="${escapeHtml(
          topic.url
        )}" target="_blank" rel="noopener noreferrer">
          <div class="summary-top">
            <div class="summary-rank tabular ${i < 3 ? 'top-3' : ''}">${String(i + 1).padStart(
          2,
          '0'
        )}</div>
            <div class="summary-title">${escapeHtml(topic.title)}</div>
          </div>
          <div class="summary-stats tabular">
            <span>在榜 <span class="summary-stat-strong">${topic.hours.length} 小时</span></span>
            <span>最高 <span class="summary-stat-strong">#${topic.bestRank}</span></span>
            <span>峰值 <span class="summary-stat-strong">${formatHot(topic.peakHot)}</span></span>
            <span>首现 ${escapeHtml(topic.firstSlot)}</span>
          </div>
          <div class="presence-wrap">
            <div class="presence-bars">${bars}</div>
            <div class="presence-axis tabular">
              <span>09:00</span>
              <span>12:00</span>
              <span>15:00</span>
              <span>18:00</span>
              <span>21:00</span>
              <span>24:00</span>
            </div>
          </div>
        </a>`;
      })
      .join('');
  }

  function renderAll() {
    renderDateControls();
    renderKpis();
    renderHourlyView();
    renderMatrixView();
    renderSummaryView();

    const updated = (state.dayData && state.dayData.updated_at) || (state.index && state.index.updated_at);
    if (els.footerUpdated) {
      els.footerUpdated.textContent = updated
        ? `最近更新：${updated} (北京时间)`
        : '北京时间 09:00–24:00 每小时自动采集';
    }
  }

  async function selectDate(dateStr) {
    state.currentDate = dateStr;
    state.selectedSlot = '';
    state.selectedTopic = '';
    state.dayData = await loadDay(dateStr);
    const collected = getCollectedSlots(state.dayData);
    state.matrixOnlyCollected = collected.length > 0 && collected.length < 8;
    renderAll();
  }

  function bindEvents() {
    els.themeToggle.addEventListener('click', () => {
      const cur = document.documentElement.getAttribute('data-theme') || 'light';
      const next = cur === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      safeStorageSet('weibo_tracker_theme', next);
    });

    els.dateSelect.addEventListener('change', (e) => {
      if (e.target.value) selectDate(e.target.value);
    });

    els.prevDateBtn.addEventListener('click', () => {
      const dates = (state.index && state.index.dates) || [];
      const idx = dates.indexOf(state.currentDate);
      if (idx >= 0 && idx < dates.length - 1) selectDate(dates[idx + 1]);
    });

    els.nextDateBtn.addEventListener('click', () => {
      const dates = (state.index && state.index.dates) || [];
      const idx = dates.indexOf(state.currentDate);
      if (idx > 0) selectDate(dates[idx - 1]);
    });

    els.tabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.tab;
        if (!target) return;
        state.activeTab = target;
        els.tabBtns.forEach((b) => b.classList.toggle('active', b === btn));
        Object.entries(els.panels).forEach(([key, panel]) => {
          panel.classList.toggle('active', key === target);
        });
      });
    });

    els.timeStrip.addEventListener('click', (e) => {
      const pill = e.target.closest('.slot-pill');
      if (!pill || !pill.dataset.slot) return;
      state.selectedSlot = pill.dataset.slot;
      renderHourlyView();
    });

    els.matrixToggle.addEventListener('click', () => {
      state.matrixOnlyCollected = !state.matrixOnlyCollected;
      renderMatrixView();
    });

    els.matrixTableWrap.addEventListener('click', (e) => {
      const cell = e.target.closest('.matrix-cell[data-topic]');
      if (!cell) return;
      const topic = cell.dataset.topic;
      state.selectedTopic = state.selectedTopic === topic ? '' : topic;
      renderMatrixView();
    });

    els.trajectoryBanner.addEventListener('click', (e) => {
      if (e.target.id === 'clearTrajectoryBtn') {
        state.selectedTopic = '';
        renderMatrixView();
      }
    });

    els.summarySearch.addEventListener('input', (e) => {
      state.searchQuery = e.target.value || '';
      renderSummaryView();
    });

    els.sortPills.forEach((btn) => {
      btn.addEventListener('click', () => {
        state.summarySort = btn.dataset.sort || 'duration';
        renderSummaryView();
      });
    });
  }

  async function init() {
    initTheme();
    bindEvents();
    state.index = await loadIndex();
    const initialDate =
      (state.index && (state.index.latest_date || (state.index.dates && state.index.dates[0]))) ||
      '';
    if (initialDate) {
      await selectDate(initialDate);
    } else {
      renderAll();
    }
  }

  init();
})();
