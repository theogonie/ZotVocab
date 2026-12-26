// The library changes while the tab is open: entries completed, edited,
// trashed, restored, retyped, erased, tagged — in the home screen and in the
// middle of a session.
errors();
await home();
setDay(10);
let item = async title => Zotero.Items.get((await byTitle(title)).id);
let inHand = front => {
  let at = fc.session.queue.findIndex(card => card.front === front);
  fc.session.queue.unshift(...fc.session.queue.splice(at, 1));
  fc.renderReview();
  return fc.session.current;
};
let start = counts();

// ---- An entry is completed ----
let nyctalope = await item("nyctalope");
nyctalope.setField("abstractNote", "Qui voit dans l'obscurité.");
await nyctalope.saveTx();
await until(() => cardOf("nyctalope")?.complete);
same("an entry given a definition becomes a new card, and is no longer to complete",
  [cardOf("nyctalope")?.back, Number(counts().incomplete) - Number(start.incomplete), Number(counts().new) - Number(start.new), counts().total], ["Qui voit dans l'obscurité.", -1, 1, start.total]);

// ---- The card in hand is edited ----
fc.startReview();
let ubuesque = inHand("ubuesque"), total = fc.session.total;
fc.reveal();
let entryItem = Zotero.Items.get(ubuesque.id);
entryItem.setField("abstractNote", "Digne du père Ubu : absurde et cruel à la fois.");
await entryItem.saveTx();
await until(() => shown(fc.answerText).startsWith("Digne du père Ubu"));
same("edited in the library, the card in hand shows its new definition and stays turned",
  [shown(fc.answerText), fc.revealed, fc.session.current.ref, fc.session.total], ["Digne du père Ubu : absurde et cruel à la fois.", true, ubuesque.ref, total]);
entryItem.setField("title", "ubuesque (adj.)");
await entryItem.saveTx();
await until(() => shown(fc.question) === "ubuesque (adj.)");
same("so does its word", shown(fc.question), "ubuesque (adj.)");
entryItem.setField("title", "ubuesque");
await entryItem.saveTx();
await until(() => shown(fc.question) === "ubuesque");

// ---- The card in hand goes to the trash, and comes back ----
entryItem.deleted = true;
await entryItem.saveTx();
await until(() => fc.session.current?.ref !== ubuesque.ref);
same("put in the trash, the card in hand gives way to the next one, unturned, and the session is one card shorter",
  [fc.revealed, visible(fc.answerBox), fc.session.total, !!cardOf("ubuesque"), counts().total], [false, false, total - 1, false, String(Number(start.total) - 1)]);
check("what it had been through stays in the plugin's file", !!Flashcards.shared.state.get(ubuesque.ref, "f"));
entryItem.deleted = false;
await entryItem.saveTx();
await until(() => cardOf("ubuesque"));
same("taken out of the trash it is a card again, with its record", [cardOf("ubuesque").ref, fc.statusOf(cardOf("ubuesque")), counts().total], [ubuesque.ref, "due", start.total]);
same("the session under way is left as it is", fc.session.total, total - 1);

// ---- A card further on changes; an answered card goes away ----
let later = fc.session.queue.at(-1), now = fc.session.current;
fc.reveal();
let laterItem = Zotero.Items.get(later.id);
laterItem.deleted = true;
await laterItem.saveTx();
await until(() => !fc.session.queue.some(card => card.ref === later.ref));
same("a card further on that goes to the trash leaves the session without disturbing the card in hand",
  [fc.session.current.ref, fc.revealed, fc.session.total], [now.ref, true, total - 2]);
laterItem.deleted = false;
await laterItem.saveTx();
await until(() => fc.store.byRef(later.ref));
fc.answer("good");
check("an answer can be taken back", fc.session.canUndo && !fc.undoButton.disabled);
let answered = Zotero.Items.get(now.id);
answered.deleted = true;
await answered.saveTx();
await until(() => !fc.store.byRef(now.ref) && fc.undoButton.disabled);
same("but not the answer to a card that has since gone", [fc.session.canUndo, fc.undoButton.disabled], [false, true]);
answered.deleted = false;
await answered.saveTx();
await until(() => fc.store.byRef(now.ref));

// ---- The last card of a session goes away ----
while (fc.session.queue.length > 1) answerCard("good");
let last = fc.session.current, lastItem = Zotero.Items.get(last.id);
lastItem.deleted = true;
await lastItem.saveTx();
await until(() => fc.screen === "done");
same("when the last card in hand goes to the trash, the session ends", fc.screen, "done");
lastItem.deleted = false;
await lastItem.saveTx();
await until(() => fc.store.byRef(last.ref));
fc.showHome();

// ---- An entry changes type, is erased ----
let before = counts();
let retyped = await item("idiosyncrasie: manière d'être particulière à chaque individu");
retyped.setType(Zotero.ItemTypes.getID("encyclopediaArticle"));
await retyped.saveTx();
await until(() => !cardOf("idiosyncrasie"));
same("an entry turned into another type of item is no longer a card", [!!cardOf("idiosyncrasie"), counts().total], [false, String(Number(before.total) - 1)]);
retyped.setType(Zotero.ItemTypes.getID("dictionaryEntry"));
await retyped.saveTx();
await until(() => cardOf("idiosyncrasie"));
same("turned back, it is one again", counts().total, before.total);
let doomed = await entry({ title: "éphémère", abstractNote: "Qui ne dure qu'un jour." });
await until(() => cardOf("éphémère"));
await doomed.eraseTx();
await until(() => !cardOf("éphémère"));
same("an entry erased for good is gone", [!!cardOf("éphémère"), counts().total], [false, before.total]);

// ---- Tags, notes, other items ----
let tagged = await item("avoir maille à partir");
tagged.addTag("à revoir en priorité");
await tagged.saveTx();
await until(() => fc.store.tags().includes("à revoir en priorité"));
same("a tag given to an entry is offered as a filter", fc.store.tags().includes("à revoir en priorité"), true);
tagged.removeTag("à revoir en priorité");
await tagged.saveTx();
await until(() => !fc.store.tags().includes("à revoir en priorité"));
same("and no longer once removed", fc.store.tags(), ["adjectif", "littérature", "locution", "verbe"]);
let cards = fc.store.cards.size;
let note = new Zotero.Item("note");
note.libraryID = userLibrary;
note.parentID = tagged.id;
note.setNote("<p>Une note sous l'entrée.</p>");
await note.saveTx();
await entry({ title: "Un article : sous-titre", abstractNote: "Résumé." }, { type: "journalArticle" });
await sleep(150);
same("a note under an entry, or an item of another type, changes nothing", [fc.store.cards.size, cardOf("avoir maille à partir").back], [cards, "Avoir un différend, une dispute avec quelqu'un."]);

// ---- In the list ----
fc.showList();
let row = () => [...fc.rowsBox.querySelectorAll(".zfc-row")].find(node => shown(node.querySelector(".zfc-row-front")) === "pusillanime");
let edited = await item("pusillanime");
let original = edited.getField("abstractNote");
edited.setField("abstractNote", "Craintif.");
await edited.saveTx();
await until(() => shown(row()?.querySelector(".zfc-row-back")) === "Craintif.");
same("the list shows an entry as edited", shown(row()?.querySelector(".zfc-row-back")), "Craintif.");
edited.setField("abstractNote", original);
await edited.saveTx();
await until(() => cardOf("pusillanime").back.startsWith("Qui manque"));
fc.showHome();
same("no error was logged", errors(), []);
return results;
