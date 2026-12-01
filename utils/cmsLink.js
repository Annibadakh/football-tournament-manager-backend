// What an admin pastes as a CMS link: a Maidaan page (full URL or path) or an external https URL.
const { ENTITY_TYPE } = require("../constants/common.constants");

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const INTERNAL_PATHS = [
  { type: ENTITY_TYPE.TOURNAMENT, pattern: /^\/tournaments\/([a-z0-9-]{1,160})\/?$/i },
  { type: ENTITY_TYPE.TEAM, pattern: new RegExp(`^/teams/(${UUID})/?$`, "i") },
  { type: ENTITY_TYPE.PLAYER, pattern: new RegExp(`^/players/(${UUID})/?$`, "i") },
  { type: ENTITY_TYPE.MATCH, pattern: new RegExp(`^/matches/(${UUID})/?$`, "i") },
];

const PATH_FOR_TYPE = Object.freeze({
  [ENTITY_TYPE.TOURNAMENT]: "/tournaments/",
  [ENTITY_TYPE.TEAM]: "/teams/",
  [ENTITY_TYPE.PLAYER]: "/players/",
  [ENTITY_TYPE.MATCH]: "/matches/",
});

/**
 * Returns { kind: "none" } | { kind: "internal", targetType, targetId } |
 * { kind: "external", url } | { kind: "invalid", message }.
 */
const parseCmsLink = (input, appUrl) => {
  const value = (input ?? "").trim();
  if (!value) return { kind: "none" };
  let path = null;
  if (value.startsWith("/")) path = value;
  else {
    let url;
    try {
      url = new URL(value);
    } catch {
      return { kind: "invalid", message: "Paste a full link (https://…) or a Maidaan page path" };
    }
    const app = new URL(appUrl);
    if (url.host === app.host) path = url.pathname;
    else if (url.protocol !== "https:")
      return { kind: "invalid", message: "External links must start with https://" };
    else return { kind: "external", url: url.toString() };
  }
  const match = INTERNAL_PATHS.map(({ type, pattern }) => [type, path.match(pattern)]).find(
    ([, found]) => found,
  );
  if (!match)
    return {
      kind: "invalid",
      message: "Link to a tournament, team, player or match page, or an external website",
    };
  return { kind: "internal", targetType: match[0], targetId: match[1][1].toLowerCase() };
};

const internalPath = (targetType, targetId) =>
  targetType && targetId ? `${PATH_FOR_TYPE[targetType]}${targetId}` : null;

module.exports = { parseCmsLink, internalPath };
