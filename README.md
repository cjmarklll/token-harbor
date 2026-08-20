# 渡口 · Token Harbor

一个可直接部署到 GitHub Pages 的纯静态 AI API 中转站导航。页面参考了轻量卡片式导航的浏览逻辑，但使用了独立的品牌、视觉系统和数据结构。

## 功能

- 搜索站点、模型和特点
- 按“公益 / 非公益”和“可签到 / 不可签到”两个独立维度组合筛选
- 按推荐、核验日期或名称排序
- 一键复制站点网址
- 投稿表单在本地生成 Markdown，不收集任何凭据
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

管理页支持新增、编辑和删除：

- 直接把站点追加到本地 `sites.js`
- 从“已收录站点”列表点击“编辑”，表单会自动回填，保存时保留原 ID 和位置
- 点击“删除”并确认后，从 `sites.js` 中移除对应站点
- 根据站点域名自动生成唯一 ID
- 自动填写状态文案并更新资料日期
- 拒绝重复网址和不完整字段

返回首页或刷新页面即可看到新站点。新增完成后建议执行一次 `npm run check`，再把更新后的 `sites.js` 提交到 GitHub。

“本地管理”入口由 Node.js 预览服务器动态插入，静态 `index.html` 中没有该链接。GitHub Pages 不会运行本地写入接口，部署后的公开页面不会显示这个入口。

## 增删站点

所有站点资料最终都会保存在 `sites.js` 的 `window.TOKEN_HARBOR_SITES` 数组中。目前数组为空，不包含任何演示或预置站点。如果本地表单不可用，也可以手动加入对象：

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
  status: "verified",
  statusLabel: "近期可访问",
  lastVerified: "2026-08-20",
  accent: "#ad4f32"
}
```

分类字段必须明确填写：

- `isNonprofit: true`：公益站；`false`：非公益站
- `hasCheckIn: true`：支持签到；`false`：不支持签到

可用状态：`verified`、`limited`、`watch`。

每次更新数据后，也请修改 `TOKEN_HARBOR_META.updatedAt`。不要将 API Key、Cookie、账号、兑换码或后台入口写进仓库。

## 部署到 GitHub Pages

最省事的方式是把这个文件夹中的全部内容作为一个新 GitHub 仓库的根目录上传：

1. 在 GitHub 新建空仓库，例如 `token-harbor`。
2. 将本文件夹内的文件提交到仓库 `main` 分支。
3. 打开仓库 `Settings` → `Pages`。
4. 在 `Build and deployment` 的 `Source` 中选择 `GitHub Actions`。
5. 推送后等待 `Deploy static site to GitHub Pages` 工作流完成。

成功后，Pages 页面会显示公开网址。仓库已包含 `.github/workflows/pages.yml`，不需要额外构建配置。

> 如果你把 `token-harbor` 保留为另一个仓库的子文件夹，GitHub 不会读取子文件夹里的 `.github` 工作流。部署时请把本文件夹内容放到目标仓库根目录，或在父仓库根目录单独配置 Pages 工作流。

## 内容边界

页面中的“可访问”只表示资料核验时公开页面可打开，不保证注册、模型、额度或服务长期可用。第三方中转可能记录请求内容，正式业务优先使用模型厂商官方 API。
