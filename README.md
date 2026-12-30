# BALDR HEART translation and tool
This is a fully AI-made translation of the eroge "Baldr Heart".  
Non-H lines and images were translated using Claude Opus 5.6, H-lines needed Deepseek V4.1 Flash Abliterated for obvious reasons.  
  
Head to releases to download the patch file itself, then just place it in the Baldr Heart installation directory and launch the game.  

Contributions are welcome!  
  
## How to translate

1. Fill in the **English** column of the files in `translation\`. Leave a cell empty to keep that line Japanese. Edit pictures in `images\` (see Pictures).
2. Run `node baldr.js build`.
3. Read `output\report.txt`. Lines marked NOT USED stay Japanese in the game until they are fixed.
4. Close the game and copy `output\Update2.pac` into the game folder. Delete it from there to undo everything.

`node baldr.js export` recreates missing files and never overwrites existing ones.
If the game is not in `C:\EROGE\BALDRHEART`, add its folder at the end of either command, in quotes.

## Files

- `_names.csv`: speaker names. Each one is translated once and used everywhere.
- One CSV per script, in story order. `00月詠` is the opening section; the other story files start with `01茉緒`, `02ユーリ` or `03凪`.
- `_ui_*.csv`: menus and battle text (see below).
- Do not change the ID, Where or Japanese columns. Notes is yours to use.
- Save as CSV in UTF-8.

## Writing lines

| Write | For |
|---|---|
| normal text | Line breaks, voices and other effects are added for you |
| `{1}`, `{2}` | A timed effect in the Japanese line, such as a pause or a change of expression. Put it at the matching point in the English |
| `{life\|reading}` | Small reading text above a word. Optional: plain text is fine too |
| `{n}` | A line break you want to force |

- A message holds 3 lines of 65 characters. Text that doesn't fit is reported, never cut off.
- `{blank}` as the whole English cell hides a text, such as a small reading above a word that is gone.
- `@`, `{` and `}` cannot be used as ordinary characters. Curly quotes, long dashes and accents are converted to plain ones.

## Types

- `line`: dialogue or narration
- `continued`: added to the end of the line before it, sharing its 3 lines
- `radio`: chatter during battles
- `choice`: a story choice
- `caption`: text drawn on the picture. The same sentence usually also appears as a `line` for the backlog, so translate both. Small reading text here has a fixed position and may need rewording
- `notice`: system messages such as the save prompt

## Menus and battle text

Each text appears once per file and is changed everywhere it is used.

| File | Contents |
|---|---|
| `_ui_help` | Button tooltips, feature and tutorial descriptions |
| `_ui_labels` | Feature names. Keyboard key names are listed too, but always stay Japanese: the game looks them up by name and crashes at start-up without them |
| `_ui_weapons`, `_ui_mechs` | Weapon names; mech names, pilots and descriptions |
| `_ui_chapters`, `_ui_chart`, `_ui_music` | Chapter titles, scenario chart summaries, music titles |
| `_ui_navigator`, `_ui_companions` | Lines spoken by the menu guide and the weapon girls |
| `_ui_system` | Update and disc messages |

- Lines are not wrapped for you here, because the box sizes are not known. Use `{n}` for a line break.
- `report.txt` marks text longer than any original in the same place. It is still used, so check it in the game.
- Notes gives the official English name where the game files contain one.
- Tutorial titles, help page names and weapon girl names are missing on purpose: the game uses them to find picture files.

## Pictures

`images\` holds the 240 game pictures with Japanese text. `images.html` shows them all with a short description in English. `images.csv` lists them; keep it, because `export` uses it.

- Edit a picture where it is and save it as PNG, with the same file name. `build` packs every picture that no longer looks like the game's own.
- Keep the file name even if it is Japanese, and keep the width, height and transparent background.
- Menu pictures are sheets of many small labels, and the game cuts each label out by its position. Keep every English label inside the area of the Japanese one, and don't move anything. In lists such as the title menu, start the English at the same left edge as the Japanese; on buttons, centre it.
- To get an original back, delete the file and run `export`.
- Project files of your image editor (such as .psd or .xcf) can stay in `images\`. They are ignored.
- Other menu pictures of the game work too if you add them under their exact file name. Story scenes, character art and battle map pictures are not supported.

Names, honorifics and fixed terms are listed in `terms.md`.
