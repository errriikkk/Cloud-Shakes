import { cn } from "@/lib/utils";

// Same geometry as scripts/build-brand.mjs
const S_PATH = "M21.5 8.5H13.75a3.75 3.75 0 0 0 0 7.5h4.5a3.75 3.75 0 0 1 0 7.5H10.5";

/**
 * SHAKES mark. Inherits the current theme: tile = foreground, stroke = background,
 * so it is black-on-white in light mode and white-on-black in dark mode.
 */
export function LogoMark({ className, inverted, title = "SHAKES" }: { className?: string; inverted?: boolean; title?: string }) {
    return (
        <svg viewBox="0 0 32 32" role="img" aria-label={title} className={cn("w-8 h-8 shrink-0", className)}>
            <rect width="32" height="32" rx="8" className={inverted ? "fill-background" : "fill-foreground"} />
            <path d={S_PATH} fill="none" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round"
                className={inverted ? "stroke-foreground" : "stroke-background"} />
        </svg>
    );
}

/** Mark + wordmark. Pass `name` to show a custom instance name (branding) instead of SHAKES. */
export function Logo({ className, markClassName, name, inverted }: { className?: string; markClassName?: string; name?: string; inverted?: boolean }) {
    const label = (name || "SHAKES").trim();
    const isDefault = /^(shakes|cloud shakes|shakes cloud)$/i.test(label);
    return (
        <span className={cn("inline-flex items-center gap-2.5 min-w-0", className)}>
            <LogoMark className={markClassName} inverted={inverted} />
            <span className={cn("truncate font-semibold text-[15px] leading-none", isDefault && "tracking-[0.18em] text-[13px]")}>
                {isDefault ? "SHAKES" : label}
            </span>
        </span>
    );
}

/**
 * Brand image honouring custom branding: an uploaded logo wins; otherwise the SHAKES mark.
 */
export function BrandMark({ logoUrl, className }: { logoUrl?: string | null; className?: string }) {
    const custom = logoUrl && !/\/(logo-512|logo-192|logo|Cloud-shakeslogo)\.png$/.test(logoUrl);
    if (custom) return <img src={logoUrl!} alt="" className={cn("w-8 h-8 rounded-lg object-cover shrink-0", className)} />;
    return <LogoMark className={className} />;
}
