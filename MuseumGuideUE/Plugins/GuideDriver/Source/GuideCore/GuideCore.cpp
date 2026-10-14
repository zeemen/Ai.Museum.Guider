/* GuideCore 实现。数据表与 protocol.js 严格对齐；改动需双侧同步。 */
#include "GuideCore.h"

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>

namespace guide {

/* ============================ 一、极简 JSON ============================ */

namespace {

struct Parser {
  const std::string& s;
  size_t i = 0;
  std::string err;
  int depth = 0;

  explicit Parser(const std::string& text) : s(text) {}

  bool fail(const char* msg) {
    if (err.empty()) {
      char buf[64];
      std::snprintf(buf, sizeof(buf), "offset %zu: ", i);
      err = std::string(buf) + msg;
    }
    return false;
  }

  void skip_ws() {
    while (i < s.size()) {
      char c = s[i];
      if (c == ' ' || c == '\t' || c == '\n' || c == '\r') ++i;
      else break;
    }
  }

  bool parse_value(JsonValue& out) {
    if (++depth > 64) return fail("nesting too deep");
    skip_ws();
    if (i >= s.size()) return fail("unexpected end of input");
    const char c = s[i];
    bool ok = false;
    if (c == '{') ok = parse_object(out);
    else if (c == '[') ok = parse_array(out);
    else if (c == '"') { out.type = JsonValue::Type::String; ok = parse_string(out.str); }
    else if (c == 't' || c == 'f') ok = parse_bool(out);
    else if (c == 'n') ok = parse_null(out);
    else ok = parse_number(out);
    --depth;
    return ok;
  }

  bool literal(const char* word) {
    const size_t n = std::strlen(word);
    if (s.compare(i, n, word) != 0) return fail("bad literal");
    i += n;
    return true;
  }

  bool parse_bool(JsonValue& out) {
    out.type = JsonValue::Type::Bool;
    if (s[i] == 't') return literal("true") && (out.boolean = true);
    return literal("false") && (out.boolean = false);
  }

  bool parse_null(JsonValue& out) {
    out.type = JsonValue::Type::Null;
    return literal("null");
  }

  bool parse_number(JsonValue& out) {
    const size_t start = i;
    if (i < s.size() && (s[i] == '-' || s[i] == '+')) ++i;
    bool digits = false;
    while (i < s.size() && s[i] >= '0' && s[i] <= '9') { ++i; digits = true; }
    if (i < s.size() && s[i] == '.') {
      ++i;
      while (i < s.size() && s[i] >= '0' && s[i] <= '9') { ++i; digits = true; }
    }
    if (i < s.size() && (s[i] == 'e' || s[i] == 'E')) {
      ++i;
      if (i < s.size() && (s[i] == '-' || s[i] == '+')) ++i;
      bool ed = false;
      while (i < s.size() && s[i] >= '0' && s[i] <= '9') { ++i; ed = true; }
      if (!ed) return fail("bad exponent");
    }
    if (!digits) return fail("bad number");
    out.type = JsonValue::Type::Number;
    out.number = std::strtod(s.c_str() + start, nullptr);
    return true;
  }

  bool parse_string(std::string& out) {
    ++i;  /* 开引号 */
    out.clear();
    while (true) {
      if (i >= s.size()) return fail("unterminated string");
      const unsigned char c = static_cast<unsigned char>(s[i]);
      if (c == '"') { ++i; return true; }
      if (c == '\\') {
        if (i + 1 >= s.size()) return fail("bad escape");
        const char e = s[i + 1];
        i += 2;
        switch (e) {
          case '"': out += '"'; break;
          case '\\': out += '\\'; break;
          case '/': out += '/'; break;
          case 'b': out += '\b'; break;
          case 'f': out += '\f'; break;
          case 'n': out += '\n'; break;
          case 'r': out += '\r'; break;
          case 't': out += '\t'; break;
          case 'u': {
            if (i + 4 > s.size()) return fail("bad \\u escape");
            unsigned cp = 0;
            for (int k = 0; k < 4; ++k) {
              const char h = s[i + k];
              cp <<= 4;
              if (h >= '0' && h <= '9') cp |= static_cast<unsigned>(h - '0');
              else if (h >= 'a' && h <= 'f') cp |= static_cast<unsigned>(h - 'a' + 10);
              else if (h >= 'A' && h <= 'F') cp |= static_cast<unsigned>(h - 'A' + 10);
              else return fail("bad \\u digit");
            }
            i += 4;
            /* 代理对 → UTF-8 */
            if (cp >= 0xD800 && cp <= 0xDBFF && i + 6 <= s.size() &&
                s[i] == '\\' && s[i + 1] == 'u') {
              unsigned lo = 0;
              for (int k = 0; k < 4; ++k) {
                const char h = s[i + 2 + k];
                lo <<= 4;
                if (h >= '0' && h <= '9') lo |= static_cast<unsigned>(h - '0');
                else if (h >= 'a' && h <= 'f') lo |= static_cast<unsigned>(h - 'a' + 10);
                else if (h >= 'A' && h <= 'F') lo |= static_cast<unsigned>(h - 'A' + 10);
                else return fail("bad \\u digit");
              }
              if (lo >= 0xDC00 && lo <= 0xDFFF) {
                cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                i += 6;
              }
            }
            /* UTF-8 编码 */
            if (cp < 0x80) out += static_cast<char>(cp);
            else if (cp < 0x800) {
              out += static_cast<char>(0xC0 | (cp >> 6));
              out += static_cast<char>(0x80 | (cp & 0x3F));
            } else if (cp < 0x10000) {
              out += static_cast<char>(0xE0 | (cp >> 12));
              out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
              out += static_cast<char>(0x80 | (cp & 0x3F));
            } else {
              out += static_cast<char>(0xF0 | (cp >> 18));
              out += static_cast<char>(0x80 | ((cp >> 12) & 0x3F));
              out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
              out += static_cast<char>(0x80 | (cp & 0x3F));
            }
            break;
          }
          default: return fail("unknown escape");
        }
        continue;
      }
      if (c < 0x20) return fail("control char in string");
      out += static_cast<char>(c);
      ++i;
    }
  }

  bool parse_object(JsonValue& out) {
    out.type = JsonValue::Type::Object;
    ++i;  /* { */
    skip_ws();
    if (i < s.size() && s[i] == '}') { ++i; return true; }
    while (true) {
      skip_ws();
      if (i >= s.size() || s[i] != '"') return fail("expected key");
      std::string key;
      if (!parse_string(key)) return false;
      skip_ws();
      if (i >= s.size() || s[i] != ':') return fail("expected ':'");
      ++i;
      JsonValue v;
      if (!parse_value(v)) return false;
      out.obj.emplace_back(std::move(key), std::move(v));
      skip_ws();
      if (i < s.size() && s[i] == ',') { ++i; continue; }
      if (i < s.size() && s[i] == '}') { ++i; return true; }
      return fail("expected ',' or '}'");
    }
  }

  bool parse_array(JsonValue& out) {
    out.type = JsonValue::Type::Array;
    ++i;  /* [ */
    skip_ws();
    if (i < s.size() && s[i] == ']') { ++i; return true; }
    while (true) {
      JsonValue v;
      if (!parse_value(v)) return false;
      out.arr.push_back(std::move(v));
      skip_ws();
      if (i < s.size() && s[i] == ',') { ++i; continue; }
      if (i < s.size() && s[i] == ']') { ++i; return true; }
      return fail("expected ',' or ']'");
    }
  }
};

}  // namespace

JsonValue json_parse(const std::string& text, std::string* err) {
  JsonValue out;
  Parser p(text);
  if (!p.parse_value(out)) {
    if (err) *err = p.err;
    return JsonValue();  /* Null */
  }
  p.skip_ws();
  if (p.i != text.size()) {
    if (err) *err = "trailing characters after JSON value";
    return JsonValue();
  }
  if (err) err->clear();
  return out;
}

/* ============================ 二、数据表 =============================== */

const char* const kProtocolName = "guide-driver";

const char* const kVisemes[15] = {
  "sil", "PP", "FF", "TH", "DD", "kk", "CH", "SS", "nn", "RR",
  "aa", "E", "ih", "oh", "ou",
};

bool is_valid_viseme(const std::string& v) {
  for (const char* k : kVisemes)
    if (v == k) return true;
  return false;
}

namespace {

typedef std::vector<CurveWeight> Table;

const Table& viseme_table(const std::string& v) {
  static const std::map<std::string, Table> kTable = {
    {"sil", {{"jawOpen", 0.00f}, {"mouthClose", 0.10f}, {"mouthPress_L", 0.05f}, {"mouthPress_R", 0.05f}}},
    {"PP",  {{"jawOpen", 0.02f}, {"mouthClose", 0.85f}, {"mouthPress_L", 0.55f}, {"mouthPress_R", 0.55f}}},
    {"FF",  {{"jawOpen", 0.18f}, {"mouthFunnel", 0.35f}, {"mouthLowerDown_L", 0.25f}, {"mouthLowerDown_R", 0.25f},
             {"mouthUpperUp_L", 0.30f}, {"mouthUpperUp_R", 0.30f}}},
    {"TH",  {{"jawOpen", 0.28f}, {"tongueOut", 0.35f}, {"mouthStretch_L", 0.20f}, {"mouthStretch_R", 0.20f}}},
    {"DD",  {{"jawOpen", 0.22f}, {"mouthShrugLower", 0.30f}, {"mouthStretch_L", 0.12f}, {"mouthStretch_R", 0.12f}}},
    {"kk",  {{"jawOpen", 0.40f}, {"mouthShrugUpper", 0.25f}, {"mouthFunnel", 0.12f}}},
    {"CH",  {{"jawOpen", 0.16f}, {"mouthPucker", 0.40f}, {"mouthFunnel", 0.22f}}},
    {"SS",  {{"jawOpen", 0.12f}, {"mouthSmile_L", 0.18f}, {"mouthSmile_R", 0.18f},
             {"mouthStretch_L", 0.22f}, {"mouthStretch_R", 0.22f}}},
    {"nn",  {{"jawOpen", 0.08f}, {"mouthClose", 0.35f}, {"mouthRollLower", 0.15f}}},
    {"RR",  {{"jawOpen", 0.24f}, {"mouthPucker", 0.35f}, {"mouthFunnel", 0.18f}, {"tongueOut", 0.10f}}},
    {"aa",  {{"jawOpen", 0.85f}, {"mouthLowerDown_L", 0.45f}, {"mouthLowerDown_R", 0.45f}}},
    {"E",   {{"jawOpen", 0.45f}, {"mouthStretch_L", 0.30f}, {"mouthStretch_R", 0.30f},
             {"mouthLowerDown_L", 0.20f}, {"mouthLowerDown_R", 0.20f}}},
    {"ih",  {{"jawOpen", 0.18f}, {"mouthSmile_L", 0.42f}, {"mouthSmile_R", 0.42f},
             {"mouthStretch_L", 0.18f}, {"mouthStretch_R", 0.18f}}},
    {"oh",  {{"jawOpen", 0.55f}, {"mouthFunnel", 0.60f}, {"mouthPucker", 0.25f}}},
    {"ou",  {{"jawOpen", 0.20f}, {"mouthPucker", 0.80f}, {"mouthFunnel", 0.30f}, {"cheekPuff", 0.10f}}},
  };
  const auto it = kTable.find(v);
  static const Table kEmpty;
  return it != kTable.end() ? it->second : kEmpty;
}

const Table& expr_table(const std::string& name) {
  static const std::map<std::string, Table> kTable = {
    {"neutral_idle",  {{"browInnerUp", 0.05f}, {"eyeBlink_L", 0.05f}, {"eyeBlink_R", 0.05f},
                       {"mouthSmile_L", 0.10f}, {"mouthSmile_R", 0.10f}}},
    {"greeting_warm", {{"browInnerUp", 0.30f}, {"browOuterUp_L", 0.35f}, {"browOuterUp_R", 0.35f},
                       {"cheekSquint_L", 0.25f}, {"cheekSquint_R", 0.25f},
                       {"mouthSmile_L", 0.65f}, {"mouthSmile_R", 0.65f}}},
    {"attentive",     {{"browInnerUp", 0.18f}, {"eyeWide_L", 0.15f}, {"eyeWide_R", 0.15f},
                       {"mouthSmile_L", 0.22f}, {"mouthSmile_R", 0.22f}}},
    {"thinking",      {{"browDown_L", 0.25f}, {"browDown_R", 0.30f}, {"browInnerUp", 0.40f},
                       {"eyeSquint_L", 0.20f}, {"eyeSquint_R", 0.20f}, {"mouthPucker", 0.15f},
                       {"eyeLookUp_L", 0.30f}, {"eyeLookUp_R", 0.30f}}},
    {"talking_open",  {{"browOuterUp_L", 0.18f}, {"browOuterUp_R", 0.18f},
                       {"mouthSmile_L", 0.18f}, {"mouthSmile_R", 0.18f}}},
    {"smile_bright",  {{"cheekSquint_L", 0.45f}, {"cheekSquint_R", 0.45f},
                       {"mouthSmile_L", 0.85f}, {"mouthSmile_R", 0.85f},
                       {"eyeSquint_L", 0.35f}, {"eyeSquint_R", 0.35f}}},
    {"curious_brow",  {{"browOuterUp_L", 0.55f}, {"browOuterUp_R", 0.55f}, {"browInnerUp", 0.10f},
                       {"eyeWide_L", 0.20f}, {"eyeWide_R", 0.20f},
                       {"mouthSmile_L", 0.15f}, {"mouthSmile_R", 0.22f}}},
    {"concerned",     {{"browInnerUp", 0.55f}, {"browDown_L", 0.20f}, {"browDown_R", 0.20f},
                       {"mouthFrown_L", 0.30f}, {"mouthFrown_R", 0.30f}}},
    {"presenting",    {{"browOuterUp_L", 0.30f}, {"browOuterUp_R", 0.30f},
                       {"cheekSquint_L", 0.20f}, {"cheekSquint_R", 0.20f},
                       {"mouthSmile_L", 0.50f}, {"mouthSmile_R", 0.50f}}},
    {"smile_wave",    {{"cheekSquint_L", 0.40f}, {"cheekSquint_R", 0.40f},
                       {"mouthSmile_L", 0.80f}, {"mouthSmile_R", 0.80f}}},
  };
  const auto it = kTable.find(name);
  static const Table kEmpty;
  return it != kTable.end() ? it->second : kEmpty;
}

}  // namespace

const std::vector<CurveWeight>& viseme_arkit(const std::string& viseme) {
  return viseme_table(viseme);
}

const MoodDef kMoods[10] = {
  {"idle", "待机", "neutral_idle"},
  {"welcome", "迎宾", "greeting_warm"},
  {"listening", "聆听", "attentive"},
  {"thinking", "思考", "thinking"},
  {"speaking", "讲解", "talking_open"},
  {"happy", "愉快", "smile_bright"},
  {"curious", "好奇", "curious_brow"},
  {"concerned", "关切", "concerned"},
  {"guide", "引路", "presenting"},
  {"farewell", "告别", "smile_wave"},
};

bool is_valid_mood(const std::string& name) {
  for (const MoodDef& m : kMoods)
    if (name == m.name) return true;
  return false;
}

const std::vector<CurveWeight>& mood_arkit(const std::string& mood) {
  for (const MoodDef& m : kMoods)
    if (mood == m.name) return expr_table(m.arkit_expr);
  static const Table kEmpty;
  return kEmpty;
}

const GestureDef kGestures[10] = {
  {"nod", "点头", "AS_Greet_Nod", 1150},
  {"shake", "摇头", "AS_Deny_Shake", 1150},
  {"tilt", "歪头", "AS_Idle_TiltHead", 1000},
  {"bow", "欠身", "AS_Greet_BowLight", 1500},
  {"wave", "招手", "AS_Greet_Wave", 1900},
  {"present", "引导手势", "AS_Guide_PresentLeft", 1700},
  {"think", "托腮思考", "AS_Idle_HandToChin", 2400},
  {"listen", "前倾聆听", "AS_Idle_LeanIn", 900},
  {"point", "指向", "AS_Guide_PointAhead", 1500},
  {"shrug", "摊手", "AS_Idle_Shrug", 1200},
};

bool is_valid_gesture(const std::string& name) {
  for (const GestureDef& g : kGestures)
    if (name == g.name) return true;
  return false;
}

const GestureDef* find_gesture(const std::string& name) {
  for (const GestureDef& g : kGestures)
    if (name == g.name) return &g;
  return nullptr;
}

const std::vector<CurveWeight>& arkit_expression(const std::string& expr_name) {
  return expr_table(expr_name);
}

bool is_valid_expression(const std::string& expr_name) {
  const Table& t = expr_table(expr_name);
  return !t.empty();
}

/* ============================ 三、指令校验 ============================= */

namespace {

bool required_field(const JsonValue& payload, const char* key) {
  const JsonValue* v = payload.find(key);
  return v != nullptr && !v->is_null();
}

}  // namespace

Verdict validate(const JsonValue& msg) {
  if (!msg.is_object()) return {false, "not an object"};

  const JsonValue* proto = msg.find("proto");
  if (!proto || !proto->is_string() || proto->str != kProtocolName)
    return {false, "unknown protocol: " + (proto ? proto->as_string() : std::string("(missing)"))};

  const JsonValue* v = msg.find("v");
  if (!v || !v->is_number() || static_cast<int>(v->number) != kProtocolVersion)
    return {false, "protocol version mismatch"};

  static const char* const kKnownTypes[] = {
    "control", "mood", "expression", "gesture", "gaze", "speak", "debug",
  };
  const JsonValue* type = msg.find("type");
  if (!type || !type->is_string()) return {false, "missing type"};
  bool known = false;
  for (const char* t : kKnownTypes)
    if (type->str == t) { known = true; break; }
  if (!known) return {false, "unknown type: " + type->str};

  const JsonValue* payload = msg.find("payload");
  if (!payload || !payload->is_object()) return {false, "missing payload"};

  if (type->str == "control" && !required_field(*payload, "action"))
    return {false, "payload.action required for control"};
  if (type->str == "mood") {
    if (!required_field(*payload, "name")) return {false, "payload.name required for mood"};
    if (!is_valid_mood(payload->find("name")->as_string()))
      return {false, "unknown mood: " + payload->find("name")->as_string()};
  }
  if (type->str == "expression" && !required_field(*payload, "name"))
    return {false, "payload.name required for expression"};
  if (type->str == "gesture") {
    if (!required_field(*payload, "name")) return {false, "payload.name required for gesture"};
    if (!is_valid_gesture(payload->find("name")->as_string()))
      return {false, "unknown gesture: " + payload->find("name")->as_string()};
  }
  if (type->str == "gaze") {
    if (!required_field(*payload, "x") || !required_field(*payload, "y"))
      return {false, "payload.x/y required for gaze"};
  }
  if (type->str == "speak") {
    if (!required_field(*payload, "state")) return {false, "payload.state required for speak"};
    const std::string st = payload->find("state")->as_string();
    if (st != "start" && st != "stop" && st != "pause")
      return {false, "speak.state must be start|stop|pause"};
  }
  if (type->str == "debug" && !required_field(*payload, "action"))
    return {false, "payload.action required for debug"};
  return {true, ""};
}

/* ============================ 四、SeqGate ============================== */

bool SeqGate::accept(int64_t seq) {
  /* seq <= 0 表示"未参与排序"：恒执行，且**不推进水位线**（协议文档 §8）。
   * 这条契约必须由本类自己保证 —— 调用方虽然也会先判 seq > 0，
   * 但把"0 恒通过"写进契约却不实现，是留给下一个调用方的坑。
   * （这个不一致是引擎内自检 commandlet 抓出来的。） */
  if (seq <= 0) return true;
  if (seq <= watermark_) return false;
  watermark_ = seq;
  return true;
}

/* ============================ 五、SpeechGate =========================== */

SpeechGate::SpeakOutcome SpeechGate::make(Event e, const char* id, const char* text, int dur) {
  SpeakOutcome o;
  o.event = e;
  o.id = id ? id : current_id_;
  o.text = text ? text : current_text_;
  o.duration_ms = dur ? dur : duration_ms_;
  return o;
}

SpeechGate::SpeakOutcome SpeechGate::on_speak(const std::string& state,
                                              const std::string& id,
                                              const std::string& text,
                                              int duration_ms) {
  if (state == "start") {
    /* 同 id 重发：忽略（网关/客户端可能重试） */
    if (!id.empty() && id == current_id_ && state_ != State::Idle)
      return make(Event::Ignored, nullptr, nullptr, 0);
    const Event e = state_ == State::Idle ? Event::Started : Event::Replaced;
    current_id_ = id;
    current_text_ = text;
    duration_ms_ = duration_ms;
    state_ = State::Speaking;
    return make(e, id.c_str(), text.c_str(), duration_ms);
  }
  if (state == "pause") return pause();
  if (state == "stop") {
    SpeakOutcome o = make(state_ == State::Idle ? Event::None : Event::Stopped,
                          nullptr, nullptr, 0);
    current_id_.clear();
    current_text_.clear();
    duration_ms_ = 0;
    state_ = State::Idle;
    return o;
  }
  return make(Event::None, nullptr, nullptr, 0);
}

SpeechGate::SpeakOutcome SpeechGate::interrupt(const std::string& /*reason*/) {
  SpeakOutcome o = make(state_ == State::Idle ? Event::None : Event::Stopped,
                        nullptr, nullptr, 0);
  current_id_.clear();
  current_text_.clear();
  duration_ms_ = 0;
  state_ = State::Idle;
  return o;
}

SpeechGate::SpeakOutcome SpeechGate::finish() {
  if (state_ != State::Speaking) return make(Event::None, nullptr, nullptr, 0);
  SpeakOutcome o = make(Event::Done, nullptr, nullptr, 0);
  current_id_.clear();
  current_text_.clear();
  duration_ms_ = 0;
  state_ = State::Idle;
  return o;
}

SpeechGate::SpeakOutcome SpeechGate::pause() {
  if (state_ != State::Speaking) return make(Event::None, nullptr, nullptr, 0);
  state_ = State::Paused;
  return make(Event::Paused, nullptr, nullptr, 0);
}

/* 复位：不产生事件（调用方只是要一条干净的会话，不需要"被停止"通知） */
void SpeechGate::reset() {
  state_ = State::Idle;
  current_id_.clear();
  current_text_.clear();
  duration_ms_ = 0;
}

/* ============================ 六、VisemeTimeline ======================= */

VisemeSample VisemeTimeline::sample(int64_t t_ms, int fade_ms) const {
  VisemeSample out;
  if (spans_.empty()) { out.primary = "sil"; return out; }

  const VisemeSpan* cur = nullptr;
  const VisemeSpan* next = nullptr;
  for (size_t k = 0; k < spans_.size(); ++k) {
    if (t_ms >= spans_[k].t0 && t_ms < spans_[k].t1) { cur = &spans_[k]; next = nullptr; break; }
  }
  /* t 超出末尾：保持最后一格（收口位通常是 sil） */
  if (!cur && t_ms >= end_ms()) cur = &spans_.back();

  if (!cur) { out.primary = "sil"; return out; }
  out.primary = cur->viseme;

  if (fade_ms > 0 && next == nullptr && cur->t1 > t_ms) {
    /* 找紧邻的下一个 span，进入衔接窗则做交叉淡化 */
    const VisemeSpan* following = nullptr;
    for (const VisemeSpan& s : spans_) {
      if (s.t0 >= cur->t1 && s.t0 - cur->t1 <= fade_ms) { following = &s; break; }
    }
    if (following) {
      const int64_t into_gap = cur->t1 - t_ms;
      if (t_ms >= cur->t1 - fade_ms && into_gap <= fade_ms) {
        /* 在衔接窗内：按剩余时间线性降权 */
        const float w = static_cast<float>(into_gap) / static_cast<float>(fade_ms);
        out.primary_w = w;
        out.secondary = following->viseme;
        out.secondary_w = 1.0f - w;
      }
    }
  }
  return out;
}

/* ============================ 七、ARKit 混合 =========================== */

CurveMap compose_face(const CurveMap& base_expression,
                      const CurveMap& viseme_weights,
                      float intensity) {
  CurveMap out;
  for (const auto& kv : base_expression)
    out[kv.first] = kv.second * intensity;
  for (const auto& kv : viseme_weights) {
    if (kv.first == "sil") continue;
    const float v = kv.second * intensity;
    /* 口型与基础表情同曲线时取 max：例如 smile 的 mouthSmile
     * 不应被口型的拉伸叠加成 >1 的鬼脸 */
    auto it = out.find(kv.first);
    if (it == out.end() || v > it->second) out[kv.first] = v;
  }
  for (auto it = out.begin(); it != out.end();) {
    it->second = it->second < 0.0f ? 0.0f : (it->second > 1.0f ? 1.0f : it->second);
    if (it->second <= 0.0001f) it = out.erase(it);
    else ++it;
  }
  return out;
}

void CurveSmoother::step(const CurveMap& target, CurveMap& curves) {
  /* 逐条指数趋近；target 里没有的曲线按 0 衰减（只处理一次，避免重复步进） */
  for (const auto& kv : target) {
    const float cur = curves_.count(kv.first) ? curves_[kv.first] : 0.0f;
    const float next = cur + (kv.second - cur) * rate_;
    if (next < 0.0001f && kv.second <= 0.0001f) curves_.erase(kv.first);
    else curves_[kv.first] = next;
  }
  for (auto it = curves_.begin(); it != curves_.end();) {
    if (target.count(it->first)) { ++it; continue; }
    it->second *= (1.0f - rate_);
    if (it->second < 0.001f) it = curves_.erase(it);
    else ++it;
  }
  curves = curves_;
}

bool CurveSmoother::relax(CurveMap& curves) {
  for (auto it = curves_.begin(); it != curves_.end();) {
    it->second *= (1.0f - rate_);
    if (it->second < 0.001f) it = curves_.erase(it);
    else ++it;
  }
  curves = curves_;
  return curves_.empty();
}

}  // namespace guide
