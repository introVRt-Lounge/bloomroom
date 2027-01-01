#!/bin/sh
# Compile milkdrop-shader-converter 0.0.8 on a current toolchain.
set -eu
cd "$(dirname "$0")"
npm install --ignore-scripts
cd node_modules/milkdrop-shader-converter
# Newer bison names the header .hpp and the sources include that name: copy it, not rename.
sed -i 's/COMMAND mv hlslang_tab.hpp hlslang_tab.h/COMMAND cp hlslang_tab.hpp hlslang_tab.h/' hlsl2glslfork/CMakeLists.txt
# Node's headers need C++17, and BooleanValue takes the isolate.
sed -i 's/-std=c++11/-std=c++17/g; s/CMAKE_CXX_STANDARD 1[14])/CMAKE_CXX_STANDARD 17)/' CMakeLists.txt
sed -i 's/BooleanValue()/BooleanValue(info.GetIsolate())/' src/main.cpp
npx cmake-js compile --CDCMAKE_CXX_STANDARD=17
