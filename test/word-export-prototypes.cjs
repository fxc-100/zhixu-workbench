'use strict';

// Install docx@9.17.0 mdast2docx@2.1.0 unified@11 remark-parse@11 remark-gfm@4 remark-math@6 in an isolated directory.
const fs = require('node:fs/promises');
const path = require('node:path');
const { createRequire } = require('node:module');

async function main() {
  const [dependencies, output] = process.argv.slice(2).map(item => path.resolve(item));
  const requirePrototype = createRequire(path.join(dependencies, 'package.json'));
  const { toDocx } = requirePrototype('mdast2docx');
  const { imagePlugin, tablePlugin, listPlugin, mathPlugin } = requirePrototype('mdast2docx/plugins');
  const { unified } = requirePrototype('unified');
  const { Document, Packer, Paragraph, TextRun, Footer, TableOfContents, PageNumber, NumberFormat } = requirePrototype('docx');
  const { htmlToContent } = requirePrototype('docx/html');
  const png = await fs.readFile(path.join(__dirname, 'export-fixture.png'));
  const image = `data:image/png;base64,${png.toString('base64')}`;
  const styles = { default: { document: { run: { font: { ascii: 'Times New Roman', hAnsi: 'Times New Roman', eastAsia: 'SimSun' }, size: 24 } } } };
  const properties = { page: { pageNumbers: { start: 1, formatType: NumberFormat.DECIMAL } } };
  const footers = { default: new Footer({ children: [new Paragraph({ children: [new TextRun({ children: [PageNumber.CURRENT] })] })] }) };
  const md = await fs.readFile(path.join(__dirname, 'export-fixture.md'), 'utf8');
  const ast = unified().use(requirePrototype('remark-parse').default)
    .use(requirePrototype('remark-gfm').default).use(requirePrototype('remark-math').default)
    .parse(md.replace('./export-fixture.png', image).replace(/<\/?span\b[^>]*>/g, ''));
  const protoA = await toDocx(ast, {
    outputType: 'blob', docxProps: { styles }, sectionProps: { properties, footers }, toc: { title: '目录' },
    plugins: [tablePlugin(), listPlugin(), mathPlugin(), imagePlugin({
      imageResolver: async () => ({ type: 'png', data: png, transformation: { width: 320, height: 110 } }),
    })],
  });
  await fs.writeFile(path.join(output, 'proto-a.docx'), Buffer.from(await protoA.arrayBuffer()));

  const html = String.raw`<h1>知序论文导出回归样稿 · Word prototype</h1>
    <h2>Abstract</h2><p>This abstract mixes English with 中文。</p>
    <h2>研究方法</h2><p>行内公式 <span data-latex="x^2+\alpha=3">x^2+\alpha=3</span>，脚注<a role="doc-noteref" href="#fn-scope">1</a>。</p>
    <h3>样本与流程</h3><ol start="3"><li>第一个有序项目<ul><li>嵌套的无序项目<ol><li>第三级有序项目</li></ol></li></ul></li><li>第二个有序项目</li></ol>
    <table style="border-collapse:collapse"><tr><th>组别</th><th>数量</th><th>备注</th></tr><tr><td>中文甲组</td><td>12</td><td>基线组</td></tr><tr><td>中文乙组</td><td>15</td><td>Mixed English 组</td></tr></table>
    <p><img src="${image}" alt="蓝橙色试验图" /></p>
    <p style="text-align:center"><span data-latex="\frac{a_1+b_2}{\sqrt{c}}=\beta">\frac{a_1+b_2}{\sqrt{c}}=\beta</span></p>
    <section role="doc-footnotes"><ol><li id="fn-scope">这是实际脚注内容，应该从正文链接到页脚区域。</li></ol></section>`;
  const protoB = new Document({ styles, features: { updateFields: true }, sections: [{
    properties,
    footers,
    children: [new Paragraph('目录'), new TableOfContents('目录', { hyperlink: true, headingStyleRange: '1-3', beginDirty: true }), ...htmlToContent(html)],
  }] });
  await fs.writeFile(path.join(output, 'proto-b.docx'), Buffer.from(await (await Packer.toBlob(protoB)).arrayBuffer()));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
