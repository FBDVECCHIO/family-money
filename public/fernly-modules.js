/**
 * ============================================================================
 * FAMILY MONEY v10.0 — MÓDULOS FERNLY (MODULAR & ISOLADO)
 * Inclui:
 *  - Sidebar expandir / encolher (persistente)
 *  - Densidade Compacto / Padrão & 4 acentos dinâmicos
 *  - Bloqueio automático por inatividade (> 5 minutos retorna à tela de PIN)
 *  - Motor de Vigência de Despesas Fixas + Badge de Modalidade (Conta/Cartão)
 *  - Bento Analytics no Dashboard (KPIs, Pílulas Hachuradas 6M, Gauge, Float)
 *  - Aba dedicada Cartões de Crédito (limites editáveis, faturas, parcelas)
 *  - Aba dedicada Despesas Fixas (filtros, vigência, efetivação real)
 *  - Aba Calendário Financeiro (6 meses)
 * ============================================================================
 */
(function () {
  'use strict';

  const INACTIVITY_LIMIT_MS = 5 * 60 * 1000; // 5 minutos exatos
  const SIDEBAR_KEY = 'fm_sidebar_collapsed';
  const DENSITY_KEY = 'fm_density';
  const ACCENT_KEY = 'fm_accent';
  const MONTHS_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

  window.__FM_INACTIVITY_MS = INACTIVITY_LIMIT_MS;
  window.__fmLastActivity = Date.now();
  window.__fmFernlyState = {
    barMode: 'expenses', // 'expenses' | 'surplus'
    fixedFilter: 'all',  // 'all' | 'account' | 'card' | 'limited'
    selectedCardId: null,
    billKind: 'all',     // 'all' | 'installment' | 'recurring' | 'single'
    calMonthIdx: 0,
    calDay: new Date().getDate(),
    goalsMonthIdx: 0,
    goalsFilter: 'all',  // 'all' | 'ok' | 'warn' | 'over'
    editingGoalId: null,
    expandedGoalCatIds: new Set(),
    globalSearch: ''
  };

  // ==================== HELPERS SEGUROS ====================
  function fmtBRL(v) {
    if (typeof window.formatCurrency === 'function') return window.formatCurrency(v);
    return (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function fmtShort(v) {
    const n = Number(v) || 0;
    const abs = Math.abs(n);
    if (abs >= 1000) return (n < 0 ? '-' : '') + 'R$ ' + (abs / 1000).toFixed(1).replace('.', ',') + 'k';
    return fmtBRL(n);
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function cleanDesc(s) {
    if (typeof window.cleanDescription === 'function') return window.cleanDescription(s);
    return String(s || '').replace(/\s*\[R:\d+\]/g, '');
  }

  function safeIcons() {
    if (typeof window.safeCreateIcons === 'function') window.safeCreateIcons();
    else if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
  }

  function getAppState() {
    if (typeof state !== 'undefined' && state) return state;
    if (typeof window !== 'undefined' && window.state) return window.state;
    return { accounts: [], cards: [], categories: [], fixedItems: [], transactions: [], paidCardBills: [], categoryGoals: [], forecast: [] };
  }

  function computeCardFloatDays(card) {
    const today = new Date();
    today.setHours(12, 0, 0, 0);
    const closingDay = parseInt(card.closing_day || card.closingDay || 10, 10);
    const dueDay = parseInt(card.due_day || card.dueDay || 20, 10);
    const day = today.getDate();

    let cMonth = today.getMonth();
    let cYear = today.getFullYear();
    if (day >= closingDay) {
      cMonth += 1;
      if (cMonth > 11) { cMonth = 0; cYear += 1; }
    }
    let dMonth = cMonth;
    let dYear = cYear;
    if (dueDay <= closingDay) {
      dMonth += 1;
      if (dMonth > 11) { dMonth = 0; dYear += 1; }
    }
    const maxDay = new Date(dYear, dMonth + 1, 0).getDate();
    const dueDate = new Date(dYear, dMonth, Math.min(dueDay, maxDay), 12, 0, 0);
    const days = Math.max(0, Math.round((dueDate - today) / 86400000));
    return {
      days,
      dueLabel: dueDate.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
    };
  }

  // ==================== 1. PREFERÊNCIAS VISUAIS & SHELL ====================
  window.applySidebarCollapse = function (collapsed) {
    const container = document.getElementById('app-container');
    if (!container) return;
    container.classList.toggle('sidebar-collapsed', Boolean(collapsed));
    const btn = document.getElementById('sidebar-collapse-btn');
    if (btn) {
      btn.setAttribute('title', collapsed ? 'Expandir menu lateral' : 'Encolher menu lateral');
      btn.setAttribute('aria-expanded', String(!collapsed));
    }
  };

  window.toggleSidebarCollapse = function () {
    const isCollapsed = localStorage.getItem(SIDEBAR_KEY) === '1';
    const next = !isCollapsed;
    localStorage.setItem(SIDEBAR_KEY, next ? '1' : '0');
    window.applySidebarCollapse(next);
  };

  window.setFernlyDensity = function (mode) {
    const val = mode === 'standard' ? 'standard' : 'compact';
    document.documentElement.setAttribute('data-density', val);
    localStorage.setItem(DENSITY_KEY, val);
    const bc = document.getElementById('btn-density-compact');
    const bs = document.getElementById('btn-density-standard');
    if (bc) bc.classList.toggle('active', val === 'compact');
    if (bs) bs.classList.toggle('active', val === 'standard');
  };

  window.setFernlyAccent = function (hex) {
    if (!hex) return;
    document.documentElement.style.setProperty('--fy-a', hex);
    localStorage.setItem(ACCENT_KEY, hex);
    document.querySelectorAll('.fy-accent-dot').forEach(dot => {
      dot.classList.toggle('active', (dot.getAttribute('data-accent') || '').toLowerCase() === hex.toLowerCase());
    });
  };

  window.toggleMobileSheet = function (force) {
    const scrim = document.getElementById('fy-mobile-scrim');
    const sheet = document.getElementById('fy-mobile-sheet');
    if (!scrim || !sheet) return;
    const open = force !== undefined ? Boolean(force) : !sheet.classList.contains('open');
    scrim.classList.toggle('open', open);
    sheet.classList.toggle('open', open);
  };

  window.syncMobileTabBar = function (tabName) {
    document.querySelectorAll('.fy-mtab-btn').forEach(btn => {
      const target = btn.getAttribute('data-mtab');
      const isMain = target === tabName;
      const isMore = target === 'more' && !['dashboard', 'cards', 'fixed'].includes(tabName);
      btn.classList.toggle('active', isMain || isMore);
    });
  };

  window.switchTabFromUi = function (tabName) {
    const navBtn = document.querySelector(`.nav-link[data-tab="${tabName}"]`);
    if (navBtn) {
      navBtn.click();
    } else if (typeof window.switchTabWithoutReload === 'function') {
      window.switchTabWithoutReload(tabName);
    }
    window.syncMobileTabBar(tabName);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  window.toggleFixedDurationFields = function (mode) {
    const show = mode === 'limited';
    const smg = document.getElementById('fixed-start-month-group');
    const dmg = document.getElementById('fixed-duration-months-group');
    if (smg) smg.classList.toggle('hide', !show);
    if (dmg) dmg.classList.toggle('hide', !show);
    if (show) {
      const smInput = document.getElementById('fixed-start-month');
      if (smInput && !smInput.value) {
        const now = new Date();
        smInput.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      }
    }
  };

  function initFernlyPreferences() {
    window.applySidebarCollapse(localStorage.getItem(SIDEBAR_KEY) === '1');
    window.setFernlyDensity(localStorage.getItem(DENSITY_KEY) || 'compact');
    window.setFernlyAccent(localStorage.getItem(ACCENT_KEY) || '#1d7347');
  }

  // ==================== 2. BLOQUEIO POR INATIVIDADE (> 5 MIN) ====================
  window.resetInactivityTimer = function () {
    window.__fmLastActivity = Date.now();
  };

  window.lockSessionByInactivity = function () {
    const st = getAppState();
    const loginEl = document.getElementById('login-container');
    const isAlreadyLocked = loginEl && !loginEl.classList.contains('hide');
    if (isAlreadyLocked && !st.user) return;

    console.warn('[SECURITY] Sessão bloqueada por inatividade (> 5 minutos). Retornando à tela do PIN.');
    try {
      sessionStorage.removeItem('familymoney_user_email');
      sessionStorage.removeItem('familymoney_user_name');
      localStorage.removeItem('familymoney_user_email');
      localStorage.removeItem('familymoney_user_name');
    } catch (e) {}

    if (typeof window.logout === 'function') {
      window.logout();
    } else {
      if (loginEl) loginEl.classList.remove('hide');
      const appEl = document.getElementById('app-container');
      if (appEl) appEl.classList.add('hide');
    }

    if (typeof window.limparPin === 'function') {
      try { window.limparPin(); } catch (e) {}
    }

    const notice = document.getElementById('inactivity-lock-notice');
    if (notice) notice.classList.remove('hide');
  };

  window.checkInactivityNow = function () {
    const appEl = document.getElementById('app-container');
    if (!appEl || appEl.classList.contains('hide')) return false;
    const elapsed = Date.now() - (window.__fmLastActivity || Date.now());
    if (elapsed >= INACTIVITY_LIMIT_MS) {
      window.lockSessionByInactivity();
      return true;
    }
    return false;
  };

  function initInactivityGuard() {
    window.__fmLastActivity = Date.now();
    let lastTouchWrite = 0;

    const onActivity = () => {
      const now = Date.now();
      if (now - lastTouchWrite < 1500) return;
      lastTouchWrite = now;
      window.__fmLastActivity = now;
    };

    ['pointerdown', 'keydown', 'touchstart', 'scroll'].forEach(evt => {
      window.addEventListener(evt, onActivity, { passive: true, capture: true });
    });
    window.addEventListener('mousemove', onActivity, { passive: true });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        window.checkInactivityNow();
      }
    });

    setInterval(() => {
      window.checkInactivityNow();
    }, 10000);
  }

  // ==================== 3. MOTOR DE VIGÊNCIA & ORIGEM ====================
  window.getFixedDurationInfo = function (item, refYear, refMonth) {
    const mode = item && item.recurrence_mode ? item.recurrence_mode : 'indefinite';
    const duration = parseInt(item && item.duration_months ? item.duration_months : 0, 10);

    if (mode !== 'limited' || !duration || duration <= 0) {
      return {
        isLimited: false,
        isActive: true,
        currentInstallment: null,
        total: null,
        remaining: null,
        endLabel: '',
        badgeHtml: '<span class="fy-badge fy-badge-neutral">∞ Contínua</span>'
      };
    }

    const now = new Date();
    const y = Number.isFinite(refYear) ? refYear : now.getFullYear();
    const m = Number.isFinite(refMonth) ? refMonth : now.getMonth();

    let startY = now.getFullYear();
    let startM = now.getMonth();
    if (item.start_month && /^\d{4}-\d{2}/.test(item.start_month)) {
      const parts = item.start_month.split('-');
      startY = parseInt(parts[0], 10);
      startM = Math.max(0, Math.min(11, parseInt(parts[1], 10) - 1));
    } else if (item.created_at) {
      const cd = new Date(item.created_at);
      if (!isNaN(cd.getTime())) {
        startY = cd.getFullYear();
        startM = cd.getMonth();
      }
    }

    const elapsed = (y - startY) * 12 + (m - startM);
    const currentInstallment = elapsed + 1;
    const remaining = Math.max(0, duration - currentInstallment);
    const isActive = currentInstallment >= 1 && currentInstallment <= duration;

    const endDate = new Date(startY, startM + duration - 1, 1);
    const endLabel = `${MONTHS_PT[endDate.getMonth()]}/${endDate.getFullYear()}`;
    const pct = Math.min(100, Math.max(0, Math.round((Math.min(duration, Math.max(0, currentInstallment)) / duration) * 100)));
    const almostDone = remaining <= 3;

    let label = '';
    if (currentInstallment < 1) {
      label = `Inicia em ${MONTHS_PT[startM]}/${startY} (${duration}m)`;
    } else if (currentInstallment > duration) {
      label = `Encerrada (${endLabel})`;
    } else {
      label = `${currentInstallment}/${duration} · ${remaining === 0 ? 'Última!' : `restam ${remaining}m`}`;
    }

    const badgeHtml = `
      <div style="min-width: 155px;">
        <div style="display:flex; justify-content:space-between; gap:6px; font-size:0.74rem;">
          <strong style="color:${almostDone && isActive ? 'var(--fy-text)' : 'var(--fy-fg)'};">${esc(label)}</strong>
          <span style="color:var(--fy-faint);">até ${esc(endLabel)}</span>
        </div>
        <div class="fy-progress-track" style="margin-top:3px;">
          <div class="fy-progress-fill" style="width:${pct}%; background:${almostDone ? 'var(--fy-600)' : 'var(--fy-700)'};"></div>
        </div>
      </div>`;

    return { isLimited: true, isActive, currentInstallment, total: duration, remaining, endLabel, pct, badgeHtml };
  };

  window.getFixedSourceBadgeHtml = function (item) {
    const st = getAppState();
    const cardId = item.card_id || item.cardId;
    const accId = item.account_id || item.accountId;

    if (cardId) {
      const card = (st.cards || []).find(c => Number(c.id) === Number(cardId));
      const name = card ? card.name : 'Cartão';
      return `<span class="fy-badge fy-badge-violet">💳 Cartão · ${esc(name)}</span>`;
    }
    const acc = (st.accounts || []).find(a => Number(a.id) === Number(accId));
    const name = acc ? acc.name : 'Conta';
    return `<span class="fy-badge fy-badge-ok">🏦 Conta · ${esc(name)}</span>`;
  };

  // ==================== 4. DASHBOARD BENTO ANALYTICS ====================
  window.setFernlyBarMode = function (mode) {
    window.__fmFernlyState.barMode = mode === 'surplus' ? 'surplus' : 'expenses';
    window.renderFernlyDashboardWidgets();
  };

  window.selectForecastMonthIdx = function (idx) {
    const st = getAppState();
    if (!st.forecast || !st.forecast[idx]) return;
    st.selectedMonthIdx = idx;
    document.querySelectorAll('.forecast-card').forEach((card, i) => {
      card.classList.toggle('is-selected', i === idx);
    });
    if (typeof window.renderMonthlyDetail === 'function') {
      window.renderMonthlyDetail(st.forecast[idx]);
    }
    window.renderFernlyDashboardWidgets();
  };

  window.renderFernlyDashboardWidgets = function () {
    const st = getAppState();
    const forecast = st.forecast || [];
    const accounts = st.accounts || [];
    const cards = st.cards || [];
    const fixedItems = st.fixedItems || [];

    // Atualizar badges da sidebar
    const navCards = document.getElementById('nav-cards-count');
    if (navCards) navCards.textContent = cards.length;
    const navFixed = document.getElementById('nav-fixed-count');
    if (navFixed) navFixed.textContent = fixedItems.filter(f => f.type === 'expense').length;
    const navGoals = document.getElementById('nav-goals-count');
    if (navGoals) navGoals.textContent = (st.categoryGoals || []).filter(g => g.active !== false).length;

    const totalBal = accounts.reduce((s, a) => s + (parseFloat(a.balance) || 0), 0);
    const goalBal = document.getElementById('sidebar-goal-balance');
    if (goalBal) goalBal.textContent = fmtBRL(totalBal);

    if (forecast.length === 0) return;

    const selIdx = Math.min(forecast.length - 1, Math.max(0, st.selectedMonthIdx || 0));
    const cur = forecast[selIdx];

    const totalIncomes = Number(cur.totalIncomes || 0);
    const totalFixed = (cur.fixedExpenses || []).reduce((s, e) => s + Number(e.amount || 0), 0);
    const totalCards = (cur.cardBills || []).reduce((s, c) => s + Number(c.amount || 0), 0);
    const totalVar = Number(cur.variableExpenses || 0);
    const totalExpenses = totalFixed + totalCards + totalVar;
    const netSurplus = totalIncomes - totalExpenses;
    const pctCommitted = totalIncomes > 0 ? Math.min(100, Math.round((totalExpenses / totalIncomes) * 100)) : 0;

    // 1. 4 KPIs Executivos
    const kpiBox = document.getElementById('fy-dash-kpis');
    if (kpiBox) {
      kpiBox.innerHTML = `
        <article class="fy-kpi-card fy-hero">
          <div class="fy-kpi-label">Saldo Consolidado</div>
          <div class="fy-kpi-value tabular-nums">${fmtBRL(totalBal)}</div>
          <div class="fy-kpi-sub">${accounts.length} conta(s) · Proj. ${esc(cur.label)}: ${fmtShort(cur.projectedBalance)}</div>
        </article>
        <article class="fy-kpi-card">
          <div class="fy-kpi-label">Receitas Previstas · ${esc(cur.label)}</div>
          <div class="fy-kpi-value tabular-nums" style="color: var(--fy-text);">${fmtBRL(totalIncomes)}</div>
          <div class="fy-kpi-sub">${(cur.incomes || []).length} entrada(s) recorrente(s)</div>
        </article>
        <article class="fy-kpi-card">
          <div class="fy-kpi-label">Despesas &amp; Cartões · ${esc(cur.label)}</div>
          <div class="fy-kpi-value tabular-nums" style="color: var(--fy-rose);">${fmtBRL(totalExpenses)}</div>
          <div class="fy-kpi-sub">Fixas ${fmtShort(totalFixed)} · Cartões ${fmtShort(totalCards)}</div>
        </article>
        <article class="fy-kpi-card">
          <div class="fy-kpi-label">Sobra Prevista · ${esc(cur.label)}</div>
          <div class="fy-kpi-value tabular-nums" style="color: ${netSurplus >= 0 ? 'var(--fy-text)' : 'var(--fy-rose)'};">${netSurplus >= 0 ? '+' : ''}${fmtBRL(netSurplus)}</div>
          <div class="fy-kpi-sub">${pctCommitted}% da receita comprometida</div>
        </article>
      `;
    }

    // 2. Gráfico de Pílulas Hachuradas 6M
    const pillBox = document.getElementById('fy-pill-chart-box');
    if (pillBox) {
      const mode = window.__fmFernlyState.barMode;
      const vals = forecast.map(m => {
        const exp = (m.fixedExpenses || []).reduce((s, e) => s + Number(e.amount || 0), 0)
                  + (m.cardBills || []).reduce((s, c) => s + Number(c.amount || 0), 0)
                  + Number(m.variableExpenses || 0);
        return mode === 'expenses' ? exp : Math.max(0, Number(m.netSurplus || 0));
      });
      const maxVal = Math.max(100, ...vals);

      const colsHtml = forecast.map((m, idx) => {
        const val = vals[idx];
        const rawSurplus = Number(m.netSurplus || 0);
        const hPct = Math.max(20, Math.round((val / maxVal) * 100));
        const isSel = idx === selIdx;
        const isHatched = idx >= 2 && !isSel;
        const bgStyle = isSel
          ? 'background: var(--fy-strong);'
          : (idx === 0 ? 'background: var(--fy-700);' : (idx === 1 ? 'background: var(--fy-400);' : ''));
        const shortLabel = (m.label || '').split(' ')[0].replace('/', '');
        const tipVal = mode === 'expenses' ? val : rawSurplus;

        return `
          <div class="fy-pill-col">
            ${isSel ? `<span class="fy-stem fy-badge fy-badge-neutral tabular-nums" style="font-size:0.7rem; padding:2px 6px;">${fmtShort(tipVal)}</span>` : '<span style="height:21px;"></span>'}
            <div class="fy-pill-track">
              <button type="button" class="fy-pill-bar ${isHatched ? 'fy-hatch' : ''}" style="height:${hPct}%; ${bgStyle}"
                title="${esc(m.label)}: ${fmtBRL(tipVal)}"
                onclick="selectForecastMonthIdx(${idx})"></button>
            </div>
            <span style="font-size:0.74rem; font-weight:${isSel ? '700' : '500'}; color:${isSel ? 'var(--fy-fg)' : 'var(--fy-faint)'};">${esc(shortLabel)}</span>
          </div>`;
      }).join('');

      pillBox.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
          <div>
            <h4 style="margin:0; font-size:0.95rem; font-weight:700;">Projeção Visual 6 Meses</h4>
            <div style="font-size:0.74rem; color:var(--fy-faint);">Sólido = imediato · Hachurado = projeção futura</div>
          </div>
          <div class="fy-seg-group" style="padding:2px;">
            <button type="button" class="fy-seg-btn ${mode === 'expenses' ? 'active' : ''}" style="padding:3px 10px; font-size:0.72rem;" onclick="setFernlyBarMode('expenses')">Despesas</button>
            <button type="button" class="fy-seg-btn ${mode === 'surplus' ? 'active' : ''}" style="padding:3px 10px; font-size:0.72rem;" onclick="setFernlyBarMode('surplus')">Sobra</button>
          </div>
        </div>
        <div class="fy-pill-chart-grid">${colsHtml}</div>
      `;
    }

    // 3. Gauge Semicircular 3 Arcos
    const gaugeBox = document.getElementById('fy-gauge-box');
    if (gaugeBox) {
      const paidFixed = (cur.fixedExpenses || []).filter(e => e.isEffective).reduce((s, e) => s + Number(e.amount || 0), 0);
      const pctPaid = totalIncomes > 0 ? Math.min(100, Math.round((paidFixed / totalIncomes) * 100)) : 0;
      const pctPending = Math.max(0, pctCommitted - pctPaid);
      const pctFree = Math.max(0, 100 - pctCommitted);
      const D = 'M28 112a92 92 0 0 1 184 0';

      gaugeBox.innerHTML = `
        <h4 style="margin:0; font-size:0.95rem; font-weight:700;">Comprometimento · ${esc(cur.label)}</h4>
        <div style="position:relative; width:100%; max-width:240px; margin:8px auto 0; display:grid; place-items:end;">
          <svg viewBox="0 0 240 130" style="width:100%; height:auto; overflow:visible;" aria-hidden="true">
            <defs>
              <pattern id="fy-dash-hatch" patternUnits="userSpaceOnUse" width="8" height="8">
                <rect width="8" height="8" style="fill: var(--fy-card);"></rect>
                <path d="M-2 2l4-4M0 8l8-8M6 10l4-4" style="stroke: var(--fy-hatch); stroke-width: 2;"></path>
              </pattern>
            </defs>
            <path d="${D}" pathLength="100" fill="none" stroke-width="34" stroke-linecap="round" style="stroke: var(--fy-muted);"></path>
            ${pctFree > 0 ? `<path d="${D}" pathLength="100" fill="none" stroke-width="34" stroke-linecap="round" style="stroke: url(#fy-dash-hatch); stroke-dasharray: ${pctFree} 100; stroke-dashoffset: -${pctPaid + pctPending};"></path>` : ''}
            ${pctPending > 0 ? `<path d="${D}" pathLength="100" fill="none" stroke-width="34" stroke-linecap="round" style="stroke: var(--fy-strong); stroke-dasharray: ${pctPending} 100; stroke-dashoffset: -${pctPaid};"></path>` : ''}
            ${pctPaid > 0 ? `<path d="${D}" pathLength="100" fill="none" stroke-width="34" stroke-linecap="round" style="stroke: var(--fy-700); stroke-dasharray: ${pctPaid} 100; stroke-dashoffset: 0;"></path>` : ''}
          </svg>
          <div style="position:absolute; inset:auto 0 0; text-align:center; line-height:1;">
            <div style="font-size:2.1rem; font-weight:700; letter-spacing:-0.04em; font-variant-numeric:tabular-nums;">${pctCommitted}%</div>
            <div style="font-size:0.74rem; color:var(--fy-fg-muted); margin-top:3px;">da renda comprometida</div>
          </div>
        </div>
        <div style="display:flex; flex-wrap:wrap; justify-content:center; gap:10px; margin-top:12px; font-size:0.72rem; color:var(--fy-fg-muted);">
          <span style="display:inline-flex; align-items:center; gap:4px;"><span style="width:9px;height:9px;border-radius:50%;background:var(--fy-700);"></span>Efetivado (${pctPaid}%)</span>
          <span style="display:inline-flex; align-items:center; gap:4px;"><span style="width:9px;height:9px;border-radius:50%;background:var(--fy-strong);"></span>Pendente (${pctPending}%)</span>
          <span style="display:inline-flex; align-items:center; gap:4px;"><span class="fy-sw-hatch" style="width:9px;height:9px;border-radius:50%;"></span>Folga (${pctFree}%)</span>
        </div>
      `;
    }

    // 4. Melhor Cartão Hoje
    const bestBox = document.getElementById('fy-best-card-box');
    if (bestBox) {
      if (cards.length === 0) {
        bestBox.innerHTML = `<h4 style="margin:0;font-size:0.9rem;">Melhor Cartão Hoje</h4><p style="font-size:0.8rem;color:var(--fy-fg-muted);margin:6px 0 0;">Cadastre cartões para calcular o melhor prazo.</p>`;
      } else {
        const ranked = cards.map(c => ({ card: c, ...computeCardFloatDays(c) })).sort((a, b) => b.days - a.days);
        const best = ranked[0];
        bestBox.innerHTML = `
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <span style="font-size:0.75rem; font-weight:700; color:var(--fy-text); text-transform:uppercase;">Melhor Cartão Hoje</span>
            <span class="fy-badge fy-badge-ok">${best.days}d prazo</span>
          </div>
          <div style="font-size:1.1rem; font-weight:700; margin-top:4px;">${esc(best.card.name)}</div>
          <div style="font-size:0.76rem; color:var(--fy-fg-muted); margin-top:2px;">Fecha dia ${best.card.closing_day || best.card.closingDay} · paga em <strong>${best.dueLabel}</strong></div>
        `;
      }
    }

    // 5. Card escuro .fy-swirl: Total em Cartões no Mês
    const swirlBox = document.getElementById('fy-cards-swirl-box');
    if (swirlBox) {
      swirlBox.innerHTML = `
        <div style="font-size:0.76rem; opacity:0.86;">Faturas de Cartão · ${esc(cur.label)}</div>
        <div style="font-size:1.55rem; font-weight:700; margin:4px 0; font-variant-numeric:tabular-nums;">${fmtBRL(totalCards)}</div>
        <div style="display:flex; gap:8px; margin-top:auto;">
          <button type="button" onclick="switchTabFromUi('cards')" style="flex:1; border:none; border-radius:999px; padding:7px 10px; font-size:0.76rem; font-weight:600; background:#f1f8f3; color:var(--fy-950); cursor:pointer;">Gerir Cartões</button>
          <button type="button" onclick="switchTabFromUi('new-tx')" style="border:none; border-radius:999px; padding:7px 12px; font-size:0.76rem; font-weight:600; background:var(--fy-800); color:#eef6f1; cursor:pointer;">＋</button>
        </div>
      `;
    }
  };

  // ==================== 5. NOVA ABA: CARTÕES DE CRÉDITO ====================
  window.openQuickCardLimitEdit = async function (cardId) {
    const st = getAppState();
    const card = (st.cards || []).find(c => Number(c.id) === Number(cardId));
    if (!card || !st.supabase) return;
    const currentVal = Number(card.credit_limit || 0);
    const input = prompt(`Informe o limite total de crédito (R$) para "${card.name}":`, currentVal > 0 ? String(currentVal) : '10000');
    if (input === null) return;
    const parsed = parseFloat(String(input).replace(',', '.'));
    if (isNaN(parsed) || parsed < 0) {
      alert('Informe um valor numérico válido.');
      return;
    }
    const { error } = await st.supabase.from('cards').update({ credit_limit: parsed }).eq('id', card.id);
    if (error) {
      alert('Erro ao atualizar limite: ' + error.message);
      return;
    }
    card.credit_limit = parsed;
    if (typeof window.showToast === 'function') window.showToast(`Limite de ${card.name} atualizado para ${fmtBRL(parsed)}`);
    if (typeof window.loadAllData === 'function') await window.loadAllData();
    else window.renderCardsView();
  };

  window.renderCardsView = function () {
    const root = document.getElementById('fy-cards-view-root');
    if (!root) return;
    const st = getAppState();
    const cards = st.cards || [];
    const forecast = st.forecast || [];
    const paidBills = st.paidCardBills || [];
    const accounts = st.accounts || [];
    const fs = window.__fmFernlyState;
    const mIdx = Math.min(Math.max(0, forecast.length - 1), Math.max(0, st.selectedMonthIdx || 0));
    const curMonth = forecast[mIdx] || { year: new Date().getFullYear(), month: new Date().getMonth(), label: 'Atual', cardBills: [] };

    const isBillPaid = (cardId, year, month) =>
      paidBills.some(p => Number(p.card_id || p.cardId) === Number(cardId) && Number(p.year) === Number(year) && Number(p.month) === Number(month));

    const getCardMonthBills = (monthObj, cardFilter) =>
      (monthObj.cardBills || []).filter(b => !cardFilter || Number(b.cardId) === Number(cardFilter));

    const classifyBillItem = (b) => {
      const desc = String(b.description || '');
      if (desc.includes('Assinatura Recorrente') || desc.includes('[R:')) return 'recurring';
      if ((b.installments && b.installments > 1) || /\([2-9]\d?\/\d+\)|\(\d+\/([2-9]|\d{2,})\)/.test(desc)) return 'installment';
      return 'single';
    };

    const ranked = cards.map(c => ({ card: c, ...computeCardFloatDays(c) })).sort((a, b) => b.days - a.days);
    const best = ranked[0] || null;
    const selCard = fs.selectedCardId ? cards.find(c => Number(c.id) === Number(fs.selectedCardId)) : null;

    // Faturas do mês selecionado filtradas
    let items = getCardMonthBills(curMonth, fs.selectedCardId);
    if (fs.billKind !== 'all') items = items.filter(it => classifyBillItem(it) === fs.billKind);
    if (fs.globalSearch) items = items.filter(it => cleanDesc(it.description).toLowerCase().includes(fs.globalSearch));
    items.sort((a, b) => Number(b.amount || 0) - Number(a.amount || 0));
    const totalFiltered = items.reduce((s, x) => s + Number(x.amount || 0), 0);

    // Gráfico de comprometimento futuro de parcelas (6M)
    const instTotals = forecast.map((m, idx) => {
      const sum = getCardMonthBills(m, fs.selectedCardId)
        .filter(b => classifyBillItem(b) === 'installment')
        .reduce((s, b) => s + Number(b.amount || 0), 0);
      return { m, idx, sum };
    });
    const maxInst = Math.max(100, ...instTotals.map(t => t.sum));

    const tilesHtml = cards.map((c, ci) => {
      const active = Number(fs.selectedCardId) === Number(c.id);
      const acc = accounts.find(a => Number(a.id) === Number(c.account_id || c.accountId));
      const monthSum = getCardMonthBills(curMonth, c.id).reduce((s, b) => s + Number(b.amount || 0), 0);
      const committed = forecast.reduce((tot, m) => {
        if (isBillPaid(c.id, m.year, m.month)) return tot;
        return tot + getCardMonthBills(m, c.id).reduce((s, b) => s + Number(b.amount || 0), 0);
      }, 0);
      const limit = Number(c.credit_limit || 0);
      const pct = limit > 0 ? Math.min(100, Math.round((committed / limit) * 100)) : 0;
      const barColor = pct > 80 ? 'var(--fy-rose)' : pct >= 60 ? 'var(--fy-amber)' : 'var(--fy-600)';
      const paid = isBillPaid(c.id, curMonth.year, curMonth.month);
      const isBest = best && Number(best.card.id) === Number(c.id);

      return `
        <div class="fy-credit-card-tile ${active ? 'selected' : ''}" onclick="window.__fmFernlyState.selectedCardId = ${active ? 'null' : c.id}; window.renderCardsView();">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
            <div style="display:flex; align-items:center; gap:9px; min-width:0;">
              <span class="fy-pico fy-pico-${ci % 6}"></span>
              <div style="min-width:0;">
                <div style="font-weight:700; font-size:0.94rem; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${esc(c.name)} ${isBest ? '⭐' : ''}</div>
                <div style="font-size:0.74rem; color:var(--fy-faint);">Fecha ${c.closing_day || c.closingDay} · Vence ${c.due_day || c.dueDay} · ${esc(acc ? acc.name : '—')}</div>
              </div>
            </div>
            <span class="fy-badge ${paid ? 'fy-badge-ok' : 'fy-badge-neutral'}">${paid ? 'Paga' : esc(curMonth.label)}</span>
          </div>
          <div style="display:flex; justify-content:space-between; align-items:baseline;">
            <div>
              <div style="font-size:0.72rem; color:var(--fy-faint);">Fatura ${esc(curMonth.label)}</div>
              <div style="font-size:1.15rem; font-weight:700; font-variant-numeric:tabular-nums;">${fmtBRL(monthSum)}</div>
            </div>
            <div style="text-align:right;">
              <div style="font-size:0.72rem; color:var(--fy-faint);">Limite</div>
              ${limit > 0
                ? `<div style="font-size:0.84rem; font-weight:600; color:var(--fy-text);">${fmtShort(limit)}</div>`
                : `<button type="button" class="btn-expand-bill" onclick="event.stopPropagation(); window.openQuickCardLimitEdit(${c.id});">Definir limite</button>`}
            </div>
          </div>
          ${limit > 0 ? `
            <div>
              <div class="fy-progress-track"><div class="fy-progress-fill" style="width:${pct}%; background:${barColor};"></div></div>
              <div style="display:flex; justify-content:space-between; font-size:0.72rem; color:var(--fy-faint); margin-top:3px;">
                <span>${pct}% comprometido (6M: ${fmtShort(committed)})</span>
                <span>Disp. ${fmtShort(Math.max(0, limit - committed))}</span>
              </div>
            </div>` : ''}
          <div style="display:flex; justify-content:flex-end; gap:6px; border-top:1px solid var(--fy-border); padding-top:6px;">
            <button type="button" class="btn btn-outline" style="padding:3px 10px !important; font-size:0.72rem !important;" onclick="event.stopPropagation(); window.openQuickCardLimitEdit(${c.id});">Limite</button>
            <button type="button" class="btn btn-outline" style="padding:3px 10px !important; font-size:0.72rem !important;" onclick="event.stopPropagation(); editCard(${c.id});">Editar</button>
          </div>
        </div>`;
    }).join('');

    const billsRowsHtml = items.length === 0
      ? `<tr><td colspan="5" style="text-align:center; color:var(--fy-fg-muted); padding:18px;">Nenhum lançamento encontrado nesta competência/filtro.</td></tr>`
      : items.map(it => {
          const kind = classifyBillItem(it);
          const badge = kind === 'installment'
            ? `<span class="fy-badge fy-badge-blue">Parcelado</span>`
            : kind === 'recurring'
            ? `<span class="fy-badge fy-badge-violet">Assinatura</span>`
            : `<span class="fy-badge fy-badge-neutral">Avulsa</span>`;
          const actions = it.txId
            ? `<button type="button" class="btn-edit" onclick="editTransaction(${it.txId})" title="Editar"><i data-lucide="edit-2" style="width:13px;height:13px;"></i></button>
               <button type="button" class="btn-delete" onclick="deleteTransaction(${it.txId})" title="Excluir"><i data-lucide="trash-2" style="width:13px;height:13px;"></i></button>`
            : `<span style="font-size:0.72rem; color:var(--fy-faint);">Recorrente</span>`;
          return `
            <tr>
              <td style="font-weight:600;">${esc(cleanDesc(it.description))}</td>
              <td style="color:var(--fy-fg-muted);">${esc(it.cardName || '—')}</td>
              <td>${badge}</td>
              <td style="text-align:right; font-weight:700; color:var(--fy-rose);" class="tabular-nums">-${fmtBRL(it.amount)}</td>
              <td style="text-align:right; white-space:nowrap;">${actions}</td>
            </tr>`;
        }).join('');

    const selCardBillSum = selCard ? getCardMonthBills(curMonth, selCard.id).reduce((s, b) => s + Number(b.amount || 0), 0) : 0;
    const selCardPaid = selCard ? isBillPaid(selCard.id, curMonth.year, curMonth.month) : false;

    root.innerHTML = `
      <div class="view-header">
        <div>
          <h2>Gestão de Cartões de Crédito</h2>
          <p class="subtitle">Controle centralizado de limites, melhor dia de compra, faturas e alívio de parcelas</p>
        </div>
        <div class="actions">
          <button type="button" class="btn btn-primary" onclick="switchTabFromUi('new-tx')">
            <i data-lucide="plus" style="width:15px;height:15px;"></i> Lançar no Cartão
          </button>
          <button type="button" class="btn btn-outline" onclick="switchTabFromUi('admin'); setTimeout(()=>{ const b=document.querySelector('.admin-tab-btn[data-admin-tab=\\'admin-cards\\']'); if(b) b.click(); }, 50);">
            <i data-lucide="settings" style="width:15px;height:15px;"></i> Cadastrar Cartão
          </button>
        </div>
      </div>

      ${best ? `
        <div class="fy-kpi-card fy-hero" style="margin-bottom:var(--fy-gap); flex-direction:row; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
          <div>
            <span class="fy-badge" style="background:rgb(255 255 255 / .18); color:#f1f8f3;">⭐ Melhor Cartão para Comprar Hoje · ${best.days} dias sem juros</span>
            <div style="font-size:1.35rem; font-weight:700; margin-top:4px;">${esc(best.card.name)}</div>
            <div style="font-size:0.82rem; color:#b9e6cb;">Fecha dia ${best.card.closing_day || best.card.closingDay} · pagamento só em <strong>${best.dueLabel}</strong>${ranked[1] ? ` · 2ª opção: ${esc(ranked[1].card.name)} (${ranked[1].days}d)` : ''}</div>
          </div>
          <button type="button" class="btn-outline" style="background:#f1f8f3 !important; color:var(--fy-950) !important; border:none !important; font-weight:700 !important;" onclick="window.__fmFernlyState.selectedCardId=null; window.renderCardsView();">Ver Todos (${cards.length})</button>
        </div>` : ''}

      <div class="fy-cards-grid">${tilesHtml || '<p style="color:var(--fy-fg-muted);">Nenhum cartão cadastrado.</p>'}</div>

      <div class="fy-two-col">
        <section class="fy-widget-card">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; padding-bottom:10px; border-bottom:1px solid var(--fy-border);">
            <h3 style="margin:0; font-size:1rem;">Faturas por Competência <span style="color:var(--fy-text);">· ${esc(selCard ? selCard.name : 'Todos os Cartões')}</span></h3>
            ${selCard ? (selCardPaid
              ? `<span class="fy-badge fy-badge-ok">✓ Fatura ${esc(curMonth.label)} Paga</span>`
              : `<button type="button" class="btn btn-primary" style="padding:5px 14px !important; font-size:0.78rem !important;" onclick="payCardBill(${selCard.id}, ${curMonth.year}, ${curMonth.month}, ${selCardBillSum})">Efetivar Fatura (${fmtBRL(selCardBillSum)})</button>`)
              : `<span style="font-size:0.75rem; color:var(--fy-faint);">Clique em um cartão acima para pagar</span>`}
          </div>

          <div style="display:flex; gap:6px; overflow-x:auto; padding:10px 0; border-bottom:1px solid var(--fy-border);">
            ${forecast.map((m, i) => {
              const s = getCardMonthBills(m, fs.selectedCardId).reduce((acc, b) => acc + Number(b.amount || 0), 0);
              const on = i === mIdx;
              const p = selCard ? isBillPaid(selCard.id, m.year, m.month) : false;
              return `<button type="button" onclick="window.selectForecastMonthIdx(${i}); window.renderCardsView();"
                style="flex:0 0 auto; border-radius:12px; padding:6px 11px; border:1.5px solid ${on ? 'var(--fy-600)' : 'var(--fy-border)'}; background:${on ? 'var(--fy-soft)' : 'var(--fy-muted)'}; cursor:pointer; text-align:left; color:var(--fy-fg);">
                <div style="font-size:0.78rem; font-weight:700;">${esc(m.label)} ${p ? '✓' : ''}</div>
                <div style="font-size:0.74rem; color:var(--fy-fg-muted);" class="tabular-nums">${fmtShort(s)}</div>
              </button>`;
            }).join('')}
          </div>

          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; padding:10px 0;">
            <div class="fy-seg-group" style="padding:2px;">
              ${[
                { id: 'all', label: 'Tudo' },
                { id: 'installment', label: 'Parcelamentos' },
                { id: 'recurring', label: 'Assinaturas' },
                { id: 'single', label: 'Avulsas' }
              ].map(k => `<button type="button" class="fy-seg-btn ${fs.billKind === k.id ? 'active' : ''}" onclick="window.__fmFernlyState.billKind='${k.id}'; window.renderCardsView();">${k.label}</button>`).join('')}
            </div>
            <strong style="font-size:0.86rem;" class="tabular-nums">Total: ${fmtBRL(totalFiltered)}</strong>
          </div>

          <div class="table-responsive">
            <table>
              <thead>
                <tr>
                  <th>Lançamento</th>
                  <th>Cartão</th>
                  <th>Modalidade</th>
                  <th style="text-align:right;">Valor</th>
                  <th style="text-align:right;">Ações</th>
                </tr>
              </thead>
              <tbody>${billsRowsHtml}</tbody>
            </table>
          </div>
        </section>

        <section class="fy-widget-card">
          <h3 style="margin:0; font-size:1rem;">Comprometimento Futuro · Parcelas</h3>
          <p style="margin:2px 0 0; font-size:0.78rem; color:var(--fy-fg-muted);">Evolução mensal apenas de compras parceladas</p>
          <div class="fy-pill-chart-grid" style="min-height:190px;">
            ${instTotals.map((t, i) => {
              const hPct = Math.max(18, Math.round((t.sum / maxInst) * 100));
              const isSel = i === mIdx;
              const shortLbl = (t.m.label || '').split(' ')[0];
              return `
                <div class="fy-pill-col">
                  <span style="font-size:0.72rem; font-weight:600; color:${isSel ? 'var(--fy-fg)' : 'var(--fy-faint)'};" class="tabular-nums">${(t.sum / 1000).toFixed(1).replace('.', ',')}k</span>
                  <div class="fy-pill-track">
                    <button type="button" class="fy-pill-bar ${isSel ? '' : (i === 0 ? '' : 'fy-hatch')}" style="height:${hPct}%; ${isSel ? 'background:var(--fy-strong);' : (i === 0 ? 'background:var(--fy-700);' : '')}"
                      onclick="window.selectForecastMonthIdx(${i}); window.renderCardsView();"></button>
                  </div>
                  <span style="font-size:0.74rem; font-weight:${isSel ? '700' : '500'}; color:${isSel ? 'var(--fy-fg)' : 'var(--fy-faint)'};">${esc(shortLbl)}</span>
                </div>`;
            }).join('')}
          </div>
          ${instTotals.length >= 2 ? `
            <div style="border-top:1px solid var(--fy-border); margin-top:12px; padding-top:10px; display:flex; flex-direction:column; gap:4px; font-size:0.8rem;">
              <div style="display:flex; justify-content:space-between;"><span style="color:var(--fy-fg-muted);">Mês atual (${esc(instTotals[0].m.label)})</span><strong class="tabular-nums">${fmtBRL(instTotals[0].sum)}</strong></div>
              <div style="display:flex; justify-content:space-between;"><span style="color:var(--fy-fg-muted);">Final (${esc(instTotals[instTotals.length - 1].m.label)})</span><strong class="tabular-nums">${fmtBRL(instTotals[instTotals.length - 1].sum)}</strong></div>
              <div style="display:flex; justify-content:space-between;"><span style="color:var(--fy-fg-muted);">Alívio previsto</span><strong class="tabular-nums" style="color:var(--fy-text);">-${fmtBRL(Math.max(0, instTotals[0].sum - instTotals[instTotals.length - 1].sum))}/mês</strong></div>
            </div>` : ''}
        </section>
      </div>
    `;
    safeIcons();
  };

  // ==================== 6. NOVA ABA: DESPESAS FIXAS ====================
  window.renderFixedView = function () {
    const root = document.getElementById('fy-fixed-view-root');
    if (!root) return;
    const st = getAppState();
    const fixed = (st.fixedItems || []).filter(f => f.type === 'expense');
    const fs = window.__fmFernlyState;
    const now = new Date();
    const refYear = now.getFullYear();
    const refMonth = now.getMonth();

    const totalAcc = fixed.filter(f => !(f.card_id || f.cardId)).reduce((s, f) => s + Number(f.amount || 0), 0);
    const totalCard = fixed.filter(f => Boolean(f.card_id || f.cardId)).reduce((s, f) => s + Number(f.amount || 0), 0);
    const limitedItems = fixed.filter(f => f.recurrence_mode === 'limited' && Number(f.duration_months) > 0);
    const limitedRelief = limitedItems.reduce((s, f) => s + Number(f.amount || 0), 0);

    let list = fixed.slice();
    if (fs.fixedFilter === 'account') list = list.filter(f => !(f.card_id || f.cardId));
    if (fs.fixedFilter === 'card') list = list.filter(f => Boolean(f.card_id || f.cardId));
    if (fs.fixedFilter === 'limited') list = list.filter(f => f.recurrence_mode === 'limited' && Number(f.duration_months) > 0);
    if (fs.globalSearch) {
      list = list.filter(f => String(f.description || '').toLowerCase().includes(fs.globalSearch));
    }

    const rowsHtml = list.length === 0
      ? `<tr><td colspan="7" style="text-align:center; padding:20px; color:var(--fy-fg-muted);">Nenhuma despesa fixa encontrada com este filtro.</td></tr>`
      : list.map(f => {
          const cat = (st.categories || []).find(c => Number(c.id) === Number(f.category_id || f.categoryId));
          const isCard = Boolean(f.card_id || f.cardId);
          const durInfo = window.getFixedDurationInfo(f, refYear, refMonth);
          const matchingTx = (st.transactions || []).find(t => {
            if (!t.description || !String(t.description).includes(`[R:${f.id}]`)) return false;
            const d = new Date(t.date + 'T12:00:00');
            return d.getFullYear() === refYear && d.getMonth() === refMonth;
          });
          const isEff = matchingTx && matchingTx.is_effective !== false;

          let actionHtml = '';
          if (isCard) {
            actionHtml = `<span class="fy-badge fy-badge-violet" title="Debitada na fatura do cartão">Fatura</span>`;
          } else if (isEff) {
            actionHtml = `<span class="fy-eff-done-icon" title="Efetivado neste mês" aria-label="Efetivado"><i data-lucide="check-circle-2" style="width:15px;height:15px;"></i></span>`;
          } else if (matchingTx) {
            actionHtml = `<button type="button" class="btn-reconcile-icon" onclick="reconcileTransaction(${matchingTx.id})" title="Efetivar lançamento e atualizar saldo" aria-label="Efetivar lançamento"><i data-lucide="check-circle-2" style="width:15px;height:15px;"></i></button>`;
          } else {
            actionHtml = `<button type="button" class="btn-reconcile-icon" onclick="reconcileRecurrence(${f.id}, ${refYear}, ${refMonth})" title="Efetivar recorrência e atualizar saldo" aria-label="Efetivar recorrência"><i data-lucide="check-circle-2" style="width:15px;height:15px;"></i></button>`;
          }

          return `
            <tr>
              <td style="text-align:center;">
                <input type="checkbox" class="fixed-select-row" data-scope="view" value="${f.id}" onchange="updateBulkFixedToolbar('view')" aria-label="Selecionar ${esc(f.description)}" style="cursor:pointer; width:15px; height:15px;">
              </td>
              <td>
                <div style="font-weight:700;">${esc(f.description)}</div>
                <div style="font-size:0.74rem; color:var(--fy-faint);">${esc(cat ? cat.name : 'Sem categoria')}</div>
              </td>
              <td style="text-align:center;" class="tabular-nums">Dia ${String(f.day_of_month || f.dayOfMonth || 1).padStart(2, '0')}</td>
              <td>${window.getFixedSourceBadgeHtml(f)}</td>
              <td>${durInfo.badgeHtml}</td>
              <td style="text-align:right; font-weight:700;" class="tabular-nums">${fmtBRL(f.amount)}</td>
              <td style="text-align:center; white-space:nowrap;">
                <div class="fy-row-actions">
                  ${actionHtml}
                  <button type="button" class="btn-edit" onclick="editFixed(${f.id})" title="Editar fixa" aria-label="Editar fixa"><i data-lucide="edit-2" style="width:14px;height:14px;"></i></button>
                  <button type="button" class="btn-delete" onclick="deleteFixed(${f.id})" title="Excluir fixa" aria-label="Excluir fixa"><i data-lucide="trash-2" style="width:14px;height:14px;"></i></button>
                </div>
              </td>
            </tr>`;
        }).join('');

    const subtotal = list.reduce((s, f) => s + Number(f.amount || 0), 0);

    root.innerHTML = `
      <div class="view-header">
        <div>
          <h2>Despesas Fixas &amp; Recorrências</h2>
          <p class="subtitle">Modalidade explícita (<strong>Conta vs. Cartão</strong>) e controle de <strong>Vigência / Tempo Restante</strong></p>
        </div>
        <div class="actions">
          <button type="button" class="btn btn-primary" onclick="clearFixedForm && clearFixedForm(); switchTabFromUi('admin'); setTimeout(()=>{ const b=document.querySelector('.admin-tab-btn[data-admin-tab=\\'admin-fixed\\']'); if(b) b.click(); }, 50);">
            <i data-lucide="plus" style="width:15px;height:15px;"></i> Nova Despesa Fixa
          </button>
        </div>
      </div>

      <div class="fy-kpi-grid" style="grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));">
        <div class="fy-kpi-card fy-hero">
          <div class="fy-kpi-label">🏦 Fixo Mensal em Conta</div>
          <div class="fy-kpi-value tabular-nums">${fmtBRL(totalAcc)}</div>
          <div class="fy-kpi-sub">${fixed.filter(f => !(f.card_id || f.cardId)).length} compromissos debitados</div>
        </div>
        <div class="fy-kpi-card">
          <div class="fy-kpi-label">💳 Fixo Mensal em Cartão</div>
          <div class="fy-kpi-value tabular-nums" style="color:var(--fy-violet);">${fmtBRL(totalCard)}</div>
          <div class="fy-kpi-sub">${fixed.filter(f => Boolean(f.card_id || f.cardId)).length} assinaturas recorrentes</div>
        </div>
        <div class="fy-kpi-card">
          <div class="fy-kpi-label">⏱️ Com Prazo Determinado</div>
          <div class="fy-kpi-value tabular-nums" style="color:var(--fy-text);">${limitedItems.length} itens</div>
          <div class="fy-kpi-sub">${limitedItems.length > 0 ? `Liberam ${fmtBRL(limitedRelief)}/mês ao encerrar` : 'Edite uma fixa para definir prazo'}</div>
        </div>
      </div>

      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:10px;">
        <div class="fy-seg-group">
          <button type="button" class="fy-seg-btn ${fs.fixedFilter === 'all' ? 'active' : ''}" onclick="window.__fmFernlyState.fixedFilter='all'; window.renderFixedView();">Todas (${fixed.length})</button>
          <button type="button" class="fy-seg-btn ${fs.fixedFilter === 'account' ? 'active' : ''}" onclick="window.__fmFernlyState.fixedFilter='account'; window.renderFixedView();">🏦 Somente Conta</button>
          <button type="button" class="fy-seg-btn ${fs.fixedFilter === 'card' ? 'active' : ''}" onclick="window.__fmFernlyState.fixedFilter='card'; window.renderFixedView();">💳 Somente Cartão</button>
          <button type="button" class="fy-seg-btn ${fs.fixedFilter === 'limited' ? 'active' : ''}" onclick="window.__fmFernlyState.fixedFilter='limited'; window.renderFixedView();">⏱️ Com Prazo Final</button>
        </div>
        <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
          <span id="view-fixed-selected-count" class="fy-selected-count hide">0 selecionada(s)</span>
          <button type="button" id="btn-bulk-delete-fixed-view" class="btn-danger-compact hide" onclick="bulkDeleteFixedItems('view')" title="Excluir contas fixas selecionadas">
            <i data-lucide="trash-2" style="width:13px;height:13px;"></i> Excluir Selecionadas
          </button>
          <span style="font-size:0.84rem; font-weight:700;" class="tabular-nums">Subtotal filtrado: ${fmtBRL(subtotal)}/mês</span>
        </div>
      </div>

      <div class="recent-transactions-card glass">
        <div class="table-responsive">
          <table>
            <thead>
              <tr>
                <th style="width:34px; text-align:center;"><input type="checkbox" id="view-fixed-select-all" onclick="toggleSelectAllFixed('view', this)" aria-label="Selecionar todas as despesas fixas" style="cursor:pointer; width:15px; height:15px;"></th>
                <th>Descrição</th>
                <th style="text-align:center;">Dia</th>
                <th>Modalidade / Origem</th>
                <th>Vigência / Recorrência</th>
                <th style="text-align:right;">Valor</th>
                <th style="text-align:center;">Ações</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>
    `;
    safeIcons();
  };

  // ==================== 7. NOVA ABA: CALENDÁRIO FINANCEIRO ====================
  window.renderCalendarView = function () {
    const root = document.getElementById('fy-calendar-view-root');
    if (!root) return;
    const st = getAppState();
    const forecast = st.forecast || [];
    if (forecast.length === 0) {
      root.innerHTML = `<div class="fy-widget-card"><p style="color:var(--fy-fg-muted);">Carregando calendário financeiro...</p></div>`;
      return;
    }
    const fs = window.__fmFernlyState;
    const mIdx = Math.min(forecast.length - 1, Math.max(0, fs.calMonthIdx || 0));
    const m = forecast[mIdx];
    const daysInMonth = new Date(m.year, m.month + 1, 0).getDate();
    const firstDow = new Date(m.year, m.month, 1).getDay();
    const totalCells = Math.ceil((firstDow + daysInMonth) / 7) * 7;
    const now = new Date();
    const selectedDay = Math.min(daysInMonth, Math.max(1, fs.calDay || 1));

    const eventsByDay = {};
    const pushEv = (day, title, kind, amt) => {
      const d = Math.min(daysInMonth, Math.max(1, parseInt(day, 10) || 1));
      if (!eventsByDay[d]) eventsByDay[d] = [];
      eventsByDay[d].push({ title, kind, amt });
    };

    const dismissedCal = Array.isArray(st.dismissedRecurrences) ? st.dismissedRecurrences : [];
    (st.fixedItems || []).forEach(f => {
      const isDismissed = dismissedCal.some(d =>
        Number(d.fixed_item_id) === Number(f.id) &&
        Number(d.year) === Number(m.year) &&
        Number(d.month) === Number(m.month)
      );
      if (isDismissed) return;
      const dur = window.getFixedDurationInfo(f, m.year, m.month);
      if (!dur.isActive) return;
      if (f.type === 'income') pushEv(f.day_of_month || f.dayOfMonth, f.description, 'income', f.amount);
      else if (!(f.card_id || f.cardId)) pushEv(f.day_of_month || f.dayOfMonth, f.description, 'bill', f.amount);
    });

    (st.cards || []).forEach(c => {
      pushEv(c.closing_day || c.closingDay, `Fecha ${c.name}`, 'close', null);
      const sum = (m.cardBills || []).filter(b => Number(b.cardId) === Number(c.id)).reduce((s, b) => s + Number(b.amount || 0), 0);
      pushEv(c.due_day || c.dueDay, `Vence ${c.name}`, 'card', sum);
    });

    const dowNames = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
    const cellsHtml = Array.from({ length: totalCells }, (_, i) => {
      const dayNum = i - firstDow + 1;
      if (dayNum < 1 || dayNum > daysInMonth) return `<div style="opacity:0.25;"></div>`;
      const evs = eventsByDay[dayNum] || [];
      const isToday = m.year === now.getFullYear() && m.month === now.getMonth() && dayNum === now.getDate();
      const isSel = dayNum === selectedDay;
      return `
        <button type="button" class="fy-cal-day ${isToday ? 'today' : ''} ${isSel ? 'selected' : ''}" onclick="window.__fmFernlyState.calDay=${dayNum}; window.renderCalendarView();">
          <span class="fy-cal-num tabular-nums">${dayNum}</span>
          <div class="fy-cal-dot-row">
            ${evs.slice(0, 4).map(e => `<span style="width:6px;height:6px;border-radius:50%;background:${e.kind === 'income' ? 'var(--fy-600)' : (e.kind === 'card' ? 'var(--fy-violet)' : (e.kind === 'close' ? 'var(--fy-amber)' : 'var(--fy-rose)'))};"></span>`).join('')}
          </div>
          ${evs.slice(0, 2).map(e => `<span class="fy-cal-chip ${e.kind}">${esc(e.title)}</span>`).join('')}
          ${evs.length > 2 ? `<span style="font-size:0.65rem;color:var(--fy-faint);">+${evs.length - 2}</span>` : ''}
        </button>`;
    }).join('');

    const agenda = eventsByDay[selectedDay] || [];

    root.innerHTML = `
      <div class="view-header">
        <div>
          <h2>Calendário Financeiro</h2>
          <p class="subtitle">Vencimentos de contas fixas, fechamentos e faturas por dia do mês</p>
        </div>
        <div class="actions" style="align-items:center;">
          <button type="button" class="btn btn-outline" style="padding:6px 12px !important;" onclick="window.__fmFernlyState.calMonthIdx=Math.max(0,${mIdx - 1}); window.__fmFernlyState.calDay=1; window.renderCalendarView();">‹</button>
          <strong style="min-width:90px; text-align:center;">${esc(m.label.toUpperCase())}</strong>
          <button type="button" class="btn btn-outline" style="padding:6px 12px !important;" onclick="window.__fmFernlyState.calMonthIdx=Math.min(${forecast.length - 1},${mIdx + 1}); window.__fmFernlyState.calDay=1; window.renderCalendarView();">›</button>
        </div>
      </div>

      <div class="fy-two-col">
        <section class="fy-widget-card">
          <div class="fy-cal-grid" style="margin-bottom:6px;">
            ${dowNames.map(d => `<div style="text-align:center; font-size:0.72rem; font-weight:700; color:var(--fy-faint); text-transform:uppercase;">${d}</div>`).join('')}
          </div>
          <div class="fy-cal-grid">${cellsHtml}</div>
          <div style="display:flex; flex-wrap:wrap; gap:12px; margin-top:12px; font-size:0.74rem; color:var(--fy-fg-muted);">
            <span>🔴 Conta fixa</span>
            <span>🟣 Vencimento cartão</span>
            <span>🟠 Fechamento cartão</span>
            <span>🟢 Receita</span>
          </div>
        </section>

        <section class="fy-widget-card">
          <div style="font-size:0.75rem; font-weight:700; color:var(--fy-text); text-transform:uppercase;">Dia ${String(selectedDay).padStart(2, '0')} · ${esc(m.label)}</div>
          <h3 style="margin:2px 0 10px; font-size:1.1rem;">Agenda do Dia</h3>
          ${agenda.length === 0
            ? `<p style="font-size:0.84rem; color:var(--fy-fg-muted);">Nenhum vencimento ou receita nesta data.</p>`
            : `<div style="display:flex; flex-direction:column; gap:8px;">
                ${agenda.map(e => `
                  <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:9px 12px; border-radius:12px; background:var(--fy-muted); border-left:4px solid ${e.kind === 'income' ? 'var(--fy-600)' : (e.kind === 'card' ? 'var(--fy-violet)' : (e.kind === 'close' ? 'var(--fy-amber)' : 'var(--fy-rose)'))};">
                    <span style="font-size:0.85rem; font-weight:600;">${esc(e.title)}</span>
                    <span class="tabular-nums" style="font-size:0.84rem; font-weight:700;">${e.amt != null ? fmtBRL(e.amt) : 'Ciclo'}</span>
                  </div>`).join('')}
              </div>`}
        </section>
      </div>
    `;
  };

  // ==================== 7B. NOVA ABA: METAS DE GASTOS POR CATEGORIA ====================
  function computeCategorySpendingForMonth(monthData) {
    const st = getAppState();
    const sumsByCat = {};
    const itemsByCat = {};

    const addItem = (catId, description, amount, source) => {
      const cId = Number(catId);
      const amt = Math.abs(parseFloat(amount || 0));
      if (!cId || !amt || isNaN(amt)) return;
      sumsByCat[cId] = (sumsByCat[cId] || 0) + amt;
      if (!itemsByCat[cId]) itemsByCat[cId] = [];
      itemsByCat[cId].push({ description: cleanDesc(description || 'Despesa'), amount: amt, source });
    };

    if (!monthData) return { sumsByCat, itemsByCat };

    // A) Despesas fixas em conta (já respeitam vigência e dismissed_recurrences)
    (monthData.fixedExpenses || []).forEach(e => {
      const dbFixed = (st.fixedItems || []).find(f => Number(f.id) === Number(e.id));
      if (!dbFixed || (dbFixed.type && dbFixed.type !== 'expense')) return;
      const catId = dbFixed.category_id || dbFixed.categoryId;
      if (!catId) return;
      const matchingTx = (st.transactions || []).find(t => {
        if (!t.description || !String(t.description).includes(`[R:${e.id}]`)) return false;
        const d = new Date(t.date + 'T12:00:00');
        return d.getFullYear() === monthData.year && d.getMonth() === monthData.month;
      });
      const amt = matchingTx ? Math.abs(parseFloat(matchingTx.amount)) : Math.abs(parseFloat(e.amount));
      const isPaid = matchingTx ? (matchingTx.is_effective !== false) : (e.isEffective === true);
      addItem(catId, dbFixed.description || e.description, amt, isPaid ? 'Fixa Paga' : 'Fixa Prevista');
    });

    // B) Faturas de cartão do mês
    (monthData.cardBills || []).forEach(b => {
      const tx = b.txId ? (st.transactions || []).find(t => Number(t.id) === Number(b.txId)) : null;
      if (tx && tx.type === 'income') return;
      const catId = tx ? (tx.category_id || tx.categoryId) : null;
      if (catId) {
        addItem(catId, (tx && tx.description) || b.description, b.amount, 'Cartão');
      }
    });

    // C) Despesas variáveis em conta (excluindo recorrências [R:ID], receitas e transferências)
    (st.transactions || []).forEach(t => {
      const catId = t.category_id || t.categoryId;
      const isAccount = t.payment_method === 'account' || t.paymentMethod === 'account';
      if (!isAccount || !catId) return;
      if (t.description && String(t.description).includes('[R:')) return;
      const cat = (st.categories || []).find(c => Number(c.id) === Number(catId));
      const finalType = typeof window.resolveTransactionType === 'function' ? window.resolveTransactionType(t, cat) : (t.type || 'expense');
      if (finalType !== 'expense') return;
      const d = new Date(t.date + 'T12:00:00');
      if (d.getFullYear() === monthData.year && d.getMonth() === monthData.month) {
        addItem(catId, t.description, t.amount, 'Conta');
      }
    });

    Object.values(itemsByCat).forEach(arr => arr.sort((a, b) => b.amount - a.amount));
    return { sumsByCat, itemsByCat };
  }

  let isSavingGoal = false;
  window.saveCategoryGoal = async function (event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (isSavingGoal) return false;
    const st = getAppState();
    if (!st.supabase) {
      alert('Conexão com o banco não inicializada. Recarregue a página e tente novamente.');
      return false;
    }

    const idEl = document.getElementById('goal-id');
    const catEl = document.getElementById('goal-category');
    const limitEl = document.getElementById('goal-limit');
    const alertEl = document.getElementById('goal-alert');
    const notesEl = document.getElementById('goal-notes');
    const submitBtn = document.getElementById('goal-submit-btn');

    const editId = idEl && idEl.value ? parseInt(idEl.value, 10) : null;
    const categoryId = catEl && catEl.value ? parseInt(catEl.value, 10) : null;
    const monthlyLimit = limitEl ? parseFloat(String(limitEl.value).replace(',', '.')) : NaN;
    const alertThreshold = alertEl ? Math.min(100, Math.max(20, parseInt(alertEl.value || '80', 10) || 80)) : 80;
    const notes = notesEl ? String(notesEl.value || '').trim() : '';

    if (!categoryId) {
      alert('Selecione uma categoria para definir a meta.');
      return false;
    }
    if (isNaN(monthlyLimit) || monthlyLimit <= 0) {
      alert('Informe um teto mensal válido maior que zero.');
      return false;
    }

    const existingForCat = !editId
      ? (st.categoryGoals || []).find(g => Number(g.category_id) === Number(categoryId))
      : null;
    const targetId = editId || (existingForCat ? Number(existingForCat.id) : null);

    const payload = {
      category_id: categoryId,
      monthly_limit: Number(monthlyLimit.toFixed(2)),
      alert_threshold: alertThreshold,
      notes,
      active: true
    };

    isSavingGoal = true;
    const prevLabel = submitBtn ? submitBtn.textContent : '';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Salvando...';
    }

    if (typeof window.beginMutation === 'function') window.beginMutation();
    try {
      let savedRow = null;
      if (targetId) {
        const { data, error } = await st.supabase.from('category_goals').update(payload).eq('id', targetId);
        if (error) throw error;
        savedRow = Array.isArray(data) && data[0] ? data[0] : { id: targetId, ...payload };
      } else {
        const { data, error } = await st.supabase.from('category_goals').insert([payload]).select();
        if (error) throw error;
        savedRow = Array.isArray(data) && data[0] ? data[0] : null;
      }

      if (!Array.isArray(st.categoryGoals)) st.categoryGoals = [];
      if (savedRow) {
        const idx = st.categoryGoals.findIndex(g => Number(g.id) === Number(savedRow.id));
        if (idx >= 0) st.categoryGoals[idx] = savedRow;
        else st.categoryGoals.push(savedRow);
      }
      if (typeof window.saveLocalSnapshot === 'function') window.saveLocalSnapshot();

      window.__fmFernlyState.editingGoalId = null;
      if (typeof window.loadAllData === 'function') await window.loadAllData();
      window.renderGoalsView();
      if (typeof window.showToast === 'function') {
        window.showToast(targetId ? 'Meta atualizada com sucesso!' : 'Nova meta criada com sucesso!', 2800, true);
      }
    } catch (err) {
      alert('Erro ao salvar meta: ' + (err && err.message ? err.message : String(err)));
    } finally {
      isSavingGoal = false;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = prevLabel || 'Salvar Meta';
      }
      if (typeof window.endMutation === 'function') window.endMutation();
    }
    return false;
  };

  window.editCategoryGoal = function (goalId) {
    window.__fmFernlyState.editingGoalId = Number(goalId);
    window.renderGoalsView();
    const card = document.querySelector('.fy-goal-form-card');
    if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const limitInput = document.getElementById('goal-limit');
    if (limitInput) { limitInput.focus(); limitInput.select(); }
  };

  window.cancelGoalEdit = function () {
    window.__fmFernlyState.editingGoalId = null;
    window.renderGoalsView();
  };

  window.quickPrefillGoalCategory = function (catId, suggestedAmount) {
    window.__fmFernlyState.editingGoalId = null;
    window.renderGoalsView();
    const catEl = document.getElementById('goal-category');
    const limitEl = document.getElementById('goal-limit');
    if (catEl) catEl.value = String(catId);
    if (limitEl) {
      const rounded = Math.max(50, Math.ceil((Number(suggestedAmount) || 0) / 50) * 50);
      limitEl.value = String(rounded);
      limitEl.focus();
      limitEl.select();
    }
    const card = document.querySelector('.fy-goal-form-card');
    if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  window.deleteCategoryGoal = async function (goalId) {
    const st = getAppState();
    const g = (st.categoryGoals || []).find(x => Number(x.id) === Number(goalId));
    const cat = g ? (st.categories || []).find(c => Number(c.id) === Number(g.category_id)) : null;
    const label = cat ? cat.name : 'esta categoria';
    if (!confirm(`Excluir a meta mensal da categoria "${label}"?`)) return;

    if (typeof window.beginMutation === 'function') window.beginMutation();
    try {
      const { error } = await st.supabase.from('category_goals').delete().eq('id', Number(goalId));
      if (error) throw error;
      st.categoryGoals = (st.categoryGoals || []).filter(x => Number(x.id) !== Number(goalId));
      if (Number(window.__fmFernlyState.editingGoalId) === Number(goalId)) {
        window.__fmFernlyState.editingGoalId = null;
      }
      if (typeof window.loadAllData === 'function') await window.loadAllData();
      window.renderGoalsView();
      if (typeof window.showToast === 'function') window.showToast('Meta excluída com sucesso!', 2500, true);
    } catch (err) {
      alert('Erro ao excluir meta: ' + err.message);
    } finally {
      if (typeof window.endMutation === 'function') window.endMutation();
    }
  };

  window.toggleGoalItemsDrawer = function (catId) {
    const set = window.__fmFernlyState.expandedGoalCatIds;
    const key = Number(catId);
    if (set.has(key)) set.delete(key);
    else set.add(key);
    window.renderGoalsView();
  };

  window.renderGoalsView = function () {
    const root = document.getElementById('fy-goals-view-root');
    if (!root) return;
    const st = getAppState();
    const fs = window.__fmFernlyState;
    const goals = (st.categoryGoals || []).filter(g => g.active !== false);
    const categories = st.categories || [];
    const forecast = st.forecast || [];

    const navGoals = document.getElementById('nav-goals-count');
    if (navGoals) navGoals.textContent = goals.length;

    const mIdx = forecast.length > 0 ? Math.min(forecast.length - 1, Math.max(0, fs.goalsMonthIdx || 0)) : 0;
    const curMonth = forecast[mIdx] || { year: new Date().getFullYear(), month: new Date().getMonth(), label: 'Mês Atual', fixedExpenses: [], cardBills: [] };
    const { sumsByCat, itemsByCat } = computeCategorySpendingForMonth(curMonth);

    const now = new Date();
    const isCurrentMonth = curMonth.year === now.getFullYear() && curMonth.month === now.getMonth();
    const daysInMonth = new Date(curMonth.year, curMonth.month + 1, 0).getDate();
    const remainingDays = isCurrentMonth ? Math.max(1, daysInMonth - now.getDate() + 1) : daysInMonth;

    // Enriquecer cada meta com gastos e status
    const enriched = goals.map(g => {
      const cat = categories.find(c => Number(c.id) === Number(g.category_id));
      const limit = Number(g.monthly_limit || 0);
      const threshold = Math.min(100, Math.max(20, Number(g.alert_threshold || 80)));
      const spent = Number(sumsByCat[Number(g.category_id)] || 0);
      const pct = limit > 0 ? (spent / limit) * 100 : 0;
      const diff = limit - spent;
      let status = 'ok';
      if (pct >= 100) status = 'over';
      else if (pct >= threshold) status = 'warn';
      const items = itemsByCat[Number(g.category_id)] || [];
      return { goal: g, cat, limit, threshold, spent, pct, diff, status, items };
    });

    enriched.sort((a, b) => b.pct - a.pct);

    const totalBudget = enriched.reduce((s, x) => s + x.limit, 0);
    const totalSpent = enriched.reduce((s, x) => s + x.spent, 0);
    const totalDiff = totalBudget - totalSpent;
    const totalPct = totalBudget > 0 ? Math.round((totalSpent / totalBudget) * 100) : 0;
    const countOk = enriched.filter(x => x.status === 'ok').length;
    const countWarn = enriched.filter(x => x.status === 'warn').length;
    const countOver = enriched.filter(x => x.status === 'over').length;

    let visible = enriched.slice();
    if (fs.goalsFilter !== 'all') visible = visible.filter(x => x.status === fs.goalsFilter);
    if (fs.globalSearch) {
      visible = visible.filter(x =>
        (x.cat ? x.cat.name : '').toLowerCase().includes(fs.globalSearch) ||
        String(x.goal.notes || '').toLowerCase().includes(fs.globalSearch)
      );
    }

    const editingGoal = fs.editingGoalId ? goals.find(g => Number(g.id) === Number(fs.editingGoalId)) : null;

    const monthPillsHtml = forecast.map((m, i) => `
      <button type="button" class="fy-seg-btn ${i === mIdx ? 'active' : ''}" onclick="window.__fmFernlyState.goalsMonthIdx=${i}; window.renderGoalsView();">${esc(m.label.toUpperCase())}</button>
    `).join('');

    const catOptionsHtml = categories.map(c => {
      const sel = editingGoal && Number(editingGoal.category_id) === Number(c.id) ? 'selected' : '';
      return `<option value="${c.id}" ${sel}>${esc(c.name)}</option>`;
    }).join('');

    const cardsHtml = visible.length === 0
      ? `<div class="fy-widget-card" style="grid-column: 1 / -1; text-align:center; padding:26px; color:var(--fy-fg-muted);">
           ${goals.length === 0
             ? 'Nenhuma meta cadastrada ainda. Escolha uma categoria acima e defina seu teto mensal.'
             : 'Nenhuma meta corresponde ao filtro selecionado.'}
         </div>`
      : visible.map(x => {
          const catName = x.cat ? x.cat.name : 'Categoria removida';
          const catIcon = (x.cat && x.cat.icon) || 'tag';
          const barW = Math.min(100, Math.max(0, x.pct));
          const barColor = x.status === 'over'
            ? 'var(--fy-rose)'
            : (x.status === 'warn' ? 'var(--fy-amber)' : 'var(--fy-700)');
          const badgeHtml = x.status === 'over'
            ? '<span class="fy-badge fy-badge-rose">Estourada</span>'
            : (x.status === 'warn'
              ? '<span class="fy-badge fy-badge-warn">Atenção</span>'
              : '<span class="fy-badge fy-badge-ok">No alvo</span>');
          const expanded = fs.expandedGoalCatIds.has(Number(x.goal.category_id));
          const dailyHint = x.diff > 0
            ? `${fmtBRL(x.diff / remainingDays)}/dia (${remainingDays}d)`
            : `Excedeu em ${fmtBRL(Math.abs(x.diff))}`;

          const drawerRows = expanded
            ? (x.items.length === 0
              ? '<div style="font-size:0.76rem; color:var(--fy-faint); padding:6px 0;">Nenhum gasto nesta categoria neste mês.</div>'
              : x.items.map(it => `
                  <div class="fy-goal-drawer-row">
                    <span class="fy-goal-drawer-left">
                      <span class="fy-badge fy-badge-neutral" style="font-size:0.64rem; padding:1px 5px;">${esc(it.source)}</span>
                      <span class="fy-goal-drawer-desc" title="${esc(it.description)}">${esc(it.description)}</span>
                    </span>
                    <strong class="tabular-nums" style="color:var(--fy-rose); font-size:0.76rem;">-${fmtBRL(it.amount)}</strong>
                  </div>`).join(''))
            : '';

          return `
            <article class="fy-goal-card status-${x.status}">
              <div class="fy-goal-card-head">
                <div style="display:flex; align-items:center; gap:9px; min-width:0;">
                  <span class="fy-goal-icon-box"><i data-lucide="${esc(catIcon)}" style="width:16px; height:16px;"></i></span>
                  <div style="min-width:0;">
                    <div class="fy-goal-title" title="${esc(catName)}">${esc(catName)}</div>
                    ${x.goal.notes ? `<div class="fy-goal-note" title="${esc(x.goal.notes)}">${esc(x.goal.notes)}</div>` : ''}
                  </div>
                </div>
                <div style="display:flex; align-items:center; gap:5px; flex:0 0 auto;">
                  ${badgeHtml}
                </div>
              </div>

              <div class="fy-goal-values-row tabular-nums">
                <div>
                  <span style="font-size:1.05rem; font-weight:700; color:${x.status === 'over' ? 'var(--fy-rose)' : 'var(--fy-fg)'};">${fmtBRL(x.spent)}</span>
                  <span style="font-size:0.78rem; color:var(--fy-faint);"> / ${fmtBRL(x.limit)}</span>
                </div>
                <strong style="font-size:0.84rem; color:${barColor};">${Math.round(x.pct)}%</strong>
              </div>

              <div class="fy-goal-bar-wrap" title="Alerta configurado em ${x.threshold}%">
                <div class="fy-goal-bar-fill" style="width:${barW}%; background:${barColor};"></div>
                <span class="fy-goal-threshold-mark" style="left:${x.threshold}%;" title="Limiar de alerta: ${x.threshold}%"></span>
              </div>

              <div class="fy-goal-card-foot">
                <span class="tabular-nums" style="font-size:0.75rem; color:${x.diff >= 0 ? 'var(--fy-fg-muted)' : 'var(--fy-rose)'}; font-weight:${x.diff < 0 ? '700' : '500'};">
                  ${x.diff >= 0 ? `Restam <strong>${fmtBRL(x.diff)}</strong> · ${dailyHint}` : `⚠ ${dailyHint}`}
                </span>
                <div class="fy-row-actions">
                  <button type="button" class="btn-edit" onclick="toggleGoalItemsDrawer(${x.goal.category_id})" title="${expanded ? 'Recolher gastos' : 'Ver gastos desta categoria'}" aria-label="Ver gastos">
                    <i data-lucide="${expanded ? 'chevron-up' : 'list'}" style="width:13px; height:13px;"></i>
                  </button>
                  <button type="button" class="btn-edit" onclick="editCategoryGoal(${x.goal.id})" title="Editar meta" aria-label="Editar meta">
                    <i data-lucide="edit-2" style="width:13px; height:13px;"></i>
                  </button>
                  <button type="button" class="btn-delete" onclick="deleteCategoryGoal(${x.goal.id})" title="Excluir meta" aria-label="Excluir meta">
                    <i data-lucide="trash-2" style="width:13px; height:13px;"></i>
                  </button>
                </div>
              </div>

              ${expanded ? `<div class="fy-goal-drawer">${drawerRows}</div>` : ''}
            </article>`;
        }).join('');

    // Categorias com gasto no mês ainda sem meta
    const goalCatIds = new Set(goals.map(g => Number(g.category_id)));
    const suggestions = Object.entries(sumsByCat)
      .filter(([catId, amt]) => !goalCatIds.has(Number(catId)) && Number(amt) > 0)
      .map(([catId, amt]) => {
        const cat = categories.find(c => Number(c.id) === Number(catId));
        return cat ? { cat, amt: Number(amt) } : null;
      })
      .filter(Boolean)
      .sort((a, b) => b.amt - a.amt)
      .slice(0, 8);

    const suggestionsHtml = suggestions.length > 0 ? `
      <div class="fy-widget-card" style="margin-top:12px;">
        <div class="fy-section-title-row" style="margin-bottom:6px;">
          <h3 style="font-size:0.88rem !important;">Categorias com gasto em ${esc(curMonth.label)} sem meta definida</h3>
          <span class="fy-section-hint">Clique para criar uma meta rapidamente</span>
        </div>
        <div class="fy-goal-suggestions">
          ${suggestions.map(s => `
            <button type="button" class="fy-goal-chip" onclick="quickPrefillGoalCategory(${s.cat.id}, ${s.amt})">
              <i data-lucide="${esc(s.cat.icon || 'tag')}" style="width:13px; height:13px; color:var(--fy-mark);"></i>
              <span>${esc(s.cat.name)}</span>
              <strong class="tabular-nums">${fmtShort(s.amt)}</strong>
              <span style="color:var(--fy-mark); font-weight:700;">+</span>
            </button>`).join('')}
        </div>
      </div>` : '';

    root.innerHTML = `
      <div class="view-header" style="margin-bottom:8px !important;">
        <div>
          <h2 style="font-size:1.32rem !important;">Metas de Gastos por Categoria</h2>
          <p class="subtitle">Defina tetos mensais para acompanhar o orçamento familiar sem surpresas</p>
        </div>
        <div class="fy-seg-group">${monthPillsHtml}</div>
      </div>

      <div class="fy-kpi-grid" style="margin-bottom:10px;">
        <article class="fy-kpi-card fy-hero">
          <div class="fy-kpi-label">Orçamento Total · ${esc(curMonth.label)}</div>
          <div class="fy-kpi-value tabular-nums">${fmtBRL(totalBudget)}</div>
          <div class="fy-kpi-sub">${goals.length} categoria(s) monitorada(s)</div>
        </article>
        <article class="fy-kpi-card">
          <div class="fy-kpi-label">Gasto nas Metas</div>
          <div class="fy-kpi-value tabular-nums" style="color:${totalPct >= 100 ? 'var(--fy-rose)' : 'var(--fy-fg)'};">${fmtBRL(totalSpent)}</div>
          <div class="fy-kpi-sub">${totalPct}% do orçamento consumido</div>
        </article>
        <article class="fy-kpi-card">
          <div class="fy-kpi-label">${totalDiff >= 0 ? 'Margem Disponível' : 'Excedente Total'}</div>
          <div class="fy-kpi-value tabular-nums" style="color:${totalDiff >= 0 ? 'var(--fy-text)' : 'var(--fy-rose)'};">${totalDiff >= 0 ? '+' : ''}${fmtBRL(totalDiff)}</div>
          <div class="fy-kpi-sub">${isCurrentMonth ? `${remainingDays} dia(s) restante(s) no mês` : 'Projeção da competência'}</div>
        </article>
        <article class="fy-kpi-card">
          <div class="fy-kpi-label">Status das Metas</div>
          <div class="fy-kpi-value tabular-nums" style="font-size:1.15rem; display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-top:4px;">
            <span class="fy-badge fy-badge-ok">${countOk} alvo</span>
            <span class="fy-badge fy-badge-warn">${countWarn} atenção</span>
            <span class="fy-badge fy-badge-rose">${countOver} estour.</span>
          </div>
          <div class="fy-kpi-sub">Alerta padrão: 80% do teto</div>
        </article>
      </div>

      <section class="fy-widget-card fy-goal-form-card" style="margin-bottom:10px;">
        <div style="font-size:0.86rem; font-weight:700; margin-bottom:6px; color:var(--fy-fg);">
          ${editingGoal ? 'Editar Meta Mensal' : 'Definir / Atualizar Meta por Categoria'}
        </div>
        <form id="category-goal-form" onsubmit="event.preventDefault(); window.saveCategoryGoal(event); return false;" class="fy-goal-form-grid">
          <input type="hidden" id="goal-id" value="${editingGoal ? editingGoal.id : ''}">
          <div class="form-group">
            <label for="goal-category">Categoria</label>
            <select id="goal-category" required>
              <option value="" disabled ${editingGoal ? '' : 'selected'}>Escolha uma categoria</option>
              ${catOptionsHtml}
            </select>
          </div>
          <div class="form-group">
            <label for="goal-limit">Teto Mensal (R$)</label>
            <input type="number" step="0.01" min="1" id="goal-limit" placeholder="Ex: 1200" value="${editingGoal ? editingGoal.monthly_limit : ''}" required>
          </div>
          <div class="form-group">
            <label for="goal-alert">Alerta (%)</label>
            <input type="number" min="20" max="100" step="5" id="goal-alert" value="${editingGoal ? (editingGoal.alert_threshold || 80) : 80}" required>
          </div>
          <div class="form-group">
            <label for="goal-notes">Observação (opcional)</label>
            <input type="text" id="goal-notes" placeholder="Ex: Reduzir delivery" value="${editingGoal ? esc(editingGoal.notes || '') : ''}">
          </div>
          <div class="fy-goal-form-btns">
            <button type="submit" id="goal-submit-btn" class="btn btn-primary">${editingGoal ? 'Atualizar' : 'Salvar Meta'}</button>
            ${editingGoal ? `<button type="button" class="btn btn-outline" onclick="cancelGoalEdit()">Cancelar</button>` : ''}
          </div>
        </form>
      </section>

      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
        <div class="fy-seg-group">
          <button type="button" class="fy-seg-btn ${fs.goalsFilter === 'all' ? 'active' : ''}" onclick="window.__fmFernlyState.goalsFilter='all'; window.renderGoalsView();">Todas (${goals.length})</button>
          <button type="button" class="fy-seg-btn ${fs.goalsFilter === 'ok' ? 'active' : ''}" onclick="window.__fmFernlyState.goalsFilter='ok'; window.renderGoalsView();">No Alvo (${countOk})</button>
          <button type="button" class="fy-seg-btn ${fs.goalsFilter === 'warn' ? 'active' : ''}" onclick="window.__fmFernlyState.goalsFilter='warn'; window.renderGoalsView();">Em Atenção (${countWarn})</button>
          <button type="button" class="fy-seg-btn ${fs.goalsFilter === 'over' ? 'active' : ''}" onclick="window.__fmFernlyState.goalsFilter='over'; window.renderGoalsView();">Estouradas (${countOver})</button>
        </div>
        <span style="font-size:0.8rem; color:var(--fy-faint);">Considera fixas, cartões e despesas variáveis em conta</span>
      </div>

      <div class="fy-goals-grid">${cardsHtml}</div>
      ${suggestionsHtml}
    `;
    safeIcons();
  };

  // ==================== 8. BUSCA GLOBAL & ORQUESTRAÇÃO ====================
  window.handleGlobalSearch = function (q) {
    window.__fmFernlyState.globalSearch = String(q || '').trim().toLowerCase();
    const st = getAppState();
    const tab = st.activeTab || 'dashboard';
    if (tab === 'fixed') window.renderFixedView();
    else if (tab === 'cards') window.renderCardsView();
    else if (tab === 'goals') window.renderGoalsView();
    else if (tab === 'dashboard') {
      // Filtrar visualmente linhas da tabela de fixas e transações
      const query = window.__fmFernlyState.globalSearch;
      document.querySelectorAll('#inline-fixed-tbody tr, #transactions-tbody tr').forEach(tr => {
        if (!query) { tr.style.display = ''; return; }
        tr.style.display = tr.textContent.toLowerCase().includes(query) ? '' : 'none';
      });
    }
  };

  window.renderFernlyViews = function () {
    try { window.renderFernlyDashboardWidgets(); } catch (e) { console.warn('[FERNLY] Dashboard widgets:', e); }
    try { window.renderCardsView(); } catch (e) { console.warn('[FERNLY] Cards view:', e); }
    try { window.renderFixedView(); } catch (e) { console.warn('[FERNLY] Fixed view:', e); }
    try { window.renderGoalsView(); } catch (e) { console.warn('[FERNLY] Goals view:', e); }
    try { window.renderCalendarView(); } catch (e) { console.warn('[FERNLY] Calendar view:', e); }
    const st = getAppState();
    if (st.activeTab) window.syncMobileTabBar(st.activeTab);
  };

  // Inicialização imediata
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      initFernlyPreferences();
      initInactivityGuard();
      setTimeout(() => window.renderFernlyViews(), 200);
    });
  } else {
    initFernlyPreferences();
    initInactivityGuard();
    setTimeout(() => window.renderFernlyViews(), 200);
  }
})();
