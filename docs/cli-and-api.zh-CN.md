# CLI 与 Node.js API

[English](./cli-and-api.md) · **简体中文** · [文档目录](./README.zh-CN.md)

## CLI

将以下命令放在站点构建之后。省略目录时使用 `dist`。

```sh
pnpm exec unplugin-offline report dist --base /docs/ --json
pnpm exec unplugin-offline generate dist --base /docs/ --max-total-size 10MB
pnpm exec unplugin-offline check dist --base /docs/ --max-total-size 10MB
```

- `report` 预览清单和预算。使用 `--json` 向标准输出写入完整报告。
- `generate` 更新发布目录中的 HTML 和 Service Worker。重复执行只替换带有本工具标记的注册脚本，遇到自定义 Service Worker 或缺少生成器标记的同名 JSON 报告时停止写入。升级前若保留了旧版生成的无标记报告，请先将其移出发布目录。
- `check` 按相同配置重新计算预期产物，检查脚本缺失、内容过期、注册脚本和预算。失败时退出码为 1。使用 [`verify`](./verification.zh-CN.md) 进行浏览器断网验收。

四个命令均支持 `--config offline.json`。配置文件使用与插件相同的选项，建议放在发布目录外。JSON 配置校验字段名、类型与嵌套选项，出错时显示文件名和字段路径。命令行参数优先，其他选项包括 `--cache-name`、`--sw`、`--no-inject` 和 `--max-file-size`。

## HTML 构建报告

设置 `report: 'html'` 生成 `offline-report.html`。插件保留此文件名，将报告排除在预缓存之外，只覆盖带有生成器标记的报告。使用 `report`、`check` 或成功执行的 `generate` 命令时，可通过 `--html` 将 CI 报告写到发布目录之外。预算或依赖检查失败时，`report` 和 `check` 仍会写出报告。`--json` 仍向标准输出写入 JSON。

```sh
pnpm exec unplugin-offline report dist --config offline.json --html artifacts/build.html
pnpm exec unplugin-offline check dist --previous previous.json --html artifacts/check.html --json
```

报告可直接离线打开。矩形树图按已知字节数展示最大的 32 项资源。首次安装和按需下载的总量按 URL 去重。表格列出路由共享依赖、预算使用率、内容重复的本地文件、排除原因和[依赖检查结果](./debugging.zh-CN.md#依赖完整性分析)。传入 `--previous` 后还会比较首次安装体积，估算下载量和复用量。

## Node.js API

使用 `reportOffline` 预览发布目录的清单，确认预算后调用 `generateOffline` 写入文件，最后用相同的选项调用 `checkOffline`。如果构建产物仍在内存中，可直接使用 `buildOffline`。

```ts
import {
  buildOffline,
  checkOffline,
  generateOffline,
  reportOffline,
} from 'unplugin-offline/core'
import type { Options } from 'unplugin-offline/core'

const options: Options = {
  base: '/docs/',
  cacheName: 'docs',
  navigateExclude: ['admin'],
  precache: {
    include: ['**/*.{html,js,css,svg,woff2}'],
    exclude: ['admin/**'],
    required: ['index.html'],
    maxFileSize: '2MB',
    maxTotalSize: '10MB',
    maxEntries: 150,
  },
  update: { strategy: 'prompt', checkInterval: '30m' },
  report: 'json',
}

const preview = await reportOffline('dist', options)
if (preview.errors.length) {
  throw new Error(preview.errors.join('\n'))
}
await generateOffline('dist', options)
const { errors } = await checkOffline('dist', options)

// 也可以传入内存产物。将 files 合并到原始文件表后再发布。
const assets = new Map([['index.html', '<body>Home</body>']])
const { files, report } = await buildOffline(assets)
```

`reportOffline` 和 `checkOffline` 只读取文件。`generateOffline` 和 `buildOffline` 在清单为空、缺少必需文件或超出预算时抛出异常。报告包含每个文件的 URL、SHA-256 摘要、字节数、总容量、最大文件、排除原因及缺失项。

## 构建版本对比

保留上一次发布的 JSON 报告，在下一次构建完成后传入 `--previous`。

```sh
pnpm exec unplugin-offline report dist --json > previous.json
# 下一次构建完成后执行
pnpm exec unplugin-offline report dist --previous previous.json --json
```

核心和插件接收 `previousReport` 对象。也可直接调用 `compareReports(previous, current, incremental)`。结果包含新增、修改、删除的 URL，以及预计下载量 `downloadSize` 和复用量 `reusedSize`。统计按相同应用、相同作用域、上次安装成功且缓存完整时的原始文件字节数计算。关闭增量更新时下载量为全部首次安装文件大小。基准报告不参与版本计算。

---

[选项与缓存行为](./configuration.zh-CN.md) · [浏览器离线验收](./verification.zh-CN.md)

## 构建生命周期钩子

在构建插件或 Node.js API 中传入 `hooks`。CLI 的 JSON 配置不支持回调。生成器按顺序等待各钩子完成。

```js
import { generateOffline } from 'unplugin-offline/core'

await generateOffline('dist', {
  hooks: {
    beforeBuild: files => console.log(files.length),
    transformManifest: (selected, available) =>
      available.includes('help.html') ? [...selected, 'help.html'] : selected,
    afterBuild: report => console.log(report.version),
    onError: error => console.error(error),
  },
})
```

`beforeBuild` 接收排序后的输出路径。`transformManifest` 在筛选后、计算摘要前执行，从 `available` 中选择初始预缓存路径并返回。`available` 包含未命中 `include` 的文件，排除命中 `exclude` 的文件。生成器对结果去重、排序，检查必需文件和预算，单独解析路由分组。生成、报告和产物一致性检查应使用结果稳定的回调。

`afterBuild` 在写入或比较文件前接收最终分析报告的副本。`onError` 接收分析、生成校验或回调抛出的错误。处理函数返回后继续抛出原错误。

## 压缩体积估算

在插件选项、Node.js API 或 CLI 的 JSON 配置中设置 `compression: true`。默认值为 `false`，关闭时跳过压缩计算。

```js
import { reportOffline } from 'unplugin-offline/core'

const report = await reportOffline('dist', { compression: true })
console.log(report.compression?.initial)
console.table(report.compression?.files)
```

每组结果中的 `gzip` 和 `brotli` 均以字节为单位。生成器在注入注册脚本后逐个压缩本地文件，gzip 使用默认压缩级别，Brotli 使用质量级别 4。`initial` 表示初始预缓存，`routes` 按完整路由分组统计，`files` 按 URL 列出文件，`total` 汇总按 URL 去重的本地文件。缺少本地内容的额外资源不参与估算。共享文件计入所属的每个路由，在总计中只计算一次。

CLI 摘要显示初始预缓存的压缩估算，JSON 和 HTML 报告包含明细。启用统计后 Worker 内容、缓存版本和原始体积预算保持不变。实际传输体积取决于服务器设置。
