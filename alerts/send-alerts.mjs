// Contract Register: daily deadline alerts (90, 60, 30 and 15 days).
// Run by GitHub Actions every morning (see .github/workflows/alerts.yml).
// Needs these repository secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY,
// ALERT_FROM (e.g. "Contract Register <alerts@yourcompany.com>") and ALERT_TO
// (administrators, comma-separated). APP_URL is optional (link in the email).
// Without RESEND_API_KEY it only prints what it would send (useful for a first test).

const env = process.env;
const MILESTONES = [90, 60, 30, 15];
const DEFAULT_FAMILIES = {
  'fuel-transport': 'Fuel transport', 'fuel-storage': 'Fuel storage', bunkering: 'Ship bunkering (fuel pumping)',
  environmental: 'Environmental support', surveyor: 'Surveyor services', terminal: 'Terminal services',
  weather: 'Weather forecasting', agency: 'Ship agency', immigration: 'Immigration services', maintenance: 'Maintenance services'
};
const PERIODS = { day: 'per day', month: 'per month', year: 'per year', total: 'contract total' };

export function todayIn(tz = 'America/Sao_Paulo', now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
const ms = iso => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const addDays = (iso, n) => new Date(ms(iso) + n * 864e5).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((ms(to) - ms(from)) / 864e5);
const fdate = iso => new Date(ms(iso)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function money(v, cur) {
  const n = Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
  return ({ BRL: 'R$ ', USD: 'US$ ', UYU: '$U ' }[cur] || (cur ? cur + ' ' : '')) + n;
}
const charterType = v => !v ? '' : /bare/i.test(v) ? 'Bareboat' : /time|tcp/i.test(v) ? 'TCP' : 'Other';

export function findAlerts(contracts, today) {
  const out = [];
  for (const c of contracts) {
    if (!c || c.archived) continue;
    const dl = [];
    if (c.endDate) {
      dl.push({ date: c.endDate, kind: c.autoRenew ? 'Renews automatically' : 'Contract ends', action: c.autoRenew ? 'Decide whether to let it renew.' : 'Decide on renewal, renegotiation or closing.' });
      if (Number(c.noticeDays) > 0) dl.push({ date: addDays(c.endDate, -Number(c.noticeDays)), kind: c.autoRenew ? 'Last day to cancel' : 'Last day for notice', action: c.autoRenew ? 'Send cancellation notice if you do not want it to renew.' : 'Send notice of renewal or termination.' });
    }
    if (c.category === 'charter' && charterType(c.charterType) === 'Bareboat' && c.nextDrydock) dl.push({ date: c.nextDrydock, kind: 'Dry-docking due', action: 'Plan the dry-docking: yard slot, class survey and off-hire period.' });
    for (const d of dl) {
      const left = daysBetween(today, d.date);
      if (MILESTONES.includes(left)) out.push({ ...d, left, contract: c });
    }
  }
  return out.sort((a, b) => a.left - b.left);
}

function currentValue(c, today) {
  const v = [...(c.versions || [])].sort((a, b) => (a.eff < b.eff ? -1 : a.eff > b.eff ? 1 : a.n - b.n));
  let cur = v[0];
  for (const x of v) if (x.eff <= today) cur = x;
  return cur ? cur.value : null;
}

const DEFAULT_DOCTYPES = [{ id: 'sire', name: 'SIRE inspection', applies: 'all' }, { id: 'caa', name: 'CAA', applies: 'chartered' }, { id: 'ajb', name: 'AJB', applies: 'chartered' }, { id: 'cts', name: 'CTS', applies: 'chartered' }, { id: 'drydock', name: 'Next dry-docking', applies: 'all', dock: true }];
export function findFleetAlerts(vessels, today, dtypes = DEFAULT_DOCTYPES) {
  const out = [];
  for (const v of vessels) {
    if (!v) continue;
    for (const t of dtypes) {
      const ok = !t.applies || t.applies === 'all' || (t.applies === 'chartered' && v.ownership === 'Chartered') || (t.applies === 'owned' && v.ownership !== 'Chartered');
      if (!ok) continue;
      const recs = (v.docs || []).filter(r => r.type === t.id).sort((a, b) => (a.issued || '').localeCompare(b.issued || '') || (a.at || '').localeCompare(b.at || ''));
      const r = recs[recs.length - 1];
      if (!r || !r.expires) continue;
      const left = daysBetween(today, r.expires);
      if (MILESTONES.includes(left)) out.push({ left, date: r.expires, vessel: v, type: t, rec: r });
    }
  }
  return out.sort((a, b) => a.left - b.left);
}
export function buildEmail(alerts, today, families, appUrl, fleet = []) {
  const fam = id => families[id] || id;
  const groups = MILESTONES.slice().reverse().map(m => [m, alerts.filter(a => a.left === m)]).filter(([, l]) => l.length);
  const row = (k, v) => v ? `<tr><td style="color:#666;padding:2px 12px 2px 0;vertical-align:top">${esc(k)}</td><td style="padding:2px 0">${v}</td></tr>` : '';
  const fleetHtml = fleet.length ? `<h2 style="margin:28px 0 4px">Fleet documents</h2>${MILESTONES.slice().reverse().map(m => [m, fleet.filter(a => a.left === m)]).filter(([, l]) => l.length).map(([m, list]) => `<h3 style="border-bottom:2px solid #111;padding-bottom:4px;margin:16px 0 8px;color:${m <= 30 ? '#e4002b' : '#111'}">${m} days left</h3>${list.map(a => `<div style="border-bottom:1px solid #ddd;padding:8px 0"><div style="font-weight:bold;font-size:16px">${esc(a.type.dock ? (a.rec.dockType ? a.rec.dockType + ' dry-docking due' : 'Dry-docking due') : a.type.name + ' expires')}: ${esc(a.vessel.name)}</div><table style="font-size:14px;border-collapse:collapse;margin-top:4px">${row(a.type.dock ? 'Docking date' : 'Expires', esc(fdate(a.date)))}${row('Vessel', esc([a.vessel.kind, a.vessel.flag, a.vessel.ownership, a.vessel.imo ? 'IMO ' + a.vessel.imo : ''].filter(Boolean).join(', ')))}${row('Number', esc(a.rec.number))}${row(a.type.dock ? 'Shipyard' : 'Issued by', esc(a.rec.sire?.company || a.rec.issuer))}${row('Suggested action', esc(a.type.dock ? 'Confirm the shipyard slot, class survey and off-hire plan.' : a.type.id === 'sire' ? 'Schedule the next SIRE inspection.' : 'Start the renewal with the issuing authority.'))}</table></div>`).join('')}`).join('')}` : '';
  const html = `<div style="font-family:Arial,sans-serif;color:#111;max-width:640px">
  <h2 style="margin:0 0 4px">Contract alerts for ${esc(fdate(today))}</h2>
  <p style="margin:0 0 16px;color:#666">${alerts.length + fleet.length} deadline${alerts.length + fleet.length === 1 ? '' : 's'} reached a 90, 60, 30 or 15-day mark today.</p>
  ${groups.map(([m, list]) => `<h3 style="border-bottom:2px solid #111;padding-bottom:4px;margin:20px 0 8px;color:${m <= 30 ? '#e4002b' : '#111'}">${m} days left</h3>
  ${list.map(a => {
    const c = a.contract, ct = charterType(c.charterType);
    return `<div style="border-bottom:1px solid #ddd;padding:10px 0">
      <div style="font-weight:bold;font-size:16px">${esc(a.kind)}: ${esc(c.title)}</div>
      <table style="font-size:14px;border-collapse:collapse;margin-top:4px">
      ${row('Date', esc(fdate(a.date)))}
      ${row('Supplier', esc(c.counterparty))}
      ${row('Country', esc(c.country))}
      ${row('Reference', esc(c.reference))}
      ${row('Responsible', esc([c.owner, c.ownerEmail].filter(Boolean).join(', ')))}
      ${row('Current value', esc(money(currentValue(c, today), c.currency) + ' ' + (PERIODS[c.period] || '')))}
      ${c.category === 'service' ? row('Services', esc((c.services || []).map(fam).join(', '))) : ''}
      ${c.category === 'charter' ? row('Charter', esc([ct === 'TCP' ? 'TCP (time charter party)' : ct === 'Bareboat' ? 'Bareboat charter' : ct, c.vesselName, c.imo ? 'IMO ' + c.imo : ''].filter(Boolean).join(', '))) : ''}
      ${c.category === 'charter' ? row('Ports', esc([c.deliveryPort, c.redeliveryPort].filter(Boolean).join(' to '))) : ''}
      ${ct === 'TCP' ? row('Extension option', esc(c.tcpOption)) : ''}
      ${(() => { const vs = [...(c.versions || [])].filter(x => x.crewValue !== '' && x.crewValue != null).sort((x, y) => (x.eff < y.eff ? -1 : 1)); let cc = vs[0]; for (const x of vs) if (x.eff <= today) cc = x; const cur = c.crewCurrency || c.crew?.currency || 'BRL', per = c.crewPeriod || c.crew?.period || 'month'; return cc ? row('Brazilian crew cost', esc(money(cc.crewValue, cur) + ' ' + (PERIODS[per] || '') + (cc.crewMembers ? ', ' + cc.crewMembers + ' crew' : ''))) : ''; })()}
      ${ct === 'Bareboat' ? row('Purchase option', esc(c.purchaseOption === 'Yes' ? 'Yes' + (c.purchasePrice ? ', ' + money(c.purchasePrice, c.currency) : '') : c.purchaseOption)) : ''}
      ${row('Suggested action', esc(a.action))}
      </table></div>`;
  }).join('')}`).join('')}
  ${fleetHtml}
  ${appUrl ? `<p style="margin-top:20px"><a href="${esc(appUrl)}" style="color:#111;font-weight:bold">Open the Contract Register</a></p>` : ''}
  </div>`;
  const total = alerts.length + fleet.length;
  const subject = `Contract alerts: ${total} deadline${total === 1 ? '' : 's'} (${fdate(today)})`;
  return { subject, html };
}

async function supa(path) {
  const r = await fetch(`${env.SUPABASE_URL.replace(/\/(rest\/v1\/?)?$/, '')}/rest/v1/${path}`, {
    headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` }
  });
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${await r.text()}`);
  return r.json();
}

async function send(to, subject, html) {
  if (!env.RESEND_API_KEY) { console.log(`[dry run] would email ${to.join(', ')}: ${subject}`); return; }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.ALERT_FROM, to, subject, html })
  });
  if (!r.ok) throw new Error(`Email to ${to.join(', ')} failed: ${r.status} ${await r.text()}`);
  console.log(`Sent to ${to.join(', ')}: ${subject}`);
}

async function main() {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) { console.log('Alerts are not set up yet (secrets SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY missing). Nothing to do.'); return; }
  if (env.RESEND_API_KEY && !env.ALERT_FROM) throw new Error('Missing secret ALERT_FROM');
  const today = env.TODAY || todayIn();
  const rows = await supa('contracts?select=id,doc');
  const settings = await supa('settings?select=value&key=eq.families');
  const families = { ...DEFAULT_FAMILIES };
  for (const f of settings[0]?.value?.list || []) families[f.id] = f.name;

  const alerts = findAlerts(rows.map(r => r.doc), today);
  let fleet = [];
  try {
    const vrows = await supa('vessels?select=id,doc');
    const dt = await supa('settings?select=value&key=eq.doctypes');
    let types = Array.isArray(dt[0]?.value?.list) && dt[0].value.list.length ? dt[0].value.list : DEFAULT_DOCTYPES;
    if (!types.some(t => t.id === 'drydock')) types = [...types, DEFAULT_DOCTYPES.find(t => t.id === 'drydock')];
    fleet = findFleetAlerts(vrows.map(r => r.doc), today, types);
  } catch (e) { console.log('Fleet not checked: ' + e.message.slice(0, 120)); }
  console.log(`${today}: ${rows.length} contracts checked, ${alerts.length} contract alert(s), ${fleet.length} fleet alert(s).`);
  if (!alerts.length && !fleet.length) return;

  const admins = (env.ALERT_TO || '').split(',').map(s => s.trim()).filter(Boolean);
  const perPerson = new Map();
  for (const email of admins) perPerson.set(email.toLowerCase(), { to: email, list: alerts, fleet });
  for (const a of alerts) {
    const e = (a.contract.ownerEmail || '').trim();
    if (!e || perPerson.has(e.toLowerCase())) continue;
    perPerson.set(e.toLowerCase(), { to: e, fleet: [], list: alerts.filter(x => (x.contract.ownerEmail || '').trim().toLowerCase() === e.toLowerCase()) });
  }
  let failed = 0;
  for (const { to, list, fleet: fl } of perPerson.values()) {
    const { subject, html } = buildEmail(list, today, families, env.APP_URL, fl || []);
    try { await send([to], subject, html); } catch (e) { failed++; console.error(e.message); }
  }
  if (failed) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e.message); process.exit(1); });
