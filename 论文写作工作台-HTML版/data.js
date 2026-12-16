/* 知序工作台 · 本地示例数据与文档模板
 * 仅用于离线演示检索与引用流程；所有题录均为示例，使用前请对照原文核对。
 */
(() => {
  'use strict';

  // 示例题录：availability = citation(仅题录) / abstract(有摘要) / fulltext(有全文线索)
  const sampleRecords = [
    { id: 's001', title: '生成式人工智能赋能高等教育的路径与挑战', author: '李文博, 张晓琳', year: '2025', source: '中国高教研究', type: 'J', doi: '10.16298/j.cnki.1004-3667.2025.03.008', keywords: ['生成式人工智能', '高等教育', '教学创新'], availability: 'abstract', abstract: '探讨生成式人工智能在高校教学、科研与管理中的应用路径，分析其在学术诚信、数据隐私与评估方式方面带来的挑战，并提出分层治理建议。' },
    { id: 's002', title: '大学生自主学习能力的结构与测量', author: '王静, 陈立新', year: '2024', source: '教育测量与评价', type: 'J', doi: '', keywords: ['自主学习', '量表编制', '大学生'], availability: 'fulltext', abstract: '基于自我决定理论编制大学生自主学习能力量表，经探索性与验证性因素分析验证其信效度，可作为教学干预的评估工具。' },
    { id: 's003', title: '生成式人工智能对学习者批判性思维的影响研究', author: '赵梓萱', year: '2025', source: '现代教育技术', type: 'J', doi: '10.3969/j.issn.1009-8097.2025.02.011', keywords: ['生成式人工智能', '批判性思维', '学习效果'], availability: 'abstract', abstract: '采用准实验研究设计，比较使用与未使用生成式AI辅助学习的学生在批判性思维测验上的差异，讨论工具依赖的潜在风险。' },
    { id: 's004', title: '智能时代大学生信息素养的构成与培养', author: '刘思远, 周敏', year: '2023', source: '图书馆论坛', type: 'J', doi: '', keywords: ['信息素养', '大学生', '智能时代'], availability: 'citation', abstract: '从信息意识、信息知识、信息能力与信息伦理四个维度重构大学生信息素养框架，提出融入通识课程的培养路径。' },
    { id: 's005', title: '文献综述的写作规范与常见误区', author: '孙慧', year: '2022', source: '学位与研究生教育', type: 'J', doi: '', keywords: ['文献综述', '学术写作', '研究生教育'], availability: 'abstract', abstract: '梳理文献综述在学位论文中的功能定位，指出罗列式综述、缺乏评述、来源单一等常见问题，并给出结构化写作建议。' },
    { id: 's006', title: '学术写作中的引用行为研究：基于过程视角', author: '黄磊, 吴桐', year: '2024', source: '科研管理', type: 'J', doi: '10.19571/j.cnki.1000-2995.2024.06.014', keywords: ['引用行为', '学术写作', '科研规范'], availability: 'citation', abstract: '通过访谈与写作过程追踪，分析研究者选择、组织与标注参考文献的决策过程，对写作工具设计提出启示。' },
    { id: 's007', title: '学习动机与学业投入的关系：自我效能感的中介作用', author: '郑雅婷', year: '2023', source: '心理发展与教育', type: 'J', doi: '', keywords: ['学习动机', '学业投入', '自我效能感'], availability: 'fulltext', abstract: '以高中生为样本检验自我效能感在学习动机与学业投入间的中介效应，为学习支持干预提供依据。' },
    { id: 's008', title: '混合式学习环境下大学生深度学习研究', author: '马欣怡, 高远', year: '2024', source: '电化教育研究', type: 'J', doi: '10.13811/j.cnki.eer.2024.05.009', keywords: ['混合式学习', '深度学习', '高等教育'], availability: 'abstract', abstract: '构建混合式学习环境下深度学习的影响因素模型，发现学习共同体与即时反馈对深度学习有显著正向作用。' },
    { id: 's009', title: '生成式人工智能辅助学术写作的伦理边界', author: '林泽宇', year: '2025', source: '自然辩证法研究', type: 'J', doi: '', keywords: ['人工智能伦理', '学术写作', '学术诚信'], availability: 'citation', abstract: '从作者身份、责任归属与透明披露三个层面讨论生成式AI参与学术写作的伦理边界，提出披露规范建议。' },
    { id: 's010', title: '高校研究生学术规范认知的现状与提升策略', author: '徐佳宁, 胡博文', year: '2023', source: '研究生教育研究', type: 'J', doi: '', keywords: ['学术规范', '研究生', '引用格式'], availability: 'citation', abstract: '调查研究生对参考文献著录、引用标注与学术不端界定的认知水平，提出嵌入课程的规范教育方案。' },
    { id: 's011', title: '基于知识图谱的文献综述辅助方法研究', author: '何俊杰', year: '2024', source: '情报杂志', type: 'J', doi: '10.3969/j.issn.1002-1965.2024.04.021', keywords: ['知识图谱', '文献综述', '研究方法'], availability: 'abstract', abstract: '提出基于知识图谱的文献聚类与脉络分析方法，帮助研究者快速识别研究主题演化路径与关键文献。' },
    { id: 's012', title: '大学生论文写作焦虑的成因与干预', author: '罗雨欣', year: '2022', source: '教育心理研究', type: 'J', doi: '', keywords: ['写作焦虑', '大学生', '论文写作'], availability: 'citation', abstract: '分析论文写作焦虑的主要来源，包括选题不确定、结构不清与反馈延迟，并验证分段指导的干预效果。' },
    { id: 's013', title: '人工智能教育应用的接受度模型：基于UTAUT框架的扩展', author: '蒋晨曦, 谢文博', year: '2025', source: '远程教育杂志', type: 'J', doi: '10.15881/j.cnki.cn33-1274/g4.2025.01.006', keywords: ['技术接受度', '人工智能教育', 'UTAUT'], availability: 'abstract', abstract: '扩展UTAUT模型，加入感知风险与学术诚信意识变量，解释学生对智能写作工具的使用意愿。' },
    { id: 's014', title: '论学术引用中的说服功能与规范约束', author: '程明远', year: '2021', source: '学术探索', type: 'J', doi: '', keywords: ['学术引用', '修辞', '学术规范'], availability: 'citation', abstract: '从修辞学角度分析学术引用的说服功能，讨论规范约束与表达自由之间的平衡。' },
    { id: 's015', title: '研究生科研训练中的文献管理行为研究', author: '范晓彤', year: '2024', source: '学位与研究生教育', type: 'J', doi: '', keywords: ['文献管理', '科研训练', '研究生'], availability: 'fulltext', abstract: '通过日志与访谈研究研究生使用文献管理工具的行为模式，发现分类混乱与去重困难是主要痛点。' },
    { id: 's016', title: '智能写作工具在英语学术写作中的效果：一项元分析', author: '沈亦舟, 韩璐', year: '2025', source: '外语教学与研究', type: 'J', doi: '', keywords: ['智能写作', '学术英语', '元分析'], availability: 'abstract', abstract: '整合32项实证研究的元分析结果显示，智能写作工具对语言质量提升显著，但对内容深度影响有限。' },
    { id: 's017', title: 'itura：面向研究生的文献综述写作支持工具设计', author: 'NoteLab 团队', year: '2025', source: '人机交互研究年报', type: 'R', doi: '', keywords: ['写作工具', '文献综述', '工具设计'], availability: 'citation', abstract: '示例条目：描述一款面向研究生的综述写作支持工具的界面设计与可用性评估结果。' },
    { id: 's018', title: '学位论文写作过程的时间管理策略', author: '邵逸凡', year: '2023', source: '高等教育研究', type: 'J', doi: '', keywords: ['学位论文', '时间管理', '写作过程'], availability: 'citation', abstract: '基于对毕业论文完成者的访谈，总结目标拆解、阶段性反馈与进度可视化三类时间管理策略。' },
    { id: 's019', title: '开放获取资源在高校图书馆的服务模式', author: '谭欣然', year: '2022', source: '大学图书馆学报', type: 'J', doi: '', keywords: ['开放获取', '图书馆服务', '高校'], availability: 'citation', abstract: '比较若干高校图书馆的开放获取资源揭示方式，提出嵌入文献管理工具的服务思路。' },
    { id: 's020', title: '生成式人工智能用于文献综述的可靠性评估', author: '邹明轩, 冯若溪', year: '2025', source: '情报理论与实践', type: 'J', doi: '', keywords: ['生成式人工智能', '文献综述', '可靠性'], availability: 'abstract', abstract: '以同一研究主题分别由AI与人工撰写综述，从覆盖度、准确性与引用真实性三个维度进行对照评估。' },
    { id: 's021', title: '大学生学术写作自我效能感的量表修订', author: '邱悦', year: '2023', source: '教育测量与评价', type: 'J', doi: '', keywords: ['自我效能感', '量表修订', '学术写作'], availability: 'citation', abstract: '对国外学术写作自我效能量表进行中文版修订，验证其在大学生样本中的信效度。' },
    { id: 's022', title: '参考文献著录格式自动化的实现路径', author: '尹子墨', year: '2024', source: '编辑学报', type: 'J', doi: '', keywords: ['参考文献', '著录格式', '自动化'], availability: 'citation', abstract: '讨论从题录元数据到GB/T 7714著录格式的转换规则，分析卷期页码缺失时的处理策略。' },
    { id: 's023', title: '基于设计的研究：学习支持工具的开发方法论', author: '梁思齐', year: '2021', source: '中国电化教育', type: 'J', doi: '', keywords: ['基于设计的研究', '学习支持', '方法论'], availability: 'citation', abstract: '介绍基于设计的研究（DBR）的基本流程与适用条件，为教育工具开发提供方法参考。' },
    { id: 's024', title: '研究生学术写作反馈机制研究', author: '莫语晨, 高远', year: '2024', source: '研究生教育研究', type: 'J', doi: '', keywords: ['写作反馈', '研究生', '导师指导'], availability: 'abstract', abstract: '分析导师反馈与同伴反馈在研究生论文修改中的作用，提出分阶段反馈的实施建议。' },
    { id: 's025', title: '生成式人工智能环境下大学生自主学习研究', author: '陈思远', year: '2025', source: '湖南科技大学', type: 'D', doi: '', keywords: ['生成式人工智能', '自主学习', '大学生'], availability: 'abstract', abstract: '学位论文示例：调查生成式AI辅助学习情境下大学生自主学习的现状与影响因素。' },
    { id: 's026', title: '混合式学习对研究生学术写作能力的影响', author: '林若彤', year: '2024', source: '华东师范大学', type: 'D', doi: '', keywords: ['混合式学习', '学术写作', '研究生'], availability: 'citation', abstract: '学位论文示例：通过准实验检验混合式写作训练对研究生论文质量的作用。' },
    { id: 's027', title: '学术写作与引用规范', author: '周明理', year: '2023', source: '高等教育出版社', type: 'M', doi: '', keywords: ['学术写作', '引用规范', '专著'], availability: 'citation', abstract: '专著示例：系统讲解学术写作结构、论证方式与参考文献著录规则。' },
    { id: 's028', title: '面向论文写作的题录管理工具设计', author: '许知远, 梁晨', year: '2025', source: '全国教育技术学术会议', type: 'C', doi: '', keywords: ['题录管理', '写作工具', '会议论文'], availability: 'citation', abstract: '会议论文示例：介绍题录管理、去重与引用插入一体化的工具设计。' },
  ];

  const TEMPLATE_CATEGORIES = [
    '本科毕业论文',
    '硕士学位论文',
    '博士学位论文',
    '开题报告',
    '课程论文',
    '文献综述',
    '期刊投稿',
    '其他模板',
  ];
  const COMMON_UNIVERSITIES = [
    '通用（不限高校）',
    '湖南科技大学',
    '清华大学',
    '北京大学',
    '浙江大学',
    '复旦大学',
    '上海交通大学',
    '南京大学',
    '武汉大学',
    '中山大学',
    '中南大学',
    '湖南大学',
    '华中科技大学',
    '四川大学',
    '北京师范大学',
    '华东师范大学',
    '中国人民大学',
    '哈尔滨工业大学',
    '西安交通大学',
    '同济大学',
  ];

  // 按身份区分的文档结构模板（支持一级 string、二级 {sub}、三级 {sub3}）。参考文献章节由导出器自动生成，模板中不重复设置。
  const proposal = { id: 'proposal-general', name: '开题报告（通用版）', university: '通用（不限高校）', college: '', category: '开题报告', source: 'builtin', levels: 2, desc: '依据开题报告通用模板，包含研究现状、研究内容、方法、进度与研究条件', headings: [
    '课题基本信息', {sub:'课题名称'}, {sub:'课题来源'}, {sub:'课题类型'}, {sub:'导师'}, {sub:'学生姓名'}, {sub:'学号'}, {sub:'专业'},
    '一、选题背景、研究目的及意义', {sub:'（一）选题背景'}, {sub:'（二）研究目的'}, {sub:'（三）研究意义'},
    '二、国内外研究现状及发展动态', {sub:'（一）国内的研究动态'}, {sub:'（二）国外的研究动态'}, {sub:'（三）文献述评'},
    '三、主要的研究思路和研究内容', {sub:'（一）研究思路'}, {sub:'（二）研究内容与拟定论文大纲'},
    '四、本选题的学术创新点和预期成果', {sub:'（一）学术创新'}, {sub:'（二）预期成果'},
    '五、拟采取的研究方法、措施和进度安排', {sub:'（一）拟采取的研究方法和措施'}, {sub:'（二）进度安排'},
    '六、已有的研究基础、存在的问题以及拟解决问题的途径', {sub:'（一）研究基础'}, {sub:'（二）存在问题'}, {sub:'（三）拟解决问题的途径'}
  ] };
  const hnuThesis = { id: 'hnu-gr-thesis', name: '湖南科技大学研究生学位论文', university: '湖南科技大学', college: '', category: '硕士学位论文', source: 'builtin', levels: 3, layoutId: 'hnu', layoutSummary: '宋体 小四(12pt) · 1.25倍行距 · 小二/小三/四号加粗 · 上下30/左右25mm', desc: '依据湖南科技大学研究生学位论文撰写规范定制，含完整一/二/三级章节结构与排版规格', headings: [
    '摘要',
    'Abstract',
    '绪论', {sub:'研究背景与问题提出'}, {sub:'研究目的与意义'}, {sub3:'理论意义'}, {sub3:'实践意义'}, {sub:'国内外研究现状'}, {sub:'研究内容、方法与技术路线'},
    '文献综述', {sub:'核心概念界定'}, {sub:'理论基础'}, {sub:'已有研究述评'},
    '理论基础与研究方法', {sub:'理论模型与研究假设'}, {sub:'研究设计与样本来源'}, {sub:'研究工具与变量测量'},
    '实证研究与结果分析', {sub:'描述性统计与信效度检验'}, {sub:'假设检验与实证分析'}, {sub3:'主要效应分析'}, {sub3:'稳健性与机制检验'}, {sub:'结果讨论'},
    '结论与展望', {sub:'主要研究结论'}, {sub:'管理与实践启示'}, {sub:'研究不足与未来展望'}
  ] };
  const chapterTemplates = {
    undergraduate: [
      { id: 'ug-thesis', name: '本科毕业论文', university: '通用（不限高校）', college: '', category: '本科毕业论文', source: 'builtin', levels: 3, desc: '含一/二/三级标题：摘要、引言、研究方法、结果与分析、结论', headings: [
        '摘要',
        '引言', {sub:'研究背景与问题提出'}, {sub:'研究目的与意义'}, {sub:'国内外研究现状'},
        '研究方法', {sub:'研究对象与样本'}, {sub:'研究工具与数据来源'}, {sub:'研究设计与分析方法'},
        '结果与分析', {sub:'整体特征分析'}, {sub:'核心发现分析'}, {sub3:'关键维度对比'}, {sub3:'影响机制分析'},
        '结论', {sub:'主要研究结论'}, {sub:'研究局限与未来展望'}
      ] },
      { id: 'ug-course', name: '课程论文', university: '通用（不限高校）', college: '', category: '课程论文', source: 'builtin', levels: 3, desc: '含多级标题：引言、正文论述、讨论、结论', headings: [
        '引言', {sub:'问题缘起'}, {sub:'研究意义'},
        '正文论述', {sub:'核心概念与分析框架'}, {sub:'实证观察与论证'}, {sub3:'核心论据分析'}, {sub3:'典型案例解析'},
        '讨论', {sub:'发现解释与对话'}, {sub:'局限与反思'},
        '结论'
      ] },
      { id: 'ug-review', name: '文献综述', university: '通用（不限高校）', college: '', category: '文献综述', source: 'builtin', levels: 3, desc: '含多级标题：研究背景、概念与理论、文献概况、研究评述', headings: [
        '研究背景', {sub:'选题缘由与综述范围'},
        '概念与理论', {sub:'核心概念界定'}, {sub:'主要理论基础'},
        '文献概况', {sub:'总体发文与研究趋势'}, {sub:'主要研究议题分类'}, {sub3:'研究视角演进'}, {sub3:'研究方法分布'},
        '研究评述', {sub:'现有成果总结'}, {sub:'研究缺口与未来方向'}
      ] },
      proposal,
      { id: 'none', name: '空白文档', university: '通用（不限高校）', college: '', category: '其他模板', source: 'builtin', desc: '自行编写结构', headings: [] },
    ],
    graduate: [
      { id: 'gr-thesis', name: '学位论文', university: '通用（不限高校）', college: '', category: '硕士学位论文', source: 'builtin', levels: 3, desc: '含一/二/三级标题：绪论、文献综述、理论基础与研究方法、研究设计与分析、结论与展望', headings: [
        '绪论', {sub:'研究背景与问题提出'}, {sub:'研究意义'}, {sub3:'理论意义'}, {sub3:'实践意义'}, {sub:'研究内容与技术路线'},
        '文献综述', {sub:'核心概念界定'}, {sub:'国内外研究现状'}, {sub:'现有研究述评'},
        '理论基础与研究方法', {sub:'理论框架与研究假设'}, {sub:'研究设计与样本选取'}, {sub:'变量测量与分析方法'},
        '研究设计与分析', {sub:'实证结果呈现'}, {sub:'深入讨论与稳健性检验'}, {sub3:'机制分析'}, {sub3:'异质性讨论'},
        '结论与展望', {sub:'主要研究结论'}, {sub:'研究不足与未来展望'}
      ] },
      hnuThesis,
      { id: 'gr-review', name: '文献综述', university: '通用（不限高校）', college: '', category: '文献综述', source: 'builtin', levels: 3, desc: '含多级标题：研究背景、概念界定与理论基础、国内外研究现状、研究评述', headings: [
        '研究背景', {sub:'问题提出与文献检索策略'},
        '概念界定与理论基础', {sub:'核心构念界定'}, {sub:'理论演化脉络'},
        '国内外研究现状', {sub:'国内研究进展'}, {sub3:'理论探讨脉络'}, {sub3:'实证研究聚焦'}, {sub:'国外研究进展'},
        '研究评述', {sub:'共识、分歧与研究缺口'}
      ] },
      proposal,
      { id: 'none', name: '空白文档', university: '通用（不限高校）', college: '', category: '其他模板', source: 'builtin', desc: '自行编写结构', headings: [] },
    ],
    other: [
      { id: 'smart', name: '文献综述结构', university: '通用（不限高校）', college: '', category: '文献综述', source: 'builtin', levels: 3, desc: '含多级标题：研究背景、概念与理论、文献概况和研究评述', headings: [
        '研究背景', {sub:'选题依据与综述界定'},
        '概念与理论', {sub:'核心概念辨析'}, {sub:'分析框架'},
        '文献概况', {sub:'主题聚类与研究进展'}, {sub3:'核心流派对比'}, {sub3:'研究工具与样本特征'},
        '研究评述', {sub:'现存不足与拓展路径'}
      ] },
      { id: 'standard', name: '标准论文结构', university: '通用（不限高校）', college: '', category: '期刊投稿', source: 'builtin', levels: 3, desc: '含多级标题：引言、方法、结果和讨论', headings: [
        '引言', {sub:'研究背景与问题提出'}, {sub:'文献缺口与研究假设'},
        '方法', {sub:'研究对象与程序'}, {sub:'测量工具与数据处理'},
        '结果', {sub:'描述性统计与主要结果'}, {sub3:'核心效应检验'}, {sub3:'补充检验'},
        '讨论', {sub:'理论与实践启示'}, {sub:'研究局限与展望'}
      ] },
      hnuThesis,
      proposal,
      { id: 'none', name: '空白文档', university: '通用（不限高校）', college: '', category: '其他模板', source: 'builtin', desc: '自行编写结构', headings: [] },
    ],
  };

  window.ZHIXU_DATA = { sampleRecords, chapterTemplates, TEMPLATE_CATEGORIES, COMMON_UNIVERSITIES };
})();
