/* app.js — หน้าจอเว็บแอปเงินเดือน Cockpit M.S. Tire
 * ทำงานได้ 2 โหมด:
 *  - Google Apps Script (google.script.run มีอยู่): อ่าน/เขียนข้อมูลใน Google Sheet ในโฟลเดอร์ Drive
 *  - Standalone/demo: เก็บใน localStorage ของเบราว์เซอร์ พร้อมข้อมูลตัวอย่าง (ชื่อสมมุติ)
 */
{
  const C = window.PayrollCalc;
  const $ = s => document.querySelector(s);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => (Number(n) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const num = n => (Number(n) || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 });
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const pad = n => String(n).padStart(2, '0');
  const today = C.todayStr;
  const thDate = s => { if (!s) return ''; const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' }); };
  const thMonth = ym => { const [y, m] = ym.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString('th-TH', { month: 'long', year: 'numeric' }); };
  const ymNow = () => today().slice(0, 7);
  const addMonth = (ym, k) => { let [y, m] = ym.split('-').map(Number); m += k; while (m > 12) { m -= 12; y++; } while (m < 1) { m += 12; y--; } return `${y}-${pad(m)}`; };
  const COLLS = ['employees', 'holidays', 'leaves', 'attendance', 'items', 'advances', 'commissions', 'periods', 'settings', 'audit', 'users'];
  const TYPE = { monthly: 'รายเดือน', daily: 'รายวัน' };
  const isActive = e => C.ACTIVE.includes(e.status);
  const migrateStatus = st => st === 'ทำงาน' ? 'พนักงานประจำ' : st === 'สิ้นสุด' ? 'ลาออก' : (st || 'พนักงานประจำ');
  const ymdDiff = (from, to) => { if (!from) return null; const a = new Date(from), b = to ? new Date(to) : new Date(); let y = b.getFullYear() - a.getFullYear(), m = b.getMonth() - a.getMonth(); if (b.getDate() < a.getDate()) m--; if (m < 0) { y--; m += 12; } return { y, m }; };
  const tenure = e => { const d = ymdDiff(e.startDate, C.ENDED.includes(e.status) ? e.endDate : null); return d ? `${d.y} ปี ${d.m} เดือน` : ''; };
  const STATUS = { draft: 'ร่าง', approved: 'อนุมัติแล้ว', locked: 'ล็อก/จ่ายแล้ว' };

  /* ================= Storage ================= */
  const isGAS = !!(window.google && google.script && google.script.run);
  const gas = (fn, ...args) => new Promise((res, rej) => google.script.run.withSuccessHandler(res).withFailureHandler(rej)[fn](...args));
  const LS = 'mstPayroll.v1';
  const Store = {
    db: Object.fromEntries(COLLS.map(c => [c, []])),
    me: { email: '', role: 'Admin', empId: '' },
    async load() {
      if (isGAS) {
        const r = await gas('apiLoad');
        for (const c of COLLS) this.db[c] = r.data[c] || [];
        this.me = r.me; this.dbUrl = r.dbUrl; this.folderUrl = r.folderUrl;
      } else {
        try { const raw = localStorage.getItem(LS); if (raw) Object.assign(this.db, JSON.parse(raw)); } catch (e) { }
        if (!this.db.employees.length) seedDemo();
        let role = 'Admin'; try { role = localStorage.getItem(LS + '.role') || 'Admin'; } catch (e) { }
        this.me = { email: 'demo@เครื่องนี้', role, empId: role === 'Employee' ? (this.db.employees[0] || {}).id : '' };
      }
      if (!this.db.settings.length) this.db.settings.push(JSON.parse(JSON.stringify(C.DEFAULT_SETTINGS)));
      for (const e of this.db.employees) e.status = migrateStatus(e.status);
    },
    save() { if (!isGAS) try { localStorage.setItem(LS, JSON.stringify(this.db)); } catch (e) { } },
    async put(coll, recs, action) {
      recs = [].concat(recs);
      const now = new Date().toISOString();
      for (const r of recs) { r.updatedAt = now; r.updatedBy = this.me.email; }
      const aud = { id: uid(), at: now, user: this.me.email, action: action || `บันทึก ${coll}`, entity: coll, ids: recs.map(r => r.id).slice(0, 15).join(', ') + (recs.length > 15 ? ` …(+${recs.length - 15})` : ''), count: recs.length };
      if (isGAS) { for (let i = 0; i < recs.length; i += 400) await gas('apiPut', coll, recs.slice(i, i + 400), i === 0 ? aud : null); }
      for (const r of recs) { const i = this.db[coll].findIndex(x => x.id === r.id); if (i >= 0) this.db[coll][i] = r; else this.db[coll].push(r); }
      this.db.audit.push(aud); this.save();
    },
    async remove(coll, ids, action) {
      ids = [].concat(ids);
      const aud = { id: uid(), at: new Date().toISOString(), user: this.me.email, action: action || `ลบ ${coll}`, entity: coll, ids: ids.slice(0, 15).join(', '), count: ids.length };
      if (isGAS) await gas('apiRemove', coll, ids, aud);
      this.db[coll] = this.db[coll].filter(x => !ids.includes(x.id));
      this.db.audit.push(aud); this.save();
    },
    async log(action, detail) {
      const aud = { id: uid(), at: new Date().toISOString(), user: this.me.email, action, entity: 'view', ids: detail || '', count: 0 };
      if (isGAS) gas('apiAudit', aud).catch(() => { });
      this.db.audit.push(aud); this.save();
    }
  };
  const db = () => Store.db;

  /* ================= สิทธิ์ ================= */
  const ROLES = { Admin: 'ผู้ดูแลระบบ', HR: 'HR', Payroll: 'ผู้คำนวณเงินเดือน', Approver: 'ผู้อนุมัติ', Employee: 'พนักงาน (ดูสลิปตนเอง)' };
  // สิทธิ์: lvl(พื้นที่) 0 = ไม่เห็น, 1 = ดู, 2 = แก้ไข (ตั้งได้ที่หน้า ผู้ใช้และสิทธิ์)
  const access = () => Store.me.access || C.resolveAccess(Store.me.role, db().users, db().users.find(u => u.id === Store.me.email));
  const lvl = a => access()[a] || 0;
  const LEGACY = { employees: ['employees', 2], sensitive: ['sensitive', 1], attendance: ['attendance', 2], attendance_view: ['attendance', 1], leave: ['leave', 2], leave_approve: ['leave', 2], holiday: ['leave', 2],
    items: ['items', 2], item_approve: ['items', 2], payroll: ['payroll', 1], approve: ['payroll', 2], slips: ['slips', 1], reports: ['reports', 1] };
  const can = p => { if (Store.me.role === 'Admin') return true; if (p === '*') return false; if (p === 'own_slip') return Store.me.role === 'Employee'; const m = LEGACY[p]; return m ? lvl(m[0]) >= m[1] : false; };
  const mask = v => v ? String(v).replace(/.(?=.{4})/g, '•') : '';

  /* ================= UI helpers ================= */
  const ui = { lvSel: new Set(), ym: ymNow(), period: 'W1', empFilter: '', attEmp: '', slipEmp: '', slipPeriod: 'W2', report: 'breakdown', detail: null };
  let toastT;
  function toast(msg, bad) { const t = $('#toast'); t.textContent = msg; t.className = bad ? 'show bad' : 'show'; clearTimeout(toastT); toastT = setTimeout(() => t.className = '', 3500); }
  function modal(title, body, buttons) {
    return new Promise(resolve => {
      const d = $('#modal');
      d.innerHTML = `<form method="dialog"><h3>${esc(title)}</h3><div class="mbody">${body}</div><div class="mbtns">${(buttons || [['ok', 'ตกลง', 'primary']]).map(([v, l, cls]) => `<button value="${v}" class="${cls || ''}">${esc(l)}</button>`).join('')}</div></form>`;
      d.onclose = () => resolve({ value: d.returnValue, form: d.querySelector('.mbody') });
      d.showModal();
      const f = d.querySelector('input,select,textarea'); if (f) f.focus();
    });
  }
  const confirmBox = async (title, text, okLabel = 'ยืนยัน') => (await modal(title, `<p>${esc(text)}</p>`, [['cancel', 'ยกเลิก'], ['ok', okLabel, 'primary']])).value === 'ok';
  function exportBox(name, text) {
    modal(`ส่งออก ${name}`, `<p class="muted">กด "ดาวน์โหลด" หรือ "คัดลอก" แล้ววางใน Excel / Google Sheets</p><textarea id="exp-text" rows="10" readonly>${esc(text)}</textarea>`, [['close', 'ปิด'], ['copy', 'คัดลอก'], ['dl', 'ดาวน์โหลด', 'primary']]).then(r => {
      if (r.value === 'copy') navigator.clipboard.writeText(text).then(() => toast('คัดลอกแล้ว'), () => toast('คัดลอกไม่ได้ — เลือกข้อความแล้วกด Ctrl+C', true));
      if (r.value === 'dl') { try { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: name.endsWith('.json') ? 'application/json' : 'text/csv;charset=utf-8' })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); } catch (e) { toast('ดาวน์โหลดไม่ได้ในหน้านี้ — ใช้ปุ่มคัดลอก', true); } }
    });
    Store.log('ส่งออกข้อมูล', name);
  }
  // ฟอร์มทั่วไป: fields = [{k,label,type,opts,req,hint,full}]
  function formHTML(fields, v) {
    return `<div class="grid">` + fields.map(f => {
      const val = v[f.k] ?? f.def ?? '';
      const id = 'f-' + f.k;
      let input;
      if (f.type === 'select') input = `<select id="${id}" name="${f.k}">${f.opts.map(o => { const [ov, ol] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(ov)}" ${String(val) === String(ov) ? 'selected' : ''}>${esc(ol)}</option>`; }).join('')}</select>`;
      else if (f.type === 'check') input = `<label class="chk"><input type="checkbox" id="${id}" name="${f.k}" ${val === true || val === 'true' ? 'checked' : ''}> ${esc(f.text || 'ใช่')}</label>`;
      else if (f.type === 'textarea') input = `<textarea id="${id}" name="${f.k}" rows="2">${esc(val)}</textarea>`;
      else input = `<input id="${id}" name="${f.k}" type="${f.type || 'text'}" ${f.type === 'number' ? 'step="any"' : ''} value="${esc(val)}" ${f.req ? 'required' : ''} ${f.ro ? 'readonly' : ''}>`;
      return `<div class="fld ${f.full ? 'full' : ''}"><label for="${id}">${esc(f.label)}${f.req ? ' *' : ''}</label>${input}${f.hint ? `<small>${esc(f.hint)}</small>` : ''}</div>`;
    }).join('') + `</div>`;
  }
  function readForm(root, fields) {
    const o = {};
    for (const f of fields) {
      const el = root.querySelector(`[name="${f.k}"]`); if (!el) continue;
      o[f.k] = f.type === 'check' ? el.checked : f.type === 'number' ? (el.value === '' ? '' : Number(el.value)) : el.value.trim();
    }
    return o;
  }
  const empById = id => db().employees.find(e => e.id === id);
  const empName = id => { const e = empById(id); return e ? C.displayName(e) : id; };
  const empOptions = (all) => (all ? [['', 'ทุกคน']] : []).concat(db().employees.filter(e => !C.ENDED.includes(e.status)).map(e => [e.id, `${e.id} ${C.displayName(e)}`]));
  const settingsNow = () => C.settingsFor(db().settings, ui.ym + '-01');

  /* ================= การคำนวณ + งวด ================= */
  const periodRec = (ym, P) => db().periods.find(p => p.id === `${ym}-${P}`);
  const pStatus = (ym, P) => (periodRec(ym, P) || {}).status || 'draft';
  function computeMonth(ym) {
    const [y, m] = ym.split('-').map(Number);
    const w1 = periodRec(ym, 'W1');
    let lockedW1 = null;
    if (w1 && w1.status !== 'draft' && w1.snapshot) {
      lockedW1 = {};
      for (const r of w1.snapshot.rows) { const s = r.w1.earnings.find(x => x.code === 'salary_w1'); if (s) lockedW1[r.empId] = s.amount; }
    }
    return C.compute({ year: y, month: m, employees: db().employees, holidays: db().holidays, leaves: db().leaves, attendance: db().attendance, items: db().items, advances: db().advances, settings: db().settings, lockedW1 });
  }
  // แถวที่ใช้แสดง: งวดที่อนุมัติแล้วใช้ snapshot
  function periodRows(ym, P) {
    const rec = periodRec(ym, P);
    const live = computeMonth(ym);
    if (rec && rec.status !== 'draft' && rec.snapshot) {
      const diffs = rec.snapshot.rows.filter(r => { const l = live.rows.find(x => x.empId === r.empId); return !l || l[P.toLowerCase()].net !== r[P.toLowerCase()].net; })
        .map(r => ({ empId: r.empId, snap: r[P.toLowerCase()].net, live: (live.rows.find(x => x.empId === r.empId) || { [P.toLowerCase()]: { net: 0 } })[P.toLowerCase()].net }));
      return { rows: rec.snapshot.rows, paydays: rec.snapshot.paydays, snapshot: true, diffs, live };
    }
    return { rows: live.rows, paydays: live.paydays, snapshot: false, diffs: [], live };
  }
  const periodOpen = (ym, P) => pStatus(ym, P) === 'draft';

  /* ================= Views ================= */
  const VIEWS = {
    dashboard: { t: 'ภาพรวม', p: () => !can('own_slip') || can('*') },
    employees: { t: 'พนักงาน', p: () => lvl('employees') >= 1 },
    attendance: { t: 'ลงเวลา', p: () => lvl('attendance') >= 1 },
    leave: { t: 'ลาและวันหยุด', p: () => lvl('leave') >= 1 },
    payroll: { t: 'เงินเดือน W1/W2', p: () => can('payroll') },
    wages: { t: 'ประวัติเงินเดือน', p: () => lvl('employees') >= 1 },
    commission: { t: 'ค่าคอมมิชชั่น', p: () => lvl('commission') >= 1 },
    advances: { t: 'เบิกล่วงหน้า', p: () => lvl('advances') >= 1 },
    deductions: { t: 'ยอดหักรายคน', p: () => lvl('reports') >= 1 || lvl('items') >= 2 },
    slips: { t: 'สลิป', p: () => can('slips') || can('own_slip') },
    reports: { t: 'รายงาน', p: () => can('reports') },
    settings: { t: 'ตั้งค่า', p: () => lvl('settings') >= 1 },
    users: { t: 'ผู้ใช้และสิทธิ์', p: () => lvl('users') >= 1 },
    audit: { t: 'ประวัติการใช้งาน', p: () => lvl('audit') >= 1 }
  };
  function route() {
    let v = (location.hash || '').slice(1);
    const allowed = Object.keys(VIEWS).filter(k => VIEWS[k].p());
    if (!allowed.includes(v)) v = allowed[0];
    $('#nav').innerHTML = allowed.map(k => `<a href="#${k}" class="${k === v ? 'on' : ''}">${VIEWS[k].t}</a>`).join('');
    $('#who').innerHTML = isGAS ? `${esc(Store.me.email)} · ${esc(ROLES[Store.me.role] || Store.me.role)}`
      : `<label>โหมดตัวอย่าง · บทบาท <select id="role-switch">${Object.entries(ROLES).map(([k, l]) => `<option value="${k}" ${k === Store.me.role ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`;
    ui.view = v;
    $('#view').innerHTML = R[v]();
    if (AFTER[v]) AFTER[v]();
  }
  const rerender = () => route();
  const monthBar = (extra = '') => `<div class="bar"><button data-act="month" data-k="-1" aria-label="เดือนก่อน">‹</button><input type="month" id="ym" value="${ui.ym}"><button data-act="month" data-k="1" aria-label="เดือนถัดไป">›</button><strong>${esc(thMonth(ui.ym))}</strong>${extra}</div>`;

  const R = {};
  const AFTER = {};

  /* ----- Dashboard ----- */
  R.dashboard = () => {
    const comp = computeMonth(ui.ym);
    const emps = db().employees.filter(isActive);
    const attErr = db().attendance.filter(a => a.date.startsWith(ui.ym) && (a.flags || []).some(f => f !== 'sunday') && !a.resolved).length;
    const pendItems = db().items.filter(i => i.status !== 'approved' && `${i.year}-${pad(i.month)}` === ui.ym);
    const pendLeave = db().leaves.filter(l => l.status === 'pending');
    const warnRows = comp.rows.filter(r => r.warnings.length).length;
    const tot = P => comp.rows.reduce((s, r) => s + r[P].net, 0);
    const card = (label, val, sub, href) => `<a class="stat" href="#${href}"><span>${label}</span><b>${val}</b><small>${sub || ''}</small></a>`;
    return monthBar() + `<section class="hero"><div><h1>รอบจ่าย ${esc(thMonth(ui.ym))}</h1>
      <p>งวด W1 (1–15) จ่าย <b>${thDate(comp.paydays.W1)}</b> · สถานะ ${STATUS[pStatus(ui.ym, 'W1')]}<br>งวด W2 (16–สิ้นเดือน) จ่าย <b>${thDate(comp.paydays.W2)}</b> · สถานะ ${STATUS[pStatus(ui.ym, 'W2')]}</p></div>
      <div class="bigs"><div><span>W1 สุทธิรวม</span><b>${money(tot('w1'))}</b></div><div><span>W2 สุทธิรวม</span><b>${money(tot('w2'))}</b></div></div></section>
      <div class="stats">
      ${card('พนักงานที่ทำงาน', emps.length, `รายเดือน ${emps.filter(e => e.type === 'monthly').length} · รายวัน ${emps.filter(e => e.type === 'daily').length}`, 'employees')}
      ${card('ลงเวลาผิดพลาด', attErr, 'ยังไม่แก้ในเดือนนี้', 'attendance')}
      ${card('รายการรออนุมัติ', pendItems.length, `รวม ${money(pendItems.reduce((s, i) => s + (Number(i.amount) || 0), 0))} บาท`, 'payroll')}
      ${card('ใบลารออนุมัติ', pendLeave.length, '', 'leave')}
      ${card('พนักงานมีข้อเตือน', warnRows, 'ตรวจก่อนอนุมัติงวด', 'payroll')}
      </div>
      <div class="two"><section class="panel"><h2>วันเกิดเดือนนี้</h2>${celebrate('birthDate', 'อายุครบ')}</section>
      <section class="panel"><h2>ครบรอบอายุงานเดือนนี้</h2>${celebrate('startDate', 'ทำงานครบ')}</section></div>
      ${isGAS ? `<p class="muted">ข้อมูลเก็บที่ <a href="${esc(Store.dbUrl)}" target="_blank" rel="noopener">Google Sheet ฐานข้อมูล</a> ในโฟลเดอร์ <a href="${esc(Store.folderUrl)}" target="_blank" rel="noopener">Drive</a></p>`
        : `<p class="note">โหมดตัวอย่าง: ข้อมูลเป็นชื่อสมมุติและเก็บเฉพาะในเบราว์เซอร์นี้ ใช้งานจริงให้ติดตั้งบน Google Apps Script ตามคู่มือ README เพื่อเก็บข้อมูลใน Google Drive</p>`}`;
  };

  function celebrate(field, label) {
    const [y, m] = ui.ym.split('-').map(Number);
    const list = db().employees.filter(e => isActive(e) && e[field] && Number(e[field].slice(5, 7)) === m && Number(e[field].slice(0, 4)) < y)
      .sort((a, b) => a[field].slice(8).localeCompare(b[field].slice(8)));
    if (!list.length) return '<p class="muted">ไม่มีในเดือนนี้</p>';
    const td = today();
    return `<ul class="list">${list.map(e => { const d = `${y}-${e[field].slice(5)}`; return `<li class="${d === td ? 'hot' : ''}"><b>${thDate(d)}</b> · ${esc(C.displayName(e))} <span class="muted">${esc(e.dept || '')}</span> · ${label} <b>${y - Number(e[field].slice(0, 4))} ปี</b>${d === td ? ' <span class="tag ok">วันนี้</span>' : ''}</li>`; }).join('')}</ul>`;
  }

  /* ----- พนักงาน ----- */
  const EMP_FIELDS = () => {
    const s = settingsNow();
    return [
      { k: 'id', label: 'รหัสพนักงาน', req: true }, { k: 'nickname', label: 'ชื่อเล่น' },
      { k: 'firstName', label: 'ชื่อ', req: true }, { k: 'lastName', label: 'นามสกุล' },
      { k: 'gender', label: 'เพศ', type: 'select', opts: ['', 'ชาย', 'หญิง', 'ไม่ระบุ'] },
      { k: 'type', label: 'ประเภทการจ้าง', type: 'select', opts: [['monthly', 'รายเดือน'], ['daily', 'รายวัน']] },
      { k: 'dept', label: 'แผนก' },
      { k: 'group', label: 'กลุ่มเวลา (กะ)', type: 'select', opts: s.groups.map(g => [g.id, `${g.name} (${g.checkinFrom}–${g.checkinTo})`]) },
      { k: 'birthDate', label: 'วันเกิด', type: 'date' }, { k: 'startDate', label: 'วันที่เริ่มงาน', type: 'date', req: true },
      { k: 'endDate', label: 'วันที่สิ้นสุด (ลาออก/เลิกจ้าง/ครบฝึกงาน)', type: 'date' },
      { k: 'status', label: 'สถานะ', type: 'select', opts: C.STATUSES },
      { k: 'salary', label: 'ค่าแรงพื้นฐาน (fixed) ต่อเดือน', type: 'number', hint: 'ใช้คิดประกันสังคมและกองทุนสงเคราะห์ลูกจ้าง' },
      { k: 'otherIncome', label: 'เบี้ยเลี้ยง / รายรับอื่นๆ ต่อเดือน', type: 'number', hint: 'ฐาน + เบี้ยเลี้ยง ÷ 30 = ค่าแรงต่อวัน ใช้คิดวันหยุด วันลา และ OT' },
      { k: 'dailyRate', label: 'ค่าแรงต่อวัน (ใช้เมื่อไม่กรอกค่าแรงพื้นฐาน)', type: 'number' },
      { k: 'wageEffective', label: 'ค่าจ้างใหม่มีผลตั้งแต่', type: 'date', hint: 'กรอกเมื่อเปลี่ยนค่าจ้าง' },
      { k: 'wageReason', label: 'เหตุผลการเปลี่ยนค่าจ้าง' },
      { k: 'deductSundays', label: 'หักวันอาทิตย์', type: 'check', text: `หักอาทิตย์ที่เกิน ${s.freeSundaysPerMonth} วัน/เดือน` },
      { k: 'ssoEnabled', label: 'ประกันสังคม', type: 'check', text: 'หักประกันสังคม', def: true },
      { k: 'ssoProrate', label: 'ฐานประกันสังคม', type: 'select', opts: [['', 'ตามค่าตั้ง'], ['true', 'ตามวันที่ได้รับค่าจ้าง'], ['false', 'เต็มเดือน']] },
      { k: 'scanId', label: 'รหัสในเครื่องสแกน (EnNo)', hint: 'เว้นว่างได้ถ้าไม่ได้สแกนนิ้ว' },
      { k: 'phone', label: 'เบอร์ติดต่อ' },
      { k: 'payMethod', label: 'วิธีรับเงิน', type: 'select', opts: ['เงินสด', 'โอนธนาคาร'] },
      ...(lvl('sensitive') >= 2 ? [{ k: 'taxId', label: 'เลขประจำตัวผู้เสียภาษี' }, { k: 'bankAccount', label: 'เลขบัญชี' }] : []),
      { k: 'note', label: 'หมายเหตุ', type: 'textarea', full: true }
    ];
  };
  const age = d => { if (!d) return ''; const b = new Date(d), n = new Date(); let a = n.getFullYear() - b.getFullYear(); if (n < new Date(n.getFullYear(), b.getMonth(), b.getDate())) a--; return a; };
  const dailyRateOf = e => { const mb = (+e.salary || 0) + (+e.otherIncome || 0); return mb > 0 ? mb / 30 : (+e.dailyRate || 0); };
  const EMP_COLS = [
    ['id', 'รหัส', e => e.id], ['name', 'ชื่อ', e => C.displayName(e)], ['dept', 'แผนก', e => e.dept || ''], ['type', 'ประเภท', e => TYPE[e.type] || ''],
    ['age', 'อายุ', e => age(e.birthDate)], ['tenure', 'อายุงาน', e => { const d = ymdDiff(e.startDate, C.ENDED.includes(e.status) ? e.endDate : null); return d ? d.y * 12 + d.m : -1; }],
    ['wage', 'ค่าแรง', e => e.type === 'daily' ? dailyRateOf(curWage(e)) : curWage(e).salary], ['monthly', 'รายรับประจำ/เดือน', e => curWage(e).salary + curWage(e).otherIncome],
    ['status', 'สถานะ', e => e.status]
  ];
  // ค่าจ้างที่มีผลวันนี้ (จากประวัติเงินเดือน ถ้ามี)
  function curWage(e) { const w = C.wageAt(e, today()) || e; return Object.assign({}, e, { salary: +w.salary || 0, otherIncome: +w.otherIncome || 0 }); }
  const MORE_COLS = ['age', 'tenure'];
  function dupScanBanner() {
    const m = {};
    for (const e of db().employees) { const k = String(e.scanId || '').trim(); if (k && !C.ENDED.includes(e.status)) (m[k] = m[k] || []).push(e); }
    const d = Object.entries(m).filter(([, v]) => v.length > 1);
    return d.length ? `<p class="warn">รหัสเครื่องสแกนซ้ำ: ${d.map(([k, v]) => `<b>${esc(k)}</b> = ${v.map(e => esc(e.id + ' ' + C.displayName(e))).join(', ')}`).join(' · ')} — กดแก้ไขแล้วใส่เลข EnNo ที่ถูกต้อง หรือเว้นว่างถ้าไม่ได้สแกนนิ้ว</p>` : '';
  }
  R.employees = () => {
    ui.empSort = ui.empSort || { k: 'dept', dir: 1 };
    ui.empStatus = ui.empStatus || ['พนักงานประจำ', 'ทดลองงาน'];
    if (ui.empMore == null) ui.empMore = localStorage.getItem('mst-emp-more') === '1';
    const cols = EMP_COLS.filter(c => ui.empMore || !MORE_COLS.includes(c[0])), showTax = ui.empMore && can('sensitive');
    const q = ui.empFilter.toLowerCase();
    const col = EMP_COLS.find(c => c[0] === ui.empSort.k);
    const depts = [...new Set(db().employees.map(e => e.dept || ''))].filter(Boolean).sort();
    const list = db().employees.filter(e => ui.empStatus.includes(e.status) && (!ui.empType || e.type === ui.empType) && (!ui.empDept || e.dept === ui.empDept)
      && (!q || JSON.stringify([e.id, e.firstName, e.lastName, e.nickname, e.dept]).toLowerCase().includes(q)))
      .sort((a, b) => { const x = col[2](a), y = col[2](b); const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'th'); return (c || String(a.id).localeCompare(String(b.id))) * ui.empSort.dir; });
    return `<div class="bar"><input id="emp-q" type="search" placeholder="ค้นหา รหัส ชื่อ แผนก" value="${esc(ui.empFilter)}">
      <select id="emp-type" aria-label="ประเภท"><option value="">ทุกประเภท</option>${Object.entries(TYPE).map(([k, l]) => `<option value="${k}" ${ui.empType === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <select id="emp-dept" aria-label="แผนก"><option value="">ทุกแผนก</option>${depts.map(d => `<option ${ui.empDept === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select>
      ${can('employees') ? `<button class="primary" data-act="emp-edit">+ เพิ่มพนักงาน</button><button data-act="emp-import">นำเข้า CSV</button>` : ''}<button data-act="emp-export">ส่งออก CSV</button></div>
      <div class="bar chips">${C.STATUSES.map(st => `<label class="chip"><input type="checkbox" data-chg="emp-status" value="${esc(st)}" ${ui.empStatus.includes(st) ? 'checked' : ''}> ${esc(st)} <small>${db().employees.filter(e => e.status === st).length}</small></label>`).join('')}
      <label class="chip"><input type="checkbox" data-chg="emp-more" ${ui.empMore ? 'checked' : ''}> แสดงอายุ อายุงาน${can('sensitive') ? ' เลขผู้เสียภาษี' : ''}</label></div>
      ${dupScanBanner()}<p class="muted small">แสดง ${list.length} คน · กดหัวตารางเพื่อเรียง</p>
      <div class="scroll"><table class="stack"><thead><tr>${cols.map(([k, l]) => `<th class="${['wage', 'monthly', 'age', 'tenure'].includes(k) ? 'r' : ''}"><button class="th" data-act="emp-sort" data-k="${k}">${l}${ui.empSort.k === k ? (ui.empSort.dir > 0 ? ' ▲' : ' ▼') : ''}</button></th>`).join('')}${showTax ? '<th>เลขผู้เสียภาษี</th>' : ''}<th></th></tr></thead><tbody>
      ${list.map(e => `<tr><td>${esc(e.id)}</td><td>${esc(C.displayName(e))}</td><td>${esc(e.dept)}</td><td class="nw">${TYPE[e.type] || ''}</td>${ui.empMore ? `<td class="r">${age(e.birthDate)}</td><td class="r nw">${tenure(e)}</td>` : ''}
        <td class="r nw">${e.type === 'daily' ? money(dailyRateOf(curWage(e))) + '/วัน' : money(curWage(e).salary)}</td>
        <td class="r nw">${money(curWage(e).salary + curWage(e).otherIncome)}</td>
        <td><span class="tag ${isActive(e) ? 'ok' : ''}">${esc(e.status)}</span></td>${showTax ? `<td class="nw">${esc(mask(e.taxId))}</td>` : ''}
        <td class="nw">${can('employees') ? `<button data-act="emp-edit" data-id="${esc(e.id)}">แก้ไข</button>` : ''} <button data-act="emp-hist" data-id="${esc(e.id)}">ประวัติ</button>${can('employees') ? ` <button data-act="emp-del" data-id="${esc(e.id)}" aria-label="ลบ ${esc(C.displayName(e))}">ลบ</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="11">ไม่พบพนักงานตามตัวกรอง</td></tr>'}
      </tbody></table></div>`;
  };
  AFTER.employees = () => {
    $('#emp-q').addEventListener('input', e => { ui.empFilter = e.target.value; const pos = e.target.selectionStart; rerender(); const n = $('#emp-q'); n.focus(); n.setSelectionRange(pos, pos); });
    $('#emp-type').addEventListener('change', e => { ui.empType = e.target.value; rerender(); });
    $('#emp-dept').addEventListener('change', e => { ui.empDept = e.target.value; rerender(); });
  };

  async function editEmployee(id) {
    const old = id ? empById(id) : null;
    const fields = EMP_FIELDS();
    const v = old ? Object.assign({}, old, { ssoProrate: old.ssoProrate === undefined ? '' : String(old.ssoProrate) }) : { type: 'monthly', status: 'ทดลองงาน', group: 'tech', ssoEnabled: true, deductSundays: false, startDate: today(), payMethod: 'เงินสด' };
    const r = await modal(old ? `แก้ไข ${C.displayName(old)}` : 'เพิ่มพนักงาน', formHTML(fields, v), [['cancel', 'ยกเลิก'], ['ok', 'บันทึก', 'primary']]);
    if (r.value !== 'ok') return;
    const f = readForm(r.form, fields);
    if (!f.id || !f.firstName) return toast('กรอกรหัสและชื่อ', true);
    if (!old && empById(f.id)) return toast('รหัสพนักงานซ้ำ', true);
    if (old && f.id !== old.id) return toast('เปลี่ยนรหัสพนักงานไม่ได้ (ใช้อ้างอิงข้อมูลเดิม)', true);
    if (C.ENDED.includes(f.status) && !f.endDate) return toast('สถานะนี้ต้องกรอกวันที่สิ้นสุด', true);
    f.scanId = String(f.scanId || '').trim();
    const dupScan = f.scanId && !C.ENDED.includes(f.status) && db().employees.find(e => String(e.scanId || '').trim() === f.scanId && e.id !== f.id && !C.ENDED.includes(e.status));
    if (dupScan) return toast(`รหัสเครื่องสแกน ${f.scanId} ซ้ำกับ ${dupScan.id} ${C.displayName(dupScan)} — แก้เป็นเลข EnNo ที่ถูกต้อง หรือเว้นว่างถ้าไม่ได้สแกนนิ้ว`, true);
    const rec = Object.assign({}, old || {}, f);
    rec.ssoProrate = f.ssoProrate === '' ? undefined : f.ssoProrate === 'true';
    const wageChanged = !old || ['salary', 'otherIncome', 'dailyRate'].some(k => Number(old[k] || 0) !== Number(f[k] || 0));
    if (wageChanged) {
      rec.wageHistory = (old && old.wageHistory ? old.wageHistory.slice() : []);
      rec.wageHistory.push({ effectiveFrom: f.wageEffective || (old ? today() : f.startDate || today()), salary: Number(f.salary) || 0, otherIncome: Number(f.otherIncome) || 0, dailyRate: Number(f.dailyRate) || 0, reason: f.wageReason || (old ? '' : 'ค่าจ้างเริ่มต้น'), by: Store.me.email, at: new Date().toISOString() });
    }
    delete rec.wageEffective; delete rec.wageReason;
    await Store.put('employees', rec, old ? `แก้ไขพนักงาน ${rec.id}${wageChanged ? ' (เปลี่ยนค่าจ้าง)' : ''}` : `เพิ่มพนักงาน ${rec.id}`);
    toast('บันทึกแล้ว'); rerender();
  }
  function empHistory(id) {
    const e = empById(id);
    const wh = (e.wageHistory || []).slice().reverse();
    const au = db().audit.filter(a => a.entity === 'employees' && String(a.ids).split(', ').includes(id)).slice(-30).reverse();
    modal(`ประวัติ ${C.displayName(e)}`, `<p>อายุ <b>${age(e.birthDate) || '—'}</b> ปี · อายุงาน <b>${tenure(e) || '—'}</b> · เริ่มงาน ${thDate(e.startDate)}${can('sensitive') ? ` · เลขผู้เสียภาษี ${esc(mask(e.taxId) || '—')}` : ''}</p><h4>ประวัติค่าจ้าง</h4><table><tr><th>มีผล</th><th class="r">เงินเดือน</th><th class="r">รายได้อื่น</th><th class="r">รายวัน</th><th>เหตุผล</th><th>โดย</th></tr>
      ${wh.map(w => `<tr><td>${thDate(w.effectiveFrom)}</td><td class="r">${money(w.salary)}</td><td class="r">${money(w.otherIncome)}</td><td class="r">${money(w.dailyRate)}</td><td>${esc(w.reason)}</td><td>${esc(w.by)}</td></tr>`).join('') || '<tr><td colspan="6">—</td></tr>'}</table>
      <h4>การแก้ไข</h4><ul>${au.map(a => `<li>${new Date(a.at).toLocaleString('th-TH')} · ${esc(a.user)} · ${esc(a.action)}</li>`).join('') || '<li>—</li>'}</ul>`);
  }
  // ลบพนักงาน: ได้เฉพาะคนที่ยังไม่มีข้อมูลลงเวลา ใบลา รายการเงิน หรืองวดที่อนุมัติแล้ว
  function empRefs(id) {
    const d = db(), n = (arr, f) => (arr || []).filter(f).length;
    return { att: n(d.attendance, a => a.empId === id), lv: n(d.leaves, l => l.empId === id), it: n(d.items, i => i.empId === id),
      pr: n(d.periods, p => p.snapshot && (p.snapshot.rows || []).some(r => r.empId === id)) };
  }
  async function deleteEmployee(id) {
    const e = empById(id); if (!e) return;
    const r = empRefs(id), name = `${e.id} ${C.displayName(e)}`;
    if (r.att || r.lv || r.it || r.pr) {
      const c = await modal('ลบพนักงานไม่ได้', `<p><b>${esc(name)}</b> มีประวัติในระบบแล้ว: ลงเวลา ${r.att} วัน · ใบลา ${r.lv} · รายการเงินได้/หัก ${r.it} · งวดที่อนุมัติแล้ว ${r.pr}</p>
        <p>เพื่อให้สลิปและรายงานย้อนหลังถูกต้อง ให้เปลี่ยนสถานะเป็น "ลาออก" หรือ "เลิกจ้าง" พร้อมวันที่สิ้นสุดแทน ชื่อจะหายจากรายการปกติ (ติ๊กตัวกรองสถานะเพื่อดูได้)</p>`, [['cancel', 'ปิด'], ['edit', 'เปลี่ยนสถานะ', 'primary']]);
      if (c.value === 'edit') editEmployee(id);
      return;
    }
    if (!await confirmBox('ลบพนักงาน', `ลบ ${name} ออกจากระบบถาวร? (ยังไม่มีข้อมูลลงเวลา ใบลา หรือเงินเดือน) การลบจะบันทึกไว้ในประวัติการใช้งาน`)) return;
    await Store.remove('employees', id, `ลบพนักงาน ${name}`);
    toast('ลบแล้ว'); rerender();
  }

  // นำเข้าพนักงานจาก CSV (หัวคอลัมน์แบบชีต "ข้อมูลพนักงาน" เดิม)
  async function importEmployees() {
    const r = await modal('นำเข้าพนักงานจาก CSV', `<p class="muted">ใช้หัวคอลัมน์แบบชีต "ข้อมูลพนักงาน" เดิม: รหัสพนักงาน, ชื่อ, นามสกุล, ชื่อเล่น, เพศ, ประเภท, แผนก, วันเกิด, วันที่เริ่มงาน, ฐานเงินเดือน*, รายได้อื่นๆ, สถานะ, เลขผู้เสียภาษี, เบอร์ติดต่อ (ไฟล์ → ดาวน์โหลด → CSV)</p><input type="file" id="emp-file" accept=".csv,text/csv">`, [['cancel', 'ยกเลิก'], ['ok', 'นำเข้า', 'primary']]);
    if (r.value !== 'ok') return;
    const file = r.form.querySelector('#emp-file').files[0]; if (!file) return;
    const rows = C.parseCSV(await file.text());
    const H = rows[0].map(h => h.trim());
    const col = (...names) => H.findIndex(h => names.includes(h));
    const ix = { id: col('รหัสพนักงาน'), fn: col('ชื่อ'), ln: col('นามสกุล'), nn: col('ชื่อเล่น'), g: col('เพศ'), t: col('ประเภท'), d: col('แผนก'), b: col('วันเกิด'), s: col('วันที่เริ่มงาน'), sal: col('ฐานเงินเดือน*', 'ฐานเงินเดือน'), oth: col('รายได้อื่นๆ'), st: col('สถานะ'), tax: col('เลขผู้เสียภาษี'), ph: col('เบอร์ติดต่อ'), scan: col('รหัสเครื่องสแกน', 'EnNo', 'รหัสในเครื่องสแกน (EnNo)') };
    if (ix.id < 0) return toast('ไม่พบคอลัมน์ "รหัสพนักงาน"', true);
    const dt = v => { if (!v) return ''; const n = C.normDateTime(v + ' 00:00'); return n ? n.slice(0, 10) : (/^\d{5}$/.test(v) ? serial(v) : ''); };
    const serial = v => { const d = new Date(Date.UTC(1899, 11, 30) + Number(v) * 864e5); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
    const recs = [];
    for (const row of rows.slice(1)) {
      const g = i => i >= 0 ? (row[i] || '').trim() : '';
      if (!g(ix.id)) continue;
      const daily = g(ix.t) === 'รายวัน';
      const sal = Number(g(ix.sal).replace(/,/g, '')) || 0;
      const old = empById(g(ix.id)) || {};
      const startDate = dt(g(ix.s)) || old.startDate || '2020-01-01';
      recs.push(Object.assign({}, old, {
        id: g(ix.id), firstName: g(ix.fn), lastName: g(ix.ln), nickname: g(ix.nn), gender: g(ix.g), type: daily ? 'daily' : 'monthly', dept: g(ix.d),
        birthDate: dt(g(ix.b)), startDate, salary: sal, dailyRate: 0, otherIncome: Number(g(ix.oth).replace(/,/g, '')) || 0,
        status: /inactive|ลาออก|สิ้นสุด/i.test(g(ix.st)) ? 'ลาออก' : C.STATUSES.includes(g(ix.st)) ? g(ix.st) : 'พนักงานประจำ', taxId: g(ix.tax) || old.taxId, phone: g(ix.ph) || old.phone,
        group: old.group || 'tech', ssoEnabled: old.ssoEnabled !== false, deductSundays: !!old.deductSundays, scanId: g(ix.scan) || old.scanId || '', payMethod: old.payMethod || 'เงินสด'
      }));
    }
    if (!await confirmBox('ยืนยันนำเข้า', `พบ ${recs.length} คน (อัปเดตคนเดิม ${recs.filter(r => empById(r.id)).length} คน) ตรวจ "กลุ่มเวลา", "หักวันอาทิตย์" และ "รหัสเครื่องสแกน" หลังนำเข้า`)) return;
    await Store.put('employees', recs, `นำเข้าพนักงาน ${recs.length} คน`);
    toast('นำเข้าแล้ว'); rerender();
  }
  function exportEmployees() {
    const sens = can('sensitive');
    const H = ['รหัสพนักงาน', 'ชื่อ', 'นามสกุล', 'ชื่อเล่น', 'เพศ', 'ประเภท', 'แผนก', 'กลุ่มเวลา', 'วันเกิด', 'อายุ', 'วันที่เริ่มงาน', 'ฐานเงินเดือน', 'รายได้อื่นๆ', 'ค่าแรงรายวัน', 'รายรับประจำต่อเดือน', 'หักวันอาทิตย์', 'รหัสเครื่องสแกน', 'สถานะ', 'วิธีรับเงิน', ...(sens ? ['เลขผู้เสียภาษี', 'เลขบัญชี'] : []), 'เบอร์ติดต่อ'];
    exportBox('employees.csv', C.toCSV([H, ...db().employees.map(e => [e.id, e.firstName, e.lastName, e.nickname, e.gender, TYPE[e.type], e.dept, e.group, e.birthDate, age(e.birthDate), e.startDate, e.salary, e.otherIncome, e.dailyRate, (+e.salary || 0) + (+e.otherIncome || 0), e.deductSundays ? 'ใช่' : '', e.scanId, e.status, e.payMethod, ...(sens ? [e.taxId, e.bankAccount] : []), e.phone])]));
  }

  /* ----- ลงเวลา ----- */
  R.attendance = () => {
    ui.attSort = ui.attSort || { k: 'date', dir: 1 };
    const isErr = a => (a.flags || []).some(f => f !== 'sunday') && !a.resolved;
    const grpOf = a => settingsNow().groups.find(g => g.id === (empById(a.empId) || {}).group) || {};
    const FLT = { '': 'ทุกสถานะ', err: 'ผิดพลาด', late: 'มาสาย', ot: 'มี OT', leave: 'ลาจากเวลาสแกน', lunch: 'พักเกิน', sunday: 'วันอาทิตย์' };
    const fltFn = { err: isErr, late: a => a.lateMin > 0, ot: a => (a.otApproved ?? a.otSuggested) > 0, leave: a => !!a.autoLeave, lunch: a => a.lunchMin > (grpOf(a).lunchMin || 45), sunday: a => C.dow(a.date) === 0 };
    const monthAtt = db().attendance.filter(a => a.date.startsWith(ui.ym));
    const depts = [...new Set(db().employees.map(e => e.dept || ''))].filter(Boolean).sort();
    const ATT_COLS = [['date', 'วันที่', a => a.date + a.empId], ['emp', 'พนักงาน', a => empName(a.empId)], ['dept', 'แผนก', a => (empById(a.empId) || {}).dept || ''], ['in', 'เข้า', a => a.in || ''], ['breakOut', 'พัก', a => a.breakOut || ''],
      ['breakIn', 'เข้าหลังพัก', a => a.breakIn || ''], ['out', 'ออก', a => a.out || ''], ['lunch', 'พัก (นาที)', a => a.lunchMin ?? -1], ['late', 'สาย (นาที)', a => a.lateMin || 0], ['ot', 'OT อนุมัติ (ชม.)', a => +(a.otApproved ?? 0)], ['st', 'สถานะ / หมายเหตุ', a => (isErr(a) ? 2 : 0) + (a.autoLeave ? 1 : 0)]];
    const sc = ATT_COLS.find(c => c[0] === ui.attSort.k) || ATT_COLS[0];
    const att = monthAtt.filter(a => (!ui.attEmp || a.empId === ui.attEmp) && (!ui.attDept || (empById(a.empId) || {}).dept === ui.attDept) && (!ui.attFlt || fltFn[ui.attFlt](a)) && (!ui.attDay || a.date === ui.attDay))
      .sort((a, b) => { const x = sc[2](a), y = sc[2](b); const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'th'); return (c || (a.date + a.empId).localeCompare(b.date + b.empId)) * ui.attSort.dir; });
    const errs = monthAtt.filter(isErr);
    const edit = can('attendance');
    return monthBar(`<select id="att-emp">${empOptions(true).map(([v, l]) => `<option value="${esc(v)}" ${v === ui.attEmp ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`) +
      (edit ? `<section class="panel"><h2>นำเข้าข้อมูลสแกนลายนิ้วมือ</h2>
      <p class="muted">รองรับไฟล์ GLG_xxx.TXT จากเครื่องสแกน (คอลัมน์ EnNo + DateTime) และ CSV / XLSX ระบบจับคู่รหัสกับ "รหัสในเครื่องสแกน" ของพนักงาน ตัดแถวซ้ำ และไม่ทับข้อมูลวันที่นำเข้าแล้ว</p>
      <div class="bar"><input type="file" id="scan-file" accept=".txt,.csv,.tsv,.xlsx,.xls,text/csv,text/plain"><button data-act="att-add">+ ลงเวลาเอง</button>
      <button data-act="att-ot-all">อนุมัติ OT ตามเครื่องแนะนำ (ที่ยังไม่ตรวจ)</button>${can('*') ? '<button data-act="att-clear-all">ล้างข้อมูลลงเวลา…</button>' : ''}</div><div id="scan-preview"></div></section>` : '') +
      `<h2>รายการลงเวลา ${errs.length ? `<span class="tag bad">ผิดพลาด ${errs.length}</span>` : ''}</h2>
      <div class="bar"><select id="att-dept" aria-label="แผนก"><option value="">ทุกแผนก</option>${depts.map(d => `<option ${ui.attDept === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select>
      <select id="att-flt" aria-label="สถานะ">${Object.entries(FLT).map(([k, l]) => `<option value="${k}" ${(ui.attFlt || '') === k ? 'selected' : ''}>${l}${k ? ` (${monthAtt.filter(fltFn[k]).length})` : ''}</option>`).join('')}</select>
      <input type="date" id="att-day" aria-label="วันที่" value="${esc(ui.attDay || '')}" min="${ui.ym}-01" max="${ui.ym}-31">${ui.attDept || ui.attFlt || ui.attDay || ui.attEmp ? '<button data-act="att-clear">ล้างตัวกรอง</button>' : ''}
      <span class="muted small">แสดง ${att.length} จาก ${monthAtt.length} รายการ · กดหัวตารางเพื่อเรียง</span></div>
      <p class="muted small">สแกน 4 ครั้ง จับตามช่วงเวลา: เข้า (ก่อน ${esc(settingsNow().attendance.lunchFrom || '11:30')}) · พัก (${esc(settingsNow().attendance.lunchFrom || '11:30')}–${esc(settingsNow().attendance.lunchTo || '14:00')}) · เข้าหลังพัก · ออก (ตั้งแต่ ${esc(settingsNow().attendance.outFrom || '16:30')}) · สแกนซ้ำหลายครั้งใช้เวลาที่ใกล้เวลาหลักที่สุด (กดซ้ำติดกันใช้ครั้งแรก) · สายนับหลังเวลาเช็กอินสุดท้ายของกลุ่ม · ออกหลังเวลาเลิกงาน = OT อนุมัติอัตโนมัติ (แก้ได้)</p>
      <div class="scroll"><table class="stack"><thead><tr>${ATT_COLS.map(([k, l]) => `<th class="${['lunch', 'late', 'ot'].includes(k) ? 'r' : ''}"><button class="th" data-act="att-sort" data-k="${k}">${l}${ui.attSort.k === k ? (ui.attSort.dir > 0 ? ' ▲' : ' ▼') : ''}</button></th>`).join('')}<th></th></tr></thead><tbody>
      ${att.map(a => { const bad = (a.flags || []).filter(f => f !== 'sunday'); const grp = (settingsNow().groups.find(g => g.id === (empById(a.empId) || {}).group) || {}); return `<tr class="${bad.length && !a.resolved ? 'warn' : ''}"><td>${thDate(a.date)}${C.dow(a.date) === 0 ? ' <span class="tag">อา.</span>' : ''}</td><td>${esc(empName(a.empId))}</td><td>${esc((empById(a.empId) || {}).dept || '')}</td>
      <td>${esc(a.in || '—')}</td><td>${esc(a.breakOut || '—')}</td><td>${esc(a.breakIn || '—')}</td><td>${esc(a.out || '—')}</td>
      <td class="r ${a.lunchMin > (grp.lunchMin || 45) ? 'hot' : ''}">${a.lunchMin ?? ''}</td><td class="r ${a.lateMin ? 'hot' : ''}">${a.lateMin || ''}</td>
      <td class="r">${edit ? `<input class="num" type="number" step="0.5" min="0" data-chg="att-ot" data-id="${esc(a.id)}" value="${a.otApproved ?? ''}" placeholder="${a.otSuggested || 0}" aria-label="OT อนุมัติ">` : (a.otApproved ?? '')}</td>
      <td>${bad.map(f => `<span class="tag bad">${{ missing_out: 'ไม่มีเวลาออก', missing_in: 'ไม่มีเวลาเข้า', odd_punches: a.breakOut ? 'ไม่มีเข้าหลังพัก' : 'ไม่มีเวลาพัก' }[f] || esc(f)}</span>`).join('')}${a.autoLeave ? `<span class="tag ${a.autoLeave.needsCheck ? 'bad' : ''}">ลา ${num(a.autoLeave.days)} วัน</span>` : ''}${a.resolved ? '<span class="tag ok">แก้แล้ว</span>' : ''}${a.source === 'manual' ? '<span class="tag">กรอกเอง</span>' : ''}
        <div class="small muted">${esc([...(a.notes || []), a.autoLeave ? a.autoLeave.reason : ''].filter(Boolean).join(' · '))}</div></td>
      <td>${edit ? `<button data-act="att-edit" data-id="${esc(a.id)}">แก้ไข</button>` : ''}</td></tr>`; }).join('') || '<tr><td colspan="12">ไม่มีข้อมูลตามตัวกรอง</td></tr>'}
      </tbody></table></div>`;
  };
  AFTER.attendance = () => {
    $('#att-emp').addEventListener('change', e => { ui.attEmp = e.target.value; rerender(); });
    for (const [sel, k] of [['#att-dept', 'attDept'], ['#att-flt', 'attFlt'], ['#att-day', 'attDay']]) { const el = $(sel); if (el) el.addEventListener('change', e => { ui[k] = e.target.value; rerender(); }); }
    const f = $('#scan-file'); if (f) f.addEventListener('change', () => f.files[0] && readScanFile(f.files[0]));
  };
  // ล้างข้อมูลลงเวลา (Admin) — เวอร์ชัน Apps Script สำรองชีตไว้ก่อนเสมอ
  async function clearAttendance() {
    const all = db().attendance, month = all.filter(a => a.date.startsWith(ui.ym));
    const scanLv = ym => db().leaves.filter(l => l.source === 'scan' && (!ym || String(l.date).startsWith(ym)));
    const r = await modal('ล้างข้อมูลลงเวลา', `<p>เลือกขอบเขตที่จะลบ:</p>
      <p><label class="opt"><input type="radio" name="scope" value="month" checked> เฉพาะ ${esc(thMonth(ui.ym))} (${month.length} รายการ)</label>
      <label class="opt"><input type="radio" name="scope" value="all"> ทั้งหมดทุกเดือน (${all.length} รายการ)</label></p>
      <p><label class="opt"><input type="checkbox" id="clr-lv" checked> ลบใบลาที่ระบบสร้างจากเวลาสแกนด้วย (เดือนนี้ ${scanLv(ui.ym).length} · ทั้งหมด ${scanLv('').length})</label></p>
      <p class="warn">${isGAS ? 'ระบบจะสำรองชีต attendance (และ leaves) ไว้ในไฟล์ฐานข้อมูลก่อนลบ ' : ''}งวดที่อนุมัติหรือล็อกแล้วยังเก็บยอดเดิมไว้ ไม่เปลี่ยน · พิมพ์ <b>ลบ</b> เพื่อยืนยัน</p>
      <input id="clr-ok" autocomplete="off" aria-label="พิมพ์ ลบ เพื่อยืนยัน">`, [['cancel', 'ยกเลิก'], ['ok', 'ล้างข้อมูล', 'primary']]);
    if (r.value !== 'ok') return;
    if (r.form.querySelector('#clr-ok').value.trim() !== 'ลบ') return toast('ยังไม่ได้ยืนยัน (พิมพ์คำว่า ลบ)', true);
    const ym = r.form.querySelector('input[name=scope]:checked').value === 'month' ? ui.ym : '';
    const withLv = r.form.querySelector('#clr-lv').checked;
    const inScope = x => !ym || String(x.date).startsWith(ym);
    const nAtt = all.filter(inScope).length, nLv = withLv ? scanLv(ym).length : 0;
    const aud = { id: uid(), at: new Date().toISOString(), user: Store.me.email, action: `ล้างข้อมูลลงเวลา ${ym ? thMonth(ym) : 'ทั้งหมด'} ${nAtt} รายการ${withLv ? ` + ใบลาจากสแกน ${nLv}` : ''}`, entity: 'attendance', ids: ym || 'all', count: nAtt + nLv };
    let backup = '';
    if (isGAS) { const res = await gas('apiClearAttendance', { ym, scanLeaves: withLv }, aud); backup = res.backup; }
    Store.db.attendance = Store.db.attendance.filter(x => !inScope(x));
    if (withLv) Store.db.leaves = Store.db.leaves.filter(l => !(l.source === 'scan' && inScope(l)));
    Store.db.audit.push(aud); Store.save();
    toast(`ลบลงเวลา ${nAtt} รายการ${withLv ? ` · ใบลาจากสแกน ${nLv}` : ''}${backup ? ` · สำรองที่ชีต ${backup}` : ''}`); rerender();
  }
  let scanState = null;
  async function readScanFile(file) {
    let rows;
    if (/\.xlsx?$/i.test(file.name)) {
      if (!window.XLSX) return toast('อ่าน XLSX ไม่ได้ (โหลดไลบรารีไม่สำเร็จ) — บันทึกเป็น CSV แล้วลองใหม่', true);
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: false, raw: false });
      rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' });
    } else rows = C.parseCSV(await file.text());
    if (rows.length < 2) return toast('ไฟล์ว่าง', true);
    const H = rows[0].map(h => String(h).trim());
    const guess = (...n) => { for (const x of n) { const i = H.findIndex(h => h.toLowerCase() === x.toLowerCase()); if (i >= 0) return i; } return -1; };
    scanState = { file, rows, H, map: { id: guess('EnNo', 'AC-No.', 'UserID', 'รหัส', 'ID'), dt: guess('DateTime', 'Date/Time', 'Time', 'วันเวลา'), date: -1, time: -1 } };
    renderScanMap();
  }
  function renderScanMap() {
    const { H, map, rows } = scanState;
    const sel = (k, label) => `<div class="fld"><label for="map-${k}">${label}</label><select id="map-${k}" data-chg="scan-map" data-k="${k}"><option value="-1">—</option>${H.map((h, i) => `<option value="${i}" ${map[k] === i ? 'selected' : ''}>${esc(h || 'คอลัมน์ ' + (i + 1))}</option>`).join('')}</select></div>`;
    const punches = [];
    const bad = [];
    rows.slice(1).forEach((r, i) => {
      const id = map.id >= 0 ? String(r[map.id] ?? '').trim() : '';
      const dt = map.dt >= 0 ? C.normDateTime(r[map.dt]) : C.normDateTime(r[map.date], r[map.time]);
      if (!id || !dt) { bad.push(i + 2); return; }
      punches.push({ row: i + 2, scanId: id, dateTime: dt });
    });
    const res = C.buildAttendance(punches, db().employees, db().settings, db().attendance);
    const autoLv = res.records.filter(r => r.autoLeave && !r.duplicateOfExisting);
    scanState.res = res;
    const fresh = res.records.filter(r => !r.duplicateOfExisting);
    const unknown = [...new Set(res.errors.filter(e => e.type === 'unknown_id').map(e => e.scanId))];
    const months = [...new Set(res.records.map(r => r.date.slice(0, 7)))];
    $('#scan-preview').innerHTML = `<div class="grid">${sel('id', 'คอลัมน์รหัส (EnNo)')}${sel('dt', 'คอลัมน์วันเวลา')}${sel('date', 'หรือ คอลัมน์วันที่')}${sel('time', 'และ คอลัมน์เวลา')}</div>
      <div class="stats"><div class="stat"><span>แถวในไฟล์</span><b>${rows.length - 1}</b><small>อ่านไม่ได้ ${bad.length} แถว${bad.length ? ' (เช่น ' + bad.slice(0, 5).join(', ') + ')' : ''}</small></div>
      <div class="stat"><span>วัน-คน ใหม่</span><b>${fresh.length}</b><small>เดือน ${months.map(esc).join(', ')}</small></div>
      <div class="stat"><span>มีอยู่แล้ว (ข้าม)</span><b>${res.records.length - fresh.length}</b><small>แถวซ้ำในไฟล์ ${res.dupRows}</small></div>
      <div class="stat"><span>ลาจากเวลาสแกน</span><b>${autoLv.length}</b><small>รอเทียบใบลา ${autoLv.filter(r => r.autoLeave.needsCheck).length}</small></div>
      <div class="stat"><span>รหัสไม่รู้จัก</span><b>${unknown.length}</b><small>${unknown.slice(0, 12).map(esc).join(', ')}</small></div></div>
      ${res.errors.filter(e => e.type !== 'unknown_id').length ? `<details><summary>รายการต้องตรวจ ${res.errors.filter(e => e.type !== 'unknown_id').length} รายการ</summary><ul>${res.errors.filter(e => e.type !== 'unknown_id').slice(0, 200).map(e => `<li>${thDate(e.date)} · ${esc(empName(e.empId))} · ${esc(e.msg)}</li>`).join('')}</ul></details>` : ''}
      <div class="bar"><label class="chk"><input type="checkbox" id="scan-overwrite"> เขียนทับวันที่มีอยู่แล้ว (ยกเว้นที่แก้ด้วยมือ)</label><button class="primary" data-act="scan-confirm" ${res.records.length ? '' : 'disabled'}>ยืนยันนำเข้า</button><button data-act="scan-cancel">ยกเลิก</button></div>`;
  }
  async function confirmScan() {
    const over = $('#scan-overwrite').checked;
    const recs = scanState.res.records.filter(r => {
      if (!r.duplicateOfExisting) return true;
      if (!over) return false;
      const ex = db().attendance.find(a => a.id === r.id);
      return ex && ex.source !== 'manual' && !ex.resolved;
    }).map(r => { const o = Object.assign({}, r); delete o.duplicateOfExisting; o.importedFrom = scanState.file.name; return o; });
    const lockedMonths = [...new Set(recs.map(r => r.date.slice(0, 7)))].filter(ym => !periodOpen(ym, 'W2'));
    if (lockedMonths.length && !await confirmBox('งวดอนุมัติแล้ว', `เดือน ${lockedMonths.join(', ')} อนุมัติแล้ว ข้อมูลใหม่จะไม่เปลี่ยนสลิปที่อนุมัติ (ต้องทำรายการปรับปรุง) ดำเนินการต่อ?`)) return;
    await Store.put('attendance', recs, `นำเข้าลงเวลา ${recs.length} วัน-คน จาก ${scanState.file.name}`);
    // ลาครึ่งวัน/เต็มวันจากเวลาสแกน → สร้างใบลา (ออกก่อนเวลา = อนุมัติ, เข้าสาย = รอเทียบใบลา)
    const lv = [];
    for (const r of recs.filter(x => x.autoLeave)) {
      const ex = db().leaves.find(l => l.empId === r.empId && l.date === r.date && l.status !== 'rejected');
      if (ex) continue;
      lv.push({ id: uid(), empId: r.empId, date: r.date, type: C.settingsFor(db().settings, r.date).attendance.autoLeaveType, days: r.autoLeave.days, status: r.autoLeave.needsCheck ? 'pending' : 'approved', source: 'scan', note: r.autoLeave.reason, approvedBy: r.autoLeave.needsCheck ? '' : 'ระบบ (จากเวลาสแกน)' });
    }
    if (lv.length) await Store.put('leaves', lv, `สร้างใบลาจากเวลาสแกน ${lv.length} รายการ`);
    if (isGAS && scanState.file.size < 5e6 && !/\.xlsx?$/i.test(scanState.file.name)) gas('apiArchive', scanState.file.name, await scanState.file.text()).catch(() => { });
    toast(`นำเข้า ${recs.length} วัน-คน${lv.length ? ` · สร้างใบลา ${lv.length} รายการ` : ''}`); scanState = null; rerender();
  }
  async function editAttendance(id) {
    const a = id ? db().attendance.find(x => x.id === id) : null;
    const fields = [
      ...(a ? [] : [{ k: 'empId', label: 'พนักงาน', type: 'select', opts: empOptions() }, { k: 'date', label: 'วันที่', type: 'date', req: true }]),
      { k: 'in', label: 'เข้า', type: 'time' }, { k: 'breakOut', label: 'พัก', type: 'time' }, { k: 'breakIn', label: 'เข้าหลังพัก', type: 'time' }, { k: 'out', label: 'ออก', type: 'time' },
      { k: 'lateMin', label: 'สาย (นาที)', type: 'number' }, { k: 'otApproved', label: 'OT อนุมัติ (ชม.)', type: 'number' },
      { k: 'dayFraction', label: 'นับเป็นวันทำงาน (รายวัน)', type: 'select', opts: [['1', 'เต็มวัน'], ['0.5', 'ครึ่งวัน'], ['0', 'ไม่นับ']] },
      { k: 'resolved', label: 'ตรวจแล้ว', type: 'check', text: 'แก้ไข/ยืนยันข้อผิดพลาดแล้ว' },
      { k: 'editReason', label: 'เหตุผลการแก้ไข', req: true, full: true }
    ];
    const r = await modal(a ? `แก้ลงเวลา ${empName(a.empId)} ${thDate(a.date)}` : 'ลงเวลาเอง', formHTML(fields, a ? Object.assign({ dayFraction: String(a.dayFraction ?? 1) }, a, { editReason: '' }) : { dayFraction: '1', date: today() }), [['cancel', 'ยกเลิก'], ['ok', 'บันทึก', 'primary']]);
    if (r.value !== 'ok') return;
    const f = readForm(r.form, fields);
    if (!f.editReason) return toast('กรอกเหตุผลการแก้ไข', true);
    const rec = Object.assign({}, a || { id: `${f.empId}|${f.date}`, empId: f.empId, date: f.date, source: 'manual', flags: [], punches: [] }, {
      in: f.in, out: f.out, breakOut: f.breakOut, breakIn: f.breakIn, lunchMin: f.breakOut && f.breakIn ? (+f.breakIn.slice(0, 2) * 60 + +f.breakIn.slice(3)) - (+f.breakOut.slice(0, 2) * 60 + +f.breakOut.slice(3)) : undefined, lateMin: Number(f.lateMin) || 0, otApproved: f.otApproved === '' ? null : Number(f.otApproved), dayFraction: Number(f.dayFraction), resolved: f.resolved
    });
    if (!a && db().attendance.some(x => x.id === rec.id)) return toast('มีข้อมูลวันนี้อยู่แล้ว ใช้ปุ่มแก้ไข', true);
    rec.edits = (rec.edits || []).concat([{ at: new Date().toISOString(), by: Store.me.email, reason: f.editReason }]);
    await Store.put('attendance', rec, `${a ? 'แก้' : 'เพิ่ม'}ลงเวลา ${rec.id}: ${f.editReason}`);
    toast('บันทึกแล้ว'); rerender();
  }

  /* ----- ลาและวันหยุด ----- */
  R.leave = () => {
    const [y, m] = ui.ym.split('-').map(Number);
    const dim = C.daysInMonth(y, m);
    const first = new Date(y, m - 1, 1).getDay();
    const hol = new Map(db().holidays.map(h => [h.date, h]));
    const lv = db().leaves.filter(l => l.date.startsWith(ui.ym));
    const cells = [];
    for (let i = 0; i < first; i++) cells.push('<div class="cal-e"></div>');
    for (let d = 1; d <= dim; d++) {
      const ds = C.ymd(y, m, d), h = hol.get(ds), sun = C.dow(ds) === 0, n = lv.filter(l => l.date === ds && l.status !== 'rejected').length;
      cells.push(`<button class="cal ${sun ? 'sun' : ''} ${h ? 'hol' : ''}" data-act="${can('holiday') && !sun ? 'hol-edit' : ''}" data-date="${ds}"><b>${d}</b>${h ? `<small>${esc(h.name)}<br>${h.deductMonthly ? 'หักรายเดือน' : ''}${h.deductMonthly && h.deductDaily ? ' · ' : ''}${h.deductDaily ? 'หักรายวัน' : (h.deductMonthly ? '' : 'ไม่หัก')}</small>` : sun ? '<small>วันหยุดร้าน</small>' : ''}${n ? `<i>ลา ${n}</i>` : ''}</button>`);
    }
    const yr = ui.ym.slice(0, 4);
    return monthBar() + `<div class="two"><section class="panel"><h2>ปฏิทินร้าน</h2><p class="muted">กดวันที่เพื่อตั้งวันหยุดร้าน/ประเพณี และเลือก "หัก/ไม่หัก" แยกรายวัน/รายเดือน (อาทิตย์เป็นวันหยุดร้านอยู่แล้ว)</p>
      <div class="calgrid">${['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'].map(d => `<div class="cal-h">${d}</div>`).join('')}${cells.join('')}</div>
      </section><section class="panel"><h2>วันหยุดปี ${+yr + 543}</h2><ul class="list">${db().holidays.filter(h => h.date.startsWith(yr)).sort((a, b) => a.date.localeCompare(b.date)).map(h => `<li>${thDate(h.date)} · ${esc(h.name)} <span class="tag">${esc(h.kind)}</span> <small class="muted">รายวัน: ${h.deductDaily ? 'หัก' : 'ไม่หัก (จ่าย)'} · รายเดือน: ${h.deductMonthly ? 'หัก' : 'ไม่หัก'} · ${esc(h.reason || '')} · ${esc(h.updatedBy || '')}</small></li>`).join('') || '<li>—</li>'}</ul></section>
      </div>
      <section class="panel"><h2>ใบลา</h2>
      <div class="bar"><select id="lv-emp" aria-label="พนักงาน">${empOptions(true).map(([v, l]) => `<option value="${esc(v)}" ${v === (ui.lvEmp || '') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
        <select id="lv-range" aria-label="ช่วง"><option value="month" ${ui.lvRange !== 'year' ? 'selected' : ''}>${esc(thMonth(ui.ym))}</option><option value="year" ${ui.lvRange === 'year' ? 'selected' : ''}>ทั้งปี ${+yr + 543}</option></select>
        ${can('leave') ? '<button class="primary" data-act="leave-add">+ บันทึกการลา</button>' : ''}</div>
      ${can('leave') || can('leave_approve') ? `<div class="bar bulk"><b id="lv-count">เลือก ${ui.lvSel.size} รายการ</b>
        ${can('leave_approve') ? '<button data-act="lv-bulk" data-op="approve">อนุมัติ</button><button data-act="lv-bulk" data-op="reject">ไม่อนุมัติ</button>' : ''}
        ${can('leave') ? `<select id="lv-type" aria-label="เปลี่ยนประเภท"><option value="">เปลี่ยนประเภทเป็น…</option>${settingsNow().leaveTypes.map(t => `<option>${esc(t.name)}</option>`).join('')}</select>
        <select id="lv-days" aria-label="เปลี่ยนจำนวนวัน"><option value="">เปลี่ยนจำนวนวันเป็น…</option><option value="1">เต็มวัน</option><option value="0.5">ครึ่งวัน</option></select>
        <button data-act="lv-bulk" data-op="edit">บันทึกการเปลี่ยน</button><button data-act="lv-bulk" data-op="delete">ลบที่เลือก</button>` : ''}</div>` : ''}
      <div class="scroll"><table class="stack"><thead><tr><th><input type="checkbox" data-chg="lv-all" aria-label="เลือกทั้งหมด"></th><th>วันที่</th><th>พนักงาน</th><th>ประเภท</th><th class="r">วัน</th><th>หมายเหตุ</th><th>สถานะ</th><th></th></tr></thead><tbody>
      ${leaveList().map(l => `<tr><td><input type="checkbox" data-chg="lv-sel" value="${esc(l.id)}" ${ui.lvSel.has(l.id) ? 'checked' : ''} aria-label="เลือก"></td><td>${thDate(l.date)}</td><td>${esc(empName(l.empId))}</td><td>${esc(l.type)}</td><td class="r">${num(l.days)}</td><td>${esc(l.note)}${l.source === 'scan' ? ' <span class="tag">จากสแกน</span>' : ''}${l.attachment ? ` <a href="${esc(l.attachment)}" target="_blank" rel="noopener">เอกสาร</a>` : ''}</td>
        <td><span class="tag ${l.status === 'approved' ? 'ok' : l.status === 'rejected' ? 'bad' : ''}">${{ approved: 'อนุมัติ', pending: 'รออนุมัติ', rejected: 'ไม่อนุมัติ' }[l.status]}</span></td>
        <td>${l.status === 'pending' && can('leave_approve') ? `<button data-act="leave-ok" data-id="${esc(l.id)}">อนุมัติ</button><button data-act="leave-no" data-id="${esc(l.id)}">ไม่อนุมัติ</button>` : ''}${can('leave') ? `<button data-act="leave-del" data-id="${esc(l.id)}">ลบ</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="8">ไม่มีใบลา</td></tr>'}
      </tbody></table></div></section>`;
  };
  const leaveList = () => db().leaves.filter(l => l.date.startsWith(ui.lvRange === 'year' ? ui.ym.slice(0, 4) : ui.ym) && (!ui.lvEmp || l.empId === ui.lvEmp)).sort((a, b) => (a.date + a.empId).localeCompare(b.date + b.empId));
  AFTER.leave = () => {
    $('#lv-emp').addEventListener('change', e => { ui.lvEmp = e.target.value; ui.lvSel.clear(); rerender(); });
    $('#lv-range').addEventListener('change', e => { ui.lvRange = e.target.value; ui.lvSel.clear(); rerender(); });
  };
  async function bulkLeave(op) {
    const ids = [...ui.lvSel].filter(id => db().leaves.some(l => l.id === id));
    if (!ids.length) return toast('ยังไม่ได้เลือกใบลา', true);
    const list = db().leaves.filter(l => ids.includes(l.id));
    const locked = [...new Set(list.map(l => l.date.slice(0, 7)))].filter(ym => !periodOpen(ym, 'W1') || !periodOpen(ym, 'W2'));
    const lockNote = locked.length ? ` (เดือน ${locked.join(', ')} อนุมัติงวดแล้ว: สลิปเดิมไม่เปลี่ยน ใช้ "สร้างรายการปรับปรุง" ในหน้าเงินเดือน)` : '';
    if (op === 'delete') {
      if (!await confirmBox('ลบใบลา', `ลบ ${ids.length} รายการ${lockNote}`, 'ลบ')) return;
      await Store.remove('leaves', ids, `ลบใบลา ${ids.length} รายการ (แก้ย้อนหลังแบบกลุ่ม)`);
    } else {
      const patch = op === 'approve' ? { status: 'approved', approvedBy: Store.me.email } : op === 'reject' ? { status: 'rejected', approvedBy: Store.me.email } : {};
      if (op === 'edit') { const t = $('#lv-type').value, d = $('#lv-days').value; if (t) patch.type = t; if (d) patch.days = Number(d); if (!t && !d) return toast('เลือกประเภทหรือจำนวนวันที่จะเปลี่ยน', true); }
      if (!await confirmBox('แก้ใบลาแบบกลุ่ม', `${ids.length} รายการ: ${Object.entries(patch).filter(([k]) => k !== 'approvedBy').map(([k, v]) => `${{ status: 'สถานะ', type: 'ประเภท', days: 'จำนวนวัน' }[k]} = ${v}`).join(', ')}${lockNote}`)) return;
      await Store.put('leaves', list.map(l => Object.assign({}, l, patch)), `แก้ใบลาแบบกลุ่ม ${ids.length} รายการ: ${JSON.stringify(patch)}`);
    }
    ui.lvSel.clear(); toast('บันทึกแล้ว'); rerender();
  }
  async function editHoliday(date) {
    const old = db().holidays.find(h => h.date === date);
    const fields = [{ k: 'name', label: 'ชื่อวันหยุด', req: true }, { k: 'kind', label: 'ประเภท', type: 'select', opts: ['วันหยุดร้าน', 'วันหยุดตามประเพณี', 'วันหยุดพิเศษ'] },
      { k: 'deductDaily', label: 'พนักงานรายวัน', type: 'check', text: 'หัก (ไม่จ่ายค่าแรงวันนี้)' }, { k: 'deductMonthly', label: 'พนักงานรายเดือน', type: 'check', text: 'หักเงินเดือนวันนี้' },
      { k: 'reason', label: 'เหตุผล / อ้างอิงอนุมัติ', req: true, full: true }];
    const r = await modal(`วันหยุด ${thDate(date)}`, formHTML(fields, old || { kind: 'วันหยุดร้าน', deductDaily: true, deductMonthly: false }), old ? [['cancel', 'ยกเลิก'], ['del', 'ลบวันหยุด'], ['ok', 'บันทึก', 'primary']] : [['cancel', 'ยกเลิก'], ['ok', 'บันทึก', 'primary']]);
    if (r.value === 'del') { await Store.remove('holidays', old.id, `ลบวันหยุด ${date}`); return rerender(); }
    if (r.value !== 'ok') return;
    const f = readForm(r.form, fields);
    if (!f.name || !f.reason) return toast('กรอกชื่อและเหตุผล', true);
    if (!periodOpen(date.slice(0, 7), Number(date.slice(8)) <= settingsNow().w1.cutoffDay ? 'W1' : 'W2')) toast('งวดนี้อนุมัติแล้ว — ไม่กระทบสลิปที่อนุมัติ', true);
    await Store.put('holidays', Object.assign({ id: 'H' + date, date }, old || {}, f), `ตั้งวันหยุด ${date} ${f.name} (รายวัน ${f.deductDaily ? 'หัก' : 'ไม่หัก'}, รายเดือน ${f.deductMonthly ? 'หัก' : 'ไม่หัก'})`);
    rerender();
  }
  async function addLeave() {
    const s = settingsNow();
    const fields = [{ k: 'empId', label: 'พนักงาน', type: 'select', opts: empOptions() }, { k: 'type', label: 'ประเภทการลา', type: 'select', opts: s.leaveTypes.map(t => t.name) },
      { k: 'from', label: 'ตั้งแต่วันที่', type: 'date', req: true }, { k: 'to', label: 'ถึงวันที่', type: 'date', hint: 'เว้นว่าง = วันเดียว (ข้ามวันอาทิตย์และวันหยุดอัตโนมัติ)' },
      { k: 'days', label: 'จำนวนวันต่อวัน', type: 'select', opts: [['1', 'เต็มวัน'], ['0.5', 'ครึ่งวัน']] },
      { k: 'status', label: 'สถานะ', type: 'select', opts: can('leave_approve') ? [['approved', 'อนุมัติ'], ['pending', 'รออนุมัติ']] : [['pending', 'รออนุมัติ']] },
      { k: 'attachment', label: 'ลิงก์เอกสารแนบ (ถ้ามี)' }, { k: 'note', label: 'หมายเหตุ', full: true }];
    const r = await modal('บันทึกการลา', formHTML(fields, { from: today(), days: '1' }), [['cancel', 'ยกเลิก'], ['ok', 'บันทึก', 'primary']]);
    if (r.value !== 'ok') return;
    const f = readForm(r.form, fields);
    if (!f.from) return;
    const hol = new Set(db().holidays.map(h => h.date));
    const recs = [];
    let d = new Date(f.from), end = new Date(f.to || f.from);
    while (d <= end && recs.length < 60) {
      const ds = C.ymd(d.getFullYear(), d.getMonth() + 1, d.getDate());
      if (C.dow(ds) !== 0 && !hol.has(ds)) {
        if (db().leaves.some(l => l.empId === f.empId && l.date === ds && l.status !== 'rejected')) { toast(`มีใบลาวันที่ ${thDate(ds)} อยู่แล้ว — ข้าม`, true); }
        else recs.push({ id: uid(), empId: f.empId, date: ds, type: f.type, days: Number(f.days), status: f.status, note: f.note, attachment: f.attachment, approvedBy: f.status === 'approved' ? Store.me.email : '' });
      }
      d.setDate(d.getDate() + 1);
    }
    if (!recs.length) return toast('ไม่มีวันที่ต้องบันทึก (อาทิตย์/วันหยุด/ซ้ำ)', true);
    await Store.put('leaves', recs, `บันทึกลา ${f.empId} ${f.type} ${recs.length} วัน`);
    toast(`บันทึก ${recs.length} วัน`); rerender();
  }

  /* ----- เงินเดือน W1/W2 ----- */
  R.payroll = () => {
    const P = ui.period, p = P.toLowerCase();
    const st = pStatus(ui.ym, P);
    const view = periodRows(ui.ym, P);
    const rec = periodRec(ui.ym, P);
    const items = db().items.filter(i => `${i.year}-${pad(i.month)}` === ui.ym && (i.period || 'W2') === P);
    const tot = k => view.rows.reduce((s, r) => s + r[p][k], 0);
    const w1Open = periodOpen(ui.ym, 'W1');
    return monthBar(`<div class="seg">${['W1', 'W2'].map(x => `<button data-act="period" data-p="${x}" class="${x === P ? 'on' : ''}">${x === 'W1' ? 'W1 วันที่ 1–15' : 'W2 วันที่ 16–สิ้นเดือน'}</button>`).join('')}</div>`) +
      `<section class="status s-${st}"><div><b>${P} · ${STATUS[st]}</b> · วันจ่าย ${thDate(view.paydays[P])}${rec && rec.approvedBy ? ` · อนุมัติโดย ${esc(rec.approvedBy)} ${new Date(rec.approvedAt).toLocaleString('th-TH')}` : ''}${rec && rec.lockedBy ? ` · ล็อกโดย ${esc(rec.lockedBy)}` : ''}</div>
      <div>${st === 'draft' && can('approve') ? `<button class="primary" data-act="p-approve" ${P === 'W2' && w1Open ? 'disabled title="อนุมัติ W1 ก่อน"' : ''}>อนุมัติงวด (บันทึก snapshot)</button>` : ''}
      ${st === 'approved' && (can('approve') || can('*')) ? `<button class="primary" data-act="p-lock">ล็อก / จ่ายแล้ว</button>` : ''}
      ${st !== 'draft' && can('*') ? `<button data-act="p-reopen">เปิดงวดใหม่ (Admin)</button>` : ''}
      <button data-act="p-export">ส่งออก CSV</button></div></section>
      ${view.diffs.length ? `<div class="note bad">ข้อมูลเปลี่ยนหลังอนุมัติ ${view.diffs.length} คน (เช่น ${view.diffs.slice(0, 3).map(d => `${esc(empName(d.empId))}: ${money(d.snap)} → ${money(d.live)}`).join(', ')}) สลิปที่อนุมัติไม่เปลี่ยน ${can('items') ? '<button data-act="p-adjust">สร้างรายการปรับปรุงในงวดถัดไป</button>' : ''}</div>` : ''}
      <div class="stats"><div class="stat"><span>เงินได้รวม</span><b>${money(tot('gross'))}</b></div><div class="stat"><span>รายการหักรวม</span><b>${money(tot('deduct'))}</b></div><div class="stat"><span>สุทธิรวม</span><b>${money(tot('net'))}</b></div><div class="stat"><span>มีข้อเตือน</span><b>${view.rows.filter(r => r.warnings.length).length}</b><small>คน</small></div></div>
      <div class="scroll"><table class="stack"><thead><tr><th>พนักงาน</th><th>ประเภท</th><th class="r">วันที่ได้รับค่าจ้าง</th><th class="r">เงินได้</th><th class="r">รายการหัก</th><th class="r">สุทธิ</th><th>ข้อเตือน</th><th></th></tr></thead><tbody>
      ${view.rows.map(r => `<tr class="${r.warnings.length ? 'warn' : ''}"><td>${esc(r.empId)} ${esc(r.name)}</td><td>${TYPE[r.type]}</td><td class="r">${P === 'W1' || r.type === 'daily' ? num(r[p].paidDays) : num(r.days.dim - (r.days.leaveDeduct || 0) - (r.days.sundayDeduct || 0) - (r.days.holidayDeduct || 0))}</td>
        <td class="r">${money(r[p].gross)}</td><td class="r">${money(r[p].deduct)}</td><td class="r"><b>${money(r[p].net)}</b></td>
        <td class="small">${r.warnings.map(esc).join('<br>')}</td><td><button data-act="p-detail" data-id="${esc(r.empId)}">รายละเอียด</button></td></tr>`).join('')}
      </tbody></table></div>
      <h2>รายการเงินได้/หักที่กรอก งวด ${P}</h2>${can('items') && st === 'draft' ? `<button class="primary" data-act="item-add">+ เพิ่มรายการ</button>` : st !== 'draft' ? '<p class="muted">งวดนี้ปิดแล้ว เพิ่มรายการไม่ได้ ให้ทำรายการปรับปรุงในงวดที่เปิดอยู่</p>' : ''}
      <div class="scroll"><table class="stack"><thead><tr><th>พนักงาน</th><th>รายการ</th><th class="r">จำนวน</th><th>หมายเหตุ / หลักฐาน</th><th>ผู้กรอก</th><th>สถานะ</th><th></th></tr></thead><tbody>
      ${items.map(i => `<tr><td>${esc(empName(i.empId))}</td><td>${esc(C.itemName(i.code))}</td><td class="r">${i.code === 'ot_hours' ? num(i.amount) + ' ชม.' : money(i.amount)}</td><td>${esc(i.note)} ${i.evidence ? `<a href="${esc(i.evidence)}" target="_blank" rel="noopener">หลักฐาน</a>` : ''}</td><td class="small">${esc(i.createdBy)}</td>
        <td><span class="tag ${i.status === 'approved' ? 'ok' : ''}">${i.status === 'approved' ? 'อนุมัติ · ' + esc(i.approvedBy || '') : 'รออนุมัติ'}</span></td>
        <td>${st === 'draft' ? `${i.status !== 'approved' && can('item_approve') ? `<button data-act="item-ok" data-id="${esc(i.id)}">อนุมัติ</button>` : ''}${can('items') ? `<button data-act="item-edit" data-id="${esc(i.id)}">แก้</button><button data-act="item-del" data-id="${esc(i.id)}">ลบ</button>` : ''}` : ''}</td></tr>`).join('') || '<tr><td colspan="7">ยังไม่มีรายการ</td></tr>'}
      </tbody></table></div>`;
  };
  function payrollDetail(empId) {
    const P = ui.period, p = P.toLowerCase();
    const r = periodRows(ui.ym, P).rows.find(x => x.empId === empId);
    const line = l => `<tr><td>${esc(l.name)}</td><td class="r">${money(l.amount)}</td></tr>`;
    modal(`${r.empId} ${r.name} · ${P} ${thMonth(ui.ym)}`, `<p class="muted">${TYPE[r.type]} · อัตรารายวัน ${money(r.rate)} · ลา ${num(r.days.leaveTotal)} วัน · สาย ${r.days.lateCount} ครั้ง (${r.days.lateMin} นาที) · OT ${num(r.days.otHours)} ชม.${r.days.absent ? ` · ไม่มีสแกน/ใบลา ${r.days.absent} วัน` : ''}</p>
      <div class="two"><table><tr><th>เงินได้</th><th class="r">บาท</th></tr>${r[p].earnings.map(line).join('')}<tr class="tot"><td>รวม</td><td class="r">${money(r[p].gross)}</td></tr></table>
      <table><tr><th>รายการหัก</th><th class="r">บาท</th></tr>${r[p].deductions.map(line).join('') || '<tr><td>—</td><td></td></tr>'}<tr class="tot"><td>รวม</td><td class="r">${money(r[p].deduct)}</td></tr></table></div>
      ${(r[p].nonIncome || []).map(l => `<p>${esc(l.name)}: + ${money(l.amount)}</p>`).join('')}<p class="net">สุทธิ ${money(r[p].net)} บาท</p>${r.advanceBalance ? `<p class="small">ยอดเบิกล่วงหน้าคงเหลือ ${money(r.advanceBalance)} บาท</p>` : ''}${r.warnings.length ? `<ul class="warnlist">${r.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}`);
  }
  async function editItem(id) {
    const old = id ? db().items.find(i => i.id === id) : null;
    const codes = [...C.ITEM_CODES.earning.map(c => [c.code, 'เงินได้: ' + c.name]), ...C.ITEM_CODES.deduction.map(c => [c.code, 'หัก: ' + c.name])];
    const fields = [{ k: 'empId', label: 'พนักงาน', type: 'select', opts: empOptions() }, { k: 'code', label: 'รายการ', type: 'select', opts: codes },
      { k: 'amount', label: 'จำนวนเงิน (หรือชั่วโมงสำหรับ OT ชั่วโมง)', type: 'number', req: true }, { k: 'period', label: 'งวด', type: 'select', opts: [['W1', 'W1 (จ่ายวันที่ 15)'], ['W2', 'W2 (สิ้นเดือน)']] },
      { k: 'date', label: 'วันที่รายการ', type: 'date' }, { k: 'evidence', label: 'ลิงก์หลักฐาน', hint: 'จำเป็นสำหรับค่าความเสียหาย' }, { k: 'note', label: 'หมายเหตุ', full: true }];
    const r = await modal(old ? 'แก้ไขรายการ' : 'เพิ่มรายการเงินได้/หัก', formHTML(fields, old || { period: ui.period, date: today() }), [['cancel', 'ยกเลิก'], ['ok', 'บันทึก', 'primary']]);
    if (r.value !== 'ok') return;
    const f = readForm(r.form, fields);
    if (f.amount === '' || isNaN(f.amount)) return toast('กรอกจำนวน', true);
    if (!periodOpen(ui.ym, f.period)) return toast(`งวด ${f.period} ปิดแล้ว`, true);
    const [y, m] = ui.ym.split('-').map(Number);
    const rec = Object.assign({}, old || { id: uid(), createdBy: Store.me.email, createdAt: new Date().toISOString() }, f, { year: y, month: m, status: 'pending', approvedBy: '' });
    await Store.put('items', rec, `${old ? 'แก้' : 'เพิ่ม'}รายการ ${C.itemName(f.code)} ${f.amount} ของ ${f.empId} (${ui.ym} ${f.period})`);
    toast('บันทึกแล้ว — รออนุมัติ'); rerender();
  }
  async function approvePeriod() {
    const P = ui.period, live = computeMonth(ui.ym);
    const warn = live.rows.filter(r => r.warnings.length).length;
    if (!await confirmBox(`อนุมัติงวด ${P} ${thMonth(ui.ym)}`, `บันทึกยอด ${live.rows.length} คน รวมสุทธิ ${money(live.rows.reduce((s, r) => s + r[P.toLowerCase()].net, 0))} บาท วันจ่าย ${thDate(live.paydays[P])}${warn ? ` — มีข้อเตือน ${warn} คน` : ''} หลังอนุมัติจะแก้ยอดไม่ได้`, 'อนุมัติ')) return;
    const rows = JSON.parse(JSON.stringify(live.rows));
    await Store.put('periods', Object.assign({}, periodRec(ui.ym, P) || { id: `${ui.ym}-${P}`, ym: ui.ym, period: P }, { status: 'approved', approvedBy: Store.me.email, approvedAt: new Date().toISOString(), snapshot: { rows, paydays: live.paydays, settingsId: live.settingsId, computedAt: new Date().toISOString() } }), `อนุมัติงวด ${ui.ym} ${P}`);
    toast('อนุมัติแล้ว'); rerender();
  }
  async function lockPeriod() {
    if (!await confirmBox('ล็อกงวด', 'ยืนยันว่าจ่ายเงินงวดนี้แล้ว และล็อกไม่ให้แก้ไข')) return;
    const rec = Object.assign({}, periodRec(ui.ym, ui.period), { status: 'locked', lockedBy: Store.me.email, lockedAt: new Date().toISOString() });
    await Store.put('periods', rec, `ล็อกงวด ${ui.ym} ${ui.period}`); rerender();
  }
  async function reopenPeriod() {
    const r = await modal('เปิดงวดใหม่', `<p>สลิปที่ออกไปแล้วจะถูกคำนวณใหม่ ควรใช้รายการปรับปรุงแทน ถ้าจำเป็นต้องเปิด ให้ระบุเหตุผล</p><input id="reopen-why" placeholder="เหตุผล" required>`, [['cancel', 'ยกเลิก'], ['ok', 'เปิดงวด', 'primary']]);
    if (r.value !== 'ok') return;
    const why = r.form.querySelector('#reopen-why').value.trim(); if (!why) return toast('ต้องระบุเหตุผล', true);
    if (ui.period === 'W1' && !periodOpen(ui.ym, 'W2')) return toast('ต้องเปิด W2 ก่อน', true);
    const old = periodRec(ui.ym, ui.period);
    const rec = Object.assign({}, old, { status: 'draft', history: (old.history || []).concat([{ at: new Date().toISOString(), by: Store.me.email, why, prevSnapshot: old.snapshot }]), snapshot: null });
    await Store.put('periods', rec, `เปิดงวด ${ui.ym} ${ui.period} ใหม่: ${why}`); rerender();
  }
  async function adjustNext() {
    const P = ui.period, view = periodRows(ui.ym, P);
    let tgtYm = ui.ym, tgtP = 'W2';
    if (!(P === 'W1' && periodOpen(ui.ym, 'W2'))) { tgtYm = addMonth(ui.ym, 1); }
    if (P === 'W1' && periodOpen(ui.ym, 'W2')) return toast('ส่วนต่าง W1 จะถูกปรับใน W2 เดือนนี้อัตโนมัติ (W2 = ทั้งเดือน − ที่จ่ายแล้ว)');
    if (!periodOpen(tgtYm, tgtP)) return toast('งวดถัดไปปิดแล้ว', true);
    const [y, m] = tgtYm.split('-').map(Number);
    const recs = view.diffs.map(d => { const diff = Math.round((d.live - d.snap) * 100) / 100; return { id: uid(), empId: d.empId, year: y, month: m, period: tgtP, code: diff >= 0 ? 'other_income' : 'other', amount: Math.abs(diff), note: `ปรับปรุงงวด ${ui.ym} ${P}`, status: 'pending', createdBy: Store.me.email, createdAt: new Date().toISOString() }; }).filter(x => x.amount);
    await Store.put('items', recs, `สร้างรายการปรับปรุง ${recs.length} รายการ จากงวด ${ui.ym} ${P}`);
    toast(`สร้างรายการปรับปรุง ${recs.length} รายการใน ${tgtYm} W2 (รออนุมัติ)`); rerender();
  }
  function exportPeriod() {
    const P = ui.period, p = P.toLowerCase(), view = periodRows(ui.ym, P);
    const codes = [...new Set(view.rows.flatMap(r => [...r[p].earnings, ...r[p].deductions].map(l => l.code)))];
    const nameOf = c => { for (const r of view.rows) for (const l of [...r[p].earnings, ...r[p].deductions]) if (l.code === c) return l.name.replace(/ \(.*/, '').replace(/ \d.*$/, ''); return c; };
    const H = ['งวด', 'รหัสพนักงาน', 'ชื่อ', 'ประเภท', ...codes.map(nameOf), 'เงินได้รวม', 'หักรวม', 'สุทธิ', 'วันจ่าย', 'สถานะ'];
    const rows = view.rows.map(r => { const all = [...r[p].earnings, ...r[p].deductions]; return [`${ui.ym} ${P}`, r.empId, r.name, TYPE[r.type], ...codes.map(c => all.filter(l => l.code === c).reduce((s, l) => s + l.amount, 0) || ''), r[p].gross, r[p].deduct, r[p].net, view.paydays[P], STATUS[pStatus(ui.ym, P)]]; });
    exportBox(`payroll-${ui.ym}-${P}.csv`, C.toCSV([H, ...rows]));
  }

  /* ----- สลิป ----- */
  function slipHTML(r, P, ym, paydays) {
    const p = P.toLowerCase(), [y, m] = ym.split('-').map(Number), s = C.settingsFor(db().settings, ym + '-01');
    const e = empById(r.empId) || {};
    const range = P === 'W1' ? `1–${s.w1.cutoffDay}` : `${s.w1.cutoffDay + 1}–${C.daysInMonth(y, m)}`;
    const yearLeaves = db().leaves.filter(l => l.empId === r.empId && l.status === 'approved' && l.date.startsWith(String(y)) && l.date <= `${ym}-31`);
    const lv = t => yearLeaves.filter(l => l.type === t).reduce((a, l) => a + Number(l.days), 0);
    let ytd = 0;
    for (let k = 1; k <= m; k++) { const ymk = `${y}-${pad(k)}`; for (const PP of ['W1', 'W2']) { if (k === m && PP === 'W2' && P === 'W1') continue; const rec = periodRec(ymk, PP); const row = rec && rec.snapshot ? rec.snapshot.rows.find(x => x.empId === r.empId) : (ymk === ym ? r : null); if (row) ytd += row[PP.toLowerCase()].net; } }
    const max = Math.max(r[p].earnings.length, r[p].deductions.length);
    const lines = Array.from({ length: max }, (_, i) => { const a = r[p].earnings[i], b = r[p].deductions[i]; return `<tr><td>${a ? esc(a.name) : ''}</td><td class="r">${a ? money(a.amount) : ''}</td><td>${b ? esc(b.name) : ''}</td><td class="r">${b ? money(b.amount) : ''}</td></tr>`; }).join('');
    return `<article class="slip"><header><div><b>Cockpit M.S. Tire</b><br><small>สลิปเงินเดือน / ใบจ่ายเงินเดือน · เอกสารลับเฉพาะ</small></div><div class="r"><b>งวด ${P} ${esc(thMonth(ym))}</b><br><small>วันที่ ${range} · จ่ายวันที่ ${thDate(paydays[P])}</small></div></header>
      <p>รหัส <b>${esc(r.empId)}</b> · ${esc(r.name)} · ${TYPE[r.type]} · ${esc(e.dept || '')}</p>
      <table><thead><tr><th>รายได้</th><th class="r">บาท</th><th>รายการหัก</th><th class="r">บาท</th></tr></thead><tbody>${lines}
      <tr class="tot"><td>รวมรับ</td><td class="r">${money(r[p].gross)}</td><td>รวมหัก</td><td class="r">${money(r[p].deduct)}</td></tr>
      ${(r[p].nonIncome || []).map(l => `<tr><td colspan="2">${esc(l.name)}</td><td colspan="2" class="r">+ ${money(l.amount)}</td></tr>`).join('')}</tbody></table>
      <p class="net">ยอดรับสุทธิ ${money(r[p].net)} บาท</p>${r.advanceBalance ? `<p class="small">ยอดเบิกล่วงหน้าคงเหลือ ${money(r.advanceBalance)} บาท</p>` : ''}
      <p class="small">การมาทำงานเดือนนี้: ลา ${num(r.days.leaveTotal)} วัน${Object.entries(r.days.leaveDays || {}).map(([k, v]) => ` (${esc(k)} ${num(v)})`).join('')} · สาย ${r.days.lateCount} ครั้ง · OT ${num(r.days.otHours)} ชม.<br>
      ลาสะสมปี ${y + 543}: ${s.leaveTypes.map(t => `${esc(t.name)} ${num(lv(t.name))}`).join(' · ')} · รายได้สุทธิสะสมทั้งปี ${money(ytd)} บาท</p>
      <footer><span>ลงชื่อผู้อนุมัติ ....................................</span><span>ลงชื่อพนักงาน ....................................</span></footer></article>`;
  }
  R.slips = () => {
    const own = !can('slips');
    const P = ui.slipPeriod;
    const view = periodRows(ui.ym, P);
    let rows = view.rows;
    if (own) rows = view.snapshot ? rows.filter(r => r.empId === Store.me.empId) : [];
    else if (ui.slipEmp) rows = rows.filter(r => r.empId === ui.slipEmp);
    if (rows.length && !own) Store.log('ดูสลิป', `${ui.ym} ${P} ${ui.slipEmp || 'ทุกคน'}`);
    return monthBar(`<div class="seg">${['W1', 'W2'].map(x => `<button data-act="slip-p" data-p="${x}" class="${x === P ? 'on' : ''}">${x}</button>`).join('')}</div>
      ${own ? '' : `<select id="slip-emp">${empOptions(true).map(([v, l]) => `<option value="${esc(v)}" ${v === ui.slipEmp ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`}
      <button data-act="print">พิมพ์ / บันทึก PDF</button><button data-act="slip-csv">ส่งออก CSV</button>`) +
      (!view.snapshot ? `<p class="note">งวดนี้ยังไม่อนุมัติ — สลิปเป็นตัวอย่าง (preview)${own ? ' พนักงานจะเห็นสลิปหลังอนุมัติ' : ''}</p>` : '') +
      `<div class="slips">${rows.map(r => slipHTML(r, P, ui.ym, view.paydays)).join('') || '<p>ไม่มีสลิป</p>'}</div>`;
  };
  AFTER.slips = () => { const s = $('#slip-emp'); if (s) s.addEventListener('change', e => { ui.slipEmp = e.target.value; rerender(); }); };

  /* ----- หมวดรายรับ/รายจ่าย ----- */
  const INCOME_CATS = [['base', 'ค่าแรงพื้นฐาน', ['salary', 'wage']], ['other', 'รายรับอื่นๆ', ['other_fixed', 'other_income', 'allowance']], ['ot', 'ค่าล่วงเวลา/OT', ['ot_hours', 'ot']], ['comm', 'ค่าคอมมิชชั่น/สวัสดิการ', ['commission']], ['bonus', 'โบนัส', ['bonus']], ['sunpay', 'รายรับวันอาทิตย์ 2 วัน', ['sunday_pay']]];
  const DEDUCT_CATS = [['advance', 'หักเบิกล่วงหน้า', ['advance']], ['sso', 'หักประกันสังคม', ['sso']], ['welfare', 'กองทุนสงเคราะห์ลูกจ้าง', ['welfare']], ['other', 'หักอื่นๆ', ['other', 'card', 'insurance', 'uniform', 'damage']], ['water', 'ค่าน้ำ', ['water']], ['electric', 'ค่าไฟ', ['electric']], ['late', 'หักมาสาย', ['late', 'late_auto']], ['tax', 'ภาษี', ['tax']]];
  const UNPAID_CATS = [['leave', 'ขาดงาน/ลาที่ไม่ได้รับค่าจ้าง', ['leave', 'absent', 'holiday', 'not_employed']], ['sunday', 'หักวันอาทิตย์', ['sunday']]];
  // รวมรายการของเดือน (W1 + W2) ตามหมวด
  function monthCats(ym, empId) {
    const out = {}; let net = 0, found = false;
    for (const P of ['W1', 'W2']) {
      const r = periodRows(ym, P).rows.find(x => x.empId === empId); if (!r) continue; found = true;
      const t = r[P.toLowerCase()]; net += t.net;
      for (const [cats, lines] of [[INCOME_CATS, t.earnings], [DEDUCT_CATS.concat(UNPAID_CATS), t.deductions]])
        for (const l of lines) { const c = cats.find(c => c[2].includes(l.code)); if (c) out[(cats === INCOME_CATS ? 'i_' : 'd_') + c[0]] = (out[(cats === INCOME_CATS ? 'i_' : 'd_') + c[0]] || 0) + l.amount; }
    }
    return found ? Object.assign(out, { net }) : null;
  }

  /* ----- ประวัติเงินเดือน ----- */
  R.wages = () => {
    const rows = [];
    for (const e of db().employees) for (const w of (e.wageHistory || [])) rows.push({ e, w });
    rows.sort((a, b) => (b.w.effectiveFrom || '').localeCompare(a.w.effectiveFrom || '') || String(a.e.id).localeCompare(String(b.e.id)));
    const list = rows.filter(r => !ui.wageEmp || r.e.id === ui.wageEmp);
    const prev = (e, w) => { const h = (e.wageHistory || []).filter(x => x.effectiveFrom < w.effectiveFrom).sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom)); return h[h.length - 1]; };
    return `<div class="bar"><select id="wage-emp" aria-label="พนักงาน">${empOptions(true).map(([v, l]) => `<option value="${esc(v)}" ${v === (ui.wageEmp || '') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>${can('employees') ? '<button class="primary" data-act="wage-adjust">+ ปรับเงินเดือน</button><button data-act="wage-import">นำเข้าตารางฐานเงินเดือน</button>' : ''}<button data-act="wage-csv">ส่งออก CSV</button></div>
      <p class="muted small">การปรับมีผลตั้งแต่เดือนของ "วันที่มีผล" งวดที่อนุมัติแล้วไม่เปลี่ยน</p>
      <div class="scroll"><table class="stack"><thead><tr><th>มีผลตั้งแต่</th><th>พนักงาน</th><th class="r">ค่าแรงพื้นฐาน</th><th class="r">เบี้ยเลี้ยง/รายรับอื่นๆ</th><th class="r">รวม/เดือน</th><th class="r">เปลี่ยนแปลง</th><th>เหตุผล</th><th>โดย</th></tr></thead><tbody>
      ${list.map(({ e, w }) => { const p = prev(e, w); const tot = (+w.salary || 0) + (+w.otherIncome || 0), ptot = p ? (+p.salary || 0) + (+p.otherIncome || 0) : null; const d = ptot == null ? null : tot - ptot;
        return `<tr><td>${thDate(w.effectiveFrom)}</td><td>${esc(e.id)} ${esc(C.displayName(e))}</td><td class="r">${money(w.salary)}</td><td class="r">${money(w.otherIncome)}</td><td class="r"><b>${money(tot)}</b></td>
        <td class="r">${d == null ? '<span class="muted">เริ่มต้น</span>' : `<span class="${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${d > 0 ? '+' : ''}${money(d)}${ptot ? ` (${d > 0 ? '+' : ''}${(d / ptot * 100).toFixed(1)}%)` : ''}</span>`}</td><td>${esc(w.reason)}</td><td class="small">${esc(w.by)}</td></tr>`; }).join('') || '<tr><td colspan="8">ยังไม่มีประวัติ</td></tr>'}
      </tbody></table></div>`;
  };
  AFTER.wages = () => { $('#wage-emp').addEventListener('change', e => { ui.wageEmp = e.target.value; rerender(); }); };
  async function adjustWage() {
    const fields = [{ k: 'empId', label: 'พนักงาน', type: 'select', opts: empOptions() }, { k: 'effectiveFrom', label: 'มีผลตั้งแต่', type: 'date', req: true },
      { k: 'salary', label: 'ค่าแรงพื้นฐาน / ฐานเงินเดือนใหม่', type: 'number', req: true }, { k: 'otherIncome', label: 'รายรับอื่นๆ ใหม่ (เว้นว่าง = เท่าเดิม)', type: 'number' },
      { k: 'reason', label: 'เหตุผล (เช่น ปรับขึ้นประจำปี, ผ่านทดลองงาน)', req: true, full: true }];
    const first = ui.wageEmp ? empById(ui.wageEmp) : null;
    const r = await modal('ปรับเงินเดือน', formHTML(fields, { empId: ui.wageEmp || '', effectiveFrom: C.ymd(...addMonth(ymNow(), 1).split('-').map(Number), 1), salary: first ? first.salary : '', otherIncome: first ? first.otherIncome : '' }), [['cancel', 'ยกเลิก'], ['ok', 'บันทึก', 'primary']]);
    if (r.value !== 'ok') return;
    const f = readForm(r.form, fields);
    if (!f.effectiveFrom || f.salary === '' || !f.reason) return toast('กรอกวันที่มีผล ค่าแรง และเหตุผล', true);
    const e = Object.assign({}, empById(f.empId));
    if (f.otherIncome === '' || f.otherIncome == null) f.otherIncome = e.otherIncome || 0;
    e.wageHistory = (e.wageHistory || []).filter(w => w.effectiveFrom !== f.effectiveFrom).concat([{ effectiveFrom: f.effectiveFrom, salary: Number(f.salary), otherIncome: Number(f.otherIncome) || 0, dailyRate: Number(e.dailyRate) || 0, reason: f.reason, by: Store.me.email, at: new Date().toISOString() }]);
    if (f.effectiveFrom <= today()) { e.salary = Number(f.salary); e.otherIncome = Number(f.otherIncome) || 0; }
    await Store.put('employees', e, `ปรับเงินเดือน ${e.id} เป็น ${f.salary} + ${f.otherIncome || 0} มีผล ${f.effectiveFrom}: ${f.reason}`);
    toast('บันทึกการปรับเงินเดือนแล้ว'); rerender();
  }

  // นำเข้าตาราง "ฐานเงินเดือน" (รหัสพนักงาน + MM/YY ค่าแรงพื้นฐาน / เบี้ยเลี้ยง)
  async function importWages() {
    const r = await modal('นำเข้าตารางฐานเงินเดือน', `<p class="muted">ในชีต "ฐานเงินเดือน" เลือกตั้งแต่แถวหัวตาราง (ที่มี "รหัสพนักงาน" และ "01/26 ค่าแรงพื้นฐาน", "01/26 เบี้ยเลี้ยง") ถึงแถวสุดท้าย กด Copy แล้ววางในช่องนี้ หรือเลือกไฟล์ CSV (ไฟล์ → ดาวน์โหลด → CSV) · ช่องว่าง = ไม่ได้เป็นลูกจ้างเดือนนั้น</p>
      <textarea id="wg-text" rows="6" style="width:100%" placeholder="วางข้อมูลจาก Google Sheets ที่นี่"></textarea><p><input type="file" id="wg-file" accept=".csv,.tsv,.txt,text/csv"></p>`, [['cancel', 'ยกเลิก'], ['ok', 'ตรวจสอบ', 'primary']]);
    if (r.value !== 'ok') return;
    const file = r.form.querySelector('#wg-file').files[0];
    const text = file ? await file.text() : r.form.querySelector('#wg-text').value;
    if (!text.trim()) return toast('ไม่มีข้อมูล', true);
    const g = C.parseWageGrid(C.parseCSV(text));
    if (g.error) return toast(g.error, true);
    // แถวที่ไม่มีรหัส: จับคู่ตามชื่อจริง (ต้องตรงกับพนักงานคนเดียว)
    const byName = label => { const L = label.toLowerCase(); const m = db().employees.filter(e => e.firstName && String(e.firstName).length >= 3 && L.includes(String(e.firstName).toLowerCase())); return m.length === 1 ? m[0] : null; };
    const matchedByName = [];
    for (const k of Object.keys(g.byEmp).filter(k => k.startsWith('name:'))) {
      const e = byName(g.byEmp[k].name);
      if (e && !g.byEmp[e.id]) { g.byEmp[e.id] = g.byEmp[k]; matchedByName.push(`${g.byEmp[k].name} → ${e.id}`); g.noId = g.noId.filter(n => n !== g.byEmp[k].name); }
      delete g.byEmp[k];
    }
    const ids = Object.keys(g.byEmp), found = ids.filter(id => empById(id)), missing = ids.filter(id => !empById(id));
    const nCh = found.reduce((n, id) => n + g.byEmp[id].changes.length, 0);
    const reason = 'นำเข้าจากตารางฐานเงินเดือน';
    const c = await modal('ยืนยันนำเข้าประวัติเงินเดือน', `<ul>
      <li>เดือน ${esc(thMonth(g.months[0]))} – ${esc(thMonth(g.months[g.months.length - 1]))}</li>
      <li>พบพนักงานในระบบ ${found.length} คน · ${nCh} รายการเปลี่ยนแปลง (บันทึกเฉพาะเดือนที่ค่าแรงหรือเบี้ยเลี้ยงเปลี่ยน)</li>
      ${missing.length ? `<li class="hot">ไม่พบรหัสในระบบ ${missing.length} รหัส (ข้าม): ${esc(missing.join(', '))} — เพิ่มพนักงานก่อนแล้วนำเข้าอีกครั้ง</li>` : ''}
      ${matchedByName.length ? `<li>ไม่มีรหัสในตาราง แต่จับคู่ตามชื่อได้: ${esc(matchedByName.join(', '))}</li>` : ''}
      ${g.noId.length ? `<li class="hot">ไม่มีรหัสพนักงาน ${g.noId.length} แถว (ข้าม): ${esc(g.noId.join(', '))} — ใส่รหัสในตาราง หรือเพิ่มพนักงานชื่อเดียวกันในแอปก่อน</li>` : ''}
      <li>ประวัติเดิมในช่วงเดือนเดียวกันจะถูกแทนที่ · งวดที่อนุมัติแล้วไม่เปลี่ยน</li></ul>`, [['cancel', 'ยกเลิก'], ['ok', 'นำเข้า', 'primary']]);
    if (c.value !== 'ok' || !found.length) return;
    const first = g.months[0] + '-01', last = g.months[g.months.length - 1] + '-31', at = new Date().toISOString();
    const recs = found.map(id => {
      const e = Object.assign({}, empById(id));
      e.wageHistory = (e.wageHistory || []).filter(w => !(w.effectiveFrom >= first && w.effectiveFrom <= last));
      const before = C.wageAt(e, first);
      const ch = g.byEmp[id].changes.filter((x, i) => !(i === 0 && before && +before.salary === x.salary && +(before.otherIncome || 0) === x.otherIncome))
        .map(x => Object.assign(x, { dailyRate: 0, reason, by: Store.me.email, at }));
      e.wageHistory = e.wageHistory.concat(ch);
      const cur = C.wageAt(e, today());
      if (cur) { e.salary = cur.salary; e.otherIncome = cur.otherIncome; }
      return e;
    });
    await Store.put('employees', recs, `นำเข้าตารางฐานเงินเดือน ${recs.length} คน ${nCh} รายการ (${g.months[0]}–${g.months[g.months.length - 1]})`);
    toast(`นำเข้าประวัติเงินเดือน ${recs.length} คนแล้ว`); rerender();
  }

  /* ----- ค่าคอมมิชชั่น ----- */
  const comList = () => db().commissions.filter(c => c.ym === ui.ym).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  function comCur() {
    const list = comList();
    if (ui.comDraft && ui.comDraft.ym === ui.ym) return ui.comDraft;
    const c = list.find(x => x.id === ui.comId) || list[0];
    ui.comDraft = c ? JSON.parse(JSON.stringify(c)) : { id: uid(), ym: ui.ym, name: 'ค่าคอมยอดขาย', sales: '', ratePct: 2.5, target: '', period: 'W2', rows: [], isNew: true };
    ui.comId = ui.comDraft.id; return ui.comDraft;
  }
  // วันที่ขาด = วันลาที่อนุมัติ + วันที่ไม่มีสแกน/ใบลา ในเดือนนั้น (แก้ได้)
  const absentOf = (ym, empId) => { const r = computeMonth(ym).rows.find(x => x.empId === empId); return r ? (Number(r.days.leaveTotal) || 0) + (Number(r.days.absent) || 0) : 0; };
  R.commission = () => {
    const edit = lvl('commission') >= 2, c = comCur(), res = C.computeCommission(c), list = comList();
    const open = periodOpen(ui.ym, c.period || 'W2'), dis = edit ? '' : 'disabled';
    const posted = db().items.filter(i => i.commissionId === c.id);
    const used = new Set(c.rows.map(r => r.empId));
    const depts = [...new Set(db().employees.filter(isActive).map(e => e.dept || ''))].filter(Boolean).sort();
    return monthBar(`<select id="com-sel" aria-label="ชุดค่าคอม">${list.map(x => `<option value="${esc(x.id)}" ${x.id === c.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}${c.isNew ? `<option value="${esc(c.id)}" selected>${esc(c.name)} (ยังไม่บันทึก)</option>` : ''}</select>${edit ? '<button data-act="com-new">+ ชุดใหม่</button><button data-act="com-copy">คัดลอกรายชื่อจากเดือนก่อน</button>' : ''}`) +
      `<section class="panel" id="com-form"><div class="grid">
        <div class="fld"><label for="com-name">ชื่อชุด</label><input id="com-name" data-com="name" value="${esc(c.name)}" ${dis}></div>
        <div class="fld"><label for="com-sales">ยอดขาย (บาท)</label><input id="com-sales" data-com="sales" type="number" step="any" value="${esc(c.sales)}" ${dis}></div>
        <div class="fld"><label for="com-rate">อัตราค่าคอม (% ของยอดขาย)</label><input id="com-rate" data-com="ratePct" type="number" step="any" value="${esc(c.ratePct)}" ${dis}></div>
        <div class="fld"><label for="com-target">Target (บาท)</label><input id="com-target" data-com="target" type="number" step="any" value="${esc(c.target)}" ${dis}></div></div>
      <div class="stats"><div class="stat"><span>กองค่าคอม (ยอดขาย × อัตรา)</span><b id="com-pool">${money(res.pool)}</b></div><div class="stat"><span>% ยอดขายเทียบ Target</span><b id="com-ach">${res.achievement == null ? '—' : (res.achievement * 100).toFixed(2) + '%'}</b></div><div class="stat"><span>รวมสั่งจ่าย</span><b id="com-total">${money(res.totalPay)}</b></div></div>
      <p class="muted small">แบบ <b>เปอร์เซ็นต์</b> = % × กองค่าคอม · แบบ <b>สัดส่วน</b> = แบ่งส่วนที่เหลือหลังหักแบบเปอร์เซ็นต์ตามสัดส่วน (รวมควรเป็น 100%) · หักขาดงาน = ค่าคอม ÷ 30 × วันที่ขาด</p>
      <div id="com-warn">${res.warnings.map(w => `<p class="warn">${esc(w)}</p>`).join('')}</div>
      <div class="scroll"><table id="com-tbl"><thead><tr><th>พนักงาน</th><th>แบบ</th><th class="r">% / สัดส่วน</th><th class="r">ค่าคอม</th><th class="r">วันที่ขาด</th><th class="r">หักขาดงาน</th><th class="r">สั่งจ่าย</th><th></th></tr></thead><tbody>
      ${res.rows.map((r, i) => `<tr><td>${esc(r.empId)} ${esc(empName(r.empId))}</td>
        <td><select data-row="${i}" data-k="mode" ${dis} aria-label="แบบ"><option value="pct" ${r.mode !== 'share' ? 'selected' : ''}>เปอร์เซ็นต์</option><option value="share" ${r.mode === 'share' ? 'selected' : ''}>สัดส่วน</option></select></td>
        <td class="r"><input class="num" type="number" step="any" data-row="${i}" data-k="pct" value="${esc(r.pct)}" ${dis} aria-label="เปอร์เซ็นต์"></td>
        <td class="r" id="com-a-${i}">${money(r.amount)}</td>
        <td class="r"><input class="num" type="number" step="0.5" min="0" data-row="${i}" data-k="absentDays" value="${esc(r.absentDays ?? '')}" ${dis} aria-label="วันที่ขาด"></td>
        <td class="r" id="com-d-${i}">${money(r.ded)}</td><td class="r"><b id="com-p-${i}">${money(r.pay)}</b></td>
        <td>${edit ? `<button data-act="com-del-row" data-i="${i}" aria-label="ลบแถว">ลบ</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="8">ยังไม่มีพนักงาน — เลือกด้านล่าง</td></tr>'}
      <tr class="tot"><td colspan="3">รวม</td><td class="r" id="com-ta">${money(res.totalAmount)}</td><td></td><td class="r" id="com-td">${money(res.totalDed)}</td><td class="r" id="com-tp">${money(res.totalPay)}</td><td></td></tr></tbody></table></div>
      ${edit ? `<div class="bar"><select id="com-add-emp" aria-label="เพิ่มพนักงาน"><option value="">+ เพิ่มพนักงาน…</option>${db().employees.filter(e => isActive(e) && !used.has(e.id)).map(e => `<option value="${esc(e.id)}">${esc(e.id)} ${esc(C.displayName(e))} · ${esc(e.dept || '')}</option>`).join('')}</select>
        <select id="com-add-dept" aria-label="เพิ่มทั้งแผนก"><option value="">+ เพิ่มทั้งแผนก…</option>${depts.map(d => `<option>${esc(d)}</option>`).join('')}</select>
        <button data-act="com-absent">ดึงวันที่ขาดจากลา/ขาดงาน</button></div>
      <div class="bar"><button class="primary" data-act="com-save">บันทึก</button>
        <label>ส่งเข้างวด <select id="com-period" data-com="period"><option value="W2" ${c.period !== 'W1' ? 'selected' : ''}>W2 (สิ้นเดือน)</option><option value="W1" ${c.period === 'W1' ? 'selected' : ''}>W1 (วันที่ 15)</option></select></label>
        ${open ? `<button data-act="com-post">ส่งเข้าเงินเดือนเป็น "คอมมิชชั่น/สวัสดิการ"</button>${can('item_approve') ? '<label class="opt"><input type="checkbox" id="com-approve" checked> อนุมัติทันที</label>' : ''}` : '<span class="muted">งวดนี้ปิดแล้ว ส่งเข้าเงินเดือนไม่ได้</span>'}
        ${list.find(x => x.id === c.id) ? '<button data-act="com-remove">ลบชุดนี้</button>' : ''}</div>` : ''}
      ${posted.length ? `<p class="muted small">ส่งเข้าเงินเดือนแล้ว ${posted.length} คน รวม ${money(posted.reduce((t, i) => t + (+i.amount || 0), 0))} บาท (${esc(posted[0].period)} · ${posted.every(i => i.status === 'approved') ? 'อนุมัติแล้ว' : 'มีรายการรออนุมัติ'})${c.postedAt && c.updatedAt > c.postedAt ? ' · <b class="hot">แก้ไขหลังส่ง — กดส่งใหม่เพื่ออัปเดต</b>' : ''}</p>` : ''}</section>`;
  };
  function comRefresh() {
    const c = ui.comDraft, res = C.computeCommission(c);
    $('#com-pool').textContent = money(res.pool); $('#com-ach').textContent = res.achievement == null ? '—' : (res.achievement * 100).toFixed(2) + '%'; $('#com-total').textContent = money(res.totalPay);
    res.rows.forEach((r, i) => { $('#com-a-' + i).textContent = money(r.amount); $('#com-d-' + i).textContent = money(r.ded); $('#com-p-' + i).textContent = money(r.pay); });
    $('#com-ta').textContent = money(res.totalAmount); $('#com-td').textContent = money(res.totalDed); $('#com-tp').textContent = money(res.totalPay);
    $('#com-warn').innerHTML = res.warnings.map(w => `<p class="warn">${esc(w)}</p>`).join('');
  }
  AFTER.commission = () => {
    $('#com-sel').addEventListener('change', e => { ui.comId = e.target.value; ui.comDraft = null; rerender(); });
    const f = $('#com-form');
    f.addEventListener('input', e => {
      const el = e.target, c = ui.comDraft;
      if (el.dataset.com) c[el.dataset.com] = el.value;
      else if (el.dataset.row != null) c.rows[+el.dataset.row][el.dataset.k] = el.value;
      else return;
      c.dirty = true; comRefresh();
    });
    const ae = $('#com-add-emp'); if (ae) ae.addEventListener('change', e => { if (!e.target.value) return; ui.comDraft.rows.push({ empId: e.target.value, mode: 'share', pct: '', absentDays: absentOf(ui.ym, e.target.value) || '' }); rerender(); });
    const ad = $('#com-add-dept'); if (ad) ad.addEventListener('change', e => { const used = new Set(ui.comDraft.rows.map(r => r.empId)); for (const x of db().employees.filter(x => isActive(x) && x.dept === e.target.value && !used.has(x.id))) ui.comDraft.rows.push({ empId: x.id, mode: 'share', pct: '', absentDays: absentOf(ui.ym, x.id) || '' }); rerender(); });
  };
  async function comSave(quiet) {
    const c = Object.assign({}, ui.comDraft); delete c.isNew; delete c.dirty;
    c.sales = +c.sales || 0; c.ratePct = +c.ratePct || 0; c.target = +c.target || 0;
    c.rows = c.rows.map(r => ({ empId: r.empId, mode: r.mode === 'share' ? 'share' : 'pct', pct: +r.pct || 0, absentDays: +r.absentDays || 0 }));
    if (!c.name) return toast('ใส่ชื่อชุด', true);
    c.createdAt = c.createdAt || new Date().toISOString(); c.createdBy = c.createdBy || Store.me.email;
    const res = C.computeCommission(c);
    await Store.put('commissions', c, `บันทึกค่าคอม ${c.name} ${c.ym}: ยอดขาย ${c.sales} × ${c.ratePct}% = ${Math.round(res.pool)} · ${c.rows.length} คน สั่งจ่าย ${res.totalPay}`);
    ui.comDraft = JSON.parse(JSON.stringify(c)); ui.comId = c.id;
    if (!quiet) { toast('บันทึกแล้ว'); rerender(); }
    return c;
  }
  async function comPost() {
    const c = await comSave(true); if (!c) return;
    const P = $('#com-period').value || 'W2';
    if (!periodOpen(c.ym, P)) return toast(`งวด ${P} ปิดแล้ว`, true);
    const res = C.computeCommission(c), [y, m] = c.ym.split('-').map(Number), now = new Date().toISOString();
    const approve = !!($('#com-approve') && $('#com-approve').checked);
    const old = db().items.filter(i => i.commissionId === c.id);
    if (old.some(i => !periodOpen(`${i.year}-${pad(i.month)}`, i.period || 'W2'))) return toast('มีรายการค่าคอมชุดนี้อยู่ในงวดที่ปิดแล้ว ส่งใหม่ไม่ได้', true);
    const recs = res.rows.filter(r => r.pay > 0).map(r => ({ id: uid(), empId: r.empId, code: 'commission', amount: r.pay, period: P, year: y, month: m, date: today(), note: `${c.name}${r.absentDays ? ` (ขาด ${r.absentDays} วัน)` : ''}`, source: 'commission', commissionId: c.id,
      status: approve ? 'approved' : 'pending', approvedBy: approve ? Store.me.email : '', approvedAt: approve ? now : '', createdBy: Store.me.email, createdAt: now }));
    if (old.length) await Store.remove('items', old.map(i => i.id), `ลบรายการค่าคอมเดิมของ ${c.name} ${c.ym} (ส่งใหม่)`);
    if (recs.length) await Store.put('items', recs, `ส่งค่าคอม ${c.name} ${c.ym} เข้างวด ${P}: ${recs.length} คน รวม ${res.totalPay} บาท${approve ? ' (อนุมัติ)' : ''}`);
    await Store.put('commissions', Object.assign({}, c, { period: P, postedAt: new Date().toISOString() }), `บันทึกการส่งค่าคอม ${c.name} ${c.ym}`);
    ui.comDraft = null; toast(`ส่งเข้าเงินเดือนแล้ว ${recs.length} คน`); rerender();
  }

  /* ----- เบิกล่วงหน้า ----- */
  const ADV_ST = { pending: 'รออนุมัติ', approved: 'อนุมัติ', rejected: 'ไม่อนุมัติ' };
  const advOutstanding = (empId, exceptId) => db().advances.filter(a => a.empId === empId && a.id !== exceptId && (a.status === 'pending' || C.advanceBalance(a, ymNow()) > 0));
  R.advances = () => {
    const edit = lvl('advances') >= 2;
    const list = db().advances.filter(a => (!ui.advEmp || a.empId === ui.advEmp) && (!ui.advSt || a.status === ui.advSt))
      .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.no).localeCompare(String(a.no)));
    const out = db().advances.reduce((t, a) => t + C.advanceBalance(a, ymNow()), 0);
    return `<div class="bar"><select id="adv-emp" aria-label="พนักงาน">${empOptions(true).map(([v, l]) => `<option value="${esc(v)}" ${v === (ui.advEmp || '') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      <select id="adv-st" aria-label="สถานะ"><option value="">ทุกสถานะ</option>${Object.entries(ADV_ST).map(([k, l]) => `<option value="${k}" ${ui.advSt === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      ${edit ? '<button class="primary" data-act="adv-new">+ บันทึกการเบิก</button><button data-act="adv-convert">แปลงรายการเดิมเป็นเบิกล่วงหน้า</button>' : ''}</div>
      <div class="stats"><div class="stat"><span>ยอดคงค้างทั้งหมด (หลังงวด ${esc(thMonth(ymNow()))})</span><b>${money(out)}</b></div><div class="stat"><span>รออนุมัติ</span><b>${db().advances.filter(a => a.status === 'pending').length}</b></div></div>
      <p class="muted small">เงินเบิกไม่ใช่รายได้ ไม่รวมฐานประกันสังคมและรายงานรายรับ · หักคืนเป็นงวดตามตารางผ่อน · ลาออกหักยอดคงค้างจากงวดสุดท้ายก่อน · เบิกได้ไม่เกิน ${settingsNow().advance ? settingsNow().advance.maxPct : 50}% ของรายรับประจำ/เดือน และเบิกซ้อนไม่ได้ถ้ายังมียอดค้าง</p>
      <div class="scroll"><table class="stack"><thead><tr><th>เลขที่</th><th>วันที่</th><th>พนักงาน</th><th class="r">ยอดเบิก</th><th>ผ่อน</th><th>เริ่มหัก</th><th>จ่ายโดย</th><th>สถานะ</th><th class="r">หักแล้ว</th><th class="r">คงเหลือ</th><th></th></tr></thead><tbody>
      ${list.map(a => { const sch = C.advanceSchedule(a), left = C.advanceBalance(a, ymNow()); return `<tr><td>${esc(a.no)}</td><td>${thDate(a.date)}</td><td>${esc(empName(a.empId))}</td><td class="r">${money(a.amount)}</td>
        <td class="nw">${sch.length} งวด × ${money(sch[0] ? sch[0].amount : 0)}</td><td class="nw">${esc(thMonth(a.startYm))} ${esc(a.startPeriod)}</td><td>${a.payWith === 'cash' ? 'เงินสด/โอนแยก' : `พร้อมงวด ${esc(a.payWith)} ${esc(thMonth(a.payYm))}`}</td>
        <td><span class="tag ${a.status === 'approved' ? 'ok' : a.status === 'rejected' ? 'bad' : ''}">${ADV_ST[a.status]}</span>${a.approvedBy ? `<div class="small muted">${esc(a.approvedBy)}</div>` : ''}${a.override ? `<div class="small hot">เบิกซ้อน: ${esc(a.override)}</div>` : ''}</td>
        <td class="r">${a.status === 'approved' ? money(a.amount - left) : ''}</td><td class="r"><b>${a.status === 'approved' ? money(left) : ''}</b></td>
        <td class="nw"><button data-act="adv-sch" data-id="${esc(a.id)}">ตารางผ่อน</button>${edit && a.status === 'pending' ? ` <button data-act="adv-ok" data-id="${esc(a.id)}">อนุมัติ</button> <button data-act="adv-no" data-id="${esc(a.id)}">ไม่อนุมัติ</button>` : ''}${edit && a.status !== 'approved' ? ` <button data-act="adv-del" data-id="${esc(a.id)}">ลบ</button>` : ''}</td></tr>`; }).join('') || '<tr><td colspan="11">ยังไม่มีการเบิก</td></tr>'}
      </tbody></table></div>`;
  };
  AFTER.advances = () => {
    $('#adv-emp').addEventListener('change', e => { ui.advEmp = e.target.value; rerender(); });
    $('#adv-st').addEventListener('change', e => { ui.advSt = e.target.value; rerender(); });
  };
  const nextAdvNo = (date, extra = []) => { const y = String(date).slice(0, 4); const n = db().advances.concat(extra).filter(a => String(a.no).startsWith(`ADV-${y}-`)).map(a => +String(a.no).split('-')[2] || 0); return `ADV-${y}-${String((n.length ? Math.max(...n) : 0) + 1).padStart(3, '0')}`; };
  // ตรวจกติกา: เพดาน % ของรายรับประจำ, จำนวนงวด, ห้ามเบิกซ้อน (Admin ข้ามได้พร้อมเหตุผล)
  function advCheck(f) {
    const e = empById(f.empId); if (!e) return 'เลือกพนักงาน';
    const A = Object.assign({ maxPct: 50, maxInstallments: 6 }, settingsNow().advance);
    const w = C.wageAt(e, f.date) || e, monthly = (+w.salary || 0) + (+w.otherIncome || 0);
    if (!(+f.amount > 0)) return 'กรอกยอดเบิก';
    if (monthly && +f.amount > monthly * A.maxPct / 100) return `เบิกได้ไม่เกิน ${A.maxPct}% ของรายรับประจำ (${money(monthly * A.maxPct / 100)} บาท)`;
    if (!(+f.installments >= 1) || +f.installments > A.maxInstallments) return `ผ่อนได้ 1–${A.maxInstallments} งวด`;
    const open = advOutstanding(f.empId);
    if (open.length && !(can('*') && f.override)) return `ยังมีการเบิกค้าง (${open.map(a => a.no).join(', ')}) ${can('*') ? '— ถ้าจำเป็นให้กรอกเหตุผลการเบิกซ้อน' : '— ต้องให้ผู้ดูแลระบบอนุมัติการเบิกซ้อน'}`;
    return '';
  }
  async function newAdvance() {
    const fields = [{ k: 'empId', label: 'พนักงาน', type: 'select', opts: empOptions() }, { k: 'date', label: 'วันที่เบิก', type: 'date', req: true },
      { k: 'amount', label: 'ยอดเบิก (บาท)', type: 'number', req: true }, { k: 'installments', label: 'ผ่อนหัก (งวด)', type: 'number', req: true },
      { k: 'startYm', label: 'เริ่มหักเดือน', type: 'month', req: true }, { k: 'startPeriod', label: 'หักในงวด', type: 'select', opts: [['W2', 'W2 (สิ้นเดือน)'], ['W1', 'W1 (วันที่ 15)']] },
      { k: 'payWith', label: 'จ่ายเงินเบิกโดย', type: 'select', opts: [['cash', 'เงินสด/โอนแยก (ไม่ผ่านงวดเงินเดือน)'], ['W1', 'จ่ายพร้อมงวด W1 ของเดือนที่เบิก'], ['W2', 'จ่ายพร้อมงวด W2 ของเดือนที่เบิก']] },
      { k: 'note', label: 'หมายเหตุ', full: true }, ...(can('*') ? [{ k: 'override', label: 'เหตุผลการเบิกซ้อน (เฉพาะผู้ดูแลระบบ เมื่อยังมียอดค้าง)', full: true }] : [])];
    const r = await modal('บันทึกการเบิกล่วงหน้า', formHTML(fields, { empId: ui.advEmp || '', date: today(), installments: 1, startYm: addMonth(ymNow(), 0), startPeriod: 'W2', payWith: 'cash' }), [['cancel', 'ยกเลิก'], ['ok', 'บันทึก (รออนุมัติ)', 'primary']]);
    if (r.value !== 'ok') return;
    const f = readForm(r.form, fields);
    const err = advCheck(f); if (err) return toast(err, true);
    if (f.startYm < f.date.slice(0, 7)) return toast('เดือนเริ่มหักต้องไม่ก่อนเดือนที่เบิก', true);
    if (f.payWith !== 'cash' && !periodOpen(f.date.slice(0, 7), f.payWith)) return toast(`งวด ${f.payWith} ของเดือนที่เบิกปิดแล้ว ให้เลือกจ่ายแยก`, true);
    const rec = { id: uid(), no: nextAdvNo(f.date), empId: f.empId, date: f.date, amount: +f.amount, installments: +f.installments, startYm: f.startYm, startPeriod: f.startPeriod, payWith: f.payWith, payYm: f.date.slice(0, 7), note: f.note, override: f.override || '', status: 'pending', createdBy: Store.me.email, createdAt: new Date().toISOString() };
    await Store.put('advances', rec, `บันทึกการเบิกล่วงหน้า ${rec.no} ${rec.empId} ${rec.amount} บาท ผ่อน ${rec.installments} งวด${rec.override ? ` (เบิกซ้อน: ${rec.override})` : ''}`);
    toast('บันทึกแล้ว — รออนุมัติ'); rerender();
  }
  async function decideAdvance(id, ok) {
    const a = db().advances.find(x => x.id === id);
    if (ok && a.createdBy === Store.me.email && isGAS && !can('*')) return toast('ผู้บันทึกอนุมัติการเบิกของตนเองไม่ได้', true);
    if (ok) { const open = advOutstanding(a.empId, a.id).filter(x => x.status === 'approved'); if (open.length && !a.override) return toast(`ยังมีการเบิกค้าง (${open.map(x => x.no).join(', ')}) อนุมัติซ้อนไม่ได้`, true); }
    await Store.put('advances', Object.assign({}, a, { status: ok ? 'approved' : 'rejected', approvedBy: Store.me.email, approvedAt: new Date().toISOString() }), `${ok ? 'อนุมัติ' : 'ไม่อนุมัติ'}การเบิกล่วงหน้า ${a.no}`);
    rerender();
  }
  function advSchedule(id) {
    const a = db().advances.find(x => x.id === id), sch = C.advanceSchedule(a); let left = +a.amount;
    modal(`ตารางผ่อน ${a.no} · ${empName(a.empId)}`, `<table><tr><th>งวด</th><th>เดือน</th><th class="r">หัก</th><th class="r">คงเหลือ</th><th>สถานะงวด</th></tr>${sch.map(x => { left = Math.round((left - x.amount) * 100) / 100; return `<tr><td>${x.k}/${sch.length}</td><td>${esc(thMonth(x.ym))} ${x.period}</td><td class="r">${money(x.amount)}</td><td class="r">${money(left)}</td><td>${STATUS[pStatus(x.ym, x.period)]}</td></tr>`; }).join('')}</table>`);
  }
  // แปลงรายการรายได้ที่เคยบันทึกแทนการเบิก → ทะเบียนเบิกล่วงหน้า (ลบรายการรายได้เดิมในงวดที่ยังเปิด)
  async function convertAdvances() {
    const codes = ['other_income', 'allowance', 'bonus', 'commission', 'ot'];
    const items = db().items.filter(i => codes.includes(i.code)).sort((a, b) => `${b.year}${pad(b.month)}`.localeCompare(`${a.year}${pad(a.month)}`));
    const ym = i => `${i.year}-${pad(i.month)}`;
    if (!items.length) return toast('ไม่มีรายการรายได้ที่บันทึกเอง');
    const r = await modal('แปลงรายการเดิมเป็นเบิกล่วงหน้า', `<p class="muted">เลือกรายการรายได้ที่จริง ๆ คือเงินเบิก ระบบจะสร้างการเบิก (จ่ายพร้อมงวดเดิม ไม่นับเป็นรายได้) แล้วลบรายการรายได้เดิม · รายการในงวดที่ปิดแล้วแปลงไม่ได้ (ยอดในงวดนั้นเก็บไว้แล้ว)</p>
      <div class="bar"><label>ผ่อนหัก <input type="number" id="cv-n" value="1" min="1" style="width:80px"> งวด</label><label>เริ่มหัก <select id="cv-start"><option value="same">เดือนเดียวกับรายการ</option><option value="next">เดือนถัดไป</option></select></label></div>
      <div class="scroll" style="max-height:50vh"><table><tr><th></th><th>งวด</th><th>พนักงาน</th><th>รายการ</th><th class="r">บาท</th><th>หมายเหตุ</th></tr>${items.map(i => { const open = periodOpen(ym(i), i.period || 'W2'); return `<tr class="${/เบิก/.test(i.note || '') ? 'warn' : ''}"><td><input type="checkbox" class="cv" value="${esc(i.id)}" ${open ? '' : 'disabled'} ${open && /เบิก/.test(i.note || '') ? 'checked' : ''} aria-label="เลือก"></td><td class="nw">${esc(thMonth(ym(i)))} ${esc(i.period || 'W2')}${open ? '' : ' <span class="tag">ปิดแล้ว</span>'}</td><td>${esc(empName(i.empId))}</td><td>${esc(C.itemName(i.code))}</td><td class="r">${money(i.amount)}</td><td>${esc(i.note || '')}</td></tr>`; }).join('')}</table></div>`, [['cancel', 'ยกเลิก'], ['ok', 'แปลงรายการที่เลือก', 'primary']]);
    if (r.value !== 'ok') return;
    const ids = [...r.form.querySelectorAll('input.cv:checked')].map(x => x.value), n = Math.max(1, +r.form.querySelector('#cv-n').value || 1), next = r.form.querySelector('#cv-start').value === 'next';
    if (!ids.length) return toast('ยังไม่ได้เลือก', true);
    const now = new Date().toISOString(), approve = can('*'), recs = [];
    for (const id of ids) {
      const i = db().items.find(x => x.id === id), d = `${ym(i)}-${pad(Math.min(28, +String(i.date || '').slice(8, 10) || 1))}`;
      const rec = { id: uid(), no: '', empId: i.empId, date: d, amount: +i.amount, installments: n, startYm: next ? addMonth(ym(i), 1) : ym(i), startPeriod: 'W2', payWith: i.period || 'W2', payYm: ym(i), note: `แปลงจากรายการ ${C.itemName(i.code)}${i.note ? ` (${i.note})` : ''}`, convertedFrom: i.id,
        status: approve ? 'approved' : 'pending', approvedBy: approve ? Store.me.email : '', approvedAt: approve ? now : '', createdBy: Store.me.email, createdAt: now };
      rec.no = nextAdvNo(d, recs); recs.push(rec);
    }
    await Store.put('advances', recs, `แปลงรายการรายได้ ${recs.length} รายการเป็นเบิกล่วงหน้า${approve ? ' (อนุมัติ)' : ' (รออนุมัติ)'}`);
    await Store.remove('items', ids, `ลบรายการรายได้ที่แปลงเป็นเบิกล่วงหน้า ${ids.length} รายการ`);
    toast(`แปลงแล้ว ${recs.length} รายการ${approve ? '' : ' — รออนุมัติในหน้าเบิกล่วงหน้า'}`); rerender();
  }

  /* ----- ยอดหักรายคน ----- */
  R.deductions = () => {
    const y = ui.ym.slice(0, 4);
    const emps = db().employees.filter(e => !C.ENDED.includes(e.status) || e.endDate >= `${y}-01-01`);
    ui.dedEmp = ui.dedEmp && empById(ui.dedEmp) ? ui.dedEmp : (emps[0] || {}).id;
    const months = Array.from({ length: 12 }, (_, i) => `${y}-${pad(i + 1)}`).filter(m => m <= ymNow() || m <= ui.ym);
    const data = months.map(m => [m, monthCats(m, ui.dedEmp)]).filter(([, c]) => c);
    const cols = DEDUCT_CATS;
    const tot = k => data.reduce((s, [, c]) => s + (c['d_' + k] || 0), 0);
    const all = db().employees.filter(isActive).map(e => [e, monthCats(ui.ym, e.id)]).filter(([, c]) => c);
    return monthBar('') + dedGrid() + `<div class="bar"><select id="ded-emp" aria-label="พนักงาน">${emps.map(e => `<option value="${esc(e.id)}" ${e.id === ui.dedEmp ? 'selected' : ''}>${esc(e.id)} ${esc(C.displayName(e))}</option>`).join('')}</select></div>
      ${(() => { const adv = db().advances.filter(a => a.empId === ui.dedEmp && a.status === 'approved'); const left = adv.reduce((t, a) => t + C.advanceBalance(a, ymNow()), 0); return adv.length ? `<p class="warn">เบิกล่วงหน้าคงเหลือ <b>${money(left)}</b> บาท (${adv.filter(a => C.advanceBalance(a, ymNow()) > 0).map(a => esc(a.no)).join(', ') || 'ผ่อนครบแล้ว'})</p>` : ''; })()}
      <h2>${esc(empName(ui.dedEmp))} · ยอดหักปี ${+y + 543}</h2>
      <div class="stats">${cols.map(([k, l]) => `<div class="stat"><span>${l}</span><b>${money(tot(k))}</b></div>`).join('')}</div>
      <div class="scroll"><table><thead><tr><th>เดือน</th>${cols.map(c => `<th class="r">${c[1]}</th>`).join('')}<th class="r">รวมหัก</th></tr></thead><tbody>
      ${data.map(([m, c]) => `<tr><td>${esc(thMonth(m))}</td>${cols.map(([k]) => `<td class="r">${c['d_' + k] ? money(c['d_' + k]) : ''}</td>`).join('')}<td class="r"><b>${money(cols.reduce((s, [k]) => s + (c['d_' + k] || 0), 0))}</b></td></tr>`).join('') || `<tr><td colspan="${cols.length + 2}">ไม่มีข้อมูล</td></tr>`}
      <tr class="tot"><td>รวมทั้งปี</td>${cols.map(([k]) => `<td class="r">${money(tot(k))}</td>`).join('')}<td class="r">${money(cols.reduce((s, [k]) => s + tot(k), 0))}</td></tr></tbody></table></div>
      <h2>ทุกคน · ${esc(thMonth(ui.ym))}</h2>
      <div class="scroll"><table><thead><tr><th>พนักงาน</th>${cols.map(c => `<th class="r">${c[1]}</th>`).join('')}<th class="r">รวมหัก</th></tr></thead><tbody>
      ${all.map(([e, c]) => `<tr><td>${esc(e.id)} ${esc(C.displayName(e))}</td>${cols.map(([k]) => `<td class="r">${c['d_' + k] ? money(c['d_' + k]) : ''}</td>`).join('')}<td class="r"><b>${money(cols.reduce((s, [k]) => s + (c['d_' + k] || 0), 0))}</b></td></tr>`).join('')}</tbody></table></div>`;
  };
  // กรอกรายการหักทั้งเดือนในตารางเดียว (สร้างเป็นรายการเงินได้/หัก ที่มาจากตาราง)
  const GRID_CODES = [['advance', 'เบิกล่วงหน้า'], ['water', 'ค่าน้ำ'], ['electric', 'ค่าไฟ'], ['late', 'หักมาสาย (เพิ่มเติม)'], ['tax', 'ภาษี'], ['other', 'หักอื่นๆ']];
  const gridItem = (empId, code, ym, P) => db().items.find(i => i.source === 'grid' && i.empId === empId && i.code === code && `${i.year}-${pad(i.month)}` === ym && i.period === P);
  function dedGrid() {
    if (!can('items')) return '';
    const P = ui.dedP || 'W2', open = periodOpen(ui.ym, P);
    const emps = db().employees.filter(isActive).sort((a, b) => String(a.dept || '').localeCompare(String(b.dept || ''), 'th') || String(a.id).localeCompare(String(b.id)));
    const live = computeMonth(ui.ym);
    const auto = (id, code) => { const r = live.rows.find(x => x.empId === id); return r ? r.w2.deductions.filter(d => d.code === code).reduce((s, d) => s + d.amount, 0) : 0; };
    const st = it => it ? (it.status === 'approved' ? '' : ' pending') : '';
    return `<section class="panel"><h2>กรอกรายการหัก · ${esc(thMonth(ui.ym))}</h2>
      <div class="bar"><label>งวดที่หัก <select id="ded-p"><option value="W2" ${P === 'W2' ? 'selected' : ''}>W2 (สิ้นเดือน)</option><option value="W1" ${P === 'W1' ? 'selected' : ''}>W1 (วันที่ 15)</option></select></label>
      ${open ? `<button class="primary" data-act="ded-save">บันทึกตาราง</button>${can('item_approve') || can('*') ? '<label><input type="checkbox" id="ded-approve" checked> อนุมัติทันที</label>' : ''}` : '<span class="muted">งวดนี้ปิดแล้ว แก้ไขไม่ได้</span>'}</div>
      <p class="muted small">ใส่ยอดเป็นบาท ช่องว่าง = ไม่หัก · ประกันสังคม กองทุนสงเคราะห์ และหักมาสายจากเวลาสแกน ระบบคิดให้เอง (แสดงไว้ให้ดู) · ช่องสีเหลือง = รออนุมัติ</p>
      <div class="scroll"><table class="dedgrid"><thead><tr><th>พนักงาน</th>${GRID_CODES.map(c => `<th class="r">${c[1]}</th>`).join('')}<th class="r muted">ประกันสังคม</th><th class="r muted">กองทุนฯ</th><th class="r muted">มาสาย (สแกน)</th></tr></thead><tbody>
      ${emps.map(e => `<tr><td>${esc(e.id)} ${esc(C.displayName(e))}</td>${GRID_CODES.map(([c]) => { const it = gridItem(e.id, c, ui.ym, P); return `<td class="r"><input class="num${st(it)}" type="number" min="0" step="any" inputmode="decimal" data-emp="${esc(e.id)}" data-code="${c}" value="${it ? esc(it.amount) : ''}" ${open ? '' : 'disabled'} aria-label="${esc(C.displayName(e))} ${c}"></td>`; }).join('')}
        <td class="r muted">${money(auto(e.id, 'sso'))}</td><td class="r muted">${money(auto(e.id, 'welfare'))}</td><td class="r muted">${money(auto(e.id, 'late_auto'))}</td></tr>`).join('')}
      </tbody></table></div></section>`;
  }
  async function saveDedGrid() {
    const P = ui.dedP || 'W2'; if (!periodOpen(ui.ym, P)) return toast(`งวด ${P} ปิดแล้ว`, true);
    const [y, m] = ui.ym.split('-').map(Number), approve = !!($('#ded-approve') && $('#ded-approve').checked), now = new Date().toISOString();
    const put = [], del = [];
    for (const inp of document.querySelectorAll('table.dedgrid input[data-code]')) {
      const v = inp.value.trim() === '' ? 0 : Number(inp.value), old = gridItem(inp.dataset.emp, inp.dataset.code, ui.ym, P);
      if (isNaN(v) || v < 0) return toast('ใส่ตัวเลขที่ไม่ติดลบ', true);
      if (!v) { if (old) del.push(old.id); continue; }
      if (old && +old.amount === v && (old.status === 'approved' || !approve)) continue;
      put.push(Object.assign({}, old || { id: uid(), createdBy: Store.me.email, createdAt: now, source: 'grid' }, { empId: inp.dataset.emp, code: inp.dataset.code, amount: v, period: P, year: y, month: m, date: today(), note: 'กรอกจากตารางยอดหัก',
        status: approve ? 'approved' : 'pending', approvedBy: approve ? Store.me.email : '', approvedAt: approve ? now : '' }));
    }
    if (!put.length && !del.length) return toast('ไม่มีอะไรเปลี่ยน');
    if (put.length) await Store.put('items', put, `บันทึกตารางยอดหัก ${ui.ym} ${P}: ${put.length} รายการ${approve ? ' (อนุมัติ)' : ''}`);
    for (const id of del) await Store.remove('items', id, `ลบยอดหักจากตาราง ${ui.ym} ${P}`);
    toast(`บันทึกแล้ว ${put.length} รายการ${del.length ? ` · ลบ ${del.length}` : ''}`); rerender();
  }
  AFTER.deductions = () => {
    const dp = $('#ded-p'); if (dp) dp.addEventListener('change', e => { ui.dedP = e.target.value; rerender(); }); $('#ded-emp').addEventListener('change', e => { ui.dedEmp = e.target.value; rerender(); }); };

  /* ----- รายงาน ----- */
  const REPORTS = { breakdown: 'รายรับ-รายจ่ายรายคน', register: 'Payroll register', deductions: 'รายงานรายการหัก', cost: 'สรุปค่าใช้จ่าย', annual: 'สรุปรายปีรายคน', leave: 'สรุปการลา', leave_emp: 'รายงานการลารายคน (กำหนดช่วงวันที่)', leave_month: 'สรุปการลารายเดือน พนักงานทั้งหมด (กำหนดช่วงวันที่)' };
  function reportData(kind) {
    const w1 = periodRows(ui.ym, 'W1'), w2 = periodRows(ui.ym, 'W2');
    const pick = (rows, id) => rows.find(r => r.empId === id);
    const ids = [...new Set([...w1.rows, ...w2.rows].map(r => r.empId))];
    if (kind === 'breakdown') {
      const cats = [...INCOME_CATS.map(c => ['i_' + c[0], c[1]]), ['gross', 'รวมรายรับ'], ...DEDUCT_CATS.map(c => ['d_' + c[0], c[1]]), ...UNPAID_CATS.map(c => ['d_' + c[0], c[1]]), ['ded', 'รวมรายจ่าย'], ['net', 'รับสุทธิ (W1 + W2)']];
      return [['รหัส', 'ชื่อ', 'ประเภท', ...cats.map(c => c[1])], ...ids.map(id => {
        const c = monthCats(ui.ym, id), r = pick(w2.rows, id) || pick(w1.rows, id);
        c.gross = INCOME_CATS.reduce((s, k) => s + (c['i_' + k[0]] || 0), 0);
        c.ded = [...DEDUCT_CATS, ...UNPAID_CATS].reduce((s, k) => s + (c['d_' + k[0]] || 0), 0);
        return [id, r.name, TYPE[r.type], ...cats.map(([k]) => c[k] || 0)];
      })];
    }
    if (kind === 'register') {
      const H = ['รหัส', 'ชื่อ', 'ประเภท', 'W1 สุทธิ', 'W2 เงินได้', 'W2 หัก', 'W2 สุทธิ', 'สุทธิทั้งเดือน', 'ประกันสังคม'];
      return [H, ...ids.map(id => { const a = pick(w1.rows, id), b = pick(w2.rows, id) || a; return [id, (a || b).name, TYPE[(a || b).type], a ? a.w1.net : 0, b.w2.gross, b.w2.deduct, b.w2.net, (a ? a.w1.net : 0) + b.w2.net, b.sso]; })];
    }
    if (kind === 'deductions') {
      const all = ids.map(id => { const a = pick(w1.rows, id), b = pick(w2.rows, id); return { id, name: (a || b).name, d: [...(a ? a.w1.deductions : []), ...(b ? b.w2.deductions : [])].filter(x => x.code !== 'paid_w1') }; });
      const codes = [...new Set(all.flatMap(x => x.d.map(l => l.code)))];
      const label = c => C.itemName(c) !== c ? C.itemName(c) : ({ sso: 'ประกันสังคม', welfare: 'กองทุนสงเคราะห์', leave: 'หักลา', sunday: 'หักวันอาทิตย์', holiday: 'หักวันหยุดร้าน', absent: 'ขาดงาน', late_auto: 'มาสาย (อัตโนมัติ)', not_employed: 'นอกช่วงจ้าง' }[c] || c);
      return [['รหัส', 'ชื่อ', ...codes.map(label), 'รวม'], ...all.map(x => [x.id, x.name, ...codes.map(c => x.d.filter(l => l.code === c).reduce((s, l) => s + l.amount, 0) || ''), x.d.reduce((s, l) => s + l.amount, 0)])];
    }
    if (kind === 'cost') {
      const reduce = new Set(['leave', 'sunday', 'holiday', 'absent', 'not_employed', 'paid_w1']);
      let wages = 0, ot = 0, extra = 0, sso = 0, welfare = 0, other = 0, net = 0;
      for (const id of ids) {
        const a = pick(w1.rows, id), b = pick(w2.rows, id);
        for (const [row, p] of [[a, 'w1'], [b, 'w2']]) {
          if (!row) continue;
          for (const l of row[p].earnings) { if (l.code === 'salary_w1') continue; if (l.code === 'ot_hours' || l.code === 'ot') ot += l.amount; else if (['salary', 'other_fixed', 'wage'].includes(l.code)) wages += l.amount; else extra += l.amount; }
          for (const l of row[p].deductions) { if (reduce.has(l.code)) { if (l.code !== 'paid_w1') wages -= l.amount; } else if (l.code === 'sso') sso += l.amount; else if (l.code === 'welfare') welfare += l.amount; else other += l.amount; }
          net += row[p].net;
        }
      }
      return [['รายการ', 'บาท'], ['ค่าจ้าง/เงินเดือน (หลังหักวันลา/อาทิตย์)', wages], ['OT', ot], ['คอมมิชชัน/โบนัส/เงินได้อื่น', extra], ['รวมค่าจ้างที่ต้องจ่าย', wages + ot + extra], ['ประกันสังคมส่วนลูกจ้าง (หักจากพนักงาน)', sso], ['ประกันสังคมส่วนนายจ้าง (ประมาณการเท่าส่วนลูกจ้าง — ตรวจอัตราจริง)', sso], ['กองทุนสงเคราะห์ลูกจ้าง (หักจากพนักงาน)', welfare], ['รายการหักอื่น (เบิกล่วงหน้า/น้ำ/ไฟ ฯลฯ)', other], ['จ่ายสุทธิให้พนักงาน (W1 + W2)', net], ['ต้นทุนนายจ้างโดยประมาณ', wages + ot + extra + sso]];
    }
    if (kind === 'annual') {
      const y = ui.ym.slice(0, 4);
      const months = Array.from({ length: 12 }, (_, i) => `${y}-${pad(i + 1)}`);
      const map = {};
      for (const ym of months) {
        if (ym > ymNow() && ym > ui.ym) break;
        for (const P of ['W1', 'W2']) for (const r of periodRows(ym, P).rows) { map[r.empId] = map[r.empId] || { name: r.name, m: {} }; map[r.empId].m[ym] = (map[r.empId].m[ym] || 0) + r[P.toLowerCase()].net; }
      }
      return [['รหัส', 'ชื่อ', ...months.map(m => m.slice(5)), 'รวมทั้งปี'], ...Object.entries(map).map(([id, x]) => [id, x.name, ...months.map(m => x.m[m] || ''), Object.values(x.m).reduce((a, b) => a + b, 0)])];
    }
    if (kind === 'leave_emp' || kind === 'leave_month') {
      const { from, to } = repRange(), types = settingsNow().leaveTypes.map(t => t.name);
      const L = db().leaves.filter(l => l.date >= from && l.date <= to && (!ui.repEmp || l.empId === ui.repEmp) && (kind === 'leave_emp' ? (ui.repAllSt || l.status === 'approved') : l.status === 'approved'));
      const extra = [...new Set(L.map(l => l.type))].filter(t => !types.includes(t)), allT = types.concat(extra);
      if (kind === 'leave_emp') {
        const rows = L.slice().sort((a, b) => String(a.empId).localeCompare(String(b.empId)) || a.date.localeCompare(b.date))
          .map(l => [thDate(l.date), l.empId, empName(l.empId), l.type, Number(l.days) || 0, { approved: 'อนุมัติ', pending: 'รออนุมัติ', rejected: 'ไม่อนุมัติ' }[l.status] || l.status, l.source === 'scan' ? 'จากเวลาสแกน' : 'บันทึก', l.note || '']);
        const tot = allT.map(t => ['', '', `รวม ${t}`, '', L.filter(l => l.type === t && l.status === 'approved').reduce((a, l) => a + Number(l.days), 0), '', '', '']).filter(r => r[4]);
        return [['วันที่', 'รหัส', 'ชื่อ', 'ประเภท', 'วัน', 'สถานะ', 'ที่มา', 'หมายเหตุ'], ...rows, ...tot];
      }
      const months = []; for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = addMonth(m, 1)) months.push(m);
      const emps = db().employees.filter(e => (!ui.repEmp || e.id === ui.repEmp) && (L.some(l => l.empId === e.id) || !C.ENDED.includes(e.status)))
        .sort((a, b) => String(a.dept || '').localeCompare(String(b.dept || ''), 'th') || String(a.id).localeCompare(String(b.id)));
      const sumOf = (id, f) => L.filter(l => l.empId === id && f(l)).reduce((a, l) => a + Number(l.days), 0);
      const body = emps.map(e => [e.id, C.displayName(e), e.dept || '', ...allT.map(t => sumOf(e.id, l => l.type === t)), sumOf(e.id, () => true), ...months.map(m => sumOf(e.id, l => l.date.startsWith(m)))]);
      const total = ['', 'รวมทั้งหมด', '', ...body[0] ? body[0].slice(3).map((_, i) => body.reduce((a, r) => a + r[3 + i], 0)) : []];
      return [['รหัส', 'ชื่อ', 'แผนก', ...allT, 'รวม (วัน)', ...months.map(m => `เดือน ${thMonth(m)}`)], ...body, total];
    }
    if (kind === 'leave') {
      const s = settingsNow(); const y = ui.ym.slice(0, 4);
      return [['รหัส', 'ชื่อ', ...s.leaveTypes.map(t => `${t.name} (เดือนนี้)`), ...s.leaveTypes.map(t => `${t.name} (ทั้งปี)`)], ...db().employees.filter(e => !C.ENDED.includes(e.status)).map(e => {
        const L = db().leaves.filter(l => l.empId === e.id && l.status === 'approved');
        const sumT = (t, pre) => L.filter(l => l.type === t && l.date.startsWith(pre)).reduce((a, l) => a + Number(l.days), 0);
        return [e.id, C.displayName(e), ...s.leaveTypes.map(t => sumT(t.name, ui.ym) || ''), ...s.leaveTypes.map(t => sumT(t.name, y) || '')];
      })];
    }
  }
  // ช่วงวันที่ของรายงานการลา (ค่าเริ่มต้น = เดือนที่เลือก)
  function repRange() { const from = ui.repFrom || `${ui.ym}-01`, to = ui.repTo || `${ui.ym}-${pad(C.daysInMonth(...ui.ym.split('-').map(Number)))}`; return from <= to ? { from, to } : { from: to, to: from }; }
  R.reports = () => {
    const data = reportData(ui.report);
    const isLeave = /^leave_/.test(ui.report), { from, to } = repRange();
    const isNum = v => typeof v === 'number', fmt = v => isLeave ? (v ? num(v) : '') : money(v);
    return monthBar(`<select id="rep-kind">${Object.entries(REPORTS).map(([k, l]) => `<option value="${k}" ${k === ui.report ? 'selected' : ''}>${l}</option>`).join('')}</select><button data-act="rep-csv">ส่งออก CSV</button><button data-act="rep-xlsx">ส่งออก XLSX</button>${isGAS ? '<button data-act="rep-sheet">สร้าง Google Sheet ใน Drive</button>' : ''}<button data-act="rep-print">พิมพ์ / PDF</button>`) +
      (isLeave ? `<div class="bar"><label>ตั้งแต่ <input type="date" id="rep-from" value="${from}"></label><label>ถึง <input type="date" id="rep-to" value="${to}"></label>
        <select id="rep-emp" aria-label="พนักงาน">${empOptions(true).map(([v, l]) => `<option value="${esc(v)}" ${v === (ui.repEmp || '') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
        ${ui.report === 'leave_emp' ? `<label class="opt"><input type="checkbox" id="rep-allst" ${ui.repAllSt ? 'checked' : ''}> รวมใบลาที่รออนุมัติ/ไม่อนุมัติ</label>` : ''}</div>` : '') +
      `<h2>${REPORTS[ui.report]} · ${isLeave ? `${thDate(from)} – ${thDate(to)}` : esc(thMonth(ui.ym))}</h2><div class="scroll"><table class="${data[0].length > 5 ? '' : 'stack'}"><thead><tr>${data[0].map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>
      ${data.slice(1).map(r => `<tr class="${/^รวม/.test(r[1] || r[2] || '') ? 'tot' : ''}">${r.map(v => `<td class="${isNum(v) ? 'r' : ''}">${isNum(v) ? fmt(v) : esc(v)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${data[0].length}">ไม่มีข้อมูล</td></tr>`}</tbody></table></div>`;
  };
  AFTER.reports = () => {
    $('#rep-kind').addEventListener('change', e => { ui.report = e.target.value; rerender(); });
    for (const [sel, k, chk] of [['#rep-from', 'repFrom'], ['#rep-to', 'repTo'], ['#rep-emp', 'repEmp'], ['#rep-allst', 'repAllSt', true]]) { const el = $(sel); if (el) el.addEventListener('change', e => { ui[k] = chk ? e.target.checked : e.target.value; rerender(); }); }
  };

  /* ----- ตั้งค่า ----- */
  const SET_FIELDS = [
    { k: 'effectiveFrom', label: 'มีผลตั้งแต่', type: 'date', req: true }, { k: 'note', label: 'หมายเหตุ/อ้างอิงอนุมัติ', full: true },
    { k: 'dayDivisor', label: 'หารเงินเดือนเป็นรายวันด้วย (วัน)', type: 'number' }, { k: 'hoursPerDay', label: 'ชั่วโมงทำงาน/วัน (คิด OT)', type: 'number' },
    { k: 'freeSundaysPerMonth', label: 'อาทิตย์ที่ไม่หักต่อเดือน', type: 'number', hint: 'ชีตเดิม: 4 อาทิตย์ หัก 2, 5 อาทิตย์ หัก 3' },
    { k: 'ot.multiplier', label: 'OT เท่าของค่าจ้างต่อชั่วโมง', type: 'number', hint: 'ชีตเดิมใช้ 1 เท่า — ตรวจกฎหมายแรงงาน' }, { k: 'ot.roundStep', label: 'ปัดเศษ OT ทีละ (บาท)', type: 'number' },
    { k: 'ot.roundMode', label: 'วิธีปัด OT', type: 'select', opts: [['round', 'ปัดใกล้สุด'], ['floor', 'ปัดลง'], ['ceil', 'ปัดขึ้น'], ['none', 'ไม่ปัด']] },
    { k: 'ot.minMinutes', label: 'OT ขั้นต่ำ (นาทีหลังเลิกงาน)', type: 'number' }, { k: 'ot.blockMinutes', label: 'นับ OT ทีละ (นาที)', type: 'number' },
    { k: 'sso.enabled', label: 'ประกันสังคม', type: 'check', text: 'เปิดใช้' }, { k: 'sso.ratePct', label: 'อัตราประกันสังคม (%)', type: 'number', hint: 'ตรวจอัตราจากสำนักงานประกันสังคมก่อนใช้' },
    { k: 'sso.minBase', label: 'ฐานค่าจ้างขั้นต่ำ', type: 'number' }, { k: 'sso.maxBase', label: 'ฐานค่าจ้างสูงสุด (เพดาน)', type: 'number' },
    { k: 'sso.includeOtherIncome', label: 'ฐานประกันสังคม/กองทุนสงเคราะห์', type: 'check', text: 'รวมเบี้ยเลี้ยงด้วย (ปกติ: ใช้ค่าแรงพื้นฐานเท่านั้น)' },
    { k: 'sso.prorate', label: 'ฐานตามวันที่ได้รับค่าจ้าง', type: 'check', text: 'หักวันลา/อาทิตย์ออกจากฐาน (ชีตเดิม)' },
    { k: 'sso.roundMode', label: 'ปัดเศษประกันสังคม', type: 'select', opts: [['none', 'ไม่ปัด'], ['round', 'ปัดใกล้สุด'], ['floor', 'ปัดลง'], ['ceil', 'ปัดขึ้น']] },
    { k: 'welfare.enabled', label: 'กองทุนสงเคราะห์ลูกจ้าง', type: 'check', text: 'เปิดใช้ (เมื่อยืนยันการบังคับใช้)' }, { k: 'welfare.ratePct', label: 'อัตรากองทุนสงเคราะห์ (%)', type: 'number' },
    { k: 'w1.cutoffDay', label: 'งวดแรกถึงวันที่', type: 'number' }, { k: 'w1.pct', label: 'จ่ายงวดแรกกี่ % ของค่าจ้างที่เกิดขึ้นจริง', type: 'number', hint: '100 = จ่ายตามวันทำงานจริง 1–15' },
    { k: 'w1.roundStep', label: 'ปัดเศษงวดแรกทีละ (บาท)', type: 'number' }, { k: 'w1.roundMode', label: 'วิธีปัดงวดแรก', type: 'select', opts: [['floor', 'ปัดลง'], ['round', 'ปัดใกล้สุด'], ['ceil', 'ปัดขึ้น']] },
    { k: 'late.graceMinutes', label: 'ผ่อนผันสาย (นาที)', type: 'number' }, { k: 'late.perOccurrence', label: 'หักสายต่อครั้ง (บาท)', type: 'number', hint: '0 = กรอกเองเป็นรายการ "มาสาย"' }, { k: 'late.perMinute', label: 'หักสายต่อนาที (บาท)', type: 'number' },
    { k: 'netRound.step', label: 'ปัดยอดสุทธิทีละ (บาท)', type: 'number' }, { k: 'netRound.mode', label: 'วิธีปัดยอดสุทธิ', type: 'select', opts: [['round', 'ปัดใกล้สุด'], ['floor', 'ปัดลง'], ['none', 'ไม่ปัด']] },
    { k: 'payday.shiftBackOnSunday', label: 'วันจ่ายตรงอาทิตย์', type: 'check', text: 'เลื่อนก่อน 1 วัน' }, { k: 'payday.shiftBackOnHoliday', label: 'วันจ่ายตรงวันหยุด', type: 'check', text: 'เลื่อนก่อน 1 วัน' },
    { k: 'absence.deductUnexcusedMonthly', label: 'รายเดือน: วันที่ไม่มีสแกนและไม่มีใบลา', type: 'check', text: 'หักเป็นขาดงาน' },
    { k: 'sundayWorkCountsForDaily', label: 'รายวัน: มาทำงานวันอาทิตย์', type: 'check', text: 'นับเป็นวันทำงาน' },
    { k: 'dailyPaidSundays', label: 'รายวัน: ค่าแรงพิเศษ (วันอาทิตย์) ต่อเดือน (วัน)', type: 'number' },
    { k: 'ot.autoApprove', label: 'OT จากเวลาออกหลังเลิกงาน', type: 'check', text: 'อนุมัติอัตโนมัติ' },
    { k: 'advance.maxPct', label: 'เบิกล่วงหน้าได้ไม่เกิน (% ของรายรับประจำ/เดือน)', type: 'number' }, { k: 'advance.maxInstallments', label: 'ผ่อนเบิกล่วงหน้าได้สูงสุด (งวด)', type: 'number' },
    { k: 'attendance.dupMinutes', label: 'สแกนซ้ำภายใน (นาที) ใช้เวลาแรกสุด', type: 'number' },
    { k: 'attendance.lunchFrom', label: 'ช่วงสแกนพักเที่ยง เริ่ม', type: 'time' }, { k: 'attendance.lunchTo', label: 'ช่วงสแกนพักเที่ยง ถึง', type: 'time' },
    { k: 'attendance.lunchTarget', label: 'เวลาพักเที่ยงหลัก (ใช้เลือกเมื่อสแกนหลายครั้ง)', type: 'time' },
    { k: 'attendance.breakInMaxMin', label: 'เข้าหลังพักต้องไม่เกิน (นาที หลังเวลาพัก)', type: 'number' },
    { k: 'attendance.outFrom', label: 'ช่วงสแกนออกงาน เริ่ม', type: 'time' },
    { k: 'attendance.halfDayOutFrom', label: 'ออกก่อนเวลา ตั้งแต่เวลานี้ = ลาครึ่งวัน (ก่อนหน้า = ลาเต็มวัน)', type: 'time' },
    { k: 'attendance.lateHalfDayFrom', label: 'เข้างานตั้งแต่เวลานี้ = ลาครึ่งวัน', type: 'time' },
    { k: 'attendance.earlyOutGraceMin', label: 'ออกก่อนเลิกงานไม่เกิน (นาที) ไม่นับเป็นลา', type: 'number' },
    { k: 'attendance.autoLeaveType', label: 'ประเภทลาที่สร้างจากเวลาสแกน', type: 'select', opts: C.DEFAULT_SETTINGS.leaveTypes.map(t => t.name) }
  ];
  const getP = (o, k) => k.split('.').reduce((a, x) => a == null ? a : a[x], o);
  const setP = (o, k, v) => { const ks = k.split('.'); let t = o; for (const x of ks.slice(0, -1)) t = t[x] = Object.assign({}, t[x]); t[ks[ks.length - 1]] = v; };
  R.settings = () => {
    const vers = db().settings.slice().sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
    const cur = C.deepMerge(C.DEFAULT_SETTINGS, vers.find(v => v.id === ui.setId) || vers[0]); ui.setId = cur.id;
    const usedBy = db().periods.filter(p => p.snapshot && p.snapshot.settingsId === cur.id).length;
    const flat = Object.fromEntries(SET_FIELDS.map(f => [f.k.replace(/\./g, '__'), getP(cur, f.k)]));
    return `<div class="bar"><label for="set-ver">เวอร์ชันกติกา</label><select id="set-ver">${vers.map(v => `<option value="${esc(v.id)}" ${v.id === cur.id ? 'selected' : ''}>มีผล ${thDate(v.effectiveFrom)} (${esc(v.id)})</option>`).join('')}</select>${lvl('settings') >= 2 ? '<button data-act="set-new">+ สร้างเวอร์ชันใหม่</button>' : ''}</div>
      ${usedBy ? `<p class="note">เวอร์ชันนี้ถูกใช้ในงวดที่อนุมัติแล้ว ${usedBy} งวด (ไม่กระทบ snapshot) ควรสร้างเวอร์ชันใหม่ที่มีผลวันถัดไปแทนการแก้</p>` : ''}
      <p class="note">ค่าเริ่มต้นเลียนแบบสูตรในชีตปี 2026 อัตรากฎหมาย (ประกันสังคม, OT, กองทุนสงเคราะห์) ต้องให้ผู้รับผิดชอบตรวจจากแหล่งทางการก่อนใช้จริง และลาป่วยตามกฎหมายแรงงานโดยทั่วไปได้รับค่าจ้าง — ชีตเดิมหักทุกประเภท</p>
      <section class="panel" id="set-form">${formHTML(SET_FIELDS.map(f => Object.assign({}, f, { k: f.k.replace(/\./g, '__') })), flat)}
      <h3>ประเภทการลา</h3><table><tr><th>ประเภท</th><th>รายเดือน: หักเงิน</th><th>รายวัน: จ่ายค่าแรง</th></tr>${cur.leaveTypes.map((t, i) => `<tr><td><input name="lt-name-${i}" value="${esc(t.name)}" aria-label="ชื่อประเภทลา"></td><td><input type="checkbox" name="lt-dm-${i}" ${t.deductMonthly ? 'checked' : ''} aria-label="หักรายเดือน"></td><td><input type="checkbox" name="lt-pd-${i}" ${t.paidDaily ? 'checked' : ''} aria-label="จ่ายรายวัน"></td></tr>`).join('')}
      <tr><td><input name="lt-name-${cur.leaveTypes.length}" placeholder="เพิ่มประเภทใหม่" aria-label="ประเภทลาใหม่"></td><td><input type="checkbox" name="lt-dm-${cur.leaveTypes.length}" aria-label="หักรายเดือน"></td><td><input type="checkbox" name="lt-pd-${cur.leaveTypes.length}" aria-label="จ่ายรายวัน"></td></tr></table>
      <h3>กลุ่มเวลา (กะ)</h3><table><tr><th>รหัส</th><th>ชื่อ</th><th>เช็กอินตั้งแต่</th><th>เช็กอินไม่เกิน (หลังนี้ = สาย)</th><th>พัก (นาที)</th><th>เลิกงาน</th></tr>${cur.groups.map((g, i) => `<tr><td>${esc(g.id)}</td><td><input name="g-name-${i}" value="${esc(g.name)}" aria-label="ชื่อกลุ่ม"></td><td><input type="time" name="g-from-${i}" value="${esc(g.checkinFrom)}" aria-label="เช็กอินตั้งแต่"></td><td><input type="time" name="g-to-${i}" value="${esc(g.checkinTo)}" aria-label="เช็กอินไม่เกิน"></td><td><input type="number" name="g-lunch-${i}" value="${esc(g.lunchMin)}" aria-label="พัก"></td><td><input type="time" name="g-end-${i}" value="${esc(g.end)}" aria-label="เลิกงาน"></td></tr>`).join('')}</table>
      ${lvl('settings') >= 2 ? '<div class="bar"><button class="primary" data-act="set-save">บันทึกเวอร์ชันนี้</button></div>' : '<p class="muted">ดูได้อย่างเดียว</p>'}</section>
      ${can('*') ? '' : '<!--'}<section class="panel"><h2>สำรองข้อมูล</h2><p class="muted">ส่งออกข้อมูลทั้งหมดเป็น JSON เพื่อเก็บสำรอง หรือย้ายระหว่างเครื่อง${isGAS ? ' (ข้อมูลหลักอยู่ใน Google Sheet ใน Drive แล้ว)' : ''}</p>
      <div class="bar"><button data-act="backup">ส่งออก JSON</button><label class="btn">นำเข้า JSON<input type="file" id="restore" accept=".json" hidden></label>${isGAS ? '' : '<button data-act="reset-demo">ล้างและโหลดข้อมูลตัวอย่างใหม่</button>'}</div></section>${can('*') ? '' : '-->'}`;
  };
  /* ----- ผู้ใช้และสิทธิ์ ----- */
  const LV = ['ไม่เห็น', 'ดูได้', 'แก้ไขได้'];
  const CUSTOM_ROLES = ['HR', 'Payroll', 'Approver'];
  const lvSel = (name, v, extra = '', disabled = false) => `<select name="${name}" ${disabled ? 'disabled' : ''} aria-label="ระดับสิทธิ์">${extra}${LV.map((l, i) => `<option value="${i}" ${String(v) === String(i) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  R.users = () => {
    const edit = lvl('users') >= 2, users = db().users.filter(u => !String(u.id).startsWith('role:'));
    const roleAcc = r => C.resolveAccess(r, db().users, null);
    const overrides = u => Object.entries(u.access || {}).filter(([, v]) => v !== '' && v != null);
    return `<section class="panel"><h2>สิทธิ์ตามบทบาท</h2>
      <p class="muted">กำหนดว่าแต่ละบทบาท ไม่เห็น / ดูได้ / แก้ไขได้ ในแต่ละส่วน · ผู้ดูแลระบบแก้ไขได้ทุกอย่างเสมอ และเจ้าของสคริปต์เป็นผู้ดูแลระบบเสมอ · บทบาทพนักงานเห็นเฉพาะสลิปของตนเอง</p>
      <div class="scroll"><table id="role-tbl"><thead><tr><th>ส่วนของระบบ</th><th>ผู้ดูแลระบบ</th>${CUSTOM_ROLES.map(r => `<th>${esc(ROLES[r])}</th>`).join('')}</tr></thead><tbody>
      ${C.AREAS.map(([k, l]) => `<tr><td>${esc(l)}</td><td class="muted">แก้ไขได้</td>${CUSTOM_ROLES.map(r => `<td>${lvSel(`ra-${r}-${k}`, roleAcc(r)[k], '', !edit)}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div>${edit ? '<div class="bar"><button class="primary" data-act="role-save">บันทึกสิทธิ์ตามบทบาท</button><button data-act="role-reset">คืนค่าเริ่มต้น</button></div>' : ''}</section>
      <section class="panel"><h2>ผู้ใช้</h2>${isGAS ? '' : '<p class="muted">โหมดตัวอย่าง: สลับบทบาทได้ที่มุมขวาบน ในโหมด Google Apps Script ระบบอ่านอีเมลผู้ใช้และใช้ตารางนี้</p>'}
      <table class="stack"><thead><tr><th>อีเมล</th><th>บทบาท</th><th>รหัสพนักงาน (ดูสลิปตนเอง)</th><th>สิทธิ์เฉพาะคน</th><th></th></tr></thead><tbody>
      ${users.map(u => `<tr><td>${esc(u.email)}</td><td>${edit ? `<select data-chg="user-role" data-id="${esc(u.id)}" aria-label="บทบาท">${Object.entries(ROLES).filter(([k]) => can('*') || k !== 'Admin' || u.role === 'Admin').map(([k, l]) => `<option value="${k}" ${k === u.role ? 'selected' : ''}>${l}</option>`).join('')}</select>` : esc(ROLES[u.role] || u.role)}</td><td>${esc(u.empId || '')}</td>
        <td>${overrides(u).map(([k, v]) => `<span class="tag">${esc((C.AREAS.find(a => a[0] === k) || [k, k])[1])}: ${LV[v]}</span>`).join('') || '<span class="muted">ตามบทบาท</span>'}</td>
        <td class="nw">${edit && !['Admin', 'Employee'].includes(u.role) ? `<button data-act="user-access" data-id="${esc(u.id)}">ปรับสิทธิ์</button> ` : ''}${edit ? `<button data-act="user-del" data-id="${esc(u.id)}">ลบ</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5">ยังไม่มีผู้ใช้</td></tr>'}</tbody></table>
      ${edit ? `<div class="bar"><input id="u-email" type="email" placeholder="อีเมล Google" aria-label="อีเมล"><select id="u-role" aria-label="บทบาท">${Object.entries(ROLES).filter(([k]) => can('*') || k !== 'Admin').map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select><input id="u-emp" placeholder="รหัสพนักงาน" aria-label="รหัสพนักงาน"><button data-act="user-add">เพิ่มผู้ใช้</button></div>` : ''}</section>`;
  };
  async function saveRoles(reset) {
    const recs = CUSTOM_ROLES.map(r => {
      const access = {};
      if (!reset) for (const [k] of C.AREAS) { const el = document.querySelector(`[name="ra-${r}-${k}"]`); if (el) access[k] = +el.value; }
      return Object.assign({}, db().users.find(u => u.id === 'role:' + r) || {}, { id: 'role:' + r, type: 'role', role: r, access: reset ? {} : access });
    });
    const diff = recs.flatMap(rec => C.AREAS.filter(([k]) => (C.resolveAccess(rec.role, db().users, null)[k]) !== (reset ? C.ROLE_ACCESS[rec.role][k] : rec.access[k])).map(([k, l]) => `${ROLES[rec.role]} ${l}: ${LV[reset ? C.ROLE_ACCESS[rec.role][k] : rec.access[k]]}`));
    if (!diff.length) return toast('ไม่มีอะไรเปลี่ยน');
    await Store.put('users', recs, `${reset ? 'คืนค่าสิทธิ์ตามบทบาทเริ่มต้น' : 'ปรับสิทธิ์ตามบทบาท'}: ${diff.slice(0, 12).join(', ')}${diff.length > 12 ? ' …' : ''}`);
    toast('บันทึกสิทธิ์แล้ว'); rerender();
  }
  async function editUserAccess(id) {
    const u = db().users.find(x => x.id === id); if (!u) return;
    const base = C.resolveAccess(u.role, db().users, null), cur = u.access || {};
    const r = await modal(`สิทธิ์เฉพาะ ${u.email}`, `<p class="muted">บทบาท ${esc(ROLES[u.role])} · เลือก "ตามบทบาท" เพื่อใช้ค่าของบทบาท</p><table>${C.AREAS.map(([k, l]) => `<tr><td>${esc(l)}</td><td>${lvSel(`ua-${k}`, cur[k] ?? '', `<option value="" ${cur[k] == null || cur[k] === '' ? 'selected' : ''}>ตามบทบาท (${LV[base[k]]})</option>`)}</td></tr>`).join('')}</table>`, [['cancel', 'ยกเลิก'], ['ok', 'บันทึก', 'primary']]);
    if (r.value !== 'ok') return;
    const access = {};
    for (const [k] of C.AREAS) { const v = r.form.querySelector(`[name="ua-${k}"]`).value; if (v !== '') access[k] = +v; }
    const desc = Object.entries(access).map(([k, v]) => `${(C.AREAS.find(a => a[0] === k) || [k, k])[1]}: ${LV[v]}`).join(', ') || 'ตามบทบาททั้งหมด';
    await Store.put('users', Object.assign({}, u, { access }), `ปรับสิทธิ์เฉพาะคน ${u.email}: ${desc}`);
    toast('บันทึกแล้ว'); rerender();
  }

  AFTER.settings = () => {
    $('#set-ver').addEventListener('change', e => { ui.setId = e.target.value; rerender(); });
    if ($('#restore')) $('#restore').addEventListener('change', async e => {
      const f = e.target.files[0]; if (!f) return;
      let data; try { data = JSON.parse(await f.text()); } catch (er) { return toast('ไฟล์ JSON ไม่ถูกต้อง', true); }
      if (!await confirmBox('นำเข้าข้อมูลสำรอง', 'ข้อมูลที่มี id ตรงกันจะถูกแทนที่ ดำเนินการต่อ?')) return;
      for (const c of COLLS) if (Array.isArray(data[c]) && c !== 'audit') await Store.put(c, data[c], `นำเข้าข้อมูลสำรอง ${c}`);
      toast('นำเข้าแล้ว'); rerender();
    });
  };
  async function saveSettings(asNew) {
    const root = $('#set-form');
    const vers = db().settings;
    const base = vers.find(v => v.id === ui.setId) || C.DEFAULT_SETTINGS;
    const f = readForm(root, SET_FIELDS.map(x => Object.assign({}, x, { k: x.k.replace(/\./g, '__') })));
    const rec = JSON.parse(JSON.stringify(C.deepMerge(C.DEFAULT_SETTINGS, base)));
    for (const x of SET_FIELDS) { const v = f[x.k.replace(/\./g, '__')]; if (v !== '' && v !== undefined) setP(rec, x.k, v); }
    rec.leaveTypes = [];
    for (let i = 0; root.querySelector(`[name="lt-name-${i}"]`); i++) { const n = root.querySelector(`[name="lt-name-${i}"]`).value.trim(); if (n) rec.leaveTypes.push({ name: n, deductMonthly: root.querySelector(`[name="lt-dm-${i}"]`).checked, paidDaily: root.querySelector(`[name="lt-pd-${i}"]`).checked }); }
    rec.groups = rec.groups.map((g, i) => ({ id: g.id, name: root.querySelector(`[name="g-name-${i}"]`).value, checkinFrom: root.querySelector(`[name="g-from-${i}"]`).value, checkinTo: root.querySelector(`[name="g-to-${i}"]`).value, lunchMin: Number(root.querySelector(`[name="g-lunch-${i}"]`).value) || 0, end: root.querySelector(`[name="g-end-${i}"]`).value }));
    if (asNew) {
      const r = await modal('สร้างเวอร์ชันกติกาใหม่', `<label for="nv-date">มีผลตั้งแต่</label><input type="date" id="nv-date" value="${C.ymd(...ui.ym.split('-').map(Number), 1)}"><label for="nv-note">เหตุผล/อ้างอิงอนุมัติ</label><input id="nv-note">`, [['cancel', 'ยกเลิก'], ['ok', 'สร้าง', 'primary']]);
      if (r.value !== 'ok') return;
      rec.effectiveFrom = r.form.querySelector('#nv-date').value; rec.note = r.form.querySelector('#nv-note').value;
      rec.id = 'v' + rec.effectiveFrom + '-' + uid().slice(-4);
      if (vers.some(v => v.effectiveFrom === rec.effectiveFrom)) return toast('มีเวอร์ชันวันที่นี้แล้ว', true);
    }
    await Store.put('settings', rec, `${asNew ? 'สร้าง' : 'แก้'}กติกาคำนวณ ${rec.id} มีผล ${rec.effectiveFrom}`);
    ui.setId = rec.id; toast('บันทึกกติกาแล้ว'); rerender();
  }

  /* ----- Audit ----- */
  R.audit = () => `<h2>ประวัติการใช้งาน (ล่าสุด 300 รายการ)</h2><div class="scroll"><table class="stack"><thead><tr><th>เวลา</th><th>ผู้ใช้</th><th>การกระทำ</th><th>ข้อมูล</th><th>รายการ</th></tr></thead><tbody>
    ${db().audit.slice(-300).reverse().map(a => `<tr><td>${new Date(a.at).toLocaleString('th-TH')}</td><td>${esc(a.user)}</td><td>${esc(a.action)}</td><td>${esc(a.entity)}</td><td class="small">${esc(a.ids)}</td></tr>`).join('')}</tbody></table></div>`;

  /* ================= Actions ================= */
  const ACT = {
    month: el => { ui.ym = addMonth(ui.ym, Number(el.dataset.k)); rerender(); },
    period: el => { ui.period = el.dataset.p; rerender(); },
    'att-sort': el => { const k = el.dataset.k; ui.attSort = ui.attSort && ui.attSort.k === k ? { k, dir: -ui.attSort.dir } : { k, dir: 1 }; rerender(); },
    'att-clear-all': clearAttendance,
    'att-clear': () => { ui.attDept = ui.attFlt = ui.attDay = ui.attEmp = ''; rerender(); },
    'emp-sort': el => { const k = el.dataset.k; ui.empSort = ui.empSort && ui.empSort.k === k ? { k, dir: -ui.empSort.dir } : { k, dir: 1 }; rerender(); },
    'lv-bulk': el => bulkLeave(el.dataset.op), 'wage-adjust': adjustWage, 'com-save': () => comSave(false), 'com-post': comPost,
    'com-new': () => { ui.comDraft = { id: uid(), ym: ui.ym, name: `ค่าคอมชุดที่ ${comList().length + 1}`, sales: '', ratePct: 2.5, target: '', period: 'W2', rows: [], isNew: true }; ui.comId = ui.comDraft.id; rerender(); },
    'com-copy': () => { const prev = db().commissions.filter(x => x.ym === addMonth(ui.ym, -1)); if (!prev.length) return toast('เดือนก่อนไม่มีข้อมูล', true); const src = prev.find(x => x.name === ui.comDraft.name) || prev[0]; Object.assign(ui.comDraft, { name: src.name, ratePct: src.ratePct, period: src.period, rows: src.rows.filter(r => isActive(empById(r.empId) || {})).map(r => ({ empId: r.empId, mode: r.mode, pct: r.pct, absentDays: absentOf(ui.ym, r.empId) || '' })) }); toast(`คัดลอก ${ui.comDraft.rows.length} คนจาก ${src.name}`); rerender(); },
    'com-del-row': el => { ui.comDraft.rows.splice(+el.dataset.i, 1); rerender(); },
    'com-absent': () => { for (const r of ui.comDraft.rows) r.absentDays = absentOf(ui.ym, r.empId) || ''; rerender(); },
    'com-remove': async () => { const c = ui.comDraft; if (db().items.some(i => i.commissionId === c.id && !periodOpen(`${i.year}-${pad(i.month)}`, i.period))) return toast('ส่งเข้างวดที่ปิดแล้ว ลบไม่ได้', true); if (!await confirmBox('ลบชุดค่าคอม', `ลบ ${c.name} และรายการที่ส่งเข้าเงินเดือน (ถ้ามี)?`)) return; const its = db().items.filter(i => i.commissionId === c.id).map(i => i.id); if (its.length) await Store.remove('items', its, `ลบรายการค่าคอม ${c.name}`); await Store.remove('commissions', c.id, `ลบชุดค่าคอม ${c.name} ${c.ym}`); ui.comDraft = null; ui.comId = null; rerender(); }, 'adv-new': newAdvance, 'adv-convert': convertAdvances, 'adv-sch': el => advSchedule(el.dataset.id), 'adv-ok': el => decideAdvance(el.dataset.id, true), 'adv-no': el => decideAdvance(el.dataset.id, false),
    'adv-del': async el => { const a = db().advances.find(x => x.id === el.dataset.id); if (await confirmBox('ลบการเบิก', `ลบ ${a.no}?`)) { await Store.remove('advances', a.id, `ลบการเบิกล่วงหน้า ${a.no}`); rerender(); } }, 'ded-save': saveDedGrid, 'wage-import': importWages,
    'wage-csv': () => exportBox('salary-history.csv', C.toCSV([['มีผลตั้งแต่', 'รหัส', 'ชื่อ', 'ค่าแรงพื้นฐาน', 'รายรับอื่นๆ', 'เหตุผล', 'โดย'], ...db().employees.flatMap(e => (e.wageHistory || []).map(w => [w.effectiveFrom, e.id, C.displayName(e), w.salary, w.otherIncome, w.reason, w.by]))])),
    'emp-edit': el => editEmployee(el.dataset.id), 'emp-del': el => deleteEmployee(el.dataset.id), 'emp-hist': el => empHistory(el.dataset.id), 'emp-import': importEmployees, 'emp-export': exportEmployees,
    'att-add': () => editAttendance(), 'att-edit': el => editAttendance(el.dataset.id),
    'att-ot-all': async () => {
      const list = db().attendance.filter(a => a.date.startsWith(ui.ym) && a.otSuggested > 0 && (a.otApproved === null || a.otApproved === undefined));
      if (!list.length) return toast('ไม่มี OT ที่รอตรวจ');
      if (!await confirmBox('อนุมัติ OT', `อนุมัติ OT ตามเวลาออกจากเครื่องสแกน ${list.length} วัน รวม ${num(list.reduce((s, a) => s + a.otSuggested, 0))} ชม.`)) return;
      await Store.put('attendance', list.map(a => Object.assign({}, a, { otApproved: a.otSuggested, otApprovedBy: Store.me.email })), `อนุมัติ OT ${ui.ym} ${list.length} วัน`); rerender();
    },
    'scan-confirm': confirmScan, 'scan-cancel': () => { scanState = null; rerender(); },
    'hol-edit': el => editHoliday(el.dataset.date), 'leave-add': addLeave,
    'leave-ok': async el => { const l = db().leaves.find(x => x.id === el.dataset.id); await Store.put('leaves', Object.assign({}, l, { status: 'approved', approvedBy: Store.me.email }), `อนุมัติลา ${l.empId} ${l.date}`); rerender(); },
    'leave-no': async el => { const l = db().leaves.find(x => x.id === el.dataset.id); await Store.put('leaves', Object.assign({}, l, { status: 'rejected', approvedBy: Store.me.email }), `ไม่อนุมัติลา ${l.empId} ${l.date}`); rerender(); },
    'leave-del': async el => { if (await confirmBox('ลบใบลา', 'ยืนยันลบ')) { await Store.remove('leaves', el.dataset.id, 'ลบใบลา'); rerender(); } },
    'p-detail': el => payrollDetail(el.dataset.id), 'p-approve': approvePeriod, 'p-lock': lockPeriod, 'p-reopen': reopenPeriod, 'p-export': exportPeriod, 'p-adjust': adjustNext,
    'item-add': () => editItem(), 'item-edit': el => editItem(el.dataset.id),
    'item-ok': async el => {
      const i = db().items.find(x => x.id === el.dataset.id);
      const def = C.ITEM_CODES.deduction.find(c => c.code === i.code);
      if (def && def.needsEvidence && !i.evidence) return toast('ค่าความเสียหายต้องมีหลักฐานก่อนอนุมัติ', true);
      if (i.createdBy === Store.me.email && isGAS && !can('*')) return toast('ผู้กรอกอนุมัติรายการของตนเองไม่ได้', true);
      await Store.put('items', Object.assign({}, i, { status: 'approved', approvedBy: Store.me.email, approvedAt: new Date().toISOString() }), `อนุมัติรายการ ${C.itemName(i.code)} ${i.amount} ของ ${i.empId}`); rerender();
    },
    'item-del': async el => { if (await confirmBox('ลบรายการ', 'ยืนยันลบรายการนี้')) { await Store.remove('items', el.dataset.id, 'ลบรายการเงินได้/หัก'); rerender(); } },
    'slip-p': el => { ui.slipPeriod = el.dataset.p; rerender(); },
    print: () => { try { window.print(); } catch (e) { toast('พิมพ์ไม่ได้ในหน้านี้', true); } },
    'slip-csv': () => {
      const P = ui.slipPeriod, p = P.toLowerCase(), v = periodRows(ui.ym, P);
      const rows = [['งวด', 'รหัส', 'ชื่อ', 'ประเภท', 'รายการ', 'บาท']];
      for (const r of v.rows) { if (ui.slipEmp && r.empId !== ui.slipEmp) continue; for (const l of r[p].earnings) rows.push([`${ui.ym} ${P}`, r.empId, r.name, 'รายได้', l.name, l.amount]); for (const l of r[p].deductions) rows.push([`${ui.ym} ${P}`, r.empId, r.name, 'หัก', l.name, l.amount]); rows.push([`${ui.ym} ${P}`, r.empId, r.name, 'สุทธิ', '', r[p].net]); }
      exportBox(`slips-${ui.ym}-${P}.csv`, C.toCSV(rows));
    },
    'rep-print': () => window.print(),
    'rep-csv': () => exportBox(`${ui.report}-${/^leave_/.test(ui.report) ? repRange().from + '_' + repRange().to : ui.ym}.csv`, C.toCSV(reportData(ui.report))),
    'rep-xlsx': () => {
      if (!window.XLSX) return toast('โหลดไลบรารี XLSX ไม่ได้ — ใช้ CSV', true);
      try { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(reportData(ui.report)), ui.report); XLSX.writeFile(wb, `${ui.report}-${ui.ym}.xlsx`); Store.log('ส่งออก XLSX', ui.report); } catch (e) { toast('ดาวน์โหลดไม่ได้ในหน้านี้ — ใช้ CSV แล้วคัดลอก', true); }
    },
    'rep-sheet': async () => { const url = await gas('apiExportSheet', `${REPORTS[ui.report]} ${ui.ym}`, reportData(ui.report)); modal('สร้างแล้ว', `<p><a href="${esc(url)}" target="_blank" rel="noopener">เปิด Google Sheet</a></p>`); },
    'set-save': () => saveSettings(false), 'set-new': () => saveSettings(true),
    'user-add': async () => { const email = $('#u-email').value.trim().toLowerCase(); if (!/^\S+@\S+$/.test(email)) return toast('อีเมลไม่ถูกต้อง', true); await Store.put('users', { id: email, email, role: $('#u-role').value, empId: $('#u-emp').value.trim() }, `เพิ่มผู้ใช้ ${email}`); rerender(); },
    'role-save': () => saveRoles(false), 'role-reset': async () => { if (await confirmBox('คืนค่าเริ่มต้น', 'สิทธิ์ของทุกบทบาทจะกลับเป็นค่าเริ่มต้น (สิทธิ์เฉพาะคนยังอยู่)')) saveRoles(true); },
    'user-access': el => editUserAccess(el.dataset.id),
    'user-del': async el => { if (await confirmBox('ลบผู้ใช้', el.dataset.id)) { await Store.remove('users', el.dataset.id, 'ลบผู้ใช้'); rerender(); } },
    backup: () => exportBox(`payroll-backup-${today()}.json`, JSON.stringify(Object.fromEntries(COLLS.map(c => [c, db()[c]])), null, 1)),
    'reset-demo': async () => { if (await confirmBox('ล้างข้อมูลในเบราว์เซอร์', 'ข้อมูลทั้งหมดในโหมดตัวอย่างจะถูกแทนที่ด้วยข้อมูลตัวอย่าง')) { for (const c of COLLS) Store.db[c] = []; seedDemo(); Store.db.settings.push(JSON.parse(JSON.stringify(C.DEFAULT_SETTINGS))); Store.save(); rerender(); } }
  };
  const CHG = {
    'user-role': async el => { const u = db().users.find(x => x.id === el.dataset.id); await Store.put('users', Object.assign({}, u, { role: el.value }), `เปลี่ยนบทบาท ${u.email} เป็น ${ROLES[el.value]}`); toast('บันทึกแล้ว'); rerender(); },
    'emp-more': el => { ui.empMore = el.checked; localStorage.setItem('mst-emp-more', el.checked ? '1' : '0'); rerender(); },
    'emp-status': el => { const v = el.value; ui.empStatus = el.checked ? [...new Set([...ui.empStatus, v])] : ui.empStatus.filter(x => x !== v); rerender(); },
    'lv-sel': el => { el.checked ? ui.lvSel.add(el.value) : ui.lvSel.delete(el.value); const c = $('#lv-count'); if (c) c.textContent = `เลือก ${ui.lvSel.size} รายการ`; },
    'lv-all': el => { for (const l of leaveList()) el.checked ? ui.lvSel.add(l.id) : ui.lvSel.delete(l.id); rerender(); },
    'att-ot': async el => { const a = db().attendance.find(x => x.id === el.dataset.id); await Store.put('attendance', Object.assign({}, a, { otApproved: el.value === '' ? null : Number(el.value), otApprovedBy: Store.me.email }), `อนุมัติ OT ${a.id} = ${el.value || 'ล้าง'}`); toast('บันทึก OT แล้ว'); },
    'scan-map': el => { scanState.map[el.dataset.k] = Number(el.value); renderScanMap(); }
  };
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]'); if (!el || !el.dataset.act || !ACT[el.dataset.act]) return;
    e.preventDefault();
    Promise.resolve(ACT[el.dataset.act](el, e)).catch(err => { console.error(err); toast('ผิดพลาด: ' + (err && err.message || err), true); });
  });
  document.addEventListener('change', e => {
    const el = e.target;
    if (el.id === 'ym') { if (el.value) { ui.ym = el.value; rerender(); } return; }
    if (el.id === 'role-switch') { Store.me.role = el.value; Store.me.empId = el.value === 'Employee' ? (db().employees[0] || {}).id : ''; try { localStorage.setItem(LS + '.role', el.value); } catch (er) { } return rerender(); }
    if (el.dataset && el.dataset.chg && CHG[el.dataset.chg]) Promise.resolve(CHG[el.dataset.chg](el)).catch(err => toast('ผิดพลาด: ' + (err.message || err), true));
  });
  addEventListener('hashchange', route);

  /* ================= ข้อมูลตัวอย่าง (ชื่อสมมุติ) ================= */
  function seedDemo() {
    const D = Store.db;
    const emp = (id, nick, fn, ln, type, group, dept, sal, other, daily, scan, sun) => ({ id, nickname: nick, firstName: fn, lastName: ln, type, group, dept, salary: sal, otherIncome: other, dailyRate: daily, scanId: scan, deductSundays: sun, ssoEnabled: true, status: type === 'daily' ? 'ทดลองงาน' : 'พนักงานประจำ', startDate: +scan % 2 ? '2021-12-01' : '2023-03-01', birthDate: scan.slice(-1) < '4' ? `199${scan.slice(-1)}-12-1${scan.slice(-1)}` : '1988-05-10', payMethod: 'เงินสด', wageHistory: [{ effectiveFrom: +scan % 2 ? '2021-12-01' : '2023-03-01', salary: sal, otherIncome: other, dailyRate: daily, reason: 'ค่าจ้างเริ่มต้น', by: 'ตัวอย่าง' }] });
    D.employees = [
      emp('900101', 'เอ', 'สมชาย', 'ตัวอย่าง', 'monthly', 'tech', 'ช่าง', 12000, 5000, 0, '101', true),
      emp('900102', 'บี', 'สมศักดิ์', 'ทดลอง', 'monthly', 'tech', 'ช่าง', 11500, 4500, 0, '102', true),
      emp('900103', 'ซี', 'วิชัย', 'สมมุติ', 'monthly', 'tech', 'ช่าง', 10000, 3800, 0, '103', true),
      emp('900104', 'ดี', 'สุดา', 'ตัวอย่าง', 'monthly', 'office', 'พนักงานขาย', 11000, 3800, 0, '104', false),
      emp('900105', 'อี', 'มาลี', 'ทดลอง', 'monthly', 'office', 'บัญชี', 10000, 2500, 0, '105', false),
      emp('770101', 'เอฟ', 'ธนา', 'ฝึกงาน', 'daily', 'tech', 'นักศึกษาฝึกงาน', 7500, 0, 0, '201', false),
      emp('770102', 'จี', 'นภา', 'สมมุติ', 'daily', 'maid', 'แม่บ้าน', 9000, 2400, 0, '202', false)
    ];
    D.employees[6].ssoEnabled = true;
    D.holidays = [
      { id: 'H2026-12-05', date: '2026-12-05', name: 'วันพ่อแห่งชาติ (ตัวอย่าง)', kind: 'วันหยุดตามประเพณี', deductDaily: false, deductMonthly: false, reason: 'ข้อมูลตัวอย่าง' },
      { id: 'H2026-12-10', date: '2026-12-10', name: 'วันรัฐธรรมนูญ (ตัวอย่าง)', kind: 'วันหยุดตามประเพณี', deductDaily: false, deductMonthly: false, reason: 'ข้อมูลตัวอย่าง' },
      { id: 'H2026-12-31', date: '2026-12-31', name: 'วันสิ้นปี (ตัวอย่าง)', kind: 'วันหยุดร้าน', deductDaily: true, deductMonthly: false, reason: 'ข้อมูลตัวอย่าง' }
    ];
    // สร้างสแกนตัวอย่าง พ.ย. 2026 – 18 ธ.ค. 2026
    let seed = 7; const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
    const att = [];
    const hm = m => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
    for (const [y, m, last] of [[2026, 11, 30], [2026, 12, 18]]) {
      for (let d = 1; d <= last; d++) {
        const ds = C.ymd(y, m, d); if (C.dow(ds) === 0 || D.holidays.some(h => h.date === ds)) continue;
        for (const e of D.employees) {
          if (rnd() < 0.04) continue; // ขาด/ลา
          const g = C.DEFAULT_SETTINGS.groups.find(x => x.id === e.group);
          const inM = (+g.checkinFrom.slice(0, 2)) * 60 + (+g.checkinFrom.slice(3)) + Math.floor(rnd() * 14) + (rnd() < 0.08 ? 15 : 0);
          const outM = 17 * 60 + 30 + Math.floor(rnd() * 15) + (rnd() < 0.2 ? 60 + Math.floor(rnd() * 40) : 0);
          const lunchOut = 12 * 60 + Math.floor(rnd() * 15);
          att.push({ scanId: e.scanId, dateTime: `${ds} ${hm(inM)}` }, { scanId: e.scanId, dateTime: `${ds} ${hm(lunchOut)}` }, { scanId: e.scanId, dateTime: `${ds} ${hm(lunchOut + 40 + Math.floor(rnd() * 6))}` });
          if (!(d === 9 && e.id === '900103')) att.push({ scanId: e.scanId, dateTime: `${ds} ${hm(outM)}` });
        }
      }
    }
    D.attendance = C.buildAttendance(att, D.employees, [C.DEFAULT_SETTINGS], []).records.map(r => Object.assign(r, { otApproved: r.date < '2026-12-01' ? r.otSuggested : null }));
    D.leaves = [
      { id: 'L1', empId: '900101', date: '2026-11-10', type: 'ลาป่วย', days: 1, status: 'approved', note: 'ตัวอย่าง' },
      { id: 'L2', empId: '900104', date: '2026-12-03', type: 'ลากิจ', days: 1, status: 'approved', note: 'ตัวอย่าง' },
      { id: 'L3', empId: '900102', date: '2026-12-17', type: 'ลาพักร้อน', days: 0.5, status: 'pending', note: 'ตัวอย่าง' }
    ];
    const it = (id, empId, y, m, period, code, amount, status, note) => ({ id, empId, year: y, month: m, period, code, amount, status, note, createdBy: 'ตัวอย่าง', approvedBy: status === 'approved' ? 'ตัวอย่าง' : '' });
    D.items = [
      it('I1', '900101', 2026, 11, 'W2', 'commission', 650, 'approved', 'ยอดขายยาง'), it('I2', '900102', 2026, 11, 'W1', 'advance', 2000, 'approved', 'เบิก W1'),
      it('I3', '900101', 2026, 11, 'W2', 'water', 180, 'approved'), it('I4', '900101', 2026, 11, 'W2', 'electric', 240, 'approved'),
      it('I5', '900103', 2026, 12, 'W1', 'advance', 1500, 'approved', 'เบิก W1'), it('I6', '900104', 2026, 12, 'W2', 'commission', 900, 'pending', 'รอยืนยันยอด'),
      it('I7', '900102', 2026, 12, 'W2', 'damage', 300, 'pending', 'ไม่มีหลักฐาน — อนุมัติไม่ได้')
    ];
    D.audit = [{ id: 'a0', at: new Date().toISOString(), user: 'ระบบ', action: 'สร้างข้อมูลตัวอย่าง (ชื่อสมมุติ)', entity: 'demo', ids: '', count: 0 }];
  }

  /* ================= Boot ================= */
  Store.load().then(() => {
    if (Store.me.role === 'Employee') ui.slipPeriod = 'W1';
    route();
    $('#boot').remove();
  }).catch(err => { $('#boot').textContent = 'โหลดข้อมูลไม่สำเร็จ: ' + (err && err.message || err); });
}
