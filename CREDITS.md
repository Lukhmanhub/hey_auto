# Credits

Every third-party asset in the game, with its licence and what we changed. Add a row before an asset ships.

| Asset | Where | Author | Licence | Changes |
|---|---|---|---|---|
| Sky HDRIs: Kloofendal 48d Partly Cloudy (Pure Sky), Kloofendal Overcast (Pure Sky), 1k | `public/hdri/` | Greg Zaal, Poly Haven | CC0 | Used only for image-based lighting; the visible sky is drawn by the game |
| Surface textures: asphalt 02, clay roof tiles 02, herringbone pavement 03, leafy grass, painted plaster wall, red laterite soil stones | `public/tex/` | Poly Haven | CC0 | Tinted and box-projected in `src/materials.js` |
| Universal Base Characters and animations | `public/chars/` | Quaternius | CC0 (`LICENSE-Quaternius-CC0.txt`) | Recoloured clothes and skin in `src/humans.js` |
| DSEG7 Classic font (fare meter digits) | `public/fonts/` | keshikan | SIL Open Font License 1.1 (`DSEG-LICENSE.txt`) | None |
| Baloo Chettan 2, Anek Malayalam, Manjari, Noto Sans Devanagari, Share Tech Mono | Google Fonts (linked) | Ek Type; Ek Type; Santhosh Thottingal; Google; Carrois Apostrophe | SIL Open Font License 1.1 | None |
| Kochi map data (both maps) | `public/maps/` | © OpenStreetMap contributors | ODbL 1.0 (`public/maps/kochi/LICENSE.txt`) | Simplified and squeezed; credited on screen |
| Neighbourhood names on the city map | `src/ow/districts.js` | © OpenStreetMap contributors | ODbL 1.0 | place=suburb/quarter/neighbourhood in the map area, fetched Dec 2026; credited on screen |
| Sounds | `public/sounds/` | — | — | No recorded sounds ship today: all audio is synthesised in `src/audio.js` |

## To confirm before release

These ship today, but their source and licence aren't recorded in the repo:

- `public/posters/01.jpg` … `10.jpg`, `public/posters/political/`, `public/posters/real-ads/`
- `public/posters/real-ads/19.jpg` … `25.jpg` (myG, Kalyan Silks and Sign Laban ads, supplied by the owner Dec 2026 as screenshots; Instagram's buttons painted out, resized to 640 px). Shown on walls and on the back of autos
- `public/billboards/upi.png`
- `public/models/tuktuk/` (TukTuk.fbx and its textures, supplied as TukTuk.fbx + Textures.rar). Changed: the nine 4096 px texture tiles baked into one 2048 px atlas, and paint masks added so the panel colours can change (`scripts/build-tuktuk.py`, `src/tuktuk.js`)

## Redesign placeholders

None yet. Stage 1 (light and sky) added no assets.
