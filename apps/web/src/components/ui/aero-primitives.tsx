import type { VehicleCategory } from "@aeropool/shared";
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  MapPin,
  PlaneLanding,
  XCircle,
} from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Compact, high-signal workspace header reused across Passenger, Driver, and Admin portals.
 */
export function PageHeroHeader({
  eyebrow,
  title,
  subtitle,
  badges,
  actions,
  children,
}: {
  eyebrow: string;
  title: string;
  subtitle: string;
  badges?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-slate-200/90 bg-white px-5 py-4 shadow-aero sm:px-6 sm:py-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0B1426] px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-white">
              <PlaneLanding className="h-3 w-3 text-[#2DD4BF]" aria-hidden="true" />
              {eyebrow}
            </span>
            {badges}
          </div>
          <h1 className="truncate font-display text-xl font-bold tracking-tight text-[#0F172A] sm:text-2xl">
            {title}
          </h1>
          <p className="truncate text-xs text-[#64748B] sm:text-sm">{subtitle}</p>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
      </div>
      {children && <div className="mt-4 border-t border-slate-100 pt-4">{children}</div>}
    </section>
  );
}

/**
 * Clean KPI metric tile with tabular numerals and restrained neutral/semantic styling.
 */
export function MetricTile({
  label,
  value,
  sublabel,
  icon,
  tone = "default",
  className,
}: {
  label: string;
  value: string | number;
  sublabel?: string;
  icon?: ReactNode;
  tone?: "default" | "teal" | "sky" | "navy" | "emerald";
  className?: string;
}) {
  const toneStyles: Record<typeof tone, string> = {
    default: "border-slate-200/90 bg-white text-[#0F172A]",
    teal: "border-teal-200/80 bg-[#F0FDFA] text-[#0F172A]",
    emerald: "border-emerald-200/80 bg-[#ECFDF5] text-[#0F172A]",
    sky: "border-sky-200/80 bg-[#F0F9FF] text-[#0F172A]",
    navy: "border-slate-800 bg-[#0B1426] text-white",
  };
  const labelColor = tone === "navy" ? "text-slate-300" : "text-[#64748B]";
  const subColor =
    tone === "navy"
      ? "text-teal-300"
      : tone === "teal"
        ? "text-[#0F766E]"
        : tone === "emerald"
          ? "text-[#15803D]"
          : "text-[#64748B]";

  return (
    <div className={cn("rounded-xl border p-3.5", toneStyles[tone], className)}>
      <div className="flex items-center justify-between gap-2">
        <p className={cn("text-xs font-medium", labelColor)}>{label}</p>
        {icon && <span className="shrink-0 opacity-85">{icon}</span>}
      </div>
      <p className="mt-1 font-display text-lg font-bold tabular-nums tracking-tight sm:text-xl">
        {value}
      </p>
      {sublabel && <p className={cn("mt-0.5 text-[11px] font-medium", subColor)}>{sublabel}</p>}
    </div>
  );
}

/**
 * Compact semantic indicator pill with leading status dot.
 */
export function StatusDotPill({
  label,
  tone = "neutral",
  className,
}: {
  label: string;
  tone?: "neutral" | "teal" | "emerald" | "sky" | "warning" | "danger";
  className?: string;
}) {
  const styles: Record<typeof tone, string> = {
    neutral: "bg-slate-100 text-[#475569]",
    teal: "bg-teal-50 text-[#0F766E]",
    emerald: "bg-emerald-50 text-[#15803D]",
    sky: "bg-sky-50 text-[#0369A1]",
    warning: "bg-amber-50 text-[#B45309]",
    danger: "bg-red-50 text-[#B91C1C]",
  };
  const dots: Record<typeof tone, string> = {
    neutral: "bg-slate-400",
    teal: "bg-[#0D9488]",
    emerald: "bg-[#15803D]",
    sky: "bg-[#0284C7]",
    warning: "bg-[#B45309]",
    danger: "bg-[#DC2626]",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
        styles[tone],
        className,
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", dots[tone])} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

/**
 * Clean loading skeleton block (respects prefers-reduced-motion via globals.css).
 */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-pulse rounded-lg bg-slate-200/75", className)}
    />
  );
}

export function CardSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div
      aria-busy="true"
      aria-label="Loading content"
      className="space-y-3 rounded-xl border border-slate-200/80 bg-white p-4"
    >
      <Skeleton className="h-5 w-44" />
      <Skeleton className="h-3.5 w-72 max-w-full" />
      <div className="space-y-2 pt-2">
        {Array.from({ length: rows }).map((_, i) => (
          <Skeleton key={i} className="h-12 w-full rounded-lg" />
        ))}
      </div>
    </div>
  );
}

/**
 * Minimal empty state with optional action.
 */
export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-8 text-center",
        className,
      )}
    >
      {icon && (
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-slate-400 shadow-sm ring-1 ring-slate-200">
          {icon}
        </span>
      )}
      <p className="font-display text-sm font-bold text-[#0F172A]">{title}</p>
      <p className="max-w-sm text-xs leading-relaxed text-[#64748B]">{description}</p>
      {action && <div className="pt-1.5">{action}</div>}
    </div>
  );
}

/**
 * Purpose-built minimal silhouettes for AeroPool vehicle tiers.
 */
export function VehicleIllustration({
  category,
  className,
}: {
  category: VehicleCategory;
  className?: string;
}) {
  if (category === "XL_VAN") {
    return (
      <svg
        viewBox="0 0 120 48"
        fill="none"
        aria-hidden="true"
        className={cn("h-9 w-20 shrink-0", className)}
      >
        <path
          d="M12 34V18C12 14.5 14.8 12 18.5 12H82C86.5 12 90 14.2 92.8 17.8L102 24.5C105.6 26.2 108 29 108 32.5V34H12Z"
          fill="#0B1426"
        />
        <path d="M20 16H46V24H20V16Z" fill="#CBD5E1" fillOpacity="0.88" />
        <path d="M51 16H79L88 24H51V16Z" fill="#CBD5E1" fillOpacity="0.88" />
        <rect x="14" y="29" width="90" height="2.5" rx="1.25" fill="#0D9488" />
        <circle cx="31" cy="36" r="7" fill="#1E293B" stroke="#F8FAFC" strokeWidth="2.5" />
        <circle cx="89" cy="36" r="7" fill="#1E293B" stroke="#F8FAFC" strokeWidth="2.5" />
      </svg>
    );
  }
  if (category === "SUV") {
    return (
      <svg
        viewBox="0 0 120 48"
        fill="none"
        aria-hidden="true"
        className={cn("h-9 w-20 shrink-0", className)}
      >
        <path
          d="M14 34V22L24 14H74L88 22H101C105 22 108 25 108 29V34H14Z"
          fill="#0B1426"
        />
        <path d="M27 17H51V23H21L27 17Z" fill="#CBD5E1" fillOpacity="0.88" />
        <path d="M55 17H72L82 23H55V17Z" fill="#CBD5E1" fillOpacity="0.88" />
        <rect x="18" y="29" width="84" height="2.5" rx="1.25" fill="#0D9488" />
        <circle cx="33" cy="36" r="7" fill="#1E293B" stroke="#F8FAFC" strokeWidth="2.5" />
        <circle cx="88" cy="36" r="7" fill="#1E293B" stroke="#F8FAFC" strokeWidth="2.5" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 120 48"
      fill="none"
      aria-hidden="true"
      className={cn("h-9 w-20 shrink-0", className)}
    >
      <path
        d="M12 34V26C12 23.5 14 22 18 21.5L32 14.5H72L88 22H102C105.5 22 108 24.8 108 28.5V34H12Z"
        fill="#0B1426"
      />
      <path d="M35 17H55V23H24L35 17Z" fill="#CBD5E1" fillOpacity="0.88" />
      <path d="M59 17H70L81 23H59V17Z" fill="#CBD5E1" fillOpacity="0.88" />
      <rect x="18" y="29" width="84" height="2.2" rx="1.1" fill="#0D9488" />
      <circle cx="33" cy="36" r="6.5" fill="#1E293B" stroke="#F8FAFC" strokeWidth="2.5" />
      <circle cx="88" cy="36" r="6.5" fill="#1E293B" stroke="#F8FAFC" strokeWidth="2.5" />
    </svg>
  );
}

/**
 * Clean airport-to-destination route timeline.
 */
export function RouteTimeline({
  originLabel,
  stops,
  className,
}: {
  originLabel: string;
  stops: Array<{
    key: string;
    label: string;
    meta?: string;
    highlight?: boolean;
    completed?: boolean;
  }>;
  className?: string;
}) {
  return (
    <ol className={cn("relative space-y-2.5 pl-6 text-xs", className)}>
      <span
        aria-hidden="true"
        className="absolute bottom-2.5 left-[9px] top-2.5 w-px bg-slate-300"
      />
      <li className="relative flex items-start gap-2">
        <span className="absolute -left-6 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#0B1426] text-white ring-2 ring-white">
          <PlaneLanding className="h-3 w-3" aria-hidden="true" />
        </span>
        <div>
          <span className="font-semibold text-[#0F172A]">{originLabel}</span>
          <span className="ml-1.5 text-[11px] text-[#64748B]">Pickup</span>
        </div>
      </li>
      {stops.map((stop, idx) => (
        <li key={stop.key} className="relative flex items-start justify-between gap-2">
          <span
            className={cn(
              "absolute -left-6 top-0.5 flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold ring-2 ring-white",
              stop.completed
                ? "bg-[#15803D] text-white"
                : stop.highlight
                  ? "bg-[#0D9488] text-white"
                  : "bg-slate-200 text-[#0F172A]",
            )}
          >
            {stop.completed ? <CheckCircle2 className="h-3 w-3" aria-hidden="true" /> : idx + 1}
          </span>
          <div className="min-w-0">
            <span
              className={cn(
                "font-medium",
                stop.highlight ? "font-semibold text-[#0F172A]" : "text-slate-700",
              )}
            >
              {stop.label}
            </span>
            {stop.meta && <p className="text-[11px] text-[#64748B]">{stop.meta}</p>}
          </div>
          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
        </li>
      ))}
    </ol>
  );
}

/**
 * Compact floating status pill used inside Leaflet route and live tracking maps.
 */
export function MapHudOverlay({
  label,
  tone = "navy",
  className,
}: {
  label: string;
  tone?: "navy" | "teal" | "warning";
  className?: string;
}) {
  const dotClass =
    tone === "teal" ? "bg-[#2DD4BF]" : tone === "warning" ? "bg-amber-400" : "bg-slate-300";
  return (
    <div
      className={cn(
        "aero-glass-dark inline-flex items-center gap-2 rounded-full border border-white/15 px-3 py-1.5 text-[11px] font-semibold text-white shadow-sm",
        className,
      )}
    >
      <span className={cn("h-2 w-2 rounded-full", dotClass)} aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

/**
 * Lightweight, accessible horizontal bar chart for real PostgreSQL-derived admin metrics.
 */
export function HorizontalBarChart({
  title,
  subtitle,
  items,
  emptyMessage = "No recorded data yet for this metric.",
  className,
}: {
  title: string;
  subtitle?: string;
  items: Array<{
    key: string;
    label: string;
    value: number;
    displayValue: string;
    color?: "teal" | "sky" | "emerald" | "navy" | "slate";
  }>;
  emptyMessage?: string;
  className?: string;
}) {
  const maxVal = Math.max(0, ...items.map((item) => item.value));
  const barColors: Record<string, string> = {
    teal: "bg-[#0D9488]",
    sky: "bg-[#0284C7]",
    emerald: "bg-[#15803D]",
    navy: "bg-[#0B1426]",
    slate: "bg-[#64748B]",
  };

  return (
    <div className={cn("space-y-3 rounded-xl border border-slate-200/90 bg-white p-4 shadow-aero", className)}>
      <div>
        <h3 className="font-display text-sm font-bold text-[#0F172A]">{title}</h3>
        {subtitle && <p className="text-[11px] text-[#64748B]">{subtitle}</p>}
      </div>
      {items.length === 0 || maxVal <= 0 ? (
        <StateBanner kind="empty" message={emptyMessage} />
      ) : (
        <ul className="space-y-2.5" role="list">
          {items.map((item) => {
            const pct = Math.max(2, Math.round((item.value / maxVal) * 100));
            return (
              <li key={item.key} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate font-medium text-[#0F172A]">{item.label}</span>
                  <span className="shrink-0 font-semibold tabular-nums text-[#64748B]">
                    {item.displayValue}
                  </span>
                </div>
                <div
                  className="h-2 w-full overflow-hidden rounded-full bg-slate-100"
                  role="progressbar"
                  aria-label={item.label}
                  aria-valuenow={item.value}
                  aria-valuemin={0}
                  aria-valuemax={maxVal}
                >
                  <div
                    className={cn(
                      "h-full rounded-full transition-all duration-300",
                      barColors[item.color ?? "teal"],
                    )}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/**
 * Consistent accessible feedback banner for loading, empty, success, warning, and error states.
 */
export function StateBanner({
  kind,
  title,
  message,
  className,
}: {
  kind: "loading" | "empty" | "success" | "warning" | "error";
  title?: string;
  message: string;
  className?: string;
}) {
  const styles: Record<typeof kind, string> = {
    loading: "border-sky-200 bg-sky-50 text-[#0F172A]",
    empty: "border-dashed border-slate-200 bg-slate-50/80 text-[#64748B]",
    success: "border-emerald-200 bg-[#ECFDF5] text-[#15803D]",
    warning: "border-amber-200 bg-[#FFFBEB] text-[#92400E]",
    error: "border-red-200 bg-[#FEF2F2] text-[#B91C1C]",
  };
  const role = kind === "error" ? "alert" : "status";

  return (
    <div
      role={role}
      className={cn(
        "flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-xs",
        styles[kind],
        className,
      )}
    >
      {kind === "loading" && (
        <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-[#0D9488]" />
      )}
      {kind === "empty" && <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#64748B]" />}
      {kind === "success" && <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#15803D]" />}
      {kind === "warning" && <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />}
      {kind === "error" && <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" />}
      <div className="min-w-0 space-y-0.5">
        {title && <p className="font-semibold">{title}</p>}
        <p className="leading-relaxed">{message}</p>
      </div>
    </div>
  );
}
