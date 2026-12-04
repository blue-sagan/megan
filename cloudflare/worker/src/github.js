const API_ORIGIN = "https://api.github.com";
const MAX_ITEMS = 20;
const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

function requireToken(env) {
  if (typeof env?.GITHUB_TOKEN !== "string" || !env.GITHUB_TOKEN.trim()) {
    throw Object.assign(new Error("GitHub read-only access is not configured on Megan's Worker."), { status: 503 });
  }
  return env.GITHUB_TOKEN.trim();
}

function safeRepository(value) {
  if (typeof value !== "string" || !REPOSITORY_PATTERN.test(value) || value.includes("..")) {
    throw Object.assign(new Error("A valid owner/repository name is required."), { status: 422 });
  }
  return value.split("/").map(encodeURIComponent).join("/");
}

async function githubGet(env, path, fetchImpl = fetch) {
  const token = requireToken(env);
  if (typeof path !== "string" || !path.startsWith("/")) {
    throw Object.assign(new Error("GitHub API path is invalid."), { status: 400 });
  }
  const url = new URL(path, API_ORIGIN);
  if (url.origin !== API_ORIGIN) throw Object.assign(new Error("GitHub API destination is not allowed."), { status: 400 });
  let response;
  try {
    response = await fetchImpl(url.toString(), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28"
      }
    });
  } catch {
    throw Object.assign(new Error("GitHub could not be reached. Try again later."), { status: 502 });
  }
  if (!response.ok) {
    const status = response.status === 401 || response.status === 403 ? 502 : response.status === 404 ? 404 : 502;
    throw Object.assign(new Error(status === 404 ? "The requested GitHub resource was not found or is not accessible." : "GitHub rejected the read-only request. Check the Worker token permissions and rate limit."), { status });
  }
  return response.json();
}

export function githubConnectionStatus(env) {
  const configured = typeof env?.GITHUB_TOKEN === "string" && Boolean(env.GITHUB_TOKEN.trim());
  return { configured, connected: configured, mode: "read_only" };
}

export async function listGitHubRepositories(env, fetchImpl = fetch) {
  const rows = await githubGet(env, `/user/repos?sort=updated&per_page=${MAX_ITEMS}&affiliation=owner,collaborator,organization`, fetchImpl);
  if (!Array.isArray(rows)) throw Object.assign(new Error("GitHub returned an unexpected repository response."), { status: 502 });
  return {
    repositories: rows.slice(0, MAX_ITEMS).map(row => ({
      id: Number(row.id),
      name: String(row.name || ""),
      full_name: String(row.full_name || ""),
      private: Boolean(row.private),
      html_url: typeof row.html_url === "string" && row.html_url.startsWith("https://github.com/") ? row.html_url : null,
      description: typeof row.description === "string" ? row.description.slice(0, 300) : null,
      default_branch: typeof row.default_branch === "string" ? row.default_branch : null,
      updated_at: typeof row.updated_at === "string" ? row.updated_at : null
    }))
  };
}

async function listRepositoryItems(env, repository, resource, fetchImpl) {
  const safePath = safeRepository(repository);
  const rows = await githubGet(env, `/repos/${safePath}/${resource}?state=open&sort=updated&direction=desc&per_page=${MAX_ITEMS}`, fetchImpl);
  if (!Array.isArray(rows)) throw Object.assign(new Error("GitHub returned an unexpected repository response."), { status: 502 });
  const key = resource === "pulls" ? "pull_requests" : "issues";
  return {
    [key]: rows.filter(row => !row.pull_request || resource === "pulls").slice(0, MAX_ITEMS).map(row => ({
      number: Number(row.number),
      title: String(row.title || "").slice(0, 300),
      state: String(row.state || ""),
      html_url: typeof row.html_url === "string" && row.html_url.startsWith("https://github.com/") ? row.html_url : null,
      updated_at: typeof row.updated_at === "string" ? row.updated_at : null,
      labels: Array.isArray(row.labels) ? row.labels.slice(0, 10).map(label => String(label.name || "").slice(0, 50)) : []
    }))
  };
}

export function listGitHubIssues(env, repository, fetchImpl = fetch) {
  return listRepositoryItems(env, repository, "issues", fetchImpl);
}

export function listGitHubPullRequests(env, repository, fetchImpl = fetch) {
  return listRepositoryItems(env, repository, "pulls", fetchImpl);
}
