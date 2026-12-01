/* =====================================================================
   SIMPAN OTOMATIS KE FILE .json DI KOMPUTER (Chrome/Edge, File System Access API)
   - Tautan file disimpan per audit di IndexedDB (iso21001_files_v1), bukan di data audit.
   - Setiap kali data tersimpan di browser (persist), audit yang tertaut ikut ditulis ke filenya.
   - Setelah aplikasi dibuka ulang, browser meminta izin lagi: cukup satu klik "Lanjutkan".
   Catatan: file ini digabung sebelum app.js; fungsi app.js (A, DB, esc, toast, render, …)
   hanya dipanggil di dalam fungsi, tidak saat dimuat.
   ===================================================================== */
const FS_DB = 'iso21001_files_v1';
const FSX = { h:{}, perm:{}, written:{}, err:{}, at:{}, busy:false, again:false, opened:null, ready:false };

function fsSupported(){ return typeof window.showSaveFilePicker === 'function' && !!window.isSecureContext; }
function fsLinked(id){ return !!(id && FSX.h[id]); }

/** Jalankan fn(store, out) dalam satu transaksi IndexedDB; hasil = out */
function fsIdb(mode, fn){
  return new Promise((res, rej) => {
    let q; try { q = indexedDB.open(FS_DB, 1); } catch (e) { rej(e); return; }
    q.onupgradeneeded = () => q.result.createObjectStore('h');
    q.onerror = () => rej(q.error);
    q.onsuccess = () => {
      const db = q.result, tx = db.transaction('h', mode), out = {};
      fn(tx.objectStore('h'), out);
      tx.oncomplete = () => { db.close(); res(out); };
      tx.onerror = tx.onabort = () => { db.close(); rej(tx.error); };
    };
  });
}
const fsIdbPut = (id, h) => fsIdb('readwrite', st => st.put(h, id)).catch(() => { /* tautan tetap berlaku selama halaman terbuka */ });
const fsIdbDel = id => fsIdb('readwrite', st => st.delete(id)).catch(() => {});

async function fsInit(){
  if (!fsSupported() || !window.indexedDB) return;
  let all = {};
  try {
    all = await fsIdb('readonly', (st, out) => {
      const c = st.openCursor();
      c.onsuccess = () => { const cur = c.result; if (cur) { out[cur.key] = cur.value; cur.continue(); } };
    });
  } catch (e) { return; }
  for (const [id, h] of Object.entries(all)) {
    if (!DB.audits[id]) { fsIdbDel(id); continue; }
    FSX.h[id] = h;
    try { FSX.perm[id] = await h.queryPermission({ mode:'readwrite' }); } catch (e) { FSX.perm[id] = 'prompt'; }
  }
  FSX.ready = true;
  fsShow();
  // Tampilkan ajakan "Lanjutkan" bila audit yang terbuka punya tautan; jangan ganggu bila pengguna sedang mengetik.
  const a = A(), ae = document.activeElement;
  if (a && fsLinked(a.id) && (!ae || ae === document.body)) { const y = window.scrollY; render(); window.scrollTo(0, y); }
  fsFlush();
}

function auditJSONText(a){ return JSON.stringify({ app:'audit-iso21001', format:1, audit:a }, null, 1); }

/** Tulis semua audit tertaut yang berubah sejak penulisan terakhir (berurutan, tidak tumpang tindih). */
async function fsFlush(){
  if (!Object.keys(FSX.h).length) return;
  if (FSX.busy) { FSX.again = true; return; }
  FSX.busy = true; fsShow();
  try {
    do {
      FSX.again = false;
      for (const id of Object.keys(FSX.h)) {
        const a = DB.audits[id]; if (!a || FSX.perm[id] !== 'granted') continue;
        const stamp = a.updated || '';
        if (FSX.written[id] === stamp && !FSX.err[id]) continue;
        const hadErr = !!FSX.err[id];
        try {
          const w = await FSX.h[id].createWritable();
          await w.write(auditJSONText(a)); await w.close();
          FSX.written[id] = stamp; FSX.at[id] = new Date(); delete FSX.err[id];
          if (hadErr) render();
        } catch (e) {
          FSX.err[id] = (e && e.name) || 'Error';
          if (FSX.err[id] === 'NotAllowedError') FSX.perm[id] = 'prompt';
          if (!hadErr) { toast('⚠ Gagal menyimpan ke file ' + FSX.h[id].name + ' — data tetap aman di browser'); render(); }
        }
      }
    } while (FSX.again);
  } finally { FSX.busy = false; fsShow(); }
}

async function fsLink(a){
  if (!a) return;
  if (!fsSupported()) { alert('Browser ini belum mendukung simpan otomatis ke file. Gunakan Google Chrome atau Microsoft Edge, atau tombol “Simpan File (.json)”.'); return; }
  let h;
  try {
    h = await window.showSaveFilePicker({ suggestedName: fileBase(a, 'Data Audit') + '.json',
      types:[{ description:'File audit (.json)', accept:{ 'application/json':['.json'] } }] });
  } catch (e) { if (!e || e.name !== 'AbortError') alert('File tidak dapat dipilih: ' + ((e && e.message) || e)); return; }
  fsAttach(a.id, h, 'granted');
  toast('Simpan otomatis ke file ' + h.name + ' aktif');
}
function fsAttach(id, h, perm){
  FSX.h[id] = h; FSX.perm[id] = perm; delete FSX.written[id]; delete FSX.err[id];
  if (FSX.opened && FSX.opened.id === id) FSX.opened = null;
  fsIdbPut(id, h);
  fsFlush(); { const y = window.scrollY; render(); window.scrollTo(0, y); }
}
async function fsResume(id){
  const h = FSX.h[id]; if (!h) return;
  try { FSX.perm[id] = await h.requestPermission({ mode:'readwrite' }); } catch (e) { FSX.perm[id] = 'prompt'; }
  delete FSX.err[id]; delete FSX.written[id];
  if (FSX.perm[id] === 'granted') { toast('Simpan otomatis ke file ' + h.name + ' dilanjutkan'); fsFlush(); }
  else toast('Izin menulis file tidak diberikan — data tetap tersimpan di browser');
  const y = window.scrollY; render(); window.scrollTo(0, y);
}
function fsUnlink(id, quiet){
  if (!FSX.h[id]) return;
  const name = FSX.h[id].name;
  delete FSX.h[id]; delete FSX.perm[id]; delete FSX.written[id]; delete FSX.err[id]; delete FSX.at[id];
  fsIdbDel(id);
  if (!quiet) { toast('Simpan otomatis ke ' + name + ' dihentikan. File itu tidak dihapus.'); const y = window.scrollY; render(); window.scrollTo(0, y); }
  fsShow();
}
async function fsUseOpened(){
  const o = FSX.opened; if (!o || !DB.audits[o.id]) { FSX.opened = null; render(); return; }
  let p = 'prompt';
  try { p = await o.h.requestPermission({ mode:'readwrite' }); } catch (e) { /* abaikan */ }
  if (p !== 'granted') { toast('Izin menulis file tidak diberikan — data tetap tersimpan di browser'); return; }
  const name = o.h.name;
  fsAttach(o.id, o.h, 'granted');
  toast('Perubahan berikutnya otomatis disimpan ke ' + name);
}

/** Buka file .json lewat pemilih file modern (agar file itu bisa langsung ditautkan). false = pakai cara lama. */
async function fsOpenPicker(onText){
  if (typeof window.showOpenFilePicker !== 'function' || !window.isSecureContext) return false;
  let h;
  try { [h] = await window.showOpenFilePicker({ types:[{ description:'File audit (.json)', accept:{ 'application/json':['.json'] } }] }); }
  catch (e) { if (e && e.name === 'AbortError') return true; return false; }
  const file = await h.getFile();
  const id = onText(await file.text());
  if (id && fsSupported() && !fsLinked(id)) { FSX.opened = { id, h }; const y = window.scrollY; render(); window.scrollTo(0, y); }
  return true;
}

function fsTime(d){ return d ? d.toLocaleTimeString('id-ID', { hour:'2-digit', minute:'2-digit', second:'2-digit' }) : ''; }

/** Penanda di bilah atas (hanya bila audit yang terbuka tertaut ke file) */
function fsShow(){
  const el = document.getElementById('fsStat'); if (!el) return;
  const a = A(); const id = a && a.id;
  if (!fsLinked(id)) { el.hidden = true; el.textContent = ''; return; }
  const h = FSX.h[id]; let t, tip;
  if (FSX.err[id]) { t = '⚠ File .json gagal'; tip = 'Gagal menulis ke ' + h.name + '. Buka tab Laporan & Ekspor.'; }
  else if (FSX.perm[id] !== 'granted') { t = '📄 File .json dijeda'; tip = 'Simpan otomatis ke ' + h.name + ' menunggu izin. Klik untuk melanjutkan.'; }
  else if (FSX.busy) { t = '📄 Menulis file…'; tip = h.name; }
  else { t = '📄 File .json ✓'; tip = 'Tersimpan otomatis ke ' + h.name + (FSX.at[id] ? ' pukul ' + fsTime(FSX.at[id]) : ''); }
  el.hidden = false; el.textContent = t; el.title = tip;
  el.classList.toggle('warn', !!FSX.err[id] || FSX.perm[id] !== 'granted');
  const cs = document.getElementById('fsCardStat'); if (cs) cs.innerHTML = fsStatHTML(id);
}

/** Ajakan di atas halaman: lanjutkan setelah buka ulang, gagal menulis, atau tautkan file yang baru dibuka */
function fsBannerHTML(a){
  if (!a || !fsSupported()) return '';
  const id = a.id;
  if (fsLinked(id)) {
    const name = esc(FSX.h[id].name);
    if (FSX.err[id]) return `<div class="card fsbanner bad"><h3>⚠ Gagal menyimpan ke file ${name}</h3>
      <p class="sub">File mungkin sudah dipindah, diganti namanya, atau sedang dibuka program lain. Data Anda tetap aman di browser ini.</p>
      <div class="row" style="gap:6px"><button class="btn pri" data-fs="link">Pilih file lagi</button><button class="btn" data-fs="resume">Coba lagi</button><button class="btn" data-fs="stop">Hentikan simpan ke file</button></div></div>`;
    if (FSX.perm[id] !== 'granted') return `<div class="card fsbanner"><h3>📄 Simpan otomatis ke file ${name} sedang dijeda</h3>
      <p class="sub">Demi keamanan, browser meminta izin lagi setiap kali aplikasi dibuka. Klik <b>Lanjutkan</b>, lalu pilih <b>Izinkan</b> (Allow) pada kotak yang muncul. Sampai saat itu, perubahan hanya tersimpan di browser.</p>
      <div class="row" style="gap:6px"><button class="btn pri" data-fs="resume">Lanjutkan simpan ke file</button><button class="btn" data-fs="stop">Hentikan</button></div></div>`;
    return '';
  }
  if (FSX.opened && FSX.opened.id === id) return `<div class="card fsbanner"><h3>📄 Simpan otomatis ke file ${esc(FSX.opened.h.name)}?</h3>
    <p class="sub">Anda baru membuka audit dari file ini. Bila diaktifkan, setiap perubahan langsung ditulis ke file yang sama, jadi file di komputer selalu berisi data terbaru.</p>
    <div class="row" style="gap:6px"><button class="btn pri" data-fs="useOpened">Ya, simpan otomatis ke file ini</button><button class="btn" data-fs="noOpened">Tidak</button></div></div>`;
  return '';
}

function fsStatHTML(id){
  return FSX.err[id] ? '<span class="b maj">gagal menulis</span>'
    : FSX.perm[id] !== 'granted' ? '<span class="b obs">dijeda — menunggu izin</span>'
    : FSX.busy ? '<span class="b c">menulis…</span>'
    : '<span class="b c">aktif</span>' + (FSX.at[id] ? ' <span class="note">terakhir ditulis pukul ' + esc(fsTime(FSX.at[id])) + '</span>' : '');
}
/** Kartu pengaturan di tab Laporan & Ekspor */
function fsCardHTML(a){
  const head = '<div class="card" id="fsCard"><h2>📄 Simpan otomatis ke file (.json)</h2>';
  if (!fsSupported()) return head + `<p class="sub" style="margin:0">Browser ini belum mendukung penulisan langsung ke file. Gunakan <b>Google Chrome</b> atau <b>Microsoft Edge</b>, atau tekan <b>💾 Simpan File (.json)</b> secara berkala.</p></div>`;
  const id = a.id;
  if (!fsLinked(id)) return head + `<p class="sub">Pilih atau buat satu file .json di komputer. Setelah itu, setiap perubahan pada audit ini langsung ditulis ke file tersebut (tidak perlu mengunduh berulang). Data tetap juga tersimpan di browser.</p>
    <div class="row"><button class="btn pri" data-fs="link">📄 Pilih / buat file untuk simpan otomatis</button></div>
    <p class="note" style="margin-top:8px">Setiap kali aplikasi dibuka ulang, browser meminta izin satu klik sebelum menulis ke file lagi. File yang dipilih akan ditimpa dengan isi audit ini.</p></div>`;
  const h = FSX.h[id], ok = FSX.perm[id] === 'granted' && !FSX.err[id];
  return head + `<p class="sub" style="margin-bottom:8px">Audit ini tertaut ke file <b>${esc(h.name)}</b> · <span id="fsCardStat">${fsStatHTML(id)}</span></p>
    <div class="row" style="gap:6px">
      ${ok ? '' : '<button class="btn pri" data-fs="resume">Lanjutkan simpan ke file</button>'}
      <button class="btn" data-fs="link">Ganti file…</button>
      <button class="btn" data-fs="stop">Hentikan</button></div>
    <p class="note" style="margin-top:8px">Browser tidak menampilkan folder tempat file berada; ingat lokasi yang Anda pilih. Menghentikan tidak menghapus file.</p></div>`;
}

document.addEventListener('click', e => {
  const b = e.target.closest('[data-fs]'); if (!b) return;
  const a = A();
  switch (b.dataset.fs) {
    case 'link': fsLink(a); break;
    case 'resume': if (a) fsResume(a.id); break;
    case 'stop': if (a) fsUnlink(a.id); break;
    case 'useOpened': fsUseOpened(); break;
    case 'hdr':
      if (a && fsLinked(a.id) && FSX.perm[a.id] !== 'granted') fsResume(a.id);
      else { go('laporan'); setTimeout(() => { const c = document.getElementById('fsCard'); if (c) c.scrollIntoView({ block:'center' }); }, 30); }
      break;
    case 'noOpened': FSX.opened = null; { const y = window.scrollY; render(); window.scrollTo(0, y); } break;
  }
});
