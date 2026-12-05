import { decryptProviderSecret, encryptProviderSecret } from "./provider-vault.js";

const API_ORIGIN = "https://api.github.com";
const TOKEN_PATTERN = /^github_pat_[A-Za-z0-9_]{40,255}$/;
const MAX_REPOSITORIES = 100;
const MAX_ITEMS = 20;
const API_HEADERS = Object.freeze({
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "Megan-AI"
});

function fail(message, status) {
  return Object.assign(new Error(message), { status });
}

function validTenantId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 160;
}

function normalizeToken(value) {
  if (typeof value !== "string" || !TOKEN_PATTERN.test(value.trim())) {
    throw fail("A GitHub fine-grained personal access token is required. Classic tokens are not accepted.", 422);
  }
  return value.trim();
}

function repositoryPath(value) {
  if (typeof value !== "string" || value.length > 201) throw fail("Choose a valid repository.", 422);
  const parts = value.split("/");
  if (parts.length !== 2 || parts.some(part =>
    !/^[A-Za-z0-9_.-]{1,100}$/.test(part) || part === "." || part === ".."
  )) throw fail("Choose a valid repository in owner/repository format.", 422);
  return parts.map(encodeURIComponent).join("/");
}

async function githubRequest(path, accessToken, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(API_ORIGIN + path, {
      method: "GET",
      redirect: "error",
      headers: {
        ...API_HEADERS,
        Authorization: "Bearer " + accessToken
      },
      signal: AbortSignal.timeout(10000)
    });
  } catch {
    throw fail("GitHub could not be reached. Try again shortly.", 502);
  }
  if (!response.ok) {
    const remaining = response.headers.get("x-ratelimit-remaining");
    if (response.status === 429 || (response.status === 403 && remaining === "0")) {
      throw fail("GitHub rate limit reached. Try again after the reset window.", 429);
    }
    if (response.status === 401) throw fail("GitHub rejected this token. Check its expiry and repository permissions.", 422);
    if (response.status === 403) throw fail("GitHub denied this request. Check that the selected repositories and read-only permissions are included.", 422);
    if (response.status === 404) throw fail("The repository was not found or this token cannot access it.", 404);
    throw fail("GitHub could not complete the read-only request.", 502);
  }
  const payload = await response.json().catch(() => null);
  if (payload === null) throw fail("GitHub returned an unexpected response.", 502);
  return payload;
}

function requireArray(payload, label) {
  if (!Array.isArray(payload)) throw fail("GitHub returned an unexpected " + label + " response.", 502);
  return payload;
}

function sanitizeRepository(value) {
  return {
    id: Number.isFinite(value?.id) ? value.id : null,
    name: typeof value?.name === "string" ? value.name.slice(0, 100) : "",
    full_name: typeof value?.full_name === "string" ? value.full_name.slice(0, 201) : "",
    owner: typeof value?.owner?.login === "string" ? value.owner.login.slice(0, 100) : "",
    private: Boolean(value?.private),
    description: typeof value?.description === "string" ? value.description.slice(0, 500) : null,
    html_url: typeof value?.html_url === "string" && value.html_url.startsWith("https://github.com/") ? value.html_url : null,
    default_branch: typeof value?.default_branch === "string" ? value.default_branch.slice(0, 120) : null,
    updated_at: typeof value?.updated_at === "string" ? value.updated_at.slice(0, 40) : null
  };
}

function sanitizeIssue(value) {
  return {
    number: Number.isInteger(value?.number) ? value.number : null,
    title: typeof value?.title === "string" ? value.title.slice(0, 300) : "",
    state: value?.state === "closed" ? "closed" : "open",
    html_url: typeof value?.html_url === "string" && value.html_url.startsWith("https://github.com/") ? value.html_url : null,
    updated_at: typeof value?.updated_at === "string" ? value.updated_at.slice(0, 40) : null,
    author: typeof value?.user?.login === "string" ? value.user.login.slice(0, 100) : null,
    labels: Array.isArray(value?.labels) ? value.labels.slice(0, 10).map(label => ({
      name: typeof label?.name === "string" ? label.name.slice(0, 80) : ""
    })) : []
  };
}

function sanitizePullRequest(value) {
  return {
    number: Number.isInteger(value?.number) ? value.number : null,
    title: typeof value?.title === "string" ? value.title.slice(0, 300) : "",
    state: value?.state === "closed" ? "closed" : "open",
    html_url: typeof value?.html_url === "string" && value.html_url.startsWith("https://github.com/") ? value.html_url : null,
    updated_at: typeof value?.updated_at === "string" ? value.updated_at.slice(0, 40) : null,
    author: typeof value?.user?.login === "string" ? value.user.login.slice(0, 100) : null,
    head_branch: typeof value?.head?.ref === "string" ? value.head.ref.slice(0, 120) : null,
    base_branch: typeof value?.base?.ref === "string" ? value.base.ref.slice(0, 120) : null
  };
}

async function getCredential({ db, tenantId, encryptionKey }) {
  if (!db || !validTenantId(tenantId)) throw fail("The active workspace could not be identified.", 400);
  const row = await db.prepare(
    "SELECT encrypted_access_token FROM tenant_github_credentials WHERE tenant_id=?"
  ).bind(tenantId).first();
  if (!row?.encrypted_access_token) throw fail("Connect GitHub to this workspace before loading repositories.", 404);
  return decryptProviderSecret(row.encrypted_access_token, encryptionKey);
}

async function listRepositoriesWithToken(accessToken, fetchImpl) {
  const payload = requireArray(await githubRequest(
    "/user/repos?per_page=100&sort=updated&direction=desc&affiliation=owner%2Ccollaborator%2Corganization_member",
    accessToken, fetchImpl
  ), "repository list");
  return payload.slice(0, MAX_REPOSITORIES).map(sanitizeRepository);
}

export function workspaceGitHubStatus(credential) {
  const connected = Boolean(
    credential && typeof credential.encrypted_access_token === "string" &&
    credential.encrypted_access_token.length > 0
  );
  return {
    configured: connected,
    connected,
    account_login: connected && typeof credential.account_login === "string" ? credential.account_login : null,
    mode: "read_only",
    last_verified_at: connected && typeof credential.last_verified_at === "string" ? credential.last_verified_at : null
  };
}

export async function connectWorkspaceGitHub({
  db, tenantId, accessToken, encryptionKey, fetchImpl = fetch, now = new Date().toISOString()
}) {
  if (!db || !validTenantId(tenantId)) throw fail("The active workspace could not be identified.", 400);
  const token = normalizeToken(accessToken);
  const account = await githubRequest("/user", token, fetchImpl);
  const accountLogin = typeof account?.login === "string" ? account.login.slice(0, 100) : null;
  if (!accountLogin) throw fail("GitHub did not return the authenticated account identity.", 502);
  const repositories = await listRepositoriesWithToken(token, fetchImpl);
  const encrypted = await encryptProviderSecret(token, encryptionKey);
  await db.prepare(
    "INSERT INTO tenant_github_credentials(tenant_id,encrypted_access_token,account_login,connected_at,updated_at,last_verified_at) VALUES(?,?,?,?,?,?) ON CONFLICT(tenant_id) DO UPDATE SET encrypted_access_token=excluded.encrypted_access_token,account_login=excluded.account_login,updated_at=excluded.updated_at,last_verified_at=excluded.last_verified_at"
  ).bind(tenantId, encrypted, accountLogin, now, now, now).run();
  return { connected: true, mode: "read_only", account_login: accountLogin, repositories_count: repositories.length };
}

export async function listWorkspaceGitHubRepositories({ db, tenantId, encryptionKey, fetchImpl = fetch }) {
  const token = await getCredential({ db, tenantId, encryptionKey });
  return { repositories: await listRepositoriesWithToken(token, fetchImpl) };
}

export async function listWorkspaceGitHubIssues({ db, tenantId, encryptionKey, repository, fetchImpl = fetch }) {
  const token = await getCredential({ db, tenantId, encryptionKey });
  const path = repositoryPath(repository);
  const payload = requireArray(await githubRequest(
    "/repos/" + path + "/issues?state=all&sort=updated&per_page=" + MAX_ITEMS, token, fetchImpl
  ), "issues");
  return { issues: payload.filter(item => !item?.pull_request).slice(0, MAX_ITEMS).map(sanitizeIssue) };
}

export async function listWorkspaceGitHubPullRequests({ db, tenantId, encryptionKey, repository, fetchImpl = fetch }) {
  const token = await getCredential({ db, tenantId, encryptionKey });
  const path = repositoryPath(repository);
  const payload = requireArray(await githubRequest(
    "/repos/" + path + "/pulls?state=all&sort=updated&per_page=" + MAX_ITEMS, token, fetchImpl
  ), "pull request");
  return { pull_requests: payload.slice(0, MAX_ITEMS).map(sanitizePullRequest) };
}

export async function listWorkspaceGitHubBranches({ db, tenantId, encryptionKey, repository, fetchImpl = fetch }) {
  const token = await getCredential({ db, tenantId, encryptionKey });
  const payload = requireArray(await githubRequest(
    "/repos/" + repositoryPath(repository) + "/branches?per_page=50", token, fetchImpl
  ), "branch");
  return { branches: payload.slice(0, 50).map(value => ({
    name: typeof value?.name === "string" ? value.name.slice(0, 120) : "",
    protected: Boolean(value?.protected),
    commit_sha: typeof value?.commit?.sha === "string" ? value.commit.sha.slice(0, 80) : null
  })) };
}

export async function listWorkspaceGitHubCommits({ db, tenantId, encryptionKey, repository, fetchImpl = fetch }) {
  const token = await getCredential({ db, tenantId, encryptionKey });
  const payload = requireArray(await githubRequest(
    "/repos/" + repositoryPath(repository) + "/commits?per_page=" + MAX_ITEMS, token, fetchImpl
  ), "commit");
  return { commits: payload.slice(0, MAX_ITEMS).map(value => ({
    sha: typeof value?.sha === "string" ? value.sha.slice(0, 80) : "",
    message: typeof value?.commit?.message === "string" ? value.commit.message.slice(0, 500) : "",
    author: typeof value?.commit?.author?.name === "string" ? value.commit.author.name.slice(0, 100) : null,
    date: typeof value?.commit?.author?.date === "string" ? value.commit.author.date.slice(0, 40) : null,
    html_url: typeof value?.html_url === "string" && value.html_url.startsWith("https://github.com/") ? value.html_url : null
  })) };
}

export async function disconnectWorkspaceGitHub({ db, tenantId }) {
  if (!db || !validTenantId(tenantId)) throw fail("The active workspace could not be identified.", 400);
  await db.prepare("DELETE FROM tenant_github_credentials WHERE tenant_id=?").bind(tenantId).run();
  return { disconnected: true };
}
