/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* The dictionary entries of one library as cards, read from Zotero's database
 * and kept current through its notifier. Nothing is ever written to the library.
 *
 * flashcards.js makes one store for the library chosen in a tab, and draws
 * the tab again whenever the store tells it of a change. deck.js makes a card
 * of the values read for each entry. This is the one file that reads the
 * library, and with flashcards.js the only one that knows about Zotero. */

// One library's entries. libraryID: the library read. onChange({ reset,
// changed, removed }) is called after each reading: reset is true when
// everything was read anew; otherwise changed lists the cards read again,
// whether or not they differ, and removed those that are no longer cards.
// The store listens to Zotero from the moment it is made, and reads nothing
// before load() is called.
var FlashcardsStore = class FlashcardsStore {
  // The type of item that makes a card, by the name Zotero gives it.
  static ITEM_TYPE = "dictionaryEntry";
  // The fields a card is made from, by the names Zotero gives them.
  static FIELDS = ["title", "abstractNote", "dictionaryTitle", "date", "extra"];

  constructor(libraryID, onChange) {
    this.libraryID = libraryID;
    this.onChange = onChange;
    // The cards, by the id of their item.
    this.cards = new Map();
    this.loaded = false;
    // dead: destroy() was called, and whatever is still under way must deliver
    // nothing.
    this.dead = false;
    // The items Zotero has announced a change to, waiting to be read again.
    this.pending = new Set();
    // The last reading asked for, which the next one waits for.
    this.queue = Promise.resolve();
    // Zotero's notifier calls notify(), below, for what happens to items, to
    // the collections they are in and to their tags. The last argument only
    // names this observer in Zotero's log. The id returned is what
    // unregisters it: an observer left behind would be called for ever.
    this.observerID = Zotero.Notifier.registerObserver(this, ["item", "collection-item", "item-tag"], "flashcards");
  }

  // Stop listening to Zotero and forget the cards. Safe to call twice.
  destroy() {
    if (this.dead) return;
    this.dead = true;
    Zotero.Notifier.unregisterObserver(this.observerID);
    this.cards.clear();
    this.pending.clear();
  }

  // The cards, in no particular order.
  list() {
    return Array.from(this.cards.values());
  }

  // The card whose states are kept under this name ("<libraryID>/<item key>"),
  // or null.
  byRef(ref) {
    for (let card of this.cards.values()) if (card.ref === ref) return card;
    return null;
  }

  // The tags the cards carry, in alphabetical order.
  tags() {
    let names = new Set();
    for (let card of this.cards.values()) for (let tag of card.tags) names.add(tag);
    let collator = new Intl.Collator(Zotero.locale, { sensitivity: "base", numeric: true });
    return [...names].sort(collator.compare);
  }

  // The entries of the library as cards; those in the trash are left out.
  // ids: only these items. They are written into the queries as they are, and
  // must be whole numbers.
  // Zotero's database is read directly, by queries on its own tables (items,
  // deletedItems, itemData, itemDataValues, itemCreators, creators, itemTags,
  // tags, collectionItems), and not through its item objects: this depends on
  // the names of those tables and of their columns, which a new Zotero may
  // change. The queries only read. Returns a promise of the cards; it rejects
  // when a query fails.
  async read(ids = null) {
    let typeID = Zotero.ItemTypes.getID(FlashcardsStore.ITEM_TYPE);
    // What makes an item a card: its type, its library, and not being in the
    // trash.
    let scope = "I.itemTypeID = ? AND I.libraryID = ? AND I.itemID NOT IN (SELECT itemID FROM deletedItems)";
    if (ids) scope += ` AND I.itemID IN (${ids.join(",")})`;
    let params = [typeID, this.libraryID];
    // A query that names its items is used once: Zotero need not keep it prepared.
    let options = ids ? { noCache: true } : undefined;
    // The same items as a subquery, for the tables that hold the rest of an
    // entry: each query takes the same two parameters.
    let inScope = `(SELECT I.itemID FROM items I WHERE ${scope})`;
    // One query on Zotero's database, outside any transaction.
    let query = sql => Zotero.DB.queryAsync(sql, params, options);
    // Rows gathered by item: for each item id, the list of what value(row)
    // makes of its rows.
    let grouped = (rows, value) => {
      let map = new Map();
      for (let row of rows || []) {
        if (!map.has(row.id)) map.set(row.id, []);
        map.get(row.id).push(value(row));
      }
      return map;
    };

    // The entries themselves.
    let rows = await query("SELECT I.itemID AS id, I.key AS key, I.libraryID AS libraryID, I.dateAdded AS added"
      + ` FROM items I WHERE ${scope}`);
    if (!rows?.length) return [];
    // Their fields. Zotero keeps one row for each field of an item, and the
    // value in a table of values that items share. A field this Zotero does
    // not know has no number, and is left out of the query.
    let fieldNames = new Map(FlashcardsStore.FIELDS.map(name => [Zotero.ItemFields.getID(name), name]));
    let values = await query("SELECT D.itemID AS id, D.fieldID AS fieldID, V.value AS value FROM itemData D"
      + " JOIN itemDataValues V ON V.valueID = D.valueID"
      + ` WHERE D.fieldID IN (${[...fieldNames.keys()].filter(Number.isInteger).join(",")}) AND D.itemID IN ${inScope}`);
    let fields = new Map();
    for (let row of values || []) {
      if (!fields.has(row.id)) fields.set(row.id, {});
      fields.get(row.id)[fieldNames.get(row.fieldID)] = row.value;
    }
    // Their creators, in the order the entry lists them; fieldMode is 1 for a
    // name kept in one piece.
    let creators = grouped(await query("SELECT IC.itemID AS id, C.firstName AS firstName, C.lastName AS lastName,"
      + " C.fieldMode AS fieldMode FROM itemCreators IC JOIN creators C ON C.creatorID = IC.creatorID"
      + ` WHERE IC.itemID IN ${inScope} ORDER BY IC.itemID, IC.orderIndex`),
      row => ({ firstName: row.firstName, lastName: row.lastName, fieldMode: row.fieldMode }));
    // Their tags, typed by hand or added automatically alike, and the
    // collections they are in.
    let tags = grouped(await query("SELECT IT.itemID AS id, T.name AS name FROM itemTags IT JOIN tags T ON T.tagID = IT.tagID"
      + ` WHERE IT.itemID IN ${inScope}`), row => row.name);
    let collections = grouped(await query("SELECT CI.itemID AS id, CI.collectionID AS collectionID FROM collectionItems CI"
      + ` WHERE CI.itemID IN ${inScope}`), row => row.collectionID);

    return rows.map(row => {
      let own = fields.get(row.id) || {};
      // Zotero keeps a date as "1982-00-00 1982": what was typed comes last.
      let date = own.date ? Zotero.Date.multipartToStr(own.date) : "";
      return FlashcardsDeck.card({
        id: row.id,
        key: row.key,
        libraryID: row.libraryID,
        title: own.title || "",
        abstract: own.abstractNote || "",
        dictionaryTitle: own.dictionaryTitle || "",
        date,
        extra: own.extra || "",
        creators: creators.get(row.id) || [],
        tags: tags.get(row.id) || [],
        collections: collections.get(row.id) || [],
        // Zotero keeps the moment an item was added as a text, in universal time.
        added: Zotero.Date.sqlToDate(row.added, true)?.getTime() || 0
      });
    });
  }

  // Read every entry of the library, then tell the tab that all was read anew.
  // Returns a promise that rejects when the reading failed; the store then
  // stays without cards, and nothing tries again.
  load() {
    return this.enqueue(async () => {
      let cards = await this.read();
      if (this.dead) return;
      this.cards = new Map(cards.map(card => [card.id, card]));
      this.loaded = true;
      this.onChange({ reset: true, changed: [], removed: [] });
    });
  }

  // Read these items again: those that are entries of the library, out of
  // the trash, are updated or added; the others are dropped.
  // ids: item ids, as numbers or as text; what is not a whole number is
  // ignored. Returns a promise that settles once they are read and the tab is
  // told.
  refresh(ids) {
    ids = [...new Set(ids.map(Number).filter(Number.isInteger))];
    if (!ids.length) return this.queue;
    return this.enqueue(async () => {
      // Without a first full reading there is nothing to bring up to date.
      if (!this.loaded) return;
      let found = new Map();
      // 500 at a time: the ids are written out in the queries, which a sync
      // that touches thousands of items would otherwise make very long.
      for (let start = 0; start < ids.length; start += 500) {
        for (let card of await this.read(ids.slice(start, start + 500))) found.set(card.id, card);
      }
      if (this.dead) return;
      let changed = [], removed = [];
      for (let id of ids) {
        let card = found.get(id);
        if (card) {
          this.cards.set(id, card);
          changed.push(card);
        }
        else {
          let gone = this.cards.get(id);
          if (gone && this.cards.delete(id)) removed.push(gone);
        }
      }
      if (changed.length || removed.length) this.onChange({ reset: false, changed, removed });
    });
  }

  // Loads and refreshes run one at a time, in the order they were asked for.
  // Returns the promise of the task. A task that fails is logged here and does
  // not stop those that follow; one whose turn comes after destroy() is not
  // run.
  enqueue(task) {
    let run = this.queue.then(() => (this.dead ? undefined : task()));
    this.queue = run.catch(error => Zotero.logError(error));
    return run;
  }

  // Called by Zotero's notifier, once for each kind of change it announces.
  // event: what happened ("add", "modify", "trash"…); type: to what ("item",
  // "collection-item" or "item-tag"); ids: the items concerned, or pairs of
  // ids for the other two types. The items are only noted here; they are read
  // again together a moment later, after the events that come with this one.
  notify(event, type, ids) {
    if (this.dead) return;
    if (type === "collection-item" || type === "item-tag") {
      // "collectionID-itemID", "itemID-tagID": an item entered or left a
      // collection, was given a tag or lost one.
      if (event !== "add" && event !== "remove" && event !== "modify") return;
      let part = type === "collection-item" ? 1 : 0;
      ids = ids.map(id => Number(String(id).split("-")[part]));
    }
    // Of what happens to an item, only what can make, change or unmake a card.
    else if (type !== "item" || !["add", "modify", "trash", "delete", "refresh"].includes(event)) return;
    for (let id of ids) this.pending.add(id);
    if (this.flushing) return;
    // Zotero reports a save as several events: they are read as one.
    this.flushing = true;
    Promise.resolve().then(() => {
      this.flushing = false;
      if (this.dead) return;
      let batch = [...this.pending];
      this.pending.clear();
      this.refresh(batch).catch(() => {}); // enqueue() has logged the failure
    });
  }
};
