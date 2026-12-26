// Days pass, the plugin is restarted, the daily limit holds, and a file that
// cannot be read is put aside without being lost.
errors();
await home();
let label = (fr, en) => (french ? fr : en);
let today = fc.today();
let fileText = () => IOUtils.readUTF8(statePath);
await written();
let recorded = await fileText();
let atEnd = counts();

// ---- Restarted: the file is read back ----
let old = fc;
await restart();
check("disabled then enabled, the plugin has a new controller and the old one is dead", fc !== old && old.dead && !fc.dead);
same("its tab is back by itself, and selected as it was", [!!fc.tab, win.Zotero_Tabs.selectedID === fc.tab?.id, doc.querySelectorAll("#zfc-root").length], [true, true, 1]);
same("the counts are those of before: the record was read from the file", counts(), atEnd);
same("reading the file did not rewrite it", await fileText(), recorded);
same("nothing is said about the file when it reads well", visible(fc.notice), false);

// ---- Days pass ----
setDay(1);
same("the next day, the card answered « difficile » is due", [counts().due, shown(fc.startButton)], ["1", label("Réviser (1)", "Review (1)")]);
setDay(2);
same("the day after, the four answered « correct » as well", counts().due, "5");
setDay(4);
same("on the fourth day all eight are due", [counts().due, counts().new], ["8", "0"]);
setDay(2);
fc.startReview();
let dues = fc.session.queue.map(card => fc.stateOf(card.ref).due - today);
same("a session takes the due cards, the longest overdue first", dues, [1, 2, 2, 2, 2]);
let first = fc.session.current, was = fc.stateOf(first.ref);
fc.reveal();
let preview = fc.session.preview();
check("a card that was known gets longer delays, each answer longer than the one before", preview.again === 0 && was.interval < preview.hard && preview.hard < preview.good && preview.good < preview.easy, JSON.stringify([was, preview]));
same("the buttons show those delays", Object.values(fc.answerButtons).map(({ delay }) => shown(delay)),
  [label("bientôt", "soon"), ...["hard", "good", "easy"].map(name => preview[name] + label(" j", " d"))]);
fc.answer("good");
await written();
same("answered « correct » a day late: its interval grows, it was reviewed twice, its first day stays", fc.stateOf(first.ref),
  { interval: preview.good, ease: 2.5, due: today + 2 + preview.good, reps: 2, lapses: 0, first: today, last: today + 2 });
let lapsed = fc.session.current;
answerCard("again");
same("a known card answered « à revoir » is to learn again: one lapse, a lower ease, due at once",
  fc.stateOf(lapsed.ref), { interval: 0, ease: 2.3, due: today + 2, reps: 0, lapses: 1, first: today, last: today + 2 });
check("it is still in the session", fc.session.queue.includes(lapsed) && fc.session.total === 5);
fc.leave();
same("left there, the home screen counts it as being learned", [counts().learning, counts().due], ["1", "3"]);

// ---- The daily limit ----
for (let [title, abstractNote] of [["vétille", "Chose insignifiante, bagatelle."], ["gabegie", "Désordre né d'une mauvaise gestion."], ["mansuétude", "Disposition à pardonner ; indulgence."],
  ["obséquieux", "Qui porte à l'excès les marques de politesse."], ["quidam", "Personne dont on ignore ou dont on tait le nom."]]) {
  await entry({ title, abstractNote });
}
await until(() => counts().new === "5");
same("five entries added while the tab is open are five new cards", [counts().new, shown(fc.countNodes.new.sub), shown(fc.startButton)],
  ["5", label("5 aujourd'hui", "5 today"), label("Réviser (9)", "Review (9)")]);
same("the limit is twenty new cards a day unless changed", [fc.dailyInput.value, Zotero.Prefs.get("flashcards.dailyNew")], ["20", 20]);
win.focus();
fc.dailyInput.focus();
fc.dailyInput.select();
key("2");
key("Enter");
await until(() => fc.dailyNew === 2);
same("typed in its field and confirmed with Enter, the limit is kept", [fc.dailyNew, Zotero.Prefs.get("flashcards.dailyNew"), fc.screen], [2, 2, "home"]);
same("only two new cards go into today's session, and the home screen says the others wait",
  [shown(fc.countNodes.new.sub), shown(fc.startButton), shown(fc.homeStatus).includes(label("3 nouvelles cartes attendent les jours suivants.", "3 new cards are waiting for the coming days."))],
  [label("2 aujourd'hui", "2 today"), label("Réviser (6)", "Review (6)"), true]);
fc.startReview();
same("the session: the card being learned, the due ones, then the two new", fc.session.queue.map(card => fc.statusOf(card)), ["learning", "due", "due", "due", "new", "new"]);
while (fc.screen === "review") answerCard("good");
fc.showHome();
same("once they are answered no new card is left for today", [counts().new, shown(fc.countNodes.new.sub), fc.startButton.disabled], ["3", label("0 aujourd'hui", "0 today"), true]);
setDay(3);
same("the next day two more are let in", [shown(fc.countNodes.new.sub), fc.allowance()], [label("2 aujourd'hui", "2 today"), 2]);
fc.dailyInput.focus();
fc.dailyInput.select();
typeKeys("999");
key("Enter");
same("a limit beyond the largest is brought back to it, and shown as understood", [fc.dailyNew, fc.dailyInput.value], [500, "500"]);
fc.dailyInput.select();
typeKeys("0");
key("Enter");
same("at nought, no new card is ever started", [fc.dailyNew, fc.allowance(), counts().new], [0, 0, "3"]);
fc.dailyInput.select();
typeKeys("abc");
fc.dailyInput.blur();
same("what is not a number gives the usual limit back", [fc.dailyNew, fc.dailyInput.value], [20, "20"]);
fc.root.focus();

// ---- The day changes at four in the morning ----
let at = (day, hour, minute) => {
  Flashcards.clock = () => new Date(2027, 2, day, hour, minute).getTime();
  return fc.today();
};
same("a review at one in the morning belongs to the evening before; the day changes at four",
  [at(10, 23, 0) - at(10, 12, 0), at(11, 1, 0) - at(10, 12, 0), at(11, 3, 59) - at(10, 12, 0), at(11, 4, 0) - at(10, 12, 0)], [0, 0, 0, 1]);
same("the night the clocks go forward counts for one day like the others", at(29, 12, 0) - at(27, 12, 0), 2);
setDay(3);

// ---- A save that fails ----
await written();
let record = Flashcards.shared.state, write = record.io.write;
record.io.write = async () => { throw new win.Error("disk full (made up)"); };
fc.startReview();
answerCard("good");
await written();
await until(() => visible(fc.notice));
check("when the file cannot be written, the user is told, with the reason", visible(fc.notice) && shown(fc.noticeText).includes("disk full (made up)"), shown(fc.noticeText));
let logged = errors();
check("and the failure is logged", logged.some(error => error.includes("disk full (made up)")), logged);
record.io.write = write;
answerCard("good");
await written();
fc.leave();
same("the next answer that is written takes everything with it, and the message goes", [visible(fc.notice), Object.keys((await readState()).cards).length === record.cards.size], [false, true]);

// ---- A file that cannot be read ----
await written();
let good = await fileText();
await restart(() => IOUtils.writeUTF8(statePath, "{ this is not a state file"));
let files = await stateFiles();
same("a file that cannot be read is put aside under another name, and not written over", [files.length, /^state\.corrupt-\d{8}-\d{6}\.json$/.test(files[0])], [1, true]);
same("put aside as it was", await IOUtils.readUTF8(PathUtils.join(stateFolder, files[0])), "{ this is not a state file");
check("the user is told once, with the name of the file kept", visible(fc.notice) && shown(fc.noticeText).includes(files[0]), shown(fc.noticeText));
same("the record starts afresh: every complete card is new", [counts().due, counts().learning, counts().new], ["0", "0", "13"]);
check("the trouble is logged for whoever looks at the errors", errors().some(error => error.includes("could not be read (corrupt)")));
await mouse(fc.notice.querySelector("button"));
same("closed, the message does not come back", [visible(fc.notice), (fc.renderHome(), visible(fc.notice))], [false, false]);
fc.startReview();
answerCard("good");
await written();
fc.leave();
same("the next answer starts a new file beside the one kept", (await stateFiles()).length, 2);
await restart(() => IOUtils.writeUTF8(statePath, JSON.stringify({ format: 99, cards: { "1/ABCD2345": { f: { interval: 3 } } } })));
let newer = (await stateFiles()).find(name => name.startsWith("state.newer-"));
check("a file written by a later version is put aside too, and the message says so", !!newer && visible(fc.notice) && shown(fc.noticeText).includes(newer)
  && shown(fc.noticeText).includes(label("version plus récente", "newer version")), shown(fc.noticeText));
errors();

// ---- Back to the record of before, for the checks that follow ----
await restart(async () => {
  for (let name of await stateFiles()) await IOUtils.remove(PathUtils.join(stateFolder, name));
  await IOUtils.writeUTF8(statePath, good);
});
setDay(3);
same("the record of before is read again, without a word", [visible(fc.notice), Flashcards.shared.state.cards.size, await stateFiles()], [false, JSON.parse(good).cards ? Object.keys(JSON.parse(good).cards).length : -1, ["state.json"]]);
same("no error was logged", errors(), []);
return results;
