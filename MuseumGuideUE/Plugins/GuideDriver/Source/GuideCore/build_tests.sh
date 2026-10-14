#!/bin/sh
# GuideCore 单测构建脚本（不需要 UE，只需 Xcode 命令行工具）
# 用法: sh build_tests.sh && ./guide_core_tests
#
# -DGUIDECORE_STANDALONE_TESTS 打开 GuideCore.Test.cpp 内的 main()，
# 该宏不定义时测试文件对 UE 构建是空翻译单元。
set -e
cd "$(dirname "$0")"
clang++ -std=c++17 -Wall -Wextra -Wno-unused-parameter \
  -O1 -g0 -DGUIDECORE_STANDALONE_TESTS=1 \
  GuideCore.cpp GuideCore.Test.cpp \
  -o guide_core_tests
echo "built ./guide_core_tests"
