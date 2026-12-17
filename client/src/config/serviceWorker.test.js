import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";

// Runs public/sw.js against a fake service worker global: in-memory caches,
// a controllable network, and captured fetch handlers.
const source = readFileSync(resolve(process.cwd(), "public/sw.js"), "utf8"); // vitest runs from client/

const makeEnv = () => {
  const stores = new Map();
  const cacheFor = name => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name);
    const key = request => (typeof request === "string" ? new URL(request, "https://pluma.test").href : request.url);
    return {
      match: async request => store.get(key(request))?.clone(),
      put: async (request, response) => { store.set(key(request), response); },
      addAll: async urls => { for (const url of urls) store.set(key(url), new Response(`cached ${url}`)); },
      keys: async () => [...store.keys()].map(url => new Request(url)),
      delete: async request => store.delete(key(request)),
    };
  };
  const env = {
    online: true,
    handlers: {},
    stores,
    self: {
      location: new URL("https://pluma.test/"),
      addEventListener: (type, handler) => { env.handlers[type] = handler; },
      skipWaiting: async () => undefined,
      clients: { claim: async () => undefined },
    },
    caches: {
      open: async name => cacheFor(name),
      keys: async () => [...stores.keys()],
      delete: async name => stores.delete(name),
    },
    fetch: async request => {
      if (!env.online) throw new TypeError("Failed to fetch");
      return new Response(`network ${new URL(request.url ?? request).pathname}`, { status: 200 });
    },
  };
  new Function("self", "caches", "fetch", source)(env.self, env.caches, env.fetch);
  return env;
};

const dispatch = async (env, url, init = {}) => {
  let responded = null;
  const { mode, ...rest } = init;
  const request = new Request(`https://pluma.test${url}`, rest);
  const event = { request, respondWith: promise => { responded = promise; } };
  Object.defineProperty(request, "mode", { value: mode || "cors" });
  env.handlers.fetch(event);
  return responded ? (await responded).text() : null;
};

describe("offline service worker", () => {
  let env;
  beforeEach(async () => {
    env = makeEnv();
    await new Promise(done => env.handlers.install({ waitUntil: promise => promise.then(done) }));
  });

  it("serves chapters a reader already opened when offline", async () => {
    const chapter = "/api/books/aaaaaaaaaaaaaaaaaaaaaaaa/chapters/bbbbbbbbbbbbbbbbbbbbbbbb";
    expect(await dispatch(env, chapter)).toBe(`network ${chapter}`);
    env.online = false;
    expect(await dispatch(env, chapter)).toBe(`network ${chapter}`);
  });

  it("opens the app shell offline and leaves other API calls to the network", async () => {
    env.online = false;
    expect(await dispatch(env, "/reader/abc", { mode: "navigate" })).toBe("cached /");
    expect(await dispatch(env, "/api/recommendations")).toBeNull();
    expect(await dispatch(env, "/api/books/aaaaaaaaaaaaaaaaaaaaaaaa/chapters?content=1")).toBeNull();
  });

  it("wipes the reading cache on sign-out", async () => {
    await dispatch(env, "/api/books/aaaaaaaaaaaaaaaaaaaaaaaa");
    expect([...env.stores.keys()]).toContain("pluma-reading-v1");
    await new Promise(done => env.handlers.message({ data: { type: "clear-reading-cache" }, waitUntil: promise => promise.then(done) }));
    expect([...env.stores.keys()]).not.toContain("pluma-reading-v1");
  });
});
