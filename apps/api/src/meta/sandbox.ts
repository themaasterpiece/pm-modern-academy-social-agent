import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { randomToken } from "../lib/crypto.js";
import { env } from "../config/env.js";

/**
 * Built-in fake Meta Graph API used when META_MODE=sandbox (development, tests, demos).
 * It implements the subset of endpoints the app uses with realistic shapes, container
 * processing states and injectable failures — so nothing ever touches the school's real pages.
 */
interface SandboxState {
  posts: { id: string; platform: "FACEBOOK" | "INSTAGRAM"; kind: string; caption?: string; media: string[]; at: string }[];
  containers: Map<string, { status: string; polls: number; params: Record<string, string>; published?: string }>;
  failures: { path: string; count: number; error: { code: number; message: string; subcode?: number; status: number } }[];
  tokenValid: boolean;
  tokenExpiresAt: number; // unix s, 0 = never
  scopes: string[];
  verifyMediaUrls: boolean;
  calls: { method: string; path: string; at: string }[];
}

export const sandbox: SandboxState = {
  posts: [],
  containers: new Map(),
  failures: [],
  tokenValid: true,
  tokenExpiresAt: 0,
  scopes: ["pages_show_list", "pages_read_engagement", "pages_manage_posts", "read_insights", "instagram_basic", "instagram_content_publish", "instagram_manage_insights", "business_management"],
  verifyMediaUrls: true,
  calls: [],
};

export function resetSandbox() {
  sandbox.posts = [];
  sandbox.containers.clear();
  sandbox.failures = [];
  sandbox.tokenValid = true;
  sandbox.tokenExpiresAt = 0;
  sandbox.calls = [];
}

const PAGE_ID = "100000000000001";
const IG_ID = "17841400000000001";

function params(req: FastifyRequest): Record<string, string> {
  return { ...(req.query as Record<string, string>), ...((req.body as Record<string, string>) ?? {}) };
}

function fail(reply: FastifyReply, status: number, code: number, message: string, subcode?: number) {
  return reply.code(status).send({ error: { message, type: "OAuthException", code, error_subcode: subcode, fbtrace_id: randomToken(8) } });
}

function injected(path: string, reply: FastifyReply): boolean {
  const f = sandbox.failures.find((x) => path.includes(x.path) && x.count > 0);
  if (!f) return false;
  f.count--;
  fail(reply, f.error.status, f.error.code, f.error.message, f.error.subcode);
  return true;
}

function requireToken(p: Record<string, string>, reply: FastifyReply, req: FastifyRequest): boolean {
  const tok = p.access_token ?? (req.headers.authorization ?? "").replace(/^OAuth /, "");
  if (!tok) {
    fail(reply, 400, 104, "An access token is required to request this resource.");
    return false;
  }
  if (!sandbox.tokenValid) {
    fail(reply, 400, 190, "Error validating access token: Session has expired.", 463);
    return false;
  }
  return true;
}

async function verifyUrl(url: string | undefined): Promise<boolean> {
  if (!url || !sandbox.verifyMediaUrls) return true;
  // The sandbox runs inside the API, which may not be able to reach its own public
  // (tunnel) address — fetch our own media through the local port instead. Whether the
  // public address really works is reported separately in System health.
  const base = env.PUBLIC_BASE_URL.replace(/\/$/, "");
  const target = url.startsWith(base + "/") ? `http://127.0.0.1:${env.PORT}${url.slice(base.length)}` : url;
  try {
    const res = await fetch(target, { method: "GET" });
    return res.ok;
  } catch {
    return false;
  }
}

export async function sandboxRoutes(app: FastifyInstance) {
  // The Graph API takes form-encoded POST bodies; Fastify only parses JSON by default.
  app.addContentTypeParser("application/octet-stream", { parseAs: "buffer", bodyLimit: 1024 * 1024 * 1024 }, (_req, body, done) => done(null, body));
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(body as string)));
  });
  app.addHook("onRequest", async (req) => {
    sandbox.calls.push({ method: req.method, path: req.url.split("?")[0], at: new Date().toISOString() });
    if (sandbox.calls.length > 500) sandbox.calls.shift();
  });

  // OAuth dialog: auto-approves and redirects back (simulates the Facebook consent screen).
  app.get("/dialog/oauth", async (req, reply) => {
    const q = req.query as Record<string, string>;
    const url = new URL(q.redirect_uri);
    url.searchParams.set("code", `sandbox-code-${randomToken(6)}`);
    url.searchParams.set("state", q.state);
    return reply.type("text/html").send(`<!doctype html><html><body style="font-family:sans-serif;padding:40px">
      <h2>Sandbox Facebook Login</h2><p>This simulates Meta's consent screen. No real account is used.</p>
      <p>Requested permissions: <code>${(q.scope ?? "").replace(/</g, "")}</code></p>
      <a id="approve" href="${url.toString().replace(/"/g, "")}" style="padding:10px 20px;background:#1877F2;color:#fff;border-radius:6px;text-decoration:none">Continue as Sandbox Admin</a></body></html>`);
  });

  app.register(async (g) => {
    g.get("/:ver/oauth/access_token", async (req, reply) => {
      const p = params(req);
      if (p.grant_type === "fb_exchange_token") return { access_token: `sandbox-long-${randomToken(10)}`, token_type: "bearer", expires_in: 60 * 86400 };
      if (!p.code) return fail(reply, 400, 100, "Missing code");
      return { access_token: `sandbox-short-${randomToken(10)}`, token_type: "bearer", expires_in: 3600 };
    });
    g.get("/:ver/debug_token", async () => ({
      data: {
        app_id: "sandbox-app", type: "PAGE", is_valid: sandbox.tokenValid, scopes: sandbox.scopes, user_id: "sandbox-user",
        expires_at: sandbox.tokenExpiresAt, data_access_expires_at: Math.floor(Date.now() / 1000) + 90 * 86400,
        ...(sandbox.tokenValid ? {} : { error: { message: "Session has expired", code: 190 } }),
      },
    }));
    g.get("/:ver/me", async (req, reply) => (requireToken(params(req), reply, req) ? { id: "sandbox-user", name: "Sandbox Admin" } : undefined));
    g.get("/:ver/me/accounts", async (req, reply) => {
      if (!requireToken(params(req), reply, req)) return;
      return {
        data: [{
          id: PAGE_ID, name: "PM Modern Academy (Sandbox)", access_token: `sandbox-page-${randomToken(10)}`,
          picture: { data: { url: "data:image/svg+xml;utf8,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 40 40%22%3E%3Crect width=%2240%22 height=%2240%22 rx=%228%22 fill=%22%230B3D91%22/%3E%3Ctext x=%2220%22 y=%2226%22 font-size=%2214%22 text-anchor=%22middle%22 fill=%22white%22 font-family=%22sans-serif%22%3EPM%3C/text%3E%3C/svg%3E" } }, followers_count: 1250,
          instagram_business_account: { id: IG_ID, username: "pmmodernacademy_sandbox", name: "PM Modern Academy", followers_count: 980 },
        }],
      };
    });

    // Facebook Page publishing
    g.post("/:ver/:pageId/photos", async (req, reply) => {
      const p = params(req);
      if (!requireToken(p, reply, req) || injected("/photos", reply)) return;
      if (!(await verifyUrl(p.url))) return fail(reply, 400, 324, "Missing or invalid image file (URL not reachable)");
      const id = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
      if (p.published === "false") return { id };
      const postId = `${PAGE_ID}_${id}`;
      sandbox.posts.push({ id: postId, platform: "FACEBOOK", kind: "photo", caption: p.message, media: [p.url], at: new Date().toISOString() });
      return { id, post_id: postId };
    });
    g.post("/:ver/:pageId/feed", async (req, reply) => {
      const p = params(req);
      if (!requireToken(p, reply, req) || injected("/feed", reply)) return;
      const media = Object.keys(p).filter((k) => k.startsWith("attached_media")).map((k) => JSON.parse(p[k]).media_fbid);
      const postId = `${PAGE_ID}_${Date.now()}`;
      sandbox.posts.push({ id: postId, platform: "FACEBOOK", kind: media.length ? "multi_photo" : "status", caption: p.message, media, at: new Date().toISOString() });
      return { id: postId };
    });
    g.post("/:ver/:pageId/video_reels", async (req, reply) => {
      const p = params(req);
      if (!requireToken(p, reply, req) || injected("/video_reels", reply)) return;
      if (p.upload_phase === "start") {
        const vid = `vid${Date.now()}`;
        sandbox.containers.set(vid, { status: "UPLOAD_PENDING", polls: 0, params: p });
        return { video_id: vid, upload_url: `https://rupload.facebook.com/video-upload/v26.0/${vid}` };
      }
      const c = sandbox.containers.get(p.video_id);
      if (!c || c.status !== "UPLOADED") return fail(reply, 400, 100, "Video has not been uploaded");
      const postId = `${PAGE_ID}_${p.video_id}`;
      if (!c.published) {
        c.published = postId;
        sandbox.posts.push({ id: postId, platform: "FACEBOOK", kind: "reel", caption: p.description, media: [c.params.file_url], at: new Date().toISOString() });
      }
      return { success: true, post_id: postId };
    });
    g.post("/:ver/:pageId/photo_stories", async (req, reply) => {
      const p = params(req);
      if (!requireToken(p, reply, req) || injected("/photo_stories", reply)) return;
      const postId = `${PAGE_ID}_story${Date.now()}`;
      sandbox.posts.push({ id: postId, platform: "FACEBOOK", kind: "story", media: [p.photo_id], at: new Date().toISOString() });
      return { success: true, post_id: postId };
    });

    // Instagram content publishing
    g.post("/:ver/:igId/media", async (req, reply) => {
      const p = params(req);
      if (!requireToken(p, reply, req) || injected("/media", reply)) return;
      const url = p.image_url ?? p.video_url;
      if (!p.children && !(await verifyUrl(url))) return fail(reply, 400, 9004, "Media download has failed: the media URI doesn't meet our requirements", 2207052);
      const id = `${Date.now()}${Math.floor(Math.random() * 10000)}`;
      sandbox.containers.set(id, { status: p.video_url ? "IN_PROGRESS" : "FINISHED", polls: 0, params: p });
      return { id };
    });
    g.post("/:ver/:igId/media_publish", async (req, reply) => {
      const p = params(req);
      if (!requireToken(p, reply, req) || injected("/media_publish", reply)) return;
      const c = sandbox.containers.get(p.creation_id);
      if (!c) return fail(reply, 400, 100, "Invalid creation_id");
      if (c.status === "PUBLISHED") return fail(reply, 400, 9007, "The media has already been published", 2207008);
      if (c.status !== "FINISHED") return fail(reply, 400, 9007, "Media ID is not available", 2207027);
      const mediaId = `ig${Date.now()}`;
      c.status = "PUBLISHED";
      c.published = mediaId;
      const children = c.params.children?.split(",") ?? [];
      sandbox.posts.push({ id: mediaId, platform: "INSTAGRAM", kind: (c.params.media_type ?? "IMAGE").toLowerCase(), caption: c.params.caption, media: children.length ? children : [c.params.image_url ?? c.params.video_url], at: new Date().toISOString() });
      return { id: mediaId };
    });
    g.post("/:ver/:objectId/comments", async (req, reply) => {
      const p = params(req);
      if (!requireToken(p, reply, req)) return;
      const { objectId } = req.params as { objectId: string };
      (sandbox as unknown as { comments: { on: string; message: string }[] }).comments ??= [];
      (sandbox as unknown as { comments: { on: string; message: string }[] }).comments.push({ on: objectId, message: p.message });
      return { id: `${objectId}_c${Date.now()}` };
    });
    g.get("/:ver/:igId/content_publishing_limit", async () => ({ data: [{ quota_usage: sandbox.posts.filter((x) => x.platform === "INSTAGRAM").length, config: { quota_total: 100, quota_duration: 86400 } }] }));
    g.get("/:ver/:igId/media", async () => ({ data: sandbox.posts.filter((x) => x.platform === "INSTAGRAM").slice(-10).reverse().map((x) => ({ id: x.id, caption: x.caption, timestamp: x.at })) }));
    g.get("/:ver/:id/insights", async (req) => {
      const { id } = req.params as { id: string };
      const seed = [...id].reduce((a, ch) => a + ch.charCodeAt(0), 0);
      const metrics = ((req.query as Record<string, string>).metric ?? "").split(",").filter(Boolean);
      return { data: metrics.map((name, i) => ({ name, period: "lifetime", values: [{ value: 20 + ((seed * (i + 3)) % 400) }], title: name })) };
    });
    g.get("/:ver/:id", async (req, reply) => {
      const { id } = req.params as { id: string };
      const fields = ((req.query as Record<string, string>).fields ?? "").split(",");
      const c = sandbox.containers.get(id);
      if (c && fields.includes("status_code")) {
        c.polls++;
        if (c.status === "IN_PROGRESS" && c.polls >= 2) c.status = "FINISHED";
        return { id, status_code: c.status, status: c.status };
      }
      if (id === IG_ID) return { id, username: "pmmodernacademy_sandbox", followers_count: 980 + sandbox.posts.length, media_count: sandbox.posts.length };
      if (id === PAGE_ID) return { id, name: "PM Modern Academy (Sandbox)", followers_count: 1250 + sandbox.posts.length, fan_count: 1250 };
      const post = sandbox.posts.find((x) => x.id === id);
      if (post) return { id, permalink: `https://sandbox.instagram.example/p/${id}`, permalink_url: `https://sandbox.facebook.example/${id}`, like_count: 42, comments_count: 5 };
      return fail(reply, 404, 100, `Unsupported get request. Object with ID '${id}' does not exist`);
    });
  }, { prefix: "/graph" });

  // Resumable video upload host (rupload.facebook.com)
  app.post("/rupload/video-upload/:ver/:videoId", async (req, reply) => {
    const { videoId } = req.params as { videoId: string };
    const c = sandbox.containers.get(videoId);
    if (!c) return fail(reply, 400, 100, "Unknown video id");
    const fileUrl = req.headers.file_url as string | undefined;
    const bytes = Buffer.isBuffer(req.body) ? req.body : null;
    if (bytes) {
      if (!bytes.length || Number(req.headers.file_size) !== bytes.length) return fail(reply, 400, 6000, "file_size does not match the uploaded bytes");
    } else if (!(await verifyUrl(fileUrl))) return fail(reply, 400, 6000, "Could not fetch file_url");
    c.status = "UPLOADED";
    c.params.file_url = fileUrl ?? `upload:${bytes!.length}`;
    return { success: true };
  });

  // Test / demo controls
  app.get("/state", async () => ({ comments: (sandbox as unknown as { comments?: unknown[] }).comments ?? [], posts: sandbox.posts, failures: sandbox.failures, tokenValid: sandbox.tokenValid, calls: sandbox.calls.slice(-50) }));
  app.post("/control", async (req) => {
    const b = (req.body ?? {}) as Partial<{ reset: boolean; tokenValid: boolean; tokenExpiresAt: number; scopes: string[]; verifyMediaUrls: boolean; fail: SandboxState["failures"][number] }>;
    if (b.reset) resetSandbox();
    if (b.tokenValid !== undefined) sandbox.tokenValid = b.tokenValid;
    if (b.tokenExpiresAt !== undefined) sandbox.tokenExpiresAt = b.tokenExpiresAt;
    if (b.scopes) sandbox.scopes = b.scopes;
    if (b.verifyMediaUrls !== undefined) sandbox.verifyMediaUrls = b.verifyMediaUrls;
    if (b.fail) sandbox.failures.push(b.fail);
    return { ok: true };
  });
}
