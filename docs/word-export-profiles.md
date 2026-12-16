# 学校 Word 排版配置

在文稿的「项目设置」中选择基础排版，再上传 Word 排版 JSON 并保存。配置随该文稿留在本机。勾选「移除当前自定义配置」即可恢复当前模板和基础排版。新增学校只需准备一个 JSON 文件。

```json
{
  "body": { "eastAsia": "SimSun", "ascii": "Times New Roman", "size": 24, "line": 300, "after": 0 },
  "margins": { "top": 1701, "right": 1417, "bottom": 1701, "left": 1417 },
  "h1": { "face": "SimSun", "size": 36, "bold": true, "before": 240, "after": 240 },
  "reference": { "face": "SimSun", "size": 18 },
  "thesis": { "header": "研究生学位论文", "englishFont": "Times New Roman", "chineseFont": "SimSun", "captionSize": 21 },
  "citeSuperscript": true,
  "refEndPunct": false
}
```

- `body` 支持 `eastAsia`、`ascii`、`size`、`line`、`before`、`after` 和 `bold`。`face` 是导入历史 Word 模板时兼容的中文字体字段。
- `title`、`h1`、`h2`、`h3` 支持 `face`、`ascii`、`size`、`before`、`after`、`bold` 和 `line`。`eastAsia` 可作为 `face` 的别名。第四、五级沿用第三级的外观。
- `reference` 支持 `face`、`ascii`、`size`、`line` 和 `after`。`size` 为 `null` 时继承正文样式。
- `margins` 支持 `top`、`right`、`bottom` 和 `left`。`thesis` 支持 `header`、`headerDistance`、`footerDistance`、`captionSize`、`englishFont` 和 `chineseFont`。页眉文字设为空字符串可隐藏正文页眉。
- 字号使用半磅，`24` 表示 12 磅。段距、边距与页眉页脚距离使用 twip，`1440` 表示 1 英寸。自动行距按 `240` 为单倍行距换算。

省略的字段沿用所选基础排版。内置的 `generic` 和 `hnu` 是 `index.html` 中的内嵌 JSON，直接用浏览器打开本地 HTML 时也可读取。应用接口 `workbenchWordProfile(profile, customProfile)` 返回独立的合并结果。

上传时会显示错误字段及其路径。现有 Word 模板若含无法识别的覆盖字段，导出时也会显示该字段。使用原生 `TOC` 域的目录可在 Word 中更新整个目录以计算实际页码。

学生论文的摘要标题使用 `摘要` 和 `Abstract`。Markdown 中行内公式使用 `$…$`，独立公式使用 `$$…$$`。脚注使用 `[^标识]` 引用和 `[^标识]: 内容` 定义，标识可用英文字母、数字、下划线和连字符。在表格前写 `表：题注`，在图片后写 `图：题注`，可生成 Word 自动题注。
