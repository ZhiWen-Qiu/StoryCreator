/* ===== 文字編輯區：樹狀清單＋網址 =====（Schedule 和 StoryCreator 用同一份，改了記得兩邊都放）
   存的是純文字：
   - 每層縮排 4 個空格；行首「1. 」「a. 」「i. 」是編號、「- 」「● 」「○ 」是項目
   - 「# 」是大標題、「## 」是中標題，也可以接在編號後面（1. # 標題）
   - 網址寫成「網址」或「[顯示的文字](網址)」
   畫面上一行是一個 .ln：縮排和編號不在文字裡，記在 data-p（存檔用的寫法），用 CSS 畫出來，所以游標不會跑進編號
   網址是一整塊（.lk，data-raw = 存檔用的寫法），點一下打開，點筆可以改
   位置一律用「存檔文字的第幾個字」來算；復原自己記（會重畫，瀏覽器內建的會亂掉）
   樣式、圖示、工具列、讀檔存檔都在這裡，頁面只要提供顏色變數和 .ib 按鈕樣式
   用法：const rt = RichText({change(文字), file: ()=>存檔的檔名, onFile(檔名, 原本的文字)}); 把 rt.box 放進頁面; rt.set(文字); rt.value */
(function(){
const LINK = /\[([^\[\]\n]+)\]\((https?:\/\/[^\s()<>"]+)\)|https?:\/\/[^\s<>"'，。、；！？「」『』【】（）]+/g;
const esc = s => String(s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const hostOf = url => { try{ return new URL(url).hostname.replace(/^(www|m)\./, ''); }catch(e){ return ''; } };
function tokens(text){
  const out = [];
  for(const m of text.matchAll(LINK)){
    const url = m[2] || m[0].replace(/[.,;:!?)\]]+$/, ''), host = hostOf(url);
    if(host) out.push({at: m.index, raw: m[1] ? m[0] : url, url, name: m[1] || host, bare: !m[1]});
  }
  return out;
}
const linkRaw = (name, url) => '['+name.replace(/\[/g, '［').replace(/\]/g, '］').replace(/\s+/g, ' ').trim()+']('+url.replace(/\(/g, '%28').replace(/\)/g, '%29')+')';
const go = url => window.open(url, '_blank', 'noopener,noreferrer');
const isLk = n => n?.nodeType === 1 && n.classList.contains('lk');
const isLn = n => n?.nodeType === 1 && n.classList.contains('ln');
function ser(n){                                             // 一個節點 → 存檔文字
  if(n.nodeType === 3) return n.data.replace(/\u00a0/g, ' ');
  if(n.nodeName === 'BR') return '\n';
  if(isLk(n)) return n.dataset.raw;
  const k = [...n.childNodes]; if(isLn(n) && k[k.length-1]?.nodeName === 'BR') k.pop();   // 行尾的 <br> 只是用來放游標
  return (isLn(n) ? n.dataset.p : '')+k.map(ser).join('');
}
const all = el => [...el.childNodes].map(ser).join('\n');

/* ---- 清單：一行 = 縮排 d 層 ＋ 記號 m ＋ 標題 h ＋ 內容 ---- */
const STEP = '    ', DEEP = 8, BUL = ['●', '○', '■'], DOT = ['•', '◦', '▪'];
function parse(line){
  const m = line.match(/^((?: {4})*)(?:(\d{1,3}\.|[a-z]\.|[ivx]{2,5}\.|[-*•●○■]) )?(?:(#{1,2}) )?/);
  return {d: m[1].length/4, m: m[2] || '', h: m[3] || '', body: line.slice(m[0].length)};
}
const pre = l => STEP.repeat(l.d)+(l.m ? l.m+' ' : '')+(l.h ? l.h+' ' : '');
const isNum = m => m.length > 1;
const ROM = ['', 'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii', 'xiii', 'xiv', 'xv', 'xvi', 'xvii', 'xviii', 'xix', 'xx'];
const fits = (m, k) => { const t = m.slice(0, -1); return /^\d/.test(t) ? k === 0 || !valid(k, +t) : k === 1 ? t.length === 1 : k === 2 && ROM.includes(t); };
const valid = (k, n) => k === 0 || n < (k === 1 ? 27 : ROM.length);
const kindOf = m => /^\d/.test(m) ? 0 : m === 'i.' || m.length > 2 ? 2 : 1;                    // 0 = 1.  1 = a.  2 = i.
const valOf = (m, k) => { const t = m.slice(0, -1); return /^\d/.test(t) ? +t : k === 1 ? t.charCodeAt(0)-96 : Math.max(1, ROM.indexOf(t)); };
const mark = (k, n) => (valid(k, n) && k ? k === 1 ? String.fromCharCode(96+n) : ROM[n] : n)+'.';
// 重新編號。start(i) = 第 i 行如果是一串的第一個，要從幾號開始（null = 照它原本寫的）
function renum(L, start){
  const run = [];                                            // 每一層目前那一串 {k, n}
  L.forEach((l, i)=>{
    run.length = Math.min(run.length, l.d+1);
    if(!l.m || !isNum(l.m)){ if(l.m || !l.body || run.length > l.d) run.length = Math.min(run.length, l.body || l.m ? l.d : 0); return; }
    const r = run[l.d];
    if(r && fits(l.m, r.k)){ r.n++; l.m = mark(r.k, r.n); return; }
    const k = kindOf(l.m), n = start ? start(i) ?? valOf(l.m, k) : valOf(l.m, k);
    run[l.d] = {k, n}; l.m = mark(k, n); l.first = true;
  });
  return L;
}
const shift = (l, dir) => {                                  // 往內／往外一層，記號換成那一層的樣子
  const d = Math.max(0, Math.min(DEEP, l.d+dir)); if(d === l.d) return;
  if(BUL.includes(l.m)) l.m = BUL[d%3]; else if(isNum(l.m)) l.m = mark(((kindOf(l.m)+d-l.d)%3+3)%3, 1);
  l.d = d;
};

/* ---- 樣式放在最前面，頁面自己的 CSS 蓋得過去 ---- */
const css = document.createElement('style');
css.textContent = `
.rtbox{display:flex;flex-direction:column;gap:4px;flex:1;min-width:0;min-height:0}
.rtbar{display:flex;gap:4px;position:sticky;top:0;z-index:1;background:var(--bg)}
.rtbar span{flex:1}
.rt{flex:1;min-height:0;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;cursor:text;font-size:15px;line-height:1.8;padding:14px 18px;background:var(--panel);border:1px solid var(--line);border-radius:10px}
.rt:focus{outline:2px solid var(--accent);outline-offset:-1px}
.rt.none .ln:first-child::before{content:"…";color:var(--muted);pointer-events:none;position:absolute}
.ln{position:relative;padding-left:calc(var(--d)*1.8rem)}
.ln[data-m]{padding-left:calc((var(--d) + 1)*1.8rem)}
.ln[data-m]::before{content:attr(data-m);position:absolute;left:calc(var(--d)*1.8rem + .2rem);color:var(--muted);white-space:nowrap}
.ln[data-h]{font-weight:700;line-height:1.5}
.ln[data-h="1"]{font-size:1.6em}
.ln[data-h="2"]{font-size:1.25em}
.ln[data-h]:not(:first-child){margin-top:.35em}
.lk{color:var(--accent);text-decoration:underline;text-decoration-color:color-mix(in srgb,var(--accent) 40%,transparent);text-underline-offset:3px;cursor:pointer}
.lk:hover{text-decoration-color:currentColor}
.lk i{display:inline-block;padding:0 3px;color:var(--muted);opacity:.55}
.lk i:hover{color:var(--text);opacity:1}
.lk svg{vertical-align:-1px;pointer-events:none}
.lkpop{position:fixed;z-index:56;display:flex;flex-direction:column;gap:6px;width:min(320px,calc(100vw - 16px));padding:8px;background:var(--panel);border:1px solid var(--line2);border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.35)}
.lkpop[hidden]{display:none}
.lkpop div{display:flex;gap:4px}
.lkpop input{flex:1;min-width:0;background:var(--panel2);border:1px solid var(--line);border-radius:6px;padding:5px 8px}`;
document.head.prepend(css);
const ICONS = {
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  open: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  unlink: '<path d="M9 17H7A5 5 0 0 1 7 7M15 7h2a5 5 0 0 1 4 8M8 12h3M2 2l20 20"/>',
  heading: '<path d="M6 5v14M18 5v14M6 12h12"/>',
  outdent: '<path d="M4 5h16M11 10h9M11 14h9M4 19h16M7 9l-3 3 3 3"/>',
  indent: '<path d="M4 5h16M11 10h9M11 14h9M4 19h16M4 9l3 3-3 3"/>',
  upload: '<path d="M12 20V9M7 14l5-5 5 5M5 4h14"/>', download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
};
const icon = (n, sz) => '<svg viewBox="0 0 24 24" width="'+(sz||17)+'" height="'+(sz||17)+'" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+ICONS[n]+'</svg>';

async function readText(f){
  const buf = await f.arrayBuffer(), u8 = new Uint8Array(buf); let t;
  if(u8[0] === 0xFF && u8[1] === 0xFE) t = new TextDecoder('utf-16le').decode(buf);
  else try{ t = new TextDecoder('utf-8', {fatal: true}).decode(buf); }catch(e){ t = new TextDecoder('big5').decode(buf); }   // 舊的記事本檔案是 Big5
  return t.replace(/\r\n?/g, '\n').trimEnd();
}
function saveText(name, t){
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([t], {type: 'text/plain;charset=utf-8'}));
  a.download = name.replace(/[\\/:*?"<>|]/g, '_')+'.txt'; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href), 1e4);
}

window.RichText = function({change, file, onFile}){
  const box = document.createElement('div'), bar = document.createElement('div'), el = document.createElement('div');
  box.className = 'rtbox'; bar.className = 'rtbar'; box.append(bar, el);
  let cur = '', past = [], next = [], last = 0, composing = false, mute = false, lk = null;
  el.classList.add('rt'); el.contentEditable = 'true'; el.spellcheck = false;
  el.setAttribute('role', 'textbox'); el.setAttribute('aria-multiline', 'true');

  /* ---- 工具列 ---- */
  const pick = document.createElement('input'); pick.type = 'file'; pick.accept = '.txt,.md,text/plain';
  pick.onchange = async ()=>{                                // 接在後面
    const f = pick.files[0]; pick.value = ''; const t = f && await readText(f); if(!t) return;
    const was = cur, old = was.trimEnd();
    remember(true); commit(old ? old+'\n\n'+t : t, 0, 0, false); onFile?.(f.name, was);
  };
  for(const [ic, tip, fn] of [
    ['heading', '標題：大 → 中 → 一般（也可以在行首打 # 或 ##）', ()=>heading()],
    ['outdent', '往外一層 (Shift+Tab)', ()=>indent(-1)], ['indent', '往內一層 (Tab)', ()=>indent(1)], null,
    ['upload', '讀入文字檔（接在後面）', ()=>pick.click()], ['download', '存成文字檔', ()=>saveText(file(), cur)],
  ].map(x=>x || [])){
    const b = bar.appendChild(document.createElement(ic ? 'button' : 'span')); if(!ic) continue;
    b.type = 'button'; b.className = 'ib'; b.title = tip; b.dataset.rt = ic; b.innerHTML = icon(ic); b.onclick = fn;
    b.onpointerdown = b.onmousedown = e=>e.preventDefault();   // 按按鈕時游標留在原地
  }

  /* ---- 文字 ↔ 畫面 ---- */
  const text = ()=>all(el);
  const starts = t => { const o = [0]; for(let i = 0; (i = t.indexOf('\n', i)+1);) o.push(i); return o; };
  function offset(n, o){                                     // 畫面上的位置 → 第幾個字
    const kids = [...el.childNodes], base = i => kids.slice(0, i).reduce((s, c)=>s+ser(c).length+1, 0);
    if(n === el) return o < kids.length ? base(o)+(kids[o].dataset?.p || '').length : Math.max(0, base(kids.length)-1);
    let ln = n; while(ln.parentNode !== el) ln = ln.parentNode;
    const r = document.createRange(); r.setStart(ln, 0); r.setEnd(n, o);
    const f = [...r.cloneContents().childNodes].map(ser).join('').length, p = (ln.dataset?.p || '').length;
    return base(kids.indexOf(ln))+(n === ln && o === 0 ? p : Math.min(ser(ln).length, p+f));
  }
  function sel(){
    const s = getSelection(), n = text().length;
    if(!s.rangeCount || !el.contains(s.anchorNode)) return [n, n];
    const r = s.getRangeAt(0);
    return [offset(r.startContainer, r.startOffset), offset(r.endContainer, r.endOffset)];
  }
  function point(n){
    for(const ln of el.childNodes){
      const len = ser(ln).length;
      if(n > len){ n -= len+1; continue; }
      n = Math.max(0, n-ln.dataset.p.length);
      const kids = [...ln.childNodes];
      for(let i = 0; i < kids.length; i++){
        const c = kids[i], k = c.nodeName === 'BR' ? 0 : ser(c).length;
        if(c.nodeType === 3 && n <= k) return [c, n];
        if(n < k || c.nodeName === 'BR') return [ln, i];
        if(n === k && kids[i+1]?.nodeType !== 3) return [ln, i+1];
        n -= k;
      }
      return [ln, kids.length];
    }
    return [el, el.childNodes.length];
  }
  function select(a, b){
    const r = document.createRange(); r.setStart(...point(a)); r.setEnd(...point(b ?? a));
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  }
  const chip = t => '<a class="lk" contenteditable="false" data-raw="'+esc(t.raw)+'" href="'+esc(t.url)+'" target="_blank" rel="noopener noreferrer" draggable="false" title="'+esc(t.url)+'">'+esc(t.name)+'<i title="編輯">'+icon('edit', 12)+'</i></a>';
  function draw(t, skip){
    let at = 0;
    const h = t.split('\n').map(line=>{
      const l = parse(line), p = pre(l), off = at+p.length; at += line.length+1;
      let o = '', i = 0;
      for(const k of tokens(l.body)) if(off+k.at !== skip){ o += esc(l.body.slice(i, k.at))+chip(k); i = k.at+k.raw.length; }
      const rest = l.body.slice(i);
      return '<div class="ln" data-p="'+esc(p)+'" style="--d:'+l.d+'"'+(l.h ? ' data-h="'+l.h.length+'"' : '')+(l.m ? ' data-m="'+esc(isNum(l.m) ? l.m : DOT[l.d%3])+'"' : '')+'>'+o+esc(rest)+(rest ? '' : '<br>')+'</div>';
    }).join('');
    const y = el.scrollTop; el.innerHTML = h; el.scrollTop = y;
    el.classList.toggle('none', !t);
  }
  function store(t){ el.classList.toggle('none', !t); if(t !== cur){ cur = t; change(t); } }
  function remember(force){ const now = Date.now(); if(force || now-last > 700 || !past.length){ past.push(cur); while(past.length > 20 && past.length*cur.length > 4e6 || past.length > 200) past.shift(); } last = force ? 0 : now; next = []; }

  // 打字後：存檔；剛打完的網址變成一塊（游標還貼著它就先等等，可能還沒打完）
  function input(done){
    if(composing || mute) return;
    for(const a of el.querySelectorAll('.lk')){              // 緊接在網址後面打字：改成有名字的寫法，才不會黏進網址裡
      const nx = a.nextSibling, c = nx && (nx.nodeType === 3 ? nx.data[0] : isLk(nx) ? 'x' : '');
      if(a.dataset.raw === a.getAttribute('href') && c && !/\s/.test(c)) a.dataset.raw = linkRaw(a.textContent, a.dataset.raw);
    }
    const t = text(); if(t !== cur) remember();
    const focus = document.activeElement === el, [a, b] = focus ? sel() : [0, 0], s = getSelection();
    const inText = focus && done !== true && a === b && s.anchorNode?.nodeType === 3 && s.anchorOffset > 0;
    const urls = tokens(t), wait = inText ? urls.find(k=>k.bare && k.at+k.raw.length === a) : null;
    const want = urls.filter(k=>k !== wait).map(k=>k.raw).join('\n'), have = [...el.querySelectorAll('.lk')].map(x=>x.dataset.raw).join('\n');
    const lines = [...el.childNodes], odd = !lines.length || lines.some(x=>!isLn(x) || x.querySelector('div,p,span,br:not(:last-child)'));
    if(odd || lines.some(x=>pre(parse(ser(x))) !== x.dataset.p)) return commit(t, a, b, focus);   // 剛打出清單記號，或瀏覽器把行合併了
    if(want !== have){ draw(t, wait?.at); if(focus) select(a, b); }
    store(t);
  }
  // 換成新的文字 t：重新編號、重畫、把游標放回去（a、b = 在 t 裡的位置；fresh = 這幾行的編號從 1 開始算）
  function commit(t, a, b, focus, fresh){
    const old = renum(cur.split('\n').map(parse)), L = t.split('\n').map(parse), S = starts(t);
    const where = x => { let i = S.length-1; while(S[i] > x) i--; return [i, Math.max(0, x-S[i]-pre(L[i]).length)]; };
    const A = where(a), B = where(b), n0 = old.length, n1 = L.length;
    let head = 0, tail = 0; const same = (x, y) => x.body === y.body && x.m === y.m && x.d === y.d && x.h === y.h, was = cur.split('\n').map(parse);
    while(head < Math.min(n0, n1) && same(was[head], L[head])) head++;
    while(tail < Math.min(n0, n1)-head && same(was[n0-1-tail], L[n1-1-tail])) tail++;
    renum(L, i=>{                                            // 原本就是第一個的照舊；因為前面的行不見才變成第一個的，從 1 開始
      if(fresh?.has(i)) return 1;
      if(i >= head && i < n1-tail) return null;
      return old[i < head ? i : i+n0-n1].first ? null : 1;
    });
    const out = L.map(l=>pre(l)+l.body); t = out.join('\n');
    const back = ([i, c]) => out.slice(0, i).reduce((s, x)=>s+x.length+1, 0)+pre(L[i]).length+c;
    draw(t); store(t); if(focus){ select(back(A), back(B)); reveal(); }
  }
  function put(ins, a, b){                                   // 把 a~b 換成 ins
    remember(true); commit(cur.slice(0, a)+ins+cur.slice(b), a+ins.length, a+ins.length, true);
  }
  const lineAt = x => { const s = cur.lastIndexOf('\n', x-1)+1, e = cur.indexOf('\n', x), l = parse(cur.slice(s, e < 0 ? cur.length : e)); return {s, l, at: s+pre(l).length}; };
  const relabel = (o, l) => { remember(true); const p = pre(l), e = o.at; commit(cur.slice(0, o.s)+p+cur.slice(e), o.s+p.length, o.s+p.length, true, new Set([cur.slice(0, o.s).split('\n').length-1])); };
  function heading(){                                        // 選到的每一行：一般 → 大標題 → 中標題 → 一般
    const to = {'': '#', '#': '##', '##': ''}; let h = null;
    eachLine(l=>{ h ??= to[l.h]; l.h = h; });
  }
  const indent = dir => eachLine((l, i, L)=>{                // 選到的每一行往內／往外一層
    shift(l, dir);
    if(isNum(l.m)) for(let j = i-1; j >= 0 && L[j].d >= l.d && (L[j].m || L[j].body); j--) if(L[j].d === l.d){ if(isNum(L[j].m)) l.m = mark(kindOf(L[j].m), 1); break; }   // 接在同一層的後面，用一樣的編號方式
    return true;
  });
  function eachLine(fn){                                     // 改選到的每一行；fn 回傳 true = 這行的編號重新算
    if(document.activeElement !== el) el.focus();
    const [a, b] = sel(), S = starts(cur), L = cur.split('\n').map(parse), touched = new Set();
    const i0 = S.filter(x=>x <= a).length-1, i1 = S.filter(x=>x <= b).length-1, col = (x, i) => Math.max(0, x-S[i]-pre(L[i]).length);
    const ca = col(a, i0), cb = col(b, i1);
    for(let i = i0; i <= i1; i++){
      if(i1 > i0 && !L[i].m && !L[i].body) continue;
      if(fn(L[i], i, L)) touched.add(i);
    }
    const out = L.map(l=>pre(l)+l.body), pos = (i, c) => out.slice(0, i).reduce((s, x)=>s+x.length+1, 0)+pre(L[i]).length+c;
    remember(true); commit(out.join('\n'), pos(i0, ca), pos(i1, cb), true, touched);
  }
  function reveal(){
    const s = getSelection(); if(!s.rangeCount) return;
    let r = s.getRangeAt(0).getClientRects()[0];
    if(!r?.height){ let n = s.anchorNode; while(n && n.parentNode !== el) n = n.parentNode; r = n?.getBoundingClientRect?.(); }
    if(!r) return;
    let p = el; while(p && !(p.scrollHeight > p.clientHeight && /auto|scroll/.test(getComputedStyle(p).overflowY))) p = p.parentElement;   // 手機是整頁在捲
    if(!p) return;
    const b = p.getBoundingClientRect(), top = Math.max(b.top, p === el ? 0 : bar.getBoundingClientRect().bottom), end = Math.min(b.bottom, window.visualViewport?.height ?? innerHeight);
    if(r.bottom > end-10) p.scrollTop += r.bottom-end+30; else if(r.top < top+10) p.scrollTop -= top-r.top+30;
  }
  function hist(from, to){
    if(!from.length) return;
    to.push(cur); const t = from.pop(); let i = 0, j = 0;
    while(i < t.length && t[i] === cur[i]) i++;
    while(j < t.length-i && j < cur.length-i && t[t.length-1-j] === cur[cur.length-1-j]) j++;
    draw(t); store(t); select(t.length-j); reveal(); last = 0;
  }

  el.addEventListener('input', input);
  el.addEventListener('compositionstart', ()=>composing = true);
  el.addEventListener('compositionend', ()=>{ composing = false; setTimeout(input); });
  el.addEventListener('blur', ()=>{ composing = false; input(true); });
  el.addEventListener('beforeinput', e=>{
    if(e.isComposing || composing) return;
    const [a, b] = sel(), k = e.inputType;
    if(k === 'insertParagraph' || k === 'insertLineBreak'){
      e.preventDefault(); const o = lineAt(a), l = o.l;
      if(k === 'insertLineBreak') put('\n'+STEP.repeat(l.d+(l.m ? 1 : 0)), a, b);              // Shift+Enter：同一項裡換行
      else if(!l.body && a === b && l.h) relabel(o, {d: l.d, m: l.m});                          // 標題的下一行是一般文字
      else if(l.body && a === b && a === o.at && l.h) put(pre({d: l.d, m: l.m})+'\n', o.s, o.s);
      else if(!l.body && a === b && l.d) indent(-1);                                           // 空的項目再按 Enter：往外一層，最外層就結束清單
      else if(!l.body && a === b && l.m) relabel(o, {d: 0, m: ''});
      else put('\n'+pre({d: l.d, m: l.m}), a, b);
    }
    else if(k === 'historyUndo'){ e.preventDefault(); hist(past, next); }
    else if(k === 'historyRedo'){ e.preventDefault(); hist(next, past); }
    else if(k.startsWith('format') || k === 'insertFromDrop') e.preventDefault();
    else if(k.startsWith('delete')){
      if(a !== b){ e.preventDefault(); return put('', a, b); }
      const o = lineAt(a), r = getSelection().getRangeAt(0), n = r.startContainer;
      if(k.endsWith('Backward') && a === o.at && (o.l.h || o.l.m || o.l.d)){                   // 行首：先拿掉標題，再拿掉記號，再一層一層往外
        e.preventDefault(); return o.l.h ? relabel(o, {d: o.l.d, m: o.l.m}) : o.l.m ? relabel(o, {d: o.l.d, m: ''}) : indent(-1);
      }
      const p = isLn(n) ? n.childNodes[r.startOffset-1] : r.startOffset === 0 ? n.previousSibling : null;
      if(k === 'deleteContentBackward' && isLk(p)){ e.preventDefault(); return put('', a-p.dataset.raw.length, a); }   // 網址整塊一起刪
      const g = e.getTargetRanges?.()[0]; if(!g || !el.contains(g.startContainer) || !el.contains(g.endContainer)) return;
      const x = offset(g.startContainer, g.startOffset), y = offset(g.endContainer, g.endOffset);
      if(cur.slice(x, y).includes('\n')){ e.preventDefault(); put('', x, y); }                // 跨行的刪除自己做
    }
    else if(k === 'insertText' && cur.slice(a, b).includes('\n')){ e.preventDefault(); put(e.data || '', a, b); }
  });
  el.addEventListener('keydown', e=>{
    if(e.isComposing) return;
    if(e.key === 'Escape'){ el.blur(); return; }
    if(e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey){ e.preventDefault(); indent(e.shiftKey ? -1 : 1); return; }
    if(!(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if(k === 'z' || k === 'y'){ e.preventDefault(); e.stopPropagation(); if(k === 'z' && !e.shiftKey) hist(past, next); else hist(next, past); }
  });
  el.addEventListener('paste', e=>{
    e.preventDefault();
    const t = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n').replace(/^[ \t]+/gm, x=>x.replace(/\t/g, STEP)); if(!t) return;
    let [a, b] = sel(); const old = cur.slice(a, b), url = tokens(t.trim())[0];
    if(old.trim() && url?.bare && url.raw === t.trim() && !old.includes('\n') && !tokens(old).length) return put(linkRaw(old, url.url), a, b);   // 選了文字再貼網址 → 文字變成網址
    const glue = tokens(t).some(k=>k.bare && k.at+k.raw.length === t.length) && cur[b] && !/\s/.test(cur[b]) ? ' ' : '';
    const o = lineAt(a); if(a === o.at && (o.l.h || o.l.m || o.l.d) && pre(parse(t))) a = o.s;            // 貼上的是清單：用它自己的記號
    put(t+glue, a, b);
  });
  for(const ev of ['copy', 'cut']) el.addEventListener(ev, e=>{ const [a, b] = sel(); if(a === b) return; e.preventDefault(); const o = lineAt(a); e.clipboardData.setData('text/plain', cur.slice(a === o.at && cur.slice(a, b).includes('\n') ? o.s : a, b)); if(ev === 'cut') put('', a, b); });
  el.addEventListener('dragstart', e=>e.preventDefault());
  el.addEventListener('click', e=>{
    const a = e.target.closest('.lk'); if(!a) return;
    e.preventDefault();
    if(e.target.closest('i')) openPop(a); else go(a.href);
  });

  /* ---- 筆：改顯示的文字和網址 ---- */
  const pop = document.createElement('div'); pop.className = 'lkpop'; pop.hidden = true;
  pop.innerHTML = '<div><input title="顯示的文字"><button class="ib" title="打開">'+icon('open', 16)+'</button></div><div><input type="url" placeholder="https://" title="網址"><button class="ib" title="刪除網址，留下文字">'+icon('unlink', 16)+'</button></div>';
  document.body.appendChild(pop);
  const [name, url] = pop.querySelectorAll('input'), [bOpen, bDel] = pop.querySelectorAll('button');
  function openPop(a){
    closePop(); lk = a;
    const t = tokens(a.dataset.raw)[0], b = a.getBoundingClientRect();
    name.value = t.bare ? '' : t.name; name.placeholder = hostOf(t.url); url.value = t.url; pop.hidden = false;
    pop.style.left = Math.max(8, Math.min(b.left, innerWidth-pop.offsetWidth-8))+'px';
    pop.style.top = (b.bottom+pop.offsetHeight+12 < innerHeight ? b.bottom+6 : Math.max(8, b.top-pop.offsetHeight-6))+'px';
    name.focus(); name.select();
  }
  function closePop(){ if(!lk) return; const a = lk, t = tokens(a.dataset.raw)[0]; lk = null; pop.hidden = true; if(a.isConnected && t) a.outerHTML = chip(t); }
  pop.addEventListener('input', ()=>{
    const n = name.value.trim(), u = url.value.trim();
    if(!lk || !/^https?:\/\/\S+$/.test(u) || !hostOf(u)) return;   // 網址還沒打完就先不存
    const nx = lk.nextSibling, tight = nx?.nodeType === 3 && /^\S/.test(nx.data);
    const raw = n || tight ? linkRaw(n || hostOf(u), u) : u;
    if(tokens(raw)[0]?.raw !== raw) return;
    remember(); lk.dataset.raw = raw; lk.firstChild.data = n || hostOf(u); name.placeholder = hostOf(u); store(text());
  });
  pop.addEventListener('keydown', e=>{ if((e.key === 'Enter' && !e.isComposing) || e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); closePop(); } });
  bOpen.onclick = ()=>{ const t = lk && tokens(lk.dataset.raw)[0]; if(t) go(t.url); };
  bDel.onclick = ()=>{
    const a = lk; lk = null; pop.hidden = true; if(!a?.isConnected) return;
    const at = offset(a.parentNode, [...a.parentNode.childNodes].indexOf(a)), t = tokens(a.dataset.raw)[0];
    el.focus(); put(t.bare ? '' : t.name, at, at+a.dataset.raw.length);
  };
  document.addEventListener('pointerdown', e=>{ if(lk && !pop.contains(e.target)) closePop(); });

  draw('');
  return {
    get value(){ return cur; },
    // 從外面換內容（同步、復原、匯入）：不會觸發 change。reset = 換成另一篇，不留復原紀錄
    set(t, reset){
      if(composing || (t === cur && !reset)) return;
      closePop(); if(reset) past = []; else past.push(cur);
      next = []; last = 0;
      const focus = document.activeElement === el, [a, b] = focus ? sel() : [0, 0];
      cur = t; draw(t); if(focus) select(Math.min(a, t.length), Math.min(b, t.length));
    },
    box, el, sel, select,
    // 整頁重畫、會把編輯區拿下來再放回去時用：拿下來會觸發「離開」，不要讓它把舊內容存回去
    hold(on){ mute = on; if(on) closePop(); },
  };
};
RichText.tokens = tokens;
RichText.plain = src => { const text = src.split('\n').map(x=>{ const l = parse(x); return pre({d: l.d, m: l.m})+l.body; }).join('\n'); let o = '', i = 0; for(const t of tokens(text)){ o += text.slice(i, t.at)+t.name; i = t.at+t.raw.length; } return o+text.slice(i); };
})();
