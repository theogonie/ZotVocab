/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* One controller per Zotero main window: a "Review" tab that shows the
 * dictionary entries of a library as flashcards. The library is only read;
 * what each card has been through is kept in a file of the plugin's own.
 *
 * bootstrap.js makes the controller and calls its init() and destroy(). The
 * controller adds a button, a menu entry and a shortcut to the window, opens
 * the tab and draws its four screens: the home screen, the review, the
 * summary at the end of a session and the list of cards. The cards come from
 * a FlashcardsStore (store.js); sessions and the texts of cards from
 * FlashcardsDeck (deck.js); days and delays from FlashcardsScheduler
 * (scheduler.js); the record of reviews from a FlashcardsState (state.js);
 * the words of the interface from FlashcardsStrings (strings.js).
 *
 * Much of this file leans on parts of Zotero that plugins are promised
 * nothing about: the Zotero_Tabs object of the main window, the ids of some
 * of its elements, its notifier. Each such place says so. */
var Flashcards = class Flashcards {
  // Zotero_Tabs splits tab types on "-", so the type must not contain one.
  static TAB_TYPE = "flashcards";
  // The height of a row of the list, in pixels. The stylesheet gives .zfc-row
  // the same.
  static ROW_HEIGHT = 34;
  // New cards a day: the least, the most, and what is taken when the setting
  // cannot be read as a number. prefs.js gives the same default.
  static DAILY_NEW = { min: 0, max: 500, fallback: 20 };
  // What a card of the list can be, in the order of the filter buttons.
  static STATUSES = ["due", "new", "learning", "known", "incomplete"];
  // The record of reviews, shared by the windows and read once.
  // state: the FlashcardsState, once it is read. loading: the promise of its
  // reading, which every window waits for. told: the troubles of the record
  // whose notice the user has closed; they stay in the record itself, and
  // only their notice is not shown again.
  static shared = { state: null, loading: null, told: new Set() };
  // The time it is, for the checks to move: a function that gives a time in
  // milliseconds in place of the real clock. Nothing else sets it.
  static clock = null;

  // Where the record is kept: flashcards/state.json in Zotero's data
  // directory, beside the library's database and never in it.
  static statePath() {
    return PathUtils.join(Zotero.DataDirectory.dir, "flashcards", "state.json");
  }

  // How the record's file is reached: the read, write, move and stamp that
  // FlashcardsState asks for, on Gecko's IOUtils.
  static io() {
    // The folder is made once; were it to go away under a running Zotero, it is made again.
    let folder = null;
    let put = async (path, text) => {
      await (folder ??= IOUtils.makeDirectory(PathUtils.parent(path), { ignoreExisting: true, createAncestors: true }));
      // Written beside, then put in place: the file is never left half written.
      await IOUtils.writeUTF8(path, text, { tmpPath: path + ".tmp" });
    };
    return {
      // The text of the file, or null when there is none. Any other failure is
      // thrown: the file is there, and the record must not take it for lost.
      async read(path) {
        try { return await IOUtils.readUTF8(path); }
        catch (error) {
          // No file is no error: nothing was answered yet.
          if (error?.name === "NotFoundError") return null;
          // The name of that failure is Gecko's and may change: whatever it is
          // called, a file that is not there is no file. When that cannot be
          // told either, the file is taken to be there.
          let there = true;
          try { there = await IOUtils.exists(path); }
          catch {}
          if (!there) return null;
          throw error;
        }
      },
      // Replace the file. A write that fails is tried once more, the folder made
      // again; a second failure is thrown.
      async write(path, text) {
        try { await put(path, text); }
        catch {
          folder = null;
          await put(path, text);
        }
      },
      // A file already put aside under the same name is never replaced.
      move: (from, to) => IOUtils.move(from, to, { noOverwrite: true }),
      // The date and the time to the second, in digits, for the name of a file
      // put aside.
      stamp() {
        let now = new Date(), two = value => String(value).padStart(2, "0");
        return `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
      }
    };
  }

  // Read the record, once for all the windows: the first call starts the
  // reading, and every call gets the same promise. Trouble with the file is
  // logged here; each tab tells its user. A reading that could not even be
  // tried (no data directory, say) rejects, and is not kept: the next call
  // starts again.
  static loadState() {
    let shared = Flashcards.shared;
    shared.loading ??= (async () => {
      let state = new FlashcardsState(Flashcards.statePath(), Flashcards.io());
      await state.load();
      if (state.problem) {
        let { kind, kept, error } = state.problem;
        Zotero.logError(new Error(`ZotVocab: the record of reviews could not be read (${kind}); `
          + (kept ? `kept as ${kept}` : `left where it is, and nothing is written until Zotero is restarted: ${error?.message || error}`)));
      }
      shared.state = state;
      return state;
    })().catch(error => {
      shared.loading = null;
      throw error;
    });
    return shared.loading;
  }

  // What this version of Zotero lacks of what the plugin needs, by name.
  // Returns the names; an empty list when all is there. Only what the plugin
  // cannot start without is looked for: the tabs of the main window and the
  // toolbar beside them, the notifier, the database, and the type of item.
  // The rest is tested where it is used.
  static missing(window) {
    let tabs = window.Zotero_Tabs, lacking = [];
    let need = (name, ok) => {
      if (!ok) lacking.push(name);
    };
    need("Zotero_Tabs", !!tabs && ["add", "select", "close", "getState"].every(name => typeof tabs[name] === "function"));
    need("#zotero-tabs-toolbar", !!window.document.getElementById("zotero-tabs-toolbar"));
    need("Zotero.Notifier", typeof Zotero.Notifier?.registerObserver === "function");
    need("Zotero.DB", typeof Zotero.DB?.queryAsync === "function");
    need("dictionaryEntry", !!Zotero.ItemTypes?.getID(FlashcardsStore.ITEM_TYPE));
    return lacking;
  }

  // window: a main window of Zotero. rootURI: where the plugin's files are.
  // version: the plugin's, which goes into the address of its stylesheet.
  // Nothing is added to the window before init().
  constructor(window, rootURI, version) {
    this.window = window;
    this.doc = window.document;
    this.rootURI = rootURI;
    this.version = version;
    // dead: destroy() was called. chrome: what init() adds to the window
    // itself, for destroy() to take out. tab: { id, container } while the tab is
    // open.
    this.dead = false;
    this.chrome = [];
    this.tab = null;
    // The interface speaks Zotero's language when the plugin has it, English
    // otherwise, and sorts words as that language does.
    let language = String(Zotero.locale || "en").slice(0, 2).toLowerCase();
    this.strings = FlashcardsStrings[language] || FlashcardsStrings.en;
    try { this.collator = new Intl.Collator(Zotero.locale, { numeric: true, sensitivity: "base" }); }
    catch { this.collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }); }
  }

  // The plugin's settings, read here and written below. Zotero keeps them
  // under extensions.zotero.flashcards. and prefs.js gives their defaults.
  getPref(name) {
    return Zotero.Prefs.get("flashcards." + name);
  }

  setPref(name, value) {
    Zotero.Prefs.set("flashcards." + name, value);
  }

  // A text of the interface. With a count n, the text for one is used when there is one.
  // key: its name in strings.js. values: what fills the blanks written {name}
  // in the text. A text missing in the language in use is taken from English;
  // one missing there too shows as its name.
  t(key, values = {}) {
    if (values.n === 1 && (this.strings[key + "One"] ?? FlashcardsStrings.en[key + "One"])) key += "One";
    let text = this.strings[key] ?? FlashcardsStrings.en[key] ?? key;
    return text.replace(/\{(\w+)\}/g, (match, name) => (name in values ? String(values[name]) : match));
  }

  // An HTML element. Among the attributes, "text" is its text; the others are
  // set as they are. The main window is not an HTML page: the element has to be
  // made in the HTML namespace.
  el(tag, attributes = {}, children = []) {
    let node = this.doc.createElementNS("http://www.w3.org/1999/xhtml", tag);
    for (let [name, value] of Object.entries(attributes)) {
      if (name === "text") node.textContent = value;
      else node.setAttribute(name, value);
    }
    node.append(...children);
    return node;
  }

  // An element of the kind Zotero's own interface is made of (XUL), for what
  // HTML does not have there: menus, keys, toolbar buttons.
  xul(tag, attributes = {}) {
    let node = this.doc.createXULElement(tag);
    for (let [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
  }

  // The time it is, in milliseconds: the real one, unless a check has set the
  // clock.
  now() {
    return Flashcards.clock ? Flashcards.clock() : Date.now();
  }

  // The number of the day it is, which changes at four in the morning.
  today() {
    return FlashcardsScheduler.today(this.now());
  }

  // ---- Main window integration -------------------------------------------

  // Add to the window what opens the tab (stylesheet, shortcut, button beside
  // the tab bar, entry of the Tools menu), tell Zotero_Tabs how to treat a tab
  // of this type, listen to what the tab depends on, and open the tab again if
  // it was open when Zotero or the plugin last stopped. Throws when the window
  // has no tabs; bootstrap.js then calls destroy() to undo what was done.
  init() {
    let doc = this.doc, tabs = this.window.Zotero_Tabs;
    // Zotero_Tabs and the id of the toolbar are Zotero's own, and may change
    // with it: missing() has looked for both before this is called.
    let toolbar = doc.getElementById("zotero-tabs-toolbar");
    if (!tabs || !toolbar) throw new Error("ZotVocab: main window tabs unavailable");
    let type = Flashcards.TAB_TYPE;

    // The stylesheet is linked from the window itself: the content of a tab is
    // part of the window's document.
    // A release-specific URL: Gecko keeps a stylesheet cached across updates.
    let style = this.el("link", { rel: "stylesheet", href: this.rootURI + "flashcards.css?v=" + encodeURIComponent(this.version) });
    doc.documentElement.append(style);
    this.chrome.push(style);

    // The shortcut is a <key> of the window, put beside Zotero's own keys
    // ("mainKeyset") when they are found. A menu entry can then show it.
    let { letter, label } = this.shortcut();
    let keyset = this.keyset = this.xul("keyset", { id: "zfc-keyset" });
    // A <key> only fires with an oncommand attribute present.
    let key = this.xul("key", { id: "zfc-key-open", modifiers: "accel shift", key: letter, oncommand: "//" });
    key.addEventListener("command", () => this.open());
    keyset.append(key);
    (doc.getElementById("mainKeyset")?.parentNode || doc.documentElement).append(keyset);
    this.chrome.push(keyset);

    // The button goes first in the toolbar that ends the tab bar, with the
    // class Zotero gives its own toolbar buttons. Its icon is one of Zotero's
    // drawings, named by its address: were Zotero to move it, the button would
    // show without an icon.
    let button = this.button = this.xul("toolbarbutton", {
      id: "zfc-open", class: "zotero-tb-button", tabindex: "-1", image: "chrome://zotero/skin/16/universal/duplicate.svg",
      tooltiptext: `${this.t("openTooltip")} (${label})`, "aria-label": this.t("open")
    });
    button.addEventListener("command", () => this.open());
    toolbar.insertBefore(button, toolbar.firstChild);
    this.chrome.push(button);

    // The entry goes at the top of the Tools menu, found by the id Zotero gives
    // it. Without that menu there is no entry; the button and the shortcut
    // remain.
    let popup = doc.getElementById("menu_ToolsPopup");
    if (popup) {
      let item = this.xul("menuitem", { id: "zfc-menu-open", label: this.t("open"), key: "zfc-key-open" });
      item.addEventListener("command", () => this.open());
      popup.insertBefore(item, popup.firstChild);
      this.chrome.push(item);
    }

    // Zotero_Tabs looks these up by the type of a tab: two for putting the
    // keyboard in the tab, one for bringing it back from a saved session, one
    // for its title.
    this.hooks = {
      refocus: async () => this.focus(),
      focusFirst: async () => this.focus(),
      // Without these, Zotero would fail on a tab type it does not know.
      restoreState: async () => ({ itemID: null }),
      getTitle: async () => this.t("tabTitle")
    };
    // tabHooks is Zotero's own business, with no promise that it stays: when it
    // is not there, nothing is registered.
    if (tabs.tabHooks) {
      for (let [name, hook] of Object.entries(this.hooks)) (tabs.tabHooks[name] ||= {})[type] = hook;
    }

    // Keep this tab out of Zotero's saved session: restoring a session that
    // names a tab type whose plugin is disabled or removed fails, and takes
    // the tabs after it down with it. The plugin reopens its own tab instead.
    // getState is replaced on the object itself; destroy() puts Zotero's back.
    let original = tabs.getState;
    let filtered = function () {
      return original.apply(this, arguments).filter(tab => tab.type !== type);
    };
    tabs.getState = filtered;
    this.statePatch = { original, filtered };

    // Zotero's notifier tells of any tab added, selected or closed, in any
    // window, and of collections and group libraries added, renamed or
    // deleted. The ids returned are what destroy() unregisters with.
    this.tabObserverID = Zotero.Notifier.registerObserver({ notify: () => this.onTabEvent() }, ["tab"], "flashcardsTabs");
    this.scopeObserverID = Zotero.Notifier.registerObserver({ notify: () => this.onScopeEvent() }, ["collection", "group"], "flashcardsScope");
    // The shortcut can be changed in Zotero's settings editor while Zotero runs.
    // What registerObserver returns is what unregisters it.
    this.prefObserver = Zotero.Prefs.registerObserver("flashcards.shortcutKey", () => this.onShortcutChange());
    // Zotero restores its own tabs; the plugin restores its own.
    if (this.getPref("tabOpen")) this.open({ select: !!this.getPref("tabActive") });
  }

  // Undo init(): close the tab, stop listening, and take out of the window
  // what was added to it. Called by bootstrap.js when the plugin stops, when
  // init() failed, and when the window closes. Safe to call twice.
  // windowClosing: the main window is going away, so leave it as it is.
  destroy(windowClosing = false) {
    if (this.dead) return;
    let tabs = this.window.Zotero_Tabs;
    if (this.tab) {
      if (windowClosing) this.teardownTab();
      else {
        // Closed by the plugin being disabled or updated, not by the user:
        // remember that the tab was open.
        this.keepOpenPref = true;
        // Zotero_Tabs calls onTabClosed() as it closes the tab, and that is
        // where the tab is let go of.
        try { tabs.close(this.tab.id); }
        catch (error) {
          Zotero.logError(error);
          this.teardownTab();
        }
      }
    }
    // From here on, whatever was still waiting does nothing.
    this.dead = true;
    Zotero.Notifier.unregisterObserver(this.tabObserverID);
    Zotero.Notifier.unregisterObserver(this.scopeObserverID);
    if (this.prefObserver) Zotero.Prefs.unregisterObserver(this.prefObserver);
    this.prefObserver = null;
    // A window that closes takes its content with it.
    if (windowClosing) return;
    // Only the hooks this controller registered are removed, in case others
    // have been put in their place since.
    if (tabs?.tabHooks) {
      for (let [name, hook] of Object.entries(this.hooks || {})) {
        if (tabs.tabHooks[name]?.[Flashcards.TAB_TYPE] === hook) delete tabs.tabHooks[name][Flashcards.TAB_TYPE];
      }
    }
    // Zotero's getState comes back, unless something else has replaced it since:
    // putting the old one back would then undo that other change too, and the
    // filter is left where it is, where it does no harm.
    if (this.statePatch && tabs.getState === this.statePatch.filtered) tabs.getState = this.statePatch.original;
    for (let node of this.chrome) node.remove();
    this.chrome = [];
    this.doc.documentElement.removeAttribute("zfc-active");
  }

  // The letter of the shortcut, from the settings, and the shortcut as a
  // tooltip writes it. Only the first character of the setting counts; M when
  // there is none.
  shortcut() {
    let letter = String(this.getPref("shortcutKey") || "M").trim().slice(0, 1).toUpperCase() || "M";
    return { letter, label: Zotero.isMac ? "⇧⌘" + letter : "Ctrl+Shift+" + letter };
  }

  // Called by Zotero when the setting of the shortcut changes.
  onShortcutChange() {
    if (this.dead) return;
    let { letter, label } = this.shortcut();
    this.button.setAttribute("tooltiptext", `${this.t("openTooltip")} (${label})`);
    // A key that changes is only taken into account when its keyset is put
    // in the document again.
    let parent = this.keyset.parentNode;
    this.keyset.firstChild.setAttribute("key", letter);
    this.keyset.remove();
    parent?.append(this.keyset);
  }

  // A tab was added, selected or closed somewhere.
  // Called by Zotero's notifier for the tabs of every window, not only for
  // this one's.
  onTabEvent() {
    if (this.dead) return;
    let was = this.doc.documentElement.hasAttribute("zfc-active");
    this.syncActive();
    if (!this.tab) return;
    let active = this.doc.documentElement.hasAttribute("zfc-active");
    // Kept in the settings, so that the tab comes back selected, or behind,
    // when the plugin next reopens it.
    if (this.getPref("tabActive") !== active) this.setPref("tabActive", active);
    // Back on the tab: the day may have changed, and another window may have answered cards.
    if (active && !was && this.ready && this.screen === "home") this.renderHome();
  }

  // A collection or a group library was added, renamed or deleted: what can be
  // chosen has changed, and what was chosen may be gone.
  // Called by Zotero's notifier.
  onScopeEvent() {
    if (this.dead || !this.tab || !this.ready) return;
    if (!this.libraries().some(library => library.libraryID === this.libraryID)) this.setLibrary(Zotero.Libraries.userLibraryID);
    else this.refresh();
  }

  // The context pane belongs to reader and note tabs; a stylesheet rule keyed
  // on this attribute keeps it away while this tab is the selected one.
  // The attribute, zfc-active, is set on the root of the window. selectedID is
  // how Zotero_Tabs names the tab in view.
  syncActive() {
    if (this.dead) return;
    let active = !!this.tab && this.window.Zotero_Tabs.selectedID === this.tab.id;
    this.doc.documentElement.toggleAttribute("zfc-active", active);
  }

  // Open the tab, or bring it forward when it is open already. select: false
  // to open it behind the tab in view, as when the plugin reopens it at
  // startup. A failure is logged, not thrown: this is called from the button,
  // the menu and the shortcut.
  open({ select = true } = {}) {
    if (this.dead) return;
    try {
      if (!this.tab) this.createTab(select);
      else if (select) this.window.Zotero_Tabs.select(this.tab.id);
      if (select) this.focus();
    }
    catch (error) {
      Zotero.logError(error);
    }
  }

  // ---- Tab ------------------------------------------------------------------

  // Make the tab and fill it. Zotero_Tabs.add() gives back the element the
  // content goes into, and calls onClose when the tab is closed, by the user,
  // by Zotero or by the plugin. Then the settings are read and the library
  // chosen is loaded.
  createTab(select) {
    // Zotero_Tabs finds a tab by its id, which no other tab may have.
    let id = "zfc-tab-" + Zotero.Utilities.randomString(8);
    this.tab = { id, container: null };
    // What a tab starts from. ready: the cards and the record are both read.
    // screen: "home", "review", "done" or "list". session: the review under
    // way; browse: the run through the cards without grading; one of the two
    // at most. revealed: the card in hand is turned. visible: the cards the
    // collection and the tag let through. rows, results, selectedID, queryText
    // and filter belong to the list. keepOpenPref: the tab is being closed by
    // the plugin, not by the user. failed: why the cards or the record could
    // not be read, when they could not.
    this.ready = false;
    this.failed = null;
    this.screen = "home";
    this.session = null;
    this.browse = null;
    this.revealed = false;
    this.visible = [];
    this.rows = new Map();
    this.results = [];
    this.selectedID = null;
    this.queryText = "";
    this.filter = "all";
    this.keepOpenPref = false;
    let tab = this.tab;
    try {
      // data.icon names the type of item whose icon Zotero draws on the tab.
      let { container } = this.window.Zotero_Tabs.add({
        id, type: Flashcards.TAB_TYPE, title: this.t("tabTitle"), data: { icon: "dictionaryEntry" }, select,
        onClose: () => this.onTabClosed(tab)
      });
      tab.container = container;
      this.build();
    }
    catch (error) {
      this.tab = null;
      // Nothing is left behind of a tab that could not be made.
      try { this.window.Zotero_Tabs.close(id); }
      catch {}
      throw error;
    }
    // From now on the plugin reopens the tab by itself.
    this.setPref("tabOpen", true);
    // The settings as they were left. One that cannot be used gives way to its
    // default: a direction that is not one, a library that is gone or is a feed.
    let direction = this.getPref("direction");
    this.direction = direction === "back" ? "back" : "front";
    this.dailyNew = this.clampDaily(this.getPref("dailyNew"));
    this.collectionID = Number(this.getPref("collectionID")) || 0;
    this.tag = String(this.getPref("tag") || "");
    let libraryID = Number(this.getPref("libraryID"));
    if (!this.libraries().some(library => library.libraryID === libraryID)) libraryID = Zotero.Libraries.userLibraryID;
    this.setLibrary(libraryID, { keepFilters: true });
    this.syncActive();
  }

  // Called by Zotero_Tabs when the tab is closed, whoever closed it.
  // tab: the one this call was set up for. A call about an older tab, after
  // another was opened, is ignored.
  onTabClosed(tab) {
    if (this.tab !== tab) return;
    this.teardownTab();
    if (this.keepOpenPref) return;
    // Zotero also closes the tabs of a main window that is going away, and the
    // tab is then to come back with the window. A window on its way out runs no
    // more timers, so the tab is only forgotten when it alone was closed.
    this.window.setTimeout(() => {
      if (!this.dead && !this.tab && !this.window.closed) this.setPref("tabOpen", false);
    }, 0);
  }

  // Let go of what the tab held: the drawing that was asked for, the watch on
  // the list's size, the store and its listener. The elements went with the
  // tab. The record of reviews stays: it belongs to all the windows.
  teardownTab() {
    if (!this.tab) return;
    this.window.cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.store?.destroy();
    this.store = null;
    this.session = null;
    this.browse = null;
    this.rows.clear();
    this.results = [];
    this.visible = [];
    this.tab = null;
    this.ready = false;
    this.syncActive();
  }

  // ---- What is reviewed ---------------------------------------------------------

  // The libraries cards can come from: the personal one and the groups, not
  // the feeds.
  libraries() {
    return Zotero.Libraries.getAll().filter(library => library.libraryType !== "feed");
  }

  // The letter under which the record keeps the direction in use.
  get side() {
    return FlashcardsDeck.SIDE[this.direction];
  }

  // The record of reviews, or null while it is still being read.
  get record() {
    return Flashcards.shared.state;
  }

  // The state of a card in the direction in use, or null when it was never
  // answered that way.
  stateOf(ref) {
    return this.record?.get(ref, this.side) || null;
  }

  // A number of new cards a day within its bounds, from whatever was typed or
  // kept in the settings; the default when it is not a number.
  // What was typed counts when it is a number written in digits: an empty
  // field is not nought, nor "1e2" a hundred.
  clampDaily(value) {
    let { min, max, fallback } = Flashcards.DAILY_NEW;
    if (typeof value === "string") value = /^\s*[+-]?\d+(\.\d+)?\s*$/.test(value) ? Number(value) : NaN;
    return typeof value === "number" && Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : fallback;
  }

  // Read the entries of a library, and the record of reviews the first time.
  // Whatever was under way in the tab is dropped, and the home screen is shown
  // without counts until both are read. keepFilters: true to keep the
  // collection and the tag, as when the tab opens on the library it was left
  // on. Returns a promise that settles once the tab is ready, or once the
  // reading has failed and been logged; it never rejects. A reading that
  // failed is said on the home screen, and tried again by the next call: when
  // the tab is opened again, or the library chosen again.
  setLibrary(libraryID, { keepFilters = false } = {}) {
    // The library already in view, chosen again in its menu: nothing is to be
    // read again, and the collection and the tag stay as they are.
    if (this.store && libraryID === this.libraryID && !this.failed) return this.loading;
    this.libraryID = libraryID;
    this.setPref("libraryID", libraryID);
    if (!keepFilters) {
      // Collections and tags belong to their library.
      this.collectionID = 0;
      this.tag = "";
      this.setPref("collectionID", 0);
      this.setPref("tag", "");
    }
    this.store?.destroy();
    this.ready = false;
    this.failed = null;
    this.session = null;
    this.browse = null;
    this.show("home");
    // The store of the library left has stopped listening above; this one
    // listens from now on, and reads when asked.
    let store = this.store = new FlashcardsStore(libraryID, change => this.onStoreChange(change));
    this.loading = Promise.all([store.load(), Flashcards.loadState()]).then(() => {
      // Another library was chosen meanwhile, or the tab was closed.
      if (this.store !== store || !this.tab) return;
      this.ready = true;
      this.refilter();
      this.renderHome();
    }).catch(error => {
      Zotero.logError(error);
      if (this.store !== store || !this.tab) return;
      // The home screen says so, in place of a reading that would never end.
      this.ready = false;
      this.failed = error;
      try { this.renderHome(); }
      catch (again) { Zotero.logError(again); }
    });
    this.renderHome();
    return this.loading;
  }

  // The collection chosen and those inside it, or null for the whole library.
  // Returns a Set of collection ids. A collection that is gone, in the trash
  // or of another library is forgotten, in the settings too.
  collectionScope() {
    if (!this.collectionID) return null;
    let collection = null;
    try { collection = Zotero.Collections.get(this.collectionID); }
    catch (error) { Zotero.logError(error); }
    if (!collection || collection.deleted || collection.libraryID !== this.libraryID) {
      this.collectionID = 0;
      this.setPref("collectionID", 0);
      return null;
    }
    let inside = [];
    // getDescendents is the name Zotero gives this method, spelt so.
    try { inside = collection.getDescendents(false, "collection").map(child => child.id); }
    catch (error) { Zotero.logError(error); }
    return new Set([collection.id, ...inside]);
  }

  // The cards the collection and the tag chosen let through.
  // Sets this.visible, in the alphabetical order of Zotero's language; this is
  // the order of the list and of a browse.
  refilter() {
    let scope = this.collectionScope(), tag = this.tag;
    this.visible = (this.store?.list() || []).filter(card =>
      (!scope || card.collections.some(id => scope.has(id))) && (!tag || card.tags.includes(tag)));
    this.visible.sort((a, b) => this.collator.compare(a.front, b.front) || a.id - b.id);
  }

  // The four setters behind the controls of the home screen: each keeps the
  // choice in the settings and draws again what depends on it.
  setCollection(id) {
    this.collectionID = Number(id) || 0;
    this.setPref("collectionID", this.collectionID);
    this.refresh();
  }

  setTag(name) {
    this.tag = String(name || "");
    this.setPref("tag", this.tag);
    this.refresh();
  }

  setDirection(direction) {
    this.direction = direction === "back" ? "back" : "front";
    this.setPref("direction", this.direction);
    this.refresh();
  }

  setDailyNew(value) {
    this.dailyNew = this.clampDaily(value);
    this.setPref("dailyNew", this.dailyNew);
    this.refresh();
  }

  // Draw again what depends on the cards let through.
  refresh() {
    if (!this.tab) return;
    this.refilter();
    this.renderHome();
    if (this.screen === "list") this.renderList();
  }

  // How many new cards may still be started today.
  // The limit is for a library and a direction, whatever collection or tag
  // is chosen.
  allowance() {
    return Math.max(0, this.dailyNew - (this.record?.introduced(this.libraryID, this.side, this.today()) || 0));
  }

  // How many of the cards let through are in each state today.
  counts() {
    return FlashcardsDeck.counts(this.visible, ref => this.stateOf(ref), this.today());
  }

  // The cards a session would hold now.
  composed() {
    return FlashcardsDeck.compose(this.visible, ref => this.stateOf(ref), this.today(), this.allowance());
  }

  // The next day on which cards come due, and how many: null when none will.
  upcoming() {
    let today = this.today(), best = null, count = 0;
    for (let card of this.visible) {
      let state = card.complete ? this.stateOf(card.ref) : null;
      if (!state || state.interval === 0 || state.due <= today) continue;
      if (best === null || state.due < best) {
        best = state.due;
        count = 1;
      }
      else if (state.due === best) count++;
    }
    return best === null ? null : { day: best, count };
  }

  // The library changed under the tab.
  // Called by the store after each reading. change: { reset, changed,
  // removed }, as store.js describes it. A session or a browse under way
  // follows: a card that changed is shown as it is now, one that is gone or
  // no longer complete leaves.
  onStoreChange(change) {
    if (!this.tab || !this.ready) return;
    this.refilter();
    if (!change.reset) {
      // What each card read again is now, by its name in the record: null
      // when it is gone.
      let now = new Map(change.changed.map(card => [card.ref, card]));
      for (let card of change.removed) now.set(card.ref, null);
      if (this.session) {
        let current = this.session.current;
        for (let [ref, card] of now) this.session.replace(ref, card);
        if (this.screen === "review" && !this.browse) {
          if (this.session.done) this.finish();
          else {
            // The card in hand went away: what replaces it starts unturned. Drawn
            // again in any case: the card may have changed, or what can be undone.
            if (this.session.current?.ref !== current?.ref) this.revealed = false;
            this.renderReview();
          }
        }
      }
      if (this.browse) {
        let current = this.browse.cards[this.browse.index];
        this.browse.cards = this.browse.cards.map(card => (now.has(card.ref) ? now.get(card.ref) : card)).filter(card => card?.complete);
        if (this.screen === "review") {
          if (!this.browse.cards.length) this.leave();
          else {
            let at = this.browse.cards.findIndex(card => card.ref === current?.ref);
            if (at < 0) this.revealed = false;
            this.browse.index = at < 0 ? Math.min(this.browse.index, this.browse.cards.length - 1) : at;
            this.renderReview();
          }
        }
      }
    }
    this.renderHome();
    if (this.screen === "list") this.renderList();
  }

  // ---- Building the tab ---------------------------------------------------------

  // Make the content of the tab: the bar that leads to the home screen and to
  // the list, the notice about the record's file, and the four screens. The
  // stylesheet shows one screen at a time, by the data-screen attribute of
  // the root.
  build() {
    let root = this.root = this.el("div", { id: "zfc-root", "data-screen": "home", tabindex: "-1" });
    this.navHome = this.el("button", { class: "zfc-nav", type: "button", "data-screen": "home", text: this.t("navHome") });
    this.navList = this.el("button", { class: "zfc-nav", type: "button", "data-screen": "list", text: this.t("navList") });
    let bar = this.el("div", { class: "zfc-bar" }, [this.navHome, this.navList]);
    this.noticeText = this.el("span", { class: "zfc-notice-text" });
    let dismiss = this.noticeDismiss = this.el("button", { class: "zfc-plain", type: "button", text: this.t("dismiss") });
    this.notice = this.el("div", { class: "zfc-notice", role: "alert" }, [this.noticeText, dismiss]);
    this.notice.hidden = true;
    // The menus are Zotero's own kind (XUL), and sit in a popupset beside the
    // HTML of the tab.
    this.popups = this.xul("popupset");
    root.append(bar, this.notice, this.buildHome(), this.buildReview(), this.buildDone(), this.buildList());
    this.tab.container.append(root, this.popups);

    this.navHome.addEventListener("click", () => this.showHome());
    this.navList.addEventListener("click", () => this.showList());
    dismiss.addEventListener("click", () => this.dismissNotice());
    // Keys are taken on their way down to whatever has the keyboard, so that
    // the tab's shortcuts work wherever it is in the tab.
    root.addEventListener("keydown", event => this.onKey(event), true);
    // The list only holds the rows in view: when its height changes, others
    // may have to be drawn.
    this.resizeObserver = new this.window.ResizeObserver(() => this.scheduleRows());
    this.resizeObserver.observe(this.rowsBox);
  }

  // A button that opens a menu of choices, filled each time it opens with
  // [value, label, chosen] entries; pick(value) is called with the choice.
  // name: goes into the ids of the menu and of its entries. entries(): the
  // choices, where a value of null stands for a separator. Returns the button;
  // the menu itself goes into the popupset of the tab.
  menuButton(name, entries, pick) {
    let button = this.el("button", { class: "zfc-menu-button", type: "button", "data-menu": name, "aria-haspopup": "menu" });
    let popup = this.xul("menupopup", { id: "zfc-menu-" + name });
    popup.addEventListener("popupshowing", event => {
      if (event.target !== popup) return;
      popup.replaceChildren();
      for (let [value, label, chosen] of entries()) {
        if (value === null) {
          popup.append(this.xul("menuseparator"));
          continue;
        }
        let item = this.xul("menuitem", { type: "radio", name: "zfc-" + name, label });
        // The value is kept on the entry itself: two choices may have one label.
        item._value = value;
        if (chosen) item.setAttribute("checked", "true");
        popup.append(item);
      }
    });
    popup.addEventListener("command", event => pick(event.target._value));
    button.addEventListener("click", () => popup.openPopup(button, "after_start", 0, 0, false, false));
    this.popups.append(popup);
    return button;
  }

  // The entries of the three menus of the home screen, as menuButton() takes
  // them. Collections inside others are set in by one wide space for each
  // level; Zotero gives the level when it lists a library's collections with
  // those inside them.
  libraryChoices() {
    return this.libraries().map(library => [library.libraryID, library.name, library.libraryID === this.libraryID]);
  }

  collectionChoices() {
    let collections = [];
    try { collections = Zotero.Collections.getByLibrary(this.libraryID, true) || []; }
    catch (error) { Zotero.logError(error); }
    return [[0, this.t("allCollections"), !this.collectionID], ...(collections.length ? [[null]] : []),
      ...collections.map(collection => [collection.id, "\u2003".repeat(collection.level || 0) + collection.name, collection.id === this.collectionID])];
  }

  tagChoices() {
    let tags = this.store?.tags() || [];
    return [["", this.t("allTags"), !this.tag], ...(tags.length ? [[null]] : []), ...tags.map(tag => [tag, tag, tag === this.tag])];
  }

  // The home screen: the counts, the buttons that start a review, a browse or
  // the list, a line about what comes next, a box for when there is no card,
  // and the settings.
  buildHome() {
    this.homeTitle = this.el("h1", { class: "zfc-title", text: this.t("homeTitle") });
    this.countNodes = {};
    // A tile of the counts: a number, its label, and a line under them.
    let tile = (kind, label) => {
      let number = this.el("div", { class: "zfc-count-n", text: "–" });
      let sub = this.el("div", { class: "zfc-count-sub" });
      this.countNodes[kind] = { number, sub };
      return this.el("div", { class: "zfc-count", "data-kind": kind }, [number, this.el("div", { class: "zfc-count-label", text: this.t(label) }), sub]);
    };
    this.countsBox = this.el("div", { class: "zfc-counts" }, [
      tile("due", "countDue"), tile("learning", "countLearning"), tile("new", "countNew"),
      tile("incomplete", "countIncomplete"), tile("total", "countTotal")
    ]);
    this.startButton = this.el("button", { class: "zfc-primary", type: "button", "data-action": "start" });
    this.homeStatus = this.el("div", { class: "zfc-status", role: "status" });
    this.browseButton = this.el("button", { class: "zfc-secondary", type: "button", "data-action": "browse", text: this.t("browse") });
    this.listButton = this.el("button", { class: "zfc-secondary", type: "button", "data-action": "list", text: this.t("seeCards") });
    this.incompleteButton = this.el("button", { class: "zfc-secondary", type: "button", "data-action": "incomplete" });

    this.libraryButton = this.menuButton("library", () => this.libraryChoices(), value => this.setLibrary(value));
    this.collectionButton = this.menuButton("collection", () => this.collectionChoices(), value => this.setCollection(value));
    this.tagButton = this.menuButton("tag", () => this.tagChoices(), value => this.setTag(value));
    this.directionButtons = FlashcardsDeck.DIRECTIONS.map(direction => this.el("button", {
      class: "zfc-segment", type: "button", "data-direction": direction,
      text: this.t(direction === "front" ? "directionFront" : "directionBack")
    }));
    this.dailyInput = this.el("input", { class: "zfc-number", type: "text", inputmode: "numeric", maxlength: "3", "aria-label": this.t("dailyNew") });
    // A line of the settings: its label and its control.
    let row = (label, control, name) => this.el("div", { class: "zfc-setting", "data-setting": name }, [
      this.el("span", { class: "zfc-setting-label", text: this.t(label) }), control
    ]);
    this.libraryRow = row("library", this.libraryButton, "library");
    this.settings = this.el("div", { class: "zfc-settings" }, [
      this.libraryRow, row("collection", this.collectionButton, "collection"), row("tag", this.tagButton, "tag"),
      row("direction", this.el("div", { class: "zfc-segments", role: "radiogroup" }, this.directionButtons), "direction"),
      row("dailyNew", this.dailyInput, "dailyNew")
    ]);
    this.emptyTitle = this.el("div", { class: "zfc-empty-title" });
    this.emptyText = this.el("div", { class: "zfc-empty-text" });
    this.emptyBox = this.el("div", { class: "zfc-empty" }, [this.emptyTitle, this.emptyText]);

    this.startButton.addEventListener("click", () => this.startReview());
    this.browseButton.addEventListener("click", () => this.startBrowse());
    this.listButton.addEventListener("click", () => this.showList());
    this.incompleteButton.addEventListener("click", () => this.showList("incomplete"));
    for (let button of this.directionButtons) button.addEventListener("click", () => this.setDirection(button.getAttribute("data-direction")));
    // The number typed is taken when the field is left, or on Enter.
    let commit = () => {
      this.setDailyNew(this.dailyInput.value);
      // What was typed, as it was understood.
      this.dailyInput.value = String(this.dailyNew);
    };
    this.dailyInput.addEventListener("change", commit);
    this.dailyInput.addEventListener("keydown", event => {
      if (event.key !== "Enter") return;
      // Enter ends here: nothing further up is to act on it.
      event.stopPropagation();
      commit();
    });
    return this.homeScreen = this.el("div", { class: "zfc-screen zfc-home" }, [
      this.el("div", { class: "zfc-home-inner" }, [
        this.homeTitle, this.countsBox,
        this.el("div", { class: "zfc-actions" }, [this.startButton, this.browseButton, this.listButton, this.incompleteButton]),
        this.homeStatus, this.emptyBox, this.settings
      ])
    ]);
  }

  // The review screen, for a session and for a browse alike: a bar with the
  // progress, the card, and under it the button that turns it, the four
  // answers, or the arrows of a browse.
  buildReview() {
    this.quitButton = this.el("button", { class: "zfc-plain", type: "button", "data-action": "quit", text: this.t("quit") });
    this.progressText = this.el("span", { class: "zfc-progress-text", role: "status" });
    this.progressFill = this.el("div", { class: "zfc-progress-fill" });
    this.undoButton = this.el("button", {
      class: "zfc-plain", type: "button", "data-action": "undo", text: this.t("undo"),
      title: `${this.t("undo")} (${Zotero.isMac ? "⌘Z" : "Ctrl+Z"})`
    });
    this.question = this.el("div", { class: "zfc-question" });
    this.answerText = this.el("div", { class: "zfc-answer-text" });
    this.sourceLine = this.el("div", { class: "zfc-source" });
    this.extraText = this.el("div", { class: "zfc-extra" });
    this.answerBox = this.el("div", { class: "zfc-answer" }, [this.answerText, this.sourceLine, this.extraText]);
    this.card = this.el("div", { class: "zfc-card", tabindex: "0" }, [this.question, this.answerBox]);
    this.revealButton = this.el("button", { class: "zfc-primary zfc-reveal", type: "button", "data-action": "reveal" }, [
      this.el("span", { text: this.t("reveal") }), this.el("kbd", { text: this.t("revealKey") })
    ]);
    this.answerButtons = {};
    // One button for each answer: its label, the delay it would give, its key.
    this.answersBox = this.el("div", { class: "zfc-answers" }, FlashcardsScheduler.ANSWERS.map((answer, index) => {
      let delay = this.el("span", { class: "zfc-delay" });
      let button = this.el("button", { class: "zfc-answer-button", type: "button", "data-answer": answer }, [
        this.el("span", { class: "zfc-answer-label", text: this.t(answer) }), delay, this.el("kbd", { text: String(index + 1) })
      ]);
      button.addEventListener("click", () => this.answer(answer));
      this.answerButtons[answer] = { button, delay };
      return button;
    }));
    this.previousButton = this.el("button", { class: "zfc-secondary", type: "button", "data-action": "previous", text: "← " + this.t("previous") });
    this.nextButton = this.el("button", { class: "zfc-secondary", type: "button", "data-action": "next", text: this.t("next") + " →" });
    this.browseNav = this.el("div", { class: "zfc-browse-nav" }, [this.previousButton, this.nextButton]);
    this.showButton = this.el("button", { class: "zfc-plain zfc-show", type: "button", "data-action": "show", text: this.t("showInLibrary") });

    this.quitButton.addEventListener("click", () => this.leave());
    this.undoButton.addEventListener("click", () => this.undo());
    this.revealButton.addEventListener("click", () => this.reveal());
    this.previousButton.addEventListener("click", () => this.step(-1));
    this.nextButton.addEventListener("click", () => this.step(1));
    this.showButton.addEventListener("click", () => this.showInLibrary(this.currentCard()));
    // A click on the card turns it, unless text is being selected in it.
    this.card.addEventListener("click", () => {
      if (!this.revealed && !String(this.window.getSelection?.() || "")) this.reveal();
    });
    return this.reviewScreen = this.el("div", { class: "zfc-screen zfc-review" }, [
      this.el("div", { class: "zfc-review-bar" }, [
        this.quitButton,
        this.el("div", { class: "zfc-progress" }, [this.progressText, this.el("div", { class: "zfc-progress-track" }, [this.progressFill])]),
        this.undoButton
      ]),
      this.card,
      this.el("div", { class: "zfc-review-foot" }, [this.revealButton, this.answersBox, this.browseNav, this.showButton])
    ]);
  }

  // The summary at the end of a session: how many cards were reviewed, how
  // many times each answer was given, and what comes next.
  buildDone() {
    this.doneCards = this.el("div", { class: "zfc-done-cards" });
    this.tallyNodes = {};
    this.tallyBox = this.el("div", { class: "zfc-tally" }, FlashcardsScheduler.ANSWERS.map(answer => {
      let number = this.el("span", { class: "zfc-tally-n" });
      this.tallyNodes[answer] = number;
      return this.el("div", { class: "zfc-tally-item", "data-answer": answer }, [number, this.el("span", { text: this.t(answer) })]);
    }));
    this.doneNext = this.el("div", { class: "zfc-status" });
    this.backButton = this.el("button", { class: "zfc-primary", type: "button", "data-action": "home", text: this.t("backHome") });
    this.backButton.addEventListener("click", () => this.showHome());
    return this.doneScreen = this.el("div", { class: "zfc-screen zfc-done" }, [
      this.el("div", { class: "zfc-home-inner" }, [
        this.el("h1", { class: "zfc-title", text: this.t("doneTitle") }), this.doneCards, this.tallyBox, this.doneNext, this.backButton
      ])
    ]);
  }

  // The list of cards: a search field, the filters by state, the rows on the
  // left and, on the right, the card chosen in full.
  buildList() {
    this.input = this.el("input", {
      class: "zfc-query", type: "text", placeholder: this.t("searchPlaceholder"), "aria-label": this.t("searchPlaceholder"),
      spellcheck: "false", autocomplete: "off"
    });
    this.filterButtons = ["all", ...Flashcards.STATUSES].map(kind => this.el("button", {
      class: "zfc-chip", type: "button", "data-filter": kind, text: this.t("filter" + kind[0].toUpperCase() + kind.slice(1))
    }));
    this.listCount = this.el("span", { class: "zfc-list-count", role: "status" });
    // The spacer is given the height of all the rows together, so that the
    // scroll bar is true while only the rows in view exist.
    this.spacer = this.el("div", { class: "zfc-spacer" });
    this.rowsBox = this.el("div", { class: "zfc-rows", tabindex: "0", role: "listbox", "aria-label": this.t("listLabel") }, [this.spacer]);
    this.listEmpty = this.el("div", { class: "zfc-list-empty", text: this.t("listEmpty") });
    this.detail = this.el("div", { class: "zfc-detail" });

    this.input.addEventListener("input", () => this.setQuery(this.input.value));
    for (let button of this.filterButtons) button.addEventListener("click", () => this.setFilter(button.getAttribute("data-filter")));
    this.rowsBox.addEventListener("scroll", () => this.scheduleRows(), { passive: true });
    // A row is chosen as the button goes down; a double click leads to its
    // entry in the library.
    this.rowsBox.addEventListener("mousedown", event => {
      let row = event.target?.closest?.(".zfc-row");
      if (row) this.select(row._id);
    });
    this.rowsBox.addEventListener("dblclick", event => {
      let row = event.target?.closest?.(".zfc-row");
      if (row) this.showInLibrary(this.store?.cards.get(row._id));
    });
    return this.listScreen = this.el("div", { class: "zfc-screen zfc-list" }, [
      this.el("div", { class: "zfc-list-bar" }, [this.input, this.el("div", { class: "zfc-chips" }, this.filterButtons), this.listCount]),
      this.el("div", { class: "zfc-list-body" }, [this.el("div", { class: "zfc-rows-pane" }, [this.rowsBox, this.listEmpty]), this.detail])
    ]);
  }

  // ---- Screens --------------------------------------------------------------------

  // Put a screen in view: "home", "review", "done" or "list". The stylesheet
  // does the showing, from the data-screen attribute of the root.
  show(screen) {
    this.screen = screen;
    if (!this.root) return;
    this.root.setAttribute("data-screen", screen);
    for (let button of [this.navHome, this.navList]) {
      button.toggleAttribute("data-current", button.getAttribute("data-screen") === screen);
    }
  }

  // Put the keyboard where the screen in view takes it.
  // Also what Zotero calls, through the hooks, when the tab is selected.
  focus() {
    if (!this.tab || !this.root) return;
    let target = this.screen === "review" ? this.card
      : this.screen === "list" ? this.input
        : this.screen === "done" ? this.backButton
          : this.startButton.disabled ? this.root : this.startButton;
    target.focus({ preventScroll: true });
  }

  // Back to the home screen: the session or the browse under way is dropped,
  // and its answers can no longer be taken back.
  showHome() {
    this.session = null;
    this.browse = null;
    this.show("home");
    this.renderHome();
    this.focus();
  }

  // Give an element its text, only when it changes: a status that says the
  // same thing is not read out again, nor the page laid out again.
  text(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  // Show or hide the notice about the record's file: a file that could not be
  // read when the plugin started, or answers that could not be written. The
  // trouble is the record's, and so shared by all the windows; so is the fact
  // that its notice was closed.
  // The trouble with the file found comes first, then the write that failed;
  // one whose notice was closed is passed over. Three things can have happened
  // to the file found: it was put aside under a name the notice gives; it
  // could not be read at all; or it could not be put aside. In the last two
  // the record is read-only, and the notice cannot be closed: it is the only
  // sign that the answers given now will not be kept.
  renderNotice() {
    let record = this.record, told = Flashcards.shared.told, text = "";
    let problem = record?.problem, failure = record?.failure;
    // Which of the two the notice is about, for dismissNotice().
    this.noticeFor = null;
    if (problem && !told.has(problem)) {
      this.noticeFor = "problem";
      let { kind, kept, error } = problem;
      // Why the file could not be read, or could not be put aside.
      let why = { error: String(error?.message || error) };
      if (kind === "unreadable") text = this.t("stateUnreadable", why);
      else if (kept) text = this.t(kind === "newer" ? "stateNewer" : "stateCorrupt", { file: PathUtils.filename(kept) });
      else text = this.t(kind === "newer" ? "stateNewerStuck" : "stateCorruptStuck", why);
    }
    else if (failure && !told.has(failure)) {
      this.noticeFor = "failure";
      text = this.t("saveFailed", { error: String(failure?.message || failure) });
    }
    this.text(this.noticeText, text);
    this.notice.hidden = !text;
    this.noticeDismiss.hidden = !!record?.readOnly;
  }

  // The user has been told: the trouble the notice was about is not brought
  // up again. It stays in the record: answers that could not be written are
  // still unsaved, still tried again at the next answer and when Zotero quits,
  // and a write that fails again brings a notice of its own. The notice of a
  // read-only record has no button for this, and is never closed.
  dismissNotice() {
    let trouble = this.noticeFor && this.record?.[this.noticeFor];
    if (trouble && !this.record.readOnly) Flashcards.shared.told.add(trouble);
    this.renderNotice();
    this.focus();
  }

  // A day number in words: today (or earlier), tomorrow, or a date, with its
  // year when it is not this one.
  formatDay(day) {
    let today = this.today();
    if (day <= today) return this.t("today");
    if (day === today + 1) return this.t("tomorrow");
    let date = FlashcardsScheduler.dateOf(day);
    let options = { day: "numeric", month: "long" };
    if (date.getFullYear() !== FlashcardsScheduler.dateOf(today).getFullYear()) options.year = "numeric";
    try { return new Intl.DateTimeFormat(Zotero.locale, options).format(date); }
    catch { return new Intl.DateTimeFormat(undefined, options).format(date); }
  }

  // A delay in days, as short as it can be said.
  // Days up to a month, then months, then years, to one decimal.
  formatDelay(days) {
    if (!days) return this.t("delaySoon");
    // A number to one decimal, written as Zotero's language writes numbers.
    let number = value => {
      value = Math.round(value * 10) / 10;
      try { return new Intl.NumberFormat(Zotero.locale, { maximumFractionDigits: 1 }).format(value); }
      catch { return String(value); }
    };
    if (days < 31) return this.t("delayDays", { n: days });
    if (days < 365) return this.t("delayMonths", { n: number(days / 30.44) });
    // "1 an", "1,5 an", "2 ans": French counts as one below two.
    let years = Math.round(days / 365.25 * 10) / 10;
    return this.t(years < 2 ? "delayYearsOne" : "delayYears", { n: number(years) });
  }

  // What a review would bring next, in words.
  upcomingText() {
    let next = this.upcoming();
    if (!next) return "";
    return next.day === this.today() + 1
      ? this.t("nextTomorrow", { n: next.count })
      : this.t("nextLater", { n: next.count, date: this.formatDay(next.day) });
  }

  // Draw the home screen from what is known now: the choices made, the
  // counts, what a session would hold. While the cards or the record are
  // still being read, or when they could not be, the counts show a dash and
  // nothing can be started.
  // Called whenever any of it may have changed, even with another screen in
  // view.
  renderHome() {
    if (!this.tab || !this.root) return;
    this.renderNotice();
    let libraries = this.libraries();
    let library = libraries.find(one => one.libraryID === this.libraryID);
    this.text(this.libraryButton, library?.name || "");
    this.libraryRow.hidden = libraries.length < 2;
    let collection = this.collectionScope() ? Zotero.Collections.get(this.collectionID) : null;
    this.text(this.collectionButton, collection ? collection.name : this.t("allCollections"));
    this.text(this.tagButton, this.tag || this.t("allTags"));
    for (let button of this.directionButtons) {
      let chosen = button.getAttribute("data-direction") === this.direction;
      button.toggleAttribute("data-current", chosen);
      button.setAttribute("aria-pressed", String(chosen));
    }
    // A number being typed is not replaced under the user's fingers.
    if (this.doc.activeElement !== this.dailyInput) this.dailyInput.value = String(this.dailyNew);
    this.homeScreen.toggleAttribute("data-loading", !this.ready);
    if (!this.ready) {
      for (let node of Object.values(this.countNodes)) {
        this.text(node.number, "–");
        this.text(node.sub, "");
      }
      this.startButton.disabled = this.browseButton.disabled = this.listButton.disabled = true;
      this.text(this.startButton, this.t("start"));
      this.incompleteButton.hidden = true;
      // Still reading, or the reading failed: then the reason is given.
      this.text(this.homeStatus, this.failed ? this.t("loadFailed", { error: String(this.failed?.message || this.failed) }) : this.t("loading"));
      this.emptyBox.hidden = true;
      return;
    }
    let counts = this.counts(), session = this.composed();
    // How many new cards a session started now would hold; the other new
    // cards wait for another day.
    let fresh = session.filter(card => !this.stateOf(card.ref)).length;
    this.text(this.countNodes.due.number, String(counts.due));
    this.text(this.countNodes.learning.number, String(counts.learning));
    this.text(this.countNodes.new.number, String(counts.new));
    this.text(this.countNodes.new.sub, counts.new ? this.t("newToday", { n: fresh }) : "");
    this.text(this.countNodes.incomplete.number, String(counts.incomplete));
    this.text(this.countNodes.total.number, String(counts.total));
    let complete = counts.total - counts.incomplete;
    this.startButton.disabled = !session.length;
    this.text(this.startButton, session.length ? this.t("startCount", { n: session.length }) : this.t("start"));
    this.browseButton.disabled = !complete;
    this.listButton.disabled = !counts.total;
    this.incompleteButton.hidden = !counts.incomplete;
    this.text(this.incompleteButton, this.t("incompleteLink", { n: counts.incomplete }));
    // The line under the buttons: nothing to do now, when cards next come
    // due, how many new ones wait.
    let status = [];
    if (complete && !session.length) status.push(this.t("nothingDue"));
    if (complete) {
      let next = this.upcomingText();
      if (next) status.push(next);
      let waiting = counts.new - fresh;
      if (waiting > 0) status.push(this.t("moreNew", { n: waiting }));
    }
    this.text(this.homeStatus, status.join(" "));
    // No card at all: say why, differently when a collection or a tag hides
    // the entries the library has.
    let none = !counts.total;
    this.emptyBox.hidden = !none;
    if (none) {
      let filtered = !!(this.collectionID || this.tag) && this.store.cards.size > 0;
      this.text(this.emptyTitle, this.t("emptyTitle"));
      this.text(this.emptyText, this.t(filtered ? "emptyFiltered" : "emptyText"));
    }
  }

  // ---- Reviewing ------------------------------------------------------------------

  // Start a session with the cards being learned, those due, and the new
  // ones of the day. Each answer goes to the record at once; a write that
  // fails is logged, and the notice says so until a later write succeeds.
  startReview() {
    if (!this.ready) return;
    let cards = this.composed();
    if (!cards.length) return;
    let side = this.side, record = this.record;
    this.browse = null;
    this.session = new FlashcardsDeck.Session(cards, {
      states: ref => record.get(ref, side),
      save: (ref, state) => {
        record.set(ref, side, state).then(() => {
          if (record.failure) {
            Zotero.logError(record.failure);
            // A write that fails is said each time: also when the notice of
            // the failure before it was closed, and the error is the same.
            Flashcards.shared.told.delete(record.failure);
          }
          // The notice follows the record: it comes with a write that failed
          // and goes with the next one that succeeds.
          if (this.tab) this.renderNotice();
        });
      },
      // The day is asked at each answer: in a session that goes on past four
      // in the morning, what is answered then belongs to the new day.
      today: () => this.today()
    });
    this.revealed = false;
    this.show("review");
    this.renderReview();
    this.focus();
  }

  // Flip through the cards let through, in alphabetical order: nothing is recorded.
  startBrowse() {
    if (!this.ready) return;
    let cards = this.visible.filter(card => card.complete);
    if (!cards.length) return;
    this.session = null;
    this.browse = { cards, index: 0 };
    this.revealed = false;
    this.show("review");
    this.renderReview();
    this.focus();
  }

  // The card in view on the review screen, in a session or in a browse; null
  // when there is none.
  currentCard() {
    return this.browse ? this.browse.cards[this.browse.index] || null : this.session?.current || null;
  }

  // Paragraphs and line breaks of a text, as nodes.
  // The text goes in as text: nothing of an entry is ever read as markup.
  fill(node, text) {
    node.replaceChildren(...String(text || "").split(/\n{2,}/).filter(Boolean).map(paragraph => {
      let lines = paragraph.split("\n"), p = this.el("p");
      lines.forEach((line, index) => {
        if (index) p.append(this.el("br"));
        p.append(line);
      });
      return p;
    }));
  }

  // The line that says where a word comes from: who, in what, when.
  fillSource(node, card) {
    node.replaceChildren();
    let parts = [card.author, card.work, card.year].filter(Boolean);
    parts.forEach((part, index) => {
      if (index) node.append(", ");
      node.append(part === card.work ? this.el("cite", { text: part }) : part);
    });
    node.hidden = !parts.length;
  }

  // Draw the review screen for the card in view: its question, its answer
  // once turned, and what can be done with it. In a session, the progress and
  // the delay each answer would give; in a browse, the place among the cards.
  renderReview() {
    let card = this.currentCard();
    if (!card) return;
    let browsing = !!this.browse;
    let faces = FlashcardsDeck.faces(card, this.direction);
    this.reviewScreen.setAttribute("data-mode", browsing ? "browse" : "review");
    this.reviewScreen.toggleAttribute("data-revealed", this.revealed);
    this.card.setAttribute("data-ref", card.ref);
    this.card.setAttribute("data-direction", this.direction);
    // A long question is set as a text to read, not as a headword.
    this.card.toggleAttribute("data-long", faces.question.length > 90);
    this.fill(this.question, faces.question);
    this.fill(this.answerText, faces.answer);
    this.answerText.toggleAttribute("data-word", this.direction === "back");
    this.fillSource(this.sourceLine, card);
    this.fill(this.extraText, card.extra);
    this.extraText.hidden = !card.extra;
    this.answerBox.hidden = !this.revealed;
    this.revealButton.hidden = this.revealed;
    this.answersBox.hidden = browsing || !this.revealed;
    this.browseNav.hidden = !browsing;
    this.showButton.hidden = !this.revealed;
    this.undoButton.hidden = browsing;
    if (browsing) {
      let { index, cards } = this.browse;
      this.text(this.progressText, `${this.t("progress", { done: index + 1, total: cards.length })} · ${this.t("browsing")}`);
      this.progressFill.style.width = `${Math.round(((index + 1) / cards.length) * 100)}%`;
      this.previousButton.disabled = index === 0;
      this.nextButton.disabled = index >= cards.length - 1;
      return;
    }
    let session = this.session;
    this.text(this.progressText, this.t("progress", { done: session.finished, total: session.total }));
    this.progressFill.style.width = `${session.total ? Math.round((session.finished / session.total) * 100) : 0}%`;
    this.undoButton.disabled = !session.canUndo;
    let preview = session.preview();
    for (let [answer, { delay }] of Object.entries(this.answerButtons)) this.text(delay, this.formatDelay(preview[answer]));
  }

  // Turn the card in view.
  reveal() {
    if (this.screen !== "review" || this.revealed || !this.currentCard()) return;
    this.revealed = true;
    this.renderReview();
    this.focus();
  }

  // Answer the card in hand, which must be turned, and go on to the next one,
  // or to the summary after the last.
  answer(answer) {
    if (this.screen !== "review" || this.browse || !this.session || !this.revealed) return;
    this.session.answer(answer);
    this.revealed = false;
    if (this.session.done) this.finish();
    else {
      this.renderReview();
      this.focus();
    }
  }

  // Take back the last answer of the session, from the review screen or from
  // the summary, and show its card again, unturned.
  undo() {
    if (!this.session || this.browse || !this.session.canUndo) return;
    if (this.screen !== "review" && this.screen !== "done") return;
    this.session.undo();
    this.revealed = false;
    this.show("review");
    this.renderReview();
    this.focus();
  }

  // Another card of a free browse.
  step(delta) {
    if (this.screen !== "review" || !this.browse) return;
    let index = this.browse.index + delta;
    if (index < 0 || index >= this.browse.cards.length) return;
    this.browse.index = index;
    this.revealed = false;
    this.renderReview();
    this.focus();
  }

  // The session is over: show the summary. The session is kept, so that its
  // last answer can still be taken back from there.
  finish() {
    let session = this.session;
    this.show("done");
    this.text(this.doneCards, this.t("doneCards", { n: session.finished }));
    for (let answer of FlashcardsScheduler.ANSWERS) this.text(this.tallyNodes[answer], String(session.tally[answer]));
    this.text(this.doneNext, this.upcomingText());
    this.focus();
  }

  // Out of a session before its end: what was answered stays answered.
  leave() {
    this.showHome();
  }

  // Show the entry of a card in Zotero's library: the library tab, which
  // Zotero names "zotero-pane", is brought forward, and the item selected in
  // it. This tab stays open behind, with its session. A failure is logged.
  async showInLibrary(card) {
    if (!card) return;
    try {
      this.window.Zotero_Tabs.select("zotero-pane");
      await this.window.ZoteroPane.selectItems([card.id]);
    }
    catch (error) {
      Zotero.logError(error);
    }
  }

  // ---- The list of cards ----------------------------------------------------------

  // What a card is for the list: "incomplete", or what the scheduler says of
  // it today.
  statusOf(card) {
    return card.complete ? FlashcardsScheduler.status(this.stateOf(card.ref), this.today()) : "incomplete";
  }

  // Show the list of cards, filtered by a state when one is given. The session
  // or the browse under way is dropped.
  showList(filter = null) {
    if (!this.ready) return;
    this.session = null;
    this.browse = null;
    if (filter) this.filter = filter;
    this.show("list");
    this.renderList();
    this.focus();
  }

  // The search typed, and below the state chosen: the list is worked out
  // again and shown from its top.
  setQuery(text) {
    this.queryText = String(text ?? "");
    if (this.input.value !== this.queryText) this.input.value = this.queryText;
    this.rowsBox.scrollTop = 0;
    this.renderList();
  }

  setFilter(kind) {
    this.filter = ["all", ...Flashcards.STATUSES].includes(kind) ? kind : "all";
    this.rowsBox.scrollTop = 0;
    this.renderList();
  }

  // Work out which cards the list holds, by the state chosen and then by the
  // search, and draw it: the count, the rows in view, the card chosen.
  renderList() {
    if (!this.tab || !this.ready) return;
    let query = this.queryText.trim();
    this.results = this.visible.filter(card =>
      (this.filter === "all" || this.statusOf(card) === this.filter) && (!query || FlashcardsDeck.matches(card, query)));
    for (let button of this.filterButtons) {
      let chosen = button.getAttribute("data-filter") === this.filter;
      button.toggleAttribute("data-current", chosen);
      button.setAttribute("aria-pressed", String(chosen));
    }
    let shown = this.results.length, all = this.visible.length;
    this.text(this.listCount, shown === all ? this.t("listCount", { n: all }) : this.t("listCountFiltered", { m: shown, n: all }));
    this.listEmpty.hidden = shown > 0;
    if (this.selectedID != null && !this.results.some(card => card.id === this.selectedID)) this.selectedID = null;
    this.spacer.style.height = `${shown * Flashcards.ROW_HEIGHT}px`;
    // Rows are drawn afresh: what they show may have changed.
    for (let row of this.rows.values()) row.remove();
    this.rows.clear();
    this.renderRows();
    this.renderDetail();
  }

  // Draw the rows at the next frame, once for all the scrolling and resizing
  // that comes before it.
  scheduleRows() {
    if (this.frame || !this.tab) return;
    this.frame = this.window.requestAnimationFrame(() => {
      this.frame = 0;
      if (this.tab && this.screen === "list") this.renderRows();
    });
  }

  // Only the rows in view, and a few around, are in the page.
  // Each row is placed by its rank in the results; a row that has left the
  // view is taken out, one that enters it is made.
  renderRows() {
    let height = Flashcards.ROW_HEIGHT, box = this.rowsBox;
    let first = Math.max(0, Math.floor(box.scrollTop / height) - 6);
    let last = Math.min(this.results.length, Math.ceil((box.scrollTop + (box.clientHeight || 600)) / height) + 6);
    let wanted = new Set();
    for (let index = first; index < last; index++) {
      let card = this.results[index];
      wanted.add(card.id);
      let row = this.rows.get(card.id);
      if (!row) {
        row = this.createRow(card);
        this.rows.set(card.id, row);
        box.append(row);
      }
      row.style.top = `${index * height}px`;
      row.toggleAttribute("data-selected", card.id === this.selectedID);
      row.setAttribute("aria-selected", String(card.id === this.selectedID));
    }
    for (let [id, row] of this.rows) {
      if (wanted.has(id)) continue;
      row.remove();
      this.rows.delete(id);
    }
  }

  // A row of the list: the word, the start of the definition, the state, and
  // the day the card comes back.
  createRow(card) {
    let status = this.statusOf(card), state = card.complete ? this.stateOf(card.ref) : null;
    let when = state && status !== "learning" ? this.formatDay(state.due) : "";
    let row = this.el("div", { class: "zfc-row", role: "option", "data-status": status }, [
      this.el("span", { class: "zfc-row-front", text: card.front }),
      this.el("span", { class: "zfc-row-back", text: card.back.replace(/\s+/g, " ") }),
      this.el("span", { class: "zfc-row-status", text: this.t("status" + status[0].toUpperCase() + status.slice(1)) }),
      this.el("span", { class: "zfc-row-when", text: when })
    ]);
    row._id = card.id;
    return row;
  }

  // Choose a card of the list, by the id of its item. reveal: scroll just
  // enough for its row to be in view.
  select(id, { reveal = false } = {}) {
    this.selectedID = id;
    if (reveal && id != null) {
      let index = this.results.findIndex(card => card.id === id), height = Flashcards.ROW_HEIGHT, box = this.rowsBox;
      if (index >= 0) {
        if (index * height < box.scrollTop) box.scrollTop = index * height;
        else if ((index + 1) * height > box.scrollTop + box.clientHeight) box.scrollTop = (index + 1) * height - box.clientHeight;
      }
    }
    this.renderRows();
    this.renderDetail();
  }

  // Another row, up or down, from the keyboard.
  move(delta) {
    if (!this.results.length) return;
    let index = this.results.findIndex(card => card.id === this.selectedID);
    index = index < 0 ? (delta > 0 ? 0 : this.results.length - 1) : Math.max(0, Math.min(this.results.length - 1, index + delta));
    this.select(this.results[index].id, { reveal: true });
  }

  // The card chosen in the list, whole.
  renderDetail() {
    let card = this.selectedID != null ? this.store?.cards.get(this.selectedID) : null;
    this.detail.replaceChildren();
    this.detail.toggleAttribute("data-empty", !card);
    if (!card) {
      this.detail.append(this.el("div", { class: "zfc-detail-pick", text: this.results.length ? this.t("listPick") : "" }));
      return;
    }
    let back = this.el("div", { class: "zfc-answer-text" }), source = this.el("div", { class: "zfc-source" }), extra = this.el("div", { class: "zfc-extra" });
    this.fill(back, card.back);
    this.fillSource(source, card);
    this.fill(extra, card.extra);
    extra.hidden = !card.extra;
    let show = this.el("button", { class: "zfc-secondary", type: "button", "data-action": "show", text: this.t("showInLibrary") });
    show.addEventListener("click", () => this.showInLibrary(card));
    let nodes = [this.el("div", { class: "zfc-detail-front", text: card.front })];
    if (card.complete) nodes.push(back);
    else nodes.push(this.el("div", { class: "zfc-detail-hint", text: this.t("incompleteHint") }));
    nodes.push(source, extra, show);
    this.detail.append(...nodes);
  }

  // ---- Keyboard -------------------------------------------------------------------

  // Every key pressed in the tab, before the element that has the keyboard
  // gets it. What a key does depends on the screen in view. A key that is used
  // goes no further, so that Zotero's own shortcuts do not act on it as well.
  onKey(event) {
    if (event.isComposing || event.defaultPrevented) return;
    let key = event.key, typing = !!event.target?.matches?.("input, textarea");
    // The key that shortcuts are made with: Command on a Mac, Control elsewhere.
    let accel = Zotero.isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    // A key that is used: neither its usual effect nor anything further on.
    let consume = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (accel && !event.altKey && !event.shiftKey && key.toLowerCase() === "z" && !typing) {
      if ((this.screen === "review" || this.screen === "done") && this.session?.canUndo && !this.browse) {
        consume();
        this.undo();
      }
      return;
    }
    // Any other shortcut is Zotero's or the system's.
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (this.screen === "review") {
      // The digits by where they are on the keyboard: some layouts need Shift for them.
      let digit = /^(?:Digit|Numpad)([1-4])$/.exec(event.code || "")?.[1] || (/^[1-4]$/.test(key) ? key : null);
      if (key === " " || key === "Enter") {
        // A button reached with Tab keeps its own Space and Enter.
        if (event.target?.matches?.("button")) return;
        consume();
        if (!this.revealed) this.reveal();
        else if (this.browse) this.step(1);
      }
      else if (key === "Escape") {
        consume();
        this.leave();
      }
      else if (digit && this.revealed && !this.browse) {
        consume();
        this.answer(FlashcardsScheduler.ANSWERS[Number(digit) - 1]);
      }
      else if (this.browse && (key === "ArrowRight" || key === "ArrowLeft")) {
        consume();
        this.step(key === "ArrowRight" ? 1 : -1);
      }
      return;
    }
    if (this.screen === "done") {
      if (key === "Escape" || (key === "Enter" && event.target !== this.backButton)) {
        consume();
        this.showHome();
      }
      return;
    }
    if (this.screen === "list") {
      if (key === "Escape") {
        consume();
        if (this.queryText) this.setQuery("");
        else this.showHome();
      }
      else if (key === "ArrowDown" || key === "ArrowUp") {
        consume();
        this.move(key === "ArrowDown" ? 1 : -1);
      }
      else if (key === "Enter" && this.selectedID != null && !event.target?.matches?.("button")) {
        consume();
        this.showInLibrary(this.store?.cards.get(this.selectedID));
      }
      else if (!typing && key.length === 1 && key !== " " && !event.target?.matches?.("button")) {
        // Typing anywhere in the list goes to the search field.
        this.input.focus();
      }
      return;
    }
    // Home: Enter starts the review, wherever the keyboard is but on another button or in a field.
    if (key === "Enter" && !typing && !event.target?.matches?.("button") && !this.startButton.disabled) {
      consume();
      this.startReview();
    }
  }
};
