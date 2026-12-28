// The defaults of the plugin's settings. Zotero reads this file when the
// plugin starts; flashcards.js reads and writes the settings under the same
// names, less the "extensions.zotero." that Zotero adds by itself. The tab
// keeps all of them but the last as choices are made in it; the shortcut is
// changed in Zotero's settings editor.
//
// The library reviewed, by its number in Zotero. 0, or a library that is gone:
// the personal library.
pref("extensions.zotero.flashcards.libraryID", 0);
// The collection the cards are limited to; 0 for the whole library.
pref("extensions.zotero.flashcards.collectionID", 0);
// The tag the cards are limited to; empty for every card.
pref("extensions.zotero.flashcards.tag", "");
// "front": the word asks for its definition. "back": the definition asks for
// its word.
pref("extensions.zotero.flashcards.direction", "front");
// How many new cards are started a day, from 0 to 500.
pref("extensions.zotero.flashcards.dailyNew", 20);
// Whether the tab was open when Zotero or the plugin last stopped, to be
// opened again; and whether it was the tab in view, to be selected again.
pref("extensions.zotero.flashcards.tabOpen", false);
pref("extensions.zotero.flashcards.tabActive", false);
// The letter that opens the tab, with Command and Shift on a Mac, Control and
// Shift elsewhere.
pref("extensions.zotero.flashcards.shortcutKey", "M");
