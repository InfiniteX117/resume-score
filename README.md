# 大学生简历评分（resume-score）

面向在校大学生的简历评分内核：输入一份结构化简历，输出 0–100 的总分、五个维度的拆解、扣分理由与提分建议。

> 当前进度：**P0 + P1 + P2 + P3 + P4 完成**——评分内核是纯函数，可经 CLI、单元测试、本地网页（表单 + 右栏实时分数）使用；网页支持上传 PDF 简历自动填表（纯规则、只填空位），能导出带明细的报告、把简历存成文件后再载入对比进步，还能 `npm run build` 出一份纯静态版直接挂到 GitHub Pages（PDF 解析改在浏览器里做）。

## 快速开始

```bash
cd resume-score
node --version        # 需要 >= 22.18（直接运行 .ts，无需编译）
npm test              # 116 条测试（含黄金用例、PDF 抽取、字段识别、报告与存档、静态构建）
npm run dev           # 打开本地网页版：http://127.0.0.1:5178
npm run demo          # 用内置示例简历出报告
npm run build         # 生成静态版到 dist/（给 GitHub Pages 用）
npm run preview       # 本地预览静态版：http://127.0.0.1:5179
node scripts/score.ts tests/fixtures/resume-basic.json        # 打一份真实结构的简历
node scripts/score.ts tests/fixtures/resume-basic.json --json # 机器可读输出
node scripts/parse-pdf.ts "C:\path\to\简历.pdf"               # 只看 PDF 抽出来的正文
node scripts/parse-resume.ts "C:\path\to\简历.pdf"            # 看 PDF → 字段识别结果
```

`resume.json` 的结构见下方「输入格式」。

## 网页版（P1）：`npm run dev`

浏览器打开 `http://127.0.0.1:5178`（端口被占用会自动 +1，控制台会打印实际地址）。

- **左边一屏**放完五个维度：学历 / 经验 / 技能 / 项目 / 专业。经历、项目、技能、证书都可增删平铺；进阶字段（排名、辅修、相关课程、培养方式、项目人数 / 奖项 / 是否上线、证书等级）收在「更多」折叠里。
- **右边固定一栏**：总分（大字）+ 一位小数 + A–E 等级 + 五条维度分与进度条 + 每个维度的「为什么没满分」（缺失 / 扣分原因）。
- 输入即评分（120ms 防抖），**不保存**：刷新即清空，也没有任何数据离开本机。
- 「填入示例」会灌入 `data/sample-resume.ts` 的同一份数据；空表单起步是 60（全部按缺失的中性分），所以别以为坏了。
- **填校名就把层级填进下拉**：院校库认得就直接写进「层级」下拉并说明理由（近似档标成琥珀色）。识别错了直接在下拉里改，改了之后就不再跟着校名跑；把下拉切回「自动识别（按校名）」可以恢复跟随。

### 为什么页面分数和 CLI 一定一致

页面不实现任何评分规则，`web/app.js` 直接 `import '../lib/scoring/index.ts'`。浏览器跑不了 TypeScript，因此 `scripts/serve.ts` 在响应 `.ts` 请求时用 `module.stripTypeScriptTypes(src, { mode: 'transform' })` 现场转译（带 mtime 缓存）。**同一份内核源码**，两边不存在第二套规则。

- 页面由 `/` 提供，资源都在 `/web/` 下，所以 `index.html` 里有 `<base href="/web/" />`；去掉它浏览器会去请求 `/app.js`、`/styles.css` 并 404（`tests/serve.test.ts` 锁住了这一点）。
- 想核对某个填法：页面按 F12 在控制台执行 `window.__resumeScoreDebug`，里面就是当前 `profile` 与 `report`，可直接喂给 `node scripts/score.ts --json`。

### 几个刻意的取舍

- 院校未收录时**不硬猜**：提示手动选层级，不选就按缺失 60 计（与规范一致）。
- 「确认没有」优先于已填内容：勾了就把该块淡化、不计入分数（内容保留，取消勾选即恢复）。
- 经验维度要「实习」「校园」**两类都勾**「确认没有」才按底分 15 计，只勾一类时另一类仍算未填写。
- 右栏不给 Top3 建议——这是 P0 内核的能力，页面按约定只呈现事实。

## 上传 PDF 自动填表（P2）

在网页左上角的「从 PDF 简历导入」卡片里拖入或选择一份 PDF，它会把**没填的空位**填上，手填过的内容一个字都不动。

- **零依赖解析**：`lib/parse/pdf.ts` 自己读 PDF 的对象表、解 FlateDecode 流、按字体 `/ToUnicode` 还原汉字、按矩阵还原坐标再重排成行（WPS 那种「每个字一个 Tm + 靠 TD 平移」的排版也能读对，`tests/pdf.test.ts` 里有对照用例）。不装任何 npm 包，也不调用外部命令。
- **纯规则抽字段**：`lib/parse/resume-fields.ts` 用正则 + 院校库 + 技能词表把正文拆成 学校 / 专业 / 学历 / 课程 / GPA / 实习 / 项目 / 技能 / 证书，每条命中都带原文片段（页面上能看到「依据」）。抽不到就留空，**不猜、不编**。
- **只填空位**：学校、专业、GPA 这些单值字段只在空着时填；经历和项目按「公司+岗位」「项目名」去重后追加；技能是并集。第二次导入同一份 PDF 会显示「没有可填的空位，跳过 N 个已填内容」。
- **边界**（都写在页面上，不静默失败）：
  - 扫描件 / 图片版 PDF 没有文字层 → 422 并提示先「另存为 PDF」；本工具没有 OCR。
  - 加密 PDF → 直接提示去掉密码保护。
  - 院校库里没有的学校只填名字、**不给层级**，并提示手动选（不选就按缺失 60 计）。
  - 实习 / 项目切分靠标题和编号启发式，所以页面提供了「看看识别出来的原文」对照区，认错了能立刻看出来。
- **为什么不用大模型**：本机虽有 Ollama，但 PDF 无法栅格化成图片（没有 pdfium/mupdf），vision 用不上；纯规则免费、秒级、结果可复现，也不会把简历内容编造成没写过的经历。

接口：`POST /api/parse-pdf`（`content-type: application/pdf`，原始字节，上限 8 MB），返回 `{ ok, parse: { pageCount, hasTextLayer, text, fields, hits, notes, warnings } }`。文件只在内存里过一遍，不落盘。

## 导出报告与存档对比（P3）

顶栏三个按钮，都只作用于你本机，不需要账号、也不联网：

- **导出报告** → 下载 `简历评分报告-YYYYMMDD-NN分.html`。这是一个**自包含**的单文件（内联样式、没有外链、没有图片），双击用浏览器打开就是完整报告：总分与等级、五维得分与权重、每个维度的子项 / 判定依据 / 扣分项 / 缺失原因、以及目标方向。想给别人看或留档，在报告页里按 Ctrl+P → 「另存为 PDF」即可。
  - 为什么不做 PDF 直接导出：项目零依赖，中文 PDF 要内嵌字体子集和 CMap，自己写等于重造排版引擎；「HTML + 浏览器打印」效果一样，还更容易存档和搜索。
- **保存存档** → 下载 `简历存档-YYYYMMDD-HHmm-NN分.json`，里面是简历内容 + 当时的分数快照 + 规则版本。**这是用户自己保管的文件**，服务端不写任何库。
- **载入存档** → 选一个存档，右栏底部出现「对比上一份」：总分与五维都显示 `旧 → 新（±差）`，涨绿跌红；下面还能「用这份存档覆盖表单」接着上次那版改，「清除对比」随时收掉。
  - 观察进步的正常用法：改完一版先「保存存档」，继续改，之后再「载入」旧的那份看差值；改的是存档本身时，点「用这份存档覆盖表单」把内容写回表单再编辑。

> 小提示：浏览器会限制「同一个页面里短时间内连续触发多次下载」，如果你连着点「导出报告」和「保存存档」，第二个可能被静默拦下（下载栏里有提示）。分开点就行。

## 静态版（P4）：挂到 GitHub Pages

不用这台电脑开着服务，别人（或你自己在外面）也能打开用：`npm run build` 把 TS 内核预编译成浏览器能直接 import 的 JS，产出 `dist/`，托管任意静态空间即可。

```bash
npm run build     # 生成 dist/（约 24 个文件、554 KB，最大的 data/schools.js 348 KB）
npm run preview   # 本地按「纯静态」方式跑一遍，http://127.0.0.1:5179
```

**发布到 GitHub Pages**——仓库用的是「`gh-pages` 分支 + 预构建产物」，不依赖 CI，任何权限的令牌都能推：

```bash
npm run build                                             # 先产出 dist/
git subtree push --prefix dist origin gh-pages            # 或者直接把 dist/ 内容推到 gh-pages 分支
```

1. 分支首次推送后，仓库 **Settings → Pages → Source** 选 **Deploy from a branch** → 分支 `gh-pages`、目录 `/ (root)`。
2. 地址形如 `https://<用户名>.github.io/resume-score/`（本仓库：<https://InfiniteX117.github.io/resume-score/>）。
3. 每次改完代码重新 `npm run build` 并推一次 `gh-pages` 即可。

想换成「push 自动构建」也可以：把 `deploy/pages.yml` 复制到 `.github/workflows/pages.yml` 再提交——注意 GitHub 只允许**带 `workflow` 权限**的令牌操作工作流文件，网页端直接新建也行。改好后把 Pages 的 Source 切成 **GitHub Actions**。

**静态版和本地版的差别，只有一处**：没有后端 `/api/parse-pdf` 了。

| | 本地版 `npm run dev` | 静态版 `npm run build` |
| --- | --- | --- |
| 评分 | 浏览器直接 import TS 内核（服务端现场转译） | 浏览器 import 预编译的 JS 内核（同一份源码） |
| PDF 导入 | 服务端 `lib/parse/pdf-node.ts`（node:zlib） | 浏览器 `web/pdf-browser.js`（`DecompressionStream`） |
| 报告 / 存档 / 对比 | 纯前端，无差别 | 同左 |

- 浏览器端解压用 `DecompressionStream`（Chrome / Edge 80+、Safari 16.4+、Firefox 113+）。太旧的浏览器会明确提示「不支持 DecompressionStream」，而不是白屏。
- 静态版**必须经 HTTP 打开**（Pages、`npm run preview` 都行）；直接双击 `dist/index.html` 用 `file://` 打开会因 ES module 的同源策略失败。
- 两边的 PDF 解析与字段识别是**同一份** `lib/parse/pdf.ts` + `lib/parse/resume-fields.ts`：Node 端注入 `node:zlib`，浏览器端先用 `listCompressedStreams()` 把所有内容流解压成缓存表再交给同一套同步逻辑，所以识别结果完全一致（本地实测同一份简历：19 个空位、总分 46）。
- `tests/build-static.test.ts` 专门锁住「静态包不能残留 TS 语法 / 不能有 .ts 导入 / 不能打包 `pdf-node.ts`」——这几类错误在 `npm run dev` 下完全看不出来，只有挂到 Pages 才白屏。
- 静态构建会在 `dist/index.html` 的 `<head>` 里写 `<meta name="resume-score-build" content="static">`，页面看到它就**直接走浏览器解析，不碰 `/api/parse-pdf`**。原因是实测发现：GitHub Pages 对 POST **既不给 405 也不报错，请求就一直挂着**——只靠 `try/catch` + 状态码判断会让「正在解析…」永远停在那里。没有标记的场合（比如把 `dist/` 放到别的托管）也有 2.5 秒超时兜底，超时后同样回落到浏览器解析。

## 评分口径

### 总分

```
S = 0.25·S_edu + 0.25·S_exp + 0.25·S_skill + 0.15·S_proj + 0.10·S_major
```

- 权重之和恒为 100（`verifyWeights()` 在测试中强制校验）。
- 各维度先算 0–100 分，内部保留 1 位小数；总分 `clamp(0, 100)`，展示时四舍五入取整。
- 等级带：A ≥90 优秀 / B 80–89 良好 / C 70–79 中等 / D 60–69 及格 / E <60 待提升。

### 学历（25%）

**S_edu = 学校层级分，不做任何加减**（GPA、学历层次都放到「专业」维度，避免同一件事被扣两次）。

| 层级 | 分值 |
|---|---|
| C9 | 100 |
| 985（非 C9） | 92 |
| 211（非 985） | 85 |
| 双一流（非 211） | 77 |
| 一本公办 | 71 |
| 二本公办 | 62 |
| 民办（含独立学院） | 53 |
| 专科（规范未覆盖） | 53 + 记录原因 |
| 海外（规范未覆盖） | QS ≤100=92 / ≤300=85 / ≤500=77 / 其余=71 |
| 未识别 / 缺失 | **60 + 记录原因**（规范原文） |

- **院校库覆盖全国普通高校（2890 条）**：`data/schools.ts` 由 `scripts/build-schools.ts` 从教育部 2024 年《全国普通高等学校名单》（2868 所，静态表格页）生成，另补 4 所名单外的军队 / 科研院校 + 18 所港澳台。
  - 官方档（**确定**，共 148 个名字）：C9 9 所、985 39 所、211 116 所、双一流 148 所；数据源为教育部 211 名单页 + 公开 985 / 双非双一流名单，生成时断言三者数量，不符直接报错。
  - **一本 / 二本 / 民办 / 专科没有官方「批次」名单**（2021 年批次合并后更没有），因此：民办 = 名单备注「民办」；专科 = 名单「办学层次：专科（高职）」；公办本科以「校名以大学结尾 → 一本、以学院结尾 → 二本」近似。这些条目带 `approximate: true`，页面会显式提示「按校名推算的近似档次，可直接在「层级」下拉里改」。
  - 分校区 / 医学部按主体校定级（哈工大威海、北大医学部、中国石油大学（北京）克拉玛依校区…）；独立学院按民办，**不会**继承母体校的 985/211（「南京大学金陵学院」= 民办 53）。
  - 重新生成：`node scripts/build-schools.ts`（会重新抓教育部名单，约 10 秒；生成器内部校验总数 2868 / 本科 1308，页面改版时会直接报错而不是写入残缺数据）。**没有外网也能用**：`data/schools.ts` 已随仓库提交，不重新生成就不需要联网。
  - 抓取目标（都在 `scripts/build-schools.ts` 顶部常量里，改版时只需改这几行）：

    | 用途 | 地址 |
    |---|---|
    | 全国普通高校名单（2868 所，2024-06-20） | `https://www.eol.cn/m/gaokao/202406/t20240622_2618304.shtml`（教育部原页已 404，这里是中国教育在线转载的同一份表格） |
    | 211 名单（112 所，按校区口径展开为 116） | `http://www.moe.gov.cn/srcsite/A22/s7065/200512/t20051223_82762.html` |
    | 985 名单（39 所） | `https://fzgh.upc.edu.cn/_t1607/2018/0227/c7540a131857/page.htm` |
    | 双非双一流（32 所） | `https://lib.kmu.edu.cn/info/1102/9343.htm` |
    | 港澳台（18 所） | 人工整理，写在生成器里 |

  - 匹配不到时仍然**不硬猜**：要求手动指定 `schoolTier`，不选就按缺失 60 计（与规范一致）。

### 其余四维（子项权重见 `lib/scoring/config.ts`）

| 维度 | 子项 |
|---|---|
| 经验 25% | 相关实习 55%（`Σ min(月数,12) × 相关度系数(高1.0/中0.7/低0.4) × 8`，封顶 100）+ 校园实践 25%（单项封顶 40）+ 成长轨迹 20% |
| 技能 25% | 岗位覆盖度 45%（必备权重 2 / 加分权重 1）+ 证据强度 35%（被使用 100 / 有证书 85 / 仅罗列 40 / 未标注 50）+ 证书语言 20%；声明 ≥12 项且 ≥60% 仅罗列时证据强度 ×0.7 |
| 项目 15% | 相关性与复杂度 35% + 个人贡献与可验证性 40%（角色 25 / 量化 35 / 链接 40）+ 产出与影响 25%；多项目按 `0.7×最高 + 0.3×平均` 聚合 |
| 专业 10% | 对口度 55%（高 100 / 中 75 / 低 50 / 不对口 35）+ 学业表现 30%（GPA 分档与排名取较高者）+ 跨专业补强 15%（仅当对口度 <75 时才需要） |

目标方向共 9 个：后端 / 前端 / 算法 / 数据 / 测试 / 产品 / 运营 / 金融 / 硬件嵌入式。未指定时按专业推断，报告 `meta.roleInferred = true` 并给出提示。

### 「缺失」与「确认没有」必须分开

| 情况 | 处理 |
|---|---|
| 字段缺失（`undefined`，抽取失败/没填） | 该维度按中性 **60** + `missingReasons` |
| 明确没有（空数组 `[]`） | 按维度底分：经验 **15** / 项目 **10** / 技能 **20** |
| 学校未识别 | 60 + 原因（规范原文） |

这是最容易做错的地方：解析层必须显式区分「没抽到」和「确实没有」，否则会把大一学生的空经历抬成 60 分。

## 输入格式

```jsonc
{
  "education": {
    "school": "南京大学",          // 也可直接给 schoolTier: "c9"
    "degree": "本科",              // 专科 / 本科 / 硕士 / 博士
    "major": "软件工程",
    "gpa": 3.8, "gpaScale": 4,     // 百分制请给 gpaScale: 100
    "rankPct": 5,                  // 排名前 5%
    "minor": ["心理学"],
    "relatedCourses": ["数据结构"]
  },
  "experiences": [
    { "company": "字节跳动", "role": "后端开发实习生", "kind": "internship",
      "start": "2024-07", "end": "2024-12", "months": 6,
      "relevance": "high", "bullets": ["接口 P99 从 800ms 降到 220ms"] },
    { "role": "学生会技术部部长", "kind": "campus", "months": 10, "bullets": ["带队 12 人"] }
  ],
  "projects": [
    { "name": "校园二手交易平台", "role": "后端负责人", "stack": ["Java", "MySQL", "Redis"],
      "metrics": ["每日 300 单"], "links": ["https://github.com/..."], "teamSize": 4, "isOnline": true }
  ],
  "skills": [ { "name": "Java", "evidence": "used" } ],   // used / listed / certified
  "certificates": [ { "name": "CET-6" } ],
  "targetRole": "back_end"
}
```

`kind` 省略时按实习处理；`months` 省略时由 `start`/`end` 推算，再退化为 3 个月并写入证据。

## 目录结构

```
resume-score/
  lib/scoring/
    types.ts        输入/输出类型（含「缺失 vs 确认没有」的约定）
    config.ts       权重、层级分表、等级带、缺失分、底分、roundTo/clamp
    text.ts         文本归一化、量化描述识别、年月解析
    education.ts    院校匹配 + 学历分
    experience.ts   经验三维
    skills.ts       技能三维 + 反堆砌
    projects.ts     项目三维 + 聚合
    major.ts        GPA/排名折算 + 对口度 + 补强
    role.ts         专业 → 岗位族推断
    suggestions.ts  按边际收益排序的提分建议
    index.ts        scoreResume() 总入口
  data/             schools.ts / major-map.ts / role-requirements.ts / sample-resume.ts / golden-cases.json
  scripts/          score.ts（CLI）、print-golden.ts（黄金用例复核）、serve.ts（本地网页服务）、
                    serve-static.ts（静态版预览）、build-static.ts（生成 dist/）、parse-pdf.ts、parse-resume.ts、
                    build-schools.ts（重建院校库）
  lib/parse/        pdf.ts（纯 JS 的 PDF 文字层抽取）、pdf-node.ts（node:zlib 适配，浏览器不用）、resume-fields.ts（正文 → 字段）
  web/              index.html / styles.css / app.js（表单 + 右栏实时分数，无构建）
                    report-html.js（自包含报告 HTML）、archive.js（存档序列化 / 校验 / 对比）
                    pdf-browser.js（静态版：用 DecompressionStream 在浏览器里解压 PDF）
  tests/            116 条用例（含黄金回归、HTTP 层、PDF 抽取、字段识别、报告与存档、静态构建）+ fixtures/resume-basic.json
  deploy/pages.yml  可选：把 push → 测试 → 构建 → 发布的 GitHub Actions 工作流模板（复制到 .github/workflows/ 生效）
```

## 维护须知

1. **改规则必须同步三处**：`config.ts` 的 `RULE_VERSION`、`data/golden-cases.json` 的 `version` 与期望分、README 的口径表。黄金用例会对不上就报错，这正是它的作用。
2. 复核黄金用例：`node scripts/print-golden.ts` 会逐条打印当前分与期望分及偏差。
3. **Windows 沙箱下必须用 `--test-isolation=none`**：`node --test` 默认为每个测试文件 spawn 子进程，在受限沙箱里会报 `spawn EPERM`（`npm test` 已经带好这个参数）。
4. 相对导入必须带 `.ts` 后缀，只能用可擦除语法（禁 `enum` / `namespace` / 参数属性）——Node 原生跑 TypeScript 的要求。
5. **改了 `lib/` 或 `data/` 之后要重启 `npm run dev`**：页面里的内核是浏览器直接 `import` 的（刷新即新），但 `/api/score` 与 `/api/parse-pdf` 用的是服务进程**启动时**加载的模块。改完不重启的典型症状是「页面算的是新规则、PDF 导入还按旧院校库」。
6. **`data/schools.ts` 是生成物**：要改院校库请改 `scripts/build-schools.ts` 再 `node scripts/build-schools.ts` 重建（它会抓教育部名单并校验 985=39 / 211=116 / 双一流=148，数量不对直接报错而不是写出残缺数据）。
7. **`dist/` 也是生成物**：改完 `lib/`、`data/`、`web/` 都要重新 `npm run build` 才会反映到静态版；它已进 `.gitignore`，由 GitHub Actions 现构建。`lib/parse/pdf.ts` 里不允许 import 任何 `node:` 模块（Node 专用逻辑一律放 `pdf-node.ts`，浏览器不打包那个文件）。

## 与计划里算例的差异

计划里「南京大学 + 字节 6 个月实习」示例写的是 **85 分**，当前内核给 **82 分**。差异来自：

- 经验实习子项按 `8 分/月` 线性给分（计划 2.3 节的公式原文），6 个月高相关 = 48 分；计划里的 78 分是分档口径下的示意值，不是公式推导结果。
- 校园实践子项只有填了真实校园经历才得分，未填即 0（并记录原因），不按 60 中性放水。
- 示例里的两个项目按 `0.7×最高 + 0.3×平均` 聚合成 88.3 分，与计划示意值 75 不同。

若要回到计划示意口径，改动点是 `experience.ts` 里的 E1 线性系数与 E2 缺省处理——这属于口径决策，需要产品侧确认，不在 P0 内自动调整。

## 待约定 / 已知边界

- 专科与海外院校算法是规范之外的兜底，需要确认（当前：专科 53、海外按 QS 分档、无排名 71 + 提示）。
- 「缺失按 60」目前只对「抽取失败」泛化，明确没有的模块走底分 15/10/20。
- 一本 / 二本没有官方名单，只能用「大学 → 一本、学院 → 二本」近似；页面会标出「近似」并允许手动改层级。院校库已覆盖全国 2890 所，不再需要为常见校手动补录。
- 硬件 / 嵌入式方向是新增的第 9 个方向（原计划 8 个），因为 EE / 自动化 / 机械类简历没有对口项会被系统性低估。
- 无 GPA 且无排名时学业表现按 60 中性并有原因。
- 项目坚持零依赖（起始时本机 npm registry 配置损坏，后来已修好并钉在 `.npmrc`，但代码仍不依赖任何包），因此**没有跑过 `tsc --noEmit` 严格类型检查**；类型正确性依赖人工审查与 116 条测试覆盖。装好 TypeScript 后应补一次全量类型检查。
- 页面只按桌面浏览器窄到约 900px 的两栏布局调过；再窄会堆叠成单栏（不是重点，未做手机适配）。
- 报告导出是「HTML + 浏览器打印」，不是直接生成 PDF；存档对比用的是存档里的**分数快照**，规则升级后旧存档的分数不会自动重算（页面上会标出存档的规则版本）。
- 不做服务端历史库：简历属于个人隐私，存档由用户自己保管文件，服务端不落盘。
- 评分不使用性别、年龄、婚育、民族、籍贯、照片等字段；本工具定位是自我提升参考，不作为招聘筛选依据。

## 下一步（可选）

- 补一次 `tsc --noEmit` 严格类型检查（npm registry 已修好，`npm i -D typescript` 即可）。
- DOCX 简历导入（现在只有 PDF 文字层）。
- 建议面板：内核的 `buildSuggestions()` 已就绪（按边际收益排序），当前按约定不在页面上展示。
- 多份存档并排对比（现在是一次比一份）。
- 静态版可再加一层 Service Worker，做到离线可用（现在每次打开都要重新拉 `data/schools.js` 的 348 KB）。

## 免责声明

评分反映的是「简历写得好不好」的一个近似，学历分只代表院校层级、不代表个人能力；分数不构成任何招聘结论。

## 隐私与许可

- **不收集任何数据**：网页没有账号、没有埋点、没有远端请求；表单不落盘，PDF 只在内存里解析一遍，报告与存档是你自己下载的文件。
- 仓库里**没有真实简历**：`tests/pdf.test.ts` 的冒烟测试改为读环境变量 `RESUME_SAMPLE_PDF`，不设置就跳过；字段识别测试用的是虚构姓名与示例公司。
- 许可：[MIT](LICENSE)。

