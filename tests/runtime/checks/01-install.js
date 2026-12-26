// The built plugin installs, starts in the main window and opens its tab on an empty library.
errors();
const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
let install = await AddonManager.getInstallForFile(Zotero.File.pathToFile(XPI));
await install.install();
await until(() => win.ZoteroFlashcards, 15000);
let addon = await AddonManager.getAddonByID(PLUGIN_ID);
check("the plugin is installed and active", addon?.isActive);
same("its version is the one of the manifest", addon?.version, VERSION);
// Its icon, as the list of plugins shows it.
let icon = await new Promise(resolve => {
  let image = new win.Image();
  image.onload = () => resolve([image.naturalWidth, image.naturalHeight]);
  image.onerror = () => resolve(null);
  image.src = addon?.icons?.[48] || "";
});
same("its icon is in the package and can be drawn", [/icons\/icon-48\.png$/.test(addon?.icons?.[48] || ""), icon], [true, [48, 48]]);
fc = win.ZoteroFlashcards;
Flashcards = fc?.constructor;
let controller = fc;
check("a controller is attached to the main window", !!controller && !controller.dead);
same("button, menu entry and shortcut are in place",
  ["zfc-open", "zfc-menu-open", "zfc-key-open"].filter(id => !doc.getElementById(id)), []);
same("nothing that the plugin needs is missing from this Zotero", controller.constructor.missing(win), []);
same("the menu entry of Tools carries the plugin's name and its shortcut", [doc.getElementById("zfc-menu-open").getAttribute("label"), doc.getElementById("zfc-menu-open").getAttribute("key"),
  doc.getElementById("zfc-menu-open").parentNode?.id], ["ZotVocab", "zfc-key-open", "menu_ToolsPopup"]);
same("nothing is written before anything is answered", await stateFiles(), []);
check("the tab is not open before it is asked for", !controller.tab && !doc.getElementById("zfc-root"));

// The shortcut, as the keyboard sends it.
win.focus();
key("m", { meta: true, shift: true });
await until(() => controller.tab && controller.ready, 15000);
check("the shortcut opens the tab and the library is read", !!controller.tab && controller.ready === true);
same("the tab is the selected one", win.Zotero_Tabs.selectedID, controller.tab?.id);
let tab = doc.querySelector(`#tab-bar-container .tab[data-id="${controller.tab?.id}"]`);
same("its title is in Zotero's language", shown(tab?.querySelector(".tab-name")), french ? "Révision" : "Review");
check("it carries the icon of dictionary entries", !!tab?.querySelector(".icon-item-type[data-item-type='dictionaryEntry']"), tab?.innerHTML.slice(0, 400));
check("the tab's content is drawn", visible(controller.root) && controller.root.getBoundingClientRect().width > 400,
  JSON.stringify(controller.root?.getBoundingClientRect()));
same("the home screen is the one in view", [controller.screen, ["home", "review", "done", "list"].filter(name => visible(controller[name + "Screen"]))], ["home", ["home"]]);
same("the context pane stays away", win.getComputedStyle(doc.getElementById("zotero-context-pane")).display, "none");
same("an empty library counts nothing", counts(), { due: "0", learning: "0", new: "0", incomplete: "0", total: "0" });
check("and says what to add, with nothing to start", visible(controller.emptyBox) && controller.startButton.disabled && controller.browseButton.disabled && controller.listButton.disabled,
  shown(controller.emptyBox));
same("the one library there is offers no choice of library", visible(controller.libraryRow), false);
win.Zotero_Tabs.select("zotero-pane");
await sleep(50);
same("back in the library, the context pane rule is lifted", doc.documentElement.hasAttribute("zfc-active"), false);
doc.getElementById("zfc-open").doCommand();
await until(() => win.Zotero_Tabs.selectedID === controller.tab.id);
same("the button of the tab bar brings the tab back", win.Zotero_Tabs.selectedID, controller.tab.id);
same("the state file still does not exist", await stateFiles(), []);
same("no error was logged", errors(), []);
return results;
