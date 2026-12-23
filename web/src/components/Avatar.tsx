import { useState } from "react";
import { theme } from "../theme.css";

/** A GitHub user's avatar, with their initial as a fallback. `named` names it on hover, after the browser's delay */
export const Avatar = ({ login, size = 20, named = true }: { login: string; size?: number; named?: boolean }) => {
  const [failed, setFailed] = useState(false);
  const common = { width: size, height: size, borderRadius: "50%", flexShrink: 0, verticalAlign: "middle" } as const;

  if (failed) {
    return (
      <span
        title={named ? login : undefined}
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
      title={named ? login : undefined}
      loading="lazy"
      style={{ ...common, background: theme.color.background.track }}
      onError={() => setFailed(true)}
    />
  );
};
