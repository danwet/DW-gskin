import type { XPost } from "./types";

export type XConversatieKnoop = {
  tweet: XPost;
  kinderen: XConversatieKnoop[];
};

const sorteer = (lijst: XPost[]) => [...lijst].sort((a, b) => {
  const ta = Date.parse(a.createdAt) || 0;
  const tb = Date.parse(b.createdAt) || 0;
  return ta - tb || a.id.localeCompare(b.id);
});

export function bouwXConversatie(root: XPost, replies: XPost[]): XConversatieKnoop[] {
  const uniek = new Map<string, XPost>();
  for (const reply of replies) {
    if (!reply?.id || reply.id === root.id) continue;
    uniek.set(reply.id, reply);
  }
  const kinderen = new Map<string, XPost[]>();
  const boven = new Map<string, XPost[]>();
  for (const reply of uniek.values()) {
    const ouder = reply.replyToId;
    if (ouder && ouder === root.id) {
      const lijst = boven.get(root.id) ?? [];
      lijst.push(reply);
      boven.set(root.id, lijst);
    } else if (ouder && uniek.has(ouder) && ouder !== reply.id) {
      const lijst = kinderen.get(ouder) ?? [];
      lijst.push(reply);
      kinderen.set(ouder, lijst);
    } else {
      const lijst = boven.get(root.id) ?? [];
      lijst.push(reply);
      boven.set(root.id, lijst);
    }
  }
  const gebouwd = new Map<string, XConversatieKnoop>();
  const bouw = (post: XPost, pad: Set<string>): XConversatieKnoop | null => {
    if (pad.has(post.id)) return null;
    const bekend = gebouwd.get(post.id);
    if (bekend) return bekend;
    const nieuwPad = new Set(pad);
    nieuwPad.add(post.id);
    const knoop: XConversatieKnoop = {
      tweet: post,
      kinderen: sorteer(kinderen.get(post.id) ?? []).flatMap(kind => {
        const sub = bouw(kind, nieuwPad);
        return sub ? [sub] : [];
      }),
    };
    gebouwd.set(post.id, knoop);
    return knoop;
  };
  return sorteer(boven.get(root.id) ?? []).flatMap(post => {
    const knoop = bouw(post, new Set([root.id]));
    return knoop ? [knoop] : [];
  });
}
