// Vermögen und Reisen (Ideen 8 und 9)
//   Reiter Konten:     „Depot und Sparpläne“ (aus D.j.depot) und „Vermögen“ (Konten + Depot + Mietkaution + Vorsorge,
//                      jede Zeile mit Stichtag und Kennzeichnung, getrennt von den Kontosummen)
//   Reiter Kategorien: Ansicht „Reisen“ (S.kart = 'tags') aus den Finanzguru-Tags
// Keine Imports: alle Helfer kommen als H aus app.js. Geld immer in Cent, Datum ISO.
// Kinder- und Gemeinschaftskonten zählen in keiner Summe; Kurswerte nur aus einer Depot-Datei, nie geschätzt.

// ======================================================================= Eigene Eingaben
// IndexedDB 'vermoegen': { kaution: { c, am, notiz }, reisenAus: [Tag] }
let E = { kaution: null, reisenAus: [] };
export async function vermoegenLaden(H) {
  const v = await H.kvLesen('vermoegen');
  E = { kaution: v?.kaution?.c > 0 ? v.kaution : null, reisenAus: Array.isArray(v?.reisenAus) ? v.reisenAus : [] };
}
async function speichern(H) {
  try { await H.kvSchreiben('vermoegen', E); } catch { /* ohne Speicher gilt die Eingabe bis zum Neuladen */ }
  H.neuZeichnen();
}

// ---------------------------------------------------------------- kleine Helfer
const summe = (a, f) => a.reduce((t, x) => t + f(x), 0);
const tageZw = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
// Betrag mit Minus rot; pm mit Vorzeichen (für Differenzen und Gewinne)
const betrag = (H, c) => `<span class="${c < 0 ? 'neg' : ''}">${c < 0 ? '−' : ''}${H.eur0(Math.abs(c))}</span>`;
const pm = (H, c) => `<span class="${c < 0 ? 'neg' : ''}">${c >= 0 ? '+' : '−'}${H.eur0(Math.abs(c))}</span>`;
// Datum vor 12 Monaten (für „alter Stand“)
const vorJahr = (H, iso) => H.mVor(iso.slice(0, 7), -12) + iso.slice(7);
// „1.234,56“ / „1234“ → Cent
const centAus = (s) => { const v = parseFloat(String(s || '').replace(/[€\s]/g, '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(v) ? Math.round(v * 100) : null; };

// ======================================================================= Depot (Idee 8)
// Rechnet nur, was die Pipeline gebucht hat: eingezahlt, entnommen, Einstand (Durchschnittsmethode, berechnet).
// Kurswerte und Gewinne nur aus depot.kurse (Depot-Datei im Eingang).
export function depot(H) {
  const D = H.D(), dep = D.j.depot;
  if (!dep || !dep.papiere?.length) return null;
  const kurse = dep.kurse?.werte ? dep.kurse : null, kw = new Map((kurse?.werte || []).map((w) => [w.isin, w]));
  // Konten (Depots) mit Depotauszug und dessen Stichtag: fehlt ein Papier dort, das vorher zuletzt gebucht wurde, ist es belegt verkauft
  const auszugTag = new Map();
  for (const p of dep.papiere) { const w = kw.get(p.isin); if (w) for (const ko of p.konten || []) auszugTag.set(ko, w.tag || kurse.stichtag); }
  const papiere = dep.papiere.map((p) => {
    const k = kw.get(p.isin) || null, netto = (p.eingezahlt || 0) - (p.entnommen || 0);
    const nachAuszug = !k && (p.konten || []).some((ko) => auszugTag.has(ko) && p.erste > auszugTag.get(ko));
    const nichtImAuszug = !k && (p.konten || []).some((ko) => auszugTag.has(ko) && p.letzte <= auszugTag.get(ko)) ? auszugTag.get(p.konten.find((ko) => auszugTag.has(ko))) : '';
    // ohne Einstand und mehr entnommen als eingezahlt: ganz verkauft, trägt 0 € bei (kein negativer Einstand)
    const verkauft = p.einstand == null && netto <= 0;
    const basis = p.einstand ?? (verkauft ? 0 : netto);
    // ausgezahlt = Verkaufserlöse + Ausschüttungen/Zinsen; Wert heute = Kurswert laut Depot-Datei, sonst Einstand (berechnet)
    const aus = (p.entnommen || 0) + (p.ertraege || 0), nach = k && p.nach ? (p.nach.kauf || 0) - (p.nach.verkauf || 0) : 0;
    // mit Kurswert: Kurswert zum Stichtag + Käufe minus Verkäufe danach (Einstand, noch ohne Kurs)
    // nach dem Stichtag komplett verkauft (Stück laut Auszug + gekauft − verkauft = 0): kein Restwert, auch wenn der Erlös vom Kurswert abweicht
    const ausverkauft = !!k && p.nach?.stueck != null && p.nach.stueck <= 1e-6;
    const wertHeute = ausverkauft ? 0 : k ? Math.max(0, k.kurswert + nach) : Math.max(0, basis);
    // Ergebnis nur mit belegtem Wert: Kurswert, oder ganz verkauft (Stück 0 laut Buchungen; ohne Stück: mehr entnommen als eingezahlt)
    const leer = !k && (p.stueck === 0 || !!nichtImAuszug), ergebnis = k || leer || verkauft ? wertHeute + aus - (p.eingezahlt || 0) : null;
    return { ...p, name: p.name || p.isin, netto, verkauft, basis, kurs: k, aus, ausverkauft, wertHeute: leer ? 0 : wertHeute, leer, nichtImAuszug, nachAuszug, ergebnis: leer ? aus - (p.eingezahlt || 0) : ergebnis,
      gewinn: k && p.einstand != null ? k.kurswert - p.einstand : null };
  });
  // Papiere aus der Depot-Datei ohne eine einzige Buchung (z. B. vor Beginn der Daten gekauft)
  const bekannt = new Set(papiere.map((p) => p.isin)), nurKurs = (kurse?.werte || []).filter((w) => !bekannt.has(w.isin));
  // Depot fürs Vermögen: Kurswert, wo die Depot-Datei einen hat, sonst Einstand bzw. netto eingezahlt (berechnet)
  let wert = 0, ausKurs = 0, berechnet = 0;
  for (const p of papiere) {
    if (p.kurs) { wert += p.wertHeute; ausKurs++; } else if (!p.leer && p.basis > 0) { wert += p.basis; berechnet++; }
  }
  for (const w of nurKurs) { wert += w.kurswert; ausKurs++; }

  // Sparplan-Satz (feste Regel): letzter abgeschlossener Monat < 50 % des Medians der 12 Monate davor
  const monate = dep.monate || [], bisM = D.bis.slice(0, 7), fertig = monate.filter((m) => m.m < bisM);
  let spar = null;
  if (fertig.length >= 13) {
    const med = H.median(fertig.slice(-13, -1).map((m) => m.kauf)), grenze = med * 0.5;
    if (med > 0 && fertig.at(-1).kauf < grenze) {
      let i = fertig.length - 1;
      while (i > 0 && fertig[i - 1].kauf < grenze) i--;
      const seit = fertig.slice(i), vorher = fertig.slice(Math.max(0, i - 12), i);
      spar = { seit: seit[0].m, jetzt: summe(seit, (m) => m.kauf) / seit.length, vorher: vorher.length ? summe(vorher, (m) => m.kauf) / vorher.length : med, med };
    }
  }
  const ab12 = H.mVor(bisM, -11), verkauf12 = summe(monate.filter((m) => m.m >= ab12), (m) => m.verkauf);
  return { stand: dep.stand, regel: dep.regel || '', hinweise: dep.hinweise || [], kurse, papiere, nurKurs, wert, ausKurs, berechnet,
    monate, spar, verkauf12, ab12, eingezahlt: summe(papiere, (p) => p.eingezahlt || 0), entnommen: summe(papiere, (p) => p.entnommen || 0),
    aus: summe(papiere, (p) => p.aus), ertraege: summe(papiere, (p) => p.ertraege || 0) };
}

// Herkunft der Kurswerte je Datei, z. B. „ING per 30.09.2026, Oskar per 31.12.2025“
const kursQuelle = (H, k) => (k?.dateien?.length ? k.dateien : k ? [{ datei: k.datei, stichtag: k.stichtag }] : [])
  .map((d) => `${/baader/i.test(d.datei) ? 'Oskar' : /direkt_depot|depotauszug/i.test(d.datei) ? 'ING' : 'Depot-Datei'} per ${H.dde(d.stichtag)}`).join(', ');
const OHNE_DEPOT = 'Depot-Daten kommen mit dem nächsten Aufbau am PC.';
// Mini-Verlauf je Papier: eingezahlt (Linie, Akzent) und ausgezahlt (gestrichelt) aufsummiert, gemeinsame Zeitachse
function verlaufSvg(p, monate) {
  const vl = p.verlauf || [];
  if (!vl.length || !monate.length) return '';
  const je = new Map(vl.map(([m, k, v]) => [m, [k, v]]));
  let ein = 0, aus = 0;
  const pe = [], pa = [];
  monate.forEach((m, i) => { const x = je.get(m.m); if (x) { ein += x[0]; aus += x[1]; } pe.push([i, ein]); pa.push([i, aus]); });
  const max = Math.max(1, ein, aus), W = 96, Hh = 24, n = Math.max(1, monate.length - 1);
  const pfad = (pts) => pts.map(([i, c], j) => `${j ? 'L' : 'M'}${((i / n) * W).toFixed(1)} ${(Hh - 1 - (c / max) * (Hh - 2)).toFixed(1)}`).join('');
  return `<svg class="dp-spark" viewBox="0 0 ${W} ${Hh}" preserveAspectRatio="none" aria-hidden="true"><path d="${pfad(pe)}" class="dp-sp-e"/>${aus ? `<path d="${pfad(pa)}" class="dp-sp-a"/>` : ''}</svg>`;
}

export function depotKarte(H) {
  const dp = depot(H);
  if (!dp) return H.karte5('Depot und Sparpläne', '', `<p class="s5-erkl">${OHNE_DEPOT}</p>`, 'dp-karte');
  const { esc, eur0, dde, NUM } = H, k = dp.kurse, D = H.D();
  const kn = (i) => (D.j.konten || D.konten || [])[i]?.name || '';
  const pz = (c, basis) => (basis > 0 ? `${Math.round(Math.abs(c) / basis * 1000) === 0 ? '' : c > 0 ? '+' : '−'}${NUM.format(Math.round(Math.abs(c) / basis * 1000) / 10)} %` : '');
  const ohneKurs = dp.papiere.filter((p) => !p.kurs && !p.leer && !p.verkauft);
  const mitErg = [...dp.papiere.filter((p) => p.ergebnis != null)];
  const ergBasis = summe(mitErg, (p) => p.eingezahlt || 0);
  const einstandSumme = summe(ohneKurs, (p) => p.wertHeute);
  // Jeder Teil auf volle Euro gerundet; Zeile = Summe ihrer Teile, Summen = Summe der angezeigten Zeilen (Abbildungen müssen aufgehen)
  const alle = [...dp.papiere, ...dp.nurKurs.map((w) => ({ nurKurs: true, wertHeute: w.kurswert }))];
  const r0 = (c) => Math.round((c || 0) / 100) * 100, sumR = (a) => a.reduce((t, x) => t + (x || 0), 0);
  const rE = alle.map((p) => (p.nurKurs ? null : r0(p.eingezahlt))), rA = alle.map((p) => (p.nurKurs ? null : r0(p.aus)));
  // Wert heute nur, wo er belegt ist (Kurswert oder ganz verkauft = 0); Einstand ist kein Wert, er steht nur klein daneben
  const belegt = (p) => p.nurKurs || p.kurs || p.leer || p.verkauft;
  const rW = alle.map((p) => (!belegt(p) ? null : p.ausverkauft ? 0 : p.kurs ? Math.max(0, r0(p.kurs.kurswert) + r0(p.nach?.kauf) - r0(p.nach?.verkauf)) : r0(p.wertHeute)));
  const rG = alle.map((p, i) => (p.nurKurs || p.ergebnis == null ? null : rW[i] + rA[i] - rE[i]));
  const wertBelegt = sumR(rW), ergSumme = sumR(rG), eSum = sumR(rE), aSum = sumR(rA);
  const kursText = k ? `Kurswerte laut Depotauszug ${kursQuelle(H, k)}` : 'Wert = Einstand, kein Kurswert';

  // Kennzahlen: eingezahlt, ausgezahlt, Wert heute, Ergebnis – Ergebnis nur, wo ein Wert belegt ist
  const kz = [
    ['eingezahlt', eur0(eSum), `${NUM.format(summe(dp.papiere, (p) => p.kaeufe))} Käufe`],
    ['ausgezahlt', eur0(aSum), `Verkäufe ${eur0(dp.entnommen)}${dp.ertraege ? ` · Ausschüttungen ${eur0(dp.ertraege)}` : ''}`],
    ['Wert heute', !k ? 'fehlt' : eur0(wertBelegt), !k ? `kein Kurswert vorhanden · bezahlt (Einstand) ${eur0(einstandSumme)}`
      : ohneKurs.length ? `Kurswert laut Depotauszug ${kursQuelle(H, k)} · ${ohneKurs.length} ${ohneKurs.length === 1 ? 'Papier' : 'Papiere'} ohne Kurswert (Einstand ${eur0(einstandSumme)})` : `Kurswert laut Depotauszug ${kursQuelle(H, k)}`],
    ['Ergebnis', mitErg.length ? pm(H, ergSumme) : '–', mitErg.length
      ? `${pz(ergSumme, ergBasis)} · ${mitErg.length === dp.papiere.length ? 'alle Papiere' : `nur ${mitErg.length} von ${dp.papiere.length} Papieren (mit Kurswert oder verkauft)`}`
      : 'erst mit Kurswerten aus der Depot-Datei'],
  ].map(([t, w, u]) => `<div class="dp-z"><span>${t}</span><b>${w}</b><small>${u}</small></div>`).join('');

  const saetze = [];
  if (dp.spar) saetze.push(`Seit ${H.monKurz(dp.spar.seit)} gehen nur noch <b>${eur0(dp.spar.jetzt)}</b> im Monat in Sparpläne (vorher Ø ${eur0(dp.spar.vorher)}).`);
  if (dp.verkauf12 > 0) saetze.push(`In den letzten 12 Monaten hast du Wertpapiere für <b>${eur0(dp.verkauf12)}</b> verkauft.`);

  const ms = dp.monate.slice(-36);
  const grafik = ms.length ? `<div class="s5-chart klein"><canvas id="c-depot-spar"></canvas></div>
    <p class="s5-erkl">Käufe und Verkäufe je Monat${ms.length < 36 ? '' : ' (36 Monate)'} · Verkäufe nach unten${ms.at(-1).m >= dp.stand.slice(0, 7) && dp.stand < H.D().bis ? ` · ${H.monKurz(ms.at(-1).m)} bis ${dde(dp.stand)}` : ''}</p>` : '';

  // Anleitung, solange Kurswerte fehlen (nie geschätzt)
  const ohneAuszug = ohneKurs.filter((p) => !p.nachAuszug), neuGekauft = ohneKurs.filter((p) => p.nachAuszug);
  const fehlKonten = [...new Set(ohneAuszug.flatMap((p) => p.konten || []))].map(kn).filter(Boolean);
  const anleitung = !ohneAuszug.length ? (neuGekauft.length ? `<p class="s5-erkl">Ohne Kurswert: ${esc(neuGekauft.map((p) => p.name).join(', '))} – nach dem letzten Depotauszug gekauft; der Kurswert kommt mit dem nächsten Auszug.</p>` : '') : `<div class="dp-anl"><b>So kommen Kurswert und Ergebnis dazu</b>
    <p>${ohneAuszug.length} von ${dp.papiere.length} Papieren haben noch keinen Kurswert${fehlKonten.length ? ` (Käufe über ${esc(fehlKonten.join(' und '))})` : ''}. Bis dahin steht dort der Einstand – kein Kurswert, nie geschätzt.</p>
    <ol><li>ING: Der Depotauszug (PDF, kommt jedes Quartal ins Postfach) wird automatisch erkannt – einfach in den Eingang legen. Kurswert gilt zum Stichtag des Auszugs, spätere Käufe zählen bis dahin zum Einstand.</li>
    <li>Oskar: Im Baader-Kundenportal die Depotübersicht als PDF drucken (Dateiname mit „Kundenportal“) – das ist der aktuellste Stand. Der Jahres-Depotauszug der Baader Bank wird ebenfalls erkannt; die Monatsauszüge zeigen nur Käufe, keinen Bestand.</li>
    <li>Alles in den Ordner 10 Finanzen › Eingang legen und am PC die Aktualisierung laufen lassen.</li></ol>
    <p>Danach zeigt jede Zeile Kurswert und Ergebnis; eine neuere Datei desselben Depots ersetzt die ältere.</p></div>`;

  const wertZelle = (p, i) => p.ausverkauft ? `${eur0(0)}<small>komplett verkauft am ${dde(p.letzte)} (Stück laut Auszug ${dde(p.kurs.tag || k.stichtag)} und Buchungen danach)</small>` : p.kurs ? `${eur0(rW[i])}<small>Kurswert ${p.nach?.kauf || p.nach?.verkauf ? `${eur0(p.kurs.kurswert)} ` : ''}per ${dde(p.kurs.tag || k.stichtag)}${p.nach?.kauf ? ` + danach gekauft ${eur0(p.nach.kauf)} (Einstand)` : ''}${p.nach?.verkauf ? ` − danach verkauft ${eur0(p.nach.verkauf)}` : ''}</small>`
    : p.leer ? `${eur0(0)}<small>${p.nichtImAuszug ? `verkauft – nicht mehr im Depotauszug per ${dde(p.nichtImAuszug)}` : 'verkauft (Stück 0)'}</small>`
    : p.verkauft ? `${eur0(0)}<small>verkauft (angenommen: mehr ausgezahlt als eingezahlt)</small>`
    : `<span class="muted">fehlt</span><small>${p.nachAuszug ? 'nach dem letzten Depotauszug gekauft' : 'kein Kurswert'} · bezahlt ${eur0(p.wertHeute)}</small>`;
  const ergZelle = (p, i) => p.ergebnis == null ? '<span class="muted">–</span><small>Kurswert fehlt</small>'
    : `${rG[i] === 0 ? eur0(0) : pm(H, rG[i])}<small>${pz(rG[i], rE[i])}${p.kurs ? '' : ' · endgültig'}</small>`;
  const zeile = (p, i) => {
    const st = p.kurs ? `Stück ${NUM.format(p.kurs.stueck)}` : p.stueck != null ? `Stück ${NUM.format(p.stueck)}` : 'Stück nicht gebucht';
    return `<tr class="klick"${H.geh(H.zuBuchungen({ q: p.isin, konto: '' }))} title="Anklicken: Buchungen zu ${esc(p.isin)}">
      <td class="dp-n"><b>${esc(p.name)}</b><small>${p.name !== p.isin ? `${esc(p.isin)} · ` : ''}${st} · ${p.kaeufe} Käufe${p.verkaeufe ? ` · ${p.verkaeufe} Verkäufe` : ''}</small><small class="dp-handy">eingezahlt ${eur0(rE[i])}${p.aus ? ` · ausgezahlt ${eur0(rA[i])}` : ''}</small></td>
      <td class="dp-m dp-vl">${verlaufSvg(p, dp.monate)}<small>seit ${H.monKurz(p.erste.slice(0, 7))}</small></td>
      <td class="r dp-m">${eur0(rE[i])}</td>
      <td class="r dp-m">${p.aus ? `${eur0(rA[i])}${p.ertraege ? `<small>davon Ausschüttungen ${eur0(p.ertraege)}</small>` : ''}` : '<span class="muted">–</span>'}</td>
      <td class="r">${wertZelle(p, i)}</td><td class="r">${ergZelle(p, i)}</td></tr>`;
  };
  const nurKursZeilen = dp.nurKurs.map((w, j) => `<tr><td class="dp-n"><b>${esc(w.isin)}</b><small>nur in der Depot-Datei, keine Buchung</small></td><td class="dp-m"></td>
    <td class="r dp-m"><span class="muted">–</span></td><td class="r dp-m"><span class="muted">–</span></td><td class="r">${eur0(rW[dp.papiere.length + j])}<small>Kurswert</small></td><td class="r"><span class="muted">–</span></td></tr>`).join('');
  const n = dp.papiere.length + dp.nurKurs.length;
  const tabelle = `<div class="dp-rahmen"><table class="t3 t3-eng dp-t" id="dp-tab"><thead><tr><th>Papier</th><th class="dp-m">Einzahlungen</th><th class="r dp-m">eingezahlt</th><th class="r dp-m">ausgezahlt</th><th class="r">Wert heute</th><th class="r">Ergebnis</th></tr></thead>
    <tbody>${dp.papiere.map(zeile).join('')}${nurKursZeilen}</tbody>
    <tfoot><tr class="dp-summe"><td class="dp-n"><b>Summe ${n} Papiere</b><small class="dp-handy">eingezahlt ${eur0(eSum)} · ausgezahlt ${eur0(aSum)}</small></td><td class="dp-m"></td>
      <td class="r dp-m"><b>${eur0(eSum)}</b></td><td class="r dp-m"><b>${eur0(aSum)}</b></td>
      <td class="r">${k ? `<b>${eur0(wertBelegt)}</b>` : '<span class="muted">fehlt</span>'}${ohneKurs.length ? `<small>${k ? `dazu ${ohneKurs.length} ohne Kurswert, bezahlt ${eur0(einstandSumme)}` : `kein Kurswert · bezahlt ${eur0(einstandSumme)}`}</small>` : ''}</td>
      <td class="r">${mitErg.length ? `<b>${pm(H, ergSumme)}</b><small>${mitErg.length === dp.papiere.length ? pz(ergSumme, ergBasis) : `${mitErg.length} Papiere`}</small>` : '<span class="muted">–</span>'}</td></tr></tfoot></table></div>`;
  const hinweise = dp.hinweise.length ? `<ul class="dp-hinw">${dp.hinweise.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : '';

  return H.karte5('Depot und Sparpläne', `Je Papier: eingezahlt, ausgezahlt, Wert heute und Ergebnis (Wert heute + ausgezahlt − eingezahlt) · Buchungen bis ${dde(dp.stand)} · ${kursText} · anklicken: Buchungen zum Papier`,
    `<div class="dp-zahlen">${kz}</div>${anleitung}${saetze.length ? `<p class="s5-tipp">${saetze.join(' ')}</p>` : ''}${tabelle}${grafik}${hinweise}
    <p class="s5-erkl dp-fuss">Regel: ${esc(dp.regel)}. Ergebnis nur mit Kurswert laut Depot-Datei oder bei ganz verkauften Papieren. Einzahlungen: Linie = eingezahlt, gestrichelt = ausgezahlt, aufsummiert. Ohne Kinder- und gemeinsame Konten; Umbuchungen (Sparplan-Überträge) zählen nicht.</p>`, 's5-b2 dp-karte', '', 'dp-karte');
}

// ======================================================================= Vermögen (Idee 8)
export function vermoegen(H) {
  const D = H.D(), tag = D.bis, alt = vorJahr(H, tag);
  const ks = H.kontenSumme(tag), dp = depot(H);
  // Mietkaution: gibt es ein eigenes Konto dafür, steckt sie schon in den Konten – dann zählt die Eingabe nicht doppelt
  const ki = D.konten.findIndex((k) => /kaution/i.test(k.name) && !H.fremd(k));
  const kSum = ki >= 0 ? H.kontenSumme(tag, new Set([ki])) : null;
  const kautionKonto = kSum && (kSum.c !== 0 || !kSum.voll) ? { name: D.konten[ki].name, c: kSum.c } : null;
  const kaution = kautionKonto ? null : E.kaution;
  // Vorsorge: nur Verträge mit belegtem Wert (gesetzliche Rente nicht – sie ist eine Anwartschaft); Werte dort in Euro
  const V = D.j.gehalt?.vorsorge?.vertraege || [];
  const vertraege = V.filter((v) => v.wert != null && v.wert_datum).map((v) => ({ name: v.name, art: v.art, c: Math.round(v.wert * 100), am: v.wert_datum, alt: v.wert_datum < alt }))
    .sort((a, b) => b.c - a.c);
  const ohneWert = V.filter((v) => v.wert == null).length;
  const vorsorge = summe(vertraege, (v) => v.c);
  // Restschuld eigener Kredite (kredit.js, berechnet nach Tilgungsplan) wird abgezogen; ohne Kredit 0
  const schulden = H.schulden ? H.schulden() : 0;
  const c = (ks?.c || 0) + (dp?.wert || 0) + (kaution?.c || 0) + vorsorge - schulden;
  // depotBerechnet: der Depotteil enthält Einstand bzw. netto eingezahlt (berechnet), keinen oder nicht nur Kurswert
  return { tag, ks, dp, kautionKonto, kaution, vertraege, ohneWert, vorsorge, schulden, c, voll: !!ks?.voll, ungefaehr: !!(ks?.abw || ks?.geschaetzt), depotBerechnet: !!dp && dp.berechnet > 0 };
}

export function vermoegenKarte(H) {
  const { esc, eur0, dde } = H, V = vermoegen(H), dp = V.dp, k = dp?.kurse;
  const zeile = (t, sub, w, wsub, cls = '') => `<div class="${cls}"><dt>${t}<small>${sub}</small></dt><dd>${w}<small>${wsub}</small></dd></div>`;
  const depotZeile = !dp ? zeile('Depot', OHNE_DEPOT, '<span class="muted">–</span>', '')
    : zeile('Depot', k && dp.ausKurs && !dp.berechnet ? 'Kurswert' : k && dp.ausKurs ? 'teils Kurswert, teils berechnet' : 'eingezahlt (gebucht): Einstand bzw. netto eingezahlt · berechnet, kein Kurswert',
      betrag(H, dp.wert), k && dp.ausKurs ? `laut Depotauszug ${kursQuelle(H, k)}` : `Stand ${dde(dp.stand)}`);
  const kautionZeile = V.kautionKonto
    ? zeile('Mietkaution', `steckt schon in „Konten“ (Konto „${esc(V.kautionKonto.name)}“)`, `<span class="muted">${eur0(V.kautionKonto.c)}</span>`, 'zählt nicht doppelt', 'vm-info')
    : zeile('Mietkaution', `eigene Eingabe${V.kaution?.notiz ? ` · ${esc(V.kaution.notiz)}` : ''}`, V.kaution ? eur0(V.kaution.c) : '<span class="muted">–</span>',
      V.kaution ? `Stand ${dde(V.kaution.am)}` : 'noch nicht eingetragen');
  const form = V.kautionKonto ? '' : `<details class="vm-ein"><summary>${V.kaution ? 'Mietkaution ändern' : 'Mietkaution eintragen'}</summary>
    <form class="vm-form" id="vm-kaution"><label class="feld">Betrag in €<input name="c" inputmode="decimal" required value="${V.kaution ? esc(String(V.kaution.c / 100).replace('.', ',')) : ''}"></label>
    <label class="feld">Stand am<input name="am" type="date" required value="${esc(V.kaution?.am || '')}"></label>
    <label class="feld vm-notiz">Notiz<input name="notiz" maxlength="60" value="${esc(V.kaution?.notiz || '')}"></label>
    <span class="vm-knoepfe"><button class="btn sm primary" type="submit">Speichern</button>${V.kaution ? '<button class="btn sm" type="button" data-vm-loeschen>Entfernen</button>' : ''}</span></form>
    <p class="s5-erkl">Bleibt nur auf diesem Gerät gespeichert.</p></details>`;
  const daten = V.vertraege.map((v) => v.am).sort();
  const vorsorgeZeile = V.vertraege.length
    ? zeile('Vorsorge', `${V.vertraege.length} ${V.vertraege.length === 1 ? 'Vertrag' : 'Verträge'} mit Wert laut Unterlagen`, eur0(V.vorsorge),
      daten[0] === daten.at(-1) ? `Stand ${dde(daten[0])}` : `Stände ${dde(daten[0])} – ${dde(daten.at(-1))}`)
    : zeile('Vorsorge', 'kein Vertrag mit belegtem Wert', '<span class="muted">–</span>', '');
  const liste = V.vertraege.length ? `<ul class="vm-l">${V.vertraege.map((v, i) => `<li${i >= 3 ? ` class="fuell-aus" data-fuell="${i}" data-stopp` : ''}><span>${esc(v.name)}<small>Stand ${dde(v.am)}${v.alt ? ' · <b class="vm-alt">alter Stand</b>' : ''}</small></span><b>${eur0(v.c)}</b></li>`).join('')}</ul>` : '';
  const ks = V.ks, sumText = `${V.ungefaehr ? '≈ ' : ''}${betrag(H, V.c)}${ks && !V.voll ? ' + ?' : ''}`;
  return H.karte5('Vermögen', 'Getrennt von den Kontosummen · jede Zeile mit eigenem Stichtag · ohne Kinder- und gemeinsame Konten',
    `<dl class="s5-dl vm-dl">
      ${zeile('Konten', 'Kontostände', `<span class="${ks?.c < 0 ? 'neg' : ''}">${H.summeText(ks)}</span>`, `Stand ${dde(V.tag)}${ks && !ks.voll ? ' · ein Konto ohne Stand' : ''}`)}
      ${depotZeile}${kautionZeile}${vorsorgeZeile}</dl>${liste}${form}
    <dl class="s5-dl vm-summe">${zeile('Zusammen', 'Werte mit unterschiedlichem Stichtag', sumText, 'Orientierung')}</dl>
    <p class="s5-erkl">Gesetzliche Rente nicht enthalten: sie ist eine Anwartschaft, kein Vermögen.${V.ohneWert ? ` ${V.ohneWert} ${V.ohneWert === 1 ? 'Vertrag hat' : 'Verträge haben'} keinen Wert in den Unterlagen (nur Rentenzusage).` : ''}${V.vertraege.some((v) => v.alt) ? ' „alter Stand“: älter als 12 Monate – neuen Stand beim Anbieter anfordern.' : ''}</p>`,
    'vm-karte', '', 'vm-karte');
}

// beide Karten zusammen, unter den vorhandenen Karten im Reiter Konten
export const vermoegenKarten = (H) => `<div class="s5-raster vm5">${depotKarte(H)}${vermoegenKarte(H)}</div>`;

export function vermoegenBinden(el, H) {
  H.gehBinden(el);
  const dp = depot(H);
  if (dp && el.querySelector('#c-depot-spar')) sparGrafik(H, dp);
  const alle = el.querySelector('[data-dp-alle]');
  if (alle) alle.onclick = () => { el.querySelector('#dp-tab')?.classList.add('dp-offen'); alle.remove(); };
  const f = el.querySelector('#vm-kaution');
  if (f) {
    f.onsubmit = (e) => {
      e.preventDefault();
      const c = centAus(f.elements.c.value), am = f.elements.am.value;
      if (!(c > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(am)) { f.elements[!(c > 0) ? 'c' : 'am'].focus(); return; }
      E.kaution = { c, am, notiz: f.elements.notiz.value.trim() };
      speichern(H);
    };
    const weg = f.querySelector('[data-vm-loeschen]');
    if (weg) weg.onclick = () => { E.kaution = null; speichern(H); };
  }
  H.freiFuellen(el);
}

function sparGrafik(H, dp) {
  const ms = dp.monate.slice(-36), o = H.basis(), st = H.achsenStil();
  const offen = ms.at(-1).m >= dp.stand.slice(0, 7) && dp.stand < H.D().bis;
  o.scales = {
    x: { ...st, stacked: true, grid: { display: false }, ticks: { ...st.ticks, maxRotation: 0, autoSkipPadding: 8 } },
    y: { ...st, stacked: true, ticks: { ...st.ticks, maxTicksLimit: 5, callback: (v) => H.achse(v) } },
  };
  o.plugins.tooltip.callbacks = {
    title: (it) => `${H.monKurz(ms[it[0].dataIndex].m)}${offen && it[0].dataIndex === ms.length - 1 ? ` (bis ${H.dde(dp.stand)})` : ''}`,
    label: (c) => `${c.dataset.label}: ${H.eur0(Math.abs(c.raw) * 100)}`,
    footer: (it) => { const m = ms[it[0].dataIndex], n = m.kauf - m.verkauf; return `netto ${n < 0 ? '−' : ''}${H.eur0(Math.abs(n))} · ${m.n} Buchungen`; },
  };
  H.zeichne('c-depot-spar', {
    type: 'bar',
    data: { labels: ms.map((m) => H.monKurz(m.m)), datasets: [
      { label: 'Kauf', data: ms.map((m) => m.kauf / 100), backgroundColor: H.css('--accent'), borderRadius: 3, maxBarThickness: 18 },
      { label: 'Verkauf', data: ms.map((m) => -m.verkauf / 100), backgroundColor: H.css('--aus-text'), borderRadius: 3, maxBarThickness: 18 },
    ] },
    options: o,
  });
}

// ======================================================================= Reisen und Projekte (Idee 9)
// Tags aus Finanzguru (r.t, durch Kommas getrennt). Nicht gezeigt: reine Jahreszahlen, „Urlaub“ (nur Kennzeichen),
// „Steuer“ (Reiter Steuer), die Ausgleich-Tags und die von dir ausgeblendeten.
// Trägt ein Tag Buchungen mit verschiedenen Jahres-Tags („2022,Gardasee“ und „2024,Gardasee“), ist jedes Jahr eine eigene Reise.
// Summe = Ausgaben minus Erstattungen auf deinen Konten; gemeinsame und Kinderkonten sowie „Anteil“-Gutschriften nur zur Info.
const NUR_ZEICHEN = new Set(['urlaub', 'steuer']);
// Klick: Buchungen mit diesem Tag (mit Leerzeichen als Wortfolge in Anführungszeichen; Jahr in Anführungszeichen = Text, nicht Buchungsjahr)
const zuTag = (H, t, jahr = '') => H.zuBuchungen({ q: `${/\s/.test(t) ? `"${t}"` : t}${jahr ? ` "${jahr}"` : ''}`, konto: '' });

// Reisen ohne Tag: Buchungen ohne Tag mit der Finanzguru-Unterkategorie „Urlaub“ oder „Hotel & Urlaubswohnung“.
// Liegen sie höchstens REISE_LUECKE Tage auseinander, sind sie eine Reise; dazu kommen Buchungen ohne Tag bei denselben Empfängern
// bis 3 Tage davor und danach, nur Freizeit und Essen & Trinken (z. B. das Restaurant im Hotel). Eine Reise dauert höchstens REISE_MAX Tage.
// Buchungen im Zeitraum einer getaggten Reise gehören zu dieser; Bewegungen zwischen eigenen Konten zählen nicht.
// Steht im Buchungstext ein Zeitraum („30.10. bis 01.11.2026“), gilt er als Reisezeitraum.
const REISE_UKAT = new Set(['Urlaub', 'Hotel & Urlaubswohnung']), REISE_LUECKE = 14, REISE_MAX = 45, REISE_MIN = 10000;
const DAZU_KAT = new Set(['Freizeit', 'Essen & Trinken']);
const ALLGEMEIN = /^(booking\.?com|airbnb|camping|hotel|urlaub)$/;                       // als Name nur, wenn es keinen besseren gibt
const NICHTSSAGEND = /^(paypal|ec-pos|hobex|landesbank|payolution|sepa|visa|kartenzahlung|lastschrift)\b/;   // nie als Name
const MON_K = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const plusTage = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const ZEITRAUM = /(\d{1,2})\.(\d{1,2})\.(\d{4})?\s*(?:bis|-|–)\s*(\d{1,2})\.(\d{1,2})\.(\d{4})/;
function zeitraumAus(rows) {
  for (const r of rows) {
    const m = ZEITRAUM.exec(`${r.z} ${r.g}`);
    if (!m) continue;
    const z = (t, mo, j) => `${j}-${mo.padStart(2, '0')}-${t.padStart(2, '0')}`;
    const bis = z(m[4], m[5], m[6]), von = z(m[1], m[2], m[3] || (+m[2] > +m[5] ? String(+m[6] - 1) : m[6]));
    if (von <= bis && tageZw(von, bis) < 60) return { von, bis };
  }
  return null;
}
function reisenOhneTag(D, N, getaggt) {
  const eigen = new Set(D.konten.map((k) => N(k.name)));
  const frei = (r) => !String(r.t || '').trim() && r.art !== 'Umbuchung' && r.art !== 'Sparen' && !eigen.has(N(r.g || ''));
  const inTag = (d) => getaggt.some(([a, b]) => d >= a && d <= b);
  // Datum für die Gruppierung: Reisebeginn laut Buchungstext (Anzahlung Wochen vorher), sonst das Buchungsdatum
  const tag = new Map(D.rows.filter((r) => frei(r) && REISE_UKAT.has(r.ukat)).map((r) => [r, zeitraumAus([r])?.von || r.d]));
  const kand = [...tag.keys()].filter((r) => !inTag(tag.get(r))).sort((a, b) => (tag.get(a) < tag.get(b) ? -1 : tag.get(a) > tag.get(b) ? 1 : 0));
  const haufen = [];
  for (const r of kand) {
    const h = haufen.at(-1), d = tag.get(r);
    if (h && tageZw(tag.get(h.at(-1)), d) <= REISE_LUECKE && tageZw(tag.get(h[0]), d) <= REISE_MAX) h.push(r); else haufen.push([r]);
  }
  const wer = (r) => String(r.g || r.z || '').trim();
  const bau = (h) => {
    const von = tag.get(h[0]), bis = tag.get(h.at(-1)), a = plusTage(von, -3), b = plusTage(bis, 3), drin = new Set(h);
    const empf = new Set(h.map((r) => N(wer(r))).filter(Boolean));
    const rows = [...h, ...D.rows.filter((r) => !drin.has(r) && frei(r) && DAZU_KAT.has(r.kat) && r.d >= a && r.d <= b && empf.has(N(wer(r))))];
    // Name: Empfänger mit dem größten Betrag; allgemeine (Booking.com, Airbnb …) nur, wenn es keinen anderen gibt; nichtssagende nie
    const je = new Map();
    for (const r of h) { const w = wer(r); if (w && !NICHTSSAGEND.test(N(w))) je.set(w, (je.get(w) || 0) + Math.abs(r.c)); }
    const namen = [...je].sort((x, y) => y[1] - x[1]).map(([w]) => w), name = namen.find((w) => !ALLGEMEIN.test(N(w))) || namen[0] || '';
    const jahr = bis.slice(0, 4), zr = zeitraumAus(rows), titel = name ? `${name} ${jahr}` : `Reise ${MON_K[+von.slice(5, 7) - 1]} ${von.slice(0, 4)}`;
    return { key: N(titel), tag: titel, name: titel, basis: name || titel, jahr, rows, kern: h, urlaub: true, erkannt: true, zeitraum: zr };
  };
  return { gruppen: haufen.map(bau), bau };
}

// Reisezeiten aus dem privaten Kalender (Auswertung/Reisezeiten.json → Finanzen-Daten.json „reisezeiten“, nur eigene Reisen).
// Ein Kalendertermin gehört zu einer Reise, wenn mindestens eine ihrer Buchungen (Kaufdatum) in den Termin fällt (±2 Tage) und
// die Reise ein Urlaub ist (Tag „Urlaub“ oder erkannt) oder Name und Termin ein gemeinsames Wort haben.
// Dann gilt der Termin als Reisezeitraum, und es zählen Buchungen ohne Tag in dieser Zeit dazu, die man unterwegs hat
// (VOR_ORT: Essen, Lebensmittel, Eintritt, Therme, Kultur, Unterkunft, Tanken, Bahn, Taxi) – keine Verträge, keine Umbuchungen,
// keine Lebensmittel am Rückreisetag.
const VOR_ORT = new Set(['Restaurants', 'Lebensmittel', 'Sonstiges Essen & Trinken', 'Getraenkehandel', 'Lieferservice', 'Veranstaltungen', 'Kino', 'Sport',
  'Ski fahren', 'Sonstige Freizeitausgaben', 'Urlaub', 'Hotel & Urlaubswohnung', 'Tanken', 'Bus & Bahn', 'Taxi', 'Sharing / Gemietet']);
const NAME_LEER = new Set(['urlaub', 'reise', 'hotel', 'camping', 'resort', 'kurztrip', 'familie', 'gmbh']);
const worte = (t, N) => new Set(N(t).split(/[^a-zäöüß]+/).filter((w) => w.length >= 4 && !NAME_LEER.has(w)));
// Kaufdatum: Kartenzahlungen werden 1–3 Tage später gebucht („… vom 01.11.2026“, „2026-10-30T20:42“)
const KAUF = /vom (\d{2})\.(\d{2})\.(\d{4})|(\d{4})-(\d{2})-(\d{2})T\d/;
function kaufTag(r) {
  const m = KAUF.exec(r.z || '');
  if (!m) return r.d;
  const d = m[1] ? `${m[3]}-${m[2]}-${m[1]}` : `${m[4]}-${m[5]}-${m[6]}`, t = tageZw(d, r.d);
  return t >= 0 && t <= 7 ? d : r.d;
}
function kalenderZuordnen(H, D, N, gruppen, bau) {
  const RZ = (D.j?.reisezeiten?.reisen || []).filter((z) => z.von && z.bis && z.von <= z.bis);
  if (!RZ.length) return gruppen;
  const vergeben = new Map();   // Termin → Gruppe (getaggte zuerst; weitere erkannte im selben Termin werden angehängt)
  const raus = new Set();
  for (const g of gruppen) {
    const daten = (g.kern || g.rows).map(kaufTag), w = worte(g.name, N);
    let best = null, bestN = 0;
    for (const z of RZ) {
      const a = plusTage(z.von, -2), b = plusTage(z.bis, 2), n = daten.filter((d) => d >= a && d <= b).length;
      const gleich = [...worte(`${z.titel} ${z.ort || ''}`, N)].some((x) => w.has(x));
      if (!n || !(g.urlaub || gleich)) continue;
      const p = n + (gleich ? 0.5 : 0);
      if (p > bestN) { best = z; bestN = p; }
    }
    if (!best) continue;
    // erkannte Buchungen mehr als 3 Tage nach dem Termin sind eine eigene Reise (z. B. Wien, danach Ostern in Tirol)
    const spaet = g.erkannt ? g.kern.filter((r) => kaufTag(r) > plusTage(best.bis, 3)) : [];
    if (spaet.length && spaet.length < g.kern.length) { Object.assign(g, bau(g.kern.filter((r) => !spaet.includes(r)))); gruppen.push(bau(spaet)); }
    const schon = vergeben.get(best);
    if (schon && g.erkannt) { schon.rows.push(...g.rows); raus.add(g); continue; }
    vergeben.set(best, g);
    g.kalender = best;
    if (g.erkannt && worte(best.titel, N).size) {   // erkannte Reise heißt wie der Termin
      const titel = `${best.titel} ${best.von.slice(0, 4)}`;
      Object.assign(g, { key: N(titel), tag: titel, name: titel, basis: best.titel });
    }
  }
  const rest = gruppen.filter((g) => !raus.has(g));
  // Buchungen vor Ort: ohne Tag, im Termin, passende Unterkategorie, kein Vertrag, noch keiner Reise zugeordnet
  const belegt = new Set(rest.flatMap((g) => g.rows)), vertrag = H.fixIds?.() || new Set();
  const eigen = new Set(D.konten.map((k) => N(k.name)));
  for (const g of rest) {
    if (!g.kalender) continue;
    const { von, bis } = g.kalender;
    g.vorOrt = D.rows.filter((r) => !belegt.has(r) && !String(r.t || '').trim() && VOR_ORT.has(r.ukat) && r.art !== 'Umbuchung' && r.art !== 'Sparen'
      && !vertrag.has(r.i) && !eigen.has(N(r.g || '')) && kaufTag(r) >= von && kaufTag(r) <= bis
      && !(r.ukat === 'Lebensmittel' && kaufTag(r) === bis && bis > von));   // Einkauf am Rückreisetag = meist schon zu Hause
    g.vorOrt.forEach((r) => belegt.add(r));
    g.rows = [...g.rows, ...g.vorOrt];
  }
  return rest;
}

export function reisen(H) {
  const D = H.D(), N = H.norm;
  const ausgleich = new Set((H.ausgleichTags?.() || []).map(N)), aus = new Set(E.reisenAus.map(N));
  const G = new Map();
  let mitTag = 0;
  for (const r of D.rows) {
    const tags = String(r.t || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!tags.length) continue;
    mitTag++;
    const urlaub = tags.some((t) => N(t) === 'urlaub'), jahr = tags.find((t) => /^\d{4}$/.test(t)) || '';
    for (const t of tags) {
      const key = N(t);
      if (/^\d{4}$/.test(key) || NUR_ZEICHEN.has(key) || ausgleich.has(key)) continue;
      let g = G.get(key);
      if (!g) G.set(key, (g = { key, tag: t, rows: new Map(), urlaub: /urlaub/.test(key) }));
      g.rows.set(r, jahr);
      if (urlaub) g.urlaub = true;
    }
  }
  // je Tag eine Reise – bei mehreren Jahres-Tags je Jahr eine (Buchungen ohne Jahres-Tag bleiben unter dem Tag allein)
  const gruppen = [];
  for (const g of G.values()) {
    const jahre = new Set([...g.rows.values()].filter(Boolean));
    if (jahre.size < 2) { gruppen.push({ ...g, name: g.tag, jahr: '', rows: [...g.rows.keys()] }); continue; }
    for (const j of ['', ...[...jahre].sort()]) {
      const rows = [...g.rows].filter(([, y]) => y === j).map(([r]) => r);
      if (rows.length) gruppen.push({ ...g, name: j ? `${g.tag} ${j}` : g.tag, jahr: j, rows });
    }
  }
  // Zeiträume der getaggten Gruppen (bis 60 Tage, 3 Tage Rand) – darin erkannte Buchungen gehören schon zu einer Reise
  const getaggt = gruppen.map((g) => g.rows.map((r) => r.d).sort()).filter((d) => tageZw(d[0], d.at(-1)) <= 60).map((d) => [plusTage(d[0], -3), plusTage(d.at(-1), 3)]);
  const { gruppen: erkannt, bau } = reisenOhneTag(D, N, getaggt);
  gruppen.push(...erkannt);
  const alle = kalenderZuordnen(H, D, N, gruppen, bau);
  const karten = [], ausgeblendet = [];
  for (const g of alle) {
    if (aus.has(N(g.name)) || aus.has(g.key)) { ausgeblendet.push(g.name); continue; }
    const rows = g.rows.sort((a, b) => (a.d < b.d ? -1 : 1));
    let c = 0, n = 0, gem = 0, kind = 0, anteil = 0, vorC = 0, vorN = 0;
    const kats = new Map(), vor = new Set(g.vorOrt || []);
    for (const r of rows) {
      const k = D.konten[r.k];
      if (k.kind) { kind -= r.c; continue; }
      if (H.fremd(k) || H.istGemeinsam(r.k)) { gem -= r.c; continue; }
      if (r.art !== 'Ausgabe' && r.art !== 'Einnahme') continue;   // Umbuchungen, Sparen
      if (r.c > 0 && /\banteil\b/.test(N(`${r.z} ${r.g}`))) { anteil += r.c; continue; }
      c -= r.c; n++;
      if (vor.has(r)) { vorC -= r.c; vorN++; }
      const kat = r.kat || 'Ohne Kategorie';
      kats.set(kat, (kats.get(kat) || 0) - r.c);
    }
    if (g.erkannt && c + gem + kind < REISE_MIN) continue;   // unter 100 € zusammen keine eigene Reise
    const zeit = g.kalender || g.zeitraum, erste = zeit?.von || rows[0].d, letzte = zeit?.bis || rows.at(-1).d, tage = tageZw(erste, letzte) + 1;
    // Klick: erkannte Reisen und Reisen mit Buchungen vor Ort über den Reise-Filter (genau diese Buchungen), sonst über das Tag
    const rk = N(g.name), perFilter = g.erkannt || vor.size;
    karten.push({ tag: g.name, basis: g.erkannt ? g.basis : g.tag, jahr: g.jahr, key: g.key, rk, urlaub: g.urlaub, erkannt: !!g.erkannt,
      quelle: g.kalender ? 'laut Kalender' : g.zeitraum ? 'laut Buchungstext' : 'erste bis letzte Buchung', kalender: g.kalender?.titel || '', vorC, vorN,
      ziel: perFilter ? H.zuBuchungen({ reise: rk, konto: '' }) : zuTag(H, g.tag, g.jahr), c, n, nAlle: rows.length, ids: rows.map((r) => r.i), erste, letzte, tage, jeTag: c / tage,
      kats: [...kats].map(([k, v]) => ({ k, c: v })).filter((x) => x.c !== 0).sort((a, b) => b.c - a.c), gem, kind, anteil, vor: null });
  }
  // Vergleich mit der vorigen Reise: vorheriger Tag mit Kennzeichen Urlaub nach Startdatum
  const urlaube = karten.filter((x) => x.urlaub).sort((a, b) => (a.erste < b.erste ? -1 : a.erste > b.erste ? 1 : 0));
  urlaube.forEach((x, i) => { const v = urlaube[i - 1]; if (v) x.vor = { tag: v.tag, ziel: v.ziel, erste: v.erste, dC: x.c - v.c, dTag: x.jeTag - v.jeTag }; });
  karten.sort((a, b) => (a.erste < b.erste ? 1 : a.erste > b.erste ? -1 : 0));
  return { karten, ausgeblendet: ausgeblendet.sort((a, b) => a.localeCompare(b, 'de')), mitTag: mitTag + erkannt.length, nErkannt: karten.filter((x) => x.erkannt).length,
    gesamt: karten.length, c: summe(karten, (x) => x.c) };
}

const KAT_KURZ = 3;   // so viele Kategorien sofort, weitere füllen freie Fläche
function reiseKarte(H, x) {
  const { esc, eur0, dde } = H, ziel = x.ziel;
  const max = Math.max(1, ...x.kats.map((k) => Math.abs(k.c))), pos = summe(x.kats.filter((k) => k.c > 0), (k) => k.c);
  const item = (k) => ({ n: esc(H.schoen(k.k)), c: k.c, w: k.c < 0 ? `<span class="neg">−${eur0(-k.c)}</span>` : eur0(k.c),
    p: k.c > 0 && pos ? `${Math.round((k.c / pos) * 100)} %` : '', ziel: { ...ziel, kat: k.k }, tip: `${H.schoen(k.k)} – anklicken: Buchungen` });
  const balken = x.kats.length ? H.balkenListe(x.kats.slice(0, KAT_KURZ).map(item), { max })
    + x.kats.slice(KAT_KURZ).map((k, i) => `<div class="fuell-aus" data-fuell="${i + 1}" data-stopp>${H.balkenListe([item(k)], { max })}</div>`).join('')
    : '<p class="s5-erkl">Keine Buchungen auf deinen Konten.</p>';
  const vgl = x.vor ? `<p class="rs-vgl">ggü. ${H.zl(esc(x.vor.tag), x.vor.ziel)} (${dde(x.vor.erste).slice(3)}): ${pm(H, x.vor.dC)} · ${pm(H, x.vor.dTag)} je Tag</p>` : '';
  const vorOrt = x.vorN ? `<p class="rs-vgl">enthalten: ${betrag(H, x.vorC)} vor Ort – ${x.vorN} ${x.vorN === 1 ? 'Buchung' : 'Buchungen'} ohne Tag in der Reisezeit (Essen, Einkauf, Eintritt, Fahrt)</p>` : '';
  const info = [x.gem ? `${betrag(H, x.gem)} auf gemeinsamen Konten` : '', x.kind ? `${betrag(H, x.kind)} auf Kinderkonten` : '', x.anteil ? `${eur0(x.anteil)} Anteile von anderen erhalten` : '']
    .filter(Boolean);
  const titel = `${esc(x.tag)}${x.erkannt ? ' <small class="rs-u" title="Ohne Tag: erkannt an der Unterkategorie Urlaub bzw. Hotel">erkannt</small>' : x.urlaub ? ' <small class="rs-u">Urlaub</small>' : ''}`;
  const rechts = `<button class="rs-weg" data-rs-aus="${esc(x.tag)}" title="„${esc(x.tag)}“ ausblenden" aria-label="ausblenden">×</button>`;
  return H.karte5(titel, `${dde(x.erste)} – ${dde(x.letzte)} · ${x.tage} ${x.tage === 1 ? 'Tag' : 'Tage'} (${x.quelle}${x.kalender && x.kalender !== x.basis ? `: ${esc(x.kalender)}` : ''})`,
    `<button class="rs-summe"${H.geh(ziel)} title="Anklicken: ${x.erkannt || x.vorN ? 'die Buchungen dieser Reise' : `alle Buchungen mit „${esc(x.tag)}“`}">
      <b>${betrag(H, x.c)}</b><span>von deinen Konten · ${x.n} ${x.n === 1 ? 'Buchung' : 'Buchungen'}${x.c && x.tage > 1 ? ` · ${betrag(H, Math.round(x.jeTag))} je Tag` : ''}</span></button>
    ${balken}<div class="rs-unten">${vorOrt}${vgl}${info.length ? `<p class="rs-info">nur zur Info: ${info.join(' · ')}</p>` : ''}</div>`, 'rs-k');
}

export function reisenSeite(H, rechts = '') {
  const R = reisen(H), { esc, eur0 } = H, titel = 'Reisen und Projekte';
  if (!R.mitTag) return H.kopf5(titel, 'Vergib in Finanzguru Tags, dann erscheinen hier deine Reisen.', rechts);
  const weg = `<p class="s5-erkl rs-fuss">Reisen ohne Tag („erkannt“) bildet die App aus Buchungen mit der Unterkategorie Urlaub oder Hotel &amp; Urlaubswohnung, die höchstens ${REISE_LUECKE} Tage auseinanderliegen, ab ${eur0(REISE_MIN)} zusammen. Steht die Reise im Kalender, gilt dessen Zeitraum, und Buchungen ohne Tag in dieser Zeit zählen mit (Restaurant, Lebensmittel, Eintritt, Therme, Kultur, Tanken, Bahn, Taxi – keine Verträge). Falsch erkannt? Mit × ausblenden oder in Finanzguru ein Tag vergeben. Nicht gezeigt: Jahreszahlen, „Urlaub“ (dient nur als Kennzeichen für den Vergleich), „Steuer“ (Reiter Steuer) und Ausgleich-Tags.${R.ausgeblendet.length
    ? ` Von dir ausgeblendet: ${R.ausgeblendet.map((t) => `<button class="rs-ein" data-rs-ein="${esc(t)}" title="Wieder zeigen">${esc(t)} ↺</button>`).join(' ')}` : ''}</p>`;
  if (!R.karten.length) return H.kopf5(titel, 'Alle Tags sind ausgeblendet.', rechts) + weg;
  const neu = R.karten[0];
  const satz = `<b>${R.gesamt}</b> ${R.gesamt === 1 ? 'Reise oder Projekt' : 'Reisen und Projekte'} ${R.nErkannt ? `– ${R.gesamt - R.nErkannt} aus deinen Finanzguru-Tags, ${R.nErkannt} ohne Tag erkannt` : 'aus deinen Finanzguru-Tags'} – zusammen ${betrag(H, R.c)} von deinen Konten. Zuletzt: ${H.zl(`<b>${esc(neu.tag)}</b>`, neu.ziel)} (${betrag(H, neu.c)}).`;
  return H.kopf5(titel, satz, rechts) + `<div class="s5-raster rs5">${R.karten.map((x) => reiseKarte(H, x)).join('')}</div>` + weg;
}

export function reisenBinden(el, H) {
  H.gehBinden(el);
  el.querySelectorAll('[data-rs-aus]').forEach((b) => b.onclick = (e) => {
    e.stopPropagation();
    if (!E.reisenAus.includes(b.dataset.rsAus)) E.reisenAus.push(b.dataset.rsAus);
    speichern(H);
  });
  el.querySelectorAll('[data-rs-ein]').forEach((b) => b.onclick = () => { E.reisenAus = E.reisenAus.filter((t) => H.norm(t) !== H.norm(b.dataset.rsEin)); speichern(H); });
  H.freiFuellen(el);
}
