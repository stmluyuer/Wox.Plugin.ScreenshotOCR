import { Host, action } from "./host";

// Wox 2.5.x 为较大的 text 预览走远程加载，超过 2000 个字符会省略中间内容。
// 仅预览分屏，复制和联动始终使用所选项的全量字符串，不从 PreviewData 反取。
const size = 2000;
function chunks(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  while (text.length - start > size) {
    let end = start + size;
    const split = text.lastIndexOf("\n", end - 1) + 1;
    if (split > start + size / 2) end = split;
    else if (
      /[\uD800-\uDBFF]/.test(text[end - 1]) ||
      (text[end - 1] === "\r" && text[end] === "\n")
    )
      end--;
    parts.push(text.slice(start, end));
    start = end;
  }
  parts.push(text.slice(start));
  return parts;
}

function render(parts: string[], index: number, host: Host) {
  const PreviewProperties: Record<string, string> = {};
  if (parts.length > 1) {
    PreviewProperties[host.say("预览页", "Preview page")] =
      index + 1 + " / " + parts.length;
    PreviewProperties[host.say("翻页", "Navigation")] = host.say(
      "操作菜单 → 上一屏 / 下一屏",
      "Actions → Previous / Next text page",
    );
  }
  return {
    PreviewType: "text" as const,
    PreviewData: parts[index],
    PreviewProperties,
  };
}

export function textPreview(body: string, host: Host) {
  return render(chunks(body), 0, host);
}

export function pageActions(body: string, host: Host) {
  if (body.length <= size) return [];
  const parts = chunks(body);
  let index = 0;
  let changing = false;
  const turn = (name: string, step: number) =>
    action(host, name, async (ctx, a) => {
      if (changing) return;
      changing = true;
      try {
        const next = (index + step + parts.length) % parts.length;
        if (
          await host.update(ctx, a.ResultId, {
            Preview: render(parts, next, host),
          })
        )
          index = next;
      } finally {
        changing = false;
      }
    });
  return [
    turn(host.say("下一屏文字", "Next text page"), 1),
    turn(host.say("上一屏文字", "Previous text page"), -1),
  ];
}
