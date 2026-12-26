// Woher kommen die Daten? Aus „Finanzen-Daten.json“ in deinem Google Drive oder aus einer Datei. Geschrieben wird in Drive
// nur, was die App selbst anlegt (drive.file): Dateien fürs Eingang, z. B. Entscheidungen und Auswahl vom Handy.
// Die zuletzt geladenen Daten bleiben auf diesem Gerät gespeichert, damit das Dashboard sofort (auch offline) öffnet.
import { CONFIG } from '../config.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const SCHREIBEN = 'https://www.googleapis.com/auth/drive.file';   // nur von der App angelegte Dateien (Eingang vom Handy)
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const HANDY_ORDNER = 'Finanzen vom Handy';
const GIS = 'https://accounts.google.com/gsi/client';
const API = 'https://www.googleapis.com/drive/v3/files';
const K = { token: 'fd.token', verbunden: 'fd.verbunden', email: 'fd.email' };
const DB = 'finanzen-dashboard', STORE = 'daten';

const ls = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  del: (k) => { try { localStorage.removeItem(k); } catch {} },
};

// ---------- Speicher auf dem Gerät (IndexedDB)
function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error('Gerätespeicher blockiert (App noch in einem anderen Fenster offen?)'));
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => res(r?.result);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error || new Error('Gerätespeicher: Vorgang abgebrochen'));
  });
}
// Wartet höchstens ms Millisekunden – damit die App beim Start nie stumm hängen bleibt (z. B. wenn Google Drive die Datei gerade nicht herausgibt)
export const mitZeit = (p, ms, text) => {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error(text)), ms); })]).finally(() => clearTimeout(t));
};
export const cacheLesen = () => tx('readonly', (s) => s.get('aktuell')).catch(() => null);
export const cacheSchreiben = (v) => tx('readwrite', (s) => s.put(v, 'aktuell'));
// Offline-Kopie nach dem Laden: scheitert das Speichern (Speicher voll, privater Modus) oder hängt es, werden die schon
// geprüften Daten trotzdem gezeigt – nur mit dem Hinweis, dass sie offline nicht verfügbar sind (v.nichtGespeichert)
const offlineSichern = (v) => mitZeit(cacheSchreiben(v), 5000, 'Gerätespeicher antwortet nicht').catch((e) => { console.warn('Offline-Kopie nicht gespeichert', e); v.nichtGespeichert = true; });
// weitere Einstellungen/Entscheidungen auf dem Gerät (z. B. Steuer-Zuordnungen)
export const kvLesen = (k) => tx('readonly', (s) => s.get(k)).catch(() => null);
export const kvSchreiben = (k, v) => tx('readwrite', (s) => s.put(v, k));
export async function geraetLeeren() {
  await tx('readwrite', (s) => s.clear()).catch(() => {});
  abmelden();
  // auch alle übrigen Einstellungen der App (Chat-Schlüssel, Annahmen, Ansicht …)
  try { Object.keys(localStorage).filter((k) => k.startsWith('fd.')).forEach((k) => localStorage.removeItem(k)); } catch {}
}

// ---------- Prüfen, ob die Datei zum Dashboard passt
export function pruefen(text) {
  let j;
  try { j = JSON.parse(text); } catch { throw new Error('Die Datei ist keine gültige Daten-Datei (JSON).'); }
  if (j?.version !== 1 || !Array.isArray(j.buchungen) || !Array.isArray(j.konten)) {
    throw new Error('Das ist nicht die Datei „Finanzen-Daten.json“ aus deinem Finanzen-Ordner.');
  }
  return j;
}

// ---------- Datei vom Gerät
export function dateiWaehlen() {
  return new Promise((res, rej) => {
    const inp = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json' });
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return rej(new Error('Keine Datei gewählt.'));
      try {
        const text = await f.text();
        const j = pruefen(text);
        const v = { text, quelle: 'datei', name: f.name, geaendert: new Date(f.lastModified).toISOString(), geladen: new Date().toISOString() };
        await offlineSichern(v);
        res({ ...v, j });
      } catch (e) { rej(e); }
    };
    inp.click();
  });
}

// ---------- Datei auf diesem PC verknüpfen (Chrome/Edge am Computer)
// Die App merkt sich die Datei (z. B. G:\Meine Ablage\10 Finanzen\Auswertung\Finanzen-Daten.json aus Google Drive
// for Desktop) und liest sie bei jedem Öffnen neu – ohne Google-Anmeldung. Der Browser fragt einmal nach Erlaubnis;
// mit „Bei jedem Besuch zulassen“ geht es danach ganz automatisch.
export const pcMoeglich = () => 'showOpenFilePicker' in window;
const handleLesen = () => tx('readonly', (s) => s.get('handle')).catch(() => null);
export const pcVerknuepft = async () => !!(await handleLesen());

async function pcLesen(h, aktuell) {
  const f = await h.getFile();
  const geaendert = new Date(f.lastModified).toISOString();
  if (aktuell?.quelle === 'pc' && aktuell.geaendert === geaendert) return null;
  const text = await f.text();
  const j = pruefen(text);
  const v = { text, quelle: 'pc', name: f.name, geaendert, geladen: new Date().toISOString() };
  await offlineSichern(v);
  return { ...v, j };   // j = schon geprüfte Daten, nur im Speicher
}

// Zustand der Leseerlaubnis: 'granted' | 'prompt' | 'denied' | null (keine Datei verknüpft)
export async function pcErlaubnis() {
  const h = await handleLesen();
  return h ? h.queryPermission({ mode: 'read' }) : null;
}

export async function pcVerknuepfen() {
  const [h] = await window.showOpenFilePicker({ multiple: false, id: 'finanzen-daten', types: [{ description: 'Finanzen-Daten', accept: { 'application/json': ['.json'] } }] });
  const v = await pcLesen(h, null);
  await tx('readwrite', (s) => s.put(h, 'handle'));
  return v;
}

// Neueste Fassung aus der verknüpften Datei. interaktiv = aus einem Klick (darf nach Erlaubnis fragen).
// Liefert die neue Fassung, null (unverändert) oder wirft { erlaubnis: true }, wenn der Browser erst fragen muss.
export async function pcLaden(aktuell, interaktiv) {
  const h = await handleLesen();
  if (!h) throw new Error('Keine Datei verknüpft.');
  let p = await h.queryPermission({ mode: 'read' });
  if (p !== 'granted' && interaktiv) p = await h.requestPermission({ mode: 'read' });
  if (p !== 'granted') throw Object.assign(new Error('Bitte den Zugriff auf die Datei erlauben (↻ oben rechts).'), { erlaubnis: true });
  return pcLesen(h, aktuell);
}

// ---------- Google Drive
const tokenObj = () => { try { return JSON.parse(ls.get(K.token) || 'null'); } catch { return null; } };
export const hatToken = () => { const t = tokenObj(); return !!t && t.exp > Date.now(); };
export const warVerbunden = () => ls.get(K.verbunden) === '1';
// darf die App jetzt (ohne Anmeldefenster) eine Datei in den Eingang legen?
export const kannSchreiben = () => { const t = tokenObj(); return !!t && t.exp > Date.now() && !!t.w; };

function loadScript(src) {
  return new Promise((res, rej) => {
    if (document.querySelector(`script[src="${src}"]`) && window.google?.accounts?.oauth2) return res();
    const s = Object.assign(document.createElement('script'), { src, async: true });
    s.onload = res;
    s.onerror = () => rej(new Error('Google-Anmeldung konnte nicht geladen werden (keine Internetverbindung?).'));
    document.head.append(s);
  });
}

// Google-Anmeldung vorab laden, damit ein Klick auf ↻ sofort das Fenster öffnen kann
export function vorladen() { if (warVerbunden() && navigator.onLine) loadScript(GIS).catch(() => {}); }

// Muss aus einem Klick heraus aufgerufen werden (öffnet ggf. das Google-Anmeldefenster).
// Mit dem gemerkten Konto (login_hint) schließt sich das Fenster nach der ersten Freigabe von selbst,
// auch wenn im Browser mehrere Google-Konten angemeldet sind.
export async function anmelden() {
  await loadScript(GIS);
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: CONFIG.googleClientId,
      scope: `${SCOPE} ${SCHREIBEN}`,
      include_granted_scopes: true,
      login_hint: ls.get(K.email) || undefined,
      callback: (r) => {
        if (r.error) return reject(new Error(r.error_description || r.error));
        if (!google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) return reject(new Error('Lesezugriff auf Google Drive wurde nicht erlaubt.'));
        ls.set(K.token, JSON.stringify({ t: r.access_token, exp: Date.now() + (Number(r.expires_in || 3600) - 120) * 1000,
          w: google.accounts.oauth2.hasGrantedAllScopes(r, SCHREIBEN) }));
        ls.set(K.verbunden, '1');
        kontoMerken();
        resolve();
      },
      error_callback: (e) => reject(new Error(
        e?.type === 'popup_closed' ? 'Anmeldefenster geschlossen.'
          : e?.type === 'popup_failed_to_open' ? 'Pop-up wurde blockiert – bitte Pop-ups für diese Seite erlauben.'
            : (e?.message || 'Anmeldung fehlgeschlagen.'))),
    });
    client.requestAccessToken({ prompt: '' });
  });
}

// Welches Google-Konto verbunden ist (für login_hint und die Anzeige)
async function kontoMerken() {
  try {
    const r = await api('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)');
    const m = (await r.json()).user?.emailAddress;
    if (m) ls.set(K.email, m);
  } catch {}
}
export const kontoEmail = () => ls.get(K.email);

export function abmelden() {
  const t = tokenObj()?.t;
  if (t && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(t, () => {});
  ls.del(K.token); ls.del(K.verbunden); ls.del(K.email);
}

async function api(url) {
  const t = tokenObj();
  if (!t || t.exp <= Date.now()) throw Object.assign(new Error('Anmeldung abgelaufen'), { auth: true });
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + t.t } });
  if (r.status === 401) { ls.del(K.token); throw Object.assign(new Error('Anmeldung abgelaufen'), { auth: true }); }
  if (!r.ok) throw new Error(`Google Drive meldet Fehler ${r.status}`);
  return r;
}

async function dateiSuchen() {
  const q = encodeURIComponent(`name='${CONFIG.dataFileName}' and 'me' in owners and trashed=false`);
  const r = await api(`${API}?q=${q}&spaces=drive&orderBy=modifiedTime desc&pageSize=5&fields=files(id,name,modifiedTime,size,parents)`);
  const f = (await r.json()).files?.[0];
  if (!f) throw new Error(`„${CONFIG.dataFileName}“ wurde in deinem Google Drive nicht gefunden. Liegt sie im Ordner „10 Finanzen/Auswertung“?`);
  return f;
}

// Lädt die Datei, wenn sie neuer ist als die gespeicherte Fassung. Liefert die neue Fassung oder null.
export async function driveLaden(aktuell) {
  const f = await dateiSuchen();
  if (aktuell?.quelle === 'drive' && aktuell.id === f.id && aktuell.geaendert === f.modifiedTime) return null;
  const text = await (await api(`${API}/${f.id}?alt=media`)).text();
  const j = pruefen(text);
  const v = { text, quelle: 'drive', id: f.id, name: f.name, geaendert: f.modifiedTime, geladen: new Date().toISOString() };
  await offlineSichern(v);
  return { ...v, j };
}

// Dateien, die im Eingang (Google Drive › 10 Finanzen › Eingang) auf den PC warten – übernommene liegen in „verarbeitet“
const ordnerSuchen = async (name, parent) => {
  const q = encodeURIComponent(`name='${name}' and mimeType='application/vnd.google-apps.folder' and 'me' in owners and trashed=false${parent ? ` and '${parent}' in parents` : ''}`);
  return (await (await api(`${API}?q=${q}&spaces=drive&pageSize=5&fields=files(id)`)).json()).files?.[0]?.id;
};
let einId = null;
async function eingangOrdner() {
  if (!einId) { const fin = await ordnerSuchen('10 Finanzen'); einId = (fin && (await ordnerSuchen('Eingang', fin))) || null; }
  return einId;
}
// eigener Ordner der App („Meine Ablage › Finanzen vom Handy“), falls Google sie nicht direkt in den Eingang schreiben lässt –
// der PC holt die Dateien von dort in den Eingang (eingang_pruefen.py)
async function handyOrdner(anlegen) {
  const q = encodeURIComponent(`name='${HANDY_ORDNER}' and mimeType='application/vnd.google-apps.folder' and trashed=false and appProperties has { key='finanzen' and value='eingang' }`);
  const id = (await (await api(`${API}?q=${q}&spaces=drive&pageSize=1&fields=files(id)`)).json()).files?.[0]?.id;
  if (id || !anlegen) return id || null;
  const r = await apiSchreiben(`${API}?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: HANDY_ORDNER, mimeType: 'application/vnd.google-apps.folder', appProperties: { finanzen: 'eingang' } }) });
  return (await r.json()).id;
}
async function apiSchreiben(url, opt) {
  const t = tokenObj();
  if (!t || t.exp <= Date.now() || !t.w) throw Object.assign(new Error('Für das Schicken an den PC bitte kurz mit Google verbinden'), { auth: true });
  const r = await fetch(url, { ...opt, headers: { ...(opt.headers || {}), Authorization: 'Bearer ' + t.t } });
  if (r.status === 401) { ls.del(K.token); throw Object.assign(new Error('Anmeldung abgelaufen'), { auth: true }); }
  if (!r.ok) throw Object.assign(new Error(`Google Drive meldet Fehler ${r.status}`), { status: r.status });
  return r;
}
async function hochladen(name, blob, parent) {
  const meta = { name, parents: [parent], appProperties: { finanzen: 'handy' } };
  const fd = new FormData();
  fd.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
  fd.append('file', blob);
  return (await apiSchreiben(`${UPLOAD}?uploadType=multipart&fields=id,name`, { method: 'POST', body: fd })).json();
}
// Datei in den Eingang legen (Google Drive › 10 Finanzen › Eingang); der PC übernimmt sie beim nächsten Durchgang
// (bei der Anmeldung und alle 30 Minuten). Lässt Google die App dort nicht schreiben: in ihren eigenen Ordner.
export async function eingangHochladen(name, blob) {
  const ein = await eingangOrdner();
  if (ein) {
    try { return await hochladen(name, blob, ein); } catch (e) { if (e.auth || ![403, 404].includes(e.status)) throw e; }
  }
  return hochladen(name, blob, await handyOrdner(true));
}

// Kleine Dateien neben den Finanzdaten (10 Finanzen › Auswertung): der gemeinsame Stand der Geräte. null = nicht da
let auswertungId = null;
export async function ausAuswertung(name) {
  auswertungId ??= (await dateiSuchen()).parents?.[0] || null;
  if (!auswertungId) return null;
  const q = encodeURIComponent(`name='${name}' and '${auswertungId}' in parents and trashed=false`);
  const f = (await (await api(`${API}?q=${q}&spaces=drive&orderBy=modifiedTime desc&pageSize=1&fields=files(id)`)).json()).files?.[0];
  return f ? (await api(`${API}/${f.id}?alt=media`)).json() : null;
}
export const zeitstempel = () => {
  const n = new Date(), p = (x) => String(x).padStart(2, '0');
  return `${n.getFullYear()}${p(n.getMonth() + 1)}${p(n.getDate())}-${p(n.getHours())}${p(n.getMinutes())}${p(n.getSeconds())}`;
};

// ---------- Einlese-Dienst auf dem PC (nur von diesem PC aus erreichbar)
export const DIENST = 'http://127.0.0.1:48233';
export const amPc = () => matchMedia('(pointer: fine)').matches && !/android|iphone|ipad/i.test(navigator.userAgent);
export async function dienstPost(pfad, daten) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(DIENST + pfad, { method: 'POST', headers: { 'X-Finanzen': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify(daten), signal: ctl.signal, cache: 'no-store' });
    if (!r.ok) throw new Error(String(r.status));
    return await r.json();
  } finally { clearTimeout(t); }
}

// Dateien, die im Eingang (Google Drive › 10 Finanzen › Eingang) auf den PC warten – übernommene liegen in „verarbeitet“
export async function eingangDateien() {
  const ein = await eingangOrdner(), handy = await handyOrdner(false).catch(() => null);
  if (!ein && !handy) return null;
  const liste = async (o) => {
    const q = encodeURIComponent(`'${o}' in parents and trashed=false and mimeType!='application/vnd.google-apps.folder'`);
    return (await (await api(`${API}?q=${q}&spaces=drive&orderBy=modifiedTime desc&pageSize=50&fields=files(name,modifiedTime,createdTime)`)).json()).files || [];
  };
  const fs = [...(ein ? await liste(ein) : []), ...(handy ? await liste(handy) : [])];
  return fs.filter((f) => !/^(desktop\.ini|\.|App-Stand-Handy)/i.test(f.name));
}

// Nur auf dem eigenen Rechner zum Testen: Daten aus dem Ordner daten/ (nie im Repository)
export async function lokalLaden() {
  const r = await fetch('daten/' + CONFIG.dataFileName, { cache: 'no-store' });
  if (!r.ok) throw new Error('keine lokalen Testdaten');
  const text = await r.text();
  const j = pruefen(text);
  return { text, j, quelle: 'lokal', name: CONFIG.dataFileName, geaendert: r.headers.get('last-modified') || '', geladen: new Date().toISOString() };
}
