/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* The entry points Zotero calls in a plugin that has no build step: startup
 * and shutdown when the plugin is enabled, disabled, updated or removed, and
 * onMainWindowLoad and onMainWindowUnload for each main window. This file
 * loads the other scripts into one shared object, gives every main window a
 * Flashcards controller (flashcards.js), and sees to it that the record of
 * reviews (state.js) is written before the plugin or Zotero goes away. */

// What the plugin's scripts define, with what Zotero hands to this file: one
// object that every script is loaded into. Null while the plugin is not
// running: whatever was still waiting when it stopped sees that and gives up.
var scope;

// Zotero does not wait for its plugins when it quits: the quit is held until
// the last answers are in the plugin's file.
// add: true to ask for that wait, false to withdraw the request when the
// plugin stops while Zotero goes on. The function that waits is kept on the
// scope, since the same one must be given to withdraw it.
// AsyncShutdown belongs to Gecko, the platform under Zotero, and may move or
// change with it: a failure here is logged and the plugin starts all the same,
// at the risk of losing an answer still being written when Zotero quits.
function quitBlocker(add) {
  try {
    let { AsyncShutdown } = ChromeUtils.importESModule("resource://gre/modules/AsyncShutdown.sys.mjs");
    if (add) {
      // The wait keeps hold of the scope it was made for: the variable itself is
      // emptied when the plugin stops.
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

// Called by Zotero when the plugin is installed, enabled or updated, and at
// each start of Zotero. rootURI is where the plugin's files are, version the
// one of its manifest. Main windows already open get their controller here;
// those opened later get it from onMainWindowLoad.
async function startup({ id, rootURI, version }) {
  scope = { Zotero, Services, rootURI, version };
  // Each script defines one variable on the scope, which the scripts after it
  // read by name: hence the order.
  for (let file of ["strings.js", "scheduler.js", "deck.js", "state.js", "store.js", "flashcards.js"]) {
    Services.scriptloader.loadSubScript(rootURI + file, scope);
  }
  quitBlocker(true);
  for (let window of Zotero.getMainWindows()) await onMainWindowLoad({ window });
}

// This Zotero lacks something the plugin is built on: say so, once, in place
// of failing in ways nobody could make sense of.
// lacking: the names Flashcards.missing() gave. The message is logged for
// every window, and shown in a dialog for the first one only.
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
// Waits, ten seconds at most, for the tab bar to hold its first tab. Returns
// false when the window closed meanwhile or no tab ever came: the window then
// gets no controller, and nothing is said. Returns true at once when the
// window has no such bar: there is nothing to wait for, and Flashcards.missing()
// decides whether the window can be used. The id "tab-bar-container" and the
// class "tab" are Zotero's own, and may change with it.
async function tabBarReady(window) {
  for (let tries = 0; tries < 400; tries++) {
    if (window.closed) return false;
    let bar = window.document.getElementById("tab-bar-container");
    if (!bar || bar.querySelector(".tab")) return true;
    await Zotero.Promise.delay(25);
  }
  return false;
}

// Called by Zotero for each main window that opens while the plugin runs, and
// by startup() for those already open. Gives the window its controller, kept
// as window.ZoteroFlashcards for the other entry points and for the checks.
async function onMainWindowLoad({ window }) {
  // Zotero's own interface comes first: this promise of Zotero's settles once
  // the main window can be used.
  await window.Zotero?.uiReadyPromise;
  if (!await tabBarReady(window)) return;
  // During the waits above the plugin may have been stopped, the window closed,
  // or the window served by the other caller of this function.
  if (!scope || window.closed || window.ZoteroFlashcards) return;
  let lacking = scope.Flashcards.missing(window);
  if (lacking.length) {
    reportUnsupported(window, lacking);
    return;
  }
  try {
    // The controller is on the window before it is set up, so that a set-up that
    // fails half way can be undone through it.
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

// Called by Zotero when a main window closes. The controller lets go of its
// observers and leaves the window's content alone, since it is going away.
function onMainWindowUnload({ window }) {
  window.ZoteroFlashcards?.destroy(true);
  delete window.ZoteroFlashcards;
}

// Called by Zotero when the plugin is disabled, updated or removed, and when
// Zotero quits. reason: one of the reason codes of Gecko's add-on manager;
// only the one for a quit is told apart.
async function shutdown(data, reason) {
  // Zotero is quitting: the windows are going away, and the session it saves
  // on the way out must still be filtered by the plugin. The quit itself
  // waits for the last answers to be written.
  if (reason === 2 /* APP_SHUTDOWN */) return;
  // Each window is given back as it was before the plugin: its tab closed,
  // what was added to it taken out.
  for (let window of Zotero.getMainWindows()) {
    window.ZoteroFlashcards?.destroy();
    delete window.ZoteroFlashcards;
  }
  // Zotero goes on without the plugin: its quit has nothing to wait for.
  quitBlocker(false);
  // After a start that failed half way the scope may hold no controller.
  let record = scope?.Flashcards?.shared.state;
  scope = null;
  // The last answers are in the file before the plugin is gone.
  try { await record?.flush(); }
  catch (error) { Zotero.logError(error); }
}

// Called by Zotero when the plugin is installed and when it is removed.
// Nothing to do: the settings get their defaults from prefs.js, and the record
// of reviews is meant to stay when the plugin goes.
function install() {}
function uninstall() {}
