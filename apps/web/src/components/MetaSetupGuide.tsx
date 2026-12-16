import { useEffect, useState } from "react";
import { CheckCircle2, Circle, ExternalLink } from "lucide-react";
import { Modal } from "./ui";
import { ORG } from "../lib/org";

/**
 * Step-by-step pop-up for an organization that has no Facebook Page / Instagram business account yet.
 * The steps happen on Meta's own sites (we never ask for a Facebook password); each step is ticked off
 * here and remembered on this device.
 */
const STEPS: { key: string; title: string; why: string; how: string[]; link?: { href: string; label: string } }[] = [
  {
    key: "portfolio", title: "Create a business portfolio (Meta Business Suite)",
    why: "It holds your Page and Instagram account under the school's name, so they don't depend on one person's profile.",
    how: ["Open Meta Business Suite with your own Facebook login.", "Choose \"Create a business portfolio\" and enter the school's name, your name and the school's work email.", "Confirm the email Meta sends you."],
    link: { href: "https://business.facebook.com/overview", label: "Open Meta Business Suite" },
  },
  {
    key: "page", title: "Create the school's Facebook Page",
    why: "Posts are published to a Page, not to a personal profile.",
    how: ["Open \"Create a Page\".", "Page name: the school's full name. Category: \"School\" or \"Education\".", "Add the logo as profile picture, a campus photo as cover, phone number, address and WhatsApp number.", "In Business Suite → Settings → Pages, make sure the Page is in your business portfolio."],
    link: { href: "https://www.facebook.com/pages/create", label: "Create a Page" },
  },
  {
    key: "instagram", title: "Make the school's Instagram a professional account",
    why: "Only Instagram professional (Business) accounts can be posted to automatically.",
    how: ["In the Instagram app, sign in to the school's account (or create one).", "Open Settings → \"Account type and tools\" → \"Switch to professional account\".", "Choose \"Business\" and the category \"School\" or \"Education\"."],
    link: { href: "https://help.instagram.com/502981923235522", label: "Instagram's help page" },
  },
  {
    key: "link", title: "Link Instagram to the Facebook Page",
    why: "Instagram is published through the Page it is linked to.",
    how: ["On Facebook, switch to the Page, then open Settings → \"Linked accounts\" → Instagram → \"Connect account\" and sign in to Instagram there.", "Or in Meta Business Suite: Settings → Accounts → Instagram accounts → Add.", "When asked, allow access to Instagram messages if you want, but it isn't required."],
    link: { href: "https://business.facebook.com/settings/instagram-account-v2s", label: "Instagram accounts in Business Suite" },
  },
  {
    key: "connect", title: "Connect the Page to this agent",
    why: "Gives this agent permission to post for the Page and its linked Instagram. You can remove it any time in Facebook settings.",
    how: ["Click \"Connect with Facebook\" below.", "In Meta's window, choose your business portfolio, then tick ONLY the school's Page and its Instagram account.", "Keep every permission switched on and press Save."],
  },
];

const storeKey = () => `metaGuide:${ORG ?? "admin"}`;

export function MetaSetupGuide({ open, onClose, onConnect, canConnect }: { open: boolean; onClose: () => void; onConnect: () => void; canConnect: boolean }) {
  const [done, setDone] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem(storeKey()) ?? "{}"); } catch { return {}; } });
  const [i, setI] = useState(() => Math.max(0, STEPS.findIndex((s) => !done[s.key])));
  useEffect(() => { localStorage.setItem(storeKey(), JSON.stringify(done)); }, [done]);
  const s = STEPS[i];
  const last = i === STEPS.length - 1;
  return (
    <Modal open={open} onClose={onClose} wide title={`Set up Facebook and Instagram · step ${i + 1} of ${STEPS.length}`}
      footer={<>
        <button className="btn-secondary" disabled={i === 0} onClick={() => setI(i - 1)}>Back</button>
        {!last && <button className="btn-secondary" onClick={() => { setDone({ ...done, [s.key]: true }); setI(i + 1); }}>{done[s.key] ? "Next" : "I've done this · Next"}</button>}
        {last && <button className="btn-primary" disabled={!canConnect} onClick={() => { setDone({ ...done, connect: true }); onConnect(); }}>Connect with Facebook</button>}
      </>}>
      <ol className="mb-4 flex flex-wrap gap-2 text-xs">
        {STEPS.map((x, n) => (
          <li key={x.key}><button className={`inline-flex items-center gap-1 rounded-full px-2 py-1 ${n === i ? "bg-navy-100 font-medium text-navy-900" : "bg-slate-100 text-slate-600"}`} onClick={() => setI(n)}>
            {done[x.key] ? <CheckCircle2 className="size-3.5 text-emerald-600" /> : <Circle className="size-3.5" />}{n + 1}. {x.title.split(" (")[0]}
          </button></li>
        ))}
      </ol>
      <h3 className="mb-1 font-semibold">{s.title}</h3>
      <p className="mb-3 text-sm text-slate-600">{s.why}</p>
      <ol className="mb-3 list-decimal space-y-1 pl-5 text-sm">{s.how.map((h) => <li key={h}>{h}</li>)}</ol>
      {s.link && <a className="btn-secondary inline-flex" href={s.link.href} target="_blank" rel="noreferrer"><ExternalLink className="size-4" /> {s.link.label}</a>}
      <p className="mt-4 text-xs text-slate-500">Already done some of this? Skip to any step above. Meta's screens change from time to time; the names may differ slightly.</p>
    </Modal>
  );
}
