import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { scrubEvent, scrubUrl, reportError } = require("../config/sentry");

describe("error report privacy", () => {
  it("removes bodies, cookies, auth headers and query strings", () => {
    const event = scrubEvent({
      request: {
        url: "https://api.maidaanapp.live/api/v1/invites/secret-token-123?x=1",
        data: '{"password":"x"}',
        cookies: { refreshToken: "r" },
        query_string: "otp=123456",
        headers: { authorization: "Bearer t", cookie: "a=b", "user-agent": "Chrome" },
      },
      user: { id: "u-1", email: "a@b.c", ip_address: "1.2.3.4" },
    });
    expect(event.request).toEqual({
      url: "https://api.maidaanapp.live/api/v1/invites/[token]",
      headers: { "user-agent": "Chrome" },
    });
    expect(event.user).toEqual({ id: "u-1" });
  });

  it("drops the user when there is no id", () => {
    expect(scrubEvent({ user: { ip_address: "1.2.3.4" } }).user).toBeUndefined();
  });

  it("keeps ordinary paths", () => {
    expect(scrubUrl("/api/v1/matches/abc/live?since=3")).toBe("/api/v1/matches/abc/live");
  });

  it("is a no-op without a DSN", () => {
    expect(() => reportError(new Error("x"), { userId: "u" })).not.toThrow();
  });
});
