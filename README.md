# dsh-model-line

DeepSeek Harness（DSH）插件：在输入框下方单独一行显示当前会话使用的服务商和模型；模型声明支持图像输入时，模型名后带一个蓝色「视觉」胶囊。无需任何配置。

## 显示内容

- **服务商 · 模型**：与 DSH 模型切换器读同一份每会话模型目录，切换模型后立即更新。
- **视觉胶囊**：模型目录的 `inputModalities` 含 `image` 时显示；目录没给出该字段时，向宿主补查一次模型能力，查不到就只显示模型名。
- **位置**：宿主有原生统计按钮（activity / usage）时，它们在上一行，模型行单独占下面一行；没有原生统计时，模型行居中单独一行。
- 拿不到会话或模型目录时显示「未知 · 未知模型」占位，不报错。

## 安装

在 DSH 插件页点 **添加插件**，填仓库地址：

```
https://github.com/kukafeiii/dsh-model-line
```

或者用命令行：

```bash
dsh plugin --profile web add https://github.com/kukafeiii/dsh-model-line
```

也可以用本地打包产物：

```bash
node scripts/build.mjs && npm pack
dsh plugin --profile web add file:/绝对路径/dsh-model-line-1.0.1.tgz
```

装完**重启 DSH** 生效（插件在宿主启动时加载，刷新页面不够）。

## 使用

装好重启后，输入框下方就会出现模型行，没有开关和设置项。模型名、服务商、视觉胶囊都跟随 DSH 的模型切换和模型目录；切换会话或切换模型时这一行自动跟着变。

## 构建与自检

```bash
node scripts/build.mjs   # 生成 lib/index.js、lib/client.js、locale/*.json
node tests/run-all.mjs   # 自检
```

## 运行边界

- 客户端只读 DSH 的 `modelDirectories` 和 `sessions` 服务，不轮询、不发请求。
- 宿主只注册一个本地方法 `POST /_dsh/dsh-model-line/getModelInfo`，用来向 DSH 的 `llm.resolveModelInfo` 补查模型是否支持图像输入。
- 不访问外网、不读写凭据、不落盘。
