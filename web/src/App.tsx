import type { ReactNode } from "react";
import { Link, Route, Switch } from "wouter";
import { BookText, ConciergeBell, Inbox as InboxIcon, Monitor, Moon, Settings as SettingsIcon, Sun } from "lucide-react";
import { useApplyColorMode, useColorModeSetting, type ColorMode } from "./colorMode";
import { useConnectionsQuery } from "./api";
import { Avatar } from "./components/Avatar";
import { Inbox } from "./pages/Inbox";
import { Item } from "./pages/Item";
import { Guidelines } from "./pages/Guidelines";
import { Settings } from "./pages/Settings";
import * as style from "./App.css";

const NavLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <Link href={href} className={(active) => (active ? style.activeLink : style.link)}>
    {children}
  </Link>
);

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
    <button className={style.link} style={{ border: "none", background: "none" }} title={`${MODES[current].label} (click for ${next.label.toLowerCase()})`} onClick={() => setMode(next.mode)}>
      {MODES[current].icon}
    </button>
  );
};

const Me = () => {
  const [, , connections] = useConnectionsQuery([{ github: ["login"] }]);
  const login = connections?.github?.login;
  return login ? (
    <Link href="/settings" className={style.link} title={`Connected as @${login}`}>
      <Avatar login={login} size={22} />
    </Link>
  ) : null;
};

const App = () => {
  useApplyColorMode();
  return (
  <main className={style.app}>
    <nav className={style.nav}>
      <Link href="/" className={style.brand}>
        <ConciergeBell size={20} /> Majordome
      </Link>
      <NavLink href="/">
        <InboxIcon size={16} /> Inbox
      </NavLink>
      <NavLink href="/guidelines">
        <BookText size={16} /> Guidelines
      </NavLink>
      <NavLink href="/settings">
        <SettingsIcon size={16} /> Settings
      </NavLink>
      <ColorModeSwitch />
      <Me />
    </nav>
    <Switch>
      <Route path="/" component={Inbox} />
      <Route path="/items/:id">{(params) => <Item id={params.id} />}</Route>
      <Route path="/guidelines" component={Guidelines} />
      <Route path="/settings" component={Settings} />
      <Route>404: No such page!</Route>
    </Switch>
  </main>
  );
};

export default App;
