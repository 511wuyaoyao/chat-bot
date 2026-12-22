# 安装与接入

[文档中心](README.md) · 下一篇 [场景与操作](guide.md)

## 1　准备干净的运行目录

以下命令使用 PowerShell。建议 Node.js 24 和随附的 npm。始终在含有 package.json 的项目根目录启动，配置加载器依据当前工作目录寻找 env 文件夹。

```powershell
node --version
npm ci
foreach ($name in '.env','.env.access','.env.llm','.env.agent','.env.platform.napcat','.env.debug') {
  $file = Join-Path 'env' $name
  if (!(Test-Path -LiteralPath $file)) {
    Copy-Item -LiteralPath "$file.example" -Destination $file
  }
}
```

这段命令只补缺失文件。首次配置先选一个适配器，避免两个平台文件对同一端口重复赋值。

## 2　配置身份与模型

| 本地文件 | 必须核对的值 |
| --- | --- |
| `env/.env` | `PLATFORM_ADAPTER=napcat` 或 `qqbot-official` |
| `env/.env.llm` | `DEEPSEEK_API_KEY` 和 `DEEPSEEK_BASE_URL` 指向同一服务 |
| `env/.env.agent` | 将 `DEEPSEEK_MODEL` 换成该服务实际支持工具调用的模型 ID，并核对思考模式与模型兼容性 |
| `env/.env.access` | 配置 `QQ_USERS_JSON`，按需设置管理员与群白名单 |
| `env/.env.debug` | 开发时可启用 `DEBUG_DASHBOARD_ENABLED=true` 和 `DEBUG_FRONTEND_HOT_RELOAD=true` |

单人 NapCat 配置示例，把两处 TEST_QQ 换成相同的测试账号。JSON 保持单行。

```dotenv
QQ_USERS_JSON=[{"id":"demo","name":"演示用户","accounts":[{"platform":"napcat","id":"TEST_QQ"}],"primaryAccount":{"platform":"napcat","id":"TEST_QQ"}}]
```

内部 id 决定数据归属。一个人可绑定多个外部账号，主账号应属于该列表。官方 Bot 使用对应平台的 OpenID。未设置 JSON 时可回退到 `QQ_USER_WHITELIST`。群白名单为空时不放行群。不要将同一个账号分配给两个人。

加载顺序为 .env、按名称排序的其他 .env.*、再次加载 .env、最后 .env.local。后读取的同名值覆盖前值。以 .example 结尾的模板不生效。备份文件不要放在 env 下并使用 .env. 前缀。详见[配置模块](../src/config/README.md)。

## 3　接通消息

**NapCat**　启动并登录 NapCat，打开 OneBot11 HTTP 服务。模板中机器人通过 `http://127.0.0.1:3000` 调用它，若启用令牌则同步配置 NAPCAT_TOKEN。再在 NapCat 添加反向 WebSocket 客户端，目标为 `ws://127.0.0.1:3456/ws`。这里的 3456 对应机器人 PORT。两个方向都要通。

**QQ 官方 Bot**　将 [官方模板](../env/.env.platform.qqbot.example) 复制为 env/.env.platform.qqbot，移走未使用的 NapCat 实际配置。同步修改 .env 和账号映射。填入 QQBOT_APP_ID、QQBOT_APP_SECRET。默认 websocket 主动连接网关，使用 webhook 时配置平台可达的 HTTPS 回调并对齐 QQBOT_WEBHOOK_PATH。只对外转发必要回调路径。

## 4　启动与验收

```powershell
npm run dev
```

1. 查看启动输出，消除缺失密钥、身份冲突、端口占用和平台连接错误。
2. 用白名单测试账号私聊「请只回复收到」。确认 QQ 收到了正文。
3. 若已启用面板，打开 [管理页](http://127.0.0.1:3457/frontend)，核对用户和本轮轨迹。管理页成功加载只能证明网页服务可达。
4. 按[使用示例](guide.md)测试一次可撤销的业务写入。

部署构建版时关闭 DEBUG_FRONTEND_HOT_RELOAD，停止开发进程，执行 `npm run build`，成功后运行 `npm start`。勿让两个实例共用端口和数据目录。
