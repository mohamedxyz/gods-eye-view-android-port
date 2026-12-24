cmake_minimum_required(VERSION 3.22.1)
project(gevnode CXX)

add_library(node SHARED IMPORTED)
set_target_properties(node PROPERTIES
    IMPORTED_LOCATION "${NODE_DIR}/bin/${ANDROID_ABI}/libnode.so")

add_library(gevnode SHARED gevnode.cpp)
target_compile_features(gevnode PRIVATE cxx_std_17)
target_link_options(gevnode PRIVATE "-Wl,-z,max-page-size=16384")
target_link_libraries(gevnode node log)
