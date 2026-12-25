/* ===== 本機資料 =====
   全部存在瀏覽器的 IndexedDB（和 Schedule 同一個網域，localStorage 只有 5MB 又是共用的，所以不放那裡）
   - recs：故事／角色／靈感，一筆一筆存。每筆有 u = 最後修改時間；刪掉的留一個空殼 {id, type, u, del:1}，別台裝置才知道要刪
       story {id, type, at, u, title, text}
       idea  {id, type, at, u, title, text, imgs: [圖片 id]}
       char  {id, type, at, u, story: 故事 id 或 null, f: {欄位: 文字}, imgs: [圖片 id]}
   - imgs：圖片檔 {id, blob, at}
   - kv：同步狀態 */
(function(){
const V = 2;   // 資料格式的版本：改到舊網頁看不懂的程度才加 1（舊資料的轉換寫在 norm）。雲端、備份、匯出檔都會寫上
const NAME = 'storycreator', FLUSH_MS = 300, DAY = 864e5;
const TYPES = ['story', 'char', 'idea'];
let idb = null, timer = null, chan = null;
const recs = new Map(), queue = new Set();
const hooks = {changed(){}, external(){}, error(){}};

const newId = ()=> Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const stamp = r => Math.max(Date.now(), (r?.u || 0) + 1);
const wrap = rq => new Promise((res, rej)=>{ rq.onsuccess = ()=>res(rq.result); rq.onerror = ()=>rej(rq.error); });
const os = (name, mode) => idb.transaction(name, mode || 'readonly').objectStore(name);
const done = tx => new Promise((res, rej)=>{ tx.oncomplete = ()=>res(); tx.onerror = tx.onabort = ()=>rej(tx.error); });

// 外面來的資料（雲端、匯入檔）一律先整理成固定的樣子
function norm(r){
  if(!r || typeof r.id !== 'string' || !TYPES.includes(r.type)) return null;
  const s = v => typeof v === 'string' ? v : v == null ? '' : String(v);
  const o = {id: r.id, type: r.type, u: Number(r.u) || 0};
  if(r.del){ o.del = 1; return o; }
  o.at = Number(r.at) || o.u;
  if(r.type === 'char'){
    o.story = typeof r.story === 'string' ? r.story : null;
    o.f = {}; for(const k in r.f || {}) if(r.f[k]) o.f[k] = s(r.f[k]);
  } else { o.title = s(r.title); o.text = s(r.text); }
  if(r.type !== 'story') o.imgs = Array.isArray(r.imgs) ? r.imgs.filter(x=>typeof x === 'string') : [];
  return o;
}
const content = r => { const {u, at, ...x} = r; return JSON.stringify(x); };

async function open(){
  const rq = indexedDB.open(NAME, 1);
  rq.onupgradeneeded = ()=>{
    rq.result.createObjectStore('recs', {keyPath: 'id'});
    rq.result.createObjectStore('imgs', {keyPath: 'id'});
    rq.result.createObjectStore('kv');
  };
  idb = await wrap(rq);
  for(const r of await wrap(os('recs').getAll())){ const n = norm(r); if(n) recs.set(n.id, n); }
  navigator.storage?.persist?.().catch(()=>{});   // 請瀏覽器不要在空間不足時自動清掉
  if(window.BroadcastChannel){                    // 同時開兩個分頁：互相通知
    chan = new BroadcastChannel(NAME);
    chan.onmessage = e=>{
      let hit = false;
      for(const r of e.data) if(r.u > (recs.get(r.id)?.u || 0)){ recs.set(r.id, r); hit = true; }
      if(hit) hooks.external();
    };
  }
  addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', ()=>{ if(document.visibilityState === 'hidden') flush(); });
  cleanImgs().catch(()=>{});
}

function mark(id){ queue.add(id); clearTimeout(timer); timer = setTimeout(flush, FLUSH_MS); }
async function flush(){
  clearTimeout(timer);
  if(!queue.size) return;
  const ids = [...queue]; queue.clear();
  const list = ids.map(id=>recs.get(id));
  try{
    const st = os('recs', 'readwrite');
    for(const r of list) st.put(r);
    await done(st.transaction);
    chan?.postMessage(list);
  }catch(e){ ids.forEach(id=>queue.add(id)); hooks.error(e); }
}

const live = r => r && !r.del ? r : null;
const get = id => live(recs.get(id));
const all = type => [...recs.values()].filter(r=>r.type === type && !r.del);

function create(type, props){
  const now = Date.now();
  const r = norm({id: newId(), type, at: now, u: now, ...props});
  recs.set(r.id, r); mark(r.id); hooks.changed(); return r;
}
function update(id, patch){
  const r = get(id); if(!r) return null;
  Object.assign(r, patch, {u: stamp(r)}); mark(id); hooks.changed(); return r;
}
function setField(id, k, v){
  const r = get(id); if(!r) return;
  const f = {...r.f}; if(v) f[k] = v; else delete f[k];
  update(id, {f});
}
function remove(id){             // 回傳原本的內容，給復原用
  const r = get(id); if(!r) return null;
  recs.set(id, {id, type: r.type, u: stamp(r), del: 1}); mark(id); hooks.changed(); return r;
}
function revive(old){ recs.set(old.id, {...old, u: stamp(recs.get(old.id))}); mark(old.id); hooks.changed(); }

/* ---- 和雲端合併 ----
   base = 上次同步時每筆的 u。只有一邊改 → 用改過的；兩邊都改 → 新的留著，舊的另存成一份副本，不會弄丟文字
   一邊刪、一邊改 → 留下改的 */
function merge(list, base){
  let changed = 0, copies = 0;
  const put = r => { recs.set(r.id, r); mark(r.id); changed++; };
  for(const raw of list){
    const R = norm(raw); if(!R) continue;
    const L = recs.get(R.id);
    if(!L){ put(R); continue; }
    if(L.u === R.u) continue;
    const b = base[R.id], both = b !== undefined && L.u !== b && R.u !== b;
    if(!both || content(L) === content(R)){ if(R.u > L.u) put(R); continue; }
    if(L.del || R.del){ put({...(L.del ? R : L), u: Math.max(L.u, R.u) + 1}); continue; }
    const [win, lose] = R.u > L.u ? [R, L] : [L, R];
    const c = {...lose, id: newId(), u: Date.now()};
    if(c.type === 'char') c.f = {...c.f, name: (c.f.name || '') + ' ⧉'}; else c.title += ' ⧉';
    put(c); copies++;
    if(win === R) put(R);
  }
  if(changed) hooks.external();
  return {changed, copies};
}
const versions = ()=> Object.fromEntries([...recs.values()].map(r=>[r.id, r.u]));
const dirty = base => [...recs.values()].some(r=>base[r.id] !== r.u);
const snapshot = ()=> [...recs.values()];

/* ---- 圖片 ---- */
async function addImg(blob, id){
  id ||= newId();
  const st = os('imgs', 'readwrite'); st.put({id, blob, at: Date.now()}); await done(st.transaction);
  return id;
}
const getImg = async id => (await wrap(os('imgs').get(id)))?.blob || null;
const imgKeys = async ()=> new Set(await wrap(os('imgs').getAllKeys()));
const usedImgs = ()=> new Set([...all('char'), ...all('idea')].flatMap(r=>r.imgs));
async function cleanImgs(){      // 打開時清掉沒有人在用的圖（留一天，避免清到剛加的）
  const used = usedImgs(), old = [];
  for(const id of await imgKeys()) if(!used.has(id)) old.push(id);
  for(const id of old){ const x = await wrap(os('imgs').get(id)); if(x && Date.now() - x.at > DAY) await wrap(os('imgs', 'readwrite').delete(id)); }
}

/* ---- 匯出／匯入（含圖片） ---- */
const toDataURL = b => new Promise((res, rej)=>{ const f = new FileReader(); f.onload = ()=>res(f.result); f.onerror = ()=>rej(f.error); f.readAsDataURL(b); });
async function exportAll(){
  const imgs = {};
  for(const id of usedImgs()){ const b = await getImg(id); if(b) imgs[id] = await toDataURL(b); }
  return new Blob([JSON.stringify({app: NAME, v: V, at: Date.now(), recs: snapshot().filter(r=>!r.del), imgs})], {type: 'application/json'});
}
async function importAll(text){  // 檔案裡有的就用檔案的，檔案裡沒有的不動
  const d = JSON.parse(text);
  if(d.app !== NAME || !Array.isArray(d.recs)) throw new Error('不是 StoryCreator 的匯出檔');
  if(d.v > V) throw new Error('這是新版的檔案，請重新整理網頁');
  for(const id in d.imgs || {}) if(/^data:image\//.test(d.imgs[id])) await addImg(await (await fetch(d.imgs[id])).blob(), id);
  let n = 0;
  for(const raw of d.recs){
    const r = norm(raw); if(!r || r.del) continue;
    const L = recs.get(r.id);
    if(L && content(L) === content(r)) continue;
    r.u = stamp(L); recs.set(r.id, r); mark(r.id); n++;
  }
  if(n){ hooks.changed(); hooks.external(); }
  return n;
}

const kvGet = k => wrap(os('kv').get(k));
const kvSet = (k, v) => { const st = os('kv', 'readwrite'); st.put(v, k); return done(st.transaction); };

window.Store = {V, hooks, open, flush, get, all, create, update, setField, remove, revive, merge, versions, dirty, snapshot,
  addImg, getImg, imgKeys, usedImgs, exportAll, importAll, kvGet, kvSet};
})();
