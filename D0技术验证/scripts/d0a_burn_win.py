"""Windows 原生侧 bf16 压测：判别 585MHz 是 WSL2 问题还是机器问题。"""
import time
import torch

assert torch.cuda.is_available(), "CUDA 不可用"
print("torch", torch.__version__, "|", torch.cuda.get_device_name(0))
props = torch.cuda.get_device_properties(0)
print(f"SMs={props.multi_processor_count}  mem={props.total_memory/1e9:.1f}GB")

a = torch.randn(4096, 4096, device="cuda", dtype=torch.bfloat16)
b = torch.randn(4096, 4096, device="cuda", dtype=torch.bfloat16)
for _ in range(20):          # 预热
    a @ b
torch.cuda.synchronize()

t0 = time.time(); n = 0
while time.time() - t0 < 40:
    for _ in range(20):
        a @ b
    torch.cuda.synchronize(); n += 20
dt = time.time() - t0
print(f"BURN {n} matmul / {dt:.1f}s -> {n * 2 * 4096**3 / dt / 1e12:.1f} TFLOPS (bf16)")
print("peak_mem_GB", round(torch.cuda.max_memory_allocated() / 1e9, 2))
