export const CATEGORY_LABEL: Record<string, string> = {
  PARENT_EDUCATION: "Parent education", ACADEMIC: "Academic excellence", SCHOOL_LIFE: "School life", PARENT_TRUST: "Parent trust",
  ADMISSIONS: "Admissions", ACHIEVEMENT: "Student achievement", LOCAL: "Local & seasonal", BRAND: "Brand building",
};
export const CATEGORY_COLOR: Record<string, string> = {
  PARENT_EDUCATION: "bg-sky-100 text-sky-800", ACADEMIC: "bg-indigo-100 text-indigo-800", SCHOOL_LIFE: "bg-emerald-100 text-emerald-800", PARENT_TRUST: "bg-teal-100 text-teal-800",
  ADMISSIONS: "bg-amber-100 text-amber-900", ACHIEVEMENT: "bg-fuchsia-100 text-fuchsia-800", LOCAL: "bg-orange-100 text-orange-800", BRAND: "bg-slate-200 text-slate-800",
};
export const CATEGORIES = Object.keys(CATEGORY_LABEL);
export const FORMATS = ["IMAGE", "CAROUSEL", "REEL", "STORY"] as const;
export const FORMAT_LABEL: Record<string, string> = { IMAGE: "Image", CAROUSEL: "Carousel", REEL: "Reel", STORY: "Story" };
export const PLATFORM_LABEL: Record<string, string> = { FACEBOOK: "Facebook", INSTAGRAM: "Instagram" };
export const LANG_LABEL: Record<string, string> = { en: "English", hi: "Hindi", hinglish: "Hinglish" };

export const STATUS_STYLE: Record<string, string> = {
  READY: "bg-emerald-100 text-emerald-800", PROMPT: "bg-violet-100 text-violet-800", VOICE: "bg-violet-100 text-violet-800", MEDIA: "bg-violet-100 text-violet-800", RENDER: "bg-violet-100 text-violet-800",
  DRAFT: "bg-slate-100 text-slate-700", GENERATING: "bg-violet-100 text-violet-800", PENDING_APPROVAL: "bg-amber-100 text-amber-900", APPROVED: "bg-sky-100 text-sky-800",
  SCHEDULED: "bg-blue-100 text-blue-800", PUBLISHING: "bg-indigo-100 text-indigo-800", PUBLISHED: "bg-emerald-100 text-emerald-800", PARTIALLY_PUBLISHED: "bg-lime-100 text-lime-800",
  FAILED: "bg-red-100 text-red-800", REJECTED: "bg-rose-100 text-rose-800", CANCELLED: "bg-slate-100 text-slate-500",
  QUEUED: "bg-indigo-100 text-indigo-800", RUNNING: "bg-indigo-100 text-indigo-800", RETRY_WAIT: "bg-orange-100 text-orange-800", SUCCEEDED: "bg-emerald-100 text-emerald-800", MISSED: "bg-red-100 text-red-800", HELD: "bg-yellow-100 text-yellow-900",
  CONNECTED: "bg-emerald-100 text-emerald-800", EXPIRING: "bg-amber-100 text-amber-900", EXPIRED: "bg-red-100 text-red-800", NOT_CONNECTED: "bg-slate-100 text-slate-600", PERMISSION_MISSING: "bg-orange-100 text-orange-800", ERROR: "bg-red-100 text-red-800",
};
export const humanize = (s: string) => s.toLowerCase().replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

export const ORIGIN_LABEL: Record<string, string> = {
  REAL_SCHOOL_PHOTO: "Real school photo", AI_GENERATED: "AI-generated (illustrative)", LICENSED_STOCK: "Licensed stock", RENDERED_CREATIVE: "Rendered creative", UPLOADED_OTHER: "Other upload",
};
