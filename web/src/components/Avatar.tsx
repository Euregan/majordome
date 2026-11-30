import { useState } from "react";
import { theme } from "../theme.css";

/** A GitHub user's avatar, with their initial as a fallback */
export const Avatar = ({ login, size = 20 }: { login: string; size?: number }) => {
  const [failed, setFailed] = useState(false);
  const common = { width: size, height: size, borderRadius: "50%", flexShrink: 0, verticalAlign: "middle" } as const;

  if (failed) {
    return (
      <span
        title={login}
        style={{
          ...common,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: size * 0.5,
          fontWeight: 600,
          background: theme.color.background.track,
          color: theme.color.foreground.subtle,
        }}
      >
        {login[0]?.toUpperCase()}
      </span>
    );
  }

  return (
    <img
      src={`https://github.com/${encodeURIComponent(login)}.png?size=${size * 2}`}
      alt={login}
      title={login}
      loading="lazy"
      style={{ ...common, background: theme.color.background.track }}
      onError={() => setFailed(true)}
    />
  );
};
