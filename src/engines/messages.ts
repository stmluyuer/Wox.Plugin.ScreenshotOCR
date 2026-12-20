// 只使用固定文案：外部程序或 HTTP 错误可能包含原文、路径、服务凭据。
export const engineMessages: Record<string, [string, string]> = {
  engine_model_missing: [
    "请用 ocr models 安装或修复本地 PP-OCR 模型。",
    "Use ocr models to install or repair the PP-OCR models.",
  ],
  engine_model_failed: [
    "本地 PP-OCR 识别失败。可改用 Windows OCR。",
    "Local PP-OCR failed. Try Windows OCR.",
  ],
  fallback_model_empty: [
    "增强模型未读到文字，已改用 Windows OCR。",
    "The local model returned no text. Used Windows OCR.",
  ],
  fallback_model_unavailable: [
    "增强模型不可用，已保留系统识别结果。可用 ocr models 修复。",
    "Enhancement unavailable. Kept Windows OCR. Check ocr models.",
  ],
  fallback_model_incomplete: [
    "增强结果缺字较多，已保留系统识别。",
    "The enhanced result omitted too much text. Kept Windows OCR.",
  ],
  engine_cancelled: ["已取消识别。", "Recognition cancelled."],
  engine_timeout: [
    "识别超时。请重试或调高超时设置。",
    "Recognition timed out. Try again or increase the timeout.",
  ],
  engine_unavailable: [
    "该引擎不可用，请检查 OCR 设置。",
    "Engine unavailable. Check OCR settings.",
  ],
  engine_failed: [
    "识别失败。请检查图片和引擎设置。",
    "Recognition failed. Check the image and engine settings.",
  ],
  engine_image: [
    "无法读取图片。请检查文件和格式。",
    "Cannot read this image. Check the file and format.",
  ],
  engine_windows_platform: [
    "系统 OCR 需要 Windows 10 或更高版本。也可使用 Tesseract。",
    "System OCR requires Windows 10 or later. Tesseract is also available.",
  ],
  engine_windows_helper: [
    "无法启动 Windows OCR 助手，请检查插件是否完整。",
    "Cannot start the Windows OCR helper. Check your plugin installation.",
  ],
  engine_windows_language: [
    "缺少 Windows OCR 语言。请在系统语言选项中安装文字识别组件或更换语言。",
    "Windows OCR language missing. Install its OCR component in Windows language options or choose another language.",
  ],
  engine_windows_tag: [
    "Windows OCR 语言应为 auto 或用逗号分隔的语言标记，如 zh-CN,en-US。",
    "Use auto or comma-separated Windows language tags such as zh-CN,en-US.",
  ],
  fallback_windows_language: [
    "部分候选语言未安装，已使用可用的 Windows OCR 语言。",
    "Some requested languages were unavailable. Used an installed Windows OCR language.",
  ],
  fallback_windows_bridge: [
    "未配置兼容桥接程序，实际使用 Windows OCR。",
    "No compatibility bridge is configured. Used Windows OCR.",
  ],
  engine_bridge_config: [
    "请先在服务表中填写桥接程序的可执行文件路径。",
    "Enter the path to your bridge executable in the service table.",
  ],
  engine_bridge_failed: [
    "桥接识别失败。请检查程序路径、退出状态和 UTF-8 输出。",
    "Bridge failed. Check its path, exit status and UTF-8 output.",
  ],
  engine_offline_config: [
    "找不到 Tesseract。请安装 Tesseract 5 并填写可执行文件路径。",
    "Tesseract not found. Install Tesseract 5 and specify its executable path.",
  ],
  engine_offline_language: [
    "请检查 Tesseract 语言，例如 chi_sim+jpn+eng；用 tesseract --list-langs 确认已全部安装。",
    "Check Tesseract languages (e.g. chi_sim+jpn+eng). Verify all are installed with tesseract --list-langs.",
  ],
  engine_offline_failed: [
    "Tesseract 无法读取图片或生成 TSV。请检查图片格式和安装。",
    "Tesseract could not read the image or generate TSV. Check the format and installation.",
  ],
  engine_service_config: [
    "请检查 OCR 服务表中的地址、模型和凭据。",
    "Check the OCR endpoint, model and credentials in the service table.",
  ],
  engine_service_auth: [
    "OCR 服务拒绝访问。请检查密钥与模型权限。",
    "OCR service denied access. Check the API key and model permissions.",
  ],
  engine_service_rate: [
    "OCR 服务请求过多或额度不足。",
    "OCR service rate limit or quota exceeded.",
  ],
  engine_service_error: [
    "OCR 服务请求失败。请检查连接、地址与图片格式。",
    "OCR request failed. Check the connection, endpoint and image format.",
  ],
  engine_service_response: [
    "OCR 服务返回了无法解析的结果。请检查模型与接口是否兼容。",
    "Cannot read the OCR response. Check model and endpoint compatibility.",
  ],
  engine_incomplete: [
    "模型响应未完成。请缩小截图区域或换用支持更长输出的模型。",
    "Model output was incomplete. Select a smaller area or use a model with a larger output limit.",
  ],
  fallback_format_plain: [
    "此引擎仅提供普通文字；专业格式请使用视觉模型。",
    "This engine returns plain text. Use a vision model for specialized formats.",
  ],
};
