// Deterministic verification of the Socialit/X integration, using mocked
// HTTP responses. Run with: npm run x:verify
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

process.env.SOCIALIT_API_KEY = "test-key";
process.env.SOCIALIT_API_BASE_URL = "https://socialit.test/v1";

const projectRoot = new URL("../", import.meta.url).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    const parent = context.parentURL ?? "";
    const hasExtension = /\.[a-zA-Z0-9]+$/.test(specifier);
    if (parent.startsWith(projectRoot) && !parent.includes("/node_modules/") &&
        (specifier.startsWith("./") || specifier.startsWith("../")) && !hasExtension) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

const { normaliseerXPost, normaliseerXAccount, voegXPostsSamen } = await import("../lib/x/types.ts");
const { bouwXConversatie } = await import("../lib/x/conversatie.ts");
const { xTekstLengte, X_MAX_TEKST } = await import("../lib/x/tekst.ts");
const {
  lijstXAccounts, wisXAccountsCache, resolveerXAccount, startXVerbinding, xFollowingTimeline,
  xReacties, xPlaatsReactie, xLike, xRepost, xFoutAntwoord, SocialitError,
} = await import("../lib/x/socialit.ts");

const rawPost = {
  id: "111", text: "Hallo @iemand https://example.com/a", created_at: "2026-12-15T10:00:00.000Z",
  url: "https://x.com/example/status/111", kind: "post", author_id: "42", author_username: "example",
  author_name: "Example", author_avatar_url: "https://pbs.twimg.com/a.jpg", conversation_id: "111",
  like_count: 7, retweet_count: 2, reply_count: 3, quote_count: 1,
  media: [{ media_key: "3_1", type: "photo", url: "https://pbs.twimg.com/media/a.jpg", width: 800, height: 600, alt_text: "Foto" }],
  poll: { id: "p1", options: [{ position: 1, label: "Ja", votes: 4 }, { position: 2, label: "Nee", votes: 2 }], total_votes: 6, voting_status: "open" },
};
const norm = normaliseerXPost(rawPost);
assert.equal(norm.id, "111");
assert.equal(norm.author.username, "example");
assert.equal(norm.author.name, "Example");
assert.equal(norm.likes, 7);
assert.equal(norm.reposts, 2);
assert.equal(norm.replies, 3);
assert.equal(norm.media[0].altText, "Foto");
assert.equal(norm.poll.totalVotes, 6);
assert.equal(norm.url, "https://x.com/example/status/111");

const lookup = normaliseerXPost({
  object: "tweet", id: "222", text: "Losse tweet", created_at: "2026-12-14T09:00:00.000Z",
  author: { id: "7", username: "ander", name: "Ander", avatar_url: "https://pbs.twimg.com/b.jpg" },
  like_count: 4, reply_count: 2, retweet_count: 1, quote_count: 0,
});
assert.equal(lookup.id, "222");
assert.equal(lookup.author.username, "ander");
assert.equal(lookup.author.name, "Ander");
assert.equal(lookup.likes, 4);
assert.equal(lookup.replies, 2);
assert.equal(lookup.url, "https://x.com/ander/status/222");

assert.equal(normaliseerXPost({ id: "" }), null);
assert.equal(normaliseerXAccount({ id: "sa_1", platform: "x", username: "u", status: "needs_reconnect" }).needsReconnect, true);

const ouder = normaliseerXPost({ ...rawPost, id: "10", conversation_id: "10", reply_to_id: null });
const kind1 = normaliseerXPost({ ...rawPost, id: "11", conversation_id: "10", reply_to_id: "10" });
const kleinkind = normaliseerXPost({ ...rawPost, id: "12", conversation_id: "10", reply_to_id: "11" });
const tweede = normaliseerXPost({ ...rawPost, id: "13", conversation_id: "10", reply_to_id: "10" });
const wees = normaliseerXPost({ ...rawPost, id: "14", conversation_id: "10", reply_to_id: "999" });
const boom = bouwXConversatie(ouder, [tweede, kleinkind, kind1, wees, ouder]);
assert.equal(boom.length, 3, "twee directe reacties plus wees op root");
assert.equal(boom[0].tweet.id, "11");
assert.equal(boom[0].kinderen[0].tweet.id, "12");
assert.equal(boom[0].kinderen[0].kinderen.length, 0);

const samengevoegd = voegXPostsSamen([{ ...ouder, id: "1", createdAt: "2026-12-15T10:00:00Z" }], [
  { ...ouder, id: "1", likes: 99, createdAt: "2026-12-15T10:00:00Z" },
  { ...ouder, id: "2", createdAt: "2026-12-15T11:00:00Z" },
]);
assert.equal(samengevoegd.length, 2);
assert.equal(samengevoegd[0].id, "2");
assert.equal(samengevoegd[1].likes, 99);

assert.equal(xTekstLengte("a".repeat(X_MAX_TEKST)), X_MAX_TEKST);
assert.equal(xTekstLengte("https://example.com/" + "a".repeat(100)), 23);
assert.ok(xTekstLengte("😀") >= 2);
assert.ok(xTekstLengte("漢") >= 2);

const origineleFetch = globalThis.fetch;
let laatste = null;
function mockFetch(handler) {
  laatste = null;
  globalThis.fetch = async (url, opts = {}) => {
    laatste = { url: new URL(String(url)), opts };
    return handler(laatste);
  };
}

try {
  wisXAccountsCache();
  mockFetch(() => Response.json({ object: "list", data: [
    { id: "sa_oud", platform: "x", username: "oud", status: "needs_reconnect", needs_reconnect: true },
    { id: "sa_x", platform: "x", username: "daniel", display_name: "Daniel", name: "Daniel", avatar_url: "https://pbs.twimg.com/p.jpg", status: "active" },
  ] }));
  const accounts = await lijstXAccounts(true);
  assert.equal(accounts[0].id, "sa_x");
  assert.equal(accounts[0].username, "daniel");
  assert.match(laatste.opts.headers.Authorization, /^Bearer test-key$/);
  assert.equal(laatste.url.pathname, "/v1/accounts");
  assert.equal(laatste.url.searchParams.get("platform"), "x");
  const gekozen = await resolveerXAccount();
  assert.equal(gekozen.id, "sa_x");

  mockFetch(() => Response.json({ object: "list", data: [rawPost], has_more: true, next_cursor: "cursor-2" }));
  const timeline = await xFollowingTimeline("sa_x", null, 20);
  assert.equal(timeline.posts.length, 1);
  assert.equal(timeline.nextCursor, "cursor-2");
  assert.equal(laatste.url.pathname, "/v1/accounts/sa_x/x/home-timeline");
  assert.equal(laatste.url.searchParams.get("limit"), "20");

  mockFetch(() => Response.json({ object: "list", data: [{ ...rawPost, id: "12", reply_to_id: "11" }, rawPost], has_more: false, next_cursor: null }));
  const reacties = await xReacties("sa_x", "111", "cur-1", 20);
  assert.equal(reacties.replies.length, 1, "root wordt uit reacties gefilterd");
  assert.equal(laatste.url.pathname, "/v1/accounts/sa_x/x/replies");
  assert.equal(laatste.url.searchParams.get("post_id"), "111");
  assert.equal(laatste.url.searchParams.get("cursor"), "cur-1");

  mockFetch(() => Response.json({ ...rawPost, id: "333", text: "Mijn reactie", reply_to_id: "111" }, { status: 201 }));
  const antwoord = await xPlaatsReactie("sa_x", "111", "Mijn reactie", "idem-1234");
  assert.equal(antwoord.id, "333");
  assert.equal(laatste.opts.method, "POST");
  assert.equal(laatste.url.pathname, "/v1/accounts/sa_x/x/replies");
  assert.equal(laatste.opts.headers["Idempotency-Key"], "idem-1234");
  assert.deepEqual(JSON.parse(laatste.opts.body), { reply_to_id: "111", text: "Mijn reactie" });

  mockFetch(() => Response.json({ ok: true }));
  await xLike("sa_x", "111");
  assert.equal(laatste.url.pathname, "/v1/accounts/sa_x/x/posts/111/like");
  mockFetch(() => Response.json({ ok: true }));
  await xRepost("sa_x", "111");
  assert.equal(laatste.url.pathname, "/v1/accounts/sa_x/x/posts/111/repost");

  mockFetch(() => Response.json({ object: "connect_url", url: "https://auth.socialit.test/start", state: "st" }));
  const verbinding = await startXVerbinding("https://gskin.test", "sa_x");
  assert.equal(verbinding.url, "https://auth.socialit.test/start");
  assert.equal(laatste.url.pathname, "/v1/connect/x");
  assert.equal(laatste.url.searchParams.get("scope_set"), "focus");
  assert.equal(laatste.url.searchParams.get("redirect_url"), "https://gskin.test/api/x/callback");
  assert.equal(laatste.url.searchParams.get("reconnect_account_id"), "sa_x");

  // Foutmapping: credits, scopes, rate limit en not found.
  mockFetch(() => Response.json({ error: { type: "plan_limit_error", code: "insufficient_credits", message: "No credits" } }, { status: 402 }));
  await assert.rejects(() => xFollowingTimeline("sa_x"), (fout) => fout instanceof SocialitError && fout.code === "insufficient_credits");
  assert.deepEqual(xFoutAntwoord(new SocialitError(402, "plan_limit_error", "No credits", { code: "insufficient_credits" })).body.code, "credits");
  const scopesFout = xFoutAntwoord(new SocialitError(403, "permission_error", "Missing", { code: "missing_scopes", missingScopes: ["tweet.read"], reconnectUrl: "https://socialit.test/reconnect" }));
  assert.equal(scopesFout.status, 403);
  assert.equal(scopesFout.body.code, "missing_scopes");
  assert.equal(scopesFout.body.reconnectUrl, "https://socialit.test/reconnect");
  assert.equal(xFoutAntwoord(new SocialitError(429, "rate_limit_error", "Slow down")).body.code, "rate_limit");
  assert.equal(xFoutAntwoord(new SocialitError(404, "not_found", "Missing")).body.code, "not_found");

  // Reconnect-account geeft een duidelijke fout + reconnect-URL.
  wisXAccountsCache();
  mockFetch(() => Response.json({ object: "list", data: [{ id: "sa_oud", platform: "x", status: "needs_reconnect", needs_reconnect: true }] }));
  await assert.rejects(() => resolveerXAccount(), (fout) => fout instanceof SocialitError &&
    fout.code === "needs_reconnect" && fout.reconnectUrl === "/api/x/connect?reconnect=sa_oud");
} finally {
  globalThis.fetch = origineleFetch;
  wisXAccountsCache();
  delete process.env.SOCIALIT_API_KEY;
  delete process.env.SOCIALIT_API_BASE_URL;
}

console.log("X/Socialit verificatie geslaagd");
