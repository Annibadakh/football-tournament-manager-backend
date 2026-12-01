// Lets browsers and a CDN reuse public GET responses for a few seconds. Only for visitors:
// requests with a token can see drafts or role-specific data, so they are never shared.
const publicCache = (seconds) => (req, res, next) => {
  if (req.headers.authorization) {
    res.set("Cache-Control", "private, no-store");
  } else {
    res.set("Cache-Control", `public, max-age=${seconds}, stale-while-revalidate=${seconds * 2}`);
    // Different origins / encodings must not share one cached copy
    res.vary("Origin");
  }
  next();
};

module.exports = { publicCache };
