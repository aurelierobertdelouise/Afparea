/**
 * Mon Budget — serveur Google Apps Script.
 *
 * Ce script est rattaché au classeur d'administration (onglet « Utilisateurs »).
 * Il vérifie les identifiants, crée un classeur Google Sheets par utilisateur
 * et lit / écrit les données de l'application dans ce classeur.
 *
 * Installation : voir GUIDE-INSTALLATION.md
 */

const CONF = {
  folderName: 'Mon Budget — fichiers des utilisateurs',
  tokenDays: 30,        // durée d'une session
  maxFails: 5,          // tentatives avant blocage temporaire
  lockMinutes: 15,      // durée du blocage
  rounds: 1000,         // itérations du hachage des mots de passe
  minPassword: 8,       // longueur minimale d'un mot de passe définitif
};

const MOIS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
const CARRY = 'carry';

const HEAD = {
  users: ['Login', 'Nom', 'E-mail Google (facultatif)', 'Mot de passe provisoire', 'Actif', 'Fichier', 'Dernière connexion', 'Partagé avec', 'À changer', 'Sel', 'Empreinte'],
  month: ['Catégorie', 'Libellé', 'Montant', 'Récurrent?', 'Terminé', 'Opération', 'Fin', 'Note', 'ID'],
  rev: ['Origine', 'Libellé', 'Montant', 'Terminé', 'Image', 'Mois', 'Récurrent?', 'Opération', 'Fin', 'Note', 'ID'],
  cats: ['Type', 'Nom', 'Icône', 'Couleur', 'Budget mensuel', 'ID'],
  months: ['Mois', 'Clôturé', 'Prévision'],
  settings: ['Paramètre', 'Valeur'],
};

const SETTING_LABELS = {
  current: 'Mois en cours', currency: 'Devise', payDay: 'Jour de paye', payWeekendShift: 'Paye avancée si week-end',
  carryOver: 'Reporter le solde', minReste: "Seuil d'alerte du reste à vivre", theme: 'Thème',
  showPerDay: 'Afficher le montant par jour', showDonut: 'Afficher la répartition', showBudgets: 'Afficher les budgets',
  showForecast: 'Afficher le graphique des prévisions', showFuture: 'Afficher les 6 mois suivants',
  sortBy: 'Classement des opérations', sortDir: 'Ordre des dates', pastImported: 'Import initial effectué',
};

const DEFAULT_CATEGORIES = [
  ['logement', 'Logement', '🏠', '#51470A', 'depense'], ['alimentation', 'Alimentation', '🛒', '#9FBD39', 'depense'],
  ['transport', 'Transport', '🚗', '#4F7CAC', 'depense'], ['sante', 'Santé', '🩺', '#3D8D99', 'depense'],
  ['ecole', 'École / Enfants', '🎒', '#C9A227', 'depense'], ['telecom', 'Internet / Téléphone', '📱', '#7A9E7E', 'depense'],
  ['credits', 'Crédits', '💳', '#A23B2A', 'depense'], ['epargne', 'Épargne', '🐷', '#2F6B4F', 'depense'],
  ['loisirs', 'Loisirs', '🎉', '#8E5572', 'depense'], ['autres', 'Autres dépenses', '📦', '#6D6875', 'depense'],
  ['salaire', 'Salaire', '💼', '#5B8C5A', 'revenu'], ['aides', 'Aides / Allocations', '🏛️', '#3D8D99', 'revenu'],
  ['virements', 'Virements reçus', '↩️', '#C9A227', 'revenu'], ['autres-rev', 'Autres revenus', '➕', '#9FBD39', 'revenu'],
].map(([id, name, icon, color, type]) => ({ id, name, icon, color, type, budget: 0 }));
const PALETTE = ['#9FBD39', '#51470A', '#2F6B4F', '#C9A227', '#7A9E7E', '#B5651D', '#4F7CAC', '#8E5572', '#D17A22', '#5B8C5A', '#A23B2A', '#6D6875', '#3D8D99', '#C1A57B'];

// =============================================================== Menu & installation

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Mon Budget')
    .addItem('Installer / vérifier', 'installer')
    .addItem('Activer les comptes en attente', 'activerComptes')
    .addToUi();
}

/** À lancer une fois depuis le menu « Mon Budget » (ou l'éditeur) : prépare l'onglet Utilisateurs. */
function installer() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  PropertiesService.getScriptProperties().setProperty('ADMIN_ID', ss.getId());
  const sh = ss.getSheetByName('Utilisateurs') || ss.insertSheet('Utilisateurs', 0);
  writeHeader(sh, HEAD.users);
  sh.setFrozenRows(1);
  sh.hideColumns(HEAD.users.indexOf('Sel') + 1, 2);
  sh.getRange(2, HEAD.users.indexOf('Actif') + 1, 200, 1).insertCheckboxes();
  sh.getRange(2, HEAD.users.indexOf('À changer') + 1, 200, 1).insertCheckboxes();
  userFolder();
  notify('Installation terminée. Ajoutez un utilisateur : Login, Nom, Mot de passe provisoire.');
}

/** Hache les mots de passe provisoires restants et crée les classeurs manquants. */
function activerComptes() {
  const U = users();
  let n = 0;
  U.all().forEach((u) => {
    if (u.get('Mot de passe provisoire')) hashTemporary(u);
    if (u.get('Login') && u.get('Empreinte')) { ensureFile(u); n++; }
  });
  notify(n + ' compte(s) prêt(s).');
}

/** Déclencheur simple : le mot de passe provisoire est haché dès sa saisie, il ne reste jamais en clair. */
function onEdit(e) {
  const sh = e.range.getSheet();
  if (sh.getName() !== 'Utilisateurs') return;
  const head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  const c = head.indexOf('Mot de passe provisoire') + 1;
  if (c < 1 || c < e.range.getColumn() || c > e.range.getLastColumn()) return;
  for (let r = Math.max(2, e.range.getRow()); r <= e.range.getLastRow(); r++) {
    const pw = String(sh.getRange(r, c).getValue() || '');
    if (!pw) continue;
    const salt = Utilities.getUuid();
    const set = (name, v) => sh.getRange(r, head.indexOf(name) + 1).setValue(v);
    set('Sel', salt); set('Empreinte', hashPassword(pw, salt)); set('À changer', true);
    if (sh.getRange(r, head.indexOf('Actif') + 1).getValue() === '') set('Actif', true);
    sh.getRange(r, c).setValue('');
  }
}

// Message non bloquant : une fenêtre alert() lancée depuis l'éditeur attend un clic dans l'onglet
// du classeur et fait échouer le script par dépassement du délai.
function notify(msg) {
  Logger.log(msg);
  try { SpreadsheetApp.getActiveSpreadsheet().toast(msg, 'Mon Budget', 10); } catch (e) { /* pas de classeur ouvert */ }
}

// =============================================================== Web app

function doGet() {
  return out({ ok: true, app: 'Mon Budget', version: 1 });
}

function doPost(e) {
  let p;
  try { p = JSON.parse(e.postData.contents); } catch (err) { return out({ error: 'Requête invalide.' }); }
  try {
    const op = OPS[p.op];
    if (!op) fail('Opération inconnue.');
    return out(op(p));
  } catch (err) {
    return out({ error: err.userMessage || ('Erreur du serveur : ' + err.message), code: err.code || '' });
  }
}

const OPS = { login: opLogin, logout: opLogout, changePassword: opChangePassword, pull: opPull, push: opPush };

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function fail(msg, code) {
  const e = new Error(msg); e.userMessage = msg; e.code = code || ''; throw e;
}

function withLock(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) fail('Serveur occupé, réessayez dans un instant.');
  try { return fn(); } finally { lock.releaseLock(); }
}

// =============================================================== Comptes & sessions

function opLogin(p) {
  const login = normLogin(p.login), pw = String(p.password || '');
  if (!login || !pw) fail('Identifiant et mot de passe requis.');
  const cache = CacheService.getScriptCache();
  const fk = 'fail_' + login;
  const fails = Number(cache.get(fk) || 0);
  if (fails >= CONF.maxFails) fail('Trop de tentatives. Réessayez dans ' + CONF.lockMinutes + ' minutes.');
  return withLock(() => {
    const u = users().find(login);
    if (u && u.get('Mot de passe provisoire')) hashTemporary(u);
    const ok = u && truthy(u.get('Actif')) && u.get('Empreinte') && hashPassword(pw, u.get('Sel')) === u.get('Empreinte');
    if (!ok) {
      cache.put(fk, String(fails + 1), CONF.lockMinutes * 60);
      fail('Identifiant ou mot de passe incorrect.');
    }
    cache.remove(fk);
    ensureFile(u);
    u.set('Dernière connexion', new Date());
    cleanTokens();
    return { token: issueToken(login), login: login, name: String(u.get('Nom') || login), mustChange: truthy(u.get('À changer')) };
  });
}

function opLogout(p) {
  if (p.token) PropertiesService.getScriptProperties().deleteProperty(tokenKey(p.token));
  return { ok: true };
}

function opChangePassword(p) {
  return withLock(() => {
    const a = auth(p);
    const next = String(p.newPassword || '');
    if (hashPassword(String(p.oldPassword || ''), a.user.get('Sel')) !== a.user.get('Empreinte')) fail('Mot de passe actuel incorrect.');
    if (next.length < CONF.minPassword) fail('Le nouveau mot de passe doit contenir au moins ' + CONF.minPassword + ' caractères.');
    if (next === String(p.oldPassword)) fail('Choisissez un mot de passe différent du mot de passe provisoire.');
    const salt = Utilities.getUuid();
    a.user.set('Sel', salt); a.user.set('Empreinte', hashPassword(next, salt)); a.user.set('À changer', false);
    return { ok: true };
  });
}

function hashPassword(pw, salt) {
  let h = String(salt) + '|' + pw;
  for (let i = 0; i < CONF.rounds; i++) h = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h + '|' + salt, Utilities.Charset.UTF_8));
  return h;
}

function hashTemporary(u) {
  const salt = Utilities.getUuid();
  u.set('Sel', salt); u.set('Empreinte', hashPassword(String(u.get('Mot de passe provisoire')), salt));
  u.set('À changer', true); u.set('Mot de passe provisoire', '');
  if (u.get('Actif') === '') u.set('Actif', true);
}

function tokenKey(token) {
  return 'tok_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(token), Utilities.Charset.UTF_8));
}

function issueToken(login) {
  const token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty(tokenKey(token), JSON.stringify({ login: login, exp: Date.now() + CONF.tokenDays * 86400000 }));
  return token;
}

function cleanTokens() {
  const props = PropertiesService.getScriptProperties();
  const all = props.getProperties();
  Object.keys(all).forEach((k) => {
    if (k.indexOf('tok_') !== 0) return;
    try { if (JSON.parse(all[k]).exp < Date.now()) props.deleteProperty(k); } catch (e) { props.deleteProperty(k); }
  });
}

/** Vérifie le jeton de session ; renvoie l'utilisateur et son classeur. */
function auth(p) {
  if (!p.token) fail('Session expirée, reconnectez-vous.', 'AUTH');
  const props = PropertiesService.getScriptProperties();
  const raw = props.getProperty(tokenKey(p.token));
  if (!raw) fail('Session expirée, reconnectez-vous.', 'AUTH');
  const t = JSON.parse(raw);
  if (t.exp < Date.now()) { props.deleteProperty(tokenKey(p.token)); fail('Session expirée, reconnectez-vous.', 'AUTH'); }
  const u = users().find(t.login);
  if (!u || !truthy(u.get('Actif')) || !u.get('Empreinte')) fail('Compte désactivé.', 'AUTH');
  return { login: t.login, user: u };
}

function users() {
  const id = PropertiesService.getScriptProperties().getProperty('ADMIN_ID');
  if (!id) fail('Serveur non installé : lancez « Mon Budget › Installer / vérifier » dans le classeur d\'administration.');
  const sh = SpreadsheetApp.openById(id).getSheetByName('Utilisateurs');
  if (!sh) fail('Onglet « Utilisateurs » introuvable : lancez « Installer / vérifier ».');
  const data = sh.getDataRange().getValues();
  const head = data[0].map(String);
  const ci = (n) => head.indexOf(n);
  const make = (r) => ({
    get: (n) => (ci(n) < 0 ? '' : data[r][ci(n)]),
    set: (n, v) => { if (ci(n) < 0) return; data[r][ci(n)] = v; sh.getRange(r + 1, ci(n) + 1).setValue(v); },
  });
  return {
    find: (login) => { for (let r = 1; r < data.length; r++) if (normLogin(data[r][ci('Login')]) === login) return make(r); return null; },
    all: () => data.slice(1).map((_, i) => make(i + 1)),
  };
}

function userFolder() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* recréé ci-dessous */ } }
  const f = DriveApp.createFolder(CONF.folderName);
  props.setProperty('FOLDER_ID', f.getId());
  return f;
}

/** Renvoie l'identifiant du classeur de l'utilisateur, en le créant au besoin. */
function ensureFile(u) {
  const m = String(u.get('Fichier') || '').match(/[-\w]{25,}/);
  let id = m ? m[0] : '';
  if (id) { try { SpreadsheetApp.openById(id); } catch (e) { id = ''; } }
  if (!id) {
    const ss = SpreadsheetApp.create('Gestion de Budget — ' + (u.get('Nom') || u.get('Login')));
    DriveApp.getFileById(ss.getId()).moveTo(userFolder());
    initUserFile(ss);
    id = ss.getId();
    u.set('Fichier', ss.getUrl());
  }
  const email = String(u.get('E-mail Google (facultatif)') || '').trim();
  if (email && email !== String(u.get('Partagé avec') || '')) {
    DriveApp.getFileById(id).addEditor(email);
    u.set('Partagé avec', email);
  }
  return id;
}

function initUserFile(ss) {
  const first = ss.getSheets()[0];
  [['Revenus', HEAD.rev], ['Catégories', HEAD.cats], ['Mois', HEAD.months], ['Réglages', HEAD.settings]].forEach(([n, h]) => {
    writeHeader(ss.getSheetByName(n) || ss.insertSheet(n), h);
  });
  writeCats(ss, DEFAULT_CATEGORIES);
  if (first && !/^(Revenus|Catégories|Mois|Réglages)$/.test(first.getName())) ss.deleteSheet(first);
}

function userSpreadsheet(a) {
  return SpreadsheetApp.openById(ensureFile(a.user));
}

// =============================================================== Synchronisation

function opPull(p) {
  return withLock(() => {
    const st = readState(userSpreadsheet(auth(p)));
    const digest = digestOf(st);
    return digest === p.since ? { digest: digest } : { digest: digest, state: st };
  });
}

function opPush(p) {
  return withLock(() => {
    const ss = userSpreadsheet(auth(p));
    const months = p.months || {};
    const keys = Object.keys(months);
    const cats = p.meta && p.meta.categories ? p.meta.categories : readCats(ss).cats;
    const catName = (id, type) => {
      const c = cats.filter((x) => x.id === id)[0];
      if (c) return c.name;
      const f = cats.filter((x) => x.type === type)[0];
      return f ? f.name : '';
    };
    if (p.meta) {
      writeCats(ss, p.meta.categories || cats);
      writeSettings(ss, Object.assign({}, p.meta.settings || {}, { current: p.meta.current }));
    }
    keys.forEach((k) => {
      if (months[k]) writeMonthSheet(ss, k, months[k], catName);
      else { const sh = ss.getSheetByName(monthLabel(k)); if (sh) ss.deleteSheet(sh); }
    });
    if (keys.length) {
      writeRevenus(ss, keys, months, catName);
      writeMonthsInfo(ss, months);
    }
    SpreadsheetApp.flush();
    return { digest: digestOf(readState(ss)) };
  });
}

function digestOf(st) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(st), Utilities.Charset.UTF_8));
}

// ---------------------------------------------------------------- Lecture du classeur

function readState(ss) {
  const tz = Session.getScriptTimeZone();
  const catsRes = readCats(ss);
  const cats = catsRes.cats;
  let catsDirty = catsRes.dirty;
  const settings = readSettings(ss);
  const info = readMonthsInfo(ss);
  const months = {};
  const fallbackKey = settings.current || Utilities.formatDate(new Date(), tz, 'yyyy-MM');

  const catFor = (name, type) => {
    const n = norm(name);
    let c = n ? (cats.filter((x) => norm(x.name) === n && x.type === type)[0] || cats.filter((x) => norm(x.name) === n)[0]) : null;
    if (!c && n) {
      c = { id: uid(), name: String(name).trim(), icon: type === 'revenu' ? '💶' : '🏷️', color: PALETTE[cats.length % PALETTE.length], type: type, budget: 0 };
      cats.push(c); catsDirty = true;
    }
    if (!c) c = cats.filter((x) => x.type === type && /autre/.test(norm(x.name)))[0] || cats.filter((x) => x.type === type)[0] || { id: '' };
    return c.id;
  };

  ss.getSheets().forEach((sh) => {
    const key = monthKeyFromLabel(sh.getName());
    if (!key) return;
    const i = info[key] || {};
    months[key] = { key: key, closed: !!i.closed, planned: !!i.planned, items: readMonthSheet(sh, key, catFor, tz) };
  });
  readRevenusInto(ss, months, catFor, tz, fallbackKey, info);
  Object.keys(info).forEach((k) => { if (!months[k]) months[k] = { key: k, closed: !!info[k].closed, planned: !!info[k].planned, items: [] }; });

  let current = settings.current;
  delete settings.current;
  if (!current || !months[current]) {
    const real = Object.keys(months).sort().filter((k) => !months[k].planned);
    current = real.length ? real[real.length - 1] : fallbackKey;
  }
  if (!months[current]) months[current] = { key: current, closed: false, items: [] };
  months[current].planned = false;
  if (catsDirty) writeCats(ss, cats);

  const sorted = {};
  Object.keys(months).sort().forEach((k) => { months[k].items.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)); sorted[k] = months[k]; });
  return { version: 1, settings: settings, categories: cats, current: current, months: sorted };
}

function readMonthSheet(sh, key, catFor, tz) {
  const data = sh.getDataRange().getValues();
  if (!data.length) return [];
  const h = data[0].map(norm);
  const col = (re) => h.findIndex((x) => re.test(x));
  const C = { cat: col(/categ/), label: col(/libell/), amount: col(/montant/), rec: col(/recurr/), done: col(/termin|point/), date: col(/operation|^date/), end: col(/^fin/), note: col(/^note/), id: col(/^id$/) };
  if (C.label < 0 || C.amount < 0) return [];
  if (C.id < 0) { C.id = h.length; sh.getRange(1, C.id + 1).setValue('ID'); }
  const items = [];
  for (let r = 1; r < data.length; r++) {
    const row = data[r];
    const label = String(row[C.label] || '').replace(/\s+/g, ' ').trim();
    const amount = toAmount(row[C.amount]);
    if (!label && amount === null) continue;
    if (amount === null) continue;
    let id = C.id < row.length ? String(row[C.id] || '') : '';
    if (!id) { id = uid(); sh.getRange(r + 1, C.id + 1).setValue(id); }
    const carry = /^solde (precedent|de )/.test(norm(label));
    const type = amount < 0 ? 'revenu' : 'depense';
    items.push({
      id: id, type: type, cat: carry ? CARRY : catFor(C.cat >= 0 ? row[C.cat] : '', type), label: label,
      amount: Math.abs(amount), recurring: carry ? false : truthy(cell(row, C.rec)), done: truthy(cell(row, C.done)),
      date: toIsoDate(cell(row, C.date), tz), endMonth: toMonthKey(cell(row, C.end), tz), note: String(cell(row, C.note) || ''),
    });
  }
  return items;
}

function readRevenusInto(ss, months, catFor, tz, fallbackKey, info) {
  const sh = ss.getSheetByName('Revenus');
  if (!sh) return;
  const data = sh.getDataRange().getValues();
  if (!data.length) return;
  const h = data[0].map(norm);
  const col = (re) => h.findIndex((x) => re.test(x));
  const C = { cat: col(/origine|categ/), label: col(/libell/), amount: col(/montant/), done: col(/termin|point/), month: col(/^mois/), rec: col(/recurr/), date: col(/operation|^date/), end: col(/^fin/), note: col(/^note/), id: col(/^id$/) };
  if (C.label < 0 || C.amount < 0) return;
  if (C.month < 0) { C.month = h.length; sh.getRange(1, C.month + 1).setValue('Mois'); h.push('mois'); }
  if (C.id < 0) { C.id = h.length; sh.getRange(1, C.id + 1).setValue('ID'); }
  for (let r = 1; r < data.length; r++) {
    const row = data[r];
    const label = String(row[C.label] || '').replace(/\s+/g, ' ').trim();
    const amount = toAmount(row[C.amount]);
    if (amount === null) continue;
    let key = toMonthKey(cell(row, C.month), tz);
    if (!key) { key = fallbackKey; setText(sh.getRange(r + 1, C.month + 1), monthLabel(key)); }
    let id = String(cell(row, C.id) || '');
    if (!id) { id = uid(); sh.getRange(r + 1, C.id + 1).setValue(id); }
    if (!months[key]) { const i = info[key] || {}; months[key] = { key: key, closed: !!i.closed, planned: !!i.planned, items: [] }; }
    months[key].items.push({
      id: id, type: amount < 0 ? 'depense' : 'revenu', cat: catFor(C.cat >= 0 ? row[C.cat] : '', amount < 0 ? 'depense' : 'revenu'),
      label: label, amount: Math.abs(amount), recurring: truthy(cell(row, C.rec)), done: truthy(cell(row, C.done)),
      date: toIsoDate(cell(row, C.date), tz), endMonth: toMonthKey(cell(row, C.end), tz), note: String(cell(row, C.note) || ''),
    });
  }
}

function readCats(ss) {
  const sh = ss.getSheetByName('Catégories');
  const data = sh ? sh.getDataRange().getValues() : [];
  const cats = [];
  let dirty = false;
  if (data.length > 1) {
    const h = data[0].map(norm);
    const col = (re) => h.findIndex((x) => re.test(x));
    const C = { type: col(/^type/), name: col(/^nom/), icon: col(/^icon/), color: col(/^couleur/), budget: col(/^budget/), id: col(/^id$/) };
    for (let r = 1; r < data.length; r++) {
      const name = String(cell(data[r], C.name) || '').trim();
      if (!name) continue;
      let id = String(cell(data[r], C.id) || '');
      if (!id) { id = uid(); dirty = true; }
      cats.push({
        id: id, name: name, icon: String(cell(data[r], C.icon) || '🏷️'),
        color: /^#[0-9a-f]{6}$/i.test(String(cell(data[r], C.color))) ? String(cell(data[r], C.color)) : PALETTE[cats.length % PALETTE.length],
        type: /^rev/.test(norm(cell(data[r], C.type))) ? 'revenu' : 'depense', budget: toAmount(cell(data[r], C.budget)) || 0,
      });
    }
  }
  if (!cats.length) { DEFAULT_CATEGORIES.forEach((c) => cats.push(Object.assign({}, c))); dirty = true; }
  return { cats: cats, dirty: dirty };
}

function readSettings(ss) {
  const sh = ss.getSheetByName('Réglages');
  const out = {};
  if (!sh) return out;
  const byLabel = {};
  Object.keys(SETTING_LABELS).forEach((k) => { byLabel[norm(SETTING_LABELS[k])] = k; });
  sh.getDataRange().getValues().slice(1).forEach((row) => {
    const label = String(row[0] || '').trim();
    if (!label) return;
    const key = byLabel[norm(label)] || label;
    let v = row[1];
    if (key === 'current') v = toMonthKey(v, Session.getScriptTimeZone());
    else if (typeof v === 'string' && /^(true|false|vrai|faux)$/i.test(v)) v = /^(true|vrai)$/i.test(v);
    else if (typeof v === 'string' && /^-?\d+([.,]\d+)?$/.test(v.trim())) v = Number(v.trim().replace(',', '.'));
    out[key] = v;
  });
  return out;
}

function readMonthsInfo(ss) {
  const sh = ss.getSheetByName('Mois');
  const out = {};
  if (!sh) return out;
  sh.getDataRange().getValues().slice(1).forEach((row) => {
    const k = toMonthKey(row[0], Session.getScriptTimeZone());
    if (k) out[k] = { closed: truthy(row[1]), planned: truthy(row[2]) };
  });
  return out;
}

// ---------------------------------------------------------------- Écriture du classeur

function writeMonthSheet(ss, key, m, catName) {
  const name = monthLabel(key);
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name, monthSheetIndex(ss, key));
  const rows = m.items.filter((it) => it.type === 'depense' || it.cat === CARRY).map((it) => [
    it.cat === CARRY ? catName('', 'depense') : catName(it.cat, 'depense'),
    it.label,
    it.cat === CARRY && it.type === 'revenu' ? -it.amount : it.amount,
    !!it.recurring, !!it.done, toSheetDate(it.date), it.endMonth ? monthLabel(it.endMonth) : '', it.note || '', it.id,
  ]);
  sh.getDataRange().clearDataValidations();
  sh.clear();
  writeHeader(sh, HEAD.month);
  if (rows.length) {
    sh.getRange(2, 1, rows.length, HEAD.month.length).setValues(rows);
    sh.getRange(2, 3, rows.length, 1).setNumberFormat('#,##0.00');
    sh.getRange(2, 4, rows.length, 2).insertCheckboxes();
    sh.getRange(2, 6, rows.length, 1).setNumberFormat('dd/mm/yyyy');
  }
  sh.setFrozenRows(1);
  sh.hideColumns(HEAD.month.length);
}

function writeRevenus(ss, changedKeys, months, catName) {
  const sh = ss.getSheetByName('Revenus') || ss.insertSheet('Revenus');
  const tz = Session.getScriptTimeZone();
  const data = sh.getDataRange().getValues();
  const h = data.length ? data[0].map(norm) : [];
  const col = (re) => h.findIndex((x) => re.test(x));
  const C = { cat: col(/origine|categ/), label: col(/libell/), amount: col(/montant/), done: col(/termin|point/), image: col(/^image/), month: col(/^mois/), rec: col(/recurr/), date: col(/operation|^date/), end: col(/^fin/), note: col(/^note/), id: col(/^id$/) };
  const keep = [];
  for (let r = 1; r < data.length; r++) {
    const row = data[r];
    if (toAmount(cell(row, C.amount)) === null && !String(cell(row, C.label) || '').trim()) continue;
    const k = toMonthKey(cell(row, C.month), tz);
    if (changedKeys.indexOf(k) >= 0) continue;
    keep.push([cell(row, C.cat), cell(row, C.label), cell(row, C.amount), cell(row, C.done), cell(row, C.image), k ? monthLabel(k) : cell(row, C.month),
      cell(row, C.rec), cell(row, C.date), cell(row, C.end), cell(row, C.note), cell(row, C.id)].map((v) => (v === undefined ? '' : v)));
  }
  changedKeys.forEach((k) => {
    const m = months[k];
    if (!m) return;
    m.items.filter((it) => it.type === 'revenu' && it.cat !== CARRY).forEach((it) => {
      keep.push([catName(it.cat, 'revenu'), it.label, it.amount, !!it.done, '', monthLabel(k), !!it.recurring, toSheetDate(it.date), it.endMonth ? monthLabel(it.endMonth) : '', it.note || '', it.id]);
    });
  });
  keep.sort((a, b) => (String(monthKeyFromLabel(a[5]) || '') < String(monthKeyFromLabel(b[5]) || '') ? -1 : 1));
  sh.getDataRange().clearDataValidations();
  sh.clear();
  writeHeader(sh, HEAD.rev);
  if (keep.length) {
    sh.getRange(2, 6, keep.length, 1).setNumberFormat('@');
    sh.getRange(2, 9, keep.length, 1).setNumberFormat('@');
    sh.getRange(2, 1, keep.length, HEAD.rev.length).setValues(keep);
    sh.getRange(2, 3, keep.length, 1).setNumberFormat('#,##0.00');
    sh.getRange(2, 4, keep.length, 1).insertCheckboxes();
    sh.getRange(2, 7, keep.length, 1).insertCheckboxes();
    sh.getRange(2, 8, keep.length, 1).setNumberFormat('dd/mm/yyyy');
  }
  sh.setFrozenRows(1);
  sh.hideColumns(HEAD.rev.length);
}

function writeMonthsInfo(ss, months) {
  const sh = ss.getSheetByName('Mois') || ss.insertSheet('Mois');
  const info = readMonthsInfo(ss);
  Object.keys(months).forEach((k) => {
    if (months[k]) info[k] = { closed: !!months[k].closed, planned: !!months[k].planned };
    else delete info[k];
  });
  const rows = Object.keys(info).sort().map((k) => [monthLabel(k), info[k].closed, info[k].planned]);
  sh.getDataRange().clearDataValidations();
  sh.clear();
  writeHeader(sh, HEAD.months);
  if (rows.length) {
    sh.getRange(2, 1, rows.length, 1).setNumberFormat('@');
    sh.getRange(2, 1, rows.length, 3).setValues(rows);
    sh.getRange(2, 2, rows.length, 2).insertCheckboxes();
  }
}

function writeCats(ss, cats) {
  const sh = ss.getSheetByName('Catégories') || ss.insertSheet('Catégories');
  sh.clear();
  writeHeader(sh, HEAD.cats);
  const rows = cats.map((c) => [c.type === 'revenu' ? 'Revenu' : 'Dépense', c.name, c.icon, c.color, c.budget || 0, c.id]);
  if (rows.length) sh.getRange(2, 1, rows.length, HEAD.cats.length).setValues(rows);
}

function writeSettings(ss, settings) {
  const sh = ss.getSheetByName('Réglages') || ss.insertSheet('Réglages');
  sh.clear();
  writeHeader(sh, HEAD.settings);
  const rows = Object.keys(settings).filter((k) => settings[k] !== undefined).map((k) => [SETTING_LABELS[k] || k, k === 'current' ? monthLabel(settings[k]) : settings[k]]);
  if (rows.length) {
    sh.getRange(2, 2, rows.length, 1).setNumberFormat('@');
    sh.getRange(2, 1, rows.length, 2).setValues(rows.map((r) => [r[0], typeof r[1] === 'boolean' ? (r[1] ? 'VRAI' : 'FAUX') : String(r[1])]));
  }
}

function writeHeader(sh, head) {
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#51470A').setFontColor('#FFFFFF');
}

function monthSheetIndex(ss, key) {
  const sheets = ss.getSheets();
  let idx = 0;
  sheets.forEach((s, i) => { const k = monthKeyFromLabel(s.getName()); if (k && k < key) idx = i + 1; });
  return idx;
}

// =============================================================== Outils

function norm(v) {
  return String(v === undefined || v === null ? '' : v).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}
function normLogin(v) { return norm(v).replace(/\s/g, ''); }
function truthy(v) { return v === true || v === 1 || ['true', 'vrai', 'oui', 'x', '1'].indexOf(norm(v)) >= 0; }
function cell(row, i) { return i >= 0 && i < row.length ? row[i] : ''; }
function uid() { return Utilities.getUuid().replace(/-/g, '').slice(0, 12); }
function setText(range, v) { range.setNumberFormat('@'); range.setValue(v); }

function toAmount(v) {
  if (typeof v === 'number') return isFinite(v) ? Math.round(v * 100) / 100 : null;
  const s = String(v === undefined || v === null ? '' : v).replace(/[\s €$£]|EUR/g, '').replace(',', '.');
  if (!s) return null;
  const n = parseFloat(s);
  return isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function monthLabel(key) {
  const p = String(key).split('-');
  return MOIS[Number(p[1]) - 1] + ' ' + p[0];
}

function monthKeyFromLabel(name) {
  const m = norm(name).match(/^([a-z]+) (\d{4})$/);
  if (!m) return '';
  const i = MOIS.map(norm).indexOf(m[1]);
  return i < 0 ? '' : m[2] + '-' + String(i + 1).padStart(2, '0');
}

function toMonthKey(v, tz) {
  if (v instanceof Date && !isNaN(v)) return Utilities.formatDate(v, tz, 'yyyy-MM');
  const s = String(v || '').trim();
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  return monthKeyFromLabel(s);
}

function toIsoDate(v, tz) {
  if (v instanceof Date && !isNaN(v)) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[0];
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0') : '';
}

function toSheetDate(iso) {
  if (!iso) return '';
  const p = iso.split('-').map(Number);
  return new Date(p[0], p[1] - 1, p[2]);
}
