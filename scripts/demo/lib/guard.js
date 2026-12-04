// Demo data must never reach production: refuse unless the target clearly is a dev/test database
const config = require("../../../config/env");

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "::1", "mysql", "db"];

const assertSafeTarget = ({ allowRemote = false } = {}) => {
  const { host, name, sslRds } = config.db;
  const problems = [];
  if (config.isProduction) problems.push("NODE_ENV is production");
  if (sslRds) problems.push("DB_SSL_RDS is on (an RDS database)");
  if (/prod/i.test(name)) problems.push(`database name "${name}" looks like production`);
  if (!allowRemote && !LOCAL_HOSTS.includes(host)) {
    problems.push(`DB_HOST "${host}" is not local (pass --allow-remote for a staging database)`);
  }
  if (problems.length) {
    console.error(`Refusing to seed demo data:\n  - ${problems.join("\n  - ")}`);
    process.exit(1);
  }
  return { host, name };
};

module.exports = { assertSafeTarget };
