/**
 * A-013: Telegram Bot API adapter (governed integrations boundary).
 * Fail-closed: callers must supply a configured bot token; this module
 * never fabricates an invite link.
 */
export async function createTelegramInviteLink(input: {
  botToken: string;
  channelRef: string;
  memberLimit: number;
  expiresAtIso: string;
  timeoutMs?: number;
}): Promise<string> {
  const res = await fetch(
    `https://api.telegram.org/bot${input.botToken}/createChatInviteLink`,
    {
      method: "POST", redirect: "error",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: input.channelRef,
        member_limit: input.memberLimit,
        expire_date: Math.floor(Date.parse(input.expiresAtIso) / 1000),
      }),
      signal: AbortSignal.timeout(input.timeoutMs ?? 15_000),
    },
  );
  const payload = (await res.json().catch(() => null)) as {
    ok?: boolean;
    result?: { invite_link?: string };
  } | null;
  if (!res.ok || !payload?.ok || !payload.result?.invite_link) {
    throw new Error(`Telegram Bot API createChatInviteLink failed (HTTP ${res.status})`);
  }
  return payload.result.invite_link;
}
