// End-to-end Phase 1 API flow against a running server (MySQL + local S3)
import fs from "node:fs";
import { signIn } from "./lib/signIn.mjs";
const API = process.env.API_URL ?? "http://localhost:5055/api/v1";
const LOG = process.env.API_LOG ?? "/tmp/maidaan-api.log";
const results = [];
const check = (name, cond, detail = "") => {
  results.push([cond ? "PASS" : "FAIL", name, cond ? "" : detail]);
};
const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");
const lastMatch = (re) => {
  const all = [...strip(fs.readFileSync(LOG, "utf8")).matchAll(re)];
  return all.at(-1)?.[1];
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  const setCookie = res.headers.get("set-cookie");
  return {
    status: res.status,
    body: await res.json().catch(() => null),
    cookie: setCookie?.split(";")[0],
  };
};

const email = `aniket${Date.now()}@maidaan.test`;
const phone = String(9000000000 + Math.floor(Math.random() * 99999999)).slice(0, 10);

// 1. Register
let r = await call("POST", "/auth/register", {
  body: { acceptTerms: true, fullName: "Aniket B", email, password: "Pass1234" },
});
check(
  "register 201 + pending + access token + refresh cookie",
  r.status === 201 &&
    r.body.data.user.accountStatus === 2 &&
    r.body.data.accessToken &&
    r.cookie?.startsWith("maidaan_rt="),
  JSON.stringify(r.body),
);
check("refresh token not in body for web", r.body.data.refreshToken === undefined);
let token = r.body.data.accessToken,
  cookie = r.cookie;

r = await call("POST", "/auth/register", {
  body: { acceptTerms: true, fullName: "X", email, password: "short" },
});
check(
  "register validation errors",
  r.status === 400 && r.body.errors.length >= 2,
  JSON.stringify(r.body),
);

// 2. Unverified guard
r = await call("PATCH", "/me", { token, body: { bio: "x" } });
check(
  "unverified user blocked with VERIFICATION_REQUIRED",
  r.status === 403 && r.body.code === "VERIFICATION_REQUIRED",
  JSON.stringify(r.body),
);
r = await call("GET", "/me", { token });
check("GET /me allowed while unverified", r.status === 200 && r.body.data.email === email);

// 3. OTP: cooldown, wrong code, correct code
r = await call("POST", "/auth/email-otp", { token });
check(
  "resend OTP within 60s is rate limited",
  r.status === 429 && r.body.code === "RATE_LIMITED",
  JSON.stringify(r.body),
);
r = await call("POST", "/auth/email-verification", { token, body: { otp: "000000", phone } });
const otp = lastMatch(/verification code is (\d{6})/g);
check(
  "wrong OTP rejected (or got lucky)",
  r.status === 400 || otp === "000000",
  JSON.stringify(r.body),
);
r = await call("POST", "/auth/email-verification", { token, body: { otp, phone: "12345" } });
check("invalid phone rejected", r.status === 400 && r.body.errors[0].field === "phone");
r = await call("POST", "/auth/email-verification", { token, body: { otp, phone } });
check(
  "correct OTP verifies account",
  r.status === 200 && r.body.data.accountStatus === 3 && r.body.data.phone === phone,
  JSON.stringify(r.body),
);

// 4. Profile, positions
r = await call("PATCH", "/me", {
  token,
  body: { gender: 1, dateOfBirth: "2000-05-10", bio: "Striker" },
});
check("profile update", r.status === 200 && r.body.data.bio === "Striker", JSON.stringify(r.body));
r = await call("PUT", "/me/positions", {
  token,
  body: { positions: [{ positionId: 4, isPrimary: true }, { positionId: 3 }] },
});
check(
  "positions saved, primary first",
  r.status === 200 &&
    r.body.data.positions[0].code === "FWD" &&
    r.body.data.positions[0].isPrimary &&
    r.body.data.positions.length === 2,
  JSON.stringify(r.body),
);
r = await call("PUT", "/me/positions", {
  token,
  body: { positions: [{ positionId: 4 }, { positionId: 3 }] },
});
check("positions need exactly one primary", r.status === 400);

// 5. Upload: presigned POST to S3, then save key
r = await call("POST", "/uploads", {
  token,
  body: { purpose: 1, contentType: "image/webp", size: 5_000_000 },
});
check("upload too large rejected", r.status === 400 && r.body.errors[0].field === "size");
r = await call("POST", "/uploads", {
  token,
  body: { purpose: 1, contentType: "image/webp", size: 1000 },
});
check(
  "presigned POST issued",
  r.status === 201 && r.body.data.url && r.body.data.fields.Policy,
  JSON.stringify(r.body),
);
const up = r.body.data;
const form = new FormData();
Object.entries(up.fields).forEach(([k, v]) => form.append(k, v));
form.append("file", new Blob([new Uint8Array(1000)], { type: "image/webp" }));
const s3res = await fetch(up.url, { method: "POST", body: form });
check(
  "file uploaded to S3 with presigned POST",
  s3res.status === 204 || s3res.status === 201,
  String(s3res.status),
);
r = await call("PATCH", "/me", { token, body: { photoKey: "users/someone-else/profile/x.webp" } });
check("foreign photo key rejected", r.status === 400);
r = await call("PATCH", "/me", { token, body: { photoKey: up.key } });
check(
  "photo saved, signed GET url returned",
  r.status === 200 && r.body.data.photoUrl?.includes("X-Amz-Signature"),
  JSON.stringify(r.body),
);
const photoRes = await fetch(r.body.data.photoUrl);
check("signed GET url downloads the file", photoRes.status === 200);

// 6. Refresh rotation and reuse detection
r = await call("POST", "/auth/refresh", { cookie });
check(
  "refresh rotates cookie",
  r.status === 200 && r.cookie && r.cookie !== cookie,
  JSON.stringify(r.body),
);
const oldCookie = cookie;
cookie = r.cookie;
token = r.body.data.accessToken;
r = await call("POST", "/auth/refresh", { cookie: oldCookie });
check("reused refresh token rejected", r.status === 401);
r = await call("POST", "/auth/refresh", { cookie });
check("reuse revoked the whole family (current token dead too)", r.status === 401);

// 7. Login (app platform gets refresh token in body)
r = await call("POST", "/auth/login", { body: { email, password: "wrong999" } });
check(
  "wrong password 401 generic",
  r.status === 401 && r.body.message === "Invalid email or password",
);
r = await call("POST", "/auth/login", {
  body: { email, password: "Pass1234" },
  headers: { "X-Client-Platform": "android" },
});
check(
  "android login gets refreshToken in body, no cookie",
  r.status === 200 && r.body.data.refreshToken && !r.cookie,
);
r = await call("POST", "/auth/refresh", {
  body: { refreshToken: r.body.data.refreshToken },
  headers: { "X-Client-Platform": "android" },
});
check("android refresh via body works", r.status === 200 && r.body.data.refreshToken);
r = await call("POST", "/auth/login", { body: { email, password: "Pass1234" } });
token = r.body.data.accessToken;
cookie = r.cookie;

// 8. Password reset
r = await call("POST", "/auth/password-reset-otp", { body: { email: "nobody@maidaan.test" } });
check("reset OTP for unknown email still 200", r.status === 200);
r = await call("POST", "/auth/password-reset-otp", { body: { email } });
await sleep(300);
const resetOtp = lastMatch(/password reset code is (\d{6})/g);
r = await call("POST", "/auth/password-reset", {
  body: { email, otp: resetOtp, newPassword: "NewPass123" },
});
check("password reset works", r.status === 200, JSON.stringify(r.body));
r = await call("POST", "/auth/refresh", { cookie });
check("reset signed out existing sessions", r.status === 401);
r = await call("POST", "/auth/login", { body: { email, password: "NewPass123" } });
check("login with new password", r.status === 200);
const memberToken = r.body.data.accessToken;

// 9. Admin: superadmin creates admin, admin creates organizer, invites
r = await call("POST", "/auth/login", {
  body: { email: "owner@maidaan.test", password: "Owner1234" },
});
check(
  "superadmin password step asks for the emailed code",
  r.status === 200 && r.body.data.twoFactorRequired && !r.body.data.accessToken,
  JSON.stringify(r.body),
);
r = await signIn("owner@maidaan.test", "Owner1234");
const superToken = r.body.data.accessToken;
check("superadmin login (second step)", r.status === 200 && r.body.data.user.accountRole === 1);
r = await call("GET", "/users", { token: memberToken });
check("member cannot list users", r.status === 403);
const adminEmail = `admin${Date.now()}@maidaan.test`;
r = await call("POST", "/users", {
  token: superToken,
  body: { fullName: "Admin One", email: adminEmail, accountRole: 2 },
});
check(
  "superadmin creates admin (guest status)",
  r.status === 201 && r.body.data.accountStatus === 1,
  JSON.stringify(r.body),
);
const adminId = r.body.data.id;
await sleep(300);
let inviteToken = lastMatch(/\/invites\/([A-Za-z0-9_-]+)/g);
r = await call("POST", `/users/${adminId}/invites`, { token: superToken });
check("resend invite", r.status === 200);
await sleep(300);
const oldInvite = inviteToken;
inviteToken = lastMatch(/\/invites\/([A-Za-z0-9_-]+)/g);
r = await call("GET", `/invites/${oldInvite}`);
check("old invite link revoked after resend", r.status === 404);
r = await call("GET", `/invites/${inviteToken}`);
check(
  "invite details",
  r.status === 200 && r.body.data.email === adminEmail && r.body.data.invitedBy === "Maidaan Owner",
  JSON.stringify(r.body),
);
r = await call("POST", `/invites/${inviteToken}/acceptance`, {
  body: { acceptTerms: true, password: "Admin1234", phone },
});
check(
  "phone already used by another account -> 409",
  r.status === 409 && r.body.errors[0].field === "phone",
);
const adminPhone = String(Number(phone) + 1).slice(0, 10);
r = await call("POST", `/invites/${inviteToken}/acceptance`, {
  body: { acceptTerms: true, password: "Admin1234", phone: adminPhone },
});
check(
  "accept invite -> verified admin, logged in",
  r.status === 200 && r.body.data.user.accountStatus === 3 && r.body.data.accessToken,
  JSON.stringify(r.body),
);
const adminToken = r.body.data.accessToken;
r = await call("GET", `/invites/${inviteToken}`);
check("accepted invite can't be reused", r.status === 404);
r = await call("POST", "/users", {
  token: adminToken,
  body: { fullName: "Admin Two", email: "a2@maidaan.test", accountRole: 2 },
});
check("admin cannot create admin", r.status === 403);
r = await call("POST", "/users", {
  token: adminToken,
  body: { fullName: "Organizer One", email: `org${Date.now()}@maidaan.test`, accountRole: 3 },
});
check("admin creates organizer", r.status === 201 && r.body.data.accountRole === 3);
r = await call("POST", "/users", {
  token: adminToken,
  body: { fullName: "Dup", email, accountRole: 3 },
});
check("duplicate email -> 409", r.status === 409);

// 10. List + block
r = await call(
  "GET",
  `/users?search=${encodeURIComponent(email)}&pageSize=5&sortBy=fullName&sortOrder=asc`,
  { token: adminToken },
);
check(
  "list users with search + meta",
  r.status === 200 && r.body.meta.total >= 1 && r.body.data[0].id,
  JSON.stringify(r.body).slice(0, 300),
);
const memberId = r.body.data.find((u) => u.email === email)?.id;
r = await call("PATCH", `/users/${adminId}/status`, {
  token: adminToken,
  body: { isBlocked: true },
});
check("admin cannot block self", r.status === 403);
r = await call("PATCH", `/users/${memberId}/status`, {
  token: adminToken,
  body: { isBlocked: true },
});
check("admin blocks member", r.status === 200 && r.body.data.accountStatus === 4);
r = await call("GET", "/me", { token: memberToken });
check("blocked member's token stops working immediately", r.status === 403);
r = await call("POST", "/auth/login", { body: { email, password: "NewPass123" } });
check("blocked member cannot log in", r.status === 403);
r = await call("PATCH", `/users/${memberId}/status`, {
  token: adminToken,
  body: { isBlocked: false },
});
check("unblock restores verified", r.status === 200 && r.body.data.accountStatus === 3);

// 11. Sign up over a verified email
r = await call("POST", "/auth/register", {
  body: { acceptTerms: true, fullName: "Again", email, password: "Pass1234" },
});
check("register with verified email -> 409", r.status === 409);

// 12. Change password + logout
r = await call("POST", "/auth/login", { body: { email, password: "NewPass123" } });
token = r.body.data.accessToken;
cookie = r.cookie;
r = await call("PATCH", "/me/password", {
  token,
  body: { currentPassword: "wrong", newPassword: "Another123" },
});
check(
  "change password needs current",
  r.status === 400 && r.body.errors[0].field === "currentPassword",
);
r = await call("PATCH", "/me/password", {
  token,
  body: { currentPassword: "NewPass123", newPassword: "Another123" },
});
check("change password returns new session", r.status === 200 && r.cookie);
r = await call("POST", "/auth/refresh", { cookie });
check("old session revoked after password change", r.status === 401);
cookie = (await call("POST", "/auth/login", { body: { email, password: "Another123" } })).cookie;
r = await call("POST", "/auth/logout", { cookie });
check("logout clears cookie", r.status === 200);
r = await call("POST", "/auth/refresh", { cookie });
check("logged-out session can't refresh", r.status === 401);

const failed = results.filter((x) => x[0] === "FAIL");
results.forEach((x) => console.log(x[0], x[1], x[2] ? "=> " + x[2].slice(0, 300) : ""));
console.log(`\n${results.length - failed.length}/${results.length} passed`);
