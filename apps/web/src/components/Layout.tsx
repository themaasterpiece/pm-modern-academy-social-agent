import { ORG } from "../lib/org";
import { OrgLogo, useOrgName } from "./OrgMark";
import { useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router";
import {
  LayoutDashboard, CalendarDays, Sparkles, Search, Palette, Images, BarChart3, GraduationCap,
  Workflow, Bell, ScrollText, Settings, Users, CheckSquare, OctagonX, PlayCircle, LogOut, Menu, Bot, Hand, Building2,
  Crown, ChevronDown, Clapperboard, ListVideo, Coins, SlidersHorizontal, Lock, ShieldCheck,
} from "lucide-react";
import { Facebook, Instagram } from "./BrandIcons";
import { useAuth } from "../lib/auth";
import { useAction, useApi } from "../lib/hooks";
import { api } from "../lib/api";
import { Modal, Field } from "./ui";

const NAV = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/approvals", label: "Approval Queue", icon: CheckSquare, badge: "approvals" },
  { to: "/calendar", label: "Content Calendar", icon: CalendarDays },
  { to: "/studio", label: "AI Content Studio", icon: Sparkles },
  { to: "/competitors", label: "Competitor Research", icon: Search },
  { to: "/brand", label: "Brand Kit", icon: Palette },
  { to: "/media-library", label: "Media Library", icon: Images },
  { to: "/integrations/facebook", label: "Facebook Integration", icon: Facebook },
  { to: "/integrations/instagram", label: "Instagram Integration", icon: Instagram },
  { to: "/analytics", label: "Analytics", icon: BarChart3 },
  { to: "/admissions", label: "Admissions Campaigns", icon: GraduationCap },
  { to: "/automation", label: "Automation Rules", icon: Workflow },
  { to: "/notifications", label: "Notifications", icon: Bell, badge: "notifications" },
  { to: "/publishing", label: "Publishing Logs", icon: ScrollText },
  { to: "/settings", label: "Settings", icon: Settings },
  { to: "/users", label: "User Management", icon: Users },
] as const;

/** One entry per address, whatever happens to NAV later (the menu once showed items twice). */
export function uniqueNav<T extends { to: string }>(items: readonly T[]): T[] {
  return items.filter((n, i) => items.findIndex((x) => x.to === n.to) === i);
}

const PRO_NAV = [
  { to: "/pro", label: "Create", icon: Clapperboard, end: true },
  { to: "/pro/plan", label: "Monthly plan", icon: CalendarDays },
  { to: "/pro/jobs", label: "Jobs & renders", icon: ListVideo },
  { to: "/pro/providers", label: "Pro providers & costs", icon: Coins },
  { to: "/pro/settings", label: "Pro settings", icon: SlidersHorizontal },
  { to: "/pro/access", label: "Subscription & access", icon: ShieldCheck, perm: "users:manage" },
] as const;

const navClass = ({ isActive }: { isActive: boolean }) => `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm ${isActive ? "bg-white/10 font-medium text-white" : "text-slate-300 hover:bg-white/5 hover:text-white"}`;

/** "★ Pro Studio" group: a submenu that opens on click. Locked (but visible, with the price) on the Basic plan. */
function ProNav({ onNavigate }: { onNavigate: () => void }) {
  const pro = useApi<any>("/api/pro/status");
  const { me, can } = useAuth();
  const here = typeof window !== "undefined" && /\/pro(\/|$)/.test(window.location.pathname);
  const [open, setOpen] = useState(here);
  const unlocked = pro.data?.active || me?.user.isSuperAdmin;
  return (
    <div className="my-1 rounded-lg border border-amber-400/20 bg-amber-400/5">
      <button type="button" aria-expanded={open} data-testid="pro-menu" onClick={() => setOpen(!open)} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-amber-200 hover:bg-white/5">
        <Crown className="size-4 shrink-0 text-amber-300" />
        <span className="flex-1 text-left font-medium">Pro Studio</span>
        {!unlocked && <Lock className="size-3.5 text-amber-300/70" />}
        <ChevronDown className={`size-4 transition ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="space-y-0.5 pb-1 pl-3" role="group" aria-label="Pro Studio">
          {PRO_NAV.filter((n) => !("perm" in n) || can(n.perm)).map((n) => (
            <NavLink key={n.to} to={n.to} end={"end" in n} onClick={onNavigate} className={navClass}>
              <n.icon className="size-4 shrink-0" /><span className="flex-1">{n.label}</span>
            </NavLink>
          ))}
        </div>
      )}
    </div>
  );
}

export function Layout() {
  const { me, logout, can } = useAuth();
  const orgName = useOrgName();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const status = useApi<any>("/api/publishing/status", { refreshMs: 20_000 });
  const dash = useApi<any>("/api/dashboard", { refreshMs: 60_000 });
  const [stopOpen, setStopOpen] = useState(false);
  const [reason, setReason] = useState("");
  const { busy, run } = useAction();
  const stopped = status.data?.publishingStopped;
  const counts = { approvals: dash.data?.counts?.pendingApproval ?? 0, notifications: dash.data?.counts?.unreadNotifications ?? 0 } as Record<string, number>;

  const doStop = () => run(async () => { await api.post("/api/publishing/stop", { reason: reason || undefined }); setStopOpen(false); setReason(""); status.reload(); dash.reload(); }, "All publishing stopped");
  const doResume = () => run(async () => { await api.post("/api/publishing/resume"); status.reload(); dash.reload(); }, "Publishing resumed");

  return (
    <div className="flex h-full">
      <aside className={`fixed inset-y-0 left-0 z-40 w-64 shrink-0 transform bg-navy-900 text-slate-200 transition lg:static lg:translate-x-0 ${open ? "translate-x-0" : "-translate-x-full"}`}>
        <div className="flex h-16 items-center gap-2.5 border-b border-white/10 px-4">
          <OrgLogo className="size-8 bg-white/90 p-0.5" />
          <div className="min-w-0 leading-tight">
            <div className="truncate text-sm font-semibold text-white" title={orgName}>{orgName}</div>
            <div className="text-[11px] text-slate-400">Social media agent</div>
          </div>
        </div>
        {(me?.user.isSuperAdmin || (me?.orgs?.length ?? 0) > 1) && (
          <div className="space-y-1 border-b border-white/10 p-2">
            {(me?.orgs?.length ?? 0) > 1 && (
              <select aria-label="Switch organization" className="w-full rounded-md border-0 bg-white/10 px-2 py-1.5 text-xs text-white" value={ORG ?? ""} onChange={(e) => { window.location.href = `/${e.target.value}/`; }}>
                {me!.orgs!.map((o) => <option key={o.slug} value={o.slug} className="text-slate-900">{o.name}</option>)}
              </select>
            )}
            {me?.user.isSuperAdmin && <a href="/admin/" className="flex items-center gap-2 rounded-md px-2 py-1.5 text-xs text-saffron-400 hover:bg-white/5"><Building2 className="size-3.5" /> Organizations (platform admin)</a>}
          </div>
        )}
        <nav className="h-[calc(100%-4rem)] overflow-y-auto p-2 pb-24" aria-label="Main">
          {uniqueNav(NAV).map((n) => (
            <div key={n.to}>
              <NavLink to={n.to} end={"end" in n} onClick={() => setOpen(false)} className={navClass}>
                <n.icon className="size-4 shrink-0" />
                <span className="flex-1">{n.label}</span>
                {"badge" in n && counts[n.badge] > 0 && <span className="rounded-full bg-saffron-500 px-1.5 text-[11px] font-semibold text-navy-900">{counts[n.badge]}</span>}
              </NavLink>
              {n.to === "/studio" && <ProNav onNavigate={() => setOpen(false)} />}
            </div>
          ))}
        </nav>
      </aside>
      {open && <div className="fixed inset-0 z-30 bg-black/30 lg:hidden" onClick={() => setOpen(false)} />}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-slate-200 bg-white/95 px-4 backdrop-blur">
          <button className="btn-ghost p-2 lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu"><Menu className="size-5" /></button>
          <div className="hidden items-center gap-2 text-sm sm:flex">
            {status.data?.operatingMode === "autonomous"
              ? <span className="inline-flex items-center gap-1.5 rounded-full bg-violet-100 px-2.5 py-1 font-medium text-violet-800"><Bot className="size-4" /> Autonomous mode</span>
              : <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-100 px-2.5 py-1 font-medium text-sky-800"><Hand className="size-4" /> Approval mode</span>}
            {stopped && <span className="rounded-full bg-red-100 px-2.5 py-1 font-semibold text-red-800" data-testid="stopped-banner">Publishing stopped</span>}
          </div>
          <div className="ml-auto flex items-center gap-2">
            {stopped
              ? can("settings:edit") && <button className="btn bg-emerald-600 text-white hover:bg-emerald-700" disabled={busy} onClick={doResume}><PlayCircle className="size-4" /> Resume publishing</button>
              : can("publishing:stop") && <button className="btn-danger" onClick={() => setStopOpen(true)} data-testid="stop-all"><OctagonX className="size-4" /> STOP ALL PUBLISHING</button>}
            <div className="hidden text-right text-xs leading-tight md:block">
              <div className="font-medium text-slate-800">{me?.user.name}</div>
              <div className="text-slate-500">{me?.user.role.toLowerCase()}</div>
            </div>
            <button className="btn-ghost p-2" title="Sign out" aria-label="Sign out" onClick={async () => { await logout(); nav("/login"); }}><LogOut className="size-4" /></button>
          </div>
        </header>
        {stopped && (
          <div className="border-b border-red-200 bg-red-50 px-4 py-2 text-sm text-red-900">
            <strong>All publishing is stopped.</strong> {status.data?.publishingStoppedReason ? `Reason: ${status.data.publishingStoppedReason.replace(/[.\s]+$/, "")}. ` : ""}Nothing will be posted to Facebook or Instagram until publishing is resumed. Content generation continues.
          </div>
        )}
        {me?.org?.expired ? (
          <div className="border-b border-red-200 bg-red-50 px-4 py-2 text-sm text-red-900" data-testid="expired-banner">
            <strong>This account expired on {fmtDay(me.org.expiresAt)}.</strong> It is read-only{me.user.isSuperAdmin ? " for its team (you can still edit as platform owner)" : ""}: nothing can be changed and nothing is posted. Contact the platform administrator to renew.
          </div>
        ) : me?.org?.expiresAt && (me.org.daysLeft ?? 99) <= 30 && (
          <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900" data-testid="expiry-banner">
            <strong>This account expires {me.org.daysLeft === 0 ? "today" : me.org.daysLeft === 1 ? "tomorrow" : `in ${me.org.daysLeft} days`} ({fmtDay(me.org.expiresAt)}).</strong> After that it becomes read-only and nothing is posted. Contact the platform administrator to renew.
          </div>
        )}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6"><Outlet /></main>
      </div>

      <Modal open={stopOpen} onClose={() => setStopOpen(false)} title="Stop all publishing?"
        footer={<><button className="btn-secondary" onClick={() => setStopOpen(false)}>Cancel</button><button className="btn-danger" disabled={busy} onClick={doStop} data-testid="confirm-stop"><OctagonX className="size-4" /> Stop everything now</button></>}>
        <p className="mb-3 text-sm text-slate-600">Every scheduled post and retry is put on hold immediately. A post that is already being uploaded to Meta at this second cannot be recalled. You can resume at any time.</p>
        <Field label="Reason (optional, recorded in the audit log)">
          <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Checking a post with wrong information" />
        </Field>
      </Modal>
    </div>
  );
}

/** "2027-03-31" → "31 Mar 2027". */
function fmtDay(d?: string | null) {
  if (!d) return "";
  const [y, m, day] = d.split("-").map(Number);
  return `${day} ${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][m - 1]} ${y}`;
}
