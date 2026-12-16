# 知序论文导出回归样稿：关于中文与 English 混合文档、长标题换行、章节排版以及引用核查的完整功能测试

学位论文格式测试 · 合成样稿

## 摘要

中文摘要包含 English、数字 2026 与标点“示例”。**加粗**、*斜体*与上标<sup>2</sup>应保留。

## Abstract

This abstract mixes English with 中文 so both font families can be checked.

## 研究方法

正文引用 <span data-md-cite="1">[9]</span> 及 <span data-md-cite="2">[11]</span>。行内公式 $x^2+\alpha=3$，脚注在此[^scope]。

### 样本与流程

3. 第一个有序项目
   - 嵌套的无序项目
     1. 第三级有序项目
4. 第二个有序项目

- 独立的无序项目
  - 第二级无序项目

#### 这一小节使用较长的标题来检查标题自动编号之后跨行时文字能否自然换行以及标题和正文是否能保留在同一页

表：样本汇总

| 组别 | 数量 | 备注 |
| --- | ---: | --- |
| 中文甲组 | 12 | 基线组 |
| 中文乙组 | 15 | Mixed English 组 |

![蓝橙色试验图](./export-fixture.png)

图：试验图示

$$
\frac{a_1+b_2}{\sqrt{c}}=\beta
$$

## 结论

表格、图像、脚注和公式应与正文一起交付。

[^scope]: 这是实际脚注内容，应该从正文链接到页脚区域。

## 参考文献

1. 样稿作者甲. 中文样稿来源. 2024.
2. Fixture Author B. English fixture source. 2025.
