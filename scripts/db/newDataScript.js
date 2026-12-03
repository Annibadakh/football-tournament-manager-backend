// npm run db:new-data-script -- backfill-team-codes  → data-scripts/20261203-1530-backfill-team-codes.js
const fs = require("fs");
const path = require("path");

const name = (process.argv[2] ?? "")
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, "-")
  .replace(/^-|-$/g, "");
if (!name) {
  console.error("Usage: npm run db:new-data-script -- <short-name>");
  process.exit(1);
}
const now = new Date();
const pad = (value) => String(value).padStart(2, "0");
const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
const file = path.resolve(__dirname, "../../data-scripts", `${stamp}-${name}.js`);
fs.writeFileSync(
  file,
  `// Runs once per database (npm run db:data). Keep it small and say why it exists.
module.exports = {
  description: "TODO: what this changes and why",
  // Uncomment for ALTER TABLE or other DDL (MySQL commits those at once); then make it re-runnable
  // transaction: false,
  async up({ sequelize, transaction, log }) {
    const [result] = await sequelize.query("UPDATE ... WHERE ...", { transaction });
    log(\`\${result.affectedRows} rows updated\`);
  },
};
`,
);
console.log(`Created ${path.relative(process.cwd(), file)}`);
