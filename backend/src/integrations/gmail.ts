import axios, { type AxiosInstance } from "axios";

function gmailClient(token: string): AxiosInstance {
  return axios.create({
    baseURL: "https://gmail.googleapis.com/gmail/v1",
    headers: { Authorization: `Bearer ${token}` },
    validateStatus: () => true,
  });
}

/**
 * Encodes a plain-text email into RFC 2822 base64url format for the Gmail API.
 */
function encodeRfc2822(
  to: string,
  subject: string,
  body: string,
  threadId?: string
): { raw: string; threadId?: string } {
  const headers = [
    `To: ${to}`,
    `Subject: ${subject}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
  ].join("\r\n");
  const raw = Buffer.from(`${headers}\r\n\r\n${body}`).toString("base64url");
  return { raw, ...(threadId ? { threadId } : {}) };
}

export interface GmailMessage {
  id: string;
  threadId: string;
  snippet?: string;
  payload?: {
    headers?: Array<{ name: string; value: string }>;
  };
}

export async function gmailReadInbox(
  token: string,
  query: string = "is:unread",
  maxResults: number = 10
): Promise<{ status: number; data: unknown }> {
  const http = gmailClient(token);
  const listRes = await http.get<{ messages?: Array<{ id: string }>; resultSizeEstimate?: number }>(
    `/users/me/messages?q=${encodeURIComponent(query)}&maxResults=${maxResults}`
  );
  if (listRes.status >= 400) return { status: listRes.status, data: listRes.data };

  const messages = listRes.data.messages ?? [];
  const previews = await Promise.all(
    messages.slice(0, Math.min(maxResults, 10)).map(async (m) => {
      const r = await http.get<GmailMessage>(
        `/users/me/messages/${m.id}?format=metadata&metadataHeaders=From,Subject,Date`
      );
      const headers = r.data.payload?.headers ?? [];
      const get = (name: string) => headers.find((h) => h.name === name)?.value ?? "";
      return {
        id: m.id,
        threadId: r.data.threadId,
        from: get("From"),
        subject: get("Subject"),
        date: get("Date"),
        snippet: r.data.snippet,
      };
    })
  );

  return {
    status: 200,
    data: { messages: previews, total: listRes.data.resultSizeEstimate ?? messages.length },
  };
}

export async function gmailCreateDraft(
  token: string,
  to: string,
  subject: string,
  body: string,
  threadId?: string
): Promise<{ status: number; data: unknown }> {
  const http = gmailClient(token);
  const message = encodeRfc2822(to, subject, body, threadId);
  const res = await http.post("/users/me/drafts", { message });
  return { status: res.status, data: res.data };
}

export async function gmailSendEmail(
  token: string,
  to: string,
  subject: string,
  body: string
): Promise<{ status: number; data: unknown }> {
  const http = gmailClient(token);
  const { raw } = encodeRfc2822(to, subject, body);
  const res = await http.post("/users/me/messages/send", { raw });
  return { status: res.status, data: res.data };
}
