const fs = require("fs");
const path = require("path");
const sequelize = require("../config/database");

// Loads every <Name>.model.js, then lets each one declare its associations
const models = {};

fs.readdirSync(__dirname)
  .filter((file) => file.endsWith(".model.js"))
  .forEach((file) => {
    const model = require(path.join(__dirname, file))(sequelize);
    models[model.name] = model;
  });

/**
 * The models are the database schema (`npm run db:sync`). Foreign keys are declared on the
 * columns in each model file (target, onDelete, onUpdate). Associations would otherwise add
 * their own constraints with Sequelize's default rules, so after they are set up the declared
 * foreign keys are put back and association-only ones are removed.
 */
const FK_KEYS = ["references", "onDelete", "onUpdate"];
const declaredForeignKeys = new Map(
  Object.values(models).map((model) => [
    model,
    Object.fromEntries(
      Object.entries(model.rawAttributes)
        .filter(([, attribute]) => attribute.references)
        .map(([name, attribute]) => [
          name,
          Object.fromEntries(FK_KEYS.map((key) => [key, attribute[key]])),
        ]),
    ),
  ]),
);

Object.values(models).forEach((model) => model.associate?.(models));

declaredForeignKeys.forEach((declared, model) => {
  Object.entries(model.rawAttributes).forEach(([name, attribute]) => {
    FK_KEYS.forEach((key) => delete attribute[key]);
    if (declared[name]) Object.assign(attribute, declared[name]);
  });
  model.refreshAttributes();
});

module.exports = { sequelize, ...models };
