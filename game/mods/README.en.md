# Writing a data pack (mod)

[简体中文](README.md)

A data pack is JSON only. It adds cities, roads, houses (factions) and officers, or changes the opening state of the original cities and officers. It cannot run scripts or change the rules' formulas, and it needs no art pipeline.

A pack is a folder under `mods/`; the folder's name is the pack's id. See [`sample-cities/`](sample-cities/) for a model.

```
mods/<id>/
  pack.json            required
  cities.json          new cities, or the opening numbers of original ones
  roads.json           new roads
  factions.json        new houses
  officers.json        new officers, or the opening numbers of original ones
  locales/
    zh-Hans.json       names in Simplified Chinese
    en.json            names in English
    ja.json            names in Japanese (optional)
```

The data files hold only **symbols** (keys) and numbers, never names: the names of cities, officers, houses, seats and of the pack itself are in `locales/<locale>.json`. This is pack format 2 (`"game": 2`).

Check the pack, then register it:

```bash
node game/tools/check_pack.mjs game/mods/<id>
node game/tools/check_pack.mjs --all --index
```

`--index` rewrites `mods/index.json`, the list the title screen's data pack menu reads (with each pack's name in every language it wrote one in). In the browser you can also open `?pack=<id>` directly.

When a pack fails its checks the game starts without it, and the title screen's notice lists only the first 12 problems. Run `check_pack.mjs` above to see them all.

Data packs are still experimental: since 0.3.7 the title screen shows the data pack button only with `?packs` in the address, or while a pack is installed (so you can switch back to the base game).

The desktop build reads packs from "Documents/Three Kingdoms HD-2D/mods/", but cannot select them while the button is hidden. The Android build only has the packs shipped with the game.

## Symbols and names

Every city, officer and house a pack adds needs a `key`: a lowercase letter first, then only lowercase letters, digits and `_`, at most 60 characters, e.g. `kuai_ji`, `gou_jian`, `yue`. A key is unique within its kind and may not repeat one of the original game's.

The names go in `locales/<locale>.json`, for `zh-Hans`, `en` and `ja`:

```json
{
  "pack.name": "Sample: more cities",
  "pack.description": "Adds the commanderies Kuaiji and Yuzhang and three roads to the original map: a model for writing a data pack.",
  "city.kuai_ji": "Kuaiji",
  "seat.kuai_ji": "Shanyin (Shaoxing)",
  "officer.gou_jian": "Gou Jian",
  "faction.yue": "Yue"
}
```

- Only these entries are allowed: `pack.name`, `pack.description`, and `city.<key>`, `seat.<key>` (a new city's seat), `officer.<key>` and `faction.<key>` for what the pack adds. A pack cannot rename the original cities, officers or houses; `check_pack.mjs` reports any other entry as a typo.
- `pack.name` is required, and every new city, officer and house needs a name in at least one language.
- A name missing in the player's language falls back to the Simplified Chinese one, then the English one, then the key itself. Write at least Simplified Chinese and English. Traditional Chinese needs nothing of its own: the game converts the Simplified names.
- Names are 1–24 characters, a seat (`seat.<key>`) at most 200, `pack.description` at most 200; none may contain `< > & " \` \\`. An apostrophe is fine (`Chang'an`).

## References: a key or a number

Wherever a city, an officer or a house is meant, write its key (`"luo_yang"`, `"guan_yu"`, `"liu_bei"`) or its number. The original game's keys are in `game/locales/en/` (`city.json`, `officer.json`, `faction.json`: the entry `city.luo_yang` is the key `luo_yang`). The original houses are keyed by their opening ruler: `dong_zhuo` 0, `yuan_shao` 1, `cao_cao` 2, `sun_ce` 3, `liu_bei` 4, `liu_zhang` 5, `ma_teng` 6.

New cities, officers and houses are numbered in the order they appear: cities from 30, officers from 237, houses from 8 (7 is "no ruler" and stays empty).

Always refer to an original city by its original key (`you_zhou` Youzhou, `jing_zhou` Jingzhou, `xi_ping_guan` Xiping Pass), whatever the player has set under System → Place names (original or historical): that switch only changes the name shown (Youzhou shows as Beiping), so a pack loads under both settings. A new city may take the symbol of a historical name (another city keyed `shou_chun`, Shouchun, say); the original city then keeps its original name (Yangzhou) under the historical setting too, so no two cities share a name.

Every record, and `pack.json`, may carry a `note`: a remark for yourself that the game does not read.

## pack.json

```json
{ "id": "my-pack", "version": "1.0.0", "author": "Your name", "game": 2 }
```

- `id`: the folder's name; lowercase letters, digits and `-`.
- `version`: `major.minor` or `major.minor.patch`. A saved game records the pack's version and loads only while the **major version** is the same. Raise the minor version when you only add things; when you remove or change cities, officers or roads, old saves no longer fit, so raise the major version.
- `author`: the author.
- `game`: the pack format, now `2`. `1` is the old format, which still loads (see the end of this page).
- `regions`: optional, the official extension regions the pack uses (only `japan` so far, see below).

The pack's name and one-line description are not written here but in `locales/<locale>.json` as `pack.name` and `pack.description`.

## cities.json

```json
{
  "add": [
    { "key": "kuai_ji", "lon": 120.48, "lat": 29.85, "tier": "county", "like": "jian_an",
      "calamity": "flood", "faction": "sun_ce", "gold": 180, "rice": 260 }
  ],
  "edit": [
    { "city": "luo_yang", "gold": 900, "faction": "cao_cao" }
  ]
}
```

New cities (`add`):

| Field | Required | Meaning |
|---|---|---|
| `key` | yes | The city's symbol; its name is `city.<key>` in `locales/<locale>.json` |
| `lon`, `lat` | yes | The seat's longitude and latitude, on land of the original sand table (97.5–125°E, 20–43°N) or of a declared region; the city's whole footprint must stay off sea, rivers and lakes, at least 0.9 squares (about one degree of latitude) from any other city. Trees and villages under it make way by themselves; `check_pack.mjs` warns when it sits on a mountain range of the sand table, better move it onto flat ground |
| `tier` | yes | Model: `capital`, `major` (provincial seat), `county`, `pass` |
| `style` | no | The city model's style: `han` (default), `japan` (Sengoku Japan), `korea` (Joseon Korea). Looks only: footprint and rules follow `tier`; original cities cannot change it |
| `like` | yes | The **original** city whose battlefield, deployment and villages it borrows: its wars are fought on that city's field |
| `faction` | no | Opening owner; none means no ruler. An owned city must have officers, an unowned one may not |
| `calamity` | no | `drought` or `flood` city; none means neither |
| `gold` `rice` `pop` `land` `industry` `disaster` `gov` `reserve` `treasure` | no | Opening numbers, from the `like` city when left out |
| `facilities` `rice_rate` `shop` `field_shop` `ai_shop` | no | Facilities, rice prices and shops, from `like` when left out |
| `search` | no | The officers a search in this city can find, in order |

The seat's description is `seat.<key>` in `locales/<locale>.json`; without one the city's own name is shown.

Original cities (`edit`): name the city with `city`; only `faction` and the opening numbers above can change. **The position cannot**: an original city's pad and fields are painted into the sand table's ground, and would stay behind.

## roads.json

```json
[["kuai_ji", "jian_ye"], ["kuai_ji", "jian_an"]]
```

Roads run both ways. A pack may add roads to original cities but not remove the original roads. Every city must be connected to all the others. A road across the sea is drawn as a dashed sea route. The strategy map shows roads only on demand: the Roads button shows them all, and a selected city shows its roads to its neighbours.

## factions.json

```json
[
  { "key": "yue", "ruler": "gou_jian", "like": "sun_ce", "colors": { "flag": "#20a088", "land": "#26b89a" },
    "succession": ["fan_li"], "join": [], "prefer": ["xi_shi"] }
]
```

| Field | Required | Meaning |
|---|---|---|
| `key` | yes | The house's symbol; its name is `faction.<key>` in `locales/<locale>.json` (the game usually shows the ruler's name, the house's own only after it falls) |
| `ruler` | yes | The ruler: in one of the house's cities at the start, and not another house's ruler |
| `like` | yes | The original house whose AI temperament it borrows (leaning to war or to development, when it moves troops): an original house's key or 0–6 |
| `colors` | yes | `flag` (banners and name plates) and `land` (territory tint), both `#rrggbb` |
| `troops` | no | How this house's soldiers look in melee, looks only, never rules: `soldier` (infantry) may be `hillman` or `ashigaru`, `cavalry` may be `elephant` or `steppe`, e.g. `{ "soldier": "ashigaru", "cavalry": "steppe" }`; kinds left out look as in the original. An officer can have his own `troops` (see officers.json), which win for the kinds he names. These pictures are only in the open-source repository; the desktop and Android packages do not include them and show the original kinds |
| `succession` | no | Who succeeds the ruler first when he dies, in order |
| `join` | no | Officers who come to serve in the ruler's city when their year comes, in order |
| `prefer` | no | Officers who favour this house: more likely to join when its search finds them |

At most 8 new houses. Players can start the game as a new house on the title screen.

## officers.json

```json
{
  "add": [
    { "key": "gou_jian", "like": "sun_ce", "city": "kuai_ji", "war": 80, "int": 75, "virtue": 85, "loyalty": 100 },
    { "key": "xi_shi", "like": "lu_xun", "city": "kuai_ji", "appear": "search", "year": 190 },
    { "key": "wu_zixu", "like": "taishi_ci", "appear": "join", "faction": "yue", "year": 191, "army": "water" }
  ],
  "edit": [
    { "officer": "guan_yu", "war": 100 },
    { "officer": "zhang_fei", "city": "jian_an" }
  ]
}
```

New officers (`add`):

| Field | Required | Meaning |
|---|---|---|
| `key` | yes | The officer's symbol; his name is `officer.<key>` in `locales/<locale>.json` |
| `like` | yes | The **original** officer whose whole art he borrows: portrait, waist-up portrait, expressions, duel and march sprites. The same face then appears on two people: the price of a pack that is data only |
| `look` | no | A woman general's look, on the battlefield only: `f-spear`, `f-blade`, `f-sword`. Her melee figure, duel moves and war-map march use it; portrait, expressions and numbers still come from `like`. Her duel moves follow the weapon drawn, so give `weapon` the same class (swords 0–7, blades 8–15, spears 16–23); `check_pack.mjs` warns when they differ. These pictures are only in the open-source repository; the desktop and Android packages show `like`'s look |
| `troops` | no | How his soldiers look in melee, as in factions.json, e.g. `{ "cavalry": "elephant" }`. It goes with him whatever house he serves: his kinds first, then his house's, then the original's. Looks only, never rules; the packages show the original kinds |
| `appear` | no | `initial` in his city from the start (default), `search` found by a search in his city from his year, `join` comes to serve in his house's ruler's city in his year |
| `city` | for `initial` and `search` | His city |
| `faction` | for `join` | The house he joins |
| `year` | no | His year, 189 by default; `initial` officers must have 189 |
| `hp` `war` `int` `loyalty` `virtue` `exp` `soldiers` `weapon` `armor` `level` `army` `death` | no | From the `like` officer when left out. `army` is his troop type: `plain`, `mountain` or `water`; `death` is the year he dies |

Original officers (`edit`): name him with `officer`; his numbers and `army` can change, and `troops` can give his soldiers another look (a southern officer leading war elephants, say); `city` moves only an officer who starts in a city. His year cannot change, and no officer can be removed.

## Official extension regions

The original sand table shows only China. The land around it is made into official extension regions by the game's author; a pack that writes `"regions": ["japan"]` in `pack.json` can place cities on it. Only open regions can be used (`check_pack.mjs` lists them), and no city can stand outside the regions.

| Region | Extent | Covers |
|---|---|---|
| `japan` | 125–146°E, 20–46°N, plus a strip at 43–46°N above the original | Korea, all of Japan (Hokkaido included), eastern Manchuria and its coast; the strip above is the southern edge of the Mongolian Plateau and the Greater Khingan |

With `japan` the table grows to the right and upwards and stays one rectangle. Japan's only rivers are the Ishikari, the Tone and the Mogami (the only three in the map data); Lake Biwa and Lake Khanka are drawn as ellipses, as the original draws its lakes.

Japan's islands are narrow and a city's whole footprint must stay off sea, rivers and lakes, so a city at its true position usually has to move a few tenths of a degree inland: follow `check_pack.mjs`.

## Saved games

Games played with a pack are saved apart from the base game's. If a different pack is loaded, or the pack's major version has changed, the load screen says why such a save cannot be read.

## The old format (game 1)

A format-1 pack writes Simplified Chinese names straight into its data files (`"name": "会稽"`, `"city": "洛阳"`, `"army": "平"`) and the pack's name and description as `name` and `description` in `pack.json`. Such packs still load: the game finds the original symbols by their Simplified Chinese names and then reads the pack as format 2.

To rewrite one as format 2:

```bash
node game/tools/pack_upgrade.mjs game/mods/<id>
```

It rewrites the data files in place and moves the names to `locales/zh-Hans.json`. References to original cities, officers and houses become their keys; new things get keys like `my_pack_c0`, `my_pack_o0`, `my_pack_f0` (the pack id with `-` as `_`; cities, officers and houses each counted from 0; a name that is already one of the game's symbols' names gets that symbol, e.g. the historical name 寿春 becomes `shou_chun`). Rename the keys to something readable if you like (in the data files and the locales alike), and add `locales/en.json`. Cities, officers and houses keep their order, so their numbers do not change.
