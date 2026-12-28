// The pictures of the README, taken in the test Zotero after 01 and 02 have
// run: more made-up vocabulary is added, a few days of reviews are played,
// and each screen is drawn in turn. Run with: run.py --captures docs/images
errors();
win.resizeTo(1180, 740);
await home();
let [vocabulary] = Zotero.Collections.getByLibrary(userLibrary).filter(one => one.name === "Vocabulaire");
let more = [
  ["anacoluthe", "Rupture dans la construction d'une phrase : la syntaxe commencée n'est pas menée à son terme.", "Hélène Vasseur", "Carnets de lecture", "1987", "littérature"],
  ["céruléen", "D'un bleu de ciel, intense et profond.", "", "Nuancier des écrivains", "1971", "adjectif"],
  ["déréliction", "État d'abandon et de solitude morale complète.", "Marc Delorme", "Petit lexique des lenteurs", "2003", "littérature"],
  ["en catimini", "En cachette, discrètement.", "", "Locutions d'autrefois", "", "locution"],
  ["faconde", "Grande facilité de parole, souvent jugée excessive.", "Hélène Vasseur", "Carnets de lecture", "1987", "littérature"],
  ["hapax", "Mot ou tournure dont on ne connaît qu'un seul exemple dans un corpus donné.", "Jeanne Auber", "Mots rares", "1996", "littérature"],
  ["irénique", "Qui cherche la paix et l'apaisement des querelles, en particulier entre confessions.", "", "Mots rares", "1996", "adjectif"],
  ["logorrhée", "Flux de paroles inutiles et incoercible.", "Jeanne Auber", "Mots rares", "1996", "littérature"],
  ["mettre à l'encan", "Vendre aux enchères ; par extension, livrer au plus offrant.", "", "Locutions d'autrefois", "", "locution"],
  ["oblat", "Personne qui s'est donnée à un monastère sans prononcer de vœux.", "Paul Lemaire", "Glossaire des cloîtres", "1962", "littérature"],
  ["procrastiner", "Remettre au lendemain ce qui pourrait être fait le jour même.", "Marc Delorme", "Petit lexique des lenteurs", "2003", "verbe"],
  ["sibyllin", "Dont le sens est obscur, énigmatique, comme les oracles de la sibylle.", "Hélène Vasseur", "Carnets de lecture", "1987", "adjectif"],
  ["tomber en quenouille", "Passer par succession entre les mains d'une femme ; par extension, être laissé à l'abandon.", "", "Locutions d'autrefois", "", "locution"],
  ["vespéral", "Du soir ; qui a rapport au soir.", "Paul Lemaire", "Glossaire des cloîtres", "1962", "adjectif"]
];
for (let [title, abstractNote, author, dictionaryTitle, date, tag] of more) {
  let [firstName, ...last] = author.split(" ");
  await entry({ title, abstractNote, dictionaryTitle, date }, { creators: author ? [[firstName, last.join(" ")]] : [], tags: [tag], collections: [vocabulary.id] });
}
await until(() => fc.store.cards.size === 24 && counts().total === "24");

// The first tab reads as the library does when nothing in particular is chosen.
await win.ZoteroPane.collectionsView.selectLibrary(userLibrary);

// Three days of reviews, six new cards a day, answered as someone would.
let today = fc.today(), record = Flashcards.shared.state;
fc.setDailyNew(6);
let pattern = ["good", "good", "easy", "again", "good", "hard", "good", "good", "easy", "good"];
for (let day = -3; day < 0; day++) {
  setDay(day);
  fc.startReview();
  for (let turn = 0; fc.screen === "review" && turn < 200; turn++) answerCard(pattern[turn % pattern.length]);
  fc.showHome();
}
// Two cards of the pictures are due when the pictures need them.
let due = (front, day) => record.set(cardOf(front).ref, "f", { interval: 3, ease: 2.5, due: day, reps: 2, lapses: 0, first: today - 3, last: day - 3 });
// Bring a card to the front of the session, for it to be the one in the picture.
let inHand = front => {
  let at = fc.session.queue.findIndex(card => card.front === front);
  fc.session.queue.unshift(...fc.session.queue.splice(at, 1));
  fc.renderReview();
};
due("palimpseste", today);
due("atermoyer", today + 1);
setDay(0);
fc.setDailyNew(5);
await written();
fc.root.focus();
await shot("accueil");

// The list, one card chosen.
fc.showList();
fc.select(cardOf("palimpseste").id, { reveal: true });
fc.root.focus();
await shot("liste");

// A card, its word showing; then turned.
fc.showHome();
fc.startReview();
inHand("palimpseste");
await shot("carte-recto");
fc.reveal();
await shot("carte-verso");

// The end of a session.
for (let turn = 0; fc.screen === "review" && turn < 200; turn++) answerCard(pattern[(turn + 4) % pattern.length]);
await shot("fin-de-session");

// The other way round: the definition asks for the word.
fc.showHome();
fc.setDirection("back");
fc.startReview();
inHand("acrimonie");
await shot("sens-inverse");
fc.showHome();
fc.setDirection("front");

// Dark theme, the day after.
Services.prefs.setIntPref("browser.theme.toolbar-theme", 0);
await until(() => win.matchMedia("(prefers-color-scheme: dark)").matches, 5000);
check("the dark theme is on", win.matchMedia("(prefers-color-scheme: dark)").matches);
setDay(1);
fc.startReview();
inHand("atermoyer");
fc.reveal();
await shot("theme-sombre");
fc.showHome();
Services.prefs.clearUserPref("browser.theme.toolbar-theme");
same("no error was logged", errors(), []);
return results;
