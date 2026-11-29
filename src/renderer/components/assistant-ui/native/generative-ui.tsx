"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { GenerativeUILibrary } from "@assistant-ui/generative-ui/react";
import { defaultGenerativeUILibrary } from "@assistant-ui/generative-ui/react";
import { GeoMap, type GeoMapPlace } from "./geo-map";
import { MermaidDiagram } from "./mermaid-diagram";
import { useI18n } from '@/i18n';

export interface LocalizedDiagramProps { code: unknown }
function LocalizedDiagram({ code }: LocalizedDiagramProps) {
  const { t } = useI18n();
  return <MermaidDiagram code={typeof code === 'string' ? code : ''} labels={{ expand: t('workbench.expandDiagram'), diagram: t('workbench.diagramLabel'), zoomIn: t('workbench.zoomIn'), zoomOut: t('workbench.zoomOut'), reset: t('workbench.resetZoom'), close: t('common.close'), rendering: t('workbench.renderingDiagram'), error: t('workbench.diagramError') }} />;
}

const markdownBase = defaultGenerativeUILibrary.Markdown!;

const pinsOf = (places: unknown): GeoMapPlace[] =>
  (Array.isArray(places) ? places : []).flatMap((place: unknown, index) => {
    if (place === null || typeof place !== "object") return [];
    const { label, lat, lng, detail } = place as Record<string, unknown>;
    return typeof label === "string" &&
      typeof lat === "number" &&
      typeof lng === "number"
      ? [
          {
            id: String(index),
            label,
            lat,
            lng,
            description: typeof detail === "string" ? detail : undefined,
          },
        ]
      : [];
  });

/** GeoMap renders inside the generative tree, so labels come from a component with the i18n hook. */
interface LocalizedMapProps { places: unknown; route: unknown }
function LocalizedMap({ places, route }: LocalizedMapProps) {
  const { t } = useI18n();
  const pins = pinsOf(places);
  return (
    <GeoMap
      data-aui="map"
      className="max-w-none [&_[data-slot=geo-map-coordinates]]:hidden"
      places={pins}
      labels={{
        mapAria: (count) => t('workbench.mapAria', { count }),
        loading: t('workbench.mapLoading'),
      }}
      routes={
        route && pins.length > 1
          ? [
              {
                id: "route",
                points: pins.map(({ lat, lng }) => [lat, lng] as const),
              },
            ]
          : undefined
      }
    />
  );
}

/** `MarkdownTextPrimitive` cannot be reused here: it reads from message-part context, not a prop string. */
export const styledGenerativeUILibrary: GenerativeUILibrary = {
  ...defaultGenerativeUILibrary,
  Markdown: {
    properties: markdownBase.properties,
    streamProperties: markdownBase.streamProperties,
    description: "A markdown string, rendered with GitHub-flavored markdown.",
    render: ({ value, children }) => (
      <div data-aui="markdown">
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{value ?? ""}</ReactMarkdown>
        {children}
      </div>
    ),
  },
  Diagram: {
    ...defaultGenerativeUILibrary.Diagram!,
    render: ({ code, title }) => (
      <figure data-aui="diagram">
        <LocalizedDiagram code={code} />
        {typeof title === "string" || typeof title === "number" ? (
          <figcaption data-aui="diagram-title">{title}</figcaption>
        ) : null}
      </figure>
    ),
  },
  Map: {
    ...defaultGenerativeUILibrary.Map!,
    render: ({ places, route }) => <LocalizedMap places={places} route={route} />,
  },
};
