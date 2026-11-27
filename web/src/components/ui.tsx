"use client";

import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";

export function Button({
  children,
  variant = "primary",
  busy,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger"; busy?: boolean }) {
  const styles = {
    primary: "bg-[var(--accent)] text-black hover:brightness-110",
    ghost: "bg-white/10 text-white hover:bg-white/15",
    danger: "bg-red-500/20 text-red-300 hover:bg-red-500/30",
  }[variant];
  return (
    <button
      {...rest}
      disabled={rest.disabled || busy}
      className={`rounded-2xl px-4 py-3 font-semibold transition disabled:opacity-50 ${styles} ${className}`}
    >
      {busy ? "Working…" : children}
    </button>
  );
}

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`w-full rounded-2xl bg-white/10 px-4 py-3 text-white placeholder:text-white/40 outline-none focus:ring-2 focus:ring-[var(--accent)] ${props.className ?? ""}`}
    />
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-3xl bg-white/[0.06] p-4 ${className}`}>{children}</div>;
}

export function Title({ children }: { children: ReactNode }) {
  return <h2 className="mb-3 text-xl font-bold">{children}</h2>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-10 text-center text-white/50">{children}</p>;
}
