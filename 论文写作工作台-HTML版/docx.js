(() => {
  "use strict";

  const encoder = new TextEncoder();
  const documentNs = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const relationNs = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const packageNs = "http://schemas.openxmlformats.org/package/2006";
  const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

  function xml(value) {
    return value
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
      .replace(/[&<>]/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[character]);
  }

  function runProperties(format) {
    const p = (format.bold ? "<w:b/>" : "")
      + (format.italic ? "<w:i/>" : "")
      + (format.underline ? '<w:u w:val="single"/>' : "")
      + (format.strike ? "<w:strike/>" : "")
      + (format.superscript ? '<w:vertAlign w:val="superscript"/>' : "")
      + (format.subscript ? '<w:vertAlign w:val="subscript"/>' : "");
    return p ? `<w:rPr>${p}</w:rPr>` : "";
  }

  function runXml(part, format = {}) {
    if (format.br) return "<w:r><w:br/></w:r>";
    const pieces = String(part).split("\t").map(p => `<w:t xml:space="preserve">${xml(p)}</w:t>`).join("<w:tab/>");
    return `<w:r>${runProperties(format)}${pieces}</w:r>`;
  }

  function paragraph(content, style = "") {
    const properties = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : "";
    const runs = typeof content === "string"
      ? runXml(content)
      : content.map(seg => runXml(seg.text, seg)).join("");
    return `<w:p>${properties}${runs}</w:p>`;
  }

  // 排版规格：generic 为原型默认；hnu 依据湖南科技大学研究生学位论文撰写规范
  const PROFILES = {
    generic: {
      body: { eastAsia: "SimSun", ascii: "Calibri", size: 24, line: 360, after: 150 },
      title: { size: 36, bold: true, face: "Microsoft YaHei" },
      h1: { size: 28, bold: true, face: "Microsoft YaHei", before: 260, after: 120 },
      h2: { size: 24, bold: true, face: "Microsoft YaHei", before: 260, after: 120 },
      h3: { size: 22, bold: true, face: "Microsoft YaHei", before: 180, after: 80 },
      reference: { size: null, face: null },
      margins: { top: 1440, right: 1440, bottom: 1440, left: 1440 },
      citeSuperscript: false,
      refEndPunct: true,
    },
    hnu: {
      body: { eastAsia: "SimSun", ascii: "Times New Roman", size: 24, line: 300, after: 0 },
      title: { size: 36, bold: true, face: "SimSun" },
      h1: { size: 36, bold: true, face: "SimSun", before: 240, after: 240 },
      h2: { size: 30, bold: true, face: "SimSun", before: 120, after: 120 },
      h3: { size: 28, bold: true, face: "SimSun", before: 60, after: 60 },
      reference: { size: 18, face: "SimSun" },
      margins: { top: 1701, right: 1417, bottom: 1701, left: 1417 },
      citeSuperscript: true,
      refEndPunct: false,
    },
  };
  const font = (face, ascii = "Calibri") => `<w:rFonts w:ascii="${ascii}" w:hAnsi="${ascii}" w:eastAsia="${face}"/>`;
  const style = (id, name, cfg, level = "") =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/>
      <w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/>
      <w:spacing w:before="${cfg.before}" w:after="${cfg.after}"/>${level}</w:pPr>
      <w:rPr>${font(cfg.face)}${cfg.bold ? "<w:b/>" : ""}<w:sz w:val="${cfg.size}"/></w:rPr></w:style>`;
  function buildStyles(pf) {
    const refs = pf.reference.size
      ? `<w:style w:type="paragraph" w:styleId="Reference"><w:name w:val="Reference"/><w:basedOn w:val="Normal"/>
         <w:next w:val="Normal"/><w:pPr><w:spacing w:after="0" w:line="${pf.body.line}" w:lineRule="auto"/></w:pPr>
         <w:rPr>${font(pf.reference.face, pf.body.ascii)}<w:sz w:val="${pf.reference.size}"/></w:rPr></w:style>`
      : "";
    return `<w:styles xmlns:w="${documentNs}">
      <w:docDefaults>
        <w:rPrDefault><w:rPr>${font(pf.body.eastAsia, pf.body.ascii)}<w:sz w:val="${pf.body.size}"/><w:lang w:eastAsia="zh-CN"/></w:rPr></w:rPrDefault>
        <w:pPrDefault><w:pPr><w:spacing w:after="${pf.body.after}" w:line="${pf.body.line}" w:lineRule="auto"/></w:pPr></w:pPrDefault>
      </w:docDefaults>
      <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
      ${style("Title", "Title", pf.title)}
      ${style("Heading1", "heading 1", pf.h1, '<w:outlineLvl w:val="0"/>')}
      ${style("Heading2", "heading 2", pf.h2, '<w:outlineLvl w:val="1"/>')}
      ${style("Heading3", "heading 3", pf.h3 || pf.h2, '<w:outlineLvl w:val="2"/>')}
      ${refs}
    </w:styles>`;
  }

  const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
    let value = index;
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
    return value;
  });

  function packageArchive(files, type = 'application/zip') {
    const chunks = [];
    const directory = [];
    let offset = 0;
    let directorySize = 0;

    for (const [path, content] of Object.entries(files)) {
      const name = encoder.encode(path);
      const data = content;
      let crc = 0xffffffff;
      for (const byte of data) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
      crc ^= 0xffffffff;

      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true);
      local.setUint16(12, 0x21, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, data.length, true);
      local.setUint32(22, data.length, true);
      local.setUint16(26, name.length, true);
      chunks.push(local.buffer, name, data);

      const central = new DataView(new ArrayBuffer(46));
      central.setUint32(0, 0x02014b50, true);
      central.setUint16(4, 20, true);
      central.setUint16(6, 20, true);
      central.setUint16(8, 0x0800, true);
      central.setUint16(14, 0x21, true);
      central.setUint32(16, crc, true);
      central.setUint32(20, data.length, true);
      central.setUint32(24, data.length, true);
      central.setUint16(28, name.length, true);
      central.setUint32(42, offset, true);
      directory.push(central.buffer, name);
      directorySize += central.byteLength + name.length;
      offset += local.byteLength + name.length + data.length;
    }

    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, directory.length / 2, true);
    end.setUint16(10, directory.length / 2, true);
    end.setUint32(12, directorySize, true);
    end.setUint32(16, offset, true);
    return new Blob([...chunks, ...directory, end.buffer], { type });
  }

  function packageDocx(files) {
    const contents = Object.fromEntries(Object.entries(files).map(([path, value]) => [path, encoder.encode(declaration + value)]));
    return packageArchive(contents, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  }

  window.workbenchZip = packageArchive;

  function mergeProfile(base, custom) {
    if (!custom || typeof custom !== 'object') return base;
    const out = structuredClone(base);
    for (const section of ['body', 'title', 'h1', 'h2', 'h3', 'reference', 'margins']) {
      if (custom[section] && typeof custom[section] === 'object') {
        out[section] = { ...(out[section] || {}), ...custom[section] };
      }
    }
    if (typeof custom.citeSuperscript === 'boolean') out.citeSuperscript = custom.citeSuperscript;
    if (typeof custom.refEndPunct === 'boolean') out.refEndPunct = custom.refEndPunct;
    return out;
  }

  function wordProfile(profile, customProfile) {
    return mergeProfile(Object.hasOwn(PROFILES, profile) ? PROFILES[profile] : PROFILES.generic, customProfile);
  }
  window.workbenchWordProfile = (profile, customProfile) => structuredClone(wordProfile(profile, customProfile));

  window.makeWordDocument = (title, blocks, references, hasSampleCitations, options = {}) => {
    const pf = wordProfile(options.profile, options.customProfile);
    const headingStyles = { H1: "Heading1", H2: "Heading1", H3: "Heading2", H4: "Heading3", H5: "Heading3", H6: "Heading3" };
    const refText = ref => (pf.refEndPunct ? ref : String(ref).replace(/[.。]\s*$/, ""));
    const refStyle = pf.reference.size ? "Reference" : "";
    const referenceNotes = options.referenceNotes || [];
    const pendingReferences = options.pendingReferences || [];
    const body = [
      paragraph(title, "Title"),
      ...(hasSampleCitations ? [paragraph("演示文稿 · 部分引用为虚构示例，请替换后再用于论文。")] : []),
      ...blocks.map(({ type, text, runs }) => paragraph(runs || text || "", headingStyles[type])),
      ...(references.length || referenceNotes.length || pendingReferences.length
        ? [paragraph("参考文献", headingStyles.H2 || "Heading1"),
           ...references.map(reference => paragraph(refText(reference), refStyle))]
        : []),
      ...(referenceNotes.length
        ? [paragraph("文末核查说明", headingStyles.H3), ...referenceNotes.map(note => paragraph(note))]
        : []),
      ...(pendingReferences.length
        ? [paragraph("待核验文献", headingStyles.H2), ...pendingReferences.map(note => paragraph(note))]
        : []),
    ].join("");
    const pgMar = `<w:pgMar w:top="${pf.margins.top}" w:right="${pf.margins.right}" w:bottom="${pf.margins.bottom}" w:left="${pf.margins.left}" w:header="720" w:footer="720" w:gutter="0"/>`;

    return packageDocx({
      "[Content_Types].xml": `<Types xmlns="${packageNs}/content-types">
        <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
        <Default Extension="xml" ContentType="application/xml"/>
        <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
        <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
      </Types>`,
      "_rels/.rels": `<Relationships xmlns="${packageNs}/relationships">
        <Relationship Id="rId1" Type="${relationNs}/officeDocument" Target="word/document.xml"/>
      </Relationships>`,
      "word/_rels/document.xml.rels": `<Relationships xmlns="${packageNs}/relationships">
        <Relationship Id="rId1" Type="${relationNs}/styles" Target="styles.xml"/>
      </Relationships>`,
      "word/styles.xml": buildStyles(pf),
      "word/document.xml": `<w:document xmlns:w="${documentNs}"><w:body>${body}
        <w:sectPr><w:pgSz w:w="11906" w:h="16838"/>${pgMar}</w:sectPr>
      </w:body></w:document>`,
    });
  };
})();
