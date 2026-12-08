/* =====================================================================
   AC Office – Zeitliche Abrechnung (zeitabrechnung.js)
   Liest die Exporte der Timesheet-App (.xls oder .csv) aus dem Ordner
   „Timesheet“ im Datenordner. Je Eintrag wählbar: auf die Rechnung, nur
   als Info für mich ablegen oder nicht übernehmen. Je Feld wählbar: was
   auf der Rechnung steht, was in die Info kommt, was gespeichert wird.
   Daraus entsteht ein Rechnungsentwurf, der wie jede Rechnung erstellt
   und abgelegt wird.   Daten: zeitabrechnung/eintraege.json
   ===================================================================== */
'use strict';
const ZA = AC.ZA = {
  DATEI: 'zeitabrechnung/eintraege.json',
  /* Spalten der Timesheet-App → Felder */
  FELDER: [
    ['datum', 'Datum', ['Datum']], ['zeit', 'Uhrzeit von–bis', ['Startzeit', 'Endzeit']], ['dauer', 'Dauer', ['Dauer']], ['betrag', 'Betrag (Gehalt)', ['Gehalt']],
    ['projekt', 'Projekt', ['Projekt']], ['auftraggeber', 'Auftraggeber', ['Auftraggeber']], ['projektBeschreibung', 'Projekt-Beschreibung', ['Projekt Beschreibung']],
    ['beschreibung', 'Beschreibung', ['Beschreibung']], ['ort', 'Ort', ['Ort']], ['zielort', 'Zielort', ['Zielort']], ['km', 'Distanz (km)', ['Distanz']],
    ['typ', 'Typ', ['Typ']], ['todo', 'To-do', ['To-do', 'To-do Beschreibung', 'To-do Fälligkeitsdatum', 'To-do Status']], ['notizen', 'Notizen', ['Notizen']],
    ['stimmung', 'Stimmung', ['Stimmung']], ['telefon', 'Telefon', ['Telefon']], ['unterschrift', 'Unterschrift', ['Unterschrift']],
  ],
  STANDARD: { rechnung: ['datum', 'zeit', 'dauer', 'projektBeschreibung', 'beschreibung'], info: ['ort', 'km', 'notizen', 'todo'],
    speichern: ['datum', 'zeit', 'dauer', 'betrag', 'projekt', 'auftraggeber', 'projektBeschreibung', 'beschreibung', 'ort', 'zielort', 'km', 'typ', 'todo', 'notizen'],
    modus: 'stunden', satz: 0, positionen: 'einzeln', runden: 15, fahrt: true, kmSatz: 0.3 },
  cfg() { const c = AC.settings.zeitabrechnung = Object.assign(U.clone(ZA.STANDARD), AC.settings.zeitabrechnung || {}); return c; },
  async ordner() {   // Ordner „Timesheet“ (Groß-/Kleinschreibung egal) im Datenordner
    try { for await (const [n, h] of FS.root.entries()) if (h.kind === 'directory' && /^timesheets?$/i.test(n)) return n; } catch (e) { }
    return null;
  },
  async load() { return (await FS.readJSON(ZA.DATEI)) || { items: [], dateien: {} }; },
  save: db => FS.writeJSON(ZA.DATEI, db),
  schluessel: e => [e.datum, e.von, e.bis, e.projekt, (e.beschreibung || '').slice(0, 40)].join('|'),
  std: e => e.dauerMin / 60,
  dauerText: m => `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, '0')} Std.`,
  runde(min, schritt) { return schritt ? Math.ceil(min / schritt - 1e-9) * schritt : min; },

  /* Export-Datei → Einträge */
  async einlesen(file, datei) {
    const { zeilen } = await AC.XLS.lesen(file); if (!zeilen.length) return [];
    const kopf = zeilen[0].map(x => String(x).trim().toLowerCase()), idx = n => kopf.indexOf(n.toLowerCase());
    if (idx('Datum') < 0) throw new Error('Spalte „Datum“ fehlt – ist das ein Timesheet-Export?');
    const wert = (z, n) => { const i = idx(n); return i < 0 ? '' : z[i]; }, txt = (z, n) => String(wert(z, n) ?? '').trim();
    return zeilen.slice(1).filter(z => txt(z, 'Datum')).map(z => {
      const e = { datei, datum: AC.XLS.datum(wert(z, 'Datum')), von: AC.XLS.zeit(wert(z, 'Startzeit')), bis: AC.XLS.zeit(wert(z, 'Endzeit')),
        dauerMin: AC.XLS.minuten(wert(z, 'Dauer')), betrag: U.num(wert(z, 'Gehalt')), projekt: txt(z, 'Projekt'), auftraggeber: txt(z, 'Auftraggeber'),
        projektBeschreibung: txt(z, 'Projekt Beschreibung'), beschreibung: txt(z, 'Beschreibung'), ort: txt(z, 'Ort'), zielort: txt(z, 'Zielort'), km: U.num(wert(z, 'Distanz')),
        typ: txt(z, 'Typ'), notizen: txt(z, 'Notizen'), stimmung: txt(z, 'Stimmung'), telefon: txt(z, 'Telefon'), unterschrift: txt(z, 'Unterschrift'),
        todo: [txt(z, 'To-do'), txt(z, 'To-do Beschreibung'), txt(z, 'To-do Fälligkeitsdatum') && 'fällig ' + U.de(AC.XLS.datum(wert(z, 'To-do Fälligkeitsdatum'))), txt(z, 'To-do Status')].filter(Boolean).join(' · ') };
      if (!e.dauerMin && e.von && e.bis) { const [a, b] = [e.von, e.bis].map(t => +t.slice(0, 2) * 60 + +t.slice(3)); e.dauerMin = (b - a + 1440) % 1440; }
      e.key = ZA.schluessel(e); return e;
    });
  },
  /* Text eines Feldes für Rechnung/Info */
  feld(e, k) {
    switch (k) {
      case 'datum': return U.de(e.datum);
      case 'zeit': return e.von ? `${e.von}–${e.bis} Uhr` : '';
      case 'dauer': return e.dauerMin ? ZA.dauerText(e.dauerMin) : '';
      case 'betrag': return e.betrag ? U.eur(e.betrag) : '';
      case 'km': return e.km ? `${U.nf(e.km)} km` : '';
      default: return e[k] || '';
    }
  },
  zeile(e, felder) { const kopf = ['datum', 'zeit', 'dauer'].filter(k => felder.includes(k)).map(k => ZA.feld(e, k)).filter(Boolean).join(', ');
    const rest = felder.filter(k => !['datum', 'zeit', 'dauer'].includes(k)).map(k => ZA.feld(e, k)).filter(Boolean);
    return [kopf, ...rest].filter(Boolean).join('\n').split('\n').map(l => l.trim()).filter(Boolean).join('\n'); },
  /* nur die zum Speichern gewählten Felder behalten */
  speicherbar(e, c) { const o = { key: e.key, datum: e.datum, datei: e.datei, status: e.status, rechnungNr: e.rechnungNr || '', info: e.info || '', bearbeitet: new Date().toISOString() };
    ZA.FELDER.forEach(([k]) => { if (!c.speichern.includes(k)) return; if (k === 'zeit') { o.von = e.von; o.bis = e.bis; } else if (k === 'dauer') o.dauerMin = e.dauerMin; else o[k] = e[k]; });
    return o; },

  /* Rechnungspositionen */
  positionen(list, c) {
    const satz = U.num(c.satz), stunden = list.reduce((s, e) => s + ZA.runde(e.dauerMin, +c.runden), 0) / 60, pos = [];
    const proj = [...new Set(list.map(e => e.projekt).filter(Boolean))].join(', ') || 'Tätigkeit';
    if (c.positionen === 'summe') {
      const text = list.map(e => ZA.zeile(e, c.rechnung).replace(/\n/g, ' · ')).filter(Boolean).join('\n');
      if (c.modus === 'betrag') pos.push({ bez: proj, text, menge: 1, einheit: 'pauschal', preis: U.r2(list.reduce((s, e) => s + U.num(e.betrag), 0)) });
      else pos.push({ bez: proj, text, menge: U.r2(stunden), einheit: 'Std.', preis: satz });
    } else list.forEach(e => {
      const text = ZA.zeile(e, c.rechnung), h = ZA.runde(e.dauerMin, +c.runden) / 60;
      pos.push(c.modus === 'betrag' ? { bez: e.projekt || 'Tätigkeit', text, menge: 1, einheit: 'pauschal', preis: U.num(e.betrag) }
        : { bez: e.projekt || 'Tätigkeit', text, menge: U.r2(h), einheit: 'Std.', preis: satz });
    });
    const km = list.reduce((s, e) => s + U.num(e.km), 0);
    if (c.fahrt && km) pos.push({ bez: 'Fahrtkosten', text: `${list.filter(e => U.num(e.km)).length} Fahrt(en), insgesamt ${U.nf(km)} km`, menge: km, einheit: 'km', preis: U.num(c.kmSatz) });
    return pos;
  },
  /* Info für mich als PDF (bleibt intern) */
  infoPdf(list, c) {
    const ctx = PDF.create('form', { title: 'Zeiterfassung – Info', footer: 'Zeiterfassung · nur für den eigenen Gebrauch' });
    VL.head(ctx, 'Zeiterfassung – Info für mich', `${AC.settings.absender.name} · ${AC.settings.absender.firma}`);
    const felder = c.info.length ? c.info : ['beschreibung'];
    PDF.table(ctx, ['Datum', 'Zeit', 'Dauer', 'Projekt / Auftraggeber', 'Info'], list.map(e => [U.de(e.datum), e.von ? `${e.von}–${e.bis}` : '', e.dauerMin ? ZA.dauerText(e.dauerMin).replace(' Std.', '') : '',
      [e.projekt, e.auftraggeber].filter(Boolean).join('\n'), felder.map(k => { const t = ZA.feld(e, k); return t ? `${ZA.FELDER.find(f => f[0] === k)[1]}: ${t}` : ''; }).filter(Boolean).join('\n')]),
      { size: 9, at: { columnStyles: { 0: { cellWidth: 20 }, 1: { cellWidth: 22 }, 2: { cellWidth: 14 }, 3: { cellWidth: 40 } } } });
    PDF.text(ctx, `Summe: ${list.length} Einträge · ${ZA.dauerText(list.reduce((s, e) => s + e.dauerMin, 0))}`, { size: 9.5, style: 'bold' });
    return PDF.finish(ctx);
  },
};

/* Nach dem Erstellen der Rechnung: Einträge als abgerechnet markieren */
(() => { const orig = R.finalize; R.finalize = async function (d) { const r = await orig.call(this, d);
  if (r && Array.isArray(r.zeitKeys) && r.zeitKeys.length) { const db = await ZA.load(); db.items.forEach(e => { if (r.zeitKeys.includes(e.key)) { e.status = 'abgerechnet'; e.rechnungNr = r.nr; } }); await ZA.save(db); }
  return r; }; })();

AC.views.zeitabrechnung = async (v) => {
  await K.load();
  const c = ZA.cfg(), db = await ZA.load(), gespeichert = new Map(db.items.map(e => [e.key, e]));
  AC.head('Zeitliche Abrechnung', 'Timesheet-Exporte auslesen, auswählen und als Rechnung ablegen',
    `<button class="btn ghost" id="zBack">← Rechnungen</button><label class="btn light" style="cursor:pointer">📂 Export wählen …<input type="file" id="zPick" accept=".xls,.csv,application/vnd.ms-excel,text/csv" multiple class="hidden"></label>`);
  document.getElementById('zBack').onclick = () => AC.go('rechnungen');
  let ordner = await ZA.ordner(); const dateien = ordner ? (await FS.list(ordner)).filter(n => /\.(xls|csv)$/i.test(n)) : [];
  const alle = [], fehler = [];
  for (const n of dateien) { try { (await ZA.einlesen(await FS.file(`${ordner}/${n}`), n)).forEach(e => alle.push(e)); } catch (e) { fehler.push(`${n}: ${e.message}`); } }
  // doppelte Einträge (gleiche Zeit in mehreren Exporten) nur einmal
  const map = new Map(); alle.forEach(e => { if (!map.has(e.key)) map.set(e.key, e); });
  const eintraege = [...map.values()].sort((a, b) => (a.datum + a.von).localeCompare(b.datum + b.von));
  eintraege.forEach(e => { const g = gespeichert.get(e.key); e.status = g ? g.status : 'neu'; e.rechnungNr = g ? g.rechnungNr : ''; e.wahl = g ? (g.status === 'info' ? 'info' : g.status === 'ausgeschlossen' ? 'nein' : 'rechnung') : 'rechnung'; });
  // gespeicherte Einträge, deren Export-Datei nicht mehr da ist, trotzdem zeigen
  db.items.filter(g => !map.has(g.key)).forEach(g => eintraege.push(Object.assign({ dauerMin: 0, betrag: 0, km: 0, wahl: g.status === 'info' ? 'info' : 'rechnung', alt: true }, g)));
  const ag = [...new Set(eintraege.map(e => e.auftraggeber).filter(Boolean))].sort();
  const st = { filter: 'offen', ag: '', kundeId: '' };
  const findeKunde = name => { const n = (name || '').toLowerCase().trim(); return n ? (K.list.find(k => K.name(k).toLowerCase().includes(n) || n.includes(K.name(k).toLowerCase())) || {}).id || '' : ''; };
  if (!c.satz) { const e = eintraege.find(x => x.betrag && x.dauerMin); c.satz = e ? U.r2(e.betrag / (e.dauerMin / 60)) : ((AC.settings.katalog.find(x => /Std/.test(x.einheit)) || {}).preis || 0); }
  const offen = e => e.status === 'neu' || e.status === 'entwurf';
  const sichtbar = () => eintraege.filter(e => (st.filter === 'alle' || offen(e)) && (!st.ag || e.auftraggeber === st.ag));
  const badge = e => e.status === 'abgerechnet' ? `<span class="badge bezahlt">${U.esc(e.rechnungNr)}</span>` : e.status === 'info' ? '<span class="badge">Info</span>'
    : e.status === 'entwurf' ? '<span class="badge offen">im Entwurf</span>' : e.status === 'ausgeschlossen' ? '<span class="badge">ausgeschlossen</span>' : '<span class="badge entwurf">neu</span>';
  const chk = (gruppe, k) => `<input type="checkbox" data-f="${gruppe}|${k}"${c[gruppe].includes(k) ? ' checked' : ''}>`;
  const draw = () => {
    const sicht = sichtbar(), r = sicht.filter(e => e.wahl === 'rechnung' && e.status !== 'abgerechnet'), inf = sicht.filter(e => e.wahl === 'info');
    const stunden = r.reduce((s, e) => s + ZA.runde(e.dauerMin, +c.runden), 0) / 60, km = r.reduce((s, e) => s + U.num(e.km), 0);
    const summe = (c.modus === 'betrag' ? r.reduce((s, e) => s + U.num(e.betrag), 0) : stunden * U.num(c.satz)) + (c.fahrt ? km * U.num(c.kmSatz) : 0);
    if (!st.kundeId) st.kundeId = findeKunde(st.ag || (r[0] || {}).auftraggeber);
    v.innerHTML = `
    <div class="card"><h2>① Timesheet-Exporte</h2>
      ${ordner ? `<p class="small">Ordner im Datenordner: <b>${U.esc(ordner)}</b> · ${dateien.length} Datei${dateien.length === 1 ? '' : 'en'}: ${dateien.map(U.esc).join(', ') || '–'}</p>`
        : `<p class="hint small">Noch kein Ordner „Timesheet“ im Datenordner. Lege die Exporte der Timesheet-App dort ab (<b>AC-Office-Daten\\Timesheet</b>) – oder oben „Export wählen …“, dann legt AC Office den Ordner an und kopiert die Datei hinein.</p>`}
      ${fehler.length ? `<p class="hint small">⚠ ${fehler.map(U.esc).join('<br>')}</p>` : ''}</div>
    <div class="card"><h2>② Einträge – was kommt auf die Rechnung?</h2>
      <div class="row" style="flex-wrap:wrap;gap:8px;margin-bottom:8px">
        <select id="zFil"><option value="offen"${st.filter === 'offen' ? ' selected' : ''}>nur offene</option><option value="alle"${st.filter === 'alle' ? ' selected' : ''}>alle (auch abgerechnet/Info)</option></select>
        <select id="zAg"><option value="">alle Auftraggeber</option>${ag.map(a => `<option${a === st.ag ? ' selected' : ''}>${U.esc(a)}</option>`).join('')}</select>
        <span class="right"></span><button class="btn sm light" data-alle="rechnung">alle → Rechnung</button><button class="btn sm light" data-alle="info">alle → Info</button><button class="btn sm light" data-alle="nein">alle → nicht übernehmen</button></div>
      ${sicht.length && AC.schmal() ? `<div class="mob-list">${sicht.map(e => { const i = eintraege.indexOf(e), fix = e.status === 'abgerechnet';
        return `<div class="mob-tn" style="display:block${fix ? ';opacity:.6' : ''}"><div class="row" style="gap:8px"><b>${U.de(e.datum)}</b><span class="small">${e.von ? `${e.von}–${e.bis}` : ''}${e.dauerMin ? ' · ' + ZA.dauerText(e.dauerMin) : ''}${e.betrag ? ' · ' + U.eur(e.betrag) : ''}${e.km ? ' · ' + U.nf(e.km) + ' km' : ''}</span><span class="right">${badge(e)}</span></div>
          <div class="small" style="margin:4px 0">${U.esc([e.projekt, e.auftraggeber].filter(Boolean).join(' · '))}</div><div class="small muted" style="margin-bottom:6px">${U.esc((e.projektBeschreibung ? e.projektBeschreibung + ' – ' : '') + (e.beschreibung || '')).slice(0, 160)}</div>
          <select data-w="${i}"${fix ? ' disabled' : ''} style="width:100%"><option value="rechnung"${e.wahl === 'rechnung' ? ' selected' : ''}>auf Rechnung</option><option value="info"${e.wahl === 'info' ? ' selected' : ''}>nur Info</option><option value="nein"${e.wahl === 'nein' ? ' selected' : ''}>nicht übernehmen</option></select></div>`; }).join('')}</div>`
      : sicht.length ? `<div class="tw"><table class="t"><thead><tr><th>Verwendung</th><th>Datum</th><th>Zeit</th><th class="num">Dauer</th><th class="num">Betrag</th><th>Projekt / Auftraggeber</th><th>Beschreibung</th><th class="num">km</th><th>Status</th></tr></thead><tbody>
        ${sicht.map(e => { const i = eintraege.indexOf(e), fix = e.status === 'abgerechnet';
          return `<tr${fix ? ' style="opacity:.6"' : ''}><td><select data-w="${i}"${fix ? ' disabled' : ''}><option value="rechnung"${e.wahl === 'rechnung' ? ' selected' : ''}>auf Rechnung</option><option value="info"${e.wahl === 'info' ? ' selected' : ''}>nur Info</option><option value="nein"${e.wahl === 'nein' ? ' selected' : ''}>nicht übernehmen</option></select></td>
          <td>${U.de(e.datum)}</td><td>${e.von ? `${e.von}–${e.bis}` : ''}</td><td class="num">${e.dauerMin ? ZA.dauerText(e.dauerMin).replace(' Std.', '') : ''}</td><td class="num">${e.betrag ? U.eur(e.betrag) : ''}</td>
          <td>${U.esc(e.projekt || '')}${e.auftraggeber ? `<br><span class="small muted">${U.esc(e.auftraggeber)}</span>` : ''}</td>
          <td class="small">${U.esc((e.projektBeschreibung ? e.projektBeschreibung + ' – ' : '') + (e.beschreibung || '')).slice(0, 140)}</td><td class="num">${e.km ? U.nf(e.km) : ''}</td><td>${badge(e)}</td></tr>`; }).join('')}
      </tbody></table></div>` : '<div class="empty">Keine offenen Einträge. 👍</div>'}</div>
    <div class="card"><h2>③ Welche Angaben wohin?</h2>
      <p class="small muted">„Auf Rechnung“ erscheint im Positionstext der Rechnung · „Info für mich“ kommt in die interne Info (PDF und Ablage) · „Speichern“ wird in AC Office aufbewahrt – nicht angehakte Angaben werden nicht gespeichert.</p>
      <div class="tw"><table class="t"><thead><tr><th>Angabe</th><th class="num">Auf Rechnung</th><th class="num">Info für mich</th><th class="num">Speichern</th></tr></thead><tbody>
        ${ZA.FELDER.map(([k, l]) => `<tr><td>${U.esc(l)}</td><td class="num">${chk('rechnung', k)}</td><td class="num">${chk('info', k)}</td><td class="num">${chk('speichern', k)}</td></tr>`).join('')}
      </tbody></table></div></div>
    <div class="card"><h2>④ Abrechnung</h2>
      <div class="grid g4">
        <label class="f" style="grid-column:span 2"><span>Kunde (Rechnungsempfänger) *</span><select id="zK">${K.options(st.kundeId)}</select></label>
        <label class="f"><span>Abrechnen nach</span><select id="zMod"><option value="stunden"${c.modus === 'stunden' ? ' selected' : ''}>Stunden × Stundensatz</option><option value="betrag"${c.modus === 'betrag' ? ' selected' : ''}>Betrag aus Timesheet („Gehalt“)</option></select></label>
        <label class="f"><span>Stundensatz €</span><input type="number" step="0.5" id="zSatz" value="${c.satz}"${c.modus === 'betrag' ? ' disabled' : ''}></label>
        <label class="f"><span>Positionen</span><select id="zPos"><option value="einzeln"${c.positionen === 'einzeln' ? ' selected' : ''}>je Eintrag eine Position</option><option value="summe"${c.positionen === 'summe' ? ' selected' : ''}>zusammengefasst (eine Position)</option></select></label>
        <label class="f"><span>Zeit aufrunden auf</span><select id="zRund">${[[0, 'nicht runden'], [15, '15 Minuten'], [30, '30 Minuten'], [60, 'volle Stunde']].map(([m, t]) => `<option value="${m}"${+c.runden === m ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
        <label class="f"><span>Fahrtkosten €/km</span><input type="number" step="0.01" id="zKm" value="${c.kmSatz}"></label>
        <label class="f" style="align-self:end"><span class="row small" style="gap:6px"><input type="checkbox" id="zFahrt"${c.fahrt ? ' checked' : ''}> Fahrtkosten abrechnen</span></label></div>
      <p style="margin:10px 0 0"><b>${r.length} Einträge auf der Rechnung</b> · ${U.nf(U.r2(stunden))} Std.${km && c.fahrt ? ` · ${U.nf(km)} km` : ''} · <b>${U.eur(summe)}</b> &nbsp;|&nbsp; ${inf.length} als Info</p>
      <div class="row" style="margin-top:12px;flex-wrap:wrap;gap:8px"><button class="btn light" id="zSave">Auswahl speichern</button><button class="btn light" id="zInfo"${inf.length ? '' : ' disabled'}>📄 Info als PDF ablegen</button><button class="btn" id="zRe"${r.length ? '' : ' disabled'}>Rechnungsentwurf erstellen →</button></div>
      <p class="small muted" style="margin:8px 0 0">Der Entwurf öffnet sich im Rechnungs-Editor – dort prüfen und „Rechnung erstellen“: Die Rechnung bekommt ihre Nummer, wird als PDF abgelegt und die Einträge gelten als abgerechnet.</p></div>`;
    const q = id => v.querySelector('#' + id);
    q('zFil').onchange = e => { st.filter = e.target.value; draw(); };
    q('zAg').onchange = e => { st.ag = e.target.value; st.kundeId = findeKunde(st.ag); draw(); };
    v.querySelectorAll('[data-w]').forEach(s => s.onchange = () => { eintraege[+s.dataset.w].wahl = s.value; draw(); });
    v.querySelectorAll('[data-alle]').forEach(b => b.onclick = () => { sichtbar().forEach(e => { if (e.status !== 'abgerechnet') e.wahl = b.dataset.alle; }); draw(); });
    v.querySelectorAll('[data-f]').forEach(x => x.onchange = () => { const [g, k] = x.dataset.f.split('|'); c[g] = x.checked ? [...new Set([...c[g], k])] : c[g].filter(y => y !== k); });
    q('zK').onchange = e => { st.kundeId = e.target.value; };
    q('zMod').onchange = e => { c.modus = e.target.value; draw(); };
    q('zSatz').onchange = e => { c.satz = U.num(e.target.value); draw(); };
    q('zPos').onchange = e => { c.positionen = e.target.value; };
    q('zRund').onchange = e => { c.runden = +e.target.value; draw(); };
    q('zKm').onchange = e => { c.kmSatz = U.num(e.target.value); draw(); };
    q('zFahrt').onchange = e => { c.fahrt = e.target.checked; draw(); };
    q('zSave').onclick = async () => { await speichern(); AC.toast('Auswahl gespeichert'); draw(); };
    q('zInfo').onclick = async () => { const list = sichtbar().filter(e => e.wahl === 'info'); await speichern();
      const doc = ZA.infoPdf(list, c), name = `zeitabrechnung/info/Info_${U.today()}_${U.uid().slice(0, 4)}.pdf`;
      await AC.preview(doc, 'Zeiterfassung – Info', async () => { await FS.write(name, doc.output('blob')); AC.toast('Abgelegt: ' + name); }); draw(); };
    q('zRe').onclick = async () => {
      const list = sichtbar().filter(e => e.wahl === 'rechnung' && e.status !== 'abgerechnet');
      if (!st.kundeId) return AC.toast('Bitte den Kunden (Rechnungsempfänger) wählen', true);
      if (c.modus === 'stunden' && !U.num(c.satz)) return AC.toast('Bitte einen Stundensatz eintragen', true);
      list.forEach(e => { e.status = 'entwurf'; }); await speichern();
      const von = list[0].datum, bis = list[list.length - 1].datum;
      AC.go('rechnungEdit', null, { kundeId: st.kundeId, bezug: `Zeitliche Abrechnung ${von === bis ? 'vom ' + U.de(von) : U.de(von) + ' – ' + U.de(bis)}`,
        leistungVon: von, leistungBis: bis !== von ? bis : '', positionen: ZA.positionen(list, c), zeitKeys: list.map(e => e.key) });
    };
  };
  /* Auswahl + gewählte Felder speichern (Einträge „nicht übernehmen“ nur mit Datum und Status) */
  async function speichern() {
    AC.settings.zeitabrechnung = c; await AC.saveSettings();
    const neu = await ZA.load(), idx = new Map(neu.items.map((e, i) => [e.key, i]));
    eintraege.forEach(e => { if (e.status === 'abgerechnet' || e.alt) return;
      const status = e.wahl === 'info' ? 'info' : e.wahl === 'nein' ? 'ausgeschlossen' : e.status === 'entwurf' ? 'entwurf' : null;
      if (!status) return; e.status = status;
      const o = ZA.speicherbar(e, c); if (status === 'info') o.info = ZA.zeile(e, c.info);
      if (status === 'ausgeschlossen') Object.keys(o).forEach(k => { if (!['key', 'datum', 'datei', 'status', 'bearbeitet'].includes(k)) delete o[k]; });
      if (idx.has(e.key)) neu.items[idx.get(e.key)] = o; else neu.items.push(o); });
    dateien.forEach(n => { neu.dateien[n] = neu.dateien[n] || { gelesen: new Date().toISOString() }; });
    await ZA.save(neu);
  }
  draw();
  /* Export von Hand wählen → in den Timesheet-Ordner kopieren */
  document.getElementById('zPick').onchange = async ev => {
    const files = [...ev.target.files]; if (!files.length) return;
    ordner = ordner || 'Timesheet';
    for (const f of files) { try { await ZA.einlesen(f, f.name); await FS.write(`${ordner}/${f.name}`, f); } catch (e) { AC.toast(`${f.name}: ${e.message}`, true); return; } }
    AC.toast(`${files.length} Export${files.length === 1 ? '' : 'e'} übernommen`); AC.go('zeitabrechnung');
  };
};
