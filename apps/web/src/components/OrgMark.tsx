import { useAuth } from "../lib/auth";

/** The organization's name for headings ("PM Modern Academy", "Sunrise Public School"). */
export function useOrgName(fallback = "Your school") {
  const { branding, me } = useAuth();
  return branding?.name ?? me?.org?.name ?? fallback;
}

/** The organization's logo (from its Brand Kit), or the app icon. */
export function OrgLogo({ className = "size-8" }: { className?: string }) {
  const { branding } = useAuth();
  return <img src={branding?.logoUrl ?? "/favicon.svg"} alt="" className={`${className} rounded object-contain`} />;
}
