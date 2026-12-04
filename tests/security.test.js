import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { sequelize } = require("../models");
const authService = require("../services/auth.service");
const auditService = require("../services/audit.service");
const accountDeletionService = require("../services/accountDeletion.service");
const emailService = require("../services/email.service");
const otpService = require("../services/otp.service");
const tokenService = require("../services/token.service");
const twoFactorService = require("../services/twoFactor.service");
const { hashPassword } = require("../services/password.service");
const userRepository = require("../repositories/user.repository");
const trustedDeviceRepository = require("../repositories/trustedDevice.repository");
const deletionRequestRepository = require("../repositories/deletionRequest.repository");
const auditRepository = require("../repositories/audit.repository");
const { registerSchema } = require("../validations/auth.schema");
const { acceptTermsSchema, decideDeletionRequestSchema } = require("../validations/account.schema");
const { LOGIN_LOCK, OTP_PURPOSE } = require("../constants/auth.constants");
const {
  ACCOUNT_ROLE,
  ACCOUNT_STATUS,
  DELETION_REQUEST_STATUS,
  TERMS_VERSION,
} = require("../constants/user.constants");
const { AUDIT_ACTION } = require("../constants/audit.constants");

const fakeTransaction = { LOCK: { UPDATE: "UPDATE" } };
let passwordHash;

beforeAll(async () => {
  passwordHash = await hashPassword("Pass1234");
});

beforeEach(() => {
  vi.spyOn(sequelize, "transaction").mockImplementation(async (fn) => fn(fakeTransaction));
  vi.spyOn(emailService, "queueEmail").mockResolvedValue();
  vi.spyOn(tokenService, "createSession").mockResolvedValue({
    accessToken: "a",
    refreshToken: "r",
  });
});

afterEach(() => vi.restoreAllMocks());

const makeUser = (overrides = {}) => ({
  id: 7,
  uuid: "6f1c2b0e-8d4f-4a49-9f61-1a2b3c4d5e6f",
  fullName: "Aniket B",
  email: "aniket@example.com",
  passwordHash,
  accountRole: ACCOUNT_ROLE.MEMBER,
  accountStatus: ACCOUNT_STATUS.VERIFIED,
  failedLoginCount: 0,
  failedLoginFirstAt: null,
  lockedUntil: null,
  ...overrides,
});

describe("consent", () => {
  it("sign-up requires accepting the privacy policy and terms", () => {
    const base = { fullName: "Aniket", email: "a@b.co", password: "Pass1234" };
    expect(registerSchema.safeParse(base).success).toBe(false);
    expect(registerSchema.safeParse({ ...base, acceptTerms: false }).success).toBe(false);
    expect(registerSchema.safeParse({ ...base, acceptTerms: true }).success).toBe(true);
  });

  it("only the current terms version can be accepted", () => {
    expect(acceptTermsSchema.safeParse({ version: TERMS_VERSION }).success).toBe(true);
    expect(acceptTermsSchema.safeParse({ version: TERMS_VERSION + 1 }).success).toBe(false);
  });
});

describe("account lockout", () => {
  it("refuses a locked account before checking the password", async () => {
    const user = makeUser({ lockedUntil: new Date(Date.now() + 10 * 60 * 1000) });
    vi.spyOn(userRepository, "findUserByEmail").mockResolvedValue(user);

    await expect(
      authService.login({ email: user.email, password: "Pass1234" }, {}),
    ).rejects.toMatchObject({ status: 423, code: "ACCOUNT_LOCKED" });
    expect(tokenService.createSession).not.toHaveBeenCalled();
  });

  it("locks after the last allowed failure in the window and emails the owner", async () => {
    const user = makeUser({
      failedLoginCount: LOGIN_LOCK.MAX_FAILURES - 1,
      failedLoginFirstAt: new Date(Date.now() - 60 * 1000),
    });
    vi.spyOn(userRepository, "findUserByEmail").mockResolvedValue(user);
    vi.spyOn(userRepository, "findUserByIdForUpdate").mockResolvedValue(user);
    const update = vi
      .spyOn(userRepository, "updateUser")
      .mockImplementation(async (target, changes) => Object.assign(target, changes));
    vi.spyOn(userRepository, "findUserById").mockImplementation(async () => user);

    await expect(
      authService.login({ email: user.email, password: "wrong999" }, {}),
    ).rejects.toMatchObject({ status: 423 });
    expect(update.mock.calls[0][1].lockedUntil.getTime()).toBeGreaterThan(Date.now());
    expect(emailService.queueEmail.mock.calls[0][0].to).toBe(user.email);
  });

  it("starts a new window when the last failure is old", async () => {
    const user = makeUser({
      failedLoginCount: 3,
      failedLoginFirstAt: new Date(Date.now() - (LOGIN_LOCK.WINDOW_MINUTES + 1) * 60 * 1000),
    });
    vi.spyOn(userRepository, "findUserByEmail").mockResolvedValue(user);
    vi.spyOn(userRepository, "findUserByIdForUpdate").mockResolvedValue(user);
    const update = vi.spyOn(userRepository, "updateUser").mockResolvedValue(user);

    await expect(
      authService.login({ email: user.email, password: "wrong999" }, {}),
    ).rejects.toMatchObject({ status: 401 });
    expect(update.mock.calls[0][1].failedLoginCount).toBe(1);
    expect(emailService.queueEmail).not.toHaveBeenCalled();
  });
});

describe("two-step login", () => {
  it("members get a session straight away", async () => {
    vi.spyOn(userRepository, "findUserByEmail").mockResolvedValue(makeUser());
    const result = await authService.login(
      { email: "aniket@example.com", password: "Pass1234" },
      {},
    );
    expect(result.session.accessToken).toBe("a");
  });

  it.each([ACCOUNT_ROLE.SUPERADMIN, ACCOUNT_ROLE.ADMIN, ACCOUNT_ROLE.ORGANIZER])(
    "role %i gets an emailed code instead of a session",
    async (accountRole) => {
      vi.spyOn(userRepository, "findUserByEmail").mockResolvedValue(makeUser({ accountRole }));
      vi.spyOn(otpService, "hasRecentOpenOtp").mockResolvedValue(false);
      const issue = vi.spyOn(otpService, "issueOtp").mockResolvedValue();

      const result = await authService.login(
        { email: "aniket@example.com", password: "Pass1234" },
        {},
      );
      expect(result.challenge).toMatchObject({
        twoFactorRequired: true,
        maskedEmail: "a*****@example.com",
      });
      expect(result.session).toBeUndefined();
      expect(issue).toHaveBeenCalledWith(expect.anything(), OTP_PURPOSE.LOGIN_TWO_FACTOR);
    },
  );

  it("a remembered device skips the code", async () => {
    vi.spyOn(userRepository, "findUserByEmail").mockResolvedValue(
      makeUser({ accountRole: ACCOUNT_ROLE.ADMIN }),
    );
    vi.spyOn(trustedDeviceRepository, "findActiveTrustedDevice").mockResolvedValue({ id: 1 });
    vi.spyOn(trustedDeviceRepository, "touchTrustedDevice").mockResolvedValue();
    const result = await authService.login(
      { email: "aniket@example.com", password: "Pass1234", deviceToken: "remembered" },
      {},
    );
    expect(result.session).toBeDefined();
  });

  it("a challenge token can't be used as an access token or after tampering", async () => {
    const user = makeUser({ accountRole: ACCOUNT_ROLE.ADMIN });
    vi.spyOn(otpService, "hasRecentOpenOtp").mockResolvedValue(true);
    const { challengeToken } = await twoFactorService.startChallenge(user);
    expect(() => tokenService.verifyAccessToken(challengeToken)).toThrow();
    await expect(
      twoFactorService.completeChallenge(
        { challengeToken: `${challengeToken}x`, otp: "123456" },
        {},
      ),
    ).rejects.toMatchObject({ status: 401 });
  });
});

describe("account deletion", () => {
  const admin = { id: 2, accountRole: ACCOUNT_ROLE.ADMIN, fullName: "Admin" };
  const pending = (userOverrides = {}) => ({
    uuid: "req-1",
    status: DELETION_REQUEST_STATUS.PENDING,
    requesterName: "Aniket B",
    user: makeUser(userOverrides),
  });

  it("decision must be approve or reject", () => {
    expect(decideDeletionRequestSchema.safeParse({ decision: "approve" }).success).toBe(true);
    expect(decideDeletionRequestSchema.safeParse({ decision: "delete" }).success).toBe(false);
  });

  it("is blocked while the person runs an active tournament", async () => {
    const request = pending();
    vi.spyOn(deletionRequestRepository, "findRequestByUuidForUpdate").mockResolvedValue(request);
    vi.spyOn(userRepository, "findUserById").mockResolvedValue(request.user);
    vi.spyOn(deletionRequestRepository, "countActiveOrganizedTournaments").mockResolvedValue(1);
    vi.spyOn(deletionRequestRepository, "countActiveCaptaincies").mockResolvedValue(0);

    await expect(
      accountDeletionService.decideDeletionRequest(admin, "req-1", { decision: "approve" }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("an admin can't decide for another admin (only the superadmin can)", async () => {
    vi.spyOn(deletionRequestRepository, "findRequestByUuidForUpdate").mockResolvedValue(
      pending({ accountRole: ACCOUNT_ROLE.ADMIN }),
    );
    await expect(
      accountDeletionService.decideDeletionRequest(admin, "req-1", { decision: "approve" }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("approving removes personal data, keeps the row, audits and emails the old address", async () => {
    const request = pending({ photoKey: null });
    vi.spyOn(deletionRequestRepository, "findRequestByUuidForUpdate").mockResolvedValue(request);
    vi.spyOn(userRepository, "findUserById").mockResolvedValue(request.user);
    vi.spyOn(deletionRequestRepository, "countActiveOrganizedTournaments").mockResolvedValue(0);
    vi.spyOn(deletionRequestRepository, "countActiveCaptaincies").mockResolvedValue(0);
    const update = vi.spyOn(userRepository, "updateUser").mockResolvedValue();
    const erase = vi.spyOn(deletionRequestRepository, "deletePersonalRecords").mockResolvedValue();
    vi.spyOn(deletionRequestRepository, "updateDeletionRequest").mockResolvedValue();
    vi.spyOn(tokenService, "revokeAllSessions").mockResolvedValue();
    vi.spyOn(trustedDeviceRepository, "deleteUserTrustedDevices").mockResolvedValue();
    const audit = vi.spyOn(auditRepository, "createAuditLog").mockResolvedValue();

    await accountDeletionService.decideDeletionRequest(admin, "req-1", { decision: "approve" });

    const changes = update.mock.calls[0][1];
    expect(changes).toMatchObject({
      fullName: "Deleted player",
      phone: null,
      passwordHash: null,
      accountStatus: ACCOUNT_STATUS.DELETED,
    });
    expect(changes.email).toBe(`deleted-${request.user.uuid}@deleted.maidaan.invalid`);
    expect(erase).toHaveBeenCalled();
    expect(audit.mock.calls[0][0].action).toBe(AUDIT_ACTION.ACCOUNT_DELETED);
    expect(emailService.queueEmail.mock.calls[0][0].to).toBe("aniket@example.com");
  });
});

describe("audit log", () => {
  it("a failed write outside a transaction doesn't fail the finished action", async () => {
    vi.spyOn(auditRepository, "createAuditLog").mockRejectedValue(new Error("db down"));
    await expect(
      auditService.recordAction({
        actor: { id: 1 },
        action: AUDIT_ACTION.TEAM_REMOVED,
        entityType: 3,
        summary: "Removed a team",
      }),
    ).resolves.toBeUndefined();
  });

  it("inside a transaction a failed write rolls the change back", async () => {
    vi.spyOn(auditRepository, "createAuditLog").mockRejectedValue(new Error("db down"));
    await expect(
      auditService.recordAction(
        { actor: { id: 1 }, action: AUDIT_ACTION.TEAM_REMOVED, entityType: 3, summary: "x" },
        { transaction: fakeTransaction },
      ),
    ).rejects.toThrow("db down");
  });
});
