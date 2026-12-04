// Creates the two accounts the API suites log in with (idempotent). Test databases only.
// Both roles sign in with an emailed second-step code: the suites read it from the API log.
import { createRequire } from "node:module";

const backend = createRequire(new URL("../../package.json", import.meta.url));
const config = backend("./config/env");
const { User, sequelize } = backend("./models");
const { hashPassword } = backend("./services/password.service");
const { ACCOUNT_ROLE, ACCOUNT_STATUS, TERMS_VERSION } = backend("./constants/user.constants");

if (config.isProduction) {
  console.error("Refusing to create test accounts in production");
  process.exit(1);
}

const ACCOUNTS = [
  {
    fullName: "Maidaan Owner",
    email: "owner@maidaan.test",
    password: "Owner1234",
    accountRole: ACCOUNT_ROLE.SUPERADMIN,
    phone: "7000000001",
  },
  {
    fullName: "Organizer Test",
    email: "organizer@maidaan.test",
    password: "Organizer1",
    accountRole: ACCOUNT_ROLE.ORGANIZER,
    phone: "7000000002",
  },
];

for (const { password, ...account } of ACCOUNTS) {
  const existing = await User.findOne({ where: { email: account.email } });
  if (existing) continue;
  await User.create({
    ...account,
    passwordHash: await hashPassword(password),
    accountStatus: ACCOUNT_STATUS.VERIFIED,
    emailVerifiedAt: new Date(),
    termsAcceptedAt: new Date(),
    termsVersion: TERMS_VERSION,
  });
  console.log(`created ${account.email}`);
}
await sequelize.close();
