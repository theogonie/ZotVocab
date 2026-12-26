// What is reviewed: a collection, a tag, another library, and the direction
// of the cards; each choice is kept from one session of Zotero to the next.
errors();
await home();
setDay(10);
let label = (fr, en) => (french ? fr : en);
let fronts = () => fc.visible.map(card => card.front);
let collections = Object.fromEntries(Zotero.Collections.getByLibrary(userLibrary, true).map(one => [one.name, one]));
// A menu as it would open: Zotero without a window draws none, so it is filled
// by the event that precedes its opening, and a choice is made by its command.
let menu = name => {
  let popup = doc.getElementById("zfc-menu-" + name);
  popup.dispatchEvent(new win.Event("popupshowing"));
  return [...popup.children];
};
let labels = name => menu(name).map(node => (node.localName === "menuseparator" ? "—" : (node.getAttribute("checked") === "true" ? "✓ " : "") + node.getAttribute("label")));
// The command reaches the menu a moment after it is given.
let pick = async (name, text) => {
  let before = [fc.libraryID, fc.collectionID, fc.tag].join("|");
  menu(name).find(node => (node.getAttribute("label") || "").trim() === text).doCommand();
  await until(() => [fc.libraryID, fc.collectionID, fc.tag].join("|") !== before, 1000);
};
let all = fronts();

// ---- A collection ----
same("the collection menu lists the collections of the library, those inside others set in, the present choice ticked",
  labels("collection"), [label("✓ Toutes les collections", "✓ All collections"), "—", "Divers", "Vocabulaire", "\u2003Verbes"]);
await pick("collection", "Vocabulaire");
same("a collection chosen: its entries and those of the collections inside it", fronts(), ["atermoyer", "avoir maille à partir", "palimpseste", "ubuesque"]);
same("the choice is shown and kept", [shown(fc.collectionButton), fc.collectionID, Zotero.Prefs.get("flashcards.collectionID"), labels("collection")[3]],
  ["Vocabulaire", collections.Vocabulaire.id, collections.Vocabulaire.id, "✓ Vocabulaire"]);
same("the counts are those of the collection", counts().total, "4");
await pick("collection", "Verbes");
same("a collection inside another holds its own entries only", fronts(), ["atermoyer"]);

// ---- A tag ----
await pick("collection", "Vocabulaire");
same("the tag menu lists the tags of the entries", labels("tag"), [label("✓ Tous les marqueurs", "✓ All tags"), "—", "adjectif", "littérature", "locution", "verbe"]);
await pick("tag", "adjectif");
same("collection and tag together", [fronts(), shown(fc.tagButton), Zotero.Prefs.get("flashcards.tag")], [["ubuesque"], "adjectif", "adjectif"]);
await pick("collection", label("Toutes les collections", "All collections"));
same("the tag alone", fronts(), ["pusillanime", "ubuesque"]);
fc.startReview();
let queued = fc.session.queue.map(card => card.front);
check("a session holds only what the filters let through", queued.length > 0 && queued.every(front => ["pusillanime", "ubuesque"].includes(front)), queued);
fc.leave();
fc.showList();
same("so does the list", [...fc.rowsBox.querySelectorAll(".zfc-row-front")].map(shown), ["pusillanime", "ubuesque"]);
fc.showHome();
await pick("collection", "Divers");
same("a collection and a tag that share no entry: the home screen says so, and nothing can be started",
  [fronts(), visible(fc.emptyBox), shown(fc.emptyText), fc.startButton.disabled, fc.browseButton.disabled],
  [[], true, label("Aucune entrée de dictionnaire dans cette collection ou avec ce marqueur.", "No dictionary entry in this collection or with this tag."), true, true]);
await pick("tag", label("Tous les marqueurs", "All tags"));
same("without the tag, the collection has its entry", fronts(), ["acrimonie"]);

// ---- Kept, and a collection that goes away ----
await pick("tag", "littérature");
await pick("collection", "Vocabulaire");
await restart();
setDay(10);
same("collection and tag are those of before the restart", [fc.collectionID, fc.tag, shown(fc.collectionButton), shown(fc.tagButton), fronts()],
  [collections.Vocabulaire.id, "littérature", "Vocabulaire", "littérature", ["palimpseste"]]);
await pick("tag", label("Tous les marqueurs", "All tags"));
await pick("collection", "Divers");
await collections.Divers.eraseTx();
await until(() => fc.collectionID === 0);
same("a chosen collection that is deleted gives way to the whole library", [fc.collectionID, Zotero.Prefs.get("flashcards.collectionID"), shown(fc.collectionButton), fronts()],
  [0, 0, label("Toutes les collections", "All collections"), all]);

// ---- Another library ----
same("with one library there is no choice of library to show", visible(fc.libraryRow), false);
let group = new Zotero.Group();
group.id = 987654;
group.name = "Groupe d'essai";
group.description = "";
group.editable = true;
group.filesEditable = true;
group.version = 1;
await group.saveTx();
let groupLibrary = group.libraryID;
let shared = await collection("Partagé", { libraryID: groupLibrary });
await entry({ title: "apophtegme", abstractNote: "Parole mémorable ayant valeur de maxime." }, { libraryID: groupLibrary, collections: [shared.id], tags: ["groupe"] });
await entry({ title: "truisme : vérité d'évidence" }, { libraryID: groupLibrary });
await sleep(100);
same("entries of another library are not cards of this one", fronts(), all);
await until(() => visible(fc.libraryRow));
same("with a second library, the choice is offered", [visible(fc.libraryRow), labels("library")], [true, ["✓ " + Zotero.Libraries.get(userLibrary).name, "Groupe d'essai"]]);
await pick("collection", "Vocabulaire");
await pick("library", "Groupe d'essai");
await until(() => fc.ready && fc.libraryID === groupLibrary);
same("the other library chosen: its entries, and the filters of the first one are let go",
  [fronts(), fc.collectionID, fc.tag, Zotero.Prefs.get("flashcards.libraryID"), shown(fc.libraryButton), labels("collection").at(-1), labels("tag").at(-1)],
  [["apophtegme", "truisme"], 0, "", groupLibrary, "Groupe d'essai", "Partagé", "groupe"]);
same("nothing of it has been reviewed, whatever was in the first library", counts(), { due: "0", learning: "0", new: "2", incomplete: "0", total: "2" });
let state = Flashcards.shared.state;
let introduced = state.introduced(userLibrary, "f", fc.today());
fc.startReview();
let groupCard = fc.session.current;
answerCard("easy");
fc.leave();
await written();
same("its cards are recorded under their own library", [groupCard.ref.startsWith(groupLibrary + "/"), (await readState()).cards[groupCard.ref]?.f.interval], [true, 4]);
same("the day's new cards are counted for each library apart", [state.introduced(groupLibrary, "f", fc.today()), state.introduced(userLibrary, "f", fc.today())], [1, introduced]);
await restart();
setDay(10);
same("the library chosen is kept too", [fc.libraryID, fronts()], [groupLibrary, ["apophtegme", "truisme"]]);
await pick("library", Zotero.Libraries.get(userLibrary).name);
await until(() => fc.ready && fc.libraryID === userLibrary);
same("back to the first library", fronts(), all);
let gone = await collection("Passagère", { libraryID: groupLibrary });
await pick("library", "Groupe d'essai");
await until(() => fc.ready && fc.libraryID === groupLibrary);
await gone.eraseTx();
await group.eraseTx();
await until(() => fc.ready && fc.libraryID === userLibrary);
same("a chosen library that is deleted gives way to the personal one, and the choice of library goes with it",
  [fc.libraryID, Zotero.Prefs.get("flashcards.libraryID"), fronts(), visible(fc.libraryRow)], [userLibrary, userLibrary, all, false]);
check("the record of its cards stays in the file, should the library come back", !!Flashcards.shared.state.get(groupCard.ref, "f"));

// ---- The other direction ----
let forward = counts();
let complete = fc.visible.filter(card => card.complete).length;
same("the direction is word → definition unless changed", [fc.direction, fc.directionButtons.map(button => button.hasAttribute("data-current"))], ["front", [true, false]]);
await mouse(fc.directionButtons[1]);
same("the other direction chosen with the mouse, and kept", [fc.direction, Zotero.Prefs.get("flashcards.direction"), fc.directionButtons.map(button => button.getAttribute("aria-pressed"))], ["back", "back", ["false", "true"]]);
same("in that direction every complete card is new: each direction has its own record", [counts().new, counts().due, counts().learning], [String(complete), "0", "0"]);
fc.startReview();
let acrimonie = fc.session.queue.findIndex(card => card.front === "acrimonie");
fc.session.queue.unshift(...fc.session.queue.splice(acrimonie, 1));
fc.renderReview();
check("the question is the definition, with the word itself struck out of it",
  shown(fc.question).startsWith("mauvaise humeur qui s'exprime") && shown(fc.question).includes("avec […].") && !shown(fc.question).includes("acrimonie"), shown(fc.question));
check("it is set as a text to read, not as a headword", parseFloat(win.getComputedStyle(fc.question).fontSize) <= 20 && win.getComputedStyle(fc.question).fontWeight === "400");
key(" ");
await until(() => fc.revealed);
same("turned, the card gives the word, as large as a headword", [shown(fc.answerText), parseFloat(win.getComputedStyle(fc.answerText).fontSize) >= 28, visible(fc.sourceLine)], ["acrimonie", true, true]);
let card = fc.session.current, forwardState = state.get(card.ref, "f");
key("3");
await until(() => !fc.revealed);
fc.leave();
await written();
let both = (await readState()).cards[card.ref];
same("the answer is recorded for that direction, and the other direction is left as it was", [both.b.interval, both.b.first, JSON.stringify(both.f)], [2, fc.today(), JSON.stringify(forwardState)]);
await restart();
setDay(10);
same("the direction is kept from one session of Zotero to the next", fc.direction, "back");
await mouse(fc.directionButtons[0]);
same("back in the first direction, the counts are those of before", [fc.direction, counts()], ["front", forward]);
same("no error was logged", errors(), []);
return results;
