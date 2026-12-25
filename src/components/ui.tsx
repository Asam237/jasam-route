import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";
import { AlertCircle, Loader2, X } from "lucide-react";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

// ---------- Button ----------
type Variant = "primary" | "brand" | "danger" | "outline" | "ghost" | "subtle";
type Size = "sm" | "md" | "lg" | "xl";

const variants: Record<Variant, string> = {
  primary: "bg-ink-900 text-white hover:bg-ink-800 active:bg-ink-700 shadow-sm",
  brand: "bg-brand-700 text-white hover:bg-brand-800 active:bg-brand-800 shadow-sm",
  danger: "bg-sos-700 text-white hover:brightness-90 active:brightness-75 shadow-sm",
  outline: "border border-ink-200 bg-white text-ink-900 hover:bg-ink-50 active:bg-ink-100",
  ghost: "text-ink-700 hover:bg-ink-100 active:bg-ink-200",
  subtle: "bg-ink-100 text-ink-900 hover:bg-ink-200",
};
const sizes: Record<Size, string> = {
  sm: "min-h-11 px-3 py-1.5 text-sm gap-1.5 rounded-lg",
  md: "min-h-12 px-4 py-2 text-[15px] gap-2 rounded-xl",
  lg: "min-h-[52px] px-5 py-2 text-base gap-2 rounded-xl",
  xl: "min-h-[64px] px-6 text-lg gap-3 rounded-2xl",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
  block?: boolean;
  /** Fond sombre : anneau de focus clair. */
  dark?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", loading, icon, block, dark, className, children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cx(
        "inline-flex select-none items-center justify-center font-semibold transition-[background-color,transform,box-shadow] duration-150",
        "active:scale-[.98] disabled:pointer-events-none disabled:opacity-50",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2",
        dark ? "focus-visible:ring-brand-400 focus-visible:ring-offset-black" : "focus-visible:ring-brand-700",
        variants[variant],
        sizes[size],
        block && "w-full",
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
});

// ---------- Card ----------
export function Card({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cx("rounded-2xl border border-ink-100 bg-white shadow-card", className)} {...rest}>
      {children}
    </div>
  );
}

// ---------- Badge ----------
type Tone = "neutral" | "success" | "danger" | "warning" | "info";
const tones: Record<Tone, string> = {
  neutral: "bg-ink-100 text-ink-700",
  success: "bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-200",
  danger: "bg-sos-50 text-sos-700 ring-1 ring-inset ring-sos-100",
  warning: "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200",
  info: "bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200",
};
export function Badge({ tone = "neutral", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold", tones[tone], className)}>
      {children}
    </span>
  );
}

// ---------- Form fields ----------
interface FieldProps {
  label: string;
  hint?: string;
  error?: string | null;
}

/** Identifiant du message (erreur ou aide) à relier au champ par aria-describedby. */
function describedBy(id: string, { hint, error }: Pick<FieldProps, "hint" | "error">, extra?: string) {
  const own = error ? `${id}-error` : hint ? `${id}-hint` : null;
  return cx(extra, own) || undefined;
}

export function Field({ label, hint, error, id, children }: FieldProps & { id: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold text-ink-800">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="flex items-start gap-1.5 text-sm text-sos-700" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-sm text-ink-500">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

const inputCls =
  "min-h-12 w-full rounded-xl border border-ink-400 bg-white px-3.5 py-3 text-[16px] text-ink-900 placeholder:text-ink-500 " +
  "transition focus:border-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-700 disabled:bg-ink-50";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & FieldProps>(function Input(
  { label, hint, error, className, id, ...rest },
  ref,
) {
  const autoId = useId();
  const fid = id ?? autoId;
  return (
    <Field label={label} hint={hint} error={error} id={fid}>
      <input
        ref={ref}
        id={fid}
        aria-invalid={!!error}
        className={cx(inputCls, error && "border-sos-700", className)}
        {...rest}
        aria-describedby={describedBy(fid, { hint, error }, rest["aria-describedby"])}
      />
    </Field>
  );
});

export function Textarea({ label, hint, error, className, id, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & FieldProps) {
  const autoId = useId();
  const fid = id ?? autoId;
  return (
    <Field label={label} hint={hint} error={error} id={fid}>
      <textarea
        id={fid}
        aria-invalid={!!error}
        className={cx(inputCls, "!min-h-[96px] resize-y", error && "border-sos-700", className)}
        {...rest}
        aria-describedby={describedBy(fid, { hint, error }, rest["aria-describedby"])}
      />
    </Field>
  );
}

export function Select({
  label,
  hint,
  error,
  className,
  id,
  children,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & FieldProps) {
  const autoId = useId();
  const fid = id ?? autoId;
  return (
    <Field label={label} hint={hint} error={error} id={fid}>
      <select
        id={fid}
        aria-invalid={!!error}
        className={cx(inputCls, "appearance-none bg-[length:16px] pr-10", error && "border-sos-700", className)}
        {...rest}
        aria-describedby={describedBy(fid, { hint, error }, rest["aria-describedby"])}
      >
        {children}
      </select>
    </Field>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <label htmlFor={id} className="font-semibold text-ink-900">
          {label}
        </label>
        {description && <p className="text-sm text-ink-500">{description}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx(
          // Le pseudo-élément étend la zone tactile à 48 px.
          "relative h-8 w-14 shrink-0 rounded-full transition-colors duration-200 disabled:opacity-50 before:absolute before:inset-x-0 before:-inset-y-2 before:content-['']",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2",
          checked ? "bg-brand-700" : "bg-ink-400",
        )}
      >
        <span
          className={cx(
            "absolute left-0 top-1 h-6 w-6 rounded-full bg-white shadow transition-transform duration-200",
            checked ? "translate-x-7" : "translate-x-1",
          )}
        />
      </button>
    </div>
  );
}

// ---------- Feedback ----------
export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cx("h-5 w-5 animate-spin text-ink-400", className)} aria-label="Chargement" />;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("animate-pulse rounded-xl bg-ink-100", className)} />;
}

export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex animate-fade-up flex-col items-center px-6 py-12 text-center">
      <div className="mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-ink-100 text-ink-500">{icon}</div>
      <h3 className="text-lg font-bold text-ink-900">{title}</h3>
      {children && <p className="mt-1 max-w-sm text-ink-500">{children}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Alert({
  tone = "info",
  icon,
  title,
  children,
  className,
}: {
  tone?: Tone;
  icon?: ReactNode;
  title?: string;
  children?: ReactNode;
  className?: string;
}) {
  const styles: Record<Tone, string> = {
    neutral: "bg-ink-50 border-ink-200 text-ink-800",
    info: "bg-sky-50 border-sky-200 text-sky-900",
    success: "bg-brand-50 border-brand-200 text-brand-800",
    warning: "bg-amber-50 border-amber-200 text-amber-900",
    danger: "bg-sos-50 border-sos-100 text-sos-700",
  };
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cx("flex gap-3 rounded-2xl border p-4", styles[tone], className)}>
      {icon && <div className="mt-0.5 shrink-0">{icon}</div>}
      <div className="min-w-0 text-[15px] leading-relaxed">
        {title && <p className="font-bold">{title}</p>}
        {children}
      </div>
    </div>
  );
}

// ---------- Modal (bottom sheet sur mobile, boîte centrée sur grand écran) ----------
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), audio[controls], [tabindex]:not([tabindex="-1"])';

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<Element | null>(null);
  const wasOpen = useRef(false);
  // onClose est souvent recréé à chaque rendu : la ref évite de replacer le focus à chaque frappe.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // Relevé pendant le rendu, avant qu'un champ en autoFocus ne prenne le focus.
  if (open && !wasOpen.current) openerRef.current = document.activeElement;
  wasOpen.current = open;

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return closeRef.current();
      if (e.key !== "Tab" || !panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.getClientRects().length > 0);
      const first = items[0];
      const last = items[items.length - 1];
      const current = document.activeElement;
      const outside = current === panel || !panel.contains(current);
      if (e.shiftKey && (outside || current === first)) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && (!panel.contains(current) || current === last)) {
        e.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
      const opener = openerRef.current;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [open]);

  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 animate-fade-in bg-ink-900/50" onClick={onClose} />
      <div
        ref={panelRef}
        tabIndex={-1}
        className={cx(
          "relative flex max-h-[92dvh] w-full flex-col rounded-t-3xl bg-white shadow-lift focus:outline-none sm:rounded-3xl",
          "animate-slide-up sm:animate-scale-in",
          wide ? "sm:max-w-2xl" : "sm:max-w-lg",
        )}
      >
        <div className="flex items-center justify-between gap-3 border-b border-ink-100 px-5 py-2.5">
          <h2 className="text-lg font-bold text-ink-900">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="-mr-2 grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-500 transition hover:bg-ink-100"
            aria-label="Fermer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-5">{children}</div>
        {footer && <div className="flex gap-3 border-t border-ink-100 px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-6 flex animate-fade-up items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-extrabold tracking-tight text-ink-900 sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-ink-500">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}
