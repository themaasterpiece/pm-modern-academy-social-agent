import { useOrgName } from "./OrgMark";
import { useState } from "react";
import { ChevronLeft, ChevronRight, Heart, MessageCircle, Send, Bookmark, ThumbsUp, Share2, Globe } from "lucide-react";

interface Media { role: string; position: number; media: { url: string; mimeType: string; origin: string; width?: number; height?: number } }
export interface PreviewPost { format: string; captionFacebook?: string | null; captionInstagram?: string | null; hashtags: string[]; media: Media[] }

function Visual({ post, rounded = "" }: { post: PreviewPost; rounded?: string }) {
  const finals = post.media.filter((m) => m.role === "final").sort((a, b) => a.position - b.position);
  const [i, setI] = useState(0);
  const cur = finals[Math.min(i, finals.length - 1)];
  if (!cur) return <div className={`flex aspect-[4/5] items-center justify-center bg-slate-100 text-xs text-slate-400 ${rounded}`}>No creative yet</div>;
  const aspect = post.format === "STORY" || post.format === "REEL" ? "aspect-[9/16]" : cur.media.width === cur.media.height ? "aspect-square" : "aspect-[4/5]";
  return (
    <div className={`relative overflow-hidden bg-black ${aspect} ${rounded}`}>
      {cur.media.mimeType.startsWith("video/")
        ? <video src={cur.media.url} className="size-full object-cover" controls playsInline preload="metadata" />
        : <img src={cur.media.url} alt="Post creative" className="size-full object-cover" />}
      {finals.length > 1 && (
        <>
          <button className="absolute top-1/2 left-1 -translate-y-1/2 rounded-full bg-white/80 p-1 disabled:opacity-0" disabled={i === 0} onClick={() => setI(i - 1)} aria-label="Previous"><ChevronLeft className="size-4" /></button>
          <button className="absolute top-1/2 right-1 -translate-y-1/2 rounded-full bg-white/80 p-1 disabled:opacity-0" disabled={i >= finals.length - 1} onClick={() => setI(i + 1)} aria-label="Next"><ChevronRight className="size-4" /></button>
          <div className="absolute right-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] text-white">{i + 1}/{finals.length}</div>
        </>
      )}
      {cur.media.origin === "AI_GENERATED" && <div className="absolute bottom-2 left-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white" title="Internal label, not shown on the platform">AI illustration</div>}
    </div>
  );
}

function Caption({ text }: { text: string }) {
  const [more, setMore] = useState(false);
  const long = text.length > 180;
  return <p className="whitespace-pre-line text-[13px] leading-snug">{long && !more ? `${text.slice(0, 180)}… ` : text}{long && <button className="text-slate-500" onClick={() => setMore(!more)}>{more ? " less" : "more"}</button>}</p>;
}

export function InstagramPreview({ post, handle = "pmmodernacademy" }: { post: PreviewPost; handle?: string }) {
  const tags = post.hashtags.slice(0, 8).join(" ");
  const caption = `${post.captionInstagram ?? post.captionFacebook ?? ""}${tags ? `\n\n${tags}` : ""}`;
  if (post.format === "STORY") return <div className="w-64"><Visual post={post} rounded="rounded-2xl" /><p className="mt-1 text-center text-xs text-slate-500">Instagram Story</p></div>;
  return (
    <div className="w-72 overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900">
      <div className="flex items-center gap-2 px-3 py-2"><div className="size-7 rounded-full bg-gradient-to-tr from-amber-400 to-fuchsia-600 p-[2px]"><div className="size-full rounded-full bg-navy-800" /></div><span className="text-[13px] font-semibold">{handle}</span></div>
      <Visual post={post} />
      <div className="flex items-center gap-3 px-3 pt-2"><Heart className="size-5" /><MessageCircle className="size-5" /><Send className="size-5" /><Bookmark className="ml-auto size-5" /></div>
      <div className="px-3 pt-1 pb-3"><span className="text-[13px] font-semibold">{handle} </span><Caption text={caption} /></div>
    </div>
  );
}

export function FacebookPreview({ post, page: pageProp }: { post: PreviewPost; page?: string }) {
  const orgName = useOrgName();
  const page = pageProp ?? orgName;
  const tags = post.hashtags.slice(0, 3).join(" ");
  const caption = `${post.captionFacebook ?? post.captionInstagram ?? ""}${tags ? `\n\n${tags}` : ""}`;
  if (post.format === "STORY") return <div className="w-64"><Visual post={post} rounded="rounded-2xl" /><p className="mt-1 text-center text-xs text-slate-500">Facebook Story</p></div>;
  return (
    <div className="w-80 overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900">
      <div className="flex items-center gap-2 px-3 py-2"><div className="size-9 rounded-full bg-navy-800" /><div><div className="text-[13px] font-semibold">{page}</div><div className="flex items-center gap-1 text-[11px] text-slate-500">Scheduled · <Globe className="size-3" /></div></div></div>
      <div className="px-3 pb-2"><Caption text={caption} /></div>
      <Visual post={post} />
      <div className="flex justify-around border-t border-slate-100 py-2 text-[13px] text-slate-600"><span className="flex items-center gap-1"><ThumbsUp className="size-4" /> Like</span><span className="flex items-center gap-1"><MessageCircle className="size-4" /> Comment</span><span className="flex items-center gap-1"><Share2 className="size-4" /> Share</span></div>
    </div>
  );
}

export function PostPreviews({ post, platforms }: { post: PreviewPost; platforms: string[] }) {
  return (
    <div className="flex flex-wrap items-start gap-4">
      {platforms.includes("INSTAGRAM") && <div><div className="label">Instagram</div><InstagramPreview post={post} /></div>}
      {platforms.includes("FACEBOOK") && <div><div className="label">Facebook</div><FacebookPreview post={post} /></div>}
    </div>
  );
}
