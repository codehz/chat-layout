import {
  createList,
  createSurface,
  type HitTest,
  type ListFrame,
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
const surface = createSurface(preview.getContext("2d")!);
const index = input("index");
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
function makeRenderItem() {
  const options = typography();
  return (item: Message) =>
    messageRow(item, {
      ...options,
      animated: () => animated(),
      hovered: () => hovered === item.id,
      onHit: ({ type }) => {
        hovered = item.id;
        if (type !== "hover") mutate(item, type === "auxclick");
      },
    });
}
const list = createList(ctx, {
  items: [] as Message[],
  key: (item) => item.id,
  renderItem: makeRenderItem(),
  anchorMode: select("anchor") as "top" | "bottom",
  underflowAlign: select("underflow") as "top" | "bottom",
  padding: padding(),
  requestRender: requestDraw,
});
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
function inspect(frame: ListFrame, item?: Message) {
  el("feedback").textContent = Object.entries(frame)
    .map(([key, value]) => {
      const text =
        value === undefined
          ? "—"
          : typeof value === "boolean"
            ? String(value)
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
  fit(preview);
  const { width, height } = surface.measure(node);
  preview.style.height = `${Math.min(2048, Math.ceil(height))}px`;
  fit(preview);
  if (surface.render(node)) requestDraw();
  el("measurement").textContent = `#${item.id} · ${width} × ${height} px`;
}
function draw() {
  scheduled = false;
  fit(canvas);
  const frame = list.render();
  if (frame.needsRender) requestDraw();
  const { clientWidth: w, clientHeight: h } = canvas;
  if (input("overlay").checked) {
    const { top = 0, bottom = 0 } = padding();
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
    el<HTMLButtonElement>(id).disabled = !item;
  el("viewport").textContent = `${w} × ${h}`;
  el("empty").hidden = count > 0;
  el("total").textContent = String(count);
  el("range").textContent =
    frame.first !== undefined && frame.last !== undefined
      ? `${frame.first}–${frame.last}`
      : "—";
  el("offset").textContent = `${frame.offset.toFixed(1)}px`;
  el("edges").textContent =
    [frame.canFollowTop && "顶部", frame.canFollowBottom && "底部"]
      .filter(Boolean)
      .join(" / ") || "—";
  if (!el("debug").hidden) inspect(frame, item);
}

const animated = () => input("animate").checked;
function mutate(item: Message, remove: boolean) {
  const current = list.get(item.id);
  if (!current) return;
  const i = list.indexOfKey(item.id);
  const duration = animated() ? 280 : 0;
  if (remove) {
    if (!list.remove(item.id, { duration })) return;
    index.value = String(Math.max(0, Math.min(i, list.length - 1)));
  } else {
    if (!list.update(item.id, toggleRecall(current), { duration })) return;
    index.value = String(i);
  }
  report(
    `${remove ? "删除" : current.recalled ? "恢复" : "撤回"}消息 #${item.id}`,
  );
}
function insert(count: number, before = false, content?: string) {
  const items: Message[] = content
    ? [{ id: nextId, mine: true, content }]
    : samples(count, nextId);
  nextId += count;
  const options = {
    duration: animated() ? 220 : 0,
    follow: input("follow").checked,
  };
  if (before) list.prepend(items, options);
  else list.append(items, options);
  index.value = String(before ? 0 : Math.max(0, list.length - 1));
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
  hovered = undefined;
  list.replace(samples(count));
  nextId = count + 1;
  index.value = String(Math.max(0, count - 1));
  report(`加载 ${count} 条消息`);
}
el("scene").onchange = () => reset();
el("reset").onclick = () => reset();
el("clear").onclick = () => reset(0);
el("prepend").onclick = () => insert(1, true);
el("append").onclick = () => insert(1);
el("batch").onclick = () => insert(100);
el("stream").onclick = () => stream(timer === undefined);
index.oninput = requestDraw;
for (const id of ["remove", "recall"])
  el(id).onclick = () => {
    const item = list.at(index.valueAsNumber);
    if (item) mutate(item, id === "remove");
  };
function jump(target: number, block: "start" | "center" | "end") {
  if (!list.at(target)) return;
  index.value = String(target);
  list.scrollTo({ index: target, block }, { duration: animated() ? 280 : 0 });
  report(`定位到索引 ${target} · ${block}`);
}
function jumpEdge(edge: "top" | "bottom") {
  if (list.length === 0) return;
  index.value = String(edge === "top" ? 0 : list.length - 1);
  list.scrollTo({ edge }, { duration: animated() ? 280 : 0 });
  report(`定位到${edge === "top" ? "顶部" : "底部"}`);
}
el("top").onclick = () => jumpEdge("top");
el("middle").onclick = () => jump(Math.floor(list.length / 2), "center");
el("bottom").onclick = () => jumpEdge("bottom");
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
  if (e.target === input("padding")) {
    list.configure({ padding: padding() });
  } else {
    const typographyChanged = ["size", "wrap", "justify", "lines"].includes(
      (e.target as HTMLElement).id,
    );
    list.configure({
      anchorMode: select("anchor") as "top" | "bottom",
      underflowAlign: select("underflow") as "top" | "bottom",
      ...(typographyChanged ? { renderItem: makeRenderItem() } : {}),
    });
  }
};
input("overlay").onchange = requestDraw;
function scroll(delta: number) {
  if (hovered !== undefined) {
    hovered = undefined;
    requestDraw();
  }
  list.scrollBy(delta);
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
  if (e.key === "Home") jumpEdge("top");
  else if (e.key === "End") jumpEdge("bottom");
  else if (e.key === "ArrowUp" || e.key === "ArrowDown")
    scroll(e.key === "ArrowUp" ? 48 : -48);
  else return;
  e.preventDefault();
};
function hit(e: MouseEvent, type: HitTest["type"]) {
  const old = hovered;
  hovered = undefined;
  list.hitTest({ x: e.offsetX, y: e.offsetY, type });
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
