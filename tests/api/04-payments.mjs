import os from "node:os";
import path from "node:path";
// Phase 3 teams/squads/staff API end-to-end checks
import fs from "node:fs";
import { signIn } from "./lib/signIn.mjs";
const API = process.env.API_URL ?? "http://localhost:5055/api/v1";
const LOG = process.env.API_LOG ?? "/tmp/maidaan-api.log";
const results = [];
const check = (n, c, d = "") => results.push([c ? "PASS" : "FAIL", n, c ? "" : d]);
const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");
const logText = () => strip(fs.readFileSync(LOG, "utf8"));
const lastMatch = (re) => [...logText().matchAll(re)].at(-1)?.[1];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (method, path, { body, token } = {}) => {
  const res = await fetch(API + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const j = (x) => JSON.stringify(x).slice(0, 350);
const login = async (email, password) => (await signIn(email, password)).body.data.accessToken;
const run = Date.now().toString().slice(-7);
let phoneSeq = 0;
const nextPhone = () => `7${run}${String(phoneSeq++).padStart(2, "0")}`.slice(0, 10);

// Verified player with positions (positionIds[0] primary)
const makePlayer = async (name, positionIds) => {
  const email = `${name.toLowerCase().replace(/\s/g, "")}${run}@maidaan.test`;
  const r = await call("POST", "/auth/register", {
    body: { acceptTerms: true, fullName: name, email, password: "Pass1234" },
  });
  const token = r.body.data.accessToken;
  await sleep(200);
  const otp =
    lastMatch(new RegExp(`to: "${email}"[\\s\\S]*?verification code is (\\d{6})`, "g")) ??
    lastMatch(/verification code is (\d{6})/g);
  const v = await call("POST", "/auth/email-verification", {
    token,
    body: { otp, phone: nextPhone() },
  });
  await call("PUT", "/me/positions", {
    token,
    body: { positions: positionIds.map((id, i) => ({ positionId: id, isPrimary: i === 0 })) },
  });
  return { email, token, id: v.body.data.id, name };
};
const inviteTokenFor = (email) =>
  lastMatch(new RegExp(`to: "${email}"[\\s\\S]*?/invites/([A-Za-z0-9_-]+)`, "g"));

const A = await login("owner@maidaan.test", "Owner1234");
const O = await login("organizer@maidaan.test", "Organizer1");
const orgId = (await call("GET", "/me", { token: O })).body.data.id;
const cityId = (
  await call("POST", "/places", { token: A, body: { googlePlaceId: "sample-shirdi" } })
).body.data.id;
const venueId = (
  await call("POST", "/places", { token: O, body: { googlePlaceId: "sample-shirdi-turf" } })
).body.data.id;
const cats = (await call("GET", "/tournament-categories")).body.data;
const makeTournament = async (name, fee, maxTeams) => {
  const t = (
    await call("POST", "/tournaments", {
      token: A,
      body: { name, organizerId: orgId, cityPlaceId: cityId },
    })
  ).body.data;
  await call("PATCH", `/tournaments/${t.slug}`, {
    token: O,
    body: {
      tournamentFormat: 1,
      gameFormatId: cats.gameFormats[0].id,
      ageGroupId: cats.ageGroups[0].id,
      genderCategoryId: cats.genderCategories[0].id,
      startDate: "2027-02-10",
      endDate: "2027-02-12",
      registrationDeadline: "2027-02-05",
      entryFee: fee,
      minTeams: 2,
      maxTeams,
      minSquadSize: 5,
      maxSquadSize: 7,
      venuePlaceId: venueId,
    },
  });
  const r = await call("PATCH", `/tournaments/${t.slug}/status`, { token: O, body: { status: 2 } });
  return r.body.data.slug;
};
import crypto from "node:crypto";
const KEY_SECRET = "local-key-secret";
const WEBHOOK_SECRET = "local-webhook-secret";
const hmac = (secret, payload) => crypto.createHmac("sha256", secret).update(payload).digest("hex");
const webhook = async (event, entity, { signature } = {}) => {
  const raw = JSON.stringify({ event, payload: { payment: { entity } } });
  const res = await fetch(API + "/payments/webhook", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Razorpay-Signature": signature ?? hmac(WEBHOOK_SECRET, raw),
    },
    body: raw,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const getRaw = async (path, token) => {
  const res = await fetch(API + path, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  return {
    status: res.status,
    type: res.headers.get("content-type"),
    disposition: res.headers.get("content-disposition"),
    bytes: Buffer.from(await res.arrayBuffer()),
  };
};

const PAID = await makeTournament(`Fee Cup ${run}`, 1500, 8);
const FREE = await makeTournament(`Free Cup ${run}`, 0, 8);
check("setup tournaments", PAID && FREE);
const players = [];
for (const [n, pos] of [
  ["Raj One", [4]],
  ["Ravi Two", [3]],
  ["Rohan Three", [2]],
  ["Rahul Four", [1]],
  ["Ramesh Five", [4]],
  ["Rakesh Six", [3]],
])
  players.push(await makePlayer(n, pos));
const [C1, C2, C3, C4, C5, C6] = players;
const pos = {
  [C1.email]: 4,
  [C2.email]: 3,
  [C3.email]: 2,
  [C4.email]: 1,
  [C5.email]: 4,
  [C6.email]: 3,
};
const approvedTeam = async (slug, captain, name, short) => {
  const r = await call("POST", `/tournaments/${slug}/team-requests`, {
    token: captain.token,
    body: { name, shortName: short, jerseyNumber: 10, positionId: pos[captain.email] },
  });
  if (r.status !== 201) console.log("request failed", j(r.body));
  const a = await call("PATCH", `/teams/${r.body.data?.id}/review`, {
    token: O,
    body: { decision: "approve" },
  });
  if (a.status !== 200) console.log("approve failed", j(a.body));
  return a.body.data;
};

// --- Online payment via checkout callback ---
let t1 = await approvedTeam(PAID, C1, "Shirdi Strikers", "SST");
check("paid tournament approval → awaiting payment", t1.status === 3, j(t1));
let r = await call("GET", `/teams/${t1.id}/payments`, { token: C1.token });
check(
  "captain sees charges ₹1500 + ₹36 = ₹1536",
  r.status === 200 &&
    r.body.data.charges.entryFee === 1500 &&
    r.body.data.charges.convenienceFee === 36 &&
    r.body.data.charges.total === 1536 &&
    r.body.data.charges.convenienceFeePercent === 2.36,
  j(r.body),
);
check(
  "captain can pay online, no payments yet",
  r.body.data.canPayOnline === true && r.body.data.payments.length === 0,
  j(r.body),
);
r = await call("GET", `/teams/${t1.id}/payments`, { token: C2.token });
check("another player can't see payments", r.status === 403, j(r.body));
r = await call("GET", `/teams/${t1.id}/payments`, { token: O });
check(
  "organizer sees payments (can't pay online)",
  r.status === 200 && r.body.data.canPayOnline === false,
  j(r.body),
);
r = await call("POST", `/teams/${t1.id}/payment-orders`, { token: O });
check("organizer can't create an order", r.status === 403, j(r.body));
r = await call("POST", `/teams/${t1.id}/payment-orders`, { token: C1.token });
const order1 = r.body.data;
check(
  "captain creates order (paise, key, prefill)",
  r.status === 201 &&
    order1.amountPaise === 153600 &&
    order1.keyId === "rzp_test_localmock" &&
    order1.orderId.startsWith("order_mock") &&
    order1.prefill.email === C1.email &&
    order1.prefill.contact.startsWith("+91"),
  j(r.body),
);
r = await call("POST", `/teams/${t1.id}/payment-orders`, { token: C1.token });
check(
  "retry reuses the open order",
  r.body.data.orderId === order1.orderId && r.body.data.paymentId === order1.paymentId,
  j(r.body),
);
r = await call("POST", `/payments/${order1.paymentId}/failure`, {
  token: C1.token,
  body: { reason: "Card declined by bank" },
});
check("checkout failure recorded", r.status === 200, j(r.body));
r = await call("GET", `/teams/${t1.id}/payments`, { token: C1.token });
check(
  "captain sees last failure reason",
  r.body.data.lastFailureReason === "Card declined by bank",
  j(r.body),
);
r = await call("POST", `/payments/${order1.paymentId}/verification`, {
  token: C1.token,
  body: { orderId: order1.orderId, paymentId: "pay_fake1", signature: "deadbeef" },
});
check("bad checkout signature rejected", r.status === 400, j(r.body));
r = await call("GET", `/teams/${t1.id}`, { token: C1.token });
check("team still awaiting payment after bad signature", r.body.data.status === 3, j(r.body));
r = await call("POST", `/payments/${order1.paymentId}/verification`, {
  token: C2.token,
  body: {
    orderId: order1.orderId,
    paymentId: "pay_fake1",
    signature: hmac(KEY_SECRET, `${order1.orderId}|pay_fake1`),
  },
});
check("another user can't verify the captain's payment", r.status === 404, j(r.body));
const sig1 = hmac(KEY_SECRET, `${order1.orderId}|pay_real1${run}`);
r = await call("POST", `/payments/${order1.paymentId}/verification`, {
  token: C1.token,
  body: { orderId: order1.orderId, paymentId: `pay_real1${run}`, signature: sig1 },
});
const receipt1 = r.body.data?.receiptNumber;
check(
  "valid signature → payment paid with receipt number",
  r.status === 200 &&
    r.body.data.status === 2 &&
    /^MDN-\d{4}-\d{6}$/.test(receipt1) &&
    r.body.data.amount === 1536,
  j(r.body),
);
r = await call("GET", `/teams/${t1.id}`, { token: C1.token });
check("team confirmed after payment", r.body.data.status === 4, j(r.body));
r = await call("POST", `/payments/${order1.paymentId}/verification`, {
  token: C1.token,
  body: { orderId: order1.orderId, paymentId: `pay_real1${run}`, signature: sig1 },
});
check(
  "verification is idempotent",
  r.status === 200 && r.body.data.receiptNumber === receipt1,
  j(r.body),
);
r = await webhook("payment.captured", {
  id: `pay_real1${run}`,
  order_id: order1.orderId,
  amount: 153600,
});
check("webhook after callback changes nothing", r.status === 200, j(r.body));
r = await call("GET", `/teams/${t1.id}/payments`, { token: C1.token });
check(
  "one paid payment listed, failure reason cleared, pay button gone",
  r.body.data.payments.length === 1 &&
    r.body.data.payments[0].status === 2 &&
    r.body.data.payments[0].method === 1 &&
    r.body.data.payments[0].gatewayPaymentId === `pay_real1${run}` &&
    r.body.data.canPayOnline === false,
  j(r.body),
);
const pay1 = r.body.data.payments[0].id;
r = await call("POST", `/teams/${t1.id}/payment-orders`, { token: C1.token });
check("no new order once confirmed", r.status === 409, j(r.body));

// --- Receipts ---
let pdf = await getRaw(`/payments/${pay1}/receipt`, C1.token);
check(
  "captain opens receipt PDF inline",
  pdf.status === 200 &&
    pdf.type === "application/pdf" &&
    pdf.bytes.subarray(0, 5).toString() === "%PDF-" &&
    pdf.disposition.startsWith("inline") &&
    pdf.disposition.includes(receipt1),
  `${pdf.status} ${pdf.type} ${pdf.disposition}`,
);
fs.writeFileSync(path.join(os.tmpdir(), "maidaan-receipt-online.pdf"), pdf.bytes);
pdf = await getRaw(`/payments/${pay1}/receipt?download=1`, O);
check(
  "organizer downloads receipt (attachment)",
  pdf.status === 200 && pdf.disposition.startsWith("attachment"),
  `${pdf.status} ${pdf.disposition}`,
);
pdf = await getRaw(`/payments/${pay1}/receipt`, A);
check("admin opens receipt", pdf.status === 200, String(pdf.status));
pdf = await getRaw(`/payments/${pay1}/receipt`, C2.token);
check("other player can't open receipt", pdf.status === 403, String(pdf.status));
pdf = await getRaw(`/payments/${pay1}/receipt`);
check("receipt needs login", pdf.status === 401, String(pdf.status));
pdf = await getRaw(`/payments/${order1.paymentId}/receipt`, C1.token);
check("same id → same receipt (paymentId stable)", pdf.status === 200, String(pdf.status));

// --- Webhook-only confirmation ---
const t2 = await approvedTeam(PAID, C2, "Rahata Royals", "RRY");
r = await call("POST", `/teams/${t2.id}/payment-orders`, { token: C2.token });
const order2 = r.body.data;
r = await webhook("payment.captured", {
  id: `pay_wh2${run}`,
  order_id: order2.orderId,
  amount: 100,
});
check("webhook with wrong amount acknowledged", r.status === 200, j(r.body));
r = await call("GET", `/teams/${t2.id}`, { token: C2.token });
check("wrong amount does not confirm the team", r.body.data.status === 3, j(r.body));
r = await webhook(
  "payment.captured",
  { id: `pay_wh2${run}`, order_id: order2.orderId, amount: 153600 },
  { signature: "bad" },
);
check("webhook with bad signature rejected", r.status === 400, j(r.body));
r = await webhook("payment.failed", {
  id: `pay_wh2f${run}`,
  order_id: order2.orderId,
  amount: 153600,
  error_description: "UPI request expired",
});
check("payment.failed webhook acknowledged", r.status === 200, j(r.body));
r = await webhook("order.paid", { id: `pay_wh2${run}`, order_id: order2.orderId, amount: 153600 });
check("order.paid webhook acknowledged", r.status === 200, j(r.body));
r = await call("GET", `/teams/${t2.id}`, { token: C2.token });
check("webhook confirms the team", r.body.data.status === 4, j(r.body));
r = await call("GET", `/teams/${t2.id}/payments`, { token: C2.token });
check("failure reason hidden once paid", r.body.data.lastFailureReason === null, j(r.body));
r = await webhook("unknown.event", { id: "x", order_id: "order_none" });
check("unknown order/event acknowledged", r.status === 200, j(r.body));

// --- Offline payment by organizer ---
const t3 = await approvedTeam(PAID, C3, "Kopargaon Kings", "KPK");
r = await call("PATCH", `/teams/${t3.id}/confirmation`, { token: O, body: { amount: 1500 } });
check(
  "offline confirm needs a mode",
  r.status === 400 && r.body.errors.some((e) => e.field === "mode"),
  j(r.body),
);
r = await call("PATCH", `/teams/${t3.id}/confirmation`, {
  token: C3.token,
  body: { amount: 1500, mode: 1 },
});
check("captain can't record offline payment", r.status === 403, j(r.body));
r = await call("PATCH", `/teams/${t3.id}/confirmation`, {
  token: O,
  body: { amount: 1500, mode: 2, reference: "UTR 4455" },
});
check(
  "organizer records UPI payment → team confirmed",
  r.status === 200 && r.body.data.status === 4,
  j(r.body),
);
r = await call("GET", `/teams/${t3.id}/payments`, { token: C3.token });
const off = r.body.data.payments[0];
check(
  "offline payment listed with mode, reference, recorder",
  off &&
    off.method === 2 &&
    off.offlineMode === 2 &&
    off.reference === "UTR 4455" &&
    off.amount === 1500 &&
    off.convenienceFee === 0 &&
    off.recordedBy &&
    off.receiptNumber,
  j(r.body),
);
pdf = await getRaw(`/payments/${off.id}/receipt`, C3.token);
check(
  "offline receipt PDF for captain",
  pdf.status === 200 && pdf.bytes.subarray(0, 5).toString() === "%PDF-",
  String(pdf.status),
);
fs.writeFileSync(path.join(os.tmpdir(), "maidaan-receipt-offline.pdf"), pdf.bytes);
r = await call("PATCH", `/teams/${t3.id}/confirmation`, {
  token: O,
  body: { amount: 1500, mode: 1 },
});
check("confirming twice is blocked", r.status === 409, j(r.body));

// --- Late payment → refund due ---
const t4 = await approvedTeam(PAID, C4, "Sinnar Stars", "SNS");
r = await call("POST", `/teams/${t4.id}/payment-orders`, { token: C4.token });
const order4 = r.body.data;
await call("PATCH", `/teams/${t4.id}/confirmation`, { token: O, body: { amount: 1500, mode: 1 } });
r = await webhook("payment.captured", {
  id: `pay_late${run}`,
  order_id: order4.orderId,
  amount: 153600,
});
r = await call("GET", `/teams/${t4.id}/payments`, { token: C4.token });
check(
  "late online payment kept as refund due",
  r.body.data.payments.length === 2 &&
    r.body.data.payments.some((p) => p.status === 3 && p.method === 1) &&
    r.body.data.payments.some((p) => p.status === 2 && p.method === 2),
  j(r.body),
);
const late = r.body.data.payments.find((p) => p.status === 3);
pdf = await getRaw(`/payments/${late.id}/receipt`, O);
check("refund-due payment still has a receipt", pdf.status === 200, String(pdf.status));
fs.writeFileSync(path.join(os.tmpdir(), "maidaan-receipt-refund.pdf"), pdf.bytes);

// --- Organizer list + free tournament + closed window ---
r = await call("GET", `/tournaments/${PAID}/teams`, { token: O });
const byName = Object.fromEntries(r.body.data.map((t) => [t.name, t]));
check(
  "organizer team list carries latest payment",
  byName["Shirdi Strikers"].latestPayment?.method === 1 &&
    byName["Kopargaon Kings"].latestPayment?.method === 2 &&
    byName["Sinnar Stars"].latestPayment,
  j(r.body.data.map((t) => [t.name, t.latestPayment])),
);
r = await call("GET", `/tournaments/${PAID}/teams`);
check(
  "public team list has no payment info",
  r.body.data.every((t) => t.latestPayment === undefined),
  j(r.body.data[0]),
);
const t5 = await approvedTeam(FREE, C5, "Free Kickers", "FKK");
check("free tournament approval confirms directly", t5.status === 4, j(t5));
r = await call("GET", `/teams/${t5.id}/payments`, { token: C5.token });
check(
  "free tournament has no charges",
  r.body.data.charges === null && r.body.data.canPayOnline === false,
  j(r.body),
);
r = await call("POST", `/teams/${t5.id}/payment-orders`, { token: C5.token });
check("free team can't create an order", r.status === 409, j(r.body));
const t6 = await approvedTeam(PAID, C6, "Late Lions", "LLN");
r = await call("PATCH", `/tournaments/${PAID}/status`, { token: O, body: { status: 3 } });
const started = r.status === 200;
r = await call("POST", `/teams/${t6.id}/payment-orders`, { token: C6.token });
check(
  started
    ? "online payment closed once tournament starts"
    : "(tournament could not start; order still allowed)",
  started ? r.status === 400 : r.status === 201,
  j(r.body),
);
r = await call("PATCH", `/teams/${t6.id}/confirmation`, {
  token: O,
  body: { amount: 1500, mode: 3 },
});
check(
  "organizer can still record offline payment",
  r.status === 200 && r.body.data.status === 4,
  j(r.body),
);

const fails = results.filter((x) => x[0] === "FAIL");
results.forEach(([s, n, d]) => console.log(`${s} ${n}${d ? "  → " + d : ""}`));
console.log(`\n${results.length - fails.length}/${results.length} passed`);
process.exit(fails.length ? 1 : 0);
