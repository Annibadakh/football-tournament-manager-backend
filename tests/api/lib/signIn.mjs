// Shared sign-in for the API suites: admin roles (superadmin, admin, organizer) finish the
// emailed second step by reading the code from the API log, like the other emailed codes.
import fs from "node:fs";

const API = process.env.API_URL ?? "http://localhost:5055/api/v1";
const LOG = process.env.API_LOG ?? "/tmp/maidaan-api.log";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const strip = (text) => text.replace(/\x1b\[[0-9;]*m/g, "");

export const signInCodesFor = (email) =>
  [
    ...strip(fs.readFileSync(LOG, "utf8")).matchAll(
      new RegExp(`to: "${email.replace(/[.+]/g, "\\$&")}"[\\s\\S]*?sign-in code is (\\d{6})`, "g"),
    ),
  ].map((match) => match[1]);

const post = async (path, body, headers = {}) => {
  const res = await fetch(API + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return {
    status: res.status,
    body: await res.json().catch(() => null),
    cookie: res.headers.get("set-cookie")?.split(";")[0],
  };
};

// Waits for the emailed code (the queue sends it just after the response)
export const waitForSignInCode = async (email, knownCount) => {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const codes = signInCodesFor(email);
    if (codes.length > knownCount) return codes.at(-1);
    await sleep(100);
  }
  return signInCodesFor(email).at(-1);
};

/** Returns the same { status, body, cookie } as a one-step login, whatever the role. */
export const signIn = async (email, password, { headers = {} } = {}) => {
  const knownCount = signInCodesFor(email).length;
  const first = await post("/auth/login", { email, password }, headers);
  if (!first.body?.data?.twoFactorRequired) return first;
  const otp = await waitForSignInCode(email, knownCount);
  return post("/auth/two-factor", { challengeToken: first.body.data.challengeToken, otp }, headers);
};
