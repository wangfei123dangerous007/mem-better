---
name: better-mem
description: 管理长期记忆索引（wing → room → drawer）。当用户想要记住某事、查看已记住的内容、搜索过去的记录、或要求把信息归档到某个课题时使用。
allowed-tools: Bash
---

# better-mem

## 存储

`$BETTER_MEM_HOME/palace.json`，默认 `~/.better-mem/palace.json`。

## 调用

```bash
node <skill 目录>/scripts/palace.js <命令> [--参数 值 ...]
```

输出 JSON。成功 `{"success": true, "data": {...}}`，失败 `{"success": false, "error": "..."}`，退出码 1。

## 结构

```
palace.json
├── wings{}          课题
│   └── rooms{}      房间：materials / methods / results / notes / references
│       └── drawers[]  内容
├── fragments[]      未归档的碎片
└── strict{}         规则与禁区命令
```

## 命令

| 命令 | 用途 |
|---|---|
| `view` / `stats` / `export` | 查看 |
| `wing-create --name X [--description Y]` | 建课题 |
| `wing-list` / `wing-delete --wing X [--force]` | 课题 |
| `room-create --wing X --name Y` | 建房间 |
| `room-list --wing X` | 房间 |
| `drawer-add --wing X --room Y --content Z [--tags a,b] [--type note] [--weight 0..1]` | 存 |
| `drawer-search --query Q [--wing X] [--limit N]` | 搜 |
| `drawer-list --wing X --room Y` | 列 |
| `drawer-get --id ID` / `drawer-delete --id ID` | 取 / 删 |
| `fragment-add --content Z [--category C] [--weight 0..1]` | 碎片 |
| `fragment-search --query Q` / `fragment-delete --id ID` | 碎片 |

检索用空格分词的子串匹配，命中任一词即可，命中词多的排前，标签权重高于正文。`RNA-seq`、`RNASEQ`、`rna_seq` 等价。

## 何时存

用户说"记住""别忘""以后都用""偏好"时存。纯陈述事实、无留存意图时不存。存前先 `wing-list` 查有无合适课题，没有就先 `fragment-add`。

碎片 ≥ 5 条且同属一个主题时，可以提议建 wing（先问用户）。

## 对话

存完一句话告知存了什么、在哪。不要反复确认。没命中就说没找到。
