// CSRF protection for cookie-authenticated requests.
//
// Cookies are SameSite=Lax, which already stops cross-site form posts in
// modern browsers. As defence in depth, any state-changing request that could
// carry our cookies must come from an allowed origin (checked via the Origin
// header, falling back to Referer). Requests authenticated with an explicit
// Bearer header are not vulnerable to CSRF and are not checked.
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const originOf = value => {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
};

const createCsrfGuard = allowedOrigins => {
  const allowed = new Set(allowedOrigins);
  return (req, res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    if ((req.get("Authorization") || "").startsWith("Bearer ")) return next();
    const hasCookies = Boolean(req.get("Cookie"));
    if (!hasCookies) return next();
    const origin = req.get("Origin") || originOf(req.get("Referer"));
    const sameHost = origin && originOf(`${req.protocol}://${req.get("host")}`) === origin;
    if (origin && (allowed.has(origin) || sameHost)) return next();
    return res.status(403).json({ message: "Request origin not allowed" });
  };
};

module.exports = { createCsrfGuard };
