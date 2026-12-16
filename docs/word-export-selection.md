# Word 导出选型

选择 **dolanmiu/docx 9.17.0**，使用上游浏览器发行包的 `docx`、`docx/math` 和 `docx/html`。A、B 都生成了有效的 OOXML。B 在同一组嵌套列表上保留了起始序号，且直接接收工作台已经保存的编辑器 HTML，减少一次 HTML 转 Markdown 再解析的转换。

`test/word-export-prototypes.cjs` 可复现两份文件。A 使用 mdast2docx 2.1.0 处理完整 Markdown 样稿，并提供 PNG 数据解析器。B 使用同一图像及共同内容的最小 HTML 样稿。两份文件都由 LibreOffice Writer 26.8.3.1 实际读取并渲染为 PDF，逐页检查并核对 DOCX 部件。Microsoft Word 未安装。

| 项目 | A · mdast2docx | B · dolanmiu/docx |
| --- | --- | --- |
| 中文表格与图片 | 表格、右对齐数值、蓝橙测试图均可见 | 表格和相同 PNG 均可见。B 原型没有为数值列指定右对齐 |
| 多级混合列表 | 有序外层显示 `1、2`，样稿的起始序号 3 丢失。第三级显示 `1.1.1` | 同一组项目显示 `3、4`，中间保留无序级，第三级单独从 1 起 |
| 公式与脚注 | 行内式、分式和根号正常排版，页底有脚注文字 | 行内式、分式和根号正常排版，页底有脚注文字 |
| 页码和目录 | Writer 显示页脚 `1–3`。目录有多级目录项和引导线，初次渲染未填条目页码 | Writer 显示页脚 `1`。目录有多级目录项和引导线，初次渲染未填条目页码 |
| 字体和中英混排 | 正文配置东亚宋体、西文 Times New Roman，Writer 中两种文字均可读 | 同样配置，Writer 中两种文字均可读 |
| 包内结构 | 1 个表格、1 个绘图、2 个 OMML 公式，包含 `TOC`、页码配置与脚注引用 | 同样包含上述结构 |
| 实际打开与体积 | Writer 成功渲染 3 页，14,186 字节 | Writer 成功渲染 1 页，13,052 字节。两份输入长度不同，字节数不用于比较压缩效果 |
| 无构建接入 | npm 发行包采用 npm 模块和插件依赖，原型在 Node 中运行。全包 Node 路径跳过浏览器图片插件，改用核心 API 及显式解析器后图片正常 | 上游附带独立的浏览器 IIFE，经典 `<script>` 可直接加载 |

A 最初通过 `@m2d/md2docx` 高层封装请求 `buffer`，在 Node 中报 `buffer is not supported by this platform`。最终两套原型都走 Blob 输出。原型验证了 OMML 结构与 Writer 渲染，Microsoft Word 的打开提示及公式编辑操作仍待验证。
