// Jahresvorschau (Bereich Geldfluss › Vorschau): immer Januar–Dezember, dazu schlicht je ein Randmonat davor und danach
// (zählen nicht in den Summen); vergangene Monate des Jahres zeigen den festgehaltenen Plan. Einnahmen und Ausgaben je Monat, in Rubriken
// mit aufklappbaren Einzelposten und ihrer Herkunft (Beleg, aus Buchungen erkannt, Regel, Annahme, eigener Posten).
// Gerechnet wird am PC (vorschau_daten.py → D.j.vorschau) – dieselben Zahlen stehen in Vorschau-12-Monate.xlsx.
// Hier wird nichts geschätzt, nur gezeigt: jeder Posten kaufmännisch auf volle Euro gerundet, alle Summen (Rubrik, Monat,
// Jahr, Ergebnis) aus den gezeigten Zahlen addiert.
// Plan/Ist: Der Plan eines Monats wird beim letzten Aufbau vor Monatsbeginn festgehalten und dann mit den Buchungen verglichen.
// Keine Imports von app.js: Helfer kommen als H. Geld in Cent.

let H = null;
const offen = new Set();          // aufgeklappte Rubriken (Schlüssel; „d3:…“ = Tabelle der drei Monate) – anfangs alles zu
const offenP = new Set();         // aufgeklappte Posten (Herkunft)
let vglMonat = '';                // gewählter Monat im Plan/Ist
// Zeitraum der Tabelle „Monat für Monat“ (von/bis als JJJJ-MM, auf diesem Gerät gemerkt); ohne Wahl: Januar–Dezember
const ZR_LS = 'finanzen.vorschau.zeitraum';
let zr = (() => { try { return JSON.parse(localStorage.getItem(ZR_LS) || 'null'); } catch { return null; } })();

// ---------------------------------------------------------------- Einrichtung: Artikel herausnehmen und wieder einplanen
// Deine Auswahl wirkt sofort hier (die Rubrik Einrichtung wird mit ihr neu gerechnet) und wird am PC über den Einlese-Dienst
// in Planung.xlsx (Blatt Einrichtung) eingetragen – danach baut der PC Vorschau und Excel neu. Auf anderen Geräten (Handy)
// geht sie als Datei „Einrichtung-Auswahl-….json“ in den Eingang in Google Drive; der PC trägt sie beim nächsten Durchgang
// ein (eingang_pruefen.py). Ohne gültige Anmeldung bleibt sie vorgemerkt (Knopf „an den PC schicken“). Ein übertragener Eintrag fällt weg, sobald Daten
// da sind, die nach ihm gebaut wurden (dann steht er in Planung.xlsx – oder du hast ihn dort inzwischen selbst geändert).
import * as Q from './quelle.js';
const KV_E = 'vorschau.einrichtung';
let ENT = null, ladeP = null, neuZ = null, meldung = '', anker = '';
let geprueft = '';          // Datenstand (v.erstellt), gegen den die übertragenen Einträge zuletzt abgeglichen wurden
const gOffen = new Set();   // aufgeklappte Listen „Gekauft“ / „Gestrichen“
const ekey = (x) => `${x.raum}|${x.name}`;
const amPc = () => matchMedia('(pointer: fine)').matches && !/android|iphone|ipad/i.test(navigator.userAgent);
const jetztLokal = () => { const d = new Date(), p = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
const entSpeichern = () => Promise.resolve(H.kvSchreiben(KV_E, { ent: Object.fromEntries(ENT || []) })).catch(() => {});
// Übertragene Einträge fallen weg, sobald Daten da sind, die nach ihnen gebaut wurden (gibt die Zahl der gelöschten zurück)
function entAbgleich(v) {
  let weg = 0;
  if (ENT) for (const [k, e] of ENT) if (e.sync && v?.erstellt && v.erstellt > String(e.zeit).slice(0, 16)) { ENT.delete(k); weg++; }
  geprueft = v?.erstellt || '';
  return weg;
}
// Auch nach „↻ Daten einlesen“ in derselben Sitzung: neuer Datenstand → übertragene Einträge erneut abgleichen
function entPruefen(v) {
  if (ENT && v?.erstellt && v.erstellt !== geprueft && entAbgleich(v)) entSpeichern();
}
async function entLaden(v) {
  const l = await Promise.resolve(H.kvLesen(KV_E)).catch(() => null);
  ENT = new Map(Object.entries(l?.ent || {}));
  if (entAbgleich(v)) await entSpeichern();
  if ([...ENT.values()].some((e) => !e.sync)) senden();
}
async function handySenden(offenE, interaktiv) {
  try {
    if (!Q.kannSchreiben()) {
      if (!interaktiv) { meldung = 'Auf diesem Gerät vorgemerkt – mit „an den PC schicken“ geht es in den Eingang, der PC trägt es dann in Planung.xlsx ein.'; return false; }
      await Q.anmelden();
    }
    const d = new Date(), p = (x) => String(x).padStart(2, '0');
    const name = `Einrichtung-Auswahl-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.json`;
    const text = JSON.stringify({ version: 1, zeit: jetztLokal(), liste: offenE.map(([, e]) => ({ raum: e.raum, name: e.name, status: e.status, monat: e.monat })) }, null, 1);
    await Q.eingangHochladen(name, new Blob([text], { type: 'application/json' }));
    for (const [k, e] of offenE) if (ENT.get(k) === e) e.sync = true;
    meldung = 'An den PC geschickt – er trägt es beim nächsten Durchgang (spätestens nach 30 Minuten) in Planung.xlsx ein und baut Vorschau und Excel neu.';
    await entSpeichern();
    return true;
  } catch (e) {
    meldung = `Vorgemerkt, noch nicht an den PC geschickt: ${e.message || e}`;
    return false;
  } finally { neuZ?.(); }
}
async function senden(interaktiv) {
  const offenE = [...ENT.entries()].filter(([, e]) => !e.sync);
  if (!offenE.length) return;
  if (!amPc() || !H.DIENST) { await handySenden(offenE, interaktiv); return; }
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch(H.DIENST + '/einrichtung', { method: 'POST', headers: { 'X-Finanzen': '1', 'Content-Type': 'application/json' }, signal: ctl.signal, cache: 'no-store',
      body: JSON.stringify({ artikel: offenE.map(([, e]) => ({ raum: e.raum, name: e.name, status: e.status, monat: e.monat })) }) });
    const x = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(x.fehler || String(r.status));
    for (const [k, e] of offenE) if (ENT.get(k) === e) e.sync = true;
    meldung = `In Planung.xlsx eingetragen${x.nicht_gefunden ? ` (${x.nicht_gefunden} Artikel dort nicht gefunden)` : ''} – der PC baut Vorschau und Excel neu.`;
    await entSpeichern();
  } catch (e) {
    // anderer Rechner ohne Einlese-Dienst: wie am Handy über den Eingang
    if (Q.kannSchreiben() && await handySenden(offenE, false)) return;
    meldung = `Vorgemerkt, noch nicht in Planung.xlsx: ${e.name === 'AbortError' ? 'Einlese-Dienst antwortet nicht' : e.message}. Ich versuche es beim nächsten Öffnen wieder.`;
  } finally { clearTimeout(t); neuZ?.(); }
}
function setzeArtikel(x, status, monat) {
  ENT.set(ekey(x), { raum: x.raum, name: x.name, status, monat, zeit: jetztLokal(), sync: false });
  // ein alter Haken „weglassen“ gilt nicht mehr, wenn der Artikel neu gesetzt wird (sonst fehlte er nach dem Wiedereinplanen still)
  const o = optLesen(), ok = `e:${ekey(x)}`;
  if (ok in o) { delete o[ok]; optSchreiben(o); }
  entSpeichern();
  senden();
  neuZ?.();
}
// Artikel mit deiner Auswahl: status offen | raus (herausgenommen) | gekauft | entfaellt
function wirksam(v) {
  const st = { herausgenommen: 'raus', 'entfällt': 'entfaellt', gekauft: 'gekauft' }, opt = optLesen();
  return (v.einrichtung || []).map((x) => {
    const e = ENT?.get(ekey(x)), y = e ? { ...x, status: st[e.status] || 'offen', monat: e.monat || x.monat, vorgemerkt: !e.sync } : x;
    return y.status === 'offen' && opt[`e:${ekey(y)}`] === false ? { ...y, status: 'optaus' } : y;   // Haken weg: nur zum Durchrechnen nicht kaufen
  });
}
// Jahresfenster: Januar–Dezember (kern) plus je ein Randmonat davor und danach; Summen zählen nur Januar–Dezember
const kernVon = (v) => v.kern || [0, v.monate.length - 1];
const imKern = (v, i) => { const [a, b] = kernVon(v); return i >= a && i <= b; };
const jahrSumme = (v, werte) => werte.reduce((t, x, i) => t + (imKern(v, i) ? x : 0), 0);
const jahrVon = (v) => v.jahr || +v.monate[kernVon(v)[0]].slice(0, 4);
// gewählter Zeitraum als Indizes in v.monate (ungültige oder veraltete Wahl: Januar–Dezember)
function bereichVon(v) {
  const M = v.monate, [ka, kb] = kernVon(v);
  let a = zr ? M.indexOf(zr.von) : -1, b = zr ? M.indexOf(zr.bis) : -1;
  if (a < 0 || b < 0 || b < a) { a = ka; b = kb; }
  return [a, b];
}
const bereichName = (v, a, b) => { const [ka, kb] = kernVon(v); return a === ka && b === kb ? `Jahr ${jahrVon(v)}` : a === b ? H.monKurz(v.monate[a]) : `${H.monKurz(v.monate[a])} – ${H.monKurz(v.monate[b])}`; };
function zeitraumHtml(v) {
  const M = v.monate, [a, b] = bereichVon(v), [ka, kb] = kernVon(v), n = M.length - 1;
  const opt = (sel, von) => M.map((k, i) => `<option value="${k}"${i === sel ? ' selected' : ''}${von ? (i > b ? ' disabled' : '') : (i < a ? ' disabled' : '')}>${H.monKurz(k)}</option>`).join('');
  const schnell = [['3 Monate', 0, Math.min(2, n)], ['6 Monate', 0, Math.min(5, n)], ['12 Monate', 0, Math.min(11, n)], [`Jahr ${jahrVon(v)}`, ka, kb], ['alles', 0, n]]
    .map(([t, x, y]) => `<button class="vs-zr-b${x === a && y === b ? ' an' : ''}" data-vszr="${M[x]}|${M[y]}" aria-pressed="${x === a && y === b}">${t}</button>`).join('');
  return `<div class="vs-zr" role="group" aria-label="Zeitraum"><label>von <select data-vszrsel="von">${opt(a, true)}</select></label><label>bis <select data-vszrsel="bis">${opt(b, false)}</select></label><span class="vs-zr-s">${schnell}</span></div>`;
}
function anzahlHtml(a) {
  const s0 = anz; anz = 'jahr'; const nj = anzahlVon(a); anz = s0;
  const k = [['3', '3 Monate'], ['6', '6 Monate'], ['12', '12 Monate'], ['jahr', `bis ${H.monKurz(a.monate[nj - 1])}`]]
    .map(([w, t]) => `<button class="vs-zr-b${anz === w ? ' an' : ''}" data-vsanz="${w}" aria-pressed="${anz === w}">${t}</button>`).join('');
  return `<div class="vs-zr" role="group" aria-label="Zeitraum"><span class="vs-zr-s">${k}</span></div>`;
}
// Knopf „alles aufklappen / alles zuklappen“ für die Tabelle (beim Öffnen der App ist alles zu)
function klappKnopf(v) {
  const ks = (dreiModell(v)?.zeilen || []).filter((z) => z.art === 'rub' && z.posten.length).map((z) => z.key);
  if (!ks.length) return '';
  const alle = ks.every((k) => offen.has(k));
  return `<button class="btn sm" data-vsklappalle="${alle ? 'zu' : 'auf'}" data-keys="${H.esc(ks.join('|'))}" aria-label="${alle ? 'Alle Rubriken zuklappen' : 'Alle Rubriken mit ihren Posten aufklappen'}">${alle ? '▴ alles zuklappen' : '▾ alles aufklappen'}</button>`;
}
const dlKnoepfe = (t) => `<span class="vs-dl"><button class="btn sm" data-vsdl="xlsx:${t}" title="Diese Tabelle mit allen Posten als Excel-Datei herunterladen (formatiert)">Als Excel</button><button class="btn sm" data-vsdl="pdf:${t}" title="Diese Tabelle mit allen Posten als PDF (im Druckfenster „Als PDF speichern“ wählen)">Als PDF</button></span>`;

// Vorschau mit deiner Auswahl: Rubrik Einrichtung je Raum neu, Ausgaben und Ergebnis angepasst (Cent, genau)
function mitAuswahl(v) {
  if ((!ENT?.size && !Object.keys(optLesen()).some((k) => k.startsWith('e:'))) || !v.einrichtung?.length) return v;
  const w = structuredClone(v), l = wirksam(v), n = w.monate.length;
  let rub = w.rubriken.find((r) => r.key === 'einrichtung');
  const alt = rub ? rub.werte.slice() : Array(n).fill(0);
  const vorher = new Map((rub?.posten || []).map((p) => [p.id, p]));
  const neu = (rub?.posten || []).filter((p) => !p.id.startsWith('einrichtung:'));
  for (const raum of [...new Set(l.map((x) => x.raum))]) {
    const alle = l.filter((x) => x.raum === raum), of = alle.filter((x) => x.status === 'offen');
    const id0 = `einrichtung:${H.norm(raum)}`;   // vergangene Monate: festgehaltener Plan bleibt
    const werte = w.monate.map((k, i) => (i < (w.ab || 0) ? (vorher.get(id0)?.werte[i] || 0) : of.filter((x) => x.monat === k).reduce((t, x) => t + x.c, 0)));
    const weg = alle.filter((x) => x.status === 'optaus');   // per Haken weggelassen: Zeile bleibt, damit man ihn wieder setzen kann
    if (!werte.some(Boolean) && !weg.length) continue;
    const st = {};
    for (const x of of) st[x.stufe || 'ohne Einstufung'] = (st[x.stufe || 'ohne Einstufung'] || 0) + x.c;
    const fest = of.filter((x) => x.fest).length, raus = alle.filter((x) => x.status === 'raus').length;
    const erl = alle.filter((x) => ['gekauft', 'entfaellt', 'finanziert'].includes(x.status)).length, id = `einrichtung:${H.norm(raum)}`;
    neu.push({ ...(vorher.get(id) || { art: 'eigen', beleg: 'Kaufliste Dettenhofen (Planung.xlsx, Blatt Einrichtung)' }), id, rubrik: 'einrichtung', name: raum, werte, summe: jahrSumme(w, werte),
      annahme: fest < of.length, artikel: [...of, ...weg],
      herkunft: `${of.length} Artikel offen: ${Object.entries(st).map(([k, c]) => `${k} ${H.eur(c)}`).join(', ')} (${fest} mit festem Preis, ${of.length - fest} geschätzt)`
        + (erl ? `, ${erl} gekauft, finanziert oder entfallen` : '') + (raus ? `, ${raus} herausgenommen` : '') });
  }
  if (!rub && neu.length) { rub = { key: 'einrichtung', name: 'Einrichtung', bereich: 'aus' }; w.rubriken.splice(Math.max(0, w.rubriken.findIndex((r) => r.key === 'leben')), 0, rub); }
  if (rub) {
    rub.posten = neu;
    rub.werte = w.monate.map((_, i) => neu.reduce((t, p) => t + p.werte[i], 0));
    rub.summe = jahrSumme(w, rub.werte);
    if (!neu.length) w.rubriken = w.rubriken.filter((r) => r !== rub);
  }
  const jetzt = rub && neu.length ? rub.werte : Array(n).fill(0);
  w.ausgaben = w.ausgaben.map((c, i) => c - alt[i] + jetzt[i]);
  w.ergebnis = w.einnahmen.map((c, i) => c - w.ausgaben[i]);
  return w;
}

// Sammelliste: alle herausgenommenen Artikel mit Summe; je Artikel „einplanen in …“ Monat oder „ganz streichen“.
// Darunter (aufklappbar) die gekauften und die gestrichenen Artikel – von dort zurück in einen Monat oder in die Sammelliste.
function sammelHtml(v) {
  const alle = wirksam(v), l = alle.filter((x) => x.status === 'raus'), g = alle.filter((x) => x.status === 'entfaellt'), gk = alle.filter((x) => x.status === 'gekauft');
  // nur offene Monate: vergangene haben einen festgehaltenen Plan, ein dorthin eingeplanter Artikel zählte in keinem Monat
  const opts = v.monate.slice(v.ab || 0).map((k) => `<option value="${k}">${H.monKurz(k)}</option>`).join('');
  const zeile = (x, extra, hilfe) => `<li><span>${H.esc(x.name)}<small>${H.esc(x.raum)} · ${H.esc(x.stufe || '')}${x.monat ? ` · war ${H.monKurz(x.monat)}` : ''}${x.vorgemerkt ? ' · vorgemerkt' : ''}</small></span>`
    + `<b>${x.fest ? '' : 'ca. '}${H.eur(x.c)}</b><label class="vs-ein"><span class="vs-sr">${hilfe}</span><select data-vsein="${H.esc(ekey(x))}" aria-label="${H.esc(x.name)}: ${hilfe}"><option value="">einplanen in …</option>${opts}<option disabled>──────</option>${extra}</select></label></li>`;
  const summe = (a) => H.eur(a.reduce((t, x) => t + x.c, 0));
  const liste = !l.length ? '<p class="bx-u">Noch nichts herausgenommen. Einzelne Artikel nimmst du in Planung.xlsx heraus (10 Finanzen › Auswertung, Blatt Einrichtung).</p>'
    : `<ul class="vs-art vs-raus-l">${l.map((x) => zeile(x, '<option value="streichen">ganz streichen</option>', 'Einplanen in Monat oder ganz streichen')).join('')}
      <li class="vs-art-s"><span>${l.length} Artikel herausgenommen</span><b>${summe(l)}</b></li></ul>`;
  const zurueck = '<option value="raus">zurück in die Sammelliste</option>';
  const klapp = (key, titel, a, wort) => !a.length ? '' : `<details class="vs-gestr" data-vsklapp="${key}"${gOffen.has(key) ? ' open' : ''}><summary>${titel}: ${a.length} Artikel, ${summe(a)}</summary>
      <ul class="vs-art vs-raus-l">${a.map((x) => zeile(x, zurueck, 'Wieder einplanen oder zurück in die Sammelliste')).join('')}
      <li class="vs-art-s"><span>${a.length} Artikel ${wort}</span><b>${summe(a)}</b></li></ul></details>`;
  return liste + klapp('gek', 'Gekauft', gk, 'gekauft') + klapp('gestr', 'Gestrichen', g, 'gestrichen') + (meldung ? `<p class="vs-meld">${H.esc(meldung)}${ENT && [...ENT.values()].some((e) => !e.sync) ? ' <button class="link" data-vssenden>an den PC schicken</button>' : ''}</p>` : '')
    + '<p class="muted klein">Herausgenommene, gekaufte und gestrichene Artikel zählen in keinem Monat. Wieder einplanen: Monat wählen. „Ganz streichen“ setzt den Artikel auf „entfällt“, er steht dann unter „Gestrichen“. „gekauft“ tippst du beim Artikel in der Rubrik Einrichtung an. Dasselbe geht in Planung.xlsx (Status „herausgenommen“, „gekauft“, „entfällt“ bzw. „offen“ und Monat).</p>';
}

const HER = {
  beleg: ['Beleg', 'laut Beleg (Vertrag, Schreiben)'],
  vertrag: ['erkannt', 'aus deinen Buchungen erkannt'],
  plan: ['Regel', 'nach fester Regel berechnet'],
  annahme: ['Annahme', 'Annahme – kein Beleg'],
  eigen: ['eigen', 'eigener Posten aus Planung.xlsx'],
};
const herkunft = (p) => (p.annahme ? 'annahme' : p.art);

// Kaufmännisch auf volle Euro runden (ab 50 Cent auf, z. B. 324,50 € → 325 €), Cent → Euro
const kfm = (c) => Math.sign(c) * Math.round(Math.abs(c) / 100);

// Gerundete Anzeige der ganzen Vorschau: jeder Posten je Monat kaufmännisch gerundet; Rubrik, Bereich, Ergebnis und
// Jahressumme aus den gezeigten (gerundeten) Zahlen addiert – sie gehen genau auf, können aber um ein paar Euro vom
// Cent-genauen Wert abweichen (vom Nutzer so gewünscht, 23.11.2026)
function gerundet(v) {
  const n = v.monate.length, rub = new Map(), pos = new Map(), ber = { ein: Array(n).fill(0), aus: Array(n).fill(0) };
  for (const r of v.rubriken) {
    const rw = Array(n).fill(0);
    for (const p of r.posten) {
      const pw = p.werte.map(kfm);
      pos.set(p.id, pw);
      pw.forEach((x, i) => { rw[i] += x; });
    }
    rub.set(r.key, rw);
    rw.forEach((x, i) => { ber[r.bereich][i] += x; });
  }
  const erg = ber.ein.map((x, i) => x - (ber.aus[i] || 0));
  return { rub, pos, ber, erg };
}

const summe = (a) => a.reduce((t, x) => t + x, 0);
const e0 = (x) => (x ? H.eur0(x * 100) : '–');                       // Euro (ganze Zahl) → „1.234 €“, 0 → „–“
const pm0 = (x) => (x ? `${x > 0 ? '+' : '−'}${H.eur0(Math.abs(x) * 100)}` : '±0 €');

// ---------------------------------------------------------------- Geldbedarf: wie viel Geld fehlt am tiefsten Punkt?
// Start: frei verfügbares Geld am Datenstand (eigene Konten ohne Mietkaution, Kinder- und gemeinsame Konten).
// Rest des laufenden Monats wie im Cockpit (feste Abbuchungen bis Monatsende, restliche Lebenshaltung, erwartetes Gehalt),
// danach je Monat die Vorschau (gezeigte, gerundete Zahlen). Das Gehalt kommt am Monatsende – deshalb zählen alle Ausgaben
// eines Monats vor dem Gehalt: tiefster Stand = Stand am Monatsanfang − Ausgaben; Stand am Ende = tiefster Stand + Einnahmen.
// Geldbedarf = wie weit der tiefste dieser Stände unter 0 liegt. Alles in ganzen Euro – jede Zeile geht genau auf.
// alt = true: Lebenshaltung mit Ø 12 Monate statt der Grundlage der Vorschau (nur zum Vergleich)
// extra[i]: Euro, die im Monat i zusätzlich (+) oder weniger (−) ausgegeben werden (Optionen an-/abgehakt)
function bedarfRechnen(v, G, alt = false, extra = null) {
  // Start und Rest des laufenden Monats: gerechnet am PC (vorschau_daten.py, v.start) – dieselben Zahlen stehen in der Excel
  const S = v?.start, start = S ? S.frei : H.ruecklagen?.();
  if (start == null || !v?.monate?.length) return null;
  const lr = v.rubriken.find((r) => r.key === 'leben'), leben = lr?.posten[0];
  // alt: Lebenshaltung mit Ø 12 Monate statt der Grundlage (alle Kategorien zusammen)
  const lp = (i) => (alt && lr ? lr.posten.reduce((t, p) => t + (p.schnitt != null ? kfm(p.schnitt) - kfm(p.werte[i]) : 0), 0) : 0);
  const zeilen = [];
  let stand = kfm(start);
  const ab = v.ab || 0, R = S?.rest;
  const d3 = v.drei?.laufend ? v.drei : null;
  if (d3 && R?.monat && R.monat < v.monate[ab]) {
    // wie „Diesen und die nächsten zwei Monate“: Kontostand heute + was je Rubrik noch kommt bzw. abgeht
    const lp = v.laufend?.monat === R.monat ? v.laufend.posten || [] : [];
    const gross = lp.filter((p) => p.c < 0).map((p) => ({ name: p.name, c: kfm(-p.c) })).sort((a, b) => b.c - a.c);
    const ein = d3.rubriken.filter((x) => x.bereich === 'ein').reduce((t, x) => t + x.offen, 0);
    const aus = d3.rubriken.filter((x) => x.bereich === 'aus').reduce((t, x) => t + x.offen, 0);
    stand = d3.konto.heute;
    zeilen.push({ k: R.monat, rest: true, anf: stand, aus, ein, tag: +v.start.datum.slice(8), gross });
    stand += ein - aus;
  } else if (R?.monat && R.monat < v.monate[ab]) {
    const lp = v.laufend?.monat === R.monat ? v.laufend.posten || [] : [];
    const gross = lp.filter((p) => p.c < 0).map((p) => ({ name: p.name, c: kfm(-p.c) })).sort((a, b) => b.c - a.c);
    const ein = kfm(R.gehalt) + lp.filter((p) => p.c > 0).reduce((t, p) => t + kfm(p.c), 0);
    const aus = kfm(R.fest) + kfm(R.leben) + gross.reduce((t, x) => t + x.c, 0);
    zeilen.push({ k: R.monat, rest: true, anf: stand, aus, ein, tag: +v.start.datum.slice(8), gross });
    stand += ein - aus;
  }
  const lauf = S ? null : H.verlauf5(alt)?.lauf;   // ältere Daten ohne v.start: wie im Cockpit gerechnet
  if (lauf && lauf.k < v.monate[ab]) {
    // was in diesem Monat noch kommt bzw. abgeht – dazu eigene Posten aus Planung.xlsx, die in diesem Monat fällig, aber noch nicht gebucht sind
    const lp = v.laufend?.monat === lauf.k ? v.laufend.posten || [] : [];
    const gross = lp.filter((p) => p.c < 0).map((p) => ({ name: p.name, c: kfm(-p.c) })).sort((a, b) => b.c - a.c);
    // nur das erwartete Gehalt – sonstige Einnahmen zählen wie in der Vorschau nicht (Entscheidung vom 23.11.2026)
    const ein = kfm(lauf.gehaltKommt) + lp.filter((p) => p.c > 0).reduce((t, p) => t + kfm(p.c), 0);
    const aus = kfm(lauf.offenFest) + kfm(lauf.varKommt) + gross.reduce((t, x) => t + x.c, 0);
    zeilen.push({ k: lauf.k, rest: true, anf: stand, aus, ein, tag: lauf.tag, gross });
    stand += ein - aus;
  }
  for (let i = ab; i < v.monate.length; i++) {
    const aus = G.ber.aus[i] + lp(i) + (extra?.[i] || 0), ein = G.ber.ein[i];
    const ps = ['einmalig', 'einrichtung'].flatMap((k) => v.rubriken.find((r) => r.key === k)?.posten || []);
    const gross = [...ps.map((p) => ({ name: p.name, c: (G.pos.get(p.id)?.[i] || 0) + (extra?.pos?.get(p.id)?.w[i] || 0) })),
      ...[...(extra?.pos || [])].filter(([id]) => id.startsWith('einrichtung:') && !ps.some((p) => p.id === id)).map(([, x]) => ({ name: x.name, c: x.w[i] }))]
      .filter((x) => x.c >= 100).sort((a, b) => b.c - a.c);
    zeilen.push({ k: v.monate[i], i, anf: stand, aus, ein, gross });
    stand += ein - aus;
  }
  for (const z of zeilen) { z.tief = z.anf - z.aus; z.ende = z.tief + z.ein; }
  const t = zeilen.reduce((m, z) => (z.tief < m.tief ? z : m), zeilen[0]);
  const e = zeilen.reduce((m, z) => (z.ende < m.ende ? z : m), zeilen[0]);   // tiefster Stand am Monatsende (nach dem Gehalt)
  return { start: kfm(start), zeilen, tief: t, bedarf: Math.max(0, -t.tief), endeTief: e, bedarfEnde: Math.max(0, -e.ende), leben };
}
// ---- Weglassen und Depot: Haken direkt in „Monat für Monat“. Nur hier auf diesem Gerät (localStorage), die Planung bleibt.
// Schlüssel: „e:Raum|Artikel“ (Einrichtungs-Artikel), „p:<Posten-ID>“ (eigener Posten mit Annahme: Einmaliges, Ratenkäufe),
// „depot“ (Depot Oskar auflösen). Wert false = weglassen; beim Depot true = auflösen.
const OPT_LS = 'fd.vs.opt';
const optLesen = () => { try { return JSON.parse(localStorage.getItem(OPT_LS) || '{}') || {}; } catch { return {}; } };
const optSchreiben = (o) => { try { localStorage.setItem(OPT_LS, JSON.stringify(o)); } catch {} };
const istOpt = (r, p) => ['einmalig', 'kredite'].includes(r.key) && p.art === 'eigen' && p.annahme;
// Vorschau mit deinen Haken: weggelassene eigene Posten auf 0 (Zeile bleibt stehen), Depot als Einnahme im ersten offenen Monat.
// Einrichtungs-Artikel wirken schon über wirksam()/mitAuswahl().
function mitOptionen(v) {
  const st = optLesen(), ab = v.ab || 0, dp = null;   // Depot Oskar ist verkauft (12/2026) – kein Haken mehr
  if (!Object.keys(st).length) return v;
  const w = structuredClone(v);
  for (const r of w.rubriken) for (const p of r.posten) {
    if (!istOpt(r, p)) continue;
    p.opt = `p:${p.id}`;
    if (st[p.opt] === false) { p.optAus = true; p.werte = p.werte.map((c, i) => (i >= ab ? 0 : c)); }
  }
  if (dp?.c > 0) {
    const an = st.depot === true;
    const p = { id: 'depot:oskar', rubrik: 'depot', name: `Depot Oskar auflösen (${H.eur0(dp.c)})`, art: 'eigen', annahme: true, opt: 'depot', optAus: !an,
      werte: w.monate.map((_, i) => (an && i === ab ? dp.c : 0)), beleg: `Kurswert laut Baader-Kundenportal per ${H.dde(dp.stichtag)} (${dp.n} Papiere) – Verkaufskosten und Steuer nicht abgezogen`,
      herkunft: `Wenn du das Depot auflöst: Geld im ${H.monLang(w.monate[ab])} auf dem Konto angenommen` };
    w.rubriken.splice(w.rubriken.findIndex((r) => r.bereich === 'aus'), 0, { key: 'depot', name: 'Depot auflösen', bereich: 'ein', posten: [p], werte: p.werte });
  }
  return w;
}
// Einrichtungs-Raum: Haken-Zustand aus seinen Artikeln (an, aus oder gemischt)
const raumStand = (p) => { const l = p.artikel || []; const an = l.filter((x) => x.status !== 'optaus').length; return an === l.length ? 'an' : an ? 'teils' : 'aus'; };
const cb = (key, an, label, teils = false) => `<input type="checkbox" class="vs-cb" data-vsopt="${H.esc(key)}"${an ? ' checked' : ''}${teils ? ' data-teils="1"' : ''} aria-label="${H.esc(label)}" title="Haken weg = nicht kaufen (nur zum Durchrechnen, ändert deine Planung nicht)">`;

// Wirkt einer deiner Haken? Nur Schlüssel, die zu einem vorhandenen Posten bzw. offenen Artikel gehören (alte Schlüssel zählen nicht).
// v: Vorschau nach mitAuswahl/mitOptionen (Posten tragen p.opt)
function auswahlWirkt(v) {
  const st = optLesen(), l = wirksam(v);
  return Object.keys(st).some((k) => (k.startsWith('e:') ? l.some((x) => x.status === 'optaus' && `e:${ekey(x)}` === k)
    : (k !== 'depot' || st.depot === true) && v.rubriken.some((r) => r.posten.some((p) => p.opt === k))));
}
// Für das Cockpit: tiefster Kontostand am Monatsende und vor dem Gehalt, mit deinen Haken (dieselbe Rechnung wie in der Vorschau)
export function geldbedarf(h) {
  H = h;
  const v0 = H.D().j.vorschau;
  if (!v0?.monate?.length) return null;
  // Einrichtungs-Auswahl (IndexedDB) auch laden, wenn die Vorschau in dieser Sitzung noch nicht offen war; danach zeichnet
  // das Cockpit einmal neu (h.neuZeichnen prüft selbst, ob das Cockpit noch zu sehen ist)
  if (v0.einrichtung?.length && !ENT && !ladeP) ladeP = entLaden(v0).then(() => h.neuZeichnen?.());
  entPruefen(v0);
  try { localStorage.removeItem(OPT_LS); } catch {}   // Haken der früheren Tabelle „Monat für Monat“ gibt es nicht mehr
  const v = mitAuswahl(v0), B = bedarfRechnen(v, gerundet(v));
  return B ? { ...B, bis: B.zeilen.at(-1).k, eigeneAuswahl: auswahlWirkt(v) } : null;
}

// Wohin ein Posten führt (Buchungen, Gehalt, Fixkosten …)
function zielVon(p) {
  if (p.id === 'gehalt') return { tab: 'gehalt' };
  if (p.id === 'leben' || p.id.startsWith('leben:')) return { tab: 'fix', fixtab: 'vertraege', konto: '', _springe: '#fix-leben' };
  if (p.id.startsWith('unterhalt:') || p.rubrik === 'unterhalt') return H.zuBuchungen({ q: 'unterhalt', konto: '' });
  if (p.id.startsWith('kredit:')) return { tab: 'vermoegen' };
  if (p.vertrag) {
    const da = H.fixkostenErkennen().some((f) => H.vertragsKey(f) === p.vertrag);
    return da ? H.zuBuchungen({ vertrag: p.vertrag, konto: '' }) : H.zuBuchungen({ q: `an:"${p.name}"`, konto: '' });
  }
  if (p.such?.wort) return H.zuBuchungen({ q: p.such.wort, konto: '' });
  return null;
}

// Artikel eines Einrichtungs-Postens (offen, aus Planung.xlsx › Einrichtung): Name, Einstufung, Preis (fest oder geschätzt)
function artikelHtml(l, raum) {
  const zeilen = [...l].sort((a, b) => b.c - a.c).map((x) => `<li class="${x.status === 'optaus' ? 'vs-optaus' : ''}">${raum ? cb(`e:${ekey({ raum, name: x.name })}`, x.status !== 'optaus', `${x.name} kaufen`) : ''}<span>${H.esc(x.name)}<small>${H.esc(x.stufe || '')}${x.monat ? ` · ${H.monKurz(x.monat)}` : ''}${x.notiz ? ` · ${H.esc(x.notiz)}` : ''}</small></span>`
    + `<b class="${x.fest ? '' : 'vs-ca'}" title="${x.fest ? 'fester Preis (Angebot oder Warenkorb)' : 'Schätzpreis aus deiner Kaufliste'}">${x.fest ? '' : 'ca. '}${H.eur(x.c)}</b>`
    + (raum ? `<button class="vs-raus vs-gek" data-vsgek="${H.esc(ekey({ raum, name: x.name }))}" title="Gekauft – zählt in keinem Monat mehr, steht unter „Gekauft“">gekauft</button>` : '')
    + (raum ? `<button class="vs-raus" data-vsraus="${H.esc(ekey({ raum, name: x.name }))}" title="Aus ${H.esc(x.monat ? H.monKurz(x.monat) : 'dem Monat')} herausnehmen – kommt in die Sammelliste">rausnehmen</button>` : '') + '</li>').join('');
  const an = l.filter((x) => x.status !== 'optaus');
  return `<ul class="vs-art">${zeilen}<li class="vs-art-s"><span>${an.length} Artikel ${an.length < l.length ? `eingeplant (${l.length - an.length} per Haken weggelassen)` : 'offen'}</span><b>${H.eur(an.reduce((t, x) => t + x.c, 0))}</b></li></ul>`;
}

function tabelleHtml(v, G) {
  const M = v.monate, [ra, rb] = bereichVon(v), idx = M.map((_, i) => i).filter((i) => i >= ra && i <= rb);
  const rc = () => '';
  const alt = v.alt || {};
  const kopf = `<tr><th class="vs-n" scope="col">Rubrik und Posten</th>${idx.map((i) => M[i]).map((k, i) => `<th scope="col" class="${rc(i)}"${alt[k] ? ` title="festgehaltener Plan vom ${H.dde(alt[k])} – Ist unter „Plan und Ist“"` : ''}>${H.monKurz(k)}${alt[k] ? '<small class="vs-altm">Plan</small>' : ''}</th>`).join('')}<th scope="col" class="vs-s">${H.esc(bereichName(v, ra, rb))}<small>Summe</small></th></tr>`;
  const zellen = (werte) => { const s = idx.reduce((t, i) => t + werte[i], 0); return idx.map((i) => `<td class="${werte[i] < 0 ? 'neg' : ''}">${e0(werte[i])}</td>`).join('') + `<td class="vs-s${s < 0 ? ' neg' : ''}">${e0(s)}</td>`; };
  // Kontostand je Monat (frei verfügbar): Anfang + Einnahmen = verfügbar; − Ausgaben = Ende (wie bedarfRechnen)
  const K = bedarfRechnen(v, G), kz = new Map((K?.zeilen || []).filter((z) => !z.rest).map((z) => [z.i, z]));
  // Summenspalte: Anfang des ersten, Ende des letzten Monats – nur wenn der Zeitraum nach dem laufenden Monat beginnt
  // (der laufende Monat steht mit Ist und Aussicht in der Tabelle oben; sein Plan hier führt nicht zum Kontostand)
  let jz = (K?.zeilen || []).filter((z) => !z.rest && z.i >= ra && z.i <= rb);
  if (jz[0]?.i !== ra) jz = [];
  const stand = (f, t, cls, tip, jahr) => `<tr class="vs-ks ${cls}"><th scope="row" class="vs-n" title="${H.esc(tip)}">${t}</th>${idx.map((i) => { const z = kz.get(i), x = z ? f(z) : null;
    return `<td class="${rc(i)}${x != null && x < 0 ? ' neg' : ''}">${x == null ? '' : pm0(x)}</td>`; }).join('')}<td class="vs-s${jahr != null && jahr < 0 ? ' neg' : ''}">${jahr == null ? '' : pm0(jahr)}</td></tr>`;
  let body = K ? stand((z) => z.anf, 'Kontostand am Monatsanfang', '', 'Frei verfügbar am Monatsanfang = Kontostand am Ende des Vormonats', jz[0]?.anf) : '';
  for (const [b, titel] of [['ein', '+ Einnahmen'], ['aus', '− Ausgaben']]) {
    if (b === 'aus' && K) body += stand((z) => z.anf + z.ein, '= verfügbar', 'vs-summe', 'Kontostand am Monatsanfang + Einnahmen', jz.length ? jz[0].anf + jz.reduce((t, z) => t + z.ein, 0) : null);
    body += `<tr class="vs-ber"><th scope="row" class="vs-n">${titel}</th>${zellen(G.ber[b])}</tr>`;
    for (const r of v.rubriken.filter((x) => x.bereich === b)) {
      const auf = offen.has(r.key);
      body += `<tr class="vs-rub${auf ? ' auf' : ''}"><th scope="row" class="vs-n"><button class="vs-auf" data-vsrub="${r.key}" aria-expanded="${auf}"><span class="vs-pfeil" aria-hidden="true">›</span>${H.esc(r.name)} <small>${r.posten.length}</small></button></th>${zellen(G.rub.get(r.key))}</tr>`;
      if (!auf) continue;
      for (const p of r.posten) {
        const h = herkunft(p), pa = offenP.has(p.id), ziel = zielVon(p);
        // Haken: eigene Anschaffungen mit Annahme, Depot und Einrichtungs-Räume (alle Artikel des Raums auf einmal)
        const rs = p.id.startsWith('einrichtung:') && p.artikel?.length ? raumStand(p) : '';
        const haken = p.opt ? cb(p.opt, !p.optAus, `${p.name} einplanen`) : rs ? cb(`raum:${p.name}`, rs !== 'aus', `${p.name}: alle Artikel kaufen`, rs === 'teils') : '';
        const aus = p.optAus || rs === 'aus';
        body += `<tr class="vs-pos vs-${h}${aus ? ' vs-optaus' : ''}"><th scope="row" class="vs-n"><span class="vs-mitcb">${haken}<button class="vs-auf" data-vspos="${H.esc(p.id)}" aria-expanded="${pa}" title="${H.esc(HER[h]?.[1] || '')} – anklicken: Herkunft">`
          + `<span class="vs-h vs-h-${h}">${HER[h]?.[0] || h}</span><span class="vs-pn">${H.esc(p.name)}</span></button></span></th>${zellen(G.pos.get(p.id))}</tr>`;
        if (pa) {
          body += `<tr class="vs-det"><td colspan="${idx.length + 2}"><div class="vs-det-i"><p><b>${H.esc(HER[h]?.[1] || '')}:</b> ${H.esc(p.herkunft)}</p>`
            + (p.beleg ? `<p class="muted">${H.esc(p.beleg)}</p>` : '')
            + (p.artikel?.length ? artikelHtml(p.artikel, p.id.startsWith('einrichtung:') ? p.name : '') : '')
            + (ziel ? H.zl('Buchungen und Einzelheiten ›', ziel) : '') + '</div></td></tr>';
        }
      }
    }
  }
  if (K) body += stand((z) => z.ende, '= Kontostand am Monatsende', 'vs-ks-e', 'verfügbar − Ausgaben', jz.at(-1)?.ende);
  const r0 = K?.zeilen[0]?.rest ? K.zeilen[0] : null;
  const fuss = K ? `<p class="muted klein vs-ks-fuss">Kontostand: frei verfügbar am ${H.dde(H.D().bis)} ${e0(K.start)}${r0 ? ` · Rest ${H.esc(H.monLang(r0.k))}: ${r0.aus ? `−${e0(r0.aus)} Abbuchungen, Lebenshaltung und eigene Posten` : 'keine Abbuchungen mehr'}${r0.ein ? `, +${e0(r0.ein)} Gehalt und Eingänge` : ', kein Gehalt mehr in diesem Monat'} = ${pm0(r0.ende)} am Monatsende` : ''} · dann je Monat: Anfang + Einnahmen = verfügbar, − Ausgaben = Ende.</p>` : '';
  return `<div class="vs-scroll" tabindex="0" aria-label="Tabelle: Monate nebeneinander, seitlich verschiebbar"><table class="vs-tab"><thead>${kopf}</thead><tbody>${body}</tbody></table></div>${fuss}`;
}

// Diesen und die nächsten zwei Monate: geplant, Ist, Aussicht (v.drei, gerechnet am PC). Ein Modell für Ansicht,
// Excel und PDF – überall dieselben Zahlen. Rechnung von oben nach unten: Kontostand am Monatsanfang + Einnahmen
// (+ Depot, Umbuchungen und Sonstiges) = verfügbar; − Ausgaben = Kontostand am Monatsende. Ganze Euro, Summen aus den
// gezeigten Zahlen.
const ANZ_LS = 'finanzen.vorschau.anzahl';
let anz = (() => { try { return localStorage.getItem(ANZ_LS) || '3'; } catch { return '3'; } })();
// gewählte Zahl Monate ab dem laufenden: 3, 6, 12 oder „jahr“ = bis Dezember des nächsten Jahres
function anzahlVon(d) {
  if (anz === 'jahr') { const i = d.monate.findIndex((m) => m.endsWith('-12') && m > d.monate[0]); return i < 0 ? d.monate.length : i + 1; }
  return Math.min(+anz || 3, d.monate.length);
}
function dreiModell(v) {
  const a = v.alle || v.drei;
  if (!a?.rubriken?.length) return null;
  const n = anzahlVon(a), d = a, L = a.laufend, K = a.konto, M = a.monate.slice(0, n);
  const spalten = L
    ? [{ m: M[0], t: `bis ${H.dde(d.bis).slice(0, 6)}` }, { m: M[0], t: 'erwartet' }, ...M.slice(1).map((m) => ({ m, t: 'geplant' }))]
    : M.map((m) => ({ m, t: 'geplant' }));
  const nS = spalten.length;
  const sp = (x) => (L ? [x.ist, x.aussicht[0], ...x.plan.slice(1, n)] : x.plan.slice(0, n));
  const spP = (p) => (L ? [p.ist, p.aussicht, ...p.plan.slice(1, n)] : p.plan.slice(0, n));
  const rub = (b) => d.rubriken.filter((x) => x.bereich === b && sp(x).some((y) => y));
  const sum = (b) => Array.from({ length: nS }, (_, c) => rub(b).reduce((t, x) => t + (sp(x)[c] || 0), 0));
  const ein = sum('ein'), aus = sum('aus');
  const sonst = Array(nS).fill(0); if (L) { sonst[0] = K.sonst; sonst[1] = K.sonst; }
  const anf = Array(nS), verf = Array(nS), ende = Array(nS);
  for (let c = 0; c < nS; c++) {
    anf[c] = (L && c <= 1) || c === 0 ? K.anfang : ende[c - 1];
    verf[c] = anf[c] + ein[c] + sonst[c];
    ende[c] = verf[c] - aus[c];
  }
  const rz = (x) => ({ art: 'rub', key: `d3:${x.key}`, name: x.name, w: sp(x),
    posten: x.posten.filter((p) => spP(p).some((y) => y)).map((p) => ({ name: p.name, weg: p.weg, w: spP(p), unklar: L && p.ist == null })) });
  const zeilen = [{ art: 'ks', name: 'Kontostand am Monatsanfang', w: anf, vz: true },
    { art: 'ber', name: '+ Einnahmen', w: ein }, ...rub('ein').map(rz)];
  const depot = (K.darin || []).find((x) => /^Depot /.test(x.name));
  if (sonst.some((x) => x)) zeilen.push({ art: 'sonst', name: depot ? '+ Depot verkauft und Sonstiges' : '+ Umbuchungen und Sonstiges', w: sonst.map((x, c) => (L && c <= 1 ? x : null)), vz: true,
    tip: 'Geld, das weder Einnahme noch Ausgabe ist – z. B. der Verkauf im Depot Oskar. Zählt nur hier, einmal.' });
  zeilen.push({ art: 'sum', name: '= verfügbar', w: verf, vz: true },
    { art: 'ber', name: '− Ausgaben', w: aus }, ...rub('aus').map(rz),
    { art: 'ende', name: '= Kontostand am Monatsende', w: ende, vz: true, zusatz: L ? '1. Spalte: heute' : '' });
  const zu = (K.zufluss || []).map((x) => `${pm0(x.c)} am ${H.dde(x.d).slice(0, 6)}`).join(' und ');
  const darin = (K.darin || []).map((x) => `${x.name} ${pm0(x.c)}`).join(', ');
  const fuss = [L ? `bis ${H.dde(d.bis).slice(0, 6)} = Buchungen deiner Konten bis ${H.dde(d.bis)}; erwartet = das plus was laut Plan diesen Monat noch kommt` : '',
    `Kontostand frei verfügbar: ${(v.start?.konten || []).map((k) => k.name.replace(/\s*\(ehem\.[^)]*\)/, '')).join(', ') || 'deine Konten'} (ohne Mietkaution, Kinder- und Gemeinschaftskonten)`,
    L && darin ? `„${depot ? 'Depot verkauft' : 'Umbuchungen'} und Sonstiges“ ${pm0(K.sonst)}: ${darin}${zu ? ` · vom Depot-Konto aufs Hauptkonto überwiesen: ${zu} – zählt nicht zusätzlich als Einnahme` : ''}` : '',
    'Ausgaben positiv geschrieben, ganze Euro'].filter(Boolean);
  return { d, L, M, spalten, zeilen, fuss, ende, n };
}

const KL = { ks: 'vs-ks', ber: 'vs-ber', sonst: 'vs-pos vs-sonst', sum: 'vs-ks vs-summe', ende: 'vs-ks vs-ks-e' };
function dreiHtml(v) {
  const md = dreiModell(v);
  if (!md) return '';
  const { L, M, spalten, zeilen, d } = md;
  const oE = (t) => t.replace(/\s?€/, '');   // in der Tabelle ohne „€“ (steht im Kopf) – so passen 3 Monate aufs Handy
  const td = (x, vz, fett) => `<td class="${x != null && x < 0 ? 'neg' : ''}${fett ? ' vs-f' : ''}">${x == null ? '' : oE(vz ? pm0(x) : e0(x))}</td>`;
  const kopf = L
    ? `<tr><th class="vs-n" rowspan="2" scope="col"><small>in €</small></th><th colspan="2" scope="colgroup" class="vs-d3-l">${H.monKurz(M[0])}</th>${M.slice(1).map((k) => `<th rowspan="2" scope="col">${H.monKurz(k)}</th>`).join('')}</tr>
       <tr><th scope="col" class="vs-d3-l">${spalten[0].t}</th><th scope="col">erwartet</th></tr>`
    : `<tr><th class="vs-n" scope="col"><small>in €</small></th>${spalten.map((s) => `<th scope="col">${H.monKurz(s.m)}</th>`).join('')}</tr>`;
  let body = '';
  for (const z of zeilen) {
    if (z.art !== 'rub') {
      body += `<tr class="${KL[z.art]}"><th scope="row" class="vs-n"${z.tip ? ` title="${H.esc(z.tip)}"` : ''}>${H.esc(z.name)}${z.zusatz ? ` <small>(${H.esc(z.zusatz)})</small>` : ''}</th>${z.w.map((x) => td(x, z.vz, z.art === 'ber')).join('')}</tr>`;
      continue;
    }
    const auf = offen.has(z.key);
    body += `<tr class="vs-rub${auf ? ' auf' : ''}"><th scope="row" class="vs-n">${z.posten.length ? `<button class="vs-auf" data-vsrub="${z.key}" aria-expanded="${auf}"><span class="vs-pfeil" aria-hidden="true">›</span>${H.esc(z.name)}</button>` : H.esc(z.name)}</th>${z.w.map((x) => td(x)).join('')}</tr>`;
    if (auf) for (const p of z.posten) {
      body += `<tr class="vs-pos"><th scope="row" class="vs-n"><span class="vs-pn">${H.esc(p.name)}${p.weg ? ' <small class="muted">nicht mehr geplant</small>' : ''}</span></th>${p.w.map((y, c) => (L && c === 0 && y == null ? '<td class="muted" title="Buchungen nicht eindeutig zuzuordnen – stehen unter „übrige Buchungen“">?</td>' : td(y))).join('')}</tr>`;
    }
  }
  return `<div class="vs-scroll" tabindex="0"><table class="vs-tab vs-d3"><thead>${kopf}</thead><tbody>${body}</tbody></table></div>
    <p class="muted klein">${md.fuss.map(H.esc).join(' · ')}</p>`;
}

// PDF: alle Rubriken mit ihren Posten, im Druckfenster „Als PDF speichern“
function dreiPdf(v) {
  const md = dreiModell(v);
  if (!md) return;
  const { L, M, spalten, zeilen, d, ende } = md;
  const f = (x, vz) => (x == null ? '' : vz ? pm0(x) : e0(x));
  const td = (x, vz) => `<td class="r${x != null && x < 0 ? ' neg' : ''}">${f(x, vz)}</td>`;
  const kopf = L
    ? `<tr class="m"><th rowspan="2" class="n">in Euro</th><th colspan="2" class="c">${H.esc(H.monLang(M[0]))}</th>${M.slice(1).map((k) => `<th rowspan="2" class="r">${H.esc(H.monLang(k))}</th>`).join('')}</tr>
       <tr class="t">${spalten.slice(0, 2).map((s2) => `<th class="r">${H.esc(s2.t)}</th>`).join('')}</tr>`
    : `<tr class="m"><th class="n">in Euro</th>${spalten.map((s2) => `<th class="r">${H.esc(H.monLang(s2.m))}</th>`).join('')}</tr>`;
  let body = '';
  for (const z of zeilen) {
    if (z.art !== 'rub') { body += `<tr class="${z.art}"><td class="n">${H.esc(z.name)}${z.zusatz ? ` <small>(${H.esc(z.zusatz)})</small>` : ''}</td>${z.w.map((x) => td(x, z.vz)).join('')}</tr>`; continue; }
    body += `<tr class="rub"><td class="n">${H.esc(z.name)}</td>${z.w.map((x) => td(x)).join('')}</tr>`;
    for (const p of z.posten) body += `<tr class="pos"><td class="n">${H.esc(p.name)}${p.weg ? ' <small>(nicht mehr geplant)</small>' : ''}</td>${p.w.map((y, c) => (L && c === 0 && y == null ? '<td class="r q">?</td>' : td(y))).join('')}</tr>`;
  }
  const i0 = L ? 1 : 0, rest = ende.slice(i0), tief = rest.reduce((t, x, i) => (x < rest[t] ? i : t), 0);
  const kz = [
    L ? ['Kontostand heute', ende[0], `${H.dde(d.bis)}`] : ['Kontostand am Anfang', d.konto?.anfang ?? 0, H.monLang(M[0])],
    [`Ende ${H.monLang(M[0])}`, ende[i0], L ? 'erwartet' : 'geplant'],
    ['Knappstes Monatsende', rest[tief], H.monLang(M[tief])],
  ];
  druck(`Vorschau ${H.monLang(M[0])} bis ${H.monLang(M.at(-1))}`, `Daten bis ${H.dde(d.bis)} · Rechnung vom ${H.dde(v.erstellt.slice(0, 10))}, ${v.erstellt.slice(11, 16)} Uhr`,
    kopf, body, md.fuss, { quer: spalten.length > 5, kz });
}

// Druckfenster (A4) mit einer Tabelle: dort „Als PDF speichern“ wählen
function druck(titel, unter, kopf, body, fuss, o = {}) {
  const GR = '#1B4D37';
  const kz = (o.kz || []).map(([t, x, u]) => `<div class="kz"><div class="kt">${H.esc(t)}</div><div class="kw${x < 0 ? ' neg' : ''}">${pm0(x)}</div><div class="ku">${H.esc(u)}</div></div>`).join('');
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>${H.esc(titel)}</title><style>
    @page { size: A4 ${o.quer === false ? 'portrait' : 'landscape'}; margin: 14mm 12mm 16mm;
      @bottom-left { content: "Finanzen · ${H.esc(titel)}"; font: 8px system-ui, sans-serif; color: #888; }
      @bottom-right { content: "Seite " counter(page) " von " counter(pages); font: 8px system-ui, sans-serif; color: #888; } }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { font: 10px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #1f2a24; margin: 0; }
    header { border-bottom: 2px solid ${GR}; padding-bottom: 8px; margin-bottom: 12px; }
    h1 { font-size: 18px; margin: 0; color: ${GR}; font-weight: 650; letter-spacing: -.01em; }
    .f { color: #667; margin: 3px 0 0; font-size: 9.5px; }
    .kzs { display: flex; gap: 10px; margin: 0 0 14px; }
    .kz { flex: 1; border: 1px solid #d5e2da; border-radius: 6px; padding: 7px 10px; background: #f6faf7; }
    .kt { font-size: 8.5px; color: #556; } .kw { font-size: 16px; font-weight: 700; color: ${GR}; font-variant-numeric: tabular-nums; } .ku { font-size: 8.5px; color: #778; }
    table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
    thead th { font-weight: 600; padding: 5px 6px; }
    thead tr.m th { background: ${GR}; color: #fff; }
    thead tr.t th { background: #e6efe9; color: ${GR}; font-size: 9px; }
    th.n, td.n { text-align: left; } .r { text-align: right; white-space: nowrap; } .c { text-align: center; }
    td { padding: 3px 6px; border-bottom: 1px solid #edf1ee; }
    td.r { min-width: 62px; }
    .neg { color: #b3261e; } small { color: #778; font-weight: 400; }
    tr { break-inside: avoid; } thead { display: table-header-group; }
    tr.ks td { font-weight: 700; background: #f2f5f3; border-top: 1px solid #b9c9bf; }
    tr.ber td { font-weight: 700; color: ${GR}; padding-top: 8px; border-bottom: 1px solid #b9c9bf; }
    tr.rub td { font-weight: 600; }
    tr.pos td { color: #59625d; font-size: 8.8px; padding-top: 1.5px; padding-bottom: 1.5px; border-bottom-color: #f5f7f6; }
    tr.pos td.n { padding-left: 18px; } td.q { color: #aaa; }
    tr.sonst td { font-style: italic; background: #fbfbf6; }
    tr.sum td { font-weight: 700; background: #f2f5f3; border-top: 1.5px solid ${GR}; }
    tr.ende td { font-weight: 700; background: ${GR}; color: #fff; border: 0; padding-top: 5px; padding-bottom: 5px; }
    tr.ende td.neg { color: #ffd2cc; } tr.ende small { color: #d8e6dd; }
    .fuss { color: #667; margin-top: 10px; font-size: 8.5px; line-height: 1.5; }
    .fuss li { margin: 0 0 1px; }
  </style></head><body>
    <header><h1>${H.esc(titel)}</h1><p class="f">${H.esc(unter)}</p></header>
    ${kz ? `<div class="kzs">${kz}</div>` : ''}
    <table><thead>${kopf}</thead><tbody>${body}</tbody></table>
    <ul class="fuss">${['Rechnung je Monat: Kontostand am Monatsanfang + Einnahmen = verfügbar; − Ausgaben = Kontostand am Monatsende', ...fuss].map((t) => `<li>${H.esc(t)}</li>`).join('')}<li>Erstellt am ${H.dde(H.heuteLokal())} mit der App Finanzen</li></ul>
  </body></html>`;
  const fr = Object.assign(document.createElement('iframe'), { title: 'PDF' });
  fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.append(fr);
  const doc = fr.contentDocument;
  doc.open(); doc.write(html); doc.close();
  setTimeout(() => { fr.contentWindow.focus(); fr.contentWindow.print(); setTimeout(() => fr.remove(), 60000); }, 200);
}

// „Monat für Monat“ zum Herunterladen: die Tabelle im gewählten Zeitraum, alle Rubriken mit ihren Posten – dieselben
// Zahlen wie angezeigt (aus der gezeichneten Tabelle gelesen)
function mmModell(v) {
  const altO = [...offen], altP = [...offenP];
  v.rubriken.forEach((r) => offen.add(r.key)); offenP.clear();
  const box = document.createElement('div');
  try { box.innerHTML = tabelleHtml(v, gerundet(v)); } finally { offen.clear(); altO.forEach((k) => offen.add(k)); altP.forEach((k) => offenP.add(k)); }
  const zahl = (t) => { t = t.trim(); if (!t) return null; if (t === '–' || t === '±0 €') return 0; return +t.replace(/\./g, '').replace(/[−-]/, '-').replace(/[^\d-]/g, ''); };
  const kopf = [...box.querySelectorAll('thead th')].slice(1).map((th) => th.childNodes[0]?.textContent.trim() + (th.querySelector('small') ? ` (${th.querySelector('small').textContent})` : ''));
  const zeilen = [];
  for (const tr of box.querySelectorAll('tbody tr')) {
    const c = tr.classList;
    if (c.contains('vs-det')) continue;
    const art = c.contains('vs-ks-e') ? 'ende' : c.contains('vs-summe') ? 'sum' : c.contains('vs-ks') ? 'ks' : c.contains('vs-ber') ? 'ber' : c.contains('vs-rub') ? 'rub' : c.contains('vs-pos') ? 'pos' : 'rub';
    const th = tr.querySelector('th');
    let name = th.textContent;
    if (art === 'rub') { const b = th.querySelector('button')?.cloneNode(true); b?.querySelectorAll('small,.vs-pfeil').forEach((x) => x.remove()); name = b ? b.textContent : name; }
    if (art === 'pos') name = (th.querySelector('.vs-pn')?.textContent || name) + (c.contains('vs-optaus') ? ' (weggelassen)' : '');
    zeilen.push({ art, name: name.replace(/\s+/g, ' ').trim(), w: [...tr.querySelectorAll('td')].map((td) => zahl(td.textContent)), vz: ['ks', 'sum', 'ende'].includes(art) });
  }
  const [a, b] = bereichVon(v);
  return { kopf, zeilen, titel: `Vorschau Monat für Monat: ${bereichName(v, a, b)}`, datei: `Vorschau ${v.monate[a]} bis ${v.monate[b]}`,
    unter: `Daten bis ${H.dde(H.D().bis)} · Rechnung vom ${H.dde(v.erstellt.slice(0, 10))}, ${v.erstellt.slice(11, 16)} Uhr`,
    fuss: ['Kontostand frei verfügbar (ohne Mietkaution, Kinder- und Gemeinschaftskonten)', 'Summe: Einnahmen und Ausgaben addiert, Kontostand am Anfang des ersten und am Ende des letzten Monats',
      'laufender Monat: Plan vom Monatsanfang, Ist und Aussicht in „Diesen und die nächsten zwei Monate“', 'Ausgaben positiv geschrieben, ganze Euro'] };
}

function mmPdf(v) {
  const m = mmModell(v), n = m.kopf.length;
  const f = (x, vz) => (x == null ? '' : vz ? pm0(x) : e0(x));
  const kopf = `<tr><th>Rubrik und Posten</th>${m.kopf.map((t, i) => `<th class="r${i === n - 1 ? ' s' : ''}">${H.esc(t)}</th>`).join('')}</tr>`;
  const body = m.zeilen.map((z) => `<tr class="${z.art}"><td>${H.esc(z.name)}</td>${z.w.map((x, i) => `<td class="r${x != null && x < 0 ? ' neg' : ''}${i === n - 1 ? ' s' : ''}">${f(x, z.vz)}</td>`).join('')}</tr>`).join('');
  druck(m.titel, m.unter, kopf, body, m.fuss);
}

// Excel-Stile für beide Tabellen
const XL = { GR: '1B4D37', HELL: 'EEF4F0', RAND: { style: 'thin', color: { rgb: 'B7C9BF' } },
  EUR: '#,##0 "€";[Red]-#,##0 "€";"–"', EURV: '+#,##0 "€";[Red]-#,##0 "€";"±0 €"' };
const xlStil = (art) => ({
  ks: { font: { bold: true }, fill: { fgColor: { rgb: 'F4F6F5' } }, border: { top: XL.RAND } },
  sum: { font: { bold: true }, fill: { fgColor: { rgb: 'F4F6F5' } }, border: { top: XL.RAND } },
  ende: { font: { bold: true, color: { rgb: XL.GR } }, fill: { fgColor: { rgb: XL.HELL } }, border: { top: XL.RAND, bottom: { style: 'medium', color: { rgb: XL.GR } } } },
  ber: { font: { bold: true, color: { rgb: XL.GR } }, border: { top: XL.RAND } },
  rub: { font: { bold: true } }, pos: { font: { color: { rgb: '444444' }, sz: 10 } }, sonst: { font: { italic: true } },
}[art] || {});

async function mmExcel(v) {
  const m = mmModell(v), X = await H.excelMitFormat(), n = m.kopf.length;
  const ws = {}, rows = [], set = (r, c, cell) => { ws[X.utils.encode_cell({ r, c })] = cell; };
  set(0, 0, { t: 's', v: m.titel, s: { font: { bold: true, sz: 14, color: { rgb: XL.GR } } } });
  set(1, 0, { t: 's', v: `${m.unter} · Kontostand am Monatsanfang + Einnahmen = verfügbar; − Ausgaben = Kontostand am Monatsende`, s: { font: { sz: 9, color: { rgb: '666666' } } } });
  const kopfS = { font: { bold: true, color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: XL.GR } }, alignment: { horizontal: 'center', vertical: 'center', wrapText: true } };
  set(3, 0, { t: 's', v: 'Rubrik und Posten', s: { ...kopfS, alignment: { horizontal: 'left', vertical: 'center' } } });
  m.kopf.forEach((t, c) => set(3, c + 1, { t: 's', v: t, s: kopfS }));
  let r = 4;
  for (const z of m.zeilen) {
    const st = xlStil(z.art);
    set(r, 0, { t: 's', v: (z.art === 'pos' ? '      ' : z.art === 'rub' ? '   ' : '') + z.name, s: st });
    z.w.forEach((x, c) => set(r, c + 1, { t: x == null ? 's' : 'n', v: x == null ? '' : x,
      s: { ...st, ...(c === n - 1 && !st.fill ? { fill: { fgColor: { rgb: 'F4F6F5' } } } : {}), numFmt: z.vz ? XL.EURV : XL.EUR, alignment: { horizontal: 'right' } } }));
    if (z.art === 'pos') rows[r] = { level: 1 };
    r++;
  }
  r++;
  m.fuss.forEach((t) => set(r++, 0, { t: 's', v: t, s: { font: { sz: 9, color: { rgb: '666666' } } } }));
  ws['!ref'] = X.utils.encode_range({ s: { r: 0, c: 0 }, e: { r, c: n } });
  ws['!rows'] = rows;
  ws['!cols'] = [{ wch: 46 }, ...m.kopf.map(() => ({ wch: 12 }))];
  ws['!outline'] = { above: true };
  const wb = X.utils.book_new();
  X.utils.book_append_sheet(wb, ws, 'Monat für Monat');
  X.writeFile(wb, `${m.datei}.xlsx`, { compression: true });
}


// Excel: formatiert (Kopf grün, Rubriken fett, Posten eingerückt und gruppiert, Summenzeilen als Formeln)
async function dreiExcel(v) {
  const md = dreiModell(v);
  if (!md) return;
  const X = await H.excelMitFormat();
  const { L, M, spalten, zeilen, d } = md;
  const n = spalten.length, GR = '1B4D37', HELL = 'EEF4F0', RAND = { style: 'thin', color: { rgb: 'B7C9BF' } };
  const EUR = '#,##0 "€";[Red]-#,##0 "€";"–"', EURV = '+#,##0 "€";[Red]-#,##0 "€";"±0 €"';
  const ws = {}, rows = [], merges = [];
  const set = (r, c, cell) => { ws[X.utils.encode_cell({ r, c })] = cell; };
  const A = (c) => X.utils.encode_col(c);
  const titel = `Vorschau ${H.monLang(M[0])} bis ${H.monLang(M.at(-1))}`;
  set(0, 0, { t: 's', v: titel, s: { font: { bold: true, sz: 14, color: { rgb: GR } } } });
  set(1, 0, { t: 's', v: `Daten bis ${H.dde(d.bis)} · Kontostand am Monatsanfang + Einnahmen = verfügbar; − Ausgaben = Kontostand am Monatsende`, s: { font: { sz: 9, color: { rgb: '666666' } } } });
  const kopfS = { font: { bold: true, color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: GR } }, alignment: { horizontal: 'center', vertical: 'center', wrapText: true } };
  let r = 3;
  set(r, 0, { t: 's', v: 'Rubrik und Posten', s: { ...kopfS, alignment: { horizontal: 'left', vertical: 'center' } } });
  set(r + 1, 0, { t: 's', v: '', s: kopfS });
  merges.push({ s: { r, c: 0 }, e: { r: r + 1, c: 0 } });
  spalten.forEach((s, c) => {
    set(r, c + 1, { t: 's', v: H.monLang(s.m), s: kopfS });
    set(r + 1, c + 1, { t: 's', v: s.t, s: kopfS });
  });
  if (L) merges.push({ s: { r, c: 1 }, e: { r, c: 2 } });
  r += 2;
  const erste = r, zeileVon = {};
  const stil = (art) => ({
    ks: { font: { bold: true }, fill: { fgColor: { rgb: 'F4F6F5' } }, border: { top: RAND } },
    sum: { font: { bold: true }, fill: { fgColor: { rgb: 'F4F6F5' } }, border: { top: RAND } },
    ende: { font: { bold: true, color: { rgb: GR } }, fill: { fgColor: { rgb: HELL } }, border: { top: RAND, bottom: { style: 'medium', color: { rgb: GR } } } },
    ber: { font: { bold: true, color: { rgb: GR } }, border: { top: RAND } },
    rub: { font: { bold: true } }, pos: { font: { color: { rgb: '444444' }, sz: 10 } }, sonst: { font: { italic: true } },
  }[art] || {});
  const zeile = (art, name, w, vz, formel) => {
    const st = stil(art);
    set(r, 0, { t: 's', v: (art === 'pos' ? '      ' : art === 'rub' ? '   ' : '') + name, s: st });
    w.forEach((x, c) => {
      // leere Felder (z. B. „Sonstiges“ in künftigen Monaten) als 0 mit Strich-Format – Text in einer Formel gäbe #WERT!
      const cell = { t: 'n', v: x == null ? 0 : x, s: { ...st, numFmt: x == null ? '""' : vz ? EURV : EUR, alignment: { horizontal: 'right' } } };
      if (formel) cell.f = formel(A(c + 1));
      set(r, c + 1, cell);
    });
    if (art === 'pos') rows[r] = { level: 1 };
    return r++;
  };
  // Bereichszeilen = Summe ihrer Rubriken, verfügbar und Ende als Formeln
  const bereich = { ein: [], aus: [] };
  let aktiv = null, rAnf, rEin, rAus, rSonst, rVerf;
  for (const z of zeilen) {
    if (z.art === 'ks') rAnf = zeile('ks', z.name, z.w, true);
    else if (z.art === 'ber') { aktiv = z.name.includes('Einnahmen') ? 'ein' : 'aus'; zeileVon[aktiv] = zeile('ber', z.name, z.w, false); }
    else if (z.art === 'rub') { bereich[aktiv].push(zeile('rub', z.name, z.w, false)); for (const p of z.posten) zeile('pos', p.name + (p.weg ? ' (nicht mehr geplant)' : ''), p.w, false); }
    else if (z.art === 'sonst') rSonst = zeile('sonst', z.name, z.w, true);
    else if (z.art === 'sum') rVerf = zeile('sum', z.name, z.w, true, (c) => `SUM(${c}${rAnf + 1},${c}${zeileVon.ein + 1}` + (rSonst != null ? `,${c}${rSonst + 1}` : '') + ')');
    else if (z.art === 'ende') zeile('ende', z.name + (z.zusatz ? ` (${z.zusatz})` : ''), z.w, true, (c) => `${c}${rVerf + 1}-${c}${zeileVon.aus + 1}`);
  }
  for (const b of ['ein', 'aus']) for (let c = 0; c < n; c++) {
    const cell = ws[X.utils.encode_cell({ r: zeileVon[b], c: c + 1 })];
    if (bereich[b].length) cell.f = `SUM(${bereich[b].map((x) => `${A(c + 1)}${x + 1}`).join(',')})`;
  }
  // Monatsanfang der Folgemonate = Ende des Vormonats (Aussicht)
  for (let c = L ? 2 : 1; c < n; c++) { const cell = ws[X.utils.encode_cell({ r: rAnf, c: c + 1 })]; cell.f = `${A(c)}${r}`; }
  r++;
  md.fuss.forEach((t) => { set(r++, 0, { t: 's', v: t, s: { font: { sz: 9, color: { rgb: '666666' } } } }); });
  ws['!ref'] = X.utils.encode_range({ s: { r: 0, c: 0 }, e: { r, c: n } });
  ws['!merges'] = merges;
  ws['!rows'] = rows;
  ws['!cols'] = [{ wch: 46 }, ...spalten.map(() => ({ wch: 13 }))];
  ws['!outline'] = { above: true };
  ws['!freeze'] = { xSplit: 1, ySplit: erste };
  const wb = X.utils.book_new();
  X.utils.book_append_sheet(wb, ws, 'Vorschau');
  const datei = `Vorschau ${M[0]} bis ${M.at(-1)}.xlsx`;
  try {
    const cfb = X.CFB.read(new Uint8Array(X.write(wb, { type: 'array', bookType: 'xlsx', compression: true })), { type: 'array' });
    const e = cfb.FileIndex[cfb.FullPaths.findIndex((p) => p.endsWith('xl/worksheets/sheet1.xml'))];
    const xml = new TextDecoder().decode(e.content).replace(/<sheetView([^>]*?)\/>/,
      `<sheetView$1><pane xSplit="1" ySplit="${erste}" topLeftCell="B${erste + 1}" activePane="bottomRight" state="frozen"/><selection pane="bottomRight" activeCell="B${erste + 1}" sqref="B${erste + 1}"/></sheetView>`);
    if (!xml.includes('state="frozen"')) throw new Error('kein Fenster');
    e.content = new TextEncoder().encode(xml); e.size = e.content.length;
    const blob = new Blob([X.CFB.write(cfb, { fileType: 'zip', type: 'array' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: datei });
    document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
  } catch { X.writeFile(wb, datei, { compression: true }); }
}

export function vorschauSeite(h) {
  H = h;
  const D = H.D(), v0 = D.j.vorschau;
  if (v0?.einrichtung?.length && !ENT && !ladeP) ladeP = entLaden(v0).then(() => neuZ?.());
  entPruefen(v0);
  const v = v0?.monate?.length ? mitAuswahl(v0) : v0;
  if (!v?.monate?.length) {
    const er = D.j?.erstellt || '', alt = er && (Date.now() - Date.parse(er.slice(0, 10))) / 864e5 > 2;
    return `<div class="cp bx">${H.bxKopf('Vorschau', alt ? 'Diese Daten sind zu alt für die Vorschau.' : 'Die Vorschau ist noch nicht berechnet.',
      alt ? `Auf diesem Gerät liegt die Kopie vom ${H.dde(er.slice(0, 10))}. Lade oben über „Daten laden“ (oder ⋯ › Daten einlesen) die neuesten Daten aus Google Drive.` : 'Sie entsteht am PC beim nächsten Einlesen (vorschau_daten.py).')}</div>`;
  }
  // Kopf: ein Satz aus derselben Rechnung wie die Tabelle – Ende dieses Monats und das knappste Monatsende
  const a = v.alle || v.drei;
  let kern = '', unter = '';
  if (a?.enden?.length) {
    const nj = (() => { const s0 = anz; anz = 'jahr'; const x = anzahlVon(a); anz = s0; return x; })();
    const en = a.enden.slice(0, nj), tief = en.reduce((t, x, i) => (x < en[t] ? i : t), 0);
    kern = `Ende ${H.esc(H.monLang(a.monate[0]))} stehst du voraussichtlich bei <b class="${en[0] < 0 ? 'neg' : 'pos'}">${pm0(en[0])}</b>.`;
    unter = en[tief] >= 0
      ? `Bis ${H.esc(H.monLang(a.monate[nj - 1]))} bleibt dein Konto am Monatsende im Plus – am knappsten Ende ${H.esc(H.monLang(a.monate[tief]))} mit ${pm0(en[tief])}.`
      : `Am Monatsende fehlt Geld: am tiefsten Ende ${H.esc(H.monLang(a.monate[tief]))} mit <b class="neg">${pm0(en[tief])}</b>.`;
  }
  const erst = v.erstellt ? `${H.dde(v.erstellt.slice(0, 10))}, ${v.erstellt.slice(11, 16)} Uhr` : '';
  unter += ` · Daten bis ${H.dde(D.bis)}, Rechnung vom ${erst}${v.erstellt && v.erstellt.slice(0, 10) < H.heuteLokal() ? ' – <b>nicht von heute</b>, oben ↻ tippen' : ''}`;
  const hinweise = (v.hinweise || []).length ? `<details class="vs-mehr"><summary>Hinweise (${v.hinweise.length})</summary><p class="vs-hinweis">${v.hinweise.map(H.esc).join('<br>')}</p></details>` : '';
  return `<div class="cp bx vs">
    ${H.bxKopf('Vorschau', kern, unter)}
    ${a?.rubriken?.length ? H.bxKarte('Kontostand Monat für Monat', `${anzahlHtml(a)}<div class="vs-werkzeug">${klappKnopf(v)}${dlKnoepfe('d3')}</div>${dreiHtml(v)}`,
      { id: 'vs-drei', rechts: '<span class="klein muted">Zeile antippen: Posten</span>' }) : ''}
    ${v.einrichtung?.length ? `<details class="vs-mehr" id="vs-raus"><summary>Einrichtung: herausgenommen, gekauft, gestrichen</summary>${sammelHtml(v)}</details>` : ''}
    <p class="muted klein">${H.esc(v.regel)} Eigene Posten (Anschaffung, Erstattung, Vertrag endet) trägst du in Planung.xlsx ein (10 Finanzen › Auswertung).</p>
    ${hinweise}
  </div>`;
}

// Neu zeichnen, ohne dass die Seite springt: die Zeile, an der du gerade warst (anker), bleibt an derselben Stelle im Bild,
// die Tabelle bleibt seitlich so verschoben wie vorher
function stabil(zeichnen) {
  const el = anker ? document.querySelector(anker) : null, oben = el?.getBoundingClientRect().top;
  const alt = document.querySelector('#vs-drei .vs-scroll'), links = alt?.scrollLeft || 0, hoch = alt?.scrollTop || 0;
  zeichnen();
  const sc = document.querySelector('#vs-drei .vs-scroll');
  if (sc) { sc.scrollLeft = links; sc.scrollTop = hoch; }
  const neuEl = anker ? (document.querySelector(anker) || document.querySelector('[data-vsrub="einrichtung"]')) : null;
  if (neuEl && oben != null) window.scrollBy(0, neuEl.getBoundingClientRect().top - oben);
}
const raumAnker = (raum) => `[data-vspos="einrichtung:${CSS.escape(H.norm(raum))}"]`;

export function vorschauBinden(box, neuZeichnen) {
  // nur neu zeichnen, solange die Vorschau noch in der Box steht – sonst überschriebe ein später Rückruf eine andere Seite
  neuZ = () => { if (!box.querySelector('.cp.vs')) return; stabil(neuZeichnen); };
  box.querySelectorAll('[data-vssenden]').forEach((b) => b.onclick = () => { b.disabled = true; senden(true); });
  box.querySelectorAll('[data-vsraus]').forEach((b) => b.onclick = () => { const x = wirksam(H.D().j.vorschau).find((y) => ekey(y) === b.dataset.vsraus); if (x) { anker = raumAnker(x.raum); setzeArtikel(x, 'herausgenommen', x.monat); } });
  box.querySelectorAll('[data-vsgek]').forEach((b) => b.onclick = () => { const x = wirksam(H.D().j.vorschau).find((y) => ekey(y) === b.dataset.vsgek); if (x) { anker = raumAnker(x.raum); setzeArtikel(x, 'gekauft', x.monat); } });
  // Haken (Weglassen, Depot): nur auf diesem Gerät, dann neu rechnen – die Zeile mit dem Haken bleibt an ihrer Stelle im Bild
  box.querySelectorAll('[data-teils]').forEach((c) => { c.indeterminate = true; });
  box.querySelectorAll('[data-vsopt]').forEach((c) => c.onchange = () => {
    const st = optLesen(), k = c.dataset.vsopt;
    const setze = (key, an) => { if (an) delete st[key]; else st[key] = false; };
    if (k === 'depot') { if (c.checked) st.depot = true; else delete st.depot; }
    else if (k.startsWith('raum:')) { for (const x of wirksam(H.D().j.vorschau)) if (x.raum === k.slice(5) && ['offen', 'optaus'].includes(x.status)) setze(`e:${ekey(x)}`, c.checked); }
    else setze(k, c.checked);
    optSchreiben(st); anker = `[data-vsopt="${CSS.escape(k)}"]`; neuZ?.();
  });
  box.querySelectorAll('[data-vsoptalle]').forEach((b) => b.onclick = () => { optSchreiben({}); anker = '#vs-antwort'; neuZ?.(); });
  box.querySelectorAll('[data-vsklapp]').forEach((d) => d.addEventListener('toggle', () => { if (d.open) gOffen.add(d.dataset.vsklapp); else gOffen.delete(d.dataset.vsklapp); }));
  box.querySelectorAll('[data-vsein]').forEach((sel) => sel.onchange = () => {
    const x = wirksam(H.D().j.vorschau).find((y) => ekey(y) === sel.dataset.vsein), w = sel.value;
    if (!x || !w) return;
    anker = '#vs-raus';
    if (w === 'streichen') setzeArtikel(x, 'entfällt', x.monat);
    else if (w === 'raus') setzeArtikel(x, 'herausgenommen', x.monat);
    else setzeArtikel(x, 'offen', w);
  });
  box.querySelectorAll('[data-vsdl]').forEach((b) => b.onclick = async () => {
    const v0 = H.D().j.vorschau, vv = v0?.monate?.length ? mitAuswahl(v0) : v0;
    const [art, t] = b.dataset.vsdl.split(':');
    try {
      if (art === 'pdf') (t === 'mm' ? mmPdf : dreiPdf)(vv);
      else { H.toast?.('Excel-Datei wird erstellt …'); await (t === 'mm' ? mmExcel : dreiExcel)(vv); }
    } catch (e) { H.toast?.(e.message); }
  });
  const zrSetzen = (von, bis) => { zr = { von, bis }; try { localStorage.setItem(ZR_LS, JSON.stringify(zr)); } catch {} anker = '#vs-monate'; neuZ(); };
  box.querySelectorAll('[data-vsanz]').forEach((b) => b.onclick = () => { anz = b.dataset.vsanz; try { localStorage.setItem(ANZ_LS, anz); } catch {} anker = '#vs-drei'; neuZ(); });
  box.querySelectorAll('[data-vszr]').forEach((b) => b.onclick = () => { const [von, bis] = b.dataset.vszr.split('|'); zrSetzen(von, bis); });
  box.querySelectorAll('[data-vszrsel]').forEach((sel) => sel.onchange = () => {
    const vs = box.querySelector('[data-vszrsel="von"]').value, bs = box.querySelector('[data-vszrsel="bis"]').value;
    zrSetzen(vs, bs < vs ? vs : bs);
  });
  box.querySelectorAll('[data-vsklappalle]').forEach((b) => b.onclick = () => {
    for (const k of b.dataset.keys.split('|')) if (b.dataset.vsklappalle === 'auf') offen.add(k); else offen.delete(k);
    anker = '[data-vsklappalle]'; neuZ();
  });
  box.querySelectorAll('[data-vsrub]').forEach((b) => b.onclick = () => { const k = b.dataset.vsrub; if (offen.has(k)) offen.delete(k); else offen.add(k); anker = `[data-vsrub="${CSS.escape(k)}"]`; neuZ(); });
  box.querySelectorAll('[data-vspos]').forEach((b) => b.onclick = () => { const k = b.dataset.vspos; if (offenP.has(k)) offenP.delete(k); else offenP.add(k); anker = `[data-vspos="${CSS.escape(k)}"]`; neuZ(); });
  box.querySelectorAll('[data-vsvgl]').forEach((b) => b.onclick = () => { vglMonat = b.dataset.vsvgl; neuZeichnen(); });
  box.querySelectorAll('[data-vsalle]').forEach((b) => b.onclick = () => {
    const v = mitOptionen(mitAuswahl(H.D().j.vorschau));   // wie angezeigt, also mit Depot und Einrichtung aus deiner Auswahl
    if ([...offen].some((k) => !k.startsWith('vgl:') && !k.startsWith('d3:'))) { for (const k of [...offen]) if (!k.startsWith('vgl:') && !k.startsWith('d3:')) offen.delete(k); }
    else v.rubriken.forEach((r) => offen.add(r.key));
    anker = '[data-vsalle]'; neuZ();
  });
}
