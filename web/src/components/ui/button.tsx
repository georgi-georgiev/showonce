import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva("inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-[5px] px-4 text-sm font-medium transition-colors disabled:pointer-events-none disabled:opacity-45", {
  variants: { variant: {
    default: "bg-primary text-primary-foreground hover:bg-primary/85",
    outline: "border border-border bg-surface text-foreground hover:border-foreground/40 hover:bg-background",
    destructive: "bg-destructive text-white hover:bg-destructive/90",
    danger: "border border-border bg-surface text-muted-foreground hover:border-destructive hover:bg-destructive hover:text-white",
    ghost: "text-muted-foreground hover:bg-muted hover:text-foreground" } },
  defaultVariants: { variant: "default" },
});
export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> { asChild?: boolean }
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, asChild, ...p }, ref) => {
  const C = asChild ? Slot : "button";
  return <C ref={ref} className={cn(buttonVariants({ variant }), className)} {...p} />;
});
Button.displayName = "Button";
