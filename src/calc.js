/* calc.js — เครื่องคำนวณเงินเดือน (pure functions, ไม่แตะ DOM)
 * ใช้ได้ทั้งในเบราว์เซอร์ (window.PayrollCalc) และ Node (module.exports) เพื่อทดสอบ
 * ค่าอัตราทั้งหมดมาจาก settings ที่มี effectiveFrom — ไม่มีอัตรากฎหมายฝังในสูตร
 */
(function (root) {
  'use strict';

  const pad = n => String(n).padStart(2, '0');
  const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  const daysInMonth = (y, m) => new Date(y, m, 0).getDate();
  const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const dow = s => parseDate(s).getDay();
  const toMin = t => { if (!t) return null; const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };
  const fromMin = m => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  const sum = (a, f = x => x) => a.reduce((s, x) => s + (Number(f(x)) || 0), 0);

  function roundTo(v, step, mode) {
    if (!step || mode === 'none') return v;
    const q = v / step;
    const r = mode === 'floor' ? Math.floor(q + 1e-9) : mode === 'ceil' ? Math.ceil(q - 1e-9) : Math.round(q + 1e-9);
    return r * step;
  }

  /* ค่าเริ่มต้น = พฤติกรรมของชีต [MST] คำนวณเงินเดือน 2026 (ให้ HR ยืนยัน/แก้ในหน้า ตั้งค่า) */
  const DEFAULT_SETTINGS = {
    id: 'v2026-01',
    effectiveFrom: '2026-01-01',
    note: 'ค่าเริ่มต้นเลียนแบบสูตรในชีตปี 2026 — ต้องยืนยันกับผู้รับผิดชอบก่อนใช้จริง',
    dayDivisor: 30,            // อัตรารายวันของพนักงานรายเดือน = (เงินเดือน + รายได้ประจำอื่น) / dayDivisor
    hoursPerDay: 8,            // ค่าจ้างต่อชั่วโมง = อัตรารายวัน / hoursPerDay
    freeSundaysPerMonth: 2,    // อาทิตย์ที่ไม่หัก (ชีตเดิม: หัก 2 วันเมื่อมี 4 อาทิตย์, 3 วันเมื่อมี 5)
    ot: { multiplier: 1, roundStep: 10, roundMode: 'round', minMinutes: 30, blockMinutes: 30, autoApprove: true },
    advance: { maxPct: 50, maxInstallments: 6 },
    attendance: { dupMinutes: 10, lunchFrom: '11:30', lunchTo: '14:00', lunchTarget: '12:00', breakInMaxMin: 120, outFrom: '16:30', halfDayOutFrom: '12:00', lateHalfDayFrom: '11:00', earlyOutGraceMin: 30, autoLeaveType: 'ลากิจ' },
    dailyPaidSundays: 2,       // รายวัน: ค่าแรงพิเศษ (วันอาทิตย์) ทุกเดือน
    sso: { enabled: true, ratePct: 5, minBase: 1650, maxBase: 17500, includeOtherIncome: false, prorate: true, roundMode: 'none' },
    welfare: { enabled: false, ratePct: 0 },
    w1: { cutoffDay: 15, pct: 100, roundStep: 1, roundMode: 'floor' },
    late: { perOccurrence: 0, perMinute: 0, graceMinutes: 0 },
    netRound: { step: 1, mode: 'round' },
    payday: { shiftBackOnSunday: true, shiftBackOnHoliday: true },
    absence: { deductUnexcusedMonthly: false },
    sundayWorkCountsForDaily: false,
    leaveTypes: [
      { name: 'ลาป่วย', deductMonthly: true, paidDaily: false },
      { name: 'ลากิจ', deductMonthly: true, paidDaily: false },
      { name: 'ลาพักร้อน', deductMonthly: true, paidDaily: false },
      { name: 'ลาอื่นๆ', deductMonthly: true, paidDaily: false }
    ],
    groups: [
      { id: 'tech', name: 'ช่าง', checkinFrom: '07:30', checkinTo: '07:45', lunchMin: 45, end: '17:30' },
      { id: 'office', name: 'ขาย/ประสานงาน/บัญชี', checkinFrom: '08:00', checkinTo: '08:05', lunchMin: 45, end: '17:30' },
      { id: 'maid', name: 'แม่บ้าน', checkinFrom: '07:00', checkinTo: '07:30', lunchMin: 45, end: '17:30' }
    ]
  };

  const ENDED = ['ลาออก', 'เลิกจ้าง', 'ครบกำหนดฝึกงาน', 'สิ้นสุด'];
  const ACTIVE = ['พนักงานประจำ', 'ทดลองงาน', 'ทำงาน'];
  const STATUSES = ['พนักงานประจำ', 'ทดลองงาน', 'ลาออก', 'เลิกจ้าง', 'ครบกำหนดฝึกงาน', 'พักงาน'];
  const ITEM_CODES = {
    earning: [
      { code: 'ot_hours', name: 'OT (ชั่วโมง)', unit: 'hours' },
      { code: 'ot', name: 'OT (จำนวนเงิน)' },
      { code: 'commission', name: 'คอมมิชชั่น/สวัสดิการ' },
      { code: 'bonus', name: 'โบนัส' },
      { code: 'allowance', name: 'เบี้ยเลี้ยง' },
      { code: 'other_income', name: 'รายได้อื่น' }
    ],
    deduction: [
      { code: 'advance', name: 'เบิกล่วงหน้า' },
      { code: 'card', name: 'ค่าใช้จ่ายบัตร' },
      { code: 'insurance', name: 'ประกันแรกเข้า' },
      { code: 'uniform', name: 'ค่า uniform' },
      { code: 'damage', name: 'ค่าความเสียหาย', needsEvidence: true },
      { code: 'water', name: 'ค่าน้ำ' },
      { code: 'electric', name: 'ค่าไฟ' },
      { code: 'late', name: 'มาสาย' },
      { code: 'tax', name: 'ภาษีหัก ณ ที่จ่าย' },
      { code: 'other', name: 'หักอื่นๆ' }
    ]
  };
  const itemName = code => {
    for (const k of ['earning', 'deduction']) { const f = ITEM_CODES[k].find(i => i.code === code); if (f) return f.name; }
    return code;
  };

  function settingsFor(versions, dateStr) {
    const list = (versions && versions.length ? versions : [DEFAULT_SETTINGS]).slice()
      .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
    let pick = list[0];
    for (const v of list) if (v.effectiveFrom <= dateStr) pick = v;
    return deepMerge(DEFAULT_SETTINGS, pick);
  }
  function deepMerge(a, b) {
    if (Array.isArray(b)) return b.slice();
    if (b && typeof b === 'object') {
      const o = Object.assign({}, a);
      for (const k of Object.keys(b)) o[k] = (a && typeof a[k] === 'object' && !Array.isArray(a[k])) ? deepMerge(a[k], b[k]) : b[k];
      return o;
    }
    return b === undefined ? a : b;
  }

  /* ---------- วันจ่าย ---------- */
  function paydays(year, month, holidays, s) {
    const hol = new Set((holidays || []).map(h => h.date));
    const shift = d => {
      let dt = parseDate(d), guard = 0;
      while (guard++ < 10) {
        const str = ymd(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
        const bad = (s.payday.shiftBackOnSunday && dt.getDay() === 0) || (s.payday.shiftBackOnHoliday && hol.has(str));
        if (!bad) return str;
        dt.setDate(dt.getDate() - 1);
      }
      return d;
    };
    return { W1: shift(ymd(year, month, s.w1.cutoffDay)), W2: shift(ymd(year, month, daysInMonth(year, month))) };
  }

  /* ---------- นำเข้าสแกนนิ้ว: punches -> attendance รายวัน ---------- */
  // punches: [{scanId, dateTime:'YYYY-MM-DD HH:MM'}]
  function buildAttendance(punches, employees, settingsVersions, existing) {
    // ถ้ารหัสเครื่องสแกนซ้ำ ให้คนที่ยังทำงานอยู่มาก่อนคนที่ออกแล้ว
    const withScan = employees.filter(e => e.scanId != null && String(e.scanId).trim() !== '');
    const byScan = new Map([...withScan.filter(e => ENDED.includes(e.status)), ...withScan.filter(e => !ENDED.includes(e.status))].map(e => [String(e.scanId).trim(), e]));
    const existingKeys = new Set((existing || []).map(a => a.id));
    const groups = new Map(), errors = [], seen = new Set();
    let dupRows = 0;
    for (const p of punches) {
      const key = String(p.scanId).trim() + '|' + p.dateTime;
      if (seen.has(key)) { dupRows++; continue; }
      seen.add(key);
      const emp = byScan.get(String(p.scanId).trim());
      if (!emp) { errors.push({ row: p.row, type: 'unknown_id', scanId: p.scanId, dateTime: p.dateTime, msg: `ไม่รู้จักรหัสเครื่องสแกน ${p.scanId}` }); continue; }
      const [date, time] = p.dateTime.split(' ');
      const g = emp.id + '|' + date;
      if (!groups.has(g)) groups.set(g, { emp, date, times: [] });
      groups.get(g).times.push(time);
    }
    const records = [];
    for (const [id, g] of groups) {
      const s = settingsFor(settingsVersions, g.date);
      const grp = s.groups.find(x => x.id === g.emp.group) || s.groups[0];
      const A = Object.assign({}, DEFAULT_SETTINGS.attendance, s.attendance);
      // สแกนซ้ำ (ห่างกันไม่เกิน dupMinutes) รวมเป็นกลุ่มเดียว ใช้เวลาแรกสุดของกลุ่ม
      const dupMin = A.dupMinutes;
      const all = [...new Set(g.times)].map(toMin).sort((a, b) => a - b);
      const mins = all.filter((m, i, arr) => i === 0 || m - arr[i - 1] > dupMin);
      const rec = { id, empId: g.emp.id, date: g.date, punches: mins.map(fromMin), source: 'scan', flags: [], notes: [] };
      // 4 ครั้งหลัก จับตามช่วงเวลา: เข้า (ก่อนพักเที่ยง) / พัก (lunchFrom–lunchTo) / เข้าหลังพัก (พัก + 30 นาที ถึง + breakInMaxMin) / ออก (ตั้งแต่ outFrom)
      // ในแต่ละช่วงเลือกเวลาที่ใกล้เวลาหลักที่สุด (เข้า = เวลาเริ่มงานของแผนก, พัก = lunchTarget, เข้าหลังพัก = พัก + เวลาพักของแผนก); เวลาออกใช้ครั้งสุดท้าย (นับ OT)
      const L1 = toMin(A.lunchFrom), L2 = toMin(A.lunchTo), OF = toMin(A.outFrom);
      const closest = (arr, t) => arr.reduce((b, m) => b == null || Math.abs(m - t) < Math.abs(b - t) ? m : b, null);
      const used = new Set(), take = m => { if (m != null) used.add(m); return m; };
      let inM = take(closest(mins.filter(m => m < L1), toMin(grp.checkinFrom)));
      let bo = take(closest(mins.filter(m => m >= L1 && m < L2 && !used.has(m)), toMin(A.lunchTarget)));
      let bi = bo != null ? take(closest(mins.filter(m => m > bo + dupMin && m <= bo + A.breakInMaxMin && m < OF && !used.has(m)), bo + grp.lunchMin)) : null;
      // พักนอกช่วง (หลัง lunchTo แต่ก่อนเวลาออก): ถ้ามี 2 ครั้งห่างกันไม่เกิน breakInMaxMin ให้ถือเป็นพัก
      if (bo == null) {
        const mid = mins.filter(m => m >= L2 && m < OF && !used.has(m));
        for (let i = 0; i + 1 < mid.length; i++) if (mid[i + 1] - mid[i] <= A.breakInMaxMin) { bo = take(mid[i]); bi = take(mid[i + 1]); rec.notes.push('พักนอกช่วงเวลาพักเที่ยง'); break; }
      }
      const late = mins.filter(m => m >= OF && !used.has(m));
      let outM = take(late.length ? late[late.length - 1] : null);
      // ไม่มีเวลาออกในช่วงเลิกงาน: ครั้งสุดท้ายหลังพัก/หลังเข้างาน = ออกก่อนเวลา
      if (outM == null) {
        const after = mins.filter(m => !used.has(m) && m > Math.max(inM ?? -1, bi ?? bo ?? -1));
        if (after.length) outM = take(after[after.length - 1]);
      }
      // มีเข้าเช้า + สแกนครั้งเดียวช่วงพัก แล้วไม่มีอะไรอีก = ออกตอนพักเที่ยง (กลับก่อนเวลา)
      if (outM == null && inM != null && bo != null && bi == null) { outM = bo; bo = null; }
      // ไม่มีเวลาเข้าช่วงเช้า: ถ้ามีแค่ครั้งเดียวในช่วงพักและไม่มีเข้าหลังพัก = มาสาย (เข้างานช่วงบ่าย)
      if (inM == null && bo != null && bi == null) { inM = bo; bo = null; }
      const extra = mins.filter(m => !used.has(m));
      if (extra.length) rec.notes.push(`สแกนเกิน ${extra.map(fromMin).join(', ')}`);
      if (all.length > mins.length) rec.notes.push(`สแกนซ้ำ ${all.length - mins.length} ครั้ง (ใช้เวลาแรกสุด)`);
      if (inM == null) {
        rec.flags.push('missing_in');
        if (bo != null) rec.breakOut = fromMin(bo);
        if (bi != null) { rec.breakIn = fromMin(bi); rec.lunchMin = bi - bo; }
        if (outM != null) rec.out = fromMin(outM);
        rec.lateMin = 0;
        const after = outM != null ? outM - toMin(grp.end) : 0;
        rec.otSuggested = after >= s.ot.minMinutes ? Math.floor(after / s.ot.blockMinutes) * s.ot.blockMinutes / 60 : 0;
        rec.otApproved = s.ot.autoApprove ? rec.otSuggested : null;
        rec.dayFraction = 1;
        if (dow(g.date) === 0) rec.flags.push('sunday');
        if (existingKeys.has(id)) rec.duplicateOfExisting = true;
        errors.push({ type: 'missing_in', empId: rec.empId, date: rec.date, msg: 'ไม่มีเวลาเข้างาน (ลืมสแกนเข้า?)' });
        records.push(rec);
        continue;
      }
      rec.in = fromMin(inM);
      if (outM != null) rec.out = fromMin(outM); else rec.flags.push('missing_out');
      if (bo != null) rec.breakOut = fromMin(bo);
      if (bi != null) { rec.breakIn = fromMin(bi); rec.lunchMin = bi - bo; }
      if (rec.out && ((bo != null) !== (bi != null))) rec.flags.push('odd_punches');
      if (rec.lunchMin > grp.lunchMin) rec.notes.push(`พักเกิน ${rec.lunchMin - grp.lunchMin} นาที`);
      // ครึ่งวัน / เต็มวัน
      let leave = 0, needsCheck = false; const why = [];
      if (outM != null && outM < toMin(grp.end) - (A.earlyOutGraceMin || 0)) {
        if (outM >= toMin(A.halfDayOutFrom)) { leave += 0.5; why.push(`ออก ${fromMin(outM)} ก่อนเวลาเลิกงาน = ลาครึ่งวัน`); }
        else { leave += 1; why.push(`ออก ${fromMin(outM)} ก่อน ${A.halfDayOutFrom} = ลาเต็มวัน`); }
      } else if (outM != null && outM < toMin(grp.end)) rec.notes.push(`ออกก่อนเวลา ${toMin(grp.end) - outM} นาที`);
      if (inM >= toMin(A.lateHalfDayFrom)) { leave += 0.5; needsCheck = true; why.push(`เข้า ${fromMin(inM)} หลัง ${A.lateHalfDayFrom} = ลาครึ่งวัน (เทียบใบลา)`); }
      leave = Math.min(1, leave);
      if (leave) rec.autoLeave = { days: leave, needsCheck, reason: why.join(' · ') };
      rec.dayFraction = Math.max(0, 1 - leave);
      const lateLimit = toMin(grp.checkinTo) + (s.late.graceMinutes || 0);
      rec.lateMin = inM >= toMin(A.lateHalfDayFrom) ? 0 : Math.max(0, inM - lateLimit);
      if (outM != null) {
        const after = outM - toMin(grp.end);
        rec.otSuggested = after >= s.ot.minMinutes ? Math.floor(after / s.ot.blockMinutes) * s.ot.blockMinutes / 60 : 0;
      } else rec.otSuggested = 0;
      rec.otApproved = s.ot.autoApprove ? rec.otSuggested : null;
      if (dow(g.date) === 0) rec.flags.push('sunday');
      if (existingKeys.has(id)) rec.duplicateOfExisting = true;
      for (const f of rec.flags) if (f !== 'sunday') errors.push({ type: f, empId: rec.empId, date: rec.date, msg: f === 'missing_out' ? 'ไม่มีเวลาออก (ลืมสแกนออก?)' : bo == null ? 'ไม่มีเวลาพักเที่ยง' : 'ไม่มีเวลาเข้าหลังพัก' });
      records.push(rec);
    }
    records.sort((a, b) => a.id.localeCompare(b.id));
    return { records, errors, dupRows };
  }

  /* ---------- คำนวณรายเดือน (W1 + W2) ---------- */
  // ctx: {year, month, employees, holidays, leaves, attendance, items, settings(versions), lockedW1: {empId: snapshotRow}}
  function compute(ctx) {
    const { year, month } = ctx;
    const s = settingsFor(ctx.settings, ymd(year, month, 1));
    const dim = daysInMonth(year, month);
    const cutoff = s.w1.cutoffDay;
    const start = ymd(year, month, 1), end = ymd(year, month, dim);
    const inW1 = d => Number(d.slice(8, 10)) <= cutoff;
    const dates = Array.from({ length: dim }, (_, i) => ymd(year, month, i + 1));
    const sundays = dates.filter(d => dow(d) === 0);
    const holidays = (ctx.holidays || []).filter(h => h.date >= start && h.date <= end && dow(h.date) !== 0);
    const holMap = new Map(holidays.map(h => [h.date, h]));
    const leaveType = n => s.leaveTypes.find(t => t.name === n) || { name: n, deductMonthly: true, paidDaily: false };
    const pay = paydays(year, month, ctx.holidays, s);
    const rows = [];

    for (let e of ctx.employees) {
      const w = wageAt(e, end);
      if (w) e = Object.assign({}, e, { salary: w.salary, otherIncome: w.otherIncome, dailyRate: w.dailyRate });
      const empStart = e.startDate || '1900-01-01', empEnd = e.endDate || '9999-12-31';
      if (empStart > end || empEnd < start) continue;
      if (e.status === 'พักงาน') continue;
      if (ENDED.includes(e.status) && !e.endDate) continue; // สิ้นสุดแล้วแต่ไม่มีวันที่สิ้นสุด
      const inEmp = d => d >= empStart && d <= empEnd;
      const warn = [];
      const leaves = (ctx.leaves || []).filter(l => l.empId === e.id && l.date >= start && l.date <= end && l.status === 'approved');
      const pendingLeaves = (ctx.leaves || []).filter(l => l.empId === e.id && l.date >= start && l.date <= end && l.status === 'pending');
      if (pendingLeaves.length) warn.push(`ใบลารออนุมัติ ${pendingLeaves.length} รายการ`);
      const att = (ctx.attendance || []).filter(a => a.empId === e.id && a.date >= start && a.date <= end);
      const attMap = new Map(att.map(a => [a.date, a]));
      const items = (ctx.items || []).filter(i => i.empId === e.id && i.year === year && i.month === month);
      const pendingItems = items.filter(i => i.status !== 'approved');
      if (pendingItems.length) warn.push(`รายการเงินได้/หักรออนุมัติ ${pendingItems.length} รายการ (ยังไม่รวมในยอด)`);
      const okItems = items.filter(i => i.status === 'approved');

      // ลา: ไม่นับวันอาทิตย์ / วันหยุดที่หักอยู่แล้ว (กันหักซ้ำ)
      const leaveDays = {}; let leaveDeduct = 0, leaveDeductW1 = 0, leavePaidDaily = { W1: 0, W2: 0 };
      const leaveDates = new Set();
      for (const l of leaves) {
        if (dow(l.date) === 0) { warn.push(`ใบลา ${l.date} ตรงวันอาทิตย์ — ไม่นับ`); continue; }
        const h = holMap.get(l.date);
        if (h) { warn.push(`ใบลา ${l.date} ตรงวันหยุด "${h.name}" — ไม่นับซ้ำ`); continue; }
        const days = Number(l.days) || 1;
        leaveDays[l.type] = (leaveDays[l.type] || 0) + days;
        leaveDates.add(l.date);
        const t = leaveType(l.type);
        if (t.deductMonthly) { leaveDeduct += days; if (inW1(l.date)) leaveDeductW1 += days; }
        if (t.paidDaily) leavePaidDaily[inW1(l.date) ? 'W1' : 'W2'] += days;
      }
      const leaveTotal = sum(Object.values(leaveDays));

      // ลงเวลา
      let lateCount = 0, lateMin = 0, otHours = 0, attErrors = 0;
      for (const a of att) {
        if (a.lateMin > 0) { lateCount++; lateMin += a.lateMin; }
        otHours += Number(a.otApproved) || 0;
        if ((a.flags || []).some(f => f !== 'sunday') && !a.resolved) attErrors++;
      }
      if (attErrors) warn.push(`ลงเวลาผิดปกติยังไม่แก้ ${attErrors} วัน`);
      const unreviewedOt = att.filter(a => a.otSuggested > 0 && (a.otApproved === null || a.otApproved === undefined)).length;
      if (unreviewedOt) warn.push(`OT จากเครื่องสแกนยังไม่อนุมัติ ${unreviewedOt} วัน`);
      // วันทำงาน (จ-ส) ที่ไม่มีสแกน/ลา/วันหยุด
      const workdays = dates.filter(d => dow(d) !== 0 && !holMap.has(d) && inEmp(d));
      const absentDates = att.length ? workdays.filter(d => !attMap.has(d) && !leaveDates.has(d) && d <= todayStr()) : [];

      const otItemsHours = sum(okItems.filter(i => i.code === 'ot_hours'), i => i.amount);
      const row = {
        empId: e.id, name: displayName(e), type: e.type, dept: e.dept || '', group: e.group || '',
        days: {
          dim, sundays: sundays.length, leaveDays, leaveTotal, leaveDeduct, lateCount, lateMin,
          otHours: otHours + otItemsHours, absent: absentDates.length, absentDates
        },
        w1: { earnings: [], deductions: [] }, w2: { earnings: [], deductions: [] }, warnings: warn
      };

      let rate, base, ssoWageFull, fixedWage, unpaidDays = 0;
      const W1items = okItems.filter(i => i.period === 'W1' && i.code !== 'ot_hours');
      const W2items = okItems.filter(i => i.period !== 'W1' && i.code !== 'ot_hours');

      if (e.type === 'daily') {
        // ค่าแรงต่อวัน = (ค่าแรงพื้นฐาน + รายรับอื่นๆ) / 30
        const mb = (Number(e.salary) || 0) + (Number(e.otherIncome) || 0);
        rate = mb > 0 ? mb / s.dayDivisor : (Number(e.dailyRate) || 0);
        row.rate = rate;
        if (!att.length) warn.push('ไม่มีข้อมูลลงเวลาในเดือนนี้ — ค่าแรงรายวันจะเป็น 0');
        const counted = { W1: 0, W2: 0 }, paidHol = { W1: 0, W2: 0 };
        for (const a of att) {
          if (!inEmp(a.date)) continue;
          if (dow(a.date) === 0 && !s.sundayWorkCountsForDaily) { warn.push(`มีสแกนวันอาทิตย์ ${a.date} — ไม่นับเป็นวันทำงาน`); continue; }
          counted[inW1(a.date) ? 'W1' : 'W2'] += (a.dayFraction != null ? Number(a.dayFraction) : 1);
        }
        for (const h of holidays) {
          if (!inEmp(h.date) || attMap.has(h.date)) continue;
          if (!h.deductDaily) paidHol[inW1(h.date) ? 'W1' : 'W2'] += 1;
        }
        row.days.worked = counted.W1 + counted.W2;
        row.days.paidHoliday = paidHol.W1 + paidHol.W2;
        row.days.paidLeave = leavePaidDaily.W1 + leavePaidDaily.W2;
        for (const P of ['W1', 'W2']) {
          const d = counted[P] + paidHol[P] + leavePaidDaily[P];
          const tgt = row[P.toLowerCase()];
          tgt.earnings.push({ code: 'wage', name: `ค่าแรง ${fmtN(d)} วัน × ${fmtN(rate)}`, amount: rate * d });
          tgt.paidDays = d;
        }
        // ค่าแรงพิเศษวันอาทิตย์ทุกเดือน
        if (s.dailyPaidSundays && row.days.worked > 0) {
          row.w2.earnings.push({ code: 'sunday_pay', name: `ค่าแรงวันอาทิตย์ ${s.dailyPaidSundays} วัน × ${fmtN(rate)}`, amount: rate * s.dailyPaidSundays });
        }
        base = rate * (row.w1.paidDays + row.w2.paidDays) + (row.days.worked > 0 ? rate * (s.dailyPaidSundays || 0) : 0);
        // ค่าแรงพื้นฐาน (fixed) ใช้คิดประกันสังคม/กองทุนสงเคราะห์ — ไม่รวมเบี้ยเลี้ยง/รายรับอื่นๆ
        const fixedShare = mb > 0 ? (Number(e.salary) || 0) / mb : 1;
        fixedWage = base * fixedShare;
        ssoWageFull = s.sso.includeOtherIncome ? base : fixedWage;
      } else {
        const salary = Number(e.salary) || 0, other = Number(e.otherIncome) || 0;
        base = salary + other;
        rate = base / s.dayDivisor;
        row.rate = rate;
        // ก่อนเริ่มงาน / หลังสิ้นสุด
        const outside = dates.filter(d => !inEmp(d));
        const outsideW1 = outside.filter(inW1).length;
        const holDeduct = holidays.filter(h => h.deductMonthly && inEmp(h.date));
        const holDeductW1 = holDeduct.filter(h => inW1(h.date)).length;
        const sundaysEmp = sundays.filter(inEmp);
        const sunDeduct = e.deductSundays ? Math.max(0, sundaysEmp.length - s.freeSundaysPerMonth) : 0;
        const sunDeductW1 = Math.min(sunDeduct, sundaysEmp.filter(inW1).length);
        const absDeduct = s.absence.deductUnexcusedMonthly ? absentDates.length : 0;
        const absDeductW1 = s.absence.deductUnexcusedMonthly ? absentDates.filter(inW1).length : 0;
        Object.assign(row.days, { sundayDeduct: sunDeduct, holidayDeduct: holDeduct.length, outside: outside.length });

        // W1: ค่าจ้างที่เกิดขึ้นจริงวันที่ 1–cutoff
        const unpaidW1 = outsideW1 + leaveDeductW1 + holDeductW1 + sunDeductW1 + absDeductW1;
        const w1Days = Math.max(0, cutoff - unpaidW1);
        const w1Salary = ctx.lockedW1 && ctx.lockedW1[e.id] != null
          ? ctx.lockedW1[e.id]
          : roundTo(rate * w1Days * s.w1.pct / 100, s.w1.roundStep, s.w1.roundMode);
        row.w1.paidDays = w1Days;
        row.w1.earnings.push({ code: 'salary_w1', name: `เงินเดือนงวดแรก ${fmtN(w1Days)} วัน × ${fmtN(rate)}${s.w1.pct !== 100 ? ` × ${s.w1.pct}%` : ''}`, amount: w1Salary });

        // W2: ทั้งเดือน − ที่จ่ายแล้วใน W1
        row.w2.earnings.push({ code: 'salary', name: 'เงินเดือน', amount: salary });
        if (other) row.w2.earnings.push({ code: 'other_fixed', name: 'รายได้ประจำอื่น', amount: other });
        const D = row.w2.deductions;
        D.push({ code: 'paid_w1', name: 'จ่ายแล้วงวดวันที่ 15', amount: w1Salary });
        // เริ่มงาน/ลาออกไม่เต็มเดือน: (เงินเดือน ÷ 30) × วันที่เป็นลูกจ้างจริง
        const employed = dim - outside.length;
        const notEmp = outside.length ? Math.max(0, base - rate * employed) : 0;
        if (notEmp > 0) D.push({ code: 'not_employed', name: `เป็นลูกจ้าง ${employed} วัน (${fmtN(rate)} × ${employed})`, amount: notEmp });
        if (leaveDeduct) D.push({ code: 'leave', name: `หักลา ${fmtN(leaveDeduct)} วัน`, amount: rate * leaveDeduct });
        if (holDeduct.length) D.push({ code: 'holiday', name: `หักวันหยุดร้าน ${holDeduct.length} วัน`, amount: rate * holDeduct.length });
        if (sunDeduct) D.push({ code: 'sunday', name: `หักวันอาทิตย์ ${sunDeduct} วัน (${sundaysEmp.length} อาทิตย์ − ${s.freeSundaysPerMonth})`, amount: Math.round(rate * sunDeduct) });
        if (absDeduct) D.push({ code: 'absent', name: `ขาดงาน ${absDeduct} วัน`, amount: rate * absDeduct });
        unpaidDays = (outside.length ? Math.max(0, s.dayDivisor - employed) : 0) + leaveDeduct + holDeduct.length + sunDeduct + absDeduct;
        const ssoBase = s.sso.includeOtherIncome ? base : salary;
        const prorate = e.ssoProrate === undefined || e.ssoProrate === '' ? s.sso.prorate : !!e.ssoProrate;
        ssoWageFull = prorate ? ssoBase * (s.dayDivisor - unpaidDays) / s.dayDivisor : ssoBase;
        fixedWage = Math.max(0, salary * (s.dayDivisor - unpaidDays) / s.dayDivisor);
      }

      // OT (จ่ายปลายเดือน)
      const hourly = rate / s.hoursPerDay;
      const otH = row.days.otHours;
      if (otH > 0) {
        const amt = roundTo(otH * hourly * s.ot.multiplier, s.ot.roundStep, s.ot.roundMode);
        row.w2.earnings.push({ code: 'ot_hours', name: `OT ${fmtN(otH)} ชม. × ${fmtN(hourly)}${s.ot.multiplier !== 1 ? ` × ${s.ot.multiplier}` : ''}`, amount: amt });
      }
      // ประกันสังคม / กองทุนสงเคราะห์ (W2)
      let sso = 0;
      if (s.sso.enabled && e.ssoEnabled !== false) {
        const b = Math.min(Math.max(ssoWageFull, s.sso.minBase), s.sso.maxBase);
        sso = roundTo(b * s.sso.ratePct / 100, 1, s.sso.roundMode);
        if (ssoWageFull <= 0) sso = 0;
        row.w2.deductions.push({ code: 'sso', name: `ประกันสังคม ${s.sso.ratePct}%`, amount: sso });
      }
      if (s.welfare.enabled && e.welfareEnabled !== false && s.welfare.ratePct) {
        row.w2.deductions.push({ code: 'welfare', name: `กองทุนสงเคราะห์ลูกจ้าง ${s.welfare.ratePct}%`, amount: roundTo(fixedWage * s.welfare.ratePct / 100, 1, 'round') });
      }
      // มาสาย
      const lateAmt = lateCount * (s.late.perOccurrence || 0) + lateMin * (s.late.perMinute || 0);
      if (lateAmt > 0) row.w2.deductions.push({ code: 'late_auto', name: `มาสาย ${lateCount} ครั้ง / ${lateMin} นาที`, amount: lateAmt });
      // เบิกล่วงหน้า: จ่ายออก (ไม่ใช่รายได้ ไม่รวมฐานประกันสังคม) + ผ่อนหักเป็นงวด + ลาออกหักยอดคงค้าง
      row.w1.nonIncome = []; row.w2.nonIncome = []; row.advanceBalance = 0;
      const ym = `${year}-${String(month).padStart(2, '0')}`;
      const endsThisMonth = e.endDate && e.endDate >= start && e.endDate <= end;
      for (const a of (ctx.advances || []).filter(a => a.empId === e.id && a.status === 'approved')) {
        if ((a.payWith === 'W1' || a.payWith === 'W2') && a.payYm === ym)
          row[a.payWith.toLowerCase()].nonIncome.push({ code: 'advance_pay', name: `เงินเบิกล่วงหน้า ${a.no || ''} (ไม่ใช่รายได้)`, amount: Number(a.amount) || 0, advanceId: a.id });
        const sch = advanceSchedule(a);
        for (const x of sch.filter(x => x.ym === ym))
          row[x.period.toLowerCase()].deductions.push({ code: 'advance', name: `ผ่อนเบิกล่วงหน้า ${a.no || ''} งวด ${x.k}/${sch.length} · คงเหลือ ${fmtN(advanceBalance(a, ym))}`, amount: x.amount, advanceId: a.id });
        const left = advanceBalance(a, ym);
        if (left > 0 && endsThisMonth) {
          row.w2.deductions.push({ code: 'advance', name: `หักยอดเบิกคงค้าง ${a.no || ''} (สิ้นสุดการจ้าง)`, amount: left, advanceId: a.id, finalAdvance: true });
        } else row.advanceBalance += left;
      }
      // รายการที่กรอก
      for (const [P, list] of [['w1', W1items], ['w2', W2items]]) {
        for (const i of list) {
          const isEarn = ITEM_CODES.earning.some(c => c.code === i.code);
          row[P][isEarn ? 'earnings' : 'deductions'].push({ code: i.code, name: itemName(i.code) + (i.note ? ` (${i.note})` : ''), amount: Number(i.amount) || 0, itemId: i.id });
        }
      }
      for (const P of ['w1', 'w2']) {
        const t = row[P];
        t.gross = sum(t.earnings, x => x.amount);
        t.deduct = sum(t.deductions, x => x.amount);
        t.nonIncomeTotal = sum(t.nonIncome || [], x => x.amount);
        t.net = roundTo(t.gross + t.nonIncomeTotal - t.deduct, s.netRound.step, s.netRound.mode);
        // ลาออก: หักยอดเบิกคงค้างได้ไม่เกินยอดที่เหลือจ่าย ส่วนที่หักไม่หมดแจ้งเตือนให้ติดตาม
        for (const d of t.deductions.filter(d => d.finalAdvance)) {
          if (t.net >= 0) break;
          const cut = Math.min(d.amount, -t.net);
          d.amount -= cut; d.name += ` · หักไม่หมด ${fmtN(cut)}`;
          row.advanceUnrecovered = (row.advanceUnrecovered || 0) + cut;
          t.deduct = sum(t.deductions, x => x.amount);
          t.net = roundTo(t.gross + t.nonIncomeTotal - t.deduct, s.netRound.step, s.netRound.mode) || 0;
        }
        if (row.advanceUnrecovered && P === 'w2') warn.push(`ยอดเบิกล่วงหน้าคงค้าง ${fmtN(row.advanceUnrecovered)} บาท หักจากงวดสุดท้ายไม่หมด — ต้องติดตามเก็บ`);
        if (t.net < 0) warn.push(`ยอดสุทธิ ${P.toUpperCase()} ติดลบ`);
      }
      row.sso = sso;
      row.totalNet = row.w1.net + row.w2.net;
      rows.push(row);
    }
    return { year, month, start, end, paydays: pay, settingsId: s.id, settings: s, rows };
  }

  // ค่าคอมมิชชั่น (ตามชีต MST Commission): กองค่าคอม = ยอดขาย × อัตรา% · ยอดขาย/เป้า = % ของเป้า
  // แบบ "เปอร์เซ็นต์" ได้ % × กองค่าคอม · แบบ "สัดส่วน" แบ่งส่วนที่เหลือ: (1 − รวม% แบบเปอร์เซ็นต์) × สัดส่วน × กองค่าคอม
  // หักขาดงาน = ค่าคอม ÷ 30 × วันที่ขาด · สั่งจ่าย = ปัดเป็นบาท (ค่าคอม − หักขาดงาน)
  function computeCommission(c) {
    const sales = Number(c.sales) || 0, rate = (Number(c.ratePct) || 0) / 100, target = Number(c.target) || 0;
    const pool = sales * rate, rows = c.rows || [];
    const fixedPct = rows.filter(r => r.mode !== 'share').reduce((t, r) => t + (Number(r.pct) || 0), 0) / 100;
    const sharePct = rows.filter(r => r.mode === 'share').reduce((t, r) => t + (Number(r.pct) || 0), 0) / 100;
    const div = Number(c.dayDivisor) || 30;
    const out = rows.map(r => {
      const p = (Number(r.pct) || 0) / 100;
      const amount = r.mode === 'share' ? Math.max(0, 1 - fixedPct) * p * pool : p * pool;
      const absentDays = Number(r.absentDays) || 0, ded = amount / div * absentDays;
      return Object.assign({}, r, { amount, ded, pay: Math.round(amount - ded) });
    });
    const warn = [];
    if (fixedPct > 1) warn.push(`รวม % แบบเปอร์เซ็นต์ ${Math.round(fixedPct * 1000) / 10}% เกิน 100%`);
    if (rows.some(r => r.mode === 'share') && Math.abs(sharePct - 1) > 0.0001) warn.push(`รวมสัดส่วน ${Math.round(sharePct * 1000) / 10}% (ควรเป็น 100% เพื่อแบ่งกองที่เหลือครบ)`);
    return { pool, achievement: target ? sales / target : null, fixedPct, sharePct, rows: out, totalAmount: out.reduce((t, r) => t + r.amount, 0), totalDed: out.reduce((t, r) => t + r.ded, 0), totalPay: out.reduce((t, r) => t + r.pay, 0), warnings: warn };
  }

  // ตารางผ่อนเบิกล่วงหน้า: งวดละเท่า ๆ กัน (ปัดเป็นบาท งวดสุดท้ายรับเศษ) เริ่มเดือน startYm งวด startPeriod
  function advanceSchedule(a) {
    const n = Math.max(1, parseInt(a.installments, 10) || 1), amt = Number(a.amount) || 0;
    const per = Math.floor(amt / n);
    const [y0, m0] = String(a.startYm || '').split('-').map(Number);
    if (!y0 || !m0) return [];
    const out = [];
    for (let k = 0; k < n; k++) {
      const d = new Date(Date.UTC(y0, m0 - 1 + k, 1));
      out.push({ k: k + 1, ym: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`, period: a.startPeriod || 'W2', amount: k === n - 1 ? Math.round((amt - per * (n - 1)) * 100) / 100 : per });
    }
    return out;
  }
  // ยอดคงเหลือหลังหักงวดของเดือน ym (รวม ym)
  function advanceBalance(a, ym) {
    if (a.status !== 'approved') return 0;
    const paid = advanceSchedule(a).filter(x => x.ym <= ym).reduce((t, x) => t + x.amount, 0);
    return Math.max(0, Math.round(((Number(a.amount) || 0) - paid) * 100) / 100);
  }

  // ค่าจ้างตามประวัติ (effectiveFrom ≤ วันที่) — ถ้าไม่มีประวัติใช้ค่าปัจจุบันของพนักงาน
  function wageAt(e, date) {
    const h = (e.wageHistory || []).filter(w => w.effectiveFrom && w.effectiveFrom <= date)
      .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
    return h.length ? h[h.length - 1] : null;
  }

  /* ===== สิทธิ์การเข้าถึง: 0 = ไม่เห็น, 1 = ดูได้, 2 = แก้ไขได้ ===== */
  const AREAS = [
    ['employees', 'พนักงาน / ประวัติเงินเดือน'], ['sensitive', 'เลขผู้เสียภาษี / เลขบัญชี'], ['attendance', 'ลงเวลา'], ['leave', 'ลาและวันหยุด'],
    ['items', 'รายการเงินได้/หัก (อนุมัติรายการ)'], ['advances', 'เบิกล่วงหน้า (อนุมัติการเบิก)'], ['commission', 'คำนวณค่าคอมมิชชั่น'], ['payroll', 'เงินเดือน W1/W2 (อนุมัติ/ล็อกงวด)'], ['slips', 'สลิป'], ['reports', 'รายงาน / ยอดหักรายคน'],
    ['settings', 'ตั้งค่ากติกา'], ['users', 'ผู้ใช้และสิทธิ์'], ['audit', 'ประวัติการใช้งาน']
  ];
  const ROLE_ACCESS = {
    Admin: Object.fromEntries(AREAS.map(a => [a[0], 2])),
    HR: { employees: 2, sensitive: 2, attendance: 2, leave: 2, items: 2, advances: 2, commission: 2, payroll: 1, slips: 1, reports: 1, settings: 0, users: 0, audit: 0 },
    Payroll: { employees: 1, sensitive: 0, attendance: 2, leave: 1, items: 2, advances: 2, commission: 2, payroll: 1, slips: 1, reports: 1, settings: 0, users: 0, audit: 0 },
    Approver: { employees: 1, sensitive: 0, attendance: 1, leave: 2, items: 2, advances: 2, commission: 1, payroll: 2, slips: 1, reports: 1, settings: 0, users: 0, audit: 0 },
    Employee: Object.fromEntries(AREAS.map(a => [a[0], 0]))
  };
  // collection → พื้นที่ที่ต้องมีสิทธิ์แก้ไข
  const COLL_AREA = { employees: 'employees', holidays: 'leave', leaves: 'leave', attendance: 'attendance', items: 'items', advances: 'advances', commissions: 'commission', periods: 'payroll', settings: 'settings', users: 'users' };
  // สิทธิ์จริง = ค่าเริ่มต้นของบทบาท → ที่ผู้ดูแลปรับให้บทบาท (users: id 'role:<บทบาท>') → ที่ปรับเฉพาะคน (user.access)
  // Admin แก้ไขได้ทุกอย่างเสมอ (กันล็อกตัวเองออก) · Employee ดูได้เฉพาะสลิปตนเอง
  function resolveAccess(role, users, user) {
    const base = ROLE_ACCESS[role] || ROLE_ACCESS.Employee;
    if (role === 'Admin') return Object.assign({}, base);
    if (role === 'Employee') return Object.assign({}, base);
    const roleRec = (users || []).find(u => u.id === 'role:' + role) || {};
    const out = {};
    for (const [k] of AREAS) {
      let v = base[k] || 0;
      if (roleRec.access && roleRec.access[k] != null && roleRec.access[k] !== '') v = +roleRec.access[k];
      if (user && user.access && user.access[k] != null && user.access[k] !== '') v = +user.access[k];
      out[k] = Math.max(0, Math.min(2, v || 0));
    }
    return out;
  }

  // ตาราง "ฐานเงินเดือน" รายเดือน: รหัสพนักงาน + คู่คอลัมน์ "MM/YY ค่าแรงพื้นฐาน", "MM/YY เบี้ยเลี้ยง"
  // คืนรายการเปลี่ยนแปลง (เฉพาะเดือนที่ค่าเปลี่ยนหรือกลับมาทำงานหลังช่องว่าง) ต่อพนักงาน
  function parseWageGrid(rows) {
    const norm = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
    const hi = rows.findIndex(r => r.some(c => /รหัส\s*พนักงาน/.test(norm(c))));
    if (hi < 0) return { error: 'ไม่พบหัวคอลัมน์ "รหัสพนักงาน"' };
    const idCol = rows[hi].findIndex(c => /รหัส\s*พนักงาน/.test(norm(c)));
    // หัวตารางอาจแยก 2 แถว (เดือน / ค่าแรงพื้นฐาน-เบี้ยเลี้ยง)
    const sub = rows[hi + 1] && !norm(rows[hi + 1][idCol]) && rows[hi + 1].some(c => /เบี้ย|ค่าแรง|ฐาน/.test(norm(c))) ? rows[hi + 1] : null;
    const width = Math.max(rows[hi].length, sub ? sub.length : 0);
    const H = Array.from({ length: width }, (_, i) => norm((hi > 0 ? rows[hi - 1][i] || '' : '') + ' ' + (rows[hi][i] || '') + ' ' + (sub ? sub[i] || '' : '')));
    const nameCol = rows[hi].findIndex(c => /ชื่อ/.test(norm(c)));
    const cols = []; let lastYm = null;
    H.forEach((h, i) => {
      const m = h.match(/(\d{1,2})\s*\/\s*(\d{2,4})/);
      if (m) { let y = +m[2]; if (y < 100) y += y >= 43 ? 2500 : 2000; if (y > 2400) y -= 543; lastYm = `${y}-${String(+m[1]).padStart(2, '0')}`; }
      if (!lastYm || i === idCol) return;
      const kind = /เบี้ย|อื่น|allow/i.test(h) ? 'otherIncome' : /ค่าแรง|ฐาน|เงินเดือน|base|salary/i.test(h) ? 'salary' : null;
      if (kind) cols.push({ i, ym: lastYm, kind });
    });
    if (!cols.length) return { error: 'ไม่พบคอลัมน์เดือน เช่น "01/26 ค่าแรงพื้นฐาน" และ "01/26 เบี้ยเลี้ยง"' };
    const num = v => { const t = norm(v).replace(/,/g, ''); return t === '' || t === '-' ? null : (isNaN(+t) ? null : +t); };
    const months = [...new Set(cols.map(c => c.ym))].sort();
    const out = {}, noId = [];
    for (const r of rows.slice(hi + (sub ? 2 : 1))) {
      const id = norm(r[idCol]);
      const vals = {};
      for (const c of cols) { const v = num(r[c.i]); if (v != null) (vals[c.ym] = vals[c.ym] || {})[c.kind] = v; }
      if (!Object.keys(vals).length) continue;
      const label = norm(r[nameCol >= 0 ? nameCol : 0]) || '?';
      if (!id) noId.push(label);
      const ch = []; let prev = null;
      for (const ym of months) {
        const v = vals[ym];
        if (!v || v.salary == null) { prev = null; continue; }   // ไม่ได้เป็นลูกจ้างเดือนนั้น
        const cur = { effectiveFrom: ym + '-01', salary: v.salary, otherIncome: v.otherIncome || 0 };
        if (!prev || prev.salary !== cur.salary || prev.otherIncome !== cur.otherIncome) ch.push(cur);
        prev = cur;
      }
      // แถวที่ไม่มีรหัส เก็บไว้ด้วยชื่อ เพื่อให้แอปจับคู่กับพนักงานตามชื่อ
      if (ch.length) out[id || 'name:' + label] = { name: label, changes: ch, firstYm: months.find(m => vals[m] && vals[m].salary != null), lastYm: [...months].reverse().find(m => vals[m] && vals[m].salary != null) };
    }
    return { months, byEmp: out, noId };
  }

  function displayName(e) {
    return (e.nickname ? e.nickname + '-' : '') + [e.firstName, e.lastName].filter(x => x && x !== '-').join(' ');
  }
  function fmtN(n) { return Number(n).toLocaleString('th-TH', { maximumFractionDigits: 2 }); }
  function todayStr() { const d = new Date(); return ymd(d.getFullYear(), d.getMonth() + 1, d.getDate()); }

  /* ---------- CSV ---------- */
  function parseCSV(text) {
    const rows = []; let row = [], cur = '', q = false;
    text = text.replace(/^\uFEFF/, '');
    const first = text.slice(0, text.search(/\r?\n|$/));
    const sep = (first.match(/\t/g) || []).length > (first.match(/,/g) || []).length ? '\t' : ',';
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === sep) { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += c;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows.filter(r => r.some(x => x !== ''));
  }
  function toCSV(rows) {
    return '\uFEFF' + rows.map(r => r.map(v => {
      const s = v == null ? '' : String(v);
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(',')).join('\r\n');
  }
  // แปลงวันที่-เวลาหลายรูปแบบ -> 'YYYY-MM-DD HH:MM'
  function normDateTime(v, timeV) {
    if (v == null) return null;
    let s = String(v).trim();
    if (timeV != null && String(timeV).trim()) s = s.split(/[ T]/)[0] + ' ' + String(timeV).trim();
    let m = s.match(/^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})[ T](\d{1,2}):(\d{2})/);
    if (m) { let y = +m[1]; if (y > 2400) y -= 543; return `${y}-${pad(m[2])}-${pad(m[3])} ${pad(m[4])}:${m[5]}`; }
    m = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})[ T](\d{1,2}):(\d{2})/);
    if (m) { let y = +m[3]; if (y > 2400) y -= 543; return `${y}-${pad(m[2])}-${pad(m[1])} ${pad(m[4])}:${m[5]}`; }
    return null;
  }

  const api = { ENDED, ACTIVE, STATUSES, DEFAULT_SETTINGS, ITEM_CODES, itemName, settingsFor, paydays, buildAttendance, compute, roundTo, parseCSV, toCSV, normDateTime, daysInMonth, ymd, dow, displayName, wageAt, parseWageGrid, advanceSchedule, advanceBalance, computeCommission, AREAS, ROLE_ACCESS, COLL_AREA, resolveAccess, todayStr, deepMerge };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PayrollCalc = api;
})(typeof window !== 'undefined' ? window : globalThis);
