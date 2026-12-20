import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Bell, ChevronRight, LogOut, Search, UserRound } from 'lucide-react';
import { Button } from '@dialer/ui';
import { useAuth } from '../auth/AuthContext';
import { BroadcastBanner } from '../monitor/BroadcastBanner';
import { SoftphoneProvider } from '../softphone/SoftphoneContext';
import { IdleGuard } from './IdleGuard';
import { t } from '../i18n';
import { MODULES, NavLeaf, NavModule,PLATFORM_MODULES, flatScreens, visibleModules, whereAmI } from './navModel';

/** Jump-to-screen command bar (Ctrl/Cmd+K). */
function CommandBar({ items }: { items: { to: string; label: string; icon: ReactNode }[] }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [idx, setIdx] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  const nav = useNavigate();
  const found = useMemo(() => items.filter((i) => i.label.toLowerCase().includes(q.trim().toLowerCase())), [items, q]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); ref.current?.focus(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const go = (to: string) => { nav(to); setQ(''); setOpen(false); ref.current?.blur(); };
  return (
    <div className="cmd" role="search">
      <Search className="ico" size={16} aria-hidden />
      <input ref={ref} type="search" placeholder={t('Jump to a screen…')} aria-label={t('Jump to a screen')} value={q} autoComplete="off"
        onChange={(e) => { setQ(e.target.value); setIdx(0); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(i + 1, found.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)); }
          else if (e.key === 'Enter' && found[idx]) go(found[idx].to);
          else if (e.key === 'Escape') { setOpen(false); ref.current?.blur(); }
        }} />
      <kbd>{t('Ctrl K')}</kbd>
      {open && q.trim() !== '' && (
        <ul className="cmd-list">
          {found.length === 0 ? <li className="hint" style={{ padding: 10 }}>{t('No screen matches.')}</li> : found.map((i, n) => (
            <li key={i.to}><button type="button" className={n === idx ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); go(i.to); }}>{i.icon}{i.label}</button></li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Place = ReturnType<typeof whereAmI>;

/** A module's screens, used by the side bar and the phone menu. A long module has headings, and one is open at a time. */
function ScreenList({ module, at, className, onPick }: { module: NavModule; at: Place; className: string; onPick?: () => void }) {
  // the heading holding the screen being shown starts open
  const [group, setGroup] = useState<string | null>(at.leaf?.group ?? null);
  useEffect(() => { if (at.leaf?.group) setGroup(at.leaf.group); }, [at.leaf?.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const links = (items: NavLeaf[]) => items.map((i) => <li key={i.to}><Link to={i.to} className={at.leaf === i ? 'active' : ''} onClick={onPick}>{i.label}</Link></li>);
  return (
    <ul className={className}>
      {links(module.items.filter((i) => !i.group))}
      {[...new Set(module.items.flatMap((i) => i.group ?? []))].map((g) => (
        <li key={g}>
          <button type="button" className={`rail-grp${at.module === module && at.leaf?.group === g ? ' here' : ''}`} aria-expanded={group === g} onClick={() => setGroup(group === g ? null : g)}>
            {g}<ChevronRight className={`rail-arrow${group === g ? ' open' : ''}`} size={13} aria-hidden />
          </button>
          {group === g && <ul>{links(module.items.filter((i) => i.group === g))}</ul>}
        </li>
      ))}
    </ul>
  );
}

/** The phone menu: the same modules along the bottom. Tapping one with several screens lists them above the bar. */
function Dock({ modules, pathname, search }: { modules: NavModule[]; pathname: string; search: string }) {
  const at = whereAmI(modules, pathname, search);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => setOpen(null), [pathname, search]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  const shown = modules.find((m) => m.id === open);
  return (
    <>
      {shown && (
        <>
          <div className="dock-shade" onClick={() => setOpen(null)} />
          <div className="dock-sheet" role="group" aria-label={shown.label}>
            <b>{shown.label}</b>
            <ScreenList key={shown.id} module={shown} at={at} className="dock-list" onPick={() => setOpen(null)} />
          </div>
        </>
      )}
      <nav className="dock" aria-label={t('Main (mobile)')}>
        {modules.map((m) => {
          const here = at.module?.id === m.id ? 'active' : '';
          if (m.items.length === 1) return <Link key={m.id} to={m.items[0].to} className={here} onClick={() => setOpen(null)}>{m.icon}{m.label}</Link>;
          return <button key={m.id} type="button" className={open === m.id ? 'active' : here} aria-expanded={open === m.id} onClick={() => setOpen(open === m.id ? null : m.id)}>{m.icon}{m.label}</button>;
        })}
      </nav>
    </>
  );
}

/**
 * The side bar: one row per module. A module with one screen is a link; a module with several opens to list its screens.
 * It is icons only until the mouse is over it (or it has keyboard focus). It scrolls by itself, and the page behind it does not move.
 */
function SideBar({ modules, pathname, search }: { modules: NavModule[]; pathname: string; search: string }) {
  const at = whereAmI(modules, pathname, search);
  const [open, setOpen] = useState<string | null>(at.module?.id ?? null);
  useEffect(() => { if (at.module) setOpen(at.module.id); }, [at.module?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Closing to icons hides the screen lists, so the bar gets shorter and the browser moves it back up. Put it back where it was.
  const kept = useRef(0);
  return (
    <nav className="rail" aria-label={t('Main')}
      onScroll={(e) => { if (e.currentTarget.matches(':hover')) kept.current = e.currentTarget.scrollTop; }}
      onMouseEnter={(e) => { e.currentTarget.scrollTop = kept.current; }}>
      {modules.map((m) => {
        if (m.items.length === 1) {
          const only = m.items[0];
          return <NavLink key={m.id} to={only.to} end={only.end} aria-label={m.label}>{m.icon}<span className="lbl" aria-hidden>{m.label}</span></NavLink>;
        }
        const here = at.module?.id === m.id;
        const expanded = open === m.id;
        return (
          <div key={m.id} className={`rail-group${here ? ' here' : ''}`}>
            <button type="button" className="rail-module" aria-expanded={expanded} aria-label={m.label} onClick={() => setOpen(expanded ? null : m.id)}>
              {m.icon}<span className="lbl" aria-hidden>{m.label}</span><ChevronRight className={`rail-arrow lbl${expanded ? ' open' : ''}`} size={14} aria-hidden />
            </button>
            {expanded && <ScreenList module={m} at={at} className="rail-sub" />}
          </div>
        );
      })}
    </nav>
  );
}

export function Shell() {
  const { me, logout, can } = useAuth();
  const platform = !!me?.isPlatformAdmin;
  const loc = useLocation();
  const [menu, setMenu] = useState<'bell' | 'profile' | null>(null);
  const modules = useMemo(() => (platform ? PLATFORM_MODULES : visibleModules(MODULES, can)).map((m) => ({ ...m, label: t(m.label), items: m.items.map((i) => ({ ...i, label: t(i.label), group: i.group && t(i.group) })) })), [platform, can]);
  const screens = useMemo(() => flatScreens(modules), [modules]);
  const name = me?.user.displayName ?? '';
  const product = platform ? 'Platform Console' : me?.branding?.productName ?? 'Project Dialer';
  useEffect(() => setMenu(null), [loc.pathname]);
  // a company that requires two-step login: until it is set up, the only page is My profile
  if (me?.twoStep.setupRequired && loc.pathname !== '/profile') return <Navigate to="/profile" replace />;
  // a password older than the company allows: the only page is My profile, where it is changed
  if (me?.password?.changeRequired && loc.pathname !== '/profile') return <Navigate to="/profile" replace />;
  const layout = (
    <div className="shell">
      <IdleGuard />
      <header className="topnav">
        <div className="avatar" aria-hidden>{(name || product).trim().charAt(0).toUpperCase()}</div>
        <div className="welcome"><b>{t('Welcome')}{name ? `, ${name}` : ''}</b><span>{product}{me && !platform ? ` · ${me.tenant.name}` : ''}</span></div>
        <CommandBar items={screens} />
        <div className="top-actions">
          <button className="icon-btn" aria-label={t('Notifications')} aria-expanded={menu === 'bell'} onClick={() => setMenu(menu === 'bell' ? null : 'bell')}><Bell size={18} /></button>
          <button className="icon-btn" aria-label={t('Account menu')} aria-expanded={menu === 'profile'} onClick={() => setMenu(menu === 'profile' ? null : 'profile')}>{(name || 'U').charAt(0).toUpperCase()}</button>
          {menu === 'bell' && <div className="pop" role="status"><span className="hint">{t('No new notifications.')}</span></div>}
          {menu === 'profile' && (
            <div className="pop">
              <b style={{ padding: '4px 8px', display: 'block' }}>{name}</b>
              <span className="hint">{me?.user.email}</span>
              <Link className="btn secondary" to="/profile"><UserRound size={16} /> {t('View profile')}</Link>
              <Button variant="secondary" onClick={logout}><LogOut size={16} /> {t('Sign out')}</Button>
            </div>
          )}
        </div>
      </header>
      <SideBar modules={modules} pathname={loc.pathname} search={loc.search} />
      <main className="main">
        {!platform && can('calls:make') && <BroadcastBanner />}
        <motion.div key={loc.pathname} className="page" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22, ease: 'easeOut' }}>
          <Outlet />
        </motion.div>
      </main>
      <Dock modules={modules} pathname={loc.pathname} search={loc.search} />
    </div>
  );
  // people who make calls have one softphone running behind every screen
  return !platform && can('calls:make') ? <SoftphoneProvider>{layout}</SoftphoneProvider> : layout;
}
