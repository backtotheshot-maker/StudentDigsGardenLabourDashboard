// Pop-up forms for students who don't use the app (e.g. Android phones):
//  - "Add student" (opened from the Students page's + Add student button)
//  - "Log a job by hand" (opened from a by-hand student's page, the Jobs page,
//    or Edit on a job you added by hand)
// Both render as an overlay on top of the normal page, so nothing about the
// page underneath changes until a button opens them.
import { money, escapeHtml, isoDate } from './utils.js';
import { manualJobFigures } from './derive.js';

const field = 'display:flex;flex-direction:column;gap:5px;font-size:12px;font-weight:600;color:var(--color-neutral-800)';

// Closes with ✕ or Escape only — not by clicking outside, so a stray click
// never throws away what's been typed.
function overlay(inner, closeAct, wide = false) {
  return `
    <div class="sd-modal-backdrop" style="position:fixed;inset:0;z-index:100;background:rgba(31,36,32,0.38);display:flex;align-items:flex-start;justify-content:center;padding:6vh 16px;overflow-y:auto">
      <div role="dialog" aria-modal="true" style="background:var(--color-bg);width:100%;max-width:${wide ? 860 : 460}px;box-shadow:0 18px 48px rgba(31,36,32,0.25);padding:22px 24px;display:flex;flex-direction:column;gap:14px">
        ${inner}
      </div>
    </div>`;
}

function header(title, closeAct) {
  return `<div style="display:flex;justify-content:space-between;align-items:center"><h2 style="margin:0;font-size:20px">${title}</h2><button data-act="${closeAct}" aria-label="Close" class="btn btn-ghost" style="font-size:16px">✕</button></div>`;
}

// ---- Add student ------------------------------------------------------------
export function renderAddStudentModal(state) {
  const opt = (value, checked, title, sub) => `
    <label class="sd-choice"><input type="radio" name="ns-mode" value="${value}" ${checked ? 'checked' : ''}><span>${title}<small>${sub}</small></span></label>`;
  return overlay(`
    ${header('Add a student', 'close-modal')}
    <label style="${field}">Full name<input class="input" id="ns-name" placeholder="e.g. Tom Smith" autocomplete="off"></label>
    <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px">
      <label style="${field}">City<input class="input" id="ns-city" value="Exeter"></label>
      <label style="${field}">Phone<input class="input" id="ns-phone" placeholder="07…"></label>
    </div>
    <div style="display:flex;flex-direction:column;gap:6px">
      <span style="font-size:12px;font-weight:600;color:var(--color-neutral-800)">How do they log their work?</span>
      <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px">
        ${opt('app', false, 'In the app', 'iPhone')}
        ${opt('hand', true, 'By hand', 'You add their jobs here')}
      </div>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr 1.3fr;gap:12px">
      <label style="${field}">Bank<input class="input" id="ns-bank" placeholder="e.g. Monzo"></label>
      <label style="${field}">Sort code<input class="input" id="ns-sort" placeholder="00-00-00"></label>
      <label style="${field}">Account number<input class="input" id="ns-acct" placeholder="8 digits"></label>
    </div>
    <p style="margin:0;font-size:12px;color:var(--color-neutral-700)">Pay is the standard £14.0/hr and +£8.0 for green waste, same as everyone. Bank details can be added later on their page.</p>
    <button class="btn btn-primary btn-block" data-act="save-student">Add student</button>
  `, 'close-modal');
}

// ---- Log a job by hand --------------------------------------------------------
export function renderManualJobModal(state) {
  const m = state.modal;
  const editing = m.jobId ? state.db.jobs.find((j) => j.id === m.jobId) : null;
  const handStudents = state.db.employees.filter((e) => e.logs_by_hand || (editing && e.id === editing.employee_id));
  const empId = editing?.employee_id || m.empId || handStudents[0]?.id;
  const clients = [...state.db.clients].sort((a, b) => a.name.localeCompare(b.name));
  const clientId = editing?.client_id || m.clientId || '';
  const amount = editing ? (editing.card_amount ?? editing.client_charge ?? '') : '';
  const gw = editing ? !!editing.green_waste : !!m.gw;
  const date = editing?.date || isoDate(new Date());
  const start = (editing?.start_time || '10:00').slice(0, 5);
  const fig = manualJobFigures(Number(amount) || 0, gw, state.db.settings);

  const studentOpts = handStudents.map((e) => `<option value="${e.id}" ${e.id === empId ? 'selected' : ''}>${escapeHtml(e.name)}</option>`).join('');
  const clientOpts = clients.map((c) => `<option value="${c.id}" ${c.id === clientId ? 'selected' : ''}>${escapeHtml(c.name)}${c.address ? ' · ' + escapeHtml(c.address) : ''}</option>`).join('');
  const gwBtn = (on, val, label) => `<label class="sd-choice"><input type="radio" name="mj-gw" value="${val}" data-act="mj-calc" ${on ? 'checked' : ''}><span>${label}</span></label>`;
  const row = (label, id, value, strong = false) => `<div style="display:flex;justify-content:space-between;font-size:14px;padding:7px 0;border-bottom:1px solid var(--color-divider)"><span>${label}</span><span id="${id}" style="${strong ? 'font-weight:800' : ''}">${value}</span></div>`;

  if (!handStudents.length) {
    return overlay(`${header('Log a job by hand', 'close-modal')}
      <p style="margin:0;font-size:14px">No students are set to log by hand yet. Add one on the Students page with <b>By hand</b> selected.</p>
      <button class="btn btn-primary" data-act="nav" data-screen="students">Go to Students</button>`, 'close-modal');
  }

  return overlay(`
    ${header(editing ? 'Edit job added by hand' : 'Log a job by hand', 'close-modal')}
    <p style="margin:-8px 0 0;font-size:13px;color:var(--color-neutral-700)">Enter what came through SumUp and the hours and pay are worked out for you.</p>
    <div style="display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:24px;align-items:start">
      <div id="mj-form" style="display:flex;flex-direction:column;gap:12px">
        <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px">
          <label style="${field}">Student<select class="input" id="mj-emp">${studentOpts}</select></label>
          <label style="${field}">Homeowner<select class="input" id="mj-client" data-act="mj-client">
            <option value="">Choose…</option>${clientOpts}<option value="__new">+ New homeowner…</option>
          </select></label>
        </div>
        <div id="mj-new-client" style="grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;background:var(--color-neutral-100);padding:10px;display:none">
          <label style="${field}">New homeowner's name<input class="input" id="mj-new-name"></label>
          <label style="${field}">Address with postcode<input class="input" id="mj-new-addr" placeholder="e.g. Rydon Park, Exeter EX2 7HW"></label>
        </div>
        <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px">
          <label style="${field}">Date<input class="input" type="date" id="mj-date" value="${date}"></label>
          <label style="${field}">Start time<input class="input" type="time" step="300" id="mj-start" value="${start}"></label>
        </div>
        <label style="${field}">Amount taken on the card (SumUp)
          <span style="display:flex;align-items:center;height:56px;border:2px solid var(--color-accent);background:var(--color-bg)">
            <span style="padding:0 6px 0 14px;font:800 24px var(--font-heading)">£</span>
            <input id="mj-amount" data-act="mj-calc" inputmode="decimal" value="${amount}" placeholder="0.00" style="flex:1;min-width:0;height:100%;border:0;outline:none;font:800 24px var(--font-heading);background:transparent;color:var(--color-text)">
          </span>
        </label>
        <div style="display:flex;flex-direction:column;gap:6px">
          <span style="font-size:12px;font-weight:600;color:var(--color-neutral-800)">Did that include green waste removal?</span>
          <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px">
            ${gwBtn(gw, 1, `Yes · +${money(fig.gwCharge)} on the bill`)}${gwBtn(!gw, 0, 'No')}
          </div>
        </div>
        <label style="${field}">Notes (optional)<input class="input" id="mj-notes" value="${escapeHtml(editing?.notes || '')}" placeholder="e.g. hedge trimming, front garden"></label>
      </div>
      <aside style="background:var(--color-neutral-100);padding:18px 20px;display:flex;flex-direction:column;gap:8px">
        <span style="font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:var(--color-neutral-700)">Worked out for you</span>
        ${row('Card payment', 'mj-o-card', money(fig.amount), true)}
        ${row('Less green waste charge', 'mj-o-gwc', gw ? '−' + money(fig.gwCharge) : '—')}
        ${row(`Labour at ${money(fig.rate)}/hr`, 'mj-o-labour', money(Math.max(0, fig.labour)), true)}
        <div style="display:flex;justify-content:space-between;align-items:baseline;padding:8px 0;border-bottom:2px solid var(--color-text)"><span style="font-size:14px">Hours worked</span><span id="mj-o-hours" style="font:800 22px var(--font-heading)">${fig.hoursLabel}</span></div>
        ${row(`Student pay · hours × ${money(fig.payRate)}`, 'mj-o-base', money(fig.basePay))}
        ${row('Green waste bonus', 'mj-o-gwp', gw ? '+' + money(fig.gwPay) : '—')}
        <div style="display:flex;justify-content:space-between;align-items:baseline;background:var(--color-bg);padding:10px 12px"><span style="font-weight:800">Student is owed</span><span id="mj-o-pay" style="font:800 24px var(--font-heading);color:var(--color-accent)">${money(fig.pay)}</span></div>
        <div style="display:flex;justify-content:space-between;font-size:14px;padding:2px"><span>You keep</span><span id="mj-o-profit" style="font-weight:800;color:var(--color-accent)">${money(fig.profit)}</span></div>
        <p id="mj-o-warn" style="margin:0;background:var(--color-accent-2-100);color:var(--color-accent-2-800,#4d381b);padding:9px 11px;font-size:12px;line-height:1.45;${fig.warn ? '' : 'display:none'}">${escapeHtml(fig.warn)}</p>
        <button class="btn btn-primary btn-block" style="margin-top:4px" data-act="save-manual-job" ${m.jobId ? `data-id="${m.jobId}"` : ''}>${editing ? 'Save changes' : 'Save job · goes to Payments'}</button>
      </aside>
    </div>
  `, 'close-modal', true);
}

// Updates the "Worked out for you" panel in place while typing, so the
// amount box keeps focus (no full re-render).
export function refreshManualFigures(root, settings) {
  const amt = Number(String(root.querySelector('#mj-amount')?.value || '').replace(/[^0-9.]/g, '')) || 0;
  const gw = root.querySelector('input[name="mj-gw"]:checked')?.value === '1';
  const f = manualJobFigures(amt, gw, settings);
  const set = (id, v) => { const el = root.querySelector('#' + id); if (el) el.textContent = v; };
  set('mj-o-card', money(f.amount));
  set('mj-o-gwc', gw ? '−' + money(f.gwCharge) : '—');
  set('mj-o-labour', money(Math.max(0, f.labour)));
  set('mj-o-hours', f.hoursLabel);
  set('mj-o-base', money(f.basePay));
  set('mj-o-gwp', gw ? '+' + money(f.gwPay) : '—');
  set('mj-o-pay', money(f.pay));
  set('mj-o-profit', money(f.profit));
  const w = root.querySelector('#mj-o-warn');
  if (w) { w.textContent = f.warn; w.style.display = f.warn ? '' : 'none'; }
}

// ---- Edit homeowner -------------------------------------------------------------
const SOURCES = ['Nextdoor', 'Facebook group', 'Referral', 'Instagram', 'TikTok', 'Other'];
const CONTACTS = ['Phone call', 'Text', 'WhatsApp', 'Email'];

export function renderEditHomeownerModal(state) {
  const c = state.db.clients.find((x) => x.id === state.modal.clientId);
  if (!c) return '';
  const opts = (list, current, blank) => {
    const all = current && !list.includes(current) ? [current, ...list] : list;
    return `<option value="">${blank}</option>` + all.map((v) => `<option ${v === current ? 'selected' : ''}>${escapeHtml(v)}</option>`).join('');
  };
  const students = state.db.employees
    .map((e) => `<option value="${e.id}" ${e.id === c.primary_employee_id ? 'selected' : ''}>${escapeHtml(e.name)}</option>`).join('');
  const val = (v) => escapeHtml(v ?? '');
  return overlay(`
    ${header('Edit homeowner', 'close-modal')}
    <label style="${field}">Name<input class="input" id="eh-name" value="${val(c.name)}" autocomplete="off"></label>
    <label style="${field}">Address (include the postcode)<input class="input" id="eh-address" value="${val(c.address)}" placeholder="e.g. 9 Rydon Park, Exeter EX2 7HW"></label>
    <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px">
      <label style="${field}">City<input class="input" id="eh-city" value="${val(c.city)}"></label>
      <label style="${field}">Their student<select class="input" id="eh-student"><option value="">No one yet</option>${students}</select></label>
      <label style="${field}">Phone<input class="input" id="eh-phone" value="${val(c.phone)}" placeholder="07…"></label>
      <label style="${field}">Email<input class="input" id="eh-email" type="email" value="${val(c.email)}"></label>
      <label style="${field}">Best way to contact<select class="input" id="eh-contact">${opts(CONTACTS, c.preferred_contact, '—')}</select></label>
      <label style="${field}">Where they found us<select class="input" id="eh-source">${opts(SOURCES, c.source, '—')}</select></label>
    </div>
    <label style="${field}">Work / notes<textarea class="input" id="eh-notes" rows="3" style="resize:vertical;min-height:72px;padding-top:8px">${val(c.notes)}</textarea></label>
    <p style="margin:0;font-size:12px;color:var(--color-neutral-700)">If you change the address, their location for the fuel allowance updates when you save.</p>
    <button class="btn btn-primary btn-block" data-act="save-homeowner" data-id="${c.id}">Save changes</button>
  `, 'close-modal');
}
