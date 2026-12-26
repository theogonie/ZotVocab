/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* One controller per Zotero main window: a "Review" tab that shows the
 * dictionary entries of a library as flashcards. The library is only read;
 * what each card has been through is kept in a file of the plugin's own. */
var Flashcards = class Flashcards {
  // Zotero_Tabs splits tab types on "-", so the type must not contain one.
  static TAB_TYPE = "flashcards";
  static ROW_HEIGHT = 34;
  static DAILY_NEW = { min: 0, max: 500, fallback: 20 };
  static STATUSES = ["due", "new", "learning", "known", "incomplete"];
  // The record of reviews, shared by the windows and read once.
  static shared = { state: null, loading: null };
  // The time it is, for the checks to move.
  static clock = null;

  static statePath() {
    return PathUtils.join(Zotero.DataDirectory.dir, "flashcards", "state.json");
  }

  // How the record's file is reached.
  static io() {
    // The folder is made once; were it to go away under a running Zotero, it is made again.
    let folder = null;
    let put = async (path, text) => {
      await (folder ??= IOUtils.makeDirectory(PathUtils.parent(path), { ignoreExisting: true, createAncestors: true }));
      // Written beside, then put in place: the file is never left half written.
      await IOUtils.writeUTF8(path, text, { tmpPath: path + ".tmp" });
    };
    return {
      async read(path) {
        try { return await IOUtils.readUTF8(path); }
        catch (error) {
          if (error?.name === "NotFoundError") return null;
          throw error;
        }
      },
      async write(path, text) {
        try { await put(path, text); }
        catch {
          folder = null;
          await put(path, text);
        }
      },
      move: (from, to) => IOUtils.move(from, to, { noOverwrite: true }),
      stamp() {
        let now = new Date(), two = value => String(value).padStart(2, "0");
        return `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
      }
    };
  }

  static loadState() {
    let shared = Flashcards.shared;
    shared.loading ??= (async () => {
      let state = new FlashcardsState(Flashcards.statePath(), Flashcards.io());
      await state.load();
      if (state.problem) Zotero.logError(new Error(`ZotVocab: the record of reviews could not be read (${state.problem.kind}); kept as ${state.problem.kept}`));
      shared.state = state;
      return state;
    })();
    return shared.loading;
  }

  // What this version of Zotero lacks of what the plugin needs, by name.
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

  constructor(window, rootURI, version) {
    this.window = window;
    this.doc = window.document;
    this.rootURI = rootURI;
    this.version = version;
    this.dead = false;
    this.chrome = [];
    this.tab = null;
    let language = String(Zotero.locale || "en").slice(0, 2).toLowerCase();
    this.strings = FlashcardsStrings[language] || FlashcardsStrings.en;
    try { this.collator = new Intl.Collator(Zotero.locale, { numeric: true, sensitivity: "base" }); }
    catch { this.collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }); }
  }

  getPref(name) {
    return Zotero.Prefs.get("flashcards." + name);
  }

  setPref(name, value) {
    Zotero.Prefs.set("flashcards." + name, value);
  }

  // A text of the interface. With a count n, the text for one is used when there is one.
  t(key, values = {}) {
    if (values.n === 1 && (this.strings[key + "One"] ?? FlashcardsStrings.en[key + "One"])) key += "One";
    let text = this.strings[key] ?? FlashcardsStrings.en[key] ?? key;
    return text.replace(/\{(\w+)\}/g, (match, name) => (name in values ? String(values[name]) : match));
  }

  el(tag, attributes = {}, children = []) {
    let node = this.doc.createElementNS("http://www.w3.org/1999/xhtml", tag);
    for (let [name, value] of Object.entries(attributes)) {
      if (name === "text") node.textContent = value;
      else node.setAttribute(name, value);
    }
    node.append(...children);
    return node;
  }

  xul(tag, attributes = {}) {
    let node = this.doc.createXULElement(tag);
    for (let [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
  }

  now() {
    return Flashcards.clock ? Flashcards.clock() : Date.now();
  }

  today() {
    return FlashcardsScheduler.today(this.now());
  }

  // ---- Main window integration -------------------------------------------

  init() {
    let doc = this.doc, tabs = this.window.Zotero_Tabs;
    let toolbar = doc.getElementById("zotero-tabs-toolbar");
    if (!tabs || !toolbar) throw new Error("ZotVocab: main window tabs unavailable");
    let type = Flashcards.TAB_TYPE;

    // A release-specific URL: Gecko keeps a stylesheet cached across updates.
    let style = this.el("link", { rel: "stylesheet", href: this.rootURI + "flashcards.css?v=" + encodeURIComponent(this.version) });
    doc.documentElement.append(style);
    this.chrome.push(style);

    let { letter, label } = this.shortcut();
    let keyset = this.keyset = this.xul("keyset", { id: "zfc-keyset" });
    // A <key> only fires with an oncommand attribute present.
    let key = this.xul("key", { id: "zfc-key-open", modifiers: "accel shift", key: letter, oncommand: "//" });
    key.addEventListener("command", () => this.open());
    keyset.append(key);
    (doc.getElementById("mainKeyset")?.parentNode || doc.documentElement).append(keyset);
    this.chrome.push(keyset);

    let button = this.button = this.xul("toolbarbutton", {
      id: "zfc-open", class: "zotero-tb-button", tabindex: "-1", image: "chrome://zotero/skin/16/universal/duplicate.svg",
      tooltiptext: `${this.t("openTooltip")} (${label})`, "aria-label": this.t("open")
    });
    button.addEventListener("command", () => this.open());
    toolbar.insertBefore(button, toolbar.firstChild);
    this.chrome.push(button);

    let popup = doc.getElementById("menu_ToolsPopup");
    if (popup) {
      let item = this.xul("menuitem", { id: "zfc-menu-open", label: this.t("open"), key: "zfc-key-open" });
      item.addEventListener("command", () => this.open());
      popup.insertBefore(item, popup.firstChild);
      this.chrome.push(item);
    }

    this.hooks = {
      refocus: async () => this.focus(),
      focusFirst: async () => this.focus(),
      // Without these, Zotero would fail on a tab type it does not know.
      restoreState: async () => ({ itemID: null }),
      getTitle: async () => this.t("tabTitle")
    };
    if (tabs.tabHooks) {
      for (let [name, hook] of Object.entries(this.hooks)) (tabs.tabHooks[name] ||= {})[type] = hook;
    }

    // Keep this tab out of Zotero's saved session: restoring a session that
    // names a tab type whose plugin is disabled or removed fails, and takes
    // the tabs after it down with it. The plugin reopens its own tab instead.
    let original = tabs.getState;
    let filtered = function () {
      return original.apply(this, arguments).filter(tab => tab.type !== type);
    };
    tabs.getState = filtered;
    this.statePatch = { original, filtered };

    this.tabObserverID = Zotero.Notifier.registerObserver({ notify: () => this.onTabEvent() }, ["tab"], "flashcardsTabs");
    this.scopeObserverID = Zotero.Notifier.registerObserver({ notify: () => this.onScopeEvent() }, ["collection", "group"], "flashcardsScope");
    this.prefObserver = Zotero.Prefs.registerObserver("flashcards.shortcutKey", () => this.onShortcutChange());
    // Zotero restores its own tabs; the plugin restores its own.
    if (this.getPref("tabOpen")) this.open({ select: !!this.getPref("tabActive") });
  }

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
        try { tabs.close(this.tab.id); }
        catch (error) {
          Zotero.logError(error);
          this.teardownTab();
        }
      }
    }
    this.dead = true;
    Zotero.Notifier.unregisterObserver(this.tabObserverID);
    Zotero.Notifier.unregisterObserver(this.scopeObserverID);
    if (this.prefObserver) Zotero.Prefs.unregisterObserver(this.prefObserver);
    this.prefObserver = null;
    if (windowClosing) return;
    if (tabs?.tabHooks) {
      for (let [name, hook] of Object.entries(this.hooks || {})) {
        if (tabs.tabHooks[name]?.[Flashcards.TAB_TYPE] === hook) delete tabs.tabHooks[name][Flashcards.TAB_TYPE];
      }
    }
    if (this.statePatch && tabs.getState === this.statePatch.filtered) tabs.getState = this.statePatch.original;
    for (let node of this.chrome) node.remove();
    this.chrome = [];
    this.doc.documentElement.removeAttribute("zfc-active");
  }

  shortcut() {
    let letter = String(this.getPref("shortcutKey") || "M").trim().slice(0, 1).toUpperCase() || "M";
    return { letter, label: Zotero.isMac ? "⇧⌘" + letter : "Ctrl+Shift+" + letter };
  }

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
  onTabEvent() {
    if (this.dead) return;
    let was = this.doc.documentElement.hasAttribute("zfc-active");
    this.syncActive();
    if (!this.tab) return;
    let active = this.doc.documentElement.hasAttribute("zfc-active");
    if (this.getPref("tabActive") !== active) this.setPref("tabActive", active);
    // Back on the tab: the day may have changed, and another window may have answered cards.
    if (active && !was && this.ready && this.screen === "home") this.renderHome();
  }

  // A collection or a group library was added, renamed or deleted: what can be
  // chosen has changed, and what was chosen may be gone.
  onScopeEvent() {
    if (this.dead || !this.tab || !this.ready) return;
    if (!this.libraries().some(library => library.libraryID === this.libraryID)) this.setLibrary(Zotero.Libraries.userLibraryID);
    else this.refresh();
  }

  // The context pane belongs to reader and note tabs; a stylesheet rule keyed
  // on this attribute keeps it away while this tab is the selected one.
  syncActive() {
    if (this.dead) return;
    let active = !!this.tab && this.window.Zotero_Tabs.selectedID === this.tab.id;
    this.doc.documentElement.toggleAttribute("zfc-active", active);
  }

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

  createTab(select) {
    let id = "zfc-tab-" + Zotero.Utilities.randomString(8);
    this.tab = { id, container: null };
    this.ready = false;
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
    this.setPref("tabOpen", true);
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

  libraries() {
    return Zotero.Libraries.getAll().filter(library => library.libraryType !== "feed");
  }

  get side() {
    return FlashcardsDeck.SIDE[this.direction];
  }

  get record() {
    return Flashcards.shared.state;
  }

  stateOf(ref) {
    return this.record?.get(ref, this.side) || null;
  }

  clampDaily(value) {
    let { min, max, fallback } = Flashcards.DAILY_NEW;
    value = Number(value);
    return Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : fallback;
  }

  // Read the entries of a library, and the record of reviews the first time.
  setLibrary(libraryID, { keepFilters = false } = {}) {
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
    this.session = null;
    this.browse = null;
    this.show("home");
    let store = this.store = new FlashcardsStore(libraryID, change => this.onStoreChange(change));
    this.loading = Promise.all([store.load(), Flashcards.loadState()]).then(() => {
      if (this.store !== store || !this.tab) return;
      this.ready = true;
      this.refilter();
      this.renderHome();
    }).catch(error => Zotero.logError(error));
    this.renderHome();
    return this.loading;
  }

  // The collection chosen and those inside it, or null for the whole library.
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
    try { inside = collection.getDescendents(false, "collection").map(child => child.id); }
    catch (error) { Zotero.logError(error); }
    return new Set([collection.id, ...inside]);
  }

  // The cards the collection and the tag chosen let through.
  refilter() {
    let scope = this.collectionScope(), tag = this.tag;
    this.visible = (this.store?.list() || []).filter(card =>
      (!scope || card.collections.some(id => scope.has(id))) && (!tag || card.tags.includes(tag)));
    this.visible.sort((a, b) => this.collator.compare(a.front, b.front) || a.id - b.id);
  }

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
  allowance() {
    return Math.max(0, this.dailyNew - (this.record?.introduced(this.libraryID, this.side, this.today()) || 0));
  }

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
  onStoreChange(change) {
    if (!this.tab || !this.ready) return;
    this.refilter();
    if (!change.reset) {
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

  build() {
    let root = this.root = this.el("div", { id: "zfc-root", "data-screen": "home", tabindex: "-1" });
    this.navHome = this.el("button", { class: "zfc-nav", type: "button", "data-screen": "home", text: this.t("navHome") });
    this.navList = this.el("button", { class: "zfc-nav", type: "button", "data-screen": "list", text: this.t("navList") });
    let bar = this.el("div", { class: "zfc-bar" }, [this.navHome, this.navList]);
    this.noticeText = this.el("span", { class: "zfc-notice-text" });
    let dismiss = this.el("button", { class: "zfc-plain", type: "button", text: this.t("dismiss") });
    this.notice = this.el("div", { class: "zfc-notice", role: "alert" }, [this.noticeText, dismiss]);
    this.notice.hidden = true;
    this.popups = this.xul("popupset");
    root.append(bar, this.notice, this.buildHome(), this.buildReview(), this.buildDone(), this.buildList());
    this.tab.container.append(root, this.popups);

    this.navHome.addEventListener("click", () => this.showHome());
    this.navList.addEventListener("click", () => this.showList());
    dismiss.addEventListener("click", () => this.dismissNotice());
    root.addEventListener("keydown", event => this.onKey(event), true);
    this.resizeObserver = new this.window.ResizeObserver(() => this.scheduleRows());
    this.resizeObserver.observe(this.rowsBox);
  }

  // A button that opens a menu of choices, filled each time it opens with
  // [value, label, chosen] entries; pick(value) is called with the choice.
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

  buildHome() {
    this.homeTitle = this.el("h1", { class: "zfc-title", text: this.t("homeTitle") });
    this.countNodes = {};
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
    let commit = () => {
      this.setDailyNew(this.dailyInput.value);
      // What was typed, as it was understood.
      this.dailyInput.value = String(this.dailyNew);
    };
    this.dailyInput.addEventListener("change", commit);
    this.dailyInput.addEventListener("keydown", event => {
      if (event.key !== "Enter") return;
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

  buildList() {
    this.input = this.el("input", {
      class: "zfc-query", type: "text", placeholder: this.t("searchPlaceholder"), "aria-label": this.t("searchPlaceholder"),
      spellcheck: "false", autocomplete: "off"
    });
    this.filterButtons = ["all", ...Flashcards.STATUSES].map(kind => this.el("button", {
      class: "zfc-chip", type: "button", "data-filter": kind, text: this.t("filter" + kind[0].toUpperCase() + kind.slice(1))
    }));
    this.listCount = this.el("span", { class: "zfc-list-count", role: "status" });
    this.spacer = this.el("div", { class: "zfc-spacer" });
    this.rowsBox = this.el("div", { class: "zfc-rows", tabindex: "0", role: "listbox", "aria-label": this.t("listLabel") }, [this.spacer]);
    this.listEmpty = this.el("div", { class: "zfc-list-empty", text: this.t("listEmpty") });
    this.detail = this.el("div", { class: "zfc-detail" });

    this.input.addEventListener("input", () => this.setQuery(this.input.value));
    for (let button of this.filterButtons) button.addEventListener("click", () => this.setFilter(button.getAttribute("data-filter")));
    this.rowsBox.addEventListener("scroll", () => this.scheduleRows(), { passive: true });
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

  show(screen) {
    this.screen = screen;
    if (!this.root) return;
    this.root.setAttribute("data-screen", screen);
    for (let button of [this.navHome, this.navList]) {
      button.toggleAttribute("data-current", button.getAttribute("data-screen") === screen);
    }
  }

  // Put the keyboard where the screen in view takes it.
  focus() {
    if (!this.tab || !this.root) return;
    let target = this.screen === "review" ? this.card
      : this.screen === "list" ? this.input
        : this.screen === "done" ? this.backButton
          : this.startButton.disabled ? this.root : this.startButton;
    target.focus({ preventScroll: true });
  }

  showHome() {
    this.session = null;
    this.browse = null;
    this.show("home");
    this.renderHome();
    this.focus();
  }

  text(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  renderNotice() {
    let record = this.record, text = "";
    if (record?.problem) {
      let { kind, kept } = record.problem;
      let file = kept ? PathUtils.filename(kept) : "";
      text = kind === "newer" ? this.t("stateNewer", { file }) : file ? this.t("stateCorrupt", { file }) : this.t("stateCorruptLost");
    }
    else if (record?.failure) text = this.t("saveFailed", { error: String(record.failure?.message || record.failure) });
    this.text(this.noticeText, text);
    this.notice.hidden = !text;
  }

  // The user has been told: the file's trouble is not brought up again.
  dismissNotice() {
    if (this.record) {
      this.record.problem = null;
      this.record.failure = null;
    }
    this.renderNotice();
    this.focus();
  }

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
  formatDelay(days) {
    if (!days) return this.t("delaySoon");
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
      this.text(this.homeStatus, this.t("loading"));
      this.emptyBox.hidden = true;
      return;
    }
    let counts = this.counts(), session = this.composed();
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
    let status = [];
    if (complete && !session.length) status.push(this.t("nothingDue"));
    if (complete) {
      let next = this.upcomingText();
      if (next) status.push(next);
      let waiting = counts.new - fresh;
      if (waiting > 0) status.push(this.t("moreNew", { n: waiting }));
    }
    this.text(this.homeStatus, status.join(" "));
    let none = !counts.total;
    this.emptyBox.hidden = !none;
    if (none) {
      let filtered = !!(this.collectionID || this.tag) && this.store.cards.size > 0;
      this.text(this.emptyTitle, this.t("emptyTitle"));
      this.text(this.emptyText, this.t(filtered ? "emptyFiltered" : "emptyText"));
    }
  }

  // ---- Reviewing ------------------------------------------------------------------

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
          if (!record.failure) return;
          Zotero.logError(record.failure);
          if (this.tab) this.renderNotice();
        });
      },
      today: this.today()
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

  currentCard() {
    return this.browse ? this.browse.cards[this.browse.index] || null : this.session?.current || null;
  }

  // Paragraphs and line breaks of a text, as nodes.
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

  renderReview() {
    let card = this.currentCard();
    if (!card) return;
    let browsing = !!this.browse;
    let faces = FlashcardsDeck.faces(card, this.direction);
    this.reviewScreen.setAttribute("data-mode", browsing ? "browse" : "review");
    this.reviewScreen.toggleAttribute("data-revealed", this.revealed);
    this.card.setAttribute("data-ref", card.ref);
    this.card.setAttribute("data-direction", this.direction);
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

  reveal() {
    if (this.screen !== "review" || this.revealed || !this.currentCard()) return;
    this.revealed = true;
    this.renderReview();
    this.focus();
  }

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

  statusOf(card) {
    return card.complete ? FlashcardsScheduler.status(this.stateOf(card.ref), this.today()) : "incomplete";
  }

  showList(filter = null) {
    if (!this.ready) return;
    this.session = null;
    this.browse = null;
    if (filter) this.filter = filter;
    this.show("list");
    this.renderList();
    this.focus();
  }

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

  scheduleRows() {
    if (this.frame || !this.tab) return;
    this.frame = this.window.requestAnimationFrame(() => {
      this.frame = 0;
      if (this.tab && this.screen === "list") this.renderRows();
    });
  }

  // Only the rows in view, and a few around, are in the page.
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

  onKey(event) {
    if (event.isComposing || event.defaultPrevented) return;
    let key = event.key, typing = !!event.target?.matches?.("input, textarea");
    let accel = Zotero.isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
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
