/* ===== 雲端自動備份 =====（Schedule 和 StoryCreator 用同一份，改了記得兩邊都放）
   備份是 Google Drive 隱藏資料夾裡另外的檔案：<名字>-backup-<時間>
   - 每次要蓋掉雲端之前，先把「雲端原本的檔案」原封不動複製一份（不經過程式解讀，所以程式有 bug 也不會弄壞備份）
   - 什麼時候備份：離上一份滿 1 小時／網頁剛更新過／資料突然變小很多／還原或匯入之前。內容和上一份一樣就不重複存
   - 留多久：24 小時內全部留、30 天內每天一份、一年內每月一份，而且最新的 10 份一定留著
   - 每份備份標上資料格式的版本 v（就是檔案裡寫的 v），還原時比自己新的不收
   - 備份沒成功就不蓋雲端，等下次同步再試 */
(function(){
const API = 'https://www.googleapis.com/drive/v3', UP = 'https://www.googleapis.com/upload/drive/v3';
const HOUR = 36e5, DAY = 864e5, BIG = 4*1024*1024;

// 隱藏資料夾的基本動作；api(url, opts) = 帶權杖的 fetch
window.DriveFiles = api => ({
  async list(q, fields){
    const out = []; let page = '';
    do{
      const p = new URLSearchParams({spaces: 'appDataFolder', q: q+' and trashed=false', orderBy: 'createdTime', pageSize: '1000', fields: 'nextPageToken,files('+fields+')'});
      if(page) p.set('pageToken', page);
      const d = await (await api(API+'/files?'+p)).json();
      out.push(...(d.files || [])); page = d.nextPageToken || '';
    } while(page);
    return out;
  },
  async create(name, blob, type, props){
    const info = JSON.stringify({name, parents: ['appDataFolder'], appProperties: props}), fields = '&fields=id,createdTime,md5Checksum,size,appProperties';
    if(blob.size > BIG){                                    // 大檔案：Google 要求分兩步傳
      const r = await api(UP+'/files?uploadType=resumable'+fields, {method: 'POST',
        headers: {'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type}, body: info});
      return (await api(r.headers.get('Location'), {method: 'PUT', headers: {'Content-Type': type}, body: blob})).json();
    }
    const b = 'part'+Math.random().toString(36).slice(2);
    const body = new Blob(['--'+b+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+info+'\r\n--'+b+'\r\nContent-Type: '+type+'\r\n\r\n', blob, '\r\n--'+b+'--']);
    return (await api(UP+'/files?uploadType=multipart'+fields, {method: 'POST', headers: {'Content-Type': 'multipart/related; boundary='+b}, body})).json();
  },
  info: async id => (await api(API+'/files/'+id+'?fields=md5Checksum,size', {cache: 'no-store'})).json(),
  read: async id => (await api(API+'/files/'+id+'?alt=media', {cache: 'no-store'})).blob(),
  del: id => api(API+'/files/'+id, {method: 'DELETE'}),
});

// 哪些要留（list 由新到舊）
function keep(list, now){
  const out = new Set(), seen = new Set();
  list.forEach((f, i)=>{
    const d = new Date(f.createdTime), age = now-d;
    const slot = age < DAY ? f.id : age < 30*DAY ? d.toDateString() : age < 366*DAY ? d.getFullYear()+'/'+d.getMonth() : null;
    if(i < 10 || (slot && !seen.has(slot))) out.add(f.id);
    if(slot) seen.add(slot);
  });
  return out;
}

window.DriveBackup = function({name, api}){
  const drive = DriveFiles(api), PRE = name+'-backup-', VER = name+'.backupVer';
  const ver = document.lastModified;                         // 網頁上次發佈的時間：變了 = 程式剛更新
  let files = null, listed = 0;
  async function list(fresh){
    if(fresh || !files || Date.now()-listed > HOUR/6){
      files = (await drive.list("name contains '"+PRE+"'", 'id,name,createdTime,md5Checksum,size,appProperties')).filter(f=>f.name.startsWith(PRE)).sort((a, b)=>Date.parse(b.createdTime)-Date.parse(a.createdTime));
      listed = Date.now();
    }
    return files;
  }
  const lastVer = ()=>{ try{ return localStorage.getItem(VER); }catch(e){ return null; } };
  // 要蓋掉雲端的 id 之前呼叫；size = 新內容的大小。不給 size = 只確定至少有一份備份
  async function guard(id, size){
    const last = (await list())[0];
    if(last && size == null) return;
    const now = await drive.info(id);
    const due = !last || lastVer() !== ver || Date.now()-Date.parse(last.createdTime) >= HOUR || size < now.size*0.7;
    if(!due) return;
    if(last?.md5Checksum !== now.md5Checksum){
      const blob = await drive.read(id), v = (await blob.slice(0, 200).text()).match(/"v":(\d+)/)?.[1];
      const f = await drive.create(PRE+new Date().toISOString(), blob, 'application/json', v ? {v} : undefined);
      if(!f.md5Checksum || f.md5Checksum !== now.md5Checksum){ await drive.del(f.id).catch(()=>{}); throw new Error('備份沒有成功，先不動雲端，等一下會再試'); }
      files.unshift(f);
      const ok = keep(files, Date.now());                    // 新的存好了才清舊的
      for(const x of files.filter(x=>!ok.has(x.id))) try{ await drive.del(x.id); files.splice(files.indexOf(x), 1); }catch(e){}
    }
    try{ localStorage.setItem(VER, ver); }catch(e){}
  }
  const force = ()=>{ try{ localStorage.removeItem(VER); }catch(e){} };   // 下次蓋雲端之前一定先備份

  /* ---- 選一份還原 ---- */
  async function open(restore, note){
    const pop = document.createElement('div'); pop.className = 'bkpop'; pop.tabIndex = -1; pop.innerHTML = '<div>…</div>';
    const box = pop.firstChild, close = ()=>pop.remove();
    pop.onclick = e=>{ if(e.target === pop) close(); };
    pop.onkeydown = e=>{ e.stopPropagation(); if(e.key === 'Escape') close(); };
    document.body.append(pop); pop.focus();
    try{
      const l = await list(true); box.textContent = l.length ? '' : '—';
      for(const f of l){
        const b = box.appendChild(document.createElement('button')), when = new Date(f.createdTime).toLocaleString('zh-TW', {year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false});
        b.type = 'button'; b.title = '還原這一份'; b.append(when, Object.assign(document.createElement('small'), {textContent: (f.appProperties?.v ? 'v'+f.appProperties.v+' · ' : '')+Math.max(1, Math.round(f.size/1024))+' KB', title: '資料格式版本 · 大小'}));
        b.onclick = async ()=>{
          if(!confirm('還原 '+when+' 的備份？\n'+note)) return;
          box.textContent = '…';
          try{ const t = await (await drive.read(f.id)).text(); force(); await restore(t); close(); }catch(e){ box.textContent = e.message || String(e); }
        };
      }
    }catch(e){ box.textContent = e.message || String(e); }
  }
  return {guard, force, open};
};
window.DriveBackup.keep = keep;

const css = document.createElement('style');
css.textContent = `
.bkpop{position:fixed;inset:0;z-index:70;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45);outline:none}
.bkpop>div{display:flex;flex-direction:column;gap:2px;min-width:min(300px,90vw);max-height:70vh;overflow:auto;padding:10px;background:var(--panel);border:1px solid var(--line2);border-radius:12px}
.bkpop button{display:flex;flex:none;justify-content:space-between;gap:20px;padding:9px 12px;background:none;border:0;border-radius:7px;cursor:pointer;font-variant-numeric:tabular-nums}
.bkpop button:hover{background:var(--panel2)}
.bkpop small{color:var(--muted)}`;
document.head.prepend(css);
})();
