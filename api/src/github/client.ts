/**
 * Minimal GitHub REST + GraphQL client, authenticated with the user's token
 * (a classic token with `repo`, or a fine-grained one with contents, pull
 * requests, checks/actions read). Watching GitHub teams takes read:org too.
 */

const API = "https://api.github.com";

export class GithubError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

const headers = (token: string) => ({
  Authorization: `Bearer ${token}`,
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "majordome",
});

export const rest = async <T>(
  token: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> => {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...headers(token),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    throw new GithubError(
      `GitHub ${method} ${path} answered ${response.status}: ${await response.text()}`,
      response.status,
    );
  }
  return response.status === 204
    ? (undefined as T)
    : ((await response.json()) as T);
};

export const graphql = async <T>(
  token: string,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> => {
  const response = await fetch(`${API}/graphql`, {
    method: "POST",
    headers: { ...headers(token), "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  const json = (await response.json()) as {
    data?: T;
    errors?: Array<{ message: string }>;
  };
  if (!response.ok || json.errors?.length) {
    throw new GithubError(
      `GitHub GraphQL: ${json.errors?.map((e) => e.message).join(", ") ?? response.status}`,
      response.status,
    );
  }
  return json.data!;
};

export type Viewer = {
  id: number;
  login: string;
  name: string | null;
  email: string | null;
};

export const getViewer = async (token: string): Promise<Viewer> => {
  const user = await rest<Viewer>(token, "GET", "/user");
  let email = user.email;
  if (!email) {
    // Needs the user:email scope; optional
    const emails = await rest<Array<{ email: string; primary: boolean }>>(
      token,
      "GET",
      "/user/emails",
    ).catch(() => []);
    email = emails.find((e) => e.primary)?.email ?? null;
  }
  return { id: user.id, login: user.login, name: user.name, email };
};

export const getRepository = (token: string, owner: string, name: string) =>
  rest<{ default_branch: string; full_name: string }>(
    token,
    "GET",
    `/repos/${owner}/${name}`,
  );

export const searchRepositories = async (
  token: string,
  search?: string | null,
) => {
  const repos = await rest<Array<{ full_name: string }>>(
    token,
    "GET",
    "/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member",
  );
  const needle = search?.toLowerCase().trim();
  return repos
    .map((r) => r.full_name)
    .filter((name) => !needle || name.toLowerCase().includes(needle));
};

export type Team = { organization: string; slug: string; name: string };

type RawTeam = { slug: string; name: string; organization: { login: string } };

const toTeam = (team: RawTeam): Team => ({
  organization: team.organization.login,
  slug: team.slug,
  name: team.name,
});

// Teams are only visible with the read:org scope (fine-grained: the organization's Members permission)
const READ_ORG = "the GitHub token needs the read:org scope to see teams";

/** The teams the user is a member of, across their organizations */
export const listTeams = async (token: string) => {
  const teams = await rest<Array<RawTeam>>(
    token,
    "GET",
    "/user/teams?per_page=100",
  ).catch((error: unknown) => {
    throw error instanceof GithubError && [403, 404].includes(error.status)
      ? new Error(`GitHub didn't list your teams: ${READ_ORG}`)
      : error;
  });
  return teams.map(toTeam);
};

export const getTeam = async (
  token: string,
  organization: string,
  slug: string,
) =>
  toTeam(
    await rest<RawTeam>(
      token,
      "GET",
      `/orgs/${organization}/teams/${slug}`,
    ).catch((error: unknown) => {
      throw error instanceof GithubError && [403, 404].includes(error.status)
        ? new Error(
            `GitHub team ${organization}/${slug} not found (${READ_ORG})`,
          )
        : error;
    }),
  );

/** The logins of a team's members, its child teams' included */
export const listTeamMembers = async (
  token: string,
  organization: string,
  slug: string,
) => {
  const data = await graphql<{
    organization: {
      team: { members: { nodes: Array<{ login: string }> } } | null;
    } | null;
  }>(
    token,
    `
      query ($organization: String!, $slug: String!) {
        organization(login: $organization) {
          team(slug: $slug) {
            members(first: 100) {
              nodes {
                login
              }
            }
          }
        }
      }
    `,
    { organization, slug },
  );
  const team = data.organization?.team;
  if (!team)
    throw new Error(
      `GitHub team ${organization}/${slug} not found (${READ_ORG})`,
    );
  return team.members.nodes.map((member) => member.login);
};

/** A GitHub Actions job's whole log (check runs' databaseId is the job id) */
export const getJobLog = async (
  token: string,
  owner: string,
  name: string,
  jobId: number,
) => {
  const response = await fetch(
    `${API}/repos/${owner}/${name}/actions/jobs/${jobId}/logs`,
    { headers: headers(token) },
  );
  return response.ok ? response.text() : null;
};

export const replyToThread = (token: string, threadId: string, body: string) =>
  graphql(
    token,
    `
      mutation ($threadId: ID!, $body: String!) {
        addPullRequestReviewThreadReply(
          input: { pullRequestReviewThreadId: $threadId, body: $body }
        ) {
          comment {
            id
          }
        }
      }
    `,
    { threadId, body },
  );

export const resolveThread = (token: string, threadId: string) =>
  graphql(
    token,
    `
      mutation ($threadId: ID!) {
        resolveReviewThread(input: { threadId: $threadId }) {
          thread {
            id
          }
        }
      }
    `,
    {
      threadId,
    },
  );

export const addIssueComment = (
  token: string,
  owner: string,
  name: string,
  number: number,
  body: string,
) =>
  rest(token, "POST", `/repos/${owner}/${name}/issues/${number}/comments`, {
    body,
  });

export type ReviewInput = {
  event: "COMMENT" | "APPROVE" | "REQUEST_CHANGES";
  body: string;
  commitId: string | null;
  comments: Array<{
    path: string;
    line: number;
    body: string;
    deleted: boolean;
  }>;
};

export const submitReview = (
  token: string,
  owner: string,
  name: string,
  number: number,
  review: ReviewInput,
) =>
  rest(token, "POST", `/repos/${owner}/${name}/pulls/${number}/reviews`, {
    event: review.event,
    body: review.body,
    ...(review.commitId ? { commit_id: review.commitId } : {}),
    comments: review.comments.map((c) => ({
      path: c.path,
      line: c.line,
      side: c.deleted ? "LEFT" : "RIGHT",
      body: c.body,
    })),
  });

export const createPullRequest = (
  token: string,
  owner: string,
  name: string,
  pr: { title: string; body: string; head: string; base: string },
) =>
  rest<{ number: number; html_url: string }>(
    token,
    "POST",
    `/repos/${owner}/${name}/pulls`,
    pr,
  );

export const requestTeamReview = (
  token: string,
  owner: string,
  name: string,
  number: number,
  team: string,
) =>
  rest(
    token,
    "POST",
    `/repos/${owner}/${name}/pulls/${number}/requested_reviewers`,
    { team_reviewers: [team] },
  );

/** The PR's diff as GitHub renders it, for when there's no local worktree */
export const getPullDiff = async (
  token: string,
  owner: string,
  name: string,
  number: number,
) => {
  const response = await fetch(
    `${API}/repos/${owner}/${name}/pulls/${number}`,
    {
      headers: { ...headers(token), Accept: "application/vnd.github.diff" },
    },
  );
  if (!response.ok)
    throw new GithubError(
      `GitHub answered ${response.status} for the diff of #${number}`,
      response.status,
    );
  return response.text();
};
