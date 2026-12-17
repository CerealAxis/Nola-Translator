import type { ComponentProps } from "react"
import { SearchX, type LucideIcon } from "lucide-react"
import { useI18n } from "@/i18n"
import { Spinner } from "./spinner"
import { cn } from "@/lib/utils"

function Empty({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="empty"
      className={cn(
        "flex w-full min-w-0 flex-1 flex-col items-center justify-center gap-4 rounded-xl border-dashed p-6 text-center text-balance",
        className
      )}
      {...props}
    />
  )
}

function EmptyHeader({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="empty-header"
      className={cn("flex max-w-sm flex-col items-center gap-2", className)}
      {...props}
    />
  )
}

function EmptyMedia({
  className,
  variant = "default",
  ...props
}: ComponentProps<"div"> & { variant?: "default" | "icon" }) {
  return (
    <div
      data-slot="empty-icon"
      data-variant={variant}
      className={cn("nola-empty-media", variant === "icon" && "nola-empty-media--icon", className)}
      {...props}
    />
  )
}

function EmptyTitle({ className, compact, ...props }: ComponentProps<"h4"> & { compact?: boolean }) {
  const Title = compact ? "p" : "h4"
  return (
    <Title
      data-slot="empty-title"
      className={cn(compact && "type-body font-semibold", className)}
      {...props}
    />
  )
}

function EmptyDescription({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="empty-description"
      className={cn(
        "type-muted [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary",
        className
      )}
      {...props}
    />
  )
}

function EmptyContent({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="empty-content"
      className={cn(
        "flex w-full max-w-sm min-w-0 flex-col items-center gap-2.5 type-body text-balance",
        className
      )}
      {...props}
    />
  )
}

function EmptyState({ icon: Icon, label, className, children }: {
  icon: LucideIcon
  label: string
  className?: string
  children?: ComponentProps<"div">["children"]
}) {
  return (
    <Empty className={className}>
      <EmptyHeader role="status" className="text-muted-foreground">
        <EmptyMedia variant="icon" aria-hidden="true"><Icon className="size-8" /></EmptyMedia>
        <p data-slot="empty-title" className="type-body">{label}</p>
      </EmptyHeader>
      {children}
    </Empty>
  )
}

function ContentProgress({ label, className }: { label: string; className?: string }) {
  return (
    <Empty className={className}>
      <EmptyHeader role="status" aria-atomic="true" className="text-muted-foreground">
        <Spinner size="md" />
        <p className="type-body tabular-nums">{label}</p>
      </EmptyHeader>
    </Empty>
  )
}

function NoMatches() {
  const { t } = useI18n()
  return <EmptyState className="p-3" icon={SearchX} label={t("common.noMatches")} />
}

export {
  NoMatches,
  ContentProgress,
  EmptyState,
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
  EmptyContent,
  EmptyMedia,
}

