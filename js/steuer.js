// Steuer: steuerlich relevante Buchungen eines Jahres, vorgeprüft und den Abschnitten der Einkommensteuererklärung
// zugeordnet. Grundlage sind die Steuerkategorien aus WISO/Buhl (falls vorhanden) und Regeln für nicht markierte
// Buchungen. Du kannst jede Buchung umsortieren, bestätigen, ausschließen und kommentieren; die Entscheidungen
// sind auf dem Gerät gespeichert, abgleich.js überträgt sie auf die anderen Geräte. Ausgabe als PDF oder Excel.
// Die Hinweise sind eine Orientierung, keine Steuerberatung.
import { norm } from './suche.js';
import { kvLesen, kvSchreiben } from './quelle.js';
import { bereich, nachgezogen, geaendert } from './abgleich.js';
import { alsExcelMappe, herunterladen } from './export.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const EUR = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const eur = (c) => EUR.format(c / 100);
const eurN = (c) => (c < 0 ? `<span class="neg">${eur(c)}</span>` : eur(c));   // Minuswerte rot
const EUR0 = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const eur0 = (c) => EUR0.format(Math.round(c / 100));
const dde = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

// ---------------------------------------------------------------- Abschnitte und Posten
const ABSCHNITTE = [
  { id: 'wk', name: 'Werbungskosten', form: 'Anlage N',
    info: (j) => `Arbeitnehmer-Pauschbetrag ${eur(pausch(j))}: Nur der Betrag darüber wirkt sich aus.` },
  { id: 'vorsorge', name: 'Vorsorgeaufwendungen', form: 'Anlage Vorsorgeaufwand, Riester: Anlage AV',
    info: () => 'Abziehbar bis zu Höchstbeträgen; Basisbeiträge zur Kranken- und Pflegeversicherung voll. Sach- und Rechtsschutzversicherungen zählen privat nicht.' },
  { id: 'sonder', name: 'Sonderausgaben', form: 'Hauptvordruck, Anlage U, Anlage Kind',
    info: () => 'Unterhalt an den getrennt lebenden Ehegatten (Realsplitting) bis 13.805 € zzgl. übernommener Kranken-/Pflegeversicherung, nur mit ihrer Zustimmung (Anlage U). Schulgeld für Privatschulen: 30 %, höchstens 5.000 €.' },
  { id: 'agb', name: 'Außergewöhnliche Belastungen', form: 'Anlage Außergewöhnliche Belastungen',
    info: () => 'Krankheitskosten wirken erst über der zumutbaren Belastung (je nach Einkünften, Familienstand und Kinderzahl etwa 1–7 % der Einkünfte). Erstattungen der Krankenkasse werden abgezogen. Unterhalt nach § 33a zählt ohne zumutbare Belastung.' },
  { id: 'haushalt', name: 'Handwerker und haushaltsnahe Dienstleistungen', form: '§ 35a EStG, Anlage Haushaltsnahe Aufwendungen',
    info: () => '20 % der Arbeitskosten werden direkt von der Steuer abgezogen: Handwerker höchstens 1.200 €, haushaltsnahe Dienstleistungen höchstens 4.000 € im Jahr. Nur Arbeitskosten laut Rechnung und nur unbar bezahlt; Material und Verbrauch zählen nicht.' },
  { id: 'kinder', name: 'Kinder', form: 'Anlage Kind',
    info: (j) => (j >= 2025 ? 'Kinderbetreuung (Kinder unter 14): 80 % der Kosten, höchstens 4.800 € je Kind.' : 'Kinderbetreuung (Kinder unter 14): zwei Drittel der Kosten, höchstens 4.000 € je Kind.') },
  { id: 'doku', name: 'Nur zur Dokumentation (nicht absetzbar)', form: 'Info',
    info: () => 'Steht nur als Nachweis da und zählt in keiner Summe. Kindesunterhalt ist mit Kindergeld bzw. Kinderfreibetrag abgegolten.' },
  { id: 'einnahmen', name: 'Einnahmen (zur Kontrolle)', form: 'Info',
    info: () => 'Nicht abziehbar. Maßgeblich sind Lohnsteuerbescheinigung, Steuerbescheinigungen der Banken und der Kindergeldbescheid.' },
];
// Abschnitte ohne steuerliche Wirkung: zählen nicht in „Was du geltend machen kannst“, Vorjahre und größte Posten
const NUR_INFO = new Set(['einnahmen', 'doku']);
const pausch = (j) => (j >= 2023 ? 123000 : j >= 2022 ? 120000 : 100000);

const POSTEN = [
  ['wk-arbeitsmittel', 'wk', 'Arbeitsmittel', 'Arbeitsgeräte für den Beruf (Computer, Werkzeug, Fachbücher). Bis 952 € brutto im Jahr des Kaufs, teurere über die Nutzungsdauer; private Mitnutzung anteilig.'],
  ['wk-fortbildung', 'wk', 'Fortbildung, Seminare, Studium', 'Kurse, Seminare und Studium mit Bezug zum Beruf, einschließlich Fahrt- und Übernachtungskosten.'],
  ['wk-verbaende', 'wk', 'Berufsverbände, Gewerkschaft', 'Beiträge zu Gewerkschaft oder Berufsverband.'],
  ['wk-kleidung', 'wk', 'Berufskleidung', 'Nur typische Berufs- oder Schutzkleidung (Uniform, Sicherheitsschuhe), keine Alltagskleidung.'],
  ['wk-arbeitszimmer', 'wk', 'Arbeitszimmer, Homeoffice', 'Arbeitszimmer nur, wenn es der Mittelpunkt der Arbeit ist; sonst Homeoffice-Pauschale 6 € je Tag (höchstens 1.260 € im Jahr).'],
  ['wk-fahrten', 'wk', 'Fahrkarten, Reisekosten', 'Dienstliche Fahrten und Reisen. Der tägliche Weg zur Arbeit läuft über die Entfernungspauschale, nicht über Belege.'],
  ['wk-uebernachtung', 'wk', 'Übernachtungen (Dienstreisen)', 'Hotelkosten auf beruflichen Reisen, soweit der Arbeitgeber sie nicht erstattet. Essen zählt nur über Verpflegungspauschalen.'],
  ['wk-telefon', 'wk', 'Telefon und Internet (beruflicher Anteil)', 'Beruflicher Anteil von Telefon und Internet: ohne Nachweis 20 % der Rechnung, höchstens 20 € im Monat.'],
  ['wk-porto', 'wk', 'Porto, Büromaterial', 'Porto und Büromaterial für berufliche Zwecke, z. B. Bewerbungen.'],
  ['wk-rechtsschutz', 'wk', 'Berufsrechtsschutz, Rechts- und Beratungskosten', 'Berufsrechtsschutz (Anteil) und Anwaltskosten in beruflichen Angelegenheiten, z. B. Arbeitsrecht. Private Rechtsstreitigkeiten zählen nicht.'],
  ['wk-steuerberatung', 'wk', 'Steuerberatung', 'Der Anteil der Steuerberatung für die Einkünfte (z. B. Anlage N). Der private Teil ist nicht absetzbar.'],
  ['wk-umzug', 'wk', 'Umzugskosten (beruflich)', 'Nur bei beruflich veranlasstem Umzug (neue Stelle, Arbeitsweg deutlich kürzer): Wohnungssuche, Transport, Makler für eine Mietwohnung, Umzugspauschale.'],
  ['wk-sonstige', 'wk', 'Sonstige Werbungskosten', 'Weitere berufliche Kosten, z. B. Bewerbungen oder doppelte Haushaltsführung.'],
  ['vs-kv', 'vorsorge', 'Kranken- und Pflegeversicherung', 'Basisbeiträge zur Kranken- und Pflegeversicherung voll; Zusatzversicherungen nur begrenzt.'],
  ['vs-riester', 'vorsorge', 'Riester-Rente', 'Riester-Beiträge (Anlage AV): Zulagen oder Sonderausgabenabzug bis 2.100 € im Jahr.'],
  ['vs-leben', 'vorsorge', 'Lebensversicherungen', 'Nur Risikolebensversicherungen sowie Kapital-Lebensversicherungen mit Vertragsbeginn vor 2005; begrenzt abziehbar.'],
  ['vs-bu', 'vorsorge', 'Berufsunfähigkeitsversicherung', 'Sonstige Vorsorgeaufwendungen – begrenzt; der Rahmen ist oft schon durch die Krankenversicherung ausgeschöpft.'],
  ['vs-haftpflicht', 'vorsorge', 'Haftpflichtversicherungen', 'Privat-, Kfz- und Tierhalterhaftpflicht – sonstige Vorsorgeaufwendungen (begrenzt).'],
  ['vs-weitere', 'vorsorge', 'Unfall-, Kfz- und weitere Versicherungen', 'Unfallversicherung, Kfz-Haftpflichtanteil – begrenzt. Kasko, Hausrat, Glas und private Rechtsschutzversicherungen zählen nicht.'],
  ['sa-unterhalt', 'sonder', 'Unterhalt an den Ehegatten (Realsplitting)', 'Unterhalt an den getrennt lebenden oder geschiedenen Ehegatten (Anlage U), nur mit ihrer Zustimmung – sie versteuert ihn dann. Kindesunterhalt zählt nicht.'],
  ['sa-spenden', 'sonder', 'Spenden und Mitgliedsbeiträge', 'Spenden und Beiträge an gemeinnützige Organisationen; bis 300 € reicht der Kontoauszug als Nachweis.'],
  ['sa-schulgeld', 'sonder', 'Schulgeld', '30 % des Schulgelds für Privatschulen, höchstens 5.000 € – ohne Verpflegung und Betreuung.'],
  ['sa-kirchensteuer', 'sonder', 'Kirchensteuer', 'Selbst gezahlte Kirchensteuer, auch Nachzahlungen.'],
  ['agb-krankheit', 'agb', 'Krankheitskosten (Arzt, Zahnarzt, Brille, Medikamente)', 'Selbst getragene Krankheitskosten: Arzt, Zahnarzt, Brille, Medikamente mit Rezept, Physiotherapie. Wirken über der zumutbaren Belastung.'],
  ['agb-unterhalt', 'agb', 'Unterhalt an bedürftige Personen (§ 33a)', 'Unterhalt an gesetzlich Unterhaltsberechtigte, z. B. ein volljähriges Kind – nur wenn für diese Person niemand Kindergeld oder Kinderfreibetrag bekommt. Abziehbar bis zum Grundfreibetrag (2025: 12.096 €, 2026: 12.348 €) zzgl. übernommener Kranken- und Pflegeversicherung, gemindert um eigene Einkünfte der Person über 624 €; ohne zumutbare Belastung. Angaben in der Anlage Unterhalt: Name, Zeitraum, Einkünfte der Person.'],
  ['agb-sonstige', 'agb', 'Sonstige außergewöhnliche Belastungen', 'Z. B. Pflegekosten, Beerdigung.'],
  ['ha-handwerker', 'haushalt', 'Handwerkerleistungen', 'Arbeitskosten von Handwerkern im eigenen Haushalt laut Rechnung, unbar bezahlt. Material zählt nicht.'],
  ['ha-dienstleistung', 'haushalt', 'Haushaltsnahe Dienstleistungen', 'Reinigung, Gartenpflege, privates Umzugsunternehmen, Pflegedienst im Haushalt – Arbeitskosten laut Rechnung.'],
  ['ha-nebenkosten', 'haushalt', 'Nebenkosten, Hausgeld (Abrechnung prüfen)', 'Nur die Arbeitsanteile aus der jährlichen Neben- oder Hausgeldabrechnung (Hausmeister, Treppenhausreinigung, Schornsteinfeger).'],
  ['ki-betreuung', 'kinder', 'Kinderbetreuung', 'Kita, Tagesmutter, Hort, Babysitter für Kinder unter 14, unbar bezahlt – ohne Verpflegung und Unterricht.'],
  ['doku-kindesunterhalt', 'doku', 'Kindesunterhalt', 'Unterhalt für die Kinder. Nicht absetzbar: Solange es für das Kind Kindergeld oder Kinderfreibetrag gibt, ist er damit abgegolten (für volljährige Kinder ohne Kindergeld: Unterhalt nach § 33a). Nur als Nachweis.'],
  ['ein-lohn', 'einnahmen', 'Arbeitslohn (Auszahlungen)', 'Zur Kontrolle; maßgeblich ist die Lohnsteuerbescheinigung.'],
  ['ein-kindergeld', 'einnahmen', 'Kindergeld', 'Zur Kontrolle; wird mit dem Kinderfreibetrag verglichen.'],
  ['ein-kapital', 'einnahmen', 'Kapitalerträge, Zinsen', 'Zur Kontrolle; maßgeblich sind die Steuerbescheinigungen der Banken.'],
  ['ein-miete', 'einnahmen', 'Mieteinnahmen', 'Mieteinnahmen gehören in die Anlage V.'],
  ['ein-sonstige', 'einnahmen', 'Weitere Einnahmen', 'Zur Kontrolle.'],
  ['ein-steuern', 'einnahmen', 'Zahlungen an das und Erstattungen vom Finanzamt', 'Vorauszahlungen und Nachzahlungen werden auf die Steuer angerechnet – wichtig für die Steuerberaterin.'],
].map(([id, abschnitt, name, info]) => ({ id, abschnitt, name, info }));
const POSTEN_ID = new Map(POSTEN.map((p) => [p.id, p]));

// Steuerkategorien aus WISO/Buhl → Posten
const BUHL = {
  Arbeitsmittel: 'wk-arbeitsmittel', Seminargebuehren: 'wk-fortbildung', Semesterbeitraege: 'wk-fortbildung', 'Beitraege zu Berufsverbaenden': 'wk-verbaende',
  Berufskleidung: 'wk-kleidung', Arbeitszimmer: 'wk-arbeitszimmer', Fahrkarten: 'wk-fahrten', 'Fahrkarten & Reisekosten': 'wk-fahrten', Uebernachtungskosten: 'wk-uebernachtung',
  'Telefon & Internet': 'wk-telefon', Porto: 'wk-porto', Berufsrechtschutzversicherungen: 'wk-rechtsschutz', 'Rechts- & Beratungskosten': 'wk-rechtsschutz',
  Steuerberatungskosten: 'wk-steuerberatung', Arbeitnehmer: 'wk-sonstige',
  'Kranken- & Pflegeversicherungen': 'vs-kv', Krankenkassen: 'vs-kv', 'Riester-Rentenversicherungen': 'vs-riester', Lebensversicherungen: 'vs-leben',
  Berufsunfaehigkeitsversicherungen: 'vs-bu', Haftpflichtversicherungen: 'vs-haftpflicht', 'Weitere Versicherungen': 'vs-weitere', 'Versicherungen & Altersvorsorge': 'vs-weitere',
  'Ehegatten-Unterhalt und Ausgleich': 'sa-unterhalt', 'Steuerbeguenstigte Vereine': 'sa-spenden', Schulgeld: 'sa-schulgeld',
  Arztrechnungen: 'agb-krankheit', 'Medikamente & andere Krankheitskosten': 'agb-krankheit', 'Krankheit & andere Besonderheiten': 'agb-krankheit', Krankenhauskosten: 'agb-krankheit',
  Handwerkerleistungen: 'ha-handwerker', Erhaltungsaufwendungen: 'ha-handwerker', Material: 'ha-handwerker',
  Nebenkosten: 'ha-nebenkosten', Hausgeld: 'ha-nebenkosten', Muellentsorgung: 'ha-nebenkosten', Wasser: 'ha-nebenkosten', Heizung: 'ha-nebenkosten', Strom: 'ha-nebenkosten',
  Kinderbetreuung: 'ki-betreuung',
  'Loehne, Betriebsrenten & Pensionen': 'ein-lohn', Kindergeld: 'ein-kindergeld', Kapitalanleger: 'ein-kapital', Mieteinnahmen: 'ein-miete', 'Weitere Einnahmen': 'ein-sonstige',
  Steuervorauszahlungen: 'ein-steuern',
};
// Vorschläge für Buchungen ohne Buhl-Kategorie: Finanzguru-Unterkategorie oder Suchwörter
const FG_VORSCHLAG = {
  'Aerztliche Behandlung': 'agb-krankheit', Apotheke: 'agb-krankheit', 'Sonstige Gesundheitsausgaben': 'agb-krankheit', Spende: 'sa-spenden',
  Riestervertrag: 'vs-riester', Lebensversicherung: 'vs-leben', Berufsunfaehigkeitsversicherung: 'vs-bu', Haftpflichtversicherung: 'vs-haftpflicht',
  Jagdhaftpflichtversicherung: 'vs-haftpflicht', Unfallversicherung: 'vs-weitere', 'KFZ-Versicherung': 'vs-weitere', 'Gesetzliche Krankenversicherung': 'vs-kv',
  'Private Krankenversicherung': 'vs-kv', Trennungsunterhalt: 'sa-unterhalt', Kindesunterhalt: 'doku-kindesunterhalt', Kinderbetreuung: 'ki-betreuung', 'Schule & Foerderung': 'sa-schulgeld', Bildung: 'wk-fortbildung',
  'Lohn / Gehalt': 'ein-lohn', Kindergeld: 'ein-kindergeld', Kapitalertraege: 'ein-kapital', Mobilfunk: 'wk-telefon', 'Internet & Telefon': 'wk-telefon',
};
const WORT_VORSCHLAG = [
  [/steuerberat/, 'wk-steuerberatung'], [/gewerkschaft|verdi|ig metall|berufsverband/, 'wk-verbaende'], [/kirchensteuer/, 'sa-kirchensteuer'],
  [/schornsteinfeger|kaminkehrer|handwerker|elektriker|sanitaer|installateur|malerbetrieb|dachdecker|fliesenleger|schreinerei/, 'ha-handwerker'],
  [/finanzamt|einkommensteuer/, 'ein-steuern'], [/zahnarzt|zahnaerzt|arztpraxis|facharzt|klinik|physiotherap|heilpraktiker|optiker|fielmann/, 'agb-krankheit'],
  [/spende|caritas|unicef|rotes kreuz|misereor|greenpeace/, 'sa-spenden'], [/kita\b|kindergarten|tagesmutter|kinderkrippe|\bhort\b|ferienbetreuung/, 'ki-betreuung'],
];
const RESTAURANT = /restaurant|gasthaus|gasthof|wirtshaus|pizz|sushi|imbiss|\bcafe|bistro|braeu|brauerei|grill|kebab|doener|burger|mcd|trattoria|osteria|biergarten|baeckerei|metzgerei|wok\b/;
const MARKT = /\bobi\b|hagebau|bauhaus|hornbach|toom|baywa|dehner|globus|hellweg|raiffeisen|gartencenter|\bikea\b/;

// Plausibilitätsprüfung: { art: 'pruefen' | 'info', text (Einschätzung), rat (Empfehlung), aktionen: [{ t, p ('x' = ausschließen), notiz }] }
const AUS = { t: '✕ Ausschließen – nicht absetzbar', p: 'x' };
// Empfänger (auch frühere Namen) und Verwendungszweck als Suchtext
const text = (r) => norm(`${r.g} ${(r.ga || []).join(' ')} ${r.z}`);
function pruefung(r, p) {
  const t = text(r);
  if (p === 'wk-uebernachtung' && (RESTAURANT.test(t) || r.kat === 'Essen & Trinken')) return { art: 'pruefen',
    text: 'Das ist ein Restaurantbesuch, keine Übernachtung. Essen ist steuerlich fast nie absetzbar – auch auf Dienstreisen gibt es dafür nur Verpflegungspauschalen, keine Belege.',
    rat: 'Privates Essen → ausschließen. Nur eine Hotelrechnung auf beruflicher Reise gehört hierher.', klar: 'Restaurant', aktionen: [AUS, { t: 'Ist eine Hotelrechnung (Dienstreise) – behalten', p: 'wk-uebernachtung' }] };
  if ((p === 'ha-handwerker' || p === 'ha-dienstleistung') && MARKT.test(norm(`${r.g} ${(r.ga || []).join(' ')}`))) return { art: 'pruefen',
    text: 'Einkauf im Bau- oder Gartenmarkt = Material. Nach § 35a zählen nur die Arbeitskosten eines Handwerkers laut Rechnung, nicht selbst gekauftes Material.',
    rat: 'Ausschließen.', klar: 'Baumarkt', aktionen: [AUS] };
  if (p === 'ha-nebenkosten') return { art: 'pruefen',
    text: 'Abschläge für Strom, Gas, Wasser, Heizung oder Müll sind selbst nicht absetzbar. Absetzbar sind nur Arbeitsanteile (Hausmeister, Treppenhausreinigung, Gartenpflege, Schornsteinfeger) aus der jährlichen Neben- oder Hausgeldabrechnung.',
    rat: 'Monatliche Abschläge → ausschließen. Die Jahresabrechnung (mit § 35a-Ausweis) direkt der Steuerberaterin geben.', aktionen: [AUS, { t: 'Ist eine Jahresabrechnung – behalten', p: 'ha-nebenkosten' }] };
  // Reiner Kindesunterhalt (ohne Hinweis auf Ehegatten-/Trennungsunterhalt) ist nie absetzbar
  if (p === 'sa-unterhalt' && r.ukat === 'Kindesunterhalt' && !/gesamt|ehegatt|trennung|ehefrau/.test(norm(r.z))) return { art: 'pruefen',
    text: 'Das ist Kindesunterhalt. Er ist steuerlich nicht absetzbar – Realsplitting (Anlage U) gilt nur für Unterhalt an den Ehegatten. Für die Kinder gibt es stattdessen Kindergeld bzw. Kinderfreibeträge.',
    rat: 'Als Kindesunterhalt dokumentieren (zählt nicht) oder ausschließen.', klar: 'Kindesunterhalt', aktionen: [{ t: 'Als Kindesunterhalt dokumentieren', p: 'doku-kindesunterhalt' }, AUS, { t: 'Enthält auch Ehegattenunterhalt – behalten und Anteil notieren', p: 'sa-unterhalt', notiz: true }] };
  if (p === 'sa-unterhalt' && (/kind|gesamt/.test(norm(r.z)) || r.ukat === 'Kindesunterhalt')) return { art: 'pruefen',
    text: 'Die Zahlung enthält Kindes- und Ehegattenunterhalt. Absetzbar (Realsplitting, Anlage U) ist nur der Unterhalt für den Ehegatten, Kindesunterhalt nicht.',
    rat: 'Behalten und in der Notiz den Ehegattenanteil angeben, z. B. „davon 1.360 € Ehegattenunterhalt“.', aktionen: [{ t: 'Behalten und Ehegattenanteil notieren', p: 'sa-unterhalt', notiz: true }, AUS] };
  // § 33a: nur ohne Kindergeld/Kinderfreibetrag – immer nachfragen
  if (p === 'agb-unterhalt') return { art: 'pruefen',
    text: 'Unterhalt nach § 33a ist nur absetzbar, wenn für die Person niemand Kindergeld oder Kinderfreibetrag bekommt. Für ein minderjähriges Kind nie; für ein volljähriges Kind gibt es Kindergeld, solange es in Ausbildung oder Studium ist (bis 25) – dann zählt der Unterhalt nicht.',
    rat: 'Kein Kindergeld für die Person → behalten und in der Notiz Name, Zeitraum und deren Einkünfte angeben. Sonst als Kindesunterhalt dokumentieren.',
    aktionen: [{ t: 'Kein Kindergeld für die Person – behalten', p: 'agb-unterhalt', notiz: true }, { t: 'Kindergeld besteht – als Kindesunterhalt dokumentieren', p: 'doku-kindesunterhalt' }, AUS] };
  if (p === 'wk-arbeitszimmer' && /immobilienscout|immowelt|wohnungsboerse/.test(t)) return { art: 'pruefen',
    text: 'Das ist Wohnungssuche, kein Arbeitszimmer. Kosten der Wohnungssuche sind nur absetzbar, wenn der Umzug beruflich veranlasst war (neue Stelle, Arbeitsweg deutlich kürzer) – dann als Umzugskosten. Privat veranlasst sind sie nicht absetzbar.',
    rat: 'Privater Umzug → ausschließen. Beruflicher Umzug → als Umzugskosten übernehmen.', aktionen: [AUS, { t: 'Beruflicher Umzug – als Umzugskosten übernehmen', p: 'wk-umzug' }] };
  if (p === 'sa-schulgeld') return { art: 'pruefen',
    text: 'Schulgeld ist nur für Privatschulen absetzbar (30 %, höchstens 5.000 €). Bei einer staatlichen Schule sind es meist Klassenfahrt, Kopiergeld oder Material – das ist nicht absetzbar.',
    rat: 'Staatliche Schule → ausschließen. Privatschule → behalten.', aktionen: [AUS, { t: 'Privatschule – als Schulgeld behalten', p: 'sa-schulgeld' }] };
  if (p === 'ki-betreuung' && /urlaub|reise|ferien(?!betreuung)/.test(t)) return { art: 'pruefen',
    text: 'Urlaubs- oder Reisekosten sind keine Kinderbetreuung und nicht absetzbar.', rat: 'Ausschließen.', klar: 'Urlaub', aktionen: [AUS] };
  if (p === 'vs-weitere' && /hausrat|glasvers|reise|rechtsschutz/.test(norm(`${r.ukat} ${r.z}`))) return { art: 'pruefen',
    text: 'Hausrat-, Glas-, Reise- und private Rechtsschutzversicherungen sind nicht absetzbar. Ausnahme: Berufsrechtsschutz (anteilig als Werbungskosten).',
    rat: 'Privat → ausschließen. Berufsrechtsschutz → dort übernehmen.', aktionen: [AUS, { t: 'Ist Berufsrechtsschutz – übernehmen', p: 'wk-rechtsschutz' }] };
  if (p === 'wk-arbeitsmittel' && r.c < -80000) return { art: 'pruefen',
    text: 'Über 952 € brutto wird über die Nutzungsdauer abgeschrieben (Computer und Software im Jahr des Kaufs komplett). Absetzbar ist es trotzdem, wenn es beruflich genutzt wird.',
    rat: 'Beruflich genutzt → behalten, die Steuerberaterin rechnet die Abschreibung. Privat → ausschließen.', aktionen: [{ t: 'Beruflich genutzt – behalten', p: 'wk-arbeitsmittel' }, AUS] };
  if (p === 'wk-telefon') return { art: 'info', text: 'Absetzbar ist nur der berufliche Anteil: ohne Nachweis pauschal 20 % der Rechnung, höchstens 20 € im Monat. Die Steuerberaterin rechnet den Anteil.', rat: '', aktionen: [] };
  if (p === 'wk-steuerberatung') return { art: 'info', text: 'Absetzbar ist nur der Anteil für die Einkünfte (z. B. Anlage N), der private Teil nicht. Die Steuerberaterin teilt die Rechnung auf.', rat: '', aktionen: [] };
  return null;
}

// ---------------------------------------------------------------- Zustand
let D = null, ctx = null;
let jahr = 0, filter = 'zu', abschnittF = '', offen = new Set(['wk', 'vorsorge', 'sonder', 'agb', 'haushalt', 'kinder']);
const detailOffen = new Set(), gruppeOffen = new Set();
const zuordnungCache = new Map();   // Jahr → (Schlüssel → Posten-ID | 'x') für steuerPosten(); leer nach jeder Änderung
let entscheidungen = {};          // Schlüssel → { p (Posten-ID) | x (ausgeschlossen), ok (bestätigt), n (Notiz) }; „regel:…“ → { p | x } für einen Empfänger
let geladen = false, umgestellt = false;   // umgestellt: frühere Schlüssel (laufende Nummer) sind schon übertragen
const KV = 'steuer-entscheidungen', KV_SCHLUESSEL = 'steuer-schluessel', MARKE = '#schluessel';   // 2 = Schlüssel mit Prüfsumme des Zwecks
// Letztes abgeschlossenes Steuerjahr: voll ist ein Jahr erst, wenn der Datenstand den 31.12. erreicht hat
const letztesVollesJahr = () => { const y = +D.bis.slice(0, 4); return D.bis.slice(5, 10) >= '12-31' ? y : y - 1; };

export async function steuerDaten(d) {
  D = d; zuordnungCache.clear();
  if (!geladen) { entscheidungen = (await kvLesen(KV)) || {}; umgestellt = (await kvLesen(KV_SCHLUESSEL)) === 2; geladen = true; }
  // stabile Schlüssel je Buchung: Datum|Konto|Betrag|Empfänger. Gibt es das mehrfach (z. B. zwei Unterhaltszahlungen am selben
  // Tag), kommt eine Prüfsumme des Verwendungszwecks dazu – nicht die Reihenfolge in der Datei, die sich mit jedem Export ändern kann
  const basis = new Map();
  for (const r of D.rows) {
    const k = `${r.d}|${D.konten[r.k].name}|${r.c}|${norm(r.g).slice(0, 24)}`;
    (basis.get(k) || basis.set(k, []).get(k)).push(r);
  }
  for (const [k, rs] of basis) {
    if (rs.length === 1) { rs[0].skey = k; delete rs[0].skeyAlt; continue; }
    const zaehler = new Map();
    rs.forEach((r, i) => {
      const z = `${k}|${zweckKey(r)}`, n = (zaehler.get(z) || 0) + 1;
      zaehler.set(z, n);
      r.skey = n > 1 ? `${z}|${n}` : z;
      r.skeyAlt = i ? `${k}|${i + 1}` : k;   // früherer Schlüssel (laufende Nummer)
    });
  }
  // nach der Reihenfolge nur beim ersten Start mit den neuen Schlüsseln umstellen – danach hieße „erste der Gruppe“ nur,
  // dass eine gleiche Zahlung dazukam; das klärt umbenennungUebertragen() (nur eindeutig)
  const erstmals = !umgestellt; umgestellt = true;
  const n = (erstmals ? schluesselUmstellen() : 0) + umbenennungUebertragen() + zahldienstRegelnAufloesen();
  if (n || erstmals) kvSchreiben(KV, entscheidungen).then(() => erstmals && kvSchreiben(KV_SCHLUESSEL, 2)).catch(() => {});
  zuordnungCache.clear();
  await nachgezogen('steuer');
}
bereich('steuer', { hole: () => (geladen ? entscheidungen : null),
  setze: (k, e) => { if (e == null) delete entscheidungen[k]; else entscheidungen[k] = JSON.parse(JSON.stringify(e)); },
  fertig: () => { zuordnungCache.clear(); kvSchreiben(KV, entscheidungen).catch(() => {}); } });
// Kurze Prüfsumme (FNV-1a) des Verwendungszwecks
function zweckKey(r) {
  const s = norm(r.z).replace(/\s+/g, ' ').trim();
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return `z:${(h >>> 0).toString(36)}`;
}
// Entscheidungen unter dem früheren Schlüssel (laufende Nummer bei gleichen Zahlungen) einmalig auf den neuen übertragen –
// auch nach dem Laden einer älteren Sicherung (ohne MARKE)
function schluesselUmstellen() {
  let n = 0;
  for (const r of D.rows) {
    if (!r.skeyAlt || !entscheidungen[r.skeyAlt]) continue;
    entscheidungen[r.skey] = entscheidungen[r.skeyAlt]; delete entscheidungen[r.skeyAlt]; n++;
  }
  return n;
}

// Finanzguru benennt Empfänger in neueren Exporten manchmal um (z. B. „Riedl, Uta Und Alexander“ → „Riedl Uta“). Deine
// Entscheidungen hängen am Namen – deshalb hier auf die neuen Namen übertragen, mit Hilfe der früheren Namen je Buchung
// (r.ga). Gibt es mehrere Kandidaten, gewinnt der mit den meisten gemeinsamen Wörtern; bei Gleichstand bleibt es offen.
const woerter = (s) => new Set(norm(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 3));
const aehnlich = (a, b) => { const B = woerter(b); let n = 0; for (const w of woerter(a)) if (B.has(w)) n++; return n; };
function besterKandidat(alt, kandidaten, name) {
  if (kandidaten.length === 1) return kandidaten[0];
  const punkte = kandidaten.map((x) => aehnlich(alt, name(x))), max = Math.max(...punkte);
  const beste = kandidaten.filter((_, i) => punkte[i] === max);
  if (max > 0 && beste.length === 1) return beste[0];
  // nicht zu unterscheiden (gleicher Tag, Betrag und heutiger Name): gleichwertig, also die erste
  return new Set(beste.map(name)).size === 1 ? beste[0] : null;
}
function umbenennungUebertragen() {
  const aktuell = new Set(D.rows.map((r) => r.skey)), frueher = new Map(), jetzt = new Map(), ohneKonto = new Map();
  const merken = (m, k, r) => (m.get(k) || m.set(k, []).get(k)).push(r);
  for (const r of D.rows) {
    merken(jetzt, `${r.d}|${D.konten[r.k].name}|${r.c}|${norm(r.g).slice(0, 24)}`, r);
    for (const a of r.ga || []) merken(frueher, `${r.d}|${D.konten[r.k].name}|${r.c}|${norm(a).slice(0, 24)}`, r);
    for (const a of [r.g, ...(r.ga || [])]) merken(ohneKonto, `${r.d}|${r.c}|${norm(a).slice(0, 24)}`, r);
  }
  const kontoNamen = new Set(D.konten.map((k) => k.name));
  // verwaiste Entscheidungen mit Prüfsumme je Grundschlüssel (für den Rückfall bei leicht geändertem Zweck)
  const verwaist = new Map();
  for (const k of Object.keys(entscheidungen)) {
    const t = k.split('|');
    if (!k.startsWith('regel:') && !aktuell.has(k) && t[4]?.startsWith('z:')) { const b = t.slice(0, 4).join('|'); verwaist.set(b, (verwaist.get(b) || 0) + 1); }
  }
  let n = 0;
  // einzelne Buchungen
  for (const [k, e] of Object.entries(entscheidungen)) {
    if (k.startsWith('regel:') || aktuell.has(k)) continue;
    const teile = k.split('|'), basis = teile.slice(0, 4).join('|'), altName = teile[3] || '';
    let kand = frueher.get(basis) || [], nurEindeutig = false;
    // gleicher Name, aber eine gleiche Zahlung am selben Tag kam dazu oder fiel weg (Schlüssel mit/ohne Prüfsumme)
    if (!kand.length) { kand = jetzt.get(basis) || []; nurEindeutig = true; }
    // Konto umbenannt (z. B. neuer Name nach einem Bankwechsel): über Datum, Betrag und Empfänger suchen – nur, wenn das Konto eindeutig ist
    if (!kand.length && !kontoNamen.has(teile[1])) {
      kand = [...new Set(ohneKonto.get(`${teile[0]}|${teile[2]}|${altName}`) || [])];
      if (new Set(kand.map((r) => r.k)).size > 1) kand = [];
    }
    kand = kand.filter((r) => !entscheidungen[r.skey]);
    // gleiche Zahlungen am selben Tag: nur die mit demselben Verwendungszweck; sonst nicht zu unterscheiden – lieber offen lassen
    if (teile[4]?.startsWith('z:')) {
      const gleich = kand.filter((r) => zweckKey(r) === teile[4]);
      // Zweck im neuen Export leicht geändert: nur, wenn genau eine dieser Zahlungen ohne Entscheidung übrig ist (und es nur
      // eine verwaiste Entscheidung dazu gibt). Ist die Gruppe auf eine Zahlung geschrumpft, fiel vielleicht gerade diese weg.
      kand = gleich.length ? gleich : kand.length === 1 && kand[0].skey.includes('|z:') && verwaist.get(basis) === 1 ? kand : [];
    } else if (nurEindeutig && kand.length > 1) continue;
    const r = kand.length ? besterKandidat(altName, kand, (x) => x.g) : null;
    if (!r) continue;
    entscheidungen[r.skey] = e; delete entscheidungen[k]; n++;
  }
  // Regeln für einen Empfänger
  const grpAktuell = new Map();
  for (const r of D.rows) if (!grpAktuell.has(grpName(r))) grpAktuell.set(grpName(r), r);
  const grpFrueher = new Map();   // früherer Name → heutige Empfänger
  for (const r of D.rows) for (const a of r.ga || []) {
    const ag = grpName({ g: a }), ng = grpName(r);
    if (ag !== ng && !grpAktuell.has(ag)) (grpFrueher.get(ag) || grpFrueher.set(ag, new Set()).get(ag)).add(ng);
  }
  for (const [k, e] of Object.entries(entscheidungen)) {
    const rt = regelTeile(k);
    if (!rt || grpAktuell.has(rt.name)) continue;
    const ziele = [...(grpFrueher.get(rt.name) || [])], ng = ziele.length ? besterKandidat(rt.name, ziele, (x) => x) : null;
    if (!ng) continue;
    // Variante (mit/ohne „prüfen“) bleibt erhalten; steht unter dem neuen Namen schon eine andere Regel, bleiben beide stehen
    const nk = `regel:${ng}|${rt.p}${rt.v}`, da = entscheidungen[nk];
    if (da && (!!da.x !== !!e.x || da.p !== e.p)) continue;
    entscheidungen[nk] = e; delete entscheidungen[k]; n++;
  }
  if (n) console.info(`Steuer: ${n} Entscheidungen auf umbenannte Empfänger übertragen`);
  return n;
}
// „regel:<Empfänger>|<Posten>“ bzw. „…|<Posten>|pruefen“ zerlegen – von hinten, denn der Empfängername kann selbst „|“ enthalten
function regelTeile(k) {
  if (!k.startsWith('regel:')) return null;
  let s = k.slice(6), v = '';
  if (s.endsWith('|pruefen')) { v = '|pruefen'; s = s.slice(0, -8); }
  const i = s.lastIndexOf('|');
  return i < 0 || !POSTEN_ID.has(s.slice(i + 1)) ? null : { name: s.slice(0, i), p: s.slice(i + 1), v };
}
// Regeln, die noch für einen Zahlungsdienst gespeichert sind (früher möglich): in Einzelentscheidungen für die heutigen Buchungen
// umwandeln, damit sie nicht auf künftige Käufe bei ganz anderen Händlern wirken
function zahldienstRegelnAufloesen() {
  let n = 0;
  for (const [k, e] of Object.entries(entscheidungen)) {
    const rt = regelTeile(k);
    if (!rt || !ZAHLDIENST.test(rt.name)) continue;
    for (const r of D.rows) {
      const a = automatisch(r), eb = entscheidungen[r.skey];
      if (!a || a.p !== rt.p || eigen(eb) || regelVariante(r, a.p) !== rt.v) continue;
      if (![r.g, ...(r.ga || [])].some((g) => grpName({ g }) === rt.name)) continue;
      entscheidungen[r.skey] = e.x ? { ...(eb || {}), x: 1 } : { ...(eb || {}), p: e.p, ok: 1 };
    }
    delete entscheidungen[k]; n++;
  }
  return n;
}
const speichern = () => { zuordnungCache.clear(); geaendert('steuer'); return kvSchreiben(KV, entscheidungen).catch(() => {}); };

// Konten der Kinder und die gemeinsamen Konten zählen nie mit (wie im übrigen Dashboard) – auch nicht, was dort zugeordnet ist
const fremd = (r) => r.art === 'Kinderkonto' || r.art === 'Gemeinschaftskonto' || !!(D.konten[r.k]?.kind || D.konten[r.k]?.gemeinsam);
// Automatische Einordnung einer Buchung (ohne deine Entscheidungen): { p, quelle: 'buhl'|'vorschlag', hinweis }
function automatisch(r) {
  if (r.art === 'Umbuchung' || r.art === 'Sparen' || fremd(r)) return null;
  let p = r.st ? BUHL[r.st] : null, quelle = 'buhl', grund = r.st ? `Steuerkategorie in WISO/Buhl: „${r.st}“` : '';
  if (!p) {
    quelle = 'vorschlag';
    p = FG_VORSCHLAG[r.ukat] || null;
    grund = p ? `Finanzguru-Kategorie „${r.ukat}“` : '';
    const t = text(r);
    if (!p) { const w = WORT_VORSCHLAG.find(([re]) => re.test(t)); if (w) { p = w[1]; grund = `Stichwort im Empfänger oder Verwendungszweck (${(t.match(w[0]) || [''])[0]})`; } }
    // Tierarzt, Tierbedarf: nicht absetzbar
    if (p === 'agb-krankheit' && (/tierarzt|tieraerzt|tierklinik|veterinaer/.test(t) || r.kat === 'Haustiere')) p = null;
    // Versicherungsbeiträge (z. B. Brillenversicherung „Nulltarif Fielmann“) sind keine Krankheitskosten
    if (p === 'agb-krankheit' && r.kat === 'Versicherungen') p = null;
    if (p && POSTEN_ID.get(p).abschnitt === 'einnahmen' && r.c < 0 && p !== 'ein-steuern') p = null;
  }
  return p ? { p, quelle, grund } : null;
}

// ---------------------------------------------------------------- Offizielle Unterlagen
// Bescheide des Finanzamts und Erklärungen der Steuerberaterin (privat in den Finanzdaten: steuer_offiziell).
// Sie entscheiden überall dort, wo du selbst noch nichts entschieden hast; deine Entscheidungen gehen immer vor.
const OFF = () => D?.j?.steuer_offiziell?.jahre || {};
const offiziell = (j) => OFF()[j] || null;
const offJahre = () => Object.keys(OFF()).map(Number).sort((a, b) => a - b);
const offName = (O) => O.kurz || `${O.art} ${O.jahr}`;
// „im Bescheid 2025“, „in den Bescheiden 2023–2025“ bzw. „… 2023, 2025“; sind es nicht nur Bescheide: „in den Unterlagen …“
function offJahreText(ys) {
  const lauf = ys.every((y, i) => !i || y === ys[i - 1] + 1);
  const jt = ys.length === 1 ? `${ys[0]}` : lauf ? `${ys[0]}–${ys.at(-1)}` : ys.join(', ');
  if (!ys.every((y) => OFF()[y]?.art === 'Bescheid')) return `in den Unterlagen ${jt}`;
  return ys.length === 1 ? `im Bescheid ${jt}` : `in den Bescheiden ${jt}`;
}
const gross1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// Passt ein Einzelposten der Unterlagen zur Buchung (Empfänger-Muster, nur am Wortanfang)? Ohne Betrag nur der Empfänger
// (auch frühere Namen) – der Verwendungszweck nennt oft andere Firmen (z. B. „Nulltarifversicherung Fielmann“ bei einer Versicherung)
function belegMuster(x, r) {
  if (!x.e) return false;
  const re = new RegExp(`(?:^|[^a-z0-9])(?:${x.e})`, 'i');
  return re.test(x.b == null ? norm(`${r.g} ${(r.ga || []).join(' ')}`) : text(r));
}
// angesetzter Einzelposten zu einer Buchung: gleicher Betrag (±1 Cent), passendes Datum (falls bekannt) und gleicher Posten oder Empfänger
function offBeleg(O, r, p) {
  const b = Math.abs(r.c), ab = POSTEN_ID.get(p)?.abschnitt;
  const empf = (x) => belegMuster(x, r);
  return (O.belege || []).find((x) => {
    if (x.p && x.p !== p) return false;
    if (x.a && x.a !== ab) return false;
    if (x.d && Math.abs(Date.parse(x.d) - Date.parse(r.d)) > 40 * 864e5) return false;
    if (x.b == null) return empf(x);
    const tol = Number.isInteger(x.b) ? 100 : 1;
    return Math.abs(Math.round(Math.abs(x.b) * 100) - b) <= tol && (!x.e || empf(x));
  });
}
// Was die Unterlagen zu einer Buchung sagen: { art: 'ja' | 'nein' | 'fehlt' | 'info' | 'vj-nein' | 'vj-ja', text }
function offEinordnung(r, p) {
  const O = offiziell(r.y);
  if (O) {
    const bl = offBeleg(O, r, p), ps = O.posten?.[p];
    if (bl) return { art: 'ja', text: `laut ${offName(O)} angesetzt${bl.t ? ` (${bl.t})` : ''}` };
    if (ps?.s === 'alle') return { art: 'ja', text: `laut ${offName(O)} angesetzt${ps.t ? `: ${ps.t}` : ''}` };
    if (ps?.s === 'nicht') return { art: 'nein', text: `laut ${offName(O)} nicht angesetzt${ps.t ? `: ${ps.t}` : ''}` };
    if (ps?.s === 'fehlt') return { art: 'fehlt', text: ps.t || `fehlt in der ${offName(O)}` };
    if (ps?.s === 'fertig') return { art: 'fertig', text: `${offName(O)}: ${ps.t}` };
    if (ps?.t) return { art: 'info', text: `${offName(O)}: ${ps.t}` };
    // Bescheid ergangen: welche Ausgabe dort nicht steht, wurde nicht angesetzt – zu entscheiden gibt es dann nichts mehr.
    // Einnahmen und Zahlungen ans Finanzamt stehen nicht als Einzelposten im Bescheid; sie bleiben zur Kontrolle.
    return O.art === 'Bescheid' && !NUR_INFO.has(POSTEN_ID.get(p)?.abschnitt) ? { art: 'nein', text: `laut ${offName(O)} nicht angesetzt` } : null;
  }
  // Jahre ohne Unterlagen: was in den Vorjahren nie bzw. immer angesetzt wurde
  const vj = offJahre().filter((y) => y < r.y);
  if (!vj.length) return null;
  // derselbe Empfänger wurde in einem Vorjahr als Einzelposten angesetzt – genannt werden nur die Jahre, in denen er vorkommt
  const passt = (x) => (!x.p || x.p === p) && belegMuster(x, r);
  const mitBeleg = vj.filter((y) => (OFF()[y].belege || []).some(passt));
  if (mitBeleg.length) {
    const frueher = OFF()[mitBeleg.at(-1)].belege.find(passt);
    return { art: 'vj-ja', text: `${gross1(offJahreText(mitBeleg))} angesetzt${frueher.t ? ` (${frueher.t})` : ''}` };
  }
  const st = vj.map((y) => OFF()[y].posten?.[p]).filter((x) => x?.s);
  if (!st.length || st.length < vj.length) return null;
  if (st.every((x) => x.s === 'nicht')) return { art: 'vj-nein', text: `${gross1(offJahreText(vj))} nicht angesetzt${st.at(-1).t ? `: ${st.at(-1).t}` : ''}` };
  if (st.every((x) => x.s === 'alle')) return { art: 'vj-ja', text: `${gross1(offJahreText(vj))} jedes Mal angesetzt${st.at(-1).t ? ` (${st.at(-1).t})` : ''}` };
  return null;
}

// Regeln: eine Entscheidung für alle Zahlungen an denselben Empfänger mit derselben automatischen Einordnung – in allen Jahren.
// Eigene Entscheidungen zu einzelnen Buchungen gehen immer vor.
const empfName = (r) => r.g || r.z || '–';
const grpName = (r) => norm(empfName(r)).replace(/\d{4,}/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
const regelVariante = (r, p) => (pruefung(r, p)?.art === 'pruefen' ? '|pruefen' : '');
const regelKey = (r, p) => `regel:${grpName(r)}|${p}${regelVariante(r, p)}`;
const eigen = (e) => !!(e && (e.x || e.ok || e.p));
// Zahlungsdienste und Marktplätze: hinter einem Namen stecken viele verschiedene Händler – dafür gibt es keine Regeln und keine
// Gruppen, jede Zahlung wird einzeln entschieden
const ZAHLDIENST = /^(paypal|klarna|ratepay|mollie|adyen|sumup|stripe|unzer|payone|computop|amazon|ebay|vinted)\b/;
const zahldienst = (r) => ZAHLDIENST.test(grpName(r));
// Regel für eine Buchung – auch eine Regel, die noch unter einem früheren Namen des Empfängers gespeichert ist
// (ältere Buchungen tragen oft noch den alten Namen, neuere den neuen). Nur die Variante, die zur Buchung passt.
function regelFuer(r, p) {
  if (zahldienst(r)) return null;
  const v = regelVariante(r, p), rg = entscheidungen[`regel:${grpName(r)}|${p}${v}`];
  if (rg) return rg;
  for (const a of r.ga || []) {
    const alt = entscheidungen[`regel:${grpName({ g: a })}|${p}${v}`];
    if (alt) return alt;
  }
  return null;
}

// Alle Buchungen eines Jahres mit Posten, Status und Hinweis
function einordnen(j) {
  const out = [];
  for (const r of D.rows) {
    if (r.y !== j || fremd(r)) continue;
    const e = entscheidungen[r.skey];
    const a = automatisch(r);
    if (!a && !e?.p) continue;
    const rg = !eigen(e) && a ? regelFuer(r, a.p) : null;
    const regelText = `Regel: alle Zahlungen an „${empfName(r)}“`;
    if (e?.x || rg?.x) { out.push({ r, p: e?.p || a?.p, status: 'ausgeschlossen', hinweis: '', notiz: e?.n || '', regel: !!rg, grund: rg ? `${regelText} ausschließen` : 'von dir ausgeschlossen' }); continue; }
    const p = e?.p || rg?.p || a.p;
    const of = !eigen(e) && !rg ? offEinordnung(r, p) : null;
    if (of?.art === 'ja') { out.push({ r, p, status: 'bestaetigt', hinweis: '', rat: '', aktionen: [], notiz: e?.n || '', quelle: 'offiziell', off: of.text, regel: false, grund: of.text }); continue; }
    if (of?.art === 'fertig') { out.push({ r, p, status: 'veranlagt', hinweis: '', rat: '', aktionen: [], notiz: e?.n || '', quelle: 'offiziell', off: of.text, regel: false, grund: of.text }); continue; }
    if (of?.art === 'nein') { out.push({ r, p, status: 'ausgeschlossen', hinweis: '', notiz: e?.n || '', regel: false, off: of.text, grund: of.text }); continue; }
    const pr = of?.art === 'fehlt'
      ? { art: 'pruefen', text: of.text, rat: 'Ist das absetzbar, der Steuerberaterin nachmelden – sonst ausschließen.', aktionen: [{ t: '✓ Absetzbar – nachmelden', p }, AUS] }
      : pruefung(r, p);
    let status = eigen(e) || rg ? 'bestaetigt' : a.quelle === 'buhl' ? 'uebernommen' : 'vorschlag';
    if (status !== 'bestaetigt' && pr?.art === 'pruefen') status = 'pruefen';
    // Einnahmen braucht niemand zu bestätigen – sie stehen nur zur Kontrolle da
    if ((status === 'uebernommen' || status === 'vorschlag') && POSTEN_ID.get(p).abschnitt === 'einnahmen') status = 'kontrolle';
    let hinweis = pr?.text || '', rat = pr?.rat || '', aktionen = status === 'bestaetigt' ? [] : pr?.aktionen || [];
    if (of && of.art !== 'fehlt' && status !== 'bestaetigt') hinweis = hinweis ? `${of.text}. ${hinweis}` : `${of.text}.`;
    if (status === 'vorschlag' && !hinweis) {
      hinweis = `In WISO/Buhl nicht markiert – vorgeschlagen wegen: ${a.grund}. ${POSTEN_ID.get(p).info}`;
      rat = 'Passt das, übernehmen. Sonst anderen Posten wählen oder ausschließen.';
      aktionen = [{ t: `✓ Als „${POSTEN_ID.get(p).name}“ übernehmen`, p }, { t: '✕ Nicht steuerlich relevant', p: 'x' }];
    }
    out.push({ r, p, status, hinweis, rat, aktionen, notiz: e?.n || '', quelle: a?.quelle || 'manuell', regel: !!rg, vj: of?.art?.startsWith('vj') ? of.text : '', offInfo: of?.art === 'info' ? of.text : '',
      // eindeutig nicht absetzbar (Sammelknopf „eindeutige Fälle“); getrennt davon: in den Vorjahren nie angesetzt (eigener Knopf)
      klar: status === 'pruefen' && pr?.klar ? pr.klar : '', vjNein: of?.art === 'vj-nein' && ZU.includes(status) && !(status === 'pruefen' && pr?.klar),
      grund: rg ? `${regelText} → ${POSTEN_ID.get(p).name}` : e?.p && e.p !== a?.p ? `von dir zugeordnet${a ? ` (automatisch wäre: ${POSTEN_ID.get(a.p).name})` : ''}` : a?.grund || 'von dir zugeordnet' });
  }
  return out;
}

// Summe eines Abschnitts (z. B. 'wk') in Cent, positiv – nur bestätigte/veranlagte Posten (offen = true: nur die noch offenen,
// also Vorschlag, prüfen, aus WISO/Buhl); Posten in ohne bleiben weg (Steuer-Prognose)
export function abschnittSumme(j, abschnitt, ohne = [], offen = false) {
  if (!D || !geladen) return 0;
  const fertig = (x) => x.status === 'bestaetigt' || x.status === 'veranlagt';
  const s = einordnen(j).filter((x) => x.status !== 'ausgeschlossen' && fertig(x) !== offen && POSTEN_ID.get(x.p)?.abschnitt === abschnitt && !ohne.includes(x.p)).reduce((t, x) => t + x.r.c, 0);
  return Math.max(0, abschnitt === 'einnahmen' ? s : -s);
}

// Für den Chat und zur Kontrolle: die Einordnung eines Jahres als einfache Liste – genau wie im Reiter Steuer (mit deinen
// Entscheidungen, Regeln und den offiziellen Unterlagen), nach Posten und Datum. null, solange die Entscheidungen noch laden.
export function steuerListe(j) {
  if (!D || !geladen) return null;
  const rang = (x) => POSTEN.indexOf(POSTEN_ID.get(x.p));
  return einordnen(j).sort((m, n) => rang(m) - rang(n) || (m.r.d < n.r.d ? -1 : 1)).map((x) => {
    const p = POSTEN_ID.get(x.p);
    return { skey: x.r.skey, d: x.r.d, k: D.konten[x.r.k].name, c: x.r.c, g: x.r.g, z: x.r.z, kat: x.r.kat, ukat: x.r.ukat, st: x.r.st, p: x.p,
      posten: p.name, abschnitt: ABSCHNITTE.find((a) => a.id === p.abschnitt).name, einnahme: p.abschnitt === 'einnahmen',
      status: x.status, statusText: STATUS[x.status][0], offen: ZU.includes(x.status), regel: x.regel, grund: x.grund, hinweis: berichtHinweis(x), notiz: x.notiz };
  });
}

// Gleicher Posten + gleicher Empfänger + gleicher Status = eine Gruppe (eine Entscheidung); Zahlungsdienste einzeln
const gKey = (x) => `${x.p}|${grpName(x.r)}|${x.status}${zahldienst(x.r) ? `|${x.r.skey}` : ''}`;
function gruppieren(xs) {
  const m = new Map();
  for (const x of xs) { const k = gKey(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); }
  return [...m.values()].sort((a, b) => Math.abs(b.reduce((t, x) => t + x.r.c, 0)) - Math.abs(a.reduce((t, x) => t + x.r.c, 0)));
}
// in der Reihenfolge der Anzeige: Posten für Posten, große Beträge zuerst
const arbeitsGruppen = (xs) => POSTEN.flatMap((p) => gruppieren(xs.filter((x) => x.p === p.id)));
const ZU = ['pruefen', 'vorschlag', 'uebernommen'];

// Entscheidung für mehrere Buchungen auf einmal. Buchungen mit automatischer Einordnung bekommen eine Regel für den
// Empfänger (gilt auch in anderen Jahren), alle übrigen eine Einzelentscheidung. wert: Posten-ID | 'x' | 'ok' (Posten behalten);
// ohneRegel: nur Einzelentscheidungen (z. B. wenn der Grund nur für dieses Jahr gilt)
function gruppeEntscheiden(keys, wert, mitNotiz, still, ohneRegel = false) {
  const xs = einordnen(jahr).filter((x) => keys.includes(x.r.skey));
  if (!xs.length) return [];
  let notiz = '';
  if (mitNotiz) { const t = prompt(`Notiz für ${xs.length > 1 ? `alle ${xs.length} Zahlungen` : 'diese Buchung'} (erscheint im PDF und in Excel):`, xs[0].notiz || ''); if (t) notiz = t.trim(); }
  const vorher = [], regeln = new Set();
  for (const x of xs) {
    const r = x.r, a = automatisch(r), e = entscheidungen[r.skey];
    const ziel = wert === 'ok' ? x.p : wert;
    if (a && !eigen(e) && xs.length > 1 && !ohneRegel && !zahldienst(r)) {
      const rk = regelKey(r, a.p);
      if (!regeln.has(rk)) { regeln.add(rk); vorher.push(vorherVon(rk)); entscheidungen[rk] = ziel === 'x' ? { x: 1 } : { p: ziel }; }
      if (notiz) { vorher.push(vorherVon(r.skey)); entscheidungen[r.skey] = { ...(e || {}), n: notiz }; }
    } else {
      vorher.push(vorherVon(r.skey));
      const n = { ...(e || {}) };
      if (ziel === 'x') n.x = 1; else { n.p = ziel; n.ok = 1; delete n.x; }
      if (notiz) n.n = notiz;
      entscheidungen[r.skey] = n;
    }
  }
  speichern();
  if (!still) {
    const ziel = wert === 'ok' ? xs[0].p : wert;
    const was = ziel === 'x' ? 'ausgeschlossen' : `bestätigt${wert !== 'ok' ? ` als „${POSTEN_ID.get(ziel).name}“` : ''}`;
    ctx.neuZeichnen();
    rueckgaengig(`${xs.length > 1 ? `${xs.length} Zahlungen an ` : ''}„${kurzName(xs[0].r)}“ ${was}${regeln.size ? ' – gilt auch in anderen Jahren' : ''}`, vorher);
  }
  return vorher;
}

const STATUS = {
  uebernommen: ['aus WISO/Buhl – noch bestätigen', 'st-buhl'], bestaetigt: ['✓ bestätigt', 'st-ok'], vorschlag: ['Vorschlag', 'st-vor'],
  pruefen: ['prüfen', 'st-pruef'], ausgeschlossen: ['ausgeschlossen', 'st-aus'], kontrolle: ['zur Kontrolle', 'st-aus'], veranlagt: ['laut Unterlagen erledigt', 'st-aus'],
};

// ---------------------------------------------------------------- Anzeige
// Gleiches Muster wie die übrigen Seiten: Antwortsatz, vier Kennzahlen, dann „Was du geltend machen kannst“ neben den
// offiziellen Unterlagen, darunter die Entscheidungen (Abschnitt → Posten → Empfänger).
// „Restaurant 46, Baumarkt 9“
const anzahlJeArt = (l) => { const m = new Map(); for (const a of l) m.set(a, (m.get(a) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1]).map(([a, n]) => `${a} ${n}`).join(', '); };
const kachel = (t, w, u, { cls = '', id = '', knopf = '' } = {}) => `<${id ? `button id="${id}"` : 'div'} class="s5-z${id ? ' klick' : ''}"><span class="s5-z-t">${t}</span><b class="s5-z-w ${cls}">${w}</b><span class="s5-z-u">${u}</span>${knopf}</${id ? 'button' : 'div'}>`;
export function steuerZeigen(el, c) {
  ctx = c;
  const jahre = [...new Set(D.rows.map((r) => r.y))].sort((a, b) => b - a).slice(0, 8);
  // Steuerjahr: das gewählte Jahr, solange es abgeschlossen ist – sonst das letzte volle Jahr (das laufende per Knopf)
  const vollesJahr = letztesVollesJahr(), ej = ctx.einJahr();
  if (!jahr) jahr = ej && ej <= vollesJahr ? ej : Math.min(jahre[0], vollesJahr);
  // Sprung aus einer anderen Seite (z. B. Überblick Einkommen › Steuer-Prognose): dieses Jahr einmal öffnen
  if (/^\d{4}$/.test(ctx.S?.sjahr || '') && jahre.includes(+ctx.S.sjahr)) { jahr = +ctx.S.sjahr; ctx.S.sjahr = ''; }
  const alle = einordnen(jahr);
  const istFertig = (x) => x.status === 'bestaetigt' || x.status === 'ausgeschlossen' || x.status === 'veranlagt';
  const wirksam = alle.filter((x) => x.status !== 'ausgeschlossen');
  const summe = (liste) => liste.reduce((t, x) => t + x.r.c, 0);
  const zu = alle.filter((x) => ZU.includes(x.status)), zuGruppen = arbeitsGruppen(zu).length;
  const fertigG = arbeitsGruppen(alle.filter(istFertig)).length, gesamtG = zuGruppen + fertigG;
  const klar = alle.filter((x) => x.klar), vjNein = alle.filter((x) => x.vjNein);
  const imAbschnitt = (x) => !abschnittF || POSTEN_ID.get(x.p).abschnitt === abschnittF;
  const sichtbar = alle.filter((x) => imAbschnitt(x) && (filter === 'alle' || (filter === 'zu' ? ZU.includes(x.status) : istFertig(x))));
  const O = offiziell(jahr), erg = O?.ergebnis || {};
  // was auf Kinder- oder Gemeinschaftskonten zugeordnet ist, zählt nicht – nur als Hinweis
  const fremdZu = D.rows.filter((r) => r.y === jahr && fremd(r) && entscheidungen[r.skey]?.p && !entscheidungen[r.skey].x).length;

  // Was du geltend machen kannst: je Abschnitt ein Balken, bei den Werbungskosten mit dem Pauschbetrag als Marke
  const abs = ABSCHNITTE.filter((a) => !NUR_INFO.has(a.id)).map((a) => {
    const xs = wirksam.filter((x) => POSTEN_ID.get(x.p).abschnitt === a.id);
    return { a, xs, betrag: -summe(xs), offen: arbeitsGruppen(xs.filter((x) => ZU.includes(x.status))).length };
  }).filter((x) => x.xs.length);
  const geltend = abs.reduce((t, x) => t + Math.max(0, x.betrag), 0);

  // Antwort in einem Satz
  const anteil = gesamtG ? fertigG / gesamtG : 1;
  let satz = `${jahr}: ${zuGruppen ? `<b>${zuGruppen}</b> ${zuGruppen === 1 ? 'Entscheidung ist' : 'Entscheidungen sind'} noch offen` : '<b>alles entschieden</b>'}`;
  satz += erg.est != null ? ` – laut ${esc(offName(O))} beträgt die Einkommensteuer <b>${EUR0.format(erg.est)}</b>${erg.erstattung != null ? `, ${erg.erstattung >= 0 ? 'Erstattung' : 'Nachzahlung'} <b class="${erg.erstattung >= 0 ? 'pos' : 'neg'}">${EUR0.format(Math.abs(erg.erstattung))}</b>` : ''}.`
    : `. Laut Kontoauszügen kommen <b>${eur0(geltend)}</b> an absetzbaren Ausgaben in Frage.`;
  satz += ' <span class="muted">Orientierung, keine Steuerberatung.</span>';

  const zahlen = [
    kachel('Offene Entscheidungen', zuGruppen ? String(zuGruppen) : '0', zuGruppen ? 'Jetzt durchgehen → eine nach der anderen (Enter = ja, X = nein)' : 'alles entschieden', { cls: zuGruppen ? 'neg' : 'pos', id: zuGruppen ? 'st-pruefen' : '' }),
    kachel('Erledigt', `${Math.round(anteil * 100)} %`, `${fertigG} von ${gesamtG} · gleicher Empfänger = eine Entscheidung, gilt für alle Jahre`, { cls: anteil >= 1 ? 'pos' : '' }),
    erg.erstattung != null ? kachel(erg.erstattung >= 0 ? 'Erstattung' : 'Nachzahlung', EUR0.format(Math.abs(erg.erstattung)), `laut ${esc(offName(O))}${erg.est != null ? ` · Steuer ${EUR0.format(erg.est)}` : ''}`, { cls: erg.erstattung >= 0 ? 'pos' : 'neg' })
      : kachel('Absetzbar laut Konten', eur0(geltend), O ? `laut ${esc(offName(O))} siehe rechts` : 'Summe der Abschnitte unten · noch ohne Bescheid'),
    `<div class="s5-z"><span class="s5-z-t">Für die Steuerberaterin</span><div class="st-export-k"><button class="btn sm${zu.length ? '' : ' primary'}" id="st-pdf">PDF</button><button class="btn sm" id="st-xlsx">Excel</button></div>
      <span class="s5-z-u"><button class="link klein" id="st-sichern" title="Deine Entscheidungen als Datei sichern">Sicherung speichern</button> · <button class="link klein" id="st-laden" title="Gesicherte Entscheidungen laden">laden</button></span></div>`,
  ].join('');

  let geltendHtml = '<div class="leer klein">Keine steuerlich relevanten Ausgaben in diesem Jahr.</div>';
  if (abs.length) {
    const offB = (id) => (O?.abschnitte?.[id]?.b != null ? Math.round(O.abschnitte[id].b * 100) : null);
    const maxB = Math.max(1, ...abs.map((x) => Math.max(x.betrag, offB(x.a.id) || 0)), abs.some((x) => x.a.id === 'wk') ? pausch(jahr) : 0);
    const w = (v) => (Math.max(0, v) / maxB) * 100;
    geltendHtml = abs.map((x) => `<button class="st-ab${abschnittF === x.a.id ? ' an' : ''}" data-sabf="${abschnittF === x.a.id ? '' : x.a.id}">
        <span class="st-ab-n">${esc(x.a.name)}${x.offen ? ` <span class="st-offen">${x.offen} offen</span>` : ''}</span>
        <span class="st-ab-balken"><i style="width:${w(x.betrag)}%"></i>${x.a.id === 'wk' ? `<b class="st-pausch" style="left:${w(pausch(jahr))}%" title="Arbeitnehmer-Pauschbetrag ${eur(pausch(jahr))}"></b>` : ''}${offB(x.a.id) != null ? `<b class="st-offmarke" style="left:${w(offB(x.a.id))}%" title="laut ${esc(offName(O))}: ${eur(offB(x.a.id))}"></b>` : ''}</span>
        <span class="st-ab-b">${eur0(x.betrag)}</span>
        <span class="st-ab-w">${offB(x.a.id) != null ? `<span class="st-offiz">laut ${esc(offName(O))}: ${eur0(offB(x.a.id))}${O.abschnitte[x.a.id].t ? ` – ${esc(O.abschnitte[x.a.id].t)}` : ''}</span>` : wirkung(x)}</span></button>`).join('');
  }

  // Für freie Fläche: dieselben Bereiche im Vergleich der Jahre und die größten Einzelposten (nur, wenn Platz ist)
  const vjahre = jahre.filter((y) => y <= jahr).slice(0, 4).reverse();
  const jeJahr = new Map(vjahre.map((y) => [y, y === jahr ? wirksam : einordnen(y).filter((x) => x.status !== 'ausgeschlossen')]));
  const absBetrag = (y, id) => -summe(jeJahr.get(y).filter((x) => POSTEN_ID.get(x.p).abschnitt === id));
  const vergleich = vjahre.length > 1 ? `<div class="s5-teil fuell-aus" data-fuell="1"><h3>Im Vergleich der Jahre</h3>
    <div class="t3-rahmen"><table class="t3 t3-eng st5-vgl"><thead><tr><th>laut Kontoauszügen</th>${vjahre.map((y) => `<th class="r${y === jahr ? ' an' : ''}"><button class="link" data-sjahr="${y}">${y}</button></th>`).join('')}</tr></thead><tbody>
    ${ABSCHNITTE.filter((a) => !NUR_INFO.has(a.id) && vjahre.some((y) => absBetrag(y, a.id))).map((a) => `<tr><td>${esc(a.name)}</td>${vjahre.map((y) => `<td class="r${y === jahr ? ' an' : ''}">${absBetrag(y, a.id) ? eur0(absBetrag(y, a.id)) : '<span class="muted">–</span>'}</td>`).join('')}</tr>`).join('')}
    <tr class="st5-erg"><td>Erstattung (+) / Nachzahlung (−) laut Unterlagen</td>${vjahre.map((y) => { const e = offiziell(y)?.ergebnis?.erstattung; return `<td class="r${y === jahr ? ' an' : ''}">${e == null ? '<span class="muted">–</span>' : `<b class="${e >= 0 ? 'pos' : 'neg'}">${e >= 0 ? '+' : '−'}${EUR0.format(Math.abs(e))}</b>`}</td>`; }).join('')}</tr>
    </tbody></table></div></div>` : '';
  const gross = wirksam.filter((x) => !NUR_INFO.has(POSTEN_ID.get(x.p).abschnitt) && x.r.c < 0).sort((a, b) => a.r.c - b.r.c).slice(0, 5);
  const groesste = gross.length ? `<div class="s5-teil fuell-aus" data-fuell="2"><h3>Größte Einzelposten ${jahr}</h3><div class="nt">${gross.map((x, i) => `<div class="nt-z st5-gz${i ? ' fuell-aus' : ''}"${i ? ` data-fuell="${2 + i}" data-stopp` : ''}><span class="nt-n">${dde(x.r.d).slice(0, 6)} ${esc(x.r.g || x.r.z || '–')} <small>${esc(POSTEN_ID.get(x.p).name)}</small></span><b>${eur0(-x.r.c)}</b></div>`).join('')}</div></div>` : '';

  const knopf = (v, t) => `<button data-sfilter="${v}" class="${filter === v ? 'an' : ''}">${t}</button>`;
  const aName = abschnittF && ABSCHNITTE.find((x) => x.id === abschnittF)?.name;
  const leiste = `<div class="st-leiste"><div class="seg st-filter">${knopf('zu', `Offen (${zuGruppen})`)}${knopf('erledigt', `Erledigt (${fertigG})`)}${knopf('alle', 'Alle')}</div>
    ${aName ? `<button class="chip" data-sabf="">nur ${esc(aName)}<span class="x">×</span></button>` : ''}
    ${klar.length ? `<button class="btn sm" id="st-klar" title="Schließt aus, was eindeutig nicht absetzbar ist (${esc(anzahlJeArt(klar.map((x) => x.klar)))}): Restaurants und Imbisse unter „Übernachtungen“, Einkäufe im Bau- oder Gartenmarkt unter „Handwerker“, Urlaub unter „Kinderbetreuung“, reiner Kindesunterhalt unter „Unterhalt“. Gilt auch in anderen Jahren. Mit Rückgängig.">${klar.length} eindeutige Fälle ausschließen</button>` : ''}
    ${vjNein.length ? `<button class="btn sm" id="st-vjnein" title="Posten, die ${esc(offJahreText(offJahre().filter((y) => y < jahr)))} nie angesetzt wurden (${esc(anzahlJeArt(vjNein.map((x) => POSTEN_ID.get(x.p).name)))}). Vorher prüfen, ob sich etwas geändert hat – z. B. neuer Arbeitgeber, berufliche Reisen oder Umzug. Gilt nur für ${jahr}. Mit Rückgängig.">${vjNein.length} wie in den Vorjahren nicht ansetzen</button>` : ''}</div>`;

  let h = `<div class="s5 st5">
    <div class="s5-kopf"><div class="s5-kopf-t"><h1>Steuer</h1><p class="s5-satz">${satz}</p></div>
      <div class="s5-kopf-r"><div class="seg st-jahre">${jahre.map((y) => `<button data-sjahr="${y}" class="${y === jahr ? 'an' : ''}">${y}</button>`).join('')}</div></div></div>
    <div class="s5-zahlen">${zahlen}</div>
    <div class="s5-raster st5-oben">
      <section class="card s5-karte s5-b2"><div class="s5-kt"><div class="s5-kt-t"><h2>Was du ${jahr} geltend machen kannst</h2>
        <p class="s5-erkl">laut Kontoauszügen, Offenes mitgezählt${O ? ' · Marke = Betrag laut Unterlagen' : ''} · Strich bei den Werbungskosten = Pauschbetrag · anklicken: nur diesen Bereich zeigen</p></div></div>
        <div class="st-geltend5">${geltendHtml}</div>${vergleich}${groesste}</section>
      ${offKarte(jahr)}
    </div>
    <section class="card s5-karte st5-liste" id="st-entscheidungen"><div class="s5-kt"><div class="s5-kt-t"><h2>Entscheidungen</h2>
      <p class="s5-erkl">nach Abschnitt und Posten · Zahlungen an denselben Empfänger sind eine Zeile · ✓ Ja = absetzbar, ✕ Nein = nicht relevant · Zeile anklicken: Einzelheiten${fremdZu ? ` · ${fremdZu} ${fremdZu === 1 ? 'Zuordnung' : 'Zuordnungen'} auf Kinder- oder Gemeinschaftskonten ${fremdZu === 1 ? 'zählt' : 'zählen'} nicht mit` : ''}</p></div></div>
      ${leiste}`;

  if (!sichtbar.length) {
    const fertig = filter === 'zu' && wirksam.length;
    h += `<div class="leer">${fertig ? `Alles entschieden${aName ? ` in „${esc(aName)}“` : ''}. Jetzt „PDF“ oder „Excel“ für die Steuerberaterin erstellen.` : 'Keine Buchungen in dieser Auswahl.'}</div></section></div>`;
    el.innerHTML = h;
    freiFuellen(el);
    return binden(el);
  }

  // Liste: Abschnitt → Posten → Buchungen
  h += '<div class="st-liste">';
  for (const a of ABSCHNITTE) {
    const xs = sichtbar.filter((x) => POSTEN_ID.get(x.p).abschnitt === a.id);
    if (!xs.length) continue;
    const auf = offen.has(a.id) || filter !== 'alle' || !!abschnittF;
    const s = summe(xs.filter((x) => x.status !== 'ausgeschlossen'));
    h += `<div class="st-abschnitt${auf ? ' offen' : ''}"><button class="st-abschnitt-kopf" data-sauf="${a.id}">
        <svg class="pfeil" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
        <span class="name">${esc(a.name)} <small class="muted">${esc(a.form)}</small></span><span class="betrag">${eurN(a.id === 'einnahmen' ? s : 0 - s)}</span></button>`;
    if (auf) {
      h += `<div class="st-info klein">${esc(a.info(jahr))}</div>`;
      for (const p of POSTEN.filter((q) => q.abschnitt === a.id)) {
        const ps = xs.filter((x) => x.p === p.id).sort((m, n) => (m.r.d < n.r.d ? -1 : 1));
        if (!ps.length) continue;
        const psum = summe(ps.filter((x) => x.status !== 'ausgeschlossen'));
        const offenP = ps.filter((x) => ['vorschlag', 'uebernommen'].includes(x.status)).length;
        const gr = gruppieren(ps);
        h += `<div class="st-posten"><div class="st-posten-kopf"><b>${esc(p.name)}</b><span class="muted klein">${ps.length} Buchungen${gr.length < ps.length ? ` · ${gr.length} Empfänger` : ''}</span>
          ${offenP ? `<button class="link klein" data-salle="${p.id}">alle ${offenP} bestätigen</button>` : ''}<span class="betrag">${eurN(a.id === 'einnahmen' ? psum : 0 - psum)}</span></div>`;
        for (const g of gr) {
          if (g.length === 1) { h += zeileHtml(g[0]); continue; }
          const auf2 = gruppeOffen.has(gKey(g[0]));
          h += gruppeHtml(g, auf2);
          if (auf2) h += `<div class="st-gruppe-einzeln">${g.map(zeileHtml).join('')}</div>`;
        }
        h += '</div>';
      }
    }
    h += '</div>';
  }
  h += '</div></section></div>';
  el.innerHTML = h;
  freiFuellen(el);
  binden(el);
}
// Freie Fläche nutzen (wie in app.js): [data-fuell] der Reihe nach zeigen, solange der Kasten nicht höher wird
function freiFuellen(root) {
  const karten = new Set([...root.querySelectorAll('[data-fuell]')].map((e) => e.closest('.s5-karte')).filter(Boolean));
  for (const k of karten) {
    let reiheVoll = false;
    for (const el of [...k.querySelectorAll('[data-fuell]')].sort((a, b) => a.dataset.fuell - b.dataset.fuell)) {
      if (reiheVoll && 'stopp' in el.dataset) continue;
      if (el.parentElement.closest('.fuell-aus')) { el.classList.add('fuell-aus'); continue; }   // liegt in einem Zusatz, der nicht passt
      const vorher = k.getBoundingClientRect().height;
      el.classList.remove('fuell-aus');
      if (k.getBoundingClientRect().height > vorher + 0.5) { el.classList.add('fuell-aus'); if ('stopp' in el.dataset) reiheVoll = true; }
    }
  }
}

// Offizielle Unterlagen eines Jahres als Karte: Eckdaten, Zahlen und Hinweise; ohne Unterlagen: was die Vorjahre lehren
function offKarte(j) {
  const O = offiziell(j);
  const zahl = (b) => (b == null ? '–' : EUR0.format(b));
  if (!O) {
    const vj = offJahre().filter((y) => y < j);
    const L = D?.j?.steuer_offiziell?.kuenftig || [];
    // Steuer-Prognose (steuerprognose.js) statt der Liste – sie bringt „Was die Vorjahre bedeuten“ selbst mit
    const p = ctx?.prognose?.(j);
    if (p) return p;
    if (!vj.length || !L.length) return `<section class="card s5-karte"><div class="s5-kt"><div class="s5-kt-t"><h2>Unterlagen</h2><p class="s5-erkl">Für ${j} liegen noch keine Bescheide oder Erklärungen vor.</p></div></div></section>`;
    return `<section class="card s5-karte"><div class="s5-kt"><div class="s5-kt-t"><h2>Was die Vorjahre für ${j} bedeuten</h2><p class="s5-erkl">nach ${offJahreText(vj).replace(/^im /, 'dem ').replace(/^in /, '')}</p></div></div>
      <ul class="st-off-l">${L.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></section>`;
  }
  const f = O.ergebnis || {};
  const eck = [
    f.est != null ? `<div><span>Einkommensteuer</span><b>${zahl(f.est)}</b></div>` : '',
    f.erstattung != null ? `<div><span>${f.erstattung >= 0 ? 'Erstattung' : 'Nachzahlung'}</span><b class="${f.erstattung >= 0 ? 'pos' : 'neg'}">${zahl(Math.abs(f.erstattung))}</b></div>` : '',
    f.zve != null ? `<div><span>zu versteuern</span><b>${zahl(f.zve)}</b></div>` : '',
    O.veranlagung ? `<div><span>Veranlagung</span><b class="klein-b">${esc(O.veranlagung)}</b></div>` : '',
  ].join('');
  return `<section class="card s5-karte st5-off"><div class="s5-kt"><div class="s5-kt-t"><h2>${esc(O.titel || offName(O))}</h2><p class="s5-erkl">${esc(O.untertitel || '')}</p></div></div>
    <div class="kd-stats st5-eck">${eck}</div>
    ${O.hinweise?.length ? `<div class="st5-h"><b>Was daraus folgt</b><ul class="st-off-l">${O.hinweise.slice(0, 4).map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}
    ${O.zahlen?.length || (O.hinweise?.length || 0) > 4 ? `<details class="st5-mehr"><summary>Alle Zahlen und Hinweise</summary>
      ${O.zahlen?.length ? `<table class="st-off-t">${O.zahlen.map((z) => `<tr class="${z.sum ? 'sum' : ''}"><td>${esc(z.t)}</td><td class="r">${zahl(z.b)}</td><td class="muted">${esc(z.h || '')}</td></tr>`).join('')}</table>` : ''}
      ${(O.hinweise?.length || 0) > 4 ? `<ul class="st-off-l">${O.hinweise.slice(4).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}</details>` : ''}
    <p class="s5-erkl">Quelle: ${esc(O.quelle || '')}. Buchungen, die zu den Unterlagen passen, sind automatisch entschieden – deine eigenen Entscheidungen gehen immer vor.</p>
  </section>`;
}

function zeileHtml(x) {
  const zweck = x.r.g ? x.r.z : '';
  return `<div class="st-zeile st-${x.status}${x.status === 'ausgeschlossen' ? ' aus' : ''}" data-skey="${esc(x.r.skey)}">
    <div class="st-datum">${dde(x.r.d)}</div>
    <div class="st-text" data-sdetail title="Klicken für alle Details"><div class="titel">${esc(x.r.g || x.r.z || '–')}</div><div class="unter">${esc(zweck)}${zweck ? ' · ' : ''}${esc(D.konten[x.r.k].name)}</div>
      ${hinweisKurz(x)}${x.notiz ? `<div class="st-notiz">Notiz: ${esc(x.notiz)}</div>` : ''}</div>
    <div class="st-betrag ${x.r.c > 0 ? 'pos' : x.r.c < 0 ? 'neg' : ''}">${eur(x.r.c)}</div>
    <div class="st-knoepfe">${knoepfe(x, 1, false)}</div>
    ${detailOffen.has(x.r.skey) ? `<div class="st-detail">${detailHtml(x)}</div>` : ''}</div>`;
}

const jeBetrag = (g) => { const b = [...new Set(g.map((y) => y.r.c))]; return b.length === 1 ? `je ${eurN(b[0])}` : `${b.length} verschiedene Beträge`; };

// Eine Zeile für mehrere Zahlungen an denselben Empfänger
function gruppeHtml(g, auf) {
  const x = g[0], s = g.reduce((t, y) => t + y.r.c, 0);
  return `<div class="st-zeile st-gruppe st-${x.status}${x.status === 'ausgeschlossen' ? ' aus' : ''}" data-sgruppe="${esc(gKey(x))}">
    <div class="st-datum"><span class="st-anzahl">${g.length}×</span></div>
    <div class="st-text" data-sgauf title="Klicken, um die einzelnen Zahlungen zu sehen"><div class="titel">${esc(empfName(x.r))} <span class="st-auf">${auf ? 'zuklappen ▴' : 'einzeln ▾'}</span></div>
      <div class="unter">${g.length} Zahlungen · ${dde(g[0].r.d)} – ${dde(g.at(-1).r.d)} · ${jeBetrag(g)}</div>
      ${hinweisKurz(x)}</div>
    <div class="st-betrag ${s > 0 ? 'pos' : s < 0 ? 'neg' : ''}">${eur(s)}</div>
    <div class="st-knoepfe">${knoepfe(x, g.length, true)}</div></div>`;
}

// Eine Zeile Hinweis: wohin es gehört und warum (die ausführliche Einschätzung unter „Warum?“ bzw. in den Details)
function hinweisKurz(x) {
  const k = hinweisKurz1(x);
  return x.offInfo ? `${k}<div class="st-kurz"><span class="st-offiz">${esc(x.offInfo)}</span></div>` : k;
}
function hinweisKurz1(x) {
  const p = POSTEN_ID.get(x.p);
  const regel = x.regel ? ' <span class="muted">· gilt für alle Jahre</span>' : '';
  if (x.status === 'pruefen') return `<div class="st-kurz pruef"><b>Bitte prüfen:</b> ${esc(x.rat || x.hinweis)}${x.rat && x.hinweis ? `<details class="st-warum"><summary>Warum?</summary>${esc(x.hinweis)}</details>` : ''}</div>`;
  if (x.off && x.status === 'bestaetigt') return `<div class="st-kurz ok">✓ ${esc(p.name)} <span class="st-offiz">${esc(x.off)}</span></div>`;
  if (x.status === 'veranlagt') return `<div class="st-kurz muted">≈ <span class="st-offiz">${esc(x.off)}</span></div>`;
  if (x.off && x.status === 'ausgeschlossen') return `<div class="st-kurz muted">✕ <span class="st-offiz">${esc(x.off)}</span></div>`;
  if (x.vj) return `<div class="st-kurz">${x.status === 'pruefen' ? '<b>Bitte prüfen:</b> ' : ''}${esc(POSTEN_ID.get(x.p).name)} <span class="st-offiz">${esc(x.vj)}</span></div>`;
  if (x.status === 'vorschlag') return `<div class="st-kurz">Vorschlag: <b>${esc(p.name)}</b> <span class="muted">– ${esc(x.grund)}</span></div>`;
  if (x.status === 'uebernommen') return `<div class="st-kurz">Aus WISO/Buhl: <b>${esc(p.name)}</b></div>`;
  if (x.status === 'bestaetigt') return `<div class="st-kurz ok">✓ ${esc(p.name)}${regel}</div>`;
  if (x.status === 'ausgeschlossen') return `<div class="st-kurz muted">✕ nicht absetzbar${regel}</div>`;
  if (x.status === 'kontrolle') return `<div class="st-kurz muted">${esc(p.name)} – nur zur Kontrolle</div>`;
  return '';
}

// Knöpfe: Ja / Nein – bei „prüfen“ die passenden Antworten; Posten ändern und Notiz unter „⋯“. g: für eine ganze Gruppe
const kurzAktion = (a) => (a.p === 'x' ? '✕ Nein, nicht absetzbar' : `✓ ${a.t.replace(/^✓\s*/, '').replace(/\s+–\s+.*$/, '')}`);
function knoepfe(x, n, g) {
  const v = g ? 'g' : 's', alle = n > 1 ? ` – alle ${n}` : '';
  let h = '';
  if (ZU.includes(x.status) && x.status === 'pruefen' && x.aktionen?.length) {
    h += x.aktionen.map((a) => `<button class="btn sm ${a.p === 'x' ? 'st-nein' : 'st-ja'}" data-${v}aktion="${a.p}"${a.notiz ? ' data-snotizfrage="1"' : ''} title="${esc(a.t)}${alle}">${esc(kurzAktion(a))}</button>`).join('');
  } else if (ZU.includes(x.status)) {
    h += `<button class="btn sm st-ja" data-${v}ok title="Ja, absetzbar als „${esc(POSTEN_ID.get(x.p).name)}“${alle}">✓ Ja</button><button class="btn sm st-nein" data-${v}x title="Nicht steuerlich relevant${alle}">✕ Nein</button>`;
  } else if (x.status === 'ausgeschlossen') {
    h += `<button class="link klein" data-${v}x title="Wieder als steuerlich relevant aufnehmen${alle}">wieder aufnehmen</button>`;
  }
  return h + `<details class="st-mehr"><summary title="Steuerposten ändern, Notiz">⋯</summary><div class="st-mehr-box">
    <label class="klein">Steuerposten${n > 1 ? ` für alle ${n}` : ''}<select data-${v}posten>${postenOptionen(x.status === 'ausgeschlossen' ? 'x' : x.p)}</select></label>
    <button class="btn sm" data-${v}notiz>✎ Notiz${n > 1 ? ' für alle' : ''}</button></div></details>`;
}

// Was der Betrag eines Abschnitts steuerlich bewirkt – in einem Satz
function wirkung(x) {
  const v = x.betrag;
  if (x.a.id === 'wk') { const d = v - pausch(jahr); return d > 0 ? `<span class="pos">${eur0(d)} über dem Pauschbetrag – das zählt</span>` : `unter dem Pauschbetrag von ${eur0(pausch(jahr))} – bringt nichts zusätzlich`; }
  if (x.a.id === 'haushalt') return `bis ≈ ${eur0(Math.min(v * 0.2, 520000))} weniger Steuer, wenn alles Arbeitskosten sind (20 %)`;
  if (x.a.id === 'vorsorge') return 'begrenzt abziehbar – oft schon durch die Krankenversicherung ausgeschöpft';
  if (x.a.id === 'sonder') return 'Ehegattenunterhalt bis 13.805 €, nur mit Zustimmung (Anlage U)';
  if (x.a.id === 'agb') return 'zählt erst über der zumutbaren Belastung (≈ 1–7 % der Einkünfte)';
  if (x.a.id === 'kinder') return jahr >= 2025 ? '80 % absetzbar, höchstens 4.800 € je Kind' : 'zwei Drittel absetzbar, höchstens 4.000 € je Kind';
  return '';
}

// Für die Übersicht: offene Entscheidungen im letzten vollen Steuerjahr (null, solange die Entscheidungen noch laden)
export function steuerStand() {
  if (!D || !geladen) return null;
  const j = letztesVollesJahr();
  return { jahr: j, offen: arbeitsGruppen(einordnen(j).filter((x) => ZU.includes(x.status))).length };
}

// Auswahlliste der Posten (auch für die Buchungsdetails im Dashboard)
export function postenOptionen(aktuell, mitLeer = false) {
  let h = mitLeer ? `<option value="">– nicht zugeordnet –</option>` : '';
  for (const a of ABSCHNITTE) {
    h += `<optgroup label="${esc(a.name)}">${POSTEN.filter((p) => p.abschnitt === a.id).map((p) => `<option value="${p.id}"${p.id === aktuell ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</optgroup>`;
  }
  return h + `<option value="x"${aktuell === 'x' ? ' selected' : ''}>✕ nicht steuerlich relevant</option>`;
}

// aktuelle Zuordnung einer Buchung (für die Buchungsdetails) – genau wie im Reiter Steuer, also auch mit den offiziellen
// Unterlagen: Posten-ID, 'x' (ausgeschlossen) oder '' (nicht steuerlich). Je Jahr einmal berechnet, bis sich etwas ändert.
// Auf Kinder- und Gemeinschaftskonten nur die eigene Entscheidung (sie zählt im Reiter Steuer nicht mit).
export function steuerPosten(r) {
  if (!D) return '';
  const e = entscheidungen[r.skey];
  if (e?.x) return 'x';   // auch ohne automatischen Posten
  if (fremd(r)) return e?.p || '';
  if (!zuordnungCache.has(r.y)) zuordnungCache.set(r.y, new Map(einordnen(r.y).map((x) => [x.r.skey, x.status === 'ausgeschlossen' ? 'x' : x.p])));
  return zuordnungCache.get(r.y).get(r.skey) || '';
}

export function steuerZuordnen(r, wert) {
  const e = entscheidungen[r.skey] || {};
  if (wert === 'x') entscheidungen[r.skey] = { ...e, x: 1 };
  else if (!wert) { if (e.n) entscheidungen[r.skey] = { n: e.n }; else delete entscheidungen[r.skey]; }   // Notiz bleibt
  else entscheidungen[r.skey] = { p: wert, ok: 1, ...(e.n ? { n: e.n } : {}) };
  speichern();
}

function binden(el) {
  const neu = () => ctx.neuZeichnen();
  el.querySelectorAll('[data-sjahr]').forEach((b) => b.onclick = () => { jahr = +b.dataset.sjahr; neu(); });
  // nur ein „⋯“-Menü zugleich offen
  el.querySelectorAll('.st-mehr').forEach((d) => d.addEventListener('toggle', () => { if (d.open) el.querySelectorAll('.st-mehr[open]').forEach((o) => { if (o !== d) o.open = false; }); }));
  el.querySelectorAll('[data-sfilter]').forEach((b) => b.onclick = () => { filter = b.dataset.sfilter; neu(); });
  el.querySelectorAll('[data-sabf]').forEach((b) => b.onclick = () => {
    abschnittF = b.dataset.sabf;
    if (abschnittF) offen.add(abschnittF);
    neu();
    if (abschnittF) el.querySelector('.st-leiste')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  el.querySelectorAll('[data-sauf]').forEach((b) => b.onclick = () => { const a = b.dataset.sauf; offen.has(a) ? offen.delete(a) : offen.add(a); neu(); });
  el.querySelectorAll('[data-sabschnitt]').forEach((b) => b.onclick = () => {
    offen.add(b.dataset.sabschnitt); filter = 'alle'; neu();
    el.querySelector(`[data-sauf="${b.dataset.sabschnitt}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  const zeile = (x) => x.closest('[data-skey]');
  const buchungVon = (z) => D.rows.find((r) => r.skey === z.dataset.skey);
  el.querySelectorAll('[data-saktion]').forEach((b) => b.onclick = () => {
    const r = buchungVon(zeile(b)), v = vorherVon(r.skey);
    aktionAusfuehren(r, b.dataset.saktion, !!b.dataset.snotizfrage); neu();
    rueckgaengig(`${b.dataset.saktion === 'x' ? 'Ausgeschlossen' : 'Bestätigt'}: ${kurzName(r)}`, [v]);
  });
  el.querySelectorAll('[data-sdetail]').forEach((t) => t.onclick = (ev) => { if (ev.target.closest('button, select, a, details')) return; const k = zeile(t).dataset.skey; detailOffen.has(k) ? detailOffen.delete(k) : detailOffen.add(k); neu(); });
  // Gruppen: aufklappen und für alle entscheiden
  const gruppeVon = (b) => { const k = b.closest('[data-sgruppe]').dataset.sgruppe; return einordnen(jahr).filter((x) => gKey(x) === k).map((x) => x.r.skey); };
  el.querySelectorAll('[data-sgauf]').forEach((t) => t.onclick = (ev) => {
    if (ev.target.closest('button, select, a, details')) return;
    const k = t.closest('[data-sgruppe]').dataset.sgruppe; gruppeOffen.has(k) ? gruppeOffen.delete(k) : gruppeOffen.add(k); neu();
  });
  el.querySelectorAll('[data-gaktion]').forEach((b) => b.onclick = () => gruppeEntscheiden(gruppeVon(b), b.dataset.gaktion, !!b.dataset.snotizfrage));
  el.querySelectorAll('[data-gok]').forEach((b) => b.onclick = () => gruppeEntscheiden(gruppeVon(b), 'ok'));
  el.querySelectorAll('[data-gx]').forEach((b) => b.onclick = () => gruppeEntscheiden(gruppeVon(b), b.closest('.aus') ? 'ok' : 'x'));
  el.querySelectorAll('[data-gposten]').forEach((s) => s.onchange = () => gruppeEntscheiden(gruppeVon(s), s.value));
  el.querySelectorAll('[data-gnotiz]').forEach((b) => b.onclick = () => {
    const keys = gruppeVon(b);
    const t = prompt(`Notiz für alle ${keys.length} Zahlungen (erscheint im PDF und in Excel):`, entscheidungen[keys[0]]?.n || '');
    if (t === null) return;
    for (const k of keys) { const e = { ...(entscheidungen[k] || {}) }; if (t.trim()) e.n = t.trim(); else delete e.n; entscheidungen[k] = e; }
    speichern(); neu();
  });
  el.querySelector('#st-klar')?.addEventListener('click', () => {
    const xs = einordnen(jahr).filter((x) => x.klar);
    const vorher = [];
    for (const g of gruppieren(xs)) vorher.push(...gruppeEntscheiden(g.map((x) => x.r.skey), 'x', false, true));
    neu();
    rueckgaengig(`${xs.length} eindeutige Fälle ausgeschlossen (${anzahlJeArt(xs.map((x) => x.klar))})`, vorher);
  });
  // in den Vorjahren nie angesetzt: nur für dieses Jahr ausschließen (keine Regel) – in einem neuen Jahr kann es anders sein
  el.querySelector('#st-vjnein')?.addEventListener('click', () => {
    const xs = einordnen(jahr).filter((x) => x.vjNein);
    const vorher = [];
    for (const g of gruppieren(xs)) vorher.push(...gruppeEntscheiden(g.map((x) => x.r.skey), 'x', false, true, true));
    neu();
    rueckgaengig(`${xs.length} Buchungen wie in den Vorjahren nicht angesetzt (${anzahlJeArt(xs.map((x) => POSTEN_ID.get(x.p).name))})`, vorher);
  });
  el.querySelectorAll('[data-sdashboard]').forEach((b) => b.onclick = () => ctx.setze({ q: `"${b.dataset.sdashboard}"`, tab: 'buchungen', jahr: '', monat: '' }));
  el.querySelector('#st-pruefen')?.addEventListener('click', () => pruefModus(0));
  const buchung = (z) => D.rows.find((r) => r.skey === z.dataset.skey);
  el.querySelectorAll('[data-sposten]').forEach((s) => s.onchange = () => {
    const r = buchung(zeile(s)), v = vorherVon(r.skey);
    steuerZuordnen(r, s.value); neu();
    rueckgaengig(s.value === 'x' ? `Ausgeschlossen: ${kurzName(r)}` : `Bestätigt als „${POSTEN_ID.get(s.value).name}“: ${kurzName(r)}`, [v]);
  });
  el.querySelectorAll('[data-sok]').forEach((b) => b.onclick = () => {
    const r = buchung(zeile(b)); const e = entscheidungen[r.skey] || {}; const v = vorherVon(r.skey);
    entscheidungen[r.skey] = { ...e, p: e.p || automatisch(r)?.p, ok: 1 }; delete entscheidungen[r.skey].x; speichern(); neu();
    rueckgaengig(`Bestätigt: ${kurzName(r)}`, [v]);
  });
  el.querySelectorAll('[data-sx]').forEach((b) => b.onclick = () => {
    const r = buchung(zeile(b)); const e = entscheidungen[r.skey] || {}; const v = vorherVon(r.skey);
    const war = zeile(b).classList.contains('aus');
    if (war) { entscheidungen[r.skey] = { ...e, p: e.p || steuerPostenAuto(r), ok: 1 }; delete entscheidungen[r.skey].x; } else entscheidungen[r.skey] = { ...e, x: 1 };
    speichern(); neu();
    rueckgaengig(`${war ? 'Wieder aufgenommen' : 'Ausgeschlossen'}: ${kurzName(r)}`, [v]);
  });
  el.querySelectorAll('[data-snotiz]').forEach((b) => b.onclick = () => {
    const r = buchung(zeile(b)); const e = entscheidungen[r.skey] || {};
    const t = prompt('Notiz zu dieser Buchung (erscheint im PDF und in Excel):', e.n || '');
    if (t === null) return;
    entscheidungen[r.skey] = { ...e, ...(t.trim() ? { n: t.trim() } : {}) };
    if (!t.trim()) delete entscheidungen[r.skey].n;
    speichern(); neu();
  });
  el.querySelectorAll('[data-salle]').forEach((b) => b.onclick = () => {
    const vorher = [];
    for (const x of einordnen(jahr)) if (x.p === b.dataset.salle && ['vorschlag', 'uebernommen'].includes(x.status)) {
      vorher.push(vorherVon(x.r.skey));
      entscheidungen[x.r.skey] = { ...(entscheidungen[x.r.skey] || {}), p: x.p, ok: 1 };
    }
    setTimeout(() => rueckgaengig(`${vorher.length} Buchungen als „${POSTEN_ID.get(b.dataset.salle).name}“ bestätigt`, vorher), 0);
    speichern(); neu();
  });
  el.querySelector('#st-pdf').onclick = () => pdf();
  el.querySelector('#st-xlsx').onclick = () => excel().catch((e) => ctx.toast(e.message));
  el.querySelector('#st-sichern').onclick = () => herunterladen(new Blob([JSON.stringify({ [MARKE]: 2, ...entscheidungen }, null, 1)], { type: 'application/json' }), 'Steuer-Zuordnungen.json');
  el.querySelector('#st-laden').onclick = () => {
    const inp = Object.assign(document.createElement('input'), { type: 'file', accept: '.json' });
    inp.onchange = async () => {
      try { const j = JSON.parse(await inp.files[0].text()), neueSchluessel = j[MARKE] === 2; delete j[MARKE]; Object.assign(entscheidungen, j); if (!neueSchluessel) schluesselUmstellen(); umbenennungUebertragen(); zahldienstRegelnAufloesen(); speichern(); ctx.toast(`${Object.keys(j).length} Zuordnungen geladen.`); neu(); }
      catch { ctx.toast('Die Datei konnte nicht gelesen werden.'); }
    };
    inp.click();
  };
}

const steuerPostenAuto = (r) => automatisch(r)?.p;

// Einschätzung + Empfehlung + Knöpfe (Liste und Prüffenster); n > 1: gilt für eine ganze Gruppe
function hinweisHtml(x, n = 1) {
  if (!x.hinweis) return '';
  const pr = x.status === 'pruefen' || x.status === 'vorschlag';
  return `<div class="st-rat${x.status === 'pruefen' ? ' pruef' : ''}">
    <div><b>${pr ? 'Einschätzung' : 'Hinweis'}:</b> ${esc(x.hinweis)}</div>
    ${x.rat ? `<div><b>Empfehlung:</b> ${esc(x.rat)}</div>` : ''}
    ${x.aktionen?.length ? `<div class="st-rat-knoepfe">${x.aktionen.map((a) => `<button class="btn sm${a.p === 'x' ? ' danger' : ''}" data-${n > 1 ? 'g' : 's'}aktion="${a.p}"${a.notiz ? ' data-snotizfrage="1"' : ''}>${esc(a.t)}${n > 1 ? ` (alle ${n})` : ''}</button>`).join('')}</div>` : ''}
  </div>`;
}

// Knopf aus der Empfehlung ausführen
function aktionAusfuehren(r, wert, mitNotiz) {
  const e = entscheidungen[r.skey] || {};
  if (wert === 'x') entscheidungen[r.skey] = { ...e, x: 1 };
  else { entscheidungen[r.skey] = { ...e, p: wert, ok: 1 }; delete entscheidungen[r.skey].x; }
  if (mitNotiz) {
    const t = prompt('Notiz zu dieser Buchung (erscheint im PDF und in Excel):', e.n || '');
    if (t && t.trim()) entscheidungen[r.skey].n = t.trim();
  }
  speichern();
}

// Kurze Leiste unten: was gerade entschieden wurde, mit „Rückgängig“
let rueckT;
function rueckgaengig(text, vorher) {
  let bar = document.querySelector('#st-rueck');
  if (!bar) { bar = Object.assign(document.createElement('div'), { id: 'st-rueck', className: 'toast st-rueck' }); document.body.append(bar); }
  bar.innerHTML = `<span>${esc(text)}</span><button class="link">Rückgängig</button>`;
  bar.hidden = false;
  bar.querySelector('button').onclick = () => {
    for (const [k, v] of vorher) { if (v === undefined) delete entscheidungen[k]; else entscheidungen[k] = v; }
    speichern(); bar.hidden = true; ctx.neuZeichnen();
  };
  clearTimeout(rueckT); rueckT = setTimeout(() => (bar.hidden = true), 7000);
}
const vorherVon = (k) => [k, entscheidungen[k] ? { ...entscheidungen[k] } : undefined];
const kurzName = (r) => (r.g || r.z || '').slice(0, 40);

// ---------------------------------------------------------------- Details einer Buchung
const empfKey = (g) => norm(g).replace(/\d{4,}/g, '').replace(/\s+/g, ' ').trim();

function detailHtml(x, gross = false, n = 1) {
  const r = x.r, p = POSTEN_ID.get(x.p);
  const felder = [
    ['Datum', dde(r.d)], ['Betrag', eur(r.c)], ['Konto', D.konten[r.k].name], ['Empfänger / Auftraggeber', r.g || '–'],
    ['Verwendungszweck', r.z || '–'], ['Kategorie (Finanzguru)', `${r.kat}${r.ukat ? ' · ' + r.ukat : ''}`], ['Art', r.art],
    ['Steuerkategorie (WISO/Buhl)', r.st || '–'], ['Steuerposten', p ? `${ABSCHNITTE.find((a) => a.id === p.abschnitt).name} → ${p.name}` : '–'],
    ['Was zählt hier', p?.info || '–'], ['Warum so eingeordnet', x.grund || '–'], ...(r.v ? [['Vertrag', r.v]] : []), ...(r.t ? [['Tags', r.t]] : []), ...(r.n ? [['Notiz (Finanzguru)', r.n]] : []),
  ];
  let h = `<dl class="st-felder">${felder.map(([k, v]) => `<dt>${esc(k)}</dt><dd${k === 'Betrag' && r.c < 0 ? ' class="neg"' : ''}>${esc(v)}</dd>`).join('')}</dl>`;
  if (gross) h = hinweisHtml(x, n) + h;
  // weitere Zahlungen an denselben Empfänger (alle Jahre)
  const key = empfKey(r.g);
  if (key) {
    const weitere = D.rows.filter((q) => q !== r && q.g && empfKey(q.g) === key).sort((a, b) => (a.d < b.d ? 1 : -1));
    if (weitere.length) {
      const zeigen = weitere.slice(0, gross ? 12 : 6);
      const zugeordnet = weitere.filter((q) => !fremd(q) && steuerPosten(q) && steuerPosten(q) !== 'x').length;
      h += `<div class="st-verlauf"><div class="klein"><b>Weitere Zahlungen an „${esc(r.g)}“:</b> ${weitere.length}, davon ${zugeordnet} steuerlich zugeordnet</div>
        <table class="st-vtab">${zeigen.map((q) => { const sp = steuerPosten(q); return `<tr><td>${dde(q.d)}</td><td class="r">${eurN(q.c)}</td><td class="z">${esc(q.z)}</td><td class="muted">${sp === 'x' ? 'ausgeschlossen' : sp ? esc(POSTEN_ID.get(sp).name) : '–'}</td></tr>`; }).join('')}</table>
        <button class="link klein" data-sdashboard="${esc(r.g)}">Alle Buchungen von „${esc(r.g)}“ im Dashboard öffnen</button></div>`;
    }
  }
  return h;
}

// ---------------------------------------------------------------- Prüfmodus: offene Buchungen nacheinander
let pruefListe = [], pruefI = 0;
let pruefLetzte = null;   // letzte Entscheidung im Prüfmodus: { vorher, i, text } – für „Rückgängig“ im Fenster
function pruefModus(start) {
  pruefListe = arbeitsGruppen(einordnen(jahr).filter((x) => ZU.includes(x.status))).map((g) => g.map((x) => x.r.skey));
  pruefI = Math.max(0, Math.min(start, pruefListe.length - 1));
  pruefLetzte = null;
  let dlg = document.querySelector('#st-pruef');
  if (!dlg) {
    dlg = Object.assign(document.createElement('dialog'), { id: 'st-pruef', className: 'dlg st-dlg' });
    document.body.append(dlg);
    dlg.addEventListener('keydown', (e) => {
      const t = e.target;
      if (t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.tagName === 'INPUT') return;
      // Enter auf einem anderen Knopf, Link oder „Warum?“ löst dessen eigene Aktion aus – nicht „Bestätigen“
      if (e.key === 'Enter') { if (t.closest('button, a, summary')) return; e.preventDefault(); dlg.querySelector('[data-p="ok"]')?.click(); }
      else if (e.key === 'x' || e.key === 'X' || e.key === 'Delete') { e.preventDefault(); dlg.querySelector('[data-p="x"]')?.click(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); dlg.querySelector('[data-p="weiter"]')?.click(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); dlg.querySelector('[data-p="zurueck"]')?.click(); }
    });
    // Esc: selbst schließen und die Liste neu zeichnen (das close-Ereignis kommt nicht in jedem Browser an)
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); pruefSchliessen(); });
  }
  pruefZeigen();
  if (!dlg.open) dlg.showModal();
  // showModal() setzt den Fokus auf den ersten Knopf (✕) – Enter soll aber bestätigen
  dlg.querySelector('[data-p="ok"], .btn.primary')?.focus();
}

function pruefSchliessen() {
  const dlg = document.querySelector('#st-pruef');
  if (dlg?.open) dlg.close();
  ctx.neuZeichnen();
}

function pruefZeigen() {
  const dlg = document.querySelector('#st-pruef');
  const offene = einordnen(jahr), nachKey = new Map(offene.map((y) => [y.r.skey, y]));
  const keys = pruefListe[pruefI] || [];
  const xs = keys.map((k) => nachKey.get(k)).filter(Boolean), x = xs[0];
  const nochOffen = pruefListe.filter((ks) => ks.some((k) => ZU.includes(nachKey.get(k)?.status))).length;
  // letzte Entscheidung zurücknehmen und wieder anzeigen (die Leiste unten ist hinter dem Fenster nicht erreichbar)
  const rueckHtml = pruefLetzte ? `<div class="st-dlg-rueck klein"><span>Zuletzt: ${esc(pruefLetzte.text)}</span><button class="link" data-p="rueck">Rückgängig</button></div>` : '';
  const rueckBinden = () => {
    const b = dlg.querySelector('[data-p="rueck"]');
    if (b) b.onclick = () => {
      for (const [k, v] of pruefLetzte.vorher) { if (v === undefined) delete entscheidungen[k]; else entscheidungen[k] = v; }
      speichern(); pruefI = pruefLetzte.i; pruefLetzte = null; pruefZeigen();
    };
  };
  if (!x) {
    // Ende der Liste: übersprungene Punkte sind noch offen – nicht „fertig“ melden
    dlg.innerHTML = nochOffen
      ? `<div class="st-dlg-haupt"><h2>Noch ${nochOffen} offen</h2><p>${nochOffen === 1 ? 'Eine Entscheidung hast' : `${nochOffen} Entscheidungen hast`} du übersprungen. Sie bleiben offen, bis du sie entscheidest.</p>${rueckHtml}
        <div class="st-dlg-knoepfe"><button class="btn" data-p="zurueck">← Zurück</button><button class="btn" data-p="fertig">Schließen</button><button class="btn primary" data-p="nochmal">Übersprungene durchgehen</button></div></div>`
      : `<div class="st-dlg-haupt"><h2>Fertig</h2><p>Alle offenen Punkte für ${jahr} sind entschieden.</p>${rueckHtml}<button class="btn primary" data-p="fertig">Schließen</button></div>`;
    dlg.querySelector('[data-p="fertig"]').onclick = pruefSchliessen;
    const zur = dlg.querySelector('[data-p="zurueck"]');
    if (zur) zur.onclick = () => { if (pruefListe.length) pruefI = pruefListe.length - 1; pruefZeigen(); };
    const nochmal = dlg.querySelector('[data-p="nochmal"]');
    if (nochmal) nochmal.onclick = () => pruefModus(0);
    rueckBinden();
    dlg.querySelector('.btn.primary').focus();
    return;
  }
  const [st, stc] = STATUS[x.status];
  const n = xs.length, gs = xs.reduce((t, y) => t + y.r.c, 0);
  const liste = n > 1 ? `<div class="st-verlauf"><div class="klein"><b>Die ${n} Zahlungen dieser Gruppe</b> – die Entscheidung gilt für alle und künftig auch in anderen Jahren:</div>
      <table class="st-vtab">${xs.map((y) => `<tr><td>${dde(y.r.d)}</td><td class="r">${eurN(y.r.c)}</td><td class="z" colspan="2">${esc(y.r.z)}</td></tr>`).join('')}</table></div>` : '';
  dlg.innerHTML = `<div class="st-dlg-kopf"><b>Entscheidung ${pruefI + 1} von ${pruefListe.length}</b><span class="muted klein">${nochOffen} noch offen · Steuerjahr ${jahr}</span>
      <button class="icon-btn sm" data-p="zu" title="Schließen (Esc)">✕</button></div>
    ${rueckHtml}
    <div class="st-dlg-haupt">
      <div class="st-dlg-betrag"><span class="betrag ${gs > 0 ? 'pos' : gs < 0 ? 'neg' : ''}">${eur(gs)}</span>${n > 1 ? `<span class="st-anzahl">${n} Zahlungen · ${jeBetrag(xs)}</span>` : ''}<span class="st-badge ${stc}">${st}</span></div>
      <div class="st-dlg-titel">${esc(x.r.g || '–')}</div>
      <div class="st-dlg-zweck">${esc(x.r.z || '')}</div>
      ${liste}
      ${detailHtml(x, true, n)}
      ${x.notiz ? `<div class="st-notiz">Deine Notiz: ${esc(x.notiz)}</div>` : ''}
    </div>
    <div class="st-dlg-fuss">
      <label class="klein">Steuerposten <select data-p="posten">${postenOptionen(x.status === 'ausgeschlossen' ? 'x' : x.p)}</select></label>
      <div class="st-posten-info klein" data-p="info">${esc(POSTEN_ID.get(x.p)?.info || '')}</div>
      <div class="st-dlg-knoepfe">
        <button class="btn" data-p="zurueck" title="← Pfeiltaste">← Zurück</button>
        <button class="btn" data-p="notiz">Notiz</button>
        <button class="btn danger" data-p="x" title="Taste X">✕ Nicht relevant${n > 1 ? ` (alle ${n})` : ''}</button>
        <button class="btn primary" data-p="ok" title="Enter">✓ Bestätigen${n > 1 ? ` (alle ${n})` : ''}</button>
        <button class="btn" data-p="weiter" title="→ Pfeiltaste">Überspringen →</button>
      </div>
      <div class="muted klein">Tasten: Enter = bestätigen · X = nicht relevant · → überspringen · ← zurück · Esc = schließen</div>
    </div>`;
  const r = x.r;
  // nach der letzten Gruppe: Ende der Liste (die Liste bleibt, damit Übersprungenes gezählt werden kann)
  const weiter = () => { pruefI = Math.min(pruefI + 1, pruefListe.length); pruefZeigen(); };
  const entscheiden = (wert, mitNotiz) => {
    const vorher = gruppeEntscheiden(keys, wert, mitNotiz, true);
    const ziel = wert === 'ok' ? x.p : wert;
    pruefLetzte = { vorher, i: pruefI, text: `${n > 1 ? `${n} Zahlungen an ` : ''}„${kurzName(r)}“ ${ziel === 'x' ? 'ausgeschlossen' : 'bestätigt'}` };
    weiter();
  };
  rueckBinden();
  dlg.querySelector('[data-p="zu"]').onclick = pruefSchliessen;
  dlg.querySelector('[data-p="posten"]').onchange = (e) => { dlg.querySelector('[data-p="info"]').textContent = e.target.value === 'x' ? 'Wird nicht in die Steuerunterlagen übernommen.' : POSTEN_ID.get(e.target.value)?.info || ''; };
  dlg.querySelectorAll('[data-saktion], [data-gaktion]').forEach((b) => b.onclick = () => entscheiden(b.dataset.saktion || b.dataset.gaktion, !!b.dataset.snotizfrage));
  dlg.querySelector('[data-p="weiter"]').onclick = weiter;
  dlg.querySelector('[data-p="zurueck"]').onclick = () => { if (pruefI > 0) pruefI--; pruefZeigen(); };
  dlg.querySelector('[data-p="ok"]').onclick = () => entscheiden(dlg.querySelector('[data-p="posten"]').value, false);
  dlg.querySelector('[data-p="x"]').onclick = () => entscheiden('x', false);
  dlg.querySelector('[data-p="notiz"]').onclick = () => {
    const t = prompt(`Notiz ${n > 1 ? `für alle ${n} Zahlungen` : 'zu dieser Buchung'} (erscheint im PDF und in Excel):`, entscheidungen[r.skey]?.n || '');
    if (t === null) return;
    for (const k of keys) { const e = { ...(entscheidungen[k] || {}) }; if (t.trim()) e.n = t.trim(); else delete e.n; entscheidungen[k] = e; }
    speichern(); pruefZeigen();
  };
  dlg.querySelectorAll('[data-sdashboard]').forEach((b) => b.onclick = () => { if (dlg.open) dlg.close(); ctx.setze({ q: `"${b.dataset.sdashboard}"`, tab: 'buchungen', jahr: '', monat: '' }); });
  dlg.querySelector('[data-p="ok"]').focus();
}

// ---------------------------------------------------------------- Ausgabe
// Beträge getrennt nach „entschieden“ (bestätigt, laut Unterlagen, zur Kontrolle) und „noch offen“ (prüfen, Vorschlag,
// aus WISO/Buhl noch nicht bestätigt) – Offenes ist nicht geprüft und darf nicht wie ein geprüfter Betrag aussehen
function berichtDaten() {
  const liste = einordnen(jahr).filter((x) => x.status !== 'ausgeschlossen');
  const vz = (a, s) => (a.id === 'einnahmen' ? s : 0 - s);   // 0 - s: kein „-0,00 €“
  const abschnitte = ABSCHNITTE.map((a) => {
    const posten = POSTEN.filter((p) => p.abschnitt === a.id).map((p) => {
      const xs = liste.filter((x) => x.p === p.id).sort((m, n) => (m.r.d < n.r.d ? -1 : 1));
      const off = xs.filter((x) => ZU.includes(x.status));
      const s = xs.reduce((t, x) => t + x.r.c, 0), so = off.reduce((t, x) => t + x.r.c, 0);
      return { p, xs, nOffen: off.length, betrag: vz(a, s - so), offen: vz(a, so) };
    }).filter((q) => q.xs.length);
    const sum = (f) => posten.reduce((t, q) => t + q[f], 0);
    return { a, posten, betrag: sum('betrag'), offen: sum('offen'), nOffen: sum('nOffen') };
  }).filter((b) => b.posten.length);
  return { liste, abschnitte, offen: liste.filter((x) => ZU.includes(x.status)) };
}
const statusText = (x) => STATUS[x.status][0];
// Was die Prüfung oder die Unterlagen zu einer Buchung sagen (für PDF und Excel), z. B. „laut Bescheid 2025 angesetzt“
const berichtHinweis = (x) => x.hinweis || x.off || '';

function pdf() {
  const { abschnitte, offen: off } = berichtDaten();
  const heute = new Date().toLocaleDateString('de-DE');
  const eurP = (c) => (c < 0 ? `<span class="neg">${eur(c)}</span>` : eur(c));   // Minuswerte rot
  let h = `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Steuerunterlagen ${jahr}</title><style>
    @page { size: A4; margin: 16mm 14mm; }
    body { font: 10pt/1.4 system-ui, "Segoe UI", Arial, sans-serif; color: #111; }
    h1 { font-size: 17pt; margin: 0 0 2mm; } h2 { font-size: 12.5pt; margin: 7mm 0 1mm; border-bottom: 1.5px solid #111; padding-bottom: 1mm; }
    h3 { font-size: 10.5pt; margin: 4mm 0 1mm; } .klein { font-size: 8.5pt; color: #555; }
    table { width: 100%; border-collapse: collapse; } th, td { text-align: left; padding: 1.2mm 1.5mm; border-bottom: 0.3px solid #ccc; vertical-align: top; }
    th { font-size: 8.5pt; color: #555; } .r { text-align: right; white-space: nowrap; } .sum td { font-weight: 700; border-top: 1px solid #111; }
    .pruef { color: #a0480d; } .neg { color: #b42318; } tr { page-break-inside: avoid; } .info { font-size: 8.5pt; color: #444; margin: 0 0 2mm; }
  </style></head><body>
  <h1>Steuerunterlagen ${jahr}</h1>
  <div class="klein">Zusammenstellung der steuerlich relevanten Kontoumsätze · erstellt am ${heute} · Datenstand ${dde(D.bis)}.
  Grundlage: Kontoauszüge aller eigenen Konten (ohne die Konten der Kinder und die gemeinsamen Konten); Belege liegen vor bzw. werden nachgereicht.
  „Entschieden“ = bestätigt oder laut Unterlagen geklärt; „noch offen“ = noch nicht geprüft, ob absetzbar.</div>
  <h2>Übersicht</h2><table><tr><th>Abschnitt / Posten</th><th class="r">Buchungen</th><th class="r">Entschieden</th><th class="r">Noch offen</th></tr>`;
  const offenZelle = (q) => `<td class="r${q.nOffen ? ' pruef' : ''}">${q.nOffen ? `${eurP(q.offen)} <span class="klein">(${q.nOffen})</span>` : '–'}</td>`;
  for (const b of abschnitte) {
    h += `<tr class="sum"><td>${esc(b.a.name)} <span class="klein">(${esc(b.a.form)})</span></td><td class="r">${b.posten.reduce((t, q) => t + q.xs.length, 0)}</td><td class="r">${eurP(b.betrag)}</td>${offenZelle(b)}</tr>`;
    for (const q of b.posten) h += `<tr><td style="padding-left:6mm">${esc(q.p.name)}</td><td class="r">${q.xs.length}</td><td class="r">${eurP(q.betrag)}</td>${offenZelle(q)}</tr>`;
  }
  h += '</table>';
  if (off.length) h += `<p class="klein pruef">${off.length} Buchungen sind noch nicht entschieden („prüfen“, „Vorschlag“ oder „aus WISO/Buhl – noch bestätigen“). Sie stehen oben unter „Noch offen“ und nicht in „Entschieden“ – siehe Hinweise in den Einzelaufstellungen.</p>`;
  for (const b of abschnitte) {
    h += `<h2>${esc(b.a.name)} <span class="klein">${esc(b.a.form)}</span></h2><div class="info">${esc(b.a.info(jahr))}</div>`;
    for (const q of b.posten) {
      h += `<h3>${esc(q.p.name)} – ${eurP(q.betrag)}${q.nOffen ? ` <span class="klein pruef">+ ${eurP(q.offen)} noch offen</span>` : ''}</h3><table><tr><th style="width:17mm">Datum</th><th>Empfänger / Verwendungszweck</th><th style="width:28mm">Konto</th><th class="r" style="width:22mm">Betrag</th><th style="width:22mm">Status</th></tr>`;
      for (const x of q.xs) {
        const hw = berichtHinweis(x);
        h += `<tr><td>${dde(x.r.d)}</td><td>${esc(x.r.g)}<div class="klein">${esc(x.r.z)}</div>${hw ? `<div class="klein ${x.status === 'pruefen' ? 'pruef' : ''}">${esc(hw)}</div>` : ''}${x.notiz ? `<div class="klein"><b>Notiz:</b> ${esc(x.notiz)}</div>` : ''}</td>
          <td class="klein">${esc(D.konten[x.r.k].name)}</td><td class="r">${eurP(x.r.c)}</td><td class="klein ${x.status === 'pruefen' ? 'pruef' : ''}">${statusText(x)}</td></tr>`;
      }
      h += '</table>';
    }
  }
  h += `<p class="klein" style="margin-top:8mm">Die Hinweise sind eine Orientierung und ersetzen keine Steuerberatung. Beträge laut Kontoauszug (Ausgaben negativ, Erstattungen positiv).</p>
  <script>window.onload = () => setTimeout(() => window.print(), 300);<\/script></body></html>`;
  const w = window.open('', '_blank');
  if (!w) return ctx.toast('Das Fenster für das PDF wurde blockiert – bitte Pop-ups für diese Seite erlauben.');
  w.document.write(h); w.document.close();
}

async function excel() {
  const { liste, abschnitte } = berichtDaten();
  const ueb = [];
  for (const b of abschnitte) {
    ueb.push([b.a.name, '', b.posten.reduce((t, q) => t + q.xs.length, 0), b.betrag / 100, b.offen / 100, b.nOffen, b.a.info(jahr)]);
    for (const q of b.posten) ueb.push(['', q.p.name, q.xs.length, q.betrag / 100, q.offen / 100, q.nOffen, '']);
  }
  const buch = liste.slice().sort((m, n) => POSTEN.indexOf(POSTEN_ID.get(m.p)) - POSTEN.indexOf(POSTEN_ID.get(n.p)) || (m.r.d < n.r.d ? -1 : 1))
    .map((x) => { const p = POSTEN_ID.get(x.p); return [ABSCHNITTE.find((a) => a.id === p.abschnitt).name, p.name, x.r.d, D.konten[x.r.k].name, x.r.g, x.r.z, x.r.c / 100, statusText(x), berichtHinweis(x), x.notiz, x.r.st]; });
  await alsExcelMappe(`Steuerunterlagen ${jahr}`, [
    { blatt: 'Übersicht', spalten: [{ titel: 'Abschnitt', typ: 'text', breite: 40 }, { titel: 'Posten', typ: 'text', breite: 44 }, { titel: 'Buchungen', typ: 'zahl', breite: 11 }, { titel: 'Entschieden', typ: 'euro', breite: 14 },
      { titel: 'Noch offen', typ: 'euro', breite: 14 }, { titel: 'davon offen (Buchungen)', typ: 'zahl', breite: 12 }, { titel: 'Hinweis', typ: 'text', breite: 90 }], zeilen: ueb },
    { blatt: 'Buchungen', spalten: [{ titel: 'Abschnitt', typ: 'text', breite: 34 }, { titel: 'Posten', typ: 'text', breite: 38 }, { titel: 'Datum', typ: 'datum', breite: 11 }, { titel: 'Konto', typ: 'text', breite: 20 },
      { titel: 'Empfänger', typ: 'text', breite: 30 }, { titel: 'Verwendungszweck', typ: 'text', breite: 50 }, { titel: 'Betrag', typ: 'euro', breite: 13 }, { titel: 'Status', typ: 'text', breite: 14 },
      { titel: 'Hinweis', typ: 'text', breite: 60 }, { titel: 'Notiz', typ: 'text', breite: 30 }, { titel: 'Steuerkategorie (Buhl)', typ: 'text', breite: 26 }], zeilen: buch },
  ]);
}

// Für den Arbeitsmodus „Zu prüfen“: deine eigene Steuer-Entscheidung zu einer Buchung (null = keine, nur Vorschlag)
export const steuerEigen = (r) => (D && r.skey ? entscheidungen[r.skey] || null : null);
export const steuerGeladen = () => !!D && geladen;
