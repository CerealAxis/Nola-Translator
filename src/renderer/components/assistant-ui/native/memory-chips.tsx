"use client";

import type { ComponentProps } from "react";
import { BrainIcon, XIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { field, ghostButton, mono } from "./surfaces";

export type MemoryChange = "added" | "updated" | "existing";

export interface MemoryChip {
  id: string;
  text: string;
  change: MemoryChange;
}

export interface MemoryChipsLabels {
  memory?: string | undefined;
  remembered?: ((count: number) => string) | undefined;
  forget?: ((text: string) => string) | undefined;
}

export function MemoryChips({
  chips,
  onForget,
  labels,
  className,
  ...props
}: Omit<ComponentProps<"div">, "children" | "chips" | "onForget"> & {
  chips: readonly MemoryChip[];
  onForget?: (id: string) => void;
  labels?: MemoryChipsLabels | undefined;
}) {
  const fresh = chips.filter((chip) => chip.change !== "existing").length;

  return (
    <div
      data-slot="memory-chips"
      className={cn("flex w-full max-w-sm flex-col gap-2", className)}

      {...props}
    >
      <div className="flex items-center gap-1.5">
        <BrainIcon className="text-muted-foreground size-3.5" />
        <span className={cn(mono, "text-muted-foreground")}>
          {fresh > 0 ? (labels?.remembered ?? ((count) => `remembered ${count}`))(fresh) : (labels?.memory ?? "memory")}
        </span>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {chips.map((chip) => (
          <span
            key={chip.id}
            className={cn(
              "fade-in zoom-in-95 animate-in fill-mode-both group flex items-center gap-1 rounded-full py-1 pr-1 pl-2.5 type-muted duration-300",
              chip.change === "existing"
                ? cn(field, "text-muted-foreground")
                : "bg-primary/12 text-accent-foreground dark:bg-primary/15 dark:text-primary",
            )}
          >
            {chip.text}
            {onForget && (
              <button
                type="button"
                aria-label={(labels?.forget ?? ((text) => `Forget "${text}"`))(chip.text)}
                onClick={() => onForget(chip.id)}
                className={cn(ghostButton, "size-4")}
              >
                <XIcon className="size-2.5" />
              </button>
            )}
          </span>
        ))}
      </div>
    </div>
  );
}
