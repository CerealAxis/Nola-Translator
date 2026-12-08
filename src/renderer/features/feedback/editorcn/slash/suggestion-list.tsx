import type {
  SuggestionKeyDownProps,
  SuggestionProps,
} from "@tiptap/suggestion";
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useState,
  useRef,
} from "react";

import { useI18n } from "@/i18n";
import { DEFAULT_ICONS, type BlockEditorIcons, type SlashCommandSuggestionItem } from "@editorcn/block-editor";
import {
  SlashMenu,
  SlashMenuList,
  SlashMenuItem,
  SlashMenuSearch,
  SlashMenuSearchInput,
} from "./ui";

const ICON_KEYS_BY_ID: Record<
  string,
  Extract<keyof BlockEditorIcons, `slash${string}`>
> = {
  blockquote: "slashBlockquoteIcon",
  bulletList: "slashBulletListIcon",
  callout: "slashCalloutIcon",
  codeBlock: "slashCodeBlockIcon",
  divider: "slashDividerIcon",
  exportMarkdown: "slashExportMarkdownIcon",
  image: "slashImageIcon",
  importMarkdown: "slashImportMarkdownIcon",
  orderedList: "slashOrderedListIcon",
  table: "slashTableIcon",
  taskList: "slashTaskListIcon",
  text: "slashTextIcon",
  toggle: "slashToggleIcon",
};

const getItemIcon = (
  item: SlashCommandSuggestionItem,
  icons: BlockEditorIcons
) => {
  if (item.icon) {
    return item.icon;
  }
  const key = ICON_KEYS_BY_ID[item.id];
  return key ? icons[key] : icons.fallbackIcon;
};

const GROUP_BY_ID: Record<string, string> = {
  blockquote: "Basic blocks",
  bulletList: "Basic blocks",
  callout: "Basic blocks",
  codeBlock: "Basic blocks",
  divider: "Basic blocks",
  emoji: "Insert",
  exportMarkdown: "Markdown",
  h1: "Basic blocks",
  h2: "Basic blocks",
  h3: "Basic blocks",
  image: "Insert",
  video: "Insert",
  importMarkdown: "Markdown",
  mermaid: "Insert",
  orderedList: "Basic blocks",
  table: "Insert",
  taskList: "Basic blocks",
  text: "Basic blocks",
  toggle: "Basic blocks",
};

const getItemGroup = (item: SlashCommandSuggestionItem) =>
  item.group ?? GROUP_BY_ID[item.id] ?? "More";

interface SlashMenuGroup {
  label: string;
  items: { item: SlashCommandSuggestionItem; index: number }[];
}

const groupItems = (items: SlashCommandSuggestionItem[]) => {
  const labels = [...new Set(items.map(getItemGroup))];
  const ordered = labels.flatMap((label) =>
    items.filter((item) => getItemGroup(item) === label)
  );
  return labels.map(
    (label): SlashMenuGroup => ({
      items: ordered
        .map((item, index) => ({ index, item }))
        .filter(({ item }) => getItemGroup(item) === label),
      label,
    })
  );
};

export type SuggestionListProps = SuggestionProps<
  SlashCommandSuggestionItem,
  unknown
>;

export interface SuggestionListHandle {
  onKeyDown: (props: SuggestionKeyDownProps) => boolean;
}

const SuggestionList = forwardRef<SuggestionListHandle, SuggestionListProps>(
  (props, ref) => {
    const icons = DEFAULT_ICONS;
    const { t } = useI18n();
    const groupLabels: Record<string, string> = {
      "Basic blocks": t("feedback.editor.basic"),
      Insert: t("feedback.insertMenu.label"),
      More: t("feedback.editor.more"),
      Markdown: "Markdown",
    };
    const [selectedIndex, setSelectedIndex] = useState(0);
    const [searchQuery, setSearchQuery] = useState("");
    const scrollContainerRef = useRef<HTMLDivElement>(null);

    const query = searchQuery.trim().toLowerCase();
    const groups = groupItems(
      props.items.filter(
        (item) =>
          item.title.toLowerCase().includes(query) ||
          item.description?.toLowerCase().includes(query) ||
          item.keywords.some((keyword) => keyword.includes(query))
      )
    );
    const filteredItems = groups.flatMap((group) =>
      group.items.map(({ item }) => item)
    );

    const selectItem = (index: number) => {
      const item = filteredItems[index];
      if (!item) {
        return;
      }
      props.command(item);
    };

    const upHandler = () => {
      setSelectedIndex(
        (selectedIndex + filteredItems.length - 1) % filteredItems.length
      );
    };

    const downHandler = () => {
      setSelectedIndex((selectedIndex + 1) % filteredItems.length);
    };

    const enterHandler = () => {
      selectItem(selectedIndex);
    };

    // Reset selection when items or search query changes
    const [prevResetKey, setPrevResetKey] = useState({
      count: filteredItems.length,
      query: searchQuery,
    });
    if (
      prevResetKey.count !== filteredItems.length ||
      prevResetKey.query !== searchQuery
    ) {
      setPrevResetKey({
        count: filteredItems.length,
        query: searchQuery,
      });
      setSelectedIndex(0);
    }

    // Ensure the selected item remains visible in the scrollable area
    useEffect(() => {
      if (!scrollContainerRef.current) {
        return;
      }
      const selectedElement = scrollContainerRef.current.querySelector(
        `[data-index="${selectedIndex}"]`
      );
      if (selectedElement) {
        selectedElement.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
        });
      }
    }, [selectedIndex]);

    // Handle keyboard events originating from the Tiptap editor
    useImperativeHandle(ref, () => ({
      onKeyDown: ({ event }) => {
        if (!filteredItems.length) return false;
        if (event.key === "ArrowUp") {
          upHandler();
          return true;
        }
        if (event.key === "ArrowDown") {
          downHandler();
          return true;
        }
        if (event.key === "Enter") {
          enterHandler();
          return true;
        }
        return false;
      },
    }));

    return (
      <SlashMenu>
        {/* Search Header */}
        <SlashMenuSearch>
          {icons.searchIcon}
          <SlashMenuSearchInput
            aria-label={t("feedback.editor.search")}
            placeholder={t("feedback.editor.search")}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            // If the user clicks into the input, let them use arrows/enter here too
            onKeyDown={(e) => {
              if (e.key === "ArrowUp") {
                e.preventDefault();
                upHandler();
              }
              if (e.key === "ArrowDown") {
                e.preventDefault();
                downHandler();
              }
              if (e.key === "Enter") {
                e.preventDefault();
                enterHandler();
              }
            }}
          />
        </SlashMenuSearch>

        {/* Scrollable List */}
        <SlashMenuList ref={scrollContainerRef}>
          {filteredItems.length > 0 ? (
            groups.map((group) => (
              <div
                key={group.label}
                className="block-editor-slash-menu-group flex flex-col not-first:mt-1"
              >
                <div className="block-editor-slash-menu-group-label px-2 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">
                  {groupLabels[group.label] ?? group.label}
                </div>
                {group.items.map(({ item, index }) => (
                  <SlashMenuItem
                    key={item.id}
                    data-index={index}
                    selected={index === selectedIndex}
                    onClick={() => selectItem(index)}
                    onMouseEnter={() => setSelectedIndex(index)}
                  >
                    <span className="block-editor-slash-menu-item-icon flex size-4 text-muted-foreground [transition:color_150ms_ease-out] [&_svg]:size-full shrink-0 items-center justify-center">
                      {getItemIcon(item, icons)}
                    </span>
                    <span className="block-editor-slash-menu-item-label truncate">
                      {item.title}
                    </span>
                  </SlashMenuItem>
                ))}
              </div>
            ))
          ) : (
            <div className="block-editor-slash-menu-empty px-2 py-6 text-center text-sm text-muted-foreground">
              {t("feedback.editor.noResults", { query: searchQuery })}
            </div>
          )}
        </SlashMenuList>
      </SlashMenu>
    );
  }
);
SuggestionList.displayName = "SuggestionList";

export default SuggestionList;
