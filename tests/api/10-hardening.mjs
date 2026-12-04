// Phase 10 launch hardening: consent, lockout, 2-step login, deletion requests, audit log, health
import fs from "node:fs";
import { signIn, signInCodesFor, waitForSignInCode } from "./lib/signIn.mjs";

const API = process.env.API_URL ?? "http://localhost:5055/api/v1";
const LOG = process.env.API_LOG ?? "/tmp/maidaan-api.log";
const results = [];
const check = (name, cond, detail = "") =>
  results.push([cond ? "PASS" : "FAIL", name, cond ? "" : detail]);
const j = (value) => JSON.stringify(value)?.slice(0, 400);
const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastMatch = (re) => [...strip(fs.readFileSync(LOG, "utf8")).matchAll(re)].at(-1)?.[1];

const call = async (method, path, { body, token, cookie, headers = {} } = {}) => {
  const res = await fetch(API + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(cookie && { Cookie: cookie }),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return {
    status: res.status,
    body: await res.json().catch(() => null),
    cookies: res.headers.getSetCookie().map((c) => c.split(";")[0]),
  };
};

const stamp = Date.now();
const newMember = async (label) => {
  const email = `${label}${stamp}@maidaan.test`;
  const r = await call("POST", "/auth/register", {
    body: { acceptTerms: true, fullName: `Hardening ${label}`, email, password: "Pass1234" },
  });
  return { email, token: r.body?.data?.accessToken, status: r.status };
};

// ---------- health ----------
let r = await call("GET", "/health/live");
check("liveness answers without touching the database", r.status === 200, j(r.body));
r = await call("GET", "/health");
check("readiness checks database and Redis", r.status === 200, j(r.body));

// ---------- consent ----------
r = await call("POST", "/auth/register", {
  body: { fullName: "No Consent", email: `noconsent${stamp}@maidaan.test`, password: "Pass1234" },
});
check(
  "sign-up without accepting the terms is refused",
  r.status === 400 && r.body.errors.some((e) => e.field === "acceptTerms"),
  j(r.body),
);
const member = await newMember("consent");
r = await call("GET", "/me", { token: member.token });
check(
  "new member has accepted the current terms",
  r.body?.data?.hasAcceptedTerms === true,
  j(r.body),
);
r = await call("PUT", "/me/terms-acceptance", { token: member.token, body: { version: 999 } });
check("accepting an unknown terms version is refused", r.status === 400, j(r.body));
r = await call("PUT", "/me/terms-acceptance", { token: member.token, body: { version: 1 } });
check("accepting the current terms works", r.status === 200 && r.body.data.hasAcceptedTerms);

// ---------- lockout ----------
const locked = await newMember("lockout");
for (let attempt = 1; attempt <= 4; attempt += 1) {
  r = await call("POST", "/auth/login", { body: { email: locked.email, password: "Wrong999" } });
}
check("4 wrong passwords: still the generic 401", r.status === 401, j(r.body));
r = await call("POST", "/auth/login", { body: { email: locked.email, password: "Wrong999" } });
check(
  "5th wrong password locks the account (423)",
  r.status === 423 && r.body.code === "ACCOUNT_LOCKED",
  j(r.body),
);
r = await call("POST", "/auth/login", { body: { email: locked.email, password: "Pass1234" } });
check("right password is refused while locked", r.status === 423, j(r.body));
await sleep(400);
check(
  "owner is emailed about the lock",
  new RegExp(`to: "${locked.email}"[\\s\\S]*?locked`, "i").test(
    strip(fs.readFileSync(LOG, "utf8")),
  ),
);
r = await call("POST", "/auth/login", {
  body: { email: `ghost${stamp}@maidaan.test`, password: "Wrong999" },
});
check("unknown email gets the same generic 401", r.status === 401, j(r.body));
await call("POST", "/auth/password-reset-otp", { body: { email: locked.email } });
await sleep(400);
const resetOtp = lastMatch(
  new RegExp(`to: "${locked.email}"[\\s\\S]*?password reset code is (\\d{6})`, "g"),
);
r = await call("POST", "/auth/password-reset", {
  body: { email: locked.email, otp: resetOtp, newPassword: "Fresh1234" },
});
check("password reset works while locked", r.status === 200, j(r.body));
r = await call("POST", "/auth/login", { body: { email: locked.email, password: "Fresh1234" } });
check("password reset unlocks the account", r.status === 200 && r.body.data.accessToken, j(r.body));

// ---------- 2-step login (organizer) ----------
const ORG = { email: "organizer@maidaan.test", password: "Organizer1" };
let known = signInCodesFor(ORG.email).length;
r = await call("POST", "/auth/login", { body: ORG });
check(
  "organizer password step returns a challenge, not a session",
  r.status === 200 &&
    r.body.data.twoFactorRequired &&
    r.body.data.challengeToken &&
    !r.body.data.accessToken &&
    r.body.data.maskedEmail === "o********@maidaan.test",
  j(r.body),
);
const challengeToken = r.body.data.challengeToken;
let code = await waitForSignInCode(ORG.email, known);
check("sign-in code is emailed", /^\d{6}$/.test(code ?? ""));
r = await call("POST", "/auth/two-factor", {
  body: { challengeToken, otp: code === "000000" ? "111111" : "000000" },
});
check("wrong sign-in code is refused", r.status === 400, j(r.body));
r = await call("POST", "/auth/two-factor", { body: { challengeToken: "not-a-token", otp: code } });
check("bad challenge token is refused", r.status === 401, j(r.body));
r = await call("POST", "/auth/two-factor-otp", { body: { challengeToken } });
check("resend right away waits for the cooldown", r.status === 429, j(r.body));
r = await call("POST", "/auth/two-factor", {
  body: { challengeToken, otp: code, rememberDevice: true },
});
const deviceCookie = r.cookies.find((c) => c.startsWith("maidaan_td="));
check(
  "right code signs in and remembers the device (web cookie)",
  r.status === 200 && r.body.data.accessToken && deviceCookie && !r.body.data.deviceToken,
  j(r.body),
);
const orgToken = r.body.data.accessToken;
r = await call("POST", "/auth/two-factor", { body: { challengeToken, otp: code } });
check("a used code can't be used again", r.status === 400, j(r.body));
r = await call("POST", "/auth/login", { body: ORG, cookie: deviceCookie });
check(
  "remembered device skips the second step",
  r.status === 200 && r.body.data.accessToken,
  j(r.body),
);

// Apps get the device token in the body and send it back in the body
r = await signIn(ORG.email, ORG.password, { headers: { "X-Client-Platform": "android" } });
check(
  "app sign-in without remember: no device token",
  r.status === 200 && !r.body.data.deviceToken,
);
known = signInCodesFor(ORG.email).length;
r = await call("POST", "/auth/login", { body: ORG, headers: { "X-Client-Platform": "android" } });
code = await waitForSignInCode(ORG.email, known);
r = await call("POST", "/auth/two-factor", {
  body: { challengeToken: r.body.data.challengeToken, otp: code, rememberDevice: true },
  headers: { "X-Client-Platform": "android" },
});
const appDeviceToken = r.body?.data?.deviceToken;
check("app gets deviceToken in the body", r.status === 200 && appDeviceToken, j(r.body));
r = await call("POST", "/auth/login", {
  body: { ...ORG, deviceToken: appDeviceToken },
  headers: { "X-Client-Platform": "android" },
});
check(
  "app device token skips the second step",
  r.status === 200 && r.body.data.accessToken,
  j(r.body),
);

// Members keep the one-step login
r = await call("POST", "/auth/login", { body: { email: member.email, password: "Pass1234" } });
check("member login stays one step", r.status === 200 && r.body.data.accessToken, j(r.body));

// ---------- deletion requests ----------
const owner = (await signIn("owner@maidaan.test", "Owner1234")).body.data.accessToken;
const leaver = await newMember("leaver");
r = await call("GET", "/me/deletion-request", { token: leaver.token });
check("no request yet", r.status === 200 && r.body.data === null, j(r.body));
r = await call("POST", "/me/deletion-request", {
  token: leaver.token,
  body: { reason: "Moving away" },
});
check("member asks to delete the account", r.status === 201 && r.body.data.status === 1, j(r.body));
r = await call("POST", "/me/deletion-request", { token: leaver.token, body: {} });
check("only one open request at a time", r.status === 409, j(r.body));
r = await call("DELETE", "/me/deletion-request", { token: leaver.token });
check("member can cancel", r.status === 200 && r.body.data.status === 4, j(r.body));
r = await call("POST", "/me/deletion-request", {
  token: leaver.token,
  body: { reason: "Really leaving" },
});
const leaverRequestId = r.body?.data?.id;
check("member can ask again", r.status === 201, j(r.body));

r = await call("GET", "/account-deletion-requests", { token: orgToken });
check("organizer cannot see deletion requests", r.status === 403);
r = await call("GET", "/account-deletion-requests?status=1&pageSize=50", { token: owner });
check(
  "superadmin lists pending requests",
  r.status === 200 &&
    r.body.data.some((x) => x.id === leaverRequestId && x.requester.email === leaver.email),
  j(r.body),
);

const stayer = await newMember("stayer");
r = await call("POST", "/me/deletion-request", { token: stayer.token, body: {} });
const stayerRequestId = r.body?.data?.id;
r = await call("PATCH", `/account-deletion-requests/${stayerRequestId}`, {
  token: owner,
  body: { decision: "reject", note: "You still have unpaid dues" },
});
check("admin rejects with a note", r.status === 200 && r.body.data.status === 3, j(r.body));
r = await call("GET", "/me", { token: stayer.token });
check("rejected member keeps the account", r.status === 200, j(r.body));

r = await call("PATCH", `/account-deletion-requests/${leaverRequestId}`, {
  token: owner,
  body: { decision: "approve" },
});
check("admin approves", r.status === 200 && r.body.data.status === 2, j(r.body));
r = await call("PATCH", `/account-deletion-requests/${leaverRequestId}`, {
  token: owner,
  body: { decision: "reject" },
});
check("a decided request can't be decided again", r.status === 409, j(r.body));
r = await call("GET", "/me", { token: leaver.token });
check("deleted account's token stops working", r.status === 401 || r.status === 403, j(r.body));
r = await call("POST", "/auth/login", { body: { email: leaver.email, password: "Pass1234" } });
check("deleted account cannot sign in", r.status === 401, j(r.body));
r = await call("GET", `/account-deletion-requests?status=2&pageSize=50`, { token: owner });
const done = r.body.data.find((x) => x.id === leaverRequestId);
check(
  "deleted account is anonymised (no email kept)",
  done && done.requester.email === null && done.requester.accountStatus === 5,
  j(done),
);
r = await call("POST", "/auth/register", {
  body: { acceptTerms: true, fullName: "Back Again", email: leaver.email, password: "Pass1234" },
});
check("the freed email can sign up again", r.status === 201, j(r.body));

// ---------- audit log ----------
r = await call("GET", "/audit-logs", { token: orgToken });
check("organizer cannot read the audit log", r.status === 403);
r = await call("GET", "/audit-logs?action=4&pageSize=20", { token: owner });
check(
  "superadmin sees the account deletion in the audit log",
  r.status === 200 &&
    r.body.data.some(
      (x) => x.entityId === done?.requester.id && x.actor?.fullName === "Maidaan Owner",
    ),
  j(r.body),
);
r = await call("GET", "/audit-logs?action=5&pageSize=20", { token: owner });
check("rejection is audited too", r.status === 200 && r.body.data.length >= 1, j(r.body));
r = await call("GET", "/audit-logs?pageSize=100", { token: owner });
check(
  "audit log is paged with a total",
  r.status === 200 && r.body.data.length > 0 && r.body.meta.total >= r.body.data.length,
  j(r.body),
);
r = await call("GET", "/audit-logs?action=777", { token: owner });
check("unknown action filter is refused", r.status === 400, j(r.body));

const failed = results.filter((x) => x[0] === "FAIL");
for (const [status, name, detail] of results)
  if (status === "FAIL") console.log(`${status} ${name} ${detail}`);
console.log(`${results.length - failed.length}/${results.length} passed`);
