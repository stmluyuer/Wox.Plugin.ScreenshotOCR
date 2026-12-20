import type { Box, OcrLine } from "../types";

// 把段落和原始行范围一起保留：合并后可能没有换行或连字符，不能再靠字符串反查坐标。
export interface Paragraph {
  source: string;
  text: string;
  boxes: Box[];
}

interface Row {
  source: string;
  text: string;
  box?: Box;
  protected: boolean;
  list: boolean;
  field: boolean;
  separated: boolean;
}

const asian = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/u;
const head = /^(?:#{1,6}\s|[>|]|\x60{3}|~{3}|[-_=*─━]{3,}$)/u;
// 标题两侧都断开；项目符号只保护行首，项目内仍可有悬挂缩进的续行。
// 日文的全/半角中点常紧贴文字；连续中点通常是省略号，并非项目符号。
const label =
  /^(?:【[^【】]{1,48}】|〔[^〔〕]{1,48}〕|［[^［］]{1,48}］|\[[^[\]]{1,48}\])[:：]?$/u;
const bullet =
  /^(?:[・･·∙](?![・･·∙])|[-+*•‣●◦○◎■□▪▫◆◇▲△▶▷▸►❖※★☆✓✔☐☑☒]|[⓪①-⑳㉑-㉟㊱-㊿⓫-⓴❶-➓])/u;
const numbered =
  /^[（(［[【]?(?:\p{Nd}{1,4}|[a-zA-Zａ-ｚＡ-Ｚ]|[一二三四五六七八九十百]{1,4})(?:[.．](?!\p{Nd})|[)）、］\]】])/u;
const terminal = /[。｡！？!?….]["'”’」』｣】）》)\]]*$/u;
const comma = /[,，、､;；（(「『｢“]$/u;
const dialogue = /^[「『｢“‘"—]/u;
const quotedTerm =
  /^(?:「[^「」]+」|『[^『』]+』|｢[^｢｣]+｣)\s*\p{Script=Hiragana}/u;
const particle =
  /^(?:[はがをにへとのでもや]|から|まで|より|って|しか|だけ|など)/u;
const code =
  /^(?:(?:const|let|var|class|enum|def|import|export|function|return|throw|using|SELECT|INSERT|UPDATE|FROM|WHERE)\s|(?:if|for|while|switch)\s*\(|\/\/|\/\*|\*\/|[{}]|[\w.$]+\s*(?:=>|:=|={1,3}(?!=)|\+=|-=)|<\/?[a-z][\w:.-]*(?:\s[^>]*?)?>$)/u;
const address =
  /^(?:[a-z]:[\\/]|\\\\|(?:https?|ftp):\/\/|www\.|(?:~?\/|\.\.?\/)\S+|[\w.+-]+@[\w.-]+\.\w+|\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?$|0x[a-f\d]+\b)/iu;
const field = /^[\p{L}\d_./()（） -]{1,22}[:：](?!\/\/)/u;
const literal = /^(?:\d[\d:., /–+%-]*|[^\p{L}\s]*|[A-Z\d_./-]{3,})$/u;
const shortLabel = /^(?:[A-Z][\p{L}\d'’-]*)(?: +[A-Z][\p{L}\d'’-]*){0,3}$/u;
const startLower = /^[\p{Ll}]/u;
const recordValue =
  /(?:\d[%％]|(?:^|\s)[\w.+-]+@[\w.-]+\.\w+|https?:\/\/\S+|[a-z]:\\\S+|\b(?:0x[\da-f]+|\d+(?:\.\d+){2,}|[a-z]+_[a-z][a-z_]+)\b|[[(]\d{1,2}:\d{2}[:\d]*[\])])/iu;
const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const endWord = /[\p{L}\p{N}]$/u;

function fixed(text: string) {
  return (
    head.test(text) ||
    code.test(text) ||
    address.test(text) ||
    literal.test(text) ||
    /[{};]$/.test(text) ||
    /\t|\s\|\s| {3,}\S/.test(text) ||
    /(?:^|\s)[\w.]+\([^()]*\)\s*(?:;|=>|[{}])$/.test(text) ||
    (/[\d⁰-⁹₀-₉]/u.test(text) && /[=≈≠±∫∑√→]/u.test(text)) ||
    /^[\p{L}\p{N}\p{S}]{1,2}(?: +[\p{L}\p{N}\p{S}]{1,2}){3,}$/u.test(text)
  );
}

// 不把词内短横线、产品型号和链接当成排版连字符。软连字符是明确的断词信号。
// 普通 '-' 可能是 well-known 之类的合法构词，拼行时保留它。
function connect(left: string, right: string) {
  if (left.endsWith("\u00ad") && startLower.test(right))
    return left.slice(0, -1) + right;
  const last = left.charAt(left.length - 1);
  const first = right.charAt(0);
  const tight =
    /[-‐‑/（(《「『｢【“〔〈]$/u.test(left) ||
    /^[,.;:!?，。、；：！？…）)\]》」』｣】”’〉]/u.test(right) ||
    (/^[’'](?:s|d|ve|ll|re|t|m)\b/i.test(right) && endWord.test(left)) ||
    ((asian.test(last) || /[，。！？、：；」』｣）》】…]/u.test(last)) &&
      (asian.test(first) || /[《「『｢【（“]/u.test(first))) ||
    (asian.test(first) && /[，。！？、：；]/u.test(last));
  return left + (tight ? "" : " ") + right;
}

function pitch(rows: Row[]) {
  const advances: number[] = [];
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1].box,
      b = rows[i].box;
    if (!a || !b) continue;
    const step = b.y + b.height / 2 - a.y - a.height / 2;
    const height = (a.height + b.height) / 2;
    if (step > 0.55 * height && step < 2.3 * height) advances.push(step);
  }
  return advances.length >= 2
    ? advances.sort((a, b) => a - b)[Math.floor((advances.length - 1) * 0.4)]
    : 0;
}

// 返回空串表示软折行；其余是传给翻译器的单换行或段间空行。
function boundary(
  prev: Row,
  next: Row,
  lineStep: number,
  continued: boolean,
  smart: boolean,
  filled: boolean,
) {
  const a = prev.text,
    b = next.text;
  if (prev.protected || next.protected || next.separated) return "\n";
  const p = prev.box,
    q = next.box;
  let full = false,
    aligned = false,
    hanging = false,
    narrow = false;
  if (p && q) {
    const height = (p.height + q.height) / 2;
    const dy = q.y + q.height / 2 - p.y - p.height / 2;
    const dx = q.x - p.x;
    // 同排的两栏、字号变化、段间留白、明显的首行缩进均不能按换行拼接。
    if (
      dy < 0.48 * height ||
      Math.max(p.height, q.height) > Math.min(p.height, q.height) * 1.62
    )
      return "\n";
    if (
      dy > 2.03 * height ||
      (lineStep && dy > 1.43 * lineStep && dy > 1.2 * height)
    )
      return "\n\n";
    const centered = Math.abs(dx + (q.width - p.width) / 2) < height * 0.7;
    hanging = prev.list && dx > height * 0.35 && dx < height * 2.5;
    aligned =
      Math.abs(dx) < height * 0.78 ||
      centered ||
      hanging ||
      (dx < 0 && dx > -2.4 * height);
    if (!aligned) return dx > 0 && dx < height * 2.8 ? "\n\n" : "\n";
    full = p.width >= q.width * 0.84 && p.width > height * 4;
    narrow = p.width < q.width * 0.58 || p.width < height * 2.5;
  }
  // 标签只阻止拼行，不能提前截断上面依据真实行距保留的段间空行。
  if (next.list || next.field || label.test(a) || label.test(b)) return "\n";
  const indent = /^[\t\u3000]|^ {2,}/.test(next.source);
  if (indent && !prev.list) return "\n";
  if (prev.field) {
    // “标签: 短值”是独立字段；带提示头的长句可能有错误码或版本号，不能因此拆断整句话。
    const value = a.slice(a.search(/[:：]/) + 1).trim();
    const prose =
      /[，。；,;]\s*\p{L}/u.test(value) ||
      value.split(/\s+/u).length >= 5 ||
      (asian.test(value) && value.length >= 14 && !recordValue.test(value));
    if (!prose || (!asian.test(a) && asian.test(b) && !continued)) return "\n";
  }
  const lower = startLower.test(b),
    cjk = asian.test(a) && asian.test(b);
  if (prev.list) {
    // 末项也可能紧挨下一段正文，不能只因下一行较短就把它并入列表。
    const wraps =
      hanging ||
      comma.test(a) ||
      ((indent || (aligned && full)) &&
        (lower ||
          filled ||
          particle.test(b) ||
          /[はがをにへとのでもやて]$/u.test(a)));
    if (terminal.test(a) || !wraps) return "\n";
  }
  if (/[:：]$/.test(a)) return "\n";
  // 区分句中「引用」与另起一行的对白。先检查硬边界，再看引号两侧的日语衔接；
  // 独占一行的对白、说话人标签或完句不会仅因下句以假名开头就拼入正文。
  if (dialogue.test(b)) {
    const inline =
      quotedTerm.test(b) &&
      !terminal.test(a) &&
      !/[」』｣”]$/u.test(a) &&
      /[\p{Script=Hiragana}、､]/u.test(a) &&
      (continued || a.length >= 4 || comma.test(a));
    return inline ? "" : "\n";
  }
  if (/[」』｣”]$/u.test(a))
    return !terminal.test(a) &&
      /[」』｣]$/u.test(a) &&
      /\S[「『｢]/u.test(a) &&
      particle.test(b)
      ? ""
      : "\n";
  if (
    (recordValue.test(a) && recordValue.test(b)) ||
    (/\d[%％]?$/.test(a) && /^\p{Lu}/u.test(b)) ||
    /^(?:[A-Z][A-Z_]+_)\w+\b/.test(a) ||
    /^(?:[A-Z][A-Z_]+_)\w+\b/.test(b)
  )
    return "\n";
  if (!continued && !comma.test(a) && cjk && kana.test(a) !== kana.test(b)) {
    const other = kana.test(a) ? b : a;
    if (/[\p{Script=Han}]{6}/u.test(other) && !/[，、]/u.test(other))
      return "\n";
  }
  if (!continued && !comma.test(a) && a.length <= 4 && !lower && !cjk && !smart)
    return "\n";
  const abbreviation =
    /(?:\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|vs|etc)|(?:\b[A-Za-z]\.)+[A-Za-z])\.$/iu.test(
      a,
    );
  if (!continued && shortLabel.test(a) && shortLabel.test(b)) return "\n";
  if (
    !continued &&
    cjk &&
    a.length <= 5 &&
    b.length <= 6 &&
    !terminal.test(b) &&
    !comma.test(a)
  )
    return "\n";
  if (terminal.test(a) && !abbreviation) {
    // 只有段内已有连续文字且右边缘接近排版栏宽，才把恰巧落在行尾的句号视为段内句号。
    if (
      !continued ||
      !aligned ||
      !filled ||
      !lineStep ||
      b.length < 8 ||
      shortLabel.test(b) ||
      /[!?！？…]$/u.test(a)
    )
      return "\n";
    return "";
  }
  if (terminal.test(a) && abbreviation && !aligned && !lower) return "\n";
  if (/[\u00ad‐-]$/u.test(a) && lower) return "";
  if (/^[,。！？、，．;；:：）)」』]/u.test(b) || comma.test(a)) return "";
  if (/[\d.]\s*$/.test(a) && /^[\d.]/.test(b)) return "\n";
  // 短的菜单、标题、无标点标签与真正的半句话区分。无坐标时只用文字证据。
  if (narrow && !continued && !lower && !abbreviation && !cjk) return "\n";
  if (!smart && !continued && !lower && !abbreviation) {
    if (cjk || asian.test(a)) {
      if (!full && a.length < 6) return "\n";
    } else {
      if (!/\s/u.test(a)) return "\n";
      const pending =
        /\b(?:to|by|with|and|or|your|the|from|a|in|for|of|on|at|an)$/iu.test(a);
      if (!pending && (!aligned || (!full && a.length < 16))) return "\n";
    }
  }
  return "";
}

export function paragraphLayout(
  text: string,
  lines: OcrLine[] = [],
  smart = false,
) {
  const pieces = text.split(/(\r\n|[\r\n\f\u2028\u2029])/);
  const rows: Row[] = [];
  const visible = lines.filter((l) => l.text.trim());
  let index = 0,
    fence = "";
  for (let i = 0; i < pieces.length; i += 2) {
    const source = pieces[i],
      body = source.trim();
    const line = body ? visible[index++] : undefined;
    const mark = /^(\x60{3}|~{3})/.exec(body)?.[1];
    const protectedRow =
      !!fence || !!mark || !body || body.length > 4096 || fixed(body);
    if (mark && (!fence || mark === fence)) fence = fence ? "" : mark;
    rows.push({
      source,
      text: body,
      box: line?.box,
      protected: protectedRow,
      list: bullet.test(body) || numbered.test(body),
      field: field.test(body),
      separated: !!line?.breakBefore,
    });
  }
  // 外部引擎可能只返回部分行框，或将列与段落分别输出，不能错配坐标。
  if (index !== visible.length)
    for (const row of rows) {
      row.box = undefined;
      row.separated = false;
    }
  // 同排多个独立文字框通常是表格列，既不要左右拼接，也不要把第二列与下一行第一列拼在一起。
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1].box,
      b = rows[i].box;
    if (
      a &&
      b &&
      Math.abs(a.y + a.height / 2 - b.y - b.height / 2) <
        Math.min(a.height, b.height) * 0.48
    ) {
      rows[i - 1].protected = true;
      rows[i].protected = true;
    }
  }
  const lineStep = pitch(rows);
  const paragraphs: Paragraph[] = [];
  const parts: string[] = [];
  let current: Paragraph | undefined,
    continued = false;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const sep = pieces[2 * i - 1] || "";
    const prev = rows[i - 1]?.box,
      prior = rows[i - 2]?.box;
    const filled =
      !!prev &&
      !!prior &&
      prev.width >= prev.height * 9 &&
      Math.abs(prev.x + prev.width - prior.x - prior.width) < prev.height * 0.7;
    const cut =
      i === 0 || sep === "\f" || sep === "\u2029"
        ? sep
        : boundary(rows[i - 1], row, lineStep, continued, smart, filled);
    if (!row.text) {
      if (current) parts.push(current.text);
      parts.push(sep, row.source);
      current = undefined;
      continued = false;
      continue;
    }
    if (cut === "" && current) {
      const next = connect(current.text.trimEnd(), row.source.trimStart());
      current.text = next;
      current.source += "\n" + row.source;
      continued = true;
    } else {
      const end = cut === "\n\n" ? "\n\n" : sep;
      if (current) parts.push(current.text);
      parts.push(end);
      current = { source: row.source, text: row.source, boxes: [] };
      paragraphs.push(current);
      continued = false;
    }
    if (row.box) current.boxes.push(row.box);
  }
  if (current) parts.push(current.text);
  return { text: parts.join(""), paragraphs };
}
