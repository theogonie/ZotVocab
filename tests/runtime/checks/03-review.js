// A whole session, by keyboard and by mouse: turning, answering, taking an
// answer back, leaving and coming back; what is written, and what is not.
errors();
await home();
let label = (fr, en) => (french ? fr : en);
let today = fc.today();
let before = await snapshot();
// New cards come in the order they were added, and by their word within a second.
let expected = fc.visible.filter(card => card.complete).sort((a, b) => a.added - b.added || a.front.localeCompare(b.front) || a.ref.localeCompare(b.ref));
let front = () => shown(fc.question);
let saved = async ref => {
  await written();
  return (await readState())?.cards?.[ref] ?? null;
};
let answersShown = () => Object.values(fc.answerButtons).map(({ button }) => [...button.children].map(shown).join(" "));
let clipped = () => [...fc.root.querySelectorAll("button")].filter(visible).filter(button => button.scrollHeight > button.clientHeight + 1 || button.getBoundingClientRect().height < 20)
  .map(button => shown(button) + " " + button.clientHeight + "<" + button.scrollHeight);

// ---- Starting ----
win.focus();
fc.focus();
same("the keyboard starts on the button that begins the review", doc.activeElement === fc.startButton, true);
same("no button of the home screen is cut", clipped(), []);
key("Enter");
await until(() => fc.screen === "review");
same("Enter starts the review, with the eight complete cards", [fc.screen, fc.session?.total, fc.session?.queue.map(card => card.front)], ["review", 8, expected.map(card => card.front)]);
same("only the review screen is in view", ["home", "review", "done", "list"].filter(name => visible(fc[name + "Screen"])), ["review"]);
same("the first card shows its word and nothing else", [front(), visible(fc.answerBox), visible(fc.revealButton), visible(fc.answersBox), visible(fc.showButton)],
  [expected[0].front, false, true, false, false]);
same("progress starts at nought", shown(fc.progressText), label("0 sur 8", "0 of 8"));
check("nothing can be taken back yet", fc.undoButton.disabled && !fc.session.canUndo);
same("the keyboard is on the card", doc.activeElement === fc.card, true);

// ---- Turning ----
key("3");
await sleep(30);
same("a digit before the card is turned answers nothing", [front(), fc.revealed, fc.session.finished], [expected[0].front, false, 0]);
// Put the card with the long, sourced definition in hand: the others keep their order.
let wanted = fc.session.queue.findIndex(card => card.front === "palimpseste");
fc.session.queue.unshift(...fc.session.queue.splice(wanted, 1));
fc.renderReview();
let order = fc.session.queue.map(card => card.front);
let unturned = fc.card.getBoundingClientRect();
key(" ");
await until(() => fc.revealed);
same("turned, the card keeps its place and its size", [fc.card.getBoundingClientRect().top, fc.card.getBoundingClientRect().height], [unturned.top, unturned.height]);
check("Space turns the card", fc.revealed && visible(fc.answerBox) && !visible(fc.revealButton) && visible(fc.answersBox) && visible(fc.showButton));
same("the definition keeps its paragraphs and its line break", [fc.answerText.querySelectorAll("p").length, fc.answerText.querySelectorAll("br").length], [2, 1]);
check("it is text, never markup of the entry", !fc.answerText.querySelector("i, b, a, script"));
same("under it, the source: who, in what (as a title), when", [shown(fc.sourceLine), shown(fc.sourceLine.querySelector("cite"))], ["Hélène Vasseur, Carnets de lecture, 1987", "Carnets de lecture"]);
same("and the Extra field in small type", [shown(fc.extraText), parseFloat(win.getComputedStyle(fc.extraText).fontSize) < parseFloat(win.getComputedStyle(fc.answerText).fontSize)],
  ["Vasseur, Hélène. Carnets de lecture. Éditions du Phare, 1987, p. 112.", true]);
same("each answer says when the card would come back, and its key", answersShown(), label(["À revoir bientôt 1", "Difficile 1 j 2", "Correct 2 j 3", "Facile 4 j 4"], ["Again soon 1", "Hard 1 d 2", "Good 2 d 3", "Easy 4 d 4"]));
same("no button of the review screen is cut", clipped(), []);
let box = name => fc.answerButtons[name].button.getBoundingClientRect();
check("the four answers sit side by side under the card, without overlapping what follows",
  box("again").right <= box("hard").left && box("hard").right <= box("good").left && box("good").right <= box("easy").left
  && box("again").top >= fc.card.getBoundingClientRect().bottom && fc.showButton.getBoundingClientRect().top >= box("again").bottom,
  JSON.stringify([box("again"), fc.card.getBoundingClientRect(), fc.showButton.getBoundingClientRect()]));

// ---- Answering by keyboard ----
let palimpseste = cardOf("palimpseste");
key("3");
await until(() => front() === order[1]);
same("3 answers « correct » and brings the next card, unturned", [front(), fc.revealed, visible(fc.answerBox), fc.session.finished, shown(fc.progressText)],
  [order[1], false, false, 1, label("1 sur 8", "1 of 8")]);
same("the answer is in the plugin's file: back in two days", await saved(palimpseste.ref),
  { f: { interval: 2, ease: 2.5, due: today + 2, reps: 1, lapses: 0, first: today, last: today } });
same("the file is the only one in the plugin's folder", await stateFiles(), ["state.json"]);
same("its format is written in it", (await readState()).format, 1);

// A keyboard whose digits need Shift sends another character from the same key.
let second = cardOf(order[1]);
key("Enter");
await until(() => fc.revealed);
check("Enter turns the card too", fc.revealed);
key("&", { code: "Digit1" });
await until(() => front() === order[2]);
same("the key of 1 answers « à revoir » whatever character it sends: the card comes back four cards later",
  [front(), fc.session.finished, fc.session.total, fc.session.queue.map(card => card.front).indexOf(order[1])], [order[2], 1, 8, 4]);
same("a card to see again is being learned: due today, no interval", (await saved(second.ref))?.f, { interval: 0, ease: 2.5, due: today, reps: 0, lapses: 0, first: today, last: today });

// ---- Taking an answer back ----
check("the last answer can be taken back", !fc.undoButton.disabled);
key("z", { meta: true });
await until(() => front() === order[1]);
same("⌘Z brings the card back, unturned, where it was", [front(), fc.revealed, fc.session.queue.map(card => card.front)], [order[1], false, order.slice(1)]);
same("and its answer is gone from the file", await saved(second.ref), null);
key("z", { meta: true });
await until(() => front() === order[0]);
same("again: the first answer is taken back too", [front(), fc.session.finished, await saved(palimpseste.ref), fc.session.canUndo], [order[0], 0, null, false]);
same("the file then holds no card", (await readState()).cards, {});
key("z", { meta: true });
await sleep(50);
same("with nothing left to take back, ⌘Z does nothing here", [front(), fc.screen], [order[0], "review"]);

// ---- Answering by mouse ----
await mouse(fc.card);
await until(() => fc.revealed);
check("a click on the card turns it", fc.revealed);
await mouse(fc.answerButtons.easy.button);
await until(() => front() === order[1]);
same("a click on « facile »: back in four days", [(await saved(palimpseste.ref))?.f.interval, (await saved(palimpseste.ref))?.f.due], [4, today + 4]);
same("after a click the keyboard is back on the card", doc.activeElement === fc.card, true);
await mouse(fc.revealButton);
await until(() => fc.revealed);
check("a click on the button turns the card", fc.revealed);
key("2", { code: "Numpad2" });
await until(() => front() === order[2]);
same("the numeric keypad answers too: « difficile », back tomorrow", (await saved(second.ref))?.f.interval, 1);
await mouse(fc.undoButton);
await until(() => front() === order[1]);
same("the button takes the last answer back", [front(), await saved(second.ref)], [order[1], null]);

// ---- A card to see again, leaving, coming back ----
fc.reveal();
key("1");
await until(() => front() === order[2]);
fc.reveal();
key("3");
await until(() => front() === order[3]);
key("Escape");
await until(() => fc.screen === "home");
same("Escape leaves the session for the home screen", [fc.screen, fc.session], ["home", null]);
same("what was answered stays answered: two cards known, one being learned, five still new",
  counts(), { due: "0", learning: "1", new: "5", incomplete: "2", total: "10" });
same("the session offered now holds the six cards left", shown(fc.startButton), label("Réviser (6)", "Review (6)"));
await mouse(fc.startButton);
await until(() => fc.screen === "review");
same("the card being learned comes first, then the new ones", fc.session.queue.map(card => card.front), [order[1], ...order.slice(3)]);

// ---- To the end ----
let answers = ["good", "hard", "easy", "good", "again", "good"];
for (let answer of answers) {
  key(" ");
  await until(() => fc.revealed);
  key(String(["again", "hard", "good", "easy"].indexOf(answer) + 1));
  await until(() => !fc.revealed);
}
same("a card answered « à revoir » with few left comes back at the end", [fc.screen, fc.session.queue.length, fc.session.finished], ["review", 1, 5]);
key(" ");
await until(() => fc.revealed);
key("3");
await until(() => fc.screen === "done");
same("after the last card, the summary", [fc.screen, ["home", "review", "done", "list"].filter(name => visible(fc[name + "Screen"]))], ["done", ["done"]]);
same("it says how many cards were reviewed", shown(fc.doneCards), label("6 cartes révisées", "6 cards reviewed"));
same("and how they were answered", Object.fromEntries(Object.entries(fc.tallyNodes).map(([name, node]) => [name, shown(node)])), { again: "1", hard: "1", good: "4", easy: "1" });
same("and what comes next", shown(fc.doneNext), label("Demain : 1 carte à réviser.", "Tomorrow: 1 card to review."));
same("no button of the summary is cut", clipped(), []);

key("z", { meta: true });
await until(() => fc.screen === "review");
same("⌘Z on the summary takes the last answer back and returns to its card", [fc.screen, fc.session.queue.length, fc.session.finished], ["review", 1, 5]);
key(" ");
await until(() => fc.revealed);
key("4");
await until(() => fc.screen === "done");
same("the keyboard is on the button that goes back", doc.activeElement === fc.backButton, true);
key("Enter");
await until(() => fc.screen === "home");
same("Enter goes back to the home screen", fc.screen, "home");
same("everything is learned for today", counts(), { due: "0", learning: "0", new: "0", incomplete: "2", total: "10" });
check("nothing is left to start", fc.startButton.disabled && shown(fc.startButton) === label("Réviser", "Review"));
check("the home screen says so, and when the next cards come", shown(fc.homeStatus).startsWith(label("Rien à réviser pour l'instant. Demain : 1 carte à réviser.", "Nothing to review for now. Tomorrow: 1 card to review.")), shown(fc.homeStatus));

// ---- What was written ----
await written();
let state = await readState();
same("the file holds the eight cards, each by its library and item key, asked by their word", [Object.keys(state.cards).sort(), [...new Set(Object.values(state.cards).flatMap(Object.keys))]],
  [expected.map(card => card.ref).sort(), ["f"]]);
check("every card has an interval of whole days and a day to come back", Object.values(state.cards).every(({ f }) => Number.isInteger(f.interval) && f.interval >= 1 && f.due === today + f.interval && f.first === today),
  JSON.stringify(state.cards));
same("nothing else is in the plugin's folder: no half-written file", await stateFiles(), ["state.json"]);
same("not one item, tag, note, collection or setting of the library has changed", await snapshot() === before, true);
same("no error was logged", errors(), []);
return results;
