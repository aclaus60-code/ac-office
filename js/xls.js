/* =====================================================================
   AC Office – Excel-Dateien lesen (xls.js)
   Kleiner, eigener Leser für .xls (Excel 97–2003, BIFF8 im OLE-Container)
   und – als Ausweichweg – für .csv. Liefert die erste Tabelle als Zeilen.
   Ohne fremde Bibliothek, läuft komplett im Browser.
   ===================================================================== */
'use strict';
AC.XLS = {
  /* Datei (File/Blob) → { blatt, zeilen: [[…], …] } */
  async lesen(file) {
    const buf = await file.arrayBuffer(), u8 = new Uint8Array(buf);
    if (u8[0] === 0xD0 && u8[1] === 0xCF && u8[2] === 0x11 && u8[3] === 0xE0) return AC.XLS.biff(AC.XLS.cfbStream(buf, ['Workbook', 'Book']));
    if (u8[0] === 0x50 && u8[1] === 0x4B) throw new Error('Das ist eine .xlsx-Datei. Bitte in der Timesheet-App als „Excel (.xls)“ oder „CSV“ exportieren.');
    return { blatt: file.name, zeilen: AC.XLS.csv(new TextDecoder('utf-8').decode(u8)) };
  },

  /* ---------- OLE-Container (Compound File Binary) ---------- */
  cfbStream(buf, namen) {
    const dv = new DataView(buf), u32 = o => dv.getUint32(o, true), u16 = o => dv.getUint16(o, true);
    const ss = 1 << u16(0x1E), mss = 1 << u16(0x20), cutoff = u32(0x38);
    const sec = n => 512 + n * ss;
    // DIFAT → FAT
    const difat = []; for (let i = 0; i < 109; i++) { const s = u32(0x4C + i * 4); if (s < 0xFFFFFFFA) difat.push(s); }
    let dsec = u32(0x44); for (let n = u32(0x48); n > 0 && dsec < 0xFFFFFFFA; n--) {
      for (let i = 0; i < ss / 4 - 1; i++) { const s = u32(sec(dsec) + i * 4); if (s < 0xFFFFFFFA) difat.push(s); } dsec = u32(sec(dsec) + ss - 4); }
    const fat = []; difat.forEach(s => { for (let i = 0; i < ss / 4; i++) fat.push(u32(sec(s) + i * 4)); });
    const kette = (start, tab) => { const k = []; let s = start, n = 0; while (s < 0xFFFFFFFA && n++ < 1e6) { k.push(s); s = tab[s]; } return k; };
    const lies = (start, groesse) => { const out = new Uint8Array(kette(start, fat).length * ss); let o = 0;
      kette(start, fat).forEach(s => { out.set(new Uint8Array(buf, sec(s), Math.min(ss, buf.byteLength - sec(s))), o); o += ss; }); return groesse == null ? out : out.subarray(0, groesse); };
    // Verzeichnis
    const dir = lies(u32(0x30)), ddv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength), eintraege = [];
    for (let o = 0; o + 128 <= dir.length; o += 128) {
      const len = ddv.getUint16(o + 0x40, true); if (!len) continue;
      let name = ''; for (let i = 0; i < len / 2 - 1; i++) name += String.fromCharCode(ddv.getUint16(o + i * 2, true));
      eintraege.push({ name, typ: dir[o + 0x42], start: ddv.getUint32(o + 0x74, true), groesse: ddv.getUint32(o + 0x78, true) });
    }
    const e = eintraege.find(x => x.typ === 2 && namen.includes(x.name)); if (!e) throw new Error('Keine Excel-Tabelle in der Datei gefunden.');
    if (e.groesse >= cutoff) return lies(e.start, e.groesse);
    // kleiner Datenstrom: Mini-Stream
    const root = eintraege.find(x => x.typ === 5), mini = lies(root.start, root.groesse);
    const mfat = []; if (u32(0x40)) { const m = lies(u32(0x3C)), mdv = new DataView(m.buffer, m.byteOffset, m.byteLength); for (let i = 0; i < m.length / 4; i++) mfat.push(mdv.getUint32(i * 4, true)); }
    const k = kette(e.start, mfat), out = new Uint8Array(k.length * mss); k.forEach((s, i) => out.set(mini.subarray(s * mss, s * mss + mss), i * mss));
    return out.subarray(0, e.groesse);
  },

  /* ---------- BIFF8: erste Tabelle auslesen ---------- */
  biff(d) {
    const dv = new DataView(d.buffer, d.byteOffset, d.byteLength), recs = [];
    for (let o = 0; o + 4 <= d.length;) { const typ = dv.getUint16(o, true), len = dv.getUint16(o + 2, true); recs.push({ typ, o: o + 4, len }); o += 4 + len; }
    const u16 = o => dv.getUint16(o, true), u32 = o => dv.getUint32(o, true), f64 = o => dv.getFloat64(o, true);
    // Blätter (BOUNDSHEET) und gemeinsame Zeichenketten (SST + CONTINUE)
    const blaetter = []; let sst = [];
    recs.forEach((r, i) => {
      if (r.typ === 0x0085) { const cch = d[r.o + 6], hi = d[r.o + 7] & 1; let n = ''; for (let j = 0; j < cch; j++) n += String.fromCharCode(hi ? u16(r.o + 8 + j * 2) : d[r.o + 8 + j]); blaetter.push({ pos: u32(r.o), art: d[r.o + 5], name: n }); }
      if (r.typ === 0x00FC) { const teile = [d.subarray(r.o, r.o + r.len)]; for (let j = i + 1; j < recs.length && recs[j].typ === 0x003C; j++) teile.push(d.subarray(recs[j].o, recs[j].o + recs[j].len)); sst = AC.XLS.sst(teile); }
    });
    const blatt = blaetter.find(b => b.art === 0) || blaetter[0];
    const start = blatt ? recs.findIndex(r => r.o - 4 === blatt.pos) : 0;
    const zeilen = [], setz = (r, c, v) => { (zeilen[r] = zeilen[r] || [])[c] = v; };
    const rk = v => { let x; if (v & 2) x = v >> 2; else { const b = new DataView(new ArrayBuffer(8)); b.setUint32(4, v & 0xFFFFFFFC, true); x = b.getFloat64(0, true); } return v & 1 ? x / 100 : x; };
    let offeneFormel = null;
    for (let i = Math.max(start + 1, 0); i < recs.length; i++) {
      const { typ, o, len } = recs[i];
      if (typ === 0x000A) break;                                   // EOF des Blatts
      if (typ === 0x00FD) setz(u16(o), u16(o + 2), sst[u32(o + 6)] ?? '');
      else if (typ === 0x0203) setz(u16(o), u16(o + 2), f64(o + 6));
      else if (typ === 0x027E) setz(u16(o), u16(o + 2), rk(dv.getInt32(o + 6, true)));
      else if (typ === 0x00BD) { const r = u16(o), c0 = u16(o + 2), n = (len - 6) / 6; for (let j = 0; j < n; j++) setz(r, c0 + j, rk(dv.getInt32(o + 4 + j * 6 + 2, true))); }
      else if (typ === 0x0204 || typ === 0x00D6) { const cch = u16(o + 6), hi = d[o + 8] & 1; let s = ''; for (let j = 0; j < cch; j++) s += String.fromCharCode(hi ? u16(o + 9 + j * 2) : d[o + 9 + j]); setz(u16(o), u16(o + 2), s); }
      else if (typ === 0x0205) setz(u16(o), u16(o + 2), d[o + 7] ? null : !!d[o + 6]);
      else if (typ === 0x0006) { const r = u16(o), c = u16(o + 2);
        if (u16(o + 12) === 0xFFFF) { if (d[o + 6] === 0) offeneFormel = [r, c]; else if (d[o + 6] === 1) setz(r, c, !!d[o + 8]); }
        else setz(r, c, f64(o + 6)); }
      else if (typ === 0x0207 && offeneFormel) { const cch = u16(o), hi = d[o + 2] & 1; let s = ''; for (let j = 0; j < cch; j++) s += String.fromCharCode(hi ? u16(o + 3 + j * 2) : d[o + 3 + j]); setz(offeneFormel[0], offeneFormel[1], s); offeneFormel = null; }
    }
    return { blatt: blatt ? blatt.name : '', zeilen: Array.from(zeilen, z => Array.from(z || [], v => v === undefined ? '' : v)) };
  },
  /* SST über CONTINUE-Grenzen hinweg lesen (BIFF8-Regeln für geteilte Zeichenketten) */
  sst(teile) {
    let t = 0, p = 0; const b = () => teile[t];
    const weiter = () => { if (p >= b().length && t < teile.length - 1) { t++; p = 0; } };
    const byte = () => { weiter(); return b()[p++]; };
    const u16 = () => byte() | (byte() << 8), u32 = () => (u16() | (u16() << 16)) >>> 0;
    const skip = n => { while (n > 0) { weiter(); const k = Math.min(n, b().length - p); p += k; n -= k; if (k === 0) break; } };
    u32(); const anzahl = u32(), out = [];
    for (let i = 0; i < anzahl && (t < teile.length - 1 || p < b().length); i++) {
      const cch = u16(), flags = byte(); let hi = flags & 1;
      const runs = flags & 8 ? u16() : 0, ext = flags & 4 ? u32() : 0;
      let s = '';
      for (let j = 0; j < cch; j++) {
        if (p >= b().length && t < teile.length - 1) { t++; p = 0; hi = b()[p++] & 1; }   // neue CONTINUE: Kennbyte
        s += String.fromCharCode(hi ? (b()[p++] | (b()[p++] << 8)) : b()[p++]);
      }
      skip(runs * 4 + ext); out.push(s);
    }
    return out;
  },

  /* ---------- CSV (Trennzeichen ; oder ,) ---------- */
  csv(text) {
    text = text.replace(/^﻿/, ''); const sep = (text.split('\n')[0].match(/;/g) || []).length >= (text.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
    const rows = []; let row = [], f = '', q = false;
    for (let i = 0; i < text.length; i++) { const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
      else if (c === '"') q = true; else if (c === sep) { row.push(f); f = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; } else f += c; }
    if (f || row.length) { row.push(f); rows.push(row); }
    return rows.filter(r => r.some(x => String(x).trim()));
  },
  /* Excel-Datum (Seriennummer) → 'JJJJ-MM-TT' bzw. 'HH:MM' */
  datum: v => { if (typeof v !== 'number') { const m = String(v || '').match(/(\d{1,2})\.(\d{1,2})\.(\d{2,4})/); return m ? `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : (/^\d{4}-\d{2}-\d{2}/.test(String(v)) ? String(v).slice(0, 10) : ''); }
    return new Date(Date.UTC(1899, 11, 30) + Math.round(v * 864e5)).toISOString().slice(0, 10); },
  zeit: v => { if (typeof v !== 'number') { const m = String(v || '').match(/(\d{1,2}):(\d{2})/); return m ? m[1].padStart(2, '0') + ':' + m[2] : ''; }
    const min = Math.round((v % 1) * 1440) % 1440; return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0'); },
  minuten: v => { if (typeof v === 'number') return Math.round(v * 1440); const m = String(v || '').match(/(\d+):(\d{2})/); return m ? +m[1] * 60 + +m[2] : 0; },
};
