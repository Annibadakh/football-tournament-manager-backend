// Empties the target database and rebuilds it the way a deploy does: db:sync (structure from the
// models) then db:data (master data). Runs the real scripts in child processes.
const path = require("path");
const { spawnSync } = require("child_process");
const { Sequelize } = require("sequelize");
const config = require("../../../config/env");

const BACKEND_ROOT = path.resolve(__dirname, "../../..");

const recreateDatabase = async () => {
  const { host, port, user, password, name } = config.db;
  const server = new Sequelize("", user, password, {
    host,
    port,
    dialect: "mysql",
    logging: false,
  });
  try {
    await server.query(`DROP DATABASE IF EXISTS \`${name}\``);
    await server.query(
      `CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`,
    );
  } finally {
    await server.close();
  }
};

const runScript = (relativePath) => {
  const result = spawnSync(process.execPath, [relativePath], {
    cwd: BACKEND_ROOT,
    stdio: ["ignore", "pipe", "inherit"],
    encoding: "utf8",
  });
  // Only the summary lines: the full DDL list is long
  result.stdout
    .split("\n")
    .filter((line) => line && !line.startsWith("  CREATE") && !line.startsWith("  ALTER"))
    .forEach((line) => console.log(`  ${line}`));
  if (result.status !== 0) throw new Error(`${relativePath} failed (exit ${result.status})`);
};

const resetDatabase = async () => {
  console.log(`Reset: dropping and re-creating ${config.db.name}`);
  await recreateDatabase();
  runScript("scripts/db/sync.js");
  runScript("scripts/db/dataScripts.js");
};

module.exports = { resetDatabase };
