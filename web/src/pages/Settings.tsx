import { useEffect, useState, type FormEvent } from "react";
import {
  useAddGithubTeamMutation,
  useAddRepositoryMutation,
  useAvailableGithubTeamsQuery,
  useAvailableRepositoriesQuery,
  useConnectGithubMutation,
  useConnectionsQuery,
  useConnectLinearMutation,
  useDisconnectMutation,
  useGithubTeamsQuery,
  useLinearTeamsQuery,
  useRemoveGithubTeamMutation,
  useRemoveRepositoryMutation,
  useRepositoriesQuery,
  useSettingQuery,
  useSetSettingMutation,
  useSyncLinearTeamsMutation,
  useUpdateGithubTeamMutation,
  useUpdateLinearTeamMutation,
  useUpdateRepositoryMutation,
} from "../api";
import * as ui from "../ui.css";

const Github = () => {
  const [, error, connections, refetch] = useConnectionsQuery([
    { github: ["login", "name", "email"] },
    { linear: ["name", "organization"] },
    "claude",
  ]);
  const [connect, connecting, connectError] = useConnectGithubMutation(
    ["claude"],
    [async () => refetch()],
  );
  const [disconnect] = useDisconnectMutation(
    ["claude"],
    [async () => refetch()],
  );
  const [token, setToken] = useState("");
  const [email, setEmail] = useState("");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    connect({ token, email: email || undefined })
      .then(() => setToken(""))
      .catch(() => undefined);
  };

  const github = connections?.github;
  return (
    <section className={ui.card}>
      <h2>GitHub</h2>
      {error && <p className={ui.error}>{error.message}</p>}
      {github ? (
        <div className={ui.spread}>
          <span>
            Connected as <strong>@{github.login}</strong>. Commits are authored
            as {github.name} &lt;
            {github.email ?? "your noreply address"}&gt;.
          </span>
          <button
            onClick={() =>
              disconnect({ service: "github" }).catch(() => undefined)
            }
          >
            Disconnect
          </button>
        </div>
      ) : (
        <form className={ui.stack} onSubmit={submit}>
          <p className={ui.subtle}>
            <a
              href="https://github.com/settings/tokens/new?scopes=repo,user:email,read:org&description=Majordome"
              target="_blank"
              rel="noreferrer"
            >
              Create a token on GitHub
            </a>{" "}
            (opens with the right scopes ticked). A personal access token:
            classic with the <code>repo</code> scope (and{" "}
            <code>user:email</code> to find your commit email,{" "}
            <code>read:org</code> to watch teams), or fine-grained with
            read/write on pull requests and read on contents, checks and
            actions, for the repositories below, and read on the organization's
            members to watch teams. Git itself goes over SSH, with the keys of
            the ssh-agent Majordome was started from.
          </p>
          <div className={ui.row}>
            <input
              className={ui.grow}
              type="password"
              placeholder="ghp_…"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
            <input
              className={ui.grow}
              placeholder="Commit email (optional)"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <button
              type="submit"
              className={ui.primary}
              disabled={connecting || !token.trim()}
            >
              {connecting ? "Checking…" : "Connect"}
            </button>
          </div>
          {connectError && <p className={ui.error}>{connectError.message}</p>}
        </form>
      )}
    </section>
  );
};

const IgnoredChecks = ({
  value,
  onChange,
}: {
  value: Array<string>;
  onChange: (ignoredChecks: Array<string>) => void;
}) => {
  const [name, setName] = useState("");
  return (
    <form
      className={ui.row}
      onSubmit={(event) => {
        event.preventDefault();
        onChange([...value, name.trim()]);
        setName("");
      }}
    >
      <span className={ui.subtle}>Ignored CI jobs</span>
      {value.map((check) => (
        <button
          key={check}
          type="button"
          title="Count its failures again"
          onClick={() => onChange(value.filter((c) => c !== check))}
        >
          {check} ×
        </button>
      ))}
      <input
        placeholder="Job name, as GitHub shows it"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <button
        type="submit"
        disabled={!name.trim() || value.includes(name.trim())}
      >
        Ignore
      </button>
    </form>
  );
};

const Repositories = () => {
  const [, , connections] = useConnectionsQuery([{ github: ["login"] }]);
  const [, error, repositories, refetch] = useRepositoriesQuery(
    ["id", "owner", "name", "defaultBranch", "enabled", "ignoredChecks"],
    {
      fetchPolicy: "cache-and-network",
    },
  );
  const [search, setSearch] = useState("");
  const [, , available] = useAvailableRepositoriesQuery(
    { search },
    { skip: !connections?.github },
  );
  const [add, adding, addError] = useAddRepositoryMutation(
    ["id"],
    [async () => refetch()],
  );
  const [update] = useUpdateRepositoryMutation(["id"], [async () => refetch()]);
  const [remove] = useRemoveRepositoryMutation([async () => refetch()]);

  const watched = new Set(
    (repositories ?? []).map((r) => `${r.owner}/${r.name}`),
  );

  return (
    <section className={ui.card}>
      <h2>Repositories</h2>
      <p className={ui.subtle}>
        Majordome watches your open PRs and review requests in these
        repositories, and keeps a clone of each under <code>data/repos</code>.
      </p>
      {error && <p className={ui.error}>{error.message}</p>}
      {repositories?.map((repo) => (
        <div key={repo.id} className={ui.stack}>
          <div className={ui.spread}>
            <label className={ui.row}>
              <input
                type="checkbox"
                checked={repo.enabled}
                onChange={(e) =>
                  update({ id: repo.id, enabled: e.target.checked }).catch(
                    () => undefined,
                  )
                }
              />
              <strong>
                {repo.owner}/{repo.name}
              </strong>
              <span className={ui.subtle}>{repo.defaultBranch}</span>
            </label>
            <button
              onClick={() =>
                window.confirm(
                  `Stop watching ${repo.owner}/${repo.name} and delete its clone?`,
                ) && remove({ id: repo.id }).catch(() => undefined)
              }
            >
              Remove
            </button>
          </div>
          <IgnoredChecks
            value={repo.ignoredChecks}
            onChange={(ignoredChecks) =>
              update({ id: repo.id, ignoredChecks }).catch(() => undefined)
            }
          />
        </div>
      ))}
      {connections?.github && (
        <div className={ui.stack}>
          <input
            placeholder="Search your repositories, or type owner/name"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {(() => {
            const matches = (available ?? [])
              .filter((name) => !watched.has(name))
              .slice(0, 15);
            const typed = search.trim();
            const showTyped =
              typed.includes("/") &&
              !matches.includes(typed) &&
              !watched.has(typed);
            return (
              <>
                {[...(showTyped ? [typed] : []), ...matches].map((name) => (
                  <div key={name} className={ui.spread}>
                    <span className={ui.mono}>{name}</span>
                    <button
                      disabled={adding}
                      onClick={() =>
                        add({ fullName: name }).catch(() => undefined)
                      }
                    >
                      Add
                    </button>
                  </div>
                ))}
                {!available && (
                  <p className={ui.subtle}>Loading your repositories…</p>
                )}
                {available && matches.length === 0 && !showTyped && (
                  <p className={ui.subtle}>No match.</p>
                )}
              </>
            );
          })()}
        </div>
      )}
      {addError && <p className={ui.error}>{addError.message}</p>}
    </section>
  );
};

const GithubTeams = () => {
  const [, , connections] = useConnectionsQuery([{ github: ["login"] }]);
  const [, error, teams, refetch] = useGithubTeamsQuery(
    ["id", "organization", "slug", "name", "enabled"],
    { fetchPolicy: "cache-and-network" },
  );
  const [search, setSearch] = useState("");
  const [, availableError, available] = useAvailableGithubTeamsQuery(
    { search },
    { skip: !connections?.github },
  );
  const [add, adding, addError] = useAddGithubTeamMutation(
    ["id"],
    [async () => refetch()],
  );
  const [update] = useUpdateGithubTeamMutation(["id"], [async () => refetch()]);
  const [remove] = useRemoveGithubTeamMutation([async () => refetch()]);

  if (!connections?.github) return null;
  const watched = new Set(
    (teams ?? []).map((t) => `${t.organization}/${t.slug}`.toLowerCase()),
  );
  const matches = (available ?? [])
    .filter((name) => !watched.has(name.toLowerCase()))
    .slice(0, 15);
  const typed = search.trim();
  const showTyped =
    typed.includes("/") &&
    !matches.includes(typed) &&
    !watched.has(typed.toLowerCase());

  return (
    <section className={ui.card}>
      <h2>GitHub teams</h2>
      <p className={ui.subtle}>
        Claude also reviews PRs in your repositories that ask one of these
        teams, or one of its members, for a review, as it does those that ask
        you. Members count because GitHub's review assignment swaps a team for
        some of its members. Takes the <code>read:org</code> scope on your
        token.
      </p>
      {error && <p className={ui.error}>{error.message}</p>}
      {teams?.map((team) => (
        <div key={team.id} className={ui.spread}>
          <label className={ui.row}>
            <input
              type="checkbox"
              checked={team.enabled}
              onChange={(e) =>
                update({ id: team.id, enabled: e.target.checked }).catch(
                  () => undefined,
                )
              }
            />
            <strong>
              {team.organization}/{team.slug}
            </strong>
            <span className={ui.subtle}>{team.name}</span>
          </label>
          <button
            onClick={() => remove({ id: team.id }).catch(() => undefined)}
          >
            Remove
          </button>
        </div>
      ))}
      <div className={ui.stack}>
        <input
          placeholder="Search your teams, or type org/team"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {[...(showTyped ? [typed] : []), ...matches].map((name) => (
          <div key={name} className={ui.spread}>
            <span className={ui.mono}>{name}</span>
            <button
              disabled={adding}
              onClick={() =>
                add({ fullName: name })
                  .then(() => setSearch(""))
                  .catch(() => undefined)
              }
            >
              Add
            </button>
          </div>
        ))}
        {availableError ? (
          <p className={ui.subtle}>{availableError.message}</p>
        ) : !available ? (
          <p className={ui.subtle}>Loading your teams…</p>
        ) : (
          matches.length === 0 &&
          !showTyped && <p className={ui.subtle}>No match.</p>
        )}
      </div>
      {addError && <p className={ui.error}>{addError.message}</p>}
    </section>
  );
};

const Linear = () => {
  const [, , connections, refetchConnections] = useConnectionsQuery([
    { github: ["login", "name", "email"] },
    { linear: ["name", "organization"] },
    "claude",
  ]);
  const [, , teams, refetchTeams] = useLinearTeamsQuery(
    ["id", "key", "name", "enabled", { repository: ["id"] }],
    {
      fetchPolicy: "cache-and-network",
    },
  );
  const [, , repositories] = useRepositoriesQuery(["id", "owner", "name"], {
    fetchPolicy: "cache-and-network",
  });
  const refetch = async () =>
    Promise.all([refetchConnections(), refetchTeams()]);
  const [connect, connecting, connectError] = useConnectLinearMutation(
    ["claude"],
    [refetch],
  );
  const [disconnect] = useDisconnectMutation(["claude"], [refetch]);
  const [sync, syncing] = useSyncLinearTeamsMutation(["id"], [refetch]);
  const [update] = useUpdateLinearTeamMutation(["id"], [refetch]);
  const [apiKey, setApiKey] = useState("");

  const linear = connections?.linear;
  return (
    <section className={ui.card}>
      <h2>Linear</h2>
      {linear ? (
        <>
          <div className={ui.spread}>
            <span>
              Connected as <strong>{linear.name}</strong> ({linear.organization}
              ).
            </span>
            <div className={ui.row}>
              <button
                onClick={() => sync(undefined).catch(() => undefined)}
                disabled={syncing}
              >
                Refresh teams
              </button>
              <button
                onClick={() =>
                  disconnect({ service: "linear" }).catch(() => undefined)
                }
              >
                Disconnect
              </button>
            </div>
          </div>
          <p className={ui.subtle}>
            Pick the teams whose triage queue to watch, and the repository where
            Claude prepares fixes for each.
          </p>
          {teams?.map((team) => (
            <div key={team.id} className={ui.spread}>
              <label className={ui.row}>
                <input
                  type="checkbox"
                  checked={team.enabled}
                  onChange={(e) =>
                    update({ id: team.id, enabled: e.target.checked }).catch(
                      () => undefined,
                    )
                  }
                />
                <strong>{team.key}</strong> {team.name}
              </label>
              <select
                value={team.repository?.id ?? ""}
                onChange={(e) =>
                  update({ id: team.id, repositoryId: e.target.value }).catch(
                    () => undefined,
                  )
                }
              >
                <option value="">No repository</option>
                {repositories?.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.owner}/{r.name}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </>
      ) : (
        <form
          className={ui.stack}
          onSubmit={(event) => {
            event.preventDefault();
            connect({ apiKey })
              .then(() => setApiKey(""))
              .catch(() => undefined);
          }}
        >
          <p className={ui.subtle}>
            A personal API key from{" "}
            <a
              href="https://linear.app/settings/account/security"
              target="_blank"
              rel="noreferrer"
            >
              Linear → Settings → Security & access
            </a>
            .
          </p>
          <div className={ui.row}>
            <input
              className={ui.grow}
              type="password"
              placeholder="lin_api_…"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
            <button
              type="submit"
              className={ui.primary}
              disabled={connecting || !apiKey.trim()}
            >
              {connecting ? "Checking…" : "Connect"}
            </button>
          </div>
          {connectError && <p className={ui.error}>{connectError.message}</p>}
        </form>
      )}
    </section>
  );
};

const SettingField = ({
  settingKey,
  label,
  placeholder,
  help,
}: {
  settingKey: string;
  label: string;
  placeholder: string;
  help: string;
}) => {
  const [, , value] = useSettingQuery({ key: settingKey });
  const [draft, setDraft] = useState("");
  const [save, saving] = useSetSettingMutation();
  useEffect(() => setDraft(value ?? ""), [value]);

  return (
    <label className={ui.field}>
      {label}
      <div className={ui.row}>
        <input
          className={ui.grow}
          placeholder={placeholder}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button
          disabled={saving || draft === (value ?? "")}
          onClick={() =>
            save({ key: settingKey, value: draft }).catch(() => undefined)
          }
        >
          Save
        </button>
      </div>
      <span className={ui.subtle}>{help}</span>
    </label>
  );
};

const Claude = () => {
  const [, , connections] = useConnectionsQuery(["claude"]);
  return (
    <section className={ui.card}>
      <h2>Claude Code</h2>
      {connections && !connections.claude && (
        <p className={ui.error}>
          No credentials: set <code>CLAUDE_CODE_OAUTH_TOKEN</code> (from{" "}
          <code>claude setup-token</code>) or <code>ANTHROPIC_API_KEY</code> in{" "}
          <code>.env</code>, then restart the api container.
        </p>
      )}
      <SettingField
        settingKey="claude.model"
        label="Model"
        placeholder="Claude Code's default"
        help="e.g. claude-opus-5-5"
      />
      <SettingField
        settingKey="claude.concurrency"
        label="Parallel runs"
        placeholder="2"
        help="How many items Claude works on at once"
      />
      <SettingField
        settingKey="poll.interval"
        label="Poll interval (seconds)"
        placeholder="60"
        help="How often GitHub and Linear are checked"
      />
    </section>
  );
};

export const Settings = () => (
  <div className={ui.page}>
    <h1>Settings</h1>
    <Github />
    <Repositories />
    <GithubTeams />
    <Linear />
    <Claude />
  </div>
);
