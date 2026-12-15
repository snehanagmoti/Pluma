// Guard for scripts that delete or overwrite data (seeding, resets).
// They refuse to run against anything but a local database unless the
// operator explicitly opts in, and never when NODE_ENV=production.
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "mongo", "mongodb"]);

const hostsOf = uri => {
  const match = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)/i.exec(uri || "");
  if (!match) return [];
  return match[1].split(",").map(host => host.replace(/:\d+$/, "").toLowerCase());
};

const assertSafeTarget = (uri, action = "modify data") => {
  if (!uri) throw new Error("MONGO_URI is not set");
  if (process.env.NODE_ENV === "production") {
    throw new Error(`Refusing to ${action}: NODE_ENV is production`);
  }
  const hosts = hostsOf(uri);
  const isSrv = /^mongodb\+srv:/i.test(uri);
  const allLocal = hosts.length > 0 && !isSrv && hosts.every(host => LOCAL_HOSTS.has(host));
  if (!allLocal && process.env.ALLOW_REMOTE_SEED !== "yes-i-understand") {
    throw new Error(
      `Refusing to ${action} on non-local database host(s) ${hosts.join(", ") || "(unknown)"}. ` +
      "Set ALLOW_REMOTE_SEED=yes-i-understand to override for a disposable staging database."
    );
  }
};

module.exports = { assertSafeTarget, hostsOf };
