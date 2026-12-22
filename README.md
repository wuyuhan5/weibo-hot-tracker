# 微博热搜小时志 · Weibo Hot Tracker

零服务器成本的微博综合热搜 Top 10 小时级记录站。使用 **GitHub Actions** 每天北京时间 `09:00–24:00` 自动抓取纯自然排名 Top 10（过滤置顶与商业广告），按天归档至 `data/YYYY-MM-DD.json`，通过 **GitHub Pages** 提供面向手机端优化的阅读落地页。

## 3 分钟部署指南

1. **添加定时工作流文件**
   在仓库中新建 `.github/workflows/fetch_weibo.yml` 并粘贴定时抓取配置（GitHub API 默认不允许第三方应用直接写入 workflow 文件）。

2. **开启 GitHub Actions 写入权限**
   进入仓库 `Settings` → `Actions` → `General` → 底部 **Workflow permissions**，勾选 **Read and write permissions** 并保存。

3. **开启 GitHub Pages**
   进入仓库 `Settings` → `Pages` → **Build and deployment**，Source 选择 **Deploy from a branch**，Branch 选择 `main` / `/ (root)` 并保存。约 1 分钟后即可通过 `https://wuyuhan5.github.io/weibo-hot-tracker/` 访问。

4. **手动测试一次抓取**
   进入仓库顶部的 `Actions` → 左侧选择 **Fetch Weibo Hot Search Top 10** → 点击右侧 **Run workflow**，即可立即执行一次抓取并自动提交数据。
