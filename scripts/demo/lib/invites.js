// Invites with known tokens, so pending ones can be opened from the login sheet
// (real invites use random tokens that only exist in the email)
const config = require("../../../config/env");
const { sha256 } = require("../../../utils/crypto");
const { INVITE_STATUS, INVITE_TTL_DAYS } = require("../../../constants/invite.constants");

const createInviteMaker = (ctx) => {
  // One maker per seed run: the counter keeps tokens unique across steps
  if (ctx.makeInvite) return ctx.makeInvite;
  const { Invite } = ctx.models;
  const { time } = ctx;
  let counter = 0;
  ctx.inviteLinks = [];

  /**
   * status: PENDING | ACCEPTED | DECLINED | EXPIRED | REVOKED
   * sentDaysAgo: when the invite email went out
   */
  ctx.makeInvite = async ({
    type,
    user,
    inviter,
    status = "PENDING",
    payload = null,
    sentDaysAgo = 1,
    label,
  }) => {
    counter += 1;
    const token = `demo-invite-${String(counter).padStart(4, "0")}-maidaan`;
    const sentAt = time.daysAgo(sentDaysAgo);
    const expiresAt = new Date(sentAt.getTime() + INVITE_TTL_DAYS * time.DAY);
    const answeredAt = new Date(sentAt.getTime() + Math.min(sentDaysAgo, 1) * 0.5 * time.DAY);
    const invite = await Invite.create({
      tokenHash: sha256(token),
      type,
      userId: user.id,
      invitedBy: inviter?.id ?? null,
      status: INVITE_STATUS[status],
      expiresAt,
      acceptedAt: status === "ACCEPTED" ? answeredAt : null,
      payload,
      createdAt: sentAt,
    });
    const url = `${config.appUrl}/invites/${token}`;
    if (status === "PENDING" && expiresAt > time.runStartedAt) {
      ctx.inviteLinks.push({ label, email: user.email, url });
    }
    return { invite, token, url, answeredAt };
  };
  return ctx.makeInvite;
};

module.exports = { createInviteMaker };
