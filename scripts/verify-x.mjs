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

const {
  normaliseerXPost, normaliseerXAccount, voegXPostsSamen, normaliseerXLiker,
  normaliseerXDMGesprek, voegXGesprekkenSamen,
} = await import("../lib/x/types.ts");
const { bouwXConversatie } = await import("../lib/x/conversatie.ts");
const { xTekstLengte, X_MAX_TEKST, verwijderRtVoorvoegsel, eersteXStatusId, verwijderGeladenLinks, verwijderEmoji } = await import("../lib/x/tekst.ts");
const {
  lijstXAccounts, wisXAccountsCache, resolveerXAccount, startXVerbinding, xFollowingTimeline,
  xRecenteReacties, xRecenteMentions, xEigenPosts, xLikingUsers, xGesprekken, xChatGesprekkenAlles, xGesprek, xStuurDm, xReacties, xPlaatsReactie, xLike, xRepost, xFoutAntwoord, SocialitError,
} = await import("../lib/x/socialit.ts");
const { verrijkXRetweets, verrijkXVideos } = await import("../lib/x/tweet-result.ts");
const { netteTweet, netteTitel } = await import("../lib/schrijfregel.ts");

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
assert.equal(verwijderRtVoorvoegsel("RT @JushuaHoster: Originele tekst"), "Originele tekst");
assert.equal(verwijderRtVoorvoegsel("Gewone tekst"), "Gewone tekst");
assert.equal(eersteXStatusId("Kijk https://x.com/iemand/status/1234567890?s=20"), "1234567890");
assert.equal(netteTweet("🚨 BREAKING: DIT IS EEN TEST 🎉"), "Breaking: dit is een test");
assert.equal(netteTweet("Ik ga naar New York met @Jan."), "Ik ga naar New York met @Jan.");
assert.equal(netteTweet("Eerste regel ✅\n\nTweede regel"), "Eerste regel\n\nTweede regel");
assert.equal(netteTweet("Kijk https://example.com/ABC?x=1&y=2 voor meer"), "Kijk https://example.com/ABC?x=1&y=2 voor meer");
assert.equal(netteTweet("Abraham didn’t\n&amp; took Hagar"), "Abraham didn’t\n& took Hagar");
assert.equal(netteTweet("G20 FAMILY PHOTO LINE-UP REVEALS FOREIGN POLICY POSITIONS"), "G20 family photo line-up reveals foreign policy positions");
assert.equal(netteTweet("Trump Announces New Policy"), "Trump announces new policy");
assert.equal(netteTweet("Better to Stand Alone Than to Walk with Those Who don't Value You"), "Better to stand alone than to walk with those who don't value you");
assert.equal(netteTweet("PostNL Bezorgt Vandaag Alle Pakketten"), "PostNL bezorgt vandaag alle pakketten");
const titel = (tekst, van) => netteTitel(tekst, van ? { van } : undefined, { altijdTitelstijl: true });
assert.equal(titel("immanuël (live in rotterdam)", "Sela"), "Immanuël (live in Rotterdam)");
assert.equal(titel("GOED NIEUWS. GOD IS GOED! JEZUS LEEFT?"), "Goed nieuws. God is goed! Jezus leeft?");
assert.equal(titel("🎉 KERST IN ROTTERDAM 🎄"), "Kerst in Rotterdam");
assert.equal(titel("pinksteren en hemelvaart in den haag"), "Pinksteren en Hemelvaart in Den Haag");
assert.equal(titel("hij is de heere. immanuël is gekomen!"), "Hij is de Heere. Immanuël is gekomen!");
assert.equal(titel("Better to Stand Alone Than to Walk with Those Who don't Value You", "Dark Force"), "Better to stand alone than to walk with those who don't value you");
assert.equal(netteTitel("de bijbel zegt het. rotterdam is mooi!"), "De Bijbel zegt het. Rotterdam is mooi!");
assert.equal(netteTweet("eerste zin. tweede zin!"), "Eerste zin. Tweede zin!");

assert.equal(verwijderGeladenLinks("Beleid! https://t.co/UzcNghPNIn", { media: 1 }), "Beleid!");
assert.equal(verwijderGeladenLinks("Beleid! https://t.co/UzcNghPNIn", { media: 0 }), "Beleid! https://t.co/UzcNghPNIn");
assert.equal(verwijderGeladenLinks("Kijk https://x.com/a/status/12345", { quoted: true }), "Kijk");
assert.equal(verwijderEmoji("🇺🇸 Great Society Enjoyer 🎉"), "Great Society Enjoyer");
const metEmojiNaam = normaliseerXPost({ ...rawPost, author_name: "Frank 🇳🇱 🚀" });
assert.equal(metEmojiNaam.author.name, "Frank");

const dmGesprek = normaliseerXDMGesprek({
  id: "111-222", type: "one_to_one", unread_count: 2, message_count: 2,
  participants: [{ id: "222", name: "Jan 🎉", username: "@jan" }],
  last_message: "Tot straks", last_sender_id: "222", updated_at: "2026-12-15T12:05:00.000Z",
  messages: [
    { id: "m2", text: "Tot straks", direction: "in", sent_at: "2026-12-15T12:05:00.000Z", from_id: "222", sender_username: "jan", sender_name: "Jan" },
    { id: "m1", text: "Hoi", direction: "out", sent_at: "2026-12-15T12:00:00.000Z", from_id: "999" },
  ],
});
assert.equal(dmGesprek.participants[0].name, "Jan");
assert.equal(dmGesprek.participants[0].username, "jan");
assert.equal(dmGesprek.unreadCount, 2);
assert.equal(dmGesprek.messages[0].id, "m1", "berichten staan chronologisch");
assert.equal(dmGesprek.messages[1].text, "Tot straks");
assert.equal(voegXGesprekkenSamen([dmGesprek], [{ ...dmGesprek, lastMessage: "Nieuw", updatedAt: "2026-12-15T13:00:00.000Z" }])[0].lastMessage, "Nieuw");
assert.equal(normaliseerXAccount({ id: "sa_x", platform: "x", external_id: "999" }).externalId, "999");

// Antwoorden van Socialit komen met parent_id en een string-author.
const rawReply = {
  id: "555", text: "@iemand antwoord", author: "987", created_at: "2026-12-15T10:05:00.000Z",
  author_username: "reageerder", author_name: "Reageerder", author_avatar_url: "https://pbs.twimg.com/r.jpg",
  like_count: 3, reply_count: 1, conversation_id: "111", parent_id: "111",
  url: "https://x.com/reageerder/status/555",
};
const genormaliseerdeReply = normaliseerXPost(rawReply);
assert.equal(genormaliseerdeReply.author.id, "987");
assert.equal(genormaliseerdeReply.author.username, "reageerder");
assert.equal(genormaliseerdeReply.replyToId, "111");
assert.equal(genormaliseerdeReply.kind, "reply");
assert.equal(genormaliseerdeReply.likes, 3);
assert.equal(genormaliseerdeReply.replies, 1);
const boomMetReply = bouwXConversatie(ouder, [genormaliseerdeReply]);
assert.equal(boomMetReply.length, 1);
assert.equal(boomMetReply[0].tweet.id, "555");
const metQuote = normaliseerXPost({ ...rawPost, id: "777", quoted_id: "222", quotedTweet: { ...rawPost, id: "222" } });
assert.equal(metQuote.quotedTweet?.id, "222");
const liker = normaliseerXLiker({ id: "159120321", username: "@janeisklar78", name: "Jane 😜", avatar_url: "https://pbs.twimg.com/j.jpg" });
assert.equal(liker.username, "janeisklar78");
assert.equal(liker.name, "Jane");
const metLike = normaliseerXPost({ ...rawPost, id: "888", interactie: { soort: "like", likers: [liker], totaal: 3 } });
assert.equal(metLike.interactie?.soort, "like");
assert.equal(metLike.interactie?.totaal, 3);
assert.equal(metLike.interactie?.likers[0].username, "janeisklar78");
const likeBewaard = voegXPostsSamen([metLike], [{ ...rawPost, id: "888" }]);
assert.equal(likeBewaard[0].interactie?.soort, "like", "like-interactie overleeft samenvoegen");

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

  mockFetch(() => Response.json({ object: "list", data: [{ ...rawPost, id: "77", reply_to_id: "1" }], has_more: true, next_cursor: "r-2" }));
  const recenteReplies = await xRecenteReacties("sa_x", null, 10);
  assert.equal(recenteReplies.replies[0].id, "77");
  assert.equal(recenteReplies.nextCursor, "r-2");
  assert.equal(laatste.url.pathname, "/v1/accounts/sa_x/x/replies");
  assert.equal(laatste.url.searchParams.get("post_id"), null);
  assert.equal(laatste.url.searchParams.get("limit"), "10");

  mockFetch(() => Response.json({ object: "list", data: [
    { ...rawReply, id: "556", text: "@nieuwsgier kijk hier", author_username: "janeisklar78", author_name: "Jane", created_at: "2026-12-15T05:03:29.000Z" },
    { ...rawReply, id: "557", text: "@nieuwsgier ouder", author_username: "janeisklar78", created_at: "2026-12-14T05:03:29.000Z" },
  ], has_more: true, next_cursor: "m-2" }));
  const recenteMentions = await xRecenteMentions("sa_x", null, 10);
  assert.equal(recenteMentions.mentions[0].id, "556");
  assert.equal(recenteMentions.mentions[0].author.username, "janeisklar78");
  assert.equal(recenteMentions.nextCursor, "m-2");
  assert.equal(laatste.url.pathname, "/v1/accounts/sa_x/x/mentions");
  assert.equal(laatste.url.searchParams.get("limit"), "10");

  mockFetch(() => Response.json({ object: "list", data: [{ ...rawPost, id: "900", kind: "reply", likes: 4, reply_to_id: "1" }], has_more: true, next_cursor: "p-2" }));
  const eigenPosts = await xEigenPosts("sa_x", null, 20);
  assert.equal(eigenPosts.posts[0].id, "900");
  assert.equal(eigenPosts.posts[0].likes, 4);
  assert.equal(eigenPosts.nextCursor, "p-2");
  assert.equal(laatste.url.pathname, "/v1/accounts/sa_x/x/posts");
  assert.equal(laatste.url.searchParams.get("limit"), "20");

  mockFetch(() => Response.json({ object: "list", total: 2, data: [
    { id: "159120321", username: "janeisklar78", name: "Jane 😜", avatar_url: "https://pbs.twimg.com/j.jpg" },
    { id: "42", username: "example", name: "Example" },
  ] }));
  const likingUsers = await xLikingUsers("sa_x", "900", 20);
  assert.equal(likingUsers.likers.length, 2);
  assert.equal(likingUsers.likers[0].username, "janeisklar78");
  assert.equal(likingUsers.likers[0].name, "Jane");
  assert.equal(likingUsers.totaal, 2);
  assert.equal(laatste.url.pathname, "/v1/accounts/sa_x/x/liking-users");
  assert.equal(laatste.url.searchParams.get("post_id"), "900");
  assert.equal(laatste.url.searchParams.get("limit"), "20");

  mockFetch(() => Response.json({ object: "list", data: [{
    id: "111-222", type: "one_to_one", participants: [{ id: "222", username: "jan" }],
    last_message: "Hoi", last_sender_id: "222", updated_at: "2026-12-15T12:00:00.000Z", unread_count: 1, message_count: 1,
  }], has_more: false, next_cursor: null }));
  const dmLijst = await xGesprekken("sa_x", null, 5);
  assert.equal(dmLijst.gesprekken[0].id, "111-222");
  assert.equal(dmLijst.gesprekken[0].lastMessage, "Hoi");
  assert.equal(laatste.url.pathname, "/v1/accounts/sa_x/x/conversations");
  assert.equal(laatste.url.searchParams.get("limit"), "5");

  const chatGesprek = normaliseerXDMGesprek({
    id: "111-222", type: "direct", participants: [{ id: "222", username: "jan", name: "Jan" }],
    unread: true, is_archived: false, newest_event_id: "2126279971639328769",
  });
  assert.equal(chatGesprek?.isChat, true);
  assert.equal(chatGesprek?.type, "one_to_one");
  assert.equal(chatGesprek?.unreadCount, 1);
  assert.equal(chatGesprek?.updatedAt, "2026-11-27T11:40:24.267Z", "X Chat-datum uit newest_event_id");
  const samenChat = voegXGesprekkenSamen([chatGesprek], [{
    ...dmGesprek, id: chatGesprek.id, messages: dmGesprek.messages, lastMessage: "Hoi",
  }])[0];
  assert.equal(samenChat.isChat, true);
  assert.equal(samenChat.messages.length, 2);
  assert.equal(samenChat.lastMessage, "Hoi");

  const chatCalls = [];
  globalThis.fetch = async url => {
    const u = new URL(String(url));
    chatCalls.push(u);
    if (u.pathname.endsWith("/x/chat-conversations")) {
      return Response.json(u.searchParams.get("cursor")
        ? { object: "list", data: [{ id: "333-444", type: "direct", participants: [{ id: "444", username: "bob" }], unread: false, newest_event_id: "2126149059643580417" }], has_more: false, next_cursor: null }
        : { object: "list", data: [chatGesprek], has_more: true, next_cursor: "chat-2" });
    }
    throw Error("onverwachte URL " + u);
  };
  const alleChat = await xChatGesprekkenAlles("sa_x");
  assert.equal(alleChat.length, 2);
  assert.equal(chatCalls.length, 2);
  assert.equal(chatCalls[0].searchParams.get("limit"), "100");
  assert.equal(chatCalls[1].searchParams.get("cursor"), "chat-2");

  globalThis.fetch = async url => {
    const u = new URL(String(url));
    if (u.pathname.endsWith("/x/chat-conversations/111-222")) {
      return Response.json({ id: "111-222", type: "direct", participants: [{ id: "222", username: "jan", name: "Jan" }], unread: false, newest_event_id: "2126279971639328769" });
    }
    if (u.pathname.endsWith("/x/conversations/111-222")) {
      return Response.json({ id: "111-222", type: "one_to_one", messages: [{ id: "m1", text: "Hoi", direction: "in", sent_at: "2026-12-15T12:00:00.000Z", from_id: "222", conversation_id: "111-222", attachments: [] }], next_cursor: null });
    }
    throw Error("onverwachte URL " + u);
  };
  const detail = await xGesprek("sa_x", "111-222");
  assert.equal(detail.isChat, true);
  assert.equal(detail.messages.length, 1);
  assert.equal(detail.participants[0].username, "jan");
  assert.equal(detail.lastMessage, "Hoi");

  mockFetch(() => Response.json({
    id: "m3", text: "Tot straks", direction: "out", sent_at: "2026-12-15T12:05:00.000Z",
    from_id: "999", conversation_id: "111-222", event_type: "MessageCreate", attachments: [],
  }, { status: 201 }));
  const verzonden = await xStuurDm("sa_x", "111-222", "Tot straks", null, "idem-dm-1234");
  assert.equal(verzonden.id, "m3");
  assert.equal(verzonden.direction, "out");
  assert.equal(laatste.opts.method, "POST");
  assert.equal(laatste.url.pathname, "/v1/accounts/sa_x/x/dm-events");
  assert.equal(laatste.opts.headers["Idempotency-Key"], "idem-dm-1234");
  assert.deepEqual(JSON.parse(laatste.opts.body), { conversation_id: "111-222", text: "Tot straks" });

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
  assert.deepEqual(JSON.parse(laatste.opts.body), {});
  mockFetch(() => Response.json({ ok: true }));
  await xRepost("sa_x", "111");
  assert.equal(laatste.url.pathname, "/v1/accounts/sa_x/x/posts/111/repost");

  mockFetch(({ url }) => {
    assert.equal(url.hostname, "cdn.syndication.twimg.com");
    return Response.json({
      id_str: "222", text: "Geciteerde tweet", created_at: "2026-12-15T10:00:00.000Z",
      user: { id_str: "7", screen_name: "ander", name: "Ander", profile_image_url_https: "https://pbs.twimg.com/b.jpg" },
    });
  });
  const [geciteerd] = await verrijkXRetweets([{ ...norm, id: "111", quotedId: "222", quotedTweet: undefined }]);
  assert.equal(geciteerd.quotedTweet?.text, "Geciteerde tweet");

  mockFetch(({ url }) => {
    assert.equal(url.hostname, "cdn.syndication.twimg.com");
    return Response.json({
      id_str: "888", text: "Volledige originele tekst", created_at: "2026-12-15T10:00:00.000Z",
      favorite_count: 5, conversation_count: 1,
      user: { id_str: "77", screen_name: "origineel", name: "Origineel", profile_image_url_https: "https://pbs.twimg.com/o.jpg" },
      mediaDetails: [{ type: "photo", media_url_https: "https://pbs.twimg.com/media/o.jpg", original_info: { width: 800, height: 600 } }],
    });
  });
  const [rt] = await verrijkXRetweets([{ ...norm, id: "999", text: "RT @origineel: afgekapt…", retweetedTweet: undefined }]);
  assert.equal(rt.retweetedTweet?.id, "888");
  assert.equal(rt.retweetedTweet?.author.username, "origineel");
  assert.equal(rt.retweetedTweet?.text, "Volledige originele tekst");
  assert.equal(rt.retweetedTweet?.media.length, 1);

  mockFetch(() => Response.json({
    id_str: "777", text: "Dit is de volledige lange tekst die niet is afgekapt", created_at: "2026-12-15T10:00:00.000Z",
    user: { id_str: "1", screen_name: "lang", name: "Lang", profile_image_url_https: "https://pbs.twimg.com/l.jpg" },
  }));
  const [lang] = await verrijkXRetweets([{ ...norm, id: "777", text: "Dit is afgekapt…" }]);
  assert.equal(lang.text, "Dit is de volledige lange tekst die niet is afgekapt");

  mockFetch(({ url }) => {
    assert.equal(url.hostname, "cdn.syndication.twimg.com");
    return Response.json({
      id_str: "444", text: "Video tweet", created_at: "2026-12-15T10:00:00.000Z",
      favorite_count: 1, conversation_count: 0,
      user: { id_str: "7", screen_name: "video", name: "Video", profile_image_url_https: "https://pbs.twimg.com/v.jpg" },
      mediaDetails: [{
        type: "video", media_url_https: "https://pbs.twimg.com/thumb.jpg", original_info: { width: 1280, height: 720 },
        video_info: { variants: [
          { content_type: "application/x-mpegURL", url: "https://video.twimg.com/video.m3u8" },
          { content_type: "video/mp4", bitrate: 100, url: "https://video.twimg.com/low.mp4" },
          { content_type: "video/mp4", bitrate: 500, url: "https://video.twimg.com/high.mp4" },
        ] },
      }],
    });
  });
  const videoPost = normaliseerXPost({ ...rawPost, id: "444", text: "Video tweet", media: [{ type: "video", url: "https://pbs.twimg.com/thumb.jpg" }] });
  const [metVideo] = await verrijkXVideos([videoPost]);
  assert.equal(metVideo.media[0].type, "video");
  assert.equal(metVideo.media[0].url, "https://video.twimg.com/high.mp4");
  assert.equal(metVideo.media[0].previewImageUrl, "https://pbs.twimg.com/thumb.jpg");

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
