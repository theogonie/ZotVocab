/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* What each card has been through, kept in one file beside the library and
 * never in it. The file is read once and written after each answer.
 *
 *   { "format": 1, "cards": { "<libraryID>/<item key>": { "f": {…}, "b": {…} } } }
 *
 * "f" is the state of the card asked by its word, "b" by its definition.
 *
 * io: how files are reached — read(path) gives the text of a file or null
 * when there is none, write(path, text) replaces a file in one step,
 * move(from, to) renames one, stamp() gives a few characters that tell one
 * moment from another. */
var FlashcardsState = (() => {
  const Scheduler = typeof FlashcardsScheduler !== "undefined" ? FlashcardsScheduler : require("./scheduler.js");
  const SIDES = ["f", "b"];

  return class State {
    static FORMAT = 1;

    constructor(path, io) {
      this.path = path;
      this.io = io;
      this.cards = new Map();
      this.loaded = false;
      // What went wrong with the file found, for the user to be told once:
      // { kind: "corrupt" | "newer", kept: where the file found was put aside }.
      this.problem = null;
      this.dirty = false;
      this.writing = null;
      // What went wrong the last time the file was written, if anything.
      this.failure = null;
    }

    // The cards of a file's text. Throws when the text is not such a file;
    // what is unsound inside a sound file is left out.
    static parse(text) {
      let data = JSON.parse(text);
      if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("not a state file");
      if (!Number.isInteger(data.format) || data.format < 1) throw new Error("no format");
      if (data.format > State.FORMAT) throw Object.assign(new Error("format " + data.format), { newer: true });
      let cards = new Map(), source = data.cards;
      if (!source || typeof source !== "object" || Array.isArray(source)) return cards;
      for (let [ref, sides] of Object.entries(source)) {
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

    static serialize(cards) {
      let sorted = [...cards.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      return JSON.stringify({ format: State.FORMAT, cards: Object.fromEntries(sorted) }, null, 1) + "\n";
    }

    // Read the file. One that cannot be understood is put aside under
    // another name, never written over, and the cards start afresh.
    async load() {
      let text = null;
      try { text = await this.io.read(this.path); }
      catch (error) { text = error; }
      this.cards = new Map();
      this.problem = null;
      if (typeof text === "string") {
        try { this.cards = State.parse(text); }
        catch (error) { await this.setAside(error?.newer ? "newer" : "corrupt"); }
      }
      else if (text !== null) await this.setAside("corrupt");
      this.loaded = true;
      return this;
    }

    async setAside(kind) {
      let kept = this.path.replace(/\.json$/, "") + `.${kind}-${this.io.stamp()}.json`;
      try { await this.io.move(this.path, kept); }
      catch { kept = null; }
      this.problem = { kind, kept };
    }

    get(ref, side) {
      return this.cards.get(ref)?.[side] || null;
    }

    // A state of null: the card was never answered on that side.
    set(ref, side, state) {
      let sides = { ...this.cards.get(ref) };
      if (state) sides[side] = state;
      else delete sides[side];
      if (Object.keys(sides).length) this.cards.set(ref, sides);
      else this.cards.delete(ref);
      return this.save();
    }

    // How many cards of a library were answered for the first time on a day.
    introduced(libraryID, side, day) {
      let prefix = libraryID + "/", count = 0;
      for (let [ref, sides] of this.cards) if (ref.startsWith(prefix) && sides[side]?.first === day) count++;
      return count;
    }

    // Write the file. Answers that come while it is being written are
    // written together afterwards. The promise settles when all is written.
    save() {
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

    // Settles once nothing is left to write.
    async flush() {
      while (this.writing) await this.writing;
    }
  };
})();

if (typeof module !== "undefined") module.exports = FlashcardsState;
