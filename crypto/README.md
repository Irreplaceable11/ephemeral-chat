# Worker 协议核心

当前实现采用项目自定义的混合双棘轮，以下变更取代 v2.2 第 04–06 节对应内容。MAX_SKIP 为 0。未做独立密码学审计，仅供测试。与 Signal Triple Ratchet 不互通。

## 混合后量子加密协议第 1 版

- 保留外层 v2 中转帧和 Noise_NNpsk0_25519_ChaChaPoly_SHA256。每次建连和续连都把 Noise 前导 P 的标签改为 ASCII `room-v2/X25519+ML-KEM-768/1`，其余字段顺序不变。旧端认证失败，禁止回退。
- 在 Noise 加密通道内，B 发送 0x21 ∥ offer。offer 为 B0 的 X25519 公钥及两把独立的 ML-KEM-768 公钥（各 1184 字节），分别供引导和首条发送链使用。A 发送 0x22 ∥ 32 字节随机秘密 S ∥ 引导密文 CT（1088 字节）。
- C = SHA256(P ∥ Noise 握手哈希 ∥ offer ∥ CT)。定义 mix(salt, x, k) 为 HKDF-SHA256，输入 x ∥ k，info 为 `room-v2/hybrid-768`，输出 32 字节。用 mix(C, S, 引导 KEM 共享秘密) 代替原 S 派生根密钥、续连密钥与核对码。双方完成 CONFIRM 前不公开核对码和续连密钥。
- 每次换链将 mix(RK, X25519 共享秘密, 本链 KEM 共享秘密) 作为原 KDF_RK 的输入。仅 N=0 的帧在原 50 字节头后追加 KEM 密文和下一把接收公钥，整个扩展头纳入 AES-GCM 的 AAD。后续同链消息继续使用对称棘轮。48 KiB 帧上限不变，首帧最多承载 46814 字节明文。

## 构建与检验

在仓库根目录执行。构建产物由 web/src/worker/protocol.ts 引用。运行时需允许同源加载 WASM，并在 Worker 的 CSP 中允许 wasm-unsafe-eval。

```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --locked --version 0.2.114
npm ci --prefix web
bash crypto/build.sh
cargo test --locked --manifest-path crypto/Cargo.toml
cargo clippy --manifest-path crypto/Cargo.toml --all-targets --locked -- -D warnings
node crypto/test-wasm.mjs
```

构建脚本在 wasm-bindgen 之后运行 web 锁文件固定版本的 Binaryen `wasm-opt -Oz`。仓库中的优化版 room_crypto_bg.wasm 的 SHA-256 为 `e39452f146993ab71defed52b8b6606700d73330f6614c83068d649a64ffa05a`。不同工具链编译的字节可能不同，请核对 build.sh 输出并运行上述协议测试。

Rust 测试包含 [Cacophony 向量](https://github.com/centromere/cacophony/blob/master/vectors/cacophony.txt)、record-v2 两条记录、加入与续连派生、两种 READY 顺序、并发收发、错误上下文、错误 PSK、篡改、跳号和重放。Node 测试运行实际 WASM，先走随机握手，再逐字节对照 reference.json 的七帧、核对码与 RS。固定输入只用于测试。

可选复算使用独立 Python 实现。在隔离的虚拟环境中安装 `noiseprotocol==0.3.1`、`kyber-py==1.2.0` 和 `cryptography==51.0.1`，执行 `python crypto/reference.py` 并与 reference.json 比较。预设临时私钥的测试警告符合预期。该样例覆盖两次 Noise 握手、B0 和 S 引导密文、双方 CONFIRM 和 A 的首条 READY。它没有覆盖全部状态、异常分支和跨浏览器实现。

## 接口与内存边界

- 仅 Worker 持有 Session。CONFIRM 和 READY 采用固定顺序的紧凑 UTF-8 JSON，字段依次为 role、roomId、epoch、C，二进制字段采用无填充 base64url。端点要求精确一致。业务消息通过双向 READY 后才能发送和接收。
- WASM 在提交接收状态前验证认证标签、方向、计数、阶段、消息类型和基础长度。业务 JSON 的字段与附件事务由 Worker 校验。业务校验失败或密封后写入不确定时，调用方必须销毁整代。禁止重试该代次的发送。
- C、链密钥、根密钥、私钥、引导秘密与消息材料会出现在 WASM 线性内存中。对可控的密钥容器使用 Zeroizing，主动清理传入的 PSK 和待加密明文副本。PSK、RS 与收发明文也跨越 JS 和 WASM 边界。绑定层复制、编译器生成的临时值、第三方库内部缓冲、释放后的线性内存和 JS 垃圾回收副本无法保证擦除。
- Worker 发出 READY 并验证对端 READY 后启用新 RS、清除邀请密钥，断线释放 Session，结束房间时终止 Worker。首次成功握手的核对码仅供用户通过独立渠道核对，重连后继续展示首次的码。核对码和密钥不得写入日志或浏览器持久存储。
