# WeFood 记忆库功能规格

> 当前实现文档。2026-12-04 新增「待探店」：店铺可标记还没去过，店铺页按待探店/去过分区展示，去过后手动切换；2026-12-02 补充家庭共享、点餐二维码/菜单链接与菜品评价备注逐行展示；此前已清理按顿就餐记录、餐次统计、菜品候选/OCR 及对应依赖。
> 运行：Node.js 24、Express 5、better-sqlite3、React 19、Vite 8。

## 1. 数据模型

- `users`：登录账号，角色为 `admin` 或 `user`；`family_owner_id` 指向家庭管理员，账号的数据归属到该管理员。
- `family_invites`：家庭邀请 token，7 天有效、一次性使用；注册后账号加入邀请人的家庭。
- `people`：账号下的人物（如“我”“小宝”），不是登录账号；用于区分每个人的评价。
- `restaurants`：店铺，含地址、备注、标签、人均、照片、地图位置，以及点餐二维码 `menuQr`、网页菜单 `menuUrl`、微信小程序链接 `menuProgram`、待探店标记 `wantToVisit`。
  - `menuQr` 是指向附件表的照片，不属于店铺 `photos[]`，不会成为封面。
  - `wantToVisit` 为 `true` 表示还没去过；旧记录缺少该字段时按 `false`（已去过）处理。
- `dishes`：菜品，属于店铺，含口味标签、备注、来源、照片。
- `opinions`：某个 `person` 对店铺整店或某道菜的感受；同一人、同一对象只保留一条。
- `tags`：店铺/菜品标签，分类为口味、场景、自定义；人物与标签没有直接关联。
- `shares`：公开分享快照，含选择范围、快照、有效期、撤销状态。

评价对象规则：

- `dishId` 为空：店铺整体评价。
- `dishId` 有值：该菜评价。
- 同一人、同一店铺/菜品只保留一条，保存会更新原记录。
- 评价可以直接清除。

## 2. 页面

底部三个入口：吃什么、店铺、我的。

- **吃什么**：按人物、标签、人均筛选推荐；支持列表/地图；显示推荐理由、必点、注意、未评价人物。
- **店铺**：搜索店铺（名称、地址、标签）；添加店铺；查看已归档店铺；彻底删除需先归档。
  - 未归档店铺分为「待探店」和「去过的店」两个分区；有未去过的店时先显示待探店及数量。
  - 新增或编辑店铺时可勾选「还没去过，先记下来」；默认是已去过。
- **店铺详情**：
  - 店铺信息、整体评价、值得点/需要避开。
  - 待探店的店在标题旁显示「待探店」，操作区显示「去过啦」；已去过的店显示「加入待探店」。
  - 菜品列表按喜欢人数/正向程度排序。
  - 每道菜有“评价”按钮；编辑只改菜品资料。
  - 菜品评价的一句话备注按人物逐行显示，不把多个人的评价拼在同一行。
  - 菜品可归档（暂不提供恢复）；归档菜品仍保留历史评价。
- **店铺编辑**：
  - 可上传、替换、移除点餐二维码。
  - 可填写网页菜单链接或微信小程序链接。
  - 二维码独立保存，不作为店铺封面。
- **我的**：
  - 个人信息。
  - 数据管理：家庭管理、分享管理、导出数据、人物与标签。
  - 登录会话：显示 `Android · Chrome`、`Android · 微信`、登录时间、最近使用；同一浏览器重复登录会合并。
  - 账号与安全置底：登录会话、修改密码、退出当前设备。

### 家庭共享

- 一个家庭由管理员账号和若干成员账号组成，共用同一份店铺、菜品、评价、人物和标签。
- 家庭成员可以编辑家庭数据并查看成员列表；只有家庭管理员可以生成家庭邀请和移除成员。
- 家庭邀请支持新账号注册后加入；已有账号也可以登录后接受邀请。
- 已有账号只有在没有自己的店铺、菜品、评价、标签、分享、照片数据时才能直接加入，否则需要新账号或先导出清理。
- 移除成员会注销该成员当前会话；成员账号保留，并变成一个只有自己“我”人物的独立家庭。
- 旧版独立邀请接口仍保留兼容，但界面只提供家庭邀请。

### 图片展示与存储

- 店铺、菜品使用 `photos[]`；第一张为封面。
- 店铺列表和推荐结果：固定 88×88 封面，无图显示店铺图标占位。
- 店铺详情：首图 16:9 封面，横条只显示首图之外的照片；无图不保留大块空白。
- 菜品行：有图才显示 48×48 缩略图，无图不占位。
- 公开分享：店铺封面 + 菜品缩略图。
- 上传时生成三份 WebP：原图 2048、封面 960、缩略图 320；旧照片没有变体时回退原图。
- 图片加载失败显示占位图标，不隐藏。

### 点餐二维码与菜单链接

- 店铺详情展示「扫码点餐」折叠区，包含二维码、菜单链接或微信小程序链接。
- 普通网页菜单：在支持的环境直接打开；打不开时复制链接或保存二维码。
- 美团菜单：普通浏览器显示 `imeituan://` deep link，直接交给美团 App 打开；不保证微信内链接可用。
- 微信小程序链接（`#小程序://...`）：只能复制到微信或扫码打开，浏览器无法直接打开。
- 收钱吧菜单会按设备分流：iPhone Safari 可直接显示，Android/桌面会跳收钱吧官网；微信内优先长按二维码识别。
- WeFood 不抓取第三方平台的菜单和图片；平台登录、小程序权限和反爬限制由平台控制。

## 3. 推荐规则

`GET /api/discover`：

- 标签：店铺标签直接匹配；否则必须找到带该标签的菜品。
- 人均：店铺 `budget` 不得超过筛选值。
- 人物：按选中人物分别计算；未选时使用有评价的人物。
- 评分：喜欢 +2、良好 +1、不喜欢 -3；想再吃 +2、不再点 -3；菜品评价权重 0.5。
- 待探店的店照常出现在推荐和地图里，显示「待探店」徽标；排序规则不变。
- 输出：推荐理由、未评价警告、必点、需要避开。
- 不再使用就餐时间、金额或最近到店做推荐。

## 4. 分享

- 分享的是创建时快照，后续修改不会自动进入旧分享。
- 默认带出被评为喜欢/想再吃的菜和评价；可选是否显示人物名字。
- 支持预览、有效期、续期、撤销。
- 公开链接通过随机 token 访问；撤销/过期返回 410。
- 公开接口按 `IP + token` 做轻量限流。
- 彻底删除店铺会撤销包含该店的分享。

## 5. 登录与会话

- 密码 bcrypt；Cookie `httpOnly + secure + sameSite=strict`。
- 写请求校验 Origin 与 CSRF token。
- 每次登录创建 30 天会话；带 `clientId` 时同浏览器旧会话会被替换。
- 会话最后使用时间最多每分钟写一次。
- 设备名由 UA 生成：系统 · 浏览器（如 `Android · Chrome`、`Android · 微信`），主屏幕应用会追加标记。
- 修改密码会退出所有设备。
- 家庭邀请注册的新账号没有独立人物，直接使用家庭已有的人物档案。

## 6. API

| 路径 | 用途 |
|---|---|
| `GET /api/health` | 健康检查 |
| `GET /api/auth/status` · `POST /auth/setup` · `POST /auth/login` · `POST /auth/register` | 初始化与登录 |
| `GET /api/auth/sessions` · `DELETE /auth/sessions/:id` | 登录会话 |
| `POST /api/auth/logout` · `POST /auth/password` | 退出、改密 |
| `GET /api/auth/family` · `POST /auth/family-invites` · `POST /auth/family/join` · `DELETE /auth/family/members/:id` | 家庭成员、家庭邀请、已有账号加入、移除成员 |
| `GET/POST /api/people` · `GET/PUT/DELETE /api/people/:id` | 人物 |
| `GET/POST /api/restaurants` · `GET/PUT/DELETE /api/restaurants/:id` | 店铺 |
| `DELETE /api/restaurants/:id/permanent` | 彻底删除店铺并撤销相关分享 |
| `GET /api/restaurants/:id/overview` | 店铺、菜品、评价、人物聚合 |
| `GET/POST /api/dishes` · `GET/PUT/DELETE /api/dishes/:id` | 菜品 |
| `GET/POST /api/opinions` · `GET/PUT/DELETE /api/opinions/:id` | 评价 |
| `GET /api/tag-options` · `/api/tags` · `POST /api/tags/merge` | 标签 |
| `GET /api/discover` | 选店推荐 |
| `GET /api/export` | 导出 JSON（不含照片文件） |
| `GET/POST /api/shares` · `PUT/DELETE /shares/:id` · `POST /shares/:id/renew` | 分享管理 |
| `GET /api/public/shares/:token` · `/photos/:id` | 公开快照与照片 |
| `GET /api/maps/config` · `POST /maps/search` · `POST /maps/reverse` · `POST /maps/translate` | 腾讯地图 |
| `POST /api/photos` · `GET/DELETE /api/photos/:id` | 照片 |

## 7. 数据库与迁移

- 单文件 SQLite；业务数据以 JSON 存储，关联字段在应用层校验。
- 迁移记录在 `schema_migrations`；启动时只执行未执行过的迁移。
- 旧餐次数据删除前会导出 `data/meals-backup-*.json`。
- `idx_opinions_target` 唯一索引保证同一人同一对象的评价唯一。
- `idx_tags_owner_name` 唯一索引避免自定义标签重复。
- 家庭成员的数据仍存放在管理员 `owner_id` 下；成员通过 `family_owner_id` 获得同一数据访问权。
- 照片孤儿在启动时清理，保留 7 天；分享快照引用的照片不清理。

## 8. 安全与部署

- 设置 nosniff、DENY frame、same-origin referrer、Permissions-Policy、HSTS、CSP；CSP 允许腾讯地图所需 HTTPS 资源。
- 静态资源：`/assets/` 长缓存 immutable，HTML/manifest 等 no-cache。
- CI：typecheck → API/迁移测试 → build → 发布 → N150 webhook 部署。
- 生态：`data/` 与 `.env` 受保护；禁止手动重启 N150 服务。

## 9. 验证

- `npm test`：36 项 API/迁移测试。
- `npm run test:e2e`：当前主流程 E2E（初始化、人物、店铺、菜品、评价、搜索、分享、家庭邀请、点餐二维码上传与展示、待探店标记与分区）。
- `npm run typecheck`、`npm run build` 必须通过。
