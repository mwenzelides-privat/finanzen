// Versicherungen (Fixkosten › Verträge): Übersicht aus Planung.xlsx, Blatt „Versicherungen“ (dashboard_daten.py → j.versicherungen).
// Je Jahr = Beitrag × Zahlungen im Jahr (feste Regel, in Cent). In deiner Summe zählen nur Verträge, die du zahlst und die
// weiterlaufen (neue mit späterem Beginn schon mit, gekündigte nicht mehr). Gekündigte stehen darunter mit ihrem Ende,
// beendete aufklappbar. Die Summen ergeben sich aus den gezeigten Zeilen (Cent genau).
export function versicherungKarte(H) {
  const V = H.D().j.versicherungen;
  if (!V?.liste?.length) return '';
  const { esc, eur, dde, karte5 } = H, heute = H.heuteLokal();
  const laeuft = V.liste.filter((x) => !x.bis), kuendigt = V.liste.filter((x) => x.bis && x.bis >= heute), weg = V.liste.filter((x) => x.bis && x.bis < heute);
  const zaehlt = (x) => x.ich && x.jahr != null && !x.bis;
  const bereiche = [...new Set(laeuft.map((x) => x.bereich || 'Weitere'))];
  const name = { Sach: 'Sachversicherungen', Vorsorge: 'Vorsorge' };
  const unter = (x) => [x.ges, x.nr, x.seit > heute ? `ab ${dde(x.seit)}` : '', x.bis ? `${x.bis >= heute ? 'gekündigt zum' : 'beendet'} ${dde(x.bis)}` : ''].filter(Boolean).map(esc).join(' · ');
  const zuletzt = (x) => (x.zuletzt ? `zuletzt ${dde(x.zuletzt.datum)}: ${eur(x.zuletzt.c)}` : '');
  const zeile = (x, mitJahr = true) => `<tr title="${esc(x.beleg)}"><td>${esc(x.name)}<small>${unter(x)}</small></td>
    <td class="r">${x.c == null ? '–' : `${eur(x.c)} <span class="muted">${esc(x.rh)}</span>`}<small>${esc(zuletzt(x))}</small></td>
    <td class="r">${!mitJahr ? '–' : zaehlt(x) ? eur(x.jahr) : `<span class="muted">${x.c == null ? esc(x.zahlt) : `zahlt ${esc(x.zahlt)}`}</span>`}</td></tr>`;
  let gesamt = 0;
  const gruppen = bereiche.map((b) => {
    const l = laeuft.filter((x) => (x.bereich || 'Weitere') === b).sort((a, c) => zaehlt(c) - zaehlt(a) || (c.jahr || 0) - (a.jahr || 0));
    const s = l.filter(zaehlt).reduce((t, x) => t + x.jahr, 0);
    gesamt += s;
    return `<tr class="vs-gruppe"><th colspan="2">${esc(name[b] || b)}</th><th class="r">${eur(s)}</th></tr>${l.map((x) => zeile(x)).join('')}`;
  }).join('');
  const kTab = kuendigt.length ? `<tr class="vs-gruppe"><th colspan="3">Gekündigt – läuft aus (zählt nicht mehr)</th></tr>${kuendigt.map((x) => zeile(x, false)).join('')}` : '';
  const tabelle = `<div class="t3-rahmen"><table class="t3 vers-t"><thead><tr><th>Versicherung</th><th class="r">Beitrag</th><th class="r">je Jahr</th></tr></thead>
    <tbody>${gruppen}${kTab}</tbody>
    <tfoot><tr><td colspan="2">Du zahlst zusammen</td><td class="r">${eur(gesamt)}</td></tr>
    <tr><td colspan="2">je Monat <em class="marke">berechnet</em></td><td class="r">${eur(Math.round(gesamt / 12))}</td></tr></tfoot></table></div>`;
  const frueher = weg.length ? `<details class="vers-frueher"><summary>Früher (${weg.length})</summary><div class="t3-rahmen"><table class="t3 vers-t"><tbody>${weg.map((x) => zeile(x, false)).join('')}</tbody></table></div></details>` : '';
  const fehler = V.fehler?.length ? `<p class="cp-fuss neg">${V.fehler.map(esc).join(' · ')}</p>` : '';
  return karte5('Versicherungen', `${laeuft.filter(zaehlt).length} laufende Verträge, die du zahlst · Maus auf eine Zeile: Beleg`,
    `${tabelle}${frueher}${fehler}<p class="cp-fuss">${esc(V.regel)} · ändern in ${esc(V.datei)}</p>`, 'vers-karte', `<span class="s5-wert">${eur(gesamt)}</span>`, 'vers-karte');
}
