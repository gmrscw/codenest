import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { X } from "lucide-react";

export function Logo() {
  return (
    <span className="logo">
      <img src="/icon.svg" alt="" width="26" height="26" />
      Codenest
    </span>
  );
}

export function Notice(props: { title: string; text?: string; children?: ReactNode }) {
  return (
    <main className="notice">
      <img src="/icon.svg" alt="" width="48" height="48" />
      <h1>{props.title}</h1>
      {props.text && <p>{props.text}</p>}
      {props.children}
    </main>
  );
}

export function IconButton(props: {
  label: string;
  onClick?: () => void;
  children: ReactNode;
  pressed?: boolean;
  disabled?: boolean;
  badge?: number;
}) {
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={props.badge ? `${props.label}, ${props.badge} unread` : props.label}
      title={props.label}
      aria-pressed={props.pressed}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.children}
      {!!props.badge && <span className="badge">{props.badge > 9 ? "9+" : props.badge}</span>}
    </button>
  );
}

export function Dialog(props: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={props.wide ? "dialog dialog-wide" : "dialog"}
      aria-label={props.title}
      onCancel={(event) => {
        event.preventDefault();
        props.onClose();
      }}
      onMouseDown={(event) => event.target === ref.current && props.onClose()}
    >
      <div className="dialog-body">
        <header className="dialog-head">
          <h2>{props.title}</h2>
          <IconButton label="Close" onClick={props.onClose}>
            <X size={18} />
          </IconButton>
        </header>
        {props.children}
      </div>
    </dialog>
  );
}

const ToastContext = createContext<(message: string, isError?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ message: string; isError: boolean } | null>(null);
  const timer = useRef<number>(undefined);
  const show = useCallback((message: string, isError = false) => {
    setToast({ message, isError });
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), isError ? 7000 : 3500);
  }, []);
  return (
    <ToastContext value={show}>
      {children}
      <div
        className={`toast ${toast ? "toast-on" : ""} ${toast?.isError ? "toast-error" : ""}`}
        role="status"
      >
        {toast?.message}
      </div>
    </ToastContext>
  );
}

/** Runs an action, showing its error as a toast, and tracks whether it is still going. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const act = useCallback(
    async (action: () => Promise<unknown>) => {
      setBusy(true);
      try {
        await action();
      } catch (error) {
        toast((error as Error).message, true);
      } finally {
        setBusy(false);
      }
    },
    [toast],
  );
  return [act, busy] as const;
}

export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  // Browsers hide the clipboard API on plain http, such as a LAN address.
  const area = document.createElement("textarea");
  area.value = text;
  document.body.append(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

export function timeAgo(iso: string): string {
  const seconds = (new Date(iso).getTime() - Date.now()) / 1000;
  const units = [
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
  ] as const;
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit);
  }
  return "just now";
}

const palette = ["#f2a65a", "#8fb8f6", "#e58fb1", "#a9d66b", "#c3a3f0", "#f0d264", "#6fcbe0", "#f08d7a"];

/** The same person gets the same color in everyone's browser. */
export function colorFor(id: string): string {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return palette[hash % palette.length];
}

export function Avatar({ id, name }: { id: string; name: string }) {
  return (
    <span className="avatar" style={{ background: colorFor(id) }} aria-hidden>
      {[...name][0]?.toUpperCase()}
    </span>
  );
}
