import {
  box,
  column,
  flexItem,
  type HitTest,
  type InlineSpan,
  type Node,
  paragraph,
  place,
  shrinkWrap,
  text,
  type TextJustifyMode,
  type TextOverflowWrapMode,
} from "..";

type C = CanvasRenderingContext2D;
type Content = string | readonly InlineSpan<C>[];
export interface Message {
  id: number;
  mine: boolean;
  content: Content;
  quote?: Content;
  recalled?: boolean;
}

const rich: Content = [
  { text: "可以。" },
  { text: "InlineSpan", font: "bold 15px monospace", color: "#6645c9" },
  { text: " 支持混排，像这样切换" },
  { text: "字重", font: "bold 15px system-ui" },
  { text: "和" },
  { text: "文字颜色。", color: "#087f76" },
];
const conversation: Omit<Message, "id">[] = [
  { mine: false, content: "新版的消息列表准备好了，来试试？" },
  { mine: true, content: "先看看长链接怎么换行。" },
  {
    mine: false,
    content: "https://example.com/preview/" + "chat_layout_2026_".repeat(5),
  },
  { mine: true, content: "中英文和代码可以放在同一个气泡里吗？" },
  { mine: false, content: rich },
  { mine: true, quote: rich, content: "引用里也保留了格式，挺好。" },
  {
    mine: false,
    content:
      "点一下消息可以撤回，再点一次就能恢复。\n试着滚动到历史记录，再追加一条消息。",
  },
  { mine: true, content: "好，我再试试一万条消息的场景。" },
];

export function samples(count: number, first = 1): Message[] {
  return Array.from({ length: count }, (_, i) => ({
    id: first + i,
    ...conversation[(first + i - 1) % conversation.length],
  }));
}
export function toggleRecall(item: Message): Message {
  return { ...item, recalled: !item.recalled };
}

interface RowOptions {
  onHit?: (test: HitTest) => void;
  hovered?: () => boolean;
  size?: number;
  justify?: TextJustifyMode | false;
  overflowWrap?: TextOverflowWrapMode;
  maxLines?: number;
}
export function messageRow(item: Message, options: RowOptions = {}): Node<C> {
  const { mine, recalled, quote, content, id } = item;
  const {
    size = 15,
    hovered,
    overflowWrap = "anywhere",
    justify,
    maxLines,
  } = options;
  const align = mine ? "end" : "start";
  const label = text(`${mine ? "我" : "林夏"}   #${id}`, {
    font: "500 12px system-ui",
    lineHeight: 16,
    color: "#64718a",
  });
  const parts: Node<C>[] = [];
  if (!recalled && quote) {
    parts.push(
      flexItem(
        box(
          paragraph(quote, {
            font: "13px system-ui",
            lineHeight: 19,
            color: "#51627a",
            overflowWrap,
            maxLines: 2,
            overflow: "ellipsis",
          }),
          {
            padding: { left: 14, right: 14, top: 10, bottom: 10 },
            radius: 13,
            fill: () => "#ffffffaa",
          },
        ),
        { alignSelf: "stretch" },
      ),
    );
  }
  parts.push(
    recalled
      ? text("已撤回 · 点击恢复", {
          font: "13px system-ui",
          lineHeight: 18,
          color: "#64718a",
          overflow: "ellipsis",
          ellipsisPosition: "middle",
        })
      : paragraph(content, {
          font: `${size}px system-ui`,
          lineHeight: size + 8,
          color: "#192a42",
          justify,
          overflowWrap,
          maxLines,
          overflow: "ellipsis",
        }),
  );
  const bubble = box(column(parts, { gap: 6, alignItems: "start" }), {
    padding: { left: 14, right: 14, top: 10, bottom: 10 },
    radius: 13,
    fill: () => {
      if (hovered?.()) return mine ? "#9fe6d7" : "#e4ebff";
      return recalled ? "#e8edf4" : mine ? "#c5f4e9" : "#fff";
    },
  });
  const body = shrinkWrap(
    column([label, bubble], { gap: 5, alignItems: align }),
    { preferredMinWidth: 120 },
  );
  const row = box(place(body, { align }), {
    padding: { left: mine ? 48 : 18, right: mine ? 18 : 48, top: 8, bottom: 8 },
    onHit: (test) => {
      options.onHit?.(test);
      return true;
    },
  });
  return row;
}
