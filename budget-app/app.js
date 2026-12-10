/* Mon Budget — application de gestion de budget (PWA, données stockées sur l'appareil). */
(() => {
  'use strict';

  // ------------------------------------------------------------------ Données
  const STORAGE_KEY = 'mon-budget-v1';
  // Connexion à un serveur Google Sheets (facultative) : voir config.js et serveur-google/.
  const CFG = window.BUDGET_CONFIG || {};
  const ALLOW_SERVER = true;
  const LOGIN_REQUIRED = ALLOW_SERVER && !!CFG.serverUrl;
  const SESSION_KEY = 'mon-budget-session';
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } };
  const lsDel = (k) => { try { localStorage.removeItem(k); } catch (e) { /* stockage indisponible */ } };
  let session = null;
  try { session = ALLOW_SERVER ? JSON.parse(lsGet(SESSION_KEY) || 'null') : null; } catch (e) { session = null; }
  const dataKey = () => (session ? 'mon-budget-u-' + session.login : STORAGE_KEY);
  const CARRY = 'carry'; // catégorie spéciale « Solde précédent »
  const PALETTE = ['#9FBD39', '#51470A', '#2F6B4F', '#C9A227', '#7A9E7E', '#B5651D', '#4F7CAC',
    '#8E5572', '#D17A22', '#5B8C5A', '#A23B2A', '#6D6875', '#3D8D99', '#C1A57B'];

  const DEFAULT_CATEGORIES = [
    ['logement', 'Logement', '🏠', '#51470A', 'depense'],
    ['alimentation', 'Alimentation', '🛒', '#9FBD39', 'depense'],
    ['transport', 'Transport', '🚗', '#4F7CAC', 'depense'],
    ['sante', 'Santé', '🩺', '#3D8D99', 'depense'],
    ['ecole', 'École / Enfants', '🎒', '#C9A227', 'depense'],
    ['telecom', 'Internet / Téléphone', '📱', '#7A9E7E', 'depense'],
    ['credits', 'Crédits', '💳', '#A23B2A', 'depense'],
    ['epargne', 'Épargne', '🐷', '#2F6B4F', 'depense'],
    ['loisirs', 'Loisirs', '🎉', '#8E5572', 'depense'],
    ['autres', 'Autres dépenses', '📦', '#6D6875', 'depense'],
    ['salaire', 'Salaire', '💼', '#5B8C5A', 'revenu'],
    ['aides', 'Aides / Allocations', '🏛️', '#3D8D99', 'revenu'],
    ['virements', 'Virements reçus', '↩️', '#C9A227', 'revenu'],
    ['autres-rev', 'Autres revenus', '➕', '#9FBD39', 'revenu'],
  ].map(([id, name, icon, color, type]) => ({ id, name, icon, color, type, budget: 0 }));

  const DEFAULT_SETTINGS = {
    currency: 'EUR',
    payDay: 28,             // jour de paye dans le mois
    payWeekendShift: true,  // si week-end : paye le vendredi précédent
    carryOver: true,        // reporter le solde du mois clôturé
    minReste: 0,            // seuil d'alerte du reste à vivre
    theme: 'auto',
    showPerDay: true,
    showDonut: true,
    showBudgets: true,
    showForecast: true,
    showFuture: false,
    sortBy: 'cat',          // classement des opérations : 'cat', 'date' ou 'amount'
    sortDir: 'desc',        // pour le classement par date : 'desc' (récentes d'abord) ou 'asc'      // afficher les 6 mois suivants (prévisions modifiables)
  };

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const addMonths = (key, n) => {
    const [y, m] = key.split('-').map(Number);
    return monthKey(new Date(y, m - 1 + n, 1));
  };
  const todayKey = () => monthKey(new Date());
  const isoDate = (d) => `${monthKey(d)}-${String(d.getDate()).padStart(2, '0')}`;

  function freshState() {
    const key = todayKey();
    return {
      version: 1,
      settings: { ...DEFAULT_SETTINGS },
      categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
      current: key,
      months: { [key]: { key, closed: false, items: [] } },
    };
  }

  function load() {
    try {
      if (LOGIN_REQUIRED && !session) return freshState();
      const raw = localStorage.getItem(dataKey());
      if (!raw) return freshState();
      const s = JSON.parse(raw);
      s.settings = { ...DEFAULT_SETTINGS, ...(s.settings || {}) };
      if (!s.months || !Object.keys(s.months).length) return freshState();
      if (!s.months[s.current]) s.current = Object.keys(s.months).sort().pop();
      return s;
    } catch (e) {
      return freshState();
    }
  }

  let state = load();
  let saveFailed = false;
  function save() {
    try {
      localStorage.setItem(dataKey(), JSON.stringify(state));
    } catch (e) {
      if (!saveFailed) toast('⚠️ Sauvegarde impossible sur cet appareil. Exportez vos données.');
      saveFailed = true;
    }
    if (session) schedulePush();
  }

  // ------------------------------------------------------------------ UI state
  const ui = { tab: 'home', viewing: state.current, filter: 'depense', search: '' };

  // ------------------------------------------------------------------ Outils
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const parseAmount = (v) => {
    const n = parseFloat(String(v).replace(/\s| /g, '').replace(',', '.'));
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
  };
  let fmtCache = {};
  const money = (n, opts = {}) => {
    const k = state.settings.currency + (opts.short ? 's' : '');
    if (!fmtCache[k]) {
      try {
        fmtCache[k] = new Intl.NumberFormat('fr-FR', {
          style: 'currency', currency: state.settings.currency,
          maximumFractionDigits: opts.short ? 0 : 2, minimumFractionDigits: opts.short ? 0 : 2,
        });
      } catch (e) { fmtCache[k] = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }); }
    }
    return fmtCache[k].format(n || 0);
  };
  const monthName = (key, style = 'long') => {
    const [y, m] = key.split('-').map(Number);
    const d = new Date(y, m - 1, 1);
    return style === 'short'
      ? d.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '')
      : d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  };
  const fmtDate = (iso) => {
    if (!iso) return '';
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  };
  const catById = (id) => {
    if (id === CARRY) return { id: CARRY, name: 'Solde précédent', icon: '⏮️', color: '#6B5E14', type: 'any', budget: 0 };
    return state.categories.find((c) => c.id === id) || { id, name: 'Sans catégorie', icon: '❔', color: '#999', type: 'depense', budget: 0 };
  };
  const hexA = (hex, a) => {
    const h = hex.replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map((x) => x + x).join('') : h, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  };

  // ------------------------------------------------------------------ Calculs
  function monthStats(key) {
    const m = state.months[key];
    const items = m ? m.items : [];
    let inPlan = 0, outPlan = 0, inDone = 0, outDone = 0;
    const byCat = {};
    for (const it of items) {
      if (it.type === 'revenu') { inPlan += it.amount; if (it.done) inDone += it.amount; }
      else {
        outPlan += it.amount; if (it.done) outDone += it.amount;
        if (it.cat !== CARRY) byCat[it.cat] = (byCat[it.cat] || 0) + it.amount;
      }
    }
    return {
      inPlan, outPlan, inDone, outDone,
      reste: inPlan - outPlan,          // reste à vivre prévisionnel
      solde: inDone - outDone,          // solde réel (opérations pointées)
      outPending: outPlan - outDone,    // dépenses encore à passer
      inPending: inPlan - inDone,
      byCat, count: items.length, toCheck: items.filter((it) => !it.done).length,
    };
  }

  function nextPayDate(from = new Date()) {
    const { payDay, payWeekendShift } = state.settings;
    const make = (y, m) => {
      const last = new Date(y, m + 1, 0).getDate();
      const d = new Date(y, m, Math.min(payDay, last));
      if (payWeekendShift) {
        if (d.getDay() === 6) d.setDate(d.getDate() - 1);
        if (d.getDay() === 0) d.setDate(d.getDate() - 2);
      }
      return d;
    };
    const today = new Date(from.getFullYear(), from.getMonth(), from.getDate());
    let d = make(today.getFullYear(), today.getMonth());
    if (d <= today) d = make(today.getFullYear(), today.getMonth() + 1);
    return d;
  }

  function daysUntil(d) {
    const t = new Date(); const t0 = new Date(t.getFullYear(), t.getMonth(), t.getDate());
    return Math.max(1, Math.round((d - t0) / 86400000));
  }

  // Prévision des mois suivants à partir des opérations récurrentes.
  function forecast(key, n = 6) {
    const m = state.months[key];
    const rec = (m ? m.items : []).filter((it) => it.recurring && it.cat !== CARRY);
    const out = [];
    let carry = state.settings.carryOver ? monthStats(key).reste : 0;
    for (let i = 1; i <= n; i++) {
      const k = addMonths(key, i);
      let inc = 0, exp = 0;
      for (const it of rec) {
        if (it.endMonth && it.endMonth < k) continue;
        if (it.type === 'revenu') inc += it.amount; else exp += it.amount;
      }
      const reste = inc - exp + carry;
      out.push({ key: k, inc, exp, reste });
      if (state.settings.carryOver) carry = reste;
    }
    return out;
  }

  // ------------------------------------------------------------------ Gestion des mois
  function ensureMonth(key) {
    if (!state.months[key]) state.months[key] = { key, closed: false, items: [] };
    return state.months[key];
  }

  // Copie des opérations récurrentes du mois `fromKey` pour le mois `toKey` (à pointer).
  function recurringFor(fromKey, toKey) {
    const src = state.months[fromKey];
    if (!src) return [];
    const [y, mo] = toKey.split('-').map(Number);
    const last = new Date(y, mo, 0).getDate();
    return src.items
      .filter((it) => it.recurring && it.cat !== CARRY && !(it.endMonth && it.endMonth < toKey))
      .map((it) => {
        const day = it.date ? Number(it.date.slice(8, 10)) : 0;
        return { ...it, id: uid(), done: false, date: day ? `${toKey}-${String(Math.min(day, last)).padStart(2, '0')}` : '' };
      });
  }

  // Crée les 6 mois suivants (s'ils n'existent pas) préremplis avec les récurrents.
  function ensureFuture() {
    if (!state.settings.showFuture) return;
    let changed = false;
    for (let i = 1; i <= 6; i++) {
      const k = addMonths(state.current, i);
      if (!state.months[k]) { state.months[k] = { key: k, closed: false, planned: true, items: recurringFor(state.current, k) }; changed = true; }
    }
    if (changed) save();
  }

  // Mois affichés : les mois prévisionnels sont masqués quand l'option est désactivée.
  function visibleKeys() {
    return Object.keys(state.months).sort().filter((k) => !(state.months[k].planned && !state.settings.showFuture));
  }

  function deleteMonth(key) {
    const removed = state.months[key];
    const prevCurrent = state.current;
    delete state.months[key];
    if (!Object.keys(state.months).length) ensureMonth(todayKey());
    if (!state.months[state.current]) {
      const real = Object.keys(state.months).sort().filter((k) => !state.months[k].planned);
      state.current = real.length ? real[real.length - 1] : Object.keys(state.months).sort()[0];
      state.months[state.current].planned = false;
    }
    if (ui.viewing === key) ui.viewing = state.current;
    save();
    return () => { state.months[key] = removed; state.current = prevCurrent; save(); };
  }

  // Clôture le mois `key` et prépare le suivant (récurrents + report du solde).
  function closeMonth(key) {
    const m = state.months[key];
    const nextKey = addMonths(key, 1);
    const already = !!state.months[nextKey];
    const next = ensureMonth(nextKey);
    m.closed = true;
    next.planned = false;
    if (!already || !next.items.some((it) => it.cat !== CARRY)) next.items.push(...recurringFor(key, nextKey));
    if (state.settings.carryOver) {
      next.items = next.items.filter((it) => it.cat !== CARRY);
      const reste = monthStats(key).reste;
      if (Math.abs(reste) >= 0.005) {
        next.items.unshift({
          id: uid(), type: reste >= 0 ? 'revenu' : 'depense', cat: CARRY,
          label: `Solde de ${monthName(key)}`, amount: Math.abs(Math.round(reste * 100) / 100),
          recurring: false, done: true, date: `${nextKey}-01`,
        });
      }
    }
    if (state.current === key || state.current < nextKey) state.current = nextKey;
    save();
    return nextKey;
  }

  // ------------------------------------------------------------------ Rendu
  const view = $('#view');

  function render() {
    document.documentElement.dataset.theme = state.settings.theme === 'auto' ? '' : state.settings.theme;
    if (state.settings.theme === 'auto') delete document.documentElement.dataset.theme;
    ensureFuture();
    const keys = visibleKeys();
    if (!keys.includes(ui.viewing)) ui.viewing = state.current;
    const m = state.months[ui.viewing];
    $('#month-label').textContent = monthName(ui.viewing);
    $('#month-status').textContent = m.closed ? '🔒 Mois clôturé' : m.planned ? '📅 Prévision (récurrents)' : (ui.viewing === state.current ? 'Mois en cours' : 'Mois ouvert');
    $('[data-action="prev-month"]').disabled = keys.indexOf(ui.viewing) <= 0;
    $('[data-action="next-month"]').disabled = keys.indexOf(ui.viewing) >= keys.length - 1;
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('is-active', t.dataset.tab === ui.tab));
    const screens = { home: renderHome, moves: renderMoves, history: renderHistory, settings: renderSettings };
    view.innerHTML = screens[ui.tab]();
  }

  function renderHome() {
    const s = monthStats(ui.viewing);
    const st = state.settings;
    const m = state.months[ui.viewing];
    const isNow = ui.viewing === todayKey();
    let html = '';

    // Proposition d'ouvrir le nouveau mois
    const tk = todayKey();
    if (!state.months[tk] && tk > state.current) {
      html += `<div class="alert info" style="margin:0 0 12px"><span>📅</span><span>Nous sommes en <b>${esc(monthName(tk))}</b>. Clôturer ${esc(monthName(state.current))} et démarrer le nouveau mois ?</span><button class="btn btn-sm" data-action="close-month" data-key="${state.current}">Démarrer</button></div>`;
    }

    const pct = s.inPlan > 0 ? Math.min(100, (s.outPlan / s.inPlan) * 100) : (s.outPlan > 0 ? 100 : 0);
    let perDay = '';
    if (st.showPerDay && isNow && !m.closed) {
      const pay = nextPayDate();
      const days = daysUntil(pay);
      const daily = s.reste / days;
      perDay = `<div class="hero__perday">${daily > 0
        ? `Tu peux dépenser <b class="num">${money(daily)}</b> par jour`
        : `<b>Attention</b> : plus de marge jusqu'à la paye`}
        <div class="small" style="opacity:.85">${days} jour${days > 1 ? 's' : ''} avant la prochaine paye (${pay.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })})</div></div>`;
    }

    if (!m.planned) html += balanceCard(s, isNow, m);

    html += `<section class="hero">
      <div class="hero__label">Reste à vivre ${m.closed ? '' : 'prévu'}</div>
      <div class="hero__amount num ${s.reste < 0 ? 'neg' : 'pos'}">${money(s.reste)}</div>
      <div class="hero__sub">Revenus ${money(s.inPlan)} − Dépenses ${money(s.outPlan)}</div>
      <div class="meter" title="Part des revenus déjà engagée"><span style="width:${pct.toFixed(1)}%"></span></div>
      <div class="hero__sub small" style="margin-top:6px">${pct.toFixed(0)} % des revenus engagés</div>
      ${perDay}
    </section>`;

    html += `<div class="tiles">
      <div class="tile"><div class="tile__label">Revenus</div><div class="tile__value num pos">${money(s.inPlan)}</div><div class="tile__hint">${money(s.inDone)} reçus</div></div>
      <div class="tile"><div class="tile__label">Dépenses</div><div class="tile__value num">${money(s.outPlan)}</div><div class="tile__hint">${money(s.outDone)} passées</div></div>
      <div class="tile"><div class="tile__label">À pointer</div><div class="tile__value num">${s.toCheck}</div><div class="tile__hint">opération${s.toCheck > 1 ? 's' : ''} pas encore sur le compte</div></div>
      <div class="tile"><div class="tile__label">Reste à payer</div><div class="tile__value num">${money(s.outPending)}</div><div class="tile__hint">${money(s.inPending)} à recevoir</div></div>
    </div>`;

    // Alertes
    const alerts = [];
    if (s.reste < st.minReste) alerts.push(`Le reste à vivre (${money(s.reste)}) est sous votre seuil d'alerte (${money(st.minReste)}).`);
    for (const c of state.categories) {
      if (c.type === 'depense' && c.budget > 0 && (s.byCat[c.id] || 0) > c.budget) {
        alerts.push(`${c.icon} ${esc(c.name)} : budget dépassé de ${money((s.byCat[c.id] || 0) - c.budget)}.`);
      }
    }
    html += alerts.map((a) => `<div class="alert"><span>⚠️</span><span>${a}</span></div>`).join('');

    if (!s.count) {
      html += `<div class="card empty" style="margin-top:14px"><div class="empty__ico">🌱</div><p>Aucune opération pour ce mois.<br>Touchez <b>+</b> pour saisir vos revenus et dépenses.</p></div>`;
      return html;
    }

    // Répartition
    const cats = Object.entries(s.byCat).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    if (st.showDonut && cats.length) {
      html += `<h2 class="section-title">Répartition des dépenses</h2><div class="card"><div class="donut-wrap">${donut(cats, cats.reduce((a, [, v]) => a + v, 0))}
        <ul class="legend">${cats.slice(0, 7).map(([id, v]) => { const c = catById(id); return `<li><span class="dot" style="background:${c.color}"></span><span class="name">${c.icon} ${esc(c.name)}</span><span class="num">${money(v, { short: true })}</span></li>`; }).join('')}
        ${cats.length > 7 ? `<li class="muted small">+ ${cats.length - 7} autres</li>` : ''}</ul></div></div>`;
    }

    // Budgets
    const budgeted = state.categories.filter((c) => c.type === 'depense' && c.budget > 0);
    if (st.showBudgets && budgeted.length) {
      html += `<h2 class="section-title">Budgets par catégorie</h2><div class="card">${budgeted.map((c) => {
        const spent = s.byCat[c.id] || 0; const p = Math.min(100, (spent / c.budget) * 100);
        const left = c.budget - spent;
        return `<div class="budget-row"><div class="budget-row__head"><span>${c.icon} ${esc(c.name)}</span><span class="num ${left < 0 ? 'neg' : 'muted'}">${left >= 0 ? `reste ${money(left)}` : `+${money(-left)}`}</span></div>
          <div class="bar ${left < 0 ? 'over' : ''}"><span style="width:${p.toFixed(1)}%"></span></div>
          <div class="small muted num" style="margin-top:4px">${money(spent)} / ${money(c.budget)}</div></div>`;
      }).join('')}</div>`;
    }

    // Prévisions
    if (st.showForecast) {
      const fc = forecast(ui.viewing);
      const max = Math.max(1, ...fc.map((f) => Math.abs(f.reste)));
      html += `<h2 class="section-title">Prévisions (6 mois)</h2><div class="card">
        <div class="small muted">Reste prévu selon vos opérations récurrentes${st.carryOver ? ', avec report du solde' : ''}.</div>
        <div class="forecast">${fc.map((f) => `<div class="forecast__col"><span class="forecast__val num ${f.reste < 0 ? 'neg' : ''}">${money(f.reste, { short: true })}</span>
          <span class="forecast__bar ${f.reste < 0 ? 'neg' : ''}" style="height:${Math.max(3, (Math.abs(f.reste) / max) * 80).toFixed(0)}%"></span>
          <span class="forecast__m">${esc(monthName(f.key, 'short'))}</span></div>`).join('')}</div></div>`;
    }
    return html;
  }

  // Solde du compte en direct : report du mois précédent + opérations pointées.
  const ADJ_RE = /^solde de banque/i; // libellé reconnu aussi par le serveur comme « Solde précédent »
  function balanceCard(s, isNow, m) {
    const when = isNow && !m.closed
      ? `au ${new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}`
      : (m.closed ? 'en fin de mois' : 'selon les opérations pointées');
    return `<section class="card balance" aria-live="polite">
      <div class="balance__head"><span class="balance__label">${isNow && !m.closed ? '<span class="live-dot" aria-hidden="true"></span>' : ''}Solde du compte</span>
        <button class="btn btn-sm btn-ghost" data-action="adjust-balance">Ajuster</button></div>
      <div class="balance__amount num ${s.solde < 0 ? 'neg' : ''}">${money(s.solde)}</div>
      <div class="small muted">${esc(when)} · report et opérations pointées</div>
      ${s.toCheck ? `<div class="balance__next small"><span>À venir : <b class="num">−${money(s.outPending)}</b> à payer${s.inPending ? `, <b class="num">+${money(s.inPending)}</b> à recevoir` : ''}</span><span>Fin de mois : <b class="num ${s.reste < 0 ? 'neg' : ''}">${money(s.reste)}</b></span></div>` : ''}
    </section>`;
  }

  function openAdjustSheet() {
    const s = monthStats(ui.viewing);
    openSheet(`<h2 class="sheet__title">Ajuster le solde<button class="sheet__close" data-action="close-sheet" aria-label="Fermer">✕</button></h2>
      <form id="adjust-form">
        <p class="small muted" style="margin-top:0">Saisissez le solde affiché par votre banque. L'écart avec le solde calculé (<b class="num">${money(s.solde)}</b>) est enregistré sur une ligne « Solde de banque (ajustement) » du mois, visible dans vos opérations et dans le classeur.</p>
        <label class="field"><span class="field__label">Solde de la banque</span><input class="input" name="bank" inputmode="decimal" required autofocus placeholder="${esc(String(s.solde.toFixed(2)).replace('.', ','))}"></label>
        <div class="btn-row"><button type="button" class="btn btn-ghost" data-action="close-sheet">Annuler</button><button class="btn" type="submit">Ajuster</button></div>
      </form>`);
  }

  function adjustBalance(target) {
    const m = state.months[ui.viewing];
    const diff = Math.round((target - monthStats(ui.viewing).solde) * 100) / 100;
    if (Math.abs(diff) < 0.005) return 0;
    const signed = (it) => (it.type === 'revenu' ? it.amount : -it.amount);
    let it = m.items.find((x) => x.cat === CARRY && ADJ_RE.test(x.label));
    const total = Math.round(((it ? signed(it) : 0) + diff) * 100) / 100;
    if (!it) { it = { id: uid(), cat: CARRY, recurring: false, done: true, endMonth: '', note: '' }; m.items.push(it); }
    Object.assign(it, { type: total >= 0 ? 'revenu' : 'depense', amount: Math.abs(total), label: 'Solde de banque (ajustement)', done: true, date: ui.viewing === todayKey() ? isoDate(new Date()) : `${ui.viewing}-01` });
    if (Math.abs(total) < 0.005) m.items = m.items.filter((x) => x !== it);
    save();
    return diff;
  }

  function donut(entries, total) {
    const r = 52, c = 2 * Math.PI * r;
    let off = 0;
    const segs = entries.map(([id, v]) => {
      const len = total > 0 ? (v / total) * c : 0;
      const seg = `<circle r="${r}" cx="66" cy="66" fill="none" stroke="${catById(id).color}" stroke-width="22" stroke-dasharray="${len.toFixed(2)} ${(c - len).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 66 66)"/>`;
      off += len; return seg;
    }).join('');
    return `<svg class="donut" viewBox="0 0 132 132" role="img" aria-label="Répartition des dépenses">${segs}
      <text x="66" y="62" text-anchor="middle" font-size="10" fill="currentColor" opacity=".7">Total</text>
      <text x="66" y="78" text-anchor="middle" font-size="14" font-weight="800" fill="currentColor">${esc(money(total, { short: true }))}</text></svg>`;
  }

  function renderMoves() {
    const m = state.months[ui.viewing];
    const q = ui.search.trim().toLowerCase();
    let items = m.items.filter((it) => ui.filter === 'all' || it.type === ui.filter);
    if (q) items = items.filter((it) => (it.label + ' ' + catById(it.cat).name).toLowerCase().includes(q));
    const tot = items.reduce((a, it) => a + (it.type === 'revenu' ? it.amount : -it.amount), 0);
    const done = items.filter((it) => it.done).length;

    let html = `<div class="segmented" role="tablist">
      ${[['depense', 'Dépenses'], ['revenu', 'Revenus'], ['all', 'Tout']].map(([k, l]) => `<button class="${ui.filter === k ? 'is-active' : ''}" data-action="filter" data-filter="${k}">${l}</button>`).join('')}
    </div>
    <input class="search" type="search" placeholder="Rechercher une opération…" value="${esc(ui.search)}" data-input="search" aria-label="Rechercher">
    <div class="totals-strip"><span>${items.length} opération${items.length > 1 ? 's' : ''} · ${done} pointée${done > 1 ? 's' : ''}</span><b class="num ${tot < 0 ? 'neg' : 'pos'}">${money(tot)}</b></div>
    ${m.planned ? '' : `<div class="totals-strip"><span>Solde du compte (pointé)</span><b class="num ${monthStats(ui.viewing).solde < 0 ? 'neg' : ''}">${money(monthStats(ui.viewing).solde)}</b></div>`}`;

    if (!items.length) {
      return html + `<div class="card empty" style="margin-top:14px"><div class="empty__ico">🧾</div><p>${q ? 'Aucun résultat.' : 'Rien ici pour le moment.'}</p>${q ? '' : '<button class="btn" data-action="add">Ajouter une opération</button>'}</div>`;
    }

    const row = (it, showCat) => {
      const c = catById(it.cat);
      return `<div class="row ${it.done ? 'is-done' : ''}">
          <button class="check ${it.done ? 'is-on' : ''}" data-action="toggle" data-id="${it.id}" aria-label="${it.done ? 'Dépointer' : 'Pointer'} ${esc(it.label)}" aria-pressed="${it.done}">✓</button>
          <button class="row__main" data-action="edit" data-id="${it.id}">
            <div class="row__title">${esc(it.label)}</div>
            <div class="row__meta">${showCat ? `<span>${c.icon} ${esc(c.name)}</span>` : (it.date ? `<span>${fmtDate(it.date)}</span>` : '')}${it.recurring ? '<span class="pill">↻ récurrent</span>' : ''}${it.endMonth ? `<span class="pill">jusqu'à ${esc(monthName(it.endMonth, 'short'))} ${it.endMonth.slice(0, 4)}</span>` : ''}${it.note ? `<span>· ${esc(it.note)}</span>` : ''}</div>
          </button>
          <span class="row__amount num ${it.type === 'revenu' ? 'pos' : ''}">${it.type === 'revenu' ? '+' : '−'}${money(it.amount)}</span>
        </div>`;
    };
    const byDate = state.settings.sortBy === 'date';
    const byAmount = state.settings.sortBy === 'amount';
    const asc = state.settings.sortDir === 'asc';
    html += `<div class="sortbar"><span class="small muted">Classer par</span>
      <button class="chip ${byDate || byAmount ? '' : 'is-active'}" data-action="sort" data-sort="cat">Catégorie</button>
      <button class="chip ${byDate ? 'is-active' : ''}" data-action="sort" data-sort="date" aria-label="Date${byDate ? (asc ? ', plus anciennes d\'abord' : ', plus récentes d\'abord') : ''}">Date ${byDate ? (asc ? '↑' : '↓') : ''}</button>
      <button class="chip ${byAmount ? 'is-active' : ''}" data-action="sort" data-sort="amount" aria-label="Montant${byAmount ? (asc ? ', plus petits d\'abord' : ', plus gros d\'abord') : ''}">Montant ${byAmount ? (asc ? '↑' : '↓') : ''}</button></div>`;

    if (byAmount) {
      // Liste unique triée par montant (à montant égal : par libellé).
      const list = items.slice().sort((a, b) => (asc ? a.amount - b.amount : b.amount - a.amount) || a.label.localeCompare(b.label, 'fr'));
      html += `<div class="group"><div class="group__head"><span>${asc ? 'Du plus petit au plus gros montant' : 'Du plus gros au plus petit montant'}</span></div>
        <div class="list">${list.map((it) => row(it, true)).join('')}</div></div>`;
      return html;
    }

    if (byDate) {
      // Regroupement par jour d'opération ; les opérations sans date viennent à la fin.
      const groups = {};
      for (const it of items) (groups[it.date || ''] = groups[it.date || ''] || []).push(it);
      const days = Object.keys(groups).filter(Boolean).sort();
      if (!asc) days.reverse();
      if (groups['']) days.push('');
      for (const d of days) {
        const list = groups[d].sort((a, b) => a.label.localeCompare(b.label, 'fr'));
        const net = list.reduce((a, it) => a + (it.type === 'revenu' ? it.amount : -it.amount), 0);
        let title = 'Sans date';
        if (d) { const [y, mo, da] = d.split('-').map(Number); title = new Date(y, mo - 1, da).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: d.slice(0, 7) === ui.viewing ? undefined : 'numeric' }); title = title.charAt(0).toUpperCase() + title.slice(1); }
        html += `<div class="group"><div class="group__head"><span>${esc(title)}</span><span class="sum num ${net < 0 ? 'muted' : 'pos'}">${net >= 0 ? '+' : ''}${money(net)}</span></div>
          <div class="list">${list.map((it) => row(it, true)).join('')}</div></div>`;
      }
      if (groups[''] && groups[''].length === items.length) html += `<p class="small muted" style="text-align:center">Aucune opération de ce mois n'a de date. Ajoutez-la en touchant une opération.</p>`;
      return html;
    }

    // Regroupement par catégorie
    const groups = {};
    for (const it of items) (groups[it.cat] = groups[it.cat] || []).push(it);
    const order = Object.keys(groups).sort((a, b) => {
      if (a === CARRY) return -1; if (b === CARRY) return 1;
      return catById(a).name.localeCompare(catById(b).name, 'fr');
    });
    for (const cid of order) {
      const c = catById(cid);
      const list = groups[cid].sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.label.localeCompare(b.label, 'fr'));
      const sum = list.reduce((a, it) => a + it.amount, 0);
      html += `<div class="group"><div class="group__head"><span>${c.icon}</span><span>${esc(c.name)}</span><span class="sum num muted">${money(sum)}</span>
        ${c.budget > 0 ? `<span class="pill">budget ${money(c.budget, { short: true })}</span>` : ''}</div><div class="list">
        ${list.map((it) => row(it, false)).join('')}</div></div>`;
    }
    return html;
  }

  function renderHistory() {
    const keys = visibleKeys();
    const all = keys.map((k) => ({ k, ...monthStats(k), closed: state.months[k].closed, planned: !!state.months[k].planned }));
    const stats = all.filter((s) => !s.planned);
    const max = Math.max(1, ...stats.map((s) => Math.max(s.inPlan, s.outPlan)));
    const avgOut = stats.reduce((a, s) => a + s.outPlan, 0) / Math.max(1, stats.length);
    const avgReste = stats.reduce((a, s) => a + s.reste, 0) / Math.max(1, stats.length);
    const cur = state.months[state.current];

    let html = `<div class="card"><div class="hist-chart">${all.map((s) => `<button class="hist-col ${s.k === ui.viewing ? 'is-current' : ''}" data-action="goto" data-key="${s.k}" style="border:0;background:none" aria-label="${esc(monthName(s.k))}">
        <div class="hist-bars"><span class="in" style="${s.planned ? 'opacity:.45;' : ''}"height:${(s.inPlan / max * 100).toFixed(1)}%"></span><span class="out" style="${s.planned ? 'opacity:.45;' : ''}"height:${(s.outPlan / max * 100).toFixed(1)}%"></span></div>
        <span class="hist-m">${esc(monthName(s.k, 'short'))}</span></button>`).join('')}</div>
      <div class="chart-legend"><span><i style="background:var(--green)"></i>Revenus</span><span><i style="background:var(--olive-2)"></i>Dépenses</span></div></div>
      <div class="tiles">
        <div class="tile"><div class="tile__label">Dépenses moyennes</div><div class="tile__value num">${money(avgOut)}</div><div class="tile__hint">sur ${stats.length} mois</div></div>
        <div class="tile"><div class="tile__label">Reste moyen</div><div class="tile__value num ${avgReste < 0 ? 'neg' : 'pos'}">${money(avgReste)}</div><div class="tile__hint">par mois</div></div>
      </div>
      <div class="card" style="margin-top:12px">
        <b>Passer au mois suivant</b>
        <p class="small muted" style="margin:6px 0 12px">Clôture et sauvegarde ${esc(monthName(state.current))}, puis crée ${esc(monthName(addMonths(state.current, 1)))} avec vos opérations récurrentes${state.settings.carryOver ? ' et le report du solde' : ''}.</p>
        <button class="btn btn-block btn-olive" data-action="close-month" data-key="${state.current}" ${cur.closed ? 'disabled' : ''}>🔒 Clôturer ${esc(monthName(state.current))}</button>
      </div>
      <div class="card" style="margin-top:12px">
        <label class="switch-row" style="padding-top:0"><span class="switch-row__text">Afficher les 6 mois suivants<small>Préremplis avec vos opérations récurrentes, modifiables</small></span>
          <span class="switch"><input type="checkbox" data-setting="showFuture" ${state.settings.showFuture ? 'checked' : ''}><span></span></span></label>
        <button class="btn btn-block" data-action="import-month">⬆ Importer un mois complet</button>
        <p class="small muted" style="margin:8px 0 0">Depuis un classeur Excel / Google Sheets (.xlsx), un fichier .csv ou des lignes copiées-collées.</p>
      </div>
      <h2 class="section-title">Mois</h2><div class="list">`;
    html += all.slice().reverse().map((s) => `<div class="row">
      <div class="row__ico" style="background:var(--olive-soft)">${s.planned ? '📅' : s.closed ? '🔒' : '📂'}</div>
      <button class="row__main" data-action="goto" data-key="${s.k}">
        <div class="row__title" style="text-transform:capitalize;white-space:normal">${esc(monthName(s.k))}</div>
        <div class="row__meta num"><span>+${money(s.inPlan, { short: true })}</span><span>−${money(s.outPlan, { short: true })}</span><span>${s.count} op.</span></div>
      </button>
      <span class="row__amount num ${s.reste < 0 ? 'neg' : 'pos'}">${money(s.reste)}</span>
      <button class="btn btn-ghost btn-sm" data-action="month-menu" data-key="${s.k}" aria-label="Actions pour ${esc(monthName(s.k))}">⋯</button>
    </div>`).join('');
    html += `</div>
      <div class="btn-row"><button class="btn btn-ghost" data-action="new-past-month">+ Ajouter un mois passé</button></div>`;
    return html;
  }

  function renderSettings() {
    const st = state.settings;
    const sw = (key, label, hint) => `<label class="switch-row"><span class="switch-row__text">${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <span class="switch"><input type="checkbox" data-setting="${key}" ${st[key] ? 'checked' : ''}><span></span></span></label>`;
    const catList = (type) => state.categories.filter((c) => c.type === type).map((c) => `<div class="cat-row">
      <div class="row__ico" style="background:${hexA(c.color, .18)}">${c.icon}</div>
      <div class="cat-row__name"><b>${esc(c.name)}</b>${c.budget > 0 ? `<small>Budget : ${money(c.budget)} / mois</small>` : ''}</div>
      <button class="btn btn-ghost btn-sm" data-action="edit-cat" data-id="${c.id}">Modifier</button></div>`).join('');

    return `${accountCard()}<h2 class="section-title">Paye & calculs</h2><div class="card">
      <label class="field" style="margin-top:0"><span class="field__label">Jour de paye (dans le mois)</span>
        <input class="input" type="number" min="1" max="31" inputmode="numeric" value="${st.payDay}" data-setting-num="payDay"></label>
      ${sw('payWeekendShift', 'Paye avancée si week-end', 'Le samedi ou dimanche devient le vendredi')}
      ${sw('carryOver', 'Reporter le solde', 'Le reste du mois clôturé est ajouté au mois suivant')}
      <label class="field"><span class="field__label">Seuil d'alerte du reste à vivre</span>
        <input class="input" type="text" inputmode="decimal" value="${st.minReste}" data-setting-num="minReste"></label>
      <label class="field"><span class="field__label">Devise</span>
        <select class="input" data-setting-sel="currency">${['EUR', 'CHF', 'CAD', 'USD', 'GBP', 'XPF', 'XOF', 'MAD'].map((c) => `<option ${st.currency === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
    </div>

    <h2 class="section-title">Catégories de dépenses</h2><div class="card">${catList('depense')}
      <button class="btn btn-ghost btn-block" style="margin-top:10px" data-action="new-cat" data-type="depense">+ Nouvelle catégorie de dépense</button></div>
    <h2 class="section-title">Catégories de revenus</h2><div class="card">${catList('revenu')}
      <button class="btn btn-ghost btn-block" style="margin-top:10px" data-action="new-cat" data-type="revenu">+ Nouvelle catégorie de revenu</button></div>

    <h2 class="section-title">Affichage</h2><div class="card">
      <label class="field" style="margin-top:0"><span class="field__label">Thème</span>
        <select class="input" data-setting-sel="theme"><option value="auto" ${st.theme === 'auto' ? 'selected' : ''}>Automatique</option><option value="light" ${st.theme === 'light' ? 'selected' : ''}>Clair</option><option value="dark" ${st.theme === 'dark' ? 'selected' : ''}>Sombre</option></select></label>
      ${sw('showPerDay', 'Montant disponible par jour')}
      ${sw('showDonut', 'Répartition des dépenses')}
      ${sw('showBudgets', 'Budgets par catégorie')}
      ${sw('showForecast', 'Graphique des prévisions sur 6 mois')}
      ${sw('showFuture', 'Afficher les 6 mois suivants', 'Mois préremplis avec les récurrents, consultables et modifiables')}
    </div>

    <h2 class="section-title">Sauvegarde des données</h2><div class="card">
      <p class="small muted" style="margin-top:0">Vos données restent sur cet appareil. Exportez-les régulièrement pour les conserver ou les transférer sur un autre téléphone.</p>
      <div class="btn-row" style="margin-top:0"><button class="btn" data-action="export-json">⬇ Sauvegarder</button><button class="btn btn-ghost" data-action="import-json">⬆ Restaurer</button></div>
      <button class="btn btn-ghost btn-block" style="margin-top:10px" data-action="export-csv">Exporter le mois affiché (tableur CSV)</button>
      <button class="btn btn-danger btn-block" style="margin-top:10px" data-action="reset">Tout effacer</button>
      <input type="file" accept="application/json,.json" id="import-file" hidden>
    </div>
    <p class="small muted" style="text-align:center;margin-top:20px">Mon Budget · données locales, aucun compte requis</p>`;
  }

  // ------------------------------------------------------------------ Feuilles (modales)
  const sheet = $('#sheet'), backdrop = $('#sheet-backdrop');
  let lastFocus = null;
  function openSheet(html) {
    if (sheet.hidden) lastFocus = document.activeElement;
    sheet.innerHTML = `<div class="sheet__grip"></div>${html}`;
    sheet.hidden = false; backdrop.hidden = false;
    document.body.style.overflow = 'hidden';
    const f = sheet.querySelector('[autofocus]') || sheet.querySelector('input,button');
    if (f) setTimeout(() => f.focus(), 60);
  }
  function closeSheet() {
    sheet.hidden = true; backdrop.hidden = true; sheet.innerHTML = '';
    document.body.style.overflow = '';
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  let draft = null;
  function openItemSheet(item) {
    const m = state.months[ui.viewing];
    const isNew = !item;
    const defType = ui.tab === 'moves' && ui.filter === 'revenu' ? 'revenu' : 'depense';
    const now = new Date();
    const defDate = ui.viewing === todayKey() ? isoDate(now) : `${ui.viewing}-01`;
    draft = item ? { ...item } : { id: uid(), type: defType, cat: '', label: '', amount: '', recurring: false, done: true, date: defDate, endMonth: '', note: '' };
    if (!draft.cat) draft.cat = (state.categories.find((c) => c.type === draft.type) || {}).id || '';
    renderItemSheet(isNew, m.closed);
  }

  function renderItemSheet(isNew, locked) {
    const d = draft;
    const cats = state.categories.filter((c) => c.type === d.type);
    const isCarry = d.cat === CARRY;
    // Suggestions issues de l'historique (libellés déjà saisis)
    const seen = new Map();
    Object.keys(state.months).sort().forEach((k) => state.months[k].items.forEach((it) => { if (it.cat !== CARRY) seen.set(it.label, it); }));
    const sugg = [...seen.keys()].slice(-200);

    openSheet(`<h2 class="sheet__title">${isNew ? 'Nouvelle opération' : 'Modifier l\'opération'}<button class="sheet__close" data-action="close-sheet" aria-label="Fermer">✕</button></h2>
      ${locked ? '<div class="alert info"><span>🔒</span><span>Ce mois est clôturé : les modifications restent possibles mais ne changent pas le report déjà effectué.</span></div>' : ''}
      ${isCarry ? '' : `<div class="segmented" style="margin-top:10px">
        <button type="button" class="${d.type === 'depense' ? 'is-active' : ''}" data-action="set-type" data-type="depense">− Dépense</button>
        <button type="button" class="${d.type === 'revenu' ? 'is-active' : ''}" data-action="set-type" data-type="revenu">+ Revenu</button></div>`}
      <form id="item-form" autocomplete="off">
        <input class="amount-input num ${d.type === 'revenu' ? 'pos' : ''}" name="amount" inputmode="decimal" placeholder="0,00 ${esc(state.settings.currency === 'EUR' ? '€' : state.settings.currency)}" value="${d.amount === '' ? '' : String(d.amount).replace('.', ',')}" aria-label="Montant" ${isNew ? 'autofocus' : ''} required>
        <label class="field"><span class="field__label">Libellé</span>
          <input class="input" name="label" list="label-sugg" placeholder="${d.type === 'revenu' ? 'Ex : Salaire' : 'Ex : Courses, Loyer…'}" value="${esc(d.label)}" required></label>
        <datalist id="label-sugg">${sugg.map((l) => `<option value="${esc(l)}">`).join('')}</datalist>
        ${isCarry ? '' : `<div class="field"><span class="field__label">Catégorie</span><div class="chips">
          ${cats.map((c) => `<button type="button" class="chip ${d.cat === c.id ? 'is-active' : ''}" data-action="set-cat" data-id="${c.id}">${c.icon} ${esc(c.name)}</button>`).join('')}</div></div>`}
        <label class="field"><span class="field__label">Date</span><input class="input" type="date" name="date" value="${esc(d.date || '')}"></label>
        <div class="field" style="margin-top:8px">
          <label class="switch-row"><span class="switch-row__text">${d.type === 'revenu' ? 'Reçu' : 'Payé'} (pointé)<small>Cochez quand l'opération apparaît sur votre compte</small></span><span class="switch"><input type="checkbox" name="done" ${d.done ? 'checked' : ''}><span></span></span></label>
          ${isCarry ? '' : `<label class="switch-row"><span class="switch-row__text">Récurrent chaque mois<small>Reporté automatiquement sur les mois suivants non clôturés</small></span><span class="switch"><input type="checkbox" name="recurring" ${d.recurring ? 'checked' : ''} data-action="toggle-rec"><span></span></span></label>`}
        </div>
        <label class="field" id="end-field" ${d.recurring ? '' : 'hidden'}><span class="field__label">Dernier mois (facultatif, ex. fin d'un crédit)</span><input class="input" type="month" name="endMonth" value="${esc(d.endMonth || '')}"></label>
        <label class="field"><span class="field__label">Note (facultatif)</span><input class="input" name="note" value="${esc(d.note || '')}"></label>
        <div class="btn-row">${isNew ? '' : '<button type="button" class="btn btn-danger" data-action="delete-item">Supprimer</button>'}<button class="btn" type="submit">${isNew ? 'Ajouter' : 'Enregistrer'}</button></div>
        ${isNew ? '<button type="button" class="btn btn-ghost btn-block" style="margin-top:10px" data-action="save-and-new">Ajouter et saisir une autre</button>' : ''}
      </form>`);
    sheet.dataset.isNew = isNew ? '1' : '';
  }

  // Lit le formulaire dans le brouillon (sans valider).
  function syncDraft() {
    const f = $('#item-form'); if (!f) return;
    draft.amount = f.amount.value;
    draft.label = f.label.value;
    draft.date = f.date.value;
    draft.done = f.done.checked;
    if (f.recurring) draft.recurring = f.recurring.checked;
    draft.endMonth = f.endMonth.value;
    draft.note = f.note.value;
  }

  function commitDraft() {
    syncDraft();
    const amount = parseAmount(draft.amount);
    if (!Number.isFinite(amount) || amount <= 0) { toast('Indiquez un montant valide'); $('#item-form').amount.focus(); return false; }
    if (!draft.label.trim()) { toast('Indiquez un libellé'); $('#item-form').label.focus(); return false; }
    const item = { ...draft, amount, label: draft.label.trim(), note: draft.note.trim(), endMonth: draft.recurring ? draft.endMonth : '' };
    const m = state.months[ui.viewing];
    const i = m.items.findIndex((x) => x.id === item.id);
    const before = i >= 0 ? m.items[i] : null;
    if (i >= 0) m.items[i] = item; else m.items.push(item);
    lastSpread = spreadRecurring(ui.viewing, item, before);
    save();
    return true;
  }

  // Report automatique d'une opération récurrente sur les mois suivants encore ouverts.
  // Une copie est repérée par son type et son libellé ; les copies déjà pointées ne sont jamais modifiées.
  let lastSpread = 0;
  function spreadRecurring(fromKey, item, before) {
    if (item.cat === CARRY || !(item.recurring || (before && before.recurring))) return 0;
    const sig = (it) => it.type + '|' + norm(it.label);
    const sigs = new Set([sig(item)]); if (before) sigs.add(sig(before));
    const day = item.date ? Number(item.date.slice(8, 10)) : 0;
    let touched = 0;
    Object.keys(state.months).filter((k) => k > fromKey && !state.months[k].closed).sort().forEach((k) => {
      const mm = state.months[k];
      const matches = mm.items.filter((x) => x.cat !== CARRY && sigs.has(sig(x)));
      if (matches.some((x) => x.done)) return; // déjà passée ce mois-là : on n'y touche pas
      const keep = item.recurring && !(item.endMonth && item.endMonth < k);
      const [y, mo] = k.split('-').map(Number);
      const date = day ? `${k}-${String(Math.min(day, new Date(y, mo, 0).getDate())).padStart(2, '0')}` : '';
      if (!keep) {
        if (matches.length) { mm.items = mm.items.filter((x) => !matches.includes(x)); touched++; }
        return;
      }
      const fields = { type: item.type, cat: item.cat, label: item.label, amount: item.amount, recurring: true, endMonth: item.endMonth, note: item.note, date };
      if (matches.length) {
        const [first, ...dups] = matches;
        const changed = Object.keys(fields).some((f) => first[f] !== fields[f]);
        Object.assign(first, fields);
        if (dups.length) mm.items = mm.items.filter((x) => !dups.includes(x));
        if (changed || dups.length) touched++;
      } else {
        mm.items.push({ ...fields, id: uid(), done: false }); touched++;
      }
    });
    return touched;
  }

  function openCatSheet(cat, type) {
    const isNew = !cat;
    const c = cat ? { ...cat } : { id: uid(), name: '', icon: type === 'revenu' ? '💶' : '🏷️', color: PALETTE[state.categories.length % PALETTE.length], type, budget: 0 };
    const icons = ['🏠', '🛒', '🚗', '⛽', '🩺', '💊', '🎒', '👶', '📱', '💡', '💧', '💳', '🐷', '🎉', '🍽️', '👕', '🐶', '🎁', '✈️', '📚', '🏋️', '🛠️', '💼', '🏛️', '↩️', '💶', '📦', '🏷️'];
    openSheet(`<h2 class="sheet__title">${isNew ? 'Nouvelle catégorie' : 'Modifier la catégorie'}<button class="sheet__close" data-action="close-sheet" aria-label="Fermer">✕</button></h2>
      <form id="cat-form" data-id="${c.id}" data-type="${c.type}" data-new="${isNew ? 1 : ''}">
        <label class="field"><span class="field__label">Nom</span><input class="input" name="name" value="${esc(c.name)}" required ${isNew ? 'autofocus' : ''}></label>
        <div class="field"><span class="field__label">Icône</span><input type="hidden" name="icon" value="${esc(c.icon)}"><div class="chips">${icons.map((i) => `<button type="button" class="chip ${c.icon === i ? 'is-active' : ''}" data-action="pick-icon" data-icon="${i}">${i}</button>`).join('')}</div></div>
        <div class="field"><span class="field__label">Couleur</span><input type="hidden" name="color" value="${c.color}"><div class="swatches">${PALETTE.map((p) => `<button type="button" class="swatch ${c.color === p ? 'is-active' : ''}" style="background:${p}" data-action="pick-color" data-color="${p}" aria-label="Couleur ${p}"></button>`).join('')}</div></div>
        ${c.type === 'depense' ? `<label class="field"><span class="field__label">Budget mensuel (0 = aucun)</span><input class="input" name="budget" inputmode="decimal" value="${c.budget ? String(c.budget).replace('.', ',') : ''}" placeholder="0"></label>` : ''}
        <div class="btn-row">${isNew ? '' : '<button type="button" class="btn btn-danger" data-action="delete-cat">Supprimer</button>'}<button class="btn" type="submit">Enregistrer</button></div>
      </form>`);
  }

  function confirmSheet(title, text, okLabel, onOk, danger) {
    openSheet(`<h2 class="sheet__title">${esc(title)}<button class="sheet__close" data-action="close-sheet" aria-label="Fermer">✕</button></h2>
      <p class="muted">${text}</p>
      <div class="btn-row"><button class="btn btn-ghost" data-action="close-sheet">Annuler</button><button class="btn ${danger ? 'btn-danger' : 'btn-olive'}" data-action="confirm-ok">${esc(okLabel)}</button></div>`);
    pendingConfirm = onOk;
  }
  let pendingConfirm = null;


  // ------------------------------------------------------------------ Import d'un mois complet
  const norm = (v) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const truthy = (v) => v === true || v === 1 || ['true', 'vrai', 'oui', 'x', '1', 'yes', '✓', '☑'].includes(norm(v));
  const MONTHS_FR = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];
  // Lecteur Excel (SheetJS 0.18.5, Apache-2.0), chargé seulement au premier import d'un classeur.
  const XLSX_URL = 'vendor/xlsx.full.min.js';
  let imp = null; // { wb, sheetNames, rows, source }

  function parseDelimited(text) {
    const first = text.split(/\r?\n/).find((l) => l.trim()) || '';
    const d = first.includes('\t') ? '\t' : (first.split(';').length >= first.split(',').length ? ';' : ',');
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
      if (c === '"' && cell === '') q = true;
      else if (c === d) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  function loadSheetJS() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = XLSX_URL;
      s.onload = () => res(window.XLSX); s.onerror = () => rej(new Error('xlsx'));
      document.head.appendChild(s);
    });
  }

  // Transforme un tableau de lignes en opérations, d'après les en-têtes (Catégorie, Libellé, Montant…).
  function rowsToItems(rows, opts) {
    const hi = rows.findIndex((r) => r.some((c) => /libell/.test(norm(c))));
    const header = hi >= 0 ? rows[hi].map(norm) : [];
    const col = (re, fallback) => { const i = header.findIndex((h) => re.test(h)); return i >= 0 ? i : fallback; };
    const C = {
      cat: col(/categ|origine/, hi >= 0 ? 0 : 0), label: col(/libell/, 1), amount: col(/montant/, 2),
      rec: col(/recurr/, 3), done: col(/termin|point/, 4), date: col(/^date|operation/, -1), type: col(/^type/, -1),
    };
    const items = [], newCats = new Map(); let skipped = 0;
    const findCat = (name, type) => {
      const n = norm(name);
      if (!n) return null;
      return state.categories.find((c) => norm(c.name) === n && c.type === type) || state.categories.find((c) => norm(c.name) === n)
        || [...newCats.values()].find((c) => norm(c.name) === n) || null;
    };
    const fallback = (type) => state.categories.find((c) => c.type === type && /autre/.test(norm(c.name))) || state.categories.find((c) => c.type === type);
    for (const r of rows.slice(hi + 1)) {
      const label = String(r[C.label] ?? '').replace(/\s+/g, ' ').trim();
      const raw = r[C.amount];
      let amount = typeof raw === 'number' ? Math.round(raw * 100) / 100 : parseAmount(String(raw ?? '').replace(/[€$£]|EUR/g, ''));
      if (!label && !Number.isFinite(amount)) continue;
      if (!label || !Number.isFinite(amount) || amount === 0) { skipped++; continue; }
      let type = C.type >= 0 && /^rev|^entr|^cred/.test(norm(r[C.type])) ? 'revenu' : opts.type;
      if (amount < 0) { amount = -amount; type = type === 'revenu' ? 'depense' : 'revenu'; }
      const isCarry = /^solde (precedent|de )/.test(norm(label));
      let cat;
      if (isCarry) cat = CARRY;
      else {
        const name = String(r[C.cat] ?? '').replace(/\s+/g, ' ').trim();
        const looksLikeId = /^[A-Za-z0-9_-]{18,}$/.test(name);
        let c = looksLikeId ? null : findCat(name, type);
        if (!c && name && !looksLikeId && opts.createCats) {
          c = { id: uid(), name, icon: type === 'revenu' ? '💶' : '🏷️', color: PALETTE[(state.categories.length + newCats.size) % PALETTE.length], type, budget: 0 };
          newCats.set(c.id, c);
        }
        cat = (c || fallback(type) || {}).id;
      }
      let date = '';
      const dv = C.date >= 0 ? r[C.date] : null;
      if (dv instanceof Date && !isNaN(dv)) date = isoDate(dv);
      else if (typeof dv === 'string') { const m = dv.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/) || []; const iso = dv.match(/^(\d{4})-(\d{2})-(\d{2})/); date = iso ? iso[0] : m[3] ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; }
      items.push({
        id: uid(), type, cat, label: isCarry ? 'Solde précédent' : label, amount,
        recurring: isCarry ? false : (C.rec >= 0 ? truthy(r[C.rec]) : false),
        done: C.done >= 0 && r[C.done] !== undefined && r[C.done] !== '' ? truthy(r[C.done]) : true,
        date, endMonth: '', note: '',
      });
    }
    return { items, newCats: [...newCats.values()], skipped, headerFound: hi >= 0 };
  }

  function openImportSheet() {
    imp = { wb: null, sheetNames: [], rows: null };
    const keys = Object.keys(state.months).sort();
    const def = addMonths(keys[0], -1);
    openSheet(`<h2 class="sheet__title">Importer un mois<button class="sheet__close" data-action="close-sheet" aria-label="Fermer">✕</button></h2>
      <p class="small muted">Colonnes reconnues : Catégorie, Libellé, Montant, Récurrent ?, Terminé (et Date ou Type si présents). La ligne d'en-tête est détectée automatiquement.</p>
      <label class="field"><span class="field__label">Mois concerné</span><input class="input" type="month" id="imp-month" value="${def}"></label>
      <label class="field"><span class="field__label">Fichier (.xlsx, .csv)</span><input class="input" type="file" id="imp-file" accept=".xlsx,.xls,.ods,.csv,.tsv,.txt"></label>
      <label class="field" id="imp-sheet-field" hidden><span class="field__label">Feuille du classeur</span><select class="input" id="imp-sheet"></select></label>
      <label class="field"><span class="field__label">… ou collez les lignes copiées depuis votre tableur</span><textarea class="input" id="imp-paste" rows="4" placeholder="Catégorie	Libellé	Montant	Récurrent?	Terminé"></textarea></label>
      <label class="field"><span class="field__label">Les montants sont des</span><select class="input" id="imp-type"><option value="depense">Dépenses</option><option value="revenu">Revenus</option></select></label>
      <label class="switch-row"><span class="switch-row__text">Créer les catégories inconnues<small>Sinon elles sont rangées dans « Autres »</small></span><span class="switch"><input type="checkbox" id="imp-create" checked><span></span></span></label>
      <div id="imp-preview" class="card" style="background:var(--bg);box-shadow:none;margin-top:8px"><span class="small muted">Choisissez un fichier ou collez des lignes pour voir l'aperçu.</span></div>
      <div id="imp-mode-field" class="field" hidden><span class="field__label">Ce mois contient déjà des opérations</span>
        <select class="input" id="imp-mode"><option value="add">Ajouter aux opérations existantes</option><option value="replace">Remplacer les opérations du mois</option></select></div>
      <label class="switch-row"><span class="switch-row__text">Marquer le mois comme clôturé</span><span class="switch"><input type="checkbox" id="imp-closed" checked><span></span></span></label>
      <div class="btn-row"><button class="btn btn-ghost" data-action="close-sheet">Annuler</button><button class="btn" data-action="import-confirm" id="imp-go" disabled>Importer</button></div>`);
    $('#imp-closed').checked = def < state.current;
    updateImportPreview();
  }

  function pickSheetFor(monthKeyValue) {
    const sel = $('#imp-sheet'); if (!sel || !imp.sheetNames.length) return;
    const mName = MONTHS_FR[Number(monthKeyValue.slice(5, 7)) - 1];
    const hit = imp.sheetNames.find((n) => norm(n) === mName) || imp.sheetNames.find((n) => norm(n).startsWith(mName));
    if (hit) sel.value = hit;
  }

  function currentImportRows() {
    const paste = $('#imp-paste').value;
    if (paste.trim()) return parseDelimited(paste);
    if (imp.wb) { const ws = imp.wb.Sheets[$('#imp-sheet').value]; return ws ? window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' }) : null; }
    return imp.rows;
  }

  function updateImportPreview() {
    const box = $('#imp-preview'); if (!box) return;
    const key = $('#imp-month').value;
    const existing = key && state.months[key] && state.months[key].items.length;
    $('#imp-mode-field').hidden = !existing;
    const rows = currentImportRows();
    if (!rows) { $('#imp-go').disabled = true; return; }
    const res = rowsToItems(rows, { type: $('#imp-type').value, createCats: $('#imp-create').checked });
    imp.result = res;
    const out = res.items.filter((i) => i.type === 'depense'), inc = res.items.filter((i) => i.type === 'revenu');
    const sum = (a) => a.reduce((t, i) => t + i.amount, 0);
    box.innerHTML = res.items.length ? `<b>${res.items.length} opération${res.items.length > 1 ? 's' : ''} pour ${esc(key ? monthName(key) : '?')}</b>
      <div class="small num" style="margin-top:4px">${out.length} dépense${out.length > 1 ? 's' : ''} : ${money(sum(out))}${inc.length ? ` · ${inc.length} revenu${inc.length > 1 ? 's' : ''} : ${money(sum(inc))}` : ''}</div>
      ${res.newCats.length ? `<div class="small" style="margin-top:4px">Nouvelles catégories : ${res.newCats.map((c) => esc(c.name)).join(', ')}</div>` : ''}
      ${res.skipped ? `<div class="small muted" style="margin-top:4px">${res.skipped} ligne${res.skipped > 1 ? 's' : ''} ignorée${res.skipped > 1 ? 's' : ''} (montant nul ou vide)</div>` : ''}
      <ul class="small muted" style="margin:6px 0 0;padding-left:18px">${res.items.slice(0, 5).map((i) => `<li>${esc((res.newCats.find((c) => c.id === i.cat) || catById(i.cat)).name)} · ${esc(i.label)} · ${money(i.amount)}${i.recurring ? ' ↻' : ''}</li>`).join('')}${res.items.length > 5 ? '<li>…</li>' : ''}</ul>`
      : `<span class="small neg">Aucune opération reconnue. Vérifiez que la feuille contient une colonne « Libellé » et une colonne « Montant ».</span>`;
    $('#imp-go').disabled = !res.items.length || !key;
  }

  function commitImport() {
    const key = $('#imp-month').value, res = imp.result;
    if (!key || !res || !res.items.length) return;
    const replace = !$('#imp-mode-field').hidden && $('#imp-mode').value === 'replace';
    state.categories.push(...res.newCats);
    const m = ensureMonth(key);
    m.planned = false;
    m.items = replace ? res.items : m.items.concat(res.items);
    m.closed = $('#imp-closed').checked;
    if (!state.months[state.current] || (key > state.current && !m.closed)) state.current = key;
    save(); closeSheet();
    ui.viewing = key; ui.tab = 'history'; render();
    toast(`${res.items.length} opérations importées dans ${monthName(key)}`);
  }

  function openMonthMenu(key) {
    const mm = state.months[key];
    const canDelete = Object.keys(state.months).length > 1;
    openSheet(`<h2 class="sheet__title" style="text-transform:capitalize">${esc(monthName(key))}<button class="sheet__close" data-action="close-sheet" aria-label="Fermer">✕</button></h2>
      <p class="small muted">${mm.items.length} opération${mm.items.length > 1 ? 's' : ''} · reste ${money(monthStats(key).reste)}${mm.planned ? ' · mois prévisionnel' : ''}</p>
      <div style="display:grid;gap:10px;margin-top:12px">
        <button class="btn btn-ghost btn-block" data-action="goto" data-key="${key}">Ouvrir le mois</button>
        ${mm.closed ? `<button class="btn btn-ghost btn-block" data-action="reopen" data-key="${key}">Rouvrir le mois</button>` : ''}
        ${mm.planned ? `<button class="btn btn-ghost btn-block" data-action="refill-month" data-key="${key}">Re-remplir avec les récurrents actuels</button>` : ''}
        <button class="btn btn-ghost btn-block" data-action="import-into" data-key="${key}">Importer des opérations dans ce mois</button>
        ${canDelete ? `<button class="btn btn-danger btn-block" data-action="delete-month" data-key="${key}">Supprimer ce mois</button>` : ''}
      </div>`);
  }

  // ------------------------------------------------------------------ Toast
  let toastTimer;
  function toast(msg, actionLabel, onAction) {
    const t = $('#toast');
    t.innerHTML = `<span>${esc(msg)}</span>${actionLabel ? `<button>${esc(actionLabel)}</button>` : ''}`;
    t.hidden = false;
    if (actionLabel) t.querySelector('button').onclick = () => { onAction(); t.hidden = true; };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, actionLabel ? 5000 : 2600);
  }

  // ------------------------------------------------------------------ Export / import
  function download(name, content, type) {
    const blob = new Blob([content], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function exportCSV() {
    const m = state.months[ui.viewing];
    const rows = [['Type', 'Catégorie', 'Libellé', 'Montant', 'Date', 'Récurrent', 'Pointé', 'Fin', 'Note']];
    for (const it of m.items) rows.push([it.type === 'revenu' ? 'Revenu' : 'Dépense', catById(it.cat).name, it.label,
      String(it.type === 'revenu' ? it.amount : -it.amount).replace('.', ','), it.date || '', it.recurring ? 'Oui' : 'Non', it.done ? 'Oui' : 'Non', it.endMonth || '', it.note || '']);
    const s = monthStats(ui.viewing);
    rows.push([], ['', '', 'Total revenus', String(s.inPlan).replace('.', ',')], ['', '', 'Total dépenses', String(-s.outPlan).replace('.', ',')], ['', '', 'Reste à vivre', String(s.reste).replace('.', ',')]);
    const csv = '﻿' + rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
    download(`budget-${ui.viewing}.csv`, csv, 'text/csv;charset=utf-8');
  }

  // ------------------------------------------------------------------ Événements
  document.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-tab]');
    if (tab) { ui.tab = tab.dataset.tab; render(); window.scrollTo(0, 0); return; }
    const el = e.target.closest('[data-action]');
    if (!el) { if (e.target === backdrop) closeSheet(); return; }
    const a = el.dataset.action;
    const keys = visibleKeys();
    const m = state.months[ui.viewing];

    switch (a) {
      case 'prev-month': ui.viewing = keys[Math.max(0, keys.indexOf(ui.viewing) - 1)]; render(); break;
      case 'next-month': ui.viewing = keys[Math.min(keys.length - 1, keys.indexOf(ui.viewing) + 1)]; render(); break;
      case 'goto': if (!sheet.hidden) closeSheet(); ui.viewing = el.dataset.key; ui.tab = 'home'; render(); window.scrollTo(0, 0); break;
      case 'add': openItemSheet(null); break;
      case 'edit': openItemSheet(m.items.find((x) => x.id === el.dataset.id)); break;
      case 'toggle': {
        const it = m.items.find((x) => x.id === el.dataset.id);
        if (it) { it.done = !it.done; save(); render(); }
        break;
      }
      case 'filter': ui.filter = el.dataset.filter; render(); break;
      case 'sort': {
        const v = el.dataset.sort;
        if (v !== 'cat' && state.settings.sortBy === v) state.settings.sortDir = state.settings.sortDir === 'asc' ? 'desc' : 'asc';
        else if (v === 'amount') state.settings.sortDir = 'desc'; // nouveau tri par montant : les plus gros d'abord
        state.settings.sortBy = v; save(); render(); break;
      }
      case 'close-sheet': closeSheet(); break;
      case 'set-type': {
        syncDraft(); draft.type = el.dataset.type;
        draft.cat = (state.categories.find((c) => c.type === draft.type) || {}).id || '';
        renderItemSheet(sheet.dataset.isNew === '1', m.closed); break;
      }
      case 'set-cat': {
        syncDraft(); draft.cat = el.dataset.id;
        sheet.querySelectorAll('[data-action="set-cat"]').forEach((b) => b.classList.toggle('is-active', b === el)); break;
      }
      case 'toggle-rec': $('#end-field').hidden = !el.checked; break;
      case 'save-and-new': {
        if (commitDraft()) { const t = draft.type, c = draft.cat; toast('Opération ajoutée'); render(); openItemSheet(null); draft.type = t; draft.cat = c; renderItemSheet(true, m.closed); }
        break;
      }
      case 'delete-item': {
        const idx = m.items.findIndex((x) => x.id === draft.id);
        if (idx >= 0) {
          const [removed] = m.items.splice(idx, 1); save(); closeSheet(); render();
          toast('Opération supprimée', 'Annuler', () => { m.items.splice(idx, 0, removed); save(); render(); });
        }
        break;
      }
      case 'close-month': {
        const k = el.dataset.key;
        confirmSheet(`Clôturer ${monthName(k)} ?`,
          `Le mois sera sauvegardé dans l'historique. ${esc(monthName(addMonths(k, 1)))} sera créé avec vos opérations récurrentes (à pointer)${state.settings.carryOver ? ` et le report du solde (${esc(money(monthStats(k).reste))})` : ''}.`,
          'Clôturer', () => { const nk = closeMonth(k); ui.viewing = nk; ui.tab = 'home'; render(); toast(`Bienvenue en ${monthName(nk)} !`); });
        break;
      }
      case 'reopen': state.months[el.dataset.key].closed = false; save(); closeSheet(); render(); toast('Mois rouvert'); break;
      case 'month-menu': openMonthMenu(el.dataset.key); break;
      case 'import-month': openImportSheet(); break;
      case 'import-into': { const k = el.dataset.key; closeSheet(); openImportSheet(); $('#imp-month').value = k; $('#imp-closed').checked = k < state.current; updateImportPreview(); break; }
      case 'import-confirm': commitImport(); break;
      case 'refill-month': {
        const k = el.dataset.key;
        confirmSheet(`Re-remplir ${monthName(k)} ?`, `Les opérations de ce mois prévisionnel seront remplacées par les opérations récurrentes de ${esc(monthName(state.current))}.`, 'Re-remplir', () => {
          state.months[k].items = recurringFor(state.current, k); save(); render(); toast('Mois re-rempli');
        });
        break;
      }
      case 'delete-month': {
        const k = el.dataset.key; const n = state.months[k].items.length;
        confirmSheet(`Supprimer ${monthName(k)} ?`, `Le mois et ses ${n} opération${n > 1 ? 's' : ''} seront supprimés de l'historique.${k === state.current ? ' C\'est le mois en cours : le mois précédent redeviendra le mois en cours.' : ''}`, 'Supprimer', () => {
          const undo = deleteMonth(k); render();
          toast(`${monthName(k)} supprimé`, 'Annuler', () => { undo(); render(); });
        }, true);
        break;
      }
      case 'new-past-month': {
        const first = Object.keys(state.months).sort()[0]; const k = addMonths(first, -1);
        ensureMonth(k).closed = true; save(); ui.viewing = k; ui.tab = 'moves'; render();
        toast(`${monthName(k)} ajouté : saisissez ses opérations`); break;
      }
      case 'adjust-balance': openAdjustSheet(); break;
      case 'confirm-ok': { const fn = pendingConfirm; pendingConfirm = null; closeSheet(); if (fn) fn(); break; }
      case 'edit-cat': openCatSheet(state.categories.find((c) => c.id === el.dataset.id)); break;
      case 'new-cat': openCatSheet(null, el.dataset.type); break;
      case 'pick-icon': {
        $('#cat-form').icon.value = el.dataset.icon;
        sheet.querySelectorAll('[data-action="pick-icon"]').forEach((b) => b.classList.toggle('is-active', b === el)); break;
      }
      case 'pick-color': {
        $('#cat-form').color.value = el.dataset.color;
        sheet.querySelectorAll('[data-action="pick-color"]').forEach((b) => b.classList.toggle('is-active', b === el)); break;
      }
      case 'delete-cat': {
        const f = $('#cat-form'); const id = f.dataset.id;
        const used = Object.values(state.months).some((mm) => mm.items.some((it) => it.cat === id));
        const same = state.categories.filter((c) => c.type === f.dataset.type);
        if (same.length <= 1) { toast('Gardez au moins une catégorie'); break; }
        const fallback = same.find((c) => c.id !== id);
        confirmSheet('Supprimer la catégorie ?', used ? `Les opérations de cette catégorie seront déplacées vers « ${esc(fallback.name)} ».` : 'Cette catégorie n\'est utilisée par aucune opération.', 'Supprimer', () => {
          Object.values(state.months).forEach((mm) => mm.items.forEach((it) => { if (it.cat === id) it.cat = fallback.id; }));
          state.categories = state.categories.filter((c) => c.id !== id); save(); render();
        }, true);
        break;
      }
      case 'export-json':
        download(`mon-budget-sauvegarde-${isoDate(new Date())}.json`, JSON.stringify(state, null, 2), 'application/json');
        toast('Sauvegarde téléchargée'); break;
      case 'import-json': $('#import-file').click(); break;
      case 'export-csv': exportCSV(); break;
      case 'reset':
        confirmSheet('Tout effacer ?', 'Toutes les opérations, catégories et réglages seront supprimés de cet appareil. Pensez à sauvegarder avant.', 'Tout effacer', () => {
          state = freshState(); ui.viewing = state.current; fmtCache = {}; save(); render(); toast('Données réinitialisées');
        }, true);
        break;
    }
  });

  document.addEventListener('submit', (e) => {
    e.preventDefault();
    if (e.target.id === 'item-form') {
      if (commitDraft()) {
        const wasNew = sheet.dataset.isNew === '1'; closeSheet(); render();
        const n = lastSpread; lastSpread = 0;
        toast((wasNew ? 'Opération ajoutée' : 'Modifications enregistrées') + (n ? ` · mise à jour sur ${n} mois suivant${n > 1 ? 's' : ''}` : ''));
      }
    } else if (e.target.id === 'adjust-form') {
      const v = parseAmount(e.target.bank.value);
      if (!Number.isFinite(v)) { e.target.bank.focus(); return; }
      const diff = adjustBalance(v); closeSheet(); render();
      toast(diff ? `Solde ajusté (${diff > 0 ? '+' : '−'}${money(Math.abs(diff))})` : 'Le solde était déjà juste');
    } else if (e.target.id === 'cat-form') {
      const f = e.target;
      const name = f.name.value.trim(); if (!name) return;
      const budget = f.budget ? parseAmount(f.budget.value || '0') : 0;
      const cat = { id: f.dataset.id, name, icon: f.icon.value, color: f.color.value, type: f.dataset.type, budget: Number.isFinite(budget) && budget > 0 ? budget : 0 };
      const i = state.categories.findIndex((c) => c.id === cat.id);
      if (i >= 0) state.categories[i] = cat; else state.categories.push(cat);
      save(); closeSheet(); render(); toast('Catégorie enregistrée');
    }
  });

  // Saisie : suggestions de libellé -> pré-remplit catégorie et montant
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'imp-paste') { updateImportPreview(); return; }
    if (t.dataset.input === 'search') {
      ui.search = t.value; const pos = t.selectionStart; render();
      const s = $('[data-input="search"]'); s.focus(); s.setSelectionRange(pos, pos); return;
    }
    if (t.name === 'label' && t.form && t.form.id === 'item-form') {
      let found = null;
      Object.keys(state.months).sort().forEach((k) => state.months[k].items.forEach((it) => { if (it.label === t.value && it.cat !== CARRY) found = it; }));
      if (found) {
        syncDraft();
        draft.type = found.type; draft.cat = found.cat; draft.recurring = found.recurring;
        if (!parseAmount(draft.amount)) draft.amount = found.amount;
        renderItemSheet(sheet.dataset.isNew === '1', state.months[ui.viewing].closed);
        const l = $('#item-form').label; l.focus(); l.setSelectionRange(l.value.length, l.value.length);
      }
    }
  });

  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'imp-file' && t.files[0]) {
      const f = t.files[0]; const isText = /\.(csv|tsv|txt)$/i.test(f.name);
      const box = $('#imp-preview');
      if (isText) {
        const rd = new FileReader();
        rd.onload = () => { imp.wb = null; imp.rows = parseDelimited(String(rd.result)); $('#imp-sheet-field').hidden = true; updateImportPreview(); };
        rd.readAsText(f);
      } else {
        box.innerHTML = '<span class="small muted">Lecture du classeur…</span>';
        Promise.all([loadSheetJS(), f.arrayBuffer()]).then(([X, buf]) => {
          imp.wb = X.read(buf, { type: 'array', cellDates: true }); imp.rows = null;
          imp.sheetNames = imp.wb.SheetNames;
          $('#imp-sheet').innerHTML = imp.sheetNames.map((n) => `<option>${esc(n)}</option>`).join('');
          $('#imp-sheet-field').hidden = false; pickSheetFor($('#imp-month').value); updateImportPreview();
        }).catch(() => { box.innerHTML = '<span class="small neg">Impossible de lire ce classeur (connexion nécessaire la première fois). Essayez l\'export .csv ou le copier-coller.</span>'; });
      }
      return;
    }
    if (t.id === 'imp-month') { $('#imp-closed').checked = t.value < state.current; pickSheetFor(t.value); updateImportPreview(); return; }
    if (['imp-sheet', 'imp-type', 'imp-create', 'imp-mode'].includes(t.id)) { updateImportPreview(); return; }
    if (t.dataset.setting) { state.settings[t.dataset.setting] = t.checked; save(); render(); }
    else if (t.dataset.settingSel) { state.settings[t.dataset.settingSel] = t.value; fmtCache = {}; save(); render(); }
    else if (t.dataset.settingNum) {
      let v = parseAmount(t.value);
      if (t.dataset.settingNum === 'payDay') v = Math.min(31, Math.max(1, Math.round(v || 1)));
      state.settings[t.dataset.settingNum] = Number.isFinite(v) ? v : 0; save(); render(); toast('Réglage enregistré');
    } else if (t.id === 'import-file' && t.files[0]) {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const s = JSON.parse(reader.result);
          if (!s.months || !s.categories) throw new Error('format');
          confirmSheet('Restaurer cette sauvegarde ?', `${Object.keys(s.months).length} mois seront chargés et remplaceront les données actuelles.`, 'Restaurer', () => {
            state = s; state.settings = { ...DEFAULT_SETTINGS, ...(s.settings || {}) };
            ui.viewing = state.current; fmtCache = {}; save(); render(); toast('Sauvegarde restaurée');
          });
        } catch (err) { toast('Fichier de sauvegarde invalide'); }
        t.value = '';
      };
      reader.readAsText(t.files[0]);
    }
  });

  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !sheet.hidden) closeSheet(); });


  // ------------------------------------------------------------------ Compte & synchronisation Google Sheets
  // Chaque modification est envoyée au classeur de l'utilisateur ; le classeur est relu
  // régulièrement et toute modification faite dans Google Sheets met l'application à jour.
  const sync = { digest: '', snap: null, timer: null, busy: false, again: false, status: '', last: null };
  const syncKey = () => 'mon-budget-sync-' + session.login;

  function snapshotOf(s) {
    const months = {};
    for (const k of Object.keys(s.months)) months[k] = JSON.stringify(s.months[k]);
    return { meta: JSON.stringify([s.categories, s.settings, s.current]), months };
  }
  function pendingChanges() {
    if (!sync.snap) return null;
    const now = snapshotOf(state);
    const months = {};
    for (const k of Object.keys(now.months)) if (sync.snap.months[k] !== now.months[k]) months[k] = state.months[k];
    for (const k of Object.keys(sync.snap.months)) if (!(k in now.months)) months[k] = null;
    const meta = now.meta !== sync.snap.meta ? { categories: state.categories, settings: state.settings, current: state.current } : null;
    return Object.keys(months).length || meta ? { months, meta, now } : null;
  }
  function saveSyncMeta() { if (session) lsSet(syncKey(), JSON.stringify({ digest: sync.digest, snap: sync.snap })); }

  function setSync(status) {
    sync.status = status;
    const b = $('#sync');
    if (!b) return;
    b.hidden = !session;
    const map = { ok: ['✓', 'Synchronisé'], pending: ['⟳', 'Modifications en attente'], sync: ['⟳', 'Synchronisation…'], offline: ['!', 'Hors ligne : les modifications seront envoyées plus tard'], error: ['!', 'Erreur de synchronisation'] };
    const [ico, label] = map[status] || ['', ''];
    b.textContent = ico;
    b.className = 'sync-badge is-' + status;
    b.title = label + (sync.last ? ' · ' + sync.last.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '');
    b.setAttribute('aria-label', b.title);
  }

  async function api(op, data = {}, url) {
    const res = await fetch(url || session.url, {
      method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ op, token: session ? session.token : undefined, ...data }),
    });
    const j = await res.json();
    if (j.error) { const e = new Error(j.error); e.code = j.code; throw e; }
    return j;
  }

  function syncError(e) {
    if (e.code === 'AUTH') { showAuth(e.message); return; }
    setSync(e instanceof TypeError ? 'offline' : 'error');
    if (!(e instanceof TypeError)) toast(e.message);
  }

  function schedulePush() {
    if (!session) return;
    clearTimeout(sync.timer);
    setSync('pending');
    sync.timer = setTimeout(push, 1200);
  }

  async function push() {
    if (!session) return;
    if (sync.busy) { sync.again = true; return; }
    const d = pendingChanges();
    if (!d) { setSync('ok'); return; }
    sync.busy = true; setSync('sync');
    try {
      const r = await api('push', { months: d.months, meta: d.meta });
      sync.snap = d.now; sync.digest = r.digest; sync.last = new Date(); saveSyncMeta();
      setSync(pendingChanges() ? 'pending' : 'ok');
    } catch (e) { syncError(e); }
    finally {
      sync.busy = false;
      if (sync.again || (sync.status === 'pending')) { sync.again = false; schedulePush(); }
    }
  }

  function applyRemote(s) {
    s.settings = { ...DEFAULT_SETTINGS, ...(s.settings || {}) };
    if (!s.months || !Object.keys(s.months).length) { const k = todayKey(); s.months = { [k]: { key: k, closed: false, items: [] } }; s.current = k; }
    state = s;
    sync.snap = snapshotOf(state);
    lsSet(dataKey(), JSON.stringify(state));
    fmtCache = {};
    if (!state.months[ui.viewing]) ui.viewing = state.current;
    render();
  }

  async function pull(force) {
    if (!session || sync.busy) return;
    if (pendingChanges()) return push();
    sync.busy = true; setSync('sync');
    try {
      const r = await api('pull', { since: force || !sync.snap ? '' : sync.digest });
      if (r.state && !pendingChanges()) applyRemote(r.state);
      sync.digest = r.digest; sync.last = new Date(); saveSyncMeta();
      setSync('ok');
      if (session.fresh) { delete session.fresh; lsSet(SESSION_KEY, JSON.stringify(session)); offerLocalData(); }
    } catch (e) { syncError(e); }
    finally { sync.busy = false; }
  }

  // Première connexion : proposer d'envoyer les données déjà saisies sur cet appareil.
  function offerLocalData() {
    const hasItems = (s) => s && s.months && Object.values(s.months).some((m) => m.items && m.items.length);
    if (hasItems(state)) return;
    let local = null;
    for (const k of [STORAGE_KEY, 'mon-budget-donnees']) { try { const s = JSON.parse(lsGet(k) || 'null'); if (hasItems(s)) { local = { k, s }; break; } } catch (e) { /* ignoré */ } }
    if (!local) return;
    const n = Object.values(local.s.months).reduce((a, m) => a + m.items.length, 0);
    confirmSheet('Envoyer vos données ?', `Cet appareil contient ${n} opérations saisies avant la connexion. Les envoyer dans votre classeur Google Sheets ?`, 'Envoyer', () => {
      state = { ...local.s, settings: { ...DEFAULT_SETTINGS, ...(local.s.settings || {}) } };
      lsDel(local.k); ui.viewing = state.current; save(); render(); toast('Envoi vers votre classeur…');
    });
  }

  function syncNow() { if (pendingChanges()) push(); else pull(); }

  // --- Écran de connexion
  let authPw = '';
  function showAuth(message, step) {
    let el = $('#auth');
    if (!el) { el = document.createElement('div'); el.id = 'auth'; el.className = 'auth'; document.body.appendChild(el); }
    el.hidden = false;
    document.body.style.overflow = 'hidden';
    const logo = $('.topbar__logo') ? $('.topbar__logo').getAttribute('src') : '';
    if (step === 'change') {
      el.innerHTML = `<form class="auth__card" id="auth-change" autocomplete="on">
        <img class="auth__logo" src="${esc(logo)}" alt=""><h1>Choisissez votre mot de passe</h1>
        <p class="muted small">Votre mot de passe provisoire doit être remplacé. Au moins 8 caractères.</p>
        <input type="text" name="username" value="${esc(session ? session.login : '')}" autocomplete="username" hidden>
        <label class="field"><span class="field__label">Nouveau mot de passe</span><input class="input" type="password" name="pw1" id="auth-pw1" autocomplete="new-password" minlength="8" required></label>
        <label class="field"><span class="field__label">Confirmation</span><input class="input" type="password" name="pw2" id="auth-pw2" autocomplete="new-password" minlength="8" required></label>
        <p class="auth__error" id="auth-error" role="alert">${esc(message || '')}</p>
        <button class="btn btn-block" type="submit">Enregistrer et continuer</button></form>`;
      setTimeout(() => $('#auth-pw1').focus(), 50);
      return;
    }
    const url = (session && session.url) || CFG.serverUrl || lsGet('mon-budget-server') || '';
    el.innerHTML = `<form class="auth__card" id="auth-login" autocomplete="on">
      <img class="auth__logo" src="${esc(logo)}" alt=""><h1>Mon Budget</h1>
      <p class="muted small">Connectez-vous pour retrouver votre budget.</p>
      <label class="field" ${CFG.serverUrl ? 'hidden' : ''}><span class="field__label">Adresse du serveur</span><input class="input" name="url" id="auth-url" type="url" value="${esc(url)}" placeholder="https://script.google.com/macros/s/…/exec" ${CFG.serverUrl ? '' : 'required'}></label>
      <label class="field"><span class="field__label">Identifiant</span><input class="input" name="username" id="auth-login-id" autocomplete="username" autocapitalize="none" value="${esc(session ? session.login : '')}" required></label>
      <label class="field"><span class="field__label">Mot de passe</span><input class="input" type="password" name="password" id="auth-password" autocomplete="current-password" required></label>
      <p class="auth__error" id="auth-error" role="alert">${esc(message || '')}</p>
      <button class="btn btn-block" type="submit" id="auth-submit">Se connecter</button>
      ${LOGIN_REQUIRED ? '' : '<button class="btn btn-ghost btn-block" type="button" data-action="auth-cancel" style="margin-top:10px">Annuler</button>'}
    </form>`;
    setTimeout(() => (session ? $('#auth-password') : $('#auth-login-id')).focus(), 50);
  }
  function hideAuth() { const el = $('#auth'); if (el) { el.hidden = true; el.innerHTML = ''; } document.body.style.overflow = ''; }

  async function doLogin(f) {
    const btn = $('#auth-submit'), err = $('#auth-error');
    const url = (CFG.serverUrl || f.url.value).trim();
    btn.disabled = true; btn.textContent = 'Connexion…'; err.textContent = '';
    try {
      const r = await api('login', { login: f.username.value, password: f.password.value }, url);
      const same = session && session.login === r.login;
      session = { url, token: r.token, login: r.login, name: r.name, fresh: !same };
      lsSet(SESSION_KEY, JSON.stringify(session));
      if (!CFG.serverUrl) lsSet('mon-budget-server', url);
      if (r.mustChange) { authPw = f.password.value; showAuth('', 'change'); return; }
      location.reload();
    } catch (e) {
      err.textContent = e instanceof TypeError ? 'Serveur injoignable. Vérifiez l\'adresse et votre connexion.' : e.message;
      btn.disabled = false; btn.textContent = 'Se connecter';
    }
  }

  async function doChangePassword(f, oldPw) {
    const err = $('#auth-error') || $('#pw-error');
    if (f.pw1.value !== f.pw2.value) { err.textContent = 'Les deux mots de passe ne correspondent pas.'; return false; }
    try {
      await api('changePassword', { oldPassword: oldPw, newPassword: f.pw1.value });
      return true;
    } catch (e) { err.textContent = e instanceof TypeError ? 'Serveur injoignable.' : e.message; return false; }
  }

  function logout() {
    const s = session;
    if (s) api('logout').catch(() => {});
    lsDel(SESSION_KEY);
    if (s) { lsDel('mon-budget-u-' + s.login); lsDel('mon-budget-sync-' + s.login); }
    session = null;
    setTimeout(() => location.reload(), 150);
  }

  function accountCard() {
    if (!ALLOW_SERVER) return '';
    if (!session) {
      return `<h2 class="section-title" style="margin-top:4px">Compte</h2><div class="card">
        <p class="small muted" style="margin-top:0">Vos données sont enregistrées uniquement sur cet appareil.</p>
        <button class="btn btn-block btn-olive" data-action="auth-open">Se connecter (Google Sheets)</button></div>`;
    }
    const st = { ok: 'synchronisé', pending: 'modifications en attente', sync: 'synchronisation en cours', offline: 'hors ligne', error: 'erreur de synchronisation' }[sync.status] || '—';
    return `<h2 class="section-title" style="margin-top:4px">Compte</h2><div class="card">
      <div class="cat-row" style="border:0;padding-top:0"><div class="row__ico" style="background:var(--green-soft)">👤</div>
        <div class="cat-row__name"><b>${esc(session.name || session.login)}</b><small>Identifiant : ${esc(session.login)} · ${esc(st)}${sync.last ? ' à ' + sync.last.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : ''}</small></div></div>
      <p class="small muted">Vos données sont enregistrées dans votre classeur Google Sheets. Les modifications faites dans le classeur apparaissent ici automatiquement.</p>
      <div style="display:grid;gap:10px">
        <button class="btn btn-ghost btn-block" data-action="sync-now">⟳ Synchroniser maintenant</button>
        <button class="btn btn-ghost btn-block" data-action="pw-open">Changer mon mot de passe</button>
        <button class="btn btn-danger btn-block" data-action="logout">Se déconnecter</button>
      </div></div>`;
  }

  function openPasswordSheet() {
    openSheet(`<h2 class="sheet__title">Changer mon mot de passe<button class="sheet__close" data-action="close-sheet" aria-label="Fermer">✕</button></h2>
      <form id="pw-form" autocomplete="on">
        <input type="text" name="username" value="${esc(session.login)}" autocomplete="username" hidden>
        <label class="field"><span class="field__label">Mot de passe actuel</span><input class="input" type="password" name="old" autocomplete="current-password" required></label>
        <label class="field"><span class="field__label">Nouveau mot de passe (8 caractères minimum)</span><input class="input" type="password" name="pw1" autocomplete="new-password" minlength="8" required></label>
        <label class="field"><span class="field__label">Confirmation</span><input class="input" type="password" name="pw2" autocomplete="new-password" minlength="8" required></label>
        <p class="auth__error" id="pw-error" role="alert"></p>
        <div class="btn-row"><button class="btn btn-ghost" type="button" data-action="close-sheet">Annuler</button><button class="btn" type="submit">Enregistrer</button></div>
      </form>`);
  }

  document.addEventListener('submit', async (e) => {
    const f = e.target;
    if (f.id === 'auth-login') { e.preventDefault(); e.stopImmediatePropagation(); doLogin(f); }
    else if (f.id === 'auth-change') {
      e.preventDefault(); e.stopImmediatePropagation();
      if (await doChangePassword(f, authPw)) { authPw = ''; location.reload(); }
    } else if (f.id === 'pw-form') {
      e.preventDefault(); e.stopImmediatePropagation();
      if (await doChangePassword(f, f.old.value)) { closeSheet(); toast('Mot de passe modifié'); }
    }
  }, true);

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action;
    if (a === 'auth-open') showAuth();
    else if (a === 'auth-cancel') hideAuth();
    else if (a === 'sync-now') { syncNow(); toast('Synchronisation…'); }
    else if (a === 'pw-open') openPasswordSheet();
    else if (a === 'logout') confirmSheet('Se déconnecter ?', 'Vos données restent dans votre classeur Google Sheets. Elles seront retirées de cet appareil.', 'Se déconnecter', logout);
    else return;
    e.stopImmediatePropagation();
  }, true);

  function startSync() {
    if (!session) { if (LOGIN_REQUIRED) showAuth(); return; }
    try { const m = JSON.parse(lsGet(syncKey()) || 'null'); if (m) { sync.digest = m.digest || ''; sync.snap = m.snap || null; } } catch (e) { /* recommence à zéro */ }
    setSync('sync');
    pull();
    setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, 30000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
    window.addEventListener('online', syncNow);
  }

  // ------------------------------------------------------------------ Démarrage
  render();
  startSync();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
