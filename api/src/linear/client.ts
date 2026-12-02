/** Minimal Linear GraphQL client, authenticated with a personal API key */

const linear = async <T>(
  apiKey: string,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> => {
  const response = await fetch("https://api.linear.app/graphql", {
    method: "POST",
    headers: { Authorization: apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  const json = (await response.json()) as {
    data?: T;
    errors?: Array<{ message: string }>;
  };
  if (!response.ok || json.errors?.length) {
    throw new Error(
      `Linear: ${json.errors?.map((e) => e.message).join(", ") ?? response.status}`,
    );
  }
  return json.data!;
};

export const getLinearViewer = async (apiKey: string) => {
  const data = await linear<{
    viewer: { name: string; organization: { name: string } };
  }>(apiKey, `{ viewer { name organization { name } } }`);
  return {
    name: data.viewer.name,
    organization: data.viewer.organization.name,
  };
};

export const listTeams = async (apiKey: string) => {
  const data = await linear<{
    teams: { nodes: Array<{ id: string; key: string; name: string }> };
  }>(apiKey, `{ teams(first: 100) { nodes { id key name } } }`);
  return data.teams.nodes;
};

export type IssueSnapshot = {
  id: string;
  identifier: string;
  title: string;
  description: string;
  url: string;
  // Linear's suggested git branch name; the GitHub integration links PRs using it
  branchName: string;
  priority: string;
  // Workflow state type: triage, backlog, unstarted, started, completed, canceled
  state: string;
  teamId: string;
  labels: Array<string>;
  comments: Array<{ author: string; body: string; createdAt: string }>;
  attachments: Array<{ title: string; url: string }>;
  updatedAt: string;
};

type RawIssue = {
  id: string;
  identifier: string;
  title: string;
  description: string | null;
  url: string;
  branchName: string;
  priorityLabel: string;
  state: { type: string };
  team: { id: string };
  labels: { nodes: Array<{ name: string }> };
  comments: {
    nodes: Array<{
      body: string;
      createdAt: string;
      user: { name: string } | null;
    }>;
  };
  attachments: { nodes: Array<{ title: string; url: string }> };
  updatedAt: string;
};

const ISSUE_FIELDS = `
  id identifier title description url branchName priorityLabel updatedAt
  state { type }
  team { id }
  labels { nodes { name } }
  comments(first: 50) { nodes { body createdAt user { name } } }
  attachments(first: 20) { nodes { title url } }
`;

const toSnapshot = (issue: RawIssue): IssueSnapshot => ({
  id: issue.id,
  identifier: issue.identifier,
  title: issue.title,
  description: issue.description ?? "",
  url: issue.url,
  branchName: issue.branchName,
  updatedAt: issue.updatedAt,
  priority: issue.priorityLabel,
  state: issue.state.type,
  teamId: issue.team.id,
  labels: issue.labels.nodes.map((l) => l.name),
  comments: issue.comments.nodes
    .map((c) => ({
      author: c.user?.name ?? "Linear",
      body: c.body,
      createdAt: c.createdAt,
    }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
  attachments: issue.attachments.nodes,
});

/** Issues waiting in the triage queue of the given teams */
export const listTriageIssues = async (
  apiKey: string,
  teamIds: Array<string>,
): Promise<Array<IssueSnapshot>> => {
  if (teamIds.length === 0) return [];
  const data = await linear<{ issues: { nodes: Array<RawIssue> } }>(
    apiKey,
    `query($teams: [ID!]) {
      issues(first: 100, filter: { team: { id: { in: $teams } }, state: { type: { eq: "triage" } } }) {
        nodes { ${ISSUE_FIELDS} }
      }
    }`,
    { teams: teamIds },
  );
  return data.issues.nodes.map(toSnapshot);
};

/** One issue by id or identifier (ENG-123), in any state: for items added by hand */
export const fetchIssue = async (apiKey: string, id: string) => {
  const data = await linear<{ issue: RawIssue | null }>(
    apiKey,
    `query($id: String!) { issue(id: $id) { ${ISSUE_FIELDS} } }`,
    { id },
  );
  if (!data.issue) throw new Error(`Linear issue ${id} not found`);
  return toSnapshot(data.issue);
};

/** Of these PR URLs, the ones whose Linear issues (linked by the GitHub integration) were all canceled */
export const canceledPullUrls = async (apiKey: string, urls: Array<string>) => {
  if (urls.length === 0) return new Set<string>();
  const data = await linear<{
    attachments: {
      nodes: Array<{ url: string; issue: { state: { type: string } } }>;
    };
  }>(
    apiKey,
    // Linear archives closed issues after a while: their PRs must stay canceled
    `query($urls: [String!]) {
      attachments(first: 250, includeArchived: true, filter: { url: { in: $urls } }) {
        nodes { url issue { state { type } } }
      }
    }`,
    { urls },
  );
  const links = data.attachments.nodes;
  return new Set(
    links
      .filter((link) =>
        links.every(
          (other) =>
            other.url !== link.url || other.issue.state.type === "canceled",
        ),
      )
      .map((link) => link.url),
  );
};

/** Linear's review page for each PR Linear tracks, keyed by lowercased GitHub URL */
export const pullReviewUrls = async (
  apiKey: string | null,
  pullUrls: Array<string>,
) => {
  const wanted = new Set(pullUrls.map((url) => url.toLowerCase()));
  if (!apiKey || wanted.size === 0) return new Map<string, string>();
  try {
    const data = await linear<{
      pullRequests: { nodes: Array<{ url: string; appUrl: string }> };
    }>(
      apiKey,
      // Missing from Linear's published schema, so it may change without notice: links fall back to GitHub
      `query($numbers: [Float!]) {
        pullRequests(first: 250, filter: { number: { in: $numbers } }) { nodes { url appUrl } }
      }`,
      {
        numbers: [
          ...new Set(pullUrls.map((url) => Number(url.split("/").pop()))),
        ],
      },
    );
    return new Map(
      data.pullRequests.nodes
        .filter((pull) => wanted.has(pull.url.toLowerCase()))
        .map((pull) => [pull.url.toLowerCase(), pull.appUrl]),
    );
  } catch (error) {
    console.error(error);
    return new Map<string, string>();
  }
};

export const commentOnIssue = (apiKey: string, issueId: string, body: string) =>
  linear(
    apiKey,
    `mutation($issueId: String!, $body: String!) { commentCreate(input: { issueId: $issueId, body: $body }) { success } }`,
    {
      issueId,
      body,
    },
  );
