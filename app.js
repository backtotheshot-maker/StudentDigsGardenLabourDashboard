import { fetchAll, locateHomeowners, addEmployee, addClient, saveManualJob, updateClient, markJobDone, setReview, confirmAll as dbConfirmAll, nudgeHandover, sendPaymentRun, updateEmployeeBank, addExpense, stopExpense, deleteExpense } from './db.js';
import { enrichJobs, readySummary, paymentGroups, fuelDue } from './derive.js';
import { state, setState, goScreen } from './state.js';
import { renderLeftRail, renderRightRail } from './rails.js';
import { renderHome } from './home.js';
import { renderCalendar } from './calendar.js';
import { renderHandovers } from './handovers.js';
import { renderJobs } from './jobs.js';
import { renderPayments } from './payments.js';
import { renderStudents } from './students.js';
import { renderHomeowners } from './homeowners.js';
import { signOut } from './auth.js';
import { renderConnections, mountConnections, resetConnections } from './connections.js';
import { renderAddStudentModal, renderManualJobModal, refreshManualFigures, renderEditHomeownerModal } from './manual.js';
import { manualJobFigures } from './derive.js';
import { escapeHtml, toDate } from './utils.js';

const root = document.getElementById('app');

export async function mountApp() {
  await refresh();
  window.addEventListener('hashchange', onHashChange);
  onHashChange();
  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  root.addEventListener('input', onInput);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.modal) { setState({ modal: null }); render(); } });
}

async function refresh() {
  setState({ loading: true, error: null });
  try {
    const db = await fetchAll();
    setState({ db, loading: false });
    // Fill in any homeowner locations missing (for the fuel allowance) in the
    // background; reload once if any were found. Never blocks the dashboard.
    locateHomeowners(db.clients)
      .then(async (n) => { if (n) { setState({ db: await fetchAll() }); render(); } })
      .catch((e) => console.warn('Homeowner lookup skipped:', e));
  } catch (err) {
    console.error(err);
    setState({ loading: false, error: err.message || String(err) });
  }
  render();
}

function onHashChange() {
  const m = location.hash.match(/^#\/(\w+)/);
  const screen = m ? m[1] : 'home';
  const valid = ['home', 'calendar', 'handovers', 'jobs', 'payments', 'students', 'homeowners', 'connections'];
  setState({ screen: valid.includes(screen) ? screen : 'home' });
  render();
}

function render() {
  if (state.loading && !state.db) {
    root.innerHTML = `<div style="padding:48px;font-size:14px;color:var(--color-neutral-700)">Loading…</div>`;
    return;
  }
  if (state.error) {
    root.innerHTML = `<div style="padding:48px;font-size:14px;color:var(--color-accent-2-800)">Couldn't load the data: ${state.error}</div>`;
    return;
  }

  // Preserve focus + caret across the full-DOM re-render (matters for the
  // homeowners search box, which re-renders on every keystroke).
  const active = document.activeElement;
  const focusKey = active && active.dataset ? active.dataset.act : null;
  const selStart = active && 'selectionStart' in active ? active.selectionStart : null;

  const centre = {
    home: renderHome,
    calendar: renderCalendar,
    handovers: renderHandovers,
    jobs: renderJobs,
    payments: renderPayments,
    students: renderStudents,
    homeowners: renderHomeowners,
    connections: renderConnections,
  }[state.screen](state);

  const errorBanner = state.actionError ? `
    <div style="position:sticky;top:0;z-index:50;display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 24px;background:var(--color-accent-2-200,#fbe2d5);color:var(--color-accent-2-800,#7a2e0e);font-size:13px;border-bottom:2px solid var(--color-text)">
      <span>That didn't save: ${escapeHtml(state.actionError)}</span>
      <button data-act="dismiss-error" style="border:0;background:transparent;font-weight:800;cursor:pointer;color:inherit">Dismiss ✕</button>
    </div>` : '';

  root.innerHTML = `
    <div style="display:flex;flex-direction:column;min-height:100vh">
      ${errorBanner}
      <div style="display:flex;align-items:stretch;flex-wrap:wrap;flex:1">
        ${renderLeftRail(state)}
        <section style="flex:1 1 560px;min-width:0;padding:16px 24px 32px">${centre}</section>
        ${state.screen === 'connections' ? '' : renderRightRail(state)}
      </div>
    </div>
    ${state.modal?.type === 'add-student' ? renderAddStudentModal(state) : ''}
    ${state.modal?.type === 'manual-job' ? renderManualJobModal(state) : ''}
    ${state.modal?.type === 'edit-homeowner' ? renderEditHomeownerModal(state) : ''}`;

  if (state.screen === 'connections') mountConnections(root);

  if (focusKey) {
    const toFocus = root.querySelector(`[data-act="${focusKey}"]`);
    if (toFocus) {
      toFocus.focus();
      if (selStart != null && 'setSelectionRange' in toFocus) toFocus.setSelectionRange(selStart, selStart);
    }
  }
}

async function withRefresh(fn) {
  try {
    await fn();
    setState({ actionError: null });
  } catch (err) {
    console.error(err);
    setState({ actionError: err.message || String(err) || 'Unknown error' });
    // alert() can be silently blocked in some embedded/preview contexts, so
    // the actionError banner (rendered at the top of the page) is the
    // reliable way this surfaces — alert is just a bonus on top of it.
    try { alert(`That didn't save: ${err.message || err}`); } catch {}
  }
  await refresh();
}

function onClick(e) {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  const act = t.dataset.act;
  const jobs = () => enrichJobs(state.db);

  switch (act) {
    case 'nav':
      if (t.dataset.screen !== state.screen) resetConnections();
      goScreen(t.dataset.screen);
      render();
      break;
    case 'logout':
      signOut().then(() => location.reload());
      break;
    case 'cal-prev': {
      let { calYear, calMonth0 } = state;
      calMonth0--; if (calMonth0 < 0) { calMonth0 = 11; calYear--; }
      setState({ calYear, calMonth0 });
      render();
      break;
    }
    case 'cal-next': {
      let { calYear, calMonth0 } = state;
      calMonth0++; if (calMonth0 > 11) { calMonth0 = 0; calYear++; }
      setState({ calYear, calMonth0 });
      render();
      break;
    }
    case 'select-day':
      setState({ dayKey: t.dataset.date, jobId: null });
      render();
      break;
    case 'select-job':
      setState({ jobId: t.dataset.id, dayKey: jobs().find((j) => j.id === t.dataset.id)?.date || state.dayKey });
      render();
      break;
    case 'close-job':
      setState({ jobId: null });
      render();
      break;
    case 'job-filter':
      setState({ jobsFilter: t.dataset.filter });
      render();
      break;
    case 'mark-done': {
      const job = jobs().find((j) => j.id === t.dataset.id);
      if (job) withRefresh(() => markJobDone(job, job.employee, state.db.settings));
      break;
    }
    case 'pay-step':
      setState({ payStep: Number(t.dataset.step) });
      render();
      break;
    case 'pay-continue':
      setState({ payStep: Math.min(2, state.payStep + 1) });
      render();
      break;
    case 'pay-back':
      setState({ payStep: Math.max(0, state.payStep - 1) });
      render();
      break;
    case 'confirm-job':
      withRefresh(() => setReview(t.dataset.id, 'confirmed'));
      break;
    case 'query-job':
      withRefresh(() => setReview(t.dataset.id, 'queried'));
      break;
    case 'reopen-job':
      withRefresh(() => setReview(t.dataset.id, null));
      break;
    case 'confirm-all': {
      const unresolved = jobs().filter((j) => j.stage === 'done' && !j.review_status).map((j) => j.id);
      withRefresh(() => dbConfirmAll(unresolved));
      break;
    }
    case 'topup': {
      const delta = Number(t.dataset.delta);
      const empId = t.dataset.emp;
      const current = state.topUps[empId] || 0;
      const next = Math.max(0, current + delta);
      setState({ topUps: { ...state.topUps, [empId]: next } });
      render();
      break;
    }
    case 'pay-toggle-job': {
      const id = t.dataset.id;
      const payExcluded = { ...state.payExcluded };
      if (payExcluded[id]) delete payExcluded[id]; else payExcluded[id] = true;
      setState({ payExcluded });
      render();
      break;
    }
    case 'dismiss-last-paid':
      setState({ lastPaid: null });
      render();
      break;
    case 'send-payment-student': {
      // Pays just one student: only their ticked jobs and drives are marked
      // paid, and only their top-up is cleared. Everyone else stays waiting.
      const empId = t.dataset.emp;
      const all = jobs();
      const groups = paymentGroups(readySummary(all).jobs, state.topUps, state.payExcluded, fuelDue(state.db, all));
      const g = groups.find((x) => x.employee.id === empId);
      if (!g || !g.count) break;
      const topUps = { ...state.topUps };
      delete topUps[empId];
      withRefresh(async () => {
        await sendPaymentRun([{ jobIds: g.jobs.map((j) => j.id), fuel: g.fuel.map((f) => ({ jobId: f.job.id, amount: f.amount })) }]);
        setState({ topUps, lastPaid: { name: g.employee.name, total: g.pay, jobs: g.jobs.length, drives: g.fuel.length } });
      });
      break;
    }
    case 'send-payment': {
      const all = jobs();
      const groups = paymentGroups(readySummary(all).jobs, state.topUps, state.payExcluded, fuelDue(state.db, all)).filter((g) => g.count);
      if (!groups.length) break;
      const snapshot = {
        total: groups.reduce((s, g) => s + g.pay, 0),
        students: groups.length,
      };
      const rows = groups.map((g) => ({ jobIds: g.jobs.map((j) => j.id), fuel: g.fuel.map((f) => ({ jobId: f.job.id, amount: f.amount })) }));
      const topUps = { ...state.topUps };
      for (const g of groups) delete topUps[g.employee.id];
      withRefresh(async () => {
        // Just flips the ticked jobs/drives to paid — unticked ones stay waiting.
        await sendPaymentRun(rows);
        setState({ paid: true, topUps, lastPaid: null, sentSnapshot: snapshot });
      });
      break;
    }
    case 'open-add-student':
      setState({ modal: { type: 'add-student' } });
      render();
      document.getElementById('ns-name')?.focus();
      break;
    case 'open-manual-job':
      setState({ modal: { type: 'manual-job', empId: t.dataset.emp || null, jobId: t.dataset.job || null } });
      render();
      document.getElementById('mj-amount')?.focus();
      break;
    case 'open-edit-homeowner':
      setState({ modal: { type: 'edit-homeowner', clientId: t.dataset.id } });
      render();
      document.getElementById('eh-name')?.focus();
      break;
    case 'save-homeowner': {
      const v = (id) => { const x = document.getElementById(id)?.value.trim(); return x ? x : null; };
      const name = v('eh-name');
      if (!name) { document.getElementById('eh-name')?.focus(); break; }
      const before = state.db.clients.find((c) => c.id === t.dataset.id);
      const address = v('eh-address');
      const fields = {
        name, address, city: v('eh-city'), phone: v('eh-phone'), email: v('eh-email'),
        preferred_contact: v('eh-contact'), source: v('eh-source'), notes: v('eh-notes'),
        primary_employee_id: v('eh-student'),
      };
      withRefresh(async () => {
        await updateClient(t.dataset.id, fields, (before?.address || null) !== address);
        setState({ modal: null });
        // Look up the new postcode straight away so fuel figures stay right.
        if ((before?.address || null) !== address) await locateHomeowners(state.db.clients.map((c) => (c.id === t.dataset.id ? { ...c, address, lat: null, lng: null } : c))).catch(() => {});
      });
      break;
    }
    case 'close-modal':
      setState({ modal: null });
      render();
      break;
    case 'save-student': {
      const v = (id) => document.getElementById(id)?.value.trim() || null;
      const name = v('ns-name');
      if (!name) { document.getElementById('ns-name')?.focus(); break; }
      const logs_by_hand = document.querySelector('input[name="ns-mode"]:checked')?.value !== 'app';
      withRefresh(async () => {
        await addEmployee({ name, city: v('ns-city'), phone: v('ns-phone'), bank_name: v('ns-bank'), bank_sort_code: v('ns-sort'), bank_account_number: v('ns-acct'), logs_by_hand });
        setState({ modal: null });
      });
      break;
    }
    case 'save-manual-job': {
      const v = (id) => document.getElementById(id)?.value.trim() || '';
      const amount = Number(v('mj-amount').replace(/[^0-9.]/g, ''));
      const green_waste = document.querySelector('input[name="mj-gw"]:checked')?.value === '1';
      const employee_id = v('mj-emp');
      let client_id = v('mj-client');
      const date = v('mj-date');
      const start = v('mj-start') || '10:00';
      const missing = !employee_id ? 'mj-emp' : !client_id ? 'mj-client' : (client_id === '__new' && !v('mj-new-name')) ? 'mj-new-name' : !date ? 'mj-date' : !(amount > 0) ? 'mj-amount' : null;
      if (missing) { const el = document.getElementById(missing); el?.focus(); el?.reportValidity?.(); break; }
      const f = manualJobFigures(amount, green_waste, state.db.settings);
      const [sh, sm] = start.split(':').map(Number);
      const endMins = Math.min(23 * 60 + 55, sh * 60 + sm + f.mins);
      const end_time = `${String(Math.floor(endMins / 60)).padStart(2, '0')}:${String(endMins % 60).padStart(2, '0')}`;
      const id = t.dataset.id || null;
      withRefresh(async () => {
        if (client_id === '__new') client_id = await addClient({ name: v('mj-new-name'), address: v('mj-new-addr') || null, primary_employee_id: employee_id, date });
        await saveManualJob(id, {
          employee_id, client_id, date, start_time: start, end_time, green_waste,
          card_amount: amount, client_charge: Math.round(amount * 100) / 100, pay_amount: Math.round(f.pay * 100) / 100,
          notes: v('mj-notes') || null,
        });
        setState({ modal: null });
      });
      break;
    }
    case 'save-bank': {
      const id = t.dataset.id;
      const bank_name = document.getElementById(`bank-name-${id}`)?.value.trim() || null;
      const bank_sort_code = document.getElementById(`bank-sort-${id}`)?.value.trim() || null;
      const bank_account_number = document.getElementById(`bank-acct-${id}`)?.value.trim() || null;
      withRefresh(() => updateEmployeeBank(id, { bank_name, bank_sort_code, bank_account_number }));
      break;
    }
    case 'pay-done':
      setState({ paid: false, payStep: 0, lastPaid: null });
      goScreen('calendar');
      render();
      break;
    case 'open-student':
      setState({ screen: 'students', stuId: t.dataset.id });
      location.hash = '#/students';
      render();
      break;
    case 'close-student':
      setState({ stuId: null });
      render();
      break;
    case 'open-client':
      goScreen('homeowners');
      render();
      break;
    case 'nudge':
      withRefresh(() => nudgeHandover(t.dataset.id));
      break;
    case 'dismiss-error':
      setState({ actionError: null });
      render();
      break;
    case 'home-open-day': {
      const d = toDate(t.dataset.date);
      setState({ dayKey: t.dataset.date, calYear: d.getFullYear(), calMonth0: d.getMonth() });
      goScreen('calendar');
      render();
      break;
    }
    case 'earn-pick': {
      // Clicking a month on the chart makes it the headline; clicking the
      // already-picked month goes back to this month.
      const key = t.dataset.key;
      setState({ earnSel: state.earnSel === key ? null : key });
      render();
      break;
    }
    case 'earn-shift': {
      const earnOffset = Math.max(0, (state.earnOffset || 0) + Number(t.dataset.dir || 0));
      setState({ earnOffset, earnSel: null });
      render();
      break;
    }
    case 'earn-now':
      setState({ earnOffset: 0, earnSel: null });
      render();
      break;
    case 'toggle-expense-form':
      setState({ showExpenseForm: !state.showExpenseForm });
      render();
      break;
    case 'add-expense': {
      const description = document.getElementById('expense-desc')?.value.trim();
      const amount = Number(document.getElementById('expense-amount')?.value);
      const type = document.getElementById('expense-type')?.value;
      const date = document.getElementById('expense-date')?.value;
      if (!description || !(amount > 0) || !date) {
        setState({ actionError: 'Fill in a description, an amount above £0, and a date before adding an expense.' });
        render();
        break;
      }
      setState({ showExpenseForm: false });
      withRefresh(() => addExpense({ description, amount, type, date }));
      break;
    }
    case 'stop-expense':
      withRefresh(() => stopExpense(t.dataset.id));
      break;
    case 'delete-expense':
      withRefresh(() => deleteExpense(t.dataset.id));
      break;
    default:
      break;
  }
}

function onChange(e) {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  if (t.dataset.act === 'mj-calc') { refreshManualFigures(root, state.db.settings); return; }
  if (t.dataset.act === 'mj-client') {
    const box = document.getElementById('mj-new-client');
    if (box) box.style.display = t.value === '__new' ? 'grid' : 'none';
    if (t.value === '__new') document.getElementById('mj-new-name')?.focus();
    return;
  }
  if (t.dataset.act === 'cal-view') {
    setState({ calView: t.dataset.view });
    render();
  }
}

function onInput(e) {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  if (t.dataset.act === 'mj-calc') { refreshManualFigures(root, state.db.settings); return; }
  if (t.dataset.act === 'search-homeowners') {
    setState({ homeownerSearch: t.value });
    render();
  }
}
