/* GuideCore 单元测试 —— 用本机 clang++ 直接编译运行（不依赖 UE）
 * 编译：sh build_tests.sh && ./guide_core_tests
 *
 * 注意：本文件含 main()，不能参与 UE 模块编译。
 * 因此整份内容由 GUIDECORE_STANDALONE_TESTS 宏保护：
 *   - 独立单测：build_tests.sh 传入 -DGUIDECORE_STANDALONE_TESTS=1
 *   - UE 构建  ：不定义该宏 → 本翻译单元为空，不会引入多余的 main
 */
#if defined(GUIDECORE_STANDALONE_TESTS)

#include "GuideCore.h"

#include <cstdio>
#include <string>

static int g_pass = 0, g_fail = 0;

#define CHECK(cond) do { \
  if (cond) { ++g_pass; } \
  else { ++g_fail; std::printf("  FAIL %s:%d  %s\n", __FILE__, __LINE__, #cond); } \
} while (0)

#define CHECK_EQ_STR(a, b) do { \
  const std::string _a = (a), _b = (b); \
  if (_a == _b) { ++g_pass; } \
  else { ++g_fail; std::printf("  FAIL %s:%d  [%s] != [%s]\n", __FILE__, __LINE__, _a.c_str(), _b.c_str()); } \
} while (0)

#define CHECK_NEAR(a, b, eps) do { \
  if ((a) > (b) - (eps) && (a) < (b) + (eps)) { ++g_pass; } \
  else { ++g_fail; std::printf("  FAIL %s:%d  %f vs %f\n", __FILE__, __LINE__, (double)(a), (double)(b)); } \
} while (0)

using namespace guide;

/* ------------------------------------------------------------------ */
static void test_json() {
  std::printf("test_json\n");
  std::string err;
  JsonValue v = json_parse(
      "{\"v\":1,\"proto\":\"guide-driver\",\"ts\":1718000000000,\"payload\":{"
      "\"name\":\"aa\",\"t0\":120,\"flag\":true,\"none\":null,"
      "\"arr\":[{\"p\":\"aa\",\"t1\":200}],\"esc\":\"a\\\"b\\\\c\\n\"}}", &err);
  CHECK(err.empty());
  CHECK(v.is_object());
  CHECK(v.find("v")->as_int() == 1);
  CHECK(v.find("proto")->as_string() == "guide-driver");
  CHECK(v.find("ts")->as_number() == 1718000000000.0);
  const JsonValue* p = v.find("payload");
  CHECK(p && p->is_object());
  CHECK(p->find("flag")->is_bool() && p->find("flag")->boolean);
  CHECK(p->find("none")->is_null());
  CHECK(p->find("esc")->as_string() == "a\"b\\c\n");
  const JsonValue* arr = p->find("arr");
  CHECK(arr && arr->is_array() && arr->arr.size() == 1);
  CHECK(arr->arr[0].find("p")->as_string() == "aa");
  CHECK(arr->arr[0].find("t1")->as_int() == 200);

  /* 中文与代理对 */
  JsonValue u = json_parse("{\"t\":\"\\u4f60\\u597d\\ud83d\\ude00\"}", &err);
  CHECK(err.empty());
  CHECK(u.find("t")->as_string() == "\xe4\xbd\xa0\xe5\xa5\xbd\xf0\x9f\x98\x80");

  /* 错误路径 */
  JsonValue bad = json_parse("{\"a\":1} extra", &err);
  CHECK(bad.is_null() && err.find("trailing") != std::string::npos);
  bad = json_parse("{\"a\":}", &err);
  CHECK(bad.is_null() && !err.empty());
  bad = json_parse("{\"a\":\"unterminated", &err);
  CHECK(bad.is_null() && err.find("unterminated") != std::string::npos);
  bad = json_parse("[1,2,]", &err);
  CHECK(bad.is_null());
}

static void test_validate() {
  std::printf("test_validate\n");
  std::string err;
  auto v = [&](const char* s) { return validate(json_parse(s, &err)); };

  CHECK(v("{\"v\":1,\"proto\":\"guide-driver\",\"type\":\"mood\","
          "\"payload\":{\"name\":\"welcome\"}}").ok);
  CHECK(v("{\"v\":1,\"proto\":\"guide-driver\",\"type\":\"gesture\","
          "\"payload\":{\"name\":\"present\"}}").ok);
  CHECK(v("{\"v\":1,\"proto\":\"guide-driver\",\"type\":\"gaze\","
          "\"payload\":{\"x\":0.5,\"y\":-0.2}}").ok);
  CHECK(v("{\"v\":1,\"proto\":\"guide-driver\",\"type\":\"speak\","
          "\"payload\":{\"state\":\"start\",\"text\":\"你好\"}}").ok);
  CHECK(v("{\"v\":1,\"proto\":\"guide-driver\",\"type\":\"control\","
          "\"payload\":{\"action\":\"interrupt\"}}").ok);

  Verdict r = v("{\"v\":1,\"proto\":\"other\",\"type\":\"mood\",\"payload\":{\"name\":\"idle\"}}");
  CHECK(!r.ok && r.error.find("protocol") != std::string::npos);
  r = v("{\"v\":2,\"proto\":\"guide-driver\",\"type\":\"mood\",\"payload\":{\"name\":\"idle\"}}");
  CHECK(!r.ok);
  r = v("{\"v\":1,\"proto\":\"guide-driver\",\"type\":\"blink\",\"payload\":{}}");
  CHECK(!r.ok && r.error.find("unknown type") != std::string::npos);
  r = v("{\"v\":1,\"proto\":\"guide-driver\",\"type\":\"mood\",\"payload\":{}}");
  CHECK(!r.ok && r.error.find("payload.name") != std::string::npos);
  r = v("{\"v\":1,\"proto\":\"guide-driver\",\"type\":\"mood\",\"payload\":{\"name\":\"angry\"}}");
  CHECK(!r.ok && r.error.find("unknown mood") != std::string::npos);
  r = v("{\"v\":1,\"proto\":\"guide-driver\",\"type\":\"gesture\",\"payload\":{\"name\":\"dance\"}}");
  CHECK(!r.ok && r.error.find("unknown gesture") != std::string::npos);
  r = v("{\"v\":1,\"proto\":\"guide-driver\",\"type\":\"speak\",\"payload\":{\"state\":\"rewind\"}}");
  CHECK(!r.ok && r.error.find("start|stop|pause") != std::string::npos);
  r = v("{\"v\":1,\"proto\":\"guide-driver\",\"type\":\"gaze\",\"payload\":{\"x\":0.1}}");
  CHECK(!r.ok && r.error.find("y") != std::string::npos);
}

static void test_seq_gate() {
  std::printf("test_seq_gate\n");
  SeqGate g;
  CHECK(g.accept(1));
  CHECK(g.accept(5));
  CHECK(!g.accept(5));   /* 重复 */
  CHECK(!g.accept(3));   /* 过期 */
  CHECK(g.accept(6));
  CHECK(g.watermark() == 6);

  /* 复位：水位线清空，小 seq 重新可用（断线重连场景） */
  g.reset();
  CHECK(g.watermark() == -1);
  CHECK(g.accept(1));
  CHECK(g.watermark() == 1);

  /* seq=0 契约（协议 §8）：恒执行，且不推进水位线。
   * 这条用例是补的 —— 之前实现里 `seq <= watermark_` 把 0 也当过期丢了，
   * 与头文件写明的契约不符，是引擎内自检 commandlet 先发现的。 */
  SeqGate g2;
  CHECK(g2.accept(0));             /* 未排序指令：执行 */
  CHECK(g2.watermark() == -1);     /* 不推进水位线 */
  CHECK(g2.accept(5));
  CHECK(g2.watermark() == 5);
  CHECK(g2.accept(0));             /* 水位线到 5 之后，0 依然恒执行 */
  CHECK(g2.watermark() == 5);      /* 依然不推进 */
  CHECK(!g2.accept(5));            /* 而重复的 5 仍被丢弃 */
  CHECK(g2.accept(6));
}

static void test_speech_gate() {
  std::printf("test_speech_gate\n");
  SpeechGate sg;
  CHECK(sg.state() == SpeechGate::State::Idle);

  SpeechGate::SpeakOutcome o = sg.on_speak("start", "u1", "欢迎", 800);
  CHECK(o.event == SpeechGate::Event::Started && sg.is_speaking());

  /* 同 id 重发 → 忽略 */
  o = sg.on_speak("start", "u1", "欢迎", 800);
  CHECK(o.event == SpeechGate::Event::Ignored && sg.is_speaking());

  /* 新 start → 打断替换 */
  o = sg.on_speak("start", "u2", "请看这边", 500);
  CHECK(o.event == SpeechGate::Event::Replaced);
  CHECK(sg.current_id() == "u2");

  o = sg.pause();
  CHECK(o.event == SpeechGate::Event::Paused && sg.state() == SpeechGate::State::Paused);

  /* 暂停中的 start → 视为替换并恢复说话 */
  o = sg.on_speak("start", "u3", "继续讲", 400);
  CHECK(o.event == SpeechGate::Event::Replaced && sg.is_speaking());

  o = sg.finish();
  CHECK(o.event == SpeechGate::Event::Done && sg.state() == SpeechGate::State::Idle);

  /* 空闲时 finish/pause/stop 无事件 */
  CHECK(sg.finish().event == SpeechGate::Event::None);
  CHECK(sg.pause().event == SpeechGate::Event::None);

  o = sg.on_speak("start", "u4", "再讲一句", 400);
  CHECK(o.event == SpeechGate::Event::Started);
  o = sg.on_speak("stop", "", "", 0);
  CHECK(o.event == SpeechGate::Event::Stopped && sg.state() == SpeechGate::State::Idle);

  o = sg.on_speak("start", "u5", "被打断的一句", 900);
  o = sg.interrupt("user");
  CHECK(o.event == SpeechGate::Event::Stopped && sg.current_id().empty());

  /* 复位：回到 Idle 且清空当前语句（无事件产生） */
  sg.on_speak("start", "u6", "讲一半就断线", 1200);
  CHECK(sg.is_speaking());
  sg.reset();
  CHECK(sg.state() == SpeechGate::State::Idle);
  CHECK(sg.current_id().empty());
  /* 复位后同一 id 可以重新 start（不会被误判为重发） */
  o = sg.on_speak("start", "u6", "重来", 300);
  CHECK(o.event == SpeechGate::Event::Started);
}

static void test_viseme_timeline() {
  std::printf("test_viseme_timeline\n");
  VisemeTimeline tl;
  VisemeSample s = tl.sample(100);
  CHECK(s.primary == "sil");

  tl.set({
    {"sil", 0, 120},
    {"aa", 120, 300},
    {"ih", 320, 500},   /* 与 aa 间隔 20ms < fade，可交叉淡化 */
    {"sil", 500, 560},
  });

  s = tl.sample(60);
  CHECK_EQ_STR(s.primary, "sil");
  s = tl.sample(200);
  CHECK_EQ_STR(s.primary, "aa");
  CHECK_NEAR(s.primary_w, 1.0f, 0.01f);

  /* 衔接窗内：aa 尾 → ih 头 */
  s = tl.sample(290, 50);
  CHECK_EQ_STR(s.primary, "aa");
  CHECK_EQ_STR(s.secondary, "ih");
  CHECK_NEAR(s.primary_w + s.secondary_w, 1.0f, 0.02f);

  s = tl.sample(600);
  CHECK_EQ_STR(s.primary, "sil");  /* 超出末尾保持收口 */

  /* 空时间轴安全 */
  VisemeTimeline empty;
  CHECK(empty.sample(10).primary == "sil");
}

static void test_compose_face() {
  std::printf("test_compose_face\n");
  CurveMap base = {{"mouthSmile_L", 0.65f}, {"mouthSmile_R", 0.65f}, {"browInnerUp", 0.30f}};
  CurveMap vis = {{"jawOpen", 0.85f}, {"mouthLowerDown_L", 0.45f}};  /* aa */

  CurveMap out = compose_face(base, vis, 1.0f);
  CHECK_NEAR(out["jawOpen"], 0.85f, 0.001f);
  CHECK_NEAR(out["mouthSmile_L"], 0.65f, 0.001f);
  CHECK_NEAR(out["mouthLowerDown_L"], 0.45f, 0.001f);

  /* sil 不覆盖基础表情 */
  CurveMap out2 = compose_face(base, {{"sil", 1.0f}}, 1.0f);
  CHECK(out2.find("jawOpen") == out2.end());
  CHECK_NEAR(out2["mouthSmile_L"], 0.65f, 0.001f);

  /* 同曲线取 max：口型不应把微笑叠加成鬼脸 */
  CurveMap out3 = compose_face(base, {{"mouthSmile_L", 0.42f}}, 1.0f);
  CHECK_NEAR(out3["mouthSmile_L"], 0.65f, 0.001f);

  /* intensity 缩放与钳制 */
  CurveMap out4 = compose_face({{"mouthSmile_L", 0.9f}}, {}, 0.5f);
  CHECK_NEAR(out4["mouthSmile_L"], 0.45f, 0.001f);
  CurveMap out5 = compose_face({{"mouthSmile_L", 1.2f}}, {{"jawOpen", 2.0f}}, 1.0f);
  CHECK_NEAR(out5["mouthSmile_L"], 1.0f, 0.001f);
  CHECK_NEAR(out5["jawOpen"], 1.0f, 0.001f);
}

static void test_smoother() {
  std::printf("test_smoother\n");
  CurveSmoother sm(0.5f);
  CurveMap cur;
  sm.step({{"jawOpen", 1.0f}}, cur);
  CHECK_NEAR(cur["jawOpen"], 0.5f, 0.001f);
  sm.step({{"jawOpen", 1.0f}}, cur);
  CHECK_NEAR(cur["jawOpen"], 0.75f, 0.001f);
  for (int i = 0; i < 20; ++i) sm.step({{"jawOpen", 1.0f}}, cur);
  CHECK_NEAR(cur["jawOpen"], 1.0f, 0.01f);

  /* 目标归零后曲线衰减到移除 */
  for (int i = 0; i < 40; ++i) sm.step({}, cur);
  CHECK(cur.find("jawOpen") == cur.end());

  CurveSmoother sm2(0.6f);
  CurveMap c2 = {{"mouthSmile_L", 0.8f}};
  bool done = false;
  for (int i = 0; i < 30 && !done; ++i) done = sm2.relax(c2);
  CHECK(done && c2.empty());
}

int main() {
  test_json();
  test_validate();
  test_seq_gate();
  test_speech_gate();
  test_viseme_timeline();
  test_compose_face();
  test_smoother();
  std::printf("\n%d passed, %d failed\n", g_pass, g_fail);
  return g_fail == 0 ? 0 : 1;
}

#endif /* GUIDECORE_STANDALONE_TESTS */
