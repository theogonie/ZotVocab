// SPDX-License-Identifier: AGPL-3.0-or-later
// Unit tests of the project as a whole. Read as text: the interface texts in
// both languages and their use, the defaults of the settings, what the package
// holds, the manifest, the icons, and that no script writes to the library.
// Run outside Zotero, on stand-ins: what the controller does when the record's
// file or the entries cannot be read or written, what it says then, the
// number of new cards a day, and a stop that follows a start that failed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Strings = require("../strings.js");
const Scheduler = require("../scheduler.js");
const Deck = require("../deck.js");
const State = require("../state.js");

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

test("the manifest names the plugin, Zotero 10 and 11, and where updates are announced", () => {
  let manifest = JSON.parse(read("manifest.json")), app = manifest.applications.zotero;
  // The highest Zotero accepted is the last major version the checks of tests/runtime were run in.
  assert.deepEqual([manifest.name, app.id, app.strict_min_version, app.strict_max_version],
    ["ZotVocab", "flashcards@local.zotero.plugins", "10.0", "11.*"]);
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.equal(app.update_url, "https://github.com/theogonie/ZotVocab/releases/latest/download/updates.json");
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

// ---- The controller, outside Zotero ----

const STATE = "/data/flashcards/state.json";
const sound = { interval: 3, ease: 2.5, due: 120, reps: 2, lapses: 0, first: 100, last: 117 };
const good = State.serialize(new Map([["1/ABCD2345", { f: sound }]]));
// Lets what was waiting on a promise run.
const settled = () => new Promise(resolve => setImmediate(resolve));

// flashcards.js as Zotero loads it, with stand-ins for what it leans on:
// Zotero itself, a disk kept in memory that can be made to fail, and a store
// of entries whose reading the test gives. Each call makes a class of its
// own, with its own shared record.
function plugin({ load = async () => {} } = {}) {
  let logged = [], prefs = new Map(), stores = [];
  let disk = { files: new Map(), failing: null, unreadable: null, stuck: null, missingAs: "NotFoundError" };
  let IOUtils = {
    async makeDirectory() {},
    async readUTF8(file) {
      if (disk.unreadable) throw disk.unreadable;
      if (!disk.files.has(file)) throw Object.assign(new Error("no such file"), { name: disk.missingAs });
      return disk.files.get(file);
    },
    async writeUTF8(file, text) {
      if (disk.failing) throw disk.failing;
      disk.files.set(file, text);
    },
    async move(from, to) {
      if (disk.stuck) throw disk.stuck;
      disk.files.set(to, disk.files.get(from));
      disk.files.delete(from);
    },
    async exists(file) {
      return disk.files.has(file);
    }
  };
  let PathUtils = {
    join: (...parts) => parts.join("/"),
    parent: file => file.slice(0, file.lastIndexOf("/")),
    filename: file => file.slice(file.lastIndexOf("/") + 1)
  };
  let Zotero = {
    locale: "en-US", isMac: false, logError: error => logged.push(String(error?.message || error)),
    DataDirectory: { dir: "/data" },
    Prefs: { get: name => prefs.get(name), set: (name, value) => prefs.set(name, value) },
    Libraries: { userLibraryID: 1, getAll: () => [{ libraryID: 1, libraryType: "user", name: "My Library" }] },
    Collections: { get: () => null }
  };
  class Store {
    constructor(libraryID) {
      this.libraryID = libraryID;
      this.cards = new Map();
      stores.push(this);
    }

    load() { return load(this); }
    destroy() { this.dead = true; }
    list() { return [...this.cards.values()]; }
    tags() { return []; }
  }
  let Flashcards = new Function("Zotero", "PathUtils", "IOUtils", "FlashcardsState", "FlashcardsStore", "FlashcardsDeck", "FlashcardsScheduler", "FlashcardsStrings",
    read("flashcards.js") + "\nreturn Flashcards;")(Zotero, PathUtils, IOUtils, State, Store, Deck, Scheduler, Strings);
  return { Flashcards, Zotero, disk, logged, prefs, stores };
}

// A tab of the controller without its window: each element is reduced to its
// text, its attributes, and whether it is hidden or disabled. The card itself
// is not drawn.
function tab(Flashcards, fields = {}) {
  let node = () => ({
    textContent: "", value: "", hidden: false, disabled: false, attributes: new Map(),
    setAttribute(name, value) { this.attributes.set(name, String(value)); },
    getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; },
    toggleAttribute(name, on) { if (on) this.attributes.set(name, ""); else this.attributes.delete(name); },
    focus() {}
  });
  let fc = Object.create(Flashcards.prototype);
  for (let name of ["root", "navHome", "navList", "notice", "noticeText", "noticeDismiss", "libraryButton", "libraryRow", "collectionButton", "tagButton",
    "dailyInput", "homeScreen", "startButton", "browseButton", "listButton", "incompleteButton", "homeStatus", "emptyBox", "emptyTitle", "emptyText", "card"]) {
    fc[name] = node();
  }
  fc.countNodes = Object.fromEntries(["due", "learning", "new", "incomplete", "total"].map(kind => [kind, { number: node(), sub: node() }]));
  return Object.assign(fc, {
    strings: Strings.en, collator: new Intl.Collator("en"), doc: { activeElement: null }, tab: { id: "tab" }, directionButtons: [],
    direction: "front", dailyNew: 20, libraryID: 1, collectionID: 0, tag: "", ready: false, screen: "home", visible: [], session: null, browse: null,
    renderReview() {}, ...fields
  });
}

// A tab in the middle of a review of four new cards, and the answer "good" to
// the card in hand, followed until the record has done what it could with it.
function reviewing(Flashcards) {
  let cards = ["a", "b", "c", "d"].map((name, index) => Deck.card({ id: index + 1, key: "KEY" + name.toUpperCase(), libraryID: 1, title: name, abstract: "sens de " + name, added: index }));
  let fc = tab(Flashcards, { ready: true, visible: cards });
  fc.startReview();
  return fc;
}
async function answer(fc) {
  fc.revealed = true;
  fc.answer("good");
  await settled();
}
const saved = disk => Object.keys(JSON.parse(disk.files.get(STATE)).cards).length;

test("a file that is not there is no file, whatever the failure is called; one that is there and cannot be read is a failure", async () => {
  let { Flashcards, disk } = plugin();
  assert.equal(await Flashcards.io().read(STATE), null);
  disk.missingAs = "UnknownError";
  assert.equal(await Flashcards.io().read(STATE), null);
  disk.files.set(STATE, good);
  assert.equal(await Flashcards.io().read(STATE), good);
  disk.unreadable = Object.assign(new Error("access denied (made up)"), { name: "NotAllowedError" });
  await assert.rejects(Flashcards.io().read(STATE), /access denied/);
});

test("a record that cannot be written says so in a notice that stays: the reason, no empty file name, and the file left as it was", async () => {
  for (let language of ["en", "fr"]) {
    // There, and cannot be opened.
    let { Flashcards, disk, logged } = plugin();
    disk.files.set(STATE, good);
    disk.unreadable = Object.assign(new Error("access denied (made up)"), { name: "NotAllowedError" });
    let record = await Flashcards.loadState();
    let fc = tab(Flashcards, { strings: Strings[language] });
    fc.renderNotice();
    let said = fc.noticeText.textContent;
    assert.deepEqual([record.readOnly, fc.notice.hidden, fc.noticeDismiss.hidden], [true, false, true], said);
    assert.ok(said.includes("access denied (made up)") && said.includes(language === "fr" ? "Redémarrez Zotero" : "Restart Zotero"), said);
    assert.ok(logged.some(line => line.includes("(unreadable)") && line.includes("access denied (made up)")), logged.join("\n"));
    await record.set("1/BBBB2345", "f", sound);
    await record.flush();
    assert.deepEqual([...disk.files.entries()], [[STATE, good]]);
    // Not understood, or written by a later version, and cannot be put aside.
    for (let text of ["garbage", JSON.stringify({ format: 99, cards: {} })]) {
      let other = plugin();
      other.disk.files.set(STATE, text);
      other.disk.stuck = new Error("locked (made up)");
      let stuck = await other.Flashcards.loadState();
      let view = tab(other.Flashcards, { strings: Strings[language] });
      view.renderNotice();
      said = view.noticeText.textContent;
      assert.deepEqual([stuck.readOnly, view.notice.hidden, view.noticeDismiss.hidden, /“\s*”|«\s*»/.test(said)], [true, false, true, false], said);
      assert.ok(said.includes("locked (made up)") && said.includes(language === "fr" ? "Redémarrez Zotero" : "Restart Zotero"), said);
      await stuck.set("1/BBBB2345", "f", sound);
      await stuck.flush();
      assert.deepEqual([...other.disk.files.entries()], [[STATE, text]]);
    }
  }
});

test("a file put aside is told once: its notice can be closed, for every window, and the trouble stays on record", async () => {
  let { Flashcards, disk } = plugin();
  disk.files.set(STATE, "garbage");
  let record = await Flashcards.loadState();
  let fc = tab(Flashcards), other = tab(Flashcards);
  fc.renderNotice();
  assert.deepEqual([fc.notice.hidden, fc.noticeDismiss.hidden, /“state\.corrupt-\d{8}-\d{6}\.json”/.test(fc.noticeText.textContent)], [false, false, true], fc.noticeText.textContent);
  fc.dismissNotice();
  other.renderNotice();
  assert.deepEqual([fc.notice.hidden, other.notice.hidden, record.problem.kind, record.readOnly], [true, true, "corrupt", false]);
  // What goes wrong afterwards is still told.
  disk.failing = new Error("disk full (made up)");
  await record.set("1/BBBB2345", "f", sound);
  fc.renderNotice();
  assert.deepEqual([fc.notice.hidden, fc.noticeText.textContent], [false, "Your answers could not be saved: disk full (made up)"]);
});

test("the notice about answers that could not be saved goes as soon as a later answer is written", async () => {
  let { Flashcards, disk, logged } = plugin();
  await Flashcards.loadState();
  let fc = reviewing(Flashcards);
  disk.failing = new Error("disk full (made up)");
  await answer(fc);
  assert.deepEqual([fc.notice.hidden, fc.noticeText.textContent, logged], [false, "Your answers could not be saved: disk full (made up)", ["disk full (made up)"]]);
  disk.failing = null;
  await answer(fc);
  assert.deepEqual([fc.notice.hidden, fc.record.failure, saved(disk)], [true, null, 2]);
});

test("closing the notice does not make the plugin forget that answers are unsaved", async () => {
  let { Flashcards, disk } = plugin();
  await Flashcards.loadState();
  let fc = reviewing(Flashcards);
  disk.failing = new Error("disk full (made up)");
  await answer(fc);
  fc.dismissNotice();
  assert.deepEqual([fc.notice.hidden, fc.record.failure?.message, disk.files.has(STATE)], [true, "disk full (made up)", false]);
  // Told once for that failure…
  fc.renderNotice();
  assert.equal(fc.notice.hidden, true);
  // …and again when the next answer cannot be written either.
  await answer(fc);
  assert.deepEqual([fc.notice.hidden, fc.record.failure?.message], [false, "disk full (made up)"]);
  fc.dismissNotice();
  // What Zotero waits for when it quits writes what was left.
  disk.failing = null;
  await fc.record.flush();
  assert.deepEqual([fc.record.failure, saved(disk)], [null, 2]);
});

test("in a review that goes on past four in the morning, what is answered then belongs to the new day", async () => {
  let { Flashcards } = plugin();
  let record = await Flashcards.loadState();
  let now = new Date(2027, 5, 15, 23, 0).getTime(), evening = Scheduler.today(now);
  Flashcards.clock = () => now;
  let fc = reviewing(Flashcards);
  await answer(fc);
  now = new Date(2027, 5, 16, 4, 30).getTime();
  await answer(fc);
  let first = record.get("1/KEYA", "f"), second = record.get("1/KEYB", "f");
  assert.deepEqual([first.first, first.due, second.first, second.last, second.due], [evening, evening + 2, evening + 1, evening + 1, evening + 3]);
});

test("a reading of the record that fails is not kept: the next one starts again", async () => {
  let { Flashcards, Zotero } = plugin();
  let directory = Zotero.DataDirectory;
  Zotero.DataDirectory = { get dir() { throw new Error("no data directory (made up)"); } };
  await assert.rejects(Flashcards.loadState(), /made up/);
  Zotero.DataDirectory = directory;
  let record = await Flashcards.loadState();
  assert.deepEqual([record.loaded, Flashcards.shared.state === record], [true, true]);
  // Once read, the record is the same for whoever asks.
  assert.equal(await Flashcards.loadState(), record);
});

test("when the entries cannot be read the tab says so, and reads again when it is asked to", async () => {
  let failing = true;
  let { Flashcards, logged, stores } = plugin({ load: async () => { if (failing) throw new Error("no such table (made up)"); } });
  let fc = tab(Flashcards);
  await fc.setLibrary(1, { keepFilters: true });
  assert.deepEqual([fc.ready, fc.startButton.disabled, fc.homeStatus.textContent],
    [false, true, "Reading failed (no such table (made up)). Close this tab and open it again to try once more."]);
  assert.ok(logged.includes("no such table (made up)"), logged.join("\n"));
  // The tab opened again, or the library chosen again: a new reading.
  failing = false;
  await fc.setLibrary(1, { keepFilters: true });
  assert.deepEqual([fc.ready, fc.homeStatus.textContent, stores.length, stores[0].dead], [true, "", 2, true]);
});

test("choosing again the library already in view changes nothing", async () => {
  let { Flashcards, stores } = plugin();
  let fc = tab(Flashcards);
  await fc.setLibrary(1, { keepFilters: true });
  assert.deepEqual([fc.ready, stores.length], [true, 1]);
  fc.collectionID = 5;
  fc.tag = "verbe";
  await fc.setLibrary(1);
  assert.deepEqual([fc.collectionID, fc.tag, fc.ready, stores.length, stores[0].dead], [5, "verbe", true, 1, undefined]);
  // Another library is read, and the filters of the first are let go.
  await fc.setLibrary(2);
  assert.deepEqual([fc.libraryID, fc.collectionID, fc.tag, fc.ready, stores.length, stores[0].dead], [2, 0, "", true, 2, true]);
});

test("the number of new cards a day is read from digits: an empty field is not nought", () => {
  let { Flashcards } = plugin();
  let clamp = value => Flashcards.prototype.clampDaily(value);
  assert.deepEqual([7, "7", " 12 ", "999", "-3", "2.5", 0, "0", 20.4].map(clamp), [7, 7, 12, 500, 0, 3, 0, 0, 20]);
  assert.deepEqual(["", "  ", "abc", "1e2", "0x10", "2,5", null, undefined, NaN, true].map(clamp), Array(10).fill(20));
});

test("a start that failed half way does not make the stop fail too", async () => {
  let logged = [];
  let context = vm.createContext({
    Zotero: { logError: error => logged.push(error), getMainWindows: () => [] },
    Services: { scriptloader: { loadSubScript() { throw new Error("no such script (made up)"); } } },
    ChromeUtils: { importESModule: () => ({ AsyncShutdown: { profileBeforeChange: { addBlocker() {}, removeBlocker() {} } } }) }
  });
  vm.runInContext(read("bootstrap.js"), context);
  await assert.rejects(context.startup({ id: "zotvocab", rootURI: "jar:", version: "0" }), /made up/);
  // 7: the plugin is being disabled, Zotero goes on.
  await context.shutdown({}, 7);
  assert.deepEqual([context.scope, logged], [null, []]);
});
