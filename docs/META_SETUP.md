# Connecting Facebook and Instagram (Meta app setup)

The agent publishes through Meta's official **Graph API** and connects through Meta's own sign-in page. It never
asks for or stores a Facebook password. It needs a small "app" registered on Meta for Developers. That is free and
takes about 20 minutes. Meta changes its dashboard often, so menu names may differ slightly from the ones below.

## Before you start

- The person doing this must be an **admin of the PM Modern Academy Facebook Page** (with full control).
- The Instagram account must be a **Professional account** (Business or Creator) **linked to that Page**.
  In the Instagram app: Settings → Account type and tools → Switch to professional account. Then link it under the Page's
  settings → Linked accounts → Instagram.
- The tunnel address must already work (for example `https://social.modernacademygaya.co.in`). See [DEPLOY_NAS.md](DEPLOY_NAS.md).

## 1. Create the app

1. Go to <https://developers.facebook.com/apps> and log in with the Facebook account that manages the Page.
   The first time, accept the developer terms.
2. **Create app**. Name: `PM Modern Academy Social Agent`. Contact email: the school's.
3. Use case: choose **Manage everything on your Page** (Pages API). If you're asked for an app type, choose **Business**.
4. Business portfolio: choose the school's portfolio, or create one. It can be unverified for this use.
5. Finish. Then open **App settings → Basic** and copy the **App ID** and **App Secret** (click Show).

## 2. Permissions

In the use case's **Customize** screen (or **App Review → Permissions and features**), make sure these are added:

| Permission | Why |
|---|---|
| `pages_show_list` | find the school's Page |
| `pages_read_engagement` | read the Page and post engagement |
| `pages_manage_posts` | publish posts, Reels and Stories on the Page |
| `read_insights` | Page analytics |
| `instagram_basic` | find the linked Instagram account |
| `instagram_content_publish` | publish to Instagram |
| `instagram_manage_insights` | Instagram analytics |
| `business_management` | Pages owned through a business portfolio |

To add Instagram permissions you may also need to add the use case **Manage messaging & content on Instagram**,
or the product **Instagram → API setup with Facebook login**.

**No App Review is needed** for the school's own Page. People who have a role on the app (you, as its creator) can
grant these permissions with standard access. App Review and Business Verification are only needed to manage
other people's Pages.

## 3. Facebook Login redirect

1. Open **Facebook Login** (or **Facebook Login for Business**) → **Settings**.
2. Under **Valid OAuth Redirect URIs**, add exactly:
   ```
   https://social.modernacademygaya.co.in/api/meta/oauth/callback
   ```
   Use your real `PUBLIC_BASE_URL` followed by `/api/meta/oauth/callback`. The dashboard shows the exact address on
   **Facebook Integration → API health → OAuth redirect URI**.
3. Keep **Use Strict Mode for redirect URIs** on, and **Enforce HTTPS** on.

If your app only offers **Facebook Login for Business**: under **Configurations → Create configuration**, choose
**User access token**, select the permissions above, save, and copy the **Configuration ID** into `META_CONFIG_ID`
in `.env`.

## 4. Publish the app (Live mode)

While an app is in Development mode, posts it makes may be visible only to people with a role on the app. Switch it on:

1. **App settings → Basic**: add a **Privacy Policy URL** (the school website's privacy page; one is required),
   an app icon (1024×1024, the school logo) and a category (Education).
2. At the top of the dashboard, switch **App Mode** from Development to **Live** (or use **Publish**).

## 5. Put the keys in `.env`

On the NAS, in the `pmma-social` folder:

```ini
META_MODE=live
META_APP_ID=<App ID>
META_APP_SECRET=<App Secret>
META_CONFIG_ID=<only if you created a configuration in step 3>
META_GRAPH_VERSION=v26.0
```

Run `docker compose up -d`. The App Secret is only stored in `.env` on the NAS. Never put it anywhere else.

## 6. Connect

1. Dashboard → **Facebook Integration** → **Connect with Facebook**.
2. On Meta's page, continue as yourself. When asked, **select the PM Modern Academy Page and its Instagram account**,
   and leave every permission switched on.
3. You return to the dashboard. **Facebook Integration** and **Instagram Integration** both show **Connected**. If a
   line says "Missing permissions", click **Reconnect** and allow the ones listed.

The agent swaps the short sign-in token for a long-lived one. Page tokens obtained this way normally don't expire.
A daily check (06:00 IST) verifies tokens and permissions and emails you before anything expires or if access is
revoked. Posts are then held, not lost, until you reconnect.

## Limits to know

- Instagram caps API-published posts per account per 24 hours. The agent reads the live quota from Meta and shows
  it on **Instagram Integration** ("Publishing quota"). The default schedule posts 2–3 times a day, far below the cap.
- Instagram fetches media from `PUBLIC_BASE_URL`, which must be public HTTPS. **Settings → System health → Public
  media URL** must be green.
- Reels must be vertical MP4 (H.264 video, AAC audio). The built-in Reel maker produces short 9:16 Reels in this format.
- Stories are published to both Facebook and Instagram. Facebook Page stories need the Page to support stories.

## Disconnecting

**Facebook Integration → Disconnect** deletes the stored tokens. To revoke on Meta's side too: Facebook → Settings &
privacy → Settings → Business integrations → remove the app.
