# 渡口 · Token Harbor

一个可直接部署到 GitHub Pages 的纯静态 AI API 中转站导航。页面参考了轻量卡片式导航的浏览逻辑，但使用了独立的品牌、视觉系统和数据结构。

## 功能

- 首屏搜索站点、模型和特点，并提供 Claude、GPT、公益可签到快捷入口
- 按“公益 / 非公益”和“可签到 / 不可签到”两个独立维度组合筛选
- 按状态、核验日期或名称排序
- 一键复制站点网址
- 投稿表单直接打开 `cjmarklll/token-harbor` 的 GitHub Issue，并预填标题与内容
- 页面、注册、服务和核验范围分别记录，新增默认“待核验”
- 站点支持归档与恢复，公开页面保留历史归档
- Claude 风格暖色浅色主题、原有暗色主题与右上至左下的切换动画
- 移动端适配与减少动态效果支持
- 不依赖框架、CDN、数据库或构建工具

## 本地预览

要求 Node.js 18 或更高版本。在本目录执行：

```powershell
npm run check
npm run preview
```

看到以下提示即表示启动成功：

```text
渡口预览已启动：http://127.0.0.1:4180
```

然后在浏览器打开 `http://127.0.0.1:4180`。

## 本地表单新增站点

运行 `npm run preview` 后，本地首页右上角会出现“本地管理”按钮。也可以直接打开：

```text
http://127.0.0.1:4180/__admin
```

管理页支持新增、编辑、归档和恢复：

- 直接把站点追加到本地 `sites.js`
- 从“已收录站点”列表点击“编辑”，表单会自动回填，保存时保留原 ID 和位置
- 点击“归档”并填写原因后，站点从主清单移入历史归档；可随时点击“恢复”
- 根据站点域名自动生成唯一 ID
- 新增站点默认处于待核验状态，不会自动填写核验日期
- 完成主页、注册、签到或模型核验后，可分别勾选核验范围
- 拒绝重复网址和不完整字段

返回首页或刷新页面即可看到新站点。新增完成后建议执行一次 `npm run check`，再把更新后的 `sites.js` 提交到 GitHub。

“本地管理”入口由 Node.js 预览服务器动态插入，静态 `index.html` 中没有该链接。GitHub Pages 不会运行本地写入接口，部署后的公开页面不会显示这个入口。

## 增删站点

所有站点资料最终都会保存在 `sites.js` 的 `window.TOKEN_HARBOR_SITES` 数组中。如果本地表单不可用，也可以手动加入对象：

```js
{
  id: "unique-id",
  name: "站点名称",
  initials: "AB",
  url: "https://example.com/",
  description: "只写可追溯或已经核验的信息。",
  models: ["GPT", "Claude"],
  features: ["多模型", "按量计费"],
  isNonprofit: false,
  hasCheckIn: true,
  pageStatus: "pending",
  registrationStatus: "unknown",
  serviceStatus: "unknown",
  verificationScope: [],
  lastVerified: "",
  accent: "#ad4f32",
  archived: false,
  archivedAt: "",
  archiveReason: ""
}
```

分类字段必须明确填写：

- `isNonprofit: true`：公益站；`false`：非公益站
- `hasCheckIn: true`：支持签到；`false`：不支持签到

核验字段：

- `pageStatus`：`pending`、`reachable`、`unreachable`
- `registrationStatus`：`unknown`、`open`、`invite`、`paused`
- `serviceStatus`：`unknown`、`normal`、`limited`、`unstable`
- `verificationScope`：可包含 `homepage`、`registration`、`checkin`、`model`
- 只要完成任意核验，就必须填写 `lastVerified`
- `archived: true` 表示归档；归档记录不会从文件中删除

旧版 `status` 数据仍可正常读取，并会以保守方式显示：只确认页面可访问，不推断注册、签到或模型已经实测。

每次更新数据后，也请修改 `TOKEN_HARBOR_META.updatedAt`。不要将 API Key、Cookie、账号、兑换码或后台入口写进仓库。

## 部署到 GitHub Pages

最省事的方式是把这个文件夹中的全部内容作为一个新 GitHub 仓库的根目录上传：

1. 在 GitHub 新建空仓库，例如 `token-harbor`。
2. 将本文件夹内的文件提交到仓库 `main` 分支。
3. 打开仓库 `Settings` → `Pages`。
4. 在 `Build and deployment` 的 `Source` 中选择 `GitHub Actions`。
5. 推送后等待 `Deploy static site to GitHub Pages` 工作流完成。

成功后，Pages 页面会显示公开网址。仓库已包含 `.github/workflows/pages.yml`，不需要额外构建配置。

当前自定义域名：

```text
https://token-harbor.jxznai.cc.cd/
```

该项目通过 GitHub Actions 发布，因此自定义域名需要在仓库 `Settings` → `Pages` → `Custom domain` 中设置为 `token-harbor.jxznai.cc.cd`；DNS 服务商处应创建同名 `CNAME`，指向 `cjmarklll.github.io`。

> 如果你把 `token-harbor` 保留为另一个仓库的子文件夹，GitHub 不会读取子文件夹里的 `.github` 工作流。部署时请把本文件夹内容放到目标仓库根目录，或在父仓库根目录单独配置 Pages 工作流。

## 公开投稿

公开页面的“投稿收录”表单不会在本站保存数据。填写完成后，浏览器会跳转到：

```text
https://github.com/cjmarklll/token-harbor/issues/new
```

Issue 标题和正文会自动预填。投稿者需要登录自己的 GitHub 账号并点击最终的“Submit new issue”；这一步由 GitHub 完成。

## 内容边界

页面中的“可访问”只表示资料核验时公开页面可打开，不保证注册、模型、额度或服务长期可用。第三方中转可能记录请求内容，正式业务优先使用模型厂商官方 API。

感谢赞助
https://vsllm.com
