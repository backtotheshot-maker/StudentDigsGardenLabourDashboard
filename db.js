import { client } from './supabaseClient.js';
import { EMPLOYEE_PAY_RATE, CLIENT_CHARGE_RATE } from './config.js';
import { timeToHours } from './utils.js';

// ---- reads ----------------------------------------------------------------

export async function fetchAll() {
  const [employees, clients, jobs, settingsRows, payments, expenses] = await Promise.all([
    client.from('employees').select('*').order('name'),
    client.from('clients').select('*').order('name'),
    client.from('jobs').select('*').order('date', { ascending: false }),
    client.from('business_settings').select('*').eq('id', 1).maybeSingle(),
    client.from('payments').select('*'),
    client.from('expenses').select('*').order('date', { ascending: false }),
  ]);
  for (const r of [employees, clients, jobs, payments, expenses]) {
    if (r.error) throw r.error;
  }
  if (settingsRows.error) throw settingsRows.error;

  return {
    employees: employees.data || [],
    clients: clients.data || [],
    jobs: jobs.data || [],
    settings: settingsRows.data || {},
    payments: payments.data || [],
    expenses: expenses.data || [],
  };
}

// ---- money rules ------------------------------------------------------------
// Flat business model: every employee is paid £14/hr, every homeowner is
// billed £16/hr. Green waste is the one variable add-on (+£10 client / +£8
// employee), read from business_settings since that's already DB-editable.

export function computeJobMoney(job, employee, settings) {
  const h = jobHours(job);
  const gwPay = Number(settings.green_waste_pay ?? 8);
  const gwCharge = Number(settings.green_waste_charge ?? 10);
  const pay = job.pay_amount != null ? Number(job.pay_amount) : h * EMPLOYEE_PAY_RATE + (job.green_waste ? gwPay : 0);
  const billed = job.client_charge != null ? Number(job.client_charge) : h * CLIENT_CHARGE_RATE + (job.green_waste ? gwCharge : 0);
  return { hours: h, pay, billed };
}

export function jobHours(job) {
  return timeToHours(job.start_time, job.end_time);
}

// ---- mutations --------------------------------------------------------------

export async function markJobDone(job, employee, settings) {
  // 'completed' is the employee app's own vocabulary for "finished" — the
  // dashboard's "done, to pay" vs "paid" distinction comes from payment_id,
  // not from a separate status value, so this never touches anything the
  // employee app doesn't already expect.
  const { hours: h, pay, billed } = computeJobMoney(job, employee, settings);
  const { error } = await client
    .from('jobs')
    .update({ status: 'completed', pay_amount: pay, client_charge: billed })
    .eq('id', job.id);
  if (error) throw error;
}

export async function setReview(jobId, review_status) {
  const { error } = await client.from('jobs').update({ review_status }).eq('id', jobId);
  if (error) throw error;
}

export async function confirmAll(jobIds) {
  if (!jobIds.length) return;
  const { error } = await client.from('jobs').update({ review_status: 'confirmed' }).in('id', jobIds);
  if (error) throw error;
}

export async function updateEmployeeBank(employeeId, { bank_name, bank_sort_code, bank_account_number }) {
  const bank_last4 = bank_account_number ? String(bank_account_number).replace(/\s+/g, '').slice(-4) : null;
  const { error } = await client
    .from('employees')
    .update({ bank_name, bank_sort_code, bank_account_number, bank_last4 })
    .eq('id', employeeId);
  if (error) throw error;
}

export async function nudgeHandover(clientId) {
  const { error } = await client.from('clients').update({ last_nudged_at: new Date().toISOString() }).eq('id', clientId);
  if (error) throw error;
}

// Sends a payment run: flips every job across all the given rows to paid.
// NOTE: there is no live bank/Starling integration here and no bookkeeping
// row is written either — this is deliberately just the "settle these jobs"
// step; moving the actual money is still a manual step outside this app.
// Only `jobs.paid` changes here — jobs.status stays 'completed' (the
// employee app's value), so the employee app's own reads/writes are never
// touched by a payment run.
// Each row: { jobIds: [...], fuel: [{ jobId, amount }] } — jobIds are marked
// paid; each drive is marked fuel_paid with the amount paid for it locked in.
export async function sendPaymentRun(rows) {
  const jobIds = rows.flatMap((row) => row.jobIds || []);
  if (jobIds.length) {
    const { error } = await client.from('jobs').update({ paid: true }).in('id', jobIds);
    if (error) throw error;
  }
  const fuel = rows.flatMap((row) => row.fuel || []);
  const at = new Date().toISOString();
  for (const f of fuel) {
    const { error } = await client.from('jobs')
      .update({ fuel_paid: true, fuel_paid_amount: Math.round(f.amount * 100) / 100, fuel_paid_at: at })
      .eq('id', f.jobId);
    if (error) throw error;
  }
}

// ---- expenses ---------------------------------------------------------------
// One-off: `date` is when it was incurred. Monthly (e.g. an insurance direct
// debit): `date` is the first charge date, and it keeps accruing once a month
// against profit until `ended_date` is set (via stopExpense) — nothing is
// deleted just because it stopped, so past months still count.

export async function addExpense({ description, amount, type, date }) {
  const { error } = await client.from('expenses').insert({ description, amount, type, date });
  if (error) throw error;
}

export async function stopExpense(id, ended_date = new Date().toISOString().slice(0, 10)) {
  const { error } = await client.from('expenses').update({ ended_date }).eq('id', id);
  if (error) throw error;
}

export async function deleteExpense(id) {
  const { error } = await client.from('expenses').delete().eq('id', id);
  if (error) throw error;
}

// ---- homeowner locations ------------------------------------------------------
// The fuel allowance needs each homeowner's location. Any homeowner without
// one whose address contains a UK postcode gets looked up on postcodes.io
// (free, no key) and saved, so new clients the student app adds are picked
// up automatically next time the dashboard loads. Returns how many were saved.
const POSTCODE_RE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i;

export function postcodeIn(text) {
  const m = POSTCODE_RE.exec(text || '');
  return m ? `${m[1]} ${m[2]}`.toUpperCase() : null;
}

export async function locateHomeowners(clients) {
  const todo = clients
    .filter((c) => c.lat == null || c.lng == null)
    .map((c) => ({ id: c.id, postcode: postcodeIn(c.address) || postcodeIn(c.city) }))
    .filter((c) => c.postcode)
    .slice(0, 100);
  if (!todo.length) return 0;
  const res = await fetch('https://api.postcodes.io/postcodes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ postcodes: todo.map((c) => c.postcode) }),
  });
  if (!res.ok) return 0;
  const { result } = await res.json();
  let saved = 0;
  for (let i = 0; i < todo.length; i++) {
    const hit = result?.[i]?.result;
    if (!hit) continue;
    const { error } = await client.from('clients').update({ lat: hit.latitude, lng: hit.longitude }).eq('id', todo[i].id);
    if (!error) saved++;
  }
  return saved;
}

// ---- students and jobs added by hand ------------------------------------------
const STUDENT_COLOURS = ['#2563eb', '#c2410c', '#7c3aed', '#0f766e', '#be185d', '#a16207', '#4d7c0f', '#0369a1'];

export async function addEmployee({ name, city, phone, bank_name, bank_sort_code, bank_account_number, logs_by_hand }) {
  const bank_last4 = bank_account_number ? String(bank_account_number).replace(/\s+/g, '').slice(-4) : null;
  const color_hex = STUDENT_COLOURS[Math.floor(Math.random() * STUDENT_COLOURS.length)];
  const { error } = await client.from('employees').insert({
    name, city, phone, bank_name, bank_sort_code, bank_account_number, bank_last4,
    logs_by_hand, color_hex, hourly_rate: EMPLOYEE_PAY_RATE, active: true,
  });
  if (error) throw error;
}

export async function addClient({ name, address, primary_employee_id, date }) {
  const { data, error } = await client.from('clients')
    .insert({ name, address, primary_employee_id, handed_over_date: date, first_booking_date: date })
    .select('id').single();
  if (error) throw error;
  return data.id;
}

// A job logged by hand is saved already finished and confirmed (it comes from
// a real card payment): status 'completed' — the app's own word, nothing new —
// with what the homeowner paid as client_charge and the worked-out pay as
// pay_amount, so every screen counts it exactly like an app job.
export async function saveManualJob(id, row) {
  const q = id
    ? client.from('jobs').update(row).eq('id', id)
    : client.from('jobs').insert({ ...row, status: 'completed', review_status: 'confirmed', manual: true, job_type: 'general_labour' });
  const { error } = await q;
  if (error) throw error;
}

// Edits a homeowner. If the address changed, their saved location is cleared
// so locateHomeowners() looks the new postcode up (for the fuel allowance).
export async function updateClient(id, fields, addressChanged) {
  const row = addressChanged ? { ...fields, lat: null, lng: null } : fields;
  const { error } = await client.from('clients').update(row).eq('id', id);
  if (error) throw error;
}
