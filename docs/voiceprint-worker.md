# 声纹工作线程对照

2026-12-13，Windows x64，Node 22.20.0，CAM++ 16 kHz，CPU 两线程。迁移前为 cb77466。使用 tests/core/voiceprint-performance.test.ts 和百炼全场单麦素材，在内存数据库先录入一次，再逐项预热一次，串行测 10 次。短句取录入前 1.3 秒，长句取混音 30.0 至 47.9 秒。同步耗时从调用到返回（迁移后为返回 Promise），总耗时截至结果可用。此口径不含后续事件循环调度抖动。

| 输入 | 同步最大值 ms，前 → 后 | 总耗时范围 ms，前 → 后 |
| --- | --- | --- |
| 1.3 秒评分 | 13.90 → 1.46 | 10.23–13.91 → 10.33–11.71 |
| 17.9 秒评分 | 120.68 → 1.40 | 96.46–120.69 → 94.84–110.57 |
| 9.684 秒录入 | 220.57 → 1.39 | 200.24–220.58 → 190.47–208.54 |

复测时设置 LAB_VOICEPRINT_DIR 为本机 models/voiceprint，LAB_BASELINE 使用新标签，执行 `npx vitest run tests/core/voiceprint-performance.test.ts tests/core/lab-baseline.test.ts --no-file-parallelism`。性能用例的 50 ms 断言用于迁移后。worker-control 与 worker-final 两模式沿用 [固定对照](replay-baseline.md)，字准率、说话人准确率、漏触发率、误触发率与等待时间均无变化。离线模型首字、端到端首字、实际 Token、成本及缓存命中率均 N/A。

Windows 使用 electron-vite build 和 electron-builder --win --dir，npmRebuild 为 false。以打包的 Electron 在 ELECTRON_RUN_AS_NODE 下从 app.asar 启动工作线程，验证 192 维录入及连续评分。对照目录 321688234 字节，首个工作线程包 321369927 字节，两包非代码文件不完全一致（对照包含 277981 字节的额外图片），不将目录差作为纯代码增量。
