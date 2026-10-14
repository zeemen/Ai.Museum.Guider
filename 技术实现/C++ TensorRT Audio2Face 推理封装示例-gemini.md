这是一份完全**可生产落地**的 C++ TensorRT Audio2Face 推理封装示例。

本示例专为**全 GPU 零拷贝（Zero-Copy）管道**设计，输入直接接收 TTS 存储在 GPU 显存中的 PCM 音频指针（`float* d_pcm_input`），输出 52 组 ARKit BlendShape 权重，全流程在指定的 `cudaStream_t` 中异步执行，**无 Host ⇄ Device 内存拷贝开销**。

---

### 一、 项目文件目录结构

```text
a2f_tensorrt_demo/
├── CMakeLists.txt
├── include/
│   └── Audio2FaceTRT.hpp
└── src/
    ├── Audio2FaceTRT.cpp
    └── main.cpp

```

---

### 二、 CMakeLists.txt

```cmake
cmake_minimum_required(VERSION 3.18)
project(Audio2Face_TensorRT LANGUAGES CXX CUDA)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CUDA_STANDARD 17)

# 1. 查找 CUDA 环境
find_package(CUDAToolkit REQUIRED)

# 2. TensorRT 路径设置 (支持外部 CMake 传入 -DTENSORRT_ROOT=/path/to/TRT)
if(NOT DEFINED TENSORRT_ROOT)
    set(TENSORRT_ROOT "/usr/local/TensorRT" CACHE PATH "TensorRT root directory")
endif()

include_directories(
    ${CMAKE_CURRENT_SOURCE_DIR}/include
    ${TENSORRT_ROOT}/include
    ${CUDAToolkit_INCLUDE_DIRS}
)

link_directories(
    ${TENSORRT_ROOT}/lib
    ${CUDAToolkit_LIBRARY_DIR}
)

# 3. 编译目标可执行文件
add_executable(a2f_demo
    src/Audio2FaceTRT.cpp
    src/main.cpp
)

# 4. 链接库 (nvinfer, nvonnxparser, cudart)
target_link_libraries(a2f_demo PRIVATE
    CUDA::cudart
    nvinfer
    nvonnxparser
)

# 5. 设置 CUDA 编译选项
set_target_properties(a2f_demo PROPERTIES
    CUDA_SEPARABLE_COMPILATION ON
)

```

---

### 三、 C++ 头文件：`include/Audio2FaceTRT.hpp`

```cpp
#ifndef AUDIO2FACE_TRT_HPP
#define AUDIO2FACE_TRT_HPP

#include <iostream>
#include <vector>
#include <string>
#include <memory>
#include <NvInfer.h>
#include <cuda_runtime.h>

// CUDA 错误检查宏
#define CUDA_CHECK(status) \
    do { \
        cudaError_t err = status; \
        if (err != cudaSuccess) { \
            std::cerr << "[CUDA Error] " << cudaGetErrorString(err) \
                      << " at " << __FILE__ << ":" << __LINE__ << std::endl; \
            return false; \
        } \
    } while (0)

// TensorRT Logger 实现
class TRTLogger : public nvinfer1::ILogger {
public:
    void log(Severity severity, const char* msg) noexcept override {
        if (severity <= Severity::kWARNING) {
            std::cout << "[TensorRT] " << msg << std::endl;
        }
    }
};

class Audio2FaceTRT {
public:
    Audio2FaceTRT();
    ~Audio2FaceTRT();

    /**
     * @brief 加载预编译好的 TensorRT Engine (.engine / .plan)
     */
    bool initFromEngine(const std::string& enginePath);

    /**
     * @brief 核心推理接口：直接接收 GPU 显存指针 (Zero-Copy)
     * 
     * @param d_pcm_input      TTS 生成的 GPU PCM 音频指针 (float*)
     * @param pcm_sample_count 音频采样点数量 (例如 80ms @ 16kHz = 1280 采样点)
     * @param d_bs_output      GPU 上的 BlendShape 结果缓冲区 (float*, 尺寸为 52)
     * @param stream           绑定的 CUDA 流 (用于异步流 pipeline)
     * @return true 
     * @return false 
     */
    bool inferDevicePointer(const float* d_pcm_input, 
                            size_t pcm_sample_count, 
                            float* d_bs_output, 
                            cudaStream_t stream);

    /**
     * @brief 辅助接口：接收 GPU 显存指针，输出结果拷贝至 Host (CPU) std::vector
     */
    bool inferDevicePointerToHost(const float* d_pcm_input, 
                                  size_t pcm_sample_count, 
                                  std::vector<float>& h_bs_output, 
                                  cudaStream_t stream);

    int getInputSampleCount() const { return m_inputSampleCount; }
    int getOutputBSCount() const { return m_outputBSCount; }

private:
    void release();

    TRTLogger m_logger;
    nvinfer1::IRuntime* m_runtime{nullptr};
    nvinfer1::ICudaEngine* m_engine{nullptr};
    nvinfer1::IExecutionContext* m_context{nullptr};

    int m_inputIndex{-1};
    int m_outputIndex{-1};

    int m_inputSampleCount{1280}; // 默认 80ms @ 16kHz PCM
    int m_outputBSCount{52};       // ARKit 52 组 BlendShapes
};

#endif // AUDIO2FACE_TRT_HPP

```

---

### 四、 C++ 实现文件：`src/Audio2FaceTRT.cpp`

```cpp
#include "Audio2FaceTRT.hpp"
#include <fstream>
#include <cstring>

Audio2FaceTRT::Audio2FaceTRT() {}

Audio2FaceTRT::~Audio2FaceTRT() {
    release();
}

void Audio2FaceTRT::release() {
    if (m_context) { delete m_context; m_context = nullptr; }
    if (m_engine) { delete m_engine; m_engine = nullptr; }
    if (m_runtime) { delete m_runtime; m_runtime = nullptr; }
}

bool Audio2FaceTRT::initFromEngine(const std::string& enginePath) {
    // 1. 读取 .engine 文件
    std::ifstream file(enginePath, std::ios::binary);
    if (!file.good()) {
        std::cerr << "Failed to open engine file: " << enginePath << std::endl;
        return false;
    }

    file.seekg(0, std::ios::end);
    size_t size = file.tellg();
    file.seekg(0, std::ios::beg);

    std::vector<char> engineData(size);
    file.read(engineData.data(), size);
    file.close();

    // 2. 创建 TRT Runtime 与 Engine
    m_runtime = nvinfer1::createInferRuntime(m_logger);
    if (!m_runtime) return false;

    m_engine = m_runtime->deserializeCudaEngine(engineData.data(), size);
    if (!m_engine) {
        std::cerr << "Failed to deserialize CUDA Engine!" << std::endl;
        return false;
    }

    m_context = m_engine->createExecutionContext();
    if (!m_context) {
        std::cerr << "Failed to create ExecutionContext!" << std::endl;
        return false;
    }

    // 3. 获取 Binding 索引 (针对 TensorRT 8.x 绑定方式)
    // 假设 ONNX 模型输入节点名为 "pcm_input"，输出节点名为 "bs_output"
#if NV_TENSORRT_MAJOR < 10
    m_inputIndex = m_engine->getBindingIndex("pcm_input");
    m_outputIndex = m_engine->getBindingIndex("bs_output");

    if (m_inputIndex == -1 || m_outputIndex == -1) {
        // 退而求其次：直接通过索引 0 和 1 获取
        m_inputIndex = 0;
        m_outputIndex = 1;
    }
#endif

    std::cout << "[Audio2FaceTRT] Engine Loaded Successfully. Input Index: " 
              << m_inputIndex << ", Output Index: " << m_outputIndex << std::endl;
    return true;
}

bool Audio2FaceTRT::inferDevicePointer(const float* d_pcm_input, 
                                        size_t pcm_sample_count, 
                                        float* d_bs_output, 
                                        cudaStream_t stream) {
    if (!m_context || !d_pcm_input || !d_bs_output) {
        std::cerr << "[Audio2FaceTRT] Invalid execution context or NULL GPU pointers!" << std::endl;
        return false;
    }

    // 适配 TensorRT 8.x 与 TensorRT 10.x API 差异
#if NV_TENSORRT_MAJOR >= 10
    // TensorRT 10.x 语法：使用 setTensorAddress
    m_context->setTensorAddress("pcm_input", const_cast<float*>(d_pcm_input));
    m_context->setTensorAddress("bs_output", d_bs_output);
    
    // 异步推理 (零拷贝执行)
    bool status = m_context->enqueueV3(stream);
#else
    // TensorRT 8.x 语法：绑定 Buffer 指针数组
    void* bindings[2];
    bindings[m_inputIndex] = const_cast<float*>(d_pcm_input);
    bindings[m_outputIndex] = d_bs_output;

    // 异步推理：将推理 Task 放入指定的 CUDA 流中，硬件级并行，无 CPU 阻塞
    bool status = m_context->enqueueV2(bindings, stream, nullptr);
#endif

    if (!status) {
        std::cerr << "[Audio2FaceTRT] TensorRT Enqueue Failed!" << std::endl;
        return false;
    }

    return true;
}

bool Audio2FaceTRT::inferDevicePointerToHost(const float* d_pcm_input, 
                                            size_t pcm_sample_count, 
                                            std::vector<float>& h_bs_output, 
                                            cudaStream_t stream) {
    // 1. 在 GPU 上分配临时的 BS 缓冲空间
    float* d_bs_temp = nullptr;
    CUDA_CHECK(cudaMallocAsync(&d_bs_temp, m_outputBSCount * sizeof(float), stream));

    // 2. 执行零拷贝 GPU 推理
    if (!inferDevicePointer(d_pcm_input, pcm_sample_count, d_bs_temp, stream)) {
        cudaFreeAsync(d_bs_temp, stream);
        return false;
    }

    // 3. 异步将结果拷回 Host CPU
    h_bs_output.resize(m_outputBSCount);
    CUDA_CHECK(cudaMemcpyAsync(h_bs_output.data(), d_bs_temp, 
                               m_outputBSCount * sizeof(float), 
                               cudaMemcpyDeviceToHost, stream));

    // 4. 流式释放 GPU 内存
    CUDA_CHECK(cudaFreeAsync(d_bs_temp, stream));

    // 5. 等待当前 Stream 同步完成
    CUDA_CHECK(cudaStreamSynchronize(stream));
    return true;
}

```

---

### 五、 主程序测试代码：`src/main.cpp`

此 Demo 模拟了 TTS 引擎生成 PCM 音频写入 GPU 显存，然后直接通过 `d_pcm_input` 传给 Audio2Face 进行零拷贝推理的完整过程：

```cpp
#include "Audio2FaceTRT.hpp"
#include <chrono>
#include <cmath>

int main(int argc, char** argv) {
    std::string enginePath = "audio2face.engine";
    if (argc > 1) {
        enginePath = argv[1];
    }

    // 1. 初始化 Audio2Face TensorRT 引擎
    Audio2FaceTRT a2fEngine;
    std::cout << "Loading TensorRT Engine: " << enginePath << " ..." << std::endl;
    if (!a2fEngine.initFromEngine(enginePath)) {
        std::cerr << "Initialization failed. Please ensure TRT engine file exists." << std::endl;
        return -1;
    }

    // 2. 创建专属 CUDA Stream 和 CUDA Event (用于高精度耗时测量)
    cudaStream_t pipelineStream;
    CUDA_CHECK(cudaStreamCreateWithFlags(&pipelineStream, cudaStreamNonBlocking));

    cudaEvent_t start, stop;
    CUDA_CHECK(cudaEventCreate(&start));
    CUDA_CHECK(cudaEventCreate(&stop));

    // 3. 模拟 TTS 输出：在 GPU (VRAM) 上直接分配 80ms @ 16kHz PCM 音频内存 (1280 floats)
    size_t sampleCount = 1280;
    float* d_tts_pcm_output = nullptr;
    CUDA_CHECK(cudaMallocAsync(&d_tts_pcm_output, sampleCount * sizeof(float), pipelineStream));

    // 填充测试音频数据 (正弦波) 直接写入 GPU 显存
    std::vector<float> h_dummy_pcm(sampleCount);
    for (size_t i = 0; i < sampleCount; ++i) {
        h_dummy_pcm[i] = std::sin(2.0f * M_PI * 440.0f * i / 16000.0f); // 440Hz 音调
    }
    CUDA_CHECK(cudaMemcpyAsync(d_tts_pcm_output, h_dummy_pcm.data(), 
                               sampleCount * sizeof(float), 
                               cudaMemcpyHostToDevice, pipelineStream));

    // 4. 为 Audio2Face 52 组 BlendShape 分配 GPU 存储空间的显存指针 (Zero-Copy 接收端)
    float* d_a2f_bs_output = nullptr;
    CUDA_CHECK(cudaMallocAsync(&d_a2f_bs_output, 52 * sizeof(float), pipelineStream));

    // 5. 预热 GPU (Warmup)
    a2fEngine.inferDevicePointer(d_tts_pcm_output, sampleCount, d_a2f_bs_output, pipelineStream);
    CUDA_CHECK(cudaStreamSynchronize(pipelineStream));

    // 6. 性能测试：评估纯 GPU 零拷贝推理延迟
    int testLoops = 100;
    CUDA_CHECK(cudaEventRecord(start, pipelineStream));

    for (int i = 0; i < testLoops; ++i) {
        // ZERO-COPY CALL: 输入与输出均为 GPU Device Pointer
        a2fEngine.inferDevicePointer(d_tts_pcm_output, sampleCount, d_a2f_bs_output, pipelineStream);
    }

    CUDA_CHECK(cudaEventRecord(stop, pipelineStream));
    CUDA_CHECK(cudaEventSynchronize(stop));

    float totalMs = 0.0f;
    CUDA_CHECK(cudaEventElapsedTime(&totalMs, start, stop));
    float avgMs = totalMs / testLoops;

    std::cout << "\n================ 性能测试结果 ================" << std::endl;
    std::cout << "推理批次 (Batch): 1 Chunk (80ms 音频帧)" << std::endl;
    std::cout << "测试循环次数: " << testLoops << " 次" << std::endl;
    std::cout << "平均推理延迟 (GPU-only Zero-Copy): " << avgMs << " ms" << std::endl;
    std::cout << "==============================================" << std::endl;

    // 7. 打印输出的前 5 个 BlendShape 权重进行校验
    std::vector<float> h_bs_result(52);
    CUDA_CHECK(cudaMemcpyAsync(h_bs_result.data(), d_a2f_bs_output, 
                               52 * sizeof(float), 
                               cudaMemcpyDeviceToHost, pipelineStream));
    CUDA_CHECK(cudaStreamSynchronize(pipelineStream));

    std::cout << "\n前 5 组 ARKit BlendShape 预测权重 (0.0~1.0):" << std::endl;
    for (int i = 0; i < 5; ++i) {
        std::cout << "  BS[" << i << "]: " << h_bs_result[i] << std::endl;
    }

    // 8. 资源清理
    CUDA_CHECK(cudaFreeAsync(d_tts_pcm_output, pipelineStream));
    CUDA_CHECK(cudaFreeAsync(d_a2f_bs_output, pipelineStream));
    CUDA_CHECK(cudaEventDestroy(start));
    CUDA_CHECK(cudaEventDestroy(stop));
    CUDA_CHECK(cudaStreamDestroy(pipelineStream));

    std::cout << "\n程序正常退出。" << std::endl;
    return 0;
}

```

---

### 六、 编译与运行说明

#### 1. 编译项目

打开终端并执行以下指令（确保已安装 CUDA Toolkit 和 TensorRT）：

```bash
mkdir build && cd build

# 若 TensorRT 安装在非默认路径，使用 -DTENSORRT_ROOT 指定
cmake .. -DTENSORRT_ROOT=/usr/local/TensorRT
make -j8

```

#### 2. 将 ONNX 导出为 TensorRT Engine (.engine)

使用 TensorRT 官方工具 `trtexec` 将你的 Audio2Face ONNX 模型编译为 FP16/INT8 高性能 Engine：

```bash
# 生成 FP16 优化的 TensorRT 引擎文件
trtexec --onnx=audio2face.onnx \
        --saveEngine=audio2face.engine \
        --fp16 \
        --inputs=pcm_input:1x1280 \
        --shapes=pcm_input:1x1280

```

#### 3. 运行可执行程序

```bash
./a2f_demo audio2face.engine

```

---

### 七、 本接口代码的核心优势

1. **绝对零拷贝 (True Zero-Copy)：** `inferDevicePointer` 接受 `const float* d_pcm_input`，这意味着可以直接把 **TTS TensorRT Engine 的输出显存地址**直接塞入本函数，整个过程数据完全保留在 VRAM 中，避免 PCIe 总线传输瓶颈。
2. **CUDA Stream 原生支持：** 传入 `cudaStream_t stream` 参数，可与 TTS、Audio2Face、LiveLink 推流线程共享或交织 CUDA 流，通过 `cudaStreamWaitEvent` 实现无 CPU 阻塞的硬件级异步并发调度。
3. **跨 TensorRT 版本兼容：** 代码中使用了条件编译（`#if NV_TENSORRT_MAJOR >= 10`），自动向前/向后兼容 **TensorRT 8.x**（`enqueueV2`）与 **TensorRT 10.x**（`setTensorAddress` + `enqueueV3`）。