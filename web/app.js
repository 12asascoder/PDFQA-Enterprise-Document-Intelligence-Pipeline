import { descentScene, libraryScene, orbitScene, ply } from "./scene.js";

const $ = (id) => document.getElementById(id);
/** Build an element. Text always goes in as text, never as markup. */
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids.filter((k) => k != null && k !== false));
  return node;
};
const count = (n, one, many = one + "s") => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
const bare = (name) => name.replace(/\.(pdf|txt)$/i, "").replaceAll("_", " ");
const where = (p) => (p.page ? `Page ${p.page}` : "Text file");

async function api(path, options) {
  let r;
  try { r = await fetch("/api/" + path, options); } catch { throw new Error("Can't reach PDFQA. Check that app.py is still running."); }
  if (r.ok) return r.status === 204 ? null : r.json();
  const { detail } = await r.json().catch(() => ({}));
  throw new Error(typeof detail === "string" ? detail : `Something went wrong (error ${r.status}).`);
}
const post = (path, body) => api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
const say = (text) => ($("notice").textContent = text);
const attempt = (fn) => async (...args) => { try { return await fn(...args); } catch (e) { say(e.message); $("notice").scrollIntoView({ block: "nearest" }); } };

/* ---- 3D: the page still works if WebGL is unavailable ---- */
const quiet = { setPoints() {}, raise() {}, light() {} };
const names = new Map();
const make = (fn, fallback) => { try { return fn(); } catch (e) { console.warn("3D is unavailable:", e); return fallback; } };
const sheets = make(() => libraryScene($("scene"), {
  onOpen: (id) => openPassage(id),
  onHover(s, x, y) {
    const tip = $("tip");
    tip.hidden = !s;
    if (!s) return;
    tip.textContent = bare(names.get(s.doc) ?? "Open this passage");
    tip.style.left = `${Math.min(x + 14, $("scene").clientWidth - tip.offsetWidth - 8)}px`;
    tip.style.top = `${y + 14}px`;
  },
}), quiet);
const showOrbit = make(() => orbitScene($("orbit-canvas"), $("orbit-labels"), (id) => showName(id)), () => {});
make(() => descentScene($("descent")));

/* ---- library ---- */
let shown = 50, passages = -1, wasActive = false, timer, confirming = null;

function describe(d) {
  if (d.status === "queued") return "Waiting";
  if (d.status === "reading") return d.total ? `Reading page ${d.done} of ${d.total}` : "Checking the file";
  if (d.status === "indexing") return `Indexing passage ${d.done} of ${d.total}`;
  if (d.status === "failed") return d.error;
  return [d.pages && count(d.pages, "page"), d.ocr_pages && `${count(d.ocr_pages, "page")} read from scans`,
    d.empty_pages && `${count(d.empty_pages, "page")} without text`, d.topics.length && `Mentions ${d.topics.slice(0, 4).join(", ")}`].filter(Boolean).join(". ");
}

function row(d) {
  const act = (text, fn, cls = "") => el("button", { textContent: text, className: cls, ariaLabel: `${text} ${bare(d.name)}`, onclick: attempt(fn) });
  const swatch = el("i"); swatch.style.background = ply(d.id);
  const busy = ["reading", "indexing"].includes(d.status);
  return el("li", { className: "doc" }, swatch,
    el("div", { className: "name", textContent: bare(d.name) }),
    el("div", { className: "acts" },
      d.status === "ready" && act("Search in this", () => { setScope(d); $("query").focus(); }),
      d.status === "failed" && act("Retry", async () => { await post(`documents/${d.id}/retry`); refresh(); }),
      el("a", { href: `/api/documents/${d.id}/file`, target: "_blank", rel: "noopener", textContent: "Open" }),
      confirming === d.id
        ? act("Confirm remove", async () => { confirming = null; await api(`documents/${d.id}`, { method: "DELETE" }); if (scope?.id === d.id) setScope(null); refresh(); }, "sure")
        : act("Remove", () => { confirming = d.id; refresh(); setTimeout(() => { if (confirming === d.id) { confirming = null; refresh(); } }, 5000); })),
    el("div", { className: "about" + (d.status === "failed" ? " bad" : "") }, describe(d),
      busy && d.total > 0 && el("progress", { max: d.total, value: d.done, ariaLabel: `Progress for ${bare(d.name)}` })));
}

// Each question is offered only while the sample report it is about is in the library.
const STARTERS = [["CostCo Climate", "How will Costco cut its supply chain emissions?"], ["Apple_2023", "When did Apple become carbon neutral?"], ["Boeing 2023", "What is Boeing doing about sustainable aviation fuel?"]];

async function refresh() {
  clearTimeout(timer);
  let wait = 15000;
  try {
    const [s, docs] = await Promise.all([api("status"), api(`documents?limit=${Math.min(shown, 200)}`)]);
    docs.forEach((d) => names.set(d.id, d.name));
    const focused = document.activeElement?.ariaLabel;
    const order = (d) => ({ reading: 0, indexing: 0, failed: 1, queued: 3 })[d.status] ?? 2;
    $("docs").replaceChildren(...docs.sort((a, b) => order(a) - order(b)).map(row));
    if (focused) [...$("docs").querySelectorAll("button")].find((b) => b.ariaLabel === focused)?.focus();
    $("more").hidden = s.documents <= docs.length || shown >= 200;
    $("summary").textContent = !s.documents ? "Nothing here yet. Add a PDF to begin."
      : `${count(s.documents, "document")}, ${count(s.passages, "passage")}.` + (s.active ? ` ${s.active} still being read; finished ones are searchable now.` : "") + (s.scans ? "" : " Install Tesseract to read scanned pages.");
    const ready = docs.filter((d) => d.status === "ready").map((d) => d.name);
    const offers = STARTERS.filter(([name]) => ready.some((r) => r.startsWith(name))).map(([, q]) => q);
    const key = s.documents ? offers.join() : "empty";
    if ($("starters").dataset.key !== key) {
      $("starters").dataset.key = key;
      $("starters").replaceChildren(...(s.documents ? offers.map((q) => el("button", { type: "button", textContent: q, onclick: () => ask(q) }))
        : [el("button", { type: "button", className: "button line", textContent: `Try it with ${s.samples} sample reports`, onclick: attempt(async () => { await post("samples"); say("Reading the sample reports. The first ones are ready in a few seconds."); refresh(); }) })]));
    }
    if (s.models === "failed") say(`The search model could not load: ${s.model_error}`);
    if (s.passages !== passages) {
      passages = s.passages;
      sheets.setPoints((await api("map")).points);
      await listNames();
    }
    if (wasActive && !s.active) say(s.failed ? `Finished. ${count(s.failed, "document")} couldn't be read; see the library below.` : "Everything is read and searchable.");
    wasActive = s.active > 0;
    if (s.active || s.models === "loading") wait = 1200;
  } catch (e) { say(e.message); wait = 5000; }
  timer = setTimeout(refresh, wait);
}
$("more").onclick = () => { shown += 50; refresh(); };

const upload = attempt(async (list) => {
  const files = [...list];
  if (!files.length) return;
  say(`Adding ${count(files.length, "file")}`);
  const body = new FormData();
  files.forEach((f) => body.append("files", f));
  const out = await api("documents", { method: "POST", body });
  const bad = out.filter((o) => o.error), again = out.filter((o) => o.duplicate), added = out.length - bad.length - again.length;
  say([added && `Added ${count(added, "document")}.`, again.length && `${count(again.length, "file")} already in your library.`, ...bad.map((b) => `${b.name}: ${b.error}`)].filter(Boolean).join(" "));
  await refresh();
  $("library").scrollIntoView();
});
document.addEventListener("click", (e) => {
  const action = e.target.closest("[data-action]")?.dataset.action;
  if (action === "pick") $("files").click();
  if (action === "close") $("source").close();
});
$("files").onchange = (e) => { upload(e.target.files); e.target.value = ""; };
let depth = 0;
const carriesFiles = (e) => e.dataTransfer?.types.includes("Files");
addEventListener("dragenter", (e) => { if (carriesFiles(e)) { depth++; $("dropping").hidden = false; } });
addEventListener("dragleave", (e) => { if (carriesFiles(e) && --depth <= 0) { depth = 0; $("dropping").hidden = true; } });
addEventListener("dragover", (e) => carriesFiles(e) && e.preventDefault());
addEventListener("drop", (e) => { if (!carriesFiles(e)) return; e.preventDefault(); depth = 0; $("dropping").hidden = true; upload(e.dataTransfer.files); });

/* ---- search ---- */
let scope = null, turn = 0;
const hero = $("top");

function setScope(doc) {
  scope = doc;
  $("scope").hidden = !doc;
  $("scope").replaceChildren(...(doc ? [`Searching only ${bare(doc.name)}.`, el("button", { type: "button", textContent: "Search everything", onclick: () => setScope(null) })] : []));
}

const run = attempt(async (query) => {
  const mine = ++turn;
  $("search").ariaBusy = "true";
  say("");
  try {
    const found = await post("search", { query, doc_ids: scope ? [scope.id] : null });
    if (mine === turn) showResults(found);
  } finally { if (mine === turn) $("search").ariaBusy = "false"; }
});
const ask = (q) => { $("query").value = q; run(q); hero.scrollIntoView(); };
function reset() { turn++; hero.classList.remove("searched"); $("results").hidden = true; sheets.raise([]); say(""); }
$("search").onsubmit = (e) => { e.preventDefault(); const q = $("query").value.trim(); q ? run(q) : reset(); };
$("query").oninput = (e) => { if (!e.target.value) reset(); };

function showResults({ answer, hits, stats }) {
  const close = answer && answer.score > -6; // the cross-encoder scores unrelated text near -11
  const from = close && hits.find((h) => h.id === answer.passage_id);
  hero.classList.add("searched");
  $("results").hidden = false;
  $("results").scrollTop = 0;
  $("results").replaceChildren(
    close ? el("div", { className: "answer" }, el("p", { textContent: answer.text }),
      el("button", { textContent: `${bare(from.name)}${from.page ? `, page ${from.page}` : ""}`, onclick: () => openPassage(from.id, answer.text) }))
      : el("div", { className: "answer none" }, el("p", { textContent: hits.length ? "Nothing in your library answers this closely. These are the nearest passages." : "No passages to search yet. Add a document first." })),
    ...hits.map((h) => {
      const b = el("button", { className: "hit", onclick: () => openPassage(h.id) },
        el("b", {}, el("span", { textContent: bare(h.name) }), el("span", { textContent: where(h) })), el("p", { textContent: h.text }));
      b.onpointerenter = b.onfocus = () => { sheets.light(h.id); };
      b.onpointerleave = b.onblur = () => sheets.light(null);
      return b;
    }),
    el("p", { className: "timing", textContent: `${(stats.total_ms / 1000).toFixed(2)} seconds. Finding by meaning took ${stats.meaning_ms} ms, keywords ${stats.keyword_ms} ms; the rest was re-reading the best matches.` }));
  sheets.raise(hits);
}

/* ---- source page ---- */
const openPassage = attempt(async (id, sentence) => {
  const p = await api(`passages/${id}`), body = $("source-body");
  $("source-title").textContent = `${bare(p.name)}${p.page ? `, page ${p.page}` : ""}`;
  $("source-file").href = `/api/documents/${p.doc_id}/file${p.page ? `#page=${p.page}` : ""}`;
  const quote = el("div", {}, el("div", { className: "quote" },
    p.before && el("span", { className: "near", textContent: p.before + "\n\n" }), el("mark", { textContent: p.text }), p.after && el("span", { className: "near", textContent: "\n\n" + p.after })),
    el("div", { className: "tags" }, ...p.entities.map((e) => el("button", { textContent: e.name, onclick: () => { $("source").close(); showName(e.id); $("names").scrollIntoView(); } }))));
  body.className = "source-body" + (p.kind === "pdf" ? "" : " text");
  body.replaceChildren(...(p.kind === "pdf" ? [el("div", { className: "paper" }, el("img", { src: `/api/passages/${id}/page.png`, alt: `Page ${p.page} of ${bare(p.name)} with the passage highlighted` }))] : []), quote);
  if (!$("source").open) $("source").showModal();
  quote.querySelector("mark").scrollIntoView({ block: "center" });
});
$("source").onclick = (e) => { if (e.target === $("source")) $("source").close(); };

/* ---- names ---- */
let current = null;
async function listNames() {
  const rows = await api(`entities?q=${encodeURIComponent($("find-name").value)}`);
  $("name-list").replaceChildren(...rows.map((r) => {
    const b = el("button", { onclick: () => showName(r.id) }, el("span", { textContent: r.name }), el("span", { textContent: count(r.documents, "document") }));
    b.dataset.id = r.id;
    b.ariaPressed = String(r.id === current);
    return el("li", {}, b);
  }));
  if (!rows.length) $("name-list").append(el("li", { textContent: $("find-name").value ? "No names match." : "Names appear here once a document is read." }));
  if (!current && rows.length) await showName(rows[0].id);
}
const showName = attempt(async (id) => {
  const e = await api(`entities/${id}`);
  current = id;
  showOrbit(e);
  for (const b of $("name-list").querySelectorAll("button")) b.ariaPressed = String(+b.dataset.id === id);
  $("mentions").replaceChildren(...e.passages.slice(0, 3).map((p) => el("button", { onclick: () => openPassage(p.id) },
    el("b", { textContent: bare(p.name) }), el("span", { textContent: p.text }))));
});
let typing;
$("find-name").oninput = () => { clearTimeout(typing); typing = setTimeout(attempt(listNames), 180); };

/* ---- measured growth ---- */
async function chart() {
  const data = await (await fetch("benchmark.json")).json(), W = 560, H = 330, L = 8, R = 8, T = 26, B = 34;
  const top = data.at(-1).passages, x = (n) => L + (n / top) * (W - L - R), y = (n) => H - B - (n / top) * (H - T - B);
  const ns = "http://www.w3.org/2000/svg";
  const s = (tag, attrs, text) => { const n = document.createElementNS(ns, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); if (text) n.textContent = text; return n; };
  const line = (get) => data.map((d, i) => `${i ? "L" : "M"}${x(d.passages)},${y(get(d))}`).join("");
  const k = (n) => (n >= 1000 ? `${n / 1000},000` : n), last = data.at(-1);
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `At ${last.passages.toLocaleString("en")} passages, PDFQA compares about ${last.compared.toLocaleString("en")}; checking everything compares all of them.` });
  for (const n of [0, 25000, 50000, 75000, 100000]) {
    svg.append(s("line", { x1: L, x2: W - R, y1: y(n), y2: y(n), stroke: "var(--rule)" }));
    svg.append(s("text", { x: x(n), y: H - 10, "text-anchor": n ? (n === top ? "end" : "middle") : "start" }, k(n) || "0"));
  }
  svg.append(s("path", { d: line((d) => d.passages), fill: "none", stroke: "var(--context)", "stroke-width": 2 }));
  svg.append(s("path", { d: line((d) => d.compared), fill: "none", stroke: "var(--series)", "stroke-width": 3 }));
  svg.append(s("text", { x: W - R - 130, y: y(top) + 26, "text-anchor": "end", class: "strong" }, `Checking everything: ${top.toLocaleString("en")}`));
  svg.append(s("text", { x: W - R, y: y(last.compared) - 12, "text-anchor": "end", class: "strong" }, `PDFQA: ${last.compared.toLocaleString("en")}`));
  const guide = s("line", { y1: T, y2: H - B, stroke: "var(--ink)", visibility: "hidden" }), tip = el("div", { className: "tip", hidden: true });
  svg.append(guide);
  svg.onpointermove = (e) => {
    const r = svg.getBoundingClientRect(), n = ((e.clientX - r.left) / r.width) * W;
    const d = data.reduce((a, b) => (Math.abs(x(a.passages) - n) < Math.abs(x(b.passages) - n) ? a : b));
    guide.setAttribute("x1", x(d.passages)); guide.setAttribute("x2", x(d.passages)); guide.setAttribute("visibility", "visible");
    tip.hidden = false;
    tip.textContent = `${count(d.passages, "passage")}: ${d.compared.toLocaleString("en")} compared, ${d.ms} ms, ${Math.round(d.recall * 100)}% of true top 10 found`;
    tip.style.left = `${Math.max(0, Math.min((x(d.passages) / W) * r.width - tip.offsetWidth / 2, r.width - tip.offsetWidth))}px`;
    tip.style.top = "38%";
  };
  svg.onpointerleave = () => { tip.hidden = true; guide.setAttribute("visibility", "hidden"); };
  $("chart").append(svg, tip);
}
chart().catch(() => ($("chart").textContent = "Run python app.py bench to measure this."));

/* ---- theme ---- */
const themeButtons = document.querySelectorAll("[data-theme-set]");
const setTheme = (t) => { document.documentElement.dataset.theme = t; themeButtons.forEach((b) => (b.ariaPressed = String(b.dataset.themeSet === t))); };
themeButtons.forEach((b) => (b.onclick = () => { localStorage.theme = b.dataset.themeSet; setTheme(b.dataset.themeSet); }));
setTheme(document.documentElement.dataset.theme);

refresh();
