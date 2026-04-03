import axios, { type AxiosInstance } from "axios";

function client(token: string): AxiosInstance {
  return axios.create({
    baseURL: "https://api.github.com",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
    validateStatus: () => true,
  });
}

export async function githubReadIssues(
  token: string,
  owner: string,
  repo: string,
  state: string,
  labels?: string
): Promise<{ status: number; data: unknown }> {
  const http = client(token);
  const q = new URLSearchParams({ state: state || "open" });
  if (labels) q.set("labels", labels);
  const res = await http.get(`/repos/${owner}/${repo}/issues?${q}`);
  return { status: res.status, data: res.data };
}

export async function githubAddLabels(
  token: string,
  owner: string,
  repo: string,
  issueNumber: number,
  labels: string[]
): Promise<{ status: number; data: unknown }> {
  const http = client(token);
  const res = await http.post(`/repos/${owner}/${repo}/issues/${issueNumber}/labels`, {
    labels,
  });
  return { status: res.status, data: res.data };
}

export async function githubCommentOnPr(
  token: string,
  owner: string,
  repo: string,
  prNumber: number,
  body: string
): Promise<{ status: number; data: unknown }> {
  const http = client(token);
  const res = await http.post(`/repos/${owner}/${repo}/issues/${prNumber}/comments`, { body });
  return { status: res.status, data: res.data };
}

export async function githubMergePr(
  token: string,
  owner: string,
  repo: string,
  prNumber: number,
  mergeMethod: string
): Promise<{ status: number; data: unknown }> {
  const http = client(token);
  const res = await http.put(`/repos/${owner}/${repo}/pulls/${prNumber}/merge`, {
    merge_method: mergeMethod || "squash",
  });
  return { status: res.status, data: res.data };
}

export function parseRepo(repo: string): { owner: string; name: string } | null {
  const parts = repo.split("/").map((s) => s.trim());
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  return { owner: parts[0], name: parts[1] };
}
