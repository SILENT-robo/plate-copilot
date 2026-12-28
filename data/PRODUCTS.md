# products.sqlite.gz

162,883 packaged foods with full nutrition, 14,553 of them sold in India.

**Source and licence.** Contains information from [Open Food Facts](https://world.openfoodfacts.org), made available under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Individual contents are under the [Database Contents License](https://opendatacommons.org/licenses/dbcl/1-0/). This extract is an adapted database and is offered under the same ODbL 1.0 licence, separately from the licence of the app's code. No product pictures are included.

**How it was made**, 28 December 2026: `scripts/products/extract.py` reads the public export and keeps products with a name, calories, protein, carbs and fat. `scripts/products/build.py` drops impossible values (over 902 kcal per 100 g, or calories that don't fit the protein, carbs and fat within 25%), merges repeats, and keeps every Indian product plus others scanned at least 4 times.

**Tables** (SQLite)
- `products`: `id, name, brand, india` (1 or 0), `pack_g` (may be empty), `piece_g` (grams in one biscuit or slice, known for about 3,000), `kcal, protein, carbs, fat` (per 100 g or 100 ml), `allergens` (ids joined with `|`, the same ids as `dishes.csv`; empty means not known, never "none"), `scans` (popularity), `category`.
- `barcodes`: `code` to `id`.
- `search`: FTS5 over `name, brand, category`, with prefixes, no phrase queries. Join on `rowid = products.id` and sort by `india`, then `scans`.

Shoppers typed these entries, so names are uneven ("Parle Hide &seek 200g(30)") and a few values are wrong. Clean names for display, and prefer entries that agree with each other.
