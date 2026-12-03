import { createRequire } from "module";

const require = createRequire(import.meta.url);
const models = require("../models");
const { listScripts } = require("../scripts/db/dataScripts");

const allModels = Object.values(models.sequelize.models);

// Guards for the "models are the schema" rules (docs/03-coding-standards.md, Database changes)
describe("models as the database schema", () => {
  it("never put unique on a column (sync would add a duplicate index every run)", () => {
    const offenders = allModels.flatMap((model) =>
      Object.entries(model.rawAttributes)
        .filter(([, attribute]) => attribute.unique && !attribute.primaryKey)
        .map(([name]) => `${model.name}.${name}`),
    );
    expect(offenders).toEqual([]);
  });

  it("name every index (sync adds an index only when no index has its name)", () => {
    const unnamed = allModels.flatMap((model) =>
      (model.options.indexes ?? []).filter((index) => !index.name).map(() => model.name),
    );
    expect(unnamed).toEqual([]);
    const names = allModels.flatMap((model) =>
      (model.options.indexes ?? []).map((index) => `${model.getTableName()}.${index.name}`),
    );
    expect(new Set(names).size).toBe(names.length);
  });

  it("keep the foreign keys declared in the model files (associations don't change them)", () => {
    const fk = models.Award.rawAttributes.tournamentId;
    expect(fk.references).toEqual({ model: "tournaments", key: "id" });
    expect(fk.onDelete).toBe("CASCADE");
    // Association-only columns get no constraint
    expect(models.MatchLog.rawAttributes.actorUserId.references).toBeUndefined();
  });

  it("give every foreign key an explicit delete rule", () => {
    const missing = allModels.flatMap((model) =>
      Object.entries(model.rawAttributes)
        .filter(([, attribute]) => attribute.references && !attribute.onDelete)
        .map(([name]) => `${model.name}.${name}`),
    );
    expect(missing).toEqual([]);
  });
});

describe("data scripts", () => {
  it("are named <date>-<seq>-<name> and export a description and up()", () => {
    const scripts = listScripts();
    expect(scripts.length).toBeGreaterThanOrEqual(4);
    scripts.forEach((script) => {
      const definition = require(script.fullPath);
      expect(typeof definition.up).toBe("function");
      expect(definition.description).toBeTruthy();
    });
    expect(scripts.map((s) => s.name)).toEqual([...scripts.map((s) => s.name)].sort());
  });
});
