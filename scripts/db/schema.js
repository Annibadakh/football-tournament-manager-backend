// Compares the models (the schema) with the database, and aligns what `sync` leaves alone.
// Used by `npm run db:sync` (and `-- --check`).
const { QueryTypes } = require("sequelize");

const FK_RULE = (value) => (value ?? "NO ACTION").toUpperCase();

const readDatabase = async (sequelize) => {
  const schema = sequelize.config.database;
  const query = (sql) => sequelize.query(sql, { type: QueryTypes.SELECT, replacements: [schema] });
  const [tables, columns, indexes, foreignKeys] = await Promise.all([
    query(
      "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE'",
    ),
    query(
      "SELECT table_name AS t, column_name AS c, is_nullable AS n FROM information_schema.columns WHERE table_schema = ?",
    ),
    query(`SELECT table_name AS t, index_name AS i, non_unique AS u, index_type AS ty,
             GROUP_CONCAT(column_name ORDER BY seq_in_index) AS cols
           FROM information_schema.statistics WHERE table_schema = ?
           GROUP BY table_name, index_name, non_unique, index_type`),
    query(`SELECT k.table_name AS t, k.column_name AS c, k.constraint_name AS name,
             k.referenced_table_name AS rt, k.referenced_column_name AS rc,
             r.delete_rule AS onDelete, r.update_rule AS onUpdate
           FROM information_schema.key_column_usage k
           JOIN information_schema.referential_constraints r
             ON r.constraint_name = k.constraint_name AND r.constraint_schema = k.constraint_schema
           WHERE k.table_schema = ? AND k.referenced_table_name IS NOT NULL`),
  ]);
  const db = new Map(
    tables.map(({ t }) => [t, { columns: new Map(), indexes: new Map(), fks: [] }]),
  );
  columns.forEach((r) => db.get(r.t)?.columns.set(r.c, { nullable: r.n === "YES" }));
  indexes.forEach((r) =>
    db.get(r.t)?.indexes.set(r.i, { unique: !Number(r.u), type: r.ty, columns: r.cols }),
  );
  foreignKeys.forEach((r) => db.get(r.t)?.fks.push(r));
  return db;
};

// Sequelize stores a unique index as type "UNIQUE" and a plain one as type ""
const indexType = (index) => (["FULLTEXT", "SPATIAL"].includes(index.type) ? index.type : "BTREE");
const isUnique = (index) => Boolean(index.unique) || index.type === "UNIQUE";

/**
 * Differences between the models and the database:
 *  - missing: tables / columns / indexes that `sync` will add
 *  - fixable: foreign keys with other rules, and indexes that only duplicate a declared one
 *    (`alignSchema` fixes these)
 *  - manual: what needs a data script (nullability changes, an index with the declared name but
 *    other columns, columns in the database that the models no longer have)
 */
const compareSchema = async (sequelize) => {
  const db = await readDatabase(sequelize);
  const report = { missing: [], fixable: [], manual: [] };
  for (const model of Object.values(sequelize.models)) {
    const table = model.getTableName();
    const current = db.get(table);
    if (!current) {
      report.missing.push(`table ${table}`);
      continue;
    }
    const fields = Object.values(model.rawAttributes).filter(
      (attribute) => !attribute.type?.key?.startsWith?.("VIRTUAL"),
    );
    for (const attribute of fields) {
      const column = current.columns.get(attribute.field);
      if (!column) report.missing.push(`column ${table}.${attribute.field}`);
      else if (!attribute.primaryKey && column.nullable !== (attribute.allowNull !== false))
        report.manual.push(
          `${table}.${attribute.field}: allowNull is ${attribute.allowNull !== false} in the model, ${column.nullable} in the database`,
        );
      if (attribute.references) {
        const fk = current.fks.find((row) => row.c === attribute.field);
        const want = `${attribute.references.model}.${attribute.references.key} ON DELETE ${FK_RULE(attribute.onDelete)} ON UPDATE ${FK_RULE(attribute.onUpdate)}`;
        const have = fk && `${fk.rt}.${fk.rc} ON DELETE ${fk.onDelete} ON UPDATE ${fk.onUpdate}`;
        if (column && have !== want)
          report.fixable.push({
            kind: "fk",
            table,
            column: attribute.field,
            existing: fk?.name,
            attribute,
            text: `${table}.${attribute.field}: foreign key ${have ?? "missing"} → ${want}`,
          });
      }
    }
    // Foreign keys the models don't declare (e.g. added by an old plain sync)
    const declaredFkColumns = new Set(fields.filter((a) => a.references).map((a) => a.field));
    current.fks
      .filter((fk) => !declaredFkColumns.has(fk.c))
      .forEach((fk) =>
        report.fixable.push({
          kind: "extra-fk",
          table,
          column: fk.c,
          name: fk.name,
          autoIndex: [fk.name, fk.c].find(
            (name) =>
              current.indexes.has(name) &&
              !(model.options.indexes ?? []).some((index) => index.name === name),
          ),
          text: `${table}.${fk.c}: foreign key ${fk.name} is not in the model`,
        }),
      );
    const declaredColumns = new Set(fields.map((attribute) => attribute.field));
    [...current.columns.keys()]
      .filter((name) => !declaredColumns.has(name))
      .forEach((name) =>
        report.manual.push(`${table}.${name}: in the database but not in the model`),
      );

    const declared = model.options.indexes ?? [];
    const declaredNames = new Set(declared.map((index) => index.name));
    const fkColumns = new Set(current.fks.map((row) => row.c));
    for (const index of declared) {
      const found = current.indexes.get(index.name);
      const cols = index.fields.map((field) => field.name ?? field).join(",");
      if (!found) report.missing.push(`index ${table}.${index.name}`);
      else if (
        found.columns !== cols ||
        found.unique !== Boolean(index.unique) ||
        found.type !== indexType(index)
      )
        report.manual.push(
          `${table}.${index.name}: index has (${found.columns}) in the database, (${cols}) in the model`,
        );
    }
    for (const [name, found] of current.indexes) {
      if (name === "PRIMARY" || declaredNames.has(name)) continue;
      const twin = declared.find(
        (index) =>
          index.fields.map((field) => field.name ?? field).join(",") === found.columns &&
          isUnique(index) === found.unique &&
          indexType(index) === found.type,
      );
      // MySQL keeps the index a foreign key needs; a declared twin can serve it instead
      if (twin && current.indexes.has(twin.name))
        report.fixable.push({
          kind: "duplicate-index",
          table,
          name,
          text: `${table}.${name}: duplicates ${twin.name}`,
        });
      else if (!twin && !fkColumns.has(found.columns) && name !== found.columns)
        report.manual.push(`${table}.${name}: index (${found.columns}) is not in the model`);
    }
  }
  return report;
};

const quote = (name) => `\`${name.replace(/`/g, "")}\``;

// Fixes what sync can't: foreign-key rules and indexes that only duplicate a declared one
const alignSchema = async (sequelize, report, log) => {
  for (const item of report.fixable) {
    if (item.kind === "extra-fk") {
      await sequelize.query(
        `ALTER TABLE ${quote(item.table)} DROP FOREIGN KEY ${quote(item.name)}`,
      );
      if (item.autoIndex)
        await sequelize.query(
          `ALTER TABLE ${quote(item.table)} DROP INDEX ${quote(item.autoIndex)}`,
        );
      log(`removed foreign key ${item.table}.${item.column} (not in the model)`);
    } else if (item.kind === "duplicate-index") {
      await sequelize.query(`ALTER TABLE ${quote(item.table)} DROP INDEX ${quote(item.name)}`);
      log(`dropped duplicate index ${item.table}.${item.name}`);
    } else if (item.kind === "fk") {
      const { attribute } = item;
      const statements = [
        item.existing && `DROP FOREIGN KEY ${quote(item.existing)}`,
        `ADD CONSTRAINT ${quote(`fk_${item.table}_${item.column}`)} FOREIGN KEY (${quote(item.column)}) REFERENCES ${quote(attribute.references.model)} (${quote(attribute.references.key)}) ON DELETE ${FK_RULE(attribute.onDelete)} ON UPDATE ${FK_RULE(attribute.onUpdate)}`,
      ].filter(Boolean);
      await sequelize.query(`ALTER TABLE ${quote(item.table)} ${statements.join(", ")}`);
      log(`foreign key ${item.table}.${item.column} set to the model's rules`);
    }
  }
};

module.exports = { compareSchema, alignSchema };
