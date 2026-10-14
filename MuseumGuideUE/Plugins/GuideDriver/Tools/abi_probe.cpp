/* GuideCore dylib 运行时 ABI 探针
 * ---------------------------------------------------------------------------
 * 用途：证明 UE 编译出来的 libUnrealEditor-GuideCore-*.dylib 的导出符号
 *       在运行时真的可以被外部调用（而不只是"编译通过了"）。
 * 做法：只 include 协议核心的公共头，链接 UE 产出的 dylib，然后跑一遍
 *       解析 → 校验 → 查表 → 语音门控 的完整链路。
 * 注意：GuideCore 不依赖任何 UE 符号，因此可以脱离引擎独立加载。
 */
#include "GuideCore.h"

#include <cstdio>
#include <string>
#include <unistd.h>

using namespace guide;

int main()
{
  int fail = 0;

  /* 1) JSON 解析（mood 名必须是语义表里的 "welcome"；
   *    "greeting_warm" 是 ARKit 表情预设名，不是 mood 名） */
  std::string err;
  const JsonValue Msg = json_parse(
      "{\"v\":1,\"proto\":\"guide-driver\",\"type\":\"mood\",\"id\":\"m1\","
      "\"ts\":1,\"seq\":3,\"payload\":{\"name\":\"welcome\",\"intensity\":0.9}}",
      &err);
  std::printf("1) json_parse err=[%s]\n", err.c_str());
  if (!err.empty()) ++fail;

  /* 2) 指令校验（合法指令） */
  const Verdict V = validate(Msg);
  std::printf("2) validate ok=%d error=[%s]\n", V.ok ? 1 : 0, V.error.c_str());
  if (!V.ok) ++fail;

  /* 2b) 校验的负向用例：表里没有的 mood 必须被拒绝 */
  const JsonValue Bad = json_parse(
      "{\"v\":1,\"proto\":\"guide-driver\",\"type\":\"mood\",\"id\":\"m2\","
      "\"payload\":{\"name\":\"greeting_warm\"}}", nullptr);
  const Verdict VBad = validate(Bad);
  std::printf("2b) 未表内 mood 被拒绝 ok=%d error=[%s]\n",
              VBad.ok ? 1 : 0, VBad.error.c_str());
  if (VBad.ok) ++fail;

  /* 3) 语义表：mood → ARKit 表情预设（mood 名是 "welcome"，预设名才是 greeting_warm） */
  const std::vector<CurveWeight>& Mood = mood_arkit("welcome");
  std::printf("3) mood_arkit(welcome) 命中 %zu 条曲线\n", Mood.size());
  if (Mood.empty()) ++fail;
  for (size_t i = 0; i < Mood.size() && i < 3; ++i)
    std::printf("     %s = %.2f\n", Mood[i].curve, (double)Mood[i].weight);

  /* 4) 口型表：viseme → ARKit */
  const std::vector<CurveWeight>& Vis = viseme_arkit("aa");
  std::printf("4) viseme_arkit(aa) 命中 %zu 条曲线\n", Vis.size());
  if (Vis.empty()) ++fail;

  /* 5) 语义动作表 */
  const GestureDef* G = find_gesture("wave");
  std::printf("5) find_gesture(wave) animSeq=[%s] duration=%dms\n",
              G ? G->anim_seq : "(null)", G ? G->duration_ms : 0);
  if (!G) ++fail;

  /* 6) 语音门控 + 序号去重 */
  SpeechGate Sg;
  const SpeechGate::SpeakOutcome O1 = Sg.on_speak("start", "u1", "欢迎", 600);
  const SpeechGate::SpeakOutcome O2 = Sg.on_speak("start", "u1", "欢迎", 600);
  std::printf("6) speak1 event=%d speak2(同id重发) event=%d speaking=%d\n",
              (int)O1.event, (int)O2.event, Sg.is_speaking() ? 1 : 0);
  if (O1.event != SpeechGate::Event::Started
      || O2.event != SpeechGate::Event::Ignored) ++fail;

  SeqGate Gate;
  const bool a1 = Gate.accept(10), a2 = Gate.accept(10), a3 = Gate.accept(4);
  std::printf("7) seq 10=%d 重复10=%d 过期4=%d\n", a1, a2, a3);
  if (!a1 || a2 || a3) ++fail;

  /* 8) 口型时间轴采样（0~400ms 两段，交叉淡化窗口 50ms） */
  VisemeTimeline Tl;
  Tl.set({{"aa", 0, 200}, {"oh", 200, 400}});
  const VisemeSample Mid = Tl.sample(200, 50);   /* 正好在衔接点 */
  std::printf("8) sample@200ms primary=%s(%.2f) secondary=%s(%.2f)\n",
              Mid.primary.c_str(), (double)Mid.primary_w,
              Mid.secondary.c_str(), (double)Mid.secondary_w);
  if (Mid.primary.empty()) ++fail;

  std::printf("\n%s（失败 %d 项）\n", fail == 0 ? "ABI 探针全部通过" : "ABI 探针失败", fail);

  /* 用 _exit 而不是 return：
   * 这个 dylib 的 LC_RPATH 会连带把引擎的 libUnrealEditor-Core.dylib 拉进来，
   * 而引擎 Core 的静态析构在"没有引擎"的进程里退出时会崩（SIGSEGV / exit 139）。
   * 跳过 atexit 与全局析构即可拿到干净的退出码。 */
  std::fflush(stdout);
  _exit(fail == 0 ? 0 : 1);
}
