# kanchuan-mech · 看穿机构制作 skill

「看穿」是 Rokid 眼镜上的单绿线机构图：说出身边的一样东西，眼镜里浮出它的线稿。先看装好的样子，再炸开成带编号的零件，最后合上演示一次它怎么工作、哪里容易坏。

这个仓库是给编码助手（Claude Code、Codex 等）用的**制作 skill** 和 **`kanchuan.mech` 格式规范**。照着它，编码助手就能把一样日常物品做成机构：查资料、建零件、写演示和字幕、自己出预览图检查，最后传到看穿机构库，戴眼镜说编号就能看。

## 里面有什么

| 文件 | 是什么 |
| --- | --- |
| [`skills/kanchuan-mech/SKILL.md`](skills/kanchuan-mech/SKILL.md) | skill 本身：目标、步骤、自检、上传、常见错误 |
| [`skills/kanchuan-mech/references/format.md`](skills/kanchuan-mech/references/format.md) | **格式规范**（`kanchuan.mech` 版本 1）：坐标、零件、形状、细节线、运动、表达式、字幕、常见毛病、怎么让它在眼镜上看得清 |
| [`skills/kanchuan-mech/references/examples/`](skills/kanchuan-mech/references/examples/) | 完整的例子：打气筒、门插销 |
| [`skills/kanchuan-mech/scripts/kcm.mjs`](skills/kanchuan-mech/scripts/kcm.mjs) | 命令行小工具（Node.js 18+，不用装依赖）：校验、出预览图、查穿模、上传、导出 GLB、导入 3D 模型 |

## 装进编码助手

Claude Code：

```bash
d=$(mktemp -d) && git clone -q --depth 1 https://github.com/1977744311/kanchuan-mech.git "$d"
mkdir -p ~/.claude/skills && cp -R "$d/skills/kanchuan-mech" ~/.claude/skills/
```

Codex 等读 `~/.agents/skills` 的助手，把第二行换成：

```bash
mkdir -p ~/.agents/skills && cp -R "$d/skills/kanchuan-mech" ~/.agents/skills/
```

然后跟它说：「做一个看穿的机构：老式机械闹钟」，可以附几张照片。更新 skill 就是再跑一遍这几行。

## 不用编码助手

自己按[格式规范](skills/kanchuan-mech/references/format.md)写 JSON，用同一个工具检查和上传：

```bash
node skills/kanchuan-mech/scripts/kcm.mjs check   my.json   # 校验 + 试画：字段、文字长度、每帧线段数、演示能不能走完
node skills/kanchuan-mech/scripts/kcm.mjs preview my.json   # 预览图存到 .preview/<id>/
node skills/kanchuan-mech/scripts/kcm.mjs push    my.json   # 上传，拿到 4 位编号
```

也可以打开机构库网页的「做一个」，粘贴 JSON 实时预览、发布。

## 机构库

脚本里没有写默认地址：命令后面加 `--server 机构库地址`，或者设环境变量 `KANCHUAN_SERVER`。

画图和检查都在机构库服务端做，用的是和眼镜上同一份渲染器，所以工具要联网。眼镜端和机构库服务端不在这个仓库里。

上传是公开的：所有人都能在机构库里看到、下载。编辑口令存在你运行命令的目录下的 `.kanchuan-keys.json`，别把它提交到公开仓库（这个仓库的 `.gitignore` 已经忽略了它）。

## 许可

skill、格式规范和脚本用 MIT 许可。`references/examples/` 里的机构各自在 `license` 字段里写了许可（CC BY 4.0）。
