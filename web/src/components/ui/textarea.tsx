import * as React from "react";
import { cn } from "@/lib/utils";
export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) =>
  <textarea ref={ref} className={cn("w-full rounded-[5px] border border-border bg-surface p-3 font-mono text-[12.5px] leading-relaxed outline-none focus:border-foreground focus-visible:outline-none", className)} {...p} />);
Textarea.displayName = "Textarea";
