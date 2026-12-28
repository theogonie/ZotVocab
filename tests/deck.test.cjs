// SPDX-License-Identifier: AGPL-3.0-or-later
// Unit tests of deck.js: how an entry becomes a card (title, abstract, source,
// Extra), what is markup in a text and what is not, the search, the word
// hidden in its definition, the counts, what a session holds and in what
// order, and a session's answers, their undoing, the day they are dated with,
// and the cards that change or go while it runs.
const test = require("node:test");
const assert = require("node:assert/strict");
const D = require("../deck.js");
const S = require("../scheduler.js");

const entry = (values = {}) => ({ id: 1, key: "ABCD2345", libraryID: 1, title: "", abstract: "", dictionaryTitle: "", date: "", extra: "", creators: [], tags: [], collections: [], added: 0, ...values });

test("the title is the front and the abstract the back", () => {
  let card = D.card(entry({
    id: 7, key: "QWER2345", libraryID: 3, title: "palimpseste",
    abstract: "En linguistique, le terme désigne un mot à deux sens opposés.\n\nIl s'agit plutôt de symétriques.",
    dictionaryTitle: "Carnets de lecture", date: "1987", extra: "Vasseur Hélène, « Les mots rares » (1987)",
    creators: [{ firstName: "Hélène", lastName: "Vasseur", fieldMode: 0 }], tags: ["linguistique"], collections: [4], added: 99
  }));
  assert.equal(card.front, "palimpseste");
  assert.equal(card.back, "En linguistique, le terme désigne un mot à deux sens opposés.\n\nIl s'agit plutôt de symétriques.");
  assert.deepEqual([card.author, card.work, card.year], ["Hélène Vasseur", "Carnets de lecture", "1987"]);
  assert.equal(card.extra, "Vasseur Hélène, « Les mots rares » (1987)");
  assert.deepEqual([card.id, card.key, card.libraryID, card.ref, card.added, card.complete], [7, "QWER2345", 3, "3/QWER2345", 99, true]);
  assert.deepEqual([card.tags, card.collections], [["linguistique"], [4]]);
});

test("a definition written in the title after a colon goes to the back", () => {
  let card = D.card(entry({ title: "sérendipité : art de trouver ce qu'on ne cherchait pas" }));
  assert.deepEqual([card.front, card.back, card.complete], ["sérendipité", "art de trouver ce qu'on ne cherchait pas", true]);
  // The colon as it is typed in English, and with the spaces French puts before it.
  assert.deepEqual(D.splitTitle("serendipity: a happy accident"), ["serendipity", "a happy accident"]);
  assert.deepEqual(D.splitTitle("sérendipité\u00a0: hasard"), ["sérendipité", "hasard"]);
  assert.deepEqual(D.splitTitle("sérendipité\u202f: hasard"), ["sérendipité", "hasard"]);
  // Only the first colon cuts.
  assert.deepEqual(D.splitTitle("mot : sens : précision"), ["mot", "sens : précision"]);
});

test("a colon that separates nothing is left where it is", () => {
  for (let title of ["12:30", ": sens", ":", " : ", "http://exemple.org", "avoir maille à partir", ""]) {
    assert.deepEqual(D.splitTitle(title), [title, ""], title);
  }
});

test("a colon that ends a title, with no definition after it, is not part of the word", () => {
  for (let title of ["palimpseste :", "palimpseste:", "palimpseste\u00a0:", "palimpseste\u202f: "]) {
    assert.deepEqual(D.splitTitle(title), ["palimpseste", ""], JSON.stringify(title));
  }
  let card = D.card(entry({ title: "palimpseste :", abstract: "Parchemin gratté puis écrit de nouveau." }));
  assert.deepEqual([card.front, card.back, card.complete], ["palimpseste", "Parchemin gratté puis écrit de nouveau.", true]);
  // The definition keeps its own colons, wherever they are.
  assert.deepEqual(D.splitTitle("mot : sens :"), ["mot", "sens :"]);
});

test("with both a colon and an abstract, the word alone is asked and both parts answer", () => {
  let card = D.card(entry({ title: "acrimonie : mauvaise humeur", abstract: "Du latin acrimonia." }));
  assert.deepEqual([card.front, card.back], ["acrimonie", "mauvaise humeur\n\nDu latin acrimonia."]);
});

test("an entry with nothing to recall is not complete", () => {
  for (let values of [{ title: "avoir maille à partir" }, { title: "nyctalope", extra: "Vu dans un roman", dictionaryTitle: "Littré", date: "1873" },
    { title: "", abstract: "Une définition sans mot" }, { title: "   ", abstract: "   " }, {}]) {
    assert.equal(D.card(entry(values)).complete, false, JSON.stringify(values));
  }
  assert.equal(D.card(entry({ title: "mot", abstract: " \n " })).complete, false);
});

test("an abstract keeps its paragraphs and loses stray spaces", () => {
  assert.equal(D.plain("  Un.  \r\n\r\n\r\n\r\nDeux.\r\nTrois.   \n"), "Un.\n\nDeux.\nTrois.");
  assert.equal(D.plain("Une ligne\n   en retrait"), "Une ligne\nen retrait");
  assert.equal(D.plain(null), "");
  assert.equal(D.plain(42), "42");
});

test("an abstract written in HTML is read as text", () => {
  assert.equal(D.plain("<p>Un &eacute;t&eacute; &amp; deux</p><p>Trois<br/>quatre &#233; &#xe9;</p>"), "Un été & deux\n\nTrois\nquatre é é");
  assert.equal(D.plain("<ul><li>un</li><li>deux</li></ul>"), "• un\n\n• deux");
  assert.equal(D.plain("Avant<script>alert(1)</script> après <b>gras</b> &laquo;&nbsp;x&nbsp;&raquo; &inconnu; &Eacute;"), "Avant après gras «\u00a0x\u00a0» &inconnu; É");
  // A sign of comparison is not markup.
  assert.equal(D.plain("a < b et c > d"), "a < b et c > d");
});

test("signs of comparison, and the words between them, are not taken for markup", () => {
  for (let text of ["si a <b et c> d, alors a<d", "x <y> z", "a < b > c", "pour tout <x> de E", "1 <2> 3", "<nom@exemple.org>", "<http://exemple.org>", "<mailto:nom@exemple.org>"]) {
    assert.equal(D.plain(text), text, text);
    assert.equal(D.line(text), text, text);
  }
  // Also inside a text that does hold markup.
  assert.equal(D.plain("<p>pour tout <x> de E, a < b > c</p><p>et <b>ainsi</b> de suite</p>"), "pour tout <x> de E, a < b > c\n\net ainsi de suite");
  assert.equal(D.line("<i>x</i> <y> z"), "x <y> z");
  let card = D.card(entry({ title: "x <y> z", abstract: "si a <b et c> d, alors a<d" }));
  assert.deepEqual([card.front, card.back], ["x <y> z", "si a <b et c> d, alors a<d"]);
  // Real tags go whatever they carry, those of other formats too, and comments with what they hold.
  assert.equal(D.plain("<jats:p>Un <jats:italic>mot</jats:italic> rare.</jats:p>"), "Un mot rare.");
  assert.equal(D.plain("<div class=\"x\" id='y' lang=fr>un</div><a href=\"http://exemple.org/?a=1&amp;b=2\">deux</a><!-- rien --><hr/><BR>trois"), "un\n\ndeux\ntrois");
});

test("a title loses the markup Zotero allows in it", () => {
  assert.equal(D.card(entry({ title: "<i>Hapax</i>   <span class=\"nocase\">legomenon</span>", abstract: "Mot attesté une seule fois." })).front, "Hapax legomenon");
});

test("creators are named in reading order, three at most", () => {
  assert.equal(D.creators([{ firstName: "Hélène", lastName: "Vasseur", fieldMode: 0 }]), "Hélène Vasseur");
  assert.equal(D.creators([{ firstName: "", lastName: "Académie française", fieldMode: 1 }, { firstName: "Émile", lastName: "Littré" }]), "Académie française, Émile Littré");
  assert.equal(D.creators([{ lastName: "A" }, { lastName: "B" }, { lastName: "C" }, { lastName: "D" }]), "A, B, C et al.");
  assert.equal(D.creators([{ firstName: "Seul" }, { firstName: " ", lastName: " " }]), "Seul");
  assert.equal(D.creators(null), "");
});

test("a date shows its year, or what was typed when it has none", () => {
  assert.equal(D.year("1987"), "1987");
  assert.equal(D.year("26 mars 2024"), "2024");
  assert.equal(D.year("2024-03-26"), "2024");
  assert.equal(D.year("s. d."), "s. d.");
  assert.equal(D.year(""), "");
});

test("lines of Extra written for programs are not shown", () => {
  assert.equal(D.extra("Citation Key: vasseur1987\nVasseur Hélène, « Les mots rares »\ntex.ids: x\n\n\n\nVu p. 12"), "Vasseur Hélène, « Les mots rares »\n\nVu p. 12");
  assert.equal(D.extra("citekey: a\nZotero-key: b"), "");
  assert.equal(D.extra("Une note : avec deux-points"), "Une note : avec deux-points");
});

test("search ignores case, accents and ligatures, and wants every word", () => {
  let card = D.card(entry({ title: "Œuvre", abstract: "Ensemble des productions d'un artiste ; l'ÉTÉ.", tags: ["Vocabulaire"], dictionaryTitle: "Littré" }));
  for (let query of ["oeuvre", "ŒUVRE", "ete artiste", "d'un", "d’un", "vocabulaire", "littre", "", "  "]) assert.equal(D.matches(card, query), true, query);
  for (let query of ["hiver", "oeuvre hiver"]) assert.equal(D.matches(card, query), false, query);
  assert.equal(D.fold("Straße ÆGIS Noël"), "strasse aegis noel");
});

test("asked by its definition, a card hides its own word in it", () => {
  let card = D.card(entry({ title: "palimpseste", abstract: "Un palimpseste est un mot. Palimpseste vient du grec ; les palimpsestes sont rares." }));
  assert.deepEqual(D.faces(card, "front"), { question: "palimpseste", answer: card.back });
  assert.deepEqual(D.faces(card, "back"), { question: "Un […] est un mot. […] vient du grec ; les palimpsestes sont rares.", answer: "palimpseste" });
  // Several words, whatever the space between them; nothing for a word too short to be hidden safely.
  assert.equal(D.mask("Il va avoir  maille\nà partir, dit-on.", "avoir maille à partir"), "Il va […], dit-on.");
  assert.equal(D.mask("Un a est un a.", "a"), "Un a est un a.");
  assert.equal(D.mask("C++ (et c++) ou C+++", "C++"), "[…] (et […]) ou […]+");
  assert.equal(D.mask("rien à cacher", ""), "rien à cacher");
});

test("cards are counted by what they have been through", () => {
  let cards = [1, 2, 3, 4, 5, 6].map(n => D.card(entry({ id: n, key: "KEY" + n, title: "mot" + n, abstract: n === 6 ? "" : "sens" })));
  let states = new Map([
    ["1/KEY2", { interval: 0, ease: 2.5, due: 100, reps: 0, lapses: 0, first: 100, last: 100 }],
    ["1/KEY3", { interval: 5, ease: 2.5, due: 100, reps: 2, lapses: 0, first: 90, last: 95 }],
    ["1/KEY4", { interval: 5, ease: 2.5, due: 99, reps: 2, lapses: 0, first: 90, last: 94 }],
    ["1/KEY5", { interval: 5, ease: 2.5, due: 101, reps: 2, lapses: 0, first: 90, last: 96 }],
    // A state left behind by an entry that lost its definition does not count.
    ["1/KEY6", { interval: 5, ease: 2.5, due: 50, reps: 2, lapses: 0, first: 40, last: 45 }]
  ]);
  assert.deepEqual(D.counts(cards, ref => states.get(ref), 100), { total: 6, incomplete: 1, new: 1, learning: 1, due: 2, known: 1 });
  assert.deepEqual(D.counts([], () => null, 100), { total: 0, incomplete: 0, new: 0, learning: 0, due: 0, known: 0 });
});

test("a session holds what is being learned, what is due, then new cards up to the allowance", () => {
  let cards = [
    D.card(entry({ id: 1, key: "NEWB", title: "b nouveau", abstract: "x", added: 20 })),
    D.card(entry({ id: 2, key: "NEWA", title: "a nouveau", abstract: "x", added: 10 })),
    D.card(entry({ id: 3, key: "NEWC", title: "c nouveau", abstract: "x", added: 30 })),
    D.card(entry({ id: 4, key: "DUE1", title: "dû hier", abstract: "x" })),
    D.card(entry({ id: 5, key: "DUE2", title: "dû depuis longtemps", abstract: "x" })),
    D.card(entry({ id: 6, key: "LRN1", title: "en cours", abstract: "x" })),
    D.card(entry({ id: 7, key: "KNWN", title: "su", abstract: "x" })),
    D.card(entry({ id: 8, key: "VOID", title: "sans définition" }))
  ];
  let states = new Map([
    ["1/DUE1", { interval: 3, ease: 2.5, due: 99 }], ["1/DUE2", { interval: 3, ease: 2.5, due: 60 }],
    ["1/LRN1", { interval: 0, ease: 2.5, due: 98 }], ["1/KNWN", { interval: 3, ease: 2.5, due: 101 }]
  ]);
  let keys = allowance => D.compose(cards, ref => states.get(ref), 100, allowance).map(card => card.key);
  assert.deepEqual(keys(2), ["LRN1", "DUE2", "DUE1", "NEWA", "NEWB"]);
  assert.deepEqual(keys(0), ["LRN1", "DUE2", "DUE1"]);
  assert.deepEqual(keys(-3), ["LRN1", "DUE2", "DUE1"]);
  assert.deepEqual(keys(50), ["LRN1", "DUE2", "DUE1", "NEWA", "NEWB", "NEWC"]);
});

// A session over cards a, b, c…, with the states it saves kept in a map, and
// a calendar whose day the test can move.
const session = (names, today = 100, initial = []) => {
  let cards = names.map((name, index) => D.card(entry({ id: index + 1, key: name.toUpperCase(), title: name, abstract: "sens de " + name })));
  let states = new Map(initial), saved = [], calendar = { day: today };
  let run = new D.Session(cards, {
    states: ref => states.get(ref) || null,
    save: (ref, state) => {
      saved.push([ref, state]);
      if (state) states.set(ref, state);
      else states.delete(ref);
    },
    today: () => calendar.day
  });
  return { run, states, saved, cards, calendar };
};
const queue = run => run.queue.map(card => card.front).join("");

test("a session goes through its cards and records each answer", () => {
  let { run, states, saved } = session(["a", "b", "c"]);
  assert.deepEqual([run.total, run.finished, run.done, run.current.front, run.canUndo], [3, 0, false, "a", false]);
  assert.deepEqual(run.preview(), { again: 0, hard: 1, good: 2, easy: 4 });
  run.answer("good");
  run.answer("easy");
  assert.deepEqual([run.finished, run.current.front, run.done], [2, "c", false]);
  run.answer("hard");
  assert.deepEqual([run.finished, run.current, run.done, run.preview()], [3, null, true, null]);
  assert.deepEqual(run.tally, { again: 0, hard: 1, good: 1, easy: 1 });
  assert.deepEqual([...states.entries()].map(([ref, state]) => [ref, state.interval, state.due]), [["1/A", 2, 102], ["1/B", 4, 104], ["1/C", 1, 101]]);
  assert.equal(saved.length, 3);
  // Nothing more to answer.
  assert.equal(run.answer("good"), null);
  assert.equal(saved.length, 3);
});

test("a card answered again comes back a few cards later, and is not finished until it is known", () => {
  let { run, states } = session(["a", "b", "c", "d", "e", "f", "g"]);
  run.answer("again");
  assert.equal(queue(run), "bcdeafg");
  assert.deepEqual([run.finished, run.total, states.get("1/A").interval], [0, 7, 0]);
  for (let round = 0; round < 4; round++) run.answer("good");
  assert.deepEqual([run.current.front, run.finished], ["a", 4]);
  // What it would be given now is what a card being learned is given.
  assert.deepEqual(run.preview(), { again: 0, hard: 1, good: 2, easy: 4 });
  run.answer("good");
  assert.deepEqual([queue(run), run.finished, states.get("1/A").interval], ["fg", 5, 2]);
});

test("with few cards left, a card answered again goes to the end, and alone it comes straight back", () => {
  let { run } = session(["a", "b"]);
  run.answer("again");
  assert.equal(queue(run), "ba");
  run.answer("good");
  run.answer("again");
  assert.deepEqual([queue(run), run.done, run.finished], ["a", false, 1]);
  run.answer("again");
  assert.equal(queue(run), "a");
  run.answer("easy");
  assert.deepEqual([run.done, run.finished, run.tally], [true, 2, { again: 3, hard: 0, good: 1, easy: 1 }]);
});

test("the last answer can be taken back, and the one before, down to the first", () => {
  let known = { interval: 6, ease: 2.5, due: 100, reps: 2, lapses: 0, first: 80, last: 94 };
  let { run, states, saved } = session(["a", "b", "c"], 100, [["1/B", known]]);
  run.answer("good");
  run.answer("again");
  assert.deepEqual([queue(run), states.get("1/B").interval, states.get("1/B").lapses], ["cb", 0, 1]);
  assert.equal(run.undo().front, "b");
  assert.deepEqual([queue(run), run.finished, run.tally.again], ["bc", 1, 0]);
  assert.deepEqual(states.get("1/B"), known);
  assert.equal(run.undo().front, "a");
  assert.deepEqual([queue(run), run.finished, run.canUndo, states.has("1/A")], ["abc", 0, false, false]);
  // A card never answered goes back to having no state at all.
  assert.deepEqual(saved.at(-1), ["1/A", null]);
  assert.equal(run.undo(), null);
  assert.equal(queue(run), "abc");
});

test("taking back the answer that ended a session opens it again", () => {
  let { run } = session(["a"]);
  run.answer("easy");
  assert.equal(run.done, true);
  run.undo();
  assert.deepEqual([run.done, run.current.front, run.finished], [false, "a", 0]);
});

test("taking back an answer of again removes the card from where it was put", () => {
  let { run } = session(["a", "b", "c", "d", "e", "f"]);
  run.answer("again");
  assert.equal(queue(run), "bcdeaf");
  run.undo();
  assert.equal(queue(run), "abcdef");
  // Also when the queue has moved on since.
  run.answer("again");
  run.answer("again");
  assert.equal(queue(run), "cdeabf");
  run.undo();
  assert.equal(queue(run), "bcdeaf");
  run.undo();
  assert.equal(queue(run), "abcdef");
});

test("an entry that changes in the library changes in the session, one that goes away leaves it", () => {
  let { run, cards } = session(["a", "b", "c", "d"]);
  run.answer("good");
  run.answer("again");
  assert.equal(queue(run), "cdb");
  let changed = D.card(entry({ id: 3, key: "C", title: "c", abstract: "un autre sens" }));
  run.replace("1/C", changed);
  assert.deepEqual([run.current.back, run.total], ["un autre sens", 4]);
  // Gone, or left without a definition: out of the queue, and its answer can no longer be taken back.
  run.replace("1/B", null);
  assert.deepEqual([queue(run), run.total, run.finished], ["cd", 3, 1]);
  run.replace("1/D", D.card(entry({ id: 4, key: "D", title: "d" })));
  assert.deepEqual([queue(run), run.total], ["c", 2]);
  assert.equal(run.undo().front, "a");
  assert.equal(run.undo(), null);
  assert.equal(queue(run), "ac");
  // A card already finished that goes away is still counted as done.
  let other = session(["a", "b"]);
  other.run.answer("good");
  other.run.replace("1/A", null);
  assert.deepEqual([other.run.total, other.run.finished, other.run.canUndo], [2, 1, false]);
  assert.equal(cards.length, 4);
});

test("the day of a session decides the dates it gives", () => {
  let { run, states } = session(["a"], 2500);
  run.answer("good");
  assert.deepEqual([states.get("1/A").due, states.get("1/A").first, S.status(states.get("1/A"), 2501), S.status(states.get("1/A"), 2502)], [2502, 2500, "known", "due"]);
});

test("a session that goes on past the change of day dates each answer with the day it is given", () => {
  let known = { interval: 10, ease: 2.5, due: 2500, reps: 3, lapses: 0, first: 2400, last: 2490 };
  let { run, states, calendar } = session(["a", "b", "c"], 2500, [["1/C", known]]);
  run.answer("good");
  assert.deepEqual([states.get("1/A").first, states.get("1/A").last, states.get("1/A").due], [2500, 2500, 2502]);
  // Four in the morning has passed.
  calendar.day = 2501;
  run.answer("good");
  assert.deepEqual([states.get("1/B").first, states.get("1/B").last, states.get("1/B").due], [2501, 2501, 2503]);
  // A card that was due the day before is now a day late, and what the buttons announce says so.
  assert.deepEqual(run.preview(), S.preview(known, 2501));
  assert.deepEqual(run.answer("good"), S.answer(known, "good", 2501));
});
