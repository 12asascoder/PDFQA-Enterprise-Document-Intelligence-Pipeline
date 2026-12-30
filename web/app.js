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

// On the static site there is no server: the same requests are answered in this tab.
const local = document.querySelector('meta[name="pdfqa-mode"]') ? await import("./browser.js") : null;
const fileUrl = local?.fileUrl ?? ((id) => `/api/documents/${id}/file`);
const pageImage = local?.pageImage ?? ((id) => `/api/passages/${id}/page.png`);
if (local) document.querySelectorAll('footer a[href^="/"]').forEach((a) => a.remove());

async function api(path, options) {
  if (local) return local.handle(path, options);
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
  if (d.status === "indexing") return d.note || `Indexing passage ${d.done} of ${d.total}`;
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
      el("a", { href: fileUrl(d.id), target: "_blank", rel: "noopener", textContent: "Open" }),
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
      if (document.activeElement !== $("topics")) analysed ? analyse($("topics").value) : firstAnalysis(docs);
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
let scope = null, turn = 0, upgraded = false;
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
    if (local && !upgraded) upgrade();
  } finally { if (mine === turn) $("search").ariaBusy = "false"; }
});
/** Static site: once the model arrives, repeat the question on screen by meaning. */
async function upgrade() {
  upgraded = true;
  const tick = setInterval(() => say(local.modelProgress()), 500);
  const ok = await local.modelReady();
  clearInterval(tick);
  say(ok ? "" : "The model that searches by meaning couldn't load, so results match keywords only.");
  if (!ok) upgraded = false;
  else if (hero.classList.contains("searched")) run($("query").value.trim());
}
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
    el("p", { className: "timing", textContent: stats.note ?? `${(stats.total_ms / 1000).toFixed(2)} seconds. Finding by meaning took ${stats.meaning_ms} ms, keywords ${stats.keyword_ms} ms; the rest was re-reading the best matches.` }));
  sheets.raise(hits);
}

/* ---- source page ---- */
const openPassage = attempt(async (id, sentence) => {
  const p = await api(`passages/${id}`), body = $("source-body");
  $("source-title").textContent = `${bare(p.name)}${p.page ? `, page ${p.page}` : ""}`;
  $("source-file").href = `${fileUrl(p.doc_id)}${p.page ? `#page=${p.page}` : ""}`;
  const quote = el("div", {}, el("div", { className: "quote" },
    p.before && el("span", { className: "near", textContent: p.before + "\n\n" }), el("mark", { textContent: p.text }), p.after && el("span", { className: "near", textContent: "\n\n" + p.after })),
    el("div", { className: "tags" }, ...p.entities.map((e) => el("button", { textContent: e.name, onclick: () => { $("source").close(); showName(e.id); $("names").scrollIntoView(); } }))));
  body.className = "source-body" + (p.kind === "pdf" ? "" : " text");
  body.replaceChildren(...(p.kind === "pdf" ? [el("div", { className: "paper" }, el("img", { src: await pageImage(id), alt: `Page ${p.page} of ${bare(p.name)} with the passage highlighted` }))] : []), quote);
  if (!$("source").open) $("source").showModal();
  quote.querySelector("mark").scrollIntoView({ block: "center" });
});
$("source").onclick = (e) => { if (e.target === $("source")) $("source").close(); };

/* ---- analysis ---- */
let analysed = false, table = [];
const analyse = async (text) => {
  const topics = text.split(",").map((t) => t.trim()).filter(Boolean).slice(0, 3), out = $("analysis-out");
  if (!topics.length) return;
  try {
    const found = await api("analysis?" + topics.map((t) => `topic=${encodeURIComponent(t)}`).join("&"));
    analysed = true;
    const empty = found.filter((f) => !f.passages).map((f) => f.topic);
    $("analysis-notice").textContent = empty.length ? `No passages mention ${empty.join(" or ")}.` : "";
    const share = (f, id) => { const d = f.documents.find((d) => d.id === id); return d?.total ? (d.hits / d.total) * 100 : 0; };
    const rows = found[0].documents.map((d) => ({ ...d, all: found.map((f) => share(f, d.id)) }))
      .sort((a, b) => b.all.reduce((x, y) => x + y) - a.all.reduce((x, y) => x + y));
    table = [["Document", ...found.flatMap((f) => [`${f.topic} (passages)`, `${f.topic} (% of document)`])],
      ...rows.map((r) => [bare(r.name), ...found.flatMap((f, i) => [f.documents.find((d) => d.id === r.id).hits, r.all[i].toFixed(1)])])];
    $("csv").hidden = false;
    const most = Math.max(1, ...rows.flatMap((r) => r.all));
    const cell = (r, i) => {
      const bar = el("i"), n = r.all[i];
      bar.style.width = `${(n / most) * 100}%`;
      const b = el("button", { className: "cell", disabled: !n, title: n ? `Search for ${found[i].topic} in this document` : "Not mentioned", onclick: () => { setScope(r); ask(found[i].topic); } },
        el("b", { textContent: n ? (n < 1 ? "<1%" : `${Math.round(n)}%`) : "0%" }), el("span", { className: "track" }, bar));
      const td = el("td", {}, b); td.dataset.topic = found[i].topic;
      return td;
    };
    const head = (text) => el("th", { scope: "col", textContent: text });
    const cover = el("table", { className: "cover" }, el("caption", { textContent: `Share of each document's passages that mention the topic.${rows.length > 15 ? ` Showing the top 15 of ${rows.length}; the CSV has them all.` : ""}` }),
      el("thead", {}, el("tr", {}, head("Document"), ...found.map((f) => head(f.topic)))),
      el("tbody", {}, ...rows.slice(0, 15).map((r) => el("tr", {}, el("th", { scope: "row", textContent: bare(r.name) }), ...found.map((_, i) => cell(r, i))))));
    const detail = el("div", { className: "detail" }), withHits = found.filter((f) => f.passages);
    const picks = withHits.map((f) => el("button", { textContent: `${f.topic}, ${count(f.passages, "passage")}`, onclick: () => show(f) }));
    const show = (f) => {
      picks.forEach((b, i) => (b.ariaPressed = String(withHits[i] === f)));
      detail.replaceChildren(
        el("div", {}, el("h3", { textContent: "Years mentioned alongside it" }), f.years.length ? yearChart(f.years) : el("p", { textContent: "No years appear in these passages." })),
        el("div", {}, el("h3", { textContent: "Names mentioned alongside it" }), f.names.length ? el("div", { className: "who" }, ...f.names.map((n) => el("div", {}, el("button", { textContent: n.name, onclick: () => { showName(n.id); $("names").scrollIntoView(); } }), el("span", { textContent: ` ${n.passages}` })))) : el("p", { textContent: "None found." })),
        el("div", { className: "quotes" }, el("h3", { textContent: "Figures quoted" }), f.figures.length ? el("ul", {}, ...f.figures.map((q) => el("li", {}, q.text, el("button", { textContent: `${bare(q.name)}${q.page ? `, page ${q.page}` : ""}`, onclick: () => openPassage(q.passage_id) })))) : el("p", { textContent: "No sentence pairs this topic with a figure." })));
    };
    out.replaceChildren(cover, el("div", { className: "pick" }, ...picks), detail);
    if (withHits.length) show(withHits[0]);
  } catch (e) { $("analysis-notice").textContent = e.message; }
};

function yearChart(years) {
  const W = 520, H = 210, B = 26, T = 18, counts = new Map(years), from = Math.max(years[0][0], 2005), to = Math.min(years.at(-1)[0], 2060);
  const span = Array.from({ length: Math.max(1, to - from + 1) }, (_, i) => from + i), most = Math.max(...span.map((y) => counts.get(y) ?? 0), 1), step = W / span.length;
  const ns = "http://www.w3.org/2000/svg", s = (tag, attrs, text) => { const n = document.createElementNS(ns, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); if (text != null) n.textContent = text; return n; };
  const peak = span.reduce((a, b) => ((counts.get(b) ?? 0) > (counts.get(a) ?? 0) ? b : a)), svg = s("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Passages by year mentioned. ${peak} comes up most, in ${counts.get(peak)}.` }), tip = el("div", { className: "tip", hidden: true });
  svg.append(s("line", { x1: 0, x2: W, y1: H - B, y2: H - B, stroke: "var(--rule)" }));
  span.forEach((y, i) => {
    const n = counts.get(y) ?? 0, h = (n / most) * (H - B - T), g = s("g", {});
    g.append(s("rect", { x: i * step, y: 0, width: step, height: H - B, fill: "transparent" }), s("rect", { class: "bar", x: i * step + 1, y: H - B - h, width: Math.max(1, Math.min(24, step - 2)), height: h, rx: Math.min(3, step / 4) }));
    if (y % 10 === 0 || span.length < 8) g.append(s("text", { x: i * step, y: H - 6 }, y));
    if (y === peak) g.append(s("text", { x: Math.min(i * step, W - 90), y: H - B - h - 6 }, `${y}: ${n}`));
    g.onpointerenter = () => { tip.hidden = false; tip.textContent = `${y}: ${count(n, "passage")}`; tip.style.left = `${Math.min(((i * step) / W) * svg.clientWidth, svg.clientWidth - tip.offsetWidth)}px`; tip.style.top = "0"; };
    svg.append(g);
  });
  svg.onpointerleave = () => (tip.hidden = true);
  return el("div", { className: "years" }, svg, tip);
}
$("analyse").onsubmit = (e) => { e.preventDefault(); analyse($("topics").value); };
$("csv").onclick = () => {
  // A leading = + - or @ would run as a formula when opened in a spreadsheet.
  const safe = (v) => (typeof v === "string" && /^[=+\-@]/.test(v) ? `'${v}` : v), csv = table.map((r) => r.map((v) => `"${String(safe(v)).replaceAll('"', '""')}"`).join(",")).join("\r\n");
  const a = el("a", { href: URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv" })), download: "pdfqa-analysis.csv" });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
/** Start with what the library itself talks about most. */
function firstAnalysis(docs) {
  const tally = new Map();
  for (const d of docs) for (const t of d.topics) tally.set(t, (tally.get(t) ?? 0) + 1);
  const top = [...tally].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t]) => t);
  if (!top.length) return;
  $("topics").value = top.join(", ");
  analyse($("topics").value);
}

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
