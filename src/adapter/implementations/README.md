# implementations

外部实现适配目录。每个子目录负责把某个具体实现的原始输入转换到标准协议，或把标准协议 action 转成该实现的调用。

## 子目录

- `napcat-to-onebot/`：NapCat 原始事件/API 与 OneBot11 协议之间的适配。
- `qqbot-to-onebot/`：QQ 官方机器人 Gateway/Webhook 事件与 OpenAPI 到 OneBot11 子集的适配。

