import React from "react";
import { BrandMark } from "@/components/brand";

export function AuthLayout({
  title,
  description,
  footer,
  children,
}: {
  title: string;
  description: string;
  footer: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-5 py-12 sm:px-8">
      <div className="w-full max-w-[380px]">
        <div className="mb-8 flex items-center gap-2.5">
          <BrandMark className="size-7" />
          <span className="text-[15px] font-semibold tracking-tight text-fg">Intelligence OS</span>
        </div>

        <div className="mb-7 space-y-1.5">
          <h1 className="text-[22px] font-semibold tracking-tight text-fg">{title}</h1>
          <p className="text-sm leading-relaxed text-fg-subtle">{description}</p>
        </div>

        {children}

        <div className="mt-8 border-t border-line pt-6 text-[13px] text-fg-subtle">{footer}</div>
      </div>
    </main>
  );
}
