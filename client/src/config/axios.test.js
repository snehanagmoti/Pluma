import API, { logout } from "./axios";
import { storeUser, getStoredUser } from "./session";

// Replace the HTTP layer with a scripted fake server.
const useServer = handler => {
  const calls = [];
  API.defaults.adapter = async config => {
    calls.push(`${config.method.toUpperCase()} ${config.url}`);
    const [status, data] = handler(config, calls);
    const response = { status, data, headers: {}, config, request: {} };
    if (status >= 400) {
      const error = new Error(`HTTP ${status}`);
      error.config = config;
      error.response = response;
      throw error;
    }
    return response;
  };
  return calls;
};

describe("API client session handling", () => {
  // On /login the client clears the session without navigating (jsdom has no navigation).
  beforeEach(() => window.history.pushState({}, "", "/login"));

  it("refreshes once on 401 and retries the original request", async () => {
    let expired = true;
    const calls = useServer(config => {
      if (config.url === "/auth/refresh") { expired = false; return [200, {}]; }
      return expired ? [401, {}] : [200, { ok: true }];
    });
    const res = await API.get("/books/mine");
    expect(res.data).toEqual({ ok: true });
    expect(calls).toEqual(["GET /books/mine", "POST /auth/refresh", "GET /books/mine"]);
  });

  it("shares a single refresh between concurrent 401s", async () => {
    let expired = true;
    const calls = useServer(config => {
      if (config.url === "/auth/refresh") { expired = false; return [200, {}]; }
      return expired ? [401, {}] : [200, { ok: true }];
    });
    await Promise.all([API.get("/a"), API.get("/b"), API.get("/c")]);
    expect(calls.filter(call => call === "POST /auth/refresh")).toHaveLength(1);
  });

  it("clears the local session when refresh fails", async () => {
    storeUser({ _id: "u1" });
    useServer(() => [401, {}]);
    await expect(API.get("/books/mine")).rejects.toBeTruthy();
    expect(getStoredUser()).toBeNull();
  });

  it("logout clears the local session even if the network fails", async () => {
    storeUser({ _id: "u1" });
    useServer(() => [500, {}]);
    await logout();
    expect(getStoredUser()).toBeNull();
  });
});
