// The same answers the Python server gives, worked out in the visitor's browser.
// Used by the static site; files added here stay in this tab and are never uploaded.
const TRANSFORMERS = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.5";
const PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/";
const CLOSE = 0.6; // unrelated sentences score lower than this
const STOP = new Set("a an and are as at be by did do does for from had has have how in is it its many much of on or that the their this to was were what when where which who why will with".split(" "));

const [lib, raw] = await Promise.all([
  fetch("data/library.json").then((r) => r.json()),
  fetch("data/vectors.bin").then((r) => r.arrayBuffer()).then((b) => new Int8Array(b)),
]);
const D = lib.dims, floats = (s) => new Float32Array(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer);
const space = Object.fromEntries(Object.entries(lib.space).map(([k, v]) => [k, floats(v)]));
const docs = new Map(lib.documents.map((d) => [d.id, d])), files = new Map(), passages = new Map(), index = new Map();
const entities = new Map(lib.entities.map(([id, name, type, on]) => [id, { id, name, type, on }])), naming = new Map();
for (const e of entities.values()) for (const p of e.on) (naming.get(p) ?? naming.set(p, []).get(p)).push(e);
const fail = (text) => { throw new Error(text); };

/* ---- text ---- */
const stem = (w) => (w.length > 4 ? w.replace(/(ations?|ing|ies|ied|es|ed|s|e|y)$/, "") : w);
const words = (t) => (t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !STOP.has(w)).map(stem);
const sentences = (t) => t.replace(/\s+/g, " ").split(/(?<=[.!?])\s+(?=[A-Z0-9“"])/).map((s) => s.trim()).filter((s) => s.length > 25);
let totalWords = 0;

function addPassage(p) {
  passages.set(p.id, p);
  const seen = new Map(), list = words(p.text);
  for (const w of list) seen.set(w, (seen.get(w) ?? 0) + 1);
  p.length = list.length;
  totalWords += p.length;
  for (const [w, n] of seen) (index.get(w) ?? index.set(w, new Map()).get(w)).set(p.id, n);
}
lib.passages.forEach(([id, doc_id, page, ord, text], i) => addPassage({ id, doc_id, page, ord, text, vector: raw.subarray(i * D, (i + 1) * D), position: lib.positions[i] }));

function byKeyword(query, allowed, limit) {
  const scores = new Map(), mean = totalWords / passages.size;
  for (const w of new Set(words(query))) {
    const found = index.get(w);
    if (!found?.size) continue;
    const idf = Math.log(1 + (passages.size - found.size + 0.5) / (found.size + 0.5));
    for (const [id, n] of found) {
      const p = passages.get(id);
      if (!allowed(p)) continue;
      scores.set(id, (scores.get(id) ?? 0) + (idf * n * 2.2) / (n + 1.2 * (0.25 + (0.75 * p.length) / mean)));
    }
  }
  return [...scores].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([id]) => id);
}

/* ---- meaning ---- */
// The model is a 34 MB download, so searches answer by keyword until it has arrived.
let loading, percent = 0, loaded = false;
const model = () => (loading ??= import(TRANSFORMERS).then(async ({ pipeline, env }) => {
  env.allowLocalModels = true;
  env.localModelPath = new URL("models/", document.baseURI).href; // falls back to Hugging Face
  const run = await pipeline("feature-extraction", lib.model, { dtype: "q8", progress_callback: (e) => { if (e.file?.endsWith(".onnx") && e.progress) percent = Math.floor(e.progress); } });
  loaded = true;
  return run;
}).catch((e) => { loading = null; throw e; }));
/** Resolves once searching by meaning is possible. */
export const modelReady = () => model().then(() => true, (e) => { console.warn("The search model is unavailable:", e); return false; });
export const modelProgress = () => (loaded ? "" : `Loading the model that searches by meaning${percent ? `, ${percent}%` : ""}. Until then, results match keywords.`);

async function embed(texts) {
  const run = await model(), out = [];
  for (let i = 0; i < texts.length; i += 8) {
    const t = await run(texts.slice(i, i + 8), { pooling: "cls", normalize: true });
    for (let j = 0; j < t.dims[0]; j++) out.push(t.data.slice(j * D, (j + 1) * D));
    await new Promise((r) => setTimeout(r)); // let the page draw between batches
  }
  return out;
}
const dot = (a, b) => { let s = 0; for (let i = 0; i < D; i++) s += a[i] * b[i]; return s; };
const cosine = (a, b) => dot(a, b) / (Math.sqrt(dot(a, a) * dot(b, b)) || 1);
const locate = (v) => [0, 1, 2].map((k) => { let s = 0; for (let i = 0; i < D; i++) s += (v[i] - space.mean[i]) * space.basis[k * D + i]; return Math.max(-1.4, Math.min(1.4, s / space.scale[k])); });

async function search({ query, limit = 8, doc_ids }) {
  const started = performance.now(), allowed = doc_ids ? (p) => doc_ids.includes(p.doc_id) : () => true;
  let vector = null;
  if (loaded) [vector] = await embed([query]);
  const keyword = byKeyword(query, allowed, 24), near = new Map();
  if (vector) for (const p of passages.values()) if (allowed(p)) near.set(p.id, cosine(vector, p.vector));
  const meaning = [...near].sort((a, b) => b[1] - a[1]).slice(0, 24).map(([id]) => id), fused = new Map();
  for (const list of [meaning, keyword]) list.forEach((id, i) => fused.set(id, (fused.get(id) ?? 0) + 1 / (61 + i)));
  const hits = [...fused].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([id]) => ({ ...plain(id), position: passages.get(id).position }));
  let answer = null;
  const pool = hits.slice(0, 3).flatMap((h) => sentences(h.text).slice(0, 10).map((text) => ({ text, passage_id: h.id })));
  if (pool.length && vector) {
    const scores = (await embed(pool.map((s) => s.text))).map((v) => cosine(vector, v)), best = scores.indexOf(Math.max(...scores));
    answer = { ...pool[best], similarity: scores[best], score: scores[best] > CLOSE ? 0 : -99 };
  } else if (pool.length) {
    const want = new Set(words(query)), rate = (s) => new Set(words(s.text).filter((w) => want.has(w))).size;
    const best = pool.reduce((a, b) => (rate(b) > rate(a) ? b : a));
    answer = { ...best, score: rate(best) > 1 ? 0 : -99 };
  }
  const seconds = ((performance.now() - started) / 1000).toFixed(2);
  return { query, hits, answer, stats: { note: vector
    ? `${seconds} seconds, all in your browser. This online demo is small enough to compare every passage; the installed app uses the layered graph shown below.`
    : `${seconds} seconds, in your browser, by keyword.` } };
}

/* ---- analysis: the same measures as engine/analytics.py ---- */
const FIGURE = /\d[\d,.]*\s?(?:%|percent\b|per cent\b|million\b|billion\b|(?:metric )?tons?\b|tonnes?\b|[kMGT]Wh?\b|MtCO|tCO|litres\b|liters\b|gallons\b|acres\b|hectares\b)/i;
function analyse(topic) {
  const want = [...new Set(words(topic))], sets = want.map((w) => index.get(w) ?? new Map());
  const all = !want.length ? [] : byKeyword(topic, (p) => sets.every((s) => s.has(p.id)), Infinity).map((id) => passages.get(id));
  const hits = new Map(), years = new Map(), figures = [], perDoc = new Map(), seen = new Set(), who = new Map(), totals = new Map();
  const bump = (m, k) => m.set(k, (m.get(k) ?? 0) + 1);
  for (const p of passages.values()) bump(totals, p.doc_id);
  for (const p of all) {
    bump(hits, p.doc_id);
    for (const y of new Set(p.text.match(/\b(?:19[89]\d|20[0-6]\d)\b/g))) bump(years, +y);
    for (const e of naming.get(p.id) ?? []) bump(who, e);
    if (figures.length >= 9 || (perDoc.get(p.doc_id) ?? 0) >= 2) continue;
    const s = sentences(p.text).find((s) => s.length > 40 && s.length < 280 && !s.includes("|") && !seen.has(s.toLowerCase()) && FIGURE.test(s) && want.every((w) => words(s).includes(w)));
    if (!s) continue;
    seen.add(s.toLowerCase());
    bump(perDoc, p.doc_id);
    figures.push({ passage_id: p.id, page: p.page, name: docs.get(p.doc_id).name, text: s });
  }
  return { topic, passages: all.length, years: [...years].sort((a, b) => a[0] - b[0]), figures,
    documents: [...totals].map(([id, total]) => ({ id, name: docs.get(id).name, total, hits: hits.get(id) ?? 0 })),
    names: [...who].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([e, n]) => ({ id: e.id, name: e.name, passages: n })) };
}

/* ---- your own files ---- */
let nextDoc = Math.max(0, ...docs.keys()) + 1, nextPassage = Math.max(0, ...passages.keys()) + 1, queue = Promise.resolve(), pdfjs;
const loadPdfjs = () => (pdfjs ??= import(PDFJS + "pdf.min.mjs").then(async (lib) => {
  // A worker must come from this site, so wrap the CDN file.
  lib.GlobalWorkerOptions.workerPort = new Worker(URL.createObjectURL(new Blob([`import "${PDFJS}pdf.worker.min.mjs";`], { type: "text/javascript" })), { type: "module" });
  return lib;
}));

function lines(items) {
  const out = [];
  let line = null;
  for (const it of items) {
    if (it.str) { line ??= { text: "", items: [] }; line.text += it.str; line.items.push(it); }
    if (it.hasEOL && line) { out.push(line); line = null; }
  }
  if (line) out.push(line);
  return out.map((l) => ({ ...l, text: l.text.replace(/\s+/g, " ").trim() })).filter((l) => l.text);
}

function split(text, size = 900, overlap = 150) {
  const out = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + size, text.length);
    if (end < text.length) {
      const cut = Math.max(text.lastIndexOf("\n", end - 1), text.lastIndexOf(". ", end - 1), text.lastIndexOf(" ", end - 1) - size / 4);
      if (cut > start + size / 2) end = Math.floor(cut) + 1;
    }
    const piece = text.slice(start, end).trim();
    if ((piece.match(/[\p{L}\p{N}]/gu) ?? []).length > 15) out.push(piece);
    if (end >= text.length) break;
    const gap = text.slice(end - overlap, end).search(/\s/);
    start = Math.max(gap < 0 ? end : end - overlap + gap + 1, start + 1);
  }
  return out;
}

async function read(doc, file) {
  const alive = () => docs.has(doc.id);
  try {
    doc.status = "reading";
    const pages = [];
    if (doc.kind === "pdf") {
      const pdf = await (await loadPdfjs()).getDocument({ data: await file.arrayBuffer() }).promise;
      files.get(doc.id).pdf = pdf;
      doc.pages = doc.total = pdf.numPages;
      for (let n = 1; n <= pdf.numPages && alive(); n++) {
        pages.push([n, lines((await (await pdf.getPage(n)).getTextContent()).items).map((l) => l.text).join("\n")]);
        doc.done = n;
      }
      doc.empty_pages = pages.filter(([, t]) => !t).length;
    } else pages.push([0, await file.text()]);
    const parts = pages.flatMap(([page, text]) => split(text).map((t) => [page, t]));
    if (!parts.length) fail(doc.kind === "pdf" ? "These pages look like scans. The online demo can't read scans; the installed app can." : "No readable text found.");
    Object.assign(doc, { status: "indexing", done: 0, total: parts.length });
    await model();
    const made = [];
    for (let i = 0; i < parts.length && alive(); i += 8) {
      const group = parts.slice(i, i + 8), vectors = await embed(group.map(([, t]) => t));
      group.forEach(([page, text], j) => made.push({ id: nextPassage++, doc_id: doc.id, page, ord: i + j, text, vector: vectors[j], position: locate(vectors[j]) }));
      doc.done = made.length;
    }
    if (!alive()) return;
    made.forEach(addPassage);
    doc.status = "ready";
  } catch (e) {
    const known = { PasswordException: "This PDF is locked with a password.", InvalidPDFException: "This file is damaged or isn't a PDF." };
    Object.assign(doc, { status: "failed", error: known[e.name] ?? e.message });
  }
}

function add(list) {
  return list.map((file) => {
    const kind = { pdf: "pdf", txt: "txt" }[file.name.split(".").pop().toLowerCase()];
    if (!kind) return { name: file.name, error: "Only PDF and text files can be added." };
    const same = [...docs.values()].find((d) => d.name === file.name && d.size === file.size);
    if (same) return { name: file.name, id: same.id, duplicate: true };
    const doc = { id: nextDoc++, name: file.name, kind, size: file.size, pages: 0, ocr_pages: 0, empty_pages: 0, topics: [], status: "queued", done: 0, total: 0, error: "" };
    docs.set(doc.id, doc);
    files.set(doc.id, { file, url: URL.createObjectURL(file) });
    queue = queue.then(() => docs.has(doc.id) && read(doc, file));
    return { name: file.name, id: doc.id, duplicate: false };
  });
}

function remove(id) {
  docs.delete(id);
  const held = files.get(id);
  if (held) { URL.revokeObjectURL(held.url); held.pdf?.destroy(); files.delete(id); }
  for (const p of [...passages.values()].filter((p) => p.doc_id === id)) {
    passages.delete(p.id);
    totalWords -= p.length;
    for (const w of new Set(words(p.text))) index.get(w)?.delete(p.id);
  }
}

/* ---- the answers app.js asks for ---- */
const plain = (id) => { const { doc_id, page, ord, text } = passages.get(id) ?? fail("That passage is no longer in the library."), d = docs.get(doc_id); return { id, doc_id, page, ord, text, name: d.name, kind: d.kind }; };
const live = (e) => e.on.filter((p) => passages.has(p));

export async function handle(path, { method = "GET", body } = {}) {
  const url = new URL(path, "http://x/"), [what, id, extra] = url.pathname.slice(1).split("/"), key = Number(id);
  if (what === "status") {
    const all = [...docs.values()], n = (...s) => all.filter((d) => s.includes(d.status)).length;
    return { documents: all.length, ready: n("ready"), failed: n("failed"), active: n("queued", "reading", "indexing"), passages: passages.size, models: "ready", scans: true, samples: lib.documents.length };
  }
  if (what === "search") return search(JSON.parse(body));
  if (what === "analysis") return url.searchParams.getAll("topic").map(analyse);
  if (what === "map") {
    const all = [...passages.values()], step = Math.max(1, Math.ceil(all.length / 2400));
    return { points: all.filter((_, i) => i % step === 0).map((p) => [p.id, p.doc_id, ...p.position]) };
  }
  if (what === "documents") {
    if (method === "DELETE") return remove(key);
    if (extra === "retry") { const d = docs.get(key); d.status = "queued"; queue = queue.then(() => read(d, files.get(key).file)); return { id: key }; }
    if (method === "POST") return add(body.getAll("files"));
    return [...docs.values()].sort((a, b) => b.id - a.id).slice(0, Number(url.searchParams.get("limit") ?? 50)).map((d) => ({ ...d, note: d.status === "indexing" && !loaded ? `Waiting for the search model${percent ? `, ${percent}% downloaded` : ""}` : "" }));
  }
  if (what === "samples") return location.reload();
  if (what === "passages") {
    const row = plain(key), near = (n) => [...passages.values()].find((p) => p.doc_id === row.doc_id && p.ord === row.ord + n)?.text ?? "";
    return { ...row, before: near(-1), after: near(1), entities: (naming.get(key) ?? []).slice(0, 20) };
  }
  if (what === "entities" && id) {
    const e = entities.get(key) ?? fail("That name is no longer in the library."), together = new Map(), on = live(e);
    for (const p of on) for (const o of naming.get(p)) if (o !== e) together.set(o, (together.get(o) ?? 0) + 1);
    return { id: e.id, name: e.name, type: e.type, linked: [...together].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([o, n]) => ({ id: o.id, name: o.name, type: o.type, together: n })), passages: on.slice(0, 6).map(plain) };
  }
  if (what === "entities") {
    const q = (url.searchParams.get("q") ?? "").toLowerCase();
    return [...entities.values()].filter((e) => e.name.toLowerCase().includes(q))
      .map((e) => { const on = live(e); return { id: e.id, name: e.name, type: e.type, passages: on.length, documents: new Set(on.map((p) => passages.get(p).doc_id)).size }; })
      .filter((e) => e.passages).sort((a, b) => b.documents - a.documents || b.passages - a.passages).slice(0, 40);
  }
  fail("Unknown request.");
}

export const fileUrl = (id) => files.get(id)?.url ?? `samples/${encodeURIComponent(docs.get(id)?.name ?? "")}`;

/** Draw the source page with the passage marked, like the server does. */
export async function pageImage(id) {
  const p = passages.get(id), page = await files.get(p.doc_id).pdf.getPage(p.page), view = page.getViewport({ scale: 1400 / page.getViewport({ scale: 1 }).width });
  const c = document.createElement("canvas"), g = c.getContext("2d");
  c.width = view.width; c.height = view.height;
  await page.render({ canvasContext: g, viewport: view }).promise;
  g.globalCompositeOperation = "multiply";
  g.fillStyle = "#ffe169";
  for (const line of lines((await page.getTextContent()).items)) if (line.text.length > 12 && p.text.includes(line.text)) for (const it of line.items) {
    const [x, y] = view.convertToViewportPoint(it.transform[4], it.transform[5]), h = (it.height || 10) * view.scale;
    g.fillRect(x - 2, y - h * 0.95, it.width * view.scale + 4, h * 1.25);
  }
  return c.toDataURL("image/jpeg", 0.9);
}
