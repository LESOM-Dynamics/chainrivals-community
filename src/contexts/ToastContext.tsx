import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { Toast } from "@/components/shared-ui";

export type ToastType = "info" | "success" | "error" | "warn";

interface ToastState {
  msg: string;
  type: ToastType;
}

interface ToastContextValue {
  toast: (msg: string, type?: ToastType) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toastState, setToastState] = useState<ToastState | null>(null);

  const toast = useCallback((msg: string, type: ToastType = "info") => {
    setToastState({ msg, type });
    const t = setTimeout(() => setToastState(null), 3800);
    return () => clearTimeout(t);
  }, []);

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <Toast t={toastState} />
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within ToastProvider");
  return ctx.toast;
}
