import {
  DebugRenderer,
  type HitTest,
  initRenderFeedback,
  ListRenderer,
  ListState,
  type TextJustifyMode,
  type TextOverflowWrapMode,
} from "..";
import { type Message, messageRow, samples, toggleRecall } from "./messages";

const el = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const input = (id: string) => el<HTMLInputElement>(id);
const select = (id: string) => el<HTMLSelectElement>(id).value;
const canvas = el<HTMLCanvasElement>("chat");
const ctx = canvas.getContext("2d")!;
const preview = el<HTMLCanvasElement>("node");
const debug = new DebugRenderer(preview.getContext("2d")!, {});
const feedback = initRenderFeedback();
const index = input("index");
let pending = new WeakSet<Message>();
const pendingUpdates = new Set<Message>();
let pendingSelection: Message | undefined;
let list = new ListState<Message>();
let renderer: ListRenderer<CanvasRenderingContext2D, Message>;
let hovered: number | undefined;
let nextId = 1;
let scheduled = false;

function requestDraw() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(draw);
}
function report(message: string) {
  el("status").textContent = message;
  requestDraw();
}
function typography() {
  const justify = select("justify");
  return {
    size: input("size").valueAsNumber,
    maxLines: Number(select("lines")) || undefined,
    overflowWrap: select("wrap") as TextOverflowWrapMode,
    justify:
      justify === "off" ? (false as const) : (justify as TextJustifyMode),
  };
}
function padding() {
  const top = input("padding").valueAsNumber;
  return { top, bottom: top };
}
function buildRenderer() {
  const options = typography();
  renderer = new ListRenderer(ctx, {
    list,
    padding: padding(),
    anchorMode: select("anchor") as "top" | "bottom",
    underflowAlign: select("underflow") as "top" | "bottom",
    renderItem: (item: Message) =>
      messageRow(item, {
        ...options,
        hovered: () => hovered === item.id,
        onHit: ({ type }) => {
          hovered = item.id;
          if (type !== "hover") mutate(item, type === "auxclick");
        },
      }),
  });
  hovered = undefined;
  requestDraw();
}
function fit(surface: HTMLCanvasElement) {
  const { clientWidth: w, clientHeight: h } = surface;
  const width = Math.round(w * devicePixelRatio),
    height = Math.round(h * devicePixelRatio);
  if (!w || !h || (surface.width === width && surface.height === height))
    return;
  surface.width = width;
  surface.height = height;
  surface.getContext("2d")!.setTransform(width / w, 0, 0, height / h, 0, 0);
}
function inspect(item?: Message) {
  el("feedback").textContent = Object.entries(feedback)
    .map(([key, value]) => {
      const text =
        typeof value === "boolean"
          ? String(value)
          : Number.isNaN(value)
            ? "—"
            : String(+value.toFixed(3));
      return `${key.padEnd(21)}${text}`;
    })
    .join("\n");
  preview.hidden = !item;
  if (!item) {
    el("measurement").textContent = "暂无目标";
    return;
  }
  const node = messageRow(item, typography());
  const { width, height } = debug.measureNode(node);
  preview.style.height = `${Math.min(2048, Math.ceil(height))}px`;
  fit(preview);
  debug.draw(node);
  el("measurement").textContent = `#${item.id} · ${width} × ${height} px`;
}
function draw() {
  scheduled = false;
  fit(canvas);
  if (renderer.render(feedback)) requestDraw();
  pendingUpdates.clear();
  const selected = pendingSelection;
  pendingSelection = undefined;
  if (selected) {
    const i = list.indexOf(selected);
    if (i >= 0) index.value = String(i);
  }
  const { clientWidth: w, clientHeight: h } = canvas;
  if (input("overlay").checked) {
    const { top = 0, bottom = 0 } = renderer.padding;
    ctx.fillStyle = "#7358db24";
    ctx.fillRect(0, 0, w, top);
    ctx.fillRect(0, h - bottom, w, bottom);
  }
  const count = list.length;
  const item = list.at(index.valueAsNumber);
  index.max = String(Math.max(count - 1, 0));
  el("target").textContent = item ? `#${item.id}` : "无有效目标";
  el("recall").textContent = item?.recalled ? "恢复" : "撤回";
  for (const id of ["recall", "remove", "jump"])
    el<HTMLButtonElement>(id).disabled = !item || pending.has(item);
  el("viewport").textContent = `${w} × ${h}`;
  el("empty").hidden = count > 0;
  el("total").textContent = String(count);
  el("range").textContent = count
    ? `${feedback.minIdx}–${feedback.maxIdx}`
    : "—";
  el("offset").textContent = `${list.offset.toFixed(1)}px`;
  el("edges").textContent =
    [
      feedback.canAutoFollowTop && "顶部",
      feedback.canAutoFollowBottom && "底部",
    ]
      .filter(Boolean)
      .join(" / ") || "—";
  if (!el("debug").hidden) inspect(item);
}

const animated = () => input("animate").checked;
function mutate(item: Message, remove: boolean) {
  pendingSelection = undefined;
  const i = list.indexOf(item);
  if (i < 0 || pending.has(item) || pendingUpdates.has(item)) return;
  index.value = String(remove ? Math.max(0, Math.min(i, list.length - 2)) : i);
  const animation = { duration: animated() ? 280 : 0 };
  if (remove) {
    pending.add(item);
    list.delete(item, animation);
  } else {
    pendingUpdates.add(item);
    list.update(item, toggleRecall(item), animation);
  }
  report(
    `${remove ? "删除" : item.recalled ? "恢复" : "撤回"}消息 #${item.id}`,
  );
}
function insert(count: number, before = false, content?: string) {
  const items: Message[] = content
    ? [{ id: nextId, mine: true, content }]
    : samples(count, nextId);
  nextId += count;
  const options = {
    duration: animated() ? 220 : 0,
    autoFollow: input("follow").checked,
  };
  pendingSelection = before ? items[0] : items[items.length - 1];
  if (before) list.unshiftAll(items, options);
  else list.pushAll(items, options);
  report(`${before ? "前插" : "追加"} ${count} 条消息`);
}
let timer: number | undefined;
function stream(enabled: boolean) {
  window.clearInterval(timer);
  timer = enabled ? window.setInterval(() => insert(1), 1000) : undefined;
  el("stream").setAttribute("aria-pressed", String(enabled));
  el("stream").textContent = enabled ? "停止接收" : "连续接收";
}
function reset(count = Number(select("scene"))) {
  stream(false);
  pending = new WeakSet<Message>();
  pendingUpdates.clear();
  pendingSelection = undefined;
  list = new ListState(samples(count));
  nextId = count + 1;
  index.value = String(Math.max(0, count - 1));
  buildRenderer();
  report(`加载 ${count} 条消息`);
}
el("scene").onchange = () => reset();
el("reset").onclick = () => reset();
el("clear").onclick = () => reset(0);
el("prepend").onclick = () => insert(1, true);
el("append").onclick = () => insert(1);
el("batch").onclick = () => insert(100);
el("stream").onclick = () => stream(timer === undefined);
index.oninput = () => {
  pendingSelection = undefined;
  requestDraw();
};
for (const id of ["remove", "recall"])
  el(id).onclick = () => {
    const item = list.at(index.valueAsNumber);
    if (item) mutate(item, id === "remove");
  };
function jump(target: number, block: "start" | "center" | "end") {
  pendingSelection = undefined;
  if (!list.at(target)) return;
  index.value = String(target);
  list.scrollTo(target, { animated: animated(), block });
  report(`定位到索引 ${target} · ${block}`);
}
el("top").onclick = () => jump(0, "start");
el("middle").onclick = () => jump(Math.floor(list.length / 2), "center");
el("bottom").onclick = () => jump(list.length - 1, "end");
el("jump").onclick = () =>
  jump(index.valueAsNumber, select("block") as "start" | "center" | "end");
const form = el<HTMLFormElement>("compose");
const draft = el<HTMLTextAreaElement>("draft");
form.onsubmit = (e) => {
  e.preventDefault();
  if (!draft.value.trim()) return;
  insert(1, false, draft.value.trim());
  draft.value = "";
  draft.focus();
};
draft.onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    form.requestSubmit();
  }
};
for (const tab of document.querySelectorAll<HTMLButtonElement>("[data-pane]"))
  tab.onclick = () => {
    for (const button of document.querySelectorAll("[data-pane]"))
      button.setAttribute("aria-pressed", String(tab === button));
    for (const pane of document.querySelectorAll<HTMLElement>(".pane"))
      pane.hidden = pane.id !== tab.dataset.pane;
    requestDraw();
  };
function ranges() {
  for (const id of ["size", "padding"])
    document.querySelector(`output[for=${id}]`)!.textContent =
      input(id).value + "px";
}
el("layout").oninput = (e) => {
  ranges();
  if (e.target === input("padding")) renderer.padding = padding();
  else {
    // A new renderer must not inherit pending deletions owned by the old one.
    renderer.render(feedback);
    pendingUpdates.clear();
    const anchor =
      select("anchor") === "top" ? feedback.minIdx : feedback.maxIdx;
    const target = list.at(anchor);
    const items: Message[] = [];
    for (const item of list) if (!pending.has(item)) items.push(item);
    list = new ListState(items);
    buildRenderer();
    const i = target ? list.indexOf(target) : -1;
    if (i >= 0) list.scrollTo(i, { animated: false });
  }
  requestDraw();
};
input("overlay").onchange = requestDraw;
function scroll(delta: number) {
  hovered = undefined;
  list.applyScroll(delta);
  requestDraw();
}
canvas.onwheel = (e) => {
  if (e.ctrlKey) return;
  e.preventDefault();
  scroll(
    -e.deltaY *
      (e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? canvas.clientHeight : 1),
  );
};
canvas.onkeydown = (e) => {
  if (e.key === "Home") jump(0, "start");
  else if (e.key === "End") jump(list.length - 1, "end");
  else if (e.key === "ArrowUp" || e.key === "ArrowDown")
    scroll(e.key === "ArrowUp" ? 48 : -48);
  else return;
  e.preventDefault();
};
function hit(e: MouseEvent, type: HitTest["type"]) {
  const old = hovered;
  hovered = undefined;
  renderer.hittest({ x: e.offsetX, y: e.offsetY, type });
  if (old !== hovered) requestDraw();
}
let touchY = 0,
  dragging = false;
canvas.onpointerdown = (e) => {
  touchY = e.clientY;
  dragging = false;
};
canvas.onpointermove = (e) => {
  if (e.pointerType !== "touch") return hit(e, "hover");
  const delta = e.clientY - touchY;
  if (!dragging && Math.abs(delta) < 5) return;
  dragging = true;
  scroll(delta);
  touchY = e.clientY;
};
canvas.onpointerleave = () => {
  hovered = undefined;
  requestDraw();
};
canvas.onclick = (e) => {
  if (!dragging) hit(e, "click");
};
canvas.oncontextmenu = (e) => {
  e.preventDefault();
  hit(e, "auxclick");
};
new ResizeObserver(requestDraw).observe(canvas);
window.addEventListener("resize", requestDraw);
ranges();
reset();
