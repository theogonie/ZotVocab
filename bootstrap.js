/* SPDX-License-Identifier: AGPL-3.0-or-later */
var scope;

// Zotero does not wait for its plugins when it quits: the quit is held until
// the last answers are in the plugin's file.
function quitBlocker(add) {
  try {
    let { AsyncShutdown } = ChromeUtils.importESModule("resource://gre/modules/AsyncShutdown.sys.mjs");
    if (add) {
      let held = scope;
      held.flushOnQuit = () => held.Flashcards.shared.state?.flush();
      AsyncShutdown.profileBeforeChange.addBlocker("ZotVocab: writing the last answers", held.flushOnQuit);
    }
    else if (scope?.flushOnQuit) AsyncShutdown.profileBeforeChange.removeBlocker(scope.flushOnQuit);
  }
  catch (error) {
    Zotero.logError(error);
  }
}

async function startup({ id, rootURI, version }) {
  scope = { Zotero, Services, rootURI, version };
  for (let file of ["strings.js", "scheduler.js", "deck.js", "state.js", "store.js", "flashcards.js"]) {
    Services.scriptloader.loadSubScript(rootURI + file, scope);
  }
  quitBlocker(true);
  for (let window of Zotero.getMainWindows()) await onMainWindowLoad({ window });
}

// This Zotero lacks something the plugin is built on: say so, once, in place
// of failing in ways nobody could make sense of.
function reportUnsupported(window, lacking) {
  let language = String(Zotero.locale || "en").slice(0, 2).toLowerCase();
  let strings = scope.FlashcardsStrings[language] || scope.FlashcardsStrings.en;
  let message = strings.unsupported.replace("{what}", lacking.join(", "));
  Zotero.logError(new Error(message));
  if (scope.reported) return;
  scope.reported = true;
  try { Services.prompt.alert(window, "ZotVocab", message); }
  catch (error) { Zotero.logError(error); }
}

// A main window opened later is announced before it has drawn its tab bar,
// and a tab added then is left without content.
async function tabBarReady(window) {
  for (let tries = 0; tries < 400; tries++) {
    if (window.closed) return false;
    let bar = window.document.getElementById("tab-bar-container");
    if (!bar || bar.querySelector(".tab")) return true;
    await Zotero.Promise.delay(25);
  }
  return false;
}

async function onMainWindowLoad({ window }) {
  await window.Zotero?.uiReadyPromise;
  if (!await tabBarReady(window)) return;
  if (!scope || window.closed || window.ZoteroFlashcards) return;
  let lacking = scope.Flashcards.missing(window);
  if (lacking.length) {
    reportUnsupported(window, lacking);
    return;
  }
  try {
    let controller = new scope.Flashcards(window, scope.rootURI, scope.version);
    window.ZoteroFlashcards = controller;
    controller.init();
  }
  catch (error) {
    Zotero.logError(error);
    try { window.ZoteroFlashcards?.destroy(); }
    catch (cleanupError) { Zotero.logError(cleanupError); }
    finally { delete window.ZoteroFlashcards; }
  }
}

function onMainWindowUnload({ window }) {
  window.ZoteroFlashcards?.destroy(true);
  delete window.ZoteroFlashcards;
}

async function shutdown(data, reason) {
  // Zotero is quitting: the windows are going away, and the session it saves
  // on the way out must still be filtered by the plugin. The quit itself
  // waits for the last answers to be written.
  if (reason === 2 /* APP_SHUTDOWN */) return;
  for (let window of Zotero.getMainWindows()) {
    window.ZoteroFlashcards?.destroy();
    delete window.ZoteroFlashcards;
  }
  quitBlocker(false);
  let record = scope?.Flashcards.shared.state;
  scope = null;
  // The last answers are in the file before the plugin is gone.
  try { await record?.flush(); }
  catch (error) { Zotero.logError(error); }
}

function install() {}
function uninstall() {}
