import {
  type Box,
  box,
  column,
  component,
  type ComponentState,
  type Context,
  createComponentState,
  custom,
  flexItem,
  type HitTest,
  type InlineSpan,
  type MultilineTextOptions,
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

interface MessageUI {
  liked: ComponentState<boolean>;
  expanded: ComponentState<boolean>;
}
const states = new WeakMap<Message, MessageUI>();
function messageUI(item: Message): MessageUI {
  let ui = states.get(item);
  if (!ui) {
    ui = {
      liked: createComponentState<boolean>(false, Number),
      expanded: createComponentState<boolean>(false, Number),
    };
    states.set(item, ui);
  }
  return ui;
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
  const next = { ...item, recalled: !item.recalled };
  const ui = states.get(item);
  if (ui) states.set(next, ui);
  return next;
}

function expandableBody(
  content: Content,
  style: MultilineTextOptions<C>,
  state: ComponentState<boolean>,
  animated?: () => boolean,
): Node<C> {
  type BodyBox = Box & {
    body: Node<C>;
    visibleHeight: number;
    button: Node<C>;
    buttonWidth: number;
  };
  let body: Node<C> | undefined;
  return component({
    state,
    animation: "layout",
    build(scope) {
      if (body) return body;
      const full = paragraph(content, { ...style, maxLines: undefined });
      const short = paragraph(content, { ...style, overflow: "ellipsis" });
      const limit = Math.max(1, Math.trunc(style.maxLines!)) * style.lineHeight;
      const control = (label: string) =>
        box(
          text(label, {
            font: "13px system-ui",
            lineHeight: 18,
            color: "#087f76",
          }),
          {
            padding: { left: 4, right: 4, top: 4, bottom: 4 },
            onHit(test) {
              if (test.type !== "click") return false;
              scope.set(!scope.value, { duration: animated?.() ? 220 : 0 });
              return true;
            },
          },
        );
      const expand = control("展开"),
        collapse = control("收起");
      function measure(ctx: Context<C>): Box | BodyBox {
        const constraints = ctx.constraints;
        const width = constraints?.maxWidth;
        const size = ctx.measureNode(full, constraints);
        if (
          !width ||
          width <= 0 ||
          !Number.isFinite(width) ||
          size.height <= limit
        )
          return size;
        const summary = ctx.measureNode(short, constraints);
        const button = scope.value ? collapse : expand;
        const buttonSize = ctx.measureNode(button, constraints);
        const visibleHeight =
          summary.height + (size.height - summary.height) * scope.sample;
        return {
          width,
          height: visibleHeight + 4 + buttonSize.height,
          visibleHeight,
          body: scope.sample === 0 ? short : full,
          button,
          buttonWidth: buttonSize.width,
        };
      }
      return (body = custom({
        children: [full, short, expand, collapse],
        measure,
        minContent(ctx) {
          const size = measure(ctx);
          return "button" in size
            ? size
            : ctx.measureMinContentNode(full, ctx.constraints);
        },
        paint(ctx, x, y, size) {
          if (!("button" in size))
            return ctx.drawNode(full, x, y, ctx.constraints);
          const layout = size as Readonly<BodyBox>;
          const active = ctx.with((g) => {
            g.beginPath();
            g.rect(x, y, size.width, layout.visibleHeight);
            g.clip();
            return ctx.drawNode(layout.body, x, y, ctx.constraints);
          });
          return (
            ctx.drawNode(
              layout.button,
              x,
              y + layout.visibleHeight + 4,
              ctx.constraints,
            ) || active
          );
        },
        hit(ctx, test, size) {
          if (!("button" in size)) return false;
          const { button, buttonWidth, visibleHeight } =
            size as Readonly<BodyBox>;
          const top = visibleHeight + 4;
          return (
            test.x >= 0 &&
            test.x < buttonWidth &&
            test.y >= top &&
            test.y < size.height &&
            ctx.hittestNode(
              button,
              { ...test, y: test.y - top },
              ctx.constraints,
            )
          );
        },
      }));
    },
  });
}

interface RowOptions {
  animated?: () => boolean;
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
  if (recalled) {
    parts.push(
      text("已撤回 · 点击恢复", {
        font: "13px system-ui",
        lineHeight: 18,
        color: "#64718a",
        overflow: "ellipsis",
        ellipsisPosition: "middle",
      }),
    );
  } else {
    const ui = messageUI(item);
    const style: MultilineTextOptions<C> = {
      font: `${size}px system-ui`,
      lineHeight: size + 8,
      color: "#192a42",
      justify,
      overflowWrap,
      overflow: "ellipsis",
    };
    parts.push(
      maxLines !== undefined && Number.isFinite(maxLines) && maxLines > 0
        ? expandableBody(
            content,
            { ...style, maxLines },
            ui.expanded,
            options.animated,
          )
        : paragraph(content, style),
    );
    parts.push(
      flexItem(
        component({
          state: ui.liked,
          build(scope) {
            return box(
              text(scope.value ? "赞 1" : "赞 0", {
                font: "13px system-ui",
                lineHeight: 18,
                color: "#192a42",
              }),
              {
                padding: { left: 8, right: 8, top: 4, bottom: 4 },
                radius: 13,
                fill: () => `rgba(8,127,118,${0.08 + 0.24 * scope.sample})`,
                onHit(test) {
                  if (test.type !== "click") return false;
                  scope.set(!scope.value, {
                    duration: options.animated?.() ? 160 : 0,
                  });
                  return true;
                },
              },
            );
          },
        }),
        { alignSelf: align },
      ),
    );
  }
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
