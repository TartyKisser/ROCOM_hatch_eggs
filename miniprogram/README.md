# 洛克王国世界工具站小程序

在微信开发者工具中导入本仓库的 `miniprogram/` 目录，使用项目已有的小程序 AppID。点击「编译」进入工具站首页，随后可扫码预览。公开发布时从开发者工具上传版本，在微信公众平台提交审核并发布。

`app/` 是开发者工具配置的打包目录。项目设置和生成脚本放在项目层。

## 接入线上工具站

在微信公众平台「开发管理 → 开发设置 → 服务器域名」中，将 `https://wentao-home.cn` 同时加入 `request` 合法域名和 `downloadFile` 合法域名。图鉴同步共用 `handbook_data.json` 与本机缓存。远行商人和家园查询沿用 `merchant_proxy.php` 与 `home_proxy.php`。异色抓取推荐读取网页的果实清单、`rare.csv` 和 `adventure_rules.txt`。地图读取 `map_data/` 下的场景、图标索引、底图分片和点位详情。

打开时先显示随版本提供的图鉴文字，并在后台检查网站版本。版本一致时复用本机的数据缓存。图鉴列表支持下拉更新。网络异常时仍可查看随包提供的文字资料，图片加载失败时显示占位内容。

主包包含首页与图鉴入口，其余工具和远行商人提醒共用一个工具分包，首次打开其中一个工具时加载。图片随网页部署，打包目录里保留代码、文字和字体。生成脚本会检查各包的源文件大小。编译后可在开发者工具里运行「代码质量检查」。

首页沿用网站的远行商人背景 `homepage/assets/roco-map-bg.webp`，工具导航的 SVG 图标随小程序打包。在远行商人下方绑定游戏 ID 后，首页每次显示时查询可收取蛋、可收集灵感和可收获植物的数量，下拉可手动刷新。绑定的游戏 ID、地图收集进度和家园查询的最近 UID 均保存在当前设备。

## 反馈建议

首页「工具导航」右侧的「反馈建议」打开工具分包中的反馈表单。发送时只提交来源、类型和正文，使用现有的工具站请求域名。上传小程序前请先[部署网站反馈接口](../homepage/README.md#反馈建议)。

## 远行商人提醒

用户可在首页进入「到货提醒」，搜索并勾选多个商品，再逐个完成微信授权。每件商品对应一条一次性提醒。微信接受发送请求后，该商品从「我的订阅」移除，用户再次授权即可添加下次提醒。商品目录合并了 `web_images/shop/` 中的商品和任务从货单识别到的新商品。

在阿里云同步本次网页端代码，并确认站点 PHP 和命令行 PHP 都支持 PHP 8.1 或以上、OpenSSL、DOM、PDO SQLite 和 HTTPS 流。创建站点目录外的 `/var/lib/rocom-merchant-reminders/`，由站点的 PHP 用户读写，并让定时任务以同一用户运行。

在站点目录外保存 `/etc/rocom/merchant-reminders.json`，将 `appSecret` 替换成当前小程序的真实 AppSecret，文件权限仅向需要读取的 PHP 用户开放。AppID 和模板默认采用本项目的 AppID 与「新商品上架提醒」模板。体验时将 `messageState` 设为 `trial`，上线时设为 `formal`。

```json
{
  "appSecret": "填写当前小程序的 AppSecret",
  "messageState": "trial",
  "dataDir": "/var/lib/rocom-merchant-reminders"
}
```

默认使用 `thing1`、`number4`、`amount2`、`time5`、`time9`。商品数量取货单给出的限购数量，价格用游戏币数值。更换模板时可覆盖 `templateId` 和 `fields`，字段映射按新模板详情填写，例如 `{"name":"thing1","start":"time5","end":"time9"}` 对应只选择商品名称、上架时间和下架时间的模板。微信若返回价格字段格式错误，可以选用这种三字段模板。

把下面这行加入站点 PHP 用户的 crontab，并将两条路径换成阿里云实际的 PHP CLI 和站点目录。

```cron
* * * * * /www/server/php/81/bin/php /www/wwwroot/wentao-home.cn/server/merchant_dispatch.php >> /var/lib/rocom-merchant-reminders/worker.log 2>&1
```

任务按北京时间 08:00、12:00、16:00、20:00 读取对应时段的货单。推送延时由 `server/merchant_dispatch.php` 的 `REMINDER_DELAY_SECONDS` 控制。比如延后 45 分钟时，推送时间是 08:45、12:45、16:45、20:45。到达推送时间后，任务会重新抓取本轮货单，匹配截至推送时刻已授权且仍有效的订阅。同一订阅发送前会锁定，无明确发送结果时在「我的订阅」标记待确认。接收人由微信登录获得的 OpenID 对应，订阅数据保存在服务器目录。发布前在微信后台的隐私保护指引中说明 OpenID 和所选商品用于上架提醒，以及小程序内的取消方式。

## 更新图鉴资料

照常部署网页版的 `handbook_data.json`、`sprite_imgs/` 和 `skills/`，小程序会在下次检查时读取更新。需要刷新随版本提供的文字资料或字体时，在 A100 运行生成脚本。

```bash
cd /mnt/data1/lwt/ROCOM_hatch_eggs
python3 miniprogram/scripts/build_dex.py
```

脚本使用支持 WOFF2 的 FontTools。需要安装时使用 `python3 -m pip install 'fonttools[woff]'`。将生成的 `miniprogram/app/generated/` 和 `miniprogram/app/app.json` 一起提交。小程序界面源码或内置图鉴变动后，在开发者工具中上传新版本。

精灵列表支持按图鉴编号正序或倒序查看。筛选、下拉刷新和从详情返回时保留当前排序，同编号的不同形态保持原有顺序。

首页通过 HTTPS 加载网站 `homepage/assets/` 中的 `s6-wishes.webp`、`s6-wings.webp` 和 `s6-studio.webp`，每 6 秒自动切换一次。壁纸顺序在 `app/pages/home/index.js` 中配置，间隔和动画时长在 `app/pages/home/index.wxml` 的 `swiper` 中设置。精灵图鉴横幅固定使用首页第一张图 `s6-wishes.webp`，取景由 `app/pages/index/index.wxss` 控制。字标、字体和精灵图片沿用网页版素材。

## 更新地图素材

部署新地图时，地图镜像脚本会为 `map_data/manifest.json` 当前引用的图标生成可从工具站直接读取的缩略图。脚本使用 Pillow，遇到 SVG 时使用 CairoSVG。

```bash
python3 -m pip install Pillow CairoSVG
python3 miniprogram/scripts/mirror_map_icons.py
```

发布时一并同步 `map_data/mini-icons.json` 和 `map_data/mini-icons/` 到阿里云。小程序通过它们在画布上绘制点位，地图图片通过 HTTPS 加载。
