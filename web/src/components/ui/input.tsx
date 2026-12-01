import * as React from "react";
import { cn } from "@/lib/utils";
export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) =>
  <input ref={ref} className={cn("h-9 w-full rounded-[5px] border border-border bg-surface px-3 text-sm outline-none placeholder:text-muted-foreground/70 focus:border-foreground focus-visible:outline-none", className)} {...p} />);
Input.displayName = "Input";
