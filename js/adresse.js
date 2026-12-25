/* =====================================================================
   AC Office – Adresse in Vorlagen übernehmen (adresse.js)
   Ändert man unter „Einstellungen → Absender“ die Anschrift, ersetzt dieser
   Teil die alte Anschrift in den Dateivorlagen (Word, Excel, PowerPoint,
   HTML, Kontaktkarte .vcf) und erzeugt den Kontakt-QR-Code neu.
   Bearbeitet werden nur „schulungsunterlagen“ und selbst gewählte Ordner –
   Rechnungen, Angebote, Mahnungen usw. bleiben immer unverändert.
   Vor jeder Änderung landet das Original in „sicherung_adresse/<Zeitpunkt>“.
   ===================================================================== */
'use strict';
const ADR = AC.ADR = {
  FELDER: ['strasse', 'plz', 'ort'],
  nur: a => ({ strasse: String(a?.strasse || '').trim(), plz: String(a?.plz || '').trim(), ort: String(a?.ort || '').trim() }),
  voll: a => !!(a && a.strasse && a.plz && a.ort),
  gleich: (a, b) => ADR.FELDER.every(f => a[f] === b[f]),
  zeile: a => `${a.strasse}, ${a.plz} ${a.ort}`,
  kurz: s => s.replace(/stra(?:ß|ss)e(?=\s|$)/g, 'str.').replace(/Stra(?:ß|ss)e(?=\s|$)/g, 'Str.'),
  /* Schreibweisen der Straße: Musterstraße / Musterstrasse / Musterstr. */
  varianten(s) {
    const m = s.match(/^(.*?)(stra(?:ß|ss)e|str\.)(\s.*|)$/i); if (!m) return [s];
    const e = m[2][0]; return [...new Set([s, ...['traße', 'trasse', 'tr.'].map(x => m[1] + e + x + m[3])])];
  },
  re: s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s\\u00a0]+'),
  /* alle Fundstellen in einem Text: [{ von, bis, neu }] */
  suche(text, alt, neu) {
    const f = [], add = (rx, n) => { for (const m of text.matchAll(rx)) f.push({ von: m.index, bis: m.index + m[0].length, neu: n }); };
    add(new RegExp(`(?<![\\p{L}\\d])(?:${ADR.varianten(alt.strasse).map(ADR.re).join('|')})(?![\\p{L}\\d])`, 'gu'), neu.strasse);
    add(new RegExp(`(?<!\\d)${ADR.re(alt.plz + ' ' + alt.ort)}(?![\\p{L}\\d-])`, 'gu'), `${neu.plz} ${neu.ort}`);
    /* Ortsangabe vor dem Datum, z. B. „Musterstadt, den …“ am Zeilenanfang */
    if (alt.ort !== neu.ort) add(new RegExp(`(?<=^|\\n)${ADR.re(alt.ort)}(?=,[\\s\\u00a0]*(?:den\\b|\\d|$|\\n))`, 'gu'), neu.ort);
    f.sort((a, b) => a.von - b.von);
    return f.filter((x, i) => !i || x.von >= f[i - 1].bis);
  },
  ersetze(text, alt, neu) { const f = ADR.suche(text, alt, neu); let t = text; for (const x of [...f].reverse()) t = t.slice(0, x.von) + x.neu + t.slice(x.bis); return [t, f.length]; },
  ortRest: (text, alt, neu) => alt.ort === neu.ort ? 0 : [...text.matchAll(new RegExp(`(?<![\\p{L}\\d-])${ADR.re(alt.ort)}(?![\\p{L}\\d-])`, 'gu'))].length,

  /* ---------- Office-Dateien (ZIP mit XML) ---------- */
  dec: s => s.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1)) : { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e.toLowerCase()]),
  enc: s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
  /* Text steht in Word oft auf mehrere Abschnitte (Runs) verteilt – deshalb absatzweise suchen */
  xml(x, alt, neu) {
    const rx = /<((?:\w+:)?(?:t|v|oddHeader|oddFooter|evenHeader|evenFooter|firstHeader|firstFooter))((?:\s[^>]*)?)>([^<]*)<\/\1>|<\/(?:w:p|a:p|si|c)>|<w:(?:br|tab|cr)\b[^>]*>|<a:br\b/g, k = []; let text = '';
    for (const m of x.matchAll(rx)) {
      if (m[1] === undefined) { text += '\n'; continue; }
      const t = ADR.dec(m[3]), start = m.index + m[0].indexOf('>') + 1; k.push({ von: text.length, bis: text.length + t.length, a: start, e: start + m[3].length, t, attr: m[2] }); text += t;
      if (!/^(w|a):t$|^t$/.test(m[1])) text += '\n';
    }
    const f = ADR.suche(text, alt, neu); const rest = ADR.ortRest(ADR.ersetze(text, alt, neu)[0], alt, neu); if (!f.length) return [x, 0, rest];
    for (const h of [...f].reverse()) { let erster = true;
      const bet = k.filter(n => n.von < h.bis && n.bis > h.von);
      for (const n of bet) { const a = Math.max(0, h.von - n.von), b = Math.min(n.bis, h.bis) - n.von; n.neu = (n.neu ?? n.t).slice(0, a) + (erster ? h.neu : '') + (n.neu ?? n.t).slice(b); erster = false; } }
    let out = x; for (const n of [...k].reverse()) if (n.neu !== undefined) out = out.slice(0, n.a) + ADR.enc(n.neu) + out.slice(n.e);
    return [out, f.length, rest];
  },
  strom: async (daten, s) => new Uint8Array(await new Response(new Blob([daten]).stream().pipeThrough(s)).arrayBuffer()),
  /* ZIP lesen und schreiben; unveränderte Teile werden Byte für Byte übernommen */
  zipLesen(buf) {
    const d = new DataView(buf.buffer, buf.byteOffset, buf.length); let e = buf.length - 22; while (e >= 0 && d.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw new Error('keine gültige Office-Datei');
    const n = d.getUint16(e + 10, true); let p = d.getUint32(e + 16, true); const r = [];
    for (let i = 0; i < n; i++) { if (d.getUint32(p, true) !== 0x02014b50) throw new Error('Office-Datei beschädigt');
      const nl = d.getUint16(p + 28, true), xl = d.getUint16(p + 30, true), cl = d.getUint16(p + 32, true), lo = d.getUint32(p + 42, true), gr = d.getUint32(p + 20, true), ab = lo + 30 + d.getUint16(lo + 26, true) + d.getUint16(lo + 28, true);
      r.push({ name: new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nl)), nb: buf.slice(p + 46, p + 46 + nl), flag: d.getUint16(p + 8, true) & ~8, art: d.getUint16(p + 10, true), zeit: d.getUint32(p + 12, true), crc: d.getUint32(p + 16, true), roh: buf.subarray(ab, ab + gr), gross: d.getUint32(p + 24, true), ext: d.getUint32(p + 38, true) });
      p += 46 + nl + xl + cl; }
    return r;
  },
  zipSchreiben(teile) {
    const out = [], cen = []; let off = 0;
    for (const t of teile) {
      const l = new DataView(new ArrayBuffer(30)), c = new DataView(new ArrayBuffer(46));
      l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true);
      for (const [v, o] of [[l, 6], [c, 8]]) { v.setUint16(o, t.flag, true); v.setUint16(o + 2, t.art, true); v.setUint32(o + 4, t.zeit, true); v.setUint32(o + 8, t.crc, true); v.setUint32(o + 12, t.roh.length, true); v.setUint32(o + 16, t.gross, true); v.setUint16(o + 20, t.nb.length, true); }
      c.setUint32(38, t.ext, true); c.setUint32(42, off, true);
      out.push(new Uint8Array(l.buffer), t.nb, t.roh); cen.push(new Uint8Array(c.buffer), t.nb); off += 30 + t.nb.length + t.roh.length;
    }
    const cs = cen.reduce((s, x) => s + x.length, 0), e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, teile.length, true); e.setUint16(10, teile.length, true); e.setUint32(12, cs, true); e.setUint32(16, off, true);
    return new Blob([...out, ...cen, new Uint8Array(e.buffer)]);
  },
  async office(datei, alt, neu) {
    const teile = ADR.zipLesen(new Uint8Array(await datei.arrayBuffer())); let n = 0, rest = 0;
    for (const t of teile) { if (!/\.xml$/i.test(t.name) || !/^(word|xl|ppt)\//.test(t.name)) continue;
      if (t.art !== 8 && t.art !== 0) throw new Error('unbekannte Komprimierung');
      const b = t.art ? await ADR.strom(t.roh, new DecompressionStream('deflate-raw')) : t.roh, [x, z, r] = ADR.xml(new TextDecoder('utf-8', { ignoreBOM: true }).decode(b), alt, neu); rest += r;
      if (z) { const nb = new TextEncoder().encode(x); t.crc = AC.ZIP.crc(nb); t.gross = nb.length; t.art = 8; t.roh = await ADR.strom(nb, new CompressionStream('deflate-raw')); n += z; } }
    return { n, rest, blob: n ? ADR.zipSchreiben(teile) : null };
  },

  /* ---------- Kontaktkarte und QR-Code ---------- */
  telNr: t => String(t || '').replace(/\(0\)/g, '').replace(/[^\d+]/g, ''),
  vcard(a) {
    const e = s => String(s || '').replace(/([\\,;])/g, '\\$1'), t = String(a.name || '').trim().split(/\s+/), nach = t.pop() || '';
    return ['BEGIN:VCARD', 'VERSION:3.0', `N:${e(nach)};${e(t.join(' '))}`, `FN:${e(a.name)}`, `ORG:${e(a.firma)}`, `TITLE:${e(String(a.titel || '').split('·')[0].trim())}`, a.tel && `TEL;TYPE=WORK:${ADR.telNr(a.tel)}`, a.mobil && `TEL;TYPE=CELL:${ADR.telNr(a.mobil)}`,
      a.mail && `EMAIL:${a.mail}`, `ADR:;;${e(ADR.kurz(a.strasse))};${e(a.ort)};;${e(a.plz)};Deutschland`, 'END:VCARD'].filter(Boolean).join('\r\n');
  },
  vcf(text, alt, neu) {
    let n = 0; const st = ADR.varianten(alt.strasse), t = text.replace(/^(ADR[^:\r\n]*:)([^\r\n]*)/gm, (z, k, w) => { if (!w.includes(alt.plz) || !st.some(s => w.includes(s))) return z; n++;
      const p = w.split(';'); p[2] = ADR.kurz(neu.strasse); p[3] = neu.ort; p[5] = neu.plz; return k + p.join(';'); });
    return [t, n];
  },
  istQr: name => /qr[-_ ]?kontakt.*\.png$/i.test(name),
  /* neuer Code in gleicher Größe; das Wappen in der Mitte wird aus dem alten Bild übernommen */
  async qr(datei) {
    const bmp = await createImageBitmap(datei), S = bmp.width; if (S !== bmp.height || S < 200) return null;
    const alt = new OffscreenCanvas(S, S), ax = alt.getContext('2d'); ax.fillStyle = '#fff'; ax.fillRect(0, 0, S, S); ax.drawImage(bmp, 0, 0);
    const q = qrcode(0, 'Q'); q.addData(unescape(encodeURIComponent(ADR.vcard(AC.settings.absender))), 'Byte'); q.make();
    const z = q.getModuleCount(), px = Math.floor(S / (z + 8)); if (px < 3) return null;
    const c = new OffscreenCanvas(S, S), x = c.getContext('2d'), o = Math.floor((S - z * px) / 2); x.fillStyle = '#fff'; x.fillRect(0, 0, S, S); x.fillStyle = '#1c1d1c';
    for (let r = 0; r < z; r++) for (let s = 0; s < z; s++) if (q.isDark(r, s)) x.fillRect(o + s * px, o + r * px, px, px);
    const w = Math.round(S * 0.226), h = Math.round(S * 0.236), lx = Math.round((S - w) / 2), ly = Math.round((S - h) / 2 - S * 0.0026); x.drawImage(alt, lx, ly, w, h, lx, ly, w, h);
    const p1 = ax.getImageData(0, 0, S, S).data, p2 = x.getImageData(0, 0, S, S).data; let ab = 0; for (let i = 0; i < p1.length; i += 4) if ((p1[i] > 127) !== (p2[i] > 127)) ab++;
    return ab < S * S * 0.001 ? null : c.convertToBlob({ type: 'image/png' }); // null = Code ist schon aktuell
  },

  /* ---------- Ablauf ---------- */
  async dateien(dir, pfad = '') { const r = []; for await (const [n, h] of dir.entries()) { if (h.kind === 'directory') { if (!/^(sicherung_adresse|AC-Sicherung|AC-Office-Sicherung.*)$/i.test(n)) r.push(...await ADR.dateien(h, pfad + n + '/')); } else if (!n.startsWith('~$')) r.push({ pfad: pfad + n, h }); } return r; },
  /* prüft einen Ordner, ändert nichts */
  async pruefen(dir, alt, neu, melde) {
    const e = { treffer: [], pdf: [], ort: [], fehler: [], folien: [] }, alle = await ADR.dateien(dir); let i = 0;
    for (const d of alle) { melde && melde(++i, alle.length); const x = d.pfad.split('.').pop().toLowerCase();
      try {
        if (['docx', 'xlsx', 'xlsm', 'pptx', 'dotx', 'potx', 'xltx'].includes(x)) { const r = await ADR.office(await d.h.getFile(), alt, neu); if (r.n) { e.treffer.push({ ...d, n: r.n, blob: r.blob }); if (/^po?p?tx$|^potx$/.test(x)) e.folien.push(d.pfad); } if (r.rest) e.ort.push(d.pfad); }
        else if (['html', 'htm', 'vcf'].includes(x)) { const b = new Uint8Array(await (await d.h.getFile()).arrayBuffer()); let t; try { t = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b); } catch (z) { e.fehler.push(`${d.pfad} (Zeichensatz nicht UTF-8)`); continue; }
          const [t2, n] = x === 'vcf' ? ADR.vcf(t, alt, neu) : ADR.ersetze(t, alt, neu); if (n) e.treffer.push({ ...d, n, blob: new Blob([t2]) }); if (x !== 'vcf' && ADR.ortRest(t2, alt, neu)) e.ort.push(d.pfad); }
        else if (ADR.istQr(d.pfad.split('/').pop())) { const b = await ADR.qr(await d.h.getFile()); if (b) e.treffer.push({ ...d, n: 1, blob: b, qr: true }); }
        else if (x === 'pdf') e.pdf.push(d.pfad);
      } catch (z) { e.fehler.push(`${d.pfad} (${z.message})`); } }
    return e;
  },
  liste: (t, l, hinweis = '') => l.length ? `<details style="margin-top:8px"${l.length < 6 ? ' open' : ''}><summary><b>${t} (${l.length})</b></summary>${hinweis ? `<p class="small muted">${hinweis}</p>` : ''}<ul class="small" style="max-height:180px;overflow:auto">${l.map(x => `<li>${U.esc(x)}</li>`).join('')}</ul></details>` : '',
  hinweise: e => ADR.liste('PDF-Dateien – bitte selbst prüfen', e.pdf, 'PDFs (z. B. Visitenkarten, Notizblöcke) kann die App nicht umschreiben. Steht dort deine Anschrift oder der Kontakt-QR-Code, müssen sie neu erstellt werden.')
    + ADR.liste('PowerPoint: QR-Code von Hand tauschen', e.folien, 'Der Text wird geändert. Ein QR-Code-Bild auf der Folie enthält aber noch die alte Anschrift – durch das neue QR-Bild ersetzen.')
    + ADR.liste('Alter Ort kommt noch einzeln im Text vor', e.ort, 'Einzelne Ortsnamen im Fließtext bleiben stehen, weil sie auch absichtlich dort stehen können.')
    + ADR.liste('Nicht lesbar – unverändert', e.fehler),
  async lauf(dir, ordner, alt, neu) {
    AC.toast(`Prüfe „${ordner}“ …`); const e = await ADR.pruefen(dir, alt, neu);
    if (!e.treffer.length) { await AC.dialog('Nichts zu ändern', `<p>In „${U.esc(ordner)}“ steht „${U.esc(ADR.zeile(alt))}“ in keiner bearbeitbaren Vorlage.</p>${ADR.hinweise(e)}`, [['OK', true]]); return { n: 0, ok: !e.fehler.length }; }
    const ja = await AC.dialog('Adresse in Vorlagen übernehmen', `<p>Alt: <b>${U.esc(ADR.zeile(alt))}</b><br>Neu: <b>${U.esc(ADR.zeile(neu))}</b></p>${ADR.liste('Diese Vorlagen werden geändert', e.treffer.map(t => t.pfad + (t.qr ? ' – QR-Code neu' : ` – ${t.n}×`)))}
      <p class="small muted">Die Originale werden vorher im Datenordner unter „sicherung_adresse“ gesichert. Bereits erstellte Rechnungen, Angebote und Mahnungen bleiben unverändert. Bitte Word, Excel und PowerPoint vorher schließen.</p>${ADR.hinweise(e)}`, [['Abbrechen', false, 'light'], [`${e.treffer.length} Dateien ändern`, true]]);
    if (!ja) return null;
    const st = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace('T', '_').replace(/:/g, ''), basis = `sicherung_adresse/${st}/${UL.folder(ordner)}`; let n = 0; const fehl = [];
    for (const t of e.treffer) { try { await FS.write(`${basis}/${t.pfad}`, await (await t.h.getFile()).arrayBuffer()); const w = await t.h.createWritable(); await w.write(t.blob); await w.close(); n++; } catch (z) { fehl.push(`${t.pfad} (${z.message})`); } }
    await AC.dialog(fehl.length ? 'Teilweise übernommen' : 'Adresse übernommen', `<p><b>${n} von ${e.treffer.length} Dateien</b> haben jetzt die neue Anschrift. Originale: <code>${U.esc(basis)}</code></p>${ADR.liste('Nicht geändert – Datei evtl. noch geöffnet', fehl)}${ADR.hinweise(e)}`, [['OK', true]]);
    return { n, ok: !fehl.length };
  },
  /* Vorlagen im Datenordner; merkt sich, welche Anschrift dort steht */
  async uebernehmen(alt) {
    const neu = ADR.nur(AC.settings.absender); if (!ADR.voll(neu)) { AC.toast('Bitte Straße, PLZ und Ort vollständig eintragen.', true); return; }
    const r = await ADR.lauf(await FS.dir(UL.BASE), 'schulungsunterlagen', alt, neu); if (!r) return;
    if (r.ok) { AC.settings.vorlagenAdresse = neu; if (!ADR.gleich(alt, neu)) AC.settings.vorlagenAdresseAlt = alt; await AC.saveSettings(); }
  },
  /* nach dem Speichern der Einstellungen: „vorher“ ist der Absender vor der Änderung */
  async nachSpeichern(vorher) {
    const neu = ADR.nur(AC.settings.absender), alt = ADR.nur(AC.settings.vorlagenAdresse || vorher); if (!ADR.voll(alt) || !ADR.voll(neu) || ADR.gleich(alt, neu)) return;
    if (!AC.settings.vorlagenAdresse) { AC.settings.vorlagenAdresse = alt; await AC.saveSettings(); }
    await ADR.uebernehmen(alt);
  },
  /* Knopf in den Einstellungen: alte Anschrift abfragen, Datenordner oder anderer Ordner */
  async knopf() {
    const neu = ADR.nur(AC.settings.absender), da = ADR.nur(AC.settings.vorlagenAdresse), v = ADR.voll(da) && !ADR.gleich(da, neu) ? da : ADR.nur(AC.settings.vorlagenAdresseAlt), o = U.clone(v); if (!ADR.voll(neu)) { AC.toast('Bitte zuerst Straße, PLZ und Ort eintragen und speichern.', true); return; }
    const p = AC.dialog('Adresse in Vorlagen übernehmen', `<p>Neue Anschrift: <b>${U.esc(ADR.zeile(neu))}</b></p><p>Welche alte Anschrift soll ersetzt werden?</p><div class="grid g4" id="adrAlt">${AC.F.input('Straße', 'strasse', v.strasse, { span: 2 })}${AC.F.input('PLZ', 'plz', v.plz)}${AC.F.input('Ort', 'ort', v.ort)}</div>
      <p class="small muted">„Anderer Ordner“ ist für Vorlagen außerhalb des Datenordners, z. B. Geschäft\\AC-Security_Vorlagenpaket.</p>`, [['Abbrechen', null, 'light'], ['Anderer Ordner …', 'ordner', 'light'], ['Vorlagen im Datenordner', 'daten']]);
    AC.F.bind(document.getElementById('adrAlt'), o); const w = await p; if (!w) return;
    const alt = ADR.nur(o); if (!ADR.voll(alt) || ADR.gleich(alt, neu)) { AC.toast('Bitte die alte Anschrift vollständig eintragen.', true); return; }
    if (w === 'daten') return ADR.uebernehmen(alt);
    let h; try { h = await window.showDirectoryPicker({ id: 'ac-vorlagen', mode: 'readwrite' }); } catch (e) { return; }
    /* Schutz: nicht den Datenordner selbst oder einen Ordner mit Belegen darin bearbeiten */
    const imDaten = await FS.root.resolve(h), umfasst = await h.resolve(FS.root);
    if (umfasst || (imDaten && imDaten[0] !== UL.BASE)) { AC.toast('Bitte nur einen reinen Vorlagenordner wählen – nicht den Datenordner mit Rechnungen.', true); return; }
    await ADR.lauf(h, h.name, alt, neu);
  },
};
