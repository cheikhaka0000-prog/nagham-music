const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const dbName = "NaghamLibrary";
let songs = [];
let currentSong = null;
let objectUrls = new Map();

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("songs")) {
        db.createObjectStore("songs", { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function dbGetAll() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("songs", "readonly");
    const request = transaction.objectStore("songs").getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function dbPut(song) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("songs", "readwrite");
    transaction.objectStore("songs").put(song);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
  });
}

async function dbDelete(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("songs", "readwrite");
    transaction.objectStore("songs").delete(id);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
  });
}

function cleanFilename(name) {
  return name.replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ").trim();
}

function parseTrackName(name) {
  const base = name.replace(/\.[^/.]+$/, "").trim();
  const parts = base.split(/\s+-\s+/);
  return parts.length > 1
    ? { artist: parts.shift().trim(), title: parts.join(" - ").trim() }
    : { artist: "فنان غير معروف", title: cleanFilename(base) };
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60).toString().padStart(2, "0");
  return `${mins}:${secs}`;
}

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 2400);
}

function artworkMarkup(song) {
  if (song.cover) return `<img src="${song.cover}" alt="">`;
  return `<span>♫</span>`;
}

function renderGrid(container, list) {
  container.innerHTML = list.map((song) => `
    <article class="music-card" data-id="${song.id}">
      <div class="artwork">${artworkMarkup(song)}</div>
      <button class="card-play" aria-label="تشغيل ${song.title}" data-id="${song.id}">▶</button>
      <h3>${escapeHTML(song.title)}</h3>
      <p>${escapeHTML(song.artist)}</p>
    </article>
  `).join("");
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
  })[char]);
}

function refreshLibrary(filter = "") {
  const query = filter.trim().toLowerCase();
  const filtered = songs.filter((song) =>
    `${song.title} ${song.artist}`.toLowerCase().includes(query)
  );
  renderGrid($("#recentGrid"), filtered.slice(0, 5));
  renderGrid($("#libraryGrid"), filtered);
  $("#songCount").textContent = `${filtered.length} ${filtered.length === 1 ? "أغنية" : "أغاني"}`;
  $("#homeEmpty").style.display = songs.length ? "none" : "block";
  $$(".section-heading").forEach((heading) => heading.style.display = songs.length ? "flex" : "none");
}

async function handleFiles(files) {
  let added = 0;
  for (const file of [...files]) {
    if (!file.type.startsWith("audio/")) continue;
    const info = parseTrackName(file.name);
    const song = {
      id: crypto.randomUUID(),
      title: info.title,
      artist: info.artist,
      fileName: file.name,
      blob: file,
      addedAt: Date.now()
    };
    await dbPut(song);
    songs.unshift(song);
    added++;
  }
  refreshLibrary($("#globalSearch").value);
  showToast(added ? `تمت إضافة ${added} ${added === 1 ? "أغنية" : "أغاني"}` : "اختار ملف صوتي صالح");
}

function getObjectUrl(song) {
  if (!objectUrls.has(song.id)) objectUrls.set(song.id, URL.createObjectURL(song.blob));
  return objectUrls.get(song.id);
}

async function playSong(song) {
  currentSong = song;
  const audio = $("#audio");
  audio.src = getObjectUrl(song);
  $("#playerTitle").textContent = song.title;
  $("#playerArtist").textContent = song.artist;
  $("#playerArtwork").innerHTML = artworkMarkup(song);
  $("#lyricsTrackTitle").textContent = song.title;
  $("#lyricsTrackArtist").textContent = song.artist;
  $("#lyricsArtwork").innerHTML = artworkMarkup(song);
  await audio.play();
  updatePlayIcon(true);
  fetchLyrics(song);
}

function updatePlayIcon(isPlaying) {
  $("#playBtn").innerHTML = isPlaying
    ? '<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zm6 0h4v14h-4z"/></svg>'
    : '<svg viewBox="0 0 24 24"><path d="m8 5 11 7-11 7z"/></svg>';
}

function parseLRC(lrc) {
  if (!lrc) return [];
  const lines = [];
  for (const raw of lrc.split("\n")) {
    const match = raw.match(/^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\](.*)$/);
    if (!match) continue;
    const time = Number(match[1]) * 60 + Number(match[2]) + Number(match[3] || 0) / (match[3]?.length === 3 ? 1000 : 100);
    lines.push({ time, text: match[4].trim() });
  }
  return lines;
}

async function fetchLyrics(song) {
  const panel = $("#syncedLyrics");
  panel.innerHTML = '<span class="lyric-line">جاري البحث عن الكلمات...</span>';
  try {
    const duration = $("#audio").duration;
    let url = `https://lrclib.net/api/get?track_name=${encodeURIComponent(song.title)}&artist_name=${encodeURIComponent(song.artist)}`;
    if (Number.isFinite(duration)) url += `&duration=${Math.round(duration)}`;
    let response = await fetch(url);
    if (!response.ok) {
      response = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(`${song.artist} ${song.title}`)}`);
      if (!response.ok) throw new Error("Lyrics not found");
      const results = await response.json();
      const result = results.find((item) => item.syncedLyrics || item.plainLyrics) || results[0];
      renderLyrics(result);
    } else {
      renderLyrics(await response.json());
    }
  } catch {
    panel.innerHTML = '<span class="lyric-line">ما لقيناش كلمات متاحة للأغنية دي.</span>';
  }
}

function renderLyrics(result) {
  if (!result) {
    $("#syncedLyrics").innerHTML = '<span class="lyric-line">ما لقيناش كلمات للأغنية دي.</span>';
    return;
  }
  const lrc = parseLRC(result.syncedLyrics);
  if (lrc.length) {
    $("#syncedLyrics").innerHTML = lrc.map((line, index) =>
      `<div class="lyric-line" data-time="${line.time}" data-index="${index}">${escapeHTML(line.text || "♪")}</div>`
    ).join("");
  } else if (result.plainLyrics) {
    $("#syncedLyrics").innerHTML = result.plainLyrics
      .split("\n")
      .map((line) => `<div class="lyric-line">${escapeHTML(line || " ")}</div>`)
      .join("");
  } else {
    $("#syncedLyrics").innerHTML = '<span class="lyric-line">الكلمات مش متاحة حاليًا.</span>';
  }
}

async function manualLyricsSearch(event) {
  event.preventDefault();
  const track = $("#trackName").value.trim();
  const artist = $("#artistName").value.trim();
  const result = $("#lyricsResult");
  result.innerHTML = '<div class="search-placeholder"><p>جاري البحث...</p></div>';
  try {
    let response = await fetch(`https://lrclib.net/api/get?track_name=${encodeURIComponent(track)}&artist_name=${encodeURIComponent(artist)}`);
    if (!response.ok) {
      response = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(`${track} ${artist}`)}`);
    }
    if (!response.ok) throw new Error("Not found");
    const data = await response.json();
    const item = Array.isArray(data) ? data.find((entry) => entry.syncedLyrics || entry.plainLyrics) : data;
    if (!item || (!item.plainLyrics && !item.syncedLyrics)) throw new Error("No lyrics");
    const lyrics = item.syncedLyrics || item.plainLyrics;
    result.innerHTML = `
      <div class="lyric-text">${escapeHTML(lyrics).replace(/\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/g, "")}</div>
    `;
  } catch {
    result.innerHTML = '<div class="search-placeholder"><span>♪</span><p>ما لقيناش كلمات متاحة لهذا البحث.</p></div>';
  }
}

function switchView(name) {
  $$(".view").forEach((view) => view.classList.remove("active"));
  $(`#${name}View`)?.classList.add("active");
  $$(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.view === name));
  if (name !== "search") $("#lyricsPanel").classList.remove("open");
}

async function init() {
  songs = (await dbGetAll()).sort((a, b) => b.addedAt - a.addedAt);
  refreshLibrary();

  $("#sidebarUpload").addEventListener("click", () => $("#fileInput").click());
  $("#heroUpload").addEventListener("click", () => $("#fileInput").click());
  $("#fileInput").addEventListener("change", (event) => handleFiles(event.target.files));

  $$("[data-view]").forEach((button) => button.addEventListener("click", () => switchView(button.dataset.view)));

  $("#globalSearch").addEventListener("input", (event) => {
    refreshLibrary(event.target.value);
    if (event.target.value && !$("#libraryView").classList.contains("active")) switchView("library");
  });

  document.addEventListener("click", (event) => {
    const card = event.target.closest(".music-card");
    if (!card) return;
    const song = songs.find((item) => item.id === card.dataset.id);
    if (song) playSong(song);
  });

  $("#playBtn").addEventListener("click", async () => {
    if (!currentSong) {
      if (songs[0]) playSong(songs[0]);
      return;
    }
    if ($("#audio").paused) await $("#audio").play();
    else $("#audio").pause();
  });

  $("#audio").addEventListener("play", () => updatePlayIcon(true));
  $("#audio").addEventListener("pause", () => updatePlayIcon(false));
  $("#audio").addEventListener("loadedmetadata", () => $("#duration").textContent = formatTime($("#audio").duration));
  $("#audio").addEventListener("timeupdate", () => {
    const audio = $("#audio");
    $("#elapsed").textContent = formatTime(audio.currentTime);
    $("#progress").value = audio.duration ? (audio.currentTime / audio.duration) * 100 : 0;

    const lines = $$("#syncedLyrics .lyric-line[data-time]");
    let active = -1;
    lines.forEach((line, index) => {
      if (audio.currentTime >= Number(line.dataset.time)) active = index;
    });
    lines.forEach((line, index) => line.classList.toggle("active", index === active));
    if (active >= 0) lines[active]?.scrollIntoView({ block: "center", behavior: "smooth" });
  });
  $("#audio").addEventListener("ended", () => playNext(1));

  $("#progress").addEventListener("input", (event) => {
    if ($("#audio").duration) $("#audio").currentTime = ($("#audio").duration * event.target.value) / 100;
  });
  $("#volume").addEventListener("input", (event) => $("#audio").volume = event.target.value);
  $("#audio").volume = .8;

  $("#prevBtn").addEventListener("click", () => playNext(-1));
  $("#nextBtn").addEventListener("click", () => playNext(1));
  $("#lyricsBtn").addEventListener("click", () => $("#lyricsPanel").classList.toggle("open"));
  $("#closeLyrics").addEventListener("click", () => $("#lyricsPanel").classList.remove("open"));
  $("#lyricsSearch").addEventListener("submit", manualLyricsSearch);
}

function playNext(direction) {
  if (!songs.length) return;
  const index = currentSong ? songs.findIndex((song) => song.id === currentSong.id) : 0;
  const nextIndex = (index + direction + songs.length) % songs.length;
  playSong(songs[nextIndex]);
}

init().catch(() => showToast("تعذر فتح مكتبة الموسيقى"));
/* iPhone controls + lyrics fix */
(function(){
const A=document.querySelector('#audio'),P=document.querySelector('#progress');
const st=document.createElement('style');st.textContent='#progress{height:44px;min-height:44px;position:relative;z-index:60;touch-action:pan-x;-webkit-appearance:none;appearance:none;background:transparent}#progress::-webkit-slider-runnable-track{height:8px;border-radius:99px;background:rgba(255,255,255,.35)}#progress::-webkit-slider-thumb{-webkit-appearance:none;width:30px;height:30px;border-radius:50%;background:#fff;margin-top:-11px}.player button,.skip-btn{min-width:48px;min-height:48px}.lyric-line{cursor:pointer;padding:12px 8px;min-height:44px}.lyrics-search{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0}.lyrics-search input{flex:1;min-width:110px;min-height:44px;border-radius:10px;padding:8px}.lyrics-search button{min-height:44px;padding:8px 14px;border-radius:10px}';document.head.appendChild(st);
function clampSeek(t){if(!A||!isFinite(A.duration))return;A.currentTime=Math.max(0,Math.min(A.duration,t));}
let dragging=false;
if(P){P.addEventListener('pointerdown',()=>dragging=true);P.addEventListener('pointerup',()=>dragging=false);P.addEventListener('pointercancel',()=>dragging=false);const seek=()=>{if(isFinite(A.duration))clampSeek((Number(P.value)/100)*A.duration);};P.addEventListener('input',seek);P.addEventListener('change',seek);}
if(A)A.addEventListener('timeupdate',()=>{if(dragging||!P||!isFinite(A.duration)||!A.duration)return;P.value=(A.currentTime/A.duration)*100;const e=document.querySelector('#elapsed');if(e)e.textContent=formatTime(A.currentTime);});
const play=document.querySelector('#playBtn');
function skipBtn(label,sec){const b=document.createElement('button');b.type='button';b.className='skip-btn';b.textContent=label;b.setAttribute('aria-label',label);b.addEventListener('click',()=>clampSeek((A?A.currentTime:0)+sec));return b;}
if(play&&play.parentNode){play.parentNode.insertBefore(skipBtn('-10',-10),play);play.parentNode.insertBefore(skipBtn('+10',10),play.nextSibling);}
const lc=document.querySelector('#syncedLyrics');
if(lc)lc.addEventListener('click',e=>{const line=e.target.closest('.lyric-line');if(!line)return;const t=Number(line.dataset.time);if(isFinite(t)){clampSeek(t);if(A)A.play().catch(()=>{});}});
function clean(s){return String(s||'').replace(/\.(mp3|m4a|wav|ogg)$/i,'').replace(/[._]+$/,'').replace(/\s+/g,' ').trim();}
function setStatus(t){const el=document.querySelector('#lyricsState');if(el)el.textContent=t;}
function renderLyrics(data,artist,title){const tt=document.querySelector('#lyricsTrackTitle'),ta=document.querySelector('#lyricsTrackArtist');if(tt)tt.textContent=title;if(ta)ta.textContent=artist;if(data&&data.syncedLyrics){const lines=parseLRC(data.syncedLyrics);if(lc)lc.innerHTML=lines.map(l=>'<div class="lyric-line" data-time="'+l.time+'">'+escapeHTML(l.text)+'</div>').join('');setStatus('كلمات متزامنة — اضغط أي سطر للانتقال إليه');return true;}if(data&&data.plainLyrics){if(lc)lc.innerHTML=data.plainLyrics.split('\n').map(x=>'<div class="lyric-line plain">'+escapeHTML(x)+'</div>').join('');setStatus('كلمات الأغنية');return true;}if(lc)lc.innerHTML='<div class="lyric-line plain">لم أجد كلمات لهذه الأغنية</div>';setStatus('لم أجد كلمات لهذه الأغنية — جرّب البحث اليدوي');return false;}
async function searchLyrics(artist,title){artist=clean(artist);title=clean(title);if(!title)return;setStatus('جارٍ البحث عن الكلمات...');const key='lyrics:'+(artist+'|'+title).toLowerCase();try{const cached=localStorage.getItem(key);if(cached&&renderLyrics(JSON.parse(cached),artist,title))return;}catch(e){}
const urls=['https://lrclib.net/api/search?track_name='+encodeURIComponent(title)+(artist?'&artist_name='+encodeURIComponent(artist):''),'https://lrclib.net/api/search?q='+encodeURIComponent((artist+' '+title).trim())];
for(const u of urls){try{const r=await fetch(u);if(!r.ok)continue;const arr=await r.json();if(Array.isArray(arr)&&arr.length){const best=arr.find(x=>x.syncedLyrics)||arr[0];try{localStorage.setItem(key,JSON.stringify(best));}catch(e){}renderLyrics(best,artist,title);return;}}catch(e){}}
renderLyrics(null,artist,title);}
fetchLyrics=function(song){if(!song)return;let artist=clean(song.artist),title=clean(song.title);if(!artist||artist==='فنان غير معروف'){const parts=clean(song.name||song.title).split(' - ');if(parts.length>1){artist=clean(parts[0]);title=clean(parts.slice(1).join(' - '));}}searchLyrics(artist,title);};
const panel=document.querySelector('#lyricsPanel');
if(panel&&!document.querySelector('.lyrics-search')){const box=document.createElement('div');box.className='lyrics-search';box.innerHTML='<input id="manualArtist" placeholder="الفنان"><input id="manualTitle" placeholder="اسم الأغنية"><button type="button" id="manualLyricsBtn">ابحث عن الكلمات</button>';panel.prepend(box);box.querySelector('#manualLyricsBtn').addEventListener('click',()=>searchLyrics(box.querySelector('#manualArtist').value,box.querySelector('#manualTitle').value));}
let lastKey='';
if(A)A.addEventListener('play',()=>{if(typeof currentSong!=='undefined'&&currentSong){const k=(currentSong.artist||'')+'|'+(currentSong.title||'');if(k!==lastKey||!(lc&&lc.querySelector('.lyric-line[data-time]'))){lastKey=k;fetchLyrics(currentSong);}}});
})();
(function(){const s=document.createElement('style');s.textContent='.player{flex-wrap:wrap;height:auto;min-height:110px}.progress-wrap{order:-1;flex:1 1 100%;display:flex;align-items:center;gap:8px;position:relative;z-index:60}#progress{flex:1}.controls{flex-wrap:wrap;justify-content:center}';document.head.appendChild(s);})();
(function(){const p=document.querySelector('#progress'),pl=document.querySelector('.player');if(p&&pl){const w=document.createElement('div');w.style.cssText='order:-1;flex:1 1 100%;display:flex;align-items:center;gap:8px;position:relative;z-index:70;width:100%';const e=document.querySelector('#elapsed'),d=document.querySelector('#duration');if(e)w.appendChild(e);w.appendChild(p);p.style.flex='1';if(d)w.appendChild(d);pl.prepend(w);}})();
(function(){const s=document.createElement('style');s.textContent='.player{display:flex!important;flex-wrap:wrap!important;height:auto!important;min-height:140px!important;align-items:center}.player>*{min-width:0}';document.head.appendChild(s);})();

/* Apple Music style redesign + ID3 cover art */
(function(){
const css=`
:root{--accent:#fa2d48}
body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#0b0b10;color:#fff}
.sidebar{display:none!important}
.main,.content,main{margin:0!important;width:100%!important;max-width:760px;margin-inline:auto!important;padding:18px 16px 230px!important;box-sizing:border-box}
.hero{border-radius:28px;padding:26px 20px;background:linear-gradient(145deg,#3a1020,#16161f);box-shadow:0 20px 50px rgba(0,0,0,.45)}
.hero h1{font-size:34px}
#heroUploadBtn,.upload-btn{background:var(--accent)!important;color:#fff!important;padding:14px 24px;font-weight:700;border:0;border-radius:999px}
.library-grid,.songs-grid,#libraryGrid{display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr))!important;gap:18px!important}
.song-card,.track-card{background:#17171f!important;border-radius:20px!important;padding:12px!important;overflow:hidden;box-shadow:0 12px 30px rgba(0,0,0,.35)}
.song-card img,.track-card img{width:100%!important;aspect-ratio:1;object-fit:cover;border-radius:14px;display:block}
.song-card h3,.track-card h3{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin:10px 0 2px}
.song-card p,.track-card p{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;opacity:.65;margin:0}
.player{position:fixed!important;left:10px!important;right:10px!important;bottom:10px!important;z-index:100!important;display:flex!important;flex-wrap:wrap!important;height:auto!important;padding:12px 14px!important;border-radius:24px!important;background:rgba(28,28,36,.88)!important;backdrop-filter:blur(22px);-webkit-backdrop-filter:blur(22px);box-shadow:0 18px 50px rgba(0,0,0,.55);gap:6px 10px;align-items:center;box-sizing:border-box}
.player-track{display:flex!important;align-items:center;gap:12px;flex:1 1 100%;min-width:0;order:1}
.player-track img{width:54px!important;height:54px!important;border-radius:12px;object-fit:cover;flex:0 0 54px}
.player-meta,.track-meta{min-width:0;flex:1}
#currentTitle,#currentArtist{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin:0}
#currentTitle{font-weight:700;font-size:17px}#currentArtist{opacity:.65}
.player-progress,.progress-area{order:2;flex:1 1 100%;display:flex!important;align-items:center;gap:10px;width:100%}
#progress{flex:1;height:44px;min-height:44px;accent-color:var(--accent);position:relative;z-index:110}
#elapsed,#duration{font-size:12px;opacity:.7;min-width:34px;text-align:center}
.player-controls{order:3;flex:1 1 100%;display:flex!important;justify-content:space-evenly;align-items:center}
.player-controls button,.player button{min-width:48px;min-height:48px;background:transparent;color:#fff;border:0}
#playBtn{width:64px;height:64px;border-radius:50%;background:var(--accent)!important;font-size:24px}
#lyricsPanel{border-radius:28px;background:#14141c;padding:20px}
.lyric-line{font-size:20px;line-height:1.7;opacity:.45;padding:10px;cursor:pointer;min-height:44px}
.lyric-line.active{opacity:1;font-size:24px;font-weight:800}
`;
const s=document.createElement('style');s.textContent=css;document.head.appendChild(s);
async function id3Cover(blob){try{const buf=await blob.slice(0,Math.min(blob.size,3000000)).arrayBuffer();const b=new Uint8Array(buf);if(b[0]!==73||b[1]!==68||b[2]!==51)return null;const ver=b[3];const size=((b[6]&127)<<21)|((b[7]&127)<<14)|((b[8]&127)<<7)|(b[9]&127);let p=10;const end=Math.min(b.length,10+size);while(p+10<=end){const id=String.fromCharCode(b[p],b[p+1],b[p+2],b[p+3]);if(!/[A-Z0-9]{4}/.test(id))break;let fs;if(ver===4)fs=((b[p+4]&127)<<21)|((b[p+5]&127)<<14)|((b[p+6]&127)<<7)|(b[p+7]&127);else fs=(b[p+4]<<24)|(b[p+5]<<16)|(b[p+6]<<8)|b[p+7];if(fs<=0)break;if(id==='APIC'){let q=p+10;const enc=b[q++];let mime='';while(q<p+10+fs&&b[q])mime+=String.fromCharCode(b[q++]);q+=2;if(enc===1||enc===2){while(q+1<p+10+fs&&!(b[q]===0&&b[q+1]===0))q+=2;q+=2;}else{while(q<p+10+fs&&b[q])q++;q++;}const img=b.slice(q,p+10+fs);if(img.length)return URL.createObjectURL(new Blob([img],{type:mime||'image/jpeg'}));}p+=10+fs;}}catch(e){}return null;}
async function applyCovers(){if(typeof songs==='undefined')return;for(const song of songs){if(!song.cover&&song.blob){const url=await id3Cover(song.blob);if(url)song.cover=url;}if(song.cover){document.querySelectorAll('img').forEach(img=>{const card=img.closest('[data-id],.song-card,.track-card');if(card&&(card.dataset.id==song.id||card.textContent.includes(song.title)))img.src=song.cover;});if(typeof currentSong!=='undefined'&&currentSong&&currentSong.id===song.id){const pc=document.querySelector('#currentCover,.player-track img');if(pc)pc.src=song.cover;}}}}
setTimeout(applyCovers,800);setInterval(applyCovers,4000);
const fi=document.querySelector('#fileInput');if(fi)fi.addEventListener('change',()=>setTimeout(applyCovers,1200));
const A=document.querySelector('#audio');if(A)A.addEventListener('play',()=>setTimeout(applyCovers,300));
})();

(function(){const s=document.createElement('style');s.textContent='.music-card{background:#17171f!important;border-radius:20px!important;padding:12px!important;overflow:hidden}.music-card .artwork{width:100%;aspect-ratio:1;border-radius:14px;overflow:hidden;background:#26262f}.music-card .artwork img{width:100%;height:100%;object-fit:cover;display:block}.music-card h3,.music-card p{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.card-play{position:static!important;margin-top:8px;min-width:48px;min-height:48px;border-radius:50%;background:#fa2d48!important;color:#fff;border:0}#playerTitle,#playerArtist{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin:0}#playerArtwork{width:54px;height:54px;border-radius:12px;overflow:hidden;flex:0 0 54px;background:#26262f}#playerArtwork img{width:100%;height:100%;object-fit:cover;display:block}.player-info{min-width:0;flex:1}';document.head.appendChild(s);function paint(){if(typeof songs==='undefined')return;for(const song of songs){if(!song.cover)continue;document.querySelectorAll('.music-card').forEach(card=>{if(card.textContent.includes(song.title)){const a=card.querySelector('.artwork');if(a&&!a.querySelector('img'))a.innerHTML='<img alt="">';const img=a&&a.querySelector('img');if(img&&img.src!==song.cover)img.src=song.cover;}});if(typeof currentSong!=='undefined'&&currentSong&&currentSong.id===song.id){const pa=document.querySelector('#playerArtwork');if(pa){if(!pa.querySelector('img'))pa.innerHTML='<img alt="">';pa.querySelector('img').src=song.cover;}}}}setInterval(paint,1500);})();
