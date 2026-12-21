"use client";

import { EmptyState } from "@/components/ui/empty";
import { notifyError } from "@/components/primitives/notify";
import { Workflow } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useToolbar } from "../core/context";
import { cn } from "../ui/utils";
import { cache, renderCached, useMermaidTheme } from "./render";

const RENDER_DELAY = 300;

interface RenderState {
  failed?: boolean;
  key: string;
  svg?: string;
}

export interface MermaidPreviewProps {
  className?: string;
  value: string | null;
}

export const MermaidPreview = ({ className, value }: MermaidPreviewProps) => {
  const source = value?.trim() ?? "";
  const theme = useMermaidTheme();
  const { labels } = useToolbar();
  const key = `${theme}\n${source}`;
  const [state, setState] = useState<RenderState>(() => ({
    key,
    svg: cache.get(key),
  }));
  const rendered = useRef(Boolean(state.svg));

  useEffect(() => {
    if (!source) {
      return;
    }
    if (cache.has(key)) {
      rendered.current = true;
      return;
    }
    let cancelled = false;
    const timer = setTimeout(
      async () => {
        try {
          const svg = await renderCached(source, theme);
          if (!cancelled) {
            rendered.current = true;
            setState({ key, svg });
          }
        } catch (error) {
          if (!cancelled) {
            notifyError(labels.diagramError, { cause: error });
            setState((current) => ({ failed: true, key, svg: current.svg }));
          }
        }
      },
      rendered.current ? RENDER_DELAY : 0
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [key, source, theme, labels.diagramError]);

  if (!source) {
    return (
      <EmptyState className={cn("ext-mermaid-empty min-h-32", className)} icon={Workflow} label={labels.emptyDiagram} />
    );
  }

  const failed = state.key === key && state.failed;
  const svg = cache.get(key) ?? state.svg;

  if (!svg) {
    return (
      <div className={cn("ext-mermaid-fallback", className)}>
        {!failed && <output className="block px-4 pt-3 type-muted">{labels.renderingDiagram}</output>}
        <pre className="m-0 bg-transparent p-4 font-mono text-xs overflow-x-auto">
          <code>{source}</code>
        </pre>
      </div>
    );
  }

  return (
    <div className={cn("ext-mermaid-preview flex flex-col", className)}>
      <div
        className={cn(
          "ext-mermaid-svg flex justify-center overflow-auto p-4 [&_svg]:h-auto [&_svg]:max-w-full",
          failed && "opacity-50"
        )}
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    </div>
  );
};
