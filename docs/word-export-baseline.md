# Word 导出基线

基线来自 `6e62359`。使用 Node 24 启动 `research-onboarding/server.cjs`，在 Chrome 工作台中通过 Markdown 切换器应用 `test/export-fixture.md`，点击「导出 Word」并确认待核查事项。捕获浏览器创建的下载 Blob。样稿为合成数据，图片在测试中作为数据 URL 加载，引用通过两条工作台题录生成。

LibreOffice Writer 26.8.3.1 成功读取 `baseline.docx`（`hnu`，10,339 字节）及 `baseline-generic.docx`（9,834 字节），两份都渲染成两页。Microsoft Word 未安装。证据包括两份 DOCX、Writer 输出的 PDF、逐页 PNG 和工作台截图。样稿和捕获脚本也可在基线代码上重跑。

| 元素 | 基线观察 |
| --- | --- |
| 多级和超长标题 | 标题与层级样式保留，长标题换行。无自动编号。 |
| 有序、无序与混合嵌套列表 | 列表项文字压成两段。起始序号 3、项目符号和缩进丢失。 |
| 中文表格 | 表头和各行的内容拼进同一段。无单元格、列宽和对齐。 |
| 图片和题注 | 图片完全丢失。图、表的题注文字保留，无自动编号。 |
| 行内和块公式 | 显示 `$` 和 LaTeX 源码。文档中没有 Word 公式。 |
| 脚注 | 正文显示 `^scope`。脚注定义在 Markdown 应用时被识别成链接定义，文字未进入 Word。 |
| 引用和文末 | 两处正文引用分别重编号为 `[1]` 和 `[2]`，两条参考文献和两条待核验记录均保留。`hnu` 的正文引文采用上标，参考文献去掉句末标点。 |
| 中英文摘要 | 中文与英文均可见。两种摘要沿用正文章节的字体和样式，没有独立英文摘要样式。 |
| 封面、页眉页脚和页码 | 标题、封面信息和摘要连续排在第一页。只有一个节，无页眉、页脚和页码。 |
| 目录 | 文件没有 TOC 域。 |

两份 DOCX 的 `document.xml` 都可解析。`w:sectPr` 为 1，`w:tbl`、`w:drawing`、`w:numPr`、`w:pgNumType`、页眉页脚引用、`w:instrText`、`w:footnoteReference` 和 `m:oMath` 均为 0。`hnu` 的 `w:vertAlign` 为 3（两个引用加样稿原有上标），`generic` 为 1。
