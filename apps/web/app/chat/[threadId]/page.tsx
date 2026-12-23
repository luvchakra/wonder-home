import { notFound } from "next/navigation";
import { after } from "next/server";

import { CHAT_PAGE_KEYS, pageKeyFor, type ChatLinkKind } from "@wonderhome/core/chat/links";
import { trendingTags, type Mentionable } from "@wonderhome/core/chat/composer";
import { CHAT_REACTIONS, CHAT_REACTION_KEYS, dayKind, type ChatReaction, groupMessages, tallyReactions } from "@wonderhome/core/chat/thread";
import { linkOptions, markRead, readMessagesWithReactions, readThread, recentTaggedMessages } from "@wonderhome/core/chat/repository";
import { createAdminClient } from "@wonderhome/core/db/admin";
import { listPets } from "@wonderhome/core/home/repository";
import { sweepNotices } from "@wonderhome/core/notifications/notices-sweep";
import { calledName, listMembers } from "@wonderhome/core/identity/households";
import { AppShell } from "@wonderhome/core/shell/app-shell";

import { formatDate, formatTime, requireSession } from "../../_lib/session";
import { ThreadView, type ThreadLabels, type ThreadMessage } from "./thread-view";
import { dateTimeFormat } from "@wonderhome/core/lib/intl";

export const metadata = { title: "FamilyChat" };
export const dynamic = "force-dynamic";

/**
 * One chat (story 12-015): its messages, oldest first, each with the bill,
 * meal, event, thing to buy or screen it was about, opening where that thing
 * lives so whoever reads it can act on it; a composer that attaches one of
 * them, picked, never typed (rule 20); and, for a direct or group chat, who
 * is in it, Add people one or several at a time, and Leave for a group.
 * RLS decides what this member reads; a chat that is not theirs is not found.
 */
export default async function ChatThreadPage({ params }: { params: Promise<{ threadId: string }> }) {
  const { threadId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(threadId)) notFound();
  const session = await requireSession(`/chat/${threadId}`);
  if (!session.chatOn) notFound();
  const { supabase, membership, viewer, secondary, locale } = session;
  const { t } = locale;
  const householdId = membership.household.id;
  const timezone = membership.household.timezone;
  const today = dateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());

  const [thread, read, members, options, pets, tagged] = await Promise.all([
    readThread(supabase, threadId).catch(() => null),
    readMessagesWithReactions(supabase, threadId).catch(() => null),
    listMembers(supabase, householdId, membership.household.ownerMemberId).catch(() => []),
    linkOptions(supabase, householdId, today).catch(() => []),
    // Who and what "@" offers, and the tags "#" suggests (the owner, 2026-10-21).
    listPets(supabase, householdId).catch(() => []),
    recentTaggedMessages(supabase, householdId, 30).catch(() => []),
  ]);
  if (!thread || !read || thread.householdId !== householdId) notFound();
  const { messages, reactionsOn } = read;
  if (thread.kind !== "household" && !thread.people.some((person) => person.memberId === membership.memberId)) notFound();
  // Read once the page is on its way: nothing a person waits for.
  // Its chat notice resolves as soon as it is read, rather than on the next clock tick.
  after(() =>
    markRead(supabase, threadId)
      .then(() => sweepNotices(createAdminClient(), householdId))
      .catch(() => undefined),
  );

  const nameOf = new Map(members.map((member) => [member.id, calledName(member)]));
  const mentionables: Mentionable[] = [
    ...members.filter((member) => member.status === "active").map((member) => ({ name: calledName(member), kind: member.memberType === "helper" ? ("helper" as const) : ("member" as const) })),
    ...pets.map((pet) => ({ name: pet.name, kind: "pet" as const })),
  ];
  const tags = trendingTags(tagged, 20).map((entry) => entry.tag);
  const inChat = new Set(thread.people.map((person) => person.memberId));
  const others = thread.people.filter((person) => person.memberId !== membership.memberId).map((person) => nameOf.get(person.memberId) ?? "");
  const title = thread.kind === "household" ? t("chat.household") : thread.title || others.filter(Boolean).join(", ") || t("chat.title");
  // Anyone in the family can be in a chat (the owner, 2026-10-21); someone who has not signed in yet reads it once they do. Family chat never includes a househelper.
  const waiting = members
    .filter((member) => member.id !== membership.memberId && member.status === "active" && !member.hasAccount && (thread.kind === "household" ? member.memberType !== "helper" : inChat.has(member.id)))
    .map((member) => calledName(member));
  // Three short lines above the message box: who reads it, how to attach, who reads it later.
  const notice = [
    thread.kind === "household" ? t("chat.note.family") : t("chat.note.private"),
    t("chat.note.attach"),
    ...(waiting.length > 0 ? [t("chat.note.waiting", { names: waiting.join(", "), count: waiting.length })] : []),
  ];
  const dayOf = (date: Date) => dateTimeFormat("en-CA", { timeZone: timezone }).format(date);
  const kindWord = (kind: ChatLinkKind) => t(`chat.kind.${kind}`);
  // WhatsApp-compact (the owner, 2026-10-21): runs of one person's messages, a day chip where the day changes.
  const days = messages.map((message) => dayOf(new Date(message.createdAt)));
  const places = groupMessages(messages.map((message, index) => ({ authorMemberId: message.authorMemberId, createdAt: message.createdAt, day: days[index]! })));
  const dayLabel = (index: number) => {
    const kind = dayKind(days[index]!, today);
    return kind === "today" ? t("chat.today") : kind === "yesterday" ? t("chat.yesterday") : formatDate(timezone, new Date(messages[index]!.createdAt), "long");
  };
  const reactorName = (memberId: string) => (memberId === membership.memberId ? t("chat.you") : (nameOf.get(memberId) ?? ""));

  const shown: ThreadMessage[] = messages.map((message, index) => {
    const pageKey = message.link?.kind === "page" ? pageKeyFor(message.link.path) : null;
    const place = places[index]!;
    return {
      id: message.id,
      mine: message.authorMemberId === membership.memberId,
      author: message.authorMemberId === membership.memberId ? t("chat.you") : (nameOf.get(message.authorMemberId) ?? ""),
      body: message.body,
      at: formatTime(timezone, new Date(message.createdAt)),
      edited: Boolean(message.editedAt),
      removed: message.removed,
      link: message.link ? { path: message.link.path, label: pageKey ? t(`nav.item.${pageKey}`) : message.link.label, kind: kindWord(message.link.kind) } : null,
      first: place.first,
      last: place.last,
      day: place.dayStart ? dayLabel(index) : null,
      reactions: tallyReactions(message.reactions, membership.memberId).map((entry) => ({ ...entry, names: entry.memberIds.map(reactorName) })),
    };
  });

  const labels: ThreadLabels = {
    placeholder: t("chat.placeholder"),
    send: t("chat.send"),
    sending: t("chat.sending"),
    failed: t("chat.failed"),
    attach: t("chat.attach"),
    attachTitle: t("chat.attachTitle"),
    attachLede: t("chat.attachLede"),
    attachFromHome: t("chat.attachFromHome"),
    attachScreens: t("chat.attachScreens"),
    attachNone: t("chat.attachNone"),
    attachRemove: t("chat.attachRemove"),
    open: t("chat.open"),
    edited: t("chat.edited"),
    removed: t("chat.removed"),
    edit: t("chat.edit"),
    takeBack: t("chat.takeBack"),
    save: t("chat.save"),
    cancel: t("chat.cancel"),
    messageActions: t("chat.messageActions"),
    people: t("chat.people"),
    addPeople: t("chat.addPeople"),
    addPeopleTitle: t("chat.addPeopleTitle"),
    addPeopleLede: t("chat.addPeopleLede"),
    addPeopleNone: t("chat.addPeopleNone"),
    add: t("chat.add"),
    leave: t("chat.leave"),
    leaveLede: t("chat.leaveLede"),
    leaveConfirm: t("chat.leaveConfirm"),
    empty: t("chat.emptyThread"),
    pickAttach: t("chat.pick.attach"),
    pickMention: t("chat.pick.mention"),
    pickTag: t("chat.pick.tag"),
    pickNone: t("chat.pick.none"),
    newTag: t("chat.pick.newTag"),
    helper: t("chat.pick.helper"),
    pet: t("chat.pick.pet"),
    you: t("chat.you"),
    react: t("chat.react"),
    removeReaction: t("chat.removeReaction"),
    reactedBy: t("chat.reactedBy"),
  };
  const reactionNames = Object.fromEntries(CHAT_REACTIONS.map((emoji) => [emoji, t(`chat.reaction.${CHAT_REACTION_KEYS[emoji]}`)])) as Record<ChatReaction, string>;

  return (
    <AppShell active="more" viewer={viewer} secondary={secondary} pathname={`/chat/${threadId}`} back={{ href: "/chat", label: t("chat.back") }} title={title}>
      <ThreadView
        householdId={householdId}
        threadId={threadId}
        kind={thread.kind}
        title={title}
        meta={thread.kind === "household" ? t("chat.householdMeta") : thread.kind === "direct" ? t("chat.directMeta") : t("chat.groupMeta", { count: thread.people.length })}
        messages={shown}
        people={thread.kind === "household" ? [] : thread.people.map((person) => ({ id: person.memberId, name: person.memberId === membership.memberId ? t("chat.you") : (nameOf.get(person.memberId) ?? "") }))}
        canAdd={members
          .filter((member) => !inChat.has(member.id) && member.status === "active" && member.id !== membership.memberId)
          .map((member) => ({ id: member.id, name: calledName(member) }))}
        options={options.map((option) => ({ kind: option.kind, id: option.id, label: option.label, kindLabel: kindWord(option.kind) }))}
        pages={CHAT_PAGE_KEYS.filter((key) => secondary.some((item) => item.key === key)).map((key) => ({ key, label: t(`nav.item.${key}`) }))}
        labels={labels}
        reactionNames={reactionNames}
        canReact={reactionsOn}
        me={membership.memberId}
        notice={notice}
        mentionables={mentionables}
        tags={tags}
      />
    </AppShell>
  );
}
