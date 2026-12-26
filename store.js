/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* The dictionary entries of one library as cards, read from Zotero's database
 * and kept current through its notifier. Nothing is ever written to the library. */
var FlashcardsStore = class FlashcardsStore {
  static ITEM_TYPE = "dictionaryEntry";
  static FIELDS = ["title", "abstractNote", "dictionaryTitle", "date", "extra"];

  constructor(libraryID, onChange) {
    this.libraryID = libraryID;
    this.onChange = onChange;
    this.cards = new Map();
    this.loaded = false;
    this.dead = false;
    this.pending = new Set();
    this.queue = Promise.resolve();
    this.observerID = Zotero.Notifier.registerObserver(this, ["item", "collection-item", "item-tag"], "flashcards");
  }

  destroy() {
    if (this.dead) return;
    this.dead = true;
    Zotero.Notifier.unregisterObserver(this.observerID);
    this.cards.clear();
    this.pending.clear();
  }

  list() {
    return Array.from(this.cards.values());
  }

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
  // ids: only these items.
  async read(ids = null) {
    let typeID = Zotero.ItemTypes.getID(FlashcardsStore.ITEM_TYPE);
    let scope = "I.itemTypeID = ? AND I.libraryID = ? AND I.itemID NOT IN (SELECT itemID FROM deletedItems)";
    if (ids) scope += ` AND I.itemID IN (${ids.join(",")})`;
    let params = [typeID, this.libraryID];
    // A query that names its items is used once: Zotero need not keep it prepared.
    let options = ids ? { noCache: true } : undefined;
    let inScope = `(SELECT I.itemID FROM items I WHERE ${scope})`;
    let query = sql => Zotero.DB.queryAsync(sql, params, options);
    let grouped = (rows, value) => {
      let map = new Map();
      for (let row of rows || []) {
        if (!map.has(row.id)) map.set(row.id, []);
        map.get(row.id).push(value(row));
      }
      return map;
    };

    let rows = await query("SELECT I.itemID AS id, I.key AS key, I.libraryID AS libraryID, I.dateAdded AS added"
      + ` FROM items I WHERE ${scope}`);
    if (!rows?.length) return [];
    let fieldNames = new Map(FlashcardsStore.FIELDS.map(name => [Zotero.ItemFields.getID(name), name]));
    let values = await query("SELECT D.itemID AS id, D.fieldID AS fieldID, V.value AS value FROM itemData D"
      + " JOIN itemDataValues V ON V.valueID = D.valueID"
      + ` WHERE D.fieldID IN (${[...fieldNames.keys()].filter(Number.isInteger).join(",")}) AND D.itemID IN ${inScope}`);
    let fields = new Map();
    for (let row of values || []) {
      if (!fields.has(row.id)) fields.set(row.id, {});
      fields.get(row.id)[fieldNames.get(row.fieldID)] = row.value;
    }
    let creators = grouped(await query("SELECT IC.itemID AS id, C.firstName AS firstName, C.lastName AS lastName,"
      + " C.fieldMode AS fieldMode FROM itemCreators IC JOIN creators C ON C.creatorID = IC.creatorID"
      + ` WHERE IC.itemID IN ${inScope} ORDER BY IC.itemID, IC.orderIndex`),
      row => ({ firstName: row.firstName, lastName: row.lastName, fieldMode: row.fieldMode }));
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
        added: Zotero.Date.sqlToDate(row.added, true)?.getTime() || 0
      });
    });
  }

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
  refresh(ids) {
    ids = [...new Set(ids.map(Number).filter(Number.isInteger))];
    if (!ids.length) return this.queue;
    return this.enqueue(async () => {
      if (!this.loaded) return;
      let found = new Map();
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
  enqueue(task) {
    let run = this.queue.then(() => (this.dead ? undefined : task()));
    this.queue = run.catch(error => Zotero.logError(error));
    return run;
  }

  notify(event, type, ids) {
    if (this.dead) return;
    if (type === "collection-item" || type === "item-tag") {
      // "collectionID-itemID", "itemID-tagID": an item entered or left a
      // collection, was given a tag or lost one.
      if (event !== "add" && event !== "remove" && event !== "modify") return;
      let part = type === "collection-item" ? 1 : 0;
      ids = ids.map(id => Number(String(id).split("-")[part]));
    }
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
