// Browsing without grading, the list of cards, its search and its filters,
// and the way to an entry in the library: nothing of it writes anything.
errors();
await home();
setDay(10);
let label = (fr, en) => (french ? fr : en);
await written();
let before = await snapshot(), fileBefore = await IOUtils.readUTF8(statePath);
let complete = fc.visible.filter(card => card.complete).map(card => card.front);
let rows = () => [...fc.rowsBox.querySelectorAll(".zfc-row")].sort((a, b) => parseFloat(a.style.top) - parseFloat(b.style.top));
let rowFronts = () => rows().map(row => shown(row.querySelector(".zfc-row-front")));
let rowOf = front => rows().find(row => shown(row.querySelector(".zfc-row-front")) === front);
let search = async text => {
  fc.input.focus();
  fc.input.select();
  if (text) typeKeys(text);
  else key("Backspace");
  await sleep(30);
  return rowFronts();
};

// ---- Browsing without grading ----
win.focus();
await mouse(fc.browseButton);
await until(() => fc.screen === "review");
same("browsing goes through every complete card in alphabetical order", [fc.screen, fc.browse?.cards.map(card => card.front), fc.session], ["review", complete, null]);
same("it says that nothing is recorded", shown(fc.progressText), label(`1 sur ${complete.length} · Parcours libre : rien n'est noté`, `1 of ${complete.length} · Browsing: nothing is recorded`));
same("there are no answers to give and nothing to take back, only the way forward and back",
  [visible(fc.answersBox), visible(fc.undoButton), visible(fc.browseNav), fc.previousButton.disabled, fc.nextButton.disabled], [false, false, true, true, false]);
key(" ");
await until(() => fc.revealed);
same("Space turns the card, and still no answer is asked", [fc.revealed, visible(fc.answerBox), visible(fc.answersBox)], [true, true, false]);
key("3");
key("z", { meta: true });
await sleep(30);
same("digits and ⌘Z do nothing here", [shown(fc.question), fc.revealed], [complete[0], true]);
key(" ");
await until(() => shown(fc.question) === complete[1]);
same("Space again goes to the next card, unturned", [shown(fc.question), fc.revealed], [complete[1], false]);
key("ArrowRight");
key("ArrowRight");
same("→ goes forward", shown(fc.question), complete[3]);
key("ArrowLeft");
same("← goes back", [shown(fc.question), fc.previousButton.disabled], [complete[2], false]);
await mouse(fc.nextButton);
await mouse(fc.previousButton);
same("so do the two buttons", shown(fc.question), complete[2]);
fc.browse.index = complete.length - 1;
fc.renderReview();
key("Enter");
key("Enter");
same("at the last card there is no further to go", [shown(fc.question), fc.nextButton.disabled, fc.revealed], [complete.at(-1), true, true]);
key("Escape");
await until(() => fc.screen === "home");
same("Escape goes back to the home screen", [fc.screen, fc.browse], ["home", null]);
await written();
same("browsing wrote nothing in the plugin's file", await IOUtils.readUTF8(statePath), fileBefore);

// ---- The list ----
await mouse(fc.listButton);
await until(() => fc.screen === "list");
same("the list shows every card of the library, to complete or not, in alphabetical order", [rowFronts(), doc.activeElement === fc.input], [fc.visible.map(card => card.front), true]);
same("it says how many", shown(fc.listCount), label(`${fc.visible.length} cartes`, `${fc.visible.length} cards`));
let statuses = [...new Set(rows().map(row => row.getAttribute("data-status")))].sort();
check("each row carries the word, the start of the definition, its state and, for a card that was answered, the day it comes back",
  rows().every(row => row.children.length === 4 && shown(row.children[2])) && rows().filter(row => row.getAttribute("data-status") === "known").every(row => shown(row.children[3]))
  && rows().filter(row => ["new", "incomplete"].includes(row.getAttribute("data-status"))).every(row => !shown(row.children[3])), rows().map(row => shown(row)));
check("the states in use are among those the plugin knows", statuses.every(status => Flashcards.STATUSES.includes(status)) && statuses.includes("incomplete"), statuses);
same("an entry to complete says so", [rowOf("thaumaturge").getAttribute("data-status"), shown(rowOf("thaumaturge").children[2]), shown(rowOf("thaumaturge").children[1])],
  ["incomplete", label("À compléter", "To complete"), ""]);
same("no button of the list is cut", [...fc.root.querySelectorAll("button")].filter(visible).filter(button => button.scrollHeight > button.clientHeight + 1).map(shown), []);

// Search.
same("the search ignores accents and capitals", await search("SERENDIPITE"), ["sérendipité"]);
same("the count follows", shown(fc.listCount), label(`1 sur ${fc.visible.length}`, `1 of ${fc.visible.length}`));
same("it reads the definitions", await search("parchemin"), ["palimpseste"]);
same("the authors and the works", await search("vasseur"), ["palimpseste", "thaumaturge"]);
same("and the tags", await search("locution"), ["avoir maille à partir"]);
same("several words are all required, in any order", await search("lecture carnets vasseur"), ["palimpseste", "thaumaturge"]);
same("when nothing matches, the list says so", [await search("xyzzy"), visible(fc.listEmpty), shown(fc.listEmpty)], [[], true, label("Aucune carte ne correspond.", "No card matches.")]);
key("Escape");
await sleep(30);
same("Escape empties the search and stays in the list", [fc.input.value, fc.screen, rowFronts().length], ["", "list", fc.visible.length]);

// Filters by state.
let chip = kind => fc.filterButtons.find(button => button.getAttribute("data-filter") === kind);
await mouse(chip("incomplete"));
same("a filter by state: the entries to complete", [rowFronts(), chip("incomplete").getAttribute("aria-pressed"), chip("all").getAttribute("aria-pressed")], [["thaumaturge"], "true", "false"]);
await mouse(chip("new"));
same("the new cards", rowFronts(), fc.visible.filter(card => fc.statusOf(card) === "new").map(card => card.front));
await mouse(chip("due"));
same("the cards to review", rowFronts(), fc.visible.filter(card => fc.statusOf(card) === "due").map(card => card.front));
await mouse(chip("all"));
fc.showHome();
await mouse(fc.incompleteButton);
await until(() => fc.screen === "list");
same("the home screen's link to the entries to complete opens the list on them", [fc.filter, rowFronts()], ["incomplete", ["thaumaturge"]]);

// A card chosen.
await mouse(rowOf("thaumaturge"));
same("a click chooses a row", [rowOf("thaumaturge").hasAttribute("data-selected"), shown(fc.detail.querySelector(".zfc-detail-front"))], [true, "thaumaturge"]);
same("an entry to complete says how to complete it, and where it comes from",
  [shown(fc.detail.querySelector(".zfc-detail-hint")).startsWith(label("Cette entrée n'a pas encore de définition.", "This entry has no definition yet.")), shown(fc.detail.querySelector(".zfc-source"))],
  [true, "Hélène Vasseur, Carnets de lecture, 1987"]);
await mouse(chip("all"));
await mouse(rowOf("atermoyer"));
same("a complete card is shown whole: its four paragraphs, its source", [fc.detail.querySelectorAll(".zfc-answer-text p").length, shown(fc.detail.querySelector(".zfc-source"))],
  [4, "Marc Delorme, Petit lexique des lenteurs, 2003"]);
check("the detail scrolls when the definition is longer than the pane, and never widens it", fc.detail.scrollWidth <= fc.detail.clientWidth + 1);
fc.input.focus();
key("ArrowDown");
same("↓ chooses the next row, even from the search field", [fc.results[fc.results.findIndex(card => card.id === fc.selectedID) - 1]?.front, doc.activeElement === fc.input], ["atermoyer", true]);
key("ArrowUp");
same("↑ the one before", fc.store.cards.get(fc.selectedID).front, "atermoyer");

// ---- To the entry in the library ----
let atermoyer = cardOf("atermoyer");
key("Enter");
await until(() => win.Zotero_Tabs.selectedID === "zotero-pane" && win.ZoteroPane.getSelectedItems(true)[0] === atermoyer.id, 10000);
same("Enter shows the chosen entry in the library, selected", [win.Zotero_Tabs.selectedID, win.ZoteroPane.getSelectedItems(true)], ["zotero-pane", [atermoyer.id]]);
key("m", { meta: true, shift: true });
await until(() => win.Zotero_Tabs.selectedID === fc.tab.id);
same("the shortcut comes back to the tab, where it was left", [win.Zotero_Tabs.selectedID === fc.tab.id, fc.screen, fc.selectedID], [true, "list", atermoyer.id]);
await mouse(rowOf("palimpseste"));
await mouse(fc.detail.querySelector("button[data-action='show']"));
await until(() => win.Zotero_Tabs.selectedID === "zotero-pane" && win.ZoteroPane.getSelectedItems(true)[0] === cardOf("palimpseste").id, 10000);
same("so does the button of the detail", win.ZoteroPane.getSelectedItems(true), [cardOf("palimpseste").id]);
fc.open();
fc.showHome();
fc.startBrowse();
fc.reveal();
let browsed = fc.currentCard();
await mouse(fc.showButton);
await until(() => win.Zotero_Tabs.selectedID === "zotero-pane" && win.ZoteroPane.getSelectedItems(true)[0] === browsed.id, 10000);
same("and the link under a turned card", win.ZoteroPane.getSelectedItems(true), [browsed.id]);
fc.open();
fc.showList();

// Typing, leaving.
fc.rowsBox.focus();
typeKeys("ubu");
await sleep(30);
same("typing with the keyboard on the list goes to the search field", [fc.input.value, rowFronts(), doc.activeElement === fc.input], ["ubu", ["ubuesque"], true]);
key("Escape");
key("Escape");
await until(() => fc.screen === "home");
same("Escape twice: the search is emptied, then the list is left", [fc.screen, fc.queryText], ["home", ""]);
await written();
same("all of this left the library exactly as it was", await snapshot() === before, true);
same("and the plugin's file too", await IOUtils.readUTF8(statePath), fileBefore);

// ---- Many cards ----
let made = [];
await Zotero.DB.executeTransaction(async () => {
  for (let index = 0; index < 400; index++) {
    let one = new Zotero.Item("dictionaryEntry");
    one.libraryID = userLibrary;
    one.setField("title", "mot " + String(index).padStart(3, "0"));
    one.setField("abstractNote", "Définition numéro " + index + ".");
    made.push(await one.save());
  }
});
let total = fc.visible.length + 400;
await until(() => fc.store.cards.size >= 400 && fc.visible.length === total, 20000);
same("four hundred entries added in one go are all read", fc.visible.length, total);
fc.showList();
await sleep(100);
check("the list only puts in the page the rows in view and a few around", rows().length > 5 && rows().length < 60, String(rows().length));
same("its height is that of all the rows", fc.spacer.style.height, `${total * Flashcards.ROW_HEIGHT}px`);
fc.rowsBox.scrollTop = fc.rowsBox.scrollHeight;
await until(() => rowFronts().includes(fc.visible.at(-1).front));
check("scrolled to the end, the last rows are there and the first are gone", rowFronts().includes(fc.visible.at(-1).front) && !rowFronts().includes(fc.visible[0].front) && rows().length < 60);
// The clock of the window: Zotero 11's engine no longer has Cu.now().
let now = () => win.performance.now();
let started = now();
let found = await search("numéro 137");
check("a search among them answers at once", JSON.stringify(found) === JSON.stringify(["mot 137"]) && now() - started < 500, JSON.stringify([found, Math.round(now() - started)]));
await search("");
fc.showHome();
started = now();
fc.renderHome();
check("the home screen counts them without delay", now() - started < 100, String(Math.round(now() - started)));
await Zotero.Items.erase(made);
await until(() => fc.visible.length === total - 400, 20000);
same("erased in one go, they are all gone", fc.visible.length, total - 400);
same("no error was logged", errors(), []);
return results;
