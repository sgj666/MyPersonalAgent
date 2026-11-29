---
name: close-reading-page
description: 把一篇英语课文做成上课投影用的单文件 HTML「精读页」，核心是课文知识点的标注与讲解（三色重点标注 + 点击出音标/释义/用法/例句卡、上下方中文注音、本段重点清单、句子逐句解析、句子成分色块拆解、画笔批注、独立的背诵清单层与网页背诵页、可删可恢复的清单、清单导出为真 .docx、本段重点开关、带读模式）。Use when the teacher asks 做课文精读页/把课文做成网页上课用/阅读课演示页面/给学生上课的时候使用, or asks to add or fix 标注、注音、本段重点、成分拆解、画笔、清单检测、删除短语、导出 Word、背诵清单、默认主题、带读 features on an existing 精读 HTML.
---

# 课文精读页（课堂投影单文件 HTML）

产出 `websites/<单元>-<Section>-<课文名>.html`：双击可用、不联网、投影可读。

**协作节奏**：先出能上课的一版 → 老师逐条提反馈 → 小步迭代。不要一次问十个问题。
- 老师说"这个改得不好/太繁琐，改回去"→ **先原样回退**，再问清他真正在意的点，别在老方案上叠新招。
- 每轮回复给**实测数据**（23.4px、dx=0、右边界 1269 < 1291），老师认这个，比形容词管用。
- 每轮只改他点到的地方，其余不动；改完必须自己在浏览器里走一遍。
- **他的用词可能是"另一个功能"**：他说"取消标记"时，其实想要的是"这条不用背"；他说"导出 word"时，其实想要的是"背诵清单"。先把他的目的翻译成数据动作，再动手（详见 §9.3、§11.3）。

**范围**：本技能负责"知识点标注与讲解"这一层，以及老师后来追加的"背诵清单"这一层。整篇精讲的整体流程（读整体 → 段落大意 → 结构 → 分层 → 分段处理）尚未定稿，**别自作主张扩张**。

## 0. 2026-11 这一轮实战一览（12 条反馈 → 根因）

| 老师说的 | 真正的原因 | 章节 |
|---|---|---|
| 标记的没有横线 | Safari 不画 inline 的 1.5px dashed | §4 |
| 我手动标记的还是没有画线 | `surroundContents` 遇跨元素选区抛异常 → 放弃画线 | §9.1 |
| 取消标记后再标仍然没线 | 自建标记落在 `.kp.off` 里，被 `.off *{text-decoration:none!important}` 吃掉 | §9.2 |
| 画线就行、不要色块 | 自建标记抄了高亮底色 | §9.1 |
| 成分拆解字号太小 | 写死 clamp 上限 ≈29.7px | §8.1 |
| 长句超出屏幕还滚不动 | flex 居中裁切 + 固定 rem 字号 | §8 |
| 进大屏时译文还留着 | reset 写在 `renderSplit()` 末尾，stage 0 提前 return | §8.2 |
| 本段重点要能再点收起、每次打开默认不显示 | 只做了"打开"，且状态被记忆 | §7 |
| 我画的斜线不跟句子走 | 画布 fixed，笔迹存视口坐标 | §10.1 |
| 输入框超出屏幕、字还巨大 | 浮层用 rem + 固定 330px，而 `html{font-size:var(--fs)}` | §12 |
| 打字时页面乱翻、字打不上 | 全局 keydown 没放行输入框/输入法 | §12 |
| 短语单词句型点开空白 | `data-f` 是 phrase/word/grammar，`type` 是 p/w/g | §11.1 |
| 清单改动不要影响前面 | 清单与知识点共用一套数据 | §11.3 |
| 导出 word 其实是背诵清单 | 两个按钮、语义错位 | §11.3 |
| 打开第一页空白，切一下才有内容 | 初始化中途抛错 → `go(0)` 没执行 → 没有 `.active` | §14.1 |
| 每次打开题目要回到未做 | 没做重置 | §7.2 |

## 1. 动手前先取原文

1. 在 `knowledge/教材/*.md` 找该单元原文、页码、Section 结构；没有就请老师贴原文。
2. 确认：**体裁**（科普/记叙/说明/传记）、**段落数**、**本单元语法焦点**（如一般将来时被动 `will be + done`）、**课后任务编号**（1a–1f）。
3. 译文逐句自己校。常见坑：`on board`=舰上/机上（不是"船上"）、`grow`（问题）="变得更棘手"、`the far side of the moon`=月球背面、`It seems likely that` 保留"很可能"的分寸。
4. **同一单元多篇**时先确认是哪一篇：九上 U1–U8 每单元都有 Section B 1b，用一句话对比表让老师选（"回一个单元号我就开工"）。

## 2. 页面结构（页数 = 5 + 段数 + 背诵页）

封面 → 读前猜体裁（1a/1b，带判断依据）→ 文章骨架（每段一句话 + 写作思路）→ ¶1…¶n 逐句精读 → 段落大意配对（1b/1c）→ 导图/指代表（1c/1d）→ 语法专项（含当堂练习，答案可点）→ 讨论（1e/1f）→ 核心词句清单 →（可选）背诵清单·学生版。

实测：4 段 → 12 页；5 段 → 13 页；加背诵页再 +1（U6 = 13 页，含背诵页）。

课后题编号随课文变（U6 是 1a–1e，U5 是 1a–1f），页头 `eyebrow` 上的编号要跟着改。

## 3. 知识点数据模型（改内容只改这几处）

全部集中在 `<script>` 顶部的几个常量里，**不要把这些数据散落到 DOM 里**。

```js
// ① 知识点词典：id → 卡片内容
const KP = {
  "in-case": { type:"p", core:1, en:"in case", ph:"/ɪn keɪs/",
    zh:"万一；以防", use:"in case + 从句（现在时表将来）；in case of + 名词",
    eg:"Take a map <b>in case</b> you get lost.", egzh:"带上地图，以防迷路。" },
  // type: p=短语(金) w=单词(紫) g=句型语法(青) m=老师自建(红)
  // 语法类可加 form:"will be + done"（卡片里单独一行公式）
};

// ② 文中注释短释义（手写，≤10 字）
const KP_SHORT = { "in-case":"以防万一", "on-board":"在（船、飞机）上" };
const KP_SHORT_BASE = JSON.parse(JSON.stringify(KP_SHORT));  // 供“恢复默认”

// ③ 课文：sents 里用 {id:显示文字} 标注
const PASSAGES = [{ key:"p2", num:"¶ 2", h2:"…", sub:"…",
  sents:[ "This {spacecraft:spacecraft} {was-launched:was launched} in 1977." ],
  cn:[…], notes:[[…]], extra:`…` }];

// ④ 重难点句的成分块（只有 ★ 句有）
const SPLITS = { "p2-2": { title:"¶2 第 3 句", cn:"…", blocks:[ {t:"…", r:"c", label:"条件状语从句", note:"…"} ] } };
// r: s主语蓝 v谓语金 o宾语紫 a状语绿 c从句/定语红

// ⑤ 每段知识点清单：从 sents 自动扫 id，供「本段重点 N」按钮计数
const SEG_KPS = {};
```

**两条铁律**
- **颜色只能由 `KP[id].type` 决定**，禁止靠 id 首字母判色。事故：`{wild-dream:…}` 被 `[gwm]?` 当颜色前缀吃掉。
- **id 一律小写连字符**，避免与颜色前缀同形（`with-humans`、`man-made`、`galaxy` 都踩过）。

## 4. 三色标注 + 用法卡

| 色 | 类型 | 例 |
|---|---|---|
| 金（虚线下划） | 短语 | look up at / in case / set foot on |
| 青（虚线下划） | 语法句型 | as 引导时间状语 / was launched / will be developed |
| 紫（虚线下划） | 重点词 | man-made / billion vs trillion / rover |
| 红（虚线下划） | 老师自建 | 见 §9 |

密度 **每段 11–14 处**（少了会被说"重点短语都没标出来"）。顶栏给图例。

**下划线必须用 `text-decoration`，不要 `border-bottom`**（真实事故：老师原话"标记的没有横线显示"）

```css
.kp{text-decoration:underline;text-decoration-style:dotted;
    text-decoration-thickness:2px;text-underline-offset:3.5px;
    text-decoration-color:currentColor}   /* 关键：跟字同色，换主题都不丢线 */
.kp.g{color:var(--cyan)} .kp.w{color:var(--violet)} .kp.mine{color:var(--rose)}
```

- Safari 对 inline 元素的 `border-bottom:1.5px dashed` 经常整条不画 → 三色全丢线。`text-decoration` 三家浏览器都稳。
- 线色**不要写死** `rgba(220,177,115,.85)`：深色底看得见，换浅色纸底就消失了。用 `currentColor`。
- 开注音时改成实线更醒目：`.slide.zh-on .kp{text-decoration-style:solid;text-decoration-thickness:2.5px}`。

**标记禁止嵌套**（内置三色之间）——真实事故：课文里露出 `{store:store}` 代码。要标"短语里包含的词"，把外层标成连续的一整段，内层另起一处。**例外：老师自建的红色标记允许嵌在内置标记里**（§9.1）。

## 5. 文中中文注释（注音）

- **短语整块不断行**：`display:inline-block` + `white-space:nowrap`，中文绝对定位在正上方、水平居中、底边距词组顶边 **1–2px**。
- **字号 ≥ 正文 0.74 倍、加粗、同色浅底圆角块**。0.46 倍（≈13px）→ "学生看不清，没法做笔记"。开注释时行距 2.25 → 2.75。
- **两种样式都给并记忆选择**：`注释位置：上方注音`（英文流不被切断，适合带读）/ `跟随短语`（更醒目，适合抄笔记）；另有 `收起标注` 一键回干净正文。
- **中文取 `KP_SHORT`，不机械截取 `zh`**。括号逐条判断：`on board = 在（船、飞机）上` 必留；`raise the question = 引出一个问题` 去括号。
- 没填中文的标记只留颜色，**不硬塞"（待补充释义）"**。
- 老师改中文后注音同步（取首义 ≤12 字）；`恢复默认` 一并还原。
- **注音块必须能点，且点击要接住**：注音 `<i>` 不是 `.kp` 本身，点击会冒泡到 `.sent` → 弹出句子面板。生成时挂 `i.dataset.noteK = el.dataset.k`，全局 click 里**先于 `.kp`/`.sent` 判断 `[data-note-k]`**。
- **注音节点是 `.kz` 里的兄弟，不是 `.kp.mine` 的后代**：`applyZhNotes` 会包一层（`.kz > [.kp.mine, i.zhin-top]`）。要让"被取消标记里的自建标记"也能显示中文，必须写 `.kp.off .kz .zhin-top{display:inline-block !important}`（§9.2）。

## 6. 句子点击 → 三级面板

- 选中样式：浅金半透明底 + 1px 金描边，跨行 `box-decoration-break: clone`。**不要左侧竖条**。
- 点句子后侧栏默认只有原句 + "先请一位同学翻译这一句"，三个带序号的按钮：`① 显示参考译文`、`② 成分拆解 ↗ 全屏`（只有 ★ 句有）、`③ 本段要点`。
- **侧栏能收起**：`收起面板` → 正文单列铺满 + 正文字号再放大 ~1.12 倍；选择存本机。
- **正文全区域手型光标**（含空格、标点、段间空隙），点句子时清除文本选区。

## 7. 本段重点面板

段落标题栏右侧胶囊 `本段重点 6`：
- 点开 → 侧栏列出本段全部知识点（英文 + 中文，按文中顺序；红色排最后），并**自动给全段标记加底色 + 逐词注中文**；底部 `收起标注`。
- 点某条 → 滚到文中该处并高亮闪一下，同时切到该词的用法卡；卡底部给 `← 返回本段清单`。
- 面板底部 `注释位置：上方注音 / 跟随短语` 切换（记忆选择）。

### 7.1 再点一次必须收起；每次打开默认不显示（老师 2026-11）

- 同一个按钮第二次点击 → `applyZhNotes(key,false)` + 面板回默认提示（`resetPanel(key)`）+ 按钮去掉 `.on`。只做"打开"会让老师每段都得去面板里找"收起标注"。
- 初始化时先把所有 slide 的 `zh-on / zh-top` 清掉：注释位置（上方/跟随）仍记忆，"开没开"**不记忆**。
- `kpbtn.on` 要给高亮样式，否则老师不知道当前段是开着的。

### 7.2 每次打开，题目回到未做状态

初始化里统一重置（不写任何 localStorage）：

```js
buildMatch();                                   // 1c 配对重建 → 已完成 0 / MATCH.length
document.querySelectorAll(".fill.on,.fill.rev,.a.on,.mitem.ok,.mitem.sel,.mitem.bad")
  .forEach(el=>el.classList.remove("on","rev","ok","sel","bad"));   // 1d 导图 / 语法当堂练
document.getElementById("sel-test").value = "off"; testMode = "off";
```

- 1d 的答案按钮用的是 **`.fill.rev`**，不是 `.on`；漏它就会出现"答案还是开着的"。
- 配对进度文案**不要写死**「0 / 5」：U6 只有 4 段，写死会永远做不完（见 §14.2）。

## 8. 成分拆解大屏

两阶段，别一进去就把句子切开：

1. **整句素面**：一句连续文字，无色块、无虚线、无空隙、无标签，图例灰显；提示"先读整句 → 再点这句话开始拆分"。
2. **点一下这句话** → 按成分切开但**仍不上色**；点哪块才上色 + 出标签 + 底部讲解，图例对应项由灰变亮。

- 顶部按钮：`S 主 / V 谓 / O 宾 / A 状 / C 从 / ↺撤销`（≥46×44px，点成分自动开画笔、**笔色即成分色**）。
- `全部揭示`：一次性上色预设块，**保留学生手绘笔迹**。
- `清空标记`（色块复位到整句 + 清笔迹）与 `清空笔迹`（只擦手写）分开。
- 底部：`显示译文`（默认隐藏）+ `← 上一句 / n / 下一句 →`；`← 返回课文` 必须是屏幕大按钮，**不用 Esc**。
- 每句独立笔迹层，切句各自保存。
- 只做 6–8 句重难点；其余句子只能"摘句讲解"（没有成分块）。要主动讲清这个区别。

### 8.1 字号靠二分自适应，不要写死 clamp

老师原话："字体有点儿小，展示给全班，后排看不清。" 写死 `clamp(1.05rem,2.3vw,1.9rem)` 在 1291px 宽只有 **29.7px**。

```js
function fitSplitFont(){
  const box = document.getElementById("split-sent"), sb = document.querySelector("#split .sbody");
  const wrap = document.getElementById("split");
  if(!box || !sb || !wrap.classList.contains("on")) return;
  wrap.classList.add("no-anim");                       // 关键①：先关过渡
  const csb = getComputedStyle(sb);
  const availH = sb.clientHeight - parseFloat(csb.paddingTop) - parseFloat(csb.paddingBottom);
  const fits = fs => { box.style.fontSize = fs+"px"; void box.offsetHeight;   // 关键②：强制同步重排
    return box.scrollHeight <= availH + 1 && box.scrollWidth <= box.clientWidth + 2; };
  let lo = 12, hi = Math.min(132, Math.max(44, innerHeight*0.22)), best = lo;
  if(fits(hi)) best = hi; else { for(let i=0;i<9;i++){ const mid=(lo+hi)/2;
    if(fits(mid)){best=mid;lo=mid;}else hi=mid; if(hi-lo<0.75) break; } }
  box.style.fontSize = (Math.floor(best*2)/2)+"px";
  wrap.classList.remove("no-anim");
}
```

- **量「这句话本身多高」（`box.scrollHeight`），不要量容器**：`.split-sent` 是 flex 项，默认 `flex-shrink:1` 会被压扁，容器永远"放得下"，拟合结果全是 14px。CSS 必须加 `.split-sent{flex:0 0 auto}`。
- **`.preline{transition:.2s}` 会把字号变化也做成动画**，边动画边量拿到中间态，二分在 14px 与 132px 之间乱跳。测量期间加 `#split.no-anim, #split.no-anim *{transition:none !important}`。
- 行距从 2.7 收到 **2.15**，同样面积多放大一档。
- 实测（1291×862）：七句 ★ 落到 **66.5 / 77.5 / 80 / 94.5 / 96 / 97px**，全部不溢出、横向溢出 0。

**版面底线：长句不许溢出、也不许滚不动**（真实事故："很长的句子超出屏幕，也没法上下滑动"）

```css
#split .sbody{flex:1;overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch;
  padding:2.5vh 4vw 2vh;display:flex;flex-direction:column;justify-content:flex-start}
.split-sent{flex:0 0 auto;font-size:2rem;line-height:2.15;margin:auto 0;  /* 不是 justify-content:center */
  overflow-wrap:break-word;word-break:break-word;width:100%}
```

- `justify-content:center` 居中 → 内容比屏幕高时**上下两头同时被裁**，且 flex 居中吃掉滚动空间。改 `margin:auto 0`。
- 验收：把 `.split-sent` 临时设 110px 造超高 → `scrollHeight 2829 > clientHeight 740`、`maxScroll 2089`、滚到底 `scrollTop` 到位、句子顶端 81px > 顶栏底 59px。

### 8.2 每次进入/换句都回到素面、译文隐藏

- `openSplit()` 与 `splitStep()` 都写 `spStage = 0`；
- **隐藏译文的 reset 必须放在 `renderSplit()` 最开头**：stage 0 分支会提前 `return`，写在函数末尾就永远轮不到它（真实事故：上一次讲完的中文跟着进下一屏）。
- 实测：切开→全部揭示→显示译文→关闭→再进 → 回到 `preline` 素面、`#split-cn` 无 `on`、按钮回"显示译文"。

## 9. 自定义标注 / 修改 / 取消 / 导出

- `＋标注`（快捷键 `N`）→ 划选课文任意词 → 填中文（**选填**）/用法/例句 → 变成红色标记，进清单「我加的」。存 localStorage。
- **内置词条可改、可关、可还原**：用法卡底部 `✎ 修改中文 / 用法`、`取消标记`、`恢复默认`。
- `导出`（顶栏 `⤓ 导出改动 (n)` + 清单页按钮）导出 `我的改动.json`，**六块都要有**：
  - `marks`：新标 `{word, zh, use, example, paragraph, sentenceIndex, inSentence}`
  - `edits`：改过的内置条目 `{id, word, originalWord, originalZh, newZh, newUse}`
  - `off`：被我"取消标记"的 id 数组
  - `pick`：勾进背诵清单的 id；`recite`：背诵清单全量 `{id, en, zh, type}`（**含改过的字、按显示顺序**）；`reciteEdited`：改过字的 id
  - 顶栏按钮数字要算**所有**改动（新增+改字+取消+背诵改动）。只写自建条数会让老师以为背诵改动没被带走（真实疑问："导出内容既包括重点标注的改动、也包括背诵清单的改动吗"）
  - 漏 `edits` = 老师改的译文发不回来（真实事故）。偏好（主题/字号/注释位置/面板收起）和笔迹**有意不导出**，要在回复里说明。
- 同段同词多次出现默认只标首次，要全标先问老师。

### 9.1 自建标记：选区能选中，就必须画出线

真实事故两句：**"我自定义标记的没有给我标出来"**、**"我手动标记的怎么还是没有画线"**。

- `Range.surroundContents()` **只对"完全落在一个文本节点内"的选区安全**。选区一旦跨过任何已有元素（已标短语、`<b>`、被标点分开的文本节点），它直接抛 `InvalidStateError` → 落进 `catch` → 只弹"这段文字跨了格式" → **放弃画线**：清单里有条目、课文里毫无痕迹、怎么重标都一样。

```js
function wrapRange(range, id){
  const el = document.createElement("span");
  el.className = "kp mine"; el.dataset.k = id;
  try{ range.surroundContents(el); }catch(e){
    try{ el.appendChild(range.extractContents()); range.insertNode(el); }
    catch(e2){ return false; }            // 只有真的取不到才放弃
  }
  // 切分后留下的空壳标记要清掉，否则越标越多
  const scope = (root.nodeType===1 ? root : root.parentElement);
  scope.querySelectorAll(".kp[data-k]").forEach(x=>{
    if(x!==el && !x.textContent.trim() && !x.querySelector(".kp")) x.remove();
  });
  return true;
}
```

- 刷新重建同理：**按整句纯文字定位**（TreeWalker 拼 `full`，再 `indexOf(text)` 反查节点），跨过已有标记或加粗的词也能画回去。
- **坑**：恢复时写了 `if(node.parentElement.closest(".kp")) continue;` —— 跳过所有已在内置标记**内部**的文字。老师标的 `imagine` 正好在 `{imagine-world:Can you imagine}` 里，于是"刚加完看得见、一刷新就没了"。正确做法：**允许嵌套**。
- **自建标记的样式要写全、不依赖继承，并且不要色块**（老师原话"我重新标注的画线就行，不用色块"）：

```css
.kp.mine{color:var(--rose);background:none;
  text-decoration:underline;text-decoration-style:dotted;text-decoration-thickness:2px;
  text-underline-offset:3.5px;text-decoration-color:currentColor}
.kp.mine:hover{background:none;text-decoration-style:solid}
.slide.zh-on .kp.mine{background:transparent}
.kp .kp.mine{display:inline-block;vertical-align:baseline;   /* inline-block 阻断父级下划线穿透 */
  text-decoration-style:solid}
```

- 收到导出 JSON 后并入的标记，标 `seed:true`：删除时走 `KP_OFF`（可恢复），**不要 `delete KP[id]`**，否则刷新 seed 又会被重建。

### 9.2 「取消标记」的壳会把里面的自建标记一起灭掉

真实事故："我把原有标记取消了，然后重新标记 the beginning of，仍然没有画线。"

- `取消标记` 不是把 span 拆掉还原成纯文字，只是给它加 `.off` 类（这样才有 `恢复标记`）。而 `.kp.off,.kp.off *{text-decoration:none !important}` 对**所有后代**生效 —— 老师在这段文字里新建的自建标记正好是后代，颜色、虚线、底色全被吃掉：**清单里有、课文里没线**。
- 必须补一条更高优先级、同样带 `!important` 的规则（三类别 > 两类别）：

```css
.kp.off .kp.mine{color:var(--rose) !important;background:none !important;
  text-decoration:underline !important;text-decoration-style:dotted !important;
  text-decoration-thickness:2px !important;text-decoration-color:currentColor !important;
  text-underline-offset:3.5px !important;display:inline-block}
.kp.off .kz .zhin-top,.kp.off .kz .zhin{display:inline-block !important}   /* 注音在 .kz 里，不在 .kp.mine 里 */
```

- 排查顺序：先看自建标记的**父元素是不是 `.kp.off`**，再看 `getComputedStyle(el).textDecorationLine` —— 仍是 `none` 就是被 `.off` 后代规则压住了。
- **证伪靠像素，不靠 vision 模型**：按 DPR 把截图换算到元素区域，数玫瑰色（≈`rgb(142,91,85)`）的逐行分布。正常点状虚线行覆盖率约 50%（实测元素宽 406 设备像素、下划线行命中 116–203 像素），文字本体只 16–26 像素/行。（deepseek-flash 的 vision 会说"没有下划线"，实际有。）

### 9.3 「取消标记」不是"不背"的开关（2026-11 最痛的一次误解）

老师用「取消标记」来表达"这条不用背"，结果**课文里 16 条彩色标注全变成普通文字**，他随后问："我前面标记的一些东西怎么不见了。"

- 「取消标记」的真实语义 = **真的不要这条**（课文、清单、背诵三处一起消失）。它是"知识点层"的操作。
- 「哪几条进背诵」= 清单每行的**勾选框**（`picked`），与知识点完全解耦。
- 收到"标记不见了"→ 先查 `KP_OFF` / localStorage 的 `kpOff` 键，再看 `document.querySelectorAll('.kp.off')`，不要怀疑渲染。
- 修法：把 `DEFAULT_OFF` 收敛到**最少**（只留他确实用自建标记替换掉的那一两条），其余恢复；同时**升存储键版本**（`kpOff.v1 → v2`）复位他本机的旧状态，否则旧值永远覆盖默认值。
- 回复里要明确写清两者的分工，并给"想彻底不要 → 点 ×；只影响背诵 → 用勾选框"。

### 9.4 并入老师导出的 JSON（`SEED_MARKS` 路线）

**落成 `SEED_MARKS` 是性价比最高的办法**——`seed:true` 的红色标记走 `wrapFirstMatch`，天然支持嵌在内置标记内部，刷新后由页面自己重建，不依赖老师机器的 localStorage。

1. `SEED_MARKS` 每条 `{id:"mine-xxx", text, para, zh, use, eg}`；**老师留空的中文/用法要替他补齐**（他只写了一个"花费"）。
2. `KP_SHORT` 加同 id 的短释义，否则注音不显示或只截前 8 字。
3. **`STORE_KEY` 升版本**（`customKp.v1 → v2`）：他机器上原有的同名自建标记（中文是"（待补充释义）"）会和新 seed 叠成两条。
4. 他先取消、再用自建标记替换掉的内置条目 → 写进 `DEFAULT_OFF`，在 `loadOff()` 里"本机没有记录时"读它。
5. **seed 的 `text` 不能跨过已有标记的边界**：`cooperating with` 跨在 `{with-doing:…cooperating} with one another` 上，`extractContents` 会把父标记切成两个同 `data-k` 的碎片（实测 55 个 `.kp` vs 54 条 KP）。改标 `cooperating` 即可；交付前跑"同 id 出现两次"检查。
6. 注音在 `.kz` 里，规则见 §9.2。

### 9.5 复用模板时必改的元数据（每换一篇都漏）

`exportMarks()` 里的 `book / unit / section`、**`exportWord()/exportStudent()` 里 `docxPara("Unit X Section B · …")` 的文档大标题**、`<title>`、顶栏 `.brand`、`localStorage` 前缀（`u6sb.` → `u5sb.`，6 处）、下载文件名、主题按钮文案。换完 `grep "Unit "` 扫一遍。

## 10. 画笔（最易翻车）

- canvas **只覆盖内容区**：顶栏 52px、底栏 38px 留空。否则画布盖住「画笔」按钮 → **开了关不上**。
- 光标用内置 SVG **金色笔尖**（热点在笔尖），橡皮换白色小方块。
- 笔迹**按页/按句保存**；开画笔时把 `wheel` 转发给当前页，保证还能滚。
- 清空：`清空本页` 与 `清空笔迹` 分开（换班用 vs 只擦手写）。

### 10.1 笔迹必须跟着句子滚

真实事故："我画的斜线不随着句子走，还是停留在原地。"

- 画布是 `position:fixed` 盖在视口上，存**视口坐标**时内容一滚线就留在原地。
- 正解：存**内容坐标** = 视口坐标 + 当前滚动量，重画时减回来，并挂滚动监听：

```js
function inkScrollTop(){ return (slides[cur] && slides[cur].scrollTop) || 0; }
function toPt(ev){ const r = canvas.getBoundingClientRect();
  return [ev.clientX - r.left, ev.clientY - r.top + inkScrollTop()]; }
const sc = inkScrollTop();
s.pts.forEach((p,i)=> i ? ctx.lineTo(p[0], p[1]-sc) : ctx.moveTo(p[0], p[1]-sc));
document.querySelectorAll(".slide").forEach(sl=>{
  sl.addEventListener("scroll", ()=>{ if(sl === slides[cur]) redrawInk(); }, {passive:true});
});
```

- **成分拆解大屏同样要改**：用 `#split .sbody` 的 `scrollTop` 做同样的加减，并挂 `sb.addEventListener("scroll", ()=>{ if(!spDrawing) spRedraw(); })`。
- 验收：画一条线 → 记它与某个 `.sent` 的**相对位移** → 滚 200px 相对位移几乎不变（实测 −44 → −41.8）；滚回原处像素复原。

## 11. 清单页（也是老师的背诵清单）

三列：`# | 英文 | 中文`（另加勾选列与 `×`）。音标、用法、例句不进清单（留在卡片和带读）。

- **中文与英文同字号**（实测 37.4px / 37.4px）。
- **检测模式用下拉框**：`检测：关`（点行什么都不做，老师原话"点到短语时不需要跳转原文"）/ `英 → 中` / `中 → 英`；被遮的那列显示色块，点哪行显示哪行。
- **每行一个 `×`（26×26）**，内置条目进 `KP_OFF`（可恢复），自建的 `deleteCustom` 真删；筛选栏给 `↺ 恢复已删除 (n)`。

### 11.1 筛选按钮 `data-f` 与词条 `type` 不是一套写法

真实事故："短语单词句型点开不显示内容"（但 chip 上的数字正常）。

- 按钮是 `phrase / word / grammar`，词条 `type` 是 `p / w / g`；直接 `k.type===filter` → 永远空清单。数字正常是因为 `countChips()` 走了另一套 if。
- 必须一层映射，且三处统一：`buildList()`、`currentItems()`（导出）、`openReading()`（带读）：

```js
const FILTER_TYPE = { phrase:"p", word:"w", grammar:"g", mine:"m" };
```

- 自检：每个 chip 点开，行数必须等于 chip 数字（实测 短语 17 / 单词 10 / 句型 17 / 我加的 8 / 核心 38 / 全部 52）。对不上就是两套计数又分叉了。

### 11.2 筛选是「关闭式多选」

老师原话："默认显示全部，全部显示时所有分类都是选中状态，有色块标识，然后再次点击某个标签就不显示。"

- 状态：`hiddenTypes = new Set()` + `coreOnly`（★核心：只看 core，独立开关）。默认空 = 四类全亮。
- 点某类 → 加入 `hiddenTypes`（变灰、条目消失）；再点 → 移除。点「全部」= 复位。
- chip 的 `.on` 由 `syncChips()` 统一算；一处收口 `visibleItems()`（排除 `KP_OFF`、`hiddenTypes`、core 不够的），`buildList / currentItems / openReading` 全调它。
- 全关时提示"四类都被你关掉了 —— 点上面的标签可以重新打开"，别说"这一类还没有内容"（会让人以为内容丢了）。
- **筛选状态要持久化**（`filter.v1`），否则背诵页每次重开都按"全部"重算，条数会莫名变化。

### 11.3 背诵清单是独立一层：改它不能碰课文知识点

老师原话："后面的知识清单改动中英文时都不要影响前面的知识点，这一页的改动是确定学生需要背诵的内容。"

- **数据分两层**：`KP`（课文/词卡/注音/本段重点，只读）与 `LIST_OV`（背诵层 `{id:{en,zh}}`，独立 localStorage 键）。`listText(id)` = 有覆盖用覆盖，否则回落 `KP`。
- 清单里改字 → 只写 `LIST_OV` + `saveListOv()`，**不写 KP、不写 KP_OV、不重算 KP_SHORT、不刷新注音**；toast 要明说"课文知识点保持不变"。
- 清单里"改英文/中文"（背诵文本）与词卡里"修改中文/用法"（知识点，会同步注音）是**两种编辑**，别混。
- **Word 导出只留一个按钮**：`⤓ 导出背诵清单`（勾了就显示 `(n 条)`），三列 `# | 英文 | 中文`，字号更大（sz 24/22），末尾一句背诵方法。五列教师版 `exportWord()` 可留在代码里备用，但**不要给第二个按钮**（老师会点错）。注意别与顶栏的 `⤓ 导出改动 (n)` 混淆——那个导的是 JSON 六块（§9），它才是把老师改动带回来的通道。
- 带读的英文/中文也走 `listText()`，和清单一致。
- 验收：改中文后 `KP[id].zh` 不变、`KP_OV` 仍 `{}`、课文注音不变；勾 2 条导出 → docx `w:tr=3`（表头+2）、含改后的字、没有用法列。

### 11.4 清单里就地改字

`testMode==="off"` 时才给 `.t/.m` 加 `contenteditable`；回车/失焦保存、Esc 还原、空值不许存；编辑态 `keydown/mousedown/click` 都 `stopPropagation`（否则被行点击和全局快捷键抢走）。保存只落 `LIST_OV`（§11.3）。

### 11.5 网页里的「背诵清单 · 学生版」页

老师原话："把我当前显示的和改动的转化到当前网页中生成可视化的背诵清单。"

- `buildReciteSlide()`：往 `#viewport` **追加 `<section class="slide">`**，`slides.push(el)`、重建 `#dots`、**立刻重算 `#counter`**；最稳的是建完再 `go(cur)` 一次（否则底部停在硬编码的「1 / 12」）。
- 行 = 序号 / 英文 / 中文，字号走 `em`（跟随正文字号档），斑马行；抬头写清来源：`共 N 条 · 勾选的 28 条 / 当前分类（已隐藏：单词） / 全部未取消条目`——**争吵"到底 28 还是 38"就靠这一行**。
- 两个遮罩按钮「遮住中文」「遮住英文」：只把字变 `transparent` 加底色，**行高不变**；可叠加、可清除。
- **清单页任何变化都同步这一页**：`buildList()` 末尾 `if(document.getElementById("reciteSlide")) buildReciteSlide(false);`
- `✕ 删除这一页` 要记一个开关（`recite: 'off'`），否则下次打开又冒出来。
- 实测：13 页、28 条、遮罩互不干扰；改字后重开自动是最新版。

### 11.6 预置与默认值：换电脑要和老师看到的一致

老师会换电脑上课，"我这边是 28 条，教室那台是 38 条"是不能接受的。

- 文件里**预置静态副本**（把当前那一页的 HTML 直接写进 `<section>`），打开就有，不依赖 localStorage。
- 同时给**默认值常量**，只在"本机没有这个 key"时生效并立刻落盘：
  - `DEFAULT_OFF`（默认取消的标记，越少越好）
  - `DEFAULT_PICK`（默认勾进背诵的 id）
  - `DEFAULT_FILTER`（默认隐藏的分类）
  - `DEFAULT_LIST_OV`（背诵层改过的写法）
- **改口径必升 key 版本**（`.v1 → .v2`），否则老师本机的旧值永远覆盖默认；升完第一次打开会把默认写进本机，之后以本机为准（他再改也不会被文件覆盖）。
- 打开时：`flag==='off'` → 移除预置页；否则 → 用最新数据重画一遍（他改过的字、取消的标记都在）。**重画放到本轮末尾（`setTimeout(...,0)`）**，确保筛选状态等已经读回来，否则会按"全部"画成 38 条。

### 11.7 导出 Word：真 `.docx`，不要让 HTML 冒充 `.doc`

- `.doc`（`application/msword` + HTML）会让 Word 弹"文件格式与扩展名不匹配"。
- 浏览器里手写最小 OOXML + `store` 模式 ZIP（不压缩），5 个部件：`[Content_Types].xml`、`_rels/.rels`、`word/document.xml`、`word/styles.xml`、`word/_rels/document.xml.rels`；`w:tblHeader` 让表头跨页重复，`w:tblW 5000 pct` 满页宽；中文 `w:eastAsia="宋体"`，英文 `Georgia`。
- CRC32 必须正确（Word 会校验），自检 `crc32("123456789") === 0xcbf43926`。
- 文件名带范围：`…-背诵清单.docx`；导出的是**当前筛选/勾选**。

## 12. 教室硬约束

老师用**触摸大屏 + 翻页笔，没有键盘**：

- 所有操作必须有**屏幕大按钮（≥42px）**，不能以 `Esc`/快捷键作为唯一出口。
- **界面字号固定 px，禁止 rem**（`html{font-size:var(--fs)}` 会让 `.8rem` 随正文字号放大）。顶栏/底栏 12–13px，触控条 14px。
- **浮层 / 表单类一律 px，且要能收进屏幕**（真实事故：`#addcard` 用 `.8rem` + 固定 330px，正文 40px 时输入框 32px、卡片撑出屏幕）：

```css
#addcard{width:min(92vw,380px);max-height:min(82vh,600px);overflow:auto;font-size:14px}
#addcard input,#addcard textarea{box-sizing:border-box;font-size:15px}
```

  定位别写死高度：`display:block` → 量 `offsetWidth/offsetHeight` → 夹到视口内。
- **全局快捷键必须放行输入框和中文输入法**（真实事故：打"花费"的拼音，`a/f/t/p/n` 全被当快捷键）：

```js
const t = e.target;
const typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
if(typing || e.isComposing || e.keyCode === 229) return;   // 放在 handler 最前面
```

- **正文字号用下拉框**，九档：`小 17 · 标准 19 · 大 21 · 更大 23 · 特大 25 · 超大 28 · 投屏 32 · 投屏 36 · 投屏 40`，选择存本机。
- **字号换算要会答**：`1pt ≈ 1.333px`；16:9 投 1920×1080 时 **PPT 字号 × 2 ≈ 全屏网页 px**（PPT 28 号 ≈ 56px、20 号 ≈ 40px）。中文传统字号到"初号"（42pt）为止，**没有"28 号字"**。

## 13. 视觉

- **主题贴合文章内容**：写星空用深蓝夜空 + 星点 + 星球光晕 + 衬线标题；写纸墨用墨褐 + 朱印。禁止套通用模板。
- **默认就是浅色（暖纸底）**：`<body class="light">` 写死 + 按钮文案（浅色时显示"深空/墨夜"）。主题**不记忆**。
- 卡片 + 玻璃质感 + 极细边框；标题/英文/中文三层字号分级。

**浅色对比度硬指标**（实测，纸底 `#F3EAD8`；U6 用 `#F5F3EC`）

| 元素 | 色值 | 对比度 |
|---|---|---|
| 英文正文 | `#2A2419` | 12.87 |
| 青色·语法 | `#3F6577` | 5.26 |
| 紫色·重点词 | `#6E5E96` | 4.74 |
| 红色·自建 | `#8E5145` | 5.15 |
| 中文译文 `--ink2` | `#4E4534` | 7.19 |
| 辅助提示 `--ink3` | `#6E6553` | 4.81 |
| 金色·短语（U6） | `#8A6420` | 4.82 |

- 深色主题里"看着还行"的写死颜色换浅色后会**集体失效**（三色下划线、`#8A7F68` 只有 3.31、分页圆点）。
- 规则：**标注类一律 `currentColor`，文字类一律走 `--ink/--ink2/--ink3`**；换主题后量一遍，正文 ≥7、其他 ≥4.5。

## 14. 交付前自检

- 无头浏览器跑一遍：**控制台无报错**、翻页正常、画布边界、按钮不被遮挡、主题切换正常。
- **全站标记体检**：每个 `.kp[data-k]` 都能在 `KP` 里查到（0 死链）、颜色与 `type` 一致（0 错色）、同 id 不出现两次。
- **注音逐处量**：`dx≈0`、gap 1–2px；窗口缩窄逼长短语到行末，确认不折行、不串行。
- **字号打到最大档再截图**：顶栏/底栏不溢出（右边界 < 视口宽），按钮字号仍固定。
- **可逆性**：`取消标记`→回素→`恢复标记`计数回补；改中文→注音/本段重点/清单/带读四处同步；导出里 `marks/edits/off/recite` 都在。
- **自建标记四种情形都必须有虚线**：① 普通选词；② 选区跨过已有标记/`<b>`/标点；③ 落在被取消标记的那段里；④ 刷新后重建。用 `getComputedStyle(el).textDecorationLine === "underline"` 断言，别靠看截图。
- **课文标记静态体检**（python，不依赖浏览器）：逐句扫 PASSAGES，零嵌套、零括号不配对：

```python
b = html[html.index('const PASSAGES = ['):html.index('/* ===== 已取消的标记')]
for t in re.findall(r'^\s*"(.*)",?$', b, re.M):
    d = 0
    for ch in t:
        d += ch == '{'; d -= ch == '}'
        if d > 1: print('嵌套:', t[:60])
```

- **docx 体检**：ZIP 头 `PK\x03\x04`、EOCD 存在、条目数、`w:tr` 行数 = 条目数 + 1；`store` 模式时可直接 `TextDecoder` 解出来查文字。
- **浅色对比度**：正文 ≥7，标注/辅助 ≥4.5。
- 手写手感测不了，如实告诉老师"笔迹请你亲自试"。
- 回复里给：文件路径、页面清单表、快捷键、2–4 点可再打磨处、下一版可选项。让老师挑方向，别问开放问题。

### 14.1 初始化一崩，整页白屏（真实事故："点开第一页空白，切到第二页再切回来才有内容"）

- 症状三连：**打开是空白**、**切页后有内容**、**底部页码停在硬编码值（1 / 12）**。
- 原因：`init` 序列里某个函数抛错 → 后面的 `go(0)` 没执行 → 没有任何 `.slide` 带 `.active`；切页时 `go()` 自己补上，所以"切一下就好"。
- 本次真凶：改导出按钮文案时删掉了 `const n = c.mine`，但 `countChips()` 后面还有 `(n ? …)` → `n is not defined`。
- 诊断法：控制台里按 init 顺序逐个 `try{ fn() }catch(e){ e.message }`，秒定位是哪一步（本次一次就抓到 `loadCustom → countChips`）。
- 预防：① 改完必 `node --check`（语法错能抓，引用错的变量抓不到）；② init 每步包 `try/catch` 并 `console.warn`，别让一个非关键步骤拖死整页；③ 页码/计数**绝不写死**，一旦看到"1 / 12"这种硬编码值没被更新，就是 init 没跑完的信号。

### 14.2 硬编码的"总数"是复用模板的第二大坑

- 1c 配对进度写死 `已完成 0 / 5`、判断 `doneCount===5` —— U6 只有 4 段，永远做不完。改 `MATCH.length`。
- 页码总数、段数、条目数、`w:tr` 行数，一律从数据算。

## 15. 复用旧页面换课文（最快路径）

已有一份定稿的精读页时**不要从零写**：拷过来换数据，引擎（渲染/侧栏/大屏/画笔/清单/带读）一行不用改。

1. `cp 旧单元页面.html 新单元页面.html`
2. 用 python 切三段：**head/CSS**（`<!DOCTYPE … </style>`）、**body**（`<div id="stage">` 到 `<script>` 前）、**script**（`const KP = {` 到渲染函数前是数据区；之后是引擎）
3. **必须整块重写的 6 处**：`KP` / `PASSAGES` / `SPLITS` / `KP_SHORT` / `OPTIONS` / `MATCH + ORDER`
4. **硬编码在 HTML 里、引擎不会生成的页**：封面、读前、骨架、1c/1d、语法、讨论 —— 旧课文的例子（`will be developed`、`Voyager 1`）漏一处就穿帮。
5. **换皮九件套**（逐项打勾）：
   - [ ] `<title>`
   - [ ] 顶栏 `.brand`
   - [ ] `:root` / `body.light` 两套配色 + 封面装饰
   - [ ] `exportMarks()` 的 `book/unit/section`
   - [ ] `exportWord()/exportStudent()` 里 `docxPara("Unit X …")` 的文档大标题
   - [ ] localStorage 前缀（`u6sb.` → `u5sb.`）
   - [ ] 下载文件名前缀
   - [ ] 主题按钮文案
   - [ ] `MATCH.length` 等"总数"是否还被写死（§14.2）
6. 段数/页数不固定：4 段 → 12 页、5 段 → 13 页；课后题编号（1a–1f）要跟着换。
7. **旧单元的默认值别带过来**：`DEFAULT_OFF / DEFAULT_PICK / DEFAULT_LIST_OV / DEFAULT_FILTER` 必须按新课文重写或清空，否则新页面会莫名少几条。

## 16. 老师反馈的典型句式 → 对应改法

| 老师原话 | 真实原因 | 改法 |
|---|---|---|
| 标记的没有横线显示 | Safari 不画 inline 的 1.5px dashed | `text-decoration` + `currentColor`（§4） |
| 句子超出屏幕、也没法上下滑 | flex 居中裁切 + 固定 rem | `margin:auto 0` + `overflow-y:auto` + clamp/自适应（§8） |
| 点中文右侧面板错乱 | 注音点击冒泡到 `.sent` | `data-note-k` 优先接住（§5） |
| 我自定义标记的没标出来 | 恢复时跳过 `.kp` 内部文字 | 允许嵌套 + `inline-block`（§9.1） |
| 我手动标记的怎么还是没有画线（清单里有、课文空） | 选区跨过已有元素 → `surroundContents` 抛异常进 catch | `wrapRange()`：失败改 `extractContents` 重包（§9.1） |
| 我把原有标记取消了，再标仍然没有横线 | 自建标记落在 `.kp.off` 里被 `.off *` 吃掉 | `.kp.off .kp.mine{…!important}`（§9.2） |
| 我重新标注的画线就行，不用色块 | 自建标记抄了高亮底色 | `background:none`，hover / `zh-on` 也不加（§9.1） |
| 点短语不需要跳转原文 | 清单行 `jumpToKp` | 检测关闭时点行无动作（§11） |
| 短语要支持删除 | 只有自建条目有 × | 每行 ×，内置进 `KP_OFF` 可恢复（§11） |
| 增加导出为 word | 无导出 | 真 `.docx`：ZIP + OOXML（§11.7） |
| 网页默认为浅色 | 默认深色 | `<body class="light">` + 按钮文案（§13） |
| 输入框超出屏幕、字巨大 | 浮层用 rem + 固定宽度 | 表单 px + `min(92vw,380px)` + 量宽高夹进屏幕（§12） |
| 打字时页面乱翻、字打不上 | 全局 keydown 未放行输入框 | `typing || isComposing` 直接 return（§12） |
| 成分拆解字体太小，后排看不清 | 写死 clamp ≈29.7px | 二分自适应字号 66.5–97px（§8.1） |
| 再点「本段重点」要收起、每次打开默认不显示 | 只做了"打开"，状态还记忆 | 同按钮 toggle + 初始化清 `zh-on`（§7.1） |
| 我画的斜线不随着句子走 | 画布 fixed，笔迹存视口坐标 | 存内容坐标 + 挂 scroll 重画（§10.1） |
| 进大屏时上次的译文还留着 | reset 在 `renderSplit()` 末尾，stage 0 提前 return | reset 移到函数最开头（§8.2） |
| 短语/单词/句型点开不显示内容（数字正常） | `data-f` 与 `type` 两套写法 | `FILTER_TYPE` 映射 + `visibleItems()` 收口（§11.1） |
| 默认全部显示、再点某标签才隐藏 | 单选式筛选 | `hiddenTypes` + `syncChips()` 关闭式多选（§11.2） |
| 清单改动不要影响前面的知识点 | 清单与知识点共用一套数据 | `LIST_OV` 独立背诵层（§11.3） |
| 导出 word 其实要的是背诵清单 | 两个按钮语义错位 | 只留「⤓ 导出背诵清单」（§11.3） |
| 背诵清单要保存在网页里、下次打开可见 | 只存在内存/localStorage | 预置静态 `section` + 打开时重画 + 删除记开关（§11.5、§11.6） |
| 我这边 28 条、换台电脑变 38 条 | 默认值/键版本/筛选没持久化 | `DEFAULT_*` + 升 key 版本 + 抬头写清来源（§11.6） |
| 点开第一页空白，切一下才有内容 | init 抛错，`go(0)` 没跑 | 逐函数 try/catch 定位（§14.1） |
| 重新打开时题目要回到未做 | 没重置 | 初始化 `buildMatch()` + 清 `.fill.rev/.a.on`（§7.2） |
| 我前面标记的东西怎么不见了 | 老师用「取消标记」当"不背" | 恢复标记 + 背诵范围改用勾选框（§9.3） |

**接反馈的顺序**：先复现 → 量出原因（给数字）→ 只改他点到的地方 → 回归他上次提的那几处。别顺手重构，老师会说"这个改得不好，改回去"。

## 17. 和这位老师配合的元经验

- 他一句"可以了"之后，往往两分钟后又想起一个边界（导出范围、换电脑、重开状态）。**每轮都顺手检查"这个改动在换机/重开时还成立吗"**，能省掉一轮来回。
- 他把功能名当"目的"用（取消标记=不背、导出 word=背诵清单）。听到功能名先问自己：**他要的结果是什么数据状态**。
- 他判断质量靠"投影出来后排能不能看清"和"我点一下有没有反应"，所以：字号给到最大能放下的值、按钮给到能点的尺寸、每处改动给实测数字。
- 视觉判断（尤其细线、颜色深浅）不要交给 vision 模型，用 `getComputedStyle` 和像素统计。
