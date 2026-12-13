# 全场回放基线

使用同一份 Java 开发模拟面试的百炼缓存。单麦加载本机静态声纹模板，阈值 0.55，模拟模型即时完成，单独观察定稿后的等待。双路在模拟回答首字后保持请求 5500 毫秒，接近历史 2cae2f42 的回答时长，用来观察排队。两组都使用虚拟时钟和 500 毫秒停顿配置，不调用在线模型。模拟模型对所有输入作答，误触发包括结束语及同一标准轮次的重复回答。首字和端到端模型延迟不适用。

在仓库根目录运行以下 PowerShell 命令。完整轨迹和诊断报告写到 test-results/lab/baselines。修改 LAB_BASELINE 可保留多次结果。

```powershell
$env:LAB_VOICEPRINT_DIR = "$env:APPDATA/interview-assist/models/voiceprint"
$env:LAB_BASELINE = 'local'
npx vitest run tests/core/lab-baseline.test.ts
```

每条标准台词取时间重叠最长的转写核对说话人，缺失计错。延迟取有等待记录的问答，偶数中位数沿用上中位数，P95 取最近秩。全场样本不足 20 时 P95 等于最大值。

## 对照结果

| 采集模式 | 标准轮次匹配 | 估算误触发 | 最大触发等待 | 阶段切换次数 |
| --- | --- | --- | --- | --- |
| 双路 | 14/14 → 14/14 | 5/19 → 4/18 | 3131 → 2672 ms | 101 → 86 |
| 单麦 | 6/14 → 6/14 | 3/9 → 3/9 | 6198 → 900 ms | 20 → 20 |

修复前取自 bbcab7c。03 完成后及 04 验证期间共三次完整回放，两种采集模式各自的核心指标一致。双路在第 55.065 秒丢弃已排队的“这3个字段的顺序也讲一下。”，当时求职者正在回答，距离定稿 3131 毫秒。单麦同一句的等待缩短到配置停顿加 400 毫秒。单麦仍漏掉 8 轮，粘连拆句和说话人归属优化留待第二组规格。

## before-dual
- 报告 ID: `before-dual`
- 场景: Java 开发模拟面试（离线，模拟流持续 5500 ms） (scene=0, source=test-results\lab\asr-dual-31389079a0b3b96ecf5c7f568f514413c7e5888280ab86787e80eb4d581aa102.json, status=done)
- 回放进度 03:37.530 / 03:37.530
- 采集与模式: capture=dual, mode=offline, silence=500ms
- 声纹与说话人: voiceprint=false, threshold=0.55, speakerAI=false
- 模型与精修: model=offline, answer=standard, effort=none, polish=off

| 指标 | 数值 |
| --- | --- |
| 转写准确率 | 97.6% |
| 说话人准确率 | 100.0% |
| 估算误触发率 | 26.3% |
| 估算漏触发率 | 0.0% |
| 问答终态分布 | done=19, skipped=0, aborted=0, error=0 |
| Token 用量 | N/A |

| 延迟 | 中位数 | P95 | 最大值 |
| --- | --- | --- | --- |
| 触发等待延迟 | 0 ms | 3131 ms | 3131 ms |
| 模型首字延迟 | N/A | N/A | N/A |
| 端到端首字延迟 | N/A | N/A | N/A |

## before-mic
- 报告 ID: `before-mic`
- 场景: Java 开发模拟面试（离线，模拟流持续 0 ms） (scene=0, source=test-results\lab\asr-mic-4da44acbe22f3a5b0b58180e69f30f20eabc9482b35ea1e8a21b598a6ad11ef0.json, status=done)
- 回放进度 03:37.530 / 03:37.530
- 采集与模式: capture=mic, mode=offline, silence=500ms
- 声纹与说话人: voiceprint=true, threshold=0.55, speakerAI=false
- 模型与精修: model=offline, answer=standard, effort=none, polish=off

| 指标 | 数值 |
| --- | --- |
| 转写准确率 | 97.7% |
| 说话人准确率 | 66.7% |
| 估算误触发率 | 33.3% |
| 估算漏触发率 | 57.1% |
| 问答终态分布 | done=9, skipped=0, aborted=0, error=0 |
| Token 用量 | N/A |

| 延迟 | 中位数 | P95 | 最大值 |
| --- | --- | --- | --- |
| 触发等待延迟 | 0 ms | 6198 ms | 6198 ms |
| 模型首字延迟 | N/A | N/A | N/A |
| 端到端首字延迟 | N/A | N/A | N/A |

## after-dual
- 报告 ID: `after-dual`
- 场景: Java 开发模拟面试（离线，模拟流持续 5500 ms） (scene=0, source=test-results\lab\asr-dual-31389079a0b3b96ecf5c7f568f514413c7e5888280ab86787e80eb4d581aa102.json, status=done)
- 回放进度 03:37.530 / 03:37.530
- 采集与模式: capture=dual, mode=offline, silence=500ms
- 声纹与说话人: voiceprint=false, threshold=0.55, speakerAI=false
- 模型与精修: model=offline, answer=standard, effort=none, polish=off

| 指标 | 数值 |
| --- | --- |
| 转写准确率 | 97.6% |
| 说话人准确率 | 100.0% |
| 估算误触发率 | 22.2% |
| 估算漏触发率 | 0.0% |
| 问答终态分布 | done=18, skipped=0, aborted=0, error=0 |
| Token 用量 | N/A |

| 延迟 | 中位数 | P95 | 最大值 |
| --- | --- | --- | --- |
| 触发等待延迟 | 0 ms | 2672 ms | 2672 ms |
| 模型首字延迟 | N/A | N/A | N/A |
| 端到端首字延迟 | N/A | N/A | N/A |

## after-mic
- 报告 ID: `after-mic`
- 场景: Java 开发模拟面试（离线，模拟流持续 0 ms） (scene=0, source=test-results\lab\asr-mic-4da44acbe22f3a5b0b58180e69f30f20eabc9482b35ea1e8a21b598a6ad11ef0.json, status=done)
- 回放进度 03:37.530 / 03:37.530
- 采集与模式: capture=mic, mode=offline, silence=500ms
- 声纹与说话人: voiceprint=true, threshold=0.55, speakerAI=false
- 模型与精修: model=offline, answer=standard, effort=none, polish=off

| 指标 | 数值 |
| --- | --- |
| 转写准确率 | 97.7% |
| 说话人准确率 | 66.7% |
| 估算误触发率 | 33.3% |
| 估算漏触发率 | 57.1% |
| 问答终态分布 | done=9, skipped=0, aborted=0, error=0 |
| Token 用量 | N/A |

| 延迟 | 中位数 | P95 | 最大值 |
| --- | --- | --- | --- |
| 触发等待延迟 | 0 ms | 900 ms | 900 ms |
| 模型首字延迟 | N/A | N/A | N/A |
| 端到端首字延迟 | N/A | N/A | N/A |
