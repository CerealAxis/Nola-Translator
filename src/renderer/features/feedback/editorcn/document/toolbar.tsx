"use client";

import { RichTextEditor } from "@editorcn/editor";
import type { Editor } from "@tiptap/react";
import {
  AlignLeft,
  Ban,
  ChevronDown,
  Code2,
  Image as ImageIcon,
  IndentDecrease,
  IndentIncrease,
  ListTodo,
  Minus,
  Plus,
  Quote,
  Table as TableIcon,
  Video,
} from "lucide-react";

import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "./menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n";

import {
  RADIO_ITEM_CLASS,
  ALIGNMENTS,
  FONTS,
  HIGHLIGHTS,
  TEXT_COLORS,
  TEXT_STYLES,
} from "./constants";
import type { EditorSnapshot } from "./utils";

const TextStyleMenu = ({
  editor,
  value,
}: {
  editor: Editor | null;
  value: string;
}) => {
  const { t } = useI18n();
  const styleLabel = (level: string) => level === "0" ? t("feedback.editor.paragraph") : t("feedback.editor.heading", { level });
  return (
  <DropdownMenu>
    <RichTextEditor.Tooltip label={styleLabel(value)}>
      <DropdownMenuTrigger
        className={cn(
          buttonVariants({
            className: "h-8 w-[6.5rem] justify-between px-2 text-[13px]",
            size: "sm",
            variant: "bare",
          })
        )}
      >
        {styleLabel(value)}
        <ChevronDown className="text-muted-foreground size-3.5" />
      </DropdownMenuTrigger>
    </RichTextEditor.Tooltip>
    <DropdownMenuContent align="start" className="min-w-32 p-1">
      <DropdownMenuRadioGroup
        className="flex flex-col gap-0.5"
        value={value}
        onValueChange={(next) => {
          const level = Number(next) as 0 | 1 | 2 | 3;
          const chain = editor?.chain().focus();
          (level ? chain?.setHeading({ level }) : chain?.setParagraph())?.run();
        }}
      >
        {TEXT_STYLES.map((style) => (
          <DropdownMenuRadioItem
            key={style.value}
            className={cn(RADIO_ITEM_CLASS, style.className)}
            value={style.value}
          >
            {styleLabel(style.value)}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>
  );
};

const AlignMenu = ({
  editor,
  value,
}: {
  editor: Editor | null;
  value: string;
}) => {
  const { t } = useI18n();
  const Icon = ALIGNMENTS.find((a) => a.value === value)?.Icon ?? AlignLeft;
  return (
    <DropdownMenu>
      <RichTextEditor.Tooltip label={t("feedback.editor.alignment")}>
        <DropdownMenuTrigger
          aria-label={t("feedback.editor.alignment")}
          className={cn(
            buttonVariants({
              className: "text-muted-foreground h-8 gap-0.5 px-1.5",
              size: "sm",
              variant: "bare",
            })
          )}
        >
          <Icon />
          <ChevronDown className="size-3!" />
        </DropdownMenuTrigger>
      </RichTextEditor.Tooltip>
      <DropdownMenuContent align="end" className="min-w-28 p-1">
        <DropdownMenuRadioGroup
          className="flex flex-col gap-0.5"
          value={value}
          onValueChange={(next) =>
            editor?.chain().focus().setTextAlign(next).run()
          }
        >
          {ALIGNMENTS.map(({ Icon: ItemIcon, value: v }) => (
            <DropdownMenuRadioItem key={v} className={RADIO_ITEM_CLASS} value={v}>
              <ItemIcon />
              {t(`feedback.editor.${v}`)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

const FontMenu = ({
  editor,
  value,
}: {
  editor: Editor | null;
  value: string;
}) => {
  const { t } = useI18n();
  const fontLabels = { Sans: t("feedback.editor.sans"), Serif: t("feedback.editor.serif"), Mono: t("feedback.editor.mono") };
  return (
  <DropdownMenu>
    <RichTextEditor.Tooltip label={t("feedback.editor.font")}>
      <DropdownMenuTrigger
        aria-label={t("feedback.editor.font")}
        className={cn(
          buttonVariants({
            className: "h-8 w-[4.5rem] justify-between px-2 text-[13px]",
            size: "sm",
            variant: "bare",
          })
        )}
      >
        <span style={{ fontFamily: value || undefined }}>
          {fontLabels[FONTS.find((f) => f.value === value)?.label ?? "Sans"]}
        </span>
        <ChevronDown className="text-muted-foreground size-3.5" />
      </DropdownMenuTrigger>
    </RichTextEditor.Tooltip>
    <DropdownMenuContent align="start" className="min-w-28 p-1">
      <DropdownMenuRadioGroup
        className="flex flex-col gap-0.5"
        value={value}
        onValueChange={(next) => {
          const chain = editor?.chain().focus();
          (next ? chain?.setFontFamily(next) : chain?.unsetFontFamily())?.run();
        }}
      >
        {FONTS.map((font) => (
          <DropdownMenuRadioItem
            key={fontLabels[font.label]}
            className={RADIO_ITEM_CLASS}
            style={{ fontFamily: font.value || undefined }}
            value={font.value}
          >
            {font.label}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>
  );
};

const Swatch = ({
  active,
  color,
  label,
  onClick,
}: {
  active: boolean;
  color?: string;
  label: string;
  onClick: () => void;
}) => (
  <button
    aria-label={label}
    aria-pressed={active}
    className={cn(
      "relative flex size-6 items-center justify-center rounded-full border transition-transform active:scale-96",
      active && "ring-ring ring-2 ring-offset-1 ring-offset-background"
    )}
    onClick={onClick}
    style={{ background: color }}
    title={label}
    type="button"
  >
    {!color && <Ban className="text-muted-foreground size-3.5" />}
  </button>
);

const ColorMenu = ({
  editor,
  highlight,
  text,
}: {
  editor: Editor | null;
  highlight?: string;
  text?: string;
}) => {
  const { t } = useI18n();
  const colorNames = [t("feedback.editor.gray"), t("feedback.editor.red"), t("feedback.editor.orange"), t("feedback.editor.green"), t("feedback.editor.blue"), t("feedback.editor.purple")];
  const highlightNames = [t("feedback.editor.yellow"), t("feedback.editor.green"), t("feedback.editor.blue"), t("feedback.editor.pink"), t("feedback.editor.purple")];
  return (
  <Popover>
    <RichTextEditor.Tooltip label={t("feedback.editor.textColor")}>
      <PopoverTrigger
        aria-label={t("feedback.editor.textColor")}
        className={cn(
          buttonVariants({
            className: "h-8 px-1.5",
            size: "sm",
            variant: "bare",
          })
        )}
      >
        <svg
          aria-hidden="true"
          className="size-4"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          viewBox="0 0 24 24"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path d="m6 16 6-12 6 12" />
          <path d="M8 12h8" />
          <path
            d="M4 20h16"
            stroke={highlight ?? text ?? "currentColor"}
            strokeWidth={3}
          />
        </svg>
      </PopoverTrigger>
    </RichTextEditor.Tooltip>
    <PopoverContent align="start" className="w-auto space-y-3 p-3">
      <div>
        <p className="text-muted-foreground mb-2 text-xs">{t("feedback.editor.text")}</p>
        <div className="flex gap-1.5">
          <Swatch
            active={!text}
            label={t("feedback.editor.defaultColor")}
            onClick={() => editor?.chain().focus().unsetColor().run()}
          />
          {TEXT_COLORS.map(({ value }, index) => (
            <Swatch
              key={value}
              active={text === value}
              color={value}
              label={colorNames[index]}
              onClick={() => editor?.chain().focus().setColor(value).run()}
            />
          ))}
        </div>
      </div>
      <div>
        <p className="text-muted-foreground mb-2 text-xs">{t("feedback.editor.highlight")}</p>
        <div className="flex gap-1.5">
          <Swatch
            active={!highlight}
            label={t("feedback.editor.noHighlight")}
            onClick={() => editor?.chain().focus().unsetHighlight().run()}
          />
          {HIGHLIGHTS.map(({ value }, index) => (
            <Swatch
              key={value}
              active={highlight === value}
              color={value}
              label={highlightNames[index]}
              onClick={() =>
                editor?.chain().focus().setHighlight({ color: value }).run()
              }
            />
          ))}
        </div>
      </div>
    </PopoverContent>
  </Popover>
  );
};

const InsertMenu = ({ editor, onImage, onVideo }: { editor: Editor | null; onImage: () => void; onVideo: () => void }) => {
  const { t } = useI18n();
  const insertLabel = t("feedback.insertMenu.label");
  const run = (command: (chain: ReturnType<Editor["chain"]>) => void) => {
    if (editor) {
      command(editor.chain().focus());
    }
  };
  const items = [
    {
      Icon: ImageIcon,
      label: t("feedback.insertMenu.image"),
      onSelect: onImage,
    },
    {
      Icon: Video,
      label: t("feedback.insertMenu.video"),
      onSelect: onVideo,
    },
    {
      Icon: TableIcon,
      label: t("feedback.insertMenu.table"),
      onSelect: () =>
        run((c) =>
          c.insertTable({ cols: 3, rows: 3, withHeaderRow: true }).run()
        ),
    },
    {
      Icon: Quote,
      label: t("feedback.insertMenu.quote"),
      onSelect: () => run((c) => c.toggleBlockquote().run()),
    },
    {
      Icon: Code2,
      label: t("feedback.insertMenu.codeBlock"),
      onSelect: () => run((c) => c.toggleCodeBlock().run()),
    },
    {
      Icon: Minus,
      label: t("feedback.insertMenu.divider"),
      onSelect: () => run((c) => c.setHorizontalRule().run()),
    },
  ];
  return (
    <DropdownMenu>
      <RichTextEditor.Tooltip label={insertLabel}>
        <DropdownMenuTrigger
          className={cn(
            buttonVariants({
              className: "h-8 gap-1 px-2 text-[13px]",
              size: "sm",
              variant: "bare",
            })
          )}
        >
          <Plus className="size-4" />
          {insertLabel}
          <ChevronDown className="text-muted-foreground size-3.5" />
        </DropdownMenuTrigger>
      </RichTextEditor.Tooltip>
      <DropdownMenuContent align="end" className="min-w-36 p-1">
        {items.map(({ Icon, label, onSelect }) => (
          <DropdownMenuItem
            key={label}
            className="rounded-md py-1 text-[13px] [&_svg]:size-3.5!"
            onClick={onSelect}
          >
            <Icon />
            {label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

const ListControls = ({
  editor,
  state,
}: {
  editor: Editor | null;
  state: EditorSnapshot | null;
}) => {
  const { t } = useI18n();
  const listCommand = (command: "liftListItem" | "sinkListItem") => {
    const chain = editor?.chain().focus();
    (editor?.can()[command]("listItem")
      ? chain?.[command]("listItem")
      : chain?.[command]("taskItem")
    )?.run();
  };
  return (
    <RichTextEditor.ControlsGroup>
      <RichTextEditor.BulletList />
      <RichTextEditor.OrderedList />
      <RichTextEditor.Control
        active={state?.taskList}
        aria-label={t("feedback.editor.taskList")}
        title={t("feedback.editor.taskList")}
        onClick={() => editor?.chain().focus().toggleTaskList().run()}
      >
        <ListTodo className="size-4" />
      </RichTextEditor.Control>
      <RichTextEditor.Control
        aria-label={t("feedback.editor.outdent")}
        disabled={!state?.canOutdent}
        title={t("feedback.editor.outdent")}
        onClick={() => listCommand("liftListItem")}
      >
        <IndentDecrease className="size-4" />
      </RichTextEditor.Control>
      <RichTextEditor.Control
        aria-label={t("feedback.editor.indent")}
        disabled={!state?.canIndent}
        title={t("feedback.editor.indent")}
        onClick={() => listCommand("sinkListItem")}
      >
        <IndentIncrease className="size-4" />
      </RichTextEditor.Control>
      <AlignMenu editor={editor} value={state?.align ?? "left"} />
    </RichTextEditor.ControlsGroup>
  );
};

export const Toolbar = ({
  editor,
  state,
  onImage,
  onVideo,
}: {
  editor: Editor | null;
  state: EditorSnapshot | null;
  onImage: () => void;
  onVideo: () => void;
}) => (
  <RichTextEditor.Toolbar className="nola-feedback-toolbar flex-nowrap! justify-start! overflow-x-auto! overflow-y-hidden! rounded-xl! border! mask-none! px-1.5! py-1! [&>*]:shrink-0">
    <RichTextEditor.ControlsGroup>
      <RichTextEditor.Undo />
      <RichTextEditor.Redo />
    </RichTextEditor.ControlsGroup>
    <RichTextEditor.ControlsGroup>
      <TextStyleMenu editor={editor} value={state?.heading ?? "0"} />
      <FontMenu editor={editor} value={state?.font ?? ""} />
    </RichTextEditor.ControlsGroup>
    <RichTextEditor.ControlsGroup>
      <RichTextEditor.Bold />
      <RichTextEditor.Italic />
      <RichTextEditor.Underline />
      <RichTextEditor.Strikethrough />
      <RichTextEditor.Code />
      <ColorMenu
        editor={editor}
        highlight={state?.highlight}
        text={state?.color}
      />
      <RichTextEditor.Link />
      <RichTextEditor.Superscript />
      <RichTextEditor.Subscript />
      <RichTextEditor.ClearFormatting />
    </RichTextEditor.ControlsGroup>
    <span aria-hidden className="bg-border mx-1 h-4 w-px" />
    <ListControls editor={editor} state={state} />
    <RichTextEditor.ControlsGroup>
      <InsertMenu editor={editor} onImage={onImage} onVideo={onVideo} />
    </RichTextEditor.ControlsGroup>
  </RichTextEditor.Toolbar>
);
