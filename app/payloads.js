// QR Generator — payload builders (PLAN.md §2). Pure functions, unit-tested.
// Every builder returns { ok, payload, error, warnings[] }.

function escWifi(s) { return String(s).replace(/([\\;,:"])/g, '\\$1'); }
function escVCard(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');
}
function utf8len(s) { return new TextEncoder().encode(s).length; }

export const TYPES = ['url', 'text', 'wifi', 'vcard', 'email', 'sms', 'phone', 'event'];

export function buildPayload(type, f) {
  const warnings = [];
  const done = (payload) => {
    const bytes = utf8len(payload);
    if (bytes > 300) warnings.push('Dense code (' + bytes + ' bytes). Dense codes need a bigger print size and a steady hand to scan — shorten the content if you can.');
    return { ok: true, payload, warnings };
  };
  const bad = (error) => ({ ok: false, payload: '', error, warnings });
  switch (type) {
    case 'url': {
      let u = (f.url || '').trim();
      if (!u) return bad('Enter the web address the code should open.');
      if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = 'https://' + u;
      try { new URL(u); } catch (e) { return bad('That does not parse as a web address — check for spaces or missing parts.'); }
      if (utf8len(u) > 200) warnings.push('Long URL. If the address lives on your own domain, a shorter path on that domain makes a cleaner code.');
      return done(u);
    }
    case 'text': {
      const t = f.text || '';
      if (!t.trim()) return bad('Enter the text the code should carry.');
      if (utf8len(t) > 900) return bad('Text is capped at about 900 characters in this tool — beyond that the code is too dense to print reliably.');
      return done(t);
    }
    case 'wifi': {
      const ssid = (f.ssid || '').trim();
      if (!ssid) return bad('Enter the network name (SSID).');
      const t = f.security || 'WPA';
      let p = 'WIFI:T:' + t + ';S:' + escWifi(ssid) + ';';
      if (t !== 'nopass') {
        if (!f.password) return bad('Enter the network password, or choose "No password".');
        p += 'P:' + escWifi(f.password) + ';';
      }
      p += 'H:' + (f.hidden ? 'true' : 'false') + ';;';
      warnings.push('Plain-sight warning: anyone who can see or photograph this code has your Wi-Fi password.');
      return done(p);
    }
    case 'vcard': {
      const name = (f.vname || '').trim();
      if (!name) return bad('Enter at least a name for the contact card.');
      const parts = name.split(/\s+/);
      const family = parts.length > 1 ? parts[parts.length - 1] : '';
      const given = parts.length > 1 ? parts.slice(0, -1).join(' ') : name;
      const L = ['BEGIN:VCARD', 'VERSION:3.0', 'N:' + escVCard(family) + ';' + escVCard(given) + ';;;', 'FN:' + escVCard(name)];
      if (f.vorg) L.push('ORG:' + escVCard(f.vorg));
      if (f.vtitle) L.push('TITLE:' + escVCard(f.vtitle));
      if (f.vphone) L.push('TEL;TYPE=CELL:' + escVCard(f.vphone));
      if (f.vemail) L.push('EMAIL:' + escVCard(f.vemail));
      if (f.vurl) L.push('URL:' + escVCard(f.vurl));
      if (f.vaddr) L.push('ADR:;;' + escVCard(f.vaddr) + ';;;;');
      L.push('END:VCARD');
      warnings.push('Contact cards make dense codes — keep the fields to what a phone needs and print at the larger end of the size guidance.');
      return done(L.join('\r\n'));
    }
    case 'email': {
      const to = (f.eto || '').trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return bad('Enter a valid email address.');
      const q = [];
      if (f.esubject) q.push('subject=' + encodeURIComponent(f.esubject));
      if (f.ebody) q.push('body=' + encodeURIComponent(f.ebody));
      return done('mailto:' + to + (q.length ? '?' + q.join('&') : ''));
    }
    case 'sms': {
      const n = (f.snumber || '').trim();
      if (!n) return bad('Enter the phone number — international format (+1…) scans most reliably.');
      return done('SMSTO:' + n + ':' + (f.smessage || ''));
    }
    case 'phone': {
      const n = (f.pnumber || '').trim();
      if (!n) return bad('Enter the phone number — international format (+1…) scans most reliably.');
      return done('tel:' + n);
    }
    case 'event': {
      const title = (f.evtitle || '').trim();
      if (!title) return bad('Enter the event title.');
      if (!f.evstart) return bad('Enter the event start.');
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
      const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//StealthEye QR Generator//EN', 'BEGIN:VEVENT',
        'UID:' + Date.now() + '-' + Math.floor(Math.random() * 1e6) + '@stealtheye.io',
        'DTSTAMP:' + stamp];
      if (f.allday) {
        L.push('DTSTART;VALUE=DATE:' + f.evstart.replace(/-/g, ''));
        if (f.evend) L.push('DTEND;VALUE=DATE:' + f.evend.replace(/-/g, ''));
      } else {
        const utc = (local) => new Date(local).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
        L.push('DTSTART:' + utc(f.evstart));
        if (f.evend) L.push('DTEND:' + utc(f.evend));
      }
      L.push('SUMMARY:' + escVCard(title));
      if (f.evwhere) L.push('LOCATION:' + escVCard(f.evwhere));
      L.push('END:VEVENT', 'END:VCALENDAR');
      return done(L.join('\r\n'));
    }
  }
  return bad('Unknown type.');
}

// WCAG relative luminance + contrast ratio between two #rrggbb colours.
export function relativeLuminance(hex) {
  const c = hex.replace('#', '');
  const v = [0, 2, 4].map(i => parseInt(c.substr(i, 2), 16) / 255)
    .map(x => x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}
export function contrastRatio(hexA, hexB) {
  const [l1, l2] = [relativeLuminance(hexA), relativeLuminance(hexB)].sort((a, b) => b - a);
  return (l1 + 0.05) / (l2 + 0.05);
}
