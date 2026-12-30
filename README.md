<p align="center">
  <img src="docs/media/hero.webp" alt="A stack of paper bursts into a 3D cloud of coloured sheets, one for each passage in the library" width="100%">
</p>

<h1 align="center">pdfqa</h1>

<p align="center"><b>Ask your documents. Get the page.</b><br>
Search a library of PDFs by meaning, on your own computer, and open the exact page each result came from.</p>

<p align="center">
  <a href="https://12asascoder.github.io/PDFQA-Enterprise-Document-Intelligence-Pipeline/"><b>Open the live site</b></a> &nbsp; <a href="#start">Start</a> &nbsp; <a href="#what-it-does">What it does</a> &nbsp; <a href="#how-it-works">How it works</a> &nbsp; <a href="#how-it-scales">How it scales</a> &nbsp; <a href="#api">API</a>
</p>

## Try it online

**[Open the live site](https://12asascoder.github.io/PDFQA-Enterprise-Document-Intelligence-Pipeline/)** to search and analyse 14 sample reports without installing anything. You can add your own PDFs there too: they are read inside your browser tab, never uploaded, and gone when you close it. The first search downloads a 34 MB model.

The installed app adds the layered index for large libraries, reading of scanned pages, a second model that re-reads the best matches, and a library that stays between visits.

## Start

You need [Python 3.12](https://www.python.org/downloads/).

```bash
python3.12 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python app.py
```

Open <http://127.0.0.1:8000>. The first start downloads about 150 MB of search models. Then choose **Try it with 14 sample reports**, or drop your own PDFs on the page.

To read scanned pages, also install Tesseract: `brew install tesseract` or `sudo apt install tesseract-ocr`.

## What it does

### Ask a question, and the matching sheets come forward

<img src="docs/media/search.webp" alt="Typing a question lifts eight readable sheets out of the 3D library beside a list of results" width="100%">

Every sheet is a real passage, coloured by document and placed so that similar passages sit together. Click one to see its source page with the passage highlighted.

### See who appears together

<img src="docs/media/names.webp" alt="A turning 3D arrangement of names linked to the name in the middle" width="100%">

Companies, people and places are picked out automatically. Choose one to see which names share its passages.

### Compare what your documents cover

<img src="docs/media/analysis.webp" alt="Typing two topics draws bars comparing how much each document covers them, then a chart of the years mentioned" width="100%">

Enter up to three topics to see which documents write about them most, which years and names come up, and the figures quoted, each linked to its passage. Download the comparison as a CSV.

### Hold it in your hands

GitHub shows this model in 3D. Drag to turn it, or open the [full spiral](docs/media/library.stl).

```stl
solid pdfqa
facet normal 0 0 -1
 outer loop
  vertex -10.50 -14.85 0.00
  vertex -10.50 14.85 0.00
  vertex 10.50 14.85 0.00
 endloop
endfacet
facet normal 0 0 -1
 outer loop
  vertex -10.50 -14.85 0.00
  vertex 10.50 14.85 0.00
  vertex 10.50 -14.85 0.00
 endloop
endfacet
facet normal 0 0 1
 outer loop
  vertex -10.50 -14.85 0.70
  vertex 10.50 -14.85 0.70
  vertex 10.50 14.85 0.70
 endloop
endfacet
facet normal 0 0 1
 outer loop
  vertex -10.50 -14.85 0.70
  vertex 10.50 14.85 0.70
  vertex -10.50 14.85 0.70
 endloop
endfacet
facet normal 0 -1 0
 outer loop
  vertex -10.50 -14.85 0.00
  vertex 10.50 -14.85 0.00
  vertex 10.50 -14.85 0.70
 endloop
endfacet
facet normal 0 -1 0
 outer loop
  vertex -10.50 -14.85 0.00
  vertex 10.50 -14.85 0.70
  vertex -10.50 -14.85 0.70
 endloop
endfacet
facet normal 1 0 0
 outer loop
  vertex 10.50 -14.85 0.00
  vertex 10.50 14.85 0.00
  vertex 10.50 14.85 0.70
 endloop
endfacet
facet normal 1 0 0
 outer loop
  vertex 10.50 -14.85 0.00
  vertex 10.50 14.85 0.70
  vertex 10.50 -14.85 0.70
 endloop
endfacet
facet normal 0 1 0
 outer loop
  vertex 10.50 14.85 0.00
  vertex -10.50 14.85 0.00
  vertex -10.50 14.85 0.70
 endloop
endfacet
facet normal 0 1 0
 outer loop
  vertex 10.50 14.85 0.00
  vertex -10.50 14.85 0.70
  vertex 10.50 14.85 0.70
 endloop
endfacet
facet normal -1 0 0
 outer loop
  vertex -10.50 14.85 0.00
  vertex -10.50 -14.85 0.00
  vertex -10.50 -14.85 0.70
 endloop
endfacet
facet normal -1 0 0
 outer loop
  vertex -10.50 14.85 0.00
  vertex -10.50 -14.85 0.70
  vertex -10.50 14.85 0.70
 endloop
endfacet
facet normal 0 0 -1
 outer loop
  vertex -6.80 -15.53 3.20
  vertex -11.53 13.79 3.20
  vertex 9.20 17.13 3.20
 endloop
endfacet
facet normal 0 0 -1
 outer loop
  vertex -6.80 -15.53 3.20
  vertex 9.20 17.13 3.20
  vertex 13.93 -12.19 3.20
 endloop
endfacet
facet normal 0 0 1
 outer loop
  vertex -6.80 -15.53 3.90
  vertex 13.93 -12.19 3.90
  vertex 9.20 17.13 3.90
 endloop
endfacet
facet normal 0 0 1
 outer loop
  vertex -6.80 -15.53 3.90
  vertex 9.20 17.13 3.90
  vertex -11.53 13.79 3.90
 endloop
endfacet
facet normal 0.159 -0.987 0
 outer loop
  vertex -6.80 -15.53 3.20
  vertex 13.93 -12.19 3.20
  vertex 13.93 -12.19 3.90
 endloop
endfacet
facet normal 0.159 -0.987 0
 outer loop
  vertex -6.80 -15.53 3.20
  vertex 13.93 -12.19 3.90
  vertex -6.80 -15.53 3.90
 endloop
endfacet
facet normal 0.987 0.159 0
 outer loop
  vertex 13.93 -12.19 3.20
  vertex 9.20 17.13 3.20
  vertex 9.20 17.13 3.90
 endloop
endfacet
facet normal 0.987 0.159 0
 outer loop
  vertex 13.93 -12.19 3.20
  vertex 9.20 17.13 3.90
  vertex 13.93 -12.19 3.90
 endloop
endfacet
facet normal -0.159 0.987 0
 outer loop
  vertex 9.20 17.13 3.20
  vertex -11.53 13.79 3.20
  vertex -11.53 13.79 3.90
 endloop
endfacet
facet normal -0.159 0.987 0
 outer loop
  vertex 9.20 17.13 3.20
  vertex -11.53 13.79 3.90
  vertex 9.20 17.13 3.90
 endloop
endfacet
facet normal -0.987 -0.159 0
 outer loop
  vertex -11.53 13.79 3.20
  vertex -6.80 -15.53 3.20
  vertex -6.80 -15.53 3.90
 endloop
endfacet
facet normal -0.987 -0.159 0
 outer loop
  vertex -11.53 13.79 3.20
  vertex -6.80 -15.53 3.90
  vertex -11.53 13.79 3.90
 endloop
endfacet
facet normal 0 0 -1
 outer loop
  vertex -2.90 -15.80 6.40
  vertex -12.24 12.39 6.40
  vertex 7.70 19.00 6.40
 endloop
endfacet
facet normal 0 0 -1
 outer loop
  vertex -2.90 -15.80 6.40
  vertex 7.70 19.00 6.40
  vertex 17.04 -9.19 6.40
 endloop
endfacet
facet normal 0 0 1
 outer loop
  vertex -2.90 -15.80 7.10
  vertex 17.04 -9.19 7.10
  vertex 7.70 19.00 7.10
 endloop
endfacet
facet normal 0 0 1
 outer loop
  vertex -2.90 -15.80 7.10
  vertex 7.70 19.00 7.10
  vertex -12.24 12.39 7.10
 endloop
endfacet
facet normal 0.315 -0.949 0
 outer loop
  vertex -2.90 -15.80 6.40
  vertex 17.04 -9.19 6.40
  vertex 17.04 -9.19 7.10
 endloop
endfacet
facet normal 0.315 -0.949 0
 outer loop
  vertex -2.90 -15.80 6.40
  vertex 17.04 -9.19 7.10
  vertex -2.90 -15.80 7.10
 endloop
endfacet
facet normal 0.949 0.315 0
 outer loop
  vertex 17.04 -9.19 6.40
  vertex 7.70 19.00 6.40
  vertex 7.70 19.00 7.10
 endloop
endfacet
facet normal 0.949 0.315 0
 outer loop
  vertex 17.04 -9.19 6.40
  vertex 7.70 19.00 7.10
  vertex 17.04 -9.19 7.10
 endloop
endfacet
facet normal -0.315 0.949 0
 outer loop
  vertex 7.70 19.00 6.40
  vertex -12.24 12.39 6.40
  vertex -12.24 12.39 7.10
 endloop
endfacet
facet normal -0.315 0.949 0
 outer loop
  vertex 7.70 19.00 6.40
  vertex -12.24 12.39 7.10
  vertex 7.70 19.00 7.10
 endloop
endfacet
facet normal -0.949 -0.315 0
 outer loop
  vertex -12.24 12.39 6.40
  vertex -2.90 -15.80 6.40
  vertex -2.90 -15.80 7.10
 endloop
endfacet
facet normal -0.949 -0.315 0
 outer loop
  vertex -12.24 12.39 6.40
  vertex -2.90 -15.80 7.10
  vertex -12.24 12.39 7.10
 endloop
endfacet
facet normal 0 0 -1
 outer loop
  vertex 1.14 -15.62 9.60
  vertex -12.57 10.72 9.60
  vertex 6.06 20.42 9.60
 endloop
endfacet
facet normal 0 0 -1
 outer loop
  vertex 1.14 -15.62 9.60
  vertex 6.06 20.42 9.60
  vertex 19.77 -5.92 9.60
 endloop
endfacet
facet normal 0 0 1
 outer loop
  vertex 1.14 -15.62 10.30
  vertex 19.77 -5.92 10.30
  vertex 6.06 20.42 10.30
 endloop
endfacet
facet normal 0 0 1
 outer loop
  vertex 1.14 -15.62 10.30
  vertex 6.06 20.42 10.30
  vertex -12.57 10.72 10.30
 endloop
endfacet
facet normal 0.462 -0.887 0
 outer loop
  vertex 1.14 -15.62 9.60
  vertex 19.77 -5.92 9.60
  vertex 19.77 -5.92 10.30
 endloop
endfacet
facet normal 0.462 -0.887 0
 outer loop
  vertex 1.14 -15.62 9.60
  vertex 19.77 -5.92 10.30
  vertex 1.14 -15.62 10.30
 endloop
endfacet
facet normal 0.887 0.462 0
 outer loop
  vertex 19.77 -5.92 9.60
  vertex 6.06 20.42 9.60
  vertex 6.06 20.42 10.30
 endloop
endfacet
facet normal 0.887 0.462 0
 outer loop
  vertex 19.77 -5.92 9.60
  vertex 6.06 20.42 10.30
  vertex 19.77 -5.92 10.30
 endloop
endfacet
facet normal -0.462 0.887 0
 outer loop
  vertex 6.06 20.42 9.60
  vertex -12.57 10.72 9.60
  vertex -12.57 10.72 10.30
 endloop
endfacet
facet normal -0.462 0.887 0
 outer loop
  vertex 6.06 20.42 9.60
  vertex -12.57 10.72 10.30
  vertex 6.06 20.42 10.30
 endloop
endfacet
facet normal -0.887 -0.462 0
 outer loop
  vertex -12.57 10.72 9.60
  vertex 1.14 -15.62 9.60
  vertex 1.14 -15.62 10.30
 endloop
endfacet
facet normal -0.887 -0.462 0
 outer loop
  vertex -12.57 10.72 9.60
  vertex 1.14 -15.62 10.30
  vertex -12.57 10.72 10.30
 endloop
endfacet
facet normal 0 0 -1
 outer loop
  vertex 5.25 -14.98 12.80
  vertex -12.49 8.84 12.80
  vertex 4.35 21.38 12.80
 endloop
endfacet
facet normal 0 0 -1
 outer loop
  vertex 5.25 -14.98 12.80
  vertex 4.35 21.38 12.80
  vertex 22.09 -2.44 12.80
 endloop
endfacet
facet normal 0 0 1
 outer loop
  vertex 5.25 -14.98 13.50
  vertex 22.09 -2.44 13.50
  vertex 4.35 21.38 13.50
 endloop
endfacet
facet normal 0 0 1
 outer loop
  vertex 5.25 -14.98 13.50
  vertex 4.35 21.38 13.50
  vertex -12.49 8.84 13.50
 endloop
endfacet
facet normal 0.597 -0.802 0
 outer loop
  vertex 5.25 -14.98 12.80
  vertex 22.09 -2.44 12.80
  vertex 22.09 -2.44 13.50
 endloop
endfacet
facet normal 0.597 -0.802 0
 outer loop
  vertex 5.25 -14.98 12.80
  vertex 22.09 -2.44 13.50
  vertex 5.25 -14.98 13.50
 endloop
endfacet
facet normal 0.802 0.597 0
 outer loop
  vertex 22.09 -2.44 12.80
  vertex 4.35 21.38 12.80
  vertex 4.35 21.38 13.50
 endloop
endfacet
facet normal 0.802 0.597 0
 outer loop
  vertex 22.09 -2.44 12.80
  vertex 4.35 21.38 13.50
  vertex 22.09 -2.44 13.50
 endloop
endfacet
facet normal -0.597 0.802 0
 outer loop
  vertex 4.35 21.38 12.80
  vertex -12.49 8.84 12.80
  vertex -12.49 8.84 13.50
 endloop
endfacet
facet normal -0.597 0.802 0
 outer loop
  vertex 4.35 21.38 12.80
  vertex -12.49 8.84 13.50
  vertex 4.35 21.38 13.50
 endloop
endfacet
facet normal -0.802 -0.597 0
 outer loop
  vertex -12.49 8.84 12.80
  vertex 5.25 -14.98 12.80
  vertex 5.25 -14.98 13.50
 endloop
endfacet
facet normal -0.802 -0.597 0
 outer loop
  vertex -12.49 8.84 12.80
  vertex 5.25 -14.98 13.50
  vertex -12.49 8.84 13.50
 endloop
endfacet
endsolid pdfqa
```

## How it works

```mermaid
flowchart LR
  A[PDF dropped on the page] --> B[(Queue in SQLite)]
  B --> C[Check file]
  C --> D[Read pages in parallel<br>OCR only where needed]
  D --> E[Clean and split<br>each page]
  E --> F[Embed and find names]
  F --> G[(Passages, vectors,<br>keyword index)]
  Q[Question] --> H[Meaning: HNSW graph]
  Q --> I[Keywords: FTS5]
  G --> H & I
  H & I --> J[Merge, then re-read<br>the best 24]
  J --> K[Answer and page]
```

- **Nothing is lost when it stops.** The queue lives in the database and each batch of pages is saved as it is read. Start the app again and it carries on.
- **Documents are searchable one by one.** You don't wait for the whole library.
- **SQLite is the only source of truth.** The vector graph is a cache, rebuilt automatically if the file is lost or damaged.
- **Your documents stay on your computer.** The models run locally.
- **Answers are quotes.** pdfqa returns sentences from your documents. It doesn't write new ones.

| Folder | What's in it |
|---|---|
| `engine/` | Storage, ingestion, vector index, search, analysis, API, benchmark, static site |
| `extraction/`, `ocr/`, `cleaner/`, `validation/` | Turning a PDF into clean text |
| `web/` | The product page and its 3D scenes. No build step |
| `samples/` | Text of 14 public sustainability reports |

## How it scales

<img src="docs/media/speed.webp" alt="A path drops through three layers of points, beside a chart comparing work per search" width="100%">

Growing the library 100 times makes each search do 2.3 times the work:

| Passages | Compared per search | Graph search time | True top 10 found | Vector index size |
|---:|---:|---:|---:|---:|
| 1,000 | 627 | 0.10 ms | 98% | 1 MB |
| 3,000 | 912 | 0.14 ms | 99% | 3 MB |
| 10,000 | 1,131 | 0.17 ms | 99% | 9 MB |
| 30,000 | 1,308 | 0.24 ms | 97% | 27 MB |
| 100,000 | 1,452 | 0.41 ms | 94% | 90 MB |

Measured on an Apple M3 Pro with synthetic 384-dimension vectors. Repeat it with `python app.py bench`. A full search also embeds the question and re-reads up to 24 passages, which takes most of the time, about half a second, and doesn't grow with the library.

**About O(log n).** Search by meaning takes about O(log n) time in practice; HNSW doesn't guarantee it in the worst case. Looking up a keyword is O(log n), plus time to rank the passages that contain it. Storage is O(n): keeping every passage takes room for every passage, and no design avoids that.

## Commands

```bash
python app.py                  # open the product page
python app.py add ~/Reports    # add a whole folder
python app.py download         # fetch and add the pdfQA-Benchmark PDFs
python app.py bench            # measure scaling
python app.py site             # build the online version into _site/
python -m pytest               # run the tests
```

There is no login, so the server only listens on your own computer. Put it behind something that checks who is asking before using `--host` to share it.

## API

Interactive reference at <http://127.0.0.1:8000/docs>.

```bash
curl -F "files=@report.pdf" http://127.0.0.1:8000/api/documents

curl http://127.0.0.1:8000/api/search \
  -H "Content-Type: application/json" \
  -d '{"query": "How is water use being reduced?"}'

curl "http://127.0.0.1:8000/api/analysis?topic=water&topic=packaging"
```

---

© 2026 Arnav Puggal. All rights reserved.

3D by [three.js](https://threejs.org) (MIT). Typeface: [Archivo](https://github.com/Omnibus-Type/Archivo) (OFL).
