/**
 * Data scripts: one-off changes to rows (backfills, fixes, seed data) and anything sync can't do
 * (type changes, renames, drops, MySQL-only details). Files in data-scripts/ run once per
 * database, in name order, and are recorded in the data_scripts table.
 *
 *   npm run db:data                    run every pending script
 *   npm run db:data -- --status        list what has run and what is pending
 *   npm run db:data -- --dry-run       run pending scripts inside a transaction, then roll back
 *   npm run db:new-data-script -- <name>   create data-scripts/<timestamp>-<name>.js
 *
 * A script exports { description, up({ sequelize, models, transaction, log }) }. It runs inside a
 * transaction unless it sets `transaction: false` (needed for ALTER TABLE, which MySQL commits at
 * once); write those to be safe to re-run.
 */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { QueryTypes } = require("sequelize");

const SCRIPTS_DIR = path.resolve(__dirname, "../../data-scripts");
const TABLE = "data_scripts";
const LOCK = "maidaan_data_scripts";

const ensureTable = (sequelize) =>
  sequelize.query(`CREATE TABLE IF NOT EXISTS ${TABLE} (
    name VARCHAR(190) NOT NULL PRIMARY KEY,
    description VARCHAR(255) NULL,
    checksum CHAR(64) NOT NULL,
    duration_ms INT UNSIGNED NOT NULL,
    ran_at DATETIME NOT NULL
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);

const listScripts = () =>
  fs
    .readdirSync(SCRIPTS_DIR)
    .filter((file) => /^\d{8}-\d{4}-[a-z0-9-]+\.js$/.test(file))
    .sort()
    .map((file) => {
      const fullPath = path.join(SCRIPTS_DIR, file);
      return {
        name: file.replace(/\.js$/, ""),
        fullPath,
        checksum: crypto.createHash("sha256").update(fs.readFileSync(fullPath)).digest("hex"),
      };
    });

const readRan = async (sequelize) =>
  new Map(
    (
      await sequelize.query(`SELECT name, checksum, ran_at AS ranAt FROM ${TABLE}`, {
        type: QueryTypes.SELECT,
      })
    ).map((row) => [row.name, row]),
  );

const runScript = async (sequelize, script, { dryRun }) => {
  const definition = require(script.fullPath);
  const log = (message) => console.log(`    ${message}`);
  const context = { sequelize, models: sequelize.models, log };
  const started = Date.now();
  if (definition.transaction === false) {
    if (dryRun) {
      console.log(`  ${script.name}: would run (outside a transaction, not tried in a dry run)`);
      return;
    }
    await definition.up({ ...context, transaction: null });
  } else {
    const transaction = await sequelize.transaction();
    try {
      await definition.up({ ...context, transaction });
      if (dryRun) await transaction.rollback();
      else await transaction.commit();
    } catch (err) {
      await transaction.rollback();
      throw err;
    }
  }
  const durationMs = Date.now() - started;
  if (dryRun) {
    console.log(`  ${script.name}: ok (dry run, rolled back) in ${durationMs} ms`);
    return;
  }
  await sequelize.query(
    `INSERT INTO ${TABLE} (name, description, checksum, duration_ms, ran_at) VALUES (?, ?, ?, ?, ?)`,
    {
      replacements: [
        script.name,
        (definition.description ?? "").slice(0, 255),
        script.checksum,
        durationMs,
        new Date(),
      ],
    },
  );
  console.log(`  ${script.name}: done in ${durationMs} ms`);
};

const main = async () => {
  const { sequelize } = require("../../models");
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  try {
    await ensureTable(sequelize);
    const ran = await readRan(sequelize);
    const scripts = listScripts();
    if (args.includes("--status")) {
      scripts.forEach((script) => {
        const row = ran.get(script.name);
        const changed =
          row && row.checksum !== script.checksum ? " (file changed since it ran)" : "";
        console.log(
          `  ${row ? `ran ${new Date(row.ranAt).toISOString()}` : "pending"}  ${script.name}${changed}`,
        );
      });
      return 0;
    }
    const pending = scripts.filter((script) => !ran.has(script.name));
    if (!pending.length) {
      console.log(`Data scripts of ${sequelize.config.database}: nothing to run.`);
      return 0;
    }
    // One runner at a time (two deploys at once would otherwise run a script twice)
    const [{ locked }] = await sequelize.query("SELECT GET_LOCK(?, 0) AS locked", {
      replacements: [LOCK],
      type: QueryTypes.SELECT,
    });
    if (!locked) throw new Error("Another data-script run is in progress");
    try {
      console.log(`Data scripts of ${sequelize.config.database}${dryRun ? " (dry run)" : ""}:`);
      for (const script of pending) await runScript(sequelize, script, { dryRun });
    } finally {
      await sequelize.query("SELECT RELEASE_LOCK(?)", { replacements: [LOCK] });
    }
    return 0;
  } finally {
    await sequelize.close();
  }
};

if (require.main === module)
  main()
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });

module.exports = { listScripts };
