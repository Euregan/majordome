import type { ReactNode } from "react";
import { Link, Route, Switch, useLocation, useRoute } from "wouter";
import {
  BookText,
  ConciergeBell,
  Inbox as InboxIcon,
  Monitor,
  Moon,
  Settings as SettingsIcon,
  Sun,
} from "lucide-react";
import {
  useApplyColorMode,
  useColorModeSetting,
  type ColorMode,
} from "./colorMode";
import {
  useConnectionsQuery,
  useGuidelineProposalsSubscription,
  useWorkItemsSubscription,
} from "./api";
import { Avatar } from "./components/Avatar";
import { Inbox } from "./pages/Inbox";
import { Guidelines } from "./pages/Guidelines";
import { Settings } from "./pages/Settings";
import { SECTIONS, inSection, useSectionJump } from "./pages/inboxSections";
import * as style from "./App.css";

const NavLink = ({
  href,
  icon,
  label,
  active,
  pending = 0,
}: {
  href: string;
  icon: ReactNode;
  label: string;
  active: boolean;
  pending?: number;
}) => (
  <Link
    href={href}
    className={active ? style.activeLink : style.link}
    aria-label={pending > 0 ? `${label}, ${pending} to review` : label}
  >
    {icon}
    <span className={style.linkLabel}>{label}</span>
    {pending > 0 && <span className={style.pending}>{pending}</span>}
  </Link>
);

const GuidelinesLink = ({ active }: { active: boolean }) => {
  const [, , proposals] = useGuidelineProposalsSubscription(["id"]);
  return (
    <NavLink
      href="/guidelines"
      icon={<BookText size={16} />}
      label="Guidelines"
      active={active}
      pending={proposals?.length}
    />
  );
};

const InboxSummary = ({ onInbox }: { onInbox: boolean }) => {
  const [, navigate] = useLocation();
  const jumpTo = useSectionJump((s) => s.jumpTo);
  const [, , items] = useWorkItemsSubscription([
    "kind",
    "status",
    "reviewDecision",
    "canMerge",
    "needsReviewer",
    "ciRunning",
  ]);
  return (
    <div className={style.summary}>
      {SECTIONS.map((section) => {
        const count = (items ?? []).filter((item) =>
          inSection(section, item),
        ).length;
        return (
          count > 0 && (
            <button
              key={section.id}
              className={style.summaryButton}
              title={`${section.title}: ${count}`}
              aria-label={`${section.title}: ${count}`}
              onClick={() => {
                jumpTo(section.id);
                if (!onInbox) navigate("/");
              }}
            >
              <section.icon size={14} />
              {count}
            </button>
          )
        );
      })}
    </div>
  );
};

const MODES: Array<{ mode: ColorMode; label: string; icon: ReactNode }> = [
  { mode: "system", label: "Match the system", icon: <Monitor size={16} /> },
  { mode: "light", label: "Light", icon: <Sun size={16} /> },
  { mode: "dark", label: "Dark", icon: <Moon size={16} /> },
];

const ColorModeSwitch = () => {
  const { mode, setMode } = useColorModeSetting();
  const current = MODES.findIndex((m) => m.mode === mode);
  const next = MODES[(current + 1) % MODES.length];
  return (
    <button
      className={style.link}
      style={{ border: "none", background: "none" }}
      title={`${MODES[current].label} (click for ${next.label.toLowerCase()})`}
      onClick={() => setMode(next.mode)}
    >
      {MODES[current].icon}
    </button>
  );
};

const Me = () => {
  const [, , connections] = useConnectionsQuery([{ github: ["login"] }]);
  const login = connections?.github?.login;
  return login ? (
    <Link
      href="/settings"
      className={style.link}
      title={`Connected as @${login}`}
    >
      <Avatar login={login} size={22} />
    </Link>
  ) : null;
};

const App = () => {
  useApplyColorMode();
  const [home] = useRoute("/");
  const [, item] = useRoute("/items/:id");
  const [guidelines] = useRoute("/guidelines");
  const [settings] = useRoute("/settings");
  return (
    <main className={style.app}>
      <nav className={style.nav}>
        <Link href="/" className={style.brand}>
          <ConciergeBell size={20} /> Majordome
        </Link>
        <InboxSummary onInbox={home || item !== null} />
        <NavLink
          href="/"
          icon={<InboxIcon size={16} />}
          label="Inbox"
          active={home || item !== null}
        />
        <GuidelinesLink active={guidelines} />
        <NavLink
          href="/settings"
          icon={<SettingsIcon size={16} />}
          label="Settings"
          active={settings}
        />
        <ColorModeSwitch />
        <Me />
      </nav>
      <div className={style.content}>
        {/* One inbox for the list and the item open beside it, so moving between items keeps the list's subscription */}
        {home || item ? (
          <Inbox selected={item?.id} />
        ) : (
          <div className={style.column}>
            <Switch>
              <Route path="/guidelines" component={Guidelines} />
              <Route path="/settings" component={Settings} />
              <Route>404: No such page!</Route>
            </Switch>
          </div>
        )}
      </div>
    </main>
  );
};

export default App;
