#!/usr/bin/env python3
"""Build the reproducible ZotVocab XPI with the Python standard library.

    python3 scripts/build.py

Writes into dist/ the package of the plugin (ZotVocab-<version>.xpi, a zip
archive), its checksum (SHA256SUMS.txt) and updates.json, the file Zotero
fetches at the update URL of the manifest to learn that a new version exists.
The same sources always give the same bytes: the files go in in a fixed order,
under a fixed date and with fixed permissions. tests/runtime/run.py runs this
script before its checks, which install the package it wrote.
"""
import hashlib
import json
from pathlib import Path
import zipfile

# The project's folder: the one that holds scripts/.
ROOT = Path(__file__).resolve().parents[1]
# What Zotero needs to run the plugin, and nothing else: the tests, the
# documentation and the drawing the icons are made from stay out. The licence
# is added besides. A unit test compares this list with the scripts that
# bootstrap.js loads.
RUNTIME_FILES = (
    "bootstrap.js",
    "deck.js",
    "flashcards.css",
    "flashcards.js",
    "icons/icon-48.png",
    "icons/icon-96.png",
    "manifest.json",
    "prefs.js",
    "scheduler.js",
    "state.js",
    "store.js",
    "strings.js",
)
# Where releases are published: the manifest's update URL must point there,
# and the package of each version is downloaded from there.
RELEASES = "https://github.com/theogonie/ZotVocab/releases"


def add_file(archive, path, name):
    """Add one file to the archive, under a fixed date and fixed permissions.

    The archive then depends on the content of the files alone, not on when or
    on which computer it is built. path: the file on disk; name: the name it has
    in the archive.
    """
    info = zipfile.ZipInfo(name, (2026, 12, 26, 0, 0, 0))
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = 0o644 << 16
    archive.writestr(info, path.read_bytes())


def build():
    """Check the manifest, write the package, read it back, then write its
    checksum and updates.json beside it, all in dist/.

    Stops on an assertion when the manifest lacks what a plugin that updates
    itself must say, or when the package does not hold exactly the files listed.
    """
    manifest = json.loads((ROOT / "manifest.json").read_text())
    app = manifest["applications"]["zotero"]
    # What the manifest of a Zotero plugin has to give: its id, where its updates
    # are announced, and the versions of Zotero it runs in.
    for key in ("id", "update_url", "strict_min_version", "strict_max_version"):
        assert app.get(key), f"Missing required Zotero manifest field: {key}"
    assert app["update_url"] == f"{RELEASES}/latest/download/updates.json", "Unexpected update URL"
    version = manifest["version"]
    dist = ROOT / "dist"
    dist.mkdir(exist_ok=True)
    target = dist / f"ZotVocab-{version}.xpi"
    with zipfile.ZipFile(target, "w") as archive:
        # In alphabetical order, whatever the order of the list.
        for name in sorted(RUNTIME_FILES):
            add_file(archive, ROOT / name, name)
        add_file(archive, ROOT / "LICENSE", "LICENSE")
    # Read back: the archive is sound, and holds these files and no other.
    with zipfile.ZipFile(target) as archive:
        assert archive.testzip() is None
        assert set(archive.namelist()) == set(RUNTIME_FILES) | {"LICENSE"}
    # The checksum, in the layout that sha256sum writes and checks.
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    (dist / "SHA256SUMS.txt").write_text(f"{digest}  {target.name}\n")
    # What Zotero reads, at the update URL, to learn that a new version exists.
    updates = {"addons": {app["id"]: {"updates": [{
        "version": version,
        "update_link": f"{RELEASES}/download/v{version}/{target.name}",
        "update_hash": f"sha256:{digest}",
        "applications": {"zotero": {
            "strict_min_version": app["strict_min_version"],
            "strict_max_version": app["strict_max_version"],
        }},
    }]}}}
    (dist / "updates.json").write_text(json.dumps(updates, indent=2) + "\n")
    print(f"Built {target.name} ({target.stat().st_size:,} bytes)")


if __name__ == "__main__":
    build()
