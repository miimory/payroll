/**
 * เว็บแอปเงินเดือน Cockpit M.S. Tire — ส่วนเซิร์ฟเวอร์ (Google Apps Script)
 * เก็บข้อมูลใน Google Sheet "MST Payroll App DB" ในโฟลเดอร์ Drive ที่กำหนด
 * ตั้งค่า Script Property FOLDER_ID เป็นรหัสโฟลเดอร์ (ค่าเริ่มต้นด้านล่าง)
 */
const DEFAULT_FOLDER_ID = '1XGDF187Pg1HM9fI1paBzPwDHE6AKCL5_';
const DB_NAME = 'MST Payroll App DB';
const COLLS = ['employees', 'holidays', 'leaves', 'attendance', 'items', 'advances', 'commissions', 'periods', 'settings', 'audit', 'users'];
const SENSITIVE = ['taxId', 'bankAccount'];
// สิทธิ์: 0 = ไม่เห็น, 1 = ดูได้, 2 = แก้ไขได้ (ต้องตรงกับ src/calc.js — มีเทสต์ตรวจ)
const AREAS = ['employees', 'sensitive', 'attendance', 'leave', 'items', 'advances', 'commission', 'payroll', 'slips', 'reports', 'settings', 'users', 'audit'];
const ROLE_ACCESS = {
  HR: { employees: 2, sensitive: 2, attendance: 2, leave: 2, items: 2, advances: 2, commission: 2, payroll: 1, slips: 1, reports: 1, settings: 0, users: 0, audit: 0 },
  Payroll: { employees: 1, sensitive: 0, attendance: 2, leave: 1, items: 2, advances: 2, commission: 2, payroll: 1, slips: 1, reports: 1, settings: 0, users: 0, audit: 0 },
  Approver: { employees: 1, sensitive: 0, attendance: 1, leave: 2, items: 2, advances: 2, commission: 1, payroll: 2, slips: 1, reports: 1, settings: 0, users: 0, audit: 0 }
};
// collection → พื้นที่ที่ต้องมีสิทธิ์แก้ไข
const COLL_AREA = { employees: 'employees', holidays: 'leave', leaves: 'leave', attendance: 'attendance', items: 'items', advances: 'advances', commissions: 'commission', periods: 'payroll', settings: 'settings', users: 'users' };
function resolveAccess_(role, users, user) {
  const out = {};
  if (role === 'Admin') { AREAS.forEach(k => { out[k] = 2; }); return out; }
  const base = ROLE_ACCESS[role];
  if (!base) { AREAS.forEach(k => { out[k] = 0; }); return out; }
  const roleRec = (users || []).find(u => u.id === 'role:' + role) || {};
  AREAS.forEach(k => {
    let v = base[k] || 0;
    if (roleRec.access && roleRec.access[k] != null && roleRec.access[k] !== '') v = +roleRec.access[k];
    if (user && user.access && user.access[k] != null && user.access[k] !== '') v = +user.access[k];
    out[k] = Math.max(0, Math.min(2, v || 0));
  });
  return out;
}
const CELL_LIMIT = 45000; // Google Sheets จำกัด 50,000 ตัวอักษรต่อเซลล์

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('เงินเดือน Cockpit M.S. Tire')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function props_() { return PropertiesService.getScriptProperties(); }
function folder_() {
  // รับได้ทั้งรหัสโฟลเดอร์และลิงก์ drive.google.com/drive/folders/...
  const raw = String(props_().getProperty('FOLDER_ID') || '').trim();
  const m = raw.match(/[-\w]{25,}/);
  const id = m ? m[0] : DEFAULT_FOLDER_ID;
  try { return DriveApp.getFolderById(id); }
  catch (e) {
    throw new Error('เปิดโฟลเดอร์ Drive ไม่ได้ (FOLDER_ID = "' + raw + '") — ลบ Script Property FOLDER_ID เพื่อใช้โฟลเดอร์เริ่มต้น หรือใส่รหัสโฟลเดอร์จริง เช่น ' + DEFAULT_FOLDER_ID);
  }
}

function db_() {
  const id = props_().getProperty('DB_ID');
  if (id) return SpreadsheetApp.openById(id);
  const ss = SpreadsheetApp.create(DB_NAME);
  DriveApp.getFileById(ss.getId()).moveTo(folder_());
  props_().setProperty('DB_ID', ss.getId());
  COLLS.forEach(c => sheet_(ss, c));
  const first = ss.getSheetByName('Sheet1') || ss.getSheetByName('ชีต1');
  if (first && ss.getSheets().length > 1) ss.deleteSheet(first);
  return ss;
}
function sheet_(ss, name) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, 5).setValues([['id', 'json', 'updatedAt', 'updatedBy', 'part']]);
    sh.setFrozenRows(1);
  }
  return sh;
}

/** ผู้ใช้ปัจจุบันและบทบาท (เจ้าของสคริปต์เป็น Admin เสมอ) */
function me_() {
  const email = (Session.getActiveUser().getEmail() || '').toLowerCase();
  const owner = (Session.getEffectiveUser().getEmail() || '').toLowerCase();
  const users = readColl_(db_(), 'users');
  const u = users.find(x => (x.email || '').toLowerCase() === email);
  if (email && email === owner) return { email, role: 'Admin', empId: u ? u.empId : '', access: resolveAccess_('Admin') };
  if (!u) throw new Error('ไม่มีสิทธิ์ใช้งาน — ให้ผู้ดูแลเพิ่มอีเมล ' + (email || '(ไม่ทราบอีเมล)') + ' ในหน้า ผู้ใช้และสิทธิ์');
  return { email, role: u.role, empId: u.empId || '', access: resolveAccess_(u.role, users, u) };
}

function readColl_(ss, name) {
  const sh = sheet_(ss, name);
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  const vals = sh.getRange(2, 1, n, 2).getValues();
  const out = [];
  for (const [id, json] of vals) {
    if (!id || !json) continue;
    try { out.push(JSON.parse(json)); } catch (e) { /* แถวเสีย ข้าม */ }
  }
  return out;
}

function apiLoad() {
  const ss = db_();
  const me = me_();
  const data = {};
  COLLS.forEach(c => { data[c] = c === 'audit' ? readColl_(ss, c).slice(-500) : readColl_(ss, c); });
  if (me.access.sensitive < 1) {
    data.employees = data.employees.map(e => { const o = Object.assign({}, e); SENSITIVE.forEach(k => { if (o[k]) o[k] = '•••' + String(o[k]).slice(-4); }); return o; });
  }
  if (me.role === 'Employee') {
    // พนักงานเห็นเฉพาะข้อมูลตนเอง และสลิปเฉพาะงวดที่อนุมัติแล้ว
    const own = x => x.empId === me.empId;
    data.employees = data.employees.filter(e => e.id === me.empId);
    data.leaves = data.leaves.filter(own); data.advances = (data.advances || []).filter(own); data.commissions = []; data.attendance = []; data.items = []; data.users = []; data.audit = [];
    data.periods = data.periods.filter(p => p.status !== 'draft').map(p => Object.assign({}, p, { snapshot: p.snapshot ? Object.assign({}, p.snapshot, { rows: p.snapshot.rows.filter(own) }) : null }));
  }
  if (me.access.users < 1) data.users = data.users.filter(u => String(u.id).indexOf('role:') === 0 || u.email === me.email);
  if (me.access.audit < 1) data.audit = [];
  appendAudit_(ss, { id: Utilities.getUuid(), at: new Date().toISOString(), user: me.email, action: 'เปิดระบบ', entity: 'session', ids: me.role, count: 0 });
  return { data, me, dbUrl: ss.getUrl(), folderUrl: folder_().getUrl() };
}

function check_(me, coll) {
  const area = COLL_AREA[coll];
  if (!area || (me.access[area] || 0) < 2) throw new Error('บัญชี ' + me.email + ' ไม่มีสิทธิ์แก้ไข ' + coll + ' (ขอผู้ดูแลระบบปรับสิทธิ์ในหน้า ผู้ใช้และสิทธิ์)');
}

/** ป้องกันการแก้ข้อมูลในงวดที่อนุมัติ/ล็อกแล้ว */
function guardPeriods_(ss, me, coll, recs) {
  const periods = readColl_(ss, 'periods');
  const status = id => (periods.find(p => p.id === id) || {}).status || 'draft';
  if (coll === 'items') {
    recs.forEach(r => {
      const id = r.year + '-' + ('0' + r.month).slice(-2) + '-' + (r.period || 'W2');
      if (status(id) !== 'draft') throw new Error('งวด ' + id + ' ปิดแล้ว เพิ่ม/แก้รายการไม่ได้');
    });
  }
  if (coll === 'periods') {
    recs.forEach(r => {
      const cur = status(r.id);
      if (cur === 'locked' && r.status !== 'locked' && me.role !== 'Admin') throw new Error('เฉพาะ Admin เปิดงวดที่ล็อกแล้วได้');
      if (cur !== 'draft' && r.status === 'draft' && me.role !== 'Admin') throw new Error('เฉพาะ Admin เปิดงวดใหม่ได้');
    });
  }
}

function apiPut(coll, recs, audit) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = db_();
    const me = me_();
    check_(me, coll);
    guardPeriods_(ss, me, coll, recs);
    if (coll === 'employees' && me.access.sensitive < 2) {
      // ไม่มีสิทธิ์แก้ข้อมูลอ่อนไหว: ใช้ค่าเดิมในฐานข้อมูลเสมอ (กันค่าที่ถูกปิดบังถูกบันทึกทับ)
      const cur = {}; readColl_(ss, 'employees').forEach(e => { cur[e.id] = e; });
      recs.forEach(r => SENSITIVE.forEach(k => { if (cur[r.id] && cur[r.id][k] != null) r[k] = cur[r.id][k]; else delete r[k]; }));
    }
    if (coll === 'advances') {
      const cur = readColl_(ss, 'advances'), periods = readColl_(ss, 'periods');
      recs.forEach(r => {
        const old = cur.find(x => x.id === r.id);
        if (r.status === 'approved' && (!old || old.status !== 'approved')) {
          if (r.createdBy === me.email && me.role !== 'Admin') throw new Error('ผู้บันทึกอนุมัติการเบิกของตนเองไม่ได้');
          r.approvedBy = me.email; r.approvedAt = new Date().toISOString();
        }
        // เปลี่ยนยอด/จำนวนงวดไม่ได้ ถ้ามีงวดเงินเดือนตั้งแต่เดือนเริ่มหักที่ปิดแล้ว
        const changed = old && old.status === 'approved' && ['amount', 'installments', 'startYm', 'startPeriod', 'empId'].some(k => String(old[k]) !== String(r[k]));
        if (changed && periods.some(p => p.status !== 'draft' && String(p.ym) >= String(old.startYm))) throw new Error('การเบิก ' + (old.no || old.id) + ' เริ่มหักในงวดที่ปิดแล้ว แก้ยอด/งวดไม่ได้');
      });
    }
    if (coll === 'users') {
      const cur = readColl_(ss, 'users');
      recs.forEach(r => {
        if (String(r.id).indexOf('role:') === 0 && r.role === 'Admin') throw new Error('สิทธิ์ของผู้ดูแลระบบปรับไม่ได้');
        const old = cur.find(u => u.id === r.id);
        if (me.role !== 'Admin' && (r.role === 'Admin' || (old && old.role === 'Admin'))) throw new Error('เฉพาะผู้ดูแลระบบตั้งหรือแก้ผู้ดูแลระบบได้');
      });
    }
    const sh = sheet_(ss, coll);
    const n = sh.getLastRow() - 1;
    const ids = n > 0 ? sh.getRange(2, 1, n, 1).getValues().map(r => String(r[0])) : [];
    const index = {};
    ids.forEach((id, i) => { index[id] = i + 2; });
    const now = new Date().toISOString();
    const append = [];
    recs.forEach(r => {
      r.updatedAt = now; r.updatedBy = me.email;
      const json = JSON.stringify(r);
      if (json.length > CELL_LIMIT) throw new Error('ข้อมูล ' + r.id + ' ใหญ่เกินไป');
      const row = [String(r.id), json, now, me.email, ''];
      if (index[String(r.id)]) sh.getRange(index[String(r.id)], 1, 1, 5).setValues([row]);
      else append.push(row);
    });
    if (append.length) sh.getRange(sh.getLastRow() + 1, 1, append.length, 5).setValues(append);
    if (audit) { audit.user = me.email; appendAudit_(ss, audit); }
    return true;
  } finally { lock.releaseLock(); }
}

function apiRemove(coll, ids, audit) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = db_();
    const me = me_();
    check_(me, coll);
    if (coll === 'items') guardPeriods_(ss, me, coll, readColl_(ss, 'items').filter(i => ids.indexOf(i.id) >= 0));
    if (coll === 'users' && me.role !== 'Admin' && readColl_(ss, 'users').some(u => ids.indexOf(u.id) >= 0 && u.role === 'Admin')) throw new Error('เฉพาะผู้ดูแลระบบลบผู้ดูแลระบบได้');
    if (coll === 'employees') {
      // ลบได้เฉพาะพนักงานที่ยังไม่มีข้อมูลอ้างอิง (ไม่งั้นให้เปลี่ยนสถานะเป็นลาออก)
      const used = ['attendance', 'leaves', 'items'].some(c => readColl_(ss, c).some(r => ids.indexOf(r.empId) >= 0)) ||
        readColl_(ss, 'periods').some(p => p.snapshot && (p.snapshot.rows || []).some(r => ids.indexOf(r.empId) >= 0));
      if (used) throw new Error('พนักงานนี้มีประวัติลงเวลา/ใบลา/เงินเดือนแล้ว ลบไม่ได้ ให้เปลี่ยนสถานะเป็นลาออกแทน');
    }
    const sh = sheet_(ss, coll);
    const n = sh.getLastRow() - 1;
    if (n > 0) {
      const vals = sh.getRange(2, 1, n, 1).getValues();
      for (let i = vals.length - 1; i >= 0; i--) if (ids.indexOf(String(vals[i][0])) >= 0) sh.deleteRow(i + 2);
    }
    if (audit) { audit.user = me.email; appendAudit_(ss, audit); }
    return true;
  } finally { lock.releaseLock(); }
}

/** ล้างข้อมูลลงเวลา (Admin): สำรองชีตก่อน แล้วลบ ทั้งหมดหรือเฉพาะเดือน · ไม่แตะงวดที่อนุมัติ/ล็อก (ยอดในงวดเก็บเป็น snapshot แล้ว) */
function apiClearAttendance(opts, audit) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ss = db_();
    const me = me_();
    if (me.role !== 'Admin') throw new Error('เฉพาะ Admin ล้างข้อมูลลงเวลาได้');
    const ym = (opts && opts.ym) || '';
    const stamp = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyyMMdd_HHmm');
    const inScope = r => !ym || String(r.date || '').slice(0, 7) === ym;
    const clear = (coll, match) => {
      const sh = sheet_(ss, coll);
      const n = sh.getLastRow() - 1;
      if (n < 1) return 0;
      sh.copyTo(ss).setName(coll + '_backup_' + stamp);
      const rows = sh.getRange(2, 1, n, 5).getValues();
      const keep = rows.filter(row => { let r = null; try { r = JSON.parse(row[1]); } catch (e) { return true; } return !(r && match(r)); });
      const removed = rows.length - keep.length;
      sh.getRange(2, 1, n, 5).clearContent();
      if (keep.length) sh.getRange(2, 1, keep.length, 5).setValues(keep);
      if (sh.getLastRow() > keep.length + 1) sh.deleteRows(keep.length + 2, sh.getLastRow() - keep.length - 1);
      return removed;
    };
    const att = clear('attendance', inScope);
    const lv = opts && opts.scanLeaves ? clear('leaves', r => r.source === 'scan' && inScope(r)) : 0;
    if (audit) { audit.user = me.email; audit.action += ' · สำรองไว้ที่ชีต attendance_backup_' + stamp; audit.count = att + lv; appendAudit_(ss, audit); }
    return { attendance: att, leaves: lv, backup: 'attendance_backup_' + stamp };
  } finally { lock.releaseLock(); }
}

function apiAudit(audit) { const ss = db_(); audit.user = me_().email; appendAudit_(ss, audit); return true; }
function appendAudit_(ss, a) {
  const sh = sheet_(ss, 'audit');
  sh.appendRow([a.id, JSON.stringify(a), a.at, a.user, '']);
}

/** เก็บไฟล์สแกนต้นฉบับไว้ในโฟลเดอร์ย่อย "ไฟล์สแกนนิ้วที่นำเข้า" */
function apiArchive(name, text) {
  const me = me_(); check_(me, 'attendance');
  const parent = folder_();
  const it = parent.getFoldersByName('ไฟล์สแกนนิ้วที่นำเข้า');
  const f = it.hasNext() ? it.next() : parent.createFolder('ไฟล์สแกนนิ้วที่นำเข้า');
  f.createFile(new Date().toISOString().slice(0, 19).replace(/:/g, '') + '_' + name, text, MimeType.CSV);
  return true;
}

/** ส่งออกรายงานเป็น Google Sheet ใหม่ในโฟลเดอร์ย่อย "รายงานเงินเดือน" */
function apiExportSheet(title, rows) {
  const me = me_();
  if ((me.access.reports || 0) < 1 && (me.access.payroll || 0) < 1) throw new Error('ไม่มีสิทธิ์ส่งออก');
  const parent = folder_();
  const it = parent.getFoldersByName('รายงานเงินเดือน');
  const f = it.hasNext() ? it.next() : parent.createFolder('รายงานเงินเดือน');
  const ss = SpreadsheetApp.create(title);
  DriveApp.getFileById(ss.getId()).moveTo(f);
  const width = Math.max.apply(null, rows.map(r => r.length));
  const data = rows.map(r => { const o = r.slice(); while (o.length < width) o.push(''); return o; });
  ss.getSheets()[0].getRange(1, 1, data.length, width).setValues(data);
  ss.getSheets()[0].setFrozenRows(1);
  appendAudit_(db_(), { id: Utilities.getUuid(), at: new Date().toISOString(), user: me.email, action: 'ส่งออกรายงานเป็น Google Sheet', entity: 'report', ids: title, count: rows.length });
  return ss.getUrl();
}
