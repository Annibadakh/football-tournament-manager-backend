/**
 * Demo & test data for a NON-production database (plan: docs/plans/demo-seed-data.md).
 *
 *   npm run db:seed:demo -- --reset                 wipe the DB, rebuild it, seed every step
 *   npm run db:seed:demo -- --reset --until accounts   stop after a step (handy while building)
 *   add --allow-remote to seed a staging database that isn't on this machine
 *
 * Steps share one in-memory context (ctx), so a seed always starts from an empty database.
 * Dates are relative to the moment it runs: re-run to make "live" and "upcoming" current again.
 */
// Run in UTC like the database connection: Sequelize writes Dates in raw queries in the
// process's local time, which would shift every backdated timestamp by the machine's offset
process.env.TZ = "UTC";

// Seeding must never email anyone (the demo addresses aren't real) or run background jobs:
// switch off SMTP before the config loads, and replace the job queue before any service loads
process.env.SMTP_HOST = "";
process.env.REDIS_URL = "";
const demoJobs = require("./lib/jobs");
const queue = require("../../jobs/queue");
const registerHandler = queue.registerHandler;
queue.addJob = async (...args) => demoJobs.record(...args);
queue.registerHandler = (queueName, jobName, handler) => {
  demoJobs.handlers[`${queueName}/${jobName}`] = handler;
  return registerHandler(queueName, jobName, handler);
};

const { assertSafeTarget } = require("./lib/guard");
const { createRandom } = require("./lib/random");
const time = require("./lib/time");

const STEPS = [
  require("./steps/01-places"),
  require("./steps/02-accounts"),
  require("./steps/03-tournaments"),
  require("./steps/04-teams"),
  require("./steps/05-payments"),
  require("./steps/06-matches"),
  require("./steps/07-live"),
  require("./steps/08-streams"),
  require("./steps/09-awards"),
  require("./steps/10-notifications"),
  require("./steps/11-account-safety"),
  require("./steps/12-cms"),
  require("./steps/13-login-sheet"),
];

const argValue = (flag) => {
  const index = process.argv.indexOf(flag);
  return index === -1 ? null : process.argv[index + 1];
};

const run = async () => {
  const target = assertSafeTarget({ allowRemote: process.argv.includes("--allow-remote") });
  const until = argValue("--until");
  if (until && !STEPS.some((step) => step.name === until)) {
    throw new Error(`Unknown step "${until}". Steps: ${STEPS.map((s) => s.name).join(", ")}`);
  }
  if (!process.argv.includes("--reset")) {
    throw new Error("Demo data is built on an empty database: run with --reset");
  }
  console.log(`Demo seed → ${target.name} on ${target.host}`);

  // The reset runs before the models open their connection pool
  await require("./lib/reset").resetDatabase();
  const models = require("../../models");

  const random = createRandom();
  // The app's fixture helpers shuffle with Math.random: seed it too so runs repeat
  Math.random = random.next;
  const ctx = { models, sequelize: models.sequelize, random, time, jobs: demoJobs };
  try {
    for (const step of STEPS) {
      const started = Date.now();
      console.log(`\n== ${step.name}: ${step.description}`);
      const summary = await step.run(ctx);
      Object.entries(summary ?? {}).forEach(([label, value]) =>
        console.log(`  ${label}: ${value}`),
      );
      console.log(`  (${Date.now() - started} ms)`);
      if (step.name === until) break;
    }
  } finally {
    await models.sequelize.close();
  }
  console.log("\nDemo seed done.");
};

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
