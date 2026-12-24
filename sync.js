/* ===== Google Drive 同步 =====
   資料存在 Google Drive 的 appDataFolder（App 專屬的隱藏資料夾，雲端硬碟裡看不到，也碰不到你其他的檔案）
   - 文字全部在 storycreator.json；每張圖片各自一個檔 story-img-<id>
   - 和 Schedule 用同一個 Google 用戶端 ID，所以隱藏資料夾也是同一個 → 這裡只碰上面這兩種檔名
   - 權杖只放在記憶體，大約 1 小時過期；過期或重新開啟後點一下畫面重新連線
   - 檔案裡的 v：資料格式的版本。舊網頁看到比自己新的 v 就不同步，才不會把不認識的欄位洗掉（2 = 靈感可以放圖片）
   - 合併規則在 store.js 的 merge() */
(function(){
const CLIENT_ID = '1057163427862-eggopprdrjhfisnkpdpsqjh5i60ju4kb.apps.googleusercontent.com';
const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const FILE = 'storycreator.json', IMG = 'story-img-';
const META_KEY = 'storycreator.sync';
const API = 'https://www.googleapis.com/drive/v3', UP = 'https://www.googleapis.com/upload/drive/v3';
const PULL_MS = 60*1000, PUSH_DELAY = 3000, IMG_KEEP = 30*864e5, BIG = 4*1024*1024;
// 打開 App 時自動連線（整頁跳到 Google 再跳回來）。要先在 Google Cloud Console 的這個用戶端 ID
// 加上「已授權的重新導向 URI」https://zhiwen-qiu.github.io/StoryCreator/ ，不然會卡在 Google 的錯誤頁
const AUTO_REDIRECT = true;

let meta = {};                   // 這台裝置的連線狀態：connected、hint
try{ meta = JSON.parse(localStorage.getItem(META_KEY)) || {}; }catch(e){}
function saveMeta(){ try{ localStorage.setItem(META_KEY, JSON.stringify(meta)); }catch(e){} }

let hooks = null, tokenClient = null, token = null, tokenExp = 0;
let busy = false, again = false, pushTimer = null, state = 'off', lastErr = '', dirty = false;

function setState(s, err){ state = s; lastErr = err || ''; hooks && hooks.onStatus(s, lastErr, dirty); }
const hasToken = ()=> !!token && Date.now() < tokenExp;
const idleState = ()=> hasToken() ? 'ok' : (meta.connected ? 'login' : 'off');

/* ---- 登入（Google Identity Services，權杖模式） ---- */
function loadGis(){
  if(window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((res, rej)=>{
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = ()=>res(); s.onerror = ()=>rej(new Error('無法載入 Google 登入'));
    document.head.appendChild(s);
  });
}
function initClient(){
  if(tokenClient || !window.google?.accounts?.oauth2) return;
  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: CLIENT_ID, scope: SCOPE,
    callback: r=>{
      if(r.error){ setState('error', r.error_description || r.error); return; }
      if(!google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)){ setState('error', '沒有給 Google Drive 的權限'); return; }
      token = r.access_token; tokenExp = Date.now() + (Number(r.expires_in||3600) - 60)*1000;
      meta.connected = true; saveMeta(); autoArmed = true;
      sync();
    },
    error_callback: e=>{ setState(idleState()); if(e?.type && e.type !== 'popup_closed') hooks.toast('Google 登入失敗：'+e.type); },
  });
}
// 一定要在點擊當下直接呼叫（不能先 await），不然彈出視窗會被擋
function connect(){
  initClient();
  if(!tokenClient){ hooks.toast('Google 登入還在載入，等一下再按一次'); loadGis().then(initClient).catch(()=>{}); return; }
  tokenClient.requestAccessToken(meta.hint ? {prompt: '', login_hint: meta.hint} : {prompt: ''});
}
async function rememberAccount(){   // 記下用的是哪個帳號，下次不用再選（只存在這台裝置）
  if(meta.hint) return;
  try{
    const email = (await (await api(API+'/about?fields=user(emailAddress)')).json()).user?.emailAddress;
    if(email){ meta.hint = email; saveMeta(); }
  }catch(e){}
}
// 連過的裝置：重新打開或權杖過期後，第一次點畫面就自動重新連線。失敗的話這次就不再自動試，改點雲朵
let autoArmed = true;
document.addEventListener('pointerup', e=>{
  if(!hooks || !autoArmed || !meta.connected || hasToken() || busy || !navigator.onLine) return;
  if(e.target.closest?.('#syncBtn,#setSync,#setDisc')) return;
  initClient();
  if(!tokenClient) return;
  autoArmed = false;
  connect();
}, true);
async function disconnect(){
  // 不撤銷授權：授權和 Schedule 是同一份，撤銷的話 Schedule 也會跟著斷線
  token = null; tokenExp = 0; clearTimeout(pushTimer);
  meta = {}; saveMeta(); await Store.kvSet('sync', {});
  dirty = false; setState('off');
}

/* ---- 自動連線（見上面的 AUTO_REDIRECT） ---- */
const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth', AUTO_KEY = 'storycreator.autoAuth';
function takeTokenFromUrl(){
  if(!/(^#|&)(access_token|error)=/.test(location.hash)) return;
  const p = new URLSearchParams(location.hash.slice(1));
  let st = null, back = '';
  try{ st = sessionStorage.getItem(AUTO_KEY+'.state'); back = sessionStorage.getItem(AUTO_KEY+'.hash') || ''; sessionStorage.removeItem(AUTO_KEY+'.state'); }catch(e){}
  history.replaceState(null, '', location.pathname + location.search + back);   // 馬上把權杖從網址拿掉
  if(!st || p.get('state') !== st) return;                                      // 不是這個 App 發出去的，不收
  if(p.get('access_token') && (p.get('scope')||'').includes('drive.appdata')){
    token = p.get('access_token'); tokenExp = Date.now() + (Number(p.get('expires_in')||3600) - 60)*1000;
    meta.connected = true; saveMeta();
  }
}
function autoRedirect(){
  if(!AUTO_REDIRECT || hasToken() || !meta.connected || !navigator.onLine || location.protocol !== 'https:') return false;
  if(/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return false;   // iPhone 的主畫面 App 跳出去回不來
  try{
    if(sessionStorage.getItem(AUTO_KEY)) return false;                          // 這個視窗試過了就不再跳
    sessionStorage.setItem(AUTO_KEY, '1');
    const st = crypto.randomUUID();
    sessionStorage.setItem(AUTO_KEY+'.state', st); sessionStorage.setItem(AUTO_KEY+'.hash', location.hash);
    const q = new URLSearchParams({client_id: CLIENT_ID, redirect_uri: location.origin + location.pathname.replace(/index\.html$/, ''),
      response_type: 'token', scope: SCOPE, prompt: 'none', include_granted_scopes: 'true', state: st});
    if(meta.hint) q.set('login_hint', meta.hint);
    location.replace(AUTH + '?' + q);
    return true;
  }catch(e){ return false; }
}
takeTokenFromUrl();
const redirecting = autoRedirect();

/* ---- Drive API ---- */
async function api(url, opts){
  opts = opts || {};
  const r = await fetch(url, {...opts, headers: {...(opts.headers||{}), Authorization: 'Bearer '+token}});
  if(r.status === 401){ token = null; const e = new Error('登入過期'); e.auth = true; throw e; }
  if(!r.ok){ const e = new Error('Google Drive 回應 '+r.status); e.status = r.status; throw e; }
  return r;
}
async function list(q, fields){
  const out = []; let page = '';
  do{
    const p = new URLSearchParams({spaces: 'appDataFolder', q: q+' and trashed=false', orderBy: 'createdTime', pageSize: '1000', fields: 'nextPageToken,files('+fields+')'});
    if(page) p.set('pageToken', page);
    const d = await (await api(API+'/files?'+p)).json();
    out.push(...(d.files || [])); page = d.nextPageToken || '';
  } while(page);
  return out;
}
async function create(name, blob, type){
  const info = JSON.stringify({name, parents: ['appDataFolder']});
  if(blob.size > BIG){                                    // 大檔案：Google 要求分兩步傳
    const r = await api(UP+'/files?uploadType=resumable&fields=id,md5Checksum', {method: 'POST',
      headers: {'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type}, body: info});
    return (await api(r.headers.get('Location'), {method: 'PUT', headers: {'Content-Type': type}, body: blob})).json();
  }
  const b = 'story'+Math.random().toString(36).slice(2);
  const body = new Blob(['--'+b+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+info+'\r\n--'+b+'\r\nContent-Type: '+type+'\r\n\r\n', blob, '\r\n--'+b+'--']);
  return (await api(UP+'/files?uploadType=multipart&fields=id,md5Checksum', {method: 'POST', headers: {'Content-Type': 'multipart/related; boundary='+b}, body})).json();
}
const del = id => api(API+'/files/'+id, {method: 'DELETE'});

/* ---- 同步 ----
   s = {fileId, md5, base, imgs}：md5 = 上次看到的雲端版本；base = 那個版本每筆的修改時間；imgs = 圖片還沒對完 */
async function syncOnce(){
  const s = {base: {}, ...(await Store.kvGet('sync') || {})};
  const save = ()=> Store.kvSet('sync', s);

  if(!s.fileId){ const f = await list("name='"+FILE+"'", 'id'); if(f.length) s.fileId = f[0].id; s.md5 = null; }
  if(s.fileId){
    let md5;
    try{ md5 = (await (await api(API+'/files/'+s.fileId+'?fields=md5Checksum', {cache: 'no-store'})).json()).md5Checksum; }
    catch(e){ if(e.status !== 404) throw e; s.fileId = null; s.md5 = null; await save(); again = true; return; }
    if(!md5 || md5 !== s.md5){                            // 別台裝置改過 → 拿下來合併
      const r = await api(API+'/files/'+s.fileId+'?alt=media', {cache: 'no-store'});
      let d = null; try{ d = JSON.parse(await r.text()); }catch(e){}
      if(!d || d.app !== 'storycreator' || !Array.isArray(d.recs)) throw new Error('雲端的檔案讀不懂，沒有動它');
      if(d.v > 2) throw new Error('雲端是新版的資料，請重新整理網頁');
      const m = Store.merge(d.recs, s.base);
      if(m.copies) hooks.toast('兩台裝置改了同一篇，舊的那份另存成 ⧉');
      await Store.flush();
      s.base = Object.fromEntries(d.recs.map(x=>[x.id, x.u])); s.md5 = md5; s.imgs = true;
      await save();
    }
  }

  const need = !s.fileId || Store.dirty(s.base);
  let cloud = null;                                       // 雲端的圖片：id → {id, createdTime}
  if(need || s.imgs){
    s.imgs = true; await save();
    cloud = new Map((await list("name contains '"+IMG+"'", 'id,name,createdTime')).filter(f=>f.name.startsWith(IMG)).map(f=>[f.name.slice(IMG.length), f]));
    const have = await Store.imgKeys();
    for(const id of Store.usedImgs()) if(!cloud.has(id) && have.has(id)){   // 先傳圖片再傳文字，別台才不會拿到沒有圖的角色
      const blob = await Store.getImg(id);
      cloud.set(id, await create(IMG+id, blob, blob.type || 'application/octet-stream'));
    }
  }
  if(need){
    const base = Store.versions();
    const body = new Blob([JSON.stringify({app: 'storycreator', v: 2, recs: Store.snapshot()})], {type: 'application/json'});
    if(s.fileId){
      s.md5 = (await (await api(UP+'/files/'+s.fileId+'?uploadType=media&fields=md5Checksum', {method: 'PATCH', headers: {'Content-Type': 'application/json'}, body})).json()).md5Checksum;
    } else {
      const f = await create(FILE, body, 'application/json');
      const first = (await list("name='"+FILE+"'", 'id'))[0];
      if(first && first.id !== f.id){ await del(f.id); again = true; return; }   // 另一台剛好同時建立 → 用先建立的那份，再合併一次
      s.fileId = f.id; s.md5 = f.md5Checksum;
    }
    s.base = base; await save();
  }
  if(cloud){
    const have = await Store.imgKeys(), used = Store.usedImgs();
    for(const id of used) if(!have.has(id) && cloud.has(id)){
      await Store.addImg(await (await api(API+'/files/'+cloud.get(id).id+'?alt=media')).blob(), id);
      hooks.onImg(id);
    }
    for(const [id, f] of cloud) if(!used.has(id) && f.createdTime && Date.now() - Date.parse(f.createdTime) > IMG_KEEP) await del(f.id).catch(()=>{});   // 沒人用超過 30 天的圖
    s.imgs = false; await save();
  }
}
const locked = fn => navigator.locks ? navigator.locks.request('storycreator-sync', fn) : fn();   // 開兩個分頁時輪流同步
async function sync(){
  if(!hooks) return;
  if(busy){ again = true; return; }
  clearTimeout(pushTimer);
  if(!hasToken()){ setState(idleState()); return; }
  busy = true; setState('busy');
  try{
    rememberAccount();
    let n = 0;
    do{ again = false; await locked(syncOnce); } while(again && ++n < 5);
    await checkDirty(); setState('ok');
    if(dirty) pushTimer = setTimeout(sync, PUSH_DELAY);   // 上傳途中又改了
  }catch(e){
    if(!meta.connected) setState('off');
    else if(e.auth) setState('login');
    else if(!navigator.onLine || e instanceof TypeError) setState('error', '沒有網路，連上網路後會自動同步');
    else setState('error', e.message || String(e));
  }
  busy = false;
}
async function checkDirty(){ dirty = !!meta.connected && Store.dirty((await Store.kvGet('sync'))?.base || {}); }

// 本機有修改時呼叫
function changed(){
  dirty = !!meta.connected;
  if(hasToken()){ clearTimeout(pushTimer); pushTimer = setTimeout(sync, PUSH_DELAY); }
  setState(state === 'busy' ? 'busy' : idleState());
}

async function init(h){
  hooks = h;
  if(redirecting) return;
  await checkDirty(); setState(idleState());
  if(hasToken()) sync();
  loadGis().then(initClient).catch(()=>{});
  setInterval(()=>{ if(document.visibilityState === 'visible' && hasToken()) sync(); }, PULL_MS);
  document.addEventListener('visibilitychange', ()=>{ if(hasToken()) sync(); });   // 切回來就拉、切走就推
  addEventListener('online', ()=>{ if(hasToken()) sync(); else setState(idleState()); });
  addEventListener('offline', ()=>{ if(meta.connected) setState('error', '沒有網路，連上網路後會自動同步'); });
}

window.Sync = {init, changed, connect, disconnect, sync, hasToken, get connected(){ return !!meta.connected; }};
})();
