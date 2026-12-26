// ทดสอบเครื่องคำนวณกับตัวเลขจากชีต [MST] คำนวณเงินเดือน 2026 งวด 11/2026
// ใช้เฉพาะตัวเลข (รหัส/ชื่อเป็นของสมมุติ ตามข้อกำหนดห้ามใช้ข้อมูลพนักงานจริงในไฟล์ตัวอย่าง)
// รัน: node test/calc.test.js
const C = require('../src/calc.js');
const assert = require('assert');
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n    ', e.message); } };

// แต่ละแถว: ค่าจากชีต — F เงินเดือน, G รายได้อื่น, I OT/คอม, ลา, U หักอื่น, O/V เบิก, X/Y น้ำ/ไฟ, Z สาย, P รับวันที่15, AA สิ้นงวด, S สปส, W หักอาทิตย์
const legacy = [
  { id: 'T01', F: 11400, G: 5200, I: 915, X: 207, Y: 238, sundays: true, S: 513, W: 1660, P: 6500, AA: 8397 },
  { id: 'T02', F: 12500, G: 6500, I: 946, sundays: true, S: 562.5, W: 1900, P: 8000, AA: 9484 },
  { id: 'T03', F: 12000, G: 6500, I: 976, U: 250, Z: 10, sundays: true, S: 540, W: 1850, P: 7500, AA: 9326 },
  { id: 'T04', F: 12000, G: 4400, I: 915, O: 2500, V: 2500, sundays: true, S: 540, W: 1640, P: 4400, AA: 5735 },
  { id: 'T05', F: 12000, G: 4800, I: 789, U: 500, O: 5000, V: 5000, leave: [['2026-11-10', 0.5, 'ลาป่วย']], sundays: true, S: 530, W: 1680, P: 1500, AA: 3099 },
  { id: 'T06', F: 10000, G: 3800, sundays: true, S: 450, W: 1380, P: 5700, AA: 6270 },
  { id: 'T07', F: 11000, G: 3800, I: 684, Z: 210, leave: [['2026-11-12', 1, 'ลากิจ']], sundays: false, ssoProrate: false, S: 550, P: 6200, AA: 8031 },
  { id: 'T08', F: 10000, G: 5300, I: 687, leave: [['2026-11-03', 1, 'ลากิจ'], ['2026-11-04', 1, 'ลากิจ']], sundays: false, ssoProrate: false, S: 500, P: 6500, AA: 7967 }
];

const employees = legacy.map(r => ({ id: r.id, firstName: 'ทดสอบ', lastName: r.id, type: 'monthly', salary: r.F, otherIncome: r.G, deductSundays: r.sundays, ssoProrate: r.ssoProrate, group: 'tech', startDate: '2020-01-01', status: 'ทำงาน' }));
const leaves = []; const items = [];
let n = 0;
for (const r of legacy) {
  for (const [date, days, type] of r.leave || []) leaves.push({ id: 'L' + n++, empId: r.id, date, days, type, status: 'approved' });
  const add = (period, code, amount) => amount && items.push({ id: 'I' + n++, empId: r.id, year: 2026, month: 11, period, code, amount, status: 'approved' });
  add('W2', 'commission', r.I); add('W2', 'other', r.U); add('W1', 'advance', r.O); add('W2', 'advance', r.V);
  add('W2', 'water', r.X); add('W2', 'electric', r.Y); add('W2', 'late', r.Z);
}
const res = C.compute({ year: 2026, month: 11, employees, leaves, items, holidays: [], attendance: [], settings: [C.DEFAULT_SETTINGS] });

console.log('งวด 11/2026: เทียบยอดรวมทั้งเดือน (W1 + W2) กับ P + AA ในชีต');
for (const r of legacy) {
  const row = res.rows.find(x => x.empId === r.id);
  const ded = code => (row.w2.deductions.find(d => d.code === code) || {}).amount || 0;
  t(`${r.id} ประกันสังคม = ${r.S}`, () => assert.strictEqual(+row.sso.toFixed(2), r.S));
  t(`${r.id} หักวันอาทิตย์ = ${r.W || 0}`, () => assert.strictEqual(ded('sunday'), r.W || 0));
  t(`${r.id} สุทธิทั้งเดือน = ${r.P + r.AA} (W1 ${row.w1.net} + W2 ${row.w2.net})`, () => assert.strictEqual(row.totalNet, r.P + r.AA));
}

console.log('กติกาอื่น');
t('W1 คิดจากวันที่ 1–15 จริง ไม่ใช่ยอดคงที่ (T05 ลาวันที่ 10 → W1 ลดลง)', () => {
  const a = res.rows.find(x => x.empId === 'T04'), b = res.rows.find(x => x.empId === 'T05');
  assert.ok(b.w1.paidDays < a.w1.paidDays, `${b.w1.paidDays} < ${a.w1.paidDays}`);
});
t('พฤศจิกายน 2026 มีอาทิตย์ 5 วัน → หัก 3 วัน; มกราคม 2026 มี 4 → หัก 2', () => {
  const jan = C.compute({ year: 2026, month: 1, employees: [employees[0]], leaves: [], items: [], holidays: [], attendance: [] });
  assert.strictEqual(res.rows[0].days.sundayDeduct, 3); assert.strictEqual(jan.rows[0].days.sundayDeduct, 2);
});
t('ใบลาวันอาทิตย์ไม่ถูกหัก (กันหักซ้ำ)', () => {
  const r2 = C.compute({ year: 2026, month: 11, employees: [employees[0]], leaves: [{ id: 'x', empId: 'T01', date: '2026-11-08', days: 1, type: 'ลากิจ', status: 'approved' }], items: [], holidays: [], attendance: [] });
  assert.strictEqual(r2.rows[0].days.leaveDeduct, 0);
});
t('วันหยุดร้าน "หัก" มีผลกับรายเดือน, "ไม่หัก" จ่ายให้รายวัน', () => {
  const daily = { id: 'D1', firstName: 'รายวัน', type: 'daily', dailyRate: 400, group: 'tech', startDate: '2020-01-01' };
  const att = ['2026-11-02', '2026-11-03', '2026-11-16'].map(d => ({ id: 'D1|' + d, empId: 'D1', date: d, in: '07:40', out: '17:30', lateMin: 0, flags: [] }));
  const hol = [{ date: '2026-11-05', name: 'ปิดร้าน', deductDaily: false, deductMonthly: true }];
  const r3 = C.compute({ year: 2026, month: 11, employees: [employees[0], daily], leaves: [], items: [], holidays: hol, attendance: att });
  const m = r3.rows.find(x => x.empId === 'T01'), d = r3.rows.find(x => x.empId === 'D1');
  assert.strictEqual(m.days.holidayDeduct, 1);
  assert.strictEqual(d.w1.paidDays, 3); // ทำงาน 2 + วันหยุดที่ไม่หัก 1
  assert.strictEqual(d.w2.paidDays, 1);
  const r4 = C.compute({ year: 2026, month: 11, employees: [daily], leaves: [], items: [], holidays: [{ ...hol[0], deductDaily: true }], attendance: att });
  assert.strictEqual(r4.rows[0].w1.paidDays, 2);
});
t('วันจ่ายเลื่อนก่อน 1 วันเมื่อตรงอาทิตย์ (15 พ.ย. 2026 = อาทิตย์ → 14)', () => {
  assert.strictEqual(res.paydays.W1, '2026-11-14'); assert.strictEqual(res.paydays.W2, '2026-11-30');
});
t('นำเข้าสแกน: จับคู่รหัส, แจ้งรหัสไม่รู้จัก, ไม่มีเวลาออก, แถวซ้ำ', () => {
  const emps = [{ id: 'E1', scanId: '16', group: 'tech' }];
  const p = [
    { scanId: '16', dateTime: '2026-06-01 07:42' }, { scanId: '16', dateTime: '2026-06-01 12:01' },
    { scanId: '16', dateTime: '2026-06-01 12:42' }, { scanId: '16', dateTime: '2026-06-01 18:32' },
    { scanId: '16', dateTime: '2026-06-01 18:32' },
    { scanId: '16', dateTime: '2026-06-02 07:50' },
    { scanId: '99', dateTime: '2026-06-02 08:00' }
  ];
  const r = C.buildAttendance(p, emps, [C.DEFAULT_SETTINGS], [{ id: 'E1|2026-06-01' }]);
  assert.strictEqual(r.dupRows, 1);
  assert.strictEqual(r.records.length, 2);
  const d1 = r.records[0];
  assert.strictEqual(d1.lunchMin, 41); assert.strictEqual(d1.otSuggested, 1); assert.ok(d1.duplicateOfExisting);
  assert.strictEqual(r.records[1].lateMin, 5);
  assert.deepStrictEqual(r.errors.map(e => e.type).sort(), ['missing_out', 'unknown_id']);
});
t('แปลงรูปแบบวันที่จากเครื่องสแกน', () => {
  assert.strictEqual(C.normDateTime('2026/06/01 07:42:00'), '2026-06-01 07:42');
  assert.strictEqual(C.normDateTime('01/06/2569 7:42'), '2026-06-01 07:42');
  assert.strictEqual(C.normDateTime('2026/06/01', '7:42:00'), '2026-06-01 07:42');
});

console.log('กติกาฉบับแก้ไข (ธ.ค. 2026)');
t('รายวัน: ค่าแรงต่อวัน = (ค่าแรงพื้นฐาน + รายรับอื่น) / 30, จ่ายตามวันมาจริง + พิเศษ 2 วัน', () => {
  const d = { id: 'D2', firstName: 'ฝึกงาน', type: 'daily', salary: 7500, otherIncome: 0, group: 'tech', startDate: '2020-01-01', status: 'ทดลองงาน' };
  const att = ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-16'].map(x => ({ id: 'D2|' + x, empId: 'D2', date: x, in: '07:40', out: '17:30', lateMin: 0, flags: [], dayFraction: 1 }));
  att[2].dayFraction = 0.5;
  const r = C.compute({ year: 2026, month: 11, employees: [d], leaves: [], items: [], holidays: [], attendance: att }).rows[0];
  assert.strictEqual(r.rate, 250);
  assert.strictEqual(r.w1.earnings[0].amount, 250 * 2.5);
  assert.strictEqual(r.w2.earnings.find(x => x.code === 'sunday_pay').amount, 500);
});
t('รายเดือน: เริ่มงานกลางเดือน 31 วัน = (ฐาน ÷ 30) × วันที่เป็นลูกจ้าง', () => {
  const e = { id: 'M1', firstName: 'ใหม่', type: 'monthly', salary: 15000, otherIncome: 0, group: 'office', startDate: '2026-12-11', status: 'ทดลองงาน' };
  const r = C.compute({ year: 2026, month: 12, employees: [e], leaves: [], items: [], holidays: [], attendance: [], settings: [Object.assign({}, C.DEFAULT_SETTINGS, { sso: Object.assign({}, C.DEFAULT_SETTINGS.sso, { enabled: false }) })] }).rows[0];
  // 11–31 ธ.ค. = 21 วัน → 500 × 21 = 10,500
  assert.strictEqual(r.w1.net + r.w2.net, 10500);
});
t('ค่าแรงพื้นฐานใช้คิดประกันสังคม/กองทุนสงเคราะห์, ฐาน + เบี้ยเลี้ยงใช้คิดวันหยุด/ลา/OT', () => {
  const st = [Object.assign({}, C.DEFAULT_SETTINGS, { welfare: { enabled: true, ratePct: 2 } })];
  const m = { id: 'M2', firstName: 'ฐาน', type: 'monthly', salary: 10000, otherIncome: 2000, group: 'office', startDate: '2020-01-01', status: 'พนักงานประจำ' };
  const lv = [{ id: 'L1', empId: 'M2', date: '2026-11-10', type: 'ลากิจ', days: 1, status: 'อนุมัติ' }];
  const att = [{ id: 'M2|2026-11-20', empId: 'M2', date: '2026-11-20', in: '08:00', out: '19:30', lateMin: 0, flags: [], otApproved: 2, dayFraction: 1 }];
  const r = C.compute({ year: 2026, month: 11, employees: [m], leaves: lv, items: [], holidays: [], attendance: att, settings: st }).rows[0];
  assert.strictEqual(r.rate, 400);                                             // (10,000 + 2,000) / 30
  const D = r.w2.deductions, E = r.w2.earnings;
  if (D.find(x => x.code === 'leave')) assert.strictEqual(D.find(x => x.code === 'leave').amount, 400);
  assert.strictEqual(E.find(x => x.code === 'ot_hours').amount, 100);          // 2 ชม. × 400/8
  assert.strictEqual(D.find(x => x.code === 'welfare').amount, Math.round(10000 * (30 - (D.find(x => x.code === 'leave') ? 1 : 0)) / 30 * 0.02));
  assert.ok(D.find(x => x.code === 'sso').amount <= 500);                    // ไม่รวมเบี้ยเลี้ยง
  const d = { id: 'D3', firstName: 'รายวัน', type: 'daily', salary: 6000, otherIncome: 3000, group: 'tech', startDate: '2020-01-01', status: 'พนักงานประจำ' };
  const days = Array.from({ length: 20 }, (_, i) => `2026-11-${String(i + 2).padStart(2, '0')}`).filter(x => C.dow(x) !== 0).slice(0, 20);
  const att2 = days.map(x => ({ id: 'D3|' + x, empId: 'D3', date: x, in: '07:40', out: '17:30', lateMin: 0, flags: [], dayFraction: 1 }));
  const r2 = C.compute({ year: 2026, month: 11, employees: [d], leaves: [], items: [], holidays: [], attendance: att2 }).rows[0];
  assert.strictEqual(r2.rate, 300);
  const paid = (days.length + 2) * 300, fixed = paid * 6000 / 9000;
  assert.strictEqual(r2.w2.deductions.find(x => x.code === 'sso').amount, Math.min(Math.max(fixed, 1650), 17500) * 0.05);
});
t('นำเข้าตารางฐานเงินเดือนรายเดือน: เก็บเฉพาะเดือนที่เปลี่ยน, ช่องว่าง = ไม่ได้เป็นลูกจ้าง', () => {
  const H = ['ชื่อเล่น-ชื่อจริง', 'รหัสพนักงาน', 'ชื่อ'];
  for (let m = 1; m <= 4; m++) H.push(`"0${m}/26\nค่าแรง\nพื้นฐาน"`, `"0${m}/26\nเบี้ยเลี้ยง"`);
  const csv = ['1,2,3,5,7,8,10,11,13,14,16', H.join(','),
    'เอ-สมมุติ,T100,สมมุติ,"11,400","4,200","11,400","4,200","11,400","5,200","11,400","5,200"',
    'บี-ทดสอบ,T101,ทดสอบ,"10,000","1,000","10,000","1,000",,,',
    'ซี-กลับมา,T102,กลับมา,"9,000",0,,,"9,000","1,500","9,000","1,500"',
    'ดี-ไม่มีรหัส,,ไม่มีรหัส,"10,000",0,,,,,'].join('\n');
  const g = C.parseWageGrid(C.parseCSV(csv));
  assert.deepStrictEqual(g.months, ['2026-01', '2026-02', '2026-03', '2026-04']);
  assert.deepStrictEqual(g.byEmp.T100.changes.map(x => [x.effectiveFrom, x.salary, x.otherIncome]), [['2026-01-01', 11400, 4200], ['2026-03-01', 11400, 5200]]);
  assert.strictEqual(g.byEmp.T101.changes.length, 1); assert.strictEqual(g.byEmp.T101.lastYm, '2026-02');
  assert.deepStrictEqual(g.byEmp.T102.changes.map(x => x.effectiveFrom), ['2026-01-01', '2026-03-01']);
  assert.deepStrictEqual(g.noId, ['ดี-ไม่มีรหัส']); assert.strictEqual(g.byEmp['name:ดี-ไม่มีรหัส'].changes[0].salary, 10000);
  // หัวตาราง 2 แถว + เดือนแบบเซลล์ผสาน + ปี พ.ศ.
  const g2 = C.parseWageGrid(C.parseCSV('\tรหัสพนักงาน\t01/69\t\t02/69\t\n\t\tค่าแรงพื้นฐาน\tเบี้ยเลี้ยง\tค่าแรงพื้นฐาน\tเบี้ยเลี้ยง\nx\tT9\t10000\t2000\t10000\t3000'));
  assert.ok(!g2.error, g2.error);
  assert.deepStrictEqual(g2.byEmp.T9 && g2.byEmp.T9.changes.map(x => [x.effectiveFrom, x.otherIncome]), [['2026-01-01', 2000], ['2026-02-01', 3000]]);
});
t('รหัสเครื่องสแกนซ้ำ: คนที่ยังทำงานอยู่มาก่อนคนที่ลาออก', () => {
  const emps = [{ id: 'A1', scanId: '1', status: 'พนักงานประจำ', group: 'office' }, { id: 'B1', scanId: '1', status: 'ลาออก', endDate: '2025-01-31', group: 'office' }];
  const res = C.buildAttendance([{ scanId: '1', dateTime: '2026-11-02 08:00' }, { scanId: '1', dateTime: '2026-11-02 17:30' }], emps, [C.DEFAULT_SETTINGS]);
  assert.strictEqual(res.records[0].empId, 'A1');
});
t('สิทธิ์: บทบาท → ปรับตามบทบาท → ปรับเฉพาะคน; ผู้ดูแลระบบแก้ไขได้ทุกอย่างเสมอ; ตรงกับ Code.gs', () => {
  const users = [{ id: 'role:HR', type: 'role', role: 'HR', access: { settings: 1, sensitive: 1 } }, { id: 'role:Admin', role: 'Admin', access: { users: 0 } }];
  const hr = C.resolveAccess('HR', users, { access: { audit: 1, employees: 1 } });
  assert.strictEqual(hr.settings, 1); assert.strictEqual(hr.sensitive, 1); assert.strictEqual(hr.audit, 1); assert.strictEqual(hr.employees, 1); assert.strictEqual(hr.attendance, 2);
  assert.ok(Object.values(C.resolveAccess('Admin', users, { access: { settings: 0 } })).every(v => v === 2));
  assert.ok(Object.values(C.resolveAccess('Employee', users, null)).every(v => v === 0));
  assert.strictEqual(C.resolveAccess('Payroll', [], { access: { payroll: '' } }).payroll, 1);
  // Code.gs ต้องคิดสิทธิ์แบบเดียวกัน (ฝั่งเซิร์ฟเวอร์เป็นตัวบังคับใช้จริง)
  const vm = require('vm'), ctx = {};
  vm.runInNewContext(require('fs').readFileSync(__dirname + '/../apps-script/Code.gs', 'utf8') + '\nthis.R = resolveAccess_; this.A = AREAS; this.M = COLL_AREA;', ctx);
  assert.deepStrictEqual([...ctx.A], C.AREAS.map(a => a[0]));
  assert.deepStrictEqual(JSON.parse(JSON.stringify(ctx.M)), C.COLL_AREA);
  for (const role of ['Admin', 'HR', 'Payroll', 'Approver', 'Employee'])
    for (const u of [null, { access: { audit: 1, items: 0 } }])
      assert.deepStrictEqual(JSON.parse(JSON.stringify(ctx.R(role, users, u))), C.resolveAccess(role, users, u), role);
});
t('เบิกล่วงหน้า: ไม่ใช่รายได้ ไม่รวมฐานประกันสังคม, ผ่อนหักเป็นงวด, ลาออกหักยอดคงค้างและแจ้งส่วนที่หักไม่หมด', () => {
  const e = { id: 'A1', firstName: 'เบิก', type: 'monthly', salary: 10000, otherIncome: 2000, group: 'office', startDate: '2020-01-01', status: 'พนักงานประจำ' };
  const adv = { id: 'X', no: 'ADV-2026-001', empId: 'A1', amount: 5000, installments: 3, startYm: '2026-11', startPeriod: 'W2', payWith: 'W1', payYm: '2026-10', status: 'approved' };
  assert.deepStrictEqual(C.advanceSchedule(adv).map(x => [x.ym, x.amount]), [['2026-11', 1666], ['2026-12', 1666], ['2027-01', 1668]]);
  assert.strictEqual(C.advanceBalance(adv, '2026-10'), 5000); assert.strictEqual(C.advanceBalance(adv, '2026-12'), 1668); assert.strictEqual(C.advanceBalance(Object.assign({}, adv, { status: 'pending' }), '2026-12'), 0);
  const run = (y, m, emp, a) => C.compute({ year: y, month: m, employees: [emp], leaves: [], items: [], holidays: [], attendance: [], advances: [a] }).rows[0];
  const base = run(2026, 10, e, Object.assign({}, adv, { status: 'rejected' })), oct = run(2026, 10, e, adv);
  assert.strictEqual(oct.w1.gross, base.w1.gross);                       // ไม่ใช่รายได้
  assert.strictEqual(oct.w1.net, base.w1.net + 5000);                     // แต่จ่ายพร้อมงวด W1
  assert.strictEqual(oct.sso, base.sso);                                  // ไม่รวมฐานประกันสังคม
  const nov = run(2026, 11, e, adv);
  assert.strictEqual(nov.w2.deductions.find(d => d.code === 'advance').amount, 1666); assert.strictEqual(nov.advanceBalance, 3334);
  // ลาออก 31 ธ.ค.: หักงวดธ.ค. + ยอดคงค้างทั้งหมดในงวดสุดท้าย
  const dec = run(2026, 12, Object.assign({}, e, { status: 'ลาออก', endDate: '2026-12-31' }), adv);
  assert.strictEqual(dec.w2.deductions.filter(d => d.code === 'advance').reduce((t, d) => t + d.amount, 0), 3334);
  assert.strictEqual(dec.advanceBalance, 0);
  // ยอดค้างมากกว่าเงินที่เหลือจ่าย: หักได้เท่าที่มี แล้วแจ้งเตือน
  const big = Object.assign({}, adv, { amount: 60000, installments: 1, startYm: '2027-01' });
  const last = run(2026, 12, Object.assign({}, e, { status: 'ลาออก', endDate: '2026-12-20' }), big);
  assert.strictEqual(last.w2.net, 0); assert.ok(last.advanceUnrecovered > 0); assert.ok(last.warnings.some(w => /หักจากงวดสุดท้ายไม่หมด/.test(w)));
});
t('ค่าคอมมิชชั่น: กอง = ยอดขาย × อัตรา, แบบเปอร์เซ็นต์ / แบบสัดส่วนแบ่งส่วนที่เหลือ, หักขาดงาน ÷ 30 (ตามชีตต้นแบบ)', () => {
  const rows = [{ empId: 'K1', mode: 'pct', pct: 10 }, { empId: 'K2', mode: 'pct', pct: 10 }, { empId: 'K3', mode: 'pct', pct: 9, absentDays: 1 },
    { empId: 'K4', mode: 'share', pct: 10, absentDays: 1 }, { empId: 'K5', mode: 'share', pct: 10, absentDays: 4.5 }, { empId: 'K6', mode: 'share', pct: 14 },
    { empId: 'K7', mode: 'share', pct: 66 }];
  const r = C.computeCommission({ sales: 330490, ratePct: 2.5, target: 310000, rows });
  assert.strictEqual(r.pool, 8262.25); assert.strictEqual(Math.round(r.achievement * 10000) / 100, 106.61);
  assert.deepStrictEqual(r.rows.map(x => x.pay), [826, 826, 719, 567, 499, 821, 3872]);
  assert.strictEqual(r.warnings.length, 0);
  assert.ok(C.computeCommission({ sales: 1000, ratePct: 10, rows: [{ mode: 'share', pct: 50 }] }).warnings.some(w => /สัดส่วน/.test(w)));
});
t('สิทธิ์คำนวณค่าคอมมิชชั่นอยู่ในหน้าผู้ใช้และสิทธิ์ และตรงกับ Code.gs', () => {
  assert.ok(C.AREAS.some(a => a[0] === 'commission')); assert.strictEqual(C.COLL_AREA.commissions, 'commission');
  assert.strictEqual(C.resolveAccess('Approver', [], null).commission, 1);
});
t('พนักงานสถานะลาออกที่ไม่มีวันที่สิ้นสุด ไม่ถูกคำนวณ', () => {
  const e = { id: 'X1', firstName: 'ออก', type: 'monthly', salary: 10000, startDate: '2020-01-01', status: 'ลาออก' };
  assert.strictEqual(C.compute({ year: 2026, month: 11, employees: [e], leaves: [], items: [], holidays: [], attendance: [] }).rows.length, 0);
});
t('สแกน 4 ครั้ง + สแกนซ้ำใช้เวลาแรกสุด + OT อนุมัติอัตโนมัติ', () => {
  const p = ['07:31', '07:33', '12:01', '12:02', '12:44', '18:35'].map(x => ({ scanId: '8', dateTime: '2026-11-02 ' + x }));
  const r = C.buildAttendance(p, [{ id: 'E8', scanId: '8', group: 'tech' }], [C.DEFAULT_SETTINGS], []).records[0];
  assert.deepStrictEqual([r.in, r.breakOut, r.breakIn, r.out], ['07:31', '12:01', '12:44', '18:35']);
  assert.strictEqual(r.lunchMin, 43); assert.strictEqual(r.otApproved, 1); assert.strictEqual(r.lateMin, 0);
});
t('ครึ่งวัน/เต็มวัน: ออกหลัง 12:00 = ลาครึ่งวัน, ออกก่อน 12:00 = ลาเต็มวัน, เข้าหลัง 11:00 = ลาครึ่งวัน (ต้องเทียบใบลา)', () => {
  const emp = [{ id: 'E1', scanId: '1', group: 'office' }];
  const one = (a, b) => C.buildAttendance([{ scanId: '1', dateTime: '2026-11-02 ' + a }, { scanId: '1', dateTime: '2026-11-02 ' + b }], emp, [C.DEFAULT_SETTINGS], []).records[0];
  const h = one('08:00', '13:05'); assert.strictEqual(h.autoLeave.days, 0.5); assert.strictEqual(h.autoLeave.needsCheck, false); assert.strictEqual(h.dayFraction, 0.5);
  const f = one('08:00', '10:30'); assert.strictEqual(f.autoLeave.days, 1); assert.strictEqual(f.dayFraction, 0);
  const l = one('11:20', '17:30'); assert.strictEqual(l.autoLeave.days, 0.5); assert.ok(l.autoLeave.needsCheck); assert.strictEqual(l.lateMin, 0);
  const s = one('08:12', '17:31'); const g = one('08:00', '17:10'); assert.ok(!g.autoLeave); assert.ok(!s.autoLeave); assert.strictEqual(s.lateMin, 7);
});
t('สแกนซ้ำ: จับ 4 ครั้งหลักตามช่วงเวลา เลือกเวลาที่ใกล้เวลาหลักที่สุด', () => {
  const emp = [{ id: 'E2', scanId: '2', group: 'tech' }];
  const run = ts => C.buildAttendance(ts.map(t => ({ scanId: '2', dateTime: '2026-11-03 ' + t })), emp, [C.DEFAULT_SETTINGS], []).records[0];
  const r = run(['07:28', '07:29', '07:55', '11:45', '12:05', '12:50', '12:52', '17:31', '17:35']);
  assert.deepStrictEqual([r.in, r.breakOut, r.breakIn, r.out], ['07:28', '12:05', '12:50', '17:31']);
  assert.strictEqual(r.lunchMin, 45); assert.ok(r.notes.some(n => /สแกนเกิน 07:55, 11:45/.test(n)));
  const ot = run(['07:30', '12:00', '12:45', '17:30', '19:05']);
  assert.strictEqual(ot.out, '19:05'); assert.strictEqual(ot.otApproved, 1.5);
  const fo = run(['07:30', '12:00', '12:45']); assert.ok(fo.flags.includes('missing_out')); assert.strictEqual(fo.breakIn, '12:45');
  const fi = run(['12:00', '12:45', '17:30']); assert.ok(fi.flags.includes('missing_in')); assert.strictEqual(fi.out, '17:30');
  const pm = run(['13:00', '17:30']); assert.strictEqual(pm.in, '13:00'); assert.strictEqual(pm.autoLeave.days, 0.5);
  const nb = run(['07:30', '12:00', '17:30']); assert.ok(nb.flags.includes('odd_punches')); assert.strictEqual(nb.out, '17:30');
});
t('อ่านไฟล์เครื่องสแกน GLG (คั่นด้วย tab)', () => {
  const txt = 'No\tTMNo\tEnNo\tName\tINOUT\tMode\tDateTime\r\n1\t1\t17\t\t0\t1\t2026/10/31 07:26:49\r\n2\t1\t19\t\t0\t1\t2026/10/31 07:29:14\r\n';
  const rows = C.parseCSV(txt);
  assert.deepStrictEqual(rows[0].slice(2, 3), ['EnNo']);
  assert.strictEqual(C.normDateTime(rows[1][6]), '2026-10-31 07:26');
});

console.log(`\n${pass} ผ่าน, ${fail} ไม่ผ่าน`);
process.exit(fail ? 1 : 0);
