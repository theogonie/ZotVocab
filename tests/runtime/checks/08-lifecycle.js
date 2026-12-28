// Light and dark, a narrow window, the tab closed and reopened, a second main
// window, the plugin disabled, enabled and removed: nothing is left behind.
errors();
await home();
setDay(10);
const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
// A computed colour as [red, green, blue, opacity], each from 0 to 1: "rgb(…)", "rgba(…)" or "color(srgb … / …)".
let parts = color => {
  if (color === "transparent") return [0, 0, 0, 0];
  let numbers = color.match(/[\d.]+(?:e-?\d+)?/g).map(Number), scale = color.startsWith("color(") ? 1 : 255;
  return [numbers[0] / scale, numbers[1] / scale, numbers[2] / scale, numbers[3] ?? 1];
};
let luminance = color => {
  let [r, g, b] = parts(color).slice(0, 3).map(value => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
let opacity = color => parts(color)[3];
let contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
// Where the plugin leaves something of itself in a main window.
let traces = target => {
  let document = target.document, tabs = target.Zotero_Tabs;
  return {
    nodes: [...document.querySelectorAll("[id^='zfc-'], link[href*='flashcards.css']")].map(node => node.id || node.localName),
    attribute: document.documentElement.hasAttribute("zfc-active"),
    hooks: Object.entries(tabs.tabHooks || {}).filter(([, hooks]) => "flashcards" in hooks).map(([name]) => name),
    tabs: tabs._tabs.filter(tab => tab.type === "flashcards").length,
    controller: "ZoteroFlashcards" in target
  };
};
let clean = { nodes: [], attribute: false, hooks: [], tabs: 0, controller: false };
let screens = {
  home: () => fc.showHome(),
  review: () => { fc.showHome(); fc.startBrowse(); fc.reveal(); },
  list: () => { fc.showList(); fc.select(cardOf("atermoyer").id); },
  // The summary of a session, as it would be drawn at its end.
  done: () => { fc.showHome(); fc.session = { finished: 4, tally: { again: 1, hard: 1, good: 1, easy: 1 }, canUndo: false }; fc.finish(); }
};
let look = () => {
  let background = luminance(win.getComputedStyle(fc.root).backgroundColor), text = luminance(win.getComputedStyle(fc.root).color);
  let weak = [];
  for (let [name, show] of Object.entries(screens)) {
    show();
    for (let node of fc.root.querySelectorAll(".zfc-title, .zfc-question, .zfc-answer-text, .zfc-row-front, .zfc-count-n, .zfc-count-label, .zfc-source, .zfc-row-back, .zfc-row-status, .zfc-answer-label, .zfc-detail-front, .zfc-tally-n, .zfc-status, .zfc-primary, .zfc-secondary, .zfc-chip, .zfc-nav")) {
      if (!visible(node)) continue;
      // The ground a text stands on: the nearest ancestor that is painted, a faint tint apart.
      let ground = node;
      while (ground && opacity(win.getComputedStyle(ground).backgroundColor) < 0.5) ground = ground.parentElement;
      let ratio = contrast(luminance(win.getComputedStyle(node).color), luminance(win.getComputedStyle(ground || fc.root).backgroundColor));
      // Large or secondary text is allowed less than the body, as accessibility rules have it.
      let large = parseFloat(win.getComputedStyle(node).fontSize) >= 18 || node.matches(".zfc-source, .zfc-row-back, .zfc-count-label, .zfc-status");
      if (ratio < (large ? 3 : 4.5)) weak.push(`${name} ${node.className} ${ratio.toFixed(1)}`);
    }
  }
  fc.showHome();
  return { background, text, weak };
};

// ---- Light and dark ----
let light = look();
check("in the light theme the page is light and its text dark, every text readable on its ground", light.background > 0.7 && light.text < 0.1 && !light.weak.length, light);
Services.prefs.setIntPref("browser.theme.toolbar-theme", 0);
await until(() => win.matchMedia("(prefers-color-scheme: dark)").matches, 5000);
await sleep(100);
let dark = look();
check("in the dark theme the page is dark and its text light, every text readable on its ground", win.matchMedia("(prefers-color-scheme: dark)").matches && dark.background < 0.1 && dark.text > 0.6 && !dark.weak.length, dark);
Services.prefs.clearUserPref("browser.theme.toolbar-theme");
await until(() => !win.matchMedia("(prefers-color-scheme: dark)").matches, 5000);

// ---- A narrow window ----
let size = [win.outerWidth, win.outerHeight];
// As narrow as Zotero lets its window be: 640 pixels in Zotero 10, more in Zotero 11, whose window has a least width.
win.resizeTo(640, 520);
await until(() => win.innerWidth <= 660, 1500);
await sleep(400);
check("(the window is narrower than it was)", win.innerWidth < size[0] - 50, [size, win.innerWidth]);
let overflowing = [];
for (let [name, show] of Object.entries(screens)) {
  show();
  await sleep(50);
  if (fc.root.scrollWidth > fc.root.clientWidth + 1 || fc.root.getBoundingClientRect().right > win.innerWidth + 1) overflowing.push(name);
  for (let button of fc.root.querySelectorAll("button")) {
    if (visible(button) && (button.getBoundingClientRect().right > win.innerWidth + 1 || button.getBoundingClientRect().left < -1)) overflowing.push(name + ": " + shown(button));
  }
}
check("in a narrow window nothing runs off the side", !overflowing.length, { overflowing, window: [win.innerWidth, win.innerHeight], root: [Math.round(fc.root.getBoundingClientRect().left), Math.round(fc.root.getBoundingClientRect().right), fc.root.scrollWidth, fc.root.clientWidth] });
fc.showHome();
fc.startReview();
fc.reveal();
let card = fc.card.getBoundingClientRect(), easy = fc.answerButtons.easy.button.getBoundingClientRect();
check("the card keeps some height and the answers stay within the window", card.height > 120 && easy.bottom <= win.innerHeight + 1 && easy.right <= win.innerWidth + 1, JSON.stringify([card, easy, win.innerHeight]));
fc.leave();
win.resizeTo(...size);
await until(() => win.outerWidth === size[0]);

// ---- The tab closed by the user, and what Zotero remembers of it ----
check("Zotero's saved session leaves the tab out, so that it never fails on a tab it does not know",
  win.Zotero_Tabs._tabs.some(tab => tab.type === "flashcards") && !win.Zotero_Tabs.getState().some(tab => tab.type === "flashcards"));
let closedTab = fc.tab.id;
win.Zotero_Tabs.close(closedTab);
await until(() => !fc.tab && Zotero.Prefs.get("flashcards.tabOpen") === false);
same("closed by the user, the tab is gone and will not come back by itself", [!!fc.tab, !!doc.getElementById("zfc-root"), Zotero.Prefs.get("flashcards.tabOpen"), doc.documentElement.hasAttribute("zfc-active")],
  [false, false, false, false]);
let quiet = await entry({ title: "esperluette", abstractNote: "Le signe &." });
await sleep(100);
doc.getElementById("zfc-menu-open").doCommand();
await until(() => fc.tab && fc.ready);
setDay(10);
same("the entry of the Tools menu opens it again, with what was added meanwhile", [!!fc.tab, win.Zotero_Tabs.selectedID === fc.tab.id, !!cardOf("esperluette"), Zotero.Prefs.get("flashcards.tabOpen")], [true, true, true, true]);
await quiet.eraseTx();

// ---- Another shortcut ----
Zotero.Prefs.set("flashcards.shortcutKey", "j");
same("the shortcut can be changed in the settings editor", [doc.getElementById("zfc-key-open").getAttribute("key"), doc.getElementById("zfc-open").getAttribute("tooltiptext").endsWith(Zotero.isMac ? "(⇧⌘J)" : "(Ctrl+Shift+J)")], ["J", true]);
win.Zotero_Tabs.select("zotero-pane");
await sleep(50);
win.focus();
key("j", { meta: true, shift: true });
await until(() => win.Zotero_Tabs.selectedID === fc.tab.id, 3000);
same("and the new one opens the tab", win.Zotero_Tabs.selectedID, fc.tab.id);
Zotero.Prefs.clear("flashcards.shortcutKey");
same("without the setting, the shortcut is the usual one", doc.getElementById("zfc-key-open").getAttribute("key"), "M");

same("no error was logged so far", errors(), []);

// ---- A second main window ----
Zotero.openMainWindow();
await until(() => Zotero.getMainWindows().length === 2, 30000);
let second = Zotero.getMainWindows().find(one => one !== win);
let opened = !!second && await until(() => second.ZoteroFlashcards && second.document.getElementById("zfc-open"), 30000);
check("a second main window gets its own controller, button, menu entry and shortcut", opened && second.ZoteroFlashcards !== fc
  && ["zfc-open", "zfc-menu-open", "zfc-key-open"].every(id => second.document.getElementById(id)));
if (opened) {
  let other = second.ZoteroFlashcards;
  await until(() => other.tab && other.ready, 15000);
  check("the tab that was open opens there too", !!other.tab && other.ready === true && second.document.querySelectorAll("#zfc-root").length === 1);
  other.constructor.clock = Flashcards.clock;
  other.showHome();
  let due = Number(shown(other.countNodes.due.number)) + Number(shown(other.countNodes.new.number));
  same("both windows count the same cards", shown(other.countNodes.total.number), counts().total);
  other.startReview();
  let answered = other.session.current;
  other.reveal();
  other.answer("easy");
  other.leave();
  await written();
  win.Zotero_Tabs.select("zotero-pane");
  await sleep(50);
  fc.open();
  await sleep(50);
  check("a card answered in one window is answered for the other: they share one record", !!fc.stateOf(answered.ref) && fc.stateOf(answered.ref).last === fc.today()
    && Number(counts().due) + Number(counts().new) === due - 1, JSON.stringify([fc.stateOf(answered.ref), counts(), due]));
  // Zotero reacts to a change of layout a moment later, and logs an error of its own (zoteroPane.js,
  // "tagSelector is null") when its window has been closed in between: nobody closes a window that fast.
  await sleep(1500);
  second.close();
  await until(() => Zotero.getMainWindows().length === 1, 10000);
  await sleep(200);
  check("with the second window closed, the first goes on as before", !fc.dead && !!fc.tab && fc.ready && Zotero.Prefs.get("flashcards.tabOpen") === true);
}

// ---- Disabled, enabled ----
let addon = await AddonManager.getAddonByID(PLUGIN_ID);
fc.showList();
let dying = fc;
same("no error was logged up to here", errors(), []);
await addon.disable();
// Zotero takes a closed tab out of the page a moment after it is closed.
await until(() => !win.ZoteroFlashcards && !doc.getElementById("zfc-root"));
same("disabled, the plugin leaves nothing of itself in the window", traces(win), clean);
same("and Zotero is back on its library", win.Zotero_Tabs.selectedID, "zotero-pane");
check("the session Zotero saves is its own again", !/flashcards/.test(String(win.Zotero_Tabs.getState)) && Array.isArray(win.Zotero_Tabs.getState()));
let touched = await entry({ title: "pendant l'absence", abstractNote: "Ajoutée quand l'extension était désactivée." });
await sleep(100);
check("an entry added while it is disabled disturbs nothing", dying.dead && dying.store === null);
await addon.enable();
await until(() => win.ZoteroFlashcards?.ready, 15000);
fc = win.ZoteroFlashcards;
Flashcards = fc.constructor;
same("enabled again, the tab is back with the entries as they are now", [!!fc.tab, !!cardOf("pendant l'absence"), doc.querySelectorAll("#zfc-root").length, doc.querySelectorAll("#zfc-open").length], [true, true, 1, 1]);
await touched.eraseTx();

// ---- Removed ----
await written();
let kept = await IOUtils.readUTF8(statePath);
same("no error was logged up to here either", errors(), []);
await addon.uninstall();
await until(() => !win.ZoteroFlashcards && !doc.getElementById("zfc-root"));
same("uninstalled, the plugin is gone from Zotero", (await AddonManager.getAddonByID(PLUGIN_ID)) === null, true);
same("and from the window", traces(win), clean);
same("the record of reviews is left where it was, for the day the plugin is installed again", [await stateFiles(), await IOUtils.readUTF8(statePath) === kept], [["state.json"], true]);
same("no error was logged", errors(), []);
return results;
