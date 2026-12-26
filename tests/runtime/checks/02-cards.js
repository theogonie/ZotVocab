// Made-up dictionary entries become cards while the tab is open; what is not an entry does not.
errors();
await home();
let vocabulary = await collection("Vocabulaire");
let verbs = await collection("Verbes", { parentID: vocabulary.id });
let other = await collection("Divers");

// A word with its definition in several paragraphs, an author, a work, a date.
await entry({
  title: "palimpseste",
  abstractNote: "Parchemin dont on a gratté la première écriture pour y écrire un nouveau texte.\n\nPar extension : œuvre dont l'état présent laisse deviner des états antérieurs.\nSe dit aussi d'une ville, d'un paysage.",
  dictionaryTitle: "Carnets de lecture", date: "1987", publisher: "Éditions du Phare", pages: "112",
  extra: "Vasseur, Hélène. Carnets de lecture. Éditions du Phare, 1987, p. 112."
}, { creators: [["Hélène", "Vasseur"]], tags: ["littérature"], collections: [vocabulary.id] });
// A phrase, with neither author nor date.
await entry({ title: "avoir maille à partir", abstractNote: "Avoir un différend, une dispute avec quelqu'un.", dictionaryTitle: "Locutions d'autrefois" },
  { tags: ["locution"], collections: [vocabulary.id] });
// Word and meaning in the title, nothing else.
await entry({ title: "sérendipité : art de trouver ce qu'on ne cherchait pas" }, { tags: ["littérature"] });
// The same, as English writes it.
await entry({ title: "idiosyncrasie: manière d'être particulière à chaque individu" });
// Word and meaning in the title, and a summary as well.
await entry({ title: "acrimonie : mauvaise humeur qui s'exprime par des propos acerbes", abstractNote: "« Il répondit avec acrimonie. »", date: "mars 1996" },
  { creators: [["Paul", "Lemaire"], ["Jeanne", "Auber"]], collections: [other.id] });
// Nothing to put on the back.
await entry({ title: "nyctalope" });
await entry({ title: "thaumaturge", dictionaryTitle: "Carnets de lecture", date: "1987" }, { creators: [["Hélène", "Vasseur"]] });
// Markup and entities in the summary.
await entry({ title: "pusillanime", abstractNote: "<p>Qui manque d'audace, craint le risque.</p><p>Ex. : <i>un esprit pusillanime</i> &amp; timor&eacute;.</p>" }, { tags: ["adjectif"] });
// A long definition, in a collection inside another.
await entry({
  title: "atermoyer",
  abstractNote: ["Différer, remettre à plus tard par des faux-fuyants ; chercher à gagner du temps.", "Le mot vient de l'ancien français « termoier », vendre à terme, et s'est d'abord dit du débiteur qui obtient un délai de son créancier avant de prendre le sens, plus général, de tergiverser.",
    "On atermoie devant une décision qui coûte : le verbe garde quelque chose du calcul de celui qui espère que le temps arrangera ce qu'il n'ose pas trancher lui-même, et qui multiplie pour cela les prétextes, les consultations, les reports.", "Synonymes : tergiverser, temporiser, lanterner."].join("\n\n"),
  dictionaryTitle: "Petit lexique des lenteurs", date: "2003-05-17"
}, { creators: [["Marc", "Delorme"]], tags: ["verbe"], collections: [verbs.id] });
await entry({ title: "ubuesque", abstractNote: "D'un comique grotesque et cruel ; d'une absurdité qui confine au cauchemar." }, { tags: ["adjectif"], collections: [vocabulary.id] });
// In the trash.
let trashed = await entry({ title: "thuriféraire", abstractNote: "Flatteur, encenseur." });
trashed.deleted = true;
await trashed.saveTx();
// Not dictionary entries.
let book = await entry({ title: "Traité des couleurs : essai", abstractNote: "Un livre." }, { type: "book" });
let childNote = new Zotero.Item("note");
childNote.libraryID = userLibrary;
childNote.parentID = book.id;
childNote.setNote("<p>mot : définition</p>");
await childNote.saveTx();

await until(() => fc.store.cards.size === 10 && counts().total === "10");
let fronts = fc.visible.map(card => card.front);
same("ten entries are cards, in alphabetical order whatever the accents; the trashed one and the book are not",
  fronts, ["acrimonie", "atermoyer", "avoir maille à partir", "idiosyncrasie", "nyctalope", "palimpseste", "pusillanime", "sérendipité", "thaumaturge", "ubuesque"]);
same("the home screen counts them: eight to learn, two to complete", counts(), { due: "0", learning: "0", new: "8", incomplete: "2", total: "10" });

let palimpseste = cardOf("palimpseste");
same("a word and its definition: the title in front, the summary behind with its paragraphs and line breaks",
  [palimpseste.front, palimpseste.back.split("\n\n").length, palimpseste.back.split("\n").length], ["palimpseste", 2, 4]);
same("its source line: who, in what, when", [palimpseste.author, palimpseste.work, palimpseste.year], ["Hélène Vasseur", "Carnets de lecture", "1987"]);
same("its Extra field", palimpseste.extra, "Vasseur, Hélène. Carnets de lecture. Éditions du Phare, 1987, p. 112.");
same("its tags and collections", [palimpseste.tags, palimpseste.collections], [["littérature"], [vocabulary.id]]);
same("a title « word : meaning » is split", [cardOf("sérendipité")?.back, cardOf("sérendipité")?.complete], ["art de trouver ce qu'on ne cherchait pas", true]);
same("so is « word: meaning »", cardOf("idiosyncrasie")?.back, "manière d'être particulière à chaque individu");
same("with a summary too, the meaning of the title comes first", cardOf("acrimonie")?.back, "mauvaise humeur qui s'exprime par des propos acerbes\n\n« Il répondit avec acrimonie. »");
same("two authors and a date in words", [cardOf("acrimonie")?.author, cardOf("acrimonie")?.year], ["Paul Lemaire, Jeanne Auber", "1996"]);
same("a full date gives its year", cardOf("atermoyer")?.year, "2003");
same("markup and entities of a summary are read as text", cardOf("pusillanime")?.back, "Qui manque d'audace, craint le risque.\n\nEx. : un esprit pusillanime & timoré.");
same("entries with nothing for the back are to complete, source or not", [cardOf("nyctalope")?.complete, cardOf("thaumaturge")?.complete, cardOf("thaumaturge")?.work], [false, false, "Carnets de lecture"]);
check("each card is known by its library and its item key", /^\d+\/[A-Z0-9]{8}$/.test(palimpseste.ref) && palimpseste.ref === `${userLibrary}/${Zotero.Items.get(palimpseste.id).key}`, palimpseste.ref);
check("the date an entry was added is read", Math.abs(palimpseste.added - Date.now()) < 3600000, String(palimpseste.added));

same("the start button says how many cards a session holds", shown(fc.startButton), french ? "Réviser (8)" : "Review (8)");
check("the cards can be started, browsed and listed", !fc.startButton.disabled && !fc.browseButton.disabled && !fc.listButton.disabled && !visible(fc.emptyBox));
same("the entries to complete have their own link", [visible(fc.incompleteButton), shown(fc.incompleteButton)], [true, french ? "2 entrées à compléter" : "2 entries to complete"]);
same("the tags offered are those of the entries", fc.store.tags(), ["adjectif", "littérature", "locution", "verbe"]);
same("still no state file: reading the library writes nothing", await stateFiles(), []);
same("no error was logged", errors(), []);
return results;
