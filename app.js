import { MicRecorder, pcmToWavBlob } from "./audio.js";
import { PauseSplitter, Checker } from "./pipeline.js";
import { Quran, Engine } from "./services.js";

const HF = "https://huggingface.co/obadx/muaalem-fastconformer-base-v1/resolve/71dedb9287be35dfadc8a42471a622b37f47e84c/";
const params = new URLSearchParams(location.search);
const LOCAL = ["localhost", "127.0.0.1"].includes(location.hostname);
const MODEL_BASE = LOCAL && params.has("localmodel") ? location.origin + "/__test/model/" : HF;
const ADVICE = "هذا المعلّم القرآني نموذج ذكاء اصطناعي قد يخطئ؛ فهو للإعانة فقط ولا يُعتمد عليه، وليس بديلاً عن معلّمٍ مُتقِنٍ مُجاز؛ لأنّ القرآن لا يُؤخذ إلا بالمشافهة.";
const JUZ = [[1,1],[2,142],[2,253],[3,93],[4,24],[4,148],[5,82],[6,111],[7,88],[8,41],[9,93],[11,6],[12,53],[15,1],[17,1],[18,75],[21,1],[23,1],[25,21],[27,56],[29,46],[33,31],[36,28],[39,32],[41,47],[46,1],[51,31],[58,1],[67,1],[78,1]];

const $ = (s, r = document) => r.querySelector(s);
const view = $("#view"), sheet = $("#sheet"), body = $("#sheetBody");
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const num = (n) => Number(n).toLocaleString("ar-EG");
const count = (n, one, two, few, many) => (n === 1 ? one : n === 2 ? two : num(n) + " " + (n % 100 >= 3 && n % 100 <= 10 ? few : many));
const DEFAULTS = { accepted: false, name: "", wird: [67, 1, 67, 12], mode: "hide", monfasel: 4, mottasel: 4, size: 1.75, review: true, log: [], spots: {} };
let db = { ...DEFAULTS };
try { db = { ...DEFAULTS, ...JSON.parse(localStorage.getItem("wird") || "{}") }; } catch {}
const save = () => { try { localStorage.setItem("wird", JSON.stringify(db)); } catch {} };

let Q = null, quran, engine, checker, ready = null, session = null;
const load = { model: 0, stage: "", error: "" };

// ------------------------------------------------------------ startup
async function boot() {
  Q = await (await fetch("quran.json")).json();
  if (!db.accepted) return welcome();
  home(); prepare();
}
function prepare() {
  if (ready) return ready;
  load.error = ""; load.stage = "";
  quran?.w.terminate(); engine?.w.terminate();
  keepAwake(true);
  quran = new Quran();
  engine = new Engine((m) => {
    if (m.type === "progress") { load.model = m.got / m.total; load.stage = "download"; } else if (m.type === "compiling") load.stage = "compile";
    drawLoad();
  });
  ready = (async () => {
    const vocab = (await (await fetch("vocab.json")).json()).phonemes;
    const [info] = await Promise.all([engine.init(MODEL_BASE), quran.init()]);
    checker = new Checker(vocab, quran); load.stage = "ready"; load.threads = info.threads;
    navigator.storage?.persist?.().catch(() => {});
  })();
  ready.then(() => { keepAwake(false); drawLoad(); }, (e) => {
    console.error(e); keepAwake(false); ready = null; load.detail = String(e.message || e).slice(0, 120);
    load.error = !navigator.onLine ? "انقطع الاتصال بالإنترنت."
      : load.stage === "compile" ? "اكتمل التنزيل، لكن تعذّر تشغيل المصحّح على هذا الجهاز. أغلق التطبيقات الأخرى ثم أعد المحاولة."
      : "توقّف التنزيل بسبب ضعف الاتصال.";
    if (load.stage !== "compile" && load.model > 0) load.error += ` اكتمل ${num(Math.round(load.model * 100))}٪، وسيُستكمل من حيث توقّف.`;
    drawLoad();
  });
  return ready;
}
// The screen going off is what most often kills a long download on phones.
let awake = null, wantAwake = false;
async function keepAwake(on) {
  wantAwake = on;
  if (!on) { awake?.release().catch(() => {}); awake = null; return; }
  try { const l = await navigator.wakeLock?.request("screen"); if (wantAwake) awake = l; else l?.release(); } catch {}
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && wantAwake) keepAwake(true); });
addEventListener("online", () => { if (load.error && !ready && load.stage !== "compile") { prepare(); drawLoad(); } });
function drawLoad() {
  const box = $("#load"); if (!box) return;
  const go = $("#go"); if (go) go.disabled = load.stage !== "ready";
  if (load.stage === "ready") { box.innerHTML = ""; return; }
  if (load.error) { box.innerHTML = `<div class="warn">${load.error}<button class="main wide" id="again" style="margin-top:10px">أكمل</button><p class="soft" dir="ltr" style="margin-top:8px">${esc(load.detail || "")}</p></div>`; $("#again").onclick = () => { prepare(); drawLoad(); }; return; }
  const pct = Math.round(load.model * 100);
  box.innerHTML = load.stage === "download" && pct < 100
    ? `<p>تنزيل المصحّح لأول مرة: ${num(pct)}٪ من ١٢٠ ميجا</p><progress max="100" value="${pct}"></progress><p class="soft">اترك التطبيق مفتوحًا حتى يكتمل. إذا انقطع الاتصال فسيُستكمل التنزيل من حيث توقّف.</p>`
    : `<p class="soft">يجري تجهيز المصحّح…</p><progress></progress>`;
}

// ------------------------------------------------------------ screens
function welcome() {
  view.innerHTML = `<h1>وِردي</h1><p class="soft">سمّع وردك، وراجع مواضع التشكيل والتجويد التي تحتاج انتباهك.</p>
  <div class="card" style="margin-top:20px"><strong>تنبيه قبل البدء</strong><p>${ADVICE}</p></div>
  <h2>اسمك</h2><input id="nm" type="text" maxlength="30" autocomplete="given-name" aria-label="اسمك" placeholder="اختياري">
  <p class="soft">اسمك وتسجيلاتك ونتائجك تبقى على هذا الجهاز.</p>
  <button class="main wide" id="ok" style="margin-top:16px">فهمت، ابدأ</button>`;
  $("#ok").onclick = () => { db.name = $("#nm").value.trim(); db.accepted = true; save(); home(); prepare(); };
}
const title = ([s1, a1, s2, a2]) => s1 === s2
  ? `سورة ${Q[s1 - 1][0]} ${a1 === 1 && a2 === Q[s1 - 1][1].length ? "كاملة" : `من ${num(a1)} إلى ${num(a2)}`}`
  : `من ${Q[s1 - 1][0]} ${num(a1)} إلى ${Q[s2 - 1][0]} ${num(a2)}`;
const ayat = ([s1, a1, s2, a2]) => { let n = 0; for (let s = s1; s <= s2; s++) n += (s === s2 ? a2 : Q[s - 1][1].length) - (s === s1 ? a1 : 1) + 1; return n; };
function advance(w) {
  let [, , s, a] = w, n = ayat(w); const step = () => { if (a < Q[s - 1][1].length) a++; else if (s < 114) { s++; a = 1; } else return false; return true; };
  if (!step()) { s = 1; a = 1; }
  const from = [s, a]; while (--n > 0 && step());
  return [...from, s, a];
}
function home() {
  session = null;
  const spots = Object.entries(db.spots).sort((x, y) => y[1] - x[1]).slice(0, 5);
  view.innerHTML = `<div class="row between"><h1>${db.name ? "أهلًا " + esc(db.name) : "وِردي"}</h1><button class="plain" id="set">الإعدادات</button></div>
  <div class="card today" style="margin-top:16px"><span class="soft">ورد اليوم، ${count(ayat(db.wird), "آية واحدة", "آيتان", "آيات", "آية")}</span><h2>${title(db.wird)}</h2>
    <div class="row"><button class="go grow" id="go" disabled>ابدأ التسميع</button><button id="edit">تغيير</button></div></div>
  <div id="load" aria-live="polite" style="margin-top:14px"></div>
  <h2>طريقة المراجعة</h2><div class="seg" role="group"><button data-m="hide" aria-pressed="${db.mode === "hide"}">غيبًا</button><button data-m="show" aria-pressed="${db.mode === "show"}">نظرًا</button></div>
  <p class="soft">${db.mode === "hide" ? "الآيات مخفية، وتظهر كل كلمة بعد قراءتها." : "الآيات ظاهرة أمامك أثناء القراءة."}</p>
  ${spots.length ? `<h2>مواضع تتكرر معك</h2><ul class="list">${spots.map(([k, n]) => { const [s, a, w] = k.split(":").map(Number); return `<li class="row between"><span><span class="quran" style="font-size:1.35rem;line-height:1.8">${esc(Q[s - 1][1][a - 1].split(" ")[w] || "")}</span> <span class="soft">${Q[s - 1][0]} ${num(a)}</span></span><span class="soft">${count(n, "مرة", "مرتان", "مرات", "مرة")}</span></li>`; }).join("")}</ul>` : ""}
  ${db.log.length ? `<h2>آخر المراجعات</h2><ul class="list">${db.log.slice(0, 7).map((l) => `<li><div class="row between"><span>${title(l.wird)}</span><span class="soft">${new Date(l.at).toLocaleDateString("ar-EG", { day: "numeric", month: "long" })}</span></div><span class="soft">أخطاء واضحة: ${num(l.sure)}، للمراجعة: ${num(l.review)}، متروك: ${num(l.skip)}</span></li>`).join("")}</ul>` : ""}`;
  drawLoad();
  $("#set").onclick = settings; $("#edit").onclick = editWird; $("#go").onclick = startSession;
  view.querySelectorAll("[data-m]").forEach((b) => (b.onclick = () => { db.mode = b.dataset.m; save(); home(); }));
}
function openSheet(html) { body.innerHTML = html; if (!sheet.open) sheet.showModal(); sheet.scrollTop = 0; }
sheet.onclick = (e) => { if (e.target === sheet) sheet.close(); };
sheet.addEventListener("close", () => { body.querySelectorAll("audio").forEach((a) => { a.pause(); URL.revokeObjectURL(a.src); }); });

function editWird() {
  const opts = (sel) => Q.map((s, i) => `<option value="${i + 1}" ${sel === i + 1 ? "selected" : ""}>${num(i + 1)}. ${s[0]}</option>`).join("");
  const [s1, a1, s2, a2] = db.wird;
  openSheet(`<h1>ورد اليوم</h1>
  <div class="grid" style="margin-top:14px"><label>من سورة<select id="s1">${opts(s1)}</select></label><label>آية<select id="a1"></select></label>
  <label>إلى سورة<select id="s2">${opts(s2)}</select></label><label>آية<select id="a2"></select></label></div>
  <label style="margin-top:12px">أو اختر جزءًا كاملًا<select id="jz"><option value="">بدون</option>${JUZ.map((_, i) => `<option value="${i}">الجزء ${num(i + 1)}</option>`).join("")}</select></label>
  <p id="bad" class="warn" hidden></p><button class="main wide" id="sv" style="margin-top:16px">حفظ الورد</button>`);
  const fill = (s, a, v) => { const n = Q[$(s).value - 1][1].length; $(a).innerHTML = Array.from({ length: n }, (_, i) => `<option value="${i + 1}">${num(i + 1)}</option>`).join(""); $(a).value = Math.min(v, n); };
  const set = (w) => { $("#s1").value = w[0]; fill("#s1", "#a1", w[1]); $("#s2").value = w[2]; fill("#s2", "#a2", w[3]); };
  set([s1, a1, s2, a2]);
  $("#s1").onchange = () => { fill("#s1", "#a1", 1); $("#s2").value = $("#s1").value; fill("#s2", "#a2", 999); };
  $("#s2").onchange = () => fill("#s2", "#a2", 999);
  $("#jz").onchange = (e) => { if (e.target.value === "") return; const i = +e.target.value, n = JUZ[i + 1]; let end = [114, 6]; if (n) end = n[1] > 1 ? [n[0], n[1] - 1] : [n[0] - 1, Q[n[0] - 2][1].length]; set([...JUZ[i], ...end]); };
  $("#sv").onclick = () => {
    const w = ["#s1", "#a1", "#s2", "#a2"].map((x) => +$(x).value);
    if (w[2] < w[0] || (w[2] === w[0] && w[3] < w[1])) { $("#bad").hidden = false; $("#bad").textContent = "نهاية الورد تسبق بدايته. عدّل آية النهاية."; return; }
    db.wird = w; save(); sheet.close(); home();
  };
}
function settings() {
  openSheet(`<h1>الإعدادات</h1>
  <label style="margin-top:14px">الاسم<input id="nm" type="text" maxlength="30" value="${esc(db.name)}"></label>
  <label style="margin-top:12px">المد المنفصل (رواية حفص)<select id="mf">${[2, 3, 4, 5].map((n) => `<option value="${n}" ${db.monfasel === n ? "selected" : ""}>${num(n)} حركات</option>`).join("")}</select></label>
  <label style="margin-top:12px">المد المتصل<select id="mt">${[4, 5, 6].map((n) => `<option value="${n}" ${db.mottasel === n ? "selected" : ""}>${num(n)} حركات</option>`).join("")}</select></label>
  <label style="margin-top:12px">حجم خط المصحف<select id="sz">${[["متوسط", 1.5], ["كبير", 1.75], ["أكبر", 2.15]].map(([t, v]) => `<option value="${v}" ${db.size === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
  <label class="row" style="margin-top:16px;color:var(--ink)"><input type="checkbox" id="rv" ${db.review ? "checked" : ""} style="width:22px;height:22px;margin:0"> أظهر مواضع «راجع الموضع» الأقل تأكدًا</label>
  <button class="main wide" id="sv" style="margin-top:18px">حفظ</button>
  <h2>عن المصحّح</h2><p>${ADVICE}</p>
  <p class="soft">يصحّح الحروف والحركات والمدود والغنة والقلقلة. لا يصحّح صفات الحروف مثل التفخيم والترقيق والهمس، وقد يفوته إظهار النون في موضع الإخفاء.</p>
  <p class="soft">نموذج المعلم القرآني من <a href="https://github.com/obadx/quran-muaalem" target="_blank" rel="noopener">obadx</a> برخصة <a href="LICENSE-QML.txt" target="_blank">QML</a>، ونص القرآن من <a href="https://tanzil.net" target="_blank" rel="noopener">مشروع تنزيل</a>. التصحيح يجري على جهازك ولا يُرسل صوتك إلى أي خادم.</p>
  <button class="wide" id="wipe">حذف سجل المراجعات</button>`);
  $("#sv").onclick = () => { db.name = $("#nm").value.trim(); db.monfasel = +$("#mf").value; db.mottasel = +$("#mt").value; db.size = +$("#sz").value; db.review = $("#rv").checked; save(); sheet.close(); home(); };
  $("#wipe").onclick = (e) => { if (e.target.dataset.sure) { db.log = []; db.spots = {}; save(); sheet.close(); home(); } else { e.target.dataset.sure = 1; e.target.textContent = "اضغط مرة أخرى لتأكيد الحذف"; } };
}

// ------------------------------------------------------------ session
async function startSession() {
  await ready;
  const words = await quran.start(...db.wird, db.monfasel, db.mottasel);
  session = { words, wird: db.wird, mode: db.mode, ptr: words.findIndex((w) => w.k === "aya"), first: words.findIndex((w) => w.k === "aya"), done: new Map(), errs: new Map(), segs: [], unknown: [], pending: 0, chain: Promise.resolve(), rec: null, hints: new Set(), finished: false };
  document.documentElement.style.setProperty("--q", db.size + "rem");
  drawSession();
}
function wordsHTML() {
  const { words } = session; let h = "";
  words.forEach((w, i) => {
    if (w.k !== "aya" && w.s === 0) return;
    if (w.w === 0 && ((w.k === "opt") || (w.a === 1 && (w.s === 1 || w.s === 9)))) h += `<span class="sura">سورة ${Q[w.s - 1][0]}</span>`;
    if (w.k === "opt" && w.w === 0) h += `<span class="bas">`;
    h += `<button class="w" data-i="${i}" tabindex="-1">${esc(w.t)}</button> `;
    const n = words[i + 1];
    if (w.k === "opt" && (!n || n.a !== w.a)) h += "</span>";
    if (w.k === "aya" && (!n || n.a !== w.a || n.s !== w.s)) h += `<span class="num" aria-label="نهاية الآية ${w.a}">${num(w.a)}</span> `;
  });
  return h;
}
function drawSession() {
  view.innerHTML = `<div class="row between"><button class="plain" id="back">رجوع</button><span class="soft">${title(session.wird)}</span></div>
  <div class="quran" id="mushaf">${wordsHTML()}</div><div class="pad"></div>
  <div class="dock"><div><div id="msg" class="soft" aria-live="polite">اضغط «اقرأ» وابدأ التلاوة. قف وأكمل كما تحب.</div><div class="meter"><i id="lvl"></i></div>
  <button class="main wide" id="mic">اقرأ</button>
  <div class="row" style="margin-top:10px"><button class="grow" id="redo" hidden>إعادة</button>${session.mode === "hide" ? `<button class="grow" id="hint">تلميح</button>` : ""}<button class="grow" id="end">النتيجة</button></div></div></div>`;
  $("#back").onclick = async () => { await stopMic(); home(); };
  $("#mic").onclick = () => (session.rec ? stopMic() : startMic());
  if ($("#hint")) $("#hint").onclick = () => { session.hints.add(session.ptr); paint(); scrollTo(session.ptr); };
  $("#end").onclick = finish; $("#redo").onclick = redo;
  $("#mushaf").onclick = (e) => { const b = e.target.closest(".w"); if (b) wordSheet(+b.dataset.i); };
  paint();
}
function state(i) {
  const s = session;
  if (s.words[i].k !== "aya") return s.done.has(i) || s.mode === "show" || i < s.first ? "" : "todo";
  const list = errorsAt(i);
  if (list.some((e) => e.level === "sure")) return "sure";
  if (list.length) return "review";
  if (s.done.has(i)) return "";
  if (i < s.ptr && i >= s.first) return "skip";
  return s.finished ? "todo" : s.mode === "hide" && !s.hints.has(i) ? "hid" : "";
}
// Start the same wird again from this screen. An unfinished reading is only dropped after asking.
async function redo() {
  const s = session;
  if (s.ptr < s.words.length && !confirm("تبدأ الورد من أوله؟ سيُمسح تصحيح ما قرأته الآن.")) return;
  $("#redo").disabled = $("#end").disabled = $("#mic").disabled = true;
  await stopMic();
  if (s !== session) return;
  await startSession(); scroll(0, 0);
}
const errorsAt = (i) => (session.errs.get(i) || []).filter((e) => !e.dismissed && (db.review || e.level === "sure"));
function paint() {
  const again = view.querySelector(".dock #redo"); if (again) again.hidden = !session.done.size;
  view.querySelectorAll(".w").forEach((b) => { const i = +b.dataset.i, c = state(i); b.className = "w " + c; const live = ["sure", "review", "skip"].includes(c); b.tabIndex = live ? 0 : -1; c === "hid" ? b.setAttribute("aria-label", "كلمة مخفية") : b.removeAttribute("aria-label"); });
}
function scrollTo(i) {
  const b = $(`.w[data-i="${i}"]`); if (!b) return; const r = b.getBoundingClientRect();
  if (r.bottom > innerHeight - 220 || r.top < 60) b.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion:reduce)").matches ? "auto" : "smooth" });
}
const say = (t) => { const m = $("#msg"); if (m) m.textContent = t; };

export function makeInput(s) {
  let parts = [], n = 0;
  return new PauseSplitter((h) => { parts.push(h); n += h.length; engine.feed(h); }, () => {
    const pcm = new Int16Array(n); let o = 0; for (const p of parts) for (const v of p) pcm[o++] = Math.max(-1, Math.min(1, v)) * 32767;
    parts = []; n = 0; s.pending++; const res = engine.end();
    s.chain = s.chain.then(async () => {
      try { take(s, await checker.segment(await res, s.ptr), pcm); } catch (e) { console.error(e); if (s === session) say("تعذّر تصحيح المقطع الأخير. أعد قراءته."); }
      s.pending--;
    });
  });
}
function take(s, r, pcm) {
  if (r.status === "short") return;
  const seg = s.segs.push(pcm) - 1;
  if (r.status !== "ok") { s.unknown.push(seg); if (s === session) say("لم أتعرّف على المقطع الأخير. أعده من بداية الآية."); return; }
  for (let i = r.start; i <= r.end; i++) { s.done.set(i, seg); s.errs.delete(i); }
  for (const e of r.errors) { const w = s.words[e.word]; if (w.k !== "aya") continue; e.seg = seg; s.errs.set(e.word, [...(s.errs.get(e.word) || []), e]); }
  s.ptr = Math.max(s.ptr, r.end + 1);
  if (s !== session) return;
  paint(); scrollTo(Math.min(r.end + 1, s.words.length - 1));
  if (r.unclear) say("جزء من المقطع الأخير غير واضح. اقترب من الميكروفون وأعده.");
  else say(s.ptr >= s.words.length ? "أتممت الورد. اضغط «النتيجة» أو «إعادة»." : r.errors.length ? "ظهرت مواضع للمراجعة." : "أكمل، أسمعك.");
  if (s.ptr >= s.words.length && s.rec) stopMic();
}
let lock = null;
async function startMic() {
  const s = session, mic = $("#mic"); mic.disabled = true;
  s.input = makeInput(s); const rec = new MicRecorder(); s.rec = rec;
  s.recDone = rec.start(() => { mic.disabled = false; mic.textContent = "توقّف"; say("أسمعك، تفضّل."); navigator.wakeLock?.request("screen").then((l) => (lock = l)).catch(() => {}); }, (x) => {
    s.input.push(x); let p = 0; for (const v of x) p = Math.max(p, Math.abs(v)); const l = $("#lvl"); if (l) l.style.width = Math.min(100, p * 160) + "%";
  }).catch((e) => {
    console.error(e); s.rec = null; mic.disabled = false; mic.textContent = "اقرأ";
    say(e.name === "NotAllowedError" ? "الميكروفون غير مسموح. فعّله للموقع من إعدادات المتصفح، ثم اضغط «اقرأ»." : "تعذّر تشغيل الميكروفون. أغلق أي تطبيق يستخدمه وحاول مرة أخرى.");
  });
}
async function stopMic() {
  const s = session; if (!s || !s.rec) return;
  const rec = s.rec; s.rec = null; rec.stop(); await s.recDone; s.input.flush(); lock?.release?.().catch(() => {}); lock = null;
  const mic = $("#mic"); if (mic) mic.textContent = "أكمل القراءة"; const l = $("#lvl"); if (l) l.style.width = 0;
  if (s.pending) say("أصحّح ما قرأت…");
}

// ------------------------------------------------------------ results
async function finish() {
  const s = session; $("#end").disabled = true; await stopMic();
  if (s.pending) say("أصحّح ما قرأت…"); await s.chain;
  if (s !== session) return;
  if (!s.done.size) { $("#end").disabled = false; say("لم أسمع تلاوة بعد. اضغط «اقرأ» وابدأ."); return; }
  s.finished = true; s.final = tally();
  db.log.unshift({ at: Date.now(), wird: s.wird, ...s.final }); db.log = db.log.slice(0, 60);
  s.words.forEach((w, i) => { if (w.k === "aya" && ["sure", "skip"].includes(state(i))) { const k = `${w.s}:${w.a}:${w.w}`; db.spots[k] = (db.spots[k] || 0) + 1; } });
  save(); results();
}
function tally() { const t = { sure: 0, review: 0, skip: 0 }; session.words.forEach((w, i) => { if (w.k === "aya") { const c = state(i); if (c in t) t[c]++; } }); return t; }
function results() {
  const s = session, t = tally(), full = s.ptr >= s.words.length;
  view.innerHTML = `<div class="row between"><h1>النتيجة</h1><button class="plain" id="back">الرئيسية</button></div><p class="soft">${title(s.wird)}${full ? "" : "، ولم يكتمل الورد"}</p>
  <div class="sums"><div><b>${num(t.sure)}</b>خطأ واضح</div><div><b>${num(t.review)}</b>راجع الموضع</div><div><b>${num(t.skip)}</b>كلمة متروكة</div></div>
  <p>${t.sure + t.review + t.skip ? "اضغط على الكلمة المعلّمة لتعرف السبب وتسمع قراءتك." : "لم يظهر موضع يحتاج مراجعة فيما قرأت."}</p>
  ${s.unknown.length ? `<p class="warn">${count(s.unknown.length, "مقطع واحد", "مقطعان", "مقاطع", "مقطعًا")} لم أتعرّف عليه فلم يُصحَّح.</p>` : ""}
  <div class="key"><span class="tag sure">خطأ واضح</span><span class="tag review">راجع الموضع</span><span class="tag skip">متروكة</span></div>
  <div class="card quran" id="mushaf">${wordsHTML()}</div>
  <div class="row" style="margin-top:18px"><button class="main grow" id="redo">أعد التسميع</button><button class="grow" id="next">الورد التالي</button></div>
  <p class="soft" style="margin-top:18px">${ADVICE}</p>`;
  paint(); scroll(0, 0);
  $("#back").onclick = home; $("#redo").onclick = startSession;
  $("#next").onclick = () => { db.wird = advance(s.wird); save(); home(); };
  $("#mushaf").onclick = (e) => { const b = e.target.closest(".w"); if (b) wordSheet(+b.dataset.i); };
}
export function explain(e) {
  const at = e.exp_l ? ` عند حرف ${e.exp_l.split(" ثم ")[0]}` : "";
  if (e.type === "tashkeel") return ["التشكيل", e.got_h ? `سمعت ${e.got_h}${at}، والصحيح ${e.exp_h}.` : `الصحيح ${e.exp_h}${at}.`];
  if (/_MADD/.test(e.rule)) return [e.rule_ar || "المد", e.op === "delete" || !e.got ? "لم أسمع المد في هذا الموضع." : e.exp_len > 0 && e.got_len > 0 ? `سمعت المد بمقدار ${num(e.got_len)} تقريبًا، والمطلوب ${num(e.exp_len)} حركات.` : "المد لم يظهر كما ينبغي."];
  if (e.rule === "QALQALAH") return ["القلقلة", e.op === "delete" ? `لم أسمع الحرف المقلقل ${e.exp_l}.` : "القلقلة غير ظاهرة."];
  if (e.type === "tajweed" && e.rule_ar) return [e.rule_ar, e.op === "delete" || !e.got ? "لم أسمع الحكم في هذا الموضع." : e.exp_len > 0 && e.got_len > 0 && e.got_len !== e.exp_len ? `المقدار المسموع ${num(e.got_len)}، والمطلوب ${num(e.exp_len)}.` : "الحكم لم يظهر كما ينبغي."];
  if (e.op === "insert") return ["زيادة", `سمعت زيادة: ${e.got_l || e.got}.`];
  if (e.op === "delete" || !e.got) return ["حرف ناقص", `لم أسمع: ${e.exp_l}.`];
  return ["الحرف", e.exp_l === e.got_l ? `نطق ${e.exp_l} لم يطابق المتوقع.` : `سمعت ${e.got_l}، والصحيح ${e.exp_l}.`];
}
function wordSheet(i) {
  const s = session, c = state(i); if (!["sure", "review", "skip"].includes(c)) return;
  const w = s.words[i], list = errorsAt(i);
  const seg = list[0]?.seg;
  openSheet(`<p class="soft">${Q[w.s - 1][0]}، آية ${num(w.a)}</p><div class="big">${esc(w.t)}</div>
  ${c === "skip" ? `<div class="err"><span class="tag skip">متروكة</span><p>لم أسمع هذه الكلمة في قراءتك.</p></div>` : list.map((e, k) => { const [t, d] = explain(e); return `<div class="err"><span class="tag ${e.level}">${e.level === "sure" ? "خطأ واضح" : "راجع الموضع"}</span><p><strong>${esc(t)}</strong><br>${esc(d)}</p><button class="plain" data-k="${k}">التنبيه غير صحيح</button></div>`; }).join("")}
  ${seg != null ? `<label>قراءتك في هذا المقطع<audio controls id="au"></audio></label>` : ""}
  <button class="wide" id="cl" style="margin-top:16px">إغلاق</button>`);
  if (seg != null) { const p = s.segs[seg], f = new Float32Array(p.length); for (let j = 0; j < p.length; j++) f[j] = p[j] / 32768; $("#au").src = URL.createObjectURL(pcmToWavBlob(f, f.length)); }
  $("#cl").onclick = () => sheet.close();
  body.querySelectorAll("[data-k]").forEach((b) => (b.onclick = () => {
    list[+b.dataset.k].dismissed = true; sheet.close();
    if (s.finished) { if (!["sure", "skip"].includes(state(i)) && c === "sure") { const k = `${w.s}:${w.a}:${w.w}`; if (--db.spots[k] <= 0) delete db.spots[k]; } Object.assign(db.log[0], tally()); save(); results(); } else paint();
  }));
}

// ------------------------------------------------------------ go
if (LOCAL && params.has("test")) window.__wird = { get session() { return session; }, get ready() { return ready; }, makeInput, results, finish };
(async () => {
  if ("serviceWorker" in navigator && !(LOCAL && params.has("nosw"))) {
    try {
      await navigator.serviceWorker.register("sw.js"); await navigator.serviceWorker.ready;
      if (!self.crossOriginIsolated && !sessionStorage.getItem("iso")) { sessionStorage.setItem("iso", "1"); location.reload(); return; }
    } catch (e) { console.warn("offline support unavailable", e); }
  }
  boot().catch((e) => { console.error(e); view.innerHTML = `<h1>وِردي</h1><p class="warn">تعذّر فتح التطبيق. تأكد من الاتصال ثم أعد فتحه.</p>`; });
})();
