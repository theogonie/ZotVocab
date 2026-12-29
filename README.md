<img src="icons/icon.svg" width="96" height="96" align="right" alt="Logo de ZotVocab : deux cartes posées l'une sur l'autre">

# ZotVocab

ZotVocab transforme les documents de type « Entrée de dictionnaire » d'une bibliothèque Zotero en cartes de révision. Le titre de l'entrée est le mot, son résumé la définition, et l'extension décide chaque jour quelles cartes revoir, en espaçant de plus en plus celles que vous connaissez.

L'extension ne modifie jamais la bibliothèque : elle la lit, et garde le suivi de vos révisions dans un fichier à part.

![L'écran d'accueil : 6 cartes à réviser, 4 nouvelles, 2 entrées à compléter, 24 cartes en tout, et les réglages](docs/images/accueil.png)

*L'accueil de l'onglet « Révision » : ce qui est à faire aujourd'hui, et les réglages.*

## Installation

Il faut Zotero 10 ou Zotero 11.

1. Téléchargez le fichier `.xpi` de la dernière version depuis la page [Releases](https://github.com/theogonie/ZotVocab/releases) du dépôt, ou construisez-le (voir [Construire et tester](#construire-et-tester)).
2. Dans Zotero : Outils → Extensions, roue dentée, « Install Plugin From File… », puis choisissez le fichier.

**Pour installer une nouvelle version à la main**, installez le nouveau fichier par-dessus l'ancien, sans cliquer « Remove » avant. Dans Zotero 10.0.11, retirer une extension puis l'installer de nouveau dans la même fenêtre des extensions la fait disparaître au redémarrage suivant : le retrait reste en attente, et Zotero l'applique à la version qui vient d'être installée. Après un « Remove », cliquez « Undo » ou fermez la fenêtre des extensions avant d'installer.

## Utilisation

L'onglet s'ouvre de trois façons : le menu Outils → ZotVocab, le bouton à droite de la barre d'onglets, ou le raccourci ⇧⌘M (Ctrl+Maj+M sous Windows et Linux).

### Réviser

« Réviser » lance la session du jour. Chaque carte montre d'abord le mot seul.

![Une carte non retournée : le mot « palimpseste » seul, et le bouton « Afficher la réponse »](docs/images/carte-recto.png)

*Une carte avant d'être retournée.*

Espace ou Entrée retourne la carte. Vous jugez alors votre réponse avec l'un des quatre boutons, ou les touches 1 à 4. Chaque bouton indique dans combien de temps la carte reviendrait.

![La même carte retournée : la définition, la source en dessous, et les quatre réponses avec leur délai](docs/images/carte-verso.png)

*La carte retournée : la définition, sa source, le champ Extra en petits caractères, et les quatre réponses.*

| Réponse | Touche | Effet |
| --- | --- | --- |
| À revoir | 1 | La carte revient un peu plus tard dans la même session. |
| Difficile | 2 | Elle revient bientôt, et reviendra un peu plus souvent ensuite. |
| Correct | 3 | Elle revient après un délai qui s'allonge à chaque bonne réponse. |
| Facile | 4 | Elle revient plus tard encore. |

À la fin, un résumé indique le nombre de cartes vues et vos réponses.

![Le résumé de fin de session : 10 cartes révisées, le décompte des quatre réponses, et « Demain : 8 cartes à réviser »](docs/images/fin-de-session.png)

*La fin d'une session.*

### Clavier

| Touche | Action |
| --- | --- |
| Entrée (accueil) | Commencer la révision |
| Espace ou Entrée | Retourner la carte |
| 1, 2, 3, 4 | À revoir, Difficile, Correct, Facile |
| ⌘Z (Ctrl+Z) | Annuler la dernière réponse, même depuis le résumé de fin |
| Échap | Quitter la session ; ce qui a été répondu reste enregistré |
| ← → | Carte précédente ou suivante, en parcours libre |
| ↑ ↓ puis Entrée | Dans la liste : choisir une carte, puis l'afficher dans la bibliothèque |

Les chiffres sont lus d'après la position des touches : sur un clavier français, ils fonctionnent sans la touche Maj.

### Les réglages de l'accueil

- **Bibliothèque** : Ma bibliothèque ou une bibliothèque de groupe. Le choix n'apparaît que s'il y en a plusieurs.
- **Collection** : limite les cartes à une collection et à celles qu'elle contient.
- **Marqueur** : limite les cartes aux entrées portant ce marqueur.
- **Sens** : « Mot → définition » ou « Définition → mot ». Chaque sens a son propre suivi.
- **Nouvelles cartes par jour** : 20 par défaut, de 0 à 500. Les cartes déjà vues ne sont pas limitées.

Ces réglages sont conservés d'une session de Zotero à l'autre.

![Le sens « Définition → mot » : la carte montre la définition, où le mot est remplacé par « […] »](docs/images/sens-inverse.png)

*Le sens « Définition → mot » : le mot cherché est remplacé par « […] » dans sa définition.*

### Parcourir sans noter

« Parcourir sans noter » fait défiler toutes les cartes par ordre alphabétique. Rien n'est enregistré et le calendrier des révisions ne change pas.

### La liste des cartes

« Voir les cartes » affiche toutes les cartes avec leur état et la date de leur prochaine révision. Le champ de recherche lit le mot, la définition, l'auteur, l'ouvrage et les marqueurs, sans tenir compte des accents ni des majuscules. Les boutons filtrent par état. « Afficher dans la bibliothèque » mène à l'entrée dans Zotero.

![La liste des cartes : chaque ligne donne le mot, le début de la définition, l'état et la prochaine date ; à droite, la carte choisie en entier](docs/images/liste.png)

*La liste, avec la carte choisie affichée en entier à droite.*

## Comment une entrée devient une carte

| Dans Zotero | Sur la carte |
| --- | --- |
| Titre | Le mot ou la locution, au recto |
| Résumé | La définition, au verso |
| Auteur, Titre du dictionnaire, Date | La ligne de source sous la définition |
| Extra | En petits caractères sous la source |

- **Titre de la forme « mot : définition »** : le titre est coupé au premier deux-points suivi d'une espace. Ce qui précède est le mot, ce qui suit ouvre la définition, avant le résumé s'il y en a un.
- **Entrée à compléter** : une entrée sans résumé et sans « : » dans le titre n'a rien à faire deviner. Elle n'est pas révisée ; elle est comptée sur l'accueil et listée sous « À compléter ».
- **Entrées ignorées** : celles qui sont dans la corbeille, et les documents d'un autre type.
- **Notes** : les notes rattachées à une entrée ne sont pas affichées.

L'onglet suit la bibliothèque : une entrée ajoutée, modifiée, mise à la corbeille ou restaurée dans Zotero est prise en compte aussitôt, même au milieu d'une session.

## Le calendrier des révisions

L'extension suit le principe de la répétition espacée, à la manière de l'algorithme SM-2.

- **Nouvelle carte** : elle revient après 1 jour (Difficile), 2 jours (Correct) ou 4 jours (Facile).
- **Carte déjà vue** : chaque bonne réponse allonge le délai, d'environ 2,5 fois avec « Correct ». « Difficile » et « Facile » ralentissent ou accélèrent cet allongement pour la suite.
- **Carte oubliée** : « À revoir » la remet en apprentissage. Elle repart de délais courts et s'allongera moins vite.
- **Retard** : une carte revue en retard et encore sue gagne une partie de ce retard.
- **Changement de jour** : à 4 heures du matin. Une révision à 1 heure compte pour la veille.

## Où sont gardées vos révisions

Le suivi est écrit dans un fichier `flashcards/state.json`, dans le répertoire de données de Zotero. Pour l'ouvrir : paramètres de Zotero, section avancée, rubrique « Fichiers et dossiers », bouton « Ouvrir le répertoire de données ».

- **Il reste sur cet ordinateur.** Il n'est pas synchronisé par Zotero : sur un autre ordinateur, les mêmes entrées repartent de zéro. Pour le transporter, copiez le fichier, Zotero fermé.
- **Votre bibliothèque n'est jamais modifiée** : ni champ, ni marqueur, ni note, ni réglage synchronisé.
- **Fichier illisible** : un fichier que l'extension ne comprend pas, ou qu'une version plus récente a écrit, est mis de côté sous un autre nom, dans le même dossier, et le suivi repart de zéro. L'extension vous le signale une fois.
- **Fichier inaccessible** : un fichier qui est là mais ne peut pas être ouvert, ou ne peut pas être mis de côté, est laissé tel quel et n'est jamais écrasé. Vos réponses ne sont alors pas enregistrées jusqu'au redémarrage de Zotero ; un message le dit tant que cela dure.
- **Désinstallation** : le fichier reste en place. Supprimez le dossier `flashcards` pour effacer le suivi.

## Limites

- Zotero 10 et Zotero 11 uniquement : une version plus récente de Zotero désactive l'extension tant qu'elle n'a pas été essayée avec elle. Seul macOS a été essayé.
- Le suivi n'est pas synchronisé entre ordinateurs.
- Une carte restaurée de la corbeille pendant une session ne rejoint pas la session en cours ; elle revient à la suivante.
- Le suivi d'une entrée supprimée reste dans le fichier.
- Le raccourci se change dans l'éditeur de configuration de Zotero, réglage `extensions.zotero.flashcards.shortcutKey` ; il n'y a pas de panneau de préférences.
- L'extension s'appuie sur des éléments internes de Zotero (onglets, base de données) qu'une mise à jour de Zotero peut modifier.

![Une carte retournée en thème sombre](docs/images/theme-sombre.png)

*L'extension suit le thème clair ou sombre de Zotero.*

## Construire et tester

```sh
python3 scripts/build.py          # écrit dist/ZotVocab-0.1.2.xpi
node --test tests/*.test.cjs      # tests unitaires
python3 tests/runtime/run.py      # contrôles dans un vrai Zotero
```

Les contrôles lancent Zotero sans fenêtre, sur un profil et un dossier de données temporaires créés pour l'occasion et coupés du réseau : votre bibliothèque n'est ni lue ni modifiée. Options utiles : `--locale en-US` pour l'interface en anglais, `--zotero <programme>` pour un autre Zotero que celui installé (les contrôles passent dans Zotero 10.0.11 et dans Zotero 11.0), `03 05` pour ne lancer que certains contrôles, `--captures docs/images` pour refaire les captures de cette page. Le vocabulaire des captures et des contrôles est fictif.

Les idées non réalisées sont dans [IDEES.md](IDEES.md).

## Licence

AGPL-3.0-or-later. Voir [LICENSE](LICENSE).
