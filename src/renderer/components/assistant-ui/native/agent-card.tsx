"use client";

import type { ComponentProps } from "react";
import { BotIcon, CheckIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { field, inkButton, mono, paper } from "./surfaces";

export interface AgentSkill {
  name: string;
  description: string;
}

export function AgentCard({
  name,
  description,
  provider,
  version,
  model,
  endpoint,
  skills,
  connected,
  onConnect,
  connectLabel,
  connectedLabel,
  className,
  ...props
}: Omit<
  ComponentProps<"div">,
  | "children"
  | "name"
  | "description"
  | "provider"
  | "version"
  | "model"
  | "endpoint"
  | "skills"
  | "connected"
  | "onConnect"
> & {
  name: string;
  description: string;
  provider: string;
  version: string;
  model: string;
  endpoint: string;
  skills: readonly AgentSkill[];
  connected: boolean;
  onConnect?: () => void;
  connectLabel?: string | undefined;
  connectedLabel?: string | undefined;
}) {
  return (
    <div
      data-slot="agent-card"
      className={cn(
        paper,
        "flex w-full max-w-sm flex-col gap-3.5 rounded-[var(--radius-lg)] p-4",
        className,
      )}

      {...props}
    >
      <div className="flex items-start gap-3">
        <span className="bg-foreground/[0.05] text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-xl">
          <BotIcon className="size-4" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-baseline gap-2">
            <span className="truncate type-body font-medium">{name}</span>
            <span className={cn(mono, "text-muted-foreground shrink-0")}>
              v{version}
            </span>
          </span>
          <span className="text-muted-foreground truncate type-muted">
            {provider}
          </span>
        </div>
      </div>

      <p className="text-foreground/60 type-muted">
        {description}
      </p>

      <div className="flex flex-col gap-1.5">
        {skills.map((skill) => (
          <div key={skill.name} className="flex items-baseline gap-2">
            <span
              className={cn(
                field,
                mono,
                "text-muted-foreground shrink-0 rounded-md px-1.5 py-0.5",
              )}
            >
              {skill.name}
            </span>
            <span className="text-muted-foreground min-w-0 flex-1 truncate type-muted">
              {skill.description}
            </span>
          </div>
        ))}
      </div>

      <div className="border-foreground/[0.07] flex items-center gap-2 border-t pt-3">
        <span
          className={cn(mono, "text-muted-foreground min-w-0 flex-1 truncate")}
        >
          {endpoint}
        </span>
        <span className={cn(mono, "text-muted-foreground shrink-0")}>
          {model}
        </span>
      </div>

      <button
        type="button"
        onClick={onConnect}
        disabled={connected}
        className={cn(
          connected
            ? cn(field, "text-muted-foreground")
            : cn(inkButton, "justify-center"),
          "flex h-8 items-center justify-center gap-1.5 rounded-full px-3.5 type-body disabled:pointer-events-none",
        )}
      >
        {connected ? (
          <>
            <CheckIcon className="size-3.5 text-success-soft-foreground" />
            {connectedLabel ?? "Connected"}
          </>
        ) : (
          connectLabel ?? "Connect"
        )}
      </button>
    </div>
  );
}
