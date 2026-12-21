// รวมไฟล์ใน src/ เป็นหน้าเดียว: dist/index.html (เปิดเองได้/โหมดตัวอย่าง) และ apps-script/Index.html (Google Apps Script)
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, 'src', f), 'utf8');
const html = read('index.template.html')
  .replace('/*STYLE*/', () => read('style.css'))
  .replace('/*CALC*/', () => read('calc.js'))
  .replace('/*APP*/', () => read('app.js'));
fs.writeFileSync(path.join(root, 'dist', 'index.html'), html);
fs.writeFileSync(path.join(root, 'apps-script', 'Index.html'), html);
console.log('built', html.length, 'bytes');
