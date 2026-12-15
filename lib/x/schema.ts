import { z } from "zod/v4";

export const xTweetId = z.string().trim().regex(/^\d{1,25}$/);
export const xGesprekId = z.string().trim().regex(/^[A-Za-z0-9_-]{1,512}$/);

const xMediaSchema = z.object({
  mediaKey: z.string().max(200).optional(),
  type: z.string().max(40),
  url: z.string().max(2000).nullable(),
  previewImageUrl: z.string().max(2000).nullable(),
  width: z.number().int().nonnegative().optional(),
  height: z.number().int().nonnegative().optional(),
  durationMs: z.number().int().nonnegative().optional(),
  altText: z.string().max(2000).optional(),
});

const xPollSchema = z.object({
  id: z.string().max(200).optional(),
  options: z.array(z.object({
    position: z.number().int().nonnegative(),
    label: z.string().max(500),
    votes: z.number().int().nonnegative(),
  })).max(10),
  totalVotes: z.number().int().nonnegative(),
  votingStatus: z.string().max(30).optional(),
  endDatetime: z.string().max(100).nullable().optional(),
  durationMinutes: z.number().int().nonnegative().optional(),
});

export const xPostSchema = z.object({
  id: xTweetId,
  text: z.string().max(50_000),
  createdAt: z.string().max(100),
  url: z.string().max(2000),
  kind: z.string().max(40),
  author: z.object({
    id: z.string().max(100),
    username: z.string().max(100),
    name: z.string().max(300),
    avatarUrl: z.string().max(2000),
  }),
  conversationId: z.string().max(100).nullable(),
  replyToId: z.string().max(100).nullable(),
  replyToUserId: z.string().max(100).nullable(),
  quotedId: z.string().max(100).nullable(),
  repostedId: z.string().max(100).nullable(),
  lang: z.string().max(30).optional(),
  media: z.array(xMediaSchema).max(20),
  poll: xPollSchema.nullable(),
  likes: z.number().int().nonnegative(),
  reposts: z.number().int().nonnegative(),
  replies: z.number().int().nonnegative(),
  quotes: z.number().int().nonnegative(),
  bookmarks: z.number().int().nonnegative().optional(),
  impressions: z.number().int().nonnegative().optional(),
  possiblySensitive: z.boolean().optional(),
  quotedTweet: z.unknown().optional(),
  retweetedTweet: z.unknown().optional(),
});
