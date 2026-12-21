// Versicherungen (Fixkosten › Verträge): Übersicht aus Planung.xlsx, Blatt „Versicherungen“ (dashboard_daten.py → j.versicherungen).
// Je Jahr = Beitrag × Zahlungen im Jahr (feste Regel, in Cent). In deiner Summe zählen nur Verträge, die du zahlst und die
// weiterlaufen (neue mit späterem Beginn schon mit, gekündigte nicht mehr). Betriebliche Altersvorsorge (über das Gehalt bzw. vom
// Arbeitgeber) steht in eigener Gruppe mit eigenen Summen. Gekündigte stehen darunter mit ihrem Ende, beendete aufklappbar.
// Je Vertrag aufklappbar: Werte aus den Vertragsunterlagen, Verlauf, Zahlungen (Konto je Jahr, Gehaltsabrechnung je Jahr), Unterlagen.
// Alle Summen ergeben sich aus den gezeigten Zeilen (Cent genau).
export function versicherungKarte(H) {
  const V = H.D().j.versicherungen;
  if (!V?.liste?.length) return '';
  const { esc, eur, dde, karte5 } = H, heute = H.heuteLokal();
  const art = (x) => (x.ich ? 'ich' : /gehalt/i.test(x.zahlt) ? 'gehalt' : /arbeitgeber/i.test(x.zahlt) ? 'ag' : 'andere');
  const laeuft = V.liste.filter((x) => !x.bis), kuendigt = V.liste.filter((x) => x.bis && x.bis >= heute), weg = V.liste.filter((x) => x.bis && x.bis < heute);
  const zaehlt = (x) => x.ich && x.jahr != null && !x.bis;
  const bav = (x) => ['gehalt', 'ag'].includes(art(x)) && x.jahr != null && !x.bis;
  const bereiche = [...new Set(laeuft.map((x) => x.bereich || 'Weitere'))];
  const name = { Sach: 'Sachversicherungen', Vorsorge: 'Vorsorge', bAV: 'Betriebliche Altersvorsorge' };
  const unter = (x) => [x.ges, x.nr, x.seit > heute ? `ab ${dde(x.seit)}` : '', x.bis ? `${x.bis >= heute ? 'gekündigt zum' : 'beendet'} ${dde(x.bis)}` : ''].filter(Boolean).map(esc).join(' · ');
  const zuletzt = (x) => (x.zuletzt ? `zuletzt ${dde(x.zuletzt.datum)}: ${eur(x.zuletzt.c)}` : '');
  const jeJahr = (x, mitJahr) => {
    if (!mitJahr) return '–';
    if (zaehlt(x)) return eur(x.jahr);
    if (bav(x)) return `<span class="muted">${eur(x.jahr)}</span><small>${art(x) === 'ag' ? 'zahlt Arbeitgeber' : 'vom Brutto'}</small>`;
    return `<span class="muted">${x.c == null ? esc(x.zahlt) : `zahlt ${esc(x.zahlt)}`}</span>`;
  };
  const zeile = (x, mitJahr = true) => `<tr title="${esc(x.beleg)}"><td>${esc(x.name)}<small>${unter(x)}</small></td>
    <td class="r">${x.c == null ? '–' : `${eur(x.c)} <span class="muted">${esc(x.rh)}</span>`}<small>${esc(zuletzt(x))}</small></td>
    <td class="r">${jeJahr(x, mitJahr)}</td></tr>${details(x)}`;

  // ---- aufklappbare Einzelheiten je Vertrag
  const mmjj = (iso) => `${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
  const eurV = (v) => eur(Math.round(v * 100));              // Werte aus den Unterlagen in Euro
  function jahresTabelle(titel, jahre, fuss) {
    const js = Object.keys(jahre).sort().reverse(), s = js.reduce((t, j) => t + jahre[j], 0);
    return `<div class="vers-zahl"><b>${titel}</b><table class="t3 vr-jahre"><tbody>${js.map((j) => `<tr><td>${j}</td><td class="r">${eur(jahre[j])}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td>zusammen</td><td class="r">${eur(s)}</td></tr></tfoot></table>${fuss ? `<small>${fuss}</small>` : ''}</div>`;
  }
  function details(x) {
    const v = x.vorsorge, k = x.konto, g = x.gehalt, u = x.unterlagen;
    if (!v && !k && !g && !u?.dateien?.length) return '';
    const teile = [];
    if (v) {
      const rb = v.rentenbeginn ? ` ab ${dde(v.rentenbeginn)}` : '';
      const w = [
        v.rente_garantiert != null && `<li><span>Garantierte Rente${rb}</span><b>${eurV(v.rente_garantiert)} im Monat</b></li>`,
        v.rente_prognose != null && `<li><span>Prognose der Allianz (nicht garantiert)</span><b>${eurV(v.rente_prognose)} im Monat</b></li>`,
        v.garantiekapital != null && `<li><span>Garantiekapital${rb}</span><b>${eurV(v.garantiekapital)}</b></li>`,
        v.kapital != null && `<li><span>Kapital am ${dde(v.kapital_datum)} garantiert</span><b>${eurV(v.kapital)}</b></li>`,
        v.kapital_prognose != null && `<li><span>Kapital laut Prognose</span><b>${eurV(v.kapital_prognose)}</b></li>`,
        v.wert != null && `<li><span>Wert bei Tod am ${dde(v.wert_datum)}</span><b>${eurV(v.wert)}</b></li>`,
        v.bu_rente != null && `<li><span>Rente bei Berufsunfähigkeit</span><b>${eurV(v.bu_rente)} im Monat</b></li>`,
        v.zahlung && `<li><span>Wer zahlt</span><b>${esc(v.zahlung)}</b></li>`,
      ].filter(Boolean).join('');
      teile.push(`<div class="vr-block"><h4>Werte laut Unterlagen</h4><ul class="vr-werte">${w}</ul>${v.hinweis ? `<p class="vr-hinw">${esc(v.hinweis)}</p>` : ''}</div>`);
      if (v.geschichte?.length) {
        teile.push(`<div class="vr-block"><h4>Verlauf</h4><ol class="vr-verlauf">${[...v.geschichte].reverse().map((e) => `<li><time>${dde(e.datum)}</time><span>${esc(e.text)}</span></li>`).join('')}</ol></div>`);
      }
    }
    if (k || g) {
      const z = [];
      if (k) z.push(jahresTabelle('Vom Konto', k.jahre, `${k.anzahl} Buchung${k.anzahl > 1 ? 'en' : ''} ${mmjj(k.von)}–${mmjj(k.bis)}${k.rein ? `, davon ${k.rein} Gutschrift${k.rein > 1 ? 'en' : ''} (abgezogen)` : ''}`));
      if (g) {
        const jahre = {};
        g.monate.forEach((m) => { jahre[m.m.slice(0, 4)] = (jahre[m.m.slice(0, 4)] || 0) + m.c; });
        z.push(jahresTabelle('Über das Gehalt', jahre, `${g.monate.length} Abrechnung${g.monate.length > 1 ? 'en' : ''} ${H.monKurz(g.monate[0].m)}–${H.monKurz(g.monate.at(-1).m)} · ${esc(g.regel)}`));
      }
      teile.push(`<div class="vr-block"><h4>Zahlungen</h4><div class="vr-zahlungen">${z.join('')}</div></div>`);
    }
    if (u?.dateien?.length) {
      const pfad = u.ordner.map((o) => `10 Finanzen › ${o.split('/').map(esc).join(' › ')}`).join('<br>');
      teile.push(`<div class="vr-block"><h4>Unterlagen (${u.dateien.length})</h4><p class="vr-pfad">${pfad}</p><ul class="vr-docs">${u.dateien.map((f) =>
        `<li><time>${f.d ? (f.d.length === 10 ? dde(f.d) : `${f.d.slice(5)}/${f.d.slice(0, 4)}`) : ''}</time><span>${esc(f.d ? f.n.replace(/^\d{4}-\d{2}(-\d{2})?[ _-]+/, '') : f.n)}${f.u ? `<small>${esc(f.u)}</small>` : ''}</span></li>`).join('')}</ul></div>`);
    }
    const kurz = [v?.geschichte?.length && 'Verlauf', (k || g) && 'Zahlungen', u?.dateien?.length && `${u.dateien.length} ${u.dateien.length > 1 ? 'Unterlagen' : 'Unterlage'}`, v && 'Werte'].filter(Boolean).join(' · ');
    return `<tr class="vr-det"><td colspan="3"><details><summary>${kurz}</summary><div class="vr-mehr">${teile.join('')}</div></details></td></tr>`;
  }

  // ---- Tabelle
  let gesamt = 0, gehalt = 0, ag = 0;
  const gruppen = bereiche.map((b) => {
    const l = laeuft.filter((x) => (x.bereich || 'Weitere') === b).sort((a, c) => zaehlt(c) - zaehlt(a) || bav(c) - bav(a) || (c.jahr || 0) - (a.jahr || 0));
    const s = l.filter(zaehlt).reduce((t, x) => t + x.jahr, 0);
    const sG = l.filter((x) => bav(x) && art(x) === 'gehalt').reduce((t, x) => t + x.jahr, 0), sA = l.filter((x) => bav(x) && art(x) === 'ag').reduce((t, x) => t + x.jahr, 0);
    gesamt += s; gehalt += sG; ag += sA;
    const kopf = s || !(sG + sA) ? eur(s) : `<span class="muted">${eur(sG + sA)}</span>`;
    return `<tr class="vr-gruppe"><th colspan="2">${esc(name[b] || b)}</th><th class="r">${kopf}</th></tr>${l.map((x) => zeile(x)).join('')}`;
  }).join('');
  const kTab = kuendigt.length ? `<tr class="vr-gruppe"><th colspan="3">Gekündigt – läuft aus (zählt nicht mehr)</th></tr>${kuendigt.map((x) => zeile(x, false)).join('')}` : '';
  const bavFuss = gehalt || ag ? `${gehalt ? `<tr class="vr-bav"><td colspan="2">Über das Gehalt (Entgeltumwandlung, vom Brutto)</td><td class="r">${eur(gehalt)}</td></tr>` : ''}
    ${ag ? `<tr class="vr-bav"><td colspan="2">Arbeitgeber zahlt dazu</td><td class="r">${eur(ag)}</td></tr>` : ''}` : '';
  const tabelle = `<div class="t3-rahmen"><table class="t3 vers-t"><thead><tr><th>Versicherung</th><th class="r">Beitrag</th><th class="r">je Jahr</th></tr></thead>
    <tbody>${gruppen}${kTab}</tbody>
    <tfoot><tr><td colspan="2">Du zahlst zusammen</td><td class="r">${eur(gesamt)}</td></tr>
    <tr><td colspan="2">je Monat <em class="marke">berechnet</em></td><td class="r">${eur(Math.round(gesamt / 12))}</td></tr>${bavFuss}</tfoot></table></div>`;
  const frueher = weg.length ? `<details class="vers-frueher"><summary>Früher (${weg.length})</summary><div class="t3-rahmen"><table class="t3 vers-t"><tbody>${weg.map((x) => zeile(x, false)).join('')}</tbody></table></div></details>` : '';
  const fehler = V.fehler?.length ? `<p class="cp-fuss neg">${V.fehler.map(esc).join(' · ')}</p>` : '';
  return karte5('Versicherungen', `${laeuft.filter(zaehlt).length} laufende Verträge, die du zahlst${gehalt || ag ? ` · ${laeuft.filter(bav).length} über das Gehalt` : ''} · je Vertrag aufklappbar: Werte, Verlauf, Zahlungen, Unterlagen`,
    `${tabelle}${frueher}${fehler}<p class="cp-fuss">${esc(V.regel)} · ändern in ${esc(V.datei)}</p>`, 'vers-karte', `<span class="s5-wert">${eur(gesamt)}</span>`, 'vers-karte');
}
