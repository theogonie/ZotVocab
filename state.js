/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* What each card has been through, kept in one file beside the library and
 * never in it. The file is read once and written after each answer. A file
 * that is there and could not be read, or could not be put aside, is never
 * written over: the answers then stay in memory until Zotero is restarted.
 *
 *   { "format": 1, "cards": { "<libraryID>/<item key>": { "f": {…}, "b": {…} } } }
 *
 * "f" is the state of the card asked by its word, "b" by its definition.
 *
 * io: how files are reached — read(path) gives the text of a file or null
 * when there is none, write(path, text) replaces a file in one step,
 * move(from, to) renames one, stamp() gives a few characters that tell one
 * moment from another.
 *
 * Nothing here knows about Zotero: flashcards.js gives the path and the io,
 * keeps one such record for all the main windows, and hands it each answer
 * of a session; the unit tests give files kept in memory. The states
 * themselves are made and checked by scheduler.js. */
var FlashcardsState = (() => {
  // In Zotero the scheduler is a variable that an earlier script defined; the
  // unit tests load it as a module.
  const Scheduler = typeof FlashcardsScheduler !== "undefined" ? FlashcardsScheduler : require("./scheduler.js");
  // The two letters a card's states are kept under; anything else found in the
  // file under a card is left out.
  const SIDES = ["f", "b"];

  // One file of states. path: where the file is; io: how files are reached, as
  // described above. Nothing is read before load() is called.
  return class State {
    // The layout of the file, written in it. A file that gives a larger number
    // comes from a later version of the plugin: it is put aside, not read.
    static FORMAT = 1;

    constructor(path, io) {
      this.path = path;
      this.io = io;
      // The states, by card: "<libraryID>/<item key>" gives { f, b }, either of
      // which may be missing.
      this.cards = new Map();
      this.loaded = false;
      // What went wrong with the file found, if anything; it stays so for the
      // session, and flashcards.js tells the user:
      // { kind, kept, error }. kind: "corrupt" (not a file of states), "newer"
      // (written by a later version) or "unreadable" (there, and could not be
      // read). kept: where the file found was put aside, or null when it is
      // still in its place. error: why it could not be read or put aside, when
      // that is what happened.
      this.problem = null;
      // True when the file found is still in its place and was not read: it may
      // hold a record, so nothing is written for the session.
      this.readOnly = false;
      // dirty: something changed since the last write began. writing: the promise
      // of the writes under way, or null when none is.
      this.dirty = false;
      this.writing = null;
      // What went wrong the last time the file was written, if anything: the
      // answers given since are in memory only. It goes with the next write
      // that succeeds, and with nothing else.
      this.failure = null;
    }

    // The cards of a file's text, as a Map. Throws when the text is not such a
    // file, with newer: true on the error when a later version wrote it;
    // what is unsound inside a sound file is left out, and will be gone from the
    // file at the next write.
    static parse(text) {
      let data = JSON.parse(text);
      if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("not a state file");
      if (!Number.isInteger(data.format) || data.format < 1) throw new Error("no format");
      if (data.format > State.FORMAT) throw Object.assign(new Error("format " + data.format), { newer: true });
      let cards = new Map(), source = data.cards;
      if (!source || typeof source !== "object" || Array.isArray(source)) return cards;
      for (let [ref, sides] of Object.entries(source)) {
        // A card is named by the number of its library, a slash, and the key of
        // its item, which Zotero writes in capitals and digits.
        if (!/^\d+\/[A-Z0-9]+$/.test(ref) || !sides || typeof sides !== "object") continue;
        let kept = {};
        for (let side of SIDES) {
          let state = Scheduler.normalize(sides[side]);
          if (state) kept[side] = state;
        }
        if (Object.keys(kept).length) cards.set(ref, kept);
      }
      return cards;
    }

    // The text of the file for these cards: sorted by their names, so that the
    // same record always gives the same text, one value to a line.
    static serialize(cards) {
      let sorted = [...cards.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      return JSON.stringify({ format: State.FORMAT, cards: Object.fromEntries(sorted) }, null, 1) + "\n";
    }

    // Read the file. One that cannot be understood is put aside under
    // another name rather than written over, and the cards start afresh.
    // A file that is there but cannot be read at all is another matter: the
    // trouble may pass (a lock, a right that is missing, a disk that answers
    // late) and the file may well hold the whole record. It is left where it
    // is and the state becomes read-only: the answers of the session stay in
    // memory, and the next start of Zotero reads the file again. No file is no
    // trouble: nothing was answered yet. Never throws; what went wrong is left
    // in problem. Returns the state itself.
    async load() {
      let text = null, unread = null;
      try { text = await this.io.read(this.path); }
      catch (error) { unread = error || new Error("unreadable"); }
      this.cards = new Map();
      this.problem = null;
      this.readOnly = false;
      if (unread) {
        this.problem = { kind: "unreadable", kept: null, error: unread };
        this.readOnly = true;
      }
      else if (typeof text === "string") {
        try { this.cards = State.parse(text); }
        catch (error) { await this.setAside(error?.newer ? "newer" : "corrupt"); }
      }
      // Neither a text nor the absence of a file: not something to write over.
      else if (text !== null) await this.setAside("corrupt");
      this.loaded = true;
      return this;
    }

    // Rename the file found, so that the next write does not destroy it.
    // kind: "corrupt" or "newer"; it goes into the new name with the moment, as
    // in "state.corrupt-<stamp>.json". When the renaming fails too, the file
    // stays where it is, kept is null, and the state becomes read-only: a file
    // that could not be moved out of the way is not written over.
    async setAside(kind) {
      let kept = this.path.replace(/\.json$/, "") + `.${kind}-${this.io.stamp()}.json`;
      try {
        await this.io.move(this.path, kept);
        this.problem = { kind, kept };
      }
      catch (error) {
        this.problem = { kind, kept: null, error };
        this.readOnly = true;
      }
    }

    // The state of a card on a side ("f" or "b"), or null when it was never
    // answered on that side.
    get(ref, side) {
      return this.cards.get(ref)?.[side] || null;
    }

    // Record the state of a card on a side, and write the file, unless the
    // state is read-only. A state of null: the card was never answered on that
    // side. Returns the promise of save(). The card's two sides are copied,
    // never changed in place.
    set(ref, side, state) {
      let sides = { ...this.cards.get(ref) };
      if (state) sides[side] = state;
      else delete sides[side];
      if (Object.keys(sides).length) this.cards.set(ref, sides);
      else this.cards.delete(ref);
      return this.save();
    }

    // How many cards of a library were answered for the first time on a day.
    // This is what the daily limit of new cards is counted from; a card whose
    // entry has since left the library still counts.
    introduced(libraryID, side, day) {
      let prefix = libraryID + "/", count = 0;
      for (let [ref, sides] of this.cards) if (ref.startsWith(prefix) && sides[side]?.first === day) count++;
      return count;
    }

    // Write the file. Answers that come while it is being written are
    // written together afterwards. The promise settles when all is written.
    // It never rejects: a write that fails leaves its error in failure, and is
    // tried again by the next answer, which writes everything, and by flush().
    // A read-only state writes nothing: the promise settles at once.
    save() {
      if (this.readOnly) return Promise.resolve();
      this.dirty = true;
      this.writing ||= (async () => {
        try {
          while (this.dirty) {
            this.dirty = false;
            try {
              await this.io.write(this.path, State.serialize(this.cards));
              this.failure = null;
            }
            catch (error) {
              this.failure = error;
            }
          }
        }
        finally {
          this.writing = null;
        }
      })();
      return this.writing;
    }

    // Settles once nothing is left to write. A write that failed is tried
    // once more here: this is what Zotero waits for when it quits, and the
    // last chance for the answers given since. Once only, so that a disk
    // that keeps refusing does not hold the quit for ever. Never rejects.
    async flush() {
      while (this.writing) await this.writing;
      if (this.failure) await this.save();
    }
  };
})();

// For the unit tests, which load this file as a module.
if (typeof module !== "undefined") module.exports = FlashcardsState;
