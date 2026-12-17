# Worker 协议核心

本目录实现 v2.2 第 04–06 节。固定使用 Snow 0.10.3 的 Noise_NNpsk0_25519_ChaChaPoly_SHA256。项目在 [经典双棘轮](https://signal.org/docs/specifications/doubleratchet/) 基础上按文档实现有序状态机，MAX_SKIP 为 0。使用 x25519-dalek 3.0.0（与 Snow 共用 curve25519-dalek 5.1.0）、hkdf 0.12.4、hmac 0.12.1、sha2 0.10.9 和 aes-gcm 0.10.3。完整依赖见 Cargo.lock。未做独立密码学审计，尚不满足公开发布条件。

## 构建与检验

在仓库根目录执行。构建产物由 web/src/worker/protocol.ts 引用。运行时需允许同源加载 WASM，并在 Worker 的 CSP 中允许 wasm-unsafe-eval。

```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --locked --version 0.2.114
bash crypto/build.sh
cargo test --locked --manifest-path crypto/Cargo.toml
cargo clippy --manifest-path crypto/Cargo.toml --all-targets --locked -- -D warnings
node crypto/test-wasm.mjs
```

本次 Windows Rust 1.97.1 与 wasm-bindgen 0.2.114 编译的 room_crypto_bg.wasm 的 SHA-256 为 `e953d3466afadc2d52aa2d4ab8a7c5a1011ea9525654a744e49575a1c0d81711`。重新构建后用 build.sh 输出核对。Node 测试使用 24.10.0。

Rust 测试包含 [Cacophony 向量](https://github.com/centromere/cacophony/blob/master/vectors/cacophony.txt)、record-v2 两条记录、加入与续连派生、两种 READY 顺序、并发收发、错误上下文、错误 PSK、篡改、跳号和重放。Node 测试运行实际 WASM，先走随机握手，再逐字节对照 reference.json 的七帧、核对码与 RS。固定输入只用于测试。

可选复算使用独立 Python 实现。在隔离的虚拟环境中安装 `noiseprotocol==0.3.1` 和 `cryptography==51.0.1`，执行 `python crypto/reference.py` 并与 reference.json 比较。预设临时私钥的测试警告符合预期。该样例覆盖两次 Noise 握手、B0 和 S 引导密文、双方 CONFIRM 和 A 的首条 READY。它没有覆盖全部状态、异常分支和跨浏览器实现。

## 接口与内存边界

- 仅 Worker 持有 Session。CONFIRM 和 READY 采用固定顺序的紧凑 UTF-8 JSON，字段依次为 role、roomId、epoch、C，二进制字段采用无填充 base64url。端点要求精确一致。业务消息通过双向 READY 后才能发送和接收。
- WASM 在提交接收状态前验证认证标签、方向、计数、阶段、消息类型和基础长度。业务 JSON 的字段与附件事务由 Worker 校验。业务校验失败或密封后写入不确定时，调用方必须销毁整代。禁止重试该代次的发送。
- C、链密钥、根密钥、私钥、引导秘密与消息材料会出现在 WASM 线性内存中。对可控的密钥容器使用 Zeroizing，主动清理传入的 PSK 和待加密明文副本。PSK、RS 与收发明文也跨越 JS 和 WASM 边界。绑定层复制、编译器生成的临时值、第三方库内部缓冲、释放后的线性内存和 JS 垃圾回收副本无法保证擦除。
- Worker 发出 READY 并验证对端 READY 后启用新 RS、清除邀请密钥，断线释放 Session，结束房间时终止 Worker。首次成功握手的核对码仅供用户通过独立渠道核对，重连后继续展示首次的码。核对码和密钥不得写入日志或浏览器持久存储。
