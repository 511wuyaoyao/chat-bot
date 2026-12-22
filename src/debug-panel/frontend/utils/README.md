# debug-panel/frontend/utils

Debug React 前端工具函数目录。

## 职责

- 存放视图复用的格式化、分组、配置草稿处理等纯函数。
- `formatTraceTime` 将旧版无时区标记的 UTC Trace 时间与新版 ISO 时间统一转换为浏览器本地时间。
- 不访问 DOM。
- 不直接请求后端 API。
- `sessions.ts` 负责 Session 消息过滤；隐藏压缩内容时，以最后一个有效 checkpoint 切除更早历史，保留该摘要，再应用逐条过滤。

## overdue-visuals

逾期区的视觉参数：配色派生规则、按档位递减的标题字重、标题与间距的垂直几何，以及把它们
注入 CSS 自定义属性的两个 helper。首页渲染与设置页预览共用这一份，不各自实现。

只依赖 React 的类型，不访问 DOM，也不持有状态。

## calendar-fonts

日历字号 / 字重偏好的取值范围（条目 8-20px、日期头 10-24px、字重 300-900）与本地存储读回时的
收敛函数。设置页控件用它的边界，`App.tsx` 的偏好加载用它的 `clampFontSetting`，首页把结果注入
CSS 自定义属性驱动渲染。

