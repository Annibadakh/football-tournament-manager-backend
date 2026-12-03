# Database changes: model sync + tracked data scripts

Status: **Done** (decided 2026-12-03).

## Decision
| Topic | Decision |
|---|---|
| Table structure | **The models are the schema.** `npm run db:sync` runs `sequelize.sync({ alter: { drop: false } })`: it creates missing tables and adds missing columns and indexes. It never changes or drops an existing column, and it runs as an explicit deploy step, never when the app starts |
| Data changes | **Tracked data scripts** in `data-scripts/`, run once per database in name order, recorded in a `data_scripts` table; each runs in a transaction, with `--dry-run` and `--status`. Seed data (positions, categories, rule book) becomes the first data scripts |
| Changes sync can't make | Changing a column's type or nullability, renaming, dropping, and MySQL-only details (the `SRID 4326` of `places.location`) are done by a data script with explicit SQL, written to be safe to re-run |
| Old migrations | Retired. Databases created by them keep working: the models are brought to the same indexes and names, so sync finds nothing to add |

## Why not plain `alter: true`
Tested 2026-12-03 on a scratch database:
- Every run added a **duplicate unique index** for each `unique: true` column (`users` went 5 → 8 → 11 indexes in three runs; MySQL stops at 64 per table).
- One repeat run executed **423 ALTER statements** (every column rewritten, every foreign key dropped and re-added): slow and locking on big tables.
- Indexes that only existed in migrations (FULLTEXT search, SPATIAL "near me", feed and lookup indexes) were missing.
`alter: { drop: false }` only adds what is missing (Sequelize 6.37 `Model.sync`), so a repeat run makes **no changes**.

## Work
1. Models declare every index by name (taken from the migration-built schema, including FULLTEXT and SPATIAL) and the same foreign-key delete rules; `unique: true` on columns becomes named unique indexes, so nothing is added twice.
2. `npm run db:sync` (with a summary of what it added) and `npm run db:sync -- --check` (lists missing tables, columns or indexes and column differences, changes nothing).
3. `npm run db:data` / `-- --status` / `-- --dry-run`, with the `data_scripts` table.
4. First data scripts: places SRID, master data (positions, tournament categories, rule book).
5. Proof: a database built by sync matches one built by the old migrations (columns, indexes, foreign keys); a second sync adds nothing; the app's test suites pass on a sync-built database.
6. CI, `deploy.sh`, `run.sh`, Docker image and the docs switch to `db:sync` + `db:data`.

## Outcome
- **Models**: every table's indexes are declared by name (140, generated from the migration-built schema, FULLTEXT and SPATIAL included); no column-level `unique`; every foreign key is declared on its column with the old delete/update rules, and `models/index.js` stops associations from changing them.
- **`npm run db:sync`** (`scripts/db/sync.js`): `sync({ alter: { drop: false } })`, then aligns foreign-key rules, removes foreign keys the models don't declare and indexes that only duplicate a declared one. **`npm run db:check`** reports missing / fixable / "needs a data script" differences and exits 1 if anything differs.
- **`npm run db:data`** (`scripts/db/dataScripts.js`): pending `data-scripts/*.js` in order, each in a transaction (or `transaction: false` for DDL), recorded in `data_scripts` with a checksum; `--status`, `--dry-run`, a MySQL lock against two runs at once; `npm run db:new-data-script -- <name>`.
- **First data scripts**: `places.location` SRID 4326 (rebuilds the spatial index), positions, tournament categories, rule book (all safe on databases seeded before).
- **Removed**: `migrations/`, `seeders/`, `.sequelizerc`, `config/sequelize-cli.js`, the `sequelize-cli` package and its npm scripts. CI, `deploy.sh`, `run.sh`, the Docker image and the docs use `db:sync` + `db:data`.
- **Proof**: a database built by sync + data scripts matches the migration-built one (only two harmless `DEFAULT 1`s differ); a second sync runs 0 statements; sync on the migration-built database and on the dev database changes nothing; a database made by the old plain `alter: true` (duplicate indexes, default foreign-key rules) is repaired (178 fixes) and then matches; all 11 API suites pass on a sync-built database; 177 unit tests (5 new guards).
