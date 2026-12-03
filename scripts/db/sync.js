/**
 * npm run db:sync              → bring the database up to the models (safe, additive)
 * npm run db:sync -- --check   → only report differences; exit code 1 if anything differs
 *
 * Adds missing tables, columns and indexes with sequelize.sync({ alter: { drop: false } }), which
 * never changes or drops an existing column, then aligns foreign-key rules and removes indexes
 * that only duplicate a declared one. Anything else (a type change, a rename, a drop) is listed
 * under "needs a data script" and left alone.
 */
const { sequelize } = require("../../models");
const { alignSchema, compareSchema } = require("./schema");

const isCheck = process.argv.includes("--check");
const log = (message) => console.log(`  ${message}`);

const print = (report) => {
  const list = (title, items) => {
    if (!items.length) return;
    console.log(title);
    items.forEach((item) => log(item.text ?? item));
  };
  list("Will be added by sync:", report.missing);
  list("Will be aligned by sync:", report.fixable);
  list("Needs a data script (sync won't change these):", report.manual);
};

const run = async () => {
  await sequelize.authenticate();
  const database = sequelize.config.database;
  const before = await compareSchema(sequelize);
  if (isCheck) {
    print(before);
    const clean = !before.missing.length && !before.fixable.length && !before.manual.length;
    console.log(clean ? `Schema of ${database} matches the models.` : "Differences found.");
    return clean ? 0 : 1;
  }

  const ddl = [];
  await sequelize.sync({
    alter: { drop: false },
    logging: (sql) => {
      const statement = sql.replace(/^Executing \([^)]*\): /, "");
      if (/^(CREATE|ALTER|DROP)\b/i.test(statement)) ddl.push(statement);
    },
  });
  ddl.forEach((statement) =>
    log(statement.length > 160 ? `${statement.slice(0, 157)}...` : statement),
  );
  const afterSync = await compareSchema(sequelize);
  await alignSchema(sequelize, afterSync, log);
  const after = await compareSchema(sequelize);
  console.log(
    `Sync of ${database}: ${ddl.length} statements, ${afterSync.fixable.length} aligned.`,
  );
  if (after.manual.length) {
    console.log("Needs a data script (sync won't change these):");
    after.manual.forEach((item) => log(item));
  }
  return after.missing.length ? 1 : 0;
};

run()
  .then(async (code) => {
    await sequelize.close();
    process.exit(code);
  })
  .catch(async (err) => {
    console.error(err);
    await sequelize.close();
    process.exit(1);
  });
