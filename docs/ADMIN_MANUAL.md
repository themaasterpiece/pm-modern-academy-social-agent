# Admin manual

Sign in at the dashboard address. All times are **IST**.

## Roles

| Role | Can |
|---|---|
| Owner | everything, including managing other owners |
| Admin | everything except changing owners |
| Editor | create and edit content, upload media, edit competitor notes, **STOP ALL PUBLISHING** |
| Viewer | look only |

Only Owners and Admins can approve, publish, resume publishing, change settings or connect Facebook/Instagram.
Manage people in **User Management**.

## Daily routine (Approval mode)

1. **Dashboard**: today's posts, alerts, connection status.
2. **Approval Queue**: every post the AI prepared. Open one to see the Instagram and Facebook preview, then
   **Approve & schedule**, edit, reschedule, regenerate with a direction ("warmer tone, mention the library"), or reject.
   Posts blocked by the safety policy can't be approved until they're fixed. The reason is shown in red.
3. **Publishing Logs**: what went out, and the **Failed queue** with retry buttons.

The AI prepares posts 48 hours ahead, so a quick look once a day is enough.

## Sections

| Section | What it's for |
|---|---|
| Dashboard | today, the next 7 days, approvals waiting, failures, connections, AI spend |
| Approval Queue | approve or bulk-approve posts that passed safety |
| Content Calendar | day/week/month. Drag a post to another day (time kept). **Plan ahead** fills the next two weeks. **New post** |
| AI Content Studio | write captions, design with templates, AI images, Reels, voiceovers |
| Competitor Research | 15 Gaya CBSE schools with sources. "Not publicly available" means we found no reliable public data. Add notes and observations |
| Brand Kit | colours, fonts, logo, voice, words to always/never use; **School profile**; **Approved facts** (the only results/achievements the AI may mention) |
| Media Library | real school photos, licensed stock and AI images, kept apart. Photos with recognisable students are locked until consent is recorded |
| Facebook / Instagram Integration | connect, check, reconnect, permissions, API health |
| Analytics | reach, engagement, saves/shares, Reel watch time, best and worst posts, by category, format and time |
| Admissions Campaigns | build campaigns from **approved** dates, fees and seats. Enquiries. Festival and event campaigns |
| Automation Rules | posting time slots (default 07:30, 13:30, 19:00) and background tasks (with **Run now**) |
| Notifications | inbox, and email/WhatsApp delivery channels per event |
| Publishing Logs | every job and attempt, failed queue, audit log |
| Settings | mode, content mix, languages, scheduling, enquiry webhook; AI providers and costs; system health |
| User Management | add people, roles, deactivate, reset passwords |

## Operating modes

- **Approval mode** (default): nothing is published without a person's approval.
- **Autonomous mode**: posts that pass the safety policy are scheduled and published automatically. Flagged posts
  still wait for approval. Use it only once you trust the output.

## STOP ALL PUBLISHING

The red button at the top right. It immediately holds every scheduled post and retry, and records who did it and why.
Content generation continues so the calendar stays filled. **Resume publishing** (Owner/Admin) releases held posts.
Posts whose time passed while stopped follow the late-post rule (by default, up to 3 hours late, otherwise Missed).

## Facts the AI may use

The AI never invents results, fees, dates, seats, scholarships or achievements.

- **Brand Kit → Approved facts**: add each true statement (for example, "Class X 2026: 100% pass") with a source and,
  optionally, an expiry date. Only these can be mentioned.
- **Admissions Campaigns**: dates, fees and seats must be entered and **approved** before admission posts mention
  them. Editing a campaign resets its approval.

## Photos of children

Upload real photos in **Media Library → Upload** as "Real photo taken at PM Modern Academy". If students can be
recognised, switch that on and record the consent reference (for example, the consent register page). Without
documented consent the photo can't be used in any post. AI images are always labelled AI and can't be relabelled
as real photos.

## Content mix and learning

**Settings → Mode & strategy → Content mix** sets the share of each category (default: education/parenting 25%,
school life 20%, trust 20%, admissions 20%, engagement/local/seasonal 15%). Admissions content is boosted in the
admission months. With **Let the weekly review adjust it** on, every Monday the agent shifts the mix by at most
±20% toward what performed best. It always keeps every category, and history is never deleted.

## Enquiries from the website

**Settings → Mode & strategy → Enquiry webhook → Create token**. The website form POSTs to
`/api/public/enquiry` with the header `x-webhook-token`. Only the last 4 digits of a phone number are stored.
