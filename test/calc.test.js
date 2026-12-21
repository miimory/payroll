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

console.log(`\n${pass} ผ่าน, ${fail} ไม่ผ่าน`);
process.exit(fail ? 1 : 0);
