/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Cards made from dictionary entries, and a session of review over them.
 * Nothing here knows about Zotero: an entry comes in as plain values. */
var FlashcardsDeck = (() => {
  const Scheduler = typeof FlashcardsScheduler !== "undefined" ? FlashcardsScheduler : require("./scheduler.js");

  const ENTITIES = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", hellip: "…", mdash: "—", ndash: "–",
    laquo: "«", raquo: "»", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", oelig: "œ", aelig: "æ", ccedil: "ç",
    agrave: "à", acirc: "â", eacute: "é", egrave: "è", ecirc: "ê", euml: "ë", icirc: "î", iuml: "ï", ocirc: "ô",
    ugrave: "ù", ucirc: "û", uuml: "ü"
  };
  // Lines of the Extra field that are written for programs, not for readers.
  const MACHINE_LINE = /^(citation key|citekey|tex\.[\w.-]+|bibtex[\w.-]*|zotero[\w.-]*)\s*:/i;

  const Deck = {
    DIRECTIONS: Object.freeze(["front", "back"]),
    // In the state file, each direction of a card under one letter.
    SIDE: Object.freeze({ front: "f", back: "b" }),
    // How far behind, in cards, a card answered "again" comes back.
    AGAIN_GAP: 4,

    // Lower case, without accents: what a search compares.
    fold(text) {
      return String(text ?? "").normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase()
        .replace(/œ/g, "oe").replace(/æ/g, "ae").replace(/ß/g, "ss").replace(/[’‘ʼ]/g, "'");
    },

    decode(text) {
      return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
        if (name[0] !== "#") {
          // "&Eacute;" is the capital of "&eacute;".
          let lower = name.toLowerCase(), found = ENTITIES[name] ?? ENTITIES[lower];
          return found === undefined ? whole : name !== lower && /^[A-Z]/.test(name) ? found.toUpperCase() : found;
        }
        let code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
        try { return String.fromCodePoint(code); }
        catch { return whole; }
      });
    },

    // The text of a field as a reader would see it: paragraphs kept, markup
    // gone. Abstracts come as plain text, or now and then as HTML.
    plain(text) {
      text = String(text ?? "").replace(/\r\n?/g, "\n");
      if (/<\/?[a-z][^>]*>/i.test(text)) {
        text = text.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
          .replace(/<br\s*\/?>/gi, "\n")
          .replace(/<\/(p|div|li|h[1-6]|tr|blockquote)\s*>/gi, "\n\n")
          .replace(/<li\b[^>]*>/gi, "• ")
          .replace(/<[^>]+>/g, "");
        text = this.decode(text);
      }
      return text.split("\n").map(line => line.replace(/[ \t\u00a0]+$/g, "").replace(/^[ \t]+/g, "")).join("\n")
        .replace(/\n{3,}/g, "\n\n").trim();
    },

    // One line of text: a title, with the little markup Zotero allows in it.
    line(text) {
      return this.decode(String(text ?? "").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
    },

    // "word : what it means" in a title: the word, and what follows the
    // colon. A colon inside a word, as in a time of day, is not one.
    splitTitle(title) {
      let found = /\s*:\s+/.exec(title);
      if (!found || found.index === 0) return [title, ""];
      let rest = title.slice(found.index + found[0].length).trim();
      return rest ? [title.slice(0, found.index).trim(), rest] : [title, ""];
    },

    creators(list) {
      let names = (list || []).map(creator => {
        let last = this.line(creator?.lastName), first = this.line(creator?.firstName);
        return creator?.fieldMode === 1 || !first ? last : !last ? first : first + " " + last;
      }).filter(Boolean);
      return names.length > 3 ? names.slice(0, 3).join(", ") + " et al." : names.join(", ");
    },

    // The year of a date when there is one, or the date as it was written.
    year(date) {
      date = this.line(date);
      let found = /\b(\d{4})\b/.exec(date);
      return found ? found[1] : date;
    },

    extra(text) {
      return this.plain(text).split("\n").filter(line => !MACHINE_LINE.test(line)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
    },

    // A card from the values of a dictionary entry: id, key, libraryID,
    // title, abstract, dictionaryTitle, date, extra, creators, tags,
    // collections, added. A card whose back is empty is not complete: there
    // is nothing to recall.
    card(entry) {
      let [front, gloss] = this.splitTitle(this.line(entry.title));
      let abstract = this.plain(entry.abstract);
      let back = [gloss, abstract].filter(Boolean).join("\n\n");
      let author = this.creators(entry.creators), work = this.line(entry.dictionaryTitle), year = this.year(entry.date);
      let tags = [...(entry.tags || [])], extra = this.extra(entry.extra);
      return {
        id: entry.id,
        key: entry.key,
        libraryID: entry.libraryID,
        // What its state is kept under: keys are only unique within a library.
        ref: entry.libraryID + "/" + entry.key,
        front,
        back,
        author,
        work,
        year,
        extra,
        tags,
        collections: [...(entry.collections || [])],
        added: entry.added || 0,
        complete: !!front && !!back,
        folded: this.fold([front, back, author, work, tags.join(" ")].join("\n"))
      };
    },

    // Whether a card holds every word of a search, in any order.
    matches(card, query) {
      let words = this.fold(query).split(/\s+/).filter(Boolean);
      return words.every(word => card.folded.includes(word));
    },

    // A definition with the word it defines left out, as an elision is
    // written, for the direction that asks for the word.
    mask(text, word) {
      word = String(word ?? "").trim();
      if (Array.from(word).length < 3) return text;
      let pattern = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
      return text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, "giu"), "[…]");
    },

    // The two faces of a card in a direction: what is shown, and what is to be recalled.
    faces(card, direction) {
      return direction === "back"
        ? { question: this.mask(card.back, card.front), answer: card.front }
        : { question: card.front, answer: card.back };
    },

    // How many cards are in each state. states(ref) gives the state of a card.
    counts(cards, states, today) {
      let counts = { total: 0, incomplete: 0, new: 0, learning: 0, due: 0, known: 0 };
      for (let card of cards) {
        counts.total++;
        if (!card.complete) counts.incomplete++;
        else counts[Scheduler.status(states(card.ref), today)]++;
      }
      return counts;
    },

    // The cards of a session, in order: those being learned, those due, the
    // longest overdue first, then new ones, in the order they were added, up
    // to what is left of the day's allowance.
    compose(cards, states, today, allowance) {
      let learning = [], due = [], fresh = [];
      for (let card of cards) {
        if (!card.complete) continue;
        let state = states(card.ref);
        if (!state) fresh.push(card);
        else if (state.interval === 0) learning.push(card);
        else if (state.due <= today) due.push({ card, due: state.due });
      }
      let byAge = (a, b) => a.added - b.added || String(a.front).localeCompare(String(b.front)) || String(a.ref).localeCompare(String(b.ref));
      learning.sort(byAge);
      due.sort((a, b) => a.due - b.due || byAge(a.card, b.card));
      fresh.sort(byAge);
      return [...learning, ...due.map(entry => entry.card), ...fresh.slice(0, Math.max(0, allowance))];
    }
  };

  // A session: cards answered one after the other. Each answer is handed to
  // save(ref, state), where a state of null means "never answered".
  Deck.Session = class Session {
    constructor(cards, { states, save, today }) {
      this.queue = [...cards];
      this.states = states;
      this.save = save;
      this.today = today;
      this.total = this.queue.length;
      // The cards that are done with for today.
      this.finished = 0;
      this.tally = { again: 0, hard: 0, good: 0, easy: 0 };
      this.history = [];
    }

    get current() {
      return this.queue[0] || null;
    }

    get done() {
      return !this.queue.length;
    }

    // The delay each answer would give to the card in hand.
    preview() {
      return this.current ? Scheduler.preview(this.states(this.current.ref), this.today) : null;
    }

    answer(answer) {
      let card = this.current;
      if (!card) return null;
      let before = this.states(card.ref) || null;
      let after = Scheduler.answer(before, answer, this.today);
      this.queue.shift();
      let position = -1;
      if (answer === "again") {
        // Back in a few cards, or at the end when few are left.
        position = Math.min(this.queue.length, Deck.AGAIN_GAP);
        this.queue.splice(position, 0, card);
      }
      else this.finished++;
      this.tally[answer]++;
      this.history.push({ card, before, answer, position });
      this.save(card.ref, after);
      return after;
    }

    get canUndo() {
      return this.history.length > 0;
    }

    // Take the last answer back: the card is in hand again, as it was.
    undo() {
      let last = this.history.pop();
      if (!last) return null;
      if (last.answer === "again") {
        // Where it was put back, unless the queue has moved since: then wherever it is.
        let at = this.queue[last.position] === last.card ? last.position : this.queue.indexOf(last.card);
        if (at >= 0) this.queue.splice(at, 1);
      }
      else this.finished--;
      this.tally[last.answer]--;
      this.queue.unshift(last.card);
      this.save(last.card.ref, last.before);
      return last.card;
    }

    // A card that is gone from the library leaves the session; one that
    // changed is replaced by what it is now.
    replace(ref, card) {
      let before = this.queue.length;
      if (card?.complete) this.queue = this.queue.map(one => (one.ref === ref ? card : one));
      else this.queue = this.queue.filter(one => one.ref !== ref);
      this.total -= before - this.queue.length;
      // An answer to a card that is gone can no longer be taken back.
      if (!card?.complete) this.history = this.history.filter(entry => entry.card.ref !== ref);
      else for (let entry of this.history) if (entry.card.ref === ref) entry.card = card;
    }
  };

  return Deck;
})();

if (typeof module !== "undefined") module.exports = FlashcardsDeck;
