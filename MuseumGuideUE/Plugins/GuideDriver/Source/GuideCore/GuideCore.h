/* ==========================================================================
 * GuideCore —— 驱动协议 v1 核心（纯 C++17，不依赖 UE）
 * --------------------------------------------------------------------------
 * 与 guide-agent/assets/js/protocol.js 逐项对齐：
 *   - 15 个 OVR viseme → ARKit blendshape 权重表
 *   - 10 个语义 mood → ARKit 表情预设
 *   - 10 个语义 gesture → UE 动画资源名（animSeq）
 *   - 指令校验（与前端/网关同一套规则）
 *   - 语音门控（start/stop/pause/interrupt、按 id 去重）
 *   - 口型时间轴采样（含交叉淡化）
 *   - ARKit 表情混合（基础表情 + 口型叠加 + 平滑）
 *
 * 设计约束：本文件不 include 任何 UE 头文件，便于用普通编译器
 * 做单元测试（见 GuideCore.Test.cpp / build_tests.sh），
 * UE 适配层（GuideDriver 模块）只做"接线"，不含逻辑。
 * ========================================================================== */
#pragma once

#include <cstdint>
#include <map>
#include <string>
#include <utility>
#include <vector>

/* 跨模块导出宏 —— 这是 UE 的一个硬性要求：
 *   UE 编译模块时默认隐藏符号，只有带导出宏的符号才会进入 dylib 的导出表。
 *   UBT 会为每个模块自动生成 `#define GUIDECORE_API DLLEXPORT`
 *  （见 Intermediate/.../Definitions.GuideCore.h），因此这里只需判断是否已定义。
 *   独立单测（clang++ 直接编译，无 UE）时该宏未定义 → 展开为空，两边都能编。
 * 曾经踩过的坑：不加这个宏，GuideCore 能编出 dylib，但
 * GuideDriver 链接时会报一堆 "Undefined symbols for architecture arm64"。 */
#ifndef GUIDECORE_API
#define GUIDECORE_API
#endif

namespace guide {

/* ============================ 一、极简 JSON =============================
 * 只覆盖本协议需要的能力：object / array / string / number / bool / null。
 * 不追求通用性，追求可审计与可测试；解析失败给出明确错误位置。
 * ====================================================================== */
class JsonValue {
 public:
  enum class Type { Null, Bool, Number, String, Array, Object };

  Type type = Type::Null;
  bool boolean = false;
  double number = 0.0;
  std::string str;
  std::vector<JsonValue> arr;
  /* 用有序 vector 而非 map：保留原始字段顺序，便于校验时给出首个错误 */
  std::vector<std::pair<std::string, JsonValue>> obj;

  Type get_type() const { return type; }
  bool is_null() const { return type == Type::Null; }
  bool is_object() const { return type == Type::Object; }
  bool is_array() const { return type == Type::Array; }
  bool is_string() const { return type == Type::String; }
  bool is_number() const { return type == Type::Number; }
  bool is_bool() const { return type == Type::Bool; }

  const JsonValue* find(const char* key) const {
    if (type != Type::Object) return nullptr;
    for (const auto& kv : obj)
      if (kv.first == key) return &kv.second;
    return nullptr;
  }
  /* 便捷读取：缺字段 / 类型不符都返回默认值 */
  std::string as_string(const std::string& fallback = "") const {
    return type == Type::String ? str : fallback;
  }
  double as_number(double fallback = 0.0) const {
    return type == Type::Number ? number : fallback;
  }
  int as_int(int fallback = 0) const {
    if (type != Type::Number) return fallback;
    return static_cast<int>(number >= 0 ? number + 0.5 : number - 0.5);
  }
  int64_t as_int64(int64_t fallback = 0) const {
    if (type != Type::Number) return fallback;
    return static_cast<int64_t>(number >= 0 ? number + 0.5 : number - 0.5);
  }
};

/* 解析 JSON 文本；失败时 err 以 "offset N: ..." 形式给位置。 */
GUIDECORE_API JsonValue json_parse(const std::string& text, std::string* err = nullptr);

/* ============================ 二、协议常量与数据表 ====================== */

constexpr int kProtocolVersion = 1;
extern GUIDECORE_API const char* const kProtocolName;  /* "guide-driver" */

/* 15 个 OVR viseme，顺序与 protocol.js 的 VISEME_KEYS 一致 */
extern GUIDECORE_API const char* const kVisemes[15];
GUIDECORE_API bool is_valid_viseme(const std::string& v);

/* ARKit 曲线权重（曲线名沿用协议中的 _L/_R 写法；UE 适配层负责
 * 映射为 MetaHuman 的 Left/Right 后缀） */
struct CurveWeight {
  const char* curve;
  float weight;
};
/* 查 viseme 的 ARKit 口型权重；未知 viseme 返回 nullptr */
GUIDECORE_API const std::vector<CurveWeight>& viseme_arkit(const std::string& viseme);

/* mood 语义表 */
struct MoodDef {
  const char* name;
  const char* label;
  const char* arkit_expr;   /* ARKIT_EXPRESSIONS 里的键 */
};
extern GUIDECORE_API const MoodDef kMoods[10];
GUIDECORE_API bool is_valid_mood(const std::string& name);
/* mood → ARKit 表情预设（查 kMoods 再查表情表）；未知返回 nullptr */
GUIDECORE_API const std::vector<CurveWeight>& mood_arkit(const std::string& mood);

/* gesture 语义表（animSeq = UE 侧需要建的 Animation Sequence 资源名） */
struct GestureDef {
  const char* name;
  const char* label;
  const char* anim_seq;
  int duration_ms;
};
extern GUIDECORE_API const GestureDef kGestures[10];
GUIDECORE_API bool is_valid_gesture(const std::string& name);
GUIDECORE_API const GestureDef* find_gesture(const std::string& name);

/* 表情预设（ARKIT_EXPRESSIONS） */
GUIDECORE_API const std::vector<CurveWeight>& arkit_expression(const std::string& expr_name);
GUIDECORE_API bool is_valid_expression(const std::string& expr_name);

/* ============================ 三、指令校验 =============================
 * 与 protocol.js 的 validate() 语义完全一致：
 *   proto 必须是 guide-driver；v 必须是 1；
 *   type ∈ {control, mood, expression, gesture, gaze, speak}；
 *   payload 缺失或必填字段缺失 → 拒绝；
 *   speak.state ∈ start|stop|pause；gesture/mood.name 必须在表内。
 * ====================================================================== */
struct Verdict {
  bool ok = false;
  std::string error;   /* ok=false 时的原因（可直接回 error 回执） */
};
GUIDECORE_API Verdict validate(const JsonValue& msg);

/* ============================ 四、序号与去重 =========================== */
/* 会话内 seq 单调递增：丢弃过期（seq <= 水位线）指令。
 * 约定（协议文档 §8，网关/UE 两侧一致）：
 *   seq = 0（或负）表示"未参与排序"，**恒执行且不推进水位线**；
 *   seq > 0 才按严格递增判重。
 * 浏览器端未显式传 seq 的指令不受影响。 */
class GUIDECORE_API SeqGate {
 public:
  /* 返回 true 表示应执行；false 表示过期重复。
   * 只有 seq > 0 的执行才会推进水位线。 */
  bool accept(int64_t seq);
  int64_t watermark() const { return watermark_; }
  /* 会话重开时清空水位线。
   * 注意：不要写成 `gate = SeqGate();` —— 在成员函数里成员名会隐藏类名，
   * 编译器会把 `SeqGate()` 当成"调用该成员变量"，因此统一用本方法复位。 */
  void reset() { watermark_ = -1; }

 private:
  int64_t watermark_ = -1;
};

/* ============================ 五、语音门控 =============================
 * 一个数字人同一时刻只能说一句话；speak.start 会打断当前语音，
 * interrupt 立即回到空闲，done 由调用方按时间轴推进。
 * ====================================================================== */
class GUIDECORE_API SpeechGate {
 public:
  enum class State { Idle, Speaking, Paused };
  enum class Event { None, Started, Replaced, Resumed, Paused, Stopped, Done, Ignored };

  struct SpeakOutcome {
    Event event = Event::None;
    std::string id;        /* 当前（或被打断的）utterance id */
    std::string text;
    int duration_ms = 0;
  };

  /* speak 指令入口；same-id 重复 start 会被忽略（防重发） */
  SpeakOutcome on_speak(const std::string& state, const std::string& id,
                        const std::string& text, int duration_ms);
  /* 打断：无论处于什么状态都回 Idle */
  SpeakOutcome interrupt(const std::string& reason);
  /* 调用方驱动：语音播完了 */
  SpeakOutcome finish();
  /* pause 仅在 Speaking 时有效 */
  SpeakOutcome pause();

  State state() const { return state_; }
  const std::string& current_id() const { return current_id_; }
  bool is_speaking() const { return state_ == State::Speaking; }

  /* 回到空闲并清空当前语句（断线重连时用） */
  void reset();

 private:
  SpeakOutcome make(Event e, const char* id, const char* text, int dur);
  State state_ = State::Idle;
  std::string current_id_;
  std::string current_text_;
  int duration_ms_ = 0;
};

/* ============================ 六、口型时间轴 =========================== */
struct VisemeSpan {
  std::string viseme;  /* 15 个 OVR viseme 之一 */
  int64_t t0 = 0;      /* 毫秒（含） */
  int64_t t1 = 0;      /* 毫秒（不含） */
};

/* 采样带交叉淡化：t 落在两个 span 的衔接窗内时返回两段各占多少权重 */
struct VisemeSample {
  std::string primary;
  std::string secondary;   /* 无交叉时为空 */
  float primary_w = 1.0f;
  float secondary_w = 0.0f;
};

class GUIDECORE_API VisemeTimeline {
 public:
  void set(const std::vector<VisemeSpan>& spans) { spans_ = spans; }
  const std::vector<VisemeSpan>& spans() const { return spans_; }
  int64_t end_ms() const { return spans_.empty() ? 0 : spans_.back().t1; }
  bool empty() const { return spans_.empty(); }

  /* fade_ms：衔接窗宽度（建议 40~60ms），两端权重和恒为 1 */
  VisemeSample sample(int64_t t_ms, int fade_ms = 50) const;

 private:
  std::vector<VisemeSpan> spans_;
};

/* ============================ 七、ARKit 混合 =========================== */
typedef std::map<std::string, float> CurveMap;

/* compose：基础表情 + 口型叠加，逐曲线取 max（避免权重爆炸），
 * 再整体乘 intensity 后做 0~1 钳制。sil 视为口型零向量。 */
GUIDECORE_API CurveMap compose_face(const CurveMap& base_expression,
                                    const CurveMap& viseme_weights,
                                    float intensity = 1.0f);

/* 平滑器：每帧向目标逼近（指数趋近），避免表情跳变 */
class GUIDECORE_API CurveSmoother {
 public:
  explicit CurveSmoother(float rate_per_frame = 0.35f) : rate_(rate_per_frame) {}
  /* target: 本帧目标值；返回平滑后的当前值（写回 curves） */
  void step(const CurveMap& target, CurveMap& curves);
  /* 归零仍在衰减中的曲线；全部归零返回 true */
  bool relax(CurveMap& curves);
  void reset() { curves_.clear(); }

 private:
  float rate_;
  CurveMap curves_;
};

}  // namespace guide
