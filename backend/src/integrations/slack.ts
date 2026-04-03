import axios, { type AxiosInstance } from "axios";

function slackClient(token: string): AxiosInstance {
  return axios.create({
    baseURL: "https://slack.com/api",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=utf-8",
    },
    validateStatus: () => true,
  });
}

interface SlackApiResponse {
  ok: boolean;
  error?: string;
  [key: string]: unknown;
}

function wrap(data: SlackApiResponse): { status: number; data: unknown } {
  return { status: data.ok ? 200 : 400, data };
}

export async function slackReadChannelHistory(
  token: string,
  channel: string,
  limit: number = 20
): Promise<{ status: number; data: unknown }> {
  const http = slackClient(token);
  const res = await http.get<SlackApiResponse>(
    `/conversations.history?channel=${encodeURIComponent(channel)}&limit=${limit}`
  );
  return wrap(res.data);
}

export async function slackPostMessage(
  token: string,
  channel: string,
  text: string
): Promise<{ status: number; data: unknown }> {
  const http = slackClient(token);
  const res = await http.post<SlackApiResponse>("/chat.postMessage", { channel, text });
  return wrap(res.data);
}

export async function slackDmUser(
  token: string,
  userId: string,
  text: string
): Promise<{ status: number; data: unknown }> {
  const http = slackClient(token);

  // Open or reuse the DM channel with the target user.
  const openRes = await http.post<SlackApiResponse & { channel?: { id?: string } }>(
    "/conversations.open",
    { users: userId }
  );
  if (!openRes.data.ok) return wrap(openRes.data);

  const channelId = openRes.data.channel?.id;
  if (!channelId) return { status: 400, data: { ok: false, error: "could_not_open_dm" } };

  const msgRes = await http.post<SlackApiResponse>("/chat.postMessage", {
    channel: channelId,
    text,
  });
  return wrap(msgRes.data);
}
