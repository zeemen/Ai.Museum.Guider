/* GuideCore 模块实现（UE 侧专用文件）
 * ---------------------------------------------------------------------------
 * GuideCore.h / GuideCore.cpp 刻意不依赖 UE，以便用普通 clang++ 做单元测试。
 * 但作为一个 UE Runtime 模块，仍必须提供 IMPLEMENT_MODULE —— 因此单独放这
 * 一个"只有 UE 需要"的文件里，build_tests.sh 不编译它。
 * -------------------------------------------------------------------------- */

#include "Modules/ModuleManager.h"

IMPLEMENT_MODULE(FDefaultModuleImpl, GuideCore)
