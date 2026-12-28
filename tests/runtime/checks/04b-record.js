// The record of the reviews kept safe: a file that is there but cannot be opened, or
// cannot be put aside, is never written over; an answer that could not be saved is
// written when the plugin stops; and entries that cannot be read are said to be so.
errors();
await home();
let label = (fr, en) => (french ? fr : en);
await written();
let good = await IOUtils.readUTF8(statePath);
let goodCards = Object.keys(JSON.parse(good).cards).length;
// Somewhere outside the plugin's folder to keep the good file meanwhile.
let aside = PathUtils.join(Zotero.DataDirectory.dir, "flashcards-state-kept-by-the-check.json");

// ---- There, but it cannot be opened ----
// A folder in the place of the file: it exists, and reading it as a file fails.
await restart(async () => {
  await IOUtils.move(statePath, aside);
  await IOUtils.makeDirectory(statePath);
});
let record = Flashcards.shared.state;
check("a file that is there and cannot be opened: the user is told, with what to do", visible(fc.notice)
  && shown(fc.noticeText).includes(label("n'a pas pu être ouvert", "could not be opened")) && shown(fc.noticeText).includes(label("Redémarrez Zotero", "Restart Zotero")), shown(fc.noticeText));
same("that notice cannot be closed, and nothing will be written during the session", [fc.noticeDismiss.hidden, record.readOnly], [true, true]);
check("it is not called corrupt, and nothing was put aside", !(await stateFiles()).some(name => name.includes("corrupt") || name.includes("newer")), await stateFiles());
fc.startReview();
if (fc.session) answerCard("good");
await written();
fc.leave();
same("an answer leaves the folder exactly as it was", [await stateFiles(), (await IOUtils.stat(statePath)).type], [["state.json"], "directory"]);
let logged = errors();
check("the trouble is logged as a file that could not be opened", logged.some(error => error.includes("unreadable")), logged);
await restart(async () => {
  await IOUtils.remove(statePath, { recursive: true });
  await IOUtils.move(aside, statePath);
});
same("once the file can be read again, the record of before is back, without a word", [visible(fc.notice), Flashcards.shared.state.cards.size, Flashcards.shared.state.readOnly], [false, goodCards, false]);

// ---- It cannot be read, and it cannot be put aside either ----
// The folder is made read-only: the file can be read, not renamed.
let garbage = "{ this is not a state file";
await restart(async () => {
  await IOUtils.writeUTF8(statePath, garbage);
  await IOUtils.setPermissions(stateFolder, 0o555);
});
record = Flashcards.shared.state;
let text = shown(fc.noticeText);
check("a file that can neither be read nor put aside: the user is told so", visible(fc.notice) && text.includes(label("n'a pas pu être mis de côté", "could not be put aside")), text);
check("with no empty name between quotation marks", !/“\s*”|«\s*»/.test(text), text);
same("nothing will be written, and the notice stays", [record.readOnly, fc.noticeDismiss.hidden], [true, true]);
fc.startReview();
if (fc.session) answerCard("good");
await written();
fc.leave();
same("the file is left as it was, and alone", [await IOUtils.readUTF8(statePath), await stateFiles()], [garbage, ["state.json"]]);
errors();
await restart(async () => {
  await IOUtils.setPermissions(stateFolder, 0o755);
  await IOUtils.writeUTF8(statePath, good);
});
setDay(3);
same("the folder given back, the record of before is read again", [visible(fc.notice), Flashcards.shared.state.cards.size], [false, goodCards]);

// ---- An answer that could not be saved ----
record = Flashcards.shared.state;
let write = record.io.write;
record.io.write = async () => { throw new win.Error("disk full (made up)"); };
fc.startReview();
check("(there is a card to answer)", !!fc.session);
answerCard("good");
await written();
await until(() => visible(fc.notice));
await mouse(fc.noticeDismiss);
same("closing the notice does not make the plugin forget that an answer is unsaved", [visible(fc.notice), !!record.failure], [false, true]);
// Another card: from a new review when the first had only one, on a later day when none is left today.
if (fc.screen !== "review") fc.startReview();
if (fc.screen !== "review") { setDay(6); fc.startReview(); }
let another = fc.screen === "review";
if (another) answerCard("good");
await written();
await until(() => visible(fc.notice));
check("the notice is back at the next answer that cannot be saved", visible(fc.notice) && shown(fc.noticeText).includes("disk full (made up)"),
  { anotherCard: another, shown: visible(fc.notice), text: shown(fc.noticeText), failure: String(record.failure) });
fc.leave();
let inMemory = record.cards.size, inFile = Object.keys((await readState()).cards).length;
record.io.write = write;
errors();
// The disk is back and nothing more is answered: stopping the plugin writes what was left.
await restart();
same("stopped with the disk back, the plugin writes what was unsaved", [Object.keys((await readState()).cards).length, inFile < inMemory || inFile === goodCards], [inMemory, true]);
same("and says nothing at the next start", visible(fc.notice), false);

// ---- Entries that cannot be read ----
let query = Zotero.DB.queryAsync;
// Only the plugin's own reading fails: Zotero's queries go through.
Zotero.DB.queryAsync = function (...args) {
  if (String(new Error().stack).includes("/store.js")) return Promise.reject(new Error("database busy (made up)"));
  return query.apply(this, args);
};
let failedText = "";
try {
  // Disabled then enabled by hand: restart() waits for a tab that is ready, and this one must not be.
  const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
  let addon = await AddonManager.getAddonByID(PLUGIN_ID);
  await addon.disable();
  await until(() => !win.ZoteroFlashcards, 10000);
  await addon.enable();
  await until(() => win.ZoteroFlashcards, 15000);
  fc = win.ZoteroFlashcards;
  Flashcards = fc.constructor;
  fc.open();
  await until(() => fc.failed || fc.ready, 15000);
  fc.showHome();
  await sleep(100);
  failedText = shown(fc.homeStatus);
}
catch (error) { failedText = "the check itself failed: " + error; }
finally { Zotero.DB.queryAsync = query; }
check("entries that cannot be read: the tab says so, with the reason, and does not wait for ever", !!fc && !fc.ready
  && failedText.includes(label("La lecture a échoué", "Reading failed")) && failedText.includes("database busy (made up)"), failedText);
errors();
// The same library asked again: the reading starts anew.
await fc.setLibrary?.(fc.libraryID);
await until(() => fc.ready, 15000).catch(() => {});
same("asked again, the entries are read", [fc.ready, shown(fc.homeStatus).includes("database busy")], [true, false]);

// ---- Back to the record of before, for the checks that follow ----
await restart(async () => {
  for (let name of await stateFiles()) await IOUtils.remove(PathUtils.join(stateFolder, name));
  await IOUtils.writeUTF8(statePath, good);
});
setDay(3);
await home();
same("the record of before is read again, without a word", [visible(fc.notice), Flashcards.shared.state.cards.size, await stateFiles()], [false, goodCards, ["state.json"]]);
same("no error was logged", errors(), []);
return results;
