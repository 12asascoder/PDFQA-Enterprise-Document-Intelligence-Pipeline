"""PDFQA command line.

    python app.py                 open the product page on http://127.0.0.1:8000
    python app.py add FOLDER...   add PDFs or text files, then process the queue
    python app.py download        fetch the pdfQA-Benchmark PDFs, then process them
    python app.py bench           measure how search work grows with library size
    python app.py site            build the static demo for GitHub Pages into _site/
"""

from __future__ import annotations

import argparse
from pathlib import Path

from config import CONFIG
from utils.logger import setup_logging


def add(paths: list[Path]) -> None:
    from engine.api import create_app
    from engine.ingest import KINDS

    ingestor = create_app().state.ingestor
    files = [f for p in paths for f in ([p] if p.is_file() else sorted(p.rglob("*"))) if f.suffix.lower() in KINDS]
    created = sum(ingestor.add(f)[1] for f in files)
    print(f"Queued {created} new files; {len(files) - created} were already in the library.")
    if ingestor.acquire():
        ingestor.store.requeue_interrupted()
        try:
            ingestor.drain()
        finally:
            ingestor.stop()
        for r in ingestor.store.all("SELECT name, error FROM documents WHERE status='failed'"):
            print(f"Failed: {r['name']}: {r['error']}")
    else:
        print("The PDFQA server is running and will process them.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", nargs="?", default="serve", choices=["serve", "add", "download", "bench", "site"])
    parser.add_argument("paths", nargs="*", type=Path)
    parser.add_argument("--host", default="127.0.0.1", help="there is no login, so keep this local")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    setup_logging(CONFIG)

    if args.command == "serve":
        import uvicorn

        from engine.api import create_app
        uvicorn.run(create_app(), host=args.host, port=args.port, log_config=None)
    elif args.command == "add":
        if not args.paths:
            parser.error("add needs at least one file or folder")
        add(args.paths)
    elif args.command == "download":
        from downloader.dataset_downloader import DatasetDownloader
        DatasetDownloader(CONFIG).download_dataset()
        add([CONFIG.dataset_dir])
    elif args.command == "site":
        from engine.site import build
        build()
    else:
        from engine.bench import run
        run()


if __name__ == "__main__":
    main()
