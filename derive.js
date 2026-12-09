import { EMPLOYEE_PAY_RATE, CLIENT_CHARGE_RATE } from './config.js';
// Pure selectors over the loaded db + local draft state. Screens call these
// instead of poking at raw rows, so the money/status rules live in one place.

import { computeJobMoney } from './db.js';
import { isoDate, dowMon0, toDate } from './utils.js';

export function indexById(rows) {
  const m = {};
  for (const r of rows) m[r.id] = r;
  return m;
}

// The employee app owns jobs.status and only ever writes 'upcoming' or
// 'completed' — the dashboard's three-stage view (booked / done, to pay /
// paid) is derived from that plus its own `paid` flag, never stored as a
// third status value, so the employee app's own reads/writes are never
// affected by this. (`payment_id` is also checked for backwards-compatibility
// with jobs paid before the simpler `paid` flag existed.)
export function jobStage(job) {
  if (job.paid || job.payment_id) return 'paid';
  if (job.status === 'completed') return 'done';
  return 'booked';
}

export function enrichJobs(db) {
  const employeesById = indexById(db.employees);
  const clientsById = indexById(db.clients);
  return db.jobs.map((job) => {
    const employee = employeesById[job.employee_id];
    const homeowner = clientsById[job.client_id];
    const { hours, pay, billed } = computeJobMoney(job, employee, db.settings);
    return { ...job, employee, homeowner, hours, pay, billed, stage: jobStage(job) };
  });
}

// A job is "payable" once the student has marked it done and it hasn't been
// queried away. It stays payable (and counted in owed totals) whether or not
// it has been explicitly confirmed yet — querying is what removes it.
export function isPayable(job) {
  return job.stage === 'done' && job.review_status !== 'queried';
}

export function owedSummary(jobs) {
  const payable = jobs.filter(isPayable);
  const pay = payable.reduce((s, j) => s + j.pay, 0);
  const students = new Set(payable.map((j) => j.employee_id));
  return { pay, count: payable.length, students: students.size, jobs: payable };
}

// A job only goes through to a payment run once it's been explicitly
// confirmed on step 1 — unconfirmed jobs still count as owed (above) but wait
// on the Check step until you've confirmed them.
export function isReadyToPay(job) {
  return job.stage === 'done' && job.review_status === 'confirmed';
}

export function readySummary(jobs) {
  const ready = jobs.filter(isReadyToPay);
  const pay = ready.reduce((s, j) => s + j.pay, 0);
  const students = new Set(ready.map((j) => j.employee_id));
  return { pay, count: ready.length, students: students.size, jobs: ready };
}

// Groups ready-to-pay jobs by employee, with any top-up folded into `pay`.
// `excluded` is a map of jobId -> true for jobs unticked on the Send step:
// they stay listed (`allJobs`) but don't count towards that student's `pay`
// and aren't marked paid. Shared by the payments screen (what's shown) and
// app.js (what's marked paid), so both always agree on who's being paid and
// for how much.
export function paymentGroups(readyJobs, topUps = {}, excluded = {}, fuelItems = []) {
  const byEmp = {};
  for (const j of readyJobs) (byEmp[j.employee_id] ||= { employee: j.employee, jobs: [], fuel: [] }).jobs.push(j);
  // Drives (fuel allowance) owed to a student join their card too, even when
  // none of their jobs are waiting — each drive is paid on its own, keyed
  // 'fuel:<jobId>' in `excluded` so it can be ticked/unticked separately.
  for (const f of fuelItems) (byEmp[f.job.employee_id] ||= { employee: f.job.employee, jobs: [], fuel: [] }).fuel.push(f);
  return Object.values(byEmp)
    .filter((g) => g.employee)
    .map((g) => {
      const allJobs = g.jobs.sort((a, b) => a.date.localeCompare(b.date));
      const selected = allJobs.filter((j) => !excluded[j.id]);
      const allFuel = g.fuel.sort((a, b) => a.job.date.localeCompare(b.job.date));
      const fuel = allFuel.filter((f) => !excluded['fuel:' + f.job.id]);
      const basePay = selected.reduce((s, j) => s + j.pay, 0);
      const fuelPay = fuel.reduce((s, f) => s + f.amount, 0);
      const topUp = selected.length ? (topUps[g.employee.id] || 0) : 0;
      return { employee: g.employee, allJobs, jobs: selected, allFuel, fuel, fuelPay, pay: basePay + fuelPay + topUp, topUp, count: selected.length + fuel.length };
    })
    .sort((a, b) => a.employee.name.localeCompare(b.employee.name));
}

export function handoverList(db) {
  return db.clients
    .filter((c) => !c.first_booking_date)
    .map((c) => {
      const employee = db.employees.find((e) => e.id === c.primary_employee_id);
      const chasedToday = c.last_nudged_at && isoDate(new Date(c.last_nudged_at)) === isoDate(new Date());
      return { ...c, employee, chasedToday };
    })
    .sort((a, b) => (a.handed_over_date || '').localeCompare(b.handed_over_date || ''));
}

export function badges(db, jobs) {
  const owed = owedSummary(jobs);
  return {
    handovers: handoverList(db).filter((h) => !h.chasedToday).length,
    payments: owed.count,
  };
}

export function monthWindow(year, month0) {
  const first = new Date(year, month0, 1);
  const start = new Date(first);
  start.setDate(first.getDate() - dowMon0(first)); // back up to the Monday on/before the 1st
  const cells = [];
  for (let i = 0; i < 35; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    cells.push(d);
  }
  return cells;
}

export function jobsOnDate(jobs, dateIso) {
  return jobs.filter((j) => j.date === dateIso).sort((a, b) => a.start_time.localeCompare(b.start_time));
}

export function jobsInMonth(jobs, year, month0) {
  const prefix = `${year}-${String(month0 + 1).padStart(2, '0')}`;
  return jobs.filter((j) => j.date.startsWith(prefix));
}

export function studentSummary(db, jobs, employee) {
  const theirJobs = jobs.filter((j) => j.employee_id === employee.id);
  const owed = owedSummary(theirJobs);
  const weekAhead = theirJobs.filter((j) => j.stage === 'booked' && withinNextWeek(j.date));
  const theirClients = db.clients.filter((c) => c.primary_employee_id === employee.id);
  const paidJobs = theirJobs.filter((j) => j.stage === 'paid');
  const paidToDate = paidJobs.reduce((s, j) => s + j.pay, 0);
  const totalHours = theirJobs.reduce((s, j) => s + j.hours, 0);
  return {
    theirJobs: theirJobs.sort((a, b) => b.date.localeCompare(a.date)),
    theirClients,
    owed,
    weekAheadHours: weekAhead.reduce((s, j) => s + j.hours, 0),
    paidToDate,
    jobsToDate: paidJobs.length,
    totalHours,
  };
}

function withinNextWeek(dateIso) {
  const d = new Date(dateIso);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = (d - today) / 86400000;
  return diff >= 0 && diff < 7;
}

// ---- home / analytics ---------------------------------------------------

// Mon-Sun range for "this week" (offsetWeeks 0) or a week either side of it.
export function weekRange(offsetWeeks = 0) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const monday = new Date(today);
  monday.setDate(today.getDate() - dowMon0(today) + offsetWeeks * 7);
  const days = [...Array(7)].map((_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return d;
  });
  return { start: isoDate(monday), end: isoDate(days[6]), days };
}

export function hoursInRange(jobs, startIso, endIso) {
  return jobs.filter((j) => j.date >= startIso && j.date <= endIso).reduce((s, j) => s + j.hours, 0);
}

// How many monthly charges have fallen between a start date and an end date
// (inclusive of the start date's month, exclusive of a charge day not yet
// reached in the end month) — e.g. started 15 Jan, checked on 10 Mar -> 2
// (Jan, Feb charges have happened; March's hasn't hit the 15th yet).
export function monthsElapsed(fromIso, toIso) {
  const from = toDate(fromIso);
  const to = toDate(toIso);
  let months = (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth()) + 1;
  if (to.getDate() < from.getDate()) months -= 1;
  return Math.max(0, months);
}

// All-time revenue/profit, plus the current monthly expense run-rate. Revenue
// is recognised when a job is completed (whether or not it's been paid out
// yet), starting from business_settings.starting_revenue as the baseline for
// work done before this dashboard existed.
export function financeSummary(db, jobs) {
  const completed = jobs.filter((j) => j.status === 'completed');
  const revenue = Number(db.settings.starting_revenue || 0) + completed.reduce((s, j) => s + j.billed, 0);
  const payCosts = completed.reduce((s, j) => s + j.pay, 0);

  const todayIso = isoDate(new Date());
  let oneOffTotal = 0, monthlyAccrued = 0, monthlyRunRate = 0;
  for (const e of db.expenses || []) {
    const amount = Number(e.amount || 0);
    if (e.type === 'one_off') {
      oneOffTotal += amount;
    } else {
      const endIso = e.ended_date || todayIso;
      monthlyAccrued += monthsElapsed(e.date, endIso) * amount;
      if (!e.ended_date) monthlyRunRate += amount;
    }
  }

  const expensesTotal = oneOffTotal + monthlyAccrued;
  const profit = revenue - payCosts - expensesTotal;
  return { revenue, payCosts, oneOffTotal, monthlyAccrued, expensesTotal, monthlyRunRate, profit };
}

// Trailing calendar-month buckets for the Home earnings chart — revenue and
// profit per month, oldest first, always `monthsBack` long even where a
// month has no jobs (zero-filled, not skipped, so the x-axis stays even).
// Same recognition rule as financeSummary: a job counts in the month it was
// completed. Monthly recurring expenses count in full for any month they
// were active in at all (a lighter-weight approximation than financeSummary's
// day-accurate `monthsElapsed`, appropriate for a trend chart rather than a
// running total).
// `endOffset` moves the whole window back in time: 0 = ends this month,
// 1 = ends last month, and so on (used by the ‹ › arrows on the chart).
export function monthlySeries(db, jobs, monthsBack = 6, endOffset = 0) {
  const completed = jobs.filter((j) => j.status === 'completed');
  const first = new Date();
  first.setDate(1); // avoid month-length rollover when stepping by month

  const months = [];
  for (let i = monthsBack - 1; i >= 0; i--) {
    const d = new Date(first.getFullYear(), first.getMonth() - i - endOffset, 1);
    months.push({ year: d.getFullYear(), month0: d.getMonth() });
  }

  return months.map(({ year, month0 }) => {
    const prefix = `${year}-${String(month0 + 1).padStart(2, '0')}`;
    const monthJobs = completed.filter((j) => j.date.startsWith(prefix));
    const revenue = monthJobs.reduce((s, j) => s + j.billed, 0);
    const payCosts = monthJobs.reduce((s, j) => s + j.pay, 0);

    const monthStart = isoDate(new Date(year, month0, 1));
    const monthEnd = isoDate(new Date(year, month0 + 1, 0));
    let expenses = 0;
    for (const e of db.expenses || []) {
      const amount = Number(e.amount || 0);
      if (e.type === 'one_off') {
        if (e.date >= monthStart && e.date <= monthEnd) expenses += amount;
      } else if (e.date <= monthEnd && (!e.ended_date || e.ended_date >= monthStart)) {
        expenses += amount;
      }
    }

    const profit = revenue - payCosts - expenses;
    const hours = monthJobs.reduce((s, j) => s + j.hours, 0);
    return { year, month0, revenue, profit, payCosts, expenses, hours, jobs: monthJobs.length };
  });
}

// Revenue / profit for one month up to and including `day` (1-31), using the
// same rules as monthlySeries: completed jobs by their date, one-off expenses
// on their date, monthly expenses counted in full once they're active that
// month. Used for the "ahead of / behind last month at this point" pill.
export function monthToDate(db, jobs, year, month0, day) {
  const lastDay = new Date(year, month0 + 1, 0).getDate();
  const cutoff = isoDate(new Date(year, month0, Math.min(day, lastDay)));
  const monthStart = isoDate(new Date(year, month0, 1));
  const done = jobs.filter((j) => j.status === 'completed' && j.date >= monthStart && j.date <= cutoff);
  const revenue = done.reduce((s, j) => s + j.billed, 0);
  const payCosts = done.reduce((s, j) => s + j.pay, 0);
  let expenses = 0;
  for (const e of db.expenses || []) {
    const amount = Number(e.amount || 0);
    if (e.type === 'one_off') {
      if (e.date >= monthStart && e.date <= cutoff) expenses += amount;
    } else if (e.date <= cutoff && (!e.ended_date || e.ended_date >= monthStart)) {
      expenses += amount;
    }
  }
  return { revenue, profit: revenue - payCosts - expenses };
}

// ---- fuel allowance ---------------------------------------------------------
// Mileage for one student's jobs (business_settings.fuel_employee_id — Sam
// Reeve), from their base postcode (fuel_base_lat/lng). Each day's jobs are
// driven as one round: base → first job → next job … → back to base, in
// start-time order, so two jobs on the same day aren't double-counted. Each
// job carries the leg that gets you to it; the day's last job also carries
// the drive home. Distances are straight-line × fuel_road_factor (1.3 by
// default, a standard allowance for roads not being straight) — estimates,
// not satnav miles. Money uses HMRC's approved rates: fuel_rate (55p) for the
// first 10,000 miles in each tax year (6 April – 5 April), fuel_rate_over
// (25p) after that.
const R_MILES = 3958.8;
function crowMiles(a, b) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R_MILES * Math.asin(Math.sqrt(h));
}

function taxYearStart(dateIso) {
  const [y, m, d] = dateIso.split('-').map(Number);
  const afterApr6 = m > 4 || (m === 4 && d >= 6);
  return afterApr6 ? y : y - 1;
}

// Returns { byJob: { [jobId]: { miles, amount } | { missing: true } },
//           employeeId, ready }
export function fuelAllowances(db, jobs) {
  const s = db.settings || {};
  const empId = s.fuel_employee_id;
  const base = s.fuel_base_lat != null && s.fuel_base_lng != null ? { lat: Number(s.fuel_base_lat), lng: Number(s.fuel_base_lng) } : null;
  const byJob = {};
  if (!empId || !base) return { byJob, employeeId: empId, ready: false };

  const factor = Number(s.fuel_road_factor ?? 1.3);
  const rate = Number(s.fuel_rate ?? 0.55);
  const rateOver = Number(s.fuel_rate_over ?? 0.25);
  const road = (a, b) => crowMiles(a, b) * factor;

  const mine = jobs.filter((j) => j.employee_id === empId);
  const byDate = {};
  for (const j of mine) (byDate[j.date] ||= []).push(j);

  for (const dayJobs of Object.values(byDate)) {
    dayJobs.sort((a, b) => (a.start_time || '').localeCompare(b.start_time || ''));
    let prev = base;
    let lastPlaced = null;
    for (const j of dayJobs) {
      const h = j.homeowner;
      if (!h || h.lat == null || h.lng == null) { byJob[j.id] = { missing: true }; continue; }
      const here = { lat: Number(h.lat), lng: Number(h.lng) };
      byJob[j.id] = { miles: road(prev, here) };
      prev = here;
      lastPlaced = j;
    }
    if (lastPlaced) byJob[lastPlaced.id].miles += road(prev, base);
  }

  // Price the miles in date order so the 10,000-mile threshold falls on the
  // right job; booked (future) jobs come after completed ones on equal dates.
  const ordered = mine
    .filter((j) => byJob[j.id] && !byJob[j.id].missing)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.start_time || '').localeCompare(b.start_time || ''));
  const usedByYear = {};
  for (const j of ordered) {
    const f = byJob[j.id];
    const ty = taxYearStart(j.date);
    const used = usedByYear[ty] || 0;
    const atFull = Math.max(0, Math.min(f.miles, 10000 - used));
    f.amount = atFull * rate + (f.miles - atFull) * rateOver;
    // Once a drive has been paid, the amount paid is what it's worth — later
    // changes to rates or locations never rewrite history.
    if (j.fuel_paid) { f.paid = true; if (j.fuel_paid_amount != null) f.amount = Number(j.fuel_paid_amount); }
    usedByYear[ty] = used + f.miles;
  }
  return { byJob, employeeId: empId, ready: true };
}

// Totals for completed jobs in the current tax year.
export function fuelTotals(db, jobs, fuel) {
  const today = isoDate(new Date());
  const ty = taxYearStart(today);
  let miles = 0, amount = 0, count = 0, missing = 0;
  for (const j of jobs) {
    if (j.employee_id !== fuel.employeeId || j.status !== 'completed' || taxYearStart(j.date) !== ty) continue;
    const f = fuel.byJob[j.id];
    if (!f) continue;
    if (f.missing) { missing++; continue; }
    miles += f.miles; amount += f.amount; count++;
  }
  return { miles, amount, count, missing, taxYear: `${ty}/${String(ty + 1).slice(2)}` };
}

// Drives still owed: completed jobs for the fuel student whose fuel hasn't
// been paid yet (and whose homeowner has a location, so it can be priced).
export function fuelDue(db, jobs) {
  const fuel = fuelAllowances(db, jobs);
  return jobs
    .filter((j) => j.status === 'completed' && !j.fuel_paid)
    .map((j) => ({ job: j, f: fuel.byJob[j.id] }))
    .filter(({ f }) => f && !f.missing && f.amount > 0)
    .map(({ job, f }) => ({ job, miles: f.miles, amount: f.amount }));
}

// ---- jobs logged by hand -------------------------------------------------------
// From the amount taken on the card: take off the green waste charge if it
// was included, divide what's left by the £16/hr client rate to get the hours
// (rounded to the nearest 5 minutes, the same steps the app uses), then pay
// the student £14/hr for those hours plus the green waste bonus.
export function manualJobFigures(amount, greenWaste, settings = {}) {
  const rate = CLIENT_CHARGE_RATE;
  const payRate = EMPLOYEE_PAY_RATE;
  const gwCharge = Number(settings.green_waste_charge ?? 10);
  const gwPayAmt = Number(settings.green_waste_pay ?? 8);
  const amt = Math.max(0, Number(amount) || 0);
  const labour = amt - (greenWaste ? gwCharge : 0);
  const rawMins = Math.max(0, (labour / rate) * 60);
  const mins = Math.round(rawMins / 5) * 5;
  const hours = mins / 60;
  const basePay = hours * payRate;
  const gwPay = greenWaste ? gwPayAmt : 0;
  const pay = basePay + gwPay;
  const hoursLabel = `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, '0')}m`;
  let warn = '';
  if (amt && labour < 0) warn = `That's less than the £${gwCharge.toFixed(1)} green waste charge. Check the amount, or switch green waste off.`;
  else if (amt && Math.abs(rawMins - mins) > 0.5) warn = `That amount doesn't split into exact 5-minute blocks at £${rate.toFixed(1)}/hr, so it's rounded to ${hoursLabel}. Was it an older £15.0/hr client, or a tip?`;
  return { amount: amt, labour, mins, hours, hoursLabel, basePay, gwPay, gwCharge, pay, profit: amt - pay, rate, payRate, warn };
}
