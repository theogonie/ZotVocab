// SPDX-License-Identifier: AGPL-3.0-or-later
// Helpers shared by the checks. Each check file is the body of an async
// function that ends with `return results;`. Given by the runner: Zotero, win
// (the main window), ROOT (the temporary folder), XPI, VERSION, PLUGIN_ID and
// CAPTURES (the folder the pictures go to, or null).
// run.py puts this file in front of each check before it is evaluated in
// Zotero, so everything here is made anew for every check; what must last
// from one check to the next is kept on the Zotero object. The helpers drive
// Zotero as a user would where they can (keys, clicks), and reach into the
// plugin's controller, and into Zotero's own internals, for the rest: they
// are written for the Zotero the plugin is checked against.

// What every check file starts with: the document of the main window, and
// the list the check returns, one [label, passed, detail] for each thing it
// verified.
const doc = win.document;
const results = [];
// Record one result. detail: what to show when the check fails; anything that
// can be written as JSON.
const check = (label, passed, detail) => {
  let text = "";
  if (!passed) {
    try { text = typeof detail === "string" ? detail : JSON.stringify(detail) ?? ""; }
    catch { text = String(detail); }
  }
  results.push([label, !!passed, text]);
};
// Record whether two values are the same, compared as JSON: both are shown
// when they are not.
const same = (label, actual, expected) => check(label, JSON.stringify(actual) === JSON.stringify(expected), { actual, expected });
// Wait; and wait until a test holds, looking every 25 milliseconds for at
// most ms. until() returns whether it held, and never throws for a test that
// stays false: the check that follows says what is wrong.
const sleep = ms => new Promise(resolve => win.setTimeout(resolve, ms));
const until = async (test, ms = 5000) => {
  for (let end = Date.now() + ms; Date.now() < end; await sleep(25)) if (await test()) return true;
  return !!(await test());
};
// The controller of the main window, once the plugin is installed, and its class:
// both are others after the plugin has been restarted.
let fc = win.ZoteroFlashcards;
let Flashcards = fc?.constructor;
// Whether Zotero runs in French, for the texts the checks compare; and the
// personal library, where the made-up entries go.
const french = String(Zotero.locale).startsWith("fr");
const userLibrary = Zotero.Libraries.userLibraryID;
// Errors logged since the previous call, less those Zotero logs by itself
// here: its message for a request that could not be sent (the profile has no
// network); the one its file code logs when a text file of its own does not
// exist in its language; the bare "uncaught exception: undefined" that Zotero
// 10.0 in English logs when a plugin is added or taken away; and the word
// processor link failing to listen on a port that another Zotero, open on the
// same computer, holds.
// They are read from the console itself, by the time they were logged, and
// not from Zotero.getErrors(): that list only keeps the last 25 errors, and a
// look at "what is new in it" sees nothing more once it is full.
const offline = Zotero.getString("sync.error.checkConnection");
const errors = () => {
  let last = Zotero.__flashcardsSeen || 0, newest = last, found = [];
  let messages = Services.console.getMessageArray();
  for (let message of messages) {
    let stamp = message.microSecondTimeStamp;
    if (stamp <= last) continue;
    newest = Math.max(newest, stamp);
    // What Zotero itself leaves out of its list of errors: warnings, and what pages log.
    try {
      let script = message.QueryInterface(Ci.nsIScriptError);
      if (["CSS Parser", "content javascript"].includes(script.category) || script.flags & script.warningFlag) continue;
    }
    catch {}
    found.push(String(message.message).slice(0, 300));
  }
  // The console keeps its last 250 messages: were more to come between two looks, the check must not pass for it.
  if (last && messages.length >= 250 && messages[0].microSecondTimeStamp > last) found.push("the console overflowed: errors may have been missed");
  Zotero.__flashcardsSeen = newest;
  return found.filter(error => !error.includes(offline) && !/proxy|NS_ERROR_(PROXY|NET|UNKNOWN_HOST|CONNECTION)/i.test(error)
    && !/uncaught exception: Object.*xpcom\/file\.js/.test(error) && error !== '[JavaScript Error: "uncaught exception: undefined"]'
    && !/NS_ERROR_SOCKET_ADDRESS_IN_USE.*Integration/.test(error));
};

// ---- Keyboard and mouse ----
// Key presses as the keyboard sends them, routed by Zotero to whatever has focus.
// code: the place of the key on the keyboard, when it is not the one a US layout gives.
const keyboard = Cc["@mozilla.org/text-input-processor;1"].createInstance(Ci.nsITextInputProcessor);
keyboard.beginInputTransactionForTests(win);
const key = (name, { meta = false, shift = false, code = null } = {}) => {
  let held = [];
  for (let [wanted, modifier, place] of [[meta, Zotero.isMac ? "Meta" : "Control", Zotero.isMac ? "MetaLeft" : "ControlLeft"], [shift, "Shift", "ShiftLeft"]]) {
    if (!wanted) continue;
    let event = new win.KeyboardEvent("", { key: modifier, code: place });
    keyboard.keydown(event);
    held.push(event);
  }
  let init = { key: name };
  if (name.length === 1) {
    init.code = code ?? (/[a-z]/i.test(name) ? "Key" + name.toUpperCase() : /\d/.test(name) ? "Digit" + name : name === " " ? "Space" : "");
    init.keyCode = /^Digit\d$/.test(init.code) ? 48 + Number(init.code.slice(5)) : name.toUpperCase().charCodeAt(0);
  }
  else if (code) init.code = code;
  let event = new win.KeyboardEvent("", init);
  keyboard.keydown(event);
  keyboard.keyup(event);
  for (let modifier of held.reverse()) keyboard.keyup(modifier);
};
// Type a text, one key after the other.
const typeKeys = text => { for (let character of text) key(character); };
// A click where the node is drawn, as the mouse sends it: it only reaches the
// node when nothing lies over it.
const mouse = async node => {
  node.scrollIntoView({ block: "nearest" });
  let box = node.getBoundingClientRect();
  let x = box.left + box.width / 2, y = box.top + box.height / 2;
  // Zotero 10's engine sends a mouse event through windowUtils, Zotero 11's through the window.
  for (let type of ["mousedown", "mouseup"]) {
    if (typeof win.windowUtils.sendMouseEvent == "function") win.windowUtils.sendMouseEvent(type, x, y, 0, 1, 0);
    else win.synthesizeMouseEvent(type, x, y, { button: 0, clickCount: 1 }, {});
  }
  await sleep(30);
};
// What a node shows, on one line.
const shown = node => String(node?.textContent ?? "").replace(/\s+/g, " ").trim();
// Whether a node is drawn: not set aside, laid out, and of some height.
const visible = node => !!node && !node.hidden && win.getComputedStyle(node).display !== "none" && node.getBoundingClientRect().height > 0;

// ---- The library ----
// A made-up dictionary entry. fields: title, abstractNote, dictionaryTitle, date, extra, pages…
const entry = async (fields, { creators = [], tags = [], collections = [], libraryID = userLibrary, type = "dictionaryEntry" } = {}) => {
  let item = new Zotero.Item(type);
  item.libraryID = libraryID;
  for (let [name, value] of Object.entries(fields)) item.setField(name, value);
  if (creators.length) item.setCreators(creators.map(([firstName, lastName]) => ({ firstName, lastName, creatorType: "author" })));
  for (let tag of tags) item.addTag(tag);
  if (collections.length) item.setCollections(collections);
  await item.saveTx();
  return item;
};
// A made-up collection, inside another when parentID is given.
const collection = async (name, { parentID = null, libraryID = userLibrary } = {}) => {
  let one = new Zotero.Collection();
  one.libraryID = libraryID;
  one.name = name;
  if (parentID) one.parentID = parentID;
  await one.saveTx();
  return one;
};
// The item of the personal library that has this title, in the trash or not.
const byTitle = title => Zotero.Items.getAll(userLibrary, false, true).then(items => items.find(item => item.getField("title") === title));
// The card of an entry, by the word on its front.
const cardOf = front => fc.store?.list().find(card => card.front === front);
// Everything the plugin could conceivably write in the database, as one text:
// every item with its version and dates, and how many rows the tables hold.
const snapshot = async () => {
  let items = await Zotero.DB.queryAsync("SELECT itemID, key, version, synced, dateAdded, dateModified, clientDateModified FROM items ORDER BY itemID");
  let lines = items.map(row => [row.itemID, row.key, row.version, row.synced, row.dateAdded, row.dateModified, row.clientDateModified].join("|"));
  for (let table of ["items", "itemData", "itemDataValues", "itemTags", "tags", "itemNotes", "itemCreators", "collections", "collectionItems",
    "deletedItems", "itemRelations", "syncedSettings", "savedSearches"]) {
    lines.push(table + "=" + await Zotero.DB.valueQueryAsync(`SELECT COUNT(*) FROM ${table}`));
  }
  lines.push("data=" + await Zotero.DB.valueQueryAsync("SELECT GROUP_CONCAT(itemID || ':' || fieldID || ':' || valueID) FROM (SELECT * FROM itemData ORDER BY itemID, fieldID)"));
  return lines.join("\n");
};

// ---- The plugin's own file ----
// Where the plugin keeps its record, worked out here as the plugin does; the
// file as an object, or null when there is none; and the names of the files
// in its folder.
const statePath = PathUtils.join(Zotero.DataDirectory.dir, "flashcards", "state.json");
const stateFolder = PathUtils.parent(statePath);
const readState = async () => {
  try { return JSON.parse(await IOUtils.readUTF8(statePath)); }
  catch (error) {
    if (error?.name === "NotFoundError") return null;
    throw error;
  }
};
const stateFiles = async () => {
  try { return (await IOUtils.getChildren(stateFolder)).map(path => PathUtils.filename(path)).sort(); }
  catch { return []; }
};
// Everything answered so far is in the file.
const written = () => Flashcards.shared.state?.flush();
// The plugin, disabled then enabled again: its file is read anew. between: what to do while it is off.
const restart = async (between = null) => {
  const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
  let addon = await AddonManager.getAddonByID(PLUGIN_ID);
  await addon.disable();
  await until(() => !win.ZoteroFlashcards, 10000);
  if (between) await between();
  await addon.enable();
  await until(() => win.ZoteroFlashcards?.ready, 15000);
  fc = win.ZoteroFlashcards;
  Flashcards = fc.constructor;
  return fc;
};
// The home screen, with the cards read and counted.
const home = async () => {
  fc.open();
  await until(() => fc.ready, 15000);
  fc.showHome();
  await sleep(30);
};
// The numbers on the tiles of the home screen, by kind, as they are shown.
const counts = () => Object.fromEntries(Object.entries(fc.countNodes).map(([kind, nodes]) => [kind, shown(nodes.number)]));
// The day the plugin believes it is, counted from the real one. The real day is
// the one on which the first check ran, should midnight pass during a run.
const realNow = (Zotero.__flashcardsNow ??= Date.now());
const setDay = offset => {
  Flashcards.clock = () => realNow + offset * 86400000;
  if (fc.screen === "home") fc.renderHome();
};
// Answer the card in hand as a user would in a hurry.
const answerCard = name => {
  fc.reveal();
  fc.answer(name);
};

// ---- Pictures ----
// A picture of the whole main window, written as <name>.png into the folder of
// pictures; nothing when no pictures were asked for. Drawn at twice its size,
// on white, after a moment for the screen to settle.
const shot = async name => {
  if (!CAPTURES) return;
  await sleep(250);
  let rect = new win.DOMRect(0, 0, win.innerWidth, win.innerHeight);
  let bitmap = await win.browsingContext.currentWindowGlobal.drawSnapshot(rect, 2, "white");
  let canvas = doc.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext("2d").drawImage(bitmap, 0, 0);
  let blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  await IOUtils.write(PathUtils.join(CAPTURES, name + ".png"), new Uint8Array(await blob.arrayBuffer()));
};
