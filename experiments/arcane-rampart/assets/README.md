# Assets

Everything in this folder is a slimmed copy of a free asset from [Poly Haven](https://polyhaven.com), which publishes its whole library under [CC0](https://creativecommons.org/publicdomain/zero/1.0/): no attribution is required, but the names are listed here so the originals can be found again.

| Folder | What it holds | Poly Haven originals |
| --- | --- | --- |
| `sky/` | The clear sky and the storm sky, each as a small HDR for lighting and a WebP for the backdrop | `kloofendal_48d_partly_cloudy_puresky`, `overcast_soil_puresky` |
| `surface/` | Colour, normal and roughness maps for stone, roofs, timber and ground | `medieval_blocks_03`, `rough_block_wall`, `monastery_stone_floor`, `roof_slates_03`, `weathered_brown_planks`, `aerial_grass_rock`, `forrest_ground_01`, `brown_mud_dry`, `rock_face_03`, `snow_02` |
| `foliage/` | Fir branches, bark and leaves, cut from the texture sheets of two tree models | `fir_tree_01`, `tree_small_02` |
| `models/` | Scanned rocks, tree trunks, barrels, a crate, a fire pit, a shield and the gate doors | `rock_moss_set_01`, `rock_moss_set_02`, `boulder_01`, `mountainside`, `dead_tree_trunk_02`, `tree_stump_01`, `wooden_barrels_01`, `wooden_crate_01`, `stone_fire_pit`, `kite_shield`, `large_castle_door` |

`manifest.json` records what the game needs to know about each file: where the sun sits in each sky, the average colour of each surface, and where each fir branch lies on its sheet.

## Rebuilding them

The scripts in [../tools](../tools) download the originals and shrink them. They need Python with NumPy, SciPy and Pillow.

```
python -I tools/fetch_assets.py <raw_dir> <addons_dir>
python -I tools/prepare_images.py <raw_dir> assets
python -I tools/prepare_models.py <raw_dir>/models assets/models
```

`fetch_assets.py` also fetches the three.js add-ons the game uses (the glTF and HDR loaders and the post-processing passes). They are MIT licensed, like three.js itself, and live beside the engine in `experiments/river-run/vendor/three/addons/`.
