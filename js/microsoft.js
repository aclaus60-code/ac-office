/* =====================================================================
   AC Office – Outlook-Kalender direkt über Microsoft (microsoft.js)
   Termine werden über die Microsoft-Graph-Schnittstelle in den Outlook-
   Kalender des Microsoft-Kontos geschrieben – auf PC, Handy und Tablet,
   ohne klassisches Outlook und ohne Kalenderdienst.
   Anmeldung: OAuth 2.0 mit PKCE (kein Passwort in der App, kein Geheimnis
   im Programmcode). Die Anmeldung gilt je Gerät; die Anwendungs-ID steht in
   einstellungen.json und wird so auf alle Geräte übernommen.
   ===================================================================== */
'use strict';
const MS = AC.MS = {
  AUTH: 'https://login.microsoftonline.com/common/oauth2/v2.0/',
  GRAPH: 'https://graph.microsoft.com/v1.0',
  SCOPE: 'openid profile offline_access User.Read Calendars.ReadWrite',
  /* gleiche Kennung wie der Kalenderdienst (Outlook-Benutzerfeld „ACOfficeUID“) → beide finden dieselben Termine */
  PROP: 'String {00020329-0000-0000-C000-000000000046} Name ACOfficeUID',
  TZ: 'Europe/Berlin',
  K_TOKEN: 'ac-office-ms-token', K_PKCE: 'ac-office-ms-pkce', K_CODE: 'ac-office-ms-code',

  /* Anwendungs-ID der App-Registrierung „AC Security Kalender“ (kein Geheimnis – bei Web-Apps öffentlich).
     Fest hinterlegt, damit jedes Gerät sie sofort hat – auch bevor der Datenordner synchronisiert ist. */
  STANDARD_ID: '61a90ad3-7b9b-40b5-bf0c-51f9b131cf86',
  clientId: () => (((AC.settings && AC.settings.microsoft) || {}).clientId || '').trim() || MS.STANDARD_ID,
  moeglich: () => location.protocol === 'https:' || location.hostname === 'localhost',
  redirect: () => location.origin + location.pathname,
  ls(k, v) { try { if (v === undefined) return JSON.parse(localStorage.getItem(k) || 'null'); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) { return null; } },
  tok: () => MS.ls(MS.K_TOKEN),
  /* eingerichtet und auf diesem Gerät angemeldet */
  bereit: () => !!(MS.clientId() && MS.moeglich() && MS.tok() && MS.tok().clientId === MS.clientId()),
  konto: () => (MS.tok() || {}).konto || '',

  /* ---------- Anmeldung (PKCE) ---------- */
  b64url: buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  zufall: n => MS.b64url(crypto.getRandomValues(new Uint8Array(n))),
  async authUrl(modus, still) {
    const verifier = MS.zufall(48), state = modus + MS.zufall(12);
    const challenge = MS.b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    MS.ls(MS.K_PKCE, { verifier, state, clientId: MS.clientId(), redirect: MS.redirect(), zurueck: AC.current || 'start' });
    const p = new URLSearchParams({ client_id: MS.clientId(), response_type: 'code', redirect_uri: MS.redirect(), response_mode: 'query', scope: MS.SCOPE,
      state, code_challenge: challenge, code_challenge_method: 'S256' });
    if (still) p.set('prompt', 'none'); else p.set('prompt', 'select_account');
    return MS.AUTH + 'authorize?' + p;
  },
  /* Anmeldung im eigenen Fenster; klappt das nicht (Popup-Sperre), per Weiterleitung */
  async anmelden() {
    if (!MS.clientId()) { AC.toast('Bitte zuerst unter Einstellungen die Anwendungs-ID eintragen.', true); return false; }
    if (!MS.moeglich()) { AC.toast('Die Microsoft-Anmeldung geht nur in der Web-Version (https://…github.io/ac-office).', true); return false; }
    const fenster = window.open('about:blank', 'ac-ms-login', 'width=520,height=680');
    const url = await MS.authUrl(fenster ? 'p' : 'r');
    if (!fenster) { location.href = url; return false; }
    fenster.location.href = url;
    const code = await MS.warteAufCode(180000);
    try { fenster.close(); } catch (e) { }
    if (!code) { AC.toast('Microsoft-Anmeldung abgebrochen oder abgelaufen.', true); return false; }
    if (code.fehler) { AC.toast('Microsoft: ' + code.fehler, true); return false; }
    return MS.einloesen(code.code, code.state);
  },
  warteAufCode(ms) {
    return new Promise(res => {
      let fertig = false; const ende = x => { if (fertig) return; fertig = true; clearInterval(t); try { bc && bc.close(); } catch (e) { } window.removeEventListener('storage', st); res(x); };
      const pruefe = () => { const c = MS.ls(MS.K_CODE); if (c && c.state === (MS.ls(MS.K_PKCE) || {}).state) { MS.ls(MS.K_CODE, null); ende(c); } };
      let bc = null; try { bc = new BroadcastChannel('ac-office-ms'); bc.onmessage = () => pruefe(); } catch (e) { }
      const st = e => { if (e.key === MS.K_CODE) pruefe(); }; window.addEventListener('storage', st);
      const t = setInterval(pruefe, 700); setTimeout(() => ende(null), ms);
    });
  },
  async einloesen(code, state) {
    const pk = MS.ls(MS.K_PKCE); if (!pk || pk.state !== state) { AC.toast('Microsoft-Anmeldung: ungültige Antwort (bitte erneut anmelden).', true); return false; }
    MS.ls(MS.K_PKCE, null);
    const r = await fetch(MS.AUTH + 'token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: pk.clientId, grant_type: 'authorization_code', code, redirect_uri: pk.redirect, code_verifier: pk.verifier, scope: MS.SCOPE }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) { AC.toast('Microsoft-Anmeldung fehlgeschlagen: ' + (j.error_description || j.error || r.status).toString().split('\r')[0], true); return false; }
    MS.speichere(j, pk.clientId);
    try { const me = await MS.api('GET', '/me?$select=displayName,mail,userPrincipalName'); const t = MS.tok(); t.konto = me.mail || me.userPrincipalName || me.displayName || ''; MS.ls(MS.K_TOKEN, t); } catch (e) { }
    AC.toast('✓ Mit Microsoft verbunden' + (MS.konto() ? ': ' + MS.konto() : ''));
    return true;
  },
  speichere(j, clientId) {
    const alt = MS.tok() || {};
    MS.ls(MS.K_TOKEN, { clientId: clientId || alt.clientId, access: j.access_token, exp: Date.now() + (j.expires_in - 120) * 1000,
      refresh: j.refresh_token || alt.refresh, refreshSeit: j.refresh_token ? Date.now() : alt.refreshSeit, konto: alt.konto || '' });
  },
  abmelden() { MS.ls(MS.K_TOKEN, null); AC.toast('Microsoft-Anmeldung auf diesem Gerät entfernt.'); },
  /* gültigen Zugriffsschlüssel holen – erneuert still, sonst fragt die App nach einer neuen Anmeldung */
  async token(fragen = true) {
    const t = MS.tok(); if (!t) return null;
    if (t.access && t.exp > Date.now()) return t.access;
    if (t.refresh) {
      const r = await fetch(MS.AUTH + 'token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: t.clientId, grant_type: 'refresh_token', refresh_token: t.refresh, scope: MS.SCOPE }) }).catch(() => null);
      const j = r ? await r.json().catch(() => ({})) : {};
      if (r && r.ok && j.access_token) { MS.speichere(j); return j.access_token; }
    }
    if (!fragen) return null;
    const a = await AC.dialog('Microsoft-Anmeldung', `<p>Die Anmeldung für den Outlook-Kalender ist abgelaufen (aus Sicherheitsgründen spätestens nach 24 Stunden).</p>
      <p class="small">Ein Tipp genügt – meist ist keine Passworteingabe nötig. Danach geht es automatisch weiter.</p>`, [['Abbrechen', null, 'light'], ['Anmelden', 'ok']], 'small');
    if (a !== 'ok' || !await MS.anmelden()) return null;
    return (MS.tok() || {}).access || null;
  },
  async api(method, pfad, body, extra = {}) {
    for (let versuch = 0; versuch < 2; versuch++) {
      const tk = await MS.token(); if (!tk) throw new Error('Nicht bei Microsoft angemeldet');
      const r = await fetch(/^https:/.test(pfad) ? pfad : MS.GRAPH + pfad, { method, headers: Object.assign({ Authorization: 'Bearer ' + tk, Prefer: `outlook.timezone="${MS.TZ}"` },
        body ? { 'Content-Type': 'application/json' } : {}, extra), body: body ? JSON.stringify(body) : undefined });
      if (r.status === 401 && versuch === 0) { const t = MS.tok(); if (t) { t.exp = 0; MS.ls(MS.K_TOKEN, t); } continue; }
      if (r.status === 429 || r.status === 503) { await new Promise(x => setTimeout(x, 1000 * (+r.headers.get('Retry-After') || 2))); continue; }
      if (r.status === 204) return {};
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((j.error && j.error.message) || ('Microsoft-Fehler ' + r.status));
      return j;
    }
    throw new Error('Microsoft antwortet nicht');
  },

  /* ---------- Kalender ---------- */
  async finde(uid) {
    const f = `singleValueExtendedProperties/Any(ep: ep/id eq '${MS.PROP}' and ep/value eq '${String(uid).replace(/'/g, "''")}')`;
    const j = await MS.api('GET', `/me/events?$filter=${encodeURIComponent(f)}&$select=id,subject&$top=50`);
    return (j.value || []).map(x => x.id);
  },
  async entferne(uid) { const ids = await MS.finde(uid); for (const id of ids) await MS.api('DELETE', '/me/events/' + encodeURIComponent(id)); return ids.length; },
  html: s => U.esc(String(s || '')).replace(/\r?\n/g, '<br>'),
  tag: (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); },
  async lege(a) {
    const hinweise = [], ganz = !!a.ganztags, serie = a.ende && a.ende > a.beginn;
    let von = a.von || '08:00', bis = a.bis || ''; if (!ganz && (!bis || bis <= von)) bis = AC.ICS.plus1h(von);
    const links = (a.links || []).filter(l => l && l.url);
    const body = links.map(l => `<p><a href="${U.esc(l.url)}">${U.esc(l.text || l.url)}</a></p>`).join('') + (a.text ? `<p>${MS.html(a.text)}</p>` : '');
    const ev = { subject: a.titel || 'Termin', body: { contentType: 'HTML', content: body || '' }, isAllDay: ganz, showAs: a.beschaeftigt ? 'busy' : 'free',
      start: { dateTime: `${a.beginn}T${ganz ? '00:00' : von}:00`, timeZone: MS.TZ }, end: { dateTime: ganz ? `${MS.tag(a.beginn, 1)}T00:00:00` : `${a.beginn}T${bis}:00`, timeZone: MS.TZ },
      singleValueExtendedProperties: [{ id: MS.PROP, value: String(a.uid) }] };
    if (a.ort) ev.location = { displayName: a.ort };
    if (serie) ev.recurrence = { pattern: { type: 'daily', interval: 1 }, range: { type: 'endDate', startDate: a.beginn, endDate: a.ende, recurrenceTimeZone: MS.TZ } };
    const neu = await MS.api('POST', '/me/calendar/events', ev);
    // ausgelassene Tage (Wochenende/Feiertag ohne Unterricht) aus der Serie nehmen
    if (serie && (a.ausnahmen || []).length) {
      const weg = new Set(a.ausnahmen);
      const inst = await MS.api('GET', `/me/events/${encodeURIComponent(neu.id)}/instances?startDateTime=${MS.tag(a.beginn, -1)}T00:00:00&endDateTime=${MS.tag(a.ende, 1)}T23:59:59&$select=id,start&$top=400`);
      for (const i of inst.value || []) if (weg.has(String(i.start.dateTime).slice(0, 10))) {
        try { await MS.api('DELETE', '/me/events/' + encodeURIComponent(i.id)); } catch (e) { hinweise.push('Ausnahme ' + i.start.dateTime.slice(0, 10) + ' nicht entfernt: ' + e.message); } }
    }
    // Anlagen (bis 3 MB je Datei direkt)
    for (const pfad of a.anlagen || []) {
      if (!pfad) continue;
      try { const f = await FS.file(pfad);
        if (f.size > 3 * 1024 * 1024) { hinweise.push(`Anlage zu groß für den Kalender (> 3 MB): ${f.name}`); continue; }
        const b = new Uint8Array(await f.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
        await MS.api('POST', `/me/events/${encodeURIComponent(neu.id)}/attachments`, { '@odata.type': '#microsoft.graph.fileAttachment', name: f.name, contentType: f.type || 'application/octet-stream', contentBytes: btoa(s) });
      } catch (e) { hinweise.push('Anlage nicht übernommen: ' + pfad + ' (' + e.message + ')'); }
    }
    return hinweise;
  },
  /* gleiche Schnittstelle wie der Kalenderdienst: Aktionen → Ergebnis */
  async auftrag(aktionen, titel) {
    AC.toast(`${titel || 'Outlook'}: wird an Microsoft übertragen …`);
    const ergebnisse = []; let konto = MS.konto();
    try { if (!await MS.token()) return { ok: false, ergebnisse: [{ art: 'anmeldung', ok: false, meldung: 'Nicht bei Microsoft angemeldet – Einstellungen → Outlook-Kalender → „Bei Microsoft anmelden“.' }] }; }
    catch (e) { return { ok: false, ergebnisse: [{ art: 'anmeldung', ok: false, meldung: e.message }] }; }
    for (const a of aktionen) {
      try {
        if (a.art === 'test') { const me = await MS.api('GET', '/me?$select=displayName,mail,userPrincipalName'), cal = await MS.api('GET', '/me/calendar?$select=name');
          konto = me.mail || me.userPrincipalName || me.displayName; ergebnisse.push({ art: 'test', uid: '', ok: true, meldung: `Microsoft-Konto ${konto} · Kalender „${cal.name}“` }); }
        else if (a.art === 'loeschen') { const n = await MS.entferne(a.uid); ergebnisse.push({ art: 'loeschen', uid: a.uid, ok: true, meldung: n ? `${n} Eintrag/Einträge gelöscht` : 'nicht (mehr) im Kalender' }); }
        else if (a.art === 'speichern') { const n = await MS.entferne(a.uid), h = await MS.lege(a);
          ergebnisse.push({ art: 'speichern', uid: a.uid, ok: true, meldung: (n ? 'aktualisiert' : 'neu angelegt') + (h.length ? ' – ' + h.join('; ') : '') }); }
        else ergebnisse.push({ art: a.art, uid: a.uid, ok: false, meldung: 'unbekannte Aktion' });
      } catch (e) { ergebnisse.push({ art: a.art, uid: a.uid || '', ok: false, meldung: e.message }); }
    }
    return { ok: ergebnisse.every(x => x.ok), outlook: { version: 'Microsoft Graph', kalender: konto }, ergebnisse };
  },
};

/* Rückkehr von der Microsoft-Anmeldung: Code an das Hauptfenster weitergeben bzw. direkt einlösen */
(() => {
  const p = new URLSearchParams(location.search), state = p.get('state');
  if (!state || !(p.get('code') || p.get('error'))) return;
  const info = { code: p.get('code'), state, fehler: p.get('error') ? (p.get('error_description') || p.get('error')).split('\r')[0] : '' };
  history.replaceState(null, '', location.pathname);
  if (state[0] === 'p') {   // Anmeldefenster: Code übergeben und schließen
    MS.ls(MS.K_CODE, info); try { new BroadcastChannel('ac-office-ms').postMessage('code'); } catch (e) { }
    document.body.innerHTML = '<div style="font:16px system-ui;padding:40px;text-align:center">✓ Anmeldung übernommen.<br><br>Dieses Fenster kann geschlossen werden.</div>';
    setTimeout(() => { try { window.close(); } catch (e) { } }, 400);
    AC.MS_FENSTER = true; return;
  }
  // Weiterleitung im Hauptfenster (Popup war gesperrt): direkt einlösen
  setTimeout(() => info.fehler ? AC.toast('Microsoft: ' + info.fehler, true) : MS.einloesen(info.code, info.state), 300);
})();
