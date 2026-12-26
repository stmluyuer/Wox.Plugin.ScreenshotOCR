import { isIPv4 } from "node:net";

// 只用等长的半角影子串查找候选；没有通过格式检查的片段按原下标逐字保留。
// 不用 NFKC：它会改写单位、罗马数字等，还可能让坐标错位。
function shadow(text: string): string {
  return text.replace(/[！-～\u3000\u00a0\u2009\u202f]/g, (ch) =>
    ch < "！" ? " " : String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
  );
}

const dot = "[.·∙]";
const label = "[a-z0-9-]{1,63}";
const host = label + "(?: {0,3}" + dot + " {0,3}" + label + "){0,12}";
const port = "(?: {0,3}: {0,3}\\d{1,5})?";
const urlPrefix =
  /(?:https?|ftp) {0,3}: {0,3}\/ {0,3}\/ {0,3}|www {0,3}[.·∙] {0,3}/;
const urlSuffix = /(?: {0,3}\/|[?#])[^\s<>"'，。；、！？」』）]*/;
const network = new RegExp(
  "^(" +
    urlPrefix.source +
    ")(" +
    host +
    ")(" +
    port +
    ")(" +
    urlSuffix.source +
    ")?$",
  "i",
);

// 短的分隔空格、字段长度和段数均有限制，避免长串无分隔 OCR 文本反复回扫。
const candidates = [
  "(?<url>(?:" +
    urlPrefix.source +
    ")" +
    host +
    port +
    "(?:" +
    urlSuffix.source +
    ")?)",
  "(?<email>[a-z0-9_%+.-]{1,64} {0,3}@ {0,3}" + host + ")",
  /(?<file>(?:[a-z] {0,3}: {0,3}[\\/]|\\\\|~\/|\/(?:home|usr|var|etc|opt|Users|tmp) {0,3}\/) {0,3}[^\\/\s:*?"<>|，。；、！？」』）]+(?: {0,3}[\\/] {0,3}[^\\/\s:*?"<>|，。；、！？」』）]+)*)/
    .source,
  /(?<date>\d{4} {0,3}[-/.年一–—−] {0,3}\d{1,2} {0,3}[-/.月一–—−] {0,3}\d{1,2}(?: {0,2}日)?)/
    .source,
  /(?<time>\d{1,2} {0,3}: {0,3}\d{2}(?: {0,3}: {0,3}\d{2})?)/.source,
  "(?<ip>\\d{1,3}(?: {0,3}" + dot + " {0,3}\\d{1,3}){3}" + port + ")",
  /(?<hex>0 {0,3}[x×] {0,3}[\da-f]{2,16})/.source,
  /(?<color>#[ ]{0,3}(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3,4}))/.source,
  /(?<version>v {0,3}\d{1,6}(?: {0,3}[.·∙] {0,3}\d{1,6}){1,3})/.source,
];

// 跳过 Markdown 代码和数学片段；路径/网址整体消费，避免对其中的查询参数二次纠正。
const pattern = new RegExp(
  "\\x60{3}[\\s\\S]*?(?:\\x60{3}|$)|\\x60[^\\x60\\r\\n]*\\x60|\\$[^$\\r\\n]+\\$|" +
    "(?<![a-z0-9_@.%+])(?:" +
    candidates.join("|") +
    ")(?![a-z0-9_])",
  "gi",
);

function fixDate(value: string): string | undefined {
  const parts = /^(\d{4})(.)(\d{1,2})(.)(\d{1,2})(日?)$/.exec(value);
  if (!parts) return;
  const [, y, a, m, b, d, day] = parts;
  const chinese = a === "年" && b === "月";
  if (!chinese && (a !== b || a === "年" || a === "月" || day)) return;
  const lastDay = new Date(Date.UTC(+y, +m, 0)).getUTCDate();
  if (+y < 1000 || +m < 1 || +m > 12 || +d < 1 || +d > lastDay) return;
  return chinese ? value : value.replace(/[一–—−]/g, "-");
}

// 域名后紧跟英文句点和下句首词时，不把下句并入网址。
function domainEnd(hostname: string): number {
  const boundary = /[.·∙] {0,3}[a-z]{2,63}(?=\. +[a-z])/i.exec(hostname);
  return boundary ? boundary.index + boundary[0].length : hostname.length;
}

function domain(name: string): string | undefined {
  const value = name.replace(/ /g, "").replace(/[·∙]/g, ".");
  const parts = value.split(".");
  if (
    value.length > 253 ||
    parts.some((p) => p.startsWith("-") || p.endsWith("-"))
  )
    return;
  if (
    isIPv4(value) ||
    (parts.length > 1 &&
      /^(?:[a-z]{2,63}|xn--[\da-z-]+)$/i.test(parts[parts.length - 1]))
  )
    return value;
  return undefined;
}

function repair(
  raw: string,
  groups: Record<string, string>,
  before: string,
  after: string,
): string | undefined {
  const value = shadow(raw);
  const compact = value.replace(/ /g, "");
  if (groups.url) {
    const url = network.exec(value);
    if (!url) return;
    const [, prefix, hostname, portNumber] = url;
    const end = domainEnd(hostname);
    const authority =
      (/^www/i.test(prefix) ? prefix : "") + hostname.slice(0, end);
    const name =
      domain(authority) ??
      (/^localhost$/i.test(authority) ? authority : undefined);
    const number = end < hostname.length ? "" : portNumber.replace(/ /g, "");
    if (!name || +number.slice(1) > 65535) return;
    // 路径、查询、片段可以区分大小写和字符宽度。不经 URL 序列化或解码。
    const tail = raw
      .slice(
        prefix.length + end + (end === hostname.length ? portNumber.length : 0),
      )
      .replace(/^[ \u00a0\u2009\u202f\u3000]{0,3}[／/]/, "/");
    return (
      (/^www/i.test(prefix) ? "" : prefix.replace(/ /g, "")) +
      name +
      number +
      tail
    );
  }
  if (groups.email) {
    const [user, host] = value.split("@");
    const end = domainEnd(host);
    const name = domain(host.slice(0, end));
    if (
      !name ||
      user.startsWith(".") ||
      user.trimEnd().endsWith(".") ||
      user.includes("..")
    )
      return;
    return user.trimEnd() + "@" + name + raw.slice(user.length + 1 + end);
  }
  if (groups.file) {
    // 保留文件名内部的空格、全角字符和原始大小写。
    const prefix = /^[a-z] *: */i.exec(value)?.[0] ?? "";
    return (
      prefix.replace(/ /g, "") +
      raw
        .slice(prefix.length)
        .replace(
          /[ \u3000\u00a0\u2009\u202f]*([\\/＼／])[ \u3000\u00a0\u2009\u202f]*/g,
          (_, s: string) => shadow(s),
        )
    );
  }
  if (groups.color) {
    // 避免把 Markdown 标题 "# ABC"、问题号 "# 123456" 当作颜色。
    if (
      value.startsWith("# ") &&
      !/(?:色值|颜色|colou?r|hex|rgb)[: ]*$/i.test(before) &&
      !/^(?=.*[a-f])(?=.*\d)#[\da-f]{6}(?:[\da-f]{2})?$/i.test(compact)
    )
      return;
    return compact;
  }
  if (/[+*/^<>=×÷−-] *$/.test(before) || /^ *[+*/^<>=×÷−]/.test(after)) return;
  if (groups.date) {
    if (/^ *[-/] *\d/.test(after)) return;
    return fixDate(compact);
  }
  if (groups.time) {
    const [hour, minute, second = 0] = compact.split(":").map(Number);
    if (hour >= 24 || minute >= 60 || second >= 60 || /^ *: *\d/.test(after))
      return;
    return compact;
  }
  if (groups.ip) {
    if (/\d *[.·∙] *$/.test(before)) return;
    const [address, port] = compact.replace(/[·∙]/g, ".").split(":");
    if (
      !isIPv4(address) ||
      (port && +port > 65535) ||
      /^ *[.·∙] *\d/.test(after)
    )
      return;
    if (
      /[·∙]/.test(compact) &&
      !/\d{2}/.test(address) &&
      !/\bip[: ]*$/i.test(before)
    )
      return;
    return address + (port ? ":" + port : "");
  }
  if (groups.hex) {
    // 乘号存在歧义，只接受 8/16 位错误码，或含十六进制字母的较长字段。
    const digits = compact.slice(2);
    if (
      (compact[1] === "×" || value.includes(" ")) &&
      !(
        [8, 16].includes(digits.length) ||
        (digits.length >= 4 && /[a-f]/i.test(digits))
      )
    )
      return;
    return compact.replace("×", "x");
  }
  if (groups.version && !/^ *[.·∙] *\d/.test(after))
    return compact.replace(/[·∙]/g, ".");
  return undefined;
}

// 只认 C# 类型声明、属性签名和泛型静态成员，匹配到签名就停，不进入赋值和注释。
const typeDeclaration =
  /^(?:(?:\/\/\/\s*)?<\/summary>\s*)?(?:(?:public|internal|private|protected|sealed|partial|abstract|static|readonly)\s+)+(?:class|struct|interface|record)\s+[A-Z]\w*(?=\s*(?:$|[<{(;:]))/;
const memberDeclaration =
  /^(?:(?:public|internal|private|protected|static|virtual|override|required)\s+)*[A-Z]\w*(?:\s*<[\w.,\s]+>\s*|\s+)[A-Z]\w*(?=\s*\{\s*(?:get|set|init)\b)/;
const genericMember =
  /^[A-Z]\w*\s*<[\w.,\s]+>(?=\s*(?:\.\s*[A-Z]\w*|,\s*Empty)\s*;)/;

// 数字必须位于完整的 PascalCase 词片段中，且还原后命中常见编程用词。
// 不猜昵称、编号或版本号；0 只在相邻的 10 → lo 中参与。
const codeWord =
  /^(?:Catalog|Collections?|Element|Fields?|Files?|Immutable|Mutable|Nullable|Result|Values?)$/;
function repairDeclaration(line: string): string {
  if (!line.includes("1")) return line;
  const value = line.trimStart();
  const head = (
    typeDeclaration.exec(value) ??
    memberDeclaration.exec(value) ??
    genericMember.exec(value)
  )?.[0];
  if (!head) return line;
  const fixed = head.replace(/[A-Z][a-z0-9]+(?=[A-Z]|\b)/g, (word) => {
    const candidate = word.replace(/10/g, "lo").replace(/1/g, "l");
    return codeWord.test(candidate) ? candidate : word;
  });
  return line.replace(head, fixed);
}

// 逐行校对时看不到多行字面量和注释的起点，整页有这些标记就不猜标识符。
export function allowDeclarationRepair(text: string): boolean {
  return !/\x60{3}|\/\*|@\$?"|"""/.test(text);
}

export function repairStructuredText(
  text: string,
  declarations = allowDeclarationRepair(text),
): string {
  if (declarations && text.includes("1"))
    text = text.replace(/[^\r\n\f\u2028\u2029]+/g, repairDeclaration);
  const normalized = shadow(text);
  const chunks: string[] = [];
  let start = 0;
  for (const match of normalized.matchAll(pattern)) {
    const groups = match.groups;
    if (!groups || /^[\x60$]/.test(match[0])) continue;
    const at = match.index!,
      end = at + match[0].length;
    const raw = text.slice(at, end);
    if (raw === match[0] && !/[ ×一–—−·∙]/.test(raw)) continue;
    if (
      !groups.url &&
      !groups.file &&
      /(?:^|[\n\r]) *(?:(?:const|let|var|def|return)\b|(?:if|for|while) *\()[^\r\n]*$/.test(
        normalized.slice(Math.max(0, at - 128), at),
      )
    )
      continue;
    const corrected = repair(
      raw,
      groups,
      normalized.slice(Math.max(0, at - 16), at),
      normalized.slice(end, end + 16),
    );
    if (corrected && corrected !== raw) {
      chunks.push(text.slice(start, at), corrected);
      start = end;
    }
  }
  if (!start) return text;
  chunks.push(text.slice(start));
  return chunks.join("");
}
