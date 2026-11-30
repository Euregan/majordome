import { db } from "./database";

export const SETTINGS = {
  githubToken: "github.token",
  githubLogin: "github.login",
  githubName: "github.name",
  githubEmail: "github.email",
  linearApiKey: "linear.apiKey",
  linearName: "linear.name",
  linearOrganization: "linear.organization",
  // Optional Claude model override (e.g. claude-opus-5-5); Claude Code's default otherwise
  claudeModel: "claude.model",
  // How many Claude runs at once
  concurrency: "claude.concurrency",
  // Seconds between GitHub/Linear polls
  pollInterval: "poll.interval",
} as const;

// Never sent to the browser
export const SECRET_SETTINGS: ReadonlyArray<string> = [SETTINGS.githubToken, SETTINGS.linearApiKey];

export const getSetting = async (key: string) =>
  (await db.setting.findUnique({ where: { key } }))?.value ?? null;

export const setSetting = (key: string, value: string) =>
  db.setting.upsert({ where: { key }, create: { key, value }, update: { value } });

export const deleteSettings = (keys: Array<string>) => db.setting.deleteMany({ where: { key: { in: keys } } });

export const getNumberSetting = async (key: string, fallback: number) => {
  const value = Number(await getSetting(key));
  return Number.isFinite(value) && value > 0 ? value : fallback;
};
