// Abgleich zwischen den Geräten: Was du an einer Buchung am Handy bearbeitest, gilt am PC – und umgekehrt.
// Hier: Steuer-Zuordnungen, abgehakte Buchungen („Zu prüfen“) und abgehakte Hinweise. Kategorien gleicht pruefen.js ab.
// Am PC über den Einlese-Dienst (POST /stand → Auswertung\App-Stand.json); am Handy als Datei App-Stand-Handy-*.json über
// Google Drive, zurück liest es App-Stand.json direkt aus Google Drive. Ein Neuaufbau am PC ist dafür nicht nötig.
// Je Schlüssel gilt die neueste Fassung: { e: Inhalt oder null (zurückgenommen), z: Zeit }. Was schon vor dem Abgleich da
// war, hat keine Zeit und bekommt einen Anfangswert – jede echte Änderung geht vor, sonst die Fassung vom PC.
import * as Q from './quelle.js';

const KV = 'app-abgleich';
const amPc = Q.amPc;
const ANFANG = () => (amPc() ? '2000-01-02T00:00:00.000' : '2000-01-01T00:00:00.000');
let STAND = {};              // Bereich → { Schlüssel: { e, z } }
let UNSYNC = new Set();      // „Bereich<Tab>Schlüssel“, die noch nicht beim PC bzw. in Google Drive sind
const BEREICH = new Map();   // Bereich → { hole(), setze(k, e), fertig() }
let geladen = null, timer = null, lauf = null, letzteZeit = '';
const NEU = '\t';

const jetzt = () => {
  let z = new Date().toISOString().slice(0, 23);
  if (z <= letzteZeit) z = new Date(Date.parse(`${letzteZeit}Z`) + 1).toISOString().slice(0, 23);
  return (letzteZeit = z);
};
const gleich = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sichern = () => Q.kvSchreiben(KV, { stand: STAND, unsync: [...UNSYNC] }).catch(() => {});

export function abgleichLaden() {
  return (geladen ??= Q.kvLesen(KV).then((v) => {
    if (v?.stand && typeof v.stand === 'object') STAND = v.stand;
    UNSYNC = new Set(v?.unsync || []);
  }).catch(() => {}));
}
// hole() liefert { Schlüssel: Inhalt } (null = Bereich wird nur über merke() gefüllt); setze(k, e|null) übernimmt eine
// Fassung von einem anderen Gerät; fertig() danach einmal zum Speichern
export function bereich(name, x) { BEREICH.set(name, x); }
export const bekannt = (name) => STAND[name] || null;

// Unterschiede zwischen dem Bereich und dem letzten Stand. still = beim Laden bzw. nach automatischem Umbenennen von
// Schlüsseln: Neues gilt als „von Anfang an“, Weggefallenes wird nicht als zurückgenommen gemeldet
function vergleichen(name, still) {
  const obj = BEREICH.get(name)?.hole?.();
  if (!obj) return 0;
  const s = (STAND[name] ??= {});
  let n = 0;
  for (const [k, e] of Object.entries(obj)) {
    if (s[k] && gleich(s[k].e, e)) continue;
    const kopie = JSON.parse(JSON.stringify(e));
    if (still && s[k]) s[k] = { e: kopie, z: s[k].z };
    else { s[k] = { e: kopie, z: still ? ANFANG() : jetzt() }; UNSYNC.add(name + NEU + k); }
    n++;
  }
  for (const k of Object.keys(s)) {
    if (s[k].e == null || k in obj) continue;
    s[k] = still ? { e: null, z: s[k].z, u: 1 } : { e: null, z: jetzt() }; n++;   // u = Schlüssel umbenannt
    if (!still) UNSYNC.add(name + NEU + k);
  }
  return n;
}
export async function nachgezogen(name) { await abgleichLaden(); if (vergleichen(name, true)) await sichern(); }
export async function geaendert(name) {
  await abgleichLaden();
  if (vergleichen(name, false)) { await sichern(); spaeter(); }
}
export async function merke(name, keys, anfang = false) {
  await abgleichLaden();
  const s = (STAND[name] ??= {});
  let n = 0;
  for (const k of keys) if (!s[k]) { s[k] = { e: 1, z: anfang ? ANFANG() : jetzt() }; UNSYNC.add(name + NEU + k); n++; }
  if (n) { await sichern(); if (!anfang) spaeter(); }
}
// noch nicht übertragene Änderungen (Zahl für den Hinweisbalken)
export const standOffen = () => UNSYNC.size;

const auswahl = (keys) => {
  const o = {};
  for (const x of keys) {
    const i = x.indexOf(NEU), b = x.slice(0, i), k = x.slice(i + 1), v = STAND[b]?.[k];
    if (v) (o[b] ??= {})[k] = v;
  }
  return o;
};
// Stand eines anderen Geräts übernehmen; gibt zurück, wie viele Einträge sich hier dadurch geändert haben
function mischen(fremd) {
  let n = 0;
  for (const [name, x] of BEREICH) {
    const s = (STAND[name] ??= {});
    let m = 0;
    for (const [k, r] of Object.entries(fremd?.[name] || {})) {
      if (!r || typeof r.z !== 'string') continue;
      const l = s[k];
      if (l && (l.z > r.z || (l.u && l.z === r.z))) continue;
      UNSYNC.delete(name + NEU + k);
      if (l && gleich(l.e, r.e)) { l.z = r.z; continue; }
      s[k] = { e: r.e, z: r.z };
      x.setze(k, r.e); m++;
    }
    if (m) x.fertig?.();
    n += m;
  }
  return n;
}

let nachher = null;   // app.js: nach eigenen Änderungen abgleichen (Kategorien und Stand zusammen)
export const abgleichNachher = (f) => { nachher = f; };
function spaeter() { clearTimeout(timer); timer = setTimeout(() => nachher?.(), amPc() ? 800 : 4000); }

// Abgleichen. true = hier hat sich etwas geändert (dann neu zeichnen)
export function standAbgleich() {
  return (lauf ??= abgleichen().catch((e) => { console.warn('Abgleich', e); return false; }).finally(() => { lauf = null; }));
}
async function abgleichen() {
  await abgleichLaden();
  const keys = [...UNSYNC], teil = auswahl(keys);
  if (amPc()) {
    const x = await Q.dienstPost('/stand', { stand: teil }).catch(() => null);
    if (x?.stand) { const n = mischen(x.stand); await sichern(); return n > 0; }
  }
  // Handy oder PC ohne Einlese-Dienst: über Google Drive (nur mit gültiger Anmeldung, sonst bleibt es vorgemerkt)
  let n = 0;
  if (Q.hatToken()) { const f = await Q.ausAuswertung('App-Stand.json').catch(() => null); if (f?.stand) n = mischen(f.stand); }
  const offen = keys.filter((k) => UNSYNC.has(k));
  if (offen.length && Q.kannSchreiben()) {
    const o = auswahl(offen), vorher = new Map(offen.map((x) => { const i = x.indexOf(NEU); return [x, STAND[x.slice(0, i)]?.[x.slice(i + 1)]?.z]; }));
    await Q.eingangHochladen(`App-Stand-Handy-${Q.zeitstempel()}.json`, new Blob([JSON.stringify({ version: 1, stand: o })], { type: 'application/json' }));
    // nur austragen, was sich während des Hochladens nicht noch einmal geändert hat
    for (const [x, z] of vorher) { const i = x.indexOf(NEU); if (STAND[x.slice(0, i)]?.[x.slice(i + 1)]?.z === z) UNSYNC.delete(x); }
  }
  await sichern();
  return n > 0;
}
