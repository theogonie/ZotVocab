// SPDX-License-Identifier: AGPL-3.0-or-later
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Strings = require("../strings.js");

const root = path.join(__dirname, "..");
const read = name => fs.readFileSync(path.join(root, name), "utf8");

test("French and English hold the same texts, with the same blanks to fill", () => {
  assert.deepEqual(Object.keys(Strings.fr).sort(), Object.keys(Strings.en).sort());
  let blanks = text => (text.match(/\{\w+\}/g) || []).sort();
  for (let key of Object.keys(Strings.en)) {
    assert.deepEqual(blanks(Strings.fr[key]), blanks(Strings.en[key]), key);
    assert.ok(Strings.en[key].trim() && Strings.fr[key].trim(), key);
  }
});

test("every text the plugin asks for exists, and every text is asked for", () => {
  let source = read("flashcards.js") + read("bootstrap.js");
  // Asked for by name…
  let asked = new Set([...source.matchAll(/\bt\("(\w+)"/g)].map(match => match[1]));
  // …or by a name put together: the filters and the states of the list.
  asked.delete("filter");
  asked.delete("status");
  for (let key of asked) assert.ok(key in Strings.en, key);
  let built = new Set(["unsupported", "again", "hard", "good", "easy"]);
  for (let kind of ["All", "Due", "New", "Learning", "Known", "Incomplete"]) built.add("filter" + kind);
  for (let kind of ["Due", "New", "Learning", "Known", "Incomplete"]) built.add("status" + kind);
  // A text is in use when its name is written somewhere in the plugin; "…One" goes with its plural.
  for (let key of Object.keys(Strings.en)) {
    let base = key.replace(/One$/, "");
    assert.ok(built.has(key) || source.includes(`"${key}"`) || source.includes(`"${base}"`), "unused: " + key);
  }
});

test("the settings have defaults, and they are the ones the plugin falls back on", () => {
  let prefs = new Map();
  vm.runInNewContext(read("prefs.js"), { pref: (name, value) => prefs.set(name, value) });
  let own = name => prefs.get("extensions.zotero.flashcards." + name);
  assert.deepEqual([own("direction"), own("dailyNew"), own("libraryID"), own("collectionID"), own("tag"), own("tabOpen"), own("tabActive"), own("shortcutKey")],
    ["front", 20, 0, 0, "", false, false, "M"]);
  let source = read("flashcards.js");
  for (let name of source.matchAll(/(?:getPref|setPref)\("(\w+)"/g)) assert.ok(prefs.has("extensions.zotero.flashcards." + name[1]), name[1]);
  assert.match(source, /fallback: 20/);
});

test("the package holds every script the plugin loads, and nothing else", () => {
  let build = read("scripts/build.py");
  let packed = [...build.matchAll(/^    "([^"]+)",$/gm)].map(match => match[1]);
  let loaded = [...read("bootstrap.js").matchAll(/"(\w+\.js)"/g)].map(match => match[1]);
  for (let name of [...loaded, "bootstrap.js", "manifest.json", "prefs.js", "flashcards.css"]) assert.ok(packed.includes(name), name);
  for (let name of packed) assert.ok(fs.existsSync(path.join(root, name)), name);
  assert.deepEqual(packed.filter(name => name.startsWith("tests/") || name.startsWith("docs/")), []);
});

test("the manifest names the plugin, Zotero 10 and where updates are announced", () => {
  let manifest = JSON.parse(read("manifest.json")), app = manifest.applications.zotero;
  assert.deepEqual([manifest.name, manifest.version, app.id, app.strict_min_version, app.strict_max_version],
    ["ZotVocab", "0.1.0", "flashcards@local.zotero.plugins", "10.0", "10.*"]);
  assert.equal(app.update_url, "https://github.com/theochass/ZotVocab/releases/latest/download/updates.json");
});

test("the plugin never writes to the library", () => {
  let source = ["flashcards.js", "store.js", "deck.js", "state.js", "scheduler.js", "bootstrap.js"].map(read).join("\n");
  for (let call of [".saveTx(", ".save(", ".eraseTx(", ".erase(", "setField(", "setNote(", "addTag(", "removeTag(", "setCollections(", "executeTransaction(",
    "INSERT ", "UPDATE ", "DELETE ", "SyncedSettings", "Zotero.Items.trash"]) {
    // state.save() is the record's own file, not an item.
    let found = source.split("\n").filter(line => line.includes(call) && !/this\.save\(|record\.set\(|save\(\) \{|return this\.save\(\)/.test(line));
    assert.deepEqual(found, [], call);
  }
});

test("the plugin has an icon, in the two sizes Zotero asks for", () => {
  let manifest = JSON.parse(read("manifest.json")), build = read("scripts/build.py");
  assert.deepEqual(manifest.icons, { 48: "icons/icon-48.png", 96: "icons/icon-96.png" });
  for (let [size, file] of Object.entries(manifest.icons)) {
    assert.ok(build.includes(`"${file}"`), file);
    // A PNG file says its width and height right after its signature.
    let bytes = fs.readFileSync(path.join(root, file));
    assert.equal(bytes.subarray(1, 4).toString("latin1"), "PNG", file);
    assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [Number(size), Number(size)], file);
  }
  // The drawing they are made from, which the README shows.
  let drawing = read("icons/icon.svg");
  assert.match(drawing, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 96 96"/);
  assert.equal(/<script|href=|url\((?!#)/.test(drawing), false, "the drawing stands alone");
});
